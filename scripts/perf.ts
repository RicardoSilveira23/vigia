// `bun run perf`: R47 and R26 on a store seeded with 5 years for 10 sites in a temporary folder.
// Every dashboard page (Overview, each site, one page and one source of each, Sources and Pages over all
// sites and of one, at every range, the settings, Add site and the snippet step) is served over HTTP and
// timed; so are those of one site with 2,000 pages a day on a store of its own, and Overview, Sources and
// Pages over 5 sites with 1,000 pages a day each on a third and with 50 sites on a fourth. Then
// `POST /count` takes 200 hits a second on the 5-year store. Over budget fails the run (exit 1) only in
// CI or with `--gate`: a busy machine is no measure, so elsewhere it is reported. A fixed piece of work
// is timed first: a page's limit is R47's 300 ms, widened by how much slower than the reference that
// work ran.
//
//   bun run perf [--gate]

import { Database } from "bun:sqlite";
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
import { openStore, type PairKind, type Store } from "../src/store";
import { countLoad } from "./load";
import {
  COUNT_P95_MS,
  COUNT_RATE,
  exitCode,
  knownArguments,
  MOST_SLOWER,
  machineFactor,
  pageLimit,
  percentile,
  REFERENCE_WORK_MS,
  shouldGate,
} from "./perf-stats";
import {
  LARGE_COUNTRY,
  LARGE_PAGES,
  LARGE_SITE,
  LARGE_SITES,
  LARGE_SITES_PAGES,
  seedLargeSite,
  seedLargeSites,
} from "./seed-large";

const YEARS = 5;
const SITES = 10;
/** The most sites an instance lists (R49), counted long enough for a change of the 12 months before. */
const MOST_SITES = 50;
const MOST_SITES_YEARS = 4;
const WARMUPS = 3;
const REQUESTS = 30;
const COUNT_SECONDS = 5;
/** The fixed piece of work: how often it is timed, and the days of the large store it reads. */
const WORK_ROUNDS = 9;
const SUMMED_DAYS = 200;
const READ_DAYS = 50;
/** A fixed now, so that every run reads the same days. */
const NOW = Date.UTC(2026, 11, 18, 14, 5);
const RANGES_TO_TODAY = ["", "?r=7d", "?r=12m"];
const RANGES = [...RANGES_TO_TODAY, "?r=12m&back=1"];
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
  const google = ["referrer", "Google"] as const;
  paths.push(...places(google, null), ...places(google, hosts[0] ?? null));
  paths.push("/sites", "/settings", `/sites/${hosts[0] ?? "example.com"}/settings`);
  paths.push("/add", `/add/snippet/${hosts[0] ?? "example.com"}`);
  return paths;
}

/** Sources, one source and Pages at every range, over all sites or of `host`. */
function places([kind, name]: readonly [PairKind, string], host: string | null): string[] {
  const at = (address: string, range: string) =>
    `${address}${address.includes("?") ? range.replace("?", "&") : range}`;
  const site = host === null ? "" : `?site=${host}`;
  const source = host === null ? [sourceHref(null, kind, name)] : [];
  const all = [`/sources${site}`, `/pages${site}`, ...source];
  return all.flatMap((address) => RANGES.map((range) => at(address, range)));
}

/**
 * Times a fixed piece of work of a page's kind on the store at `file` (`seedLargeSite`), in ms a
 * round: SQLite adds up the visits of each page over some days, and Bun reads the rows of fewer days
 * and adds them up itself. The statements are its own and none of the product's, so that a slower
 * product never widens its own limit.
 */
function timeWork(file: string): number[] {
  const db = new Database(file, { readonly: true });
  try {
    const { first } = db
      .query("SELECT min(day) AS first FROM day_counters WHERE site_id = 1 AND dimension = 1")
      .get() as { first: number };
    const pages = "FROM day_counters WHERE site_id = 1 AND dimension = 1 AND day BETWEEN ? AND ?";
    const summed = db.query(`SELECT name_id, sum(visits) AS visits ${pages} GROUP BY name_id`);
    const read = db.query(`SELECT name_id, visits ${pages}`);
    const samples: number[] = [];
    for (let i = 0; i < WORK_ROUNDS; i++) {
      const start = performance.now();
      const sums = summed.all(first, first + SUMMED_DAYS - 1);
      const rows = read.all(first, first + READ_DAYS - 1) as { name_id: number; visits: number }[];
      const totals = new Map<number, number>();
      for (const row of rows) totals.set(row.name_id, (totals.get(row.name_id) ?? 0) + row.visits);
      samples.push(performance.now() - start);
      if (sums.length !== LARGE_PAGES || rows.length !== READ_DAYS * LARGE_PAGES) {
        throw new Error("the fixed piece of work read other rows than it is meant to");
      }
    }
    return samples;
  } finally {
    db.close();
  }
}

