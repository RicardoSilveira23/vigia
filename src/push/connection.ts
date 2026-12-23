// One request to a push service over a connection of its own, straight or through a proxy (R459h).
//
// Written on sockets and not on `fetch`, which reads NO_PROXY and the other proxy variables of
// the environment and could send around the proxy, or through one nobody set here.
import { connect as connectSocket, isIP, type Socket } from "node:net";
import { connect as connectTls } from "node:tls";

/** An HTTP proxy that takes CONNECT. */
export interface PushProxy {
  /** Whether the proxy itself is reached over TLS. */
  readonly secure: boolean;
  /** A name or an IP address, an IPv6 one without brackets. */
  readonly host: string;
  readonly port: number;
  /** The Proxy-Authorization header, or null without credentials. A secret. */
  readonly authorization: string | null;
}

export interface PushRequest {
  readonly host: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string | number>>;
  readonly body: Uint8Array;
}

/** The push service's status, or why there is none. */
export type Answer =
  | { readonly status: number }
  /** The proxy answered CONNECT with this status and opened no way through. */
  | { readonly missing: "proxy"; readonly proxyStatus: number }
  /** Nothing in time; no connection to the first machine; or it ended before an answer. */
  | { readonly missing: "timeout" | "unreachable" | "closed" };

export interface Wire {
  readonly proxy: PushProxy | null;
  readonly timeoutMs: number;
  /** Opens a socket; a test puts a local stand-in behind it. */
  readonly dial?: (host: string, port: number) => Socket;
  /** Certificate authority trusted in place of the public ones; for tests. */
  readonly ca?: string;
}

const HTTPS = 443;
/** More than any answer's headers; a longer one is no answer. */
const MAX_HEAD = 16 * 1024;

/** Sends one POST and resolves with what came back. Never rejects; closes what it opened. */
export function post(request: PushRequest, wire: Wire): Promise<Answer> {
  return new Promise((resolve) => {
    const opened: Socket[] = [];
    let done = false;
    const finish = (answer: Answer) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      for (const socket of opened) socket.destroy();
      resolve(answer);
    };
    const timer = setTimeout(() => finish({ missing: "timeout" }), wire.timeoutMs);

    /** What an end of the connection means now. */
    let ending: Answer = { missing: "unreachable" };
    const end = () => finish(ending);
    const watch = <S extends Socket>(socket: S): S => {
      opened.push(socket);
      // Listens for as long as the socket lives: an error may still come after the answer.
      return socket.on("error", end).on("close", end);
    };
    const secure = (socket: Socket, host: string, ready: (inner: Socket) => void) => {
      const options = {
        socket,
        host,
        // An address is checked against the certificate, but is not sent as a name.
        ...(isIP(host) === 0 ? { servername: host } : {}),
        ...(wire.ca === undefined ? {} : { ca: wire.ca }),
        // Said here so that no variable of the environment turns the check off.
        rejectUnauthorized: true,
      };
      try {
        const inner = watch(connectTls(options));
        inner.once("secureConnect", () => ready(inner));
      } catch {
        // This runs in a socket's event, where an error would end the process.
        end();
      }
    };
    const ask = (socket: Socket) => {
      ending = { missing: "closed" };
      secure(socket, request.host, (inner) => {
        readHead(inner, end, (status) => finish({ status }));
        inner.write(Buffer.concat([requestHead(request), request.body]));
      });
    };
    const tunnel = (socket: Socket, authorization: string | null) => {
      ending = { missing: "closed" };
      readHead(socket, end, (proxyStatus, rest) => {
        if (proxyStatus < 200 || proxyStatus > 299) finish({ missing: "proxy", proxyStatus });
        // The push service speaks second, so these bytes are not its own.
        else if (rest > 0) end();
        else ask(socket);
      });
      const target = `${request.host}:${HTTPS}`;
      socket.write(
        `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${
          authorization === null ? "" : `Proxy-Authorization: ${authorization}\r\n`
        }\r\n`,
      );
    };

    const { proxy, dial = (host, port) => connectSocket({ host, port }) } = wire;
    try {
      const first = watch(proxy ? dial(proxy.host, proxy.port) : dial(request.host, HTTPS));
      first.once("connect", () => {
        if (proxy === null) ask(first);
        else if (proxy.secure) {
          secure(first, proxy.host, (inner) => tunnel(inner, proxy.authorization));
        } else tunnel(first, proxy.authorization);
      });
    } catch {
      end();
    }
  });
}

function requestHead({ host, path, headers, body }: PushRequest): Buffer {
  const lines = Object.entries({
    Host: host,
    ...headers,
    "Content-Length": body.length,
    Connection: "close",
  }).map(([name, value]) => `${name}: ${value}\r\n`);
  return Buffer.from(`POST ${path} HTTP/1.1\r\n${lines.join("")}\r\n`, "latin1");
}

/**
 * Reads one answer up to the end of its headers and gives its status, with how many bytes came
 * after. Interim answers (1xx) are passed over; the headers and the body are not looked at.
 */
function readHead(socket: Socket, bad: () => void, found: (status: number, rest: number) => void) {
  let seen = Buffer.alloc(0);
  /** Bytes of every answer so far, so that interim ones cannot go on for ever. */
  let total = 0;
  const read = (chunk: Buffer) => {
    seen = Buffer.concat([seen, chunk]);
    total += chunk.length;
    for (;;) {
      const length = seen.indexOf("\r\n\r\n");
      if (length < 0 && total <= MAX_HEAD) return;
      const status = /^HTTP\/1\.[01] ([1-5]\d\d)(?: [^\r\n]*)?\r\n/.exec(
        seen.subarray(0, length + 2).toString("latin1"),
      )?.[1];
      seen = seen.subarray(length + 4);
      if (length >= 0 && status?.startsWith("1")) continue;
      socket.off("data", read);
      if (length < 0 || status === undefined) bad();
      else found(Number(status), seen.length);
      return;
    }
  };
  socket.on("data", read);
}
