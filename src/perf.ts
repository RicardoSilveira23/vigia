// R46: `bun run perf`. Seeds five years for two sites in a temporary directory, serves them with
// the real reporting side only (never the collector) and times every page. Exits 1 when a page at
// any range (R288) is above 300 ms at p95 in CI or with `--gate` (VIGIA_PERF_GATE=1); elsewhere it
// reports and exits 0. The pages are kept as the program keeps them (R286), so the samples after the
// first are served from memory; the first request of each page, which renders it, is shown as "first ms".
// Pages at 30 and 90 days and without a range are also timed rendered, with no page kept, and held to
// the same budget (R46), so a slower render still fails the run.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DATASETS } from "./collection";
import { dayIso, openStore, type Store } from "./collection/store";
import { DAY_MS, HOUR_MS } from "./collection/window";
import {
  exitCode,
  type Measured,
  overBudget,
  P95_BUDGET_MS,
  percentile,
  RENDER_RANGES,
  renderOverBudget,
  shouldGate,
} from "./perf-stats";
import { createHandler, createPageCache, openReadStore, startServer } from "./reporting";
import { CHART_COOKIE } from "./reporting/chart-type";
import {
  seedBreakdown,
  seedRules,
  seedStatuses,
  seedTraffic,
  seedVitals,
  seedWatched,
} from "./reporting/seed";

export const SITES = ["example.com", "blog.example.com"] as const;
const HOST = "localhost";
const YEARS = 5;
const WARMUPS = 5;
const REQUESTS = 50;
/** The tabs of a site page timed besides the default one (R64). */
const TABS = ["pages", "health"] as const;
// The Traffic tab reads the chosen measure; `visits` is the page without a measure.
const MEASURES = ["views", "speed", "notfound"] as const;
/** A path every seeded day of the browser list holds, for the path view (R68). */
const PATH = "/page/0";
/** The watched paths seeded for every site, as the configuration would list them. */
export const WATCHED = [
  { path: "/", label: "Home" },
  { path: "/blog/*", label: "Blog" },
  { path: "/api/health", label: "Health" },
] as const;

/** One day of a list: the first `stable` values keep their name, the rest are new every day. */
function churned(prefix: string, count: number, stable: number, dayIndex: number) {
  const values: { value: string; requests: number }[] = [];
  for (let i = 0; i < count; i++) {
    const value = i < stable ? `${prefix}/${i}` : `${prefix}/${dayIndex}-${i}`;
    values.push({ value, requests: 1000 - i * 4 + (dayIndex % 7) });
  }
  return values;
}

function seedChurned(
  store: Store,
  site: string,
  breakdown: string,
  from: Date,
  to: Date,
  count: number,
): void {
  const rows = [];
  const days = [];
  let index = 0;
  for (let t = from.getTime(); t < to.getTime(); t += DAY_MS, index++) {
    const day = dayIso(new Date(t));
    let total = 500;
    for (const v of churned(`/${breakdown}`, count, count / 2, index)) {
      rows.push({ site, day, other: false, value: v.value, requests: v.requests, sampled: false });
      total += v.requests;
    }
    rows.push({ site, day, other: true, value: "", requests: 500, sampled: false });
    days.push({ site, day, total, sampled: false, complete: true });
  }
  store.writeDaily(breakdown, rows, days, undefined);
}

