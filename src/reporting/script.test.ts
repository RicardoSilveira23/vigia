import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { SCRIPT_PATH } from "./assets";
import { FILTER_ROWS, peakOf, peakOfSeries } from "./chart";
import {
  seedBreakdown,
  seedRules,
  seedStatuses,
  seedTraffic,
  seedVitals,
  seedWatched,
} from "./seed";
import { type Fixture, fixture, getTabs, request } from "./test-support";

// The fake clock starts at 2024-01-15T12:00:00Z; the default range is 30 days.
const NOW = new Date("2024-01-15T12:00:00Z");
const FROM = new Date("2023-12-17T00:00:00Z");
const TO = new Date("2024-01-14T00:00:00Z");
const SITE = "example.com";
const TABS = ["traffic", "pages", "visitors", "health"] as const;
const WATCHED = [{ site: SITE, path: "/feed.xml", label: "Feed" }];

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

function seedAll(pages = 4): void {
  seedTraffic(fx.store, { sites: [SITE], from: new Date("2023-06-01T00:00:00Z"), to: NOW });
  seedStatuses(fx.store, { site: SITE, from: FROM, to: TO });
  seedRules(fx.store, { site: SITE, from: FROM, to: TO, rules: [{ rule: "Rule A", perDay: 5 }] });
  seedVitals(fx.store, { site: SITE, from: FROM, to: TO });
  seedWatched(fx.store, { site: SITE, pattern: "/feed.xml", from: FROM, to: TO });
  seedBreakdown(fx.store, {
    site: SITE,
    breakdown: "path",
    from: FROM,
    to: TO,
    values: Array.from({ length: pages }, (_, i) => ({ value: `/p${i}`, perDay: 10 + i })),
  });
}

async function body(extra = ""): Promise<string> {
  const { body: markup } = await getTabs(
    fx.handler({ watchedPaths: WATCHED }),
    `/site/${SITE}${extra}`,
    TABS,
  );
  return markup;
}

const cards = (markup: string): string[] =>
  markup.match(/<div class="chart-card">[\s\S]*?<\/details>\n<\/div>/g) ?? [];
const count = (markup: string, pattern: RegExp): number => markup.match(pattern)?.length ?? 0;

