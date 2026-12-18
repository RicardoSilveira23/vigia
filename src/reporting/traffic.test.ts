import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DAY_MS, HOUR_MS } from "../collection/window";
import { assetPath } from "./assets";
import { changeParts, renderChange } from "./change-mark";
import { escapeHtml } from "./escape";
import {
  expectedBucket,
  expectedTotal,
  type Measure,
  type SeedOptions,
  seedFigures,
  seedStatuses,
  seedTraffic,
  seedVitals,
  seedZoneFigures,
} from "./seed";
import { changeText, changeValue, formatNumber } from "./series";
import { formatBytes } from "./speed";
import { type Fixture, fixture, HOSTILE, isoRowHeads, request, SITES } from "./test-support";
import { ESTIMATE_NOTE } from "./traffic";

// The fake clock starts at 2024-01-15T12:00:00Z: the last whole hour is 12:00.
const NOW = new Date("2024-01-15T12:00:00Z");
// The newest hour that is due: totals and changes stop here.
const DUE = new Date(NOW.getTime() - HOUR_MS);
const MEASURES: readonly { key: Measure; label: string; name: string }[] = [
  { key: "visits", label: "Visits", name: "visits" },
  { key: "pageViews", label: "Page views", name: "views" },
];

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

function base(extra: Partial<SeedOptions> = {}): SeedOptions {
  return {
    sites: SITES,
    from: new Date("2023-06-01T00:00:00Z"),
    to: NOW,
    ...extra,
  };
}

async function get(path: string, host = "localhost") {
  const response = fx.handler()(request(path, { host }));
  return { response, body: isoRowHeads(await response.text()) };
}

function count(markup: string, pattern: RegExp): number {
  return markup.match(pattern)?.length ?? 0;
}

function section(markup: string, id: string): string {
  const pattern =
    id === "totals"
      ? /<ul class="totals"[\s\S]*?<\/ul>/
      : new RegExp(`<section id="${id}"[^>]*>[\\s\\S]*?</section>`);
  return pattern.exec(markup)?.[0] ?? "";
}

/** A site page's Traffic section only: the Speed section draws its own bars from the same hours. */
async function getTraffic(path: string) {
  const { response, body } = await get(path);
  return { response, body: section(body, "traffic") };
}

/** Sets the fake clock to `date`. */
async function setNow(date: Date): Promise<void> {
  await fx.clock.sleep(date.getTime() - fx.clock.now().getTime());
}

function rowHtml(body: string, site: string, query: string): string {
  const pattern = new RegExp(
    `<li><a class="site-row" href="/site/${site}${query.replace("?", "\\?")}">([\\s\\S]*?)</a></li>`,
  );
  return pattern.exec(body)?.[1] ?? "";
}

/** The text of one site's row: tags gone, the visually hidden labels kept. */
function rowText(body: string, site: string, query: string): string {
  return rowHtml(body, site, query)
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function fmt(value: number | null): string {
  return value === null ? "no data" : formatNumber(value);
}

/** A figure as a tile writes it: a count, or decimal units for bytes. */
function fmtOf(key: Measure, value: number | null): string {
  return key === "bytes" && value !== null ? formatBytes(value) : fmt(value);
}

/** A figure as a tile writes it, as a pattern: a count with commas, or bytes with their unit. */
const NUM = "[\\d,.]+(?: [kMG]?B)?";

/** What the change part of a row reads for two figures: arrow, sign and whole percentage, or the words. */
function shown(current: number | null, previous: number | null): string {
  return renderChange(changeValue(current, previous))
    .toString()
    .replace(/<[^>]*>/g, "");
}

/** The band of a site page: the measures, the figure, its line and the bars (R335, R344). */
function bandOf(body: string): string {
  return /<section class="band figure"[\s\S]*?<\/section>/.exec(body)?.[0] ?? "";
}

/** The text of the band's figure (`hf`) or of its line (`hs`), tags gone. */
function textIn(body: string, cls: "hf" | "hs"): string {
  const inner = new RegExp(`<p class="${cls}"[^>]*>([\\s\\S]*?)</p>`).exec(bandOf(body))?.[1] ?? "";
  return inner
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The measures above the band's figure, as links. */
function measureLinks(body: string): { label: string; href: string; current: boolean }[] {
  const nav = /<nav class="mt"[\s\S]*?<\/nav>/.exec(body)?.[0] ?? "";
  return [...nav.matchAll(/<a href="([^"]*)"( aria-current="true")?>([^<]*)<\/a>/g)].map((m) => ({
    label: m[3] ?? "",
    href: m[1] ?? "",
    current: m[2] !== undefined,
  }));
}

/** What the band reads for one measure of a site page: its figure, then its line. */
async function bandRead(path: string, m: { name: string }): Promise<string> {
  const { body } = await get(`${path}${path.includes("?") ? "&" : "?"}measure=${m.name}`);
  return `${textIn(body, "hf")} | ${textIn(body, "hs")}`;
}

/** A change as the band writes it: its sign and whole percentage, or the words. */
function pct(current: number | null, previous: number | null): string {
  const value = changeValue(current, previous);
  return typeof value === "number" ? changeParts(value).text : value;
}

/** What the band reads for a total against the total of the period before, without marks. */
function bandSays(
  m: { key: Measure },
  now: number | null,
  prev: number | null,
  words: string,
): string {
  return `${fmtOf(m.key, now)} | ${pct(now, prev)} on ${words}`;
}

/** The columns of the band, one per bucket, each as served up to its bar. */
function columns(body: string): string[] {
  return bandOf(body).match(/<span class="hz-c[^"]*" data-i="\d+">(?:<\/span>|<svg)/g) ?? [];
}

/** The indices of the columns without a bar: no figure, or not yet collected. */
function empty(cols: readonly string[]): number[] {
  return cols.flatMap((c, i) => (c.endsWith("</span>") ? [i] : []));
}

// R333, R337: 7d is the 7 whole days ending yesterday (the 15th is today), against the 7 before.
const WEEK_START = new Date("2024-01-08T00:00:00Z");
const WHOLE_END = new Date("2024-01-15T00:00:00Z");
// R334: All over more than 90 days is monthly and ends with the last whole month.
const ALL_END = new Date("2024-01-01T00:00:00Z");