export function seedAll(store: Store, from: Date, to: Date): void {
  // Hourly rows run up to the last whole hour, so that no collected hour of today is missing.
  // The last site lacks that last hour, so the overview times the search for the first gap.
  const hourlyTo = new Date(
    Math.floor(Math.min(Date.now(), to.getTime() + DAY_MS) / HOUR_MS) * HOUR_MS,
  );
  const [gapped, ...whole] = [...SITES].reverse();
  seedTraffic(store, { sites: whole.reverse(), from, to: hourlyTo, zoneFrom: from, zoneTo: to });
  if (gapped !== undefined) {
    const gapTo = new Date(hourlyTo.getTime() - HOUR_MS);
    seedTraffic(store, { sites: [gapped], from, to: gapTo, zoneFrom: from, zoneTo: to });
  }
  const stable = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, i) => ({ value: `${prefix}${i}`, perDay: 1000 - i * 4 }));
  for (const [index, site] of SITES.entries()) {
    // Browser sources, countries and cache: the same values every day.
    for (const [breakdown, prefix, count] of [
      ["browser_path", "/page/", 200],
      ["browser_referrer", "https://ref.example.com/", 200],
      ["browser_country", "C", 100],
      ["country", "C", 100],
      ["device_type", "D", 4],
      ["browser_family", "B", 12],
      ["cache", "cache-", 100],
    ] as const) {
      seedBreakdown(store, {
        site,
        breakdown,
        from,
        to,
        values: stable(prefix, count),
        otherPerDay: 500,
      });
    }
    // Lists with realistic churn: half of the values are new every day.
    for (const [breakdown, count] of [
      ["path", 200],
      ["user_agent", 200],
      ["path_404", 200],
      ["path_5xx", 100],
      ["security_path", 100],
    ] as const) {
      seedChurned(store, site, breakdown, from, to, count);
    }
    // A day holds about 3,500 requests (the hourly seed). The first site is clean: server errors
    // about 0.1%, blocked requests about 3%. The second has server errors near 1.3% and blocked
    // requests near 6%, so the overview lists a mix.
    seedStatuses(store, {
      site,
      from,
      to,
      extraRows: [
        ...Array.from({ length: 94 }, (_, i) => ({ value: `${600 + i}`, requests: 3 })),
        ...(index === 0 ? [] : [{ value: "502", requests: 45 }]),
      ],
    });
    seedRules(store, {
      site,
      from,
      to,
      rules: Array.from({ length: 100 }, (_, i) => ({ rule: `rule ${i}`, perDay: index })),
    });
    seedVitals(store, { site, from, to });
    for (const { path: pattern } of WATCHED) {
      seedWatched(store, { site, pattern, from, to });
    }
  }
}

async function timeOne(
  base: string,
  path: string,
  line = false,
): Promise<{ ms: number; bytes: number }> {
  const start = performance.now();
  const response = await fetch(`${base}${path}`, {
    headers: { Host: HOST, ...(line ? { Cookie: `${CHART_COOKIE}=line` } : {}) },
  });
  const body = await response.arrayBuffer();
  const ms = performance.now() - start;
  if (response.status !== 200) throw new Error(`${path}: status ${response.status}`);
  return { ms, bytes: body.byteLength };
}

