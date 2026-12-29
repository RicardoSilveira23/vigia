import { describe, expect, test } from "bun:test";
import type { DayFigures, Mark } from "../../store";
import { addDays, type RangeLength, rangeAt } from "../dates";
import { type BarVisits, type Series, series } from "../queries/series";
import {
  barReadings,
  chartShapes,
  columnHeights,
  type GraphOptions,
  graph,
  type HeroOptions,
  hero,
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
  const range = rangeAt(length, TODAY, back);
  const all = days("2025-01-01", TODAY, "2026-12-08");
  return series(range, all, firstCounted, null);
}

const href = ({ length, back }: { length: RangeLength; back: number }) =>
  `/?r=${length}${back > 0 ? `&back=${back}` : ""}`;

function heroOf(length: RangeLength, back = 0, firstCounted?: string | null): string {
  const s = make(length, back, firstCounted);
  const options: HeroOptions = {
    range: rangeAt(length, TODAY, back),
    today: TODAY,
    series: s,
    href,
  };
  return hero(options).text;
}

/** A graph of the figures given, a day or month each; today is the last one. */
function graphOf(length: RangeLength, visits: BarVisits, more: Partial<GraphOptions> = {}) {
  const range = rangeAt(length, TODAY, 0);
  const s: Series = {
    ...make(length),
    bars: make(length).bars.map((bar, i) => ({ ...bar, visits: visits[i] ?? null })),
  };
  return graph({ range, today: TODAY, series: s, ...more }).text;
}

/** Each column in the markup: its classes, what is read of it and the heights of its parts. */
function columns(markup: string) {
  return [
    ...markup.matchAll(/<div class="(col[^"]*)" data-day="([^"]*)"([^>]*)>(.*?)<\/div>/g),
  ].map(([, cls = "", day = "", said = "", inner = ""]) => {
    const data = (name: string) => new RegExp(` data-${name}="([^"]*)"`).exec(said)?.[1] ?? null;
    const part = (name: string) => {
      const [, height, beside] =
        new RegExp(`<svg class="${name}" height="([\\d.]+)%"(?: data-beside="([\\d.]+)%")?/>`).exec(
          inner,
        ) ?? [];
      return height === undefined
        ? null
        : [Number(height), ...(beside === undefined ? [] : [Number(beside)])];
    };
    return {
      cls: cls.split(" ").slice(1),
      day,
      read: [data("name"), data("says"), data("earlier"), data("notes")],
      bar: part("bar"),
      was: part("was"),
      note: part("note"),
      words: /<bdi>([^<]*)</.exec(inner)?.[1] ?? null,
      axis: /<small>([^<]*)</.exec(inner)?.[1] ?? null,
    };
  });
}

const LENGTHS = [
  ["7d", 7],
  ["30d", 30],
  ["12m", 12],
] as const;

describe("the graph's geometry", () => {
  test.each(LENGTHS)(
    "R525: %s: %p columns whose highest reaches the top, the rest in proportion",
    (length, n) => {
      for (const top of [1, 3, 47, 1711, 250_000]) {
        const visits = Array.from({ length: n }, (_, i) => Math.round((top * (i + 1)) / n));
        const drawn = columns(graphOf(length, visits));
        expect(drawn).toHaveLength(n);
        expect(drawn.at(-1)?.bar).toEqual([100]);
        drawn.forEach(({ bar }, i) => {
          expect(bar?.[0]).toBeCloseTo(((visits[i] ?? 0) / top) * 100, 0);
        });
      }
    },
  );

  test.each(LENGTHS)(
    "R526: %s: shown beside the days before, both keep one scale and nothing passes the top",
    (length, n) => {
      for (const times of [0, 0.5, 1, 3]) {
        const visits = Array.from({ length: n }, (_, i) => 10 + ((i * 7) % 13));
        const earlier = visits.map((v) => Math.round(v * times)).reverse();
        const top = Math.max(...visits, ...earlier);
        const heights = columnHeights(visits, earlier);
        expect(heights).toHaveLength(n);
        heights.forEach(({ column, beside }, i) => {
          expect(column).toBeCloseTo(((visits[i] ?? 0) / Math.max(...visits)) * 100, 0);
          expect(beside?.column).toBeCloseTo(((visits[i] ?? 0) / top) * 100, 0);
          expect(beside?.line).toBeCloseTo(((earlier[i] ?? 0) / top) * 100, 0);
        });
        expect(
          Math.max(
            ...heights.map(({ beside }) => Math.max(beside?.column ?? 0, beside?.line ?? 0)),
          ),
        ).toBe(100);
      }
    },
  );

  test("R525, I5: a day not counted has no height, one of 0 has 0; only visits scale the graph", () => {
    expect(columnHeights([null, 0, 5], null)).toEqual([
      { column: null, beside: null },
      { column: 0, beside: null },
      { column: 100, beside: null },
    ]);
    expect(columnHeights([0, 0], [0, 0]).map(({ column, beside }) => [column, beside])).toEqual([
      [0, { column: 0, line: 0 }],
      [0, { column: 0, line: 0 }],
    ]);
  });
});

