import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DAY_MS, HOUR_MS } from "../collection/window";
import { escapeHtml } from "./escape";
import { UTC_NOTE } from "./layout";
import {
  expectedBucket,
  expectedTotal,
  type Measure,
  type SeedOptions,
  seedFigures,
  seedTraffic,
  seedZoneFigures,
} from "./seed";
import { changeText, formatNumber } from "./series";
import { type Fixture, fixture, HOSTILE, request, SITES } from "./test-support";
import { ESTIMATE_NOTE } from "./traffic";

// The fake clock starts at 2024-01-15T12:00:00Z: the last whole hour is 12:00.
const NOW = new Date("2024-01-15T12:00:00Z");
// The newest hour that is due: totals and changes stop here.
const DUE = new Date(NOW.getTime() - HOUR_MS);
const MEASURES: readonly { key: Measure; label: string }[] = [
  { key: "visits", label: "Visits" },
  { key: "pageViews", label: "Page views" },
  { key: "requests", label: "Requests" },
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
  return { response, body: await response.text() };
}

function count(markup: string, pattern: RegExp): number {
  return markup.match(pattern)?.length ?? 0;
}

function section(markup: string, id: string): string {
  return new RegExp(`<section id="${id}">[\\s\\S]*?</section>`).exec(markup)?.[0] ?? "";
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

describe("overview figures", () => {
  test("R29: each site is one row with visits, its change and preceding figure, page views, requests and a visits series", async () => {
    const options = base();
    seedTraffic(fx.store, options);
    const { body } = await get("/?range=7d");
    const start = new Date(NOW.getTime() - 7 * DAY_MS);
    const before = new Date(start.getTime() - 7 * DAY_MS);
    expect(body).toContain("<h1>All sites</h1>");
    expect(body).toContain(
      "2024-01-08 12:00 to 2024-01-15 11:00 (UTC), against 2024-01-01 12:00 to 2024-01-08 11:00",
    );
    expect(count(body, /<li><a class="site-row"/g)).toBe(SITES.length);
    // The charts and tables of each site stay on its own page.
    expect(body).not.toContain("<caption>Summary for");
    expect(count(body, /<table/g)).toBe(0);
    for (const site of SITES) {
      const text = rowText(body, site, "?range=7d");
      const figures = (key: Measure) => {
        // Totals and change cover the hours that are due, cut at the same point in both ranges.
        const now = expectedTotal(options, site, key, start, DUE);
        const prev = expectedTotal(options, site, key, before, new Date(start.getTime() - HOUR_MS));
        expect(now).not.toBeNull();
        return { now, prev };
      };
      const visits = figures("visits");
      expect(text).toContain(`Visits: ${fmt(visits.now)} was ${fmt(visits.prev)}`);
      expect(text).toContain(`Change: ${changeText(visits.now, visits.prev)}`);
      expect(text).toContain(`Page views: ${fmt(figures("pageViews").now)}`);
      expect(text).toContain(`Requests: ${fmt(figures("requests").now)}`);
      const row = rowHtml(body, site, "?range=7d");
      expect(row).toContain('<svg class="spark" role="img"');
      expect(row).toContain(`<title>Visits per hour for ${site}</title>`);
      expect(count(row, /<path class="(?:now|then)"/g)).toBe(2);
    }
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
    expect(body).toContain("against no preceding range");
  });

  test("R29: the small series leaves out the unfinished bucket and draws both ranges", async () => {
    seedTraffic(fx.store, base());
    const { body } = await get("/?range=30d");
    const row = rowHtml(body, "example.com", "");
    const d = (cls: string) => new RegExp(`<path class="${cls}" d="([^"]*)"`).exec(row)?.[1] ?? "";
    const points = (path: string) => path.split(/[ML]/).filter((p) => p.trim() !== "");
    // 2023-12-17 to 2024-01-15 is 30 days; the last, 2024-01-15, is not over at 12:00.
    expect(points(d("now"))).toHaveLength(29);
    expect(points(d("then"))).toHaveLength(29);
  });

  test("R29: the whole-zone daily series is shown on the overview only for days before per-site data (R30)", async () => {
    const options = base({
      from: new Date("2024-01-10T00:00:00Z"),
      zoneFrom: new Date("2023-12-01T00:00:00Z"),
      zoneTo: new Date("2024-01-16T00:00:00Z"),
    });
    seedTraffic(fx.store, options);
    const { body } = await get("/?range=30d");
    expect(body).toContain("not for one site");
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

  test("R29: a site page shows the same three measures in a Traffic section, for that site only", async () => {
    const options = base();
    seedTraffic(fx.store, options);
    const { response, body } = await get("/site/blog.example.com?range=24h");
    expect(response.status).toBe(200);
    const traffic = section(body, "traffic");
    expect(count(traffic, /<svg/g)).toBe(3);
    const start = new Date(NOW.getTime() - DAY_MS);
    for (const m of MEASURES) {
      const total = expectedTotal(options, "blog.example.com", m.key, start, DUE);
      expect(traffic).toContain(`<th scope="row">${m.label}</th><td>${fmt(total)}</td>`);
    }
    expect(traffic).not.toContain(`<caption>Summary for example.com</caption>`);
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

  test("R31: custom ranges of 7, 8, 180 and 181 days give hourly, daily, daily and monthly points", async () => {
    seedTraffic(fx.store, base());
    expect(await Promise.all([7, 8, 180, 181].map((d) => resolutionOf(span(d))))).toEqual([
      "hour",
      "day",
      "day",
      "month",
    ]);
  });

  test("R31: the named ranges use hourly, daily and monthly points as stated", async () => {
    seedTraffic(fx.store, base());
    const kinds = await Promise.all(
      ["24h", "7d", "30d", "90d", "12m", "all"].map((r) => resolutionOf(`range=${r}`)),
    );
    expect(kinds).toEqual(["hour", "hour", "day", "day", "month", "month"]);
  });

  test("R31: the point count follows the resolution (rows of the first table)", async () => {
    seedTraffic(fx.store, base());
    const rows = async (search: string) => {
      const { body } = await get(`/site/example.com?${search}`);
      const table = /<caption>Visits[^<]*<\/caption>[\s\S]*?<\/table>/.exec(body)?.[0] ?? "";
      return count(table, /<tr><th scope="row">/g);
    };
    expect(await rows("range=24h")).toBe(24);
    expect(await rows("range=7d")).toBe(168);
    expect(await rows("range=30d")).toBe(30);
    expect(await rows("range=12m")).toBe(13);
    expect(await rows(span(7))).toBe(168);
  });

  test("R31: the range is kept in the navigation, in the form and in the links to sites", async () => {
    seedTraffic(fx.store, base());
    const week = (await get("/?range=7d")).body;
    expect(week).toContain('<a href="/?range=7d" aria-current="page">7 days</a>');
    expect(count(week, /aria-current/g)).toBe(1);
    for (const r of ["24h", "7d", "30d", "90d", "12m", "all"]) {
      expect(week).toContain(`href="/?range=${r}"`);
    }
    for (const site of SITES)
      expect(week).toContain(`<a class="site-row" href="/site/${site}?range=7d">`);
    expect(week).toContain('<form method="get" action="/">');
    expect(week).toContain('<input type="date" name="from"');
    expect(week).toContain('<input type="date" name="to"');

    const page = (await get("/site/example.com?range=90d")).body;
    expect(page).toContain('href="/site/example.com?range=30d"');
    expect(page).toContain('<form method="get" action="/site/example.com">');
    expect(page).toContain('aria-current="page">90 days</a>');

    const custom = (await get("/?from=2024-01-01&to=2024-01-31")).body;
    expect(custom).toContain(
      '<a class="site-row" href="/site/example.com?range=custom&amp;from=2024-01-01&amp;to=2024-01-31">',
    );
    expect(custom).toContain('name="from" value="2024-01-01"');
    expect(count(custom, /aria-current/g)).toBe(0);
  });

  test("R31: the form can be submitted: the policy allows a form to this origin", async () => {
    const { response } = await get("/");
    expect(response.headers.get("content-security-policy")).toContain("form-action 'self'");
  });
});

describe("gaps, UTC and estimates", () => {
  test("R39: a missing day is a gap in the table and in the chart, and shows no zero", async () => {
    const options = base({ missingDays: ["2024-01-10"] });
    seedTraffic(fx.store, options);
    const { body } = await getTraffic("/site/example.com?range=30d");
    expect(count(body, /<th scope="row">2024-01-10<\/th><td>no data<\/td>/g)).toBe(3);
    expect(body).not.toMatch(/<th scope="row">2024-01-10<\/th><td>0<\/td>/);
    expect(
      count(
        body,
        /<rect class="gap"[^>]*data-label="2024-01-10: no data"><title>no data<\/title>/g,
      ),
    ).toBe(3);
    expect(body).not.toContain("bar zero");
    const day = expectedBucket(options, "example.com", "visits", "2024-01-09");
    expect(body).toContain(`<th scope="row">2024-01-09</th><td>${fmt(day)}</td>`);
  });

  test("R39: a missing day breaks the line of the row's series and the totals stay figures", async () => {
    seedTraffic(fx.store, base({ missingDays: ["2024-01-10"] }));
    const { body } = await get("/?range=30d");
    const row = rowHtml(body, "example.com", "");
    const now = /<path class="now" d="([^"]*)"/.exec(row)?.[1] ?? "";
    expect(count(now, /M/g)).toBe(2);
    expect(rowText(body, "example.com", "")).not.toContain("Visits: 0 ");
  });

  test("R39: a missing hour is a gap in an hourly range", async () => {
    seedTraffic(fx.store, base({ missingHours: ["2024-01-14T20:00:00Z"] }));
    const { body } = await get("/site/example.com?range=24h");
    expect(body).toContain('<th scope="row">2024-01-14 20:00</th><td>no data</td>');
    expect(count(body, /class="gap"/g)).toBe(3);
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
    // Visits, page views and requests of the sampled site carry the mark; the other site does not.
    expect(count(rowText(overview, "example.com", ""), /~[\d,]+ \(estimate\)/g)).toBe(3);
    expect(rowText(overview, "blog.example.com", "")).not.toContain("estimate");
    const { body } = await get("/site/example.com?range=30d");
    const day = expectedBucket(options, "example.com", "visits", "2024-01-10");
    expect(body).toContain(`<th scope="row">2024-01-10</th><td>~${fmt(day)} (estimate)</td>`);
    expect(body).toMatch(/<rect class="bar estimate"[^>]*data-label="2024-01-10: ~/);
    expect(count(body, /<td>~[\d,]+ \(estimate\)<\/td>/g)).toBe(3 + 3);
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
    const site = await getTraffic("/site/example.com?range=7d");
    for (const m of MEASURES) {
      for (let t = NOW.getTime() - 7 * DAY_MS; t < NOW.getTime(); t += HOUR_MS) {
        const hour = new Date(t).toISOString().replace(".000Z", "Z");
        const value = expectedBucket(options, "example.com", m.key, hour);
        expect(value).not.toBeNull();
        expect(site.body).toContain(
          `<th scope="row">${hour.slice(0, 10)} ${hour.slice(11, 16)}</th>`,
        );
        expect(site.body).toContain(`<td>${fmt(value)}</td>`);
      }
    }
    expect(count(site.body, /<svg role="img"/g)).toBe(3);
    expect(count(site.body, /<table/g)).toBe(3 + 1);

    const overview = await get("/?range=30d");
    expect(count(overview.body, /<svg class="spark" role="img"/g)).toBe(SITES.length);
    expect(count(overview.body, /<svg role="img"/g)).toBe(0);
    // Every figure of a row is text: the series only draws what the row's text gives.
    for (const site of SITES) {
      expect(rowText(overview.body, site, "")).toMatch(/Visits: [\d,]+ was [\d,]+ Change: /);
    }
    expect(count(overview.body, /<script[^>]*>[^<]/g)).toBe(0);
  });

  test("R43: a traffic chart on a long daily range draws no path without matching figures in the table", async () => {
    seedTraffic(fx.store, base());
    const { body } = await getTraffic("/site/example.com?range=90d");
    expect(body).not.toContain('class="avg"');
    expect(count(body, /<path/g)).toBe(0);
    const labels = [...body.matchAll(/data-label="([^"]*)"/g)].map((m) => m[1] ?? "");
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) {
      const [day, figure] = label.split(": ");
      expect(body).toContain(`<th scope="row">${day}</th>`);
      expect(body).toContain(figure ?? "");
    }
  });

  test("R43: a chart has a role, a title and a description, and a table under it", async () => {
    seedTraffic(fx.store, base());
    const { body } = await getTraffic("/site/example.com?range=30d");
    expect(count(body, /<svg role="img"/g)).toBe(3);
    expect(count(body, /<desc>/g)).toBe(3);
    expect(count(body, /<\/svg>\s*<p class="readout"|<\/svg>\n<div class="scroll">/g)).toBe(3);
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
      expect(body).not.toMatch(/<script(?![^>]*\ssrc="\/assets\/hover\.js")[^>]*>/i);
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
    expect(overview).toContain(`<span class="c-name">${shown}</span>`);
    expect(site).toContain(`<caption>Summary for ${shown}</caption>`);
    expect(site).toContain(`<title>Visits, ${shown} per day</title>`);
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
    expect(css.body).toContain(".scroll");
    expect(css.body).toContain(".gap");
    const js = await get("/assets/hover.js");
    expect(js.response.status).toBe(200);
    expect(js.response.headers.get("content-type")).toMatch(/^text\/javascript/);
    expect(js.body).toContain("data-label");
    for (const { body } of [css, js]) {
      expect(body).not.toMatch(/https?:|\/\/|@import|url\(/);
    }
    seedTraffic(fx.store, base());
    const page = (await get("/")).body;
    expect(page).toContain('<link rel="stylesheet" href="/assets/vigia.css">');
    expect(page).toContain('<script src="/assets/hover.js" defer></script>');
  });

  test("R53: the assets carry the four headers for GET and HEAD, and the host and method checks apply", async () => {
    for (const path of ["/assets/vigia.css", "/assets/hover.js"]) {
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

  test("R44: the script reads labels and computes no figure", async () => {
    const js = (await get("/assets/hover.js")).body;
    expect(js).toContain("getAttribute");
    expect(js).not.toMatch(/parseInt|parseFloat|Number\(|reduce|\+=/);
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
    expect(
      count(body, /<td>~[\d,]+ \(estimate\)<\/td><td>~[+-]?\d+\.\d% \(estimate\)<\/td>/g),
    ).toBe(3);
    expect(body).toContain(ESTIMATE_NOTE);
  });

  test("R39: a day with only some hours stored is partial, in the table, the chart and the total", async () => {
    const options = base({ missingHours: ["2024-01-10T05:00:00Z"] });
    seedTraffic(fx.store, options);
    const { body } = await getTraffic("/site/example.com?range=30d");
    const day = expectedBucket(options, "example.com", "visits", "2024-01-10");
    expect(body).toContain(`<th scope="row">2024-01-10</th><td>${fmt(day)} (partial)</td>`);
    expect(count(body, /<th scope="row">2024-01-1[^0]<\/th><td>[\d,]+<\/td>/g)).toBeGreaterThan(0);
    expect(count(body, /<rect class="bar partial"/g)).toBe(3);
    expect(body).toMatch(/<th scope="row">Visits<\/th><td>[\d,]+ \(partial\)<\/td>/);
    const year = (await get("/site/example.com?range=12m")).body;
    expect(year).toMatch(/<th scope="row">2024-01<\/th><td>[\d,]+ \(partial\)<\/td>/);
    // An hour with nothing stored stays a gap.
    const hourly = (await getTraffic("/site/example.com?range=24h")).body;
    expect(hourly).not.toContain("(partial)");
  });

  test("R39: hours and days not yet due are not collected yet: neither gap nor partial", async () => {
    seedTraffic(fx.store, base());
    const { body } = await getTraffic("/site/example.com?from=2024-01-10&to=2024-01-20");
    expect(body).toContain('<th scope="row">2024-01-16</th><td>not yet collected</td>');
    expect(body).toContain('<th scope="row">2024-01-20</th><td>not yet collected</td>');
    expect(body).not.toMatch(/<th scope="row">2024-01-1[6-9]<\/th><td>no data/);
    expect(count(body, /<rect class="pending"/g)).toBe(3 * 5);
    // Today holds every hour that is due, so it is complete.
    expect(body).toMatch(/<th scope="row">2024-01-15<\/th><td>[\d,]+<\/td>/);
    expect(body).not.toContain("(partial)");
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
      expect(body).toContain(
        `<th scope="row">${m.label}</th><td>${fmt(now)}</td><td>${fmt(prev)}</td><td>${changeText(now, prev)}</td>`,
      );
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
      const cells = [
        ...body.matchAll(
          /<th scope="row">Visits<\/th><td>([\d,]+)<\/td><td>([\d,]+)<\/td><td>([^<]*)<\/td>/g,
        ),
      ][0];
      if (cells === undefined) throw new Error("no Visits row");
      return {
        now: Number((cells[1] ?? "").replaceAll(",", "")),
        prev: Number((cells[2] ?? "").replaceAll(",", "")),
        change: cells[3],
      };
    };
    write(() => 10);
    const steady = await figures();
    expect(steady.now).toBe(steady.prev);
    expect(steady.change).toBe("0.0%");
    fx.close();
    fx = fixture();
    write((h) => 10 + h * 3);
    const growing = await figures();
    expect(growing.now).toBeGreaterThan(growing.prev);
    expect(growing.change).toBe(changeText(growing.now, growing.prev));
    expect(growing.change).toMatch(/^\+/);
  });

  test("R29: fewer than half of the due units paired gives no percentage", async () => {
    seedTraffic(fx.store, base({ from: new Date("2023-12-05T00:00:00Z") }));
    const { body } = await get("/?range=30d");
    for (const site of SITES) {
      const text = rowText(body, site, "");
      expect(text).toMatch(/Visits: [\d,]+ was [\d,]+ \(partial\) Change: incomplete data/);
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
    expect(body).not.toContain("no data");
    expect(body).not.toContain("(partial)");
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
      expect(body).toContain(
        `<th scope="row">${m.label}</th><td>${fmt(now)}</td><td>${fmt(prev)}</td><td>${changeText(now, prev)}</td>`,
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
      expect(body).toContain(
        `<th scope="row">${m.label}</th><td>${fmt(now)} (partial)</td><td>${fmt(prev)}</td><td>${changeText(current, earlier)} (partial)</td>`,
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
      const row = `<th scope="row">${m.label}</th><td>${fmt(expectedTotal(options, "example.com", m.key, start, due))}</td>`;
      expect(body).toContain(row);
      expect(body).toMatch(
        new RegExp(
          `${m.label}</th><td>[\\d,]+</td><td>[\\d,]+ \\(partial\\)</td><td>${text.replace("+", "\\+")} \\(partial\\)</td>`,
        ),
      );
    }
  });

  test("R31: a custom range wholly before the stored data keeps its start and shows no data rows, monthly", async () => {
    seedTraffic(fx.store, base());
    const { response, body } = await get("/?from=1990-01-01&to=2005-01-01");
    expect(response.status).toBe(200);
    expect(body).toContain("<title>Visits per month for example.com</title>");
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
  test("R31: the submit button keeps an accessible name that says custom range, on every page", async () => {
    seedTraffic(fx.store, base());
    for (const path of ["/", "/?range=7d", "/site/example.com"]) {
      const { body } = await get(path);
      expect(body).toContain(
        '<button type="submit">Show<span class="more"> custom range</span></button>',
      );
    }
    const css = (await get("/assets/vigia.css")).body;
    // Below 700 px the extra words are visually hidden, not removed from the name.
    expect(css).toMatch(/main > form \.more \{ position: absolute;/);
    expect(css).not.toMatch(/\.more \{ display: none/);
  });

  test("R76: only the overview's dates line reserves a height, so other pages keep theirs", async () => {
    seedTraffic(fx.store, base());
    for (const path of ["/", "/?range=24h", "/?range=all"]) {
      expect((await get(path)).body).toContain('<h1>All sites</h1>\n<p class="dates">');
    }
    expect((await get("/site/example.com")).body).not.toContain('class="dates"');
    const css = (await get("/assets/vigia.css")).body;
    expect(css).toMatch(/main > p\.dates \{ min-height: 59px; \}/);
    expect(css).not.toMatch(/h1 \+ p[^{]*\{[^}]*min-height/);
  });
});
