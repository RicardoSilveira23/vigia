import { describe, expect, test } from "bun:test";
import { bannerEntries, type Check, type RangeFigures, rateChecks, SHOWN_ENTRIES } from "./checks";

const CLEAN: RangeFigures = {
  status: { days: [{ day: "2024-01-01", requests: 1000, serverErrors: 0 }] },
  blocked: { requests: 1000, blocked: 0 },
  speed: { median: 2 },
  cache: { requests: 1000, cached: 800 },
  collection: { missing: 0, first: null },
};

function rate(over: Partial<RangeFigures>, id: Check["id"]): Check {
  const found = rateChecks({ ...CLEAN, ...over }).find((c) => c.id === id);
  if (found === undefined) throw new Error("check missing");
  return found;
}

/** Ten days of 1000 requests, with `errors` server errors on one of them and none on the rest. */
function errorDays(errors: number, onOneDay = true) {
  const days = Array.from({ length: 10 }, (_, i) => ({
    day: `2024-01-${String(i + 1).padStart(2, "0")}`,
    requests: 1000,
    serverErrors: 0,
  }));
  if (onOneDay) days[3] = { day: "2024-01-04", requests: 1000, serverErrors: errors };
  return { days };
}

describe("rating", () => {
  test("R58: each check is rated good, warning or bad at its thresholds", () => {
    // Server errors: the share of 10,000 requests, and the highest day.
    const errors: [number, "good" | "warn" | "bad"][] = [
      [29, "good"], // 0.29% of the range, 2.9% on a day
      [30, "warn"], // one day at 3.0%
      [39, "warn"], // 0.39% of the range, but 3.9% on a day
    ];
    for (const [n, rating] of errors)
      expect(rate({ status: errorDays(n) }, "errors").rating).toBe(rating);
    // The share alone: `total` errors in 10,000 requests, spread so that no day reaches 3%.
    const spread = (total: number) => ({
      days: Array.from({ length: 10 }, (_, i) => ({
        day: `2024-01-${i + 10}`,
        requests: 1000,
        serverErrors: Math.floor(total / 10) + (i < total % 10 ? 1 : 0),
      })),
    });
    expect(rate({ status: spread(39) }, "errors").rating).toBe("good"); // 0.39%
    expect(rate({ status: spread(40) }, "errors").rating).toBe("warn"); // 0.40%
    expect(rate({ status: spread(99) }, "errors").rating).toBe("warn"); // 0.99%
    expect(rate({ status: spread(100) }, "errors").rating).toBe("bad"); // 1.00%
    // Blocked requests: 5% warns, never bad.
    expect(rate({ blocked: { requests: 1000, blocked: 49 } }, "blocked").rating).toBe("good");
    expect(rate({ blocked: { requests: 1000, blocked: 50 } }, "blocked").rating).toBe("warn");
    expect(rate({ blocked: { requests: 1000, blocked: 1000 } }, "blocked").rating).toBe("warn");
    // Speed: above 2.5 s warns, above 4 s is bad.
    expect(rate({ speed: { median: 2.5 } }, "speed").rating).toBe("good");
    expect(rate({ speed: { median: 2.51 } }, "speed").rating).toBe("warn");
    expect(rate({ speed: { median: 4 } }, "speed").rating).toBe("warn");
    expect(rate({ speed: { median: 4.01 } }, "speed").rating).toBe("bad");
    // Cache: below 45% warns, never bad.
    expect(rate({ cache: { requests: 1000, cached: 450 } }, "cache").rating).toBe("good");
    expect(rate({ cache: { requests: 1000, cached: 449 } }, "cache").rating).toBe("warn");
    expect(rate({ cache: { requests: 1000, cached: 0 } }, "cache").rating).toBe("warn");
    // Collection: one missing hour warns, never bad.
    expect(rate({ collection: { missing: 0, first: null } }, "collection").rating).toBe("good");
    expect(
      rate({ collection: { missing: 1, first: "2024-01-01 04:00" } }, "collection").rating,
    ).toBe("warn");
    expect(rate({ collection: { missing: 5000, first: null } }, "collection").rating).toBe("warn");
  });

  test("R166: the checks after the first five are not found, responsiveness, layout shift and watched paths", () => {
    const base = {
      status: null,
      blocked: null,
      speed: null,
      cache: null,
      collection: { missing: 0, first: null },
    };
    const rated = (figures: object, id: string) => {
      const found = rateChecks({ ...base, ...figures }).find((c) => c.id === id);
      if (found === undefined) throw new Error(`no check ${id}`);
      return found;
    };
    expect(rateChecks(base).map((c) => c.id)).toEqual([
      "errors",
      "blocked",
      "speed",
      "cache",
      "collection",
      "notFound",
      "responsiveness",
      "visualStability",
      "watched",
    ]);
    const nf = (n: number) => rated({ notFound: { requests: 1000, notFoundCount: n } }, "notFound");
    expect([nf(19).rating, nf(20).rating, nf(49).rating, nf(50).rating]).toEqual([
      "good",
      "warn",
      "warn",
      "bad",
    ]);
    expect(rated({ notFound: { requests: 100, notFoundCount: 90 } }, "notFound").rating).toBe(
      "none",
    );
    const inp = (v: number) => rated({ inp: { median: v } }, "responsiveness").rating;
    expect([inp(200), inp(201), inp(500), inp(501)]).toEqual(["good", "warn", "warn", "bad"]);
    const cls = (v: number) => rated({ cls: { median: v } }, "visualStability").rating;
    expect([cls(0.1), cls(0.11), cls(0.25), cls(0.26)]).toEqual(["good", "warn", "warn", "bad"]);
    const watched = rated(
      {
        watched: {
          paths: [
            { pattern: "/a", requests: 1000, serverErrors: 0 },
            { pattern: "/b", requests: 1000, serverErrors: 12 },
            { pattern: "/c", requests: 50, serverErrors: 50 },
          ],
        },
      },
      "watched",
    );
    expect(watched.rating).toBe("bad");
    expect(watched.figure).toBe("1 of 2 fine");
    expect(rated({}, "watched").rating).toBe("none");
    // A path under the minimum of requests is not rated: never Good, and with none rated nothing is measured.
    const small = { pattern: "/s", requests: 150, serverErrors: 150 };
    expect(rated({ watched: { paths: [small] } }, "watched").rating).toBe("none");
    const mixed = rated(
      { watched: { paths: [small, { pattern: "/b", requests: 1000, serverErrors: 12 }] } },
      "watched",
    );
    expect(mixed.rating).toBe("bad");
    expect(mixed.figure).toBe("0 of 1 fine");
  });

  test("R58: each check carries its word, figure and sentence", () => {
    const worst = rateChecks({
      status: errorDays(61),
      blocked: { requests: 1000, blocked: 53 },
      speed: { median: 3.2 },
      cache: { requests: 1000, cached: 412 },
      collection: { missing: 26, first: "2026-11-03 04:00" },
    });
    expect(worst.slice(0, 5).map((c) => c.sentence)).toEqual([
      "Server errors are 0.6% of requests, peaking at 6.1% on 4 Jan 2024",
      "Requests stopped by security rules are high at 5.3%",
      "Pages are slow to load: 3.20 s",
      "Share served by Cloudflare is low at 41.2%",
      "No data for 26 hours, from 3 Nov 2026, 04:00 UTC",
    ]);
    expect(worst.slice(0, 5).map((c) => c.word)).toEqual([
      "Warning",
      "Warning",
      "Warning",
      "Warning",
      "Warning",
    ]);
    expect(rate({ status: errorDays(61) }, "errors").sentence).toContain("6.1% on 4 Jan 2024");
    expect(rate({ status: errorDays(30) }, "errors").sentence).toBe(
      "Server errors peaked at 3.0% on 4 Jan 2024",
    );
    expect(rate({ speed: { median: 4.5 } }, "speed").word).toBe("Bad");
    expect(rate({}, "errors").word).toBe("Good");
    expect(
      rate({ collection: { missing: 1, first: "2024-01-01 04:00" } }, "collection").sentence,
    ).toBe("No data for 1 hour, from 1 Jan 2024, 04:00 UTC");
  });

  test("R59: an unavailable dataset or fewer than 200 requests reads not measured and is not listed", () => {
    const none = (id: Check["id"], over: Partial<RangeFigures>) => rate(over, id);
    // 199 requests is under the floor, 200 is not.
    const few = { days: [{ day: "2024-01-01", requests: 199, serverErrors: 199 }] };
    expect(none("errors", { status: few }).rating).toBe("none");
    expect(
      none("errors", {
        status: { days: [{ day: "2024-01-01", requests: 200, serverErrors: 200 }] },
      }).rating,
    ).toBe("bad");
    expect(none("blocked", { blocked: { requests: 199, blocked: 199 } }).rating).toBe("none");
    expect(none("blocked", { blocked: { requests: 200, blocked: 200 } }).rating).toBe("warn");
    expect(none("cache", { cache: { requests: 199, cached: 0 } }).rating).toBe("none");
    expect(none("cache", { cache: { requests: 200, cached: 0 } }).rating).toBe("warn");
    // Unavailable on the plan, or nothing stored.
    for (const id of ["errors", "blocked", "speed", "cache"] as const) {
      for (const value of ["unavailable", null] as const) {
        const check = none(id, { [id === "errors" ? "status" : id]: value });
        expect(check.rating).toBe("none");
        expect(check.word).toBe("Not measured");
      }
    }
    expect(none("speed", { speed: "unavailable" }).sentence).toContain("plan does not provide");
    const checks = rateChecks({
      status: "unavailable",
      blocked: null,
      speed: null,
      cache: "unavailable",
      collection: { missing: 0, first: null },
    });
    expect(bannerEntries([{ site: "example.com", checks }])).toEqual([]);
  });
});

describe("listing", () => {
  test("R153: a site yields one entry, its worst check; bad outranks warning, a tie picks the first in Health order", () => {
    const warn = (over: Partial<RangeFigures>) => rateChecks({ ...CLEAN, ...over });
    // Errors warn, blocked warns: the tie goes to errors, first on Health.
    const a = warn({ blocked: { requests: 1000, blocked: 100 }, status: errorDays(30) });
    // Blocked warns, errors are bad: bad outranks warning although blocked is not first.
    const b = warn({ status: { days: [{ day: "2024-01-01", requests: 1000, serverErrors: 50 }] } });
    const c = warn({ blocked: { requests: 1000, blocked: 100 } });
    const entries = bannerEntries([
      { site: "a.example.com", checks: a },
      { site: "b.example.com", checks: b },
      { site: "c.example.com", checks: c },
      { site: "d.example.com", checks: warn({}) },
    ]);
    expect(entries.map((e) => `${e.site} ${e.check.id} ${e.state}`)).toEqual([
      "b.example.com errors bad",
      "a.example.com errors warn",
      "c.example.com blocked warn",
    ]);
  });

  test("R82: three entries show", () => {
    expect(SHOWN_ENTRIES).toBe(3);
  });
});
