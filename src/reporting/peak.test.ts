import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DAY_MS, HOUR_MS } from "../collection/window";
import { findPeak, type PeakWords, pickPage, pickReferrer, renderPeakLine, usualOf } from "./peak";
import { readPeakDetail } from "./peak-read";
import { resolveRange } from "./range";
import { parseQuery } from "./rules";
import type { Point } from "./series";
import { type Fixture, fixture, request } from "./test-support";

const point = (day: number, value: number | null, extra: Partial<Point> = {}): Point => ({
  key: `2024-01-${String(day).padStart(2, "0")}`,
  label: `Day ${day}`,
  value,
  estimate: false,
  partial: false,
  pending: false,
  ...extra,
});
const series = (values: (number | null)[]) => values.map((v, i) => point(i + 1, v));

describe("the peak", () => {
  test("R271: the largest bucket is a peak at 3 times the median bucket or more, and the tag is the whole multiple", () => {
    // Median 10; the largest is 30: exactly 3 times.
    expect(findPeak(series([10, 10, 10, 30, 10]), 99)).toEqual({
      index: 3,
      value: 30,
      median: 10,
      usual: 10,
      multiple: 3,
    });
    // 5.6 times reads 6.
    expect(findPeak(series([10, 10, 10, 56, 10]), 99)?.multiple).toBe(6);
    // Just under 3 times: nothing is added, even though it would round to 3.
    expect(findPeak(series([10, 10, 10, 29, 10]), 99)).toBeNull();
    expect(findPeak(series([100, 100, 100, 259, 100]), 99)).toBeNull();
  });

  test("R271: the median is of the buckets with a figure that are over; a gap, a pending bucket and the open one do not count", () => {
    const points = [
      point(1, 10),
      point(2, null),
      point(3, 12),
      point(4, 10),
      point(5, 40),
      point(6, 1000, { pending: true }),
      point(7, 5),
    ];
    // Open bucket is index 6: left out. Median of 10, 12, 10, 40 is 11.
    expect(findPeak(points, 6)).toEqual({
      index: 4,
      value: 40,
      median: 11,
      usual: 11,
      multiple: 4,
    });
    // With bucket 7 counted the median of 10, 12, 10, 40, 5 is 10.
    expect(findPeak(points, 99)?.median).toBe(10);
    // An even count: the mean of the two middle figures.
    expect(findPeak(series([2, 4, 6, 100]), 99)?.median).toBe(5);
  });

  test("R271: a flat range, an empty one and a range of zeros have no peak", () => {
    expect(findPeak(series([7, 7, 7, 7]), 99)).toBeNull();
    expect(findPeak(series([]), 99)).toBeNull();
    expect(findPeak(series([null, null]), 99)).toBeNull();
    // A median of 0 gives no multiple.
    expect(findPeak(series([0, 0, 0, 50]), 99)).toBeNull();
    expect(findPeak(series([0, 0, 0, 0]), 99)).toBeNull();
    // One bucket alone is its own median.
    expect(findPeak(series([9]), 99)).toBeNull();
  });

  test("R271: the first of equal largest buckets is the peak", () => {
    expect(findPeak(series([1, 1, 1, 30, 30, 1, 1]), 99)?.index).toBe(3);
  });
});

describe("the page and the referrer", () => {
  test("R271: the page that gained most is the one with the largest rise over its own median, not the most viewed", () => {
    const pages = [
      { path: "/", now: 1000, usual: 950 },
      { path: "/launch", now: 400, usual: 20 },
      { path: "/about", now: 300, usual: 10 },
    ];
    expect(pickPage(pages)?.path).toBe("/launch");
  });

  test("R271: equal rises go to the page with more views, then to the path that sorts first; no rise is no page", () => {
    expect(
      pickPage([
        { path: "/b", now: 150, usual: 100 },
        { path: "/a", now: 250, usual: 200 },
      ])?.path,
    ).toBe("/a");
    expect(
      pickPage([
        { path: "/b", now: 150, usual: 100 },
        { path: "/a", now: 150, usual: 100 },
      ])?.path,
    ).toBe("/a");
    expect(
      pickPage([
        { path: "/a", now: 5, usual: 5 },
        { path: "/b", now: 3, usual: 9 },
      ]),
    ).toBeNull();
    expect(pickPage([])).toBeNull();
  });

  test("R271: the top referrer is the one with most page views that day; none when the day has none", () => {
    expect(
      pickReferrer([
        { name: "search.example", views: 40 },
        { name: "direct", views: 90 },
        { name: "news.example", views: 90 },
      ]),
    ).toBe("direct");
    expect(pickReferrer([{ name: "direct", views: 0 }])).toBeNull();
    expect(pickReferrer([])).toBeNull();
  });

  test("R340: a page's usual is its mean on the same weekday of the other days, an unlisted day counting as 0", () => {
    // 2024-01-01 is a Monday: the 1st, 8th and 15th are Mondays.
    const days = ["2024-01-01", "2024-01-02", "2024-01-08", "2024-01-09", "2024-01-15"];
    const counts = new Map([
      ["2024-01-01", 10],
      ["2024-01-08", 30],
      ["2024-01-02", 500],
    ]);
    // The 15th: the other Mondays hold 10 and 30.
    expect(usualOf(days, counts, "2024-01-15")).toBe(20);
    // The 9th is a Tuesday with one other Tuesday: too few, so the mean of every other day.
    expect(usualOf(days, counts, "2024-01-09")).toBe((10 + 500 + 30 + 0) / 4);
    expect(usualOf(days, undefined, "2024-01-15")).toBe(0);
    expect(usualOf([], new Map(), "2024-01-15")).toBe(0);
  });
});

