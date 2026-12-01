import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startPreview } from "../preview";
import { PREVIEW_SITES } from "../preview-seed";
import { CSS } from "./assets";
import { renderChart, renderTable } from "./chart";
import {
  daySpan,
  formatDay,
  formatHourBucket,
  formatKey,
  formatMoment,
  formatMonth,
  formatTime,
  formatWeekday,
  momentSpan,
  timeDay,
} from "./dates";
import { seedBreakdown, seedTraffic } from "./seed";
import { buildPoints } from "./series";
import { type Fixture, fixture, request, SITES } from "./test-support";

const TAGS = /<[^>]*>/g;
const textOf = (markup: string) =>
  markup
    .replace(/<(script|style)[\s\S]*?<\/\1>/g, " ")
    .replace(TAGS, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

/** The text nodes of a page: no tags, no attribute values, no scripts or styles. */
const nodesOf = (page: string) =>
  page
    .replace(/<(script|style)[\s\S]*?<\/\1>/g, " ")
    .split(TAGS)
    .join("\n");

async function servePreview() {
  const root = mkdtempSync(join(tmpdir(), "vigia-dates-test-"));
  const preview = await startPreview({ port: 0, root });
  const stop = async () => {
    await preview.stop();
    rmSync(root, { recursive: true, force: true });
  };
  try {
    const paths: string[] = ["/status"];
    const ranges = ["", "&range=24h", "&range=7d", "&range=90d", "&range=all"];
    for (const range of ranges) paths.push(`/?${range.slice(1)}`);
    for (const site of PREVIEW_SITES) {
      for (const tab of ["traffic", "pages", "visitors", "health"]) {
        for (const range of ranges) paths.push(`/site/${site}?tab=${tab}${range}`);
      }
    }
    const pages: string[] = [];
    for (const path of paths) {
      const response = await fetch(`${preview.url}${path.slice(1)}`);
      expect(response.status).toBe(200);
      pages.push(await response.text());
    }
    // One path view of each site, at 30 and 90 days: the first path its Pages list links to.
    for (const site of PREVIEW_SITES) {
      const list = pages[paths.indexOf(`/site/${site}?tab=pages`)] ?? "";
      const link = /href="(\/site\/[^"]*[?&]page=[^"]*)"/.exec(list)?.[1];
      if (link === undefined) continue;
      for (const extra of ["", "&range=90d"]) {
        const path = `${link.replaceAll("&amp;", "&")}${extra}`;
        const response = await fetch(`${preview.url}${path.slice(1)}`);
        expect(response.status).toBe(200);
        paths.push(path);
        pages.push(await response.text());
      }
    }
    return { pages, paths, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

describe("the formatter", () => {
  test("R140: dates read as day, short month and year in a time element with the ISO form", () => {
    expect(formatDay("2026-11-11")).toBe("11 Nov 2026");
    expect(formatDay("2026-01-05")).toBe("5 Jan 2026");
    expect(formatWeekday("2026-11-11")).toBe("Wed 11 Nov");
    expect(formatWeekday("2026-11-11", true)).toBe("Wed 11 Nov 2026");
    expect(formatTime("2026-11-11T18:22:00.000Z")).toBe("18:22 UTC");
    expect(formatHourBucket("2026-11-11T18:00:00Z")).toBe("Wed 11 Nov, 18:00");
    expect(formatMoment("2026-11-11T18:22:31.123Z")).toBe("11 Nov 2026, 18:22 UTC");
    expect(formatMonth("2026-11")).toBe("Nov 2026");
    expect(formatKey("2026-11")).toBe("Nov 2026");
    expect(formatKey("2026-11-11")).toBe("11 Nov 2026");
    expect(formatKey("2026-11-11T04:00:00Z")).toBe("11 Nov 2026, 04:00 UTC");
    // A value that is no date is left as it is.
    expect(formatDay("not a date")).toBe("not a date");
    expect(String(timeDay("2026-11-11"))).toBe('<time datetime="2026-11-11">11 Nov 2026</time>');
    // The year is written once, at the end, for a span inside one year.
    expect(textOf(String(daySpan("2026-10-24", "2026-11-22")))).toBe("24 Oct to 22 Nov 2026");
    expect(textOf(String(daySpan("2025-12-28", "2026-01-03")))).toBe("28 Dec 2025 to 3 Jan 2026");
    // A moment span writes the year once at the end and UTC once after the last.
    expect(textOf(String(momentSpan("2026-11-22T19:00:00Z", "2026-11-23T18:00:00Z")))).toBe(
      "22 Nov, 19:00 to 23 Nov 2026, 18:00 UTC",
    );
    expect(textOf(String(momentSpan("2025-12-31T19:00:00Z", "2026-01-01T18:00:00Z")))).toBe(
      "31 Dec 2025, 19:00 to 1 Jan 2026, 18:00 UTC",
    );
    // A day that does not exist is no date: shown as it is.
    expect(formatDay("2026-02-31")).toBe("2026-02-31");
    expect(formatDay("2026-11-00")).toBe("2026-11-00");
    expect(formatMoment("2026-11-11T25:00:00Z")).toBe("2026-11-11T25:00:00Z");
    expect(textOf(String(daySpan("2026-11-22", "2026-11-22")))).toBe("22 Nov 2026");
  });

  test("R140: no served page shows an ISO date or a millisecond stamp as text, and every time element holds its ISO form", async () => {
    const preview = await servePreview();
    try {
      expect(preview.pages.length).toBeGreaterThan(40);
      let times = 0;
      const found: string[] = [];
      for (const [i, page] of preview.pages.entries()) {
        const text = nodesOf(page).replace(/&amp;/g, "&");
        for (const pattern of [/\d{4}-\d{2}-\d{2}/, /\d{2}:\d{2}:\d{2}/, /\d{2}:\d{2}Z/]) {
          const hit = pattern.exec(text);
          if (hit !== null)
            found.push(
              `${preview.paths[i]}: ${pattern} in "${text.slice(hit.index - 20, hit.index + 30)}"`,
            );
        }
        for (const m of page.matchAll(/<time datetime="([^"]*)">([^<]*)<\/time>/g)) {
          times++;
          const [, iso, shown] = m;
          const ok = /^\d{4}-\d{2}(-\d{2}(T\d{2}:\d{2}Z)?)?$/.test(iso ?? "");
          if (!ok) found.push(`${preview.paths[i]}: bad datetime ${iso}`);
          if (/\d{4}-\d{2}/.test(shown ?? "")) found.push(`${preview.paths[i]}: ISO text ${shown}`);
        }
        // With every time element removed, no reader-form date or time may remain outside the
        // drawings: each one sits in its element.
        const bare = page
          .replace(/<(script|style|svg)[\s\S]*?<\/\1>/g, " ")
          .replace(/<time[^>]*>[\s\S]*?<\/time>/g, " ")
          .replace(/<[^>]*>/g, " ");
        const reader =
          /\b\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4}\b|\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)|\d{2}:\d{2} UTC/;
        const left = reader.exec(bare);
        if (left !== null) found.push(`${preview.paths[i]}: bare date "${left[0]}"`);
        // A bare <time> without its ISO form is a defect.
        if (/<time(?! datetime=")/.test(page))
          found.push(`${preview.paths[i]}: time without datetime`);
      }
      expect(times).toBeGreaterThan(200);
      expect(found).toEqual([]);
    } finally {
      await preview.stop();
    }
  }, 180_000);

  test("R140: the status page gives times as the time of day with UTC and its date", async () => {
    const preview = await servePreview();
    try {
      const status = preview.pages[preview.paths.indexOf("/status")] ?? "";
      // The last and the next copy: the time of day with UTC; a failure: its weekday and date too.
      expect(status).toMatch(
        /<time datetime="\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z">\d{2}:\d{2} UTC<\/time>/,
      );
      expect(status).toMatch(
        /<time datetime="\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z">[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}, \d{2}:\d{2} UTC<\/time>/,
      );
      expect(status).toMatch(
        /<time datetime="\d{4}-\d{2}-\d{2}">\d{1,2} [A-Z][a-z]{2} \d{4}<\/time>/,
      );
      expect(status).not.toMatch(/\.\d{3}Z/);
    } finally {
      await preview.stop();
    }
  }, 180_000);

  test("R140: axis ticks leave the year out when a chart spans two years", () => {
    const span = { start: new Date("2025-12-28T00:00:00Z"), end: new Date("2026-01-04T00:00:00Z") };
    const points = buildPoints(span, "hour", new Map([["2026-01-01T12:00:00Z", 5]]), new Set());
    const svg = renderChart({ title: "Visits", description: "Bars.", points }).toString();
    // A tick that carries a time is the date over the time: read them back as "date, time".
    const ticks = [...svg.matchAll(/<time [^>]*>([\s\S]*?)<\/time>/g)].map((m) =>
      (m[1] ?? "").replace(/<\/span><span[^>]*>/g, ", ").replace(/<[^>]*>/g, ""),
    );
    expect(ticks.length).toBeGreaterThan(0);
    for (const tick of ticks) expect(tick).not.toMatch(/\b20\d{2}\b/);
    expect(ticks).toContain("Sun 28 Dec, 00:00");
    const table = renderTable({ caption: "Visits", period: "Hour", measure: "Visits", points });
    expect(String(table)).toMatch(
      /<th scope="row"><time [^>]*>Sun 28 Dec 2025, 00:00<\/time><\/th>/,
    );
  });

  test("R140: a date never breaks across lines", () => {
    expect(CSS).toContain("time { white-space: nowrap; }");
  });
});

describe("the lines of a site page", () => {
  let fx: Fixture;
  beforeEach(() => {
    fx = fixture();
    seedTraffic(fx.store, {
      sites: SITES,
      from: new Date("2023-06-01T00:00:00Z"),
      to: new Date("2024-01-15T12:00:00Z"),
    });
    // R165: the Pages tab says what it covers above its list, so it has a list.
    seedBreakdown(fx.store, {
      site: "example.com",
      breakdown: "path",
      from: new Date("2023-12-17T00:00:00Z"),
      to: new Date("2024-01-14T00:00:00Z"),
      values: [{ value: "/a", perDay: 10 }],
    });
  });
  afterEach(() => fx.close());

  const get = async (path: string) => fx.handler()(request(path)).text();
  const dates = (page: string) => /<p class="dates">([\s\S]*?)<\/p>/.exec(page)?.[1] ?? "";

  test("R96: the title line gives the range's dates and the preceding range's, and nothing else", async () => {
    const site = await get("/site/example.com?range=30d");
    expect(textOf(dates(site))).toBe("17 Dec 2023 to 15 Jan 2024 · against 17 Nov to 16 Dec 2023");
    expect(dates(site)).toContain('<time datetime="2023-12-17">17 Dec 2023</time>');
    expect(site).not.toContain("Range: ");
    // Two years: both dates carry theirs.
    const custom = await get("/site/example.com?range=custom&from=2023-12-28&to=2024-01-03");
    expect(textOf(dates(custom))).toBe("28 Dec 2023 to 3 Jan 2024 · against 21 Dec to 27 Dec 2023");
    // An earlier range that starts in the year before keeps both years.
    const straddle = await get("/site/example.com?range=custom&from=2024-01-05&to=2024-01-14");
    expect(textOf(dates(straddle))).toBe(
      "5 Jan to 14 Jan 2024 · against 26 Dec 2023 to 4 Jan 2024",
    );
    // The overview writes the same line.
    expect(textOf(dates(await get("/?range=30d")))).toBe(
      "17 Dec 2023 to 15 Jan 2024 · against 17 Nov to 16 Dec 2023",
    );
    // The range all has no preceding range, and no clause for it.
    const all = dates(await get("/site/example.com?range=all"));
    expect(textOf(all)).not.toContain("compared");
    expect(textOf(all)).not.toContain("no preceding");
    expect(textOf(all)).toMatch(/^\d{1,2} [A-Z][a-z]{2}( \d{4})? to \d{1,2} [A-Z][a-z]{2} \d{4}$/);
    // Every date is its own element, so the line can only wrap between dates.
    expect(count(dates(site), /<time /g)).toBe(4);
  });

  test("R97 (amended by I6): a tab with shorter lists says once which complete days they cover; Health says nothing, its board has no such line", async () => {
    const line = "Lists cover complete days: 17 Dec 2023 to 13 Jan 2024";
    expect(textOf(await get("/site/example.com?range=30d&tab=health"))).not.toContain(
      "Lists cover",
    );
    const traffic = await get("/site/example.com?range=30d&tab=traffic");
    expect(count(textOf(traffic), /Lists cover complete days:/g)).toBe(1);
    expect(textOf(traffic)).toContain(line);
    expect(traffic).not.toContain("up to, not including");
    // On Traffic the figures come first and the former Visitors lists follow the line.
    expect(traffic.indexOf("Lists cover complete days")).toBeLessThan(
      traffic.indexOf('<section id="referrers"'),
    );
    // R97 (amended by R165): the Pages board puts it in the meta line under the page count.
    const pages = await get("/site/example.com?range=30d&tab=pages");
    expect(count(textOf(pages), /lists cover complete days/g)).toBe(1);
    expect(textOf(pages)).toContain("17 Dec 2023 to 13 Jan 2024 · lists cover complete days");
    expect(textOf(pages)).not.toContain("Lists cover complete days:");
    // A path view holds no list.
    const path = await get("/site/example.com?range=30d&page=/a");
    expect(textOf(path)).not.toContain("Lists cover");
    // Lists that cover the whole range say nothing: a range that ended before today.
    const past = await get("/site/example.com?range=30d&end=2024-01-10&tab=pages");
    expect(textOf(past)).not.toContain("Lists cover");
  });

  test("R98 (amended by I6): no heading repeats the selected tab's label above it, but the Health tab has its own h1", async () => {
    const labels: Record<string, string> = {
      traffic: "Traffic",
      pages: "Pages",
      health: "Health",
    };
    for (const [tab, label] of Object.entries(labels)) {
      const body = await get(`/site/example.com?range=30d&tab=${tab}`);
      const headings = [...body.matchAll(/<h[23]>([\s\S]*?)<\/h[23]>/g)].map((m) =>
        textOf(m[1] ?? ""),
      );
      expect(headings.length).toBeGreaterThan(0);
      expect(headings).not.toContain(label);
    }
    const health = await get("/site/example.com?range=30d&tab=health");
    expect(health).toContain("<h1>Health</h1>");
  });
});

function count(markup: string, pattern: RegExp): number {
  return markup.match(pattern)?.length ?? 0;
}
