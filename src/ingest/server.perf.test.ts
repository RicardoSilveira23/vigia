// R26: POST /count answers within 5 ms at p95 at 200 hits a second on a seeded store.
// Reported everywhere; it gates only in CI, where the machine is quiet.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger } from "../errors/logger";
import { type CountedHit, openStore, type Store } from "../store";
import { compileScript } from "./script";
import { type Ingest, startIngest } from "./server";

const RATE = 200;
const SECONDS = 5;
const P95_MS = 5;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

let dir: string;
let store: Store;
let ingest: Ingest;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-perf-"));
  store = openStore(join(dir, "vigia.db"));
  const siteId = store.addSite("example.com", 0).id;
  // A seeded store: a month of hours with a spread of pages, referrers and campaigns.
  const now = Date.now();
  const hits: CountedHit[] = [];
  for (let i = 0; i < 30 * 24 * 20; i++) {
    hits.push({
      siteId,
      at: now - Math.floor(i / 20) * 3_600_000,
      siteVisit: i % 3 === 0,
      pageVisit: i % 2 === 0,
      page: `/page/${i % 500}`,
      referrer: i % 4 === 0 ? "" : `ref${i % 200}.example.net`,
      campaign: i % 5 === 0 ? `c${i % 50}` : "",
      browser: "Chrome",
      system: "Windows",
      size: "Laptop",
      country: "PT",
    });
  }
  store.applyBatch({ hits });
  ingest = startIngest({
    store,
    log: createLogger({ write: () => undefined, now: () => new Date() }),
    timeZone: "UTC",
    port: 0,
    hostname: "127.0.0.1",
    addressHeader: "x-client",
    countryHeader: null,
    script: compileScript("/* perf */"),
  });
});

afterAll(async () => {
  await ingest.stop();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

test(
  "R26: POST /count at 200 hits a second answers within 5 ms at p95",
  async () => {
    const url = `http://127.0.0.1:${ingest.port}/count`;
    const latencies: number[] = [];
    const statuses = new Set<number>();
    const send = async (i: number) => {
      const body = new URLSearchParams({
        p: `https://example.com/page/${i % 700}?utm_source=s${i % 30}`,
        t: `Page ${i % 700}`,
        r: i % 3 === 0 ? `https://ref${i % 300}.example.net/x` : "",
        w: String(360 + (i % 1600)),
      }).toString();
      const started = performance.now();
      const res = await fetch(url, {
        method: "POST",
        headers: {
          origin: "https://example.com",
          "user-agent": UA,
          "content-type": "text/plain;charset=UTF-8",
          // A client per 50 hits keeps every client under the rate limit.
          "x-client": `198.51.${(i / 50) >> 8}.${(i / 50) & 255}`,
        },
        body,
      });
      await res.arrayBuffer();
      latencies.push(performance.now() - started);
      statuses.add(res.status);
    };
    const pending: Promise<void>[] = [];
    const startedAt = performance.now();
    for (let i = 0; i < RATE * SECONDS; i++) {
      const due = startedAt + (i * 1000) / RATE;
      const wait = due - performance.now();
      if (wait > 0) await Bun.sleep(wait);
      pending.push(send(i));
    }
    await Promise.all(pending);
    latencies.sort((a, b) => a - b);
    const p95 = latencies[Math.floor(latencies.length * 0.95)] ?? Number.POSITIVE_INFINITY;
    const p50 = latencies[Math.floor(latencies.length * 0.5)] ?? Number.POSITIVE_INFINITY;
    console.log(
      `R26 POST /count: ${latencies.length} hits at ${RATE}/s, p50 ${p50.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms (limit ${P95_MS} ms${process.env.CI ? ", gated" : ", reported only"})`,
    );
    expect([...statuses]).toEqual([204]);
    if (process.env.CI) expect(p95).toBeLessThan(P95_MS);
  },
  SECONDS * 1000 + 20_000,
);