describe("overview figures", () => {
  test("R154, R265: the overview shows visits and page views summed over all sites, each with its change and, under it, the preceding sum", async () => {
    const options = base();
    seedTraffic(fx.store, options);
    const { body } = await get("/?range=7d");
    const start = WEEK_START;
    const before = new Date(start.getTime() - 7 * DAY_MS);
    const sum = (key: Measure, from: Date, to: Date) =>
      SITES.reduce((a, site) => a + (expectedTotal(options, site, key, from, to) ?? 0), 0);
    const text = section(body, "totals")
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ");
    for (const [label, key] of [
      ["Visits", "visits"],
      ["Page views", "pageViews"],
    ] as const) {
      const now = sum(key, start, WHOLE_END);
      const prev = sum(key, before, start);
      expect(text).toContain(`${label} ${fmt(now)} Change: ${shown(now, prev)} vs ${fmt(prev)}`);
    }
    // The totals come before the site rows.
    expect(body.indexOf('<section id="totals">')).toBeLessThan(
      body.indexOf('<section id="sites" class="card rows-end">'),
    );
    // R265: the preceding figure is its own muted line; there is no explanation block.
    expect(section(body, "totals")).not.toContain("<dt>");
    expect(section(body, "totals").match(/class="t-prev"/g)).toHaveLength(2);
  });

  test("R154: a site new within the range is left out of the figures and the change alike, and the figures say so", async () => {
    const options = base({ siteStart: { "blog.example.com": new Date("2024-01-12T00:00:00Z") } });
    seedTraffic(fx.store, options);
    const { body } = await get("/?range=7d");
    const start = WEEK_START;
    const before = new Date(start.getTime() - 7 * DAY_MS);
    const now = expectedTotal(options, "example.com", "visits", start, WHOLE_END);
    const prev = expectedTotal(options, "example.com", "visits", before, start);
    const text = section(body, "totals")
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ");
    expect(text).toContain(
      `Visits ${fmt(now)} (incomplete) Change: ${shown(now, prev)} (incomplete)`,
    );
  });

  test("R154: with hours missing from the earlier range the totals change is like for like, as each site's is", async () => {
    const lost = "2024-01-03T05:00:00Z";
    const paired = "2024-01-10T05:00:00Z";
    const options = base({ missingHours: [lost] });
    seedTraffic(fx.store, options);
    const { body } = await get("/?range=7d");
    const start = WEEK_START;
    const before = new Date(start.getTime() - 7 * DAY_MS);
    let now = 0;
    let prev = 0;
    for (const site of SITES) {
      now +=
        (expectedTotal(options, site, "visits", start, WHOLE_END) ?? 0) -
        seedFigures(site, paired).visits;
      prev += expectedTotal(options, site, "visits", before, start) ?? 0;
    }
    const text = section(body, "totals")
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ");
    expect(text).toContain(`Change: ${shown(now, prev)} (incomplete)`);
    // Each site's own change is the same like-for-like figure, marked partial too.
    for (const site of SITES) {
      expect(rowText(body, site, "?range=7d")).toMatch(/Change: [→↗↘] [+-]?\d+% \(incomplete\)/);
    }
  });

  test("R155: a row link drops the path of the overview address and keeps the range", async () => {
    seedTraffic(fx.store, base());
    const { body } = await get("/?range=7d&page=%2Ffoo");
    const links = [...body.matchAll(/<a class="site-row" href="([^"]*)"/g)].map((m) => m[1]);
    expect(links).toHaveLength(SITES.length);
    for (const link of links) {
      expect(link).not.toContain("page");
      expect(link).toContain("range=7d");
    }
  });

  test("R154: with no preceding range the totals still add up every site and say why there is no change", async () => {
    const options = base();
    seedTraffic(fx.store, options);
    const { body } = await get("/?range=all");
    const text = section(body, "totals")
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ");
    const all = SITES.reduce(
      (a, site) => a + (expectedTotal(options, site, "visits", options.from, ALL_END) ?? 0),
      0,
    );
    expect(text).toContain(`Visits ${fmt(all)}`);
    expect(text).toContain("Change: no preceding range");
    expect(text).not.toContain("no data");
  });

  test("R154: when no site has earlier data the totals add up every site and show no percentage", async () => {
    const options = base({ from: new Date("2024-01-12T00:00:00Z") });
    seedTraffic(fx.store, options);
    const { body } = await get("/?range=7d");
    const start = WEEK_START;
    const all = SITES.reduce(
      (a, site) => a + (expectedTotal(options, site, "visits", start, WHOLE_END) ?? 0),
      0,
    );
    const text = section(body, "totals")
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ");
    expect(text).toContain(`Visits ${fmt(all)}`);
    expect(text).toContain("Change: no earlier figures");
    expect(text).not.toMatch(/\d%/);
    expect(text).not.toContain(" vs ");
  });

  test("R301: each site is one row with its state, name, visits and change, and no other column", async () => {
    const options = base();
    seedTraffic(fx.store, options);
    const { body } = await get("/?range=7d");
    const start = WEEK_START;
    const before = new Date(start.getTime() - 7 * DAY_MS);
    expect(body).toContain("<h1>All sites</h1>");
    expect(body).toContain(
      '<time datetime="2024-01-08">8 Jan</time> to <time datetime="2024-01-14">14 Jan 2024</time><span class="against"> · against <time datetime="2024-01-01">1 Jan</time> to <time datetime="2024-01-07">7 Jan</time>',
    );
    expect(count(body, /<li><a class="site-row"/g)).toBe(SITES.length);
    // The charts and tables of each site stay on its own page.
    expect(body).not.toContain("<caption>Summary for");
    expect(count(body, /<table/g)).toBe(0);
    for (const site of SITES) {
      const text = rowText(body, site, "?range=7d");
      // Totals and change cover the hours that are due, cut at the same point in both ranges.
      const now = expectedTotal(options, site, "visits", start, WHOLE_END);
      const prev = expectedTotal(options, site, "visits", before, start);
      expect(now).not.toBeNull();
      expect(text).toContain(`Visits: ${fmt(now)} Change: ${shown(now, prev)}`);
      for (const gone of ["Page views", "Requests", "Server errors", "Loading speed", "was "]) {
        expect(text).not.toContain(gone);
      }
      const row = rowHtml(body, site, "?range=7d");
      expect(row).not.toContain("row-trend");
      expect(row).not.toContain('class="spark"');
      // The state is a shape named by its word (R150), first in the name cell; the word is not shown.
      expect(row).toContain('<span class="c-name"><svg class="state ');
      expect(row).toContain('role="img" aria-label="');
    }
  });

  test("R155: the rows are sorted by visits, largest first, whatever the names", async () => {
    // Each case leaves one site with far fewer hours, so far fewer visits.
    for (const [small, first] of [
      ["blog.example.com", "example.com"],
      ["example.com", "blog.example.com"],
    ] as const) {
      fx.close();
      fx = fixture();
      seedTraffic(fx.store, base({ siteStart: { [small]: new Date("2024-01-05T00:00:00Z") } }));
      const { body } = await get("/?range=90d");
      const order = [...body.matchAll(/<a class="site-row" href="\/site\/([^"?]*)/g)].map(
        (m) => m[1],
      );
      expect(order).toEqual([first, small]);
    }
  });

  test("R155: a row links to the site's Traffic tab with the range kept", async () => {
    seedTraffic(fx.store, base());
    const { body } = await get("/?range=7d&end=2024-01-10");
    for (const site of SITES) {
      expect(body).toContain(
        `<a class="site-row" href="/site/${site}?range=7d&amp;end=2024-01-10">`,
      );
    }
  });

  test("R170: a count has its thousands separator and no break inside it", async () => {
    seedTraffic(fx.store, base());
    const { body } = await get("/?range=90d");
    const grouped = /<span class="num">\d{1,3}(,\d{3})+<\/span>/;
    expect(section(body, "totals")).toMatch(grouped);
    expect(rowHtml(body, "example.com", "?range=90d")).toMatch(grouped);
  });

  test("R29: a preceding range with nothing stored reads no earlier figures", async () => {
    const options = base({ from: new Date("2024-01-12T00:00:00Z") });
    seedTraffic(fx.store, options);
    const { body } = await get("/?range=7d");
    const text = rowText(body, "example.com", "?range=7d");
    expect(text).toContain("Change: no earlier figures");
    expect(text).not.toContain("was ");
  });

  test("R29: the range all has no preceding range, and its row says so", async () => {
    seedTraffic(fx.store, base());
    const { body } = await get("/?range=all");
    expect(rowText(body, "example.com", "?range=all")).toContain("Change: no preceding range");
    // R96: the range all names no preceding range.
    expect(body).not.toContain("compared with");
  });

  test("R29: the whole-zone daily series is shown on the overview only for days before per-site data (R30)", async () => {
    const options = base({
      from: new Date("2024-01-10T00:00:00Z"),
      zoneFrom: new Date("2023-12-01T00:00:00Z"),
      zoneTo: new Date("2024-01-16T00:00:00Z"),
    });
    seedTraffic(fx.store, options);
    const { body } = await get("/?range=30d");
    const zone = section(body, "zone");
    // 30d is the whole days 2023-12-16 to 2024-01-14: the zone days from 12-16 up to 01-09.
    expect(zone).toContain('<th scope="row">2023-12-16</th>');
    expect(zone).toContain('<th scope="row">2024-01-09</th>');
    expect(zone).not.toContain('<th scope="row">2024-01-10</th>');
    expect(zone).not.toContain('<th scope="row">2023-12-15</th>');
    for (const day of ["2023-12-16", "2024-01-09"]) {
      const f = seedZoneFigures(day);
      for (const value of [f.requests, f.pageViews, f.uniques]) {
        expect(zone).toContain(`<th scope="row">${day}</th><td>${formatNumber(value)}</td>`);
      }
    }
    expect(count(zone, /<svg/g)).toBe(3);
    // R105: the whole-zone charts are the ones that still show a reading beside the bucket read.
    expect(count(zone, /<p class="reading" aria-hidden="true" hidden><\/p>/g)).toBe(3);
    // The per-site days are never filled from the zone series.
    expect(zone).not.toContain("example.com");
  });

  test("R30: with no per-site data at all, every day of the range is a zone day; with per-site data throughout, none", async () => {
    seedTraffic(fx.store, {
      sites: [],
      from: NOW,
      to: NOW,
      zoneFrom: new Date("2024-01-01T00:00:00Z"),
      zoneTo: new Date("2024-01-16T00:00:00Z"),
    });
    const all = section((await get("/?range=7d")).body, "zone");
    expect(all).toContain('<th scope="row">2024-01-15</th>');
    expect(all).toContain('<th scope="row">2024-01-08</th>');
  });

  test("R30: no zone section when per-site data covers the whole range", async () => {
    seedTraffic(
      fx.store,
      base({
        zoneFrom: new Date("2023-06-01T00:00:00Z"),
        zoneTo: new Date("2024-01-16T00:00:00Z"),
      }),
    );
    expect((await get("/?range=90d")).body).not.toContain('id="zone"');
  });

  test("R270, R344: the Traffic band offers two measures, visits and page views, each with its total and its change on the period before", async () => {
    const options = base();
    seedTraffic(fx.store, options);
    const { response, body } = await get("/site/blog.example.com?range=24h");
    expect(response.status).toBe(200);
    expect(measureLinks(body).map((m) => m.label)).toEqual(["Visits", "Page views"]);
    expect(body).not.toContain("Loading speed");
    expect(body).not.toContain("Pages not found");
    expect(count(body, /<section class="band figure"/g)).toBe(1);
    const start = new Date(NOW.getTime() - DAY_MS);
    const before = new Date(start.getTime() - DAY_MS);
    for (const m of MEASURES) {
      const now = expectedTotal(options, "blog.example.com", m.key, start, DUE);
      const prev = expectedTotal(
        options,
        "blog.example.com",
        m.key,
        before,
        new Date(before.getTime() + DUE.getTime() - start.getTime()),
      );
      expect(await bandRead("/site/blog.example.com?range=24h", m)).toBe(
        bandSays(m, now, prev, "the 24 hours before"),
      );
    }
    // The series are those of that site, whose name the chart carries.
    expect(body).toContain('aria-label="Visits per hour for blog.example.com. ');
    expect(body).not.toContain("per hour for example.com");
  });

  test("R29: unknown site stays 404 and a bad parameter stays 400", async () => {
    expect((await get("/site/nobody.example.com")).response.status).toBe(404);
    expect((await get("/site/example.com?range=bad")).response.status).toBe(400);
    expect((await get("/?range=bad")).response.status).toBe(400);
  });
});

