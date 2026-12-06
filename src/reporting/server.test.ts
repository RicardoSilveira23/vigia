import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { connect } from "node:net";
import { networkInterfaces } from "node:os";
import { DEFAULT_LISTEN } from "../config";
import { type RunningServer, startServer } from "./server";
import { type Fixture, fixture } from "./test-support";

let fx: Fixture;
let server: RunningServer | undefined;
beforeEach(() => {
  fx = fixture();
});
afterEach(async () => {
  await server?.stop();
  server = undefined;
  fx.close();
});

function start(address = "127.0.0.1"): RunningServer {
  server = startServer({ address, port: 0, handler: fx.handler(), log: () => {} });
  return server;
}

/** Sends the raw text and returns everything the server answers until it closes. */
function raw(port: number, text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: "127.0.0.1", port });
    let data = "";
    socket.setTimeout(3000, () => socket.destroy(new Error("timeout")));
    socket.on("connect", () => socket.write(text));
    socket.on("data", (chunk) => {
      data += chunk.toString("latin1");
    });
    socket.on("close", () => resolve(data));
    socket.on("error", reject);
  });
}

function statusLine(answer: string): string {
  return answer.split("\r\n")[0] ?? "";
}

describe("listening", () => {
  test("R49: without a listen setting the default is the loopback address", () => {
    expect(DEFAULT_LISTEN.address).toBe("127.0.0.1");
  });

  test("R49: a server on the default address does not accept on the machine's other addresses", async () => {
    const running = start(DEFAULT_LISTEN.address);
    expect(running.hostname).toBe("127.0.0.1");
    const others = Object.values(networkInterfaces())
      .flat()
      .filter((i) => i !== undefined && i.family === "IPv4" && !i.internal)
      .map((i) => i?.address as string);
    if (others.length === 0) return; // nothing to probe on this machine
    for (const host of others) {
      const result = await new Promise<string>((resolve) => {
        const socket = connect({ host, port: running.port });
        socket.setTimeout(2000, () => {
          socket.destroy();
          resolve("timeout");
        });
        socket.on("connect", () => {
          socket.destroy();
          resolve("connected");
        });
        socket.on("error", (error: NodeJS.ErrnoException) => resolve(error.code ?? "error"));
      });
      expect(result).not.toBe("connected");
    }
  });

  test("R49: a configured address other than the default is used", async () => {
    let running: RunningServer;
    try {
      running = start("127.0.0.2");
    } catch {
      console.log("skipped: 127.0.0.2 cannot be bound on this machine");
      return;
    }
    expect(running.hostname).toBe("127.0.0.2");
    const reach = (host: string) =>
      new Promise<string>((resolve) => {
        const socket = connect({ host, port: running.port });
        socket.setTimeout(2000, () => {
          socket.destroy();
          resolve("timeout");
        });
        socket.on("connect", () => {
          socket.destroy();
          resolve("connected");
        });
        socket.on("error", () => resolve("refused"));
      });
    expect(await reach("127.0.0.2")).toBe("connected");
    expect(await reach("127.0.0.1")).not.toBe("connected");
  });

  test("R49: an address that cannot be bound throws", () => {
    const running = start();
    expect(() =>
      startServer({
        address: "127.0.0.1",
        port: running.port,
        handler: fx.handler(),
        log: () => {},
      }),
    ).toThrow();
  });
});

