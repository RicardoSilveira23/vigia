// `bun run perf`: R47 and R26 on a store seeded with 5 years for 10 sites in a temporary folder.
// Every dashboard page (Home, each site, one page and one source of each, at every range, Add site and the
// snippet step) is served over HTTP and timed, and Home, the site screen, a page and a source of one site with
// 2,000 pages a day on a store of its own; then `POST /count` takes 200 hits a second on the
// 5-year store. Over budget fails the run (exit 1) only in CI or with `--gate`: a busy machine is no
// measure, so elsewhere it is reported.
//
//   bun run perf [--gate]

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger } from "../src/errors/logger";
import { createHealth } from "../src/health/health";
import { compileScript } from "../src/ingest/script";
import { startIngest } from "../src/ingest/server";
import { sourceHref } from "../src/reporting/routes";
import { seedStore } from "../src/reporting/seed";
import { startDashboard } from "../src/reporting/server";
import { openStore, type Store } from "../src/store";
import { countLoad } from "./load";
import {
  COUNT_P95_MS,
  COUNT_RATE,
  exitCode,
  knownArguments,
  PAGE_P95_MS,
  percentile,
  shouldGate,
} from "./perf-stats";
import { LARGE_COUNTRY, LARGE_PAGES, LARGE_SITE, seedLargeSite } from "./seed-large";

const YEARS = 5;
const SITES = 10;
const WARMUPS = 3;
const REQUESTS = 30;
const COUNT_SECONDS = 5;
/** A fixed now, so that every run reads the same days. */
const NOW = Date.UTC(2026, 11, 18, 14, 5);
const RANGES = ["", "?r=7d", "?r=12m", "?r=12m&back=1"];
const PAGE = "/pages/docs/start";
/** The visits with no referrer: the source most hits have. */
const SOURCE = "/referrer?name=Direct";

function plan(hosts: readonly string[]): string[] {
  const paths: string[] = [];
  for (const range of RANGES) {
    paths.push(`/${range}`);
    for (const host of hosts) {
      paths.push(`/sites/${host}${range}`);
      paths.push(`/sites/${host}${PAGE}${range}`);
      paths.push(`/sites/${host}${SOURCE}${range.replace("?", "&")}`);
    }
  }
  paths.push("/add", `/add/snippet/${hosts[0] ?? "example.com"}`);
  return paths;
}

async function timeOne(url: string): Promise<number> {
  const start = performance.now();
  const response = await fetch(url);
  await response.arrayBuffer();
  const ms = performance.now() - start;
  if (response.status !== 200) throw new Error(`${url}: status ${response.status}`);
  return ms;
}

/**
 * Times each page; prints those over budget and the slowest; returns how many are over. The first
 * request of a page is timed apart: it is the cold one, before the store's month sums are cached
 * (pages read before it may have warmed some of them), and it is held to the same budget.
 */
async function timePages(base: string, paths: readonly string[], what: string): Promise<number> {
  let over = 0;
  let slowest = { path: "", p95: 0 };
  let slowestFirst = { path: "", ms: 0 };
  for (const path of paths) {
    const first = await timeOne(`${base}${path}`);
    if (first > slowestFirst.ms) slowestFirst = { path, ms: first };
    if (first >= PAGE_P95_MS) {
      over++;
      console.log(`over ${PAGE_P95_MS} ms on its first request: ${path} ${first.toFixed(1)} ms`);
    }
    for (let i = 1; i < WARMUPS; i++) await timeOne(`${base}${path}`);
    const samples: number[] = [];
    for (let i = 0; i < REQUESTS; i++) samples.push(await timeOne(`${base}${path}`));
    const p95 = percentile(samples, 95);
    if (p95 > slowest.p95) slowest = { path, p95 };
    if (p95 >= PAGE_P95_MS) {
      over++;
      console.log(`over ${PAGE_P95_MS} ms at p95: ${path} ${p95.toFixed(1)} ms`);
    }
  }
  console.log(
    `R47, ${what}: ${paths.length} pages, ${REQUESTS} requests each; slowest ${slowest.path} at ${slowest.p95.toFixed(1)} ms p95, slowest first request ${slowestFirst.path} at ${slowestFirst.ms.toFixed(1)} ms (limit ${PAGE_P95_MS} ms); ${over} over`,
  );
  return over;
}

