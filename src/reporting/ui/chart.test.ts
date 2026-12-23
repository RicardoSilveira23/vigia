import { describe, expect, test } from "bun:test";
import type { DayFigures, Mark } from "../../store";
import { addDays, drawnRange, type RangeLength, rangeAt } from "../dates";
import { type Series, series } from "../queries/series";
import {
  barMark,
  barName,
  chart,
  chartShapes,
  defaultReading,
  type HeroOptions,
  hero,
  MIN_RUN,
  OVERHANG,
  rangeLabel,
} from "./chart";

const TODAY = "2026-12-18";

/** Day totals for every day of the year before today: visits rise and fall, one day stands out. */
function days(from: string, to: string, busiest?: string): DayFigures[] {
  const out: DayFigures[] = [];
  for (let day = from, i = 0; day <= to; day = addDays(day, 1), i += 1) {
    const visits = day === busiest ? 1711 : 900 + ((i * 37) % 300);
    out.push({ day, visits, pageViews: visits * 2 });
  }
  return out;
}

function make(length: RangeLength, back = 0, firstCounted: string | null = "2025-01-01"): Series {
  const range = drawnRange(rangeAt(length, TODAY, back), firstCounted);
  const all = days("2025-01-01", TODAY, "2026-12-08");
  return series(range, all, firstCounted, null);
}

const href = ({ length, back }: { length: RangeLength; back: number }) =>
  `/?r=${length}${back > 0 ? `&back=${back}` : ""}`;

function heroOf(length: RangeLength, back = 0, firstCounted?: string | null): string {
  const s = make(length, back, firstCounted);
  const options: HeroOptions = {
    id: "t",
    range: drawnRange(rangeAt(length, TODAY, back), s.since),
    today: TODAY,
    series: s,
    href,
  };
  return hero(options).text;
}

/** Each bar's group in the markup: its classes, its reading and what is drawn in it. */
function groups(markup: string) {
  return [
    ...markup.matchAll(/<g class="([^"]*)" data-b="([^"]*)" data-t="([^"]*)">(.*?)<\/g>/g),
  ].map((m) => ({ cls: m[1] ?? "", bold: m[2] ?? "", rest: m[3] ?? "", inner: m[4] ?? "" }));
}

describe("marked days", () => {
  const chartOf = (length: RangeLength, marks: Mark[], firstCounted?: string) => {
    const s = make(length, 0, firstCounted);
    const range = drawnRange(rangeAt(length, TODAY, 0), s.since);
    return chart({ id: "t", range, today: TODAY, series: s, marks }).text;
  };

  test("R423: a dot sits under the middle of its bar and changes nothing else of the chart", () => {
    const plain = chartOf("30d", []);
    const marked = chartOf("30d", [{ day: "2026-12-07", text: "Newsletter sent" }]);
    const bar = chartShapes(make("30d").bars, null, "30d").find((b) => b.key === "2026-12-07");
    const x = (bar?.x ?? 0) + (bar?.width ?? 0) / 2;
    expect(Number(/<circle cx="([\d.]+)%"/.exec(marked)?.[1])).toBeCloseTo(x, 2);
    expect(marked.replace(/<svg class="dots".*?<\/svg>/, "").replace(/ data-m="[^"]*"/, "")).toBe(
      plain,
    );
  });

  test("R423: a month counts its own marked days, its first and last included", () => {
    const [bar] = make("12m").bars.filter((b) => b.key === "2026-11");
    if (bar === undefined) throw new Error("no November");
    const on = (...days: string[]) =>
      barMark(
        bar,
        days.map((day) => ({ day, text: day })),
      );
    expect(on("2026-10-31", "2026-12-01")).toBeNull();
    expect(on("2026-11-01")).toBe("2026-11-01");
    expect(on("2026-11-30", "2026-11-01", "2026-12-01")).toBe("2 marked days");
  });

  test("R423: a bar that is not counted takes no dot, as it reads nothing", () => {
    const html = chartOf("7d", [{ day: "2026-12-13", text: "Before" }], "2026-12-16");
    expect(html).not.toContain("data-m");
    expect(html).not.toContain("<circle");
  });
});

