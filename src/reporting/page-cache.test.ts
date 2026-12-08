import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createPageCache, PAGE_CACHE_BYTES, type PageCache, stringBytes } from "./page-cache";
import type { ReportingStore } from "./read-store";
import { seedTraffic } from "./seed";
import { type Fixture, fixture, request } from "./test-support";

const SITE = "example.com";
const HOUR_MS = 3_600_000;

describe("the page cache", () => {
  test("R286: a kept page is served again in the same generation", () => {
    const cache = createPageCache<string>();
    expect(cache.get("g1", "/a")).toBeNull();
    cache.set("g1", "/a", "page a", 12);
    expect(cache.get("g1", "/a")).toBe("page a");
    expect(cache.get("g1", "/b")).toBeNull();
  });

  test("R286: a new generation empties the cache", () => {
    const cache = createPageCache<string>();
    cache.set("g1", "/a", "page a", 12);
    expect(cache.get("g2", "/a")).toBeNull();
    expect(cache.size).toEqual({ bytes: 0, entries: 0 });
    // The old generation does not come back either.
    expect(cache.get("g1", "/a")).toBeNull();
  });

  test("R286: the cap is 32 MB, the oldest pages go first, and a page larger than the cap is not kept", () => {
    expect(PAGE_CACHE_BYTES).toBe(32 * 1024 * 1024);
    const cache = createPageCache<string>(100);
    // Each entry takes its bytes and two bytes for its one-letter key.
    cache.set("g", "a", "A", 40);
    cache.set("g", "b", "B", 40);
    expect(cache.size).toEqual({ bytes: 84, entries: 2 });
    // A hit does not make a page younger: the order is the order pages were kept in.
    expect(cache.get("g", "a")).toBe("A");
    cache.set("g", "c", "C", 40);
    expect(cache.get("g", "a")).toBeNull();
    expect(cache.get("g", "b")).toBe("B");
    expect(cache.get("g", "c")).toBe("C");
    expect(cache.size.bytes).toBeLessThanOrEqual(100);
    cache.set("g", "d", "D", 99);
    expect(cache.get("g", "d")).toBeNull();
    expect(cache.size).toEqual({ bytes: 84, entries: 2 });
    // Keeping a page again replaces it and counts it once.
    cache.set("g", "b", "B2", 10);
    expect(cache.size).toEqual({ bytes: 54, entries: 2 });
    expect(cache.get("g", "b")).toBe("B2");
  });

  test("R286: a string is counted at two bytes a code unit", () => {
    expect(stringBytes("")).toBe(0);
    expect(stringBytes("abc")).toBe(6);
  });
});

describe("pages kept by the handler", () => {
  let fx: Fixture;
  let reads: number;
  let failNext: boolean;
  let cache: PageCache<never>;

  beforeEach(() => {
    fx = fixture();
    reads = 0;
    failNext = false;
    cache = createPageCache();
    seedTraffic(fx.store, {
      sites: [SITE],
      from: new Date("2023-12-01T00:00:00Z"),
      to: new Date("2024-01-15T12:00:00Z"),
    });
    fx.run({ dataset: "hourly_totals" });
  });
  afterEach(() => fx.close());

  /** The reading store, counting every read a page makes; the generation's own read is not counted. */
  function counted(): ReportingStore {
    return new Proxy(fx.reading, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver);
        if (typeof value !== "function" || key === "lastRunId") return value;
        return (...args: unknown[]) => {
          reads++;
          if (failNext) {
            failNext = false;
            throw new Error("the store failed");
          }
          return value.apply(target, args);
        };
      },
    });
  }

  const handler = () => fx.handler({ store: counted(), pages: cache as PageCache<never> });
  const get = (path: string, init?: Parameters<typeof request>[1]) =>
    handler()(request(path, init));

  test("R286: a page asked for again in the same hour and run is served from memory, the same bytes as a fresh render", async () => {
    const first = await get(`/site/${SITE}?range=7d`).text();
    expect(reads).toBeGreaterThan(0);
    reads = 0;
    const again = get(`/site/${SITE}?range=7d`);
    expect(again.status).toBe(200);
    expect(await again.text()).toBe(first);
    expect(reads).toBe(0);
    // Without a cache the page renders to the same bytes.
    const fresh = fx.handler()(request(`/site/${SITE}?range=7d`));
    expect(await fresh.text()).toBe(first);
    // Another query is another page.
    await get(`/site/${SITE}?range=30d`).text();
    expect(reads).toBeGreaterThan(0);
  });

  test("R286: the headers and the reader's theme are those of a fresh answer", async () => {
    await get("/").text();
    reads = 0;
    const dark = get("/", { cookie: "vigia-theme=dark" });
    const plain = get("/");
    const head = get("/", { method: "HEAD" });
    expect(reads).toBe(0);
    const freshDark = fx.handler()(request("/", { cookie: "vigia-theme=dark" }));
    const darkBody = await dark.text();
    expect(darkBody).toContain('<html lang="en" class="dark">');
    expect(darkBody).toBe(await freshDark.text());
    expect([...dark.headers]).toEqual([...freshDark.headers]);
    expect(await plain.text()).not.toContain('class="dark"');
    expect(await head.text()).toBe("");
    expect(head.headers.get("content-length")).toBe(plain.headers.get("content-length"));
  });

  test("R286: a new run in the store, of any dataset, clears the kept pages", async () => {
    await get("/").text();
    reads = 0;
    fx.run({ dataset: "daily_paths", outcome: "failed", reason: "x" });
    await get("/").text();
    expect(reads).toBeGreaterThan(0);
  });

  test("R286: a new UTC hour clears the kept pages, as ranges and today's figures move with it", async () => {
    await get("/").text();
    reads = 0;
    await fx.clock.sleep(30 * 60_000);
    await get("/").text();
    expect(reads).toBe(0);
    await fx.clock.sleep(HOUR_MS);
    await get("/").text();
    expect(reads).toBeGreaterThan(0);
  });

  test("R286: error pages, redirects and failures are never kept", async () => {
    for (const path of [
      "/site/unknown.example.com",
      `/site/${SITE}?range=nope`,
      "/nowhere",
      `/site/${SITE}?tab=visitors`,
      `/site/${SITE}?site=${SITE}`,
    ]) {
      const status = get(path).status;
      expect([path, status === 200]).toEqual([path, false]);
    }
    expect(cache.size.entries).toBe(0);
    failNext = true;
    expect(get("/").status).toBe(500);
    expect(cache.size.entries).toBe(0);
    reads = 0;
    expect(get("/").status).toBe(200);
    expect(reads).toBeGreaterThan(0);
    expect(cache.size.entries).toBe(1);
  });

  test("R286: the health and status pages and the assets are answered fresh each time", async () => {
    get("/status");
    get("/health");
    get("/assets/vigia.js");
    expect(cache.size.entries).toBe(0);
  });
});
