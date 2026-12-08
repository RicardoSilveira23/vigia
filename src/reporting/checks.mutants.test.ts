// Tests written to kill the mutants StrykerJS left alive in checks.ts (issue 175).
// Equivalent mutants (no observable difference), by line of checks.ts:
// - 122 EqualityOperator `>=` -> `>` in atLeast: the 1e-9 slack makes both true at the exact
//   boundary (the products differ by far less than the slack).
// - 199, 200, 201, 202, 204, 206, 207 ConditionalExpression/StringLiteral/EqualityOperator on
//   `peak === null` (and the strings of its null branch) where the mutant keeps the non-null
//   branch: rateErrors only reaches them once the range holds at least 200 requests, so some day
//   has requests above zero and `peakDay` never returns null.
// - 297, 319, 332, 354 ConditionalExpression `source === "unavailable"` -> true: only reached with
//   undefined or null, which `missing` words the same whether it is passed null or undefined.
// - 441 ConditionalExpression `c.rating === "warn"` -> true in siteStatus: that operand is only
//   reached for a good or warning check, and a good one with state good sets the same state.
// - 272 EqualityOperator `<` -> `<=` in rateCache: at exactly the threshold the 1e-9 slack makes
//   the strict and the loose comparison give the same answer.
import { describe, expect, test } from "bun:test";
import {
  type Check,
  notMeasuredReason,
  type RangeFigures,
  rateChecks,
  rateWatchedPath,
  serverErrorPeak,
  serverErrorShare,
  siteStatus,
  worstCheck,
} from "./checks";

const BASE: RangeFigures = {
  status: null,
  blocked: null,
  speed: null,
  cache: null,
  collection: { missing: 0, first: null },
};

function checkOf(over: Partial<RangeFigures>, id: Check["id"]): Check {
  const found = rateChecks({ ...BASE, ...over }).find((c) => c.id === id);
  if (found === undefined) throw new Error(`no check ${id}`);
  return found;
}

/** The parts of a check a page shows, with the markup as text. */
function shown(check: Check) {
  const { sentenceMarkup, bannerMarkup, ...rest } = check;
  return {
    ...rest,
    markup: sentenceMarkup.toString(),
    banner: bannerMarkup === undefined ? undefined : bannerMarkup.toString(),
  };
}

const day = (d: string, requests: number, serverErrors: number) => ({
  day: d,
  requests,
  serverErrors,
});
const time = (iso: string, text: string) => `<time datetime="${iso}">${text}</time>`;