describe("chart geometry", () => {
  test("R41: one bar per day on 7 and 30 days, one per month on 12 months", () => {
    expect(chartShapes(make("7d").bars, null, "7d")).toHaveLength(7);
    expect(chartShapes(make("30d").bars, null, "30d")).toHaveLength(30);
    const months = make("12m").bars;
    expect(months).toHaveLength(12);
    expect(months.map((b) => b.key).at(-1)).toBe("2026-12");
  });

  test("R41: bars stay inside the box at every range, in order, without overlapping", () => {
    for (const length of ["7d", "30d", "12m"] as const) {
      const s = make(length);
      const shapes = chartShapes(s.bars, s.busiest, length);
      let right = 0;
      for (const shape of shapes) {
        expect(shape.x).toBeGreaterThanOrEqual(right);
        expect(shape.width).toBeGreaterThan(0);
        right = shape.x + shape.width;
        expect(shape.height ?? 0).toBeGreaterThanOrEqual(0);
        expect(shape.height ?? 0).toBeLessThanOrEqual(100);
      }
      expect(right).toBeLessThanOrEqual(100.01);
      expect(right).toBeGreaterThan(99.9);
    }
  });

  test("R58: the top of the box is the busiest figure (at most 1.25 times it), the busiest bar fills it", () => {
    const s = make("30d");
    const shapes = chartShapes(s.bars, s.busiest, "30d");
    const max = Math.max(...s.bars.map((b) => b.visits ?? 0));
    const tallest = shapes.find((sh) => sh.height === 100);
    expect(tallest?.key).toBe(s.busiest ?? "");
    expect(tallest?.busiest).toBe(true);
    // The box spans 100 % for `max` visits: its top stands for max * 100 / 100, within 1.25 * max.
    for (const [i, shape] of shapes.entries()) {
      const visits = s.bars[i]?.visits ?? 0;
      expect(shape.height ?? 0).toBeCloseTo((visits / max) * 100, 0);
    }
    expect(shapes.filter((sh) => sh.busiest)).toHaveLength(1);
  });

  test("R43, I5: a bar with no counted day has no height, never 0", () => {
    // Counted for three days: 7 are drawn, the first 4 of them not counted.
    const s = make("30d", 0, addDays(TODAY, -2));
    const shapes = chartShapes(s.bars, s.busiest, "30d");
    expect(shapes.slice(0, 4).every((sh) => sh.height === null)).toBe(true);
    expect(shapes.slice(4).map((sh) => sh.height !== null)).toEqual([true, true, true]);
  });

  test("R59: only the running bar is marked so far, and none when stepped back", () => {
    const now = chartShapes(make("30d").bars, null, "30d");
    expect(now.filter((sh) => sh.soFar).map((sh) => sh.key)).toEqual([TODAY]);
    expect(chartShapes(make("30d", 1).bars, null, "30d").some((sh) => sh.soFar)).toBe(false);
  });
});

