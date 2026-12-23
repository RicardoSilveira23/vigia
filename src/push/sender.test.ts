// Integration: real sockets on loopback, a stand-in push service and a real CONNECT proxy.
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";
import type { ErrorCode } from "../errors/catalogue";
import { createLogger } from "../errors/logger";
import type { PushProxy } from "./connection";
import { createSender, type Message, type Outcome, type SenderDeps } from "./sender";
import { certificateFor } from "./testing/certificate";
import {
  LOOPBACK,
  type PushService,
  type Receiver,
  receiver,
  type StandInProxy,
  startProxy,
  startPushService,
  vapidClaims,
} from "./testing/stand-ins";
import { createSigningKey } from "./vapid";

const HOST = "fcm.googleapis.com";
// Written apart, so that no sample reads as a person's address.
const AT = "@";
const NOW = Date.UTC(2026, 0, 1, 12);
const MESSAGE: Message = { text: "private words, 42 visits", tag: "tag-123_x", ttlSeconds: 3600 };
const PROXY_VARIABLES = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "no_proxy",
];

let service: PushService;
let device: Receiver;
let proxy: StandInProxy;
let lines: string[];
let dialled: string[];
let cleanups: (() => void)[];

beforeEach(async () => {
  service = startPushService(HOST);
  proxy = await startProxy(service.port);
  device = receiver(`https://${HOST}/fcm/send/secret-path?q=%2f`);
  lines = [];
  dialled = [];
  cleanups = [service.stop, proxy.stop];
});

afterEach(() => {
  for (const cleanup of cleanups) cleanup();
});

const through = (port = proxy.port): PushProxy => ({
  secure: false,
  host: LOOPBACK,
  port,
  authorization: null,
});

function sender(deps: Partial<SenderDeps> = {}) {
  return createSender({
    signingKey: createSigningKey(),
    contact: `mailto:push${AT}example.com`,
    proxy: null,
    now: () => NOW,
    log: createLogger({ write: (line) => lines.push(line), now: () => new Date(NOW) }),
    ca: service.ca,
    // Only the address is changed, so that nothing reaches the real push service.
    dial(host, port) {
      dialled.push(`${host}:${port}`);
      return connect(host === LOOPBACK ? port : service.port, LOOPBACK);
    },
    ...deps,
  });
}

/** One line for each code given, and nothing secret in any of them. */
function logged(...codes: ErrorCode[]) {
  expect(lines.map((line) => line.split(" ")[2] ?? "")).toEqual(codes);
  const all = lines.join("\n");
  for (const secret of [HOST, "secret-path", device.p256dh, device.auth, MESSAGE.text, "tag-123"]) {
    expect(all).not.toContain(secret);
  }
}

/** A port nothing listens on. */
async function closedPort(): Promise<number> {
  const server: Server = createServer();
  await new Promise<void>((ready) => server.listen(0, LOOPBACK, ready));
  const { port } = server.address() as { port: number };
  await new Promise((closed) => server.close(closed));
  return port;
}