describe("checks labels and gaps", () => {
  test("R58: every check has its label, in the fixed order", () => {
    expect(rateChecks(BASE).map((c) => [c.id, c.label])).toEqual([
      ["errors", "Server errors"],
      ["blocked", "Stopped by security rules"],
      ["speed", "Loading speed"],
      ["cache", "Served by Cloudflare"],
      ["collection", "Data collection"],
      ["notFound", "Pages not found"],
      ["responsiveness", "Responsiveness"],
      ["visualStability", "Layout shift"],
      ["watched", "Watched paths"],
    ]);
  });

  test("R59: every check says why it is not measured, in text and in markup", () => {
    const plan = {
      status: "unavailable",
      blocked: "unavailable",
      speed: "unavailable",
      cache: "unavailable",
      notFound: "unavailable",
      inp: "unavailable",
      cls: "unavailable",
      watched: "unavailable",
    } as const;
    const stored = rateChecks({ ...BASE, ...plan }).filter((c) => c.id !== "collection");
    expect(stored).toHaveLength(8);
    for (const c of stored) {
      expect(shown(c)).toEqual({
        id: c.id,
        label: c.label,
        rating: "none",
        word: "Not measured",
        figure: "Not measured",
        sentence: `${c.label}: not measured, the plan does not provide the data`,
        markup: `${c.label}: not measured, the plan does not provide the data`,
        banner: undefined,
      });
      expect(notMeasuredReason(c)).toBe("the plan does not provide the data");
    }
    const nothing = rateChecks({ ...BASE, notFound: null, inp: null, cls: null, watched: null });
    for (const c of nothing.filter((x) => x.id !== "collection")) {
      expect(c.sentence).toBe(`${c.label}: not measured, no data stored`);
      expect(c.sentenceMarkup.toString()).toBe(`${c.label}: not measured, no data stored`);
      expect(notMeasuredReason(c)).toBe("no data stored");
    }
    // Not given at all reads the same as not stored.
    expect(rateChecks(BASE)[5]?.sentence).toBe("Pages not found: not measured, no data stored");
  });

  test("R59: a figure under the request floor reads fewer than 200 requests", () => {
    const few = rateChecks({
      ...BASE,
      status: { days: [day("2024-01-03", 199, 1)] },
      blocked: { requests: 199, blocked: 1 },
      cache: { requests: 199, cached: 1 },
      notFound: { requests: 199, notFoundCount: 1 },
      watched: { paths: [{ pattern: "/a", requests: 199, serverErrors: 0 }] },
    });
    for (const id of ["errors", "blocked", "cache", "notFound", "watched"]) {
      const c = few.find((x) => x.id === id) as Check;
      expect(c.rating).toBe("none");
      expect(c.sentence).toBe(`${c.label}: not measured, fewer than 200 requests`);
      expect(c.sentenceMarkup.toString()).toBe(c.sentence);
      expect(notMeasuredReason(c)).toBe("fewer than 200 requests");
    }
  });

  test("R59: exactly 200 requests are rated", () => {
    const at = rateChecks({
      ...BASE,
      status: { days: [day("2024-01-03", 200, 0)] },
      blocked: { requests: 200, blocked: 0 },
      cache: { requests: 200, cached: 200 },
      speed: { median: 1 },
      notFound: { requests: 200, notFoundCount: 0 },
      inp: { median: 100 },
      cls: { median: 0.05 },
      watched: { paths: [{ pattern: "/a", requests: 200, serverErrors: 0 }] },
    });
    expect(at.filter((c) => c.rating === "none")).toEqual([]);
    expect(rateWatchedPath(199, 199)).toBeNull();
    expect(rateWatchedPath(200, 0)).toBe("good");
  });

  test("R58: only the collection check carries a banner markup", () => {
    const others = rateChecks({ ...BASE, collection: { missing: 2, first: null } }).filter(
      (c) => c.id !== "collection",
    );
    for (const c of others) expect("bannerMarkup" in c).toBe(false);
  });

  test("R59: a reason is only read from a check that has no rating", () => {
    const rated = checkOf({ speed: { median: 1 } }, "speed");
    expect(notMeasuredReason(rated)).toBe("");
    const none = checkOf({}, "speed");
    expect(notMeasuredReason(none)).toBe("no data stored");
    // A sentence that does not start with its label's prefix gives nothing.
    expect(notMeasuredReason({ ...none, sentence: "something else" })).toBe("");
    expect(notMeasuredReason({ ...none, sentence: `x ${none.label}: not measured, why` })).toBe("");
    // A rated check whose sentence has the prefix still gives nothing.
    expect(notMeasuredReason({ ...rated, sentence: `${rated.label}: not measured, why` })).toBe("");
  });
});