describe("ranges", () => {
  async function resolutionOf(search: string): Promise<string> {
    const { body } = await get(`/site/example.com?${search}`);
    return /<caption>Visits per (hour|day|month) for/.exec(body)?.[1] ?? "none";
  }

  function span(days: number): string {
    const from = new Date("2023-03-01T00:00:00Z");
    const to = new Date(from.getTime() + (days - 1) * DAY_MS);
    return `from=${from.toISOString().slice(0, 10)}&to=${to.toISOString().slice(0, 10)}`;
  }

  test("R343: custom ranges of 7, 8, 90 and 91 days draw daily, daily, daily and monthly points, never hourly", async () => {
    seedTraffic(fx.store, base());
    expect(await Promise.all([7, 8, 90, 91].map((d) => resolutionOf(span(d))))).toEqual([
      "day",
      "day",
      "day",
      "month",
    ]);
  });

  test("R159: the named ranges draw hourly, daily and monthly points as stated", async () => {
    seedTraffic(fx.store, base());
    const kinds = await Promise.all(
      ["24h", "7d", "30d", "90d", "12m", "all"].map((r) => resolutionOf(`range=${r}`)),
    );
    expect(kinds).toEqual(["hour", "day", "day", "day", "month", "month"]);
  });

  test("R335: the point count follows the resolution (rows of the first table)", async () => {
    seedTraffic(fx.store, base());
    const rows = async (search: string) => {
      const { body } = await get(`/site/example.com?${search}`);
      const table = /<caption>Visits[^<]*<\/caption>[\s\S]*?<\/table>/.exec(body)?.[0] ?? "";
      return count(table, /<tr[^>]*><th scope="row">/g);
    };
    // R335: the whole days of the range, and one more bar for today (24 hours at 24h).
    expect(await rows("range=24h")).toBe(24);
    expect(await rows("range=7d")).toBe(7 + 1);
    expect(await rows("range=30d")).toBe(30 + 1);
    expect(await rows("range=90d")).toBe(90 + 1);
    expect(await rows("range=12m")).toBe(13);
    expect(await rows(span(7))).toBe(7);
  });

  test("R31: the range is kept in the navigation and in the links to sites; there is no custom-dates control", async () => {
    seedTraffic(fx.store, base());
    const week = (await get("/?range=7d")).body;
    expect(week).toContain('aria-label="7d, 7 days" aria-current="true">7d</a>');
    for (const r of ["24h", "7d", "30d", "90d", "12m", "all"]) {
      expect(week).toContain(r === "30d" ? 'href="/" aria-label' : `href="/?range=${r}"`);
    }
    for (const site of SITES)
      expect(week).toContain(`<a class="site-row" href="/site/${site}?range=7d">`);
    expect(week).not.toContain('type="date"');

    const page = (await get("/site/example.com?range=90d")).body;
    expect(page).toContain('aria-label="90d, 90 days" aria-current="true">90d</a>');

    // A custom range keeps answering, and its dates stay in the links to sites.
    const custom = (await get("/?from=2024-01-01&to=2024-01-31")).body;
    expect(custom).toContain(
      '<a class="site-row" href="/site/example.com?range=custom&amp;from=2024-01-01&amp;to=2024-01-31">',
    );
    expect(custom).not.toContain('name="from"');
    // A custom range is none of the six: no range is marked current.
    expect(custom).not.toContain('aria-current="true"');
  });

  test("R31: the form can be submitted: the policy allows a form to this origin", async () => {
    const { response } = await get("/");
    expect(response.headers.get("content-security-policy")).toContain("form-action 'self'");
  });
});

describe("gaps, UTC and estimates", () => {
  test("R39: a missing bucket is an empty column of the band and reads no data, never zero", async () => {
    const options = base({ missingDays: ["2024-01-10"] });
    seedTraffic(fx.store, options);
    const { body } = await get("/site/example.com?range=30d");
    expect(count(body, /<th scope="row">2024-01-10<\/th><td>no data<\/td>/g)).toBe(1);
    expect(body).not.toMatch(/<th scope="row">2024-01-10<\/th><td>0<\/td>/);
    // The 30 whole days from 16 Dec and today: 10 Jan is the 26th of them, and the only column without a bar.
    const cols = columns(body);
    expect(cols).toHaveLength(30 + 1);
    expect(empty(cols)).toEqual([25]);
    expect(body).not.toContain('class="legend"');
    const day = expectedBucket(options, "example.com", "visits", "2024-01-09");
    expect(body).toContain(`<th scope="row">2024-01-09</th><td>${fmt(day)}</td>`);
  });

  test("R39: a missing day does not show as a zero in the row", async () => {
    seedTraffic(fx.store, base({ missingDays: ["2024-01-10"] }));
    const { body } = await get("/?range=30d");
    expect(rowText(body, "example.com", "")).not.toContain("Visits: 0 ");
  });

  test("R39: a missing hour is an empty column in an hourly range", async () => {
    seedTraffic(fx.store, base({ missingHours: ["2024-01-14T20:00:00Z"] }));
    const { body } = await get("/site/example.com?range=24h");
    expect(body).toContain('<th scope="row">2024-01-14 20:00</th><td>no data</td>');
    // The 24 hours start at 12:00 on the 14th: 20:00 is the ninth.
    expect(empty(columns(body))).toEqual([8]);
  });

  test("R41: a sampled day is marked as an estimate where it is shown, and only there", async () => {
    const options = base({ sampledDays: [{ site: "example.com", day: "2024-01-10" }] });
    seedTraffic(fx.store, options);
    const overview = (await get("/?range=30d")).body;
    expect(overview).toContain(ESTIMATE_NOTE);
    // The visits of the sampled site and the totals carry the mark; the other site does not.
    expect(count(rowText(overview, "example.com", ""), /~[\d,]+ \(estimate\)/g)).toBe(1);
    expect(section(overview, "totals").replace(/<[^>]*>/g, "")).toMatch(/~[\d,]+ \(estimate\)/);
    expect(rowText(overview, "blog.example.com", "")).not.toContain("estimate");
    const { body } = await get("/site/example.com?range=30d");
    const day = expectedBucket(options, "example.com", "visits", "2024-01-10");
    expect(body).toContain(`<th scope="row">2024-01-10</th><td>~${fmt(day)} (estimate)</td>`);
    // I6: no marker and no legend on the chart; the mark is in the figure, its line and the table text.
    expect(body).not.toContain('class="marker');
    expect(body).not.toContain('class="legend"');
    for (const m of MEASURES) {
      expect(await bandRead("/site/example.com?range=30d", m)).toMatch(
        new RegExp(`^~${NUM} \\(estimate\\) \\| [+-]?\\d+% on the 30 days before \\(estimate\\)$`),
      );
    }
    const blog = await get("/site/blog.example.com?range=30d");
    expect(blog.body).not.toContain("estimate");
  });

  test("R41: with no sampled row there is no estimate mark and no note", async () => {
    seedTraffic(fx.store, base());
    for (const path of ["/?range=30d", "/site/example.com?range=7d", "/?range=all"]) {
      const { body } = await get(path);
      expect(body).not.toContain("estimate");
      expect(body).not.toContain("~");
    }
  });

  test("R41: a sampled day marks the month it lies in", async () => {
    seedTraffic(fx.store, base({ sampledDays: [{ site: "example.com", day: "2023-11-05" }] }));
    const { body } = await get("/site/example.com?range=12m");
    expect(body).toMatch(/<th scope="row">2023-11<\/th><td>~[\d,]+ \(estimate\)<\/td>/);
    expect(body).toMatch(/<th scope="row">2023-12<\/th><td>[\d,]+<\/td>/);
  });
});

