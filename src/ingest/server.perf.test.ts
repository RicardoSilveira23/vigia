// R26: POST /count answers within 5 ms at p95 at 200 hits a second on a seeded store.
// Reported only: `bun run perf --gate` (the CI perf job) is the gate, on a quiet machine.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countLoad } from "../../scripts/load";
import { createLogger } from "../errors/logger";
import { type CountedHit, openStore, type Store, withPairs } from "../store";
import { compileScript } from "./script";
import { type Ingest, startIngest } from "./server";

const RATE = 200;
const SECONDS = 5;
const P95_MS = 5;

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
    hits.push(
      withPairs({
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
      }),
    );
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
  "R26: POST /count at 200 hits a second is counted, and its p95 reported against 5 ms",
  async () => {
    const url = `http://127.0.0.1:${ingest.port}/count`;
    const { latencies, statuses } = await countLoad(url, {
      rate: RATE,
      seconds: SECONDS,
      origin: "https://example.com",
      addressHeader: "x-client",
    });
    latencies.sort((a, b) => a - b);
    const p95 = latencies[Math.floor(latencies.length * 0.95)] ?? Number.POSITIVE_INFINITY;
    const p50 = latencies[Math.floor(latencies.length * 0.5)] ?? Number.POSITIVE_INFINITY;
    console.log(
      `R26 POST /count: ${latencies.length} hits at ${RATE}/s, p50 ${p50.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms (limit ${P95_MS} ms, reported; bun run perf --gate is the gate)`,
    );
    expect([...statuses]).toEqual([204]);
  },
  SECONDS * 1000 + 20_000,
);