describe("server errors", () => {
  test("R58: a bad share names its peak day in text, figure and markup", () => {
    const c = checkOf(
      { status: { days: [day("2024-01-03", 1000, 5), day("2024-01-04", 1000, 70)] } },
      "errors",
    );
    expect(shown(c)).toEqual({
      id: "errors",
      label: "Server errors",
      rating: "bad",
      word: "Bad",
      figure: "3.8% of requests, peak 7.0% on 4 Jan 2024",
      sentence: "Server errors are 3.8% of requests, peaking at 7.0% on 4 Jan 2024",
      markup: `Server errors are 3.8% of requests, peaking at 7.0% on ${time("2024-01-04", "4 Jan 2024")}`,
      banner: undefined,
    });
  });

  test("R58: a warning share names its peak day in text and markup", () => {
    // 0.5% of the range, the peak day 2.0%: the share warns, the day alone would not.
    const c = checkOf(
      {
        status: {
          days: [
            day("2024-01-03", 1000, 0),
            day("2024-01-04", 1000, 20),
            day("2024-01-05", 3000, 0),
          ],
        },
      },
      "errors",
    );
    expect(shown(c)).toEqual({
      id: "errors",
      label: "Server errors",
      rating: "warn",
      word: "Warning",
      figure: "0.4% of requests, peak 2.0% on 4 Jan 2024",
      sentence: "Server errors are 0.4% of requests, peaking at 2.0% on 4 Jan 2024",
      markup: `Server errors are 0.4% of requests, peaking at 2.0% on ${time("2024-01-04", "4 Jan 2024")}`,
      banner: undefined,
    });
  });

  test("R58: a high day with a low share warns with the day, in text and markup", () => {
    const c = checkOf(
      {
        status: {
          days: [
            day("2024-01-03", 1000, 0),
            day("2024-01-04", 1000, 40),
            day("2024-01-05", 9000, 0),
          ],
        },
      },
      "errors",
    );
    expect(shown(c)).toEqual({
      id: "errors",
      label: "Server errors",
      rating: "warn",
      word: "Warning",
      figure: "0.4% of requests, peak 4.0% on 4 Jan 2024",
      sentence: "Server errors peaked at 4.0% on 4 Jan 2024",
      markup: `Server errors peaked at 4.0% on ${time("2024-01-04", "4 Jan 2024")}`,
      banner: undefined,
    });
  });

  test("R58: a good share reads its share only, with the markup of its text", () => {
    const c = checkOf({ status: { days: [day("2024-01-03", 1000, 1)] } }, "errors");
    expect(shown(c)).toEqual({
      id: "errors",
      label: "Server errors",
      rating: "good",
      word: "Good",
      figure: "0.1% of requests, peak 0.1% on 3 Jan 2024",
      sentence: "Server errors are 0.1% of requests",
      markup: "Server errors are 0.1% of requests",
      banner: undefined,
    });
  });

  test("R58: the peak is the highest share by cross-multiplication, the first of equals, and a day without requests never peaks", () => {
    const peakOf = (days: ReturnType<typeof day>[]) => String(serverErrorPeak({ days }));
    // 5.0% on a small day beats 4.0% on a large one, in either order.
    expect(peakOf([day("2024-01-03", 100, 5), day("2024-01-04", 1000, 40)])).toBe(
      `5.0% on ${time("2024-01-03", "3 Jan 2024")}`,
    );
    expect(peakOf([day("2024-01-04", 1000, 40), day("2024-01-03", 100, 5)])).toBe(
      `5.0% on ${time("2024-01-03", "3 Jan 2024")}`,
    );
    // 4.0% on a large day beats 3.0% on a small one.
    expect(peakOf([day("2024-01-03", 100, 3), day("2024-01-04", 1000, 40)])).toBe(
      `4.0% on ${time("2024-01-04", "4 Jan 2024")}`,
    );
    expect(peakOf([day("2024-01-04", 1000, 40), day("2024-01-03", 100, 3)])).toBe(
      `4.0% on ${time("2024-01-04", "4 Jan 2024")}`,
    );
    // Equal shares: the first stays.
    expect(peakOf([day("2024-01-03", 100, 5), day("2024-01-04", 1000, 50)])).toBe(
      `5.0% on ${time("2024-01-03", "3 Jan 2024")}`,
    );
    // A day without requests is skipped, also as the first day.
    expect(peakOf([day("2024-01-02", 0, 0), day("2024-01-03", 1000, 0)])).toBe(
      `0.0% on ${time("2024-01-03", "3 Jan 2024")}`,
    );
    const c = checkOf(
      { status: { days: [day("2024-01-02", 0, 0), day("2024-01-03", 1000, 0)] } },
      "errors",
    );
    expect(c.figure).toBe("0.0% of requests, peak 0.0% on 3 Jan 2024");
  });

  test("R58: no peak is given for no figure, an unavailable plan or no requests", () => {
    expect(serverErrorPeak(null)).toBeNull();
    expect(serverErrorPeak("unavailable")).toBeNull();
    expect(serverErrorPeak({ days: [] })).toBeNull();
    expect(serverErrorPeak({ days: [day("2024-01-03", 0, 0)] })).toBeNull();
  });

  test("R58: the share of the range is null without a figure or without requests", () => {
    expect(serverErrorShare(null)).toBeNull();
    expect(serverErrorShare("unavailable")).toBeNull();
    expect(serverErrorShare({ days: [] })).toBeNull();
    expect(serverErrorShare({ days: [day("2024-01-03", 0, 0)] })).toBeNull();
    expect(
      serverErrorShare({ days: [day("2024-01-03", 1000, 30), day("2024-01-04", 3000, 10)] }),
    ).toBe("1.0%");
    expect(serverErrorShare({ days: [day("2024-01-03", 1, 0)] })).toBe("0.0%");
  });
});