describe("without scripting", () => {
  test("R43: the response alone holds every seeded figure, one band and one table", async () => {
    const options = base();
    seedTraffic(fx.store, options);
    for (const m of MEASURES) {
      const page = (await get(`/site/example.com?range=24h&measure=${m.name}`)).body;
      const table = section(page, "traffic");
      for (let t = NOW.getTime() - DAY_MS; t < NOW.getTime(); t += HOUR_MS) {
        const hour = new Date(t).toISOString().replace(".000Z", "Z");
        const value = expectedBucket(options, "example.com", m.key, hour);
        expect(value).not.toBeNull();
        expect(table).toContain(
          `<th scope="row">${hour.slice(0, 10)} ${hour.slice(11, 16)}</th><td>${fmtOf(m.key, value)}</td>`,
        );
      }
      expect(count(page, /<div class="hz[ "][^>]* role="img"/g)).toBe(1);
      expect(count(page, /<svg class="spark"/g)).toBe(0);
      expect(count(table, /<table/g)).toBe(1);
    }

    const overview = await get("/?range=30d");
    expect(overview.body).not.toContain("row-trend");
    expect(overview.body).not.toContain("c-series");
    expect(count(overview.body, /<svg class="spark"/g)).toBe(0);
    // Every figure of a row is text: the series only draws what the row's text gives.
    for (const site of SITES) {
      expect(rowText(overview.body, site, "")).toMatch(/Visits: [\d,]+ Change: /);
    }
    expect(count(overview.body, /<script[^>]*>[^<]/g)).toBe(0);
  });

  test("R43: the band has one column for each row of the table, and past 40 the bars take more of their bucket", async () => {
    seedTraffic(fx.store, base());
    const { body } = await get("/site/example.com?range=90d");
    const rows = count(body, /<tr[^>]*><th scope="row">\d{4}-\d{2}-\d{2}<\/th>/g);
    // R335: the 90 whole days and today as one more bar.
    expect(rows).toBe(90 + 1);
    expect(columns(body)).toHaveLength(rows);
    expect(bandOf(body)).toContain('<div class="hz dense"');
    // A week of whole days and today keeps the narrower bars.
    const week = (await get("/site/example.com?range=7d")).body;
    expect(columns(week)).toHaveLength(7 + 1);
    expect(bandOf(week)).toContain('<div class="hz" ');
  });

  test("R43, R348: the band's chart has a role and a name, and its figures follow as a table served in view", async () => {
    seedTraffic(fx.store, base());
    const { body } = await get("/site/example.com?range=30d");
    expect(body).toContain(
      '<div class="hz" role="img" aria-label="Visits per day for example.com. The figures follow as a table." data-figures="band-figures-traffic">',
    );
    const table = section(body, "traffic");
    expect(table).toContain(
      '<div class="band-figures" id="band-figures-traffic">\n<div class="tablebox">',
    );
    expect(table).toContain("<caption>Visits per day for example.com</caption>");
    // R348: nothing in the served page hides the table; the script hides it once the bars can be read.
    expect(table).not.toContain("visually-hidden");
    expect(table).not.toContain("<details");
  });
});

