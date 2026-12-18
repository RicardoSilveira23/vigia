import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { dayIso, hourIso } from "../collection/store";
import { DAY_MS, HOUR_MS } from "../collection/window";
import { seedPreview } from "../preview-seed";
import { bannerSaid } from "./banner";
import { readState } from "./check-figures";
import { type Check, otherChecks, pickCheck, type RangeFigures, rateChecks } from "./checks";
import { hoursNotCollected } from "./incomplete-hours";
import { resolveRange, showsStateDays, stateRange } from "./range";
import { parseQuery } from "./rules";
import { type Fixture, fixture, request } from "./test-support";
import { missedHoursNote, tabHref } from "./traffic";

// The fake clock starts at 2024-01-15T12:00:00Z; 30 whole days ending yesterday are 2023-12-16 to 2024-01-14.
const NOW = new Date("2024-01-15T12:00:00Z");
const LAST_DAY = new Date("2024-01-14T00:00:00Z");
const HISTORY_DAYS = 400;
const FAULT = "example.com";
const GAPPED = "gap.example.com";

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

/**
 * A year of good days for `site`, with every hour stored but the `skip` ones. With `faultDays` the
 * last that many days answer 2% of their requests with a server error: a share that rates Warning
 * over 30 days and Good over a year, as its worst day stays under the 3% line.
 */
function seed(site: string, faultDays: number, skip: readonly string[] = []): void {
  const first = LAST_DAY.getTime() - (HISTORY_DAYS - 1) * DAY_MS;
  const hourly = [];
  for (let t = first; t < NOW.getTime(); t += HOUR_MS) {
    const hour = hourIso(new Date(t));
    if (skip.includes(hour)) continue;
    hourly.push({
      site,
      hour,
      requests: 50,
      pageViews: 10,
      visits: 5,
      bytes: 1,
      cachedRequests: 50,
    });
  }
  fx.store.writeHourly(hourly, undefined);
  const rows = [];
  const days = [];
  for (let t = first; t <= LAST_DAY.getTime(); t += DAY_MS) {
    const day = dayIso(new Date(t));
    const faulty = t > LAST_DAY.getTime() - faultDays * DAY_MS;
    const errors = faulty ? 20 : 0;
    rows.push({ site, day, other: false, value: "200", requests: 1000 - errors, sampled: false });
    if (errors > 0)
      rows.push({ site, day, other: false, value: "500", requests: errors, sampled: false });
    days.push({ site, day, total: 1000, sampled: false, complete: true });
  }
  fx.store.writeDaily("status", rows, days, undefined);
}

async function body(path: string, sites: readonly string[] = [FAULT, GAPPED]): Promise<string> {
  const response = fx.handler({ sites })(request(path));
  expect(response.status).toBe(200);
  return response.text();
}

const RANGES = ["24h", "7d", "30d", "90d", "12m", "all"] as const;
/** Every range, and every named one a step back. */
const QUERIES = RANGES.flatMap((range) => [
  `range=${range}`,
  ...(range === "all" ? [] : [`range=${range}&end=2024-01-10`]),
]);

/** The state shape of the first site row of the overview. */
const rowState = (page: string) =>
  /<a class="site-row"[\s\S]*?<svg class="state (\w+)"/.exec(page)?.[1] ?? "none";
/** The state shape on the Health link of the header's tabs. */
const headerState = (page: string) => /Health<svg class="state (\w+)"/.exec(page)?.[1] ?? "none";
/** The state of the banner on the Traffic tab. */
const bannerState = (page: string) => /<a class="banner (\w+)"/.exec(page)?.[1] ?? "none";
/** The states of the check cards on Health, in order. */
const cardStates = (page: string) =>
  [...page.matchAll(/<div id="check-\w+" class="card hl-check hl-(\w+)">/g)].map((m) => m[1]);