async function main(args: readonly string[]): Promise<number> {
  if (!knownArguments(args)) {
    console.error("perf: usage: bun run perf [--gate]");
    return 2;
  }
  const gate = shouldGate(process.env, args);
  const dir = mkdtempSync(join(tmpdir(), "vigia-perf-"));
  const store = openStore(join(dir, "perf.db"), { timeZone: "UTC", now: () => 0 });
  const log = createLogger({ write: () => {}, now: () => new Date(NOW) });
  let dashboard: ReturnType<typeof startDashboard> | undefined;
  let ingest: Awaited<ReturnType<typeof startIngest>> | undefined;
  let large: Store | undefined;
  let largeDashboard: ReturnType<typeof startDashboard> | undefined;
  try {
    const seeding = performance.now();
    const sites = seedStore(store, { years: YEARS, sites: SITES, seed: 2026, now: NOW });
    const seconds = ((performance.now() - seeding) / 1000).toFixed(1);
    console.log(`seeded ${YEARS} years for ${sites.length} sites in ${seconds} s`);

    const health = createHealth(
      { storeReachable: () => true, lastHitAt: () => NOW, dropsToday: () => ({}) },
      log,
    );
    dashboard = startDashboard(
      {
        store,
        timeZone: "UTC",
        now: () => NOW,
        health,
        log,
        ingestOrigin: "https://count.example.com",
      },
      { hostname: "127.0.0.1", port: 0 },
    );
    const base = `http://127.0.0.1:${dashboard.port}`;
    const paths = plan(sites.map((s) => s.host));
    let over = await timePages(`${base}`, paths, `${YEARS} years for ${sites.length} sites`);

    // Home (first, so cold) and the site screen at their heaviest: one site with 2,000 pages a day
    // for two years.
    const largeFile = join(dir, "large.db");
    seedLargeSite(largeFile, NOW);
    large = openStore(largeFile, { timeZone: "UTC" });
    largeDashboard = startDashboard(
      {
        store: large,
        timeZone: "UTC",
        now: () => NOW,
        health,
        log,
        ingestOrigin: "https://count.example.com",
      },
      { hostname: "127.0.0.1", port: 0 },
    );
    const site = `/sites/${LARGE_SITE}`;
    const source = sourceHref(LARGE_SITE, "country", LARGE_COUNTRY);
    over += await timePages(
      `http://127.0.0.1:${largeDashboard.port}`,
      [
        ...RANGES.map((range) => `/${range}`),
        `${site}?r=12m`,
        `${site}?r=12m&back=1`,
        `${site}?r=30d`,
        `${site}/pages/docs/page-1?r=12m`,
        source,
        `${source}&r=7d`,
        `${source}&r=12m`,
        `${source}&r=12m&back=1`,
      ],
      `one site with ${LARGE_PAGES} pages a day`,
    );

    ingest = startIngest({
      store,
      log,
      timeZone: "UTC",
      port: 0,
      hostname: "127.0.0.1",
      addressHeader: "x-client",
      countryHeader: null,
      script: compileScript("/* perf */"),
    });
    const load = await countLoad(`http://127.0.0.1:${ingest.port}/count`, {
      rate: COUNT_RATE,
      seconds: COUNT_SECONDS,
      origin: `https://${sites[0]?.host ?? "example.com"}`,
      addressHeader: "x-client",
    });
    const p50 = percentile(load.latencies, 50);
    const p95 = percentile(load.latencies, 95);
    const statuses = [...load.statuses].join(", ");
    console.log(
      `R26: POST /count, ${load.latencies.length} hits at ${COUNT_RATE}/s: p50 ${p50.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms (limit ${COUNT_P95_MS} ms); answers ${statuses}`,
    );
    if (p95 >= COUNT_P95_MS) over++;
    if (statuses !== "204") {
      console.error("R26: a hit was not counted (every answer must be 204)");
      return 1;
    }
    console.log(
      over === 0
        ? "perf: within budget"
        : `perf: ${over} over budget${gate ? "" : " (reported only; CI or --gate fails the run)"}`,
    );
    return exitCode(over, gate);
  } finally {
    await ingest?.stop();
    await dashboard?.stop(true);
    await largeDashboard?.stop(true);
    large?.close();
    store.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

process.exit(await main(process.argv.slice(2)));