describe("references and escaping", () => {
  test("R44: pages with charts refer to no other host, and script and style are files", async () => {
    seedTraffic(fx.store, base({ zoneFrom: new Date("2023-05-01T00:00:00Z"), zoneTo: NOW }));
    for (const path of [
      "/",
      "/?range=all",
      "/?range=24h",
      "/site/example.com?range=12m",
      "/?from=2024-01-01&to=2024-01-31",
    ]) {
      const { body } = await get(path);
      expect(body).not.toMatch(/https?:/i);
      expect(body).not.toContain("//");
      expect(body).not.toContain("xmlns");
      expect(body).not.toMatch(/\sstyle=|<style|\son[a-z]+=/i);
      expect(body).not.toMatch(/<script(?![^>]*\ssrc="\/assets\/vigia\.js")[^>]*>/i);
      expect(body).not.toMatch(/<script[^>]*>[^<]/i);
      for (const link of body.matchAll(/(?:href|src|action)="([^"]*)"/g)) {
        expect(link[1]).toMatch(/^(?:\/(?!\/)|#main$|#figure$)/);
      }
    }
  });

  test("R52: markup in a site name is text in the headings, tables, charts and links of the overview and the site page", async () => {
    const shown = escapeHtml(HOSTILE);
    const handler = fx.handler({ sites: [HOSTILE] });
    const overview = await handler(request("/")).text();
    const site = await handler(request(`/site/${encodeURIComponent(HOSTILE)}`)).text();
    expect(overview).toContain(`<span class="trunc">${shown}</span>`);
    expect(site).toContain(`<caption>Visits per day for ${shown}</caption>`);
    expect(site).toContain(
      `aria-label="Visits per day for ${shown}. The figures follow as a table."`,
    );
    for (const body of [overview, site]) {
      expect(body).not.toContain("<script>alert");
      expect(body).not.toContain('</title>"');
      expect(body).not.toContain("\u0000");
      expect(body).not.toContain(String.fromCodePoint(0x202e));
      expect(body.match(/<script/g)?.length).toBe(1);
    }
  });
});

describe("assets", () => {
  test("R44: the stylesheet and the script are served from this origin with their own types", async () => {
    const css = await get("/assets/vigia.css");
    expect(css.response.status).toBe(200);
    expect(css.response.headers.get("content-type")).toMatch(/^text\/css/);
    expect(css.body).toContain(".tablebox");
    expect(css.body).toContain(".gap");
    const js = await get("/assets/vigia.js");
    expect(js.response.status).toBe(200);
    expect(js.response.headers.get("content-type")).toMatch(/^text\/javascript/);
    expect(js.body).toContain("plotLeft");
    expect((await get("/assets/hover.js")).response.status).toBe(404);
    for (const { body } of [css, js]) {
      expect(body).not.toMatch(/https?:|\/\/|@import/);
    }
    // R376: the only files the style sheet names are the two weights of Inter, from this origin.
    expect([...css.body.matchAll(/url\(([^)]*)\)/g)].map((m) => m[1])).toEqual([
      `"${assetPath("inter-400.woff2")}"`,
      `"${assetPath("inter-600.woff2")}"`,
    ]);
    expect(js.body).not.toMatch(/url\(/);
    seedTraffic(fx.store, base());
    const page = (await get("/")).body;
    expect(page).toContain('<link rel="stylesheet" href="/assets/vigia.css">');
    expect(page).toContain('<script src="/assets/vigia.js" defer></script>');
  });

  test("R53: the assets carry the four headers for GET and HEAD, and the host and method checks apply", async () => {
    for (const path of [
      "/assets/vigia.css",
      "/assets/vigia.js",
      assetPath("icon.svg"),
      assetPath("inter-400.woff2"),
      assetPath("icon-512.png"),
    ]) {
      for (const method of ["GET", "HEAD"]) {
        const r = fx.handler()(request(path, { method }));
        expect(r.status).toBe(200);
        expect(r.headers.get("content-security-policy")).toContain("default-src 'self'");
        expect(r.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
        expect(r.headers.get("x-content-type-options")).toBe("nosniff");
        expect(r.headers.get("referrer-policy")).toBe("no-referrer");
        expect(await r.text()).toBe(method === "GET" ? await (await get(path)).body : "");
      }
      expect(fx.handler()(request(path, { method: "POST" })).status).toBe(405);
      expect(fx.handler()(request(path, { host: "evil.example.com" })).status).toBe(421);
    }
    expect((await get("/assets/other.css")).response.status).toBe(404);
  });

  test("R85 (amended by R231): the script holds no number formatting or arithmetic on figures, and its one request is for a page of this origin", async () => {
    const body = (await get("/assets/vigia.js")).body;
    // The navigation part is the only one that asks for anything or reads the address.
    const [js = "", nav = ""] = body.split("/*\n * Moving between views without a reload.");
    expect(nav).not.toBe("");
    // R231: one fetch, only for an address of this origin that a click or a form named.
    expect(nav.split("fetch(")).toHaveLength(2);
    expect(nav.split("if (!ours(url)) return;")).toHaveLength(3);
    expect(nav).not.toMatch(
      /XMLHttpRequest|sendBeacon|WebSocket|EventSource|localStorage|sessionStorage|indexedDB|cookie|innerHTML|outerHTML|insertAdjacentHTML|eval|new Function|document\.write|import\(|window\.open/,
    );
    expect(js).toContain("textContent");
    expect(js).not.toMatch(
      /fetch|XMLHttpRequest|sendBeacon|WebSocket|EventSource|toFixed|toLocaleString|toPrecision|Intl|parseInt|parseFloat|Number\(|reduce|\+=|-=|Math\.(round|ceil|abs|pow|sqrt)/,
    );
    // Nothing is stored in the browser, and nothing is written as markup or as a style.
    expect(js).not.toMatch(
      /localStorage|sessionStorage|indexedDB|cookie|innerHTML|outerHTML|insertAdjacentHTML|\.style\b|setAttribute\("style"|eval|new Function|document\.write|import\(|new Image|location|window\.open|\+text\(|\+cell|\+head/,
    );
  });
});

describe("bounds, partial data and like-for-like changes", () => {
  const HUNDRED_YEARS = "/?from=1924-02-01&to=2024-01-09";

  test("R31: a 100-year custom range stays small, and its zone section is bounded by the stored zone days", async () => {
    seedTraffic(
      fx.store,
      base({
        from: new Date("2024-01-10T00:00:00Z"),
        zoneFrom: new Date("2023-06-01T00:00:00Z"),
        zoneTo: new Date("2024-01-16T00:00:00Z"),
      }),
    );
    const { response, body } = await get(HUNDRED_YEARS);
    expect(response.status).toBe(200);
    expect(body.length).toBeLessThan(600_000);
    const zone = section(body, "zone");
    expect(zone).toContain('<th scope="row">2023-06</th>');
    expect(zone).toContain('<th scope="row">2024-01</th>');
    expect(zone).not.toContain('<th scope="row">2023-05</th>');
    expect(count(zone, /<svg/g)).toBe(3);
  });

  test("R31: with no zone data stored, the zone section is one line; a range to year 9999 is bounded too", async () => {
    seedTraffic(fx.store, base({ from: new Date("2024-01-10T00:00:00Z") }));
    expect((await get(HUNDRED_YEARS)).body.length).toBeLessThan(600_000);
    const { body } = await get("/?range=30d");
    expect(section(body, "zone")).toContain("No whole-zone data stored.");
    expect(count(section(body, "zone"), /<svg/g)).toBe(0);
    const far = await get("/?from=2000-01-01&to=9999-12-31");
    expect(far.response.status).toBe(200);
    expect(far.body.length).toBeLessThan(600_000);
  });

  test("R41: a sampled day in the preceding range marks the change", async () => {
    seedTraffic(fx.store, base({ sampledDays: [{ site: "example.com", day: "2024-01-03" }] }));
    const { body } = await get("/site/example.com?range=7d");
    for (const m of MEASURES) {
      expect(await bandRead("/site/example.com?range=7d", m)).toMatch(
        new RegExp(`^${NUM} \\| [+-]?\\d+% on the 7 days before \\(estimate\\)$`),
      );
    }
    expect(body).toContain(ESTIMATE_NOTE);
  });

  test("R39: a day with only some hours stored is partial, in the table and the total", async () => {
    const options = base({ missingHours: ["2024-01-10T05:00:00Z"] });
    seedTraffic(fx.store, options);
    const { body } = await get("/site/example.com?range=30d");
    const day = expectedBucket(options, "example.com", "visits", "2024-01-10");
    expect(body).toContain(`<th scope="row">2024-01-10</th><td>${fmt(day)} (incomplete)</td>`);
    expect(count(body, /<th scope="row">2024-01-1[^0]<\/th><td>[\d,]+<\/td>/g)).toBeGreaterThan(0);
    expect(body).not.toContain('class="legend"');
    expect(textIn(body, "hf")).toMatch(/^[\d,]+ \(incomplete\)$/);
    const year = (await get("/site/example.com?range=12m")).body;
    expect(year).toMatch(/<th scope="row">2024-01<\/th><td>[\d,]+ \(incomplete\)<\/td>/);
    // Every hour up to the current one is over, so none is partial.
    const hourly = (await getTraffic("/site/example.com?range=24h")).body;
    expect(hourly).not.toContain("(incomplete)");
  });

  test("R39: hours and days not yet due are not collected yet: neither gap nor partial", async () => {
    seedTraffic(fx.store, base());
    const { body } = await get("/site/example.com?from=2024-01-10&to=2024-01-20");
    expect(body).toContain('<th scope="row">2024-01-16</th><td>not yet collected</td>');
    expect(body).toContain('<th scope="row">2024-01-20</th><td>not yet collected</td>');
    expect(body).not.toMatch(/<th scope="row">2024-01-1[6-9]<\/th><td>no data/);
    // 10 to 14 Jan are whole days, today (15) holds the hours due, and 16 to 20 are empty columns after it.
    const cols = columns(body);
    expect(cols).toHaveLength(11);
    expect(cols[5]).toStartWith('<span class="hz-c t" data-i="5"><svg');
    expect(empty(cols)).toEqual([6, 7, 8, 9, 10]);
    expect(body).toMatch(/<th scope="row">2024-01-15<\/th><td>[\d,]+<\/td>/);
    expect(body).not.toContain('class="legend"');
  });

  test("R333: both totals cover the 30 whole days ending yesterday and the 30 before them, never today", async () => {
    const options = base();
    seedTraffic(fx.store, options);
    const start = new Date("2023-12-16T00:00:00Z");
    const end = new Date("2024-01-15T00:00:00Z");
    const elapsed = end.getTime() - start.getTime();
    const before = new Date(start.getTime() - 30 * DAY_MS);
    for (const m of MEASURES) {
      const now = expectedTotal(options, "example.com", m.key, start, end);
      const prev = expectedTotal(
        options,
        "example.com",
        m.key,
        before,
        new Date(before.getTime() + elapsed),
      );
      expect(await bandRead("/site/example.com?range=30d", m)).toBe(
        bandSays(m, now, prev, "the 30 days before"),
      );
    }
  });

  test("R29: a steady series shows 0% on the period before; a growing one shows the rise of its totals", async () => {
    const from = Date.parse("2023-11-01T00:00:00Z");
    const write = (figure: (hours: number) => number) => {
      const rows = [];
      for (let t = from; t < NOW.getTime(); t += HOUR_MS) {
        const n = figure((t - from) / HOUR_MS);
        rows.push({
          site: "example.com",
          hour: new Date(t).toISOString().replace(".000Z", "Z"),
          visits: n,
          pageViews: n,
          requests: n,
          bytes: n,
          cachedRequests: 0,
        });
      }
      fx.store.writeHourly(rows, undefined);
    };
    const figures = async () => {
      const { body } = await get("/site/example.com?range=7d");
      return {
        now: Number(textIn(body, "hf").replaceAll(",", "")),
        change: /^(\S+) on the 7 days before$/.exec(textIn(body, "hs"))?.[1],
      };
    };
    write(() => 10);
    const steady = await figures();
    // 7 days of 24 hours of 10 visits, as in the 7 days before.
    expect(steady.now).toBe(7 * 24 * 10);
    expect(steady.change).toBe("0%");
    fx.close();
    fx = fixture();
    write((h) => 10 + h * 3);
    const growing = await figures();
    // Hour h holds 10 + 3h: the range is the 168 hours from 8 Jan, the period before the 168 before them.
    const sum = (a: number, b: number) => {
      let total = 0;
      for (let h = a; h < b; h++) total += 10 + 3 * h;
      return total;
    };
    const first = (WEEK_START.getTime() - from) / HOUR_MS;
    const now = sum(first, first + 168);
    const prev = sum(first - 168, first);
    expect(growing.now).toBe(now);
    expect(growing.change).toBe(pct(now, prev));
    expect(growing.change).toMatch(/^\+\d+%$/);
  });

  test("R29: fewer than half of the due units paired gives no percentage", async () => {
    seedTraffic(fx.store, base({ from: new Date("2023-12-05T00:00:00Z") }));
    const { body } = await get("/?range=30d");
    for (const site of SITES) {
      const text = rowText(body, site, "");
      expect(text).toMatch(/Visits: [\d,]+ Change: incomplete data/);
    }
    expect(body).not.toMatch(/Change: [+-]\d/);
  });
});

describe("due hours, aligned changes and bounds", () => {
  test("R39: at 10:30 with hours stored through 08:00, the hour 09:00 is not yet collected: no gap, no partial, a like-for-like change", async () => {
    await setNow(new Date("2024-01-15T10:30:00Z"));
    const options = base({
      from: new Date("2024-01-01T00:00:00Z"),
      to: new Date("2024-01-15T09:00:00Z"),
    });
    seedTraffic(fx.store, options);
    const { body } = await getTraffic("/site/example.com?range=24h");
    expect(body).toContain('<th scope="row">2024-01-15 09:00</th><td>not yet collected</td>');
    expect(tableOf(body)).not.toContain("no data");
    expect(body).not.toContain("(incomplete)");
    const start = new Date("2024-01-14T10:00:00Z");
    const before = new Date(start.getTime() - 24 * HOUR_MS);
    for (const m of MEASURES) {
      const now = expectedTotal(
        options,
        "example.com",
        m.key,
        start,
        new Date("2024-01-15T09:00:00Z"),
      );
      const prev = expectedTotal(
        options,
        "example.com",
        m.key,
        before,
        new Date(start.getTime() - HOUR_MS),
      );
      expect(await bandRead("/site/example.com?range=24h", m)).toBe(
        bandSays(m, now, prev, "the 24 hours before"),
      );
    }
  });

  test("R39: zone days not yet due read not yet collected, not no data", async () => {
    await setNow(new Date("2024-01-15T10:30:00Z"));
    seedTraffic(
      fx.store,
      base({
        from: new Date("2024-01-20T00:00:00Z"),
        zoneFrom: new Date("2023-12-01T00:00:00Z"),
        zoneTo: new Date("2024-01-14T00:00:00Z"),
      }),
    );
    const zone = section((await get("/?range=30d")).body, "zone");
    expect(zone).toContain('<th scope="row">2024-01-13</th><td>');
    expect(zone).not.toContain('<th scope="row">2024-01-13</th><td>not yet');
    expect(zone).toContain('<th scope="row">2024-01-14</th><td>not yet collected</td>');
    expect(zone).not.toContain("no data");
  });

  test("R29: ten days missing in the current 30 days: the change rests on the paired days and is partial", async () => {
    const missingDays = Array.from({ length: 10 }, (_, i) => `2023-12-${20 + i}`);
    const options = base({ missingDays });
    seedTraffic(fx.store, options);
    const start = new Date("2023-12-16T00:00:00Z");
    const due = new Date("2024-01-15T00:00:00Z"); // the whole days end with yesterday (R333)
    const shift = (d: Date) => new Date(d.getTime() - 30 * DAY_MS);
    const gap = [new Date("2023-12-20T00:00:00Z"), new Date("2023-12-30T00:00:00Z")] as const;
    for (const m of MEASURES) {
      const sum = (a: Date, b: Date) => expectedTotal(options, "example.com", m.key, a, b) ?? 0;
      const full = (a: Date, b: Date) => expectedTotal(base(), "example.com", m.key, a, b) ?? 0;
      const current = sum(start, gap[0]) + sum(gap[1], due);
      const earlier = full(shift(start), shift(gap[0])) + full(shift(gap[1]), shift(due));
      const now = expectedTotal(options, "example.com", m.key, start, due);
      expect(await bandRead("/site/example.com?range=30d", m)).toBe(
        `${fmtOf(m.key, now)} (incomplete) | ${pct(current, earlier)} on the 30 days before (incomplete)`,
      );
    }
  });

  test("R29: one missing hour in the preceding year does not hide the 12 month change; it is marked partial", async () => {
    const lost = "2022-06-01T05:00:00Z";
    const options = base({ from: new Date("2022-01-01T00:00:00Z"), missingHours: [lost] });
    seedTraffic(fx.store, options);
    const start = new Date("2023-01-01T00:00:00Z");
    const before = new Date("2022-01-01T00:00:00Z");
    const due = new Date("2024-01-01T00:00:00Z"); // the 12 whole months end with December (R334)
    const counterpart = "2023-06-01T05:00:00Z";
    for (const m of MEASURES) {
      const current =
        (expectedTotal(options, "example.com", m.key, start, due) ?? 0) -
        seedFigures("example.com", counterpart)[m.key];
      const earlier =
        expectedTotal(
          options,
          "example.com",
          m.key,
          before,
          new Date(before.getTime() + (due.getTime() - start.getTime())),
        ) ?? 0;
      expect(changeText(current, earlier)).toMatch(/^[+-]?\d/);
      const total = fmtOf(m.key, expectedTotal(options, "example.com", m.key, start, due));
      expect(await bandRead("/site/example.com?range=12m", m)).toBe(
        `${total} | ${pct(current, earlier)} on the 12 months before (incomplete)`,
      );
    }
  });

  test("R31: a custom range wholly before the stored data keeps its start and shows no data rows, monthly", async () => {
    seedTraffic(fx.store, base());
    const { response, body } = await get("/?from=1990-01-01&to=2005-01-01");
    expect(response.status).toBe(200);
    expect(
      rowText(body, "example.com", "?range=custom&amp;from=1990-01-01&amp;to=2005-01-01"),
    ).toContain("Visits: no data");
    expect(body).not.toContain("not yet collected");
    expect(body.length).toBeLessThan(600_000);
  });

  test("R31: ten years of zone days with no site data render as monthly points, in a small page", async () => {
    seedTraffic(fx.store, {
      sites: [],
      from: NOW,
      to: NOW,
      zoneFrom: new Date("2014-01-16T00:00:00Z"),
      zoneTo: new Date("2024-01-16T00:00:00Z"),
    });
    const { response, body } = await get("/?range=all");
    expect(response.status).toBe(200);
    const zone = section(body, "zone");
    expect(count(zone, /<th scope="row">\d{4}-\d{2}-\d{2}<\/th>/g)).toBe(0);
    const months = count(zone, /<th scope="row">\d{4}-\d{2}<\/th>/g);
    expect(months).toBeGreaterThanOrEqual(3 * 120);
    expect(months).toBeLessThanOrEqual(3 * 125);
    expect(body.length).toBeLessThan(500_000);
  });
});

describe("speed", () => {
  test("R46: one overview request on five years of data renders within 1000 ms (smoke; the p95 check is bun run perf)", async () => {
    seedTraffic(fx.store, {
      sites: SITES,
      from: new Date("2019-01-15T00:00:00Z"),
      to: NOW,
    });
    const started = performance.now();
    const { response } = await get("/?range=all");
    expect(response.status).toBe(200);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("range form", () => {
  test("R76: the dates line under the title reserves a height on the overview and a site page", async () => {
    seedTraffic(fx.store, base());
    for (const path of ["/", "/?range=24h", "/?range=all"]) {
      expect((await get(path)).body).toContain('<h1>All sites</h1>\n<p class="dates">');
    }
    expect((await get("/site/example.com")).body).toContain('<p class="dates">');
    const css = (await get("/assets/vigia.css")).body;
    expect(css).toMatch(/p\.dates \{ min-height: 59px; \}/);
    expect(css).not.toMatch(/h1 \+ p[^{]*\{[^}]*min-height/);
  });
});

/** The table of the Traffic card: the measures above it show "no data" for what is not seeded. */
function tableOf(body: string): string {
  return /<table>[\s\S]*?<\/table>/.exec(body)?.[0] ?? "";
}

/** The days of the default range, `2023-12-17` to `2024-01-15`. */
function _days30(): string[] {
  return Array.from({ length: 30 }, (_, i) =>
    new Date(Date.parse("2023-12-17T00:00:00Z") + i * DAY_MS).toISOString().slice(0, 10),
  );
}

describe("traffic tab chart", () => {
  test("R335, R341: the band draws each whole day and today apart, with the usual line over them", async () => {
    const options = base();
    seedTraffic(fx.store, options);
    const { body } = await get("/site/example.com?range=30d");
    // The 30 whole days and today, the last column, drawn apart (R335).
    const cols = columns(body);
    expect(cols).toHaveLength(30 + 1);
    expect(cols.findIndex((c) => c.includes('class="hz-c t'))).toBe(30);
    expect(bandOf(body)).toContain('<svg class="hz-line"');
    expect(body).not.toContain('class="legend"');

    // The chosen measure is the one drawn: its name, link and figures.
    const views = (await get("/site/example.com?range=30d&measure=views")).body;
    expect(views).toContain("<caption>Page views per day for example.com</caption>");
    expect(measureLinks(views).filter((m) => m.current)).toEqual([
      { label: "Page views", href: "/site/example.com?measure=views", current: true },
    ]);
    const day = expectedBucket(options, "example.com", "pageViews", "2024-01-05");
    expect(views).toContain(`<th scope="row">2024-01-05</th><td>${fmt(day)}</td>`);

    // A gap, a sampled day and a partial day add their marks to the table text.
    fx.close();
    fx = fixture();
    seedTraffic(
      fx.store,
      base({
        missingDays: ["2024-01-10"],
        sampledDays: [{ site: "example.com", day: "2024-01-12" }],
        missingHours: ["2024-01-05T05:00:00Z"],
      }),
    );
    const marked = (await getTraffic("/site/example.com?range=30d")).body;
    expect(marked).toContain("(estimate)");
    expect(marked).toContain("(incomplete)");
    expect(marked).toContain("no data</td>");

    // The range all has no period before: the line says so.
    const all = (await get("/site/example.com?range=all")).body;
    expect(textIn(all, "hs")).toBe("no earlier figures");
  });

  test("R341, R343: the usual line is dashed in the previous token, and the range has no line or area style", async () => {
    const css = (await get("/assets/vigia.css")).body;
    expect(css).toContain(
      ".hz-line line { stroke: var(--previous); stroke-width: 1.5; stroke-dasharray: 5 5; }",
    );
    expect(css).not.toMatch(/path\.now|path\.soft|\.area-top|\.area-bottom|\.per-hour/);
    seedTraffic(fx.store, base());
    for (const search of ["range=30d", "range=24h"]) {
      const { body } = await get(`/site/example.com?${search}`);
      expect(body).not.toContain("per-hour");
      expect(body).not.toContain('class="now"');
    }
  });

  test("R270: loading speed and the not-found share are not on Traffic: no tile, and an address that names one reads as visits", async () => {
    const end = new Date("2024-01-15T00:00:00Z");
    seedTraffic(fx.store, base());
    seedVitals(fx.store, { site: "example.com", from: new Date("2023-10-01T00:00:00Z"), to: end });
    seedStatuses(fx.store, {
      site: "example.com",
      from: new Date("2023-10-01T00:00:00Z"),
      to: end,
    });
    for (const measure of ["speed", "notfound"]) {
      const { body } = await get(`/site/example.com?range=30d&end=2024-01-14&measure=${measure}`);
      const shown = bandOf(body) + section(body, "traffic");
      expect(shown).not.toContain("Loading speed");
      expect(shown).not.toContain("Pages not found");
      expect(measureLinks(body).map((m) => m.label)).toEqual(["Visits", "Page views"]);
      expect(body).toContain("<caption>Visits per day for example.com</caption>");
    }
  });

  test("R270: the requests tile is gone from Traffic, and an old measure reads as visits", async () => {
    seedTraffic(fx.store, base());
    const { body } = await get("/site/example.com?measure=requests");
    const shown = bandOf(body) + section(body, "traffic");
    expect(shown).not.toContain("Requests");
    expect(shown).not.toContain("Data sent");
    expect(measureLinks(body).filter((m) => m.current)).toEqual([
      { label: "Visits", href: "/site/example.com", current: true },
    ]);
  });

  test("R344: the labels under the band name the day and month, three on a phone and five from 700 px, with Today last", async () => {
    seedTraffic(fx.store, base());
    const labels = (body: string, cls: string) =>
      [
        ...(/<div class="hz-ax"[^>]*>([\s\S]*?)<\/div>/
          .exec(body)?.[1]
          ?.matchAll(new RegExp(`<span${cls}><time[^>]*>([^<]*)</time>`, "g")) ?? []),
      ].map((m) => m[1]);
    const { body } = await get("/site/example.com?range=30d");
    // The 30 whole days start on 16 Dec: a phone shows the 6th, 16th and 26th of them, and from
    // 700 px the 4th, 10th, 16th, 22nd and 28th: the 16th is in both.
    expect(labels(body, "")).toEqual(["31 Dec"]);
    expect(labels(body, ' class="narrow"')).toEqual(["21 Dec", "10 Jan"]);
    expect(labels(body, ' class="wide"')).toEqual(["19 Dec", "25 Dec", "6 Jan", "12 Jan"]);
    expect(labels(body, ' class="on"')).toEqual(["Today"]);
    const css = (await get("/assets/vigia.css")).body;
    expect(css).toContain(".hz-ax .wide { visibility: hidden; }");
    expect(css).toMatch(
      /@media \(min-width: 700px\) \{[^@]*\.hz-ax \.narrow \{ visibility: hidden; \}/,
    );
    expect(css).toMatch(
      /@media \(min-width: 700px\) \{[^@]*\.hz-ax \.wide \{ visibility: visible; \}/,
    );
  });

  test("R344: each row of the table carries what reading its bar puts in the place of the total", async () => {
    const options = base();
    seedTraffic(fx.store, options);
    const { body } = await get("/site/example.com?range=30d");
    // 5 Jan 2024, a Friday, is the 21st of the whole days from 16 Dec.
    const value = fmt(expectedBucket(options, "example.com", "visits", "2024-01-05"));
    expect(body).toContain(
      `<tr data-i="20" data-figure="${value}" data-against="on a usual Friday"><th scope="row">2024-01-05</th><td>${value}</td>`,
    );
    // The figure and line of the band are those of the whole range until a bar is read.
    expect(body).toContain('<p class="hs" aria-live="polite">');
  });

  test("R335: today is drawn apart and is in no total", async () => {
    seedTraffic(fx.store, base({ siteStart: { "example.com": new Date("2024-01-15T00:00:00Z") } }));
    const { body } = await get("/site/example.com?range=30d");
    // Only today holds figures: the whole days are empty and the total reads no data.
    expect(textIn(body, "hf")).toBe("no data");
    const cols = columns(body);
    expect(empty(cols)).toHaveLength(30);
    expect(cols[30]).toStartWith('<span class="hz-c t" data-i="30"><svg');
    expect(bandOf(body)).not.toContain('class="pk"');
  });

  test("R104: hours missed inside the unfinished bucket keep their incomplete mark", async () => {
    seedTraffic(fx.store, base({ missingHours: ["2024-01-15T05:00:00Z", "2024-01-15T06:00:00Z"] }));
    const day = (await getTraffic("/site/example.com?range=30d")).body;
    expect(day).toMatch(/<th scope="row">2024-01-15<\/th><td>[\d,]+ \(incomplete\)<\/td>/);
    // The marks are written in the figures themselves; no block explains them.
    expect(day).not.toContain("data-explanation");
    // The month of the year view is the same.
    const year = (await getTraffic("/site/example.com?range=12m")).body;
    expect(year).toMatch(/<th scope="row">2024-01<\/th><td>[\d,]+ \(incomplete\)<\/td>/);
  });

  test("R84: with nothing stored in the range the band says so and draws no bar", async () => {
    seedTraffic(fx.store, base({ sites: ["blog.example.com"] }));
    const { body } = await get("/site/example.com?range=30d");
    expect(textIn(body, "hf")).toBe("no data");
    expect(empty(columns(body))).toHaveLength(30 + 1);
    expect(bandOf(body)).not.toContain('class="pk"');
  });

  test("R270: picking a measure changes only which one is marked and what the chart shows", async () => {
    seedTraffic(fx.store, base());
    const links = async (search: string) =>
      measureLinks((await get(`/site/example.com?${search}`)).body);
    for (const range of ["24h", "30d", "12m"]) {
      const first = await links(`range=${range}`);
      expect(first).toHaveLength(2);
      for (const m of MEASURES) {
        const picked = await links(`range=${range}&measure=${m.name}`);
        expect(picked.map((l) => l.href)).toEqual(first.map((l) => l.href));
        expect(picked.filter((l) => l.current).map((l) => l.label)).toEqual([m.label]);
      }
    }
  });

  test("R44: the band uses no style attribute, and the script reads every band", async () => {
    seedTraffic(fx.store, base({ missingDays: ["2024-01-10"] }));
    for (const measure of ["visits", "views", "speed", "notfound"]) {
      const { body } = await get(`/site/example.com?range=30d&measure=${measure}`);
      expect(body).not.toMatch(/\sstyle=|<style|\son[a-z]+=/i);
    }
    expect((await get("/assets/vigia.js")).body).toContain(".hz[data-figures]");
  });
});

describe("measure in the address", () => {
  test("R157: an unknown measure reads as visits per day, a repeated one gets 400 naming it, never its value", async () => {
    seedTraffic(fx.store, base());
    for (const search of ["measure=zzz", "measure=", "measure=Visits"]) {
      const { response, body } = await get(`/site/example.com?${search}`);
      expect(response.status).toBe(200);
      expect(body).toContain('<a href="/site/example.com" aria-current="true">Visits</a>');
      expect(body).toContain("<caption>Visits per day for example.com</caption>");
      expect(body).not.toContain("zzz");
    }
    for (const [search, name] of [["measure=visits&measure=views", "measure"]] as const) {
      const { response, body } = await get(`/site/example.com?${search}`);
      expect(response.status).toBe(400);
      expect(body).toContain(`The parameter ${name} is not valid (V301).`);
    }
    expect((await get("/?measure=zzz")).response.status).toBe(200);
    expect((await get("/site/example.com?range=bad&measure=zzz")).body).toContain("range");
    for (const measure of ["visits", "views", "speed", "notfound"]) {
      expect((await get(`/site/example.com?measure=${measure}`)).response.status).toBe(200);
    }
    expect((await get("/site/nobody.example.com?measure=zzz")).response.status).toBe(404);
  });

  test("R72: measure links keep range and tab, and range links keep the measure", async () => {
    seedTraffic(fx.store, base());
    const page = (await get("/site/example.com?range=7d&measure=views")).body;
    expect(measureLinks(page)).toEqual([
      { label: "Visits", href: "/site/example.com?range=7d", current: false },
      { label: "Page views", href: "/site/example.com?range=7d&amp;measure=views", current: true },
    ]);
    // Range links and the switcher keep the measure; the default range and measure add nothing.
    expect(page).toContain('<input type="hidden" name="measure" value="views">');
    // The tabs keep them too, so that Traffic is as it was left.
    expect(page).toContain('href="/site/example.com?range=7d&amp;tab=pages&amp;measure=views"');
    expect(page).toContain(
      '<a href="/site/example.com?range=7d&amp;measure=views" aria-current="page">Traffic</a>',
    );
    const plain = (await get("/site/example.com")).body;
    expect(plain).toContain('<a href="/site/example.com" aria-current="true">Visits</a>');
    expect(plain).not.toContain('name="measure"');
    expect(plain).not.toMatch(/range=24h&amp;measure/);
    // A custom range keeps its dates in the measure links.
    const custom = (await get("/site/example.com?from=2024-01-01&to=2024-01-31&measure=views"))
      .body;
    expect(custom).toContain(
      '<a href="/site/example.com?range=custom&amp;from=2024-01-01&amp;to=2024-01-31&amp;measure=views" aria-current="true">Page views</a>',
    );
    // On another tab the range links keep both, and no measure is drawn.
    const pages = (await get("/site/example.com?range=7d&tab=pages&measure=views")).body;
    expect(pages).toContain('<input type="hidden" name="tab" value="pages">');
    expect(pages).toContain('<input type="hidden" name="measure" value="views">');
    expect(pages).not.toContain('class="mt"');
  });
});

describe("traffic tab chart, edges", () => {
  test("R39, R335: the unfinished day reads so far in the table, with its change on the same hours of the days before", async () => {
    seedTraffic(fx.store, base());
    const { body } = await get("/site/example.com?range=30d");
    expect(body).toMatch(
      /<tr data-i="30" data-figure="[\d,]+" data-against="on usual"><th scope="row">2024-01-15<\/th><td>[\d,]+<\/td><td>none<\/td><td><span class="chg [^"]*">[+-]?\d+%<\/span><\/td>/,
    );
    expect(body).toMatch(
      /<th scope="row">2024-01-14<\/th><td>[\d,]+<\/td><td>[\d,]+<\/td><td><span class="chg [^"]*">[+-]?\d+%<\/span><\/td>/,
    );
    expect(body).not.toContain('class="marker');
  });

  test("R66: a custom range of six months is six bars and six rows", async () => {
    seedTraffic(fx.store, base({ from: new Date("2022-01-01T00:00:00Z") }));
    const { body } = await get("/site/example.com?from=2023-07-01&to=2023-12-31");
    expect(count(body, /<tr[^>]*><th scope="row">\d{4}-\d{2}<\/th>/g)).toBe(6);
    expect(columns(body)).toHaveLength(6);
  });

  test("R39: a partial first bucket is marked partial in the table, with no marker and no legend (amended by I6)", async () => {
    // Data starts in the middle of March 2023: that month is a whole month of the range with part of it stored.
    seedTraffic(fx.store, base({ from: new Date("2023-03-15T00:00:00Z") }));
    const { body } = await get("/site/example.com?range=12m");
    expect(body).not.toContain('class="marker');
    expect(body).not.toContain('class="legend"');
    expect(body).toMatch(/<td>[\d,]+ \(incomplete\)<\/td>/);
  });

  test("R341: the usual line is drawn only when the period before has data", async () => {
    seedTraffic(fx.store, base({ from: new Date("2023-12-20T00:00:00Z") }));
    const { body } = await get("/site/example.com?range=30d");
    expect(bandOf(body)).not.toContain("hz-line");
    expect(bandOf(body)).not.toContain("hz-usual");
  });

  test("R41: an estimate bucket is marked in the table, and has no marker on the chart (amended by I6)", async () => {
    seedTraffic(fx.store, base({ sampledDays: [{ site: "example.com", day: "2024-01-10" }] }));
    const { body } = await get("/site/example.com?range=30d");
    expect(body).not.toContain('class="marker');
    expect(body).toMatch(
      /<th scope="row">2024-01-10<\/th><td>~[\d,]+ \(estimate\)<\/td><td>[\d,]+<\/td><td><span class="chg [^"]*">[+-]?\d+%<\/span><\/td>/,
    );
  });
});

describe("traffic tab chart, ended and preceding buckets", () => {
  test("R39: at 00:30 with hour 23 stored, yesterday is over and reads unmarked; today is not yet collected", async () => {
    await setNow(new Date("2024-01-16T00:30:00Z"));
    seedTraffic(fx.store, base({ to: new Date("2024-01-16T00:00:00Z") }));
    const { body } = await getTraffic("/site/example.com?range=30d");
    expect(body).toMatch(
      /<th scope="row">2024-01-15<\/th><td>[\d,]+<\/td><td>[\d,]+<\/td><td><span class="chg [^"]*">[+-]?\d+%<\/span><\/td>/,
    );
    expect(body).not.toContain("(incomplete)");
  });
});
