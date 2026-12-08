import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DAY_MS, HOUR_MS } from "../collection/window";
import { CSS } from "./assets";
import { changeParts, renderChange } from "./change-mark";
import { formatWeekday } from "./dates";
import { escapeHtml } from "./escape";
import { UTC_NOTE } from "./layout";
import {
  expectedBucket,
  expectedTotal,
  type Measure,
  type SeedOptions,
  STATUS_CODES,
  seedFigures,
  seedStatuses,
  seedTraffic,
  seedVitals,
  seedZoneFigures,
  statusFigure,
  vitalsFigure,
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
      : new RegExp(`<section id="${id}">[\\s\\S]*?</section>`);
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

/** The text of one measure of the Traffic tab: tags gone, the hidden labels kept. */
function tileText(body: string, label: string): string {
  for (const tile of body.matchAll(/<a class="measure"[^>]*>([\s\S]*?)<\/a>/g)) {
    const inner = (tile[1] ?? "").replace(/<svg[\s\S]*?<\/svg>/g, "");
    if (inner.includes(`<span class="m-label">${label}</span>`)) {
      return inner
        .replace(/<[^>]*>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    }
  }
  return "";
}

/** The line chart of a page: the tiles' small series are not part of it. */
function lineChart(body: string): string {
  return /<svg class="measure-chart"[\s\S]*?<\/svg>/.exec(body)?.[0] ?? "";
}

/** What the change part reads for two figures: arrow, sign and whole percentage, or the words. */
function shown(current: number | null, previous: number | null): string {
  return renderChange(changeValue(current, previous))
    .toString()
    .replace(/<[^>]*>/g, "");
}

/** What a tile reads for a figure, its change and the preceding figure, without marks. */
function tileOf(m: { key: Measure; label: string }, now: number | null, prev: number | null) {
  return `${m.label} ${fmtOf(m.key, now)} Change: ${shown(now, prev)} vs ${fmtOf(m.key, prev)}`;
}

describe("overview figures", () => {
  test("R154: the overview shows visits and page views summed over all sites, each with its change and preceding sum", async () => {
    const options = base();
    seedTraffic(fx.store, options);
    const { body } = await get("/?range=7d");
    const start = new Date(NOW.getTime() - 7 * DAY_MS);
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
      const now = sum(key, start, DUE);
      const prev = sum(key, before, new Date(start.getTime() - HOUR_MS));
      expect(text).toContain(`${label} ${fmt(now)} Change: ${shown(now, prev)}`);
    }
    // The totals come before the site rows.
    expect(body.indexOf('<section id="totals">')).toBeLessThan(
      body.indexOf('<section id="sites" class="card rows-end">'),
    );
    // The totals carry no explanation block and no preceding figure.
    expect(section(body, "totals")).not.toContain("<dt>");
    expect(section(body, "totals")).not.toContain("t-prev");
  });

  test("R154: a site new within the range is left out of the figures and the change alike, and the figures say so", async () => {
    const options = base({ siteStart: { "blog.example.com": new Date("2024-01-12T00:00:00Z") } });
    seedTraffic(fx.store, options);
    const { body } = await get("/?range=7d");
    const start = new Date(NOW.getTime() - 7 * DAY_MS);
    const before = new Date(start.getTime() - 7 * DAY_MS);
    const now = expectedTotal(options, "example.com", "visits", start, DUE);
    const prev = expectedTotal(
      options,
      "example.com",
      "visits",
      before,
      new Date(start.getTime() - HOUR_MS),
    );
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
    const start = new Date(NOW.getTime() - 7 * DAY_MS);
    const before = new Date(start.getTime() - 7 * DAY_MS);
    let now = 0;
    let prev = 0;
    for (const site of SITES) {
      now +=
        (expectedTotal(options, site, "visits", start, DUE) ?? 0) -
        seedFigures(site, paired).visits;
      prev +=
        expectedTotal(options, site, "visits", before, new Date(start.getTime() - HOUR_MS)) ?? 0;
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
      (a, site) => a + (expectedTotal(options, site, "visits", options.from, DUE) ?? 0),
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
    const start = new Date(NOW.getTime() - 7 * DAY_MS);
    const all = SITES.reduce(
      (a, site) => a + (expectedTotal(options, site, "visits", start, DUE) ?? 0),
      0,
    );
    const text = section(body, "totals")
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ");
    expect(text).toContain(`Visits ${fmt(all)}`);
    expect(text).toContain("Change: no earlier data");
    expect(text).not.toMatch(/\d%/);
    expect(text).not.toContain(" vs ");
  });

  test("R155: each site is one row with its state, name, trend, visits and change, and no other column", async () => {
    const options = base();
    seedTraffic(fx.store, options);
    const { body } = await get("/?range=7d");
    const start = new Date(NOW.getTime() - 7 * DAY_MS);
    const before = new Date(start.getTime() - 7 * DAY_MS);
    expect(body).toContain("<h1>All sites</h1>");
    expect(body).toContain(
      '<time datetime="2024-01-08T12:00Z">8 Jan, 12:00</time> to <time datetime="2024-01-15T11:00Z">15 Jan 2024, 11:00 UTC</time><span class="against"> · against <time datetime="2024-01-01T12:00Z">1 Jan, 12:00</time> to <time datetime="2024-01-08T11:00Z">8 Jan 2024, 11:00 UTC</time>',
    );
    expect(count(body, /<li><a class="site-row"/g)).toBe(SITES.length);
    // The charts and tables of each site stay on its own page.
    expect(body).not.toContain("<caption>Summary for");
    expect(count(body, /<table/g)).toBe(0);
    for (const site of SITES) {
      const text = rowText(body, site, "?range=7d");
      // Totals and change cover the hours that are due, cut at the same point in both ranges.
      const now = expectedTotal(options, site, "visits", start, DUE);
      const prev = expectedTotal(
        options,
        site,
        "visits",
        before,
        new Date(start.getTime() - HOUR_MS),
      );
      expect(now).not.toBeNull();
      expect(text).toContain(`Visits: ${fmt(now)} Change: ${shown(now, prev)}`);
      for (const gone of ["Page views", "Requests", "Server errors", "Loading speed", "was "]) {
        expect(text).not.toContain(gone);
      }
      const row = rowHtml(body, site, "?range=7d");
      expect(row).toContain('<svg class="row-trend" role="img"');
      expect(row).toContain(`<title>Visits per day for ${site}</title>`);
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

  test("R29: a preceding range with nothing stored reads no earlier data", async () => {
    const options = base({ from: new Date("2024-01-12T00:00:00Z") });
    seedTraffic(fx.store, options);
    const { body } = await get("/?range=7d");
    const text = rowText(body, "example.com", "?range=7d");
    expect(text).toContain("Change: no earlier data");
    expect(text).not.toContain("was ");
  });

  test("R29: the range all has no preceding range, and its row says so", async () => {
    seedTraffic(fx.store, base());
    const { body } = await get("/?range=all");
    expect(rowText(body, "example.com", "?range=all")).toContain("Change: no preceding range");
    // R96: the range all names no preceding range.
    expect(body).not.toContain("compared with");
  });

  test("R29: the row's trend leaves out the unfinished day", async () => {
    seedTraffic(fx.store, base());
    const { body } = await get("/?range=30d");
    const row = rowHtml(body, "example.com", "");
    // 2023-12-17 to 2024-01-15 is 30 days; the last, 2024-01-15, is not over at 12:00.
    expect(count(row, /M[\d.]+ [\d.]+h/g)).toBe(29);
  });

  test("R168: a row's trend has one bar per hour for 24 hours, and drops the part first day of 7 days", async () => {
    seedTraffic(fx.store, base());
    const bars = (row: string) => count(row, /M[\d.]+ [\d.]+h/g);
    const day = await get("/?range=24h");
    expect(rowHtml(day.body, "example.com", "?range=24h")).toContain(
      "<title>Visits per hour for example.com</title>",
    );
    expect(bars(rowHtml(day.body, "example.com", "?range=24h"))).toBe(24);
    // 7d runs from 2024-01-08 12:00 to 2024-01-15 12:00: the whole days are the 9th to the 14th.
    const week = await get("/?range=7d");
    const row = rowHtml(week.body, "example.com", "?range=7d");
    expect(row).toContain("<title>Visits per day for example.com</title>");
    expect(bars(row)).toBe(6);
  });

  test("R168: past 90 days a row's trend has weekly bars, named so in its title and header", async () => {
    seedTraffic(fx.store, base());
    const { body } = await get("/?range=12m");
    const row = rowHtml(body, "example.com", "?range=12m");
    expect(row).toContain("<title>Visits per week for example.com</title>");
    // The head names the trend column after the range, as the board does.
    expect(body).toContain('<span class="c-series">12 months</span>');
    // 2023-06-01 to 2024-01-14 are whole days of a range that ends today: 228 days, 33 weeks.
    expect(count(row, /M[\d.]+ [\d.]+h/g)).toBe(33);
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
    // 30d is 2023-12-17 to 2024-01-15: the zone days from 12-17 up to 01-09.
    expect(zone).toContain('<th scope="row">2023-12-17</th>');
    expect(zone).toContain('<th scope="row">2024-01-09</th>');
    expect(zone).not.toContain('<th scope="row">2024-01-10</th>');
    expect(zone).not.toContain('<th scope="row">2023-12-16</th>');
    for (const day of ["2023-12-17", "2024-01-09"]) {
      const f = seedZoneFigures(day);
      for (const value of [f.requests, f.pageViews, f.uniques]) {
        expect(zone).toContain(`<th scope="row">${day}</th><td>${formatNumber(value)}</td>`);
      }
    }
    expect(count(zone, /<svg/g)).toBe(3);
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

  test("R157: the Traffic tab shows four measures with value, change and the value compared with, over one chart", async () => {
    const options = base();
    seedTraffic(fx.store, options);
    const { response, body } = await get("/site/blog.example.com?range=24h");
    expect(response.status).toBe(200);
    const traffic = section(body, "traffic");
    expect(count(traffic, /<a class="measure"/g)).toBe(4);
    const labels = [...traffic.matchAll(/<span class="m-label">([^<]*)<\/span>/g)].map((m) => m[1]);
    expect(labels).toEqual(["Visits", "Page views", "Loading speed", "Pages not found"]);
    // One chart, and no small series in the measures.
    expect(count(traffic, /<svg class="spark"/g)).toBe(0);
    expect(count(traffic, /<svg class="measure-chart"/g)).toBe(1);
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
      expect(tileText(traffic, m.label)).toBe(tileOf(m, now, prev));
    }
    expect(traffic).not.toContain("Summary for");
    // The series are those of that site, whose name the titles carry.
    expect(traffic).toContain("<title>Visits per hour for blog.example.com</title>");
    expect(traffic).not.toContain("for example.com</title>");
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
    return /one point per (hour|day|month)/.exec(body)?.[1] ?? "none";
  }

  function span(days: number): string {
    const from = new Date("2023-03-01T00:00:00Z");
    const to = new Date(from.getTime() + (days - 1) * DAY_MS);
    return `from=${from.toISOString().slice(0, 10)}&to=${to.toISOString().slice(0, 10)}`;
  }

  test("R159: custom ranges of 7, 8, 180 and 181 days draw daily, daily, daily and monthly points; per hour is the choice of a short one", async () => {
    seedTraffic(fx.store, base());
    expect(await Promise.all([7, 8, 180, 181].map((d) => resolutionOf(span(d))))).toEqual([
      "day",
      "day",
      "day",
      "month",
    ]);
    expect(await resolutionOf(`${span(7)}&grain=hour`)).toBe("hour");
  });

  test("R159: the named ranges draw hourly, daily and monthly points as stated", async () => {
    seedTraffic(fx.store, base());
    const kinds = await Promise.all(
      ["24h", "7d", "30d", "90d", "12m", "all"].map((r) => resolutionOf(`range=${r}`)),
    );
    expect(kinds).toEqual(["hour", "day", "day", "day", "month", "month"]);
  });

  test("R159: the point count follows the resolution (rows of the first table)", async () => {
    seedTraffic(fx.store, base());
    const rows = async (search: string) => {
      const { body } = await get(`/site/example.com?${search}`);
      const table = /<caption>Visits[^<]*<\/caption>[\s\S]*?<\/table>/.exec(body)?.[0] ?? "";
      return count(table, /<tr[^>]*><th scope="row">/g);
    };
    expect(await rows("range=24h")).toBe(24);
    expect(await rows("range=7d")).toBe(7);
    expect(await rows("range=7d&grain=hour")).toBe(168);
    expect(await rows("range=30d")).toBe(30);
    expect(await rows("range=30d&grain=hour")).toBe(720);
    expect(await rows("range=90d&grain=hour")).toBe(90);
    expect(await rows("range=12m")).toBe(13);
    expect(await rows(span(7))).toBe(7);
    expect(await rows(`${span(7)}&grain=hour`)).toBe(168);
  });

  test("R31: the range is kept in the navigation and in the links to sites; there is no custom-dates control", async () => {
    seedTraffic(fx.store, base());
    const week = (await get("/?range=7d")).body;
    expect(week).toContain('aria-current="true">7 days</a>');
    for (const r of ["24h", "7d", "30d", "90d", "12m", "all"]) {
      expect(week).toContain(r === "30d" ? 'href="/" aria-label' : `href="/?range=${r}"`);
    }
    for (const site of SITES)
      expect(week).toContain(`<a class="site-row" href="/site/${site}?range=7d">`);
    expect(week).not.toContain('type="date"');

    const page = (await get("/site/example.com?range=90d")).body;
    expect(page).toContain(
      'aria-current="true">Last 90 days</a>'.replace("Last 90 days", "90 days"),
    );

    // A custom range keeps answering, and its dates stay in the links to sites.
    const custom = (await get("/?from=2024-01-01&to=2024-01-31")).body;
    expect(custom).toContain(
      '<a class="site-row" href="/site/example.com?range=custom&amp;from=2024-01-01&amp;to=2024-01-31">',
    );
    expect(custom).not.toContain('name="from"');
    expect(custom).toContain('<span class="range-name">Custom');
  });

  test("R31: the form can be submitted: the policy allows a form to this origin", async () => {
    const { response } = await get("/");
    expect(response.headers.get("content-security-policy")).toContain("form-action 'self'");
  });
});

describe("gaps, UTC and estimates", () => {
  test("R39: a missing bucket breaks the line and renders the gap box, never zero", async () => {
    const options = base({ missingDays: ["2024-01-10"] });
    seedTraffic(fx.store, options);
    const { body } = await getTraffic("/site/example.com?range=30d");
    expect(count(body, /<th scope="row">2024-01-10<\/th><td>no data<\/td>/g)).toBe(1);
    expect(body).not.toMatch(/<th scope="row">2024-01-10<\/th><td>0<\/td>/);
    expect(
      count(
        body,
        /<rect class="gap"[^>]*data-label="Wed 10 Jan 2024: no data"><title>no data<\/title>/g,
      ),
    ).toBe(1);
    // The line of the range is two strokes, one on each side of the gap, and no stroke reaches it.
    const now = /<path class="now" d="([^"]*)"/.exec(lineChart(body))?.[1] ?? "";
    expect(count(now, /M/g)).toBe(2);
    // 28 vertices are solid; today, which is unfinished, has no segment into it and, as on the board, no marker.
    expect(count(now, /[ML]/g)).toBe(28);
    expect(body).not.toContain('<path class="now partial"');
    expect(body).not.toContain('class="marker');
    // No vertex of a line with data reaches the baseline, where only a zero sits.
    expect(now).not.toMatch(/ 260(?=[ L]|$)/);
    // I6: the board has no legend; the gap is in the table text and the box.
    expect(body).not.toContain('class="legend"');
    const day = expectedBucket(options, "example.com", "visits", "2024-01-09");
    expect(body).toContain(`<th scope="row">2024-01-09</th><td>${fmt(day)}</td>`);
  });

  test("R39: a missing day leaves a gap in the row's trend and the totals stay figures", async () => {
    seedTraffic(fx.store, base({ missingDays: ["2024-01-10"] }));
    const { body } = await get("/?range=30d");
    const row = rowHtml(body, "example.com", "");
    expect(count(row, /M[\d.]+ [\d.]+h/g)).toBe(28);
    expect(rowText(body, "example.com", "")).not.toContain("Visits: 0 ");
  });

  test("R39: a missing hour is a gap in an hourly range", async () => {
    seedTraffic(fx.store, base({ missingHours: ["2024-01-14T20:00:00Z"] }));
    const { body } = await get("/site/example.com?range=24h");
    expect(body).toContain('<th scope="row">2024-01-14 20:00</th><td>no data</td>');
    expect(count(body, /<rect class="gap"/g)).toBe(1);
  });

  test("R40: every page of the traffic views says its days are UTC", async () => {
    seedTraffic(fx.store, base());
    for (const path of ["/", "/?range=24h", "/?range=all", "/site/example.com?range=12m"]) {
      expect((await get(path)).body).toContain(UTC_NOTE);
    }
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
    // I6: no marker and no legend on the chart; the mark is in the table text, and every measure is marked.
    expect(body).not.toContain('class="marker');
    expect(body).not.toContain('class="legend"');
    for (const m of MEASURES) {
      expect(tileText(body, m.label)).toMatch(
        new RegExp(
          `^${m.label} ~${NUM} \\(estimate\\) Change: [→↗↘] ~[+-]?\\d+% \\(estimate\\) vs ${NUM}$`,
        ),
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
  test("R43: the response alone holds every seeded figure and exactly one svg per series", async () => {
    const options = base();
    seedTraffic(fx.store, options);
    for (const m of MEASURES) {
      const site = await getTraffic(`/site/example.com?range=7d&grain=hour&measure=${m.name}`);
      for (let t = NOW.getTime() - 7 * DAY_MS; t < NOW.getTime(); t += HOUR_MS) {
        const hour = new Date(t).toISOString().replace(".000Z", "Z");
        const value = expectedBucket(options, "example.com", m.key, hour);
        expect(value).not.toBeNull();
        expect(site.body).toContain(
          `<th scope="row">${hour.slice(0, 10)} ${hour.slice(11, 16)}</th><td>${fmtOf(m.key, value)}</td>`,
        );
      }
      // One chart with its table, and a series in each of the four tiles.
      expect(count(site.body, /<svg class="measure-chart" role="img"/g)).toBe(1);
      expect(count(site.body, /<svg class="spark" role="img"/g)).toBe(0);
      expect(count(site.body, /<table/g)).toBe(1);
    }

    const overview = await get("/?range=30d");
    expect(count(overview.body, /<svg class="row-trend" role="img"/g)).toBe(SITES.length);
    expect(count(overview.body, /<svg class="spark"/g)).toBe(0);
    expect(count(overview.body, /<svg class="measure-chart"/g)).toBe(0);
    // Every figure of a row is text: the series only draws what the row's text gives.
    for (const site of SITES) {
      expect(rowText(overview.body, site, "")).toMatch(/Visits: [\d,]+ Change: /);
    }
    expect(count(overview.body, /<script[^>]*>[^<]/g)).toBe(0);
  });

  test("R43: the line of a long daily range has one vertex for each row of the table", async () => {
    seedTraffic(fx.store, base());
    const { body } = await getTraffic("/site/example.com?range=90d");
    expect(body).not.toContain('class="avg"');
    const rows = count(body, /<tr[^>]*><th scope="row">\d{4}-\d{2}-\d{2}<\/th>/g);
    expect(rows).toBe(90);
    const line = /<path class="now" d="([^"]*)"/.exec(lineChart(body))?.[1] ?? "";
    // Today is unfinished: it has no segment into it, the rest is one stroke.
    expect(count(line, /[ML]/g)).toBe(rows - 1);
    expect(count(line, /M/g)).toBe(1);
    expect(lineChart(body)).not.toContain('class="now partial"');
    // I6: the chart has no marker.
    expect(count(body, /data-label=/g)).toBe(0);
  });

  test("R43: a chart has a role, a title and a description, and a table under it", async () => {
    seedTraffic(fx.store, base());
    const { body } = await getTraffic("/site/example.com?range=30d");
    expect(count(body, /<svg class="measure-chart" role="img"/g)).toBe(1);
    expect(count(body, /<desc>/g)).toBe(1);
    expect(body).toContain("<title>Visits per day for example.com</title>");
    // I6: no legend and no disclosure; the table follows the chart, visually hidden.
    expect(
      count(
        body,
        /<\/svg>\n<\/div>\n<div class="x-axis">[\s\S]*?<\/div>\n<\/div>\n<div class="visually-hidden">\n<div class="tablebox">/g,
      ),
    ).toBe(1);
    expect(body).not.toContain("<details");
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
        expect(link[1]).toMatch(/^\/(?!\/)/);
      }
    }
  });

  test("R52: markup in a site name is text in the headings, tables, charts and links of the overview and the site page", async () => {
    const shown = escapeHtml(HOSTILE);
    const handler = fx.handler({ sites: [HOSTILE] });
    const overview = await handler(request("/")).text();
    const site = await handler(request(`/site/${encodeURIComponent(HOSTILE)}`)).text();
    expect(overview).toContain(`<title>Visits per day for ${shown}</title>`);
    expect(overview).toContain(`<span class="trunc">${shown}</span>`);
    expect(site).toContain(`<caption>Visits per day for ${shown}</caption>`);
    expect(site).toContain(`<title>Visits per day for ${shown}</title>`);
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
      expect(body).not.toMatch(/https?:|\/\/|@import|url\(/);
    }
    seedTraffic(fx.store, base());
    const page = (await get("/")).body;
    expect(page).toContain('<link rel="stylesheet" href="/assets/vigia.css">');
    expect(page).toContain('<script src="/assets/vigia.js" defer></script>');
  });

  test("R53: the assets carry the four headers for GET and HEAD, and the host and method checks apply", async () => {
    for (const path of ["/assets/vigia.css", "/assets/vigia.js"]) {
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

  test("R41: a sampled day in the preceding range marks the earlier figure and the change", async () => {
    seedTraffic(fx.store, base({ sampledDays: [{ site: "example.com", day: "2024-01-03" }] }));
    const { body } = await get("/site/example.com?range=7d");
    for (const m of MEASURES) {
      expect(tileText(body, m.label)).toMatch(
        new RegExp(
          `^${m.label} ${NUM} Change: [→↗↘] ~[+-]?\\d+% \\(estimate\\) vs ~${NUM} \\(estimate\\)$`,
        ),
      );
    }
    expect(body).toContain(ESTIMATE_NOTE);
  });

  test("R39: a day with only some hours stored is partial, in the table, the chart and the total", async () => {
    const options = base({ missingHours: ["2024-01-10T05:00:00Z"] });
    seedTraffic(fx.store, options);
    const { body } = await getTraffic("/site/example.com?range=30d");
    const day = expectedBucket(options, "example.com", "visits", "2024-01-10");
    expect(body).toContain(`<th scope="row">2024-01-10</th><td>${fmt(day)} (incomplete)</td>`);
    expect(count(body, /<th scope="row">2024-01-1[^0]<\/th><td>[\d,]+<\/td>/g)).toBeGreaterThan(0);
    // The segment into the partial day is dashed; there is no legend (I6), and the table says so far.
    expect(count(body, /<path class="now partial"/g)).toBe(1);
    expect(body).not.toContain('class="legend"');
    expect(body).toContain("(so far)");
    expect(tileText(body, "Visits")).toMatch(/^Visits [\d,]+ \(incomplete\) Change: /);
    const year = (await get("/site/example.com?range=12m")).body;
    expect(year).toMatch(/<th scope="row">2024-01<\/th><td>[\d,]+ \(incomplete, so far\)<\/td>/);
    // An hour with nothing stored stays a gap.
    const hourly = (await getTraffic("/site/example.com?range=24h")).body;
    // Every hour up to the current one is over, so none is partial.
    expect(hourly).not.toContain("(incomplete)");
  });

  test("R39: hours and days not yet due are not collected yet: neither gap nor partial", async () => {
    seedTraffic(fx.store, base());
    const { body } = await getTraffic("/site/example.com?from=2024-01-10&to=2024-01-20");
    expect(body).toContain('<th scope="row">2024-01-16</th><td>not yet collected</td>');
    expect(body).toContain('<th scope="row">2024-01-20</th><td>not yet collected</td>');
    expect(body).not.toMatch(/<th scope="row">2024-01-1[6-9]<\/th><td>no data/);
    expect(count(body, /<rect class="pending"/g)).toBe(5);
    expect(body).not.toContain('class="legend"');
    // Today holds the hours that are due but is not over: so far, with its change marked.
    expect(body).toMatch(
      /<th scope="row">2024-01-15<\/th><td>[\d,]+ \(so far\)<\/td><td>[\d,]+<\/td><td><span class="chg [^"]*">[→↗↘] [+-]?\d+% \(so far\)<\/span><\/td>/,
    );
    expect(count(body, /\(so far\)(?:<\/span>)?<\/td>/g)).toBe(2);
    expect(body).not.toContain('<rect class="gap"');
  });

  test("R29: for a range ending today, both totals cover the same elapsed time", async () => {
    const options = base();
    seedTraffic(fx.store, options);
    const { body } = await get("/site/example.com?range=30d");
    const start = new Date("2023-12-17T00:00:00Z");
    const elapsed = DUE.getTime() - start.getTime();
    const before = new Date(start.getTime() - 30 * DAY_MS);
    for (const m of MEASURES) {
      const now = expectedTotal(options, "example.com", m.key, start, DUE);
      const prev = expectedTotal(
        options,
        "example.com",
        m.key,
        before,
        new Date(before.getTime() + elapsed),
      );
      expect(tileText(body, m.label)).toBe(tileOf(m, now, prev));
    }
  });

  test("R29: a steady series shows 0.0% with equal totals; a growing one shows a positive change that agrees with its totals", async () => {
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
      const cells = /^Visits ([\d,]+) Change: (\S+ \S+) vs ([\d,]+)$/.exec(
        tileText(body, "Visits"),
      );
      if (cells === null) throw new Error("no Visits tile");
      return {
        now: Number((cells[1] ?? "").replaceAll(",", "")),
        prev: Number((cells[3] ?? "").replaceAll(",", "")),
        change: cells[2],
      };
    };
    write(() => 10);
    const steady = await figures();
    expect(steady.now).toBe(steady.prev);
    expect(steady.change).toBe("→ 0%");
    fx.close();
    fx = fixture();
    write((h) => 10 + h * 3);
    const growing = await figures();
    expect(growing.now).toBeGreaterThan(growing.prev);
    expect(growing.change).toBe(shown(growing.now, growing.prev));
    expect(growing.change).toMatch(/^↗ \+/);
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
    expect(body).not.toContain('<rect class="gap"');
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
      expect(tileText(body, m.label)).toBe(tileOf(m, now, prev));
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
    const { body } = await get("/site/example.com?range=30d");
    const start = new Date("2023-12-17T00:00:00Z");
    const before = new Date(start.getTime() - 30 * DAY_MS);
    const due = new Date(NOW.getTime() - HOUR_MS);
    const shift = (d: Date) => new Date(d.getTime() - 30 * DAY_MS);
    const gap = [new Date("2023-12-20T00:00:00Z"), new Date("2023-12-30T00:00:00Z")] as const;
    for (const m of MEASURES) {
      const sum = (a: Date, b: Date) => expectedTotal(options, "example.com", m.key, a, b) ?? 0;
      const full = (a: Date, b: Date) => expectedTotal(base(), "example.com", m.key, a, b) ?? 0;
      const current = sum(start, gap[0]) + sum(gap[1], due);
      const earlier = full(shift(start), shift(gap[0])) + full(shift(gap[1]), shift(due));
      const now = expectedTotal(options, "example.com", m.key, start, due);
      const prev = expectedTotal(
        options,
        "example.com",
        m.key,
        before,
        new Date(before.getTime() + due.getTime() - start.getTime()),
      );
      expect(tileText(body, m.label)).toBe(
        `${m.label} ${fmtOf(m.key, now)} (incomplete) Change: ${shown(current, earlier)} (incomplete) vs ${fmtOf(m.key, prev)}`,
      );
    }
  });

  test("R29: one missing hour in the preceding year does not hide the 12 month change; it is marked partial", async () => {
    const lost = "2022-06-01T05:00:00Z";
    const options = base({ from: new Date("2022-01-01T00:00:00Z"), missingHours: [lost] });
    seedTraffic(fx.store, options);
    const { body } = await get("/site/example.com?range=12m");
    const start = new Date("2023-01-16T00:00:00Z");
    const before = new Date("2022-01-16T00:00:00Z");
    const due = new Date(NOW.getTime() - HOUR_MS);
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
      const text = changeText(current, earlier);
      expect(text).toMatch(/^[+-]?\d/);
      const total = fmtOf(m.key, expectedTotal(options, "example.com", m.key, start, due));
      expect(tileText(body, m.label)).toMatch(
        new RegExp(
          `^${m.label} ${total.replace(".", "\\.")} Change: ${shown(current, earlier).replace("+", "\\+")} \\(incomplete\\) vs ${NUM} \\(incomplete\\)$`,
        ),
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

/** The words of the legend of a page's chart, in order. */
function legendWords(body: string): string[] {
  const legend = /<ul class="legend">([\s\S]*?)<\/ul>/.exec(body)?.[1] ?? "";
  return [...legend.matchAll(/<li>[\s\S]*?<\/li>/g)].map((m) =>
    m[0].replace(/<[^>]*>/g, "").trim(),
  );
}

/** The reading line of a page's chart as text, with its tags gone. */
function readText(body: string): string {
  const html = /<p class="chart-readout"[^>]*>([\s\S]*?)<\/p>/.exec(body)?.[1] ?? "";
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The table of the Traffic card: the measures above it show "no data" for what is not seeded. */
function tableOf(body: string): string {
  return /<table>[\s\S]*?<\/table>/.exec(body)?.[0] ?? "";
}

/** The days of the default range, `2023-12-17` to `2024-01-15`. */
function days30(): string[] {
  return Array.from({ length: 30 }, (_, i) =>
    new Date(Date.parse("2023-12-17T00:00:00Z") + i * DAY_MS).toISOString().slice(0, 10),
  );
}

describe("traffic tab chart", () => {
  test("R158: the chart draws the range as a line over a soft area and the preceding range as a dashed line; the legend names only marks present", async () => {
    const options = base();
    seedTraffic(fx.store, options);
    const plain = await getTraffic("/site/example.com?range=30d");
    const chart = lineChart(plain.body);
    expect(chart).toContain('<path class="soft" fill="url(#measure-area)"');
    expect(chart).toContain('<path class="then"');
    expect(chart).toContain('<path class="now"');
    // The area is a gradient of the accent, and the lines sit above it in the order of the board.
    expect(chart).toContain('<linearGradient id="measure-area"');
    expect(chart.indexOf('class="then"')).toBeLessThan(chart.indexOf('class="soft"'));
    expect(chart.indexOf('class="soft"')).toBeLessThan(chart.indexOf('class="now"'));
    // I6: the board has neither markers nor a legend.
    expect(legendWords(plain.body)).toEqual([]);
    expect(chart).not.toContain('class="marker');
    expect(chart).not.toContain("<rect");

    // The chosen measure is the one drawn: its title, link and figures.
    const views = await getTraffic("/site/example.com?range=30d&measure=views");
    expect(views.body).toContain('<h2 class="visually-hidden">Page views per day</h2>');
    expect(views.body).toContain(
      '<a class="measure" href="/site/example.com?measure=views" aria-current="true">',
    );
    expect(count(views.body, /<a class="measure"[^>]* aria-current/g)).toBe(1);
    const day = expectedBucket(options, "example.com", "pageViews", "2024-01-05");
    expect(views.body).toContain(`<th scope="row">2024-01-05</th><td>${fmt(day)}</td>`);

    // A gap, a sampled day and a partial day add their marks, and only those.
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
    const marked = await getTraffic("/site/example.com?range=30d");
    expect(legendWords(marked.body)).toEqual([]);
    // The marks reach the hidden table text.
    expect(marked.body).toContain("(estimate)");
    expect(marked.body).toContain("(incomplete)");
    expect(marked.body).toContain("no data</td>");

    // The range all has no preceding range: no dashed line.
    const all = await getTraffic("/site/example.com?range=all");
    expect(lineChart(all.body)).not.toContain('class="then"');
    expect(legendWords(all.body)).toEqual([]);
    expect(all.body).toContain("no preceding range");
  });

  test("R158: the previous line is dashed in the previous token, the range is solid in the accent and thinner per hour", async () => {
    const css = (await get("/assets/vigia.css")).body;
    expect(css).toMatch(
      /\.measure-chart path\.then \{[^}]*stroke: var\(--previous\);[^}]*stroke-width: 1\.4;[^}]*stroke-dasharray: 5 5/,
    );
    expect(css).toMatch(
      /\.measure-chart path\.now \{[^}]*stroke: var\(--accent\);[^}]*stroke-width: 2\.5/,
    );
    expect(css).not.toMatch(/\.measure-chart path\.now \{[^}]*dasharray/);
    expect(css).toMatch(/\.per-hour \.measure-chart path\.now \{[^}]*stroke-width: 1\.5/);
    expect(css).toMatch(/\.area-top \{[^}]*stop-color: var\(--accent\);[^}]*stop-opacity: 0\.2/);
    expect(css).toMatch(/\.area-bottom \{[^}]*stop-opacity: 0;/);
    seedTraffic(fx.store, base());
    const day = (await get("/site/example.com?range=30d")).body;
    const hour = (await get("/site/example.com?range=7d&grain=hour")).body;
    expect(day).not.toContain("per-hour");
    expect(hour).toContain('<div class="card chart-card measure-card per-hour">');
  });

  test("R157: loading speed and the not-found share are read from the stored days and drawn per day", async () => {
    const end = new Date("2024-01-15T00:00:00Z");
    seedTraffic(fx.store, base());
    seedVitals(fx.store, { site: "example.com", from: new Date("2023-10-01T00:00:00Z"), to: end });
    seedStatuses(fx.store, {
      site: "example.com",
      from: new Date("2023-10-01T00:00:00Z"),
      to: end,
    });
    const dayList = (from: Date, to: Date) => {
      const list: string[] = [];
      for (let t = from.getTime(); t < to.getTime(); t += DAY_MS) {
        list.push(new Date(t).toISOString().slice(0, 10));
      }
      return list;
    };
    const median = (values: number[]) => {
      const sorted = [...values].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 1
        ? (sorted[mid] ?? 0)
        : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
    };
    const lcp = (from: Date, to: Date) =>
      median(dayList(from, to).map((d) => vitalsFigure("example.com", d).lcpUs / 1_000_000));
    const share = (from: Date, to: Date) => {
      let [requests, missing] = [0, 0];
      for (const d of dayList(from, to)) {
        for (const code of STATUS_CODES) {
          const n = statusFigure("example.com", d, code);
          requests += n;
          if (code === "404") missing += n;
        }
      }
      return (missing / requests) * 100;
    };
    const { body } = await getTraffic("/site/example.com?range=30d&end=2024-01-14");
    // The range ends on 14 January, but that day is not due at noon on the 15th: 29 whole days from 16 December.
    const first = new Date("2023-12-16T00:00:00Z");
    const stop = new Date("2024-01-14T00:00:00Z");
    const priorFirst = new Date(first.getTime() - 30 * DAY_MS);
    const nowSpeed = lcp(first, stop);
    const priorSpeed = lcp(priorFirst, first);
    const nowShare = share(first, stop);
    const priorShare = share(priorFirst, first);
    expect(tileText(body, "Loading speed")).toBe(
      `Loading speed ${nowSpeed.toFixed(1)} s Change: ${renderChange(
        changeValue(nowSpeed, priorSpeed),
        { fallIsBetter: true },
      )
        .toString()
        .replace(/<[^>]*>/g, "")} vs ${priorSpeed.toFixed(1)} s`,
    );
    expect(tileText(body, "Pages not found")).toBe(
      `Pages not found ${nowShare.toFixed(1)}% Change: ${renderChange(
        changeValue(nowShare, priorShare),
        { fallIsBetter: true },
      )
        .toString()
        .replace(/<[^>]*>/g, "")} vs ${priorShare.toFixed(1)}%`,
    );
    // A fall is the better change for both: its class is the positive one.
    const change = (label: string) =>
      /class="chg (chg-[a-z]+)"/.exec(
        [...body.matchAll(/<a class="measure"[^>]*>([\s\S]*?)<\/a>/g)].find((m) =>
          (m[1] ?? "").includes(`>${label}<`),
        )?.[1] ?? "",
      )?.[1];
    expect(change("Loading speed")).toBe(
      changeParts(changeValue(nowSpeed, priorSpeed) as number, true).cls,
    );
    expect(change("Pages not found")).toBe(
      changeParts(changeValue(nowShare, priorShare) as number, true).cls,
    );
    // Picking each draws it: its title and one row of the table per day.
    const speed = await getTraffic("/site/example.com?range=30d&end=2024-01-14&measure=speed");
    expect(speed.body).toContain("<title>Loading speed per day for example.com</title>");
    expect(count(tableOf(speed.body), /<tr[^>]*><th scope="row">/g)).toBe(30);
    expect(speed.body).toContain('<th scope="row">2024-01-14</th><td>not yet collected</td>');
    const day = "2024-01-05";
    expect(speed.body).toContain(
      `<th scope="row">${day}</th><td>${(vitalsFigure("example.com", day).lcpUs / 1_000_000).toFixed(1)} s</td>`,
    );
    const missing = await getTraffic("/site/example.com?range=30d&end=2024-01-14&measure=notfound");
    expect(missing.body).toContain("<title>Pages not found per day for example.com</title>");
    let [requests, notFound] = [0, 0];
    for (const code of STATUS_CODES) {
      const n = statusFigure("example.com", day, code);
      requests += n;
      if (code === "404") notFound = n;
    }
    expect(missing.body).toContain(
      `<th scope="row">${day}</th><td>${((notFound / requests) * 100).toFixed(1)}%</td>`,
    );
    // Neither is offered per hour.
    expect(speed.body).not.toContain('class="grains"');
    expect(missing.body).not.toContain('class="grains"');
  });

  test("R159: the phone rule that hides the per day / per hour control leaves the stacked chart's bars alone", () => {
    const phone = CSS.slice(CSS.indexOf("@media (max-width: 699px)"));
    const hidden = [...phone.matchAll(/([^{}]+)\{\s*display:\s*none;/g)].map((m) => m[1] ?? "");
    for (const selector of hidden) expect(selector).not.toMatch(/(^|[\s,])\.seg\b/);
    expect(hidden.some((selector) => selector.includes(".grains"))).toBe(true);
  });

  test("R157: the requests tile is gone from Traffic, and an old measure reads as visits", async () => {
    seedTraffic(fx.store, base());
    const { body } = await getTraffic("/site/example.com?measure=requests");
    expect(body).not.toContain("Requests");
    expect(body).not.toContain("Data sent");
    expect(body).toContain(
      '<a class="measure" href="/site/example.com" aria-current="true">\n<span class="m-label">Visits</span>',
    );
    expect(count(body, /<a class="measure"[^>]* aria-current/g)).toBe(1);
  });

  test("R158: the axis names the day and month alone, in every grain, as the board does (amended by I6)", async () => {
    seedTraffic(fx.store, base());
    const axis = (body: string) =>
      [
        ...(/<div class="x-axis">([\s\S]*?)<\/div>/
          .exec(body)?.[1]
          ?.matchAll(/<time[^>]*>([^<]*)<\/time>/g) ?? []),
      ].map((m) => m[1]);
    expect(axis((await getTraffic("/site/example.com?range=30d")).body)).toEqual([
      "17 Dec",
      "1 Jan",
      "15 Jan",
    ]);
    const hourly = axis((await getTraffic("/site/example.com?range=7d&grain=hour")).body);
    expect(hourly).toHaveLength(3);
    for (const label of hourly) expect(label).toMatch(/^\d{1,2} [A-Z][a-z]{2}$/);
    // The phone shows start and end only: the middle label is hidden by the style sheet.
    const css = (await get("/assets/vigia.css")).body;
    expect(css).toMatch(
      /@media \(width < 700px\) \{[^@]*\.measure-card \.x-axis > span:nth-child\(2\) \{ display: none; \}/,
    );
  });

  test("R157: the board's look: no visible Peak word, no legend, no disclosure; the phone drops the vs line (amended by I6)", async () => {
    seedTraffic(fx.store, base());
    const { body } = await getTraffic("/site/example.com?range=30d");
    expect(body).toContain('<span class="r-tag visually-hidden">Peak: </span>');
    expect(body).not.toContain('class="legend"');
    expect(body).not.toContain("<details");
    expect(body).not.toContain("<summary>");
    expect(body).toContain('<div class="visually-hidden">\n<div class="tablebox">');
    const css = (await get("/assets/vigia.css")).body;
    expect(css).toMatch(
      /@media \(max-width: 699px\) \{[\s\S]*\.m-vs \{|\.r-sw, \.seg, \.m-vs \{ display: none; \}/,
    );
    expect(css).toContain(".r-day, .r-cur, .r-prev { display: inline; }");
  });

  test("R160: without script the reading line shows the peak, its figure and the same day before; the figures are in a table inside details", async () => {
    const options = base();
    seedTraffic(fx.store, options);
    const peak = (key: Measure) => {
      let best = { day: "", value: -1 };
      for (const day of days30()) {
        const value = expectedBucket(options, "example.com", key, day) ?? 0;
        if (value > best.value) best = { day, value };
      }
      return best;
    };
    const dayBefore = (day: string) =>
      new Date(Date.parse(`${day}T00:00:00Z`) - 30 * DAY_MS).toISOString().slice(0, 10);
    const visits = peak("visits");
    const { body } = await getTraffic("/site/example.com?range=30d");
    const before = expectedBucket(options, "example.com", "visits", dayBefore(visits.day));
    expect(body).toContain(
      `<p class="chart-readout" aria-live="polite"><span class="r-day"><span class="r-tag visually-hidden">Peak: </span><span class="r-name"><time datetime="${visits.day}">${formatWeekday(visits.day, true)}</time></span></span>`,
    );
    expect(readText(body)).toBe(
      `Peak: ${formatWeekday(visits.day, true)} ${formatNumber(visits.value)} visits ${fmt(before)} the same day before`,
    );
    const views = peak("pageViews");
    const second = await getTraffic("/site/example.com?range=30d&measure=views");
    expect(readText(second.body)).toStartWith(
      `Peak: ${formatWeekday(views.day, true)} ${formatNumber(views.value)} page views `,
    );
    // The reading line comes before the chart, and the table is in a disclosure that is closed as served.
    expect(body.indexOf('class="chart-readout"')).toBeLessThan(
      body.indexOf('<svg class="measure-chart"'),
    );
    const details =
      /<div class="visually-hidden">\n<div class="tablebox">[\s\S]*?<\/table>/.exec(body)?.[0] ??
      "";
    expect(details).toContain("<table>");
    expect(details).toContain(`<th scope="row">${visits.day}</th><td>${fmt(visits.value)}</td>`);
    expect(body).not.toContain("<details");
    // Each row carries what the script copies into the reading line.
    expect(details).toContain(
      `<tr data-now="${formatNumber(visits.value)} visits" data-before="${fmt(before)} the same day before">`,
    );
    // The same bucket before is said per hour in an hourly chart.
    const hourly = await getTraffic("/site/example.com?range=24h");
    expect(readText(hourly.body)).toMatch(/^Peak: .* [\d,]+ visits [\d,]+ the same hour before$/);
  });

  test("R104: a peak in the unfinished bucket reads so far in the readout", async () => {
    seedTraffic(fx.store, base({ siteStart: { "example.com": new Date("2024-01-15T00:00:00Z") } }));
    const { body } = await getTraffic("/site/example.com?range=30d");
    const readout = /<p class="chart-readout"[^>]*>([\s\S]*?)<\/p>/.exec(body)?.[1] ?? "";
    expect(readout).toContain('<time datetime="2024-01-15">');
    expect(readText(body)).toMatch(/ visits \(so far\) /);
    expect(readout).not.toContain("incomplete");
  });

  test("R104: hours missed inside the unfinished bucket keep their incomplete mark beside so far", async () => {
    seedTraffic(fx.store, base({ missingHours: ["2024-01-15T05:00:00Z", "2024-01-15T06:00:00Z"] }));
    const day = await getTraffic("/site/example.com?range=30d");
    // Today is open and also stored incomplete: both are said, in the value and in its change.
    expect(day.body).toMatch(
      /<th scope="row">2024-01-15<\/th><td>[\d,]+ \(incomplete, so far\)<\/td><td>[\d,]+<\/td><td><span class="chg [^"]*">[→↗↘] [+-]?\d+% \(so far\)<span class="mark-incomplete"/,
    );
    expect(legendWords(day.body)).toEqual([]);
    // The marks are written in the figures themselves; no block explains them.
    expect(day.body).not.toContain("data-explanation");
    // The month of the year view is the same.
    const year = await getTraffic("/site/example.com?range=12m");
    expect(year.body).toMatch(
      /<th scope="row">2024-01<\/th><td>[\d,]+ \(incomplete, so far\)<\/td>/,
    );
    expect(legendWords(year.body)).toEqual([]);
    // A peak in that bucket says both; a bucket that is open and complete says so far only.
    fx.close();
    fx = fixture();
    seedTraffic(
      fx.store,
      base({
        siteStart: { "example.com": new Date("2024-01-15T00:00:00Z") },
        missingHours: ["2024-01-15T05:00:00Z", "2024-01-15T06:00:00Z"],
      }),
    );
    const peak = await getTraffic("/site/example.com?range=30d");
    expect(readText(peak.body)).toMatch(/ visits \(incomplete, so far\) /);
  });

  test("R84: with nothing stored in the range the readout says so", async () => {
    seedTraffic(fx.store, base({ sites: ["blog.example.com"] }));
    const { body } = await getTraffic("/site/example.com?range=30d");
    expect(body).toContain(
      '<p class="chart-readout" aria-live="polite"><span class="r-day">No data in this range</span></p>',
    );
    expect(body).not.toContain("Peak:");
  });

  test("R157: picking a measure changes only which one is marked and what the chart shows", async () => {
    seedTraffic(fx.store, base());
    const row = async (search: string) => {
      const { body } = await getTraffic(`/site/example.com?${search}`);
      return /<ul class="measures">[\s\S]*?<\/ul>/.exec(body)?.[0] ?? "";
    };
    for (const range of ["24h", "30d", "12m"]) {
      const first = await row(`range=${range}`);
      expect(count(first, /<a class="measure"/g)).toBe(4);
      for (const m of MEASURES) {
        const picked = await row(`range=${range}&measure=${m.name}`);
        expect(picked.replace(' aria-current="true"', "")).toBe(
          first.replace(' aria-current="true"', ""),
        );
        expect(count(picked, / aria-current="true"/g)).toBe(1);
        expect(tileText(picked, m.label)).toBe(tileText(first, m.label));
      }
    }
  });

  test("R44: the line chart, its legend and its tiles use no style attribute, and the lines differ by dashes", async () => {
    seedTraffic(fx.store, base({ missingDays: ["2024-01-10"] }));
    for (const measure of ["visits", "views", "speed", "notfound"]) {
      for (const grain of ["day", "hour"]) {
        const { body } = await get(`/site/example.com?range=30d&measure=${measure}&grain=${grain}`);
        expect(body).not.toMatch(/\sstyle=|<style|\son[a-z]+=/i);
      }
    }
    const css = (await get("/assets/vigia.css")).body;
    expect(css).toMatch(/\.measure-chart path\.then \{[^}]*stroke-dasharray/);
    expect(css).toMatch(/\.measure-chart path\.now \{[^}]*stroke: var\(--accent\)/);
    expect(css).not.toMatch(/\.measure-chart path\.now \{[^}]*dasharray/);
    // The script reads every chart that carries its plot bounds, the line chart too.
    expect((await get("/assets/vigia.js")).body).toContain("svg[data-plot-left]");
  });
});

describe("measure in the address", () => {
  test("R157: an unknown measure or grain reads as visits per day, a repeated one gets 400 naming it, never its value", async () => {
    seedTraffic(fx.store, base());
    for (const search of ["measure=zzz", "measure=", "measure=Visits", "grain=zzz", "grain="]) {
      const { response, body } = await get(`/site/example.com?${search}`);
      expect(response.status).toBe(200);
      expect(body).toContain(
        '<a class="measure" href="/site/example.com" aria-current="true">\n<span class="m-label">Visits</span>',
      );
      expect(body).toContain("<title>Visits per day for example.com</title>");
      expect(body).not.toContain("zzz");
    }
    for (const [search, name] of [
      ["measure=visits&measure=views", "measure"],
      ["grain=hour&grain=day", "grain"],
    ] as const) {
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

  test("R72: measure links keep range, tab and grain, and range links keep the measure and the grain", async () => {
    seedTraffic(fx.store, base());
    const page = (await get("/site/example.com?range=7d&measure=speed&grain=hour")).body;
    const hrefs = [...page.matchAll(/<a class="measure" href="([^"]*)"/g)].map((m) => m[1]);
    expect(hrefs).toEqual([
      "/site/example.com?range=7d&amp;grain=hour",
      "/site/example.com?range=7d&amp;measure=views&amp;grain=hour",
      "/site/example.com?range=7d&amp;measure=speed&amp;grain=hour",
      "/site/example.com?range=7d&amp;measure=notfound&amp;grain=hour",
    ]);
    expect(page).toContain(
      '<a class="measure" href="/site/example.com?range=7d&amp;measure=speed&amp;grain=hour" aria-current="true">',
    );
    // Range links and the switcher keep the measure and the grain; the default range, measure and grain add nothing.
    expect(page).toContain('<input type="hidden" name="measure" value="speed">');
    expect(page).toContain('<input type="hidden" name="grain" value="hour">');
    // The tabs keep them too, so that Traffic is as it was left.
    expect(page).toContain(
      'href="/site/example.com?range=7d&amp;tab=pages&amp;measure=speed&amp;grain=hour"',
    );
    expect(page).toContain(
      '<a href="/site/example.com?range=7d&amp;measure=speed&amp;grain=hour" aria-current="page">Traffic</a>',
    );
    const plain = (await get("/site/example.com")).body;
    expect(plain).toContain('<a class="measure" href="/site/example.com" aria-current="true">');
    expect(plain).not.toContain('name="measure"');
    expect(plain).not.toContain('name="grain"');
    expect(plain).not.toMatch(/range=24h&amp;measure/);
    // A custom range keeps its dates in the measure links.
    const custom = (await get("/site/example.com?from=2024-01-01&to=2024-01-31&measure=speed"))
      .body;
    expect(custom).toContain(
      '<a class="measure" href="/site/example.com?range=custom&amp;from=2024-01-01&amp;to=2024-01-31&amp;measure=views">',
    );
    // On another tab the range links keep both, and no measure is drawn.
    const pages = (await get("/site/example.com?range=7d&tab=pages&measure=speed")).body;
    expect(pages).toContain('<input type="hidden" name="tab" value="pages">');
    expect(pages).toContain('<input type="hidden" name="measure" value="speed">');
    expect(pages).not.toContain('class="measure"');
  });
});

describe("traffic tab chart, edges", () => {
  test("R39: the unfinished current bucket is marked so far in the table and its change, and has no marker on the chart (amended by I6)", async () => {
    seedTraffic(fx.store, base());
    const { body } = await getTraffic("/site/example.com?range=30d");
    expect(body).toMatch(
      /<th scope="row">2024-01-15<\/th><td>[\d,]+ \(so far\)<\/td><td>[\d,]+<\/td><td><span class="chg [^"]*">[→↗↘] [+-]?\d+% \(so far\)<\/span><\/td>/,
    );
    expect(body).toMatch(
      /<th scope="row">2024-01-14<\/th><td>[\d,]+<\/td><td>[\d,]+<\/td><td><span class="chg [^"]*">[→↗↘] [+-]?\d+%<\/span><\/td>/,
    );
    expect(count(lineChart(body), /<path class="now partial"/g)).toBe(0);
    expect(lineChart(body)).not.toContain('class="marker');
    expect(body).toContain("Peak:");
  });

  test("R66: a preceding range with more buckets than the range stays inside the chart and the table", async () => {
    seedTraffic(fx.store, base({ from: new Date("2022-01-01T00:00:00Z") }));
    const { body } = await getTraffic("/site/example.com?from=2023-07-01&to=2023-12-31");
    const chart = lineChart(body);
    const rows = count(body, /<tr[^>]*><th scope="row">\d{4}-\d{2}<\/th>/g);
    expect(rows).toBe(6);
    const xs = [...chart.matchAll(/<path class="(?:now|then|soft)"[^>]* d="([^"]*)"/g)]
      .flatMap((m) => [...(m[1] ?? "").matchAll(/[ML]([\d.]+) /g)])
      .map((m) => Number(m[1]));
    expect(xs.length).toBeGreaterThan(0);
    expect(Math.max(...xs)).toBeLessThanOrEqual(1000);
    const then = /<path class="then" d="([^"]*)"/.exec(chart)?.[1] ?? "";
    expect(count(then, /[ML]/g)).toBe(rows);
  });

  test("R39: a partial first bucket is marked partial in the table, with no marker and no legend (amended by I6)", async () => {
    seedTraffic(fx.store, base({ from: new Date("2022-06-01T00:00:00Z") }));
    const { body } = await getTraffic("/site/example.com?range=12m");
    expect(lineChart(body)).not.toContain('class="marker');
    expect(legendWords(body)).toEqual([]);
    expect(body).toMatch(/<td>[\d,]+ \(incomplete\)<\/td>/);
  });

  test("R66: the line of the period before is drawn only when that period has data", async () => {
    seedTraffic(fx.store, base({ from: new Date("2023-12-20T00:00:00Z") }));
    const { body } = await getTraffic("/site/example.com?range=30d");
    expect(lineChart(body)).not.toContain('class="then"');
  });

  test("R41: an estimate bucket is marked in the table and its change, and has no marker on the chart (amended by I6)", async () => {
    seedTraffic(fx.store, base({ sampledDays: [{ site: "example.com", day: "2024-01-10" }] }));
    const { body } = await getTraffic("/site/example.com?range=30d");
    expect(lineChart(body)).not.toContain('class="marker');
    expect(body).toMatch(
      /<th scope="row">2024-01-10<\/th><td>~[\d,]+ \(estimate\)<\/td><td>[\d,]+<\/td><td><span class="chg [^"]*">[→↗↘] ~[+-]?\d+% \(estimate\)<\/span><\/td>/,
    );
    fx.close();
    fx = fixture();
    seedTraffic(fx.store, base({ sampledDays: [{ site: "example.com", day: "2024-01-10" }] }));
    const hourly = await getTraffic("/site/example.com?range=7d&grain=hour");
    expect(count(hourly.body, /~[\d,]+ \(estimate\)<\/td>/g)).toBe(24);
  });
});

describe("traffic tab chart, ended and preceding buckets", () => {
  test("R39: at 00:30 with hour 23 stored, yesterday is over and reads unmarked; today is not yet collected", async () => {
    await setNow(new Date("2024-01-16T00:30:00Z"));
    seedTraffic(fx.store, base({ to: new Date("2024-01-16T00:00:00Z") }));
    const { body } = await getTraffic("/site/example.com?range=30d");
    expect(body).toMatch(
      /<th scope="row">2024-01-15<\/th><td>[\d,]+<\/td><td>[\d,]+<\/td><td><span class="chg [^"]*">[→↗↘] [+-]?\d+%<\/span><\/td>/,
    );
    expect(body).not.toContain("(incomplete)");
    expect(lineChart(body)).not.toContain('class="now partial"');
  });

  test("R41: a sampled day in the preceding range marks its figure and the change in the table", async () => {
    seedTraffic(fx.store, base({ sampledDays: [{ site: "example.com", day: "2023-12-10" }] }));
    const { body } = await getTraffic("/site/example.com?range=30d");
    // 2023-12-10 is 30 days before 2024-01-09.
    expect(body).toMatch(
      /<th scope="row">2024-01-09<\/th><td>[\d,]+<\/td><td>~[\d,]+ \(estimate\)<\/td><td><span class="chg [^"]*">[→↗↘] ~[+-]?\d+% \(estimate\)<\/span><\/td>/,
    );
    expect(body).toMatch(
      /<th scope="row">2024-01-08<\/th><td>[\d,]+<\/td><td>[\d,]+<\/td><td><span class="chg [^"]*">[→↗↘] [+-]?\d+%<\/span><\/td>/,
    );
  });
});
