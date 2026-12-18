import { describe, expect, test } from "bun:test";
import { type BandBar, type BandInput, isoOf, renderBand, tickIndices } from "./band";
import { html } from "./escape";

const bar = (day: number, value: number | null, usual: number | null = 100): BandBar => ({
  key: `2026-12-${String(day).padStart(2, "0")}`,
  date: `Day ${day}`,
  tick: `${day} Dec`,
  value,
  figure: value === null ? "no data" : String(value),
  usual,
  change: value === null || usual === null ? null : Math.round(((value - usual) / usual) * 100),
  against: "on a usual day",
});

const input = (over: Partial<BandInput> = {}): BandInput => ({
  id: "t",
  measures: [
    { label: "Visits", href: "/site/example.com", current: true },
    { label: "Page views", href: "/site/example.com?measure=pageViews", current: false },
  ],
  figure: "450",
  line: html`<span>on the 3 days before</span>`,
  // 100, 150 and 200 visits on three whole days; the usual day is 100.
  bars: [bar(1, 100), bar(2, 150), bar(3, 200)],
  today: { ...bar(4, 50), date: "Today so far", tick: "Today", change: -20 },
  usual: { value: 100, noun: "day" },
  peak: { index: 2, text: "2.0× /launch" },
  title: "Visits per day for example.com",
  period: "Day",
  measure: "Visits",
  ...over,
});

const draw = (over: Partial<BandInput> = {}) => {
  const { band, table } = renderBand(input(over));
  return { band: band.toString(), table: table.toString() };
};

describe("the band", () => {
  test("R335: the unfinished day is drawn apart after the whole days, and the total shown is the one handed in", () => {
    const { band } = draw();
    const cols = band.match(/<span class="hz-c[^"]*" data-i="\d+"/g) ?? [];
    expect(cols).toHaveLength(4);
    expect(cols[3]).toContain('class="hz-c t"');
    expect(cols.slice(0, 3).every((c) => !c.includes(" t"))).toBe(true);
    // The figure is the whole days' total (100 + 150 + 200), not including today's 50.
    expect(band).toContain('<p class="hf">450</p>');
    expect(band).toContain('<span class="on"><time datetime="2026-12-04">Today</time></span>');
  });

  test("R344: the bars stand on the band's foot, scaled to the tallest of the bars and the usual", () => {
    const { band } = draw();
    // The tallest bar (200) fills the plot; 100 is half of it, and so is the usual line.
    expect(band).toContain('<rect x="0" y="0%" width="100%" height="100%"');
    expect(band).toContain('<rect x="0" y="50%" width="100%" height="50%"');
    expect(band).toContain('y1="50%" y2="50%"');
  });

  test("R341: the usual line is drawn and named; without earlier figures there is neither", () => {
    expect(draw().band).toContain('<span class="dash">--</span> usual day 100');
    const none = draw({ usual: null }).band;
    expect(none).not.toContain("hz-line");
    expect(none).not.toContain("hz-usual");
  });

  test("R342: the peak's tag sits beside its bar, on the left in the right half of the chart", () => {
    const { band } = draw();
    expect(band).toMatch(
      /<text class="pk" x="0" dx="-6" y="0%" dy="12" text-anchor="end">2\.0× \/launch<\/text>/,
    );
    const left = draw({ peak: { index: 0, text: "1.0× /" } }).band;
    expect(left).toContain('<text class="pk" x="100%" dx="6"');
    expect(draw({ peak: null }).band).not.toContain('class="pk"');
  });

  test("R344, R348: the table holds a row per bar with the reading it puts in the place of the total", () => {
    const { table } = draw();
    const rows = table.match(/<tr data-i="\d+"[^>]*>/g) ?? [];
    expect(rows).toHaveLength(4);
    expect(rows[1]).toBe('<tr data-i="1" data-figure="150" data-against="on a usual day">');
    expect(table).toContain('<th scope="row"><time datetime="2026-12-02">Day 2</time></th>');
    expect(table).toContain("<caption>Visits per day for example.com</caption>");
    expect(table).toContain('id="band-figures-t"');
    expect(table).not.toContain("visually-hidden");
  });

  test("R344: a bucket with no figure is an empty column that reads no data, with no change", () => {
    const { band, table } = draw({ bars: [bar(1, 100), bar(2, null), bar(3, 200)] });
    expect(band).toContain('<span class="hz-c" data-i="1"></span>');
    expect(table).toContain('data-figure="no data" data-against=""');
    expect(table).toContain("no change");
  });

  test("R344: the measures are links, the current one marked; the line is the one handed in", () => {
    const { band } = draw();
    expect(band).toContain('<a href="/site/example.com" aria-current="true">Visits</a>');
    expect(band).toContain('<a href="/site/example.com?measure=pageViews">Page views</a>');
    expect(band).toContain(
      '<p class="hs" aria-live="polite"><span>on the 3 days before</span></p>',
    );
  });

  test("R140: an hour's datetime drops its seconds", () => {
    expect(isoOf("2026-12-17T17:00:00Z")).toBe("2026-12-17T17:00Z");
    expect(isoOf("2026-12-17")).toBe("2026-12-17");
    expect(isoOf("2026-12")).toBe("2026-12");
  });

  test("R344: the labels under the bars are spread evenly and never more than asked", () => {
    expect(tickIndices(3, 5)).toEqual([0, 1, 2]);
    expect(tickIndices(30, 3)).toEqual([5, 15, 25]);
    expect(tickIndices(30, 5)).toEqual([3, 9, 15, 21, 27]);
  });
});