describe("the graph's markup", () => {
  test("R525, I5: not counted, a counted 0 and today are told apart and read apart", () => {
    const drawn = columns(graphOf("7d", [null, null, 0, 4, 1, 1, 0]));
    expect(drawn.map(({ cls }) => cls.join(" "))).toEqual([
      "none",
      "none",
      "zero",
      "",
      "",
      "",
      "zero now",
    ]);
    expect(drawn.map(({ read }) => read[0])).toEqual([
      "Sat 12 Dec",
      "Sun 13 Dec",
      "Mon 14 Dec",
      "Tue 15 Dec",
      "Wed 16 Dec",
      "Thu 17 Dec",
      "Today so far",
    ]);
    expect(drawn.map(({ read }) => read[1])).toEqual([
      "not counted",
      "not counted",
      "0 visits",
      "4 visits",
      "1 visit",
      "1 visit",
      "0 visits",
    ]);
  });

  test("R528, R533, R534: a reading ends with the usual, today's with the usual by now; none without one", () => {
    const usual = { bars: [null, null, 0.4, 49.6, 0, 1204, 27.2], soFar: 3 };
    const drawn = columns(graphOf("7d", [null, 3, 0, 4, 1, 1, 9], { usual }));
    expect(drawn.map(({ read }) => read[1])).toEqual([
      "not counted",
      "3 visits",
      "0 visits, usual under 1",
      "4 visits, usual 50",
      "1 visit, usual 0",
      "1 visit, usual 1,204",
      "9 visits, usual by now 27",
    ]);
  });

  test("R525: the first month of a site says it was counted in part; the running month is so far", () => {
    const range = rangeAt("12m", TODAY);
    const s = make("12m", 0, "2026-10-09");
    const said = barReadings({ range, today: TODAY, series: s }).map(({ name, says }) => [
      name,
      says,
    ]);
    expect(said[8]).toEqual(["Sep", "not counted"]);
    expect(said[9]?.[0]).toBe("Oct");
    expect(said[9]?.[1]).toMatch(/^[\d,]+ visits, counted in part$/);
    expect(said[10]?.[1]).toMatch(/^[\d,]+ visits$/);
    expect(said[11]?.[0]).toBe("This month so far");
  });

  test("R526: the days before are always in the markup, each with its date and figure; not without the option", () => {
    const earlier = [2, 4, 0, 8, 1, 1, 1];
    const visits = [1, 2, 3, 4, 4, 4, 4];
    const range = rangeAt("7d", TODAY);
    const s: Series = {
      ...make("7d"),
      bars: make("7d").bars.map((bar, i) => ({ ...bar, visits: visits[i] ?? 0 })),
      earlier,
    };
    const drawn = columns(graph({ range, today: TODAY, series: s, before: true }).text);
    expect(drawn.map(({ was }) => was)).toEqual(earlier.map((v) => [(v / 8) * 100]));
    expect(drawn.map(({ bar }) => bar)).toEqual(visits.map((v) => [v * 25, v * 12.5]));
    expect(drawn[0]?.read[2]).toBe("Sat 5 Dec: 2");
    const without = graph({ range, today: TODAY, series: s }).text;
    expect(without).not.toMatch(/class="was"|data-beside|data-earlier/);
  });

  test("R527: a note stands over its column and carries its text; a month writes the newest and reads all", () => {
    const marks: Mark[] = [
      { day: "2026-12-17", text: "Late" },
      { day: "2026-12-14", text: "Newsletter sent" },
      { day: "2026-12-11", text: "Before the week" },
    ];
    const week = columns(graphOf("7d", [1, 2, 3, 4, 4, 2, 4], { marks }));
    expect(week.map(({ note, words }) => [note, words]).filter(([note]) => note !== null)).toEqual([
      [[25], "Newsletter sent"],
      [[50], "Late"],
    ]);
    const year = columns(graphOf("12m", Array(12).fill(5), { marks }));
    expect(year[11]?.words).toBe("Late");
    expect(year[11]?.read[3]).toBe("Before the week, Newsletter sent, Late");
    expect(graphOf("7d", [1, 1, 1, 1, 1, 1, 1], { marks })).toContain('class="graph in-7d noted"');
    expect(graphOf("7d", [1, 1, 1, 1, 1, 1, 1])).toContain('class="graph in-7d"');
  });

  test("R527, I5: a month's first and last day belong to it, and a note on a day not counted stands", () => {
    const on = (...days: string[]) =>
      columns(
        graphOf("12m", [...Array(10).fill(null), 5, 5], {
          marks: days.map((day) => ({ day, text: day })),
        }),
      ).map(({ read }) => read[3]);
    expect(on("2026-10-31", "2026-11-01", "2026-11-30", "2026-12-01").slice(9)).toEqual([
      "2026-10-31",
      "2026-11-01, 2026-11-30",
      "2026-12-01",
    ]);
  });

  test("R573: the words under the columns: weekdays, three dates and today, every third month and the last", () => {
    const axis = (length: RangeLength, back = 0) =>
      columns(
        graph({ range: rangeAt(length, TODAY, back), today: TODAY, series: make(length, back) })
          .text,
      )
        .map((c) => c.axis)
        .flatMap((word, i) => (word === null ? [] : [`${i} ${word}`]))
        .join(", ");
    expect(axis("7d")).toBe("0 Sat, 1 Sun, 2 Mon, 3 Tue, 4 Wed, 5 Thu, 6 Today");
    expect(axis("7d", 1)).toBe("0 Sat, 1 Sun, 2 Mon, 3 Tue, 4 Wed, 5 Thu, 6 Fri");
    expect(axis("30d")).toBe("0 19 Nov, 9 28 Nov, 18 7 Dec, 29 Today so far");
    expect(axis("30d", 1)).toBe("0 20 Oct, 9 29 Oct, 18 7 Nov, 29 18 Nov");
    expect(axis("12m")).toBe("0 Jan, 3 Apr, 6 Jul, 9 Oct, 11 Dec");
  });

  test("R528: without script it is a picture with the range's total for a name; nothing in it is reached by keys", () => {
    const markup = heroOf("30d");
    const total = /<div class="big">([\d,]+)</.exec(markup)?.[1];
    expect(markup).toContain(`role="img" aria-label="Visits by day, ${total} visits in all"`);
    expect(markup).toContain(`data-total="${total} visits in all"`);
    expect(markup).not.toContain("tabindex");
    expect(heroOf("12m")).toContain('data-keys="Visits by month. Arrow keys read one."');
    expect(heroOf("7d", 0, null)).toContain('aria-label="Visits by day, not counted"');
  });

  test("R519, R573: a site's colour is a class; there is no style attribute and no colour in the markup", () => {
    const own = graphOf("7d", [1, 1, 1, 1, 1, 1, 1], { colour: 11 });
    expect(own).toContain('class="graph in-7d own site-12"');
    for (const markup of [own, heroOf("30d"), heroOf("12m", 1)])
      expect(markup).not.toMatch(/style=|fill=|#[0-9a-f]{3}/);
  });
});

describe("a row's small plot", () => {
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
    const s = make("7d", 0, addDays(TODAY, -2));
    const shapes = chartShapes(s.bars, s.busiest, "7d");
    expect(shapes.slice(0, 4).every((sh) => sh.height === null)).toBe(true);
    expect(shapes.slice(4).map((sh) => sh.height !== null)).toEqual([true, true, true]);
  });

  test("R59: only the running bar is marked so far, and none when stepped back", () => {
    const now = chartShapes(make("30d").bars, null, "30d");
    expect(now.filter((sh) => sh.soFar).map((sh) => sh.key)).toEqual([TODAY]);
    expect(chartShapes(make("30d", 1).bars, null, "30d").some((sh) => sh.soFar)).toBe(false);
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
});