describe("the multiple and the page of a peak", () => {
  test("R342: the multiple is the bar over its usual, over the median bucket when it has none", () => {
    const points = series([10, 10, 10, 60, 10]);
    expect(findPeak(points, 99, [null, null, null, 20, null])).toMatchObject({
      index: 3,
      median: 10,
      usual: 20,
      multiple: 3,
    });
    // No usual, or one of 0: the median bucket stands in.
    expect(findPeak(points, 99, [null, null, null, null, null])?.multiple).toBe(6);
    expect(findPeak(points, 99, [null, null, null, 0, null])?.multiple).toBe(6);
    // The peak is still picked as R271 does: 3 times the median bucket.
    expect(findPeak(series([10, 10, 10, 29, 10]), 99, [null, null, null, 5, null])).toBeNull();
  });

  test("R342: a page is named when its own rise is at least half of the bar's rise", () => {
    const pages = [
      { path: "/small", now: 130, usual: 100 },
      { path: "/half", now: 150, usual: 100 },
    ];
    // The bar rose by 100: 50 is half, 30 is under.
    expect(pickPage(pages, 100)?.path).toBe("/half");
    expect(pickPage([pages[0] as (typeof pages)[number]], 100)).toBeNull();
    expect(pickPage([{ path: "/x", now: 151, usual: 100 }], 102)?.path).toBe("/x");
    expect(pickPage(pages)?.path).toBe("/half");
  });
});

describe("the line under the chart", () => {
  const peak = { index: 1, value: 3584, median: 635, usual: 635, multiple: 6 };
  const words: PeakWords = {
    point: point(2, 3584, { key: "2024-01-02", label: "Tue 2 Jan" }),
    peak,
    noun: "visits",
    unit: "day",
    page: { path: "/", now: 986, usual: 196 },
    referrer: "direct",
  };

  test("R271: per day it gives the figure, the median, the page with its figure and median, and the referrer", () => {
    const text = renderPeakLine(words)
      .toString()
      .replace(/<[^>]*>/g, "");
    expect(text).toBe(
      "Tue 2 Jan: 3,584 visits against a usual 635. Most of the rise went to / (986 page views, usually 196), and came from direct.",
    );
  });

  test("R271: per hour the referrer is omitted and the page figures say they are the day's", () => {
    const text = renderPeakLine({ ...words, unit: "hour", referrer: null })
      .toString()
      .replace(/<[^>]*>/g, "");
    expect(text).toBe(
      "Tue 2 Jan: 3,584 visits against a usual 635. Most of the rise went to / (986 page views that day, usually 196 a day).",
    );
  });

  test("R271: with no page the line still gives the figures, and the referrer alone follows them", () => {
    const plain = (w: PeakWords) =>
      renderPeakLine(w)
        .toString()
        .replace(/<[^>]*>/g, "");
    expect(plain({ ...words, page: null, referrer: null })).toBe(
      "Tue 2 Jan: 3,584 visits against a usual 635.",
    );
    expect(plain({ ...words, page: null })).toBe(
      "Tue 2 Jan: 3,584 visits against a usual 635. It came from direct.",
    );
  });

  test("R271: a page path or referrer written by a visitor is escaped", () => {
    const html = renderPeakLine({
      ...words,
      page: { path: "/<script>", now: 2, usual: 1 },
      referrer: "<b>x</b>",
    }).toString();
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>x");
  });
});

// The fake clock starts at 2024-01-15T12:00:00Z; the default range is the 30 days to it.
const NOW = new Date("2024-01-15T12:00:00Z");
const SPIKE = "2024-01-05";
const SITE = "example.com";
let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

