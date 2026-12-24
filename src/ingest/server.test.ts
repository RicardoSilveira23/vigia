// Integration: the real listener on a random port over a real temporary store.
import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { createLogger } from "../errors/logger";
import {
  type CountedHit,
  type Dimension,
  openStore,
  PAIR_KINDS,
  type Store,
  withPairs,
} from "../store";
import { MAX_BODY_BYTES } from "./body";
import type { Clock } from "./clock";
import { DISTINCT_LIMITS, OTHER } from "./rules";
import { compileScript } from "./script";
import { type Ingest, startIngest } from "./server";
import { addSite, removeSite } from "./sites";

const T0 = Date.UTC(2026, 5, 1, 10, 0);
const DAY = "2026-06-01";
const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const SCRIPT_SOURCE = "/* test beacon */ (function(){ var a = 1; return a; })();\n".repeat(4);

class FakeClock implements Clock {
  at = T0;
  broken = false;
  now(): number {
    if (this.broken) throw new Error("clock failed");
    return this.at;
  }
}

let dir: string;
let store: Store;
let siteId: number;
let clock: FakeClock;
let lines: string[];
let ingest: Ingest | null;
let failWrites: boolean;
let failCheckpoints: boolean;

function failingStore(inner: Store): Store {
  return new Proxy(inner, {
    get(target, key, receiver) {
      if ((key === "applyBatch" && failWrites) || (key === "checkpoint" && failCheckpoints)) {
        return () => {
          throw new Error("disk I/O error");
        };
      }
      const value = Reflect.get(target, key, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

function start(): Ingest {
  ingest = startIngest({
    store: failingStore(store),
    log: createLogger({ write: (l) => lines.push(l), now: () => new Date(T0) }),
    timeZone: "UTC",
    port: 0,
    hostname: "127.0.0.1",
    addressHeader: "x-client",
    countryHeader: "x-country",
    clock,
    script: compileScript(SCRIPT_SOURCE),
    // The tests flush by hand.
    flushMs: 3_600_000,
  });
  return ingest;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-ingest-"));
  store = openStore(join(dir, "vigia.db"));
  siteId = store.addSite("example.com", 0).id;
  store.addSite("example.org", 0);
  clock = new FakeClock();
  lines = [];
  ingest = null;
  failWrites = false;
  failCheckpoints = false;
});

afterEach(async () => {
  await ingest?.stop();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

function base(): string {
  if (ingest === null) throw new Error("not started");
  return `http://127.0.0.1:${ingest.port}`;
}

interface HitOptions {
  page?: string;
  title?: string;
  referrer?: string;
  width?: string;
  origin?: string | null;
  client?: string;
  userAgent?: string;
  country?: string;
  extra?: Record<string, string>;
}

function body(o: HitOptions = {}): string {
  return new URLSearchParams({
    p: o.page ?? "https://example.com/hello",
    t: o.title ?? "Hello",
    r: o.referrer ?? "",
    w: o.width ?? "1280",
  }).toString();
}

function headers(o: HitOptions): Record<string, string> {
  const h: Record<string, string> = {
    "content-type": "text/plain;charset=UTF-8",
    "user-agent": o.userAgent ?? UA,
    "x-client": o.client ?? "192.0.2.10",
    ...o.extra,
  };
  const origin = o.origin === undefined ? "https://example.com" : o.origin;
  if (origin !== null) h.origin = origin;
  if (o.country !== undefined) h["x-country"] = o.country;
  return h;
}

function post(o: HitOptions = {}, text = body(o)): Promise<Response> {
  return fetch(`${base()}/count`, { method: "POST", headers: headers(o), body: text });
}

function pixel(query: string, referer: string | null, o: HitOptions = {}): Promise<Response> {
  const h = headers({ ...o, origin: null });
  if (referer !== null) h.referer = referer;
  return fetch(`${base()}/count.gif?${query}`, { headers: h });
}

/** Status, headers but Date, and body bytes: what a client can tell apart. */
async function shape(response: Response) {
  const h = [...response.headers].filter(([k]) => k !== "date");
  return {
    status: response.status,
    headers: h,
    body: [...new Uint8Array(await response.arrayBuffer())],
  };
}

function figures(dimension: Dimension): Record<string, number> {
  const rows = store.dayBreakdown({ siteId, from: DAY, to: DAY }, dimension);
  return Object.fromEntries(rows.map((r) => [r.name, r.pageViews]));
}

function total(): { pageViews: number; visits: number } {
  const [day] = store.days({ siteId, from: DAY, to: DAY });
  return { pageViews: day?.pageViews ?? 0, visits: day?.visits ?? 0 };
}

describe("ingest routes", () => {
  test("R8: /count.js is served compressed as asked, with an ETag and a day's cache", async () => {
    start();
    const forms: [string | null, string | null][] = [
      ["br, gzip", "br"],
      ["gzip", "gzip"],
      ["br;q=0, gzip", "gzip"],
      [null, null],
    ];
    let etag: string | null = null;
    for (const [accept, encoding] of forms) {
      const res = await fetch(`${base()}/count.js`, {
        headers:
          accept === null ? { "accept-encoding": "identity" } : { "accept-encoding": accept },
        decompress: false,
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-encoding")).toBe(encoding);
      expect(res.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
      expect(res.headers.get("cache-control")).toBe("public, max-age=86400");
      expect(res.headers.get("vary")).toBe("Accept-Encoding");
      etag ??= res.headers.get("etag");
      expect(res.headers.get("etag")).toBe(etag);
      const bytes = Buffer.from(await res.arrayBuffer());
      const plain =
        encoding === "br"
          ? brotliDecompressSync(bytes)
          : encoding === "gzip"
            ? gunzipSync(bytes)
            : bytes;
      expect(plain.toString("utf8")).toBe(SCRIPT_SOURCE);
      if (encoding !== null) expect(bytes.byteLength).toBeLessThan(SCRIPT_SOURCE.length);
    }
    expect(etag).toMatch(/^W\/"[A-Za-z0-9_-]+"$/);
    const again = await fetch(`${base()}/count.js`, { headers: { "if-none-match": etag ?? "" } });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe("");
  });

  test("R10, I3: every other path or method gets 404 with an empty body", async () => {
    start();
    const tries: [string, string][] = [
      ["GET", "/"],
      ["GET", "/count"],
      ["POST", "/count.js"],
      ["POST", "/count.gif"],
      ["PUT", "/count"],
      ["DELETE", "/count"],
      ["OPTIONS", "/count"],
      ["HEAD", "/count.js"],
      ["GET", "/health"],
      ["GET", "/count.js/"],
      ["GET", "/COUNT.JS"],
      ["GET", "/count.gif/x"],
      ["GET", "/../vigia.db"],
    ];
    for (const [method, path] of tries) {
      const res = await fetch(`${base()}${path}`, { method });
      expect(`${method} ${path} ${res.status}`).toBe(`${method} ${path} 404`);
      expect(await res.text()).toBe("");
    }
  });

  test("R11, R12: a hit from an unlisted host answers exactly like a listed one", async () => {
    start();
    const listed = await shape(await post());
    const unlisted = await shape(
      await post({
        page: "https://unlisted.example.net/a",
        origin: "https://unlisted.example.net",
      }),
    );
    const wrongOrigin = await shape(
      await post({ page: "https://example.com/b", origin: "https://example.org" }),
    );
    const noOrigin = await shape(await post({ page: "https://example.com/c", origin: null }));
    const bot = await shape(await post({ page: "https://example.com/d", userAgent: "curl/8.0" }));
    expect(listed.status).toBe(204);
    expect(listed.body).toEqual([]);
    for (const other of [unlisted, wrongOrigin, noOrigin, bot]) expect(other).toEqual(listed);
    expect(ingest?.flush()).toBe(true);
    expect(total()).toEqual({ pageViews: 1, visits: 1 });
    expect(figures("page")).toEqual({ "/hello": 1 });
  });

  test("R7, R12: the pixel counts from Referer and answers 200 with a 1x1 GIF either way", async () => {
    start();
    const full = `${body({ page: "https://example.com/full" })}`;
    const counted = await shape(await pixel(full, "https://example.com/full"));
    const bare = await shape(await pixel("p=%2Fbare%3Fx%3D1", "https://example.com/bare?x=1"));
    const otherSite = await shape(await pixel(full, "https://unlisted.example.net/"));
    const noReferer = await shape(await pixel("p=%2Fnone", null));
    expect(counted.status).toBe(200);
    expect(counted.headers).toContainEqual(["content-type", "image/gif"]);
    expect(counted.body.slice(0, 6)).toEqual([...Buffer.from("GIF89a")]);
    for (const other of [bare, otherSite, noReferer]) expect(other).toEqual(counted);
    expect(ingest?.flush()).toBe(true);
    expect(figures("page")).toEqual({ "/full": 1, "/bare": 1 });
    expect(figures("size")).toEqual({ Laptop: 1, Unknown: 1 });
    const bad = await pixel("p=nopath", "https://example.com/");
    expect(bad.status).toBe(400);
  });

  test("R13: a body of 2,049 bytes gets 413, also without a length; one that does not parse gets 400", async () => {
    start();
    const big = "x".repeat(MAX_BODY_BYTES + 1);
    expect((await post({}, big)).status).toBe(413);
    const streamed = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 3; i++) controller.enqueue(new Uint8Array(1000).fill(120));
        controller.close();
      },
    });
    const chunked = await fetch(`${base()}/count`, {
      method: "POST",
      headers: headers({}),
      body: streamed,
    });
    expect(chunked.status).toBe(413);
    const atLimit = await post({}, "x".repeat(MAX_BODY_BYTES));
    expect(atLimit.status).toBe(400);
    for (const text of [
      "",
      "{}",
      "p=https%3A%2F%2Fexample.com%2F",
      `${body()}&x=1`,
      `${body()}&w=1`,
    ]) {
      expect((await post({}, text)).status).toBe(400);
    }
    const notUtf8 = await fetch(`${base()}/count`, {
      method: "POST",
      headers: headers({}),
      body: new Uint8Array([0x70, 0x3d, 0xff, 0xfe]),
    });
    expect(notUtf8.status).toBe(400);
    const longPixel = await pixel(`p=/${"a".repeat(5000)}`, "https://example.com/");
    expect(longPixel.status).toBe(414);
    expect(ingest?.flush()).toBe(true);
    expect(total().pageViews).toBe(0);
  });

  test("R15: the 61st hit in 60 s from one client gets 429; others and later hits are taken", async () => {
    start();
    for (let i = 0; i < 60; i++) {
      const res = await post({ page: `https://example.com/p${i}` });
      expect(res.status).toBe(204);
    }
    const limited = await post({ page: "https://example.com/over" });
    expect(limited.status).toBe(429);
    expect(await limited.text()).toBe("");
    expect((await pixel("p=%2Fover", "https://example.com/")).status).toBe(429);
    expect((await post({ page: "https://example.com/other", client: "192.0.2.99" })).status).toBe(
      204,
    );
    clock.at += 60_000;
    expect((await post({ page: "https://example.com/later" })).status).toBe(204);
  });

  test("R20: address and country come from the configured headers", async () => {
    start();
    await post({ client: "198.51.100.1", country: "pt" });
    await post({ client: "198.51.100.2", country: "XX" });
    await post({ client: "2001:db8::1, 10.0.0.1" });
    expect(ingest?.flush()).toBe(true);
    expect(total()).toEqual({ pageViews: 3, visits: 3 });
    expect(figures("country")).toEqual({ PT: 1, Unknown: 2 });
  });

  test("R21: past the day's distinct pages and campaigns, new values count under Other", async () => {
    const hits: CountedHit[] = [];
    for (let i = 0; i < DISTINCT_LIMITS.pages; i++) {
      hits.push(
        withPairs({
          siteId,
          at: T0 - 60_000,
          siteVisit: false,
          pageVisit: false,
          page: `/seed${i}`,
          referrer: "",
          campaign: i < DISTINCT_LIMITS.campaigns ? `c${i}` : "",
          browser: "Chrome",
          system: "Linux",
          size: "Laptop",
          country: "Unknown",
        }),
      );
    }
    store.applyBatch({ hits });
    start();
    await post({ page: "https://example.com/new?utm_campaign=fresh", client: "203.0.113.1" });
    await post({ page: "https://example.com/seed5?utm_campaign=c7", client: "203.0.113.2" });
    expect(ingest?.flush()).toBe(true);
    const pages = figures("page");
    expect(pages[OTHER]).toBe(1);
    expect(pages["/new"]).toBeUndefined();
    expect(pages["/seed5"]).toBe(2);
    const campaigns = figures("campaign");
    expect(campaigns[OTHER]).toBe(1);
    expect(campaigns.c7).toBe(2);
  });

  test("R25: a store that refuses writes gives 503 and one log line; the listener keeps serving", async () => {
    start();
    expect((await post({ page: "https://example.com/before" })).status).toBe(204);
    failWrites = true;
    expect(ingest?.flush()).toBe(false);
    const refused = await post({ page: "https://example.com/during" });
    expect(refused.status).toBe(503);
    expect(await refused.text()).toBe("");
    expect(ingest?.flush()).toBe(false);
    expect((await fetch(`${base()}/count.js`)).status).toBe(200);
    expect(lines.filter((l) => l.includes(" error "))).toHaveLength(1);
    expect(lines[0]).toContain("V101");
    expect(await ingest?.health.storeReachable()).toBe(false);
    failWrites = false;
    expect(ingest?.flush()).toBe(true);
    expect(total()).toEqual({ pageViews: 1, visits: 1 });
    expect((await post({ page: "https://example.com/after" })).status).toBe(204);
    expect(ingest?.flush()).toBe(true);
    expect(total()).toEqual({ pageViews: 2, visits: 1 });
    expect(await ingest?.health.storeReachable()).toBe(true);
  });

  test("R27: accepted hits wait for the batch, and a clean stop writes them", async () => {
    const running = start();
    for (let i = 0; i < 5; i++) await post({ page: `https://example.com/s${i}` });
    expect(total().pageViews).toBe(0);
    await running.stop();
    ingest = null;
    expect(total()).toEqual({ pageViews: 5, visits: 1 });
    expect(Object.keys(figures("page"))).toHaveLength(5);
  });

  test("R27: the timer writes the batch about once a second", async () => {
    ingest = startIngest({
      store,
      log: createLogger({ write: (l) => lines.push(l), now: () => new Date() }),
      timeZone: "UTC",
      port: 0,
      hostname: "127.0.0.1",
      addressHeader: null,
      countryHeader: null,
      clock,
      script: compileScript(SCRIPT_SOURCE),
      flushMs: 50,
    });
    expect((await post()).status).toBe(204);
    expect(total().pageViews).toBe(0);
    await Bun.sleep(200);
    expect(total().pageViews).toBe(1);
  });

  test("R28: drops are counted today by reason", async () => {
    start();
    await post({ page: "https://unlisted.example.net/", origin: "https://unlisted.example.net" });
    await post({ userAgent: "Googlebot/2.1 (+http://www.google.com/bot.html)" });
    await post({ page: "https://example.com/s", referrer: "https://semalt.com/" });
    await post({ page: "https://example.com/robots.txt" });
    await post({ page: "https://example.com/twice" });
    await post({ page: "https://example.com/twice" });
    await post({}, "nonsense=1");
    const drops = await ingest?.health.dropsToday();
    expect(drops).toMatchObject({
      origin: 1,
      bot: 1,
      spam: 1,
      path: 1,
      reload: 1,
      bound: 1,
      limit: 0,
    });
    expect(await ingest?.health.lastHitAt()).toBe(T0);
    clock.at += 86_400_000;
    expect(await ingest?.health.dropsToday()).toMatchObject({ origin: 0, bot: 0, reload: 0 });
  });

  test("R60: a port in use stops the start with V200", async () => {
    const running = start();
    expect(() =>
      startIngest({
        store,
        log: createLogger({ write: (l) => lines.push(l), now: () => new Date() }),
        timeZone: "UTC",
        port: running.port,
        hostname: "127.0.0.1",
        addressHeader: null,
        countryHeader: null,
        clock,
        script: compileScript(SCRIPT_SOURCE),
      }),
    ).toThrow();
    expect(lines.some((l) => l.includes("V200"))).toBe(true);
  });

  test("R61, I1: nothing is logged per hit, and never an address or a user agent", async () => {
    start();
    for (let i = 0; i < 5; i++)
      await post({ page: `https://example.com/l${i}`, client: "198.51.100.77" });
    await post({}, "x".repeat(3000));
    failWrites = true;
    ingest?.flush();
    await post({ client: "198.51.100.77" });
    const text = lines.join("\n");
    expect(lines.length).toBeLessThanOrEqual(1);
    expect(text).not.toContain("198.51.100.77");
    expect(text).not.toContain("Chrome");
    expect(text).not.toContain("example.com");
  });
});

function dayTotal(day: string): { pageViews: number; visits: number } {
  const [row] = store.days({ siteId, from: day, to: day });
  return { pageViews: row?.pageViews ?? 0, visits: row?.visits ?? 0 };
}

function seenRows(): number {
  const db = new Database(join(dir, "vigia.db"), { readonly: true });
  try {
    return (db.query("SELECT count(*) AS n FROM seen").get() as { n: number }).n;
  } finally {
    db.close();
  }
}

const LATE = Date.UTC(2026, 5, 1, 23, 59, 50);
const NEXT = Date.UTC(2026, 5, 2, 0, 0, 5);

describe("ingest under attack and failure", () => {
  test("R15, R20: a client writing its own X-Forwarded-For entries is still limited by the proxy's", async () => {
    start();
    for (let i = 0; i < 60; i++) {
      const res = await post({
        page: `https://example.com/x${i}`,
        client: `198.51.100.${i}, 203.0.113.7`,
      });
      expect(res.status).toBe(204);
    }
    const res = await post({
      page: "https://example.com/x60",
      client: "198.51.100.60, 203.0.113.7",
    });
    expect(res.status).toBe(429);
    expect(ingest?.flush()).toBe(true);
    expect(total()).toEqual({ pageViews: 60, visits: 1 });
  });

  test("R25: a write that fails while a body is being read gets 503, and the visit is not counted twice", async () => {
    start();
    expect((await post({ page: "https://example.com/first" })).status).toBe(204);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const encoder = new TextEncoder();
    const text = body({ page: "https://example.com/second" });
    const slow = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(encoder.encode(text.slice(0, 10)));
        await held;
        controller.enqueue(encoder.encode(text.slice(10)));
        controller.close();
      },
    });
    const pending = fetch(`${base()}/count`, { method: "POST", headers: headers({}), body: slow });
    await Bun.sleep(100);
    failWrites = true;
    expect(ingest?.flush()).toBe(false);
    release();
    expect((await pending).status).toBe(503);
    failWrites = false;
    expect(ingest?.flush()).toBe(true);
    expect((await post({ page: "https://example.com/third" })).status).toBe(204);
    expect(ingest?.flush()).toBe(true);
    expect(total()).toEqual({ pageViews: 2, visits: 1 });
  });

  test("R25: a run of failures logs one line, however many hits and reads succeed meanwhile", async () => {
    start();
    expect((await post({ page: "https://example.com/a" })).status).toBe(204);
    failWrites = true;
    expect(ingest?.flush()).toBe(false);
    for (let i = 0; i < 3; i++) {
      expect((await post({ page: `https://example.com/b${i}` })).status).toBe(503);
      expect(ingest?.flush()).toBe(false);
    }
    expect(lines.filter((l) => l.includes("V101"))).toHaveLength(1);
    failWrites = false;
    expect(ingest?.flush()).toBe(true);
    expect(lines.filter((l) => l.includes(" error "))).toHaveLength(1);
  });

  test("R13, I7: a body over Bun's own default bound still gets this listener's 413, counted as bound", async () => {
    start();
    const big = await post({}, "x".repeat(200_000));
    expect(big.status).toBe(413);
    expect(big.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await ingest?.health.dropsToday()).toMatchObject({ bound: 1 });
  });

  test("R10, I7: an answer that leaves a body unread closes the connection instead of draining it", async () => {
    start();
    const big = "x".repeat(1_000_000);
    const notFound = await fetch(`${base()}/upload`, { method: "POST", body: big });
    expect(notFound.status).toBe(404);
    expect(notFound.headers.get("connection")).toBe("close");
    expect(await notFound.text()).toBe("");
    const put = await fetch(`${base()}/count`, { method: "PUT", body: big });
    expect(put.status).toBe(404);
    expect(put.headers.get("connection")).toBe("close");
    for (let i = 0; i < 60; i++) await post({ page: `https://example.com/c${i}` });
    const limited = await post({}, big);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("connection")).toBe("close");
    const read = await post({ page: "https://example.com/kept", client: "192.0.2.200" });
    expect(read.status).toBe(204);
    expect(read.headers.get("connection")).not.toBe("close");
  });

  test("R27, I1: at midnight the tick writes the day's hits and keys before the new day deletes the keys", async () => {
    clock.at = LATE;
    start();
    expect((await post({ page: "https://example.com/a" })).status).toBe(204);
    clock.at = NEXT;
    ingest?.tick();
    expect(dayTotal("2026-06-01")).toEqual({ pageViews: 1, visits: 1 });
    expect(seenRows()).toBe(0);
    expect((await post({ page: "https://example.com/a" })).status).toBe(204);
    ingest?.tick();
    expect(dayTotal("2026-06-02")).toEqual({ pageViews: 1, visits: 1 });
    expect(seenRows()).toBe(2);
  });

  test("I1: a midnight checkpoint held up by a reader is finished by a later tick", async () => {
    clock.at = LATE;
    start();
    expect((await post({ page: "https://example.com/a" })).status).toBe(204);
    const wal = join(dir, "vigia.db-wal");
    const reader = new Database(join(dir, "vigia.db"));
    try {
      reader.run("BEGIN");
      reader.query("SELECT count(*) FROM salt").get();
      clock.at = NEXT;
      ingest?.tick();
      expect(statSync(wal).size).toBeGreaterThan(0);
      ingest?.tick();
      expect(statSync(wal).size).toBeGreaterThan(0);
      reader.run("COMMIT");
    } finally {
      reader.close();
    }
    ingest?.tick();
    expect(statSync(wal).size).toBe(0);
    expect(lines).toEqual([]);
  });

  test("I1, R61: a failing checkpoint logs V101 once, and once more when the log is emptied", async () => {
    clock.at = LATE;
    start();
    failCheckpoints = true;
    for (let i = 0; i < 3; i++) {
      expect((await post({ page: `https://example.com/p${i}` })).status).toBe(204);
      ingest?.tick();
    }
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(" error V101 ");

    // Working again but busy: a reader holds the log across midnight. Not yet a recovery.
    const reader = new Database(join(dir, "vigia.db"));
    try {
      reader.run("BEGIN");
      reader.query("SELECT count(*) FROM salt").get();
      failCheckpoints = false;
      clock.at = NEXT;
      ingest?.tick();
      ingest?.tick();
      expect(lines).toHaveLength(1);
      reader.run("COMMIT");
    } finally {
      reader.close();
    }
    ingest?.tick();
    ingest?.tick();
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(" info ");
    expect(statSync(join(dir, "vigia.db-wal")).size).toBe(0);
    expect(dayTotal("2026-06-01").pageViews).toBe(3);
  });

  test("R22, R24: a hit after midnight before the tick counts a new day's visit", async () => {
    clock.at = LATE;
    start();
    expect((await post({ page: "https://example.com/a" })).status).toBe(204);
    clock.at = NEXT;
    expect((await post({ page: "https://example.com/b" })).status).toBe(204);
    ingest?.tick();
    expect(dayTotal("2026-06-01")).toEqual({ pageViews: 1, visits: 1 });
    expect(dayTotal("2026-06-02")).toEqual({ pageViews: 1, visits: 1 });
    expect(seenRows()).toBe(2);
  });

  test("I1, R25: a batch retried after midnight writes its hits but not the ended day's keys", async () => {
    clock.at = LATE;
    start();
    expect((await post({ page: "https://example.com/a" })).status).toBe(204);
    failWrites = true;
    expect(ingest?.flush()).toBe(false);
    clock.at = NEXT;
    ingest?.tick();
    failWrites = false;
    ingest?.tick();
    expect(dayTotal("2026-06-01")).toEqual({ pageViews: 1, visits: 1 });
    expect(seenRows()).toBe(0);
    expect((await post({ page: "https://example.com/a" })).status).toBe(204);
    ingest?.flush();
    expect(dayTotal("2026-06-02")).toEqual({ pageViews: 1, visits: 1 });
  });

  test("R60, I1: an unexpected failure answers 500 and logs one coded line without the request", async () => {
    start();
    clock.broken = true;
    for (let i = 0; i < 3; i++) {
      const res = await post({ client: "198.51.100.5" });
      expect(res.status).toBe(500);
      expect(await res.text()).toBe("");
    }
    clock.broken = false;
    const coded = lines.filter((l) => l.includes("V201"));
    expect(coded).toHaveLength(1);
    expect(coded[0]).not.toContain("198.51.100.5");
    expect(coded[0]).not.toContain("Chrome");
    expect((await post({ page: "https://example.com/fine" })).status).toBe(204);
  });
});

describe("a site replaced while its hits wait", () => {
  const GONE = "example.org";
  const DIMENSION_NAMES: readonly Dimension[] = [
    "page",
    "referrer",
    "campaign",
    "browser",
    "system",
    "size",
    "country",
  ];
  const on = (host: string): HitOptions => ({
    page: `https://${host}/hello?utm_campaign=june`,
    referrer: "https://www.example.net/",
    origin: `https://${host}`,
    country: "PT",
  });

  /** Removes the site and adds `host` in its place, which gets the same id. */
  function replace(host: string): number {
    const id = store.sites().find((s) => s.host === GONE)?.id;
    expect(removeSite(store, GONE)).toBe(true);
    clock.at += 1;
    const added = addSite(store, host, clock.at);
    if (!added.ok) throw new Error(added.error);
    expect(added.site.id).toBe(id as number);
    return added.site.id;
  }

  /** All the store holds of a site's counts. */
  function held(id: number) {
    const range = { siteId: id, from: DAY, to: DAY };
    const hour = Math.floor(T0 / 3_600_000);
    return {
      days: store.days(range),
      hours: store.hours({ siteId: id, from: hour, to: hour + 1 }),
      names: DIMENSION_NAMES.flatMap((d) => store.dayBreakdown(range, d)),
      titles: [...store.titles(id)],
      pairs: PAIR_KINDS.flatMap((kind) => store.pairsOn(id, DAY, kind)),
      lastHitAt: store.sites().find((s) => s.id === id)?.lastHitAt,
    };
  }
  const NOTHING = { days: [], hours: [], names: [], titles: [], pairs: [], lastHitAt: null };

  for (const [what, host] of [
    ["the same host", GONE],
    ["another host", "example.edu"],
  ] as const) {
    test(`R50: hits waiting for the tick do not count for ${what} added in its place`, async () => {
      start();
      expect((await post(on(GONE))).status).toBe(204);
      expect((await post(on("example.com"))).status).toBe(204);
      const id = replace(host);
      ingest?.tick();
      expect(held(id)).toEqual(NOTHING);
      // The other site's hit of the same batch is written whole.
      expect(total()).toEqual({ pageViews: 1, visits: 1 });
      expect(held(siteId).titles).toEqual([["/hello", "Hello"]]);
      expect(held(siteId).pairs).toHaveLength(PAIR_KINDS.length);

      expect((await post(on(host))).status).toBe(204);
      ingest?.tick();
      expect(held(id).days).toEqual([{ day: DAY, pageViews: 1, visits: 1 }]);
      expect(held(id).titles).toEqual([["/hello", "Hello"]]);
      expect(held(id).pairs).toHaveLength(PAIR_KINDS.length);
    });

    test(`R50, R25: a refused batch does not count for ${what} added in its place`, async () => {
      start();
      expect((await post(on(GONE))).status).toBe(204);
      expect((await post(on("example.com"))).status).toBe(204);
      failWrites = true;
      ingest?.tick();
      const id = replace(host);
      // Refused once more, with the site list read again in between.
      ingest?.tick();
      failWrites = false;
      ingest?.tick();
      expect(held(id)).toEqual(NOTHING);
      expect(total()).toEqual({ pageViews: 1, visits: 1 });
    });
  }

  test("R50, R27: a clean stop writes nothing of the replaced site", async () => {
    const running = start();
    expect((await post(on(GONE))).status).toBe(204);
    const id = replace(GONE);
    await running.stop();
    ingest = null;
    expect(held(id)).toEqual(NOTHING);
  });
});