describe("the other checks, sentence by sentence", () => {
  test("R58: blocked, speed and cache say what they found", () => {
    const high = shown(checkOf({ blocked: { requests: 1000, blocked: 60 } }, "blocked"));
    expect(high.sentence).toBe("Requests stopped by security rules are high at 6.0%");
    expect(high.markup).toBe(high.sentence);
    expect(high.figure).toBe("6.0%");
    const fine = shown(checkOf({ blocked: { requests: 1000, blocked: 10 } }, "blocked"));
    expect(fine.sentence).toBe("Requests stopped by security rules are 1.0%");
    expect(fine.markup).toBe(fine.sentence);
    // Blocked is capped at the requests.
    expect(checkOf({ blocked: { requests: 1000, blocked: 5000 } }, "blocked").figure).toBe(
      "100.0%",
    );

    const slow = shown(checkOf({ speed: { median: 4.5 } }, "speed"));
    expect([slow.sentence, slow.markup, slow.figure]).toEqual([
      "Pages are slow to load: 4.50 s",
      "Pages are slow to load: 4.50 s",
      "4.50 s",
    ]);
    expect(checkOf({ speed: { median: 3 } }, "speed").sentence).toBe(
      "Pages are slow to load: 3.00 s",
    );
    const quick = shown(checkOf({ speed: { median: 1 } }, "speed"));
    expect([quick.sentence, quick.markup, quick.rating]).toEqual([
      "Pages load quickly: 1.00 s",
      "Pages load quickly: 1.00 s",
      "good",
    ]);

    const low = shown(checkOf({ cache: { requests: 1000, cached: 300 } }, "cache"));
    expect([low.sentence, low.markup, low.figure]).toEqual([
      "Share served by Cloudflare is low at 30.0%",
      "Share served by Cloudflare is low at 30.0%",
      "30.0%",
    ]);
    const good = shown(checkOf({ cache: { requests: 1000, cached: 900 } }, "cache"));
    expect([good.sentence, good.markup, good.rating]).toEqual([
      "Share served by Cloudflare is 90.0%",
      "Share served by Cloudflare is 90.0%",
      "good",
    ]);
    expect(checkOf({ cache: { requests: 1000, cached: 450 } }, "cache").rating).toBe("good");
    expect(checkOf({ cache: { requests: 1000, cached: 5000 } }, "cache").figure).toBe("100.0%");
  });

  test("R58: collection words its hours, its start and its banner", () => {
    const from = shown(
      checkOf({ collection: { missing: 1, first: "2024-01-03 04:00" } }, "collection"),
    );
    expect(from).toEqual({
      id: "collection",
      label: "Data collection",
      rating: "warn",
      word: "Warning",
      figure: "1 hour",
      sentence: "No data for 1 hour, from 3 Jan 2024, 04:00 UTC",
      markup: `No data for 1 hour, from ${time("2024-01-03T04:00Z", "3 Jan 2024, 04:00 UTC")}`,
      banner: `no data for 1 hour, from ${time("2024-01-03T04:00Z", "3 Jan 2024, 04:00 UTC")}`,
    });
    const without = shown(checkOf({ collection: { missing: 1500, first: null } }, "collection"));
    expect(without.figure).toBe("1,500 hours");
    expect(without.sentence).toBe("No data for 1,500 hours");
    expect(without.markup).toBe("No data for 1,500 hours");
    expect(without.banner).toBe("no data for 1,500 hours");
    const ok = shown(checkOf({}, "collection"));
    expect(ok).toEqual({
      id: "collection",
      label: "Data collection",
      rating: "good",
      word: "Good",
      figure: "none missing",
      sentence: "No collected hour is missing",
      markup: "No collected hour is missing",
      banner: undefined,
    });
  });

  test("R166: not found, responsiveness and layout shift say what they found", () => {
    const nf = (n: number) =>
      shown(checkOf({ notFound: { requests: 1000, notFoundCount: n } }, "notFound"));
    expect([nf(60).sentence, nf(60).markup, nf(60).figure, nf(60).rating]).toEqual([
      "Requests for pages that do not exist are high at 6.0%",
      "Requests for pages that do not exist are high at 6.0%",
      "6.0%",
      "bad",
    ]);
    expect([nf(30).sentence, nf(30).markup, nf(30).rating]).toEqual([
      "Requests for pages that do not exist are 3.0%",
      "Requests for pages that do not exist are 3.0%",
      "warn",
    ]);
    expect([nf(10).sentence, nf(10).markup, nf(10).rating]).toEqual([
      "Requests for pages that do not exist are 1.0%",
      "Requests for pages that do not exist are 1.0%",
      "good",
    ]);
    expect(nf(5000).figure).toBe("100.0%");
    expect(checkOf({ notFound: { requests: 200, notFoundCount: 0 } }, "notFound").rating).toBe(
      "good",
    );

    const inp = (v: number) => shown(checkOf({ inp: { median: v } }, "responsiveness"));
    expect([inp(600.4).sentence, inp(600.4).markup, inp(600.4).figure]).toEqual([
      "Pages are slow to react: 600 ms",
      "Pages are slow to react: 600 ms",
      "600 ms",
    ]);
    expect(inp(300).sentence).toBe("Pages are slow to react: 300 ms");
    expect([inp(100).sentence, inp(100).markup]).toEqual([
      "Pages react quickly: 100 ms",
      "Pages react quickly: 100 ms",
    ]);

    const cls = (v: number) => shown(checkOf({ cls: { median: v } }, "visualStability"));
    expect([cls(0.3).sentence, cls(0.3).markup, cls(0.3).figure]).toEqual([
      "Pages jump around while loading: 0.30",
      "Pages jump around while loading: 0.30",
      "0.30",
    ]);
    expect(cls(0.15).sentence).toBe("Pages jump around while loading: 0.15");
    expect([cls(0.05).sentence, cls(0.05).markup]).toEqual([
      "Pages hold still while loading: 0.05",
      "Pages hold still while loading: 0.05",
    ]);
  });

  test("R166: watched paths name the worst path, a bad one before a warning one", () => {
    const watched = (paths: { pattern: string; requests: number; serverErrors: number }[]) =>
      shown(checkOf({ watched: { paths } }, "watched"));
    expect(watched([])).toMatchObject({
      rating: "none",
      sentence: "Watched paths: not measured, no data stored",
    });
    const fine = watched([{ pattern: "/a", requests: 1000, serverErrors: 0 }]);
    expect(fine).toMatchObject({
      rating: "good",
      figure: "1 of 1 fine",
      sentence: "Every watched path answered without many server errors",
      markup: "Every watched path answered without many server errors",
    });
    const warn = watched([
      { pattern: "/a", requests: 1000, serverErrors: 0 },
      { pattern: "/w", requests: 1000, serverErrors: 5 },
    ]);
    expect(warn).toMatchObject({
      rating: "warn",
      figure: "1 of 2 fine",
      sentence: "A watched path answered with server errors: /w",
      markup: "A watched path answered with server errors: /w",
    });
    const bad = watched([
      { pattern: "/w", requests: 1000, serverErrors: 5 },
      { pattern: "/b", requests: 1000, serverErrors: 10 },
    ]);
    expect(bad).toMatchObject({
      rating: "bad",
      figure: "0 of 2 fine",
      sentence: "A watched path answered with server errors: /b",
    });
    expect(rateWatchedPath(1000, 5)).toBe("warn");
    expect(rateWatchedPath(1000, 3)).toBe("good");
    expect(rateWatchedPath(1000, 10)).toBe("bad");
    // With only a small path the figure is not rated, and the words say so.
    const small = watched([{ pattern: "/s", requests: 10, serverErrors: 10 }]);
    expect(small.sentence).toBe("Watched paths: not measured, fewer than 200 requests");
    // Thousands are grouped in the figure.
    const many = watched(
      Array.from({ length: 1200 }, (_, i) => ({
        pattern: `/p${i}`,
        requests: 1000,
        serverErrors: 0,
      })),
    );
    expect(many.figure).toBe("1,200 of 1,200 fine");
  });
});