/** Ten visits an hour, sixty on the spike day; and the pages and referrers of each day. */
function seedSpike(launch = 1700) {
  const rows = [];
  for (let t = Date.parse("2023-12-01T00:00:00Z"); t < NOW.getTime(); t += HOUR_MS) {
    const hour = `${new Date(t).toISOString().slice(0, 13)}:00:00Z`;
    const big = hour.startsWith(SPIKE);
    const visits = big ? 60 : 10;
    rows.push({
      site: SITE,
      hour,
      visits,
      pageViews: visits * 2,
      requests: visits * 3,
      bytes: 1,
      cachedRequests: 0,
    });
  }
  fx.store.writeHourly(rows, undefined);
  const days: string[] = [];
  for (
    let t = Date.parse("2023-12-01T00:00:00Z");
    t < Date.parse("2024-01-14T00:00:00Z");
    t += DAY_MS
  ) {
    days.push(new Date(t).toISOString().slice(0, 10));
  }
  const write = (breakdown: string, values: (day: string) => [string, number][]) => {
    const list = days.flatMap((day) =>
      values(day).map(([value, requests]) => ({
        site: SITE,
        day,
        other: false,
        value,
        requests,
        sampled: false,
      })),
    );
    fx.store.writeDaily(
      breakdown,
      list,
      days.map((day) => ({ site: SITE, day, total: 1, sampled: false, complete: true })),
      undefined,
    );
  };
  const spike = (day: string) => day === SPIKE;
  write("browser_path", (day) => [
    ["/", spike(day) ? 700 : 400],
    ["/launch", spike(day) ? launch : 20],
    ["/about", 60],
  ]);
  write("browser_referrer", (day) => [
    ["", 100],
    ["search.example", spike(day) ? 600 : 50],
  ]);
}

function text(markup: string): string {
  return markup.replace(/<[^>]*>/g, "");
}

describe("the Traffic page", () => {
  test("R271: a spike is tagged with its multiple and the line under the chart names the page and the referrer", async () => {
    seedSpike();
    const body = await fx
      .handler()(request(`/site/${SITE}`))
      .text();
    expect(body).toContain('<div class="peak-tag"><span>6× a usual day</span></div>');
    const line = /<p class="peak-line">[\s\S]*?<\/p>/.exec(body)?.[0] ?? "";
    expect(text(line)).toBe(
      "Fri 5 Jan 2024: 1,440 visits against a usual 240. Most of the rise went to /launch (1,700 page views, usually 20), and came from search.example.",
    );
  });

  test("R271: the figures of the line are the ones of the CSV file", async () => {
    seedSpike();
    const csv = await fx
      .handler()(request(`/site/${SITE}?format=csv`))
      .text();
    const blocks = csv.split("\r\n\r\n");
    const peak = blocks.find((b) => b.startsWith("Peak day\r\n")) ?? "";
    const [, header, row] = peak.split("\r\n");
    expect(header).toBe("bucket,visits,usual,multiple,page,page_views,page_usual,referrer");
    expect(row).toBe("2024-01-05,1440,240,6,/launch,1700,20,search.example");
    const day = blocks.find((b) => b.startsWith("Visits per day\r\n")) ?? "";
    expect(day).toContain("\r\n2024-01-05,1440,");
  });

  test("R342: a page is named by its rise against the day's rise in page views, not the chart's measure", () => {
    // The spike day: 2,880 page views against a usual 480, so a rise of 2,400 and a half of 1,200.
    // The chart shows visits, which rose by 1,200 (half: 600): a page that rose by 980 passes
    // against visits and not against page views.
    const detail = (launch: number) => {
      seedSpike(launch);
      const query = parseQuery(new URLSearchParams("range=30d"), NOW);
      if (!query.ok) throw new Error("bad query");
      return readPeakDetail(fx.reading, SITE, resolveRange(query, NOW, null), NOW, SPIKE);
    };
    expect(detail(1000).page).toBeNull();
    fx.close();
    fx = fixture();
    expect(detail(1700).page?.path).toBe("/launch");
  });

  test("R342: per hour the referrer and the page are omitted", async () => {
    seedSpike();
    const body = await fx
      .handler()(request(`/site/${SITE}?range=7d&end=2024-01-06&grain=hour`))
      .text();
    const line = /<p class="peak-line">[\s\S]*?<\/p>/.exec(body)?.[0] ?? "";
    expect(line).not.toBe("");
    expect(text(line)).not.toContain("came from");
    expect(text(line)).not.toContain("/launch");
  });

  test("R271: a flat range has no tag and no line", async () => {
    const rows = [];
    for (let t = Date.parse("2023-12-01T00:00:00Z"); t < NOW.getTime(); t += HOUR_MS) {
      const hour = `${new Date(t).toISOString().slice(0, 13)}:00:00Z`;
      rows.push({
        site: SITE,
        hour,
        visits: 10,
        pageViews: 20,
        requests: 30,
        bytes: 1,
        cachedRequests: 0,
      });
    }
    fx.store.writeHourly(rows, undefined);
    const body = await fx
      .handler()(request(`/site/${SITE}`))
      .text();
    expect(body).not.toContain("peak-tag");
    expect(body).not.toContain("peak-line");
    const csv = await fx
      .handler()(request(`/site/${SITE}?format=csv`))
      .text();
    expect(csv).not.toContain("Peak ");
  });

  test("R270: the page has no loading speed or not-found tile, and the CSV file still holds both", async () => {
    seedSpike();
    const body = await fx
      .handler()(request(`/site/${SITE}`))
      .text();
    expect(body).not.toContain("Loading speed");
    expect(body).not.toContain("Pages not found");
    const csv = await fx
      .handler()(request(`/site/${SITE}?format=csv`))
      .text();
    expect(csv).toContain("Loading speed,");
    expect(csv).toContain("Pages not found,");
  });
});
