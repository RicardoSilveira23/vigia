// Stand-ins on loopback for a push service and for the proxy in front of it.
import {
  createDecipheriv,
  createHmac,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  verify,
  type webcrypto,
} from "node:crypto";
import { type AddressInfo, connect, createServer, type Server, type Socket } from "node:net";
import { createServer as createTlsServer } from "node:tls";
import type { Device } from "../sender";
import { type Certificate, certificateFor } from "./certificate";

export const LOOPBACK = "127.0.0.1";

export interface Received {
  readonly method: string;
  readonly path: string;
  readonly headers: Headers;
  readonly body: Buffer;
}

export interface PushService {
  readonly port: number;
  /** Its certificate, for the names given: the authority a sender must trust. */
  readonly ca: string;
  readonly received: Received[];
  /** What it answers from now on. */
  answer: () => Response | Promise<Response>;
  stop(): void;
}

/** An HTTPS server that records what it is sent. */
export function startPushService(...names: readonly string[]): PushService {
  const tls = certificateFor(...names);
  const received: Received[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: LOOPBACK,
    tls,
    async fetch(request) {
      const { pathname, search } = new URL(request.url);
      received.push({
        method: request.method,
        path: pathname + search,
        headers: request.headers,
        body: Buffer.from(await request.arrayBuffer()),
      });
      return service.answer();
    },
  });
  const service: PushService = {
    port: server.port ?? 0,
    ca: tls.cert,
    received,
    answer: () => new Response(null, { status: 201 }),
    stop: () => void server.stop(true),
  };
  return service;
}

/** What the proxy does with a CONNECT: a status line of its own, or one of these. */
export type Behaviour = "allow" | "hang" | "close" | "close-after" | "hang-after" | string;

export interface StandInProxy {
  readonly port: number;
  /** The head of every request, as it came. */
  readonly heads: string[];
  /** Connections open now. */
  readonly open: Set<Socket>;
  behaviour: Behaviour;
  stop(): void;
}

/** A proxy that leads every target it allows to one local port. */
export async function startProxy(target: number, tls?: Certificate): Promise<StandInProxy> {
  const heads: string[] = [];
  const open = new Set<Socket>();
  const serve = (client: Socket) => {
    open.add(client);
    client.on("error", () => {}).on("close", () => open.delete(client));
    client.once("data", (chunk) => {
      heads.push(chunk.toString("latin1"));
      const { behaviour } = proxy;
      if (behaviour === "hang") return;
      if (behaviour === "close") return void client.destroy();
      if (behaviour.startsWith("HTTP/") || behaviour.startsWith("SSH")) {
        return void client.write(behaviour);
      }
      if (behaviour !== "allow") {
        client.write("HTTP/1.1 200 Connection established\r\n\r\n");
        // The first bytes of TLS come, and nothing goes back.
        client.once("data", () => behaviour === "close-after" && client.destroy());
        return;
      }
      const upstream = connect(target, LOOPBACK, () => {
        client.write("HTTP/1.1 200 Connection established\r\nVia: 1.1 stand-in\r\n\r\n");
        client.pipe(upstream).pipe(client);
      });
      upstream.on("error", () => client.destroy());
      client.on("close", () => upstream.destroy());
    });
  };
  const server: Server = tls ? createTlsServer(tls, serve) : createServer(serve);
  await new Promise<void>((ready) => server.listen(0, LOOPBACK, ready));
  const proxy: StandInProxy = {
    port: (server.address() as AddressInfo).port,
    heads,
    open,
    behaviour: "allow",
    stop() {
      server.close();
      for (const socket of open) socket.destroy();
    },
  };
  return proxy;
}

/** A device as a browser holds it, able to read what is sent to it. */
export interface Receiver extends Device {
  read(body: Buffer): string;
}

export function receiver(
  endpoint: string,
  privateJwk?: webcrypto.JsonWebKey,
  secret?: string,
): Receiver {
  // The other side of the exchange, on key objects and plain HMAC and not on the sender's code.
  const key =
    privateJwk ??
    generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
  const auth = secret ?? randomBytes(16).toString("base64url");
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(key.x ?? "", "base64url"),
    Buffer.from(key.y ?? "", "base64url"),
  ]);
  return {
    endpoint,
    p256dh: point.toString("base64url"),
    auth,
    read(body) {
      const salt = body.subarray(0, 16);
      const size = body.readUInt32BE(16);
      const from = body.subarray(21, 21 + (body[20] ?? 0));
      const record = body.subarray(21 + from.length);
      if (record.length > size) throw new Error("more than one record");
      const shared = sharedSecret(key, from);
      const hmac = (k: Uint8Array, ...parts: Uint8Array[]) =>
        createHmac("sha256", k).update(Buffer.concat(parts)).digest();
      const one = Buffer.from([1]);
      const text = (value: string) => Buffer.from(value, "latin1");
      const input = hmac(
        hmac(Buffer.from(auth, "base64url"), shared),
        text("WebPush: info\0"),
        point,
        from,
        one,
      );
      const prk = hmac(salt, input);
      const contentKey = hmac(prk, text("Content-Encoding: aes128gcm\0"), one).subarray(0, 16);
      const nonce = hmac(prk, text("Content-Encoding: nonce\0"), one).subarray(0, 12);
      const cipher = createDecipheriv("aes-128-gcm", contentKey, nonce);
      cipher.setAuthTag(record.subarray(-16));
      const plain = Buffer.concat([cipher.update(record.subarray(0, -16)), cipher.final()]);
      if (plain.at(-1) !== 2) throw new Error("the last record does not end in 2");
      return plain.subarray(0, -1).toString("utf8");
    },
  };
}

export function publicKeyOf(point: Buffer): KeyObject {
  return createPublicKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33).toString("base64url"),
    },
  });
}

function sharedSecret(key: webcrypto.JsonWebKey, from: Buffer): Buffer {
  return diffieHellman({
    privateKey: createPrivateKey({ format: "jwk", key }),
    publicKey: publicKeyOf(from),
  });
}

/** The claims of a `vapid` header, once its signature holds under the key it names. */
export function vapidClaims(header: string): { claims: unknown; publicKey: string } {
  const match = /^vapid t=([\w-]+\.[\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(header);
  const [, input = "", signature = "", publicKey = ""] = match ?? [];
  const key = publicKeyOf(Buffer.from(publicKey, "base64url"));
  const holds = verify(
    "sha256",
    Buffer.from(input),
    { key, dsaEncoding: "ieee-p1363" },
    Buffer.from(signature, "base64url"),
  );
  if (!holds) throw new Error("the token's signature does not hold");
  const claims = JSON.parse(Buffer.from(input.split(".")[1] ?? "", "base64url").toString());
  return { claims, publicKey };
}
