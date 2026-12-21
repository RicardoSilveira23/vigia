import { describe, expect, test } from "bun:test";
import { deliverAt, startSlowLink } from "./slow-link";

const LINK = { rttMs: 80, bytesPerMs: 1000 };

describe("the slow link", () => {
  test("R47: a chunk waits for the link, then its size, then half the round trip", () => {
    expect(deliverAt(100, 0, 5000, LINK)).toEqual({ freeAt: 105, at: 145 });
    // The link is still busy until 200.
    expect(deliverAt(100, 200, 1000, LINK)).toEqual({ freeAt: 201, at: 241 });
  });

  test("R47: an answer arrives whole and no sooner than the round trips it takes", async () => {
    const body = "x".repeat(200_000);
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(body) });
    const link = await startSlowLink(`http://127.0.0.1:${server.port}`, LINK);
    try {
      const start = performance.now();
      expect(await (await fetch(link.url)).text()).toBe(body);
      // Two round trips (the connection, the request) and 200 ms of bytes.
      expect(performance.now() - start).toBeGreaterThan(330);
      expect(link.taken()).toBeGreaterThan(body.length);
      expect(link.taken()).toBe(0);
    } finally {
      await link.stop();
      await server.stop(true);
    }
  });
});