describe("chart drawing", () => {
  const range = rangeAt("30d", TODAY);

  test("R58: the busiest bar is lit and named under the chart by default", () => {
    const markup = chart({ id: "t", range, today: TODAY, series: make("30d") }).text;
    const lit = groups(markup).filter((g) => g.cls.includes("lit"));
    expect(lit).toHaveLength(1);
    expect(lit[0]?.bold).toBe("Tue 8 Dec · 1,711 visits");
    expect(markup).toContain(
      '<p class="readout" id="t-read" aria-live="polite">Busiest day <b>8 Dec · 1,711 visits</b> <span class="hint">· today so far is hatched</span></p>',
    );
  });

  test("R59: the running day is hatched and its reading says so far", () => {
    const markup = chart({ id: "t", range, today: TODAY, series: make("30d") }).text;
    const run = groups(markup).filter((g) => g.cls.includes("run"));
    expect(run).toHaveLength(1);
    expect(run[0]?.inner).toContain('fill="url(#t-hatch)"');
    expect(run[0]?.bold).toStartWith("Fri 18 Dec · ");
    expect(run[0]?.rest).toBe(" so far");
    expect(markup).toContain('<pattern id="t-hatch"');
  });

  test("R59: a running day with no hits yet is still drawn hatched, at a visible height", () => {
    const s = make("30d");
    const empty = {
      ...s,
      bars: s.bars.map((b) => (b.soFar ? { ...b, visits: 0, pageViews: 0 } : b)),
    };
    const markup = chart({ id: "t", range, today: TODAY, series: empty }).text;
    const run = groups(markup).find((g) => g.cls.includes("run"));
    expect(run?.inner).toContain('fill="url(#t-hatch)"');
    expect(run?.inner).toContain(`y="${100 - MIN_RUN}%"`);
    expect(run?.inner).toContain(`height="${MIN_RUN + OVERHANG}%"`);
    expect(run?.bold).toBe("Fri 18 Dec · 0 visits");
  });

  test("R43, I5: a day not counted draws only a dotted baseline and reads not counted; a day of 0 draws a solid line", () => {
    const s = make("30d", 0, addDays(TODAY, -2));
    const zero = {
      ...s,
      bars: s.bars.map((b, i) => (i === 5 ? { ...b, visits: 0, pageViews: 0 } : b)),
    };
    const g = groups(
      chart({ id: "t", range: rangeAt("7d", TODAY), today: TODAY, series: zero }).text,
    );
    expect(g[0]?.cls).toContain("none");
    expect(g[0]?.inner).toMatch(/^<line class="nc" [^>]*\/>$/);
    expect(g[5]?.inner).not.toContain('class="nc"');
    expect(g[0]?.bold).toBe("Sat 12 Dec · not counted");
    expect(g[5]?.inner).not.toContain("<rect");
    expect(g[5]?.inner).toContain("<line");
    expect(g[5]?.bold).toBe("Thu 17 Dec · 0 visits");
  });

  test("R480, R481: the chart carries no text, and its label names the days drawn", () => {
    const markup = heroOf("30d", 0, addDays(TODAY, -2));
    expect(groups(markup)).toHaveLength(7);
    expect(markup).not.toContain("<text");
    expect(markup).toContain('<div class="lab">12 Dec – 18 Dec</div>');
    expect(markup).toContain(
      'aria-label="Visits per day, 12 Dec – 18 Dec. Arrow keys read each day."',
    );
    expect(heroOf("12m", 0, "2026-12-01")).toContain('<div class="lab">Oct – Dec 2026</div>');
  });

  test("R58: a range without a busiest day reads nothing by default; the readout keeps its place", () => {
    const s = make("30d", 0, null);
    expect(defaultReading(s, "30d", TODAY).text).toBe("");
    expect(chart({ id: "t", range, today: TODAY, series: s }).text).toContain(
      '<p class="readout" id="t-read" aria-live="polite"></p>',
    );
    // Nothing to read: no touch, focus or keys, and the label does not promise them.
    const text = chart({ id: "t", range, today: TODAY, series: s }).text;
    expect(text).not.toContain("tabindex");
    expect(text).not.toContain("data-chart");
    expect(text).toContain('aria-label="Visits per day, 19 Nov – 18 Dec. Not counted."');
  });

  test("R41, R59: on 12 months the busiest month is named and the running month is hatched", () => {
    const year = rangeAt("12m", TODAY);
    const s = make("12m");
    const markup = chart({ id: "t", range: year, today: TODAY, series: s }).text;
    expect(markup).toContain("Busiest month <b>");
    expect(markup).toContain(">· Dec so far is hatched<");
    expect(groups(markup)[11]?.bold).toStartWith("Dec 2026 · ");
    expect(markup).toContain('class="chart months"');
  });

  test("R58: the page's chart names page views in each bar's reading", () => {
    const markup = chart({
      id: "t",
      range,
      today: TODAY,
      series: make("30d"),
      pageViews: true,
    }).text;
    expect(groups(markup)[19]?.rest).toBe(" · 3,422 page views");
  });

  test("bars are drawn in percent of the box, reaching under it so only their tops are round", () => {
    const markup = chart({ id: "t", range, today: TODAY, series: make("30d") }).text;
    const lit = groups(markup).find((g) => g.cls.includes("lit"));
    expect(lit?.inner).toContain(`y="0%"`);
    expect(lit?.inner).toContain(`height="${100 + OVERHANG}%"`);
    expect(markup).not.toContain("style=");
  });
});

