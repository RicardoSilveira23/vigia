import { describe, expect, test } from "bun:test";
import { type RangeLength, rangeAt } from "../dates";
import { series } from "../queries/series";
import { cardRow, comparedLine } from "./components";
import { chartScale, formatChange, formatDay, formatNumber, formatTime, longDay } from "./format";
import { escapeHtml, html, trusted } from "./html";
import { ICON_NAMES, icon, MARK } from "./icons";

describe("html", () => {
  test("R52: every value put into a template is escaped", () => {
    const name = `<script>alert("x")</script>&'`;
    expect(html`<b title="${name}">${name}</b>`.text).toBe(
      '<b title="&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#39;">&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#39;</b>',
    );
    expect(escapeHtml("a<b")).toBe("a&lt;b");
  });

  test("R52: markup made here goes in as it is, arrays are joined, empty values vanish", () => {
    const inner = html`<i>${"<"}</i>`;
    expect(html`${inner}${[inner, trusted("<br>")]}${null}${undefined}${false}`.text).toBe(
      "<i>&lt;</i><i>&lt;</i><br>",
    );
  });
});

describe("format", () => {
  test("I5: figures are whole and in full, with thousands separators", () => {
    expect(formatNumber(34053)).toBe("34,053");
    expect(formatNumber(1234567)).toBe("1,234,567");
    expect(formatNumber(0)).toBe("0");
  });

  test("R42: a change reads as a signed whole percent, none for null", () => {
    expect(formatChange(8)).toBe("+8%");
    expect(formatChange(-3)).toBe("\u22123%");
    expect(formatChange(0)).toBe("0%");
    expect(formatChange(null)).toBe("");
  });

  test("R56: times and days are read in the instance's time zone", () => {
    const at = Date.UTC(2026, 11, 8, 23, 30);
    expect(formatTime(at, "UTC")).toBe("23:30");
    expect(formatTime(at, "Europe/Lisbon")).toBe("23:30");
    expect(formatTime(at, "Asia/Tokyo")).toBe("08:30");
    expect(formatDay(at, "UTC", Date.UTC(2026, 11, 20))).toBe("8 Dec");
    expect(formatDay(at, "Asia/Tokyo", Date.UTC(2026, 11, 20))).toBe("9 Dec");
    expect(formatDay(at, "UTC", Date.UTC(2027, 0, 2))).toBe("8 Dec 2026");
  });

  test("R573: every month is written in three letters, the day without a zero before it", () => {
    const written = Array.from({ length: 12 }, (_, i) =>
      formatDay(Date.UTC(2026, i, i + 1, 12), "UTC", Date.UTC(2026, 11, 20)),
    );
    expect(written.join(", ")).toBe(
      "1 Jan, 2 Feb, 3 Mar, 4 Apr, 5 May, 6 Jun, 7 Jul, 8 Aug, 9 Sep, 10 Oct, 11 Nov, 12 Dec",
    );
  });

  test("R424: the day of a note has its month in full, and its year when it is not today's", () => {
    expect(longDay("2026-12-07", "2026-12-18")).toBe("7 December");
    expect(longDay("2025-12-07", "2026-12-18")).toBe("7 December 2025");
    expect(longDay("2026-01-01", "2026-01-01")).toBe("1 January");
  });

  test("R41: the chart scale gives heights in percent of the tallest, keeping days not counted", () => {
    expect(chartScale([5, 10, null, 0])).toEqual([50, 100, null, 0]);
    expect(chartScale([0, 0])).toEqual([0, 0]);
    expect(chartScale([1, 3])).toEqual([33.3, 100]);
  });
});

describe("components", () => {
  test("R57, R44: a card row shows name, note, figure and change, escaped, edged when it rose most", () => {
    const row = cardRow({
      href: "/sites/example.com",
      name: "<b>example.com",
      note: "Most new visits",
      value: 12480,
      change: -3,
      hot: true,
    }).text;
    expect(row).toContain('class="row hot"');
    expect(row).toContain("&lt;b&gt;example.com");
    expect(row).toContain("<small>Most new visits</small>");
    expect(row).toContain('<span class="v">12,480</span>');
    expect(row).toContain('<span class="c down">\u22123%</span>');
  });

  test("R43: a row without a figure or change leaves both empty", () => {
    const row = cardRow({ href: "/", name: "new.example.com", value: null, change: null }).text;
    expect(row).toContain('<span class="v"></span><span class="c"></span>');
    expect(row).toContain('class="row"');
  });
});

describe("the sentence over the graph", () => {
  const TODAY = "2026-12-18";
  /** The sentence for so many visits now and before; `since` is the first counted day. */
  const line = (length: RangeLength, now: number, before: number, since = "2024-01-01") => {
    const range = rangeAt(length, TODAY);
    const figures = (visits: number) => ({ visits, pageViews: visits });
    const compared =
      since > "2025-12-01" ? null : { now: figures(now), before: figures(before), earlier: [] };
    return comparedLine(series(range, [], since, compared), range, TODAY).text;
  };

  test("R510, R511: it says more, fewer or the same than the days before, coloured when it counts", () => {
    expect(line("30d", 110, 100)).toContain(
      '<b class="up">10 more</b> than <span>the 30 days before',
    );
    expect(line("7d", 80, 100)).toContain(
      '<b class="down">20 fewer</b> than <span>the 7 days before',
    );
    expect(line("12m", 101, 100)).toContain("<b>1 more</b> than <span>the year before");
    expect(line("30d", 100, 100)).toContain("<b>the same</b> as <span>the 30 days before");
  });

  test("R526, R506: its button names the days it shows, and is not there without script", () => {
    expect(line("30d", 110, 100)).toContain(
      'data-compare hidden aria-pressed="false" aria-label="Show the 30 days before on the graph, 20 Oct – 18 Nov"',
    );
    expect(line("12m", 110, 100)).toContain('<span class="dates">Jan – Dec 2025<svg');
  });

  test("R512, R526: without a change it says why, and has nothing to press", () => {
    expect(line("30d", 5, 0, "2026-11-28")).toBe('<p class="say">Counted since 28 Nov</p>');
  });
});

describe("icons", () => {
  test("R53: every icon is an inline outline on the 24-unit grid, hidden from assistive technology", () => {
    for (const name of ICON_NAMES) {
      const svg = icon(name).text;
      expect(svg).toStartWith('<svg class="i" viewBox="0 0 24 24" aria-hidden="true">');
      expect(svg).not.toMatch(/fill="#|stroke="#|style=/);
    }
  });

  test("R55: the mark carries its colours by class, from the tokens", () => {
    expect(MARK.text).toContain('class="ring"');
    expect(MARK.text.match(/class="rivet"/g)?.length).toBe(4);
    expect(MARK.text).not.toMatch(/#[0-9a-fA-F]{3,6}/);
  });
});