/** Times the fixed work, prints how this machine compares, and returns what a page may take on it. */
function limitHere(file: string): number {
  const samples = timeWork(file);
  const work = percentile(samples, 50);
  const factor = machineFactor(work);
  const limit = pageLimit(factor);
  console.log(
    `machine: the fixed work took ${work.toFixed(1)} ms (median of ${WORK_ROUNDS}, ${Math.min(...samples).toFixed(1)} to ${Math.max(...samples).toFixed(1)}), reference ${REFERENCE_WORK_MS} ms: factor ${factor.toFixed(2)} (kept from 1 to ${MOST_SLOWER}), so a page may take ${limit.toFixed(0)} ms`,
  );
  return limit;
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
 * (pages read before it may have warmed some of them), and it is held to the same limit (in ms),
 * unless `firstCounts` is false: then it is only reported.
 */
async function timePages(
  port: number | undefined,
  paths: readonly string[],
  what: string,
  limit: number,
  firstCounts = true,
): Promise<number> {
  const base = `http://127.0.0.1:${port}`;
  let over = 0;
  let slowest = { path: "", p95: 0 };
  let slowestFirst = { path: "", ms: 0 };
  for (const path of paths) {
    const first = await timeOne(`${base}${path}`);
    if (first > slowestFirst.ms) slowestFirst = { path, ms: first };
    if (first >= limit) {
      if (firstCounts) over++;
      console.log(
        `over ${limit.toFixed(0)} ms on its first request${firstCounts ? "" : ", reported only"}: ${path} ${first.toFixed(1)} ms`,
      );
    }
    for (let i = 1; i < WARMUPS; i++) await timeOne(`${base}${path}`);
    const samples: number[] = [];
    for (let i = 0; i < REQUESTS; i++) samples.push(await timeOne(`${base}${path}`));
    const p95 = percentile(samples, 95);
    if (p95 > slowest.p95) slowest = { path, p95 };
    if (p95 >= limit) {
      over++;
      console.log(`over ${limit.toFixed(0)} ms at p95: ${path} ${p95.toFixed(1)} ms`);
    }
  }
  console.log(
    `R47, ${what}: ${paths.length} pages, ${REQUESTS} requests each; slowest ${slowest.path} at ${slowest.p95.toFixed(1)} ms p95, slowest first request ${slowestFirst.path} at ${slowestFirst.ms.toFixed(1)} ms (limit ${limit.toFixed(0)} ms); ${over} over`,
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
  let several: Store | undefined;
  let severalDashboard: ReturnType<typeof startDashboard> | undefined;
  let many: Store | undefined;
  let manyDashboard: ReturnType<typeof startDashboard> | undefined;
  try {
    const seeding = performance.now();
    const sites = seedStore(store, { years: YEARS, sites: SITES, seed: 2026, now: NOW });
    const seconds = ((performance.now() - seeding) / 1000).toFixed(1);
    console.log(`seeded ${YEARS} years for ${sites.length} sites in ${seconds} s`);

    // One site with 2,000 pages a day for two years: the fixed work reads it too, before any page.
    const largeFile = join(dir, "large.db");
    seedLargeSite(largeFile, NOW);
    const limit = limitHere(largeFile);

    const health = createHealth(
      { storeReachable: () => true, lastHitAt: () => NOW, dropsToday: () => ({}) },
      log,
    );
    const serve = (of: Store) =>
      startDashboard(
        {
          store: of,
          timeZone: "UTC",
          now: () => NOW,
          health,
          log,
          ingestOrigin: "https://count.example.com",
        },
        { hostname: "127.0.0.1", port: 0 },
      );
    dashboard = serve(store);
    const paths = plan(sites.map((s) => s.host));
    let over = await timePages(
      dashboard.port,
      paths,
      `${YEARS} years for ${sites.length} sites`,
      limit,
    );

    // Home (first, so cold) and the site screen at their heaviest.
    large = openStore(largeFile, { timeZone: "UTC" });
    largeDashboard = serve(large);
    const site = `/sites/${LARGE_SITE}`;
    const source = sourceHref(LARGE_SITE, "country", LARGE_COUNTRY);
    over += await timePages(
      largeDashboard.port,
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
        ...places(["country", LARGE_COUNTRY], null),
        ...places(["country", LARGE_COUNTRY], LARGE_SITE),
      ],
      `one site with ${LARGE_PAGES} pages a day`,
      limit,
    );

    // The screens over all sites with many names on each of several.
    const severalFile = join(dir, "several.db");
    seedLargeSites(severalFile, NOW);
    several = openStore(severalFile, { timeZone: "UTC" });
    severalDashboard = serve(several);
    over += await timePages(
      severalDashboard.port,
      ["/", "/sources", "/pages"].flatMap((path) => RANGES_TO_TODAY.map((range) => path + range)),
      `${LARGE_SITES.length} sites with ${LARGE_SITES_PAGES} pages a day each`,
      limit,
    );

    // As many sites as an instance lists. Its first requests sum years of 50 sites, once after a start.
    many = openStore(join(dir, "many.db"), { timeZone: "UTC", now: () => 0 });
    seedStore(many, { years: MOST_SITES_YEARS, sites: MOST_SITES, seed: 2026, now: NOW });
    manyDashboard = serve(many);
    const overAll = [
      ...RANGES.map((range) => `/${range}`),
      ...places(["referrer", "Google"], null),
      "/settings",
    ];
    over += await timePages(manyDashboard.port, overAll, `${MOST_SITES} sites`, limit, false);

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
    await severalDashboard?.stop(true);
    await manyDashboard?.stop(true);
    large?.close();
    several?.close();
    many?.close();
    store.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

process.exit(await main(process.argv.slice(2)));