function plan(): { route: string; range: string; path: string; line?: true }[] {
  const pages: { route: string; range: string; path: string; line?: true }[] = [];
  for (const range of ["30d", "90d", "12m", "all"]) {
    pages.push({ route: "/", range, path: `/?range=${range}` });
    for (const site of SITES) {
      // Each tab of a site page is timed on its own; the Traffic tab is the page without a tab.
      pages.push({ route: `/site/${site}`, range, path: `/site/${site}?range=${range}` });
      for (const measure of MEASURES) {
        const route = `/site/${site}?measure=${measure}`;
        pages.push({ route, range, path: `/site/${site}?range=${range}&measure=${measure}` });
      }
      // R68: one stored path of the site, at the same ranges.
      pages.push({
        route: `/site/${site}?page`,
        range,
        path: `/site/${site}?range=${range}&page=${encodeURIComponent(PATH)}`,
      });
      for (const tab of TABS) {
        const route = `/site/${site}?tab=${tab}`;
        pages.push({ route, range, path: `/site/${site}?range=${range}&tab=${tab}` });
      }
    }
  }
  // R159: per hour, offered for visits at 7 and 30 days.
  for (const range of ["7d", "30d"]) {
    for (const site of SITES) {
      pages.push({
        route: `/site/${site}?grain=hour`,
        range,
        path: `/site/${site}?range=${range}&grain=hour`,
      });
    }
  }
  // R305: the same count charts with the line type: Traffic per day and per hour, and one page.
  for (const site of SITES) {
    for (const [label, query] of [
      ["chart=line", "range=30d"],
      ["grain=hour&chart=line", "range=30d&grain=hour"],
      ["page&chart=line", `range=30d&page=${encodeURIComponent(PATH)}`],
    ] as const) {
      pages.push({
        route: `/site/${site}?${label}`,
        range: "30d",
        path: `/site/${site}?${query}`,
        line: true,
      });
    }
  }
  // R70: a range that ends on an earlier day reads differently from one that ends now; the budget
  // is for 30 days, so one stepped page of each kind is timed at 30 days.
  const end = new Date(Math.floor(Date.now() / DAY_MS) * DAY_MS - 30 * DAY_MS)
    .toISOString()
    .slice(0, 10);
  const stepped = `range=30d&end=${end}`;
  pages.push({ route: "/?end", range: "30d", path: `/?${stepped}` });
  for (const site of SITES) {
    pages.push({ route: `/site/${site}?end`, range: "30d", path: `/site/${site}?${stepped}` });
    pages.push({
      route: `/site/${site}?end&page`,
      range: "30d",
      path: `/site/${site}?${stepped}&page=${encodeURIComponent(PATH)}`,
    });
    pages.push({
      route: `/site/${site}?end&tab=health`,
      range: "30d",
      path: `/site/${site}?${stepped}&tab=health`,
    });
  }
  pages.push({ route: "/status", range: "-", path: "/status" });
  pages.push({ route: "/health", range: "-", path: "/health" });
  return pages;
}

function row(cells: readonly string[], widths: readonly number[]): string {
  return cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join("  ");
}

