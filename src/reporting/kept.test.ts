import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createLogger } from "../errors/logger";
import { createHealth } from "../health/health";
import { openStore } from "../store";
import { createDashboard, PAGE_HEADER } from "./server";

// What the server and the worker's file say about the screens kept on a device; how they are kept
// and shown is driven in a browser by `bun run kept`.

const ORIGIN = "http://127.0.0.1:8081";
const NOW = Date.UTC(2026, 11, 18, 14, 5);
const source = (name: string) => readFileSync(join(import.meta.dir, "assets", name), "utf8");

function dashboard(preview = false) {
  const store = openStore(":memory:", { now: () => 0 });
  store.addSite("example.com", NOW - 86_400_000);
  const log = createLogger({ write: () => {}, now: () => new Date(NOW) });
  const health = createHealth(
    { storeReachable: () => true, lastHitAt: () => null, dropsToday: () => ({}) },
    log,
  );
  const answer = createDashboard({
    store,
    timeZone: "UTC",
    now: () => NOW,
    health,
    log,
    preview,
    ingestOrigin: "https://count.example.com",
  });
  return (path: string, init: RequestInit = {}) =>
    answer(
      new Request(`${ORIGIN}${path}`, {
        ...init,
        headers: { host: "127.0.0.1:8081", "sec-fetch-site": "same-origin" },
      }),
    );
}

describe("the mark on a page answer", () => {
  test("R472: every page answer carries it, whatever its status", async () => {
    const ask = dashboard();
    const refused = { method: "POST", body: new URLSearchParams({ host: "no name" }) };
    for (const [path, status, init] of [
      ["/", 200, {}],
      ["/", 200, { method: "HEAD" }],
      ["/sites/example.com", 200, {}],
      ["/add", 200, {}],
      ["/nowhere", 404, {}],
      ["/add", 422, refused],
    ] as const) {
      const answer = await ask(path, init);
      expect(answer.status).toBe(status);
      expect(answer.headers.get(PAGE_HEADER)).toBe("1");
    }
  });

  test("R472: no other answer carries it", async () => {
    const ask = dashboard();
    const post = { method: "POST", body: "{}" };
    for (const [path, init] of [
      ["/worker.js", {}],
      ["/assets/app.css", {}],
      ["/health", {}],
      ["/notifications", {}],
      ["/notifications/key", post],
      ["/sites/nowhere.example.com/remove", post],
    ] as const)
      expect((await ask(path, init)).headers.has(PAGE_HEADER)).toBe(false);
  });

  test("R472: the page script and the worker read the same one", () => {
    for (const name of ["app.js", "worker.js"])
      expect(source(name)).toContain(`const PAGE_HEADER = "${PAGE_HEADER}";`);
  });
});

describe("sample data", () => {
  test("R476: a page of sample data says so to the script, another does not", async () => {
    expect(await (await dashboard(true)("/")).text()).toContain('<html lang="en" data-sample>');
    expect(await (await dashboard()("/")).text()).toContain('<html lang="en">');
  });
});

describe("the worker's file", () => {
  type Listener = (event: Record<string, unknown>) => void;
  /** Runs it in a browser with navigation preload, on a stand-in for its global scope. */
  function worker() {
    const listeners = new Map<string, Listener>();
    const calls: string[] = [];
    const note = (name: string) => async () => void calls.push(name);
    const self = {
      location: { origin: ORIGIN },
      addEventListener: (name: string, listener: Listener) => void listeners.set(name, listener),
      registration: { navigationPreload: { enable: note("preload") } },
      clients: { claim: note("claim") },
      skipWaiting: note("skip"),
    };
    // No store: it cannot be opened, so nothing kept is found.
    new Function("self", "indexedDB", source("worker.js"))(self, {
      open: () => {
        throw new Error("no store");
      },
    });
    return { listeners, calls };
  }

  /** Sends one request through the worker; what it answered with, if it answered. */
  function ask(request: Record<string, unknown>, more: Record<string, unknown> = {}) {
    const answers: Promise<Response>[] = [];
    worker().listeners.get("fetch")?.({
      request: { method: "GET", url: `${ORIGIN}/`, ...request },
      clientId: "page",
      resultingClientId: "next",
      waitUntil: () => {},
      respondWith: (answer: Promise<Response>) => void answers.push(answer),
      ...more,
    });
    return answers[0];
  }

  test("R470: a new version takes over at once, with navigation preload on", async () => {
    const { listeners, calls } = worker();
    listeners.get("install")?.({});
    const waits: Promise<unknown>[] = [];
    listeners.get("activate")?.({ waitUntil: (p: Promise<unknown>) => void waits.push(p) });
    await Promise.all(waits);
    expect(calls).toEqual(["skip", "preload", "claim"]);
  });

  test("R470a: it answers a page load made with GET and leaves every other request alone", () => {
    const load = { mode: "navigate", destination: "document" };
    const preloadResponse = Promise.resolve(new Response(""));
    expect(ask(load, { preloadResponse })).toBeDefined();
    for (const request of [
      { ...load, method: "POST" },
      { ...load, method: "HEAD" },
      { mode: "navigate", destination: "iframe" },
      { mode: "cors", destination: "" },
      { mode: "no-cors", destination: "style", url: `${ORIGIN}/assets/app.css?v=1` },
    ])
      expect(ask(request)).toBeUndefined();
  });

  test("R470a: without a kept screen, or a store, the browser's own answer is passed on as it is", async () => {
    const load = { mode: "navigate", destination: "document" };
    for (const own of [new Response("x", { status: 200 }), new Response("no", { status: 403 })])
      expect(await ask(load, { preloadResponse: Promise.resolve(own) })).toBe(own);
  });
});
