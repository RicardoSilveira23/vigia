// The driver's limits, against a stand-in for the browser that answers only what it is told to.

import { afterAll, describe, expect, test } from "bun:test";
import { Page } from "./browser";

const silent = new Set(["Runtime.evaluate"]);
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request, self) => (self.upgrade(request) ? undefined : new Response(null)),
  websocket: {
    message(socket, text) {
      const { id, method } = JSON.parse(String(text)) as { id: number; method: string };
      if (!silent.has(method)) socket.send(JSON.stringify({ id, result: {} }));
    },
  },
});
afterAll(() => server.stop(true));

/** What a step failed with, and how long it took to. */
async function failure(step: Promise<unknown>): Promise<{ message: string; ms: number }> {
  const start = performance.now();
  const message = await step.then(
    () => "no failure",
    (error: Error) => error.message,
  );
  return { message, ms: performance.now() - start };
}

// Only the silent step has a short limit: everything that is answered gets room, for a busy machine.
const ROOM = 50_000;
const open = () => Page.open(`ws://127.0.0.1:${server.port}`, ROOM);

describe("a step of the browser", () => {
  test("#436: one that never ends fails at the page's limit and names itself", async () => {
    const page = await open();
    page.stepMs = 300;
    const step = await failure(page.evaluate("1"));
    expect(step.message).toBe("timed out: Runtime.evaluate");
    expect(step.ms).toBeGreaterThan(250);
    // The page still takes steps after it.
    expect(await page.send("Page.enable", {}, ROOM)).toEqual({});
    page.close();
  }, 60_000);

  test("#436: a limit given to a step wins over the page's", async () => {
    const page = await open();
    const step = await failure(page.evaluate("1", 100));
    expect(step.message).toBe("timed out: Runtime.evaluate");
    page.close();
  }, 60_000);
});