async function main(): Promise<number> {
  const dir = mkdtempSync(join(tmpdir(), "vigia-perf-"));
  const watched = SITES.flatMap((site) => WATCHED.map((w) => ({ site, ...w })));
  // An interrupted run leaves no temporary store behind either.
  const interrupted = () => {
    rmSync(dir, { recursive: true, force: true });
    process.exit(130);
  };
  process.once("SIGINT", interrupted);
  process.once("SIGTERM", interrupted);
  let server: ReturnType<typeof startServer> | undefined;
  let rendering: ReturnType<typeof startServer> | undefined;
  let reading: ReturnType<typeof openReadStore> | undefined;
  try {
    const now = new Date();
    const to = new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS);
    const from = new Date(Date.UTC(to.getUTCFullYear() - YEARS, to.getUTCMonth(), to.getUTCDate()));
    const seeding = performance.now();
    const store = openStore(dir);
    try {
      seedAll(store, from, to);
      store.logRun({
        dataset: "hourly_totals",
        startedAt: now.toISOString(),
        endedAt: now.toISOString(),
        outcome: "ok",
        reason: null,
      });
    } finally {
      store.close();
    }
    const seconds = ((performance.now() - seeding) / 1000).toFixed(1);
    console.log(`seeded ${YEARS} years for ${SITES.length} sites in ${seconds} s`);

    reading = openReadStore(dir);
    const readStore = reading;
    // One server keeps pages as the program does (R286); the other renders every request, so a
    // slower render still shows at the ranges R46 gates.
    const serve = (keep: boolean) =>
      startServer({
        address: "127.0.0.1",
        port: 0,
        log: () => {},
        handler: createHandler({
          sites: SITES,
          allowedHosts: [HOST],
          datasets: DATASETS.map((dataset) => dataset.name),
          watchedScopes: watched.map((w) => `${w.site} ${w.path}`),
          watchedPaths: watched,
          store: readStore,
          clock: {
            now: () => new Date(),
            sleep: () => Promise.resolve(),
            after: () => () => {},
          },
          log: () => {},
          ...(keep ? { pages: createPageCache() } : {}),
        }),
      });
    server = serve(true);
    rendering = serve(false);
    const base = `http://127.0.0.1:${server.port}`;
    const renderBase = `http://127.0.0.1:${rendering.port}`;
    const results: (Measured & { readonly first: number })[] = [];
    for (const page of plan()) {
      let first = Number.NaN;
      for (let i = 0; i < WARMUPS; i++) {
        const one = await timeOne(base, page.path, page.line === true);
        if (i === 0) first = one.ms;
      }
      const samples: number[] = [];
      let bytes = 0;
      for (let i = 0; i < REQUESTS; i++) {
        const one = await timeOne(base, page.path, page.line === true);
        samples.push(one.ms);
        bytes = one.bytes;
      }
      results.push({ route: page.route, range: page.range, samples, bytes, first });
    }
    const rendered: Measured[] = [];
    for (const page of plan().filter((p) => RENDER_RANGES.includes(p.range))) {
      for (let i = 0; i < WARMUPS; i++) await timeOne(renderBase, page.path, page.line === true);
      const samples: number[] = [];
      let bytes = 0;
      for (let i = 0; i < REQUESTS; i++) {
        const one = await timeOne(renderBase, page.path, page.line === true);
        samples.push(one.ms);
        bytes = one.bytes;
      }
      rendered.push({ route: page.route, range: page.range, samples, bytes });
    }

    const widths = [38, 5, 8, 8, 8, 9, 9];
    console.log(row(["route", "range", "p50 ms", "p95 ms", "max ms", "first ms", "bytes"], widths));
    for (const r of results) {
      console.log(
        row(
          [
            r.route,
            r.range,
            percentile(r.samples, 50).toFixed(1),
            percentile(r.samples, 95).toFixed(1),
            Math.max(...r.samples).toFixed(1),
            r.first.toFixed(1),
            String(r.bytes),
          ],
          widths,
        ),
      );
    }
    console.log(
      `limit ${P95_BUDGET_MS} ms at p95 at every range (R288); first ms is the request that rendered the page, before it was kept (R286)`,
    );
    console.log("");
    console.log("rendered, no page kept (R46)");
    const renderWidths = [38, 5, 8, 8, 8, 9];
    console.log(row(["route", "range", "p50 ms", "p95 ms", "max ms", "bytes"], renderWidths));
    for (const r of rendered) {
      console.log(
        row(
          [
            r.route,
            r.range,
            percentile(r.samples, 50).toFixed(1),
            percentile(r.samples, 95).toFixed(1),
            Math.max(...r.samples).toFixed(1),
            String(r.bytes),
          ],
          renderWidths,
        ),
      );
    }
    console.log(
      `limit ${P95_BUDGET_MS} ms at p95 for rendered pages at ${RENDER_RANGES.filter((r) => r !== "-").join(", ")} and pages without a range`,
    );
    const failed = [
      ...overBudget(results).map((r) => ({ ...r, how: "kept" })),
      ...renderOverBudget(rendered).map((r) => ({ ...r, how: "rendered" })),
    ];
    const gate = shouldGate(process.env, process.argv.slice(2));
    for (const r of failed) {
      const line = `over ${P95_BUDGET_MS} ms at p95: ${r.route} (${r.range}, ${r.how})`;
      if (gate) console.error(line);
      else console.log(line);
    }
    if (failed.length > 0 && !gate) {
      console.log(
        "over budget (not gating outside CI; use --gate or VIGIA_PERF_GATE=1 on a quiet machine)",
      );
    }
    return exitCode(failed.length, gate);
  } finally {
    try {
      await server?.stop();
      await rendering?.stop();
    } finally {
      try {
        reading?.close();
      } finally {
        rmSync(dir, { recursive: true, force: true });
        process.off("SIGINT", interrupted);
        process.off("SIGTERM", interrupted);
      }
    }
  }
}

if (import.meta.main) process.exit(await main());