describe("over a socket", () => {
  test("R50: an unlisted Host gets 421 and a listed one is served", async () => {
    const { port } = start();
    const bad = await raw(
      port,
      "GET /health HTTP/1.1\r\nHost: evil.example.com\r\nConnection: close\r\n\r\n",
    );
    expect(statusLine(bad)).toBe("HTTP/1.1 421 Misdirected Request");
    const good = await raw(
      port,
      `GET /health HTTP/1.1\r\nHost: localhost:${port}\r\nConnection: close\r\n\r\n`,
    );
    expect(statusLine(good)).toBe("HTTP/1.1 503 Service Unavailable");
    const v6 = await raw(
      port,
      `GET /health HTTP/1.1\r\nHost: [::1]:${port}\r\nConnection: close\r\n\r\n`,
    );
    expect(statusLine(v6)).toMatch(/^HTTP\/1\.1 503/);
  });

  test("R50: a request with no Host header gets 421, or the runtime's own tiny 400, never site data", async () => {
    const { port } = start();
    const answer = await raw(port, "GET / HTTP/1.1\r\nConnection: close\r\n\r\n");
    expect(statusLine(answer)).toMatch(/^HTTP\/1\.1 (421|400) /);
    expect(answer).not.toContain("example.com");
    expect(answer.split("\r\n\r\n")[1]?.length ?? 0).toBeLessThan(300);
    const old = await raw(port, "GET / HTTP/1.0\r\n\r\n");
    expect(statusLine(old)).toMatch(/^HTTP\/1\.[01] (421|400) /);
    expect(old).not.toContain("example.com");
  });

  test("R53: answers made by the runtime before the application sees the request carry no site data", async () => {
    // Pinned as observed: the runtime may refuse these itself, without the application's headers.
    const { port } = start();
    const long = await raw(
      port,
      `GET /${"a".repeat(20_000)} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`,
    );
    const big = await raw(
      port,
      `POST / HTTP/1.1\r\nHost: localhost\r\nContent-Length: 200000\r\nConnection: close\r\n\r\n${"a".repeat(200_000)}`,
    );
    for (const answer of [long, big]) {
      expect(statusLine(answer)).toMatch(/^HTTP\/1\.1 [45][0-9][0-9] /);
      expect(answer).not.toContain("example.com");
      expect(answer).not.toContain("hourly_totals");
      expect(answer.split("\r\n\r\n")[1]?.length ?? 0).toBeLessThan(300);
    }
  });

  test("R51: POST gets 405 with Allow, and HEAD has the headers of GET and no body", async () => {
    const { port } = start();
    const post = await raw(
      port,
      `POST /status HTTP/1.1\r\nHost: localhost\r\nContent-Length: 3\r\nConnection: close\r\n\r\nabc`,
    );
    expect(statusLine(post)).toBe("HTTP/1.1 405 Method Not Allowed");
    expect(post.toLowerCase()).toContain("allow: get, head");
    const head = await raw(
      port,
      "HEAD /status HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
    );
    const get = await raw(
      port,
      "GET /status HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
    );
    expect(statusLine(head)).toBe("HTTP/1.1 200 OK");
    expect(head.split("\r\n\r\n")[1]).toBe("");
    expect(get.split("\r\n\r\n")[1]).toContain("<title>Collection status - Vigia</title>");
    const headers = (text: string) =>
      (text.split("\r\n\r\n")[0] ?? "")
        .split("\r\n")
        .slice(1)
        .filter((line) => !/^date:/i.test(line))
        .map((line) => line.toLowerCase())
        .sort();
    expect(headers(head)).toEqual(headers(get));
  });

  test("R53: the headers arrive over the socket, on a 200 and on a 404", async () => {
    const { port } = start();
    for (const path of ["/", "/nothing"]) {
      const answer = (
        await raw(port, `GET ${path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`)
      ).toLowerCase();
      expect(answer).toContain("content-security-policy: default-src 'self'");
      expect(answer).toContain("frame-ancestors 'none'");
      expect(answer).toContain("x-content-type-options: nosniff");
      expect(answer).toContain("referrer-policy: no-referrer");
    }
  });

  test("R219: a handler that throws answers 500 with its code and logs one line naming nothing of the request", async () => {
    const lines: string[] = [];
    server = startServer({
      address: "127.0.0.1",
      port: 0,
      handler: () => {
        throw new Error("secret-detail-do-not-print");
      },
      log: (line) => lines.push(line),
    });
    const response = await fetch(`http://127.0.0.1:${server.port}/private-path?token=hunter2`);
    const body = await response.text();
    expect(response.status).toBe(500);
    expect(body).toContain("<p>Something went wrong (V306).</p>");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^V306 /);
    for (const text of ["secret-detail", "private-path", "hunter2", "127.0.0.1"]) {
      expect(lines[0]).not.toContain(text);
    }
  });

  test("R219: a log that throws still leaves the coded 500", async () => {
    server = startServer({
      address: "127.0.0.1",
      port: 0,
      handler: () => {
        throw new Error("handler failed");
      },
      log: () => {
        throw new Error("log failed");
      },
    });
    const response = await fetch(`http://127.0.0.1:${server.port}/`);
    expect(response.status).toBe(500);
    expect(await response.text()).toContain("<p>Something went wrong (V306).</p>");
  });
});