describe("sending", () => {
  test("R450: the device gets the text, signed, with its tag and time to live", async () => {
    const push = sender();
    expect(await push.send(device, MESSAGE)).toEqual({ result: "taken", status: 201 });
    expect(service.received.length).toBe(1);
    const [got] = service.received;
    if (got === undefined) throw new Error("nothing received");
    expect(got.method).toBe("POST");
    expect(got.path).toBe("/fcm/send/secret-path?q=%2f");
    expect(device.read(got.body)).toBe(MESSAGE.text);
    expect(got.headers.get("host")).toBe(HOST);
    expect(got.headers.get("content-encoding")).toBe("aes128gcm");
    expect(got.headers.get("ttl")).toBe("3600");
    expect(got.headers.get("topic")).toBe("tag-123_x");
    const { claims, publicKey } = vapidClaims(got.headers.get("authorization") ?? "");
    expect(claims).toMatchObject({ aud: `https://${HOST}`, sub: `mailto:push${AT}example.com` });
    expect(publicKey).toBe(push.publicKey);
    expect(dialled).toEqual([`${HOST}:443`]);
    logged();
  });

  test("R457: each status has its outcome, its code and nothing else in the log", async () => {
    const outcomes: [number, Outcome["result"], ErrorCode?][] = [
      [200, "taken"],
      [202, "taken"],
      [404, "gone"],
      [410, "gone"],
      [429, "later", "V501"],
      [500, "later", "V501"],
      [503, "later", "V501"],
      [301, "refused", "V500"],
      [400, "refused", "V500"],
      [401, "refused", "V500"],
      [403, "refused", "V500"],
      [413, "refused", "V500"],
    ];
    for (const [status, result, code] of outcomes) {
      lines = [];
      service.answer = () => new Response(`about ${device.endpoint}`, { status });
      expect(await sender().send(device, MESSAGE)).toEqual(
        code === undefined
          ? ({ result, status } as Outcome)
          : ({ result, code, status } as Outcome),
      );
      if (code === undefined) logged();
      else {
        logged(code);
        expect(lines[0]).toContain(`${code} a push service answered ${status}. Why:`);
      }
    }
  });

  test("R458: a redirect is an answer like any other and is never followed", async () => {
    const other = startPushService(HOST);
    cleanups.push(other.stop);
    for (const status of [301, 302, 303, 307, 308]) {
      service.answer = () =>
        new Response(null, {
          status,
          headers: { location: `https://${LOOPBACK}:${other.port}/`, "content-length": "0" },
        });
      for (const route of [null, through()]) {
        const push = sender({ proxy: route, ca: service.ca + other.ca });
        expect(await push.send(device, MESSAGE)).toMatchObject({ result: "refused", status });
      }
    }
    expect(other.received).toEqual([]);
    expect(service.received.length).toBe(10);
  });

  test("R458: an endpoint that is not allowed is refused at the send, before any connection", async () => {
    for (const endpoint of [
      `https://${LOOPBACK}/x`,
      "https://example.com/x",
      `${device.endpoint}#`,
    ]) {
      lines = [];
      for (const route of [null, through()]) {
        const outcome = await sender({ proxy: route }).send({ ...device, endpoint }, MESSAGE);
        expect(outcome).toEqual({ result: "refused", code: "V508", status: null });
      }
      logged("V508", "V508");
      expect(lines.join()).not.toContain(endpoint);
    }
    expect(dialled).toEqual([]);
  });

  test("R450: a message that cannot be encrypted is refused before any connection", async () => {
    const refused = { result: "refused", code: "V509", status: null } as const;
    expect(await sender().send({ ...device, auth: "AAAA" }, MESSAGE)).toEqual(refused);
    expect(await sender().send(device, { ...MESSAGE, text: "x".repeat(4000) })).toEqual(refused);
    logged("V509", "V509");
    expect(dialled).toEqual([]);
  });

  test("R456: a tag or a time to live that is wrong is the caller's error, and sends nothing", async () => {
    for (const tag of ["", "a b", "a\r\nX: y", "x".repeat(33)]) {
      expect(sender().send(device, { ...MESSAGE, tag })).rejects.toThrow("the push tag");
    }
    for (const ttlSeconds of [-1, 1.5, Number.NaN, 86_401]) {
      expect(sender().send(device, { ...MESSAGE, ttlSeconds })).rejects.toThrow("time to live");
    }
    expect((await sender().send(device, { ...MESSAGE, ttlSeconds: 0 })).result).toBe("taken");
    expect((await sender().send(device, { ...MESSAGE, ttlSeconds: 86_400 })).result).toBe("taken");
    expect(dialled.length).toBe(2);
  });

  test("R450: a push service without a valid certificate of its name gets nothing", async () => {
    const wrongName = startPushService("example.com");
    cleanups.push(wrongName.stop);
    const dial = () => connect(wrongName.port, LOOPBACK);
    const before = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
    try {
      for (const ca of [wrongName.ca, service.ca]) {
        const outcome = await sender({ dial, ca }).send(device, MESSAGE);
        expect(outcome).toEqual({ result: "later", code: "V502", status: null });
      }
      // Its name is right, but nobody vouches for it.
      const deps = { signingKey: createSigningKey(), contact: "https://example.com", proxy: null };
      const log = createLogger({ write: (line) => lines.push(line), now: () => new Date(NOW) });
      const push = createSender({
        ...deps,
        log,
        now: () => NOW,
        dial: () => connect(service.port, LOOPBACK),
      });
      expect((await push.send(device, MESSAGE)).result).toBe("later");
    } finally {
      if (before === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      else process.env.NODE_TLS_REJECT_UNAUTHORIZED = before;
    }
    expect([...wrongName.received, ...service.received]).toEqual([]);
    logged("V502", "V502", "V502");
  });

  test("R457: a send waits 30 seconds, and its timer ends with it", async () => {
    const set = spyOn(globalThis, "setTimeout");
    const clear = spyOn(globalThis, "clearTimeout");
    try {
      await sender().send(device, MESSAGE);
      const timer = set.mock.calls.findIndex(([, delay]) => delay === 30_000);
      expect(timer).toBeGreaterThanOrEqual(0);
      const made = set.mock.results[timer]?.value;
      expect(clear.mock.calls.some(([cleared]) => cleared === made)).toBe(true);
    } finally {
      set.mockRestore();
      clear.mockRestore();
    }
  });

  test("R457: without a proxy, every missing answer is tried again under V502", async () => {
    const later = { result: "later", code: "V502", status: null } as const;
    const down = await closedPort();
    expect(await sender({ dial: () => connect(down, LOOPBACK) }).send(device, MESSAGE)).toEqual(
      later,
    );
    const thrown = () => {
      throw new Error(HOST);
    };
    expect(await sender({ dial: thrown }).send(device, MESSAGE)).toEqual(later);
    // TLS that cannot even begin.
    expect(await sender({ ca: "not a certificate" }).send(device, MESSAGE)).toEqual(later);
    // Accepts, then says nothing.
    const silent = createServer(() => {}).listen(0, LOOPBACK);
    cleanups.push(() => void silent.close());
    await new Promise((ready) => silent.once("listening", ready));
    const { port } = silent.address() as { port: number };
    const hung = sender({ dial: () => connect(port, LOOPBACK), timeoutMs: 60 });
    expect(await hung.send(device, MESSAGE)).toEqual(later);
    // Reads the request, then says nothing.
    service.answer = () => new Promise(() => {});
    expect(await sender({ timeoutMs: 200 }).send(device, MESSAGE)).toEqual(later);
    expect(service.received.length).toBe(1);
    logged("V502", "V502", "V502", "V502", "V502");
  });
});

describe("sending through a proxy", () => {
  test("R459h: the runtime's own socket goes to the proxy too", async () => {
    // Without `dial`: the proxy is on loopback, so nothing leaves the machine.
    const push = createSender({
      signingKey: createSigningKey(),
      contact: "https://example.com",
      proxy: through(),
      now: () => NOW,
      log: createLogger({ write: (line) => lines.push(line), now: () => new Date(NOW) }),
      ca: service.ca,
    });
    expect(await push.send(device, MESSAGE)).toEqual({ result: "taken", status: 201 });
    expect(proxy.heads.length).toBe(1);
    expect(service.received.length).toBe(1);
  });

  test("R459h: the send goes through CONNECT, by name, and the proxy sees none of it", async () => {
    const push = sender({ proxy: { ...through(), authorization: "Basic dXNlcjpwYXNz" } });
    expect(await push.send(device, MESSAGE)).toEqual({ result: "taken", status: 201 });
    expect(device.read(service.received[0]?.body ?? Buffer.alloc(0))).toBe(MESSAGE.text);
    expect(proxy.heads).toEqual([
      `CONNECT ${HOST}:443 HTTP/1.1\r\nHost: ${HOST}:443\r\nProxy-Authorization: Basic dXNlcjpwYXNz\r\n\r\n`,
    ]);
    expect(service.received[0]?.headers.has("proxy-authorization")).toBe(false);
    // Vigia opened one connection, to the proxy, and looked no other name up.
    expect(dialled).toEqual([`${LOOPBACK}:${proxy.port}`]);
    logged();
  });

  test("R459h: a proxy reached over TLS is checked by its own name or address", async () => {
    const tls = certificateFor("localhost", LOOPBACK);
    const secure = await startProxy(service.port, tls);
    cleanups.push(secure.stop);
    const route = (host: string) => ({ ...through(secure.port), secure: true, host });
    const dial = (_: string, port: number) => connect(port, LOOPBACK);
    const ca = service.ca + tls.cert;
    for (const host of ["localhost", LOOPBACK]) {
      const outcome = await sender({ proxy: route(host), dial, ca }).send(device, MESSAGE);
      expect(outcome).toEqual({ result: "taken", status: 201 });
    }
    expect(secure.heads.length).toBe(2);
    for (const host of ["proxy.example.com", "192.0.2.1"]) {
      const outcome = await sender({ proxy: route(host), dial, ca }).send(device, MESSAGE);
      expect(outcome).toEqual({ result: "later", code: "V507", status: null });
    }
    expect(secure.heads.length).toBe(2);
    logged("V507", "V507");
  });

  test("R457, R459h: each missing answer has its code, is tried again and never goes around", async () => {
    const cases: [string, ErrorCode][] = [
      ["HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n", "V503"],
      ["HTTP/1.1 407 Proxy Authentication Required\r\n\r\n", "V503"],
      // An interim answer is not the answer.
      ["HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 503 Service Unavailable\r\n\r\n", "V504"],
      [`HTTP/1.1 302 Found\r\nLocation: https://${HOST}/\r\n\r\n`, "V503"],
      ["HTTP/1.1 502 Bad Gateway\r\n\r\n", "V504"],
      ["HTTP/1.1 503 Service Unavailable\r\n\r\n", "V504"],
      ["hang", "V505"],
      ["hang-after", "V505"],
      // A head that never ends.
      ["HTTP/1.1 200 OK\r\nX: ", "V505"],
      ["close", "V506"],
      ["close-after", "V506"],
      ["SSH-2.0-stand-in\r\n\r\n", "V506"],
      [`HTTP/1.1 200 OK\r\nX: ${"x".repeat(20_000)}`, "V506"],
      ["HTTP/1.1 200 OK\r\n\r\nearly bytes", "V506"],
      // Interim answers without end.
      ["HTTP/1.1 100 Continue\r\n\r\n".repeat(1000), "V506"],
    ];
    for (const [behaviour, code] of cases) {
      lines = [];
      proxy.behaviour = behaviour;
      const push = sender({ proxy: through(), timeoutMs: code === "V505" ? 150 : 5000 });
      const outcome = await push.send(device, MESSAGE);
      expect([behaviour, outcome]).toEqual([behaviour, { result: "later", code, status: null }]);
      logged(code);
    }
    lines = [];
    const down = await closedPort();
    expect(await sender({ proxy: through(down) }).send(device, MESSAGE)).toEqual({
      result: "later",
      code: "V507",
      status: null,
    });
    logged("V507");
    expect(service.received).toEqual([]);
    expect(new Set(dialled)).toEqual(new Set([`${LOOPBACK}:${proxy.port}`, `${LOOPBACK}:${down}`]));
  });

  test("R457: an answer that comes through the proxy is the push service's own", async () => {
    for (const [status, result] of [
      [410, "gone"],
      [403, "refused"],
      [503, "later"],
    ] as const) {
      service.answer = () => new Response(null, { status });
      expect(await sender({ proxy: through() }).send(device, MESSAGE)).toMatchObject({
        result,
        status,
      });
    }
    logged("V500", "V501");
  });

  test("R459h: NO_PROXY and the proxy variables of the environment change nothing", async () => {
    const trap = await startProxy(service.port);
    cleanups.push(trap.stop);
    const before = PROXY_VARIABLES.map((name) => [name, process.env[name]] as const);
    try {
      for (const name of PROXY_VARIABLES) {
        process.env[name] =
          name.toLowerCase() === "no_proxy" ? "*" : `http://${LOOPBACK}:${trap.port}`;
      }
      expect((await sender({ proxy: through() }).send(device, MESSAGE)).result).toBe("taken");
      expect(proxy.heads.length).toBe(1);
      proxy.behaviour = "HTTP/1.1 403 Forbidden\r\n\r\n";
      expect((await sender({ proxy: through() }).send(device, MESSAGE)).result).toBe("later");
      expect(service.received.length).toBe(1);
      // Without the setting a send is direct, also when the environment names a proxy.
      delete process.env.NO_PROXY;
      delete process.env.no_proxy;
      expect((await sender().send(device, MESSAGE)).result).toBe("taken");
      expect(dialled.at(-1)).toBe(`${HOST}:443`);
      expect(trap.heads).toEqual([]);
    } finally {
      for (const [name, value] of before) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  test("R459h: every connection is closed once a send ends, answered or not", async () => {
    const sockets: Socket[] = [];
    const dial = (_: string, port: number) => {
      const socket = connect(port, LOOPBACK);
      sockets.push(socket);
      return socket;
    };
    for (const behaviour of ["allow", "hang", "hang-after", "HTTP/1.1 403 Forbidden\r\n\r\n"]) {
      proxy.behaviour = behaviour;
      await sender({ proxy: through(), dial, timeoutMs: 1000 }).send(device, MESSAGE);
      expect([behaviour, sockets.at(-1)?.destroyed]).toEqual([behaviour, true]);
    }
    expect(sockets.length).toBe(4);
    while (proxy.open.size > 0) await new Promise((turn) => setImmediate(turn));
  });
});

test("R450: the module imports nothing but the runtime, the error codes and itself", () => {
  const files = readdirSync(import.meta.dir).filter(
    (f) => f.endsWith(".ts") && !f.includes("test"),
  );
  expect(files.length).toBeGreaterThan(4);
  for (const file of files) {
    const text = readFileSync(`${import.meta.dir}/${file}`, "utf8");
    for (const [, from = ""] of text.matchAll(/\bfrom "([^"]+)"/g)) {
      expect(from).toMatch(/^(?:node:(?:crypto|net|tls)|\.\/[a-z]+|\.\.\/errors\/[a-z]+)$/);
    }
  }
});