describe("the readout, the filter and the range script", () => {
  test("R84: every chart is served with a readout line naming the peak and its table inside details", async () => {
    seedAll();
    const markup = await body();
    const found = cards(markup);
    // One card per chart: every chart that is not a sparkline.
    const charts = count(markup, /<svg (?:class="line-chart" )?role="img"/g);
    expect(charts).toBeGreaterThan(8);
    expect(found.length).toBe(charts);
    for (const card of found) {
      const line =
        /<p class="chart-readout" aria-live="polite" data-served="([^"]*)">([^<]*)<\/p>/.exec(card);
      expect(line).not.toBeNull();
      expect(line?.[2]).toBe(line?.[1] ?? "");
      expect(line?.[2]).toMatch(/^(Peak: .+|No data in this range)$/);
      expect(card.indexOf('<p class="chart-readout"')).toBeLessThan(card.indexOf("<svg"));
      expect(card).toMatch(/<details>\n<summary>Figures<\/summary>\n<div class="scroll">\n<table>/);
      expect(card).not.toMatch(/<details[^>]* open/);
    }
  });

  test("R84: the peak is the bucket with the largest figure and a stacked chart adds its segments", () => {
    const point = (label: string, value: number | null) => ({
      key: label,
      label,
      value,
      estimate: false,
      partial: false,
      pending: false,
    });
    expect(peakOf([point("a", 3), point("b", 9), point("c", 9), point("d", null)])).toBe(
      "Peak: b, 9",
    );
    expect(peakOf([point("a", null)])).toBe("No data in this range");
    expect(
      peakOfSeries([
        { points: [point("a", 5), point("b", 1)] },
        { points: [point("a", 1), point("b", 7)] },
      ]),
    ).toBe("Peak: b, 8");
    expect(peakOfSeries([{ points: [point("a", null)] }])).toBe("No data in this range");
  });

  test("R83: each chart carries the plot bounds, a guide that is not displayed and one table row per bucket for the readout", async () => {
    seedAll();
    const found = cards(await body());
    expect(found.length).toBeGreaterThan(8);
    for (const card of found) {
      expect(card).toMatch(/<svg [^>]*data-plot-left="56" data-plot-width="576"/);
      expect(card).toMatch(/<line class="guide" display="none" /);
      expect(count(card, /<tbody>[\s\S]*?<\/tbody>/g)).toBe(1);
      expect(count(card, /<tbody>\n(?:<tr>[\s\S]*?<\/tr>\n)+<\/tbody>/g)).toBe(1);
    }
    // The Traffic chart: 30 daily buckets, 30 rows; before and change are read from the row.
    const traffic = found[0] ?? "";
    expect(count(traffic, /<tr><th scope="row">\d{4}-\d{2}-\d{2}<\/th>/g)).toBe(30);
    expect(traffic).toContain('<th scope="col" data-read="before">Period before</th>');
    expect(traffic).toContain('<th scope="col" data-read="change">Change</th>');
    // A bar chart: one bar per row.
    const bytes = found.find((c) => c.includes("Bytes served, example.com")) ?? "";
    expect(count(bytes, /<rect class="(?:bar|gap|pending)/g)).toBe(
      count(bytes, /<tr><th scope="row">/g),
    );
  });

  test("R83: the reading names the drawn series in legend order and the total, and fits its readout line at 393 px and 1280 px", async () => {
    seedAll();
    // Characters a line holds at 13 px in the card: about 45 at 393 px (4 lines) and 150 at 1280 px (2 lines).
    const budget = { phone: 4 * 45, desktop: 2 * 150 };
    let stacked = 0;
    for (const card of cards(await body())) {
      const heads = [...card.matchAll(/<th scope="col"(?: data-read="([^"]*)")?>/g)].slice(1);
      const marks = heads.map((h) => h[1]);
      const rows = [
        ...card.matchAll(/<tr><th scope="row"(?: data-total="([^"]*)")?>([^<]*)<\/th>(.*?)<\/tr>/g),
      ];
      expect(rows.length).toBeGreaterThan(0);
      const marked = marks.some((m) => m !== undefined);
      if (marks.length >= 2) {
        stacked++;
        expect(marked).toBe(true);
        expect(marks.at(-1)).not.toBeUndefined();
      }
      for (const row of rows) {
        const cells = [...(row[3] ?? "").matchAll(/<td>([^<]*)<\/td>/g)].map((c) => c[1] ?? "");
        const read = cells.flatMap((cell, i) => {
          const name = marks[i];
          if (marked && name === undefined) return [];
          return [name === undefined || name === "" ? cell : `${name} ${cell}`];
        });
        const sum = row[1] === undefined ? [] : [`total ${row[1]}`];
        const reading = `${row[2]}: ${[...read, ...sum].join(", ")}`;
        if (marked && marks.length >= 2) expect(read.length).toBeLessThanOrEqual(9);
        expect(reading.length).toBeLessThanOrEqual(budget.phone);
        expect(reading.length).toBeLessThanOrEqual(budget.desktop);
      }
    }
    expect(stacked).toBeGreaterThanOrEqual(3);
  });

  test("R86: a list of more than 10 rows is marked for the filter and a shorter one is not", async () => {
    seedAll(FILTER_ROWS + 1);
    const long = await body();
    expect(count(long, /<div class="scroll" data-filter="Pages">/g)).toBe(1);
    fx.close();
    fx = fixture();
    seedAll(FILTER_ROWS);
    const short = await body();
    expect(short).not.toContain("data-filter");
  });

  test("R87: without the script the range form has its button, no field is served and the served lines and tables are in the page", async () => {
    seedAll(FILTER_ROWS + 1);
    const markup = await body();
    expect(markup).toContain('<button type="submit">Show</button>');
    expect(markup).not.toMatch(/<input[^>]*type="search"|class="filter|No row matches/);
    expect(markup).not.toMatch(/<(?:tr|button|input)[^>]* hidden/);
    expect(count(markup, /<table>/g)).toBeGreaterThan(count(markup, /class="chart-readout"/g));
  });

  test("R44: the page names one script file of this origin, and no inline script, style or handler", async () => {
    seedAll();
    const markup = await body();
    expect(count(markup, /<script/g)).toBe(TABS.length);
    for (const tag of markup.match(/<script[^>]*>/g) ?? [])
      expect(tag).toBe(`<script src="${SCRIPT_PATH}" defer></script>`.replace("</script>", ""));
    expect(markup).not.toMatch(/\sstyle=|<style|\son[a-z]+=/i);
    expect(SCRIPT_PATH).toBe("/assets/vigia.js");
    const old = fx.handler()(request("/assets/hover.js"));
    expect(old.status).toBe(404);
  });
});