describe("site status", () => {
  const c = (rating: Check["rating"], id: Check["id"] = "errors"): Check => ({
    id,
    label: id,
    rating,
    word: rating,
    figure: "",
    sentence: "",
    sentenceMarkup: rateChecks(BASE)[0]?.sentenceMarkup as Check["sentenceMarkup"],
  });

  test("R60: a site reads N to check, All clear or Not measured, with the worst state", () => {
    expect(siteStatus([c("good"), c("warn"), c("bad")])).toEqual({
      state: "bad",
      toCheck: 2,
      text: "2 to check",
    });
    expect(siteStatus([c("good"), c("warn")])).toEqual({
      state: "warn",
      toCheck: 1,
      text: "1 to check",
    });
    expect(siteStatus([c("warn"), c("good")])).toEqual({
      state: "warn",
      toCheck: 1,
      text: "1 to check",
    });
    expect(siteStatus([c("none"), c("bad"), c("good")])).toEqual({
      state: "bad",
      toCheck: 1,
      text: "1 to check",
    });
    expect(siteStatus([c("bad"), c("warn")]).state).toBe("bad");
    expect(siteStatus([c("none"), c("good"), c("none")])).toEqual({
      state: "good",
      toCheck: 0,
      text: "All clear",
    });
    expect(siteStatus([c("none"), c("none")])).toEqual({
      state: null,
      toCheck: 0,
      text: "Not measured",
    });
    expect(siteStatus([])).toEqual({ state: null, toCheck: 0, text: "Not measured" });
    expect(siteStatus([c("none"), c("warn")]).state).toBe("warn");
    expect(siteStatus([c("good"), c("good")]).state).toBe("good");
  });

  test("R153: the worst check is the first bad one, else the first warning one", () => {
    const checks = [
      c("good", "errors"),
      c("warn", "blocked"),
      c("bad", "speed"),
      c("bad", "cache"),
    ];
    expect(worstCheck(checks)?.check.id).toBe("speed");
    expect(worstCheck(checks)?.state).toBe("bad");
    expect(worstCheck([c("none"), c("warn", "cache")])?.state).toBe("warn");
    expect(worstCheck([c("good"), c("none")])).toBeNull();
  });
});