describe("hero", () => {
  test("R40: today's range: later is disabled, earlier steps one whole range back", () => {
    const markup = heroOf("30d");
    expect(markup).toContain(
      '<a class="step" href="/?r=30d&amp;back=1" aria-label="Earlier range">',
    );
    expect(markup).toContain(
      '<button type="button" class="step" disabled aria-label="Later range">',
    );
    expect(markup).not.toContain("Back to today");
  });

  test.each([
    ["7d", 2969],
    ["30d", 690],
    ["12m", 54],
  ] as const)(
    "R40: %s: earlier is disabled at the furthest range, back %p + 1",
    (length, before) => {
      expect(heroOf(length, before, "1970-01-01")).toContain(
        `href="/?r=${length}&amp;back=${before + 1}" aria-label="Earlier range"`,
      );
      const last = heroOf(length, before + 1, "1970-01-01");
      expect(last).toContain(
        '<button type="button" class="step" disabled aria-label="Earlier range">',
      );
      expect(last).toContain(`href="/?r=${length}&amp;back=${before}" aria-label="Later range"`);
    },
  );

  test("R40, R40a: a range stepped back steps both ways and offers Back to today after the tabs", () => {
    const markup = heroOf("7d", 2);
    expect(markup).toContain('href="/?r=7d&amp;back=3" aria-label="Earlier range"');
    expect(markup).toContain('href="/?r=7d&amp;back=1" aria-label="Later range"');
    expect(markup).toContain(
      '<a href="/?r=12m">12 months</a><a class="now" href="/?r=7d">Back to today</a></nav>',
    );
  });

  test("R40: the length tabs mark the current length and lead to ranges ending today", () => {
    const markup = heroOf("12m", 1);
    expect(markup).toContain(
      '<nav class="tabs" aria-label="Range length"><a href="/?r=7d">7 days</a><a href="/?r=30d">30 days</a><a href="/?r=12m" aria-current="true">12 months</a>',
    );
  });

  test.each([
    ["30d", 0, "2026-11-18", true],
    ["30d", 0, "2026-11-19", false],
    ["30d", 0, "2026-12-16", false],
    ["30d", 1, "2026-11-10", false],
    ["30d", 1, "2026-10-19", true],
    ["7d", 0, "2026-12-11", true],
    ["7d", 0, "2026-12-12", false],
    ["12m", 0, "2025-12-31", true],
    ["12m", 0, "2026-01-01", false],
    ["30d", 3, "2026-12-16", false],
    ["30d", 0, null, false],
  ] as const)(
    "R482: %s, %p back, counting since %s: an earlier step is offered: %p",
    (length, back, since, offered) => {
      const off = '<button type="button" class="step" disabled aria-label="Earlier range">';
      expect(heroOf(length, back, since).includes(off)).toBe(!offered);
    },
  );

  test("I5: the total is in full; a range with no counted day shows no figure", () => {
    expect(heroOf("30d")).toMatch(/<div class="big">\d{2},\d{3}<\/div>/);
    expect(heroOf("30d", 0, null)).toContain('<div class="big" aria-label="Not counted">–</div>');
  });
});

describe("labels", () => {
  test("R40: the range reads from its first to its last day, months on 12 months", () => {
    expect(rangeLabel(rangeAt("30d", TODAY), TODAY)).toBe("19 Nov – 18 Dec");
    expect(rangeLabel(rangeAt("7d", TODAY, 51), TODAY)).toBe("20 Dec 2025 – 26 Dec 2025");
    expect(rangeLabel(rangeAt("7d", TODAY, 50), TODAY)).toBe("27 Dec 2025 – 2 Jan");
    expect(rangeLabel(rangeAt("12m", TODAY), TODAY)).toBe("Jan – Dec 2026");
    expect(rangeLabel(rangeAt("12m", "2026-06-03"), TODAY)).toBe("Jul 2025 – Jun 2026");
  });

  test("R58: a bar is named by weekday and day, or by month and year", () => {
    const [bar] = make("7d").bars;
    expect(bar && barName(bar, "7d")).toBe("Sat 12 Dec");
  });
});
