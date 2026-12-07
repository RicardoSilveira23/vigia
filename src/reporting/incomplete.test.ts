import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { HOUR_MS } from "../collection/window";
import { renderChange } from "./change-mark";
import { seedTraffic } from "./seed";
import {
  formatPoint,
  formatValue,
  formatValueHtml,
  INCOMPLETE_MARK,
  markChange,
  type Point,
} from "./series";
import { type Fixture, fixture, isoRowHeads, request, SITES } from "./test-support";
import { INCOMPLETE_NOTE } from "./traffic";

// The fake clock starts at 2024-01-15T12:00:00Z.
const NOW = new Date("2024-01-15T12:00:00Z");
const MISSING = ["2024-01-10T05:00:00Z", "2024-01-10T06:00:00Z"];
const ICON =
  /<span class="mark-incomplete" title="Incomplete: some hours or days were not collected"><svg aria-hidden="true" focusable="false" viewBox="0 0 12 12" width="12" height="12"><circle cx="6" cy="6" r="4\.5"\/><path d="M6 1\.5a4\.5 4\.5 0 0 1 0 9z"\/><\/svg><span class="visually-hidden"> \(incomplete\)<\/span><\/span>/;
const NOTE = new RegExp(
  `<p class="incomplete-note"><span class="mark-incomplete" aria-hidden="true">.*?</span> ${INCOMPLETE_NOTE} <a href="/status">Collection status</a></p>`,
);

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

function seed(missingHours: readonly string[]): void {
  seedTraffic(fx.store, {
    sites: SITES,
    from: new Date(NOW.getTime() - 200 * 24 * HOUR_MS),
    to: NOW,
    missingHours,
  });
}

async function get(path: string): Promise<string> {
  return isoRowHeads(await fx.handler()(request(path)).text());
}

const point = (extra: Partial<Point>): Point => ({
  key: "2024-01-10",
  label: "Wed 10 Jan",
  value: 11,
  estimate: false,
  partial: true,
  pending: false,
  ...extra,
});

describe("the incomplete mark in text", () => {
  test("R39: where a figure is text, the word is incomplete, never partial, and no markup enters it", () => {
    expect(formatValue(5, false, true)).toBe("5 (incomplete)");
    expect(formatValue(5, true, true)).toBe("~5 (estimate, incomplete)");
    expect(formatPoint(point({}))).toBe("11 (incomplete)");
    expect(formatPoint(point({ estimate: true }))).toBe("~11 (estimate, incomplete)");
    expect(markChange("+12%", true, true)).toBe("~+12% (estimate, incomplete)");
    for (const text of [
      formatValue(5, true, true),
      formatPoint(point({})),
      markChange("+1%", false, true),
    ]) {
      expect(text).not.toMatch(/[<>]|partial/);
    }
  });

  test("R39: in visible text the figure carries the icon and its words are hidden", () => {
    const shown = formatValueHtml(5, false, true).toString();
    expect(shown).toMatch(new RegExp(`^5${ICON.source}$`));
    expect(INCOMPLETE_MARK.toString()).toMatch(ICON);
    // The estimate stays words; only the incomplete mark is the icon.
    expect(formatValueHtml(5, true, true).toString()).toStartWith("~5 (estimate)<span");
    expect(formatValueHtml(5, true, true).toString().slice("~5 (estimate)".length)).toBe(
      INCOMPLETE_MARK.toString(),
    );
    expect(formatValueHtml(5, true, false).toString()).toBe("~5 (estimate)");
    expect(formatValueHtml(5, false, false).toString()).toBe("5");
  });

  test("R41: a change beside an incomplete figure keeps hidden words, with no second icon", () => {
    const alone = renderChange(10, { partial: true }).toString();
    expect(alone).toMatch(ICON);
    const beside = renderChange(10, { partial: true, figurePartial: true }).toString();
    expect(beside).not.toContain("mark-incomplete");
    expect(beside).toContain('<span class="visually-hidden"> (incomplete)</span>');
  });
});

describe("the page", () => {
  test("R39: the overview shows the icon, one note with the status link, and never the word partial", async () => {
    seed(MISSING);
    const body = await get("/?range=30d");
    expect(body).toMatch(ICON);
    expect(body.match(NOTE)).toHaveLength(1);
    expect(body.split(INCOMPLETE_NOTE)).toHaveLength(2);
    expect(body).not.toMatch(/\(partial|\bpartial\)/);
  });

  test("R39: a site page shows the icon and the same note once", async () => {
    seed(MISSING);
    const body = await get("/site/example.com?range=30d");
    expect(body).toMatch(ICON);
    expect(body.match(NOTE)).toHaveLength(1);
    expect(body).not.toMatch(/\(partial|\bpartial\)/);
    // The note sits under the dates line.
    expect(body.indexOf('<p class="dates">')).toBeLessThan(body.indexOf(INCOMPLETE_NOTE));
  });

  test("R39: no note and no icon where every figure is whole", async () => {
    seed([]);
    for (const path of ["/?range=30d", "/site/example.com?range=30d"]) {
      const body = await get(path);
      expect(body).not.toContain(INCOMPLETE_NOTE);
      expect(body).not.toContain('class="mark-incomplete"');
    }
  });

  test("R39: the words reach attributes and titles as text: no markup in any attribute", async () => {
    seed(MISSING);
    const body = await get("/site/example.com?range=30d");
    const values = [...body.matchAll(/ ([a-z-]+)="([^"]*)"/g)].map((m) => [m[1], m[2] ?? ""]);
    for (const [name, value] of values) {
      // The icon's own class is an attribute value of its span, not text put into one.
      if (name === "class") continue;
      expect(value).not.toMatch(/[<>]|&lt;|mark-incomplete/);
    }
    expect(values.some(([, v]) => /\(incomplete/.test(v ?? ""))).toBe(true);
    // The class names of the drawn marks keep their name; no written text says partial.
    expect(values.some(([, v]) => /\(partial|partial,|partial\)/.test(v ?? ""))).toBe(false);
  });

  test("R41: a tile whose figure and change are both incomplete shows the icon once", async () => {
    seed(MISSING);
    const body = await get("/site/example.com?range=30d");
    const tile = /<a class="measure"[^>]*>[\s\S]*?<\/a>/.exec(body)?.[0] ?? "";
    expect(tile.match(/class="mark-incomplete"/g)).toHaveLength(1);
    expect(tile.match(/ \(incomplete\)<\/span>/g)).toHaveLength(2);
  });
});

describe("the CSV file", () => {
  test("R173: the columns and values are as they were: partial, yes, no word incomplete", async () => {
    seed(MISSING);
    const response = fx.handler()(request("/site/example.com?range=30d&format=csv"));
    const text = await response.text();
    expect(text).toContain("estimate,partial,earlier_estimate,earlier_partial");
    // A flag is written 1, as before.
    expect(text).toMatch(/^Visits,visits,\d+,\d+,,1,,$/m);
    expect(text).not.toMatch(/incomplete/i);
  });
});