describe("one state over the last 30 days", () => {
  test("R349: a fault of 10 days ago gives one state on Sites, Traffic, Health and the header at every range and step", async () => {
    seed(FAULT, 10);
    for (const query of QUERIES) {
      const sites = await body(`/?${query}`, [FAULT]);
      const traffic = await body(`/site/${FAULT}?${query}`);
      const health = await body(`/site/${FAULT}?${query}&tab=health`);
      expect([query, rowState(sites)]).toEqual([query, "warn"]);
      expect([query, bannerState(traffic)]).toEqual([query, "warn"]);
      expect([query, headerState(traffic)]).toEqual([query, "warn"]);
      expect([query, headerState(health)]).toEqual([query, "warn"]);
      // Exactly one check is not Good, and it is the Warning of the fault.
      expect([query, cardStates(health).filter((s) => s !== "good" && s !== "none")]).toEqual([
        query,
        ["warn"],
      ]);
    }
  });

  test("R349: the same fault read over a year alone would be Good, so the window is what makes it Warning", () => {
    seed(FAULT, 10);
    const year = rateChecks({
      status: {
        days: Array.from({ length: 365 }, (_, i) => ({
          day: `d${i}`,
          requests: 1000,
          serverErrors: i < 10 ? 20 : 0,
        })),
      },
      blocked: null,
      speed: null,
      cache: null,
    });
    expect(year.find((c) => c.id === "errors")?.rating).toBe("good");
    const { checks } = readState(fx.reading, FAULT, NOW);
    expect(checks.find((c) => c.id === "errors")?.rating).toBe("warn");
  });

  test("R349: the days rated are the 30 whole days ending yesterday", () => {
    const range = stateRange(NOW);
    expect(range.start.toISOString()).toBe("2023-12-16T00:00:00.000Z");
    expect(range.end.toISOString()).toBe("2024-01-15T00:00:00.000Z");
    // Early and late in the day give the same days.
    expect(stateRange(new Date("2024-01-15T00:30:00Z")).start).toEqual(range.start);
    expect(stateRange(new Date("2024-01-15T23:30:00Z")).start).toEqual(range.start);
  });

  test("R351: the share and the 30 days say themselves only away from the latest 30 days", async () => {
    seed(FAULT, 10);
    const latest = await body(`/site/${FAULT}?range=30d`);
    expect(/<a class="banner[\s\S]*?<\/a>/.exec(latest)?.[0] ?? "").not.toContain("last 30 days");
    expect(/<a class="banner[\s\S]*?<\/a>/.exec(latest)?.[0] ?? "").toContain("in every");
    for (const query of ["range=7d", "range=30d&end=2024-01-10", "range=12m"]) {
      const banner = /<a class="banner[\s\S]*?<\/a>/.exec(await body(`/site/${FAULT}?${query}`));
      expect(banner?.[0]).toContain("last 30 days");
      expect(banner?.[0]).not.toContain("in every");
      const overview = await body(`/?${query}`, [FAULT]);
      expect(/<p class="sentence">[\s\S]*?<\/p>/.exec(overview)?.[0]).toContain("last 30 days");
    }
    const sentence = /<p class="sentence">[\s\S]*?<\/p>/.exec(await body("/?range=30d", [FAULT]));
    expect(sentence?.[0]).not.toContain("last 30 days");
  });
});

describe("missed hours are a note", () => {
  test("R350: a site missing 12 hours is Good everywhere and its note names 12 hours and leads to Collection status", async () => {
    const skip = Array.from({ length: 12 }, (_, i) =>
      hourIso(new Date(Date.UTC(2024, 0, 12, 6 + i))),
    );
    seed(GAPPED, 0, skip);
    for (const query of QUERIES.filter((q) => q.startsWith("range=30d") || q === "range=7d")) {
      const sites = await body(`/?${query}`, [GAPPED]);
      expect(rowState(sites)).toBe("good");
      expect(sites).not.toContain('class="banner');
      expect(sites).not.toContain("needs a look");
      const traffic = await body(`/site/${GAPPED}?${query}`);
      expect(bannerState(traffic)).toBe("none");
      expect(headerState(traffic)).toBe("none");
      const health = await body(`/site/${GAPPED}?${query}&tab=health`);
      expect(cardStates(health).filter((s) => s === "warn" || s === "bad")).toEqual([]);
    }
    const note = '<a class="missed-note" href="/status">12 hours missing</a>';
    expect(await body("/?range=30d", [GAPPED])).toContain(note);
    expect(await body(`/site/${GAPPED}?range=30d`)).toContain(note);
  });

  test("R350: the note says hours, one hour, or nothing", () => {
    expect(missedHoursNote(0)).toBeNull();
    expect(missedHoursNote(1)?.toString()).toContain(">1 hour missing<");
    expect(missedHoursNote(1500)?.toString()).toContain(">1,500 hours missing<");
    expect(missedHoursNote(12)?.toString()).toContain('href="/status"');
  });

  test("R350: the status page still names the failed runs", async () => {
    seed(GAPPED, 0);
    fx.run({
      dataset: "daily_paths",
      outcome: "failed",
      reason: "Cloudflare did not answer in time",
    });
    const page = await body("/status");
    expect(page).toContain(
      '<span class="st-name">Pages</span><span class="st-sub">Daily, the last run failed</span>',
    );
    // The failed run is not a check: the site stays Good.
    expect(rowState(await body("/", [GAPPED]))).toBe("good");
  });
});

describe("the worst check and the others", () => {
  const FIGURES: RangeFigures = {
    status: { days: [{ day: "2024-01-01", requests: 1000, serverErrors: 20 }] },
    blocked: { requests: 1000, blocked: 60 },
    speed: { median: 5 },
    cache: { requests: 1000, cached: 100 },
  };
  const checks: readonly Check[] = rateChecks(FIGURES);

  test("R352: the others that are not Good are Bad before Warning, then in the order of the checks", () => {
    const worst = pickCheck(checks, undefined);
    expect(worst?.check.id).toBe("errors");
    expect(otherChecks(checks, worst?.check ?? null).map((c) => c.id)).toEqual([
      "speed",
      "blocked",
      "cache",
    ]);
  });

  test("R352: a check= that is Good, not measured or unknown reads as the worst; a failing one takes the top", () => {
    expect(pickCheck(checks, "speed")?.check.id).toBe("speed");
    expect(pickCheck(checks, "notFound")?.check.id).toBe("errors");
    expect(pickCheck(checks, "responsiveness")?.check.id).toBe("errors");
    expect(pickCheck([], "speed")).toBeNull();
    for (const asked of ["", "nonsense", "collection", "ERRORS", "errors,speed"]) {
      const query = parseQuery(new URLSearchParams({ check: asked }));
      expect(query).toMatchObject({ ok: true, check: undefined });
    }
    expect(parseQuery(new URLSearchParams("check=speed"))).toMatchObject({
      ok: true,
      check: "speed",
    });
    expect(parseQuery(new URLSearchParams("check=speed&check=cache"))).toEqual({
      ok: false,
      parameter: "check",
    });
  });

  test("R352: a link to a check carries it to Health only", () => {
    const query = parseQuery(new URLSearchParams());
    if (!query.ok) throw new Error("query");
    expect(
      tabHref("/site/a", query, "health", query.measure, query, undefined, query.grain, "speed"),
    ).toBe("/site/a?tab=health&check=speed");
    expect(
      tabHref("/site/a", query, "pages", query.measure, query, undefined, query.grain, "speed"),
    ).toBe("/site/a?tab=pages");
  });

  test("R352: Health shows the check asked for first", async () => {
    seed(FAULT, 10);
    const first = (page: string) => /<div id="check-(\w+)" class="card hl-check/.exec(page)?.[1];
    expect(first(await body(`/site/${FAULT}?tab=health`))).toBe("errors");
    // Asking for a check that is Good, or for none that exists, leaves the worst on top.
    expect(first(await body(`/site/${FAULT}?tab=health&check=cache`))).toBe("errors");
    expect(first(await body(`/site/${FAULT}?tab=health&check=nonsense`))).toBe("errors");
  });

  test("R353: the others are counted after the worst check, and the days named when they are not the latest 30", () => {
    const worst = pickCheck(checks, undefined);
    if (worst === null) throw new Error("no worst");
    const said = (tail: { more?: number; window?: boolean }) =>
      bannerSaid(worst.check, null, true, tail).toString();
    expect(said({})).not.toContain("more");
    expect(said({ more: 3 })).toEndWith(", 3 more");
    expect(said({ more: 3, window: true })).toEndWith(", 3 more, last 30 days");
    expect(said({ more: 0, window: true })).toEndWith(", last 30 days");
  });

  test("R351: only the latest 30 days show their own state", () => {
    const q = (s: string) => {
      const parsed = parseQuery(new URLSearchParams(s));
      if (!parsed.ok) throw new Error(s);
      return parsed;
    };
    expect(showsStateDays(q(""))).toBe(true);
    expect(showsStateDays(q("range=30d"))).toBe(true);
    expect(showsStateDays(q("range=30d&end=2024-01-01"))).toBe(false);
    for (const range of ["24h", "7d", "90d", "12m", "all"]) {
      expect(showsStateDays(q(`range=${range}`))).toBe(false);
    }
  });

  test("R359: a check that is not measured is no failing check and no other", () => {
    const none = rateChecks({ status: null, blocked: null, speed: null, cache: null });
    expect(pickCheck(none, "errors")).toBeNull();
    expect(otherChecks(none, null)).toEqual([]);
  });
});

describe("the seeded preview", () => {
  const failing = (checks: readonly Check[]) =>
    checks.filter((c) => c.rating === "warn" || c.rating === "bad").map((c) => c.id);

  test("R349, R350: one site fails three checks, one a speed check, and one misses 12 hours and stays Good", () => {
    seedPreview(fx.store, NOW, 1);
    expect(failing(readState(fx.reading, "multi.example.com", NOW).checks)).toEqual([
      "speed",
      "responsiveness",
      "visualStability",
    ]);
    expect(failing(readState(fx.reading, "slow.example.com", NOW).checks)).toEqual(["speed"]);
    expect(failing(readState(fx.reading, "missed.example.com", NOW).checks)).toEqual([]);
    expect(failing(readState(fx.reading, "example.com", NOW).checks)).toEqual([]);
    const query = parseQuery(new URLSearchParams("range=30d"));
    if (!query.ok) throw new Error("query");
    const range = resolveRange(query, NOW, null);
    expect(hoursNotCollected(fx.reading, ["missed.example.com"], range, NOW).missing).toBe(12);
  });
});
