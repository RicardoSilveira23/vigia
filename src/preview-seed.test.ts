import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore, type Store } from "./collection/store";
import { DAY_MS, HOUR_MS } from "./collection/window";
import type { ErrorCode } from "./errors/catalogue";
import { splitCode } from "./errors/reason";
import { ERROR_LABELS, PREVIEW_DAYS, PREVIEW_SITES, seedPreview } from "./preview-seed";
import { isUnavailable } from "./reporting/breakdowns";
import { THRESHOLDS } from "./reporting/checks";

const NOW = new Date("2026-11-22T10:30:00Z");
const dirs: string[] = [];

/** A store seeded as of `now`, read back through the store's own readers. */
function seeded(now: Date, days?: number, failed?: ErrorCode) {
  const dir = mkdtempSync(join(tmpdir(), "vigia-preview-seed-test-"));
  dirs.push(dir);
  const store: Store = openStore(dir);
  try {
    seedPreview(store, now, 1, days, failed);
    return {
      hourly: store.readHourly(),
      daily: store.readDaily(),
      zone: store.readZoneDaily(),
      watched: store.readWatchedPaths(),
      totals: store.readBrowserTotals(),
      vitals: store.readBrowserVitals(),
      rules: store.readSecurityRules(),
      runs: store.readRunLog(),
    };
  } finally {
    store.close();
  }
}

type Seeded = ReturnType<typeof seeded>;
let data: Seeded;

beforeAll(() => {
  data = seeded(NOW);
});

afterAll(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const startOfDay = (d: Date) => Math.floor(d.getTime() / DAY_MS) * DAY_MS;

/** One site's stored hours summed per whole day before today, by day. */
function perDay(seed: Seeded, site: string, now: Date, key: "visits" | "pageViews" | "requests") {
  const to = startOfDay(now);
  const days = new Map<string, number>();
  for (const row of seed.hourly) {
    if (row.site !== site || Date.parse(row.hour) >= to) continue;
    const day = row.hour.slice(0, 10);
    days.set(day, (days.get(day) ?? 0) + row[key]);
  }
  return days;
}

const sum = (values: Iterable<number>) => [...values].reduce((a, b) => a + b, 0);
const median = (values: readonly number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

describe("the preview seed", () => {
  test("R89: the preview seeds a rhythmic site with a spike and a rise, a quiet site and a three-day-old site", () => {
    // Seven clock times, so that every weekday takes a turn at being today.
    for (let i = 0; i < 7; i++) {
      const now = new Date(NOW.getTime() + i * DAY_MS);
      const seed = i === 0 ? data : seeded(now);
      const to = startOfDay(now);
      const day = (offset: number) => new Date(to - offset * DAY_MS).toISOString().slice(0, 10);

      expect(PREVIEW_SITES).toEqual([
        "example.com",
        "tool.example.com",
        "new.example.com",
        "slow.example.com",
        "multi.example.com",
        "missed.example.com",
      ]);

      // The blog: a weekly rhythm.
      const blog = perDay(seed, "example.com", now, "visits");
      expect(blog.size).toBe(PREVIEW_DAYS);
      const weekdays = [...blog].filter(([d]) => ![0, 6].includes(new Date(d).getUTCDay()));
      const weekends = [...blog].filter(([d]) => [0, 6].includes(new Date(d).getUTCDay()));
      const medianOf = (rows: [string, number][]) => median(rows.map(([, n]) => n));
      expect(medianOf(weekdays)).toBeGreaterThan(medianOf(weekends) * 1.3);
      // One day at least three times the median day.
      expect(Math.max(...blog.values())).toBeGreaterThanOrEqual(3 * median([...blog.values()]));
      // The last 30 days at least 10% above the 30 before.
      const window = (from: number, until: number) =>
        sum([...Array(from - until).keys()].map((k) => blog.get(day(from - k)) ?? 0));
      expect(window(30, 0)).toBeGreaterThanOrEqual(1.1 * window(60, 30));

      // The quiet site: fewer than 50 visits a day.
      const quiet = perDay(seed, "tool.example.com", now, "visits");
      expect(quiet.size).toBe(PREVIEW_DAYS);
      expect(Math.max(...quiet.values())).toBeLessThan(50);
      expect(Math.min(...quiet.values())).toBeGreaterThan(0);
      // One check rated bad: the median daily LCP is above the poor line.
      const lcps = seed.vitals
        .filter((v) => v.site === "tool.example.com")
        .map((v) => (v.lcpP75UsUnconfirmed ?? 0) / 1_000_000);
      expect(median(lcps)).toBeGreaterThan(THRESHOLDS.speed.badSeconds);

      // The new site: three days of data, no browser analytics.
      const fresh = seed.hourly.filter((h) => h.site === "new.example.com");
      const first = Date.parse(fresh.map((h) => h.hour).sort()[0] ?? "");
      expect(now.getTime() - first).toBeGreaterThan(3 * DAY_MS - 1);
      expect(now.getTime() - first).toBeLessThan(4 * DAY_MS);
      expect(seed.totals.some((r) => r.site === "new.example.com")).toBe(false);
      expect(seed.vitals.some((r) => r.site === "new.example.com")).toBe(false);
      const browserLists = ["browser_path", "browser_referrer", "browser_country"];
      expect(
        seed.daily.days.some(
          (d) => d.site === "new.example.com" && browserLists.includes(d.breakdown),
        ),
      ).toBe(false);
    }
  }, 30_000);

  test("R90: in the preview every breakdown day adds up to its total", () => {
    const { rows, days } = data.daily;
    const rowSums = new Map<string, number>();
    for (const r of rows) {
      const key = `${r.breakdown}|${r.site}|${r.day}`;
      rowSums.set(key, (rowSums.get(key) ?? 0) + r.requests);
    }
    // The rules and the browser totals keep their rows in tables of their own.
    for (const r of data.rules) {
      const key = `security_rule|${r.site}|${r.day}`;
      rowSums.set(key, (rowSums.get(key) ?? 0) + r.requests);
    }
    for (const t of data.totals) rowSums.set(`browser_totals|${t.site}|${t.day}`, t.pageViews);
    for (const d of days) {
      if (d.breakdown === "browser_vitals") continue;
      expect(rowSums.get(`${d.breakdown}|${d.site}|${d.day}`) ?? 0).toBe(d.total);
    }
    // And each total is the matching measure of the day.
    const hourly = (site: string, day: string, key: "pageViews" | "requests") =>
      sum(data.hourly.filter((h) => h.site === site && h.hour.startsWith(day)).map((h) => h[key]));
    const statuses = (site: string, day: string, match: (code: number) => boolean) =>
      sum(
        rows
          .filter((r) => r.breakdown === "status" && r.site === site && r.day === day)
          .filter((r) => match(Number(r.value)))
          .map((r) => r.requests),
      );
    const blocked = (site: string, day: string) =>
      sum(data.rules.filter((r) => r.site === site && r.day === day).map((r) => r.requests));
    const views = (site: string, day: string) =>
      data.totals.find((t) => t.site === site && t.day === day)?.pageViews;
    const seen = new Set<string>();
    for (const d of days) {
      seen.add(d.breakdown);
      const expected: Record<string, number | undefined> = {
        path: hourly(d.site, d.day, "pageViews"),
        country: hourly(d.site, d.day, "requests"),
        status: hourly(d.site, d.day, "requests"),
        cache: hourly(d.site, d.day, "requests"),
        user_agent: hourly(d.site, d.day, "requests"),
        device_type: hourly(d.site, d.day, "pageViews"),
        browser_family: hourly(d.site, d.day, "pageViews"),
        path_404: statuses(d.site, d.day, (c) => c === 404),
        path_5xx: statuses(d.site, d.day, (c) => c >= 500 && c < 600),
        security_path: blocked(d.site, d.day),
        security_rule: blocked(d.site, d.day),
        browser_path: views(d.site, d.day),
        browser_referrer: views(d.site, d.day),
        browser_country: views(d.site, d.day),
        browser_totals: views(d.site, d.day),
      };
      if (d.breakdown in expected) expect(d.total).toBe(expected[d.breakdown] as number);
    }
    for (const name of [
      "path",
      "country",
      "status",
      "cache",
      "user_agent",
      "device_type",
      "browser_family",
    ]) {
      expect(seen.has(name)).toBe(true);
    }
    // Error paths are the site's own labels; the sites with 120 days spread them over more than one
    // path. The new site, with three days and almost no errors, may show only some of its labels.
    for (const site of PREVIEW_SITES) {
      for (const [breakdown, labels] of [
        ["path_404", ERROR_LABELS[site].notFound],
        ["path_5xx", ERROR_LABELS[site].server],
      ] as const) {
        const seen = new Set(
          rows.filter((r) => r.site === site && r.breakdown === breakdown).map((r) => r.value),
        );
        for (const value of seen) expect(labels).toContain(value);
        if (site !== "new.example.com") {
          expect([site, breakdown, seen.size > 1]).toEqual([site, breakdown, true]);
        }
      }
    }
    // The collector stores no "other" row for the error paths, and the rows are the whole day.
    expect(rows.some((r) => r.other && r.breakdown.startsWith("path_"))).toBe(false);
    // A watched path is read from the same day's lists: its requests are at least the page views
    // of the paths it covers, and its 4xx and 5xx stay inside the day's status totals.
    const statusOf = (site: string, day: string, cls: string) =>
      sum(
        rows
          .filter((r) => r.breakdown === "status" && r.site === site && r.day === day)
          .filter((r) => r.value.startsWith(cls))
          .map((r) => r.requests),
      );
    const viewsOf = (site: string, day: string, pattern: string) =>
      sum(
        rows
          .filter((r) => r.breakdown === "path" && r.site === site && r.day === day && !r.other)
          .filter((r) =>
            pattern.endsWith("*") ? r.value.startsWith(pattern.slice(0, -1)) : r.value === pattern,
          )
          .map((r) => r.requests),
      );
    expect(data.watched.length).toBeGreaterThan(0);
    for (const w of data.watched) {
      expect(w.s2xx + w.s3xx).toBeGreaterThanOrEqual(viewsOf(w.site, w.day, w.pattern));
      expect(w.s4xx).toBeLessThanOrEqual(statusOf(w.site, w.day, "4"));
      expect(w.s5xx).toBeLessThanOrEqual(statusOf(w.site, w.day, "5"));
    }
    expect(data.watched.some((w) => w.s5xx > 0)).toBe(true);
    // A list is a curve, not a straight line: the first row is several times the tenth.
    const pages = rows
      .filter((r) => r.breakdown === "path" && r.site === "example.com" && !r.other)
      .filter((r) => r.day === days.find((d) => d.breakdown === "path")?.day);
    const counts = pages.map((r) => r.requests).sort((a, b) => b - a);
    expect(counts.length).toBeGreaterThan(10);
    expect(counts[0] ?? 0).toBeGreaterThanOrEqual(4 * (counts[9] ?? 1));
  }, 30_000);

  test("R91: the preview holds a gap of three hours and an unavailable dataset", () => {
    const hours = new Set(
      data.hourly.filter((h) => h.site === "tool.example.com").map((h) => Date.parse(h.hour)),
    );
    const stored = [...hours].sort((a, b) => a - b);
    let longest = 0;
    for (let i = 1; i < stored.length; i++) {
      longest = Math.max(longest, ((stored[i] ?? 0) - (stored[i - 1] ?? 0)) / HOUR_MS - 1);
    }
    expect(longest).toBeGreaterThanOrEqual(3);
    // The other sites have none.
    for (const site of ["example.com", "new.example.com"]) {
      const own = data.hourly.filter((h) => h.site === site).map((h) => Date.parse(h.hour));
      const sorted = own.sort((a, b) => a - b);
      for (let i = 1; i < sorted.length; i++) {
        expect((sorted[i] ?? 0) - (sorted[i - 1] ?? 0)).toBe(HOUR_MS);
      }
    }
    const unavailable = data.runs.filter(
      (r) => r.outcome === "ok" && isUnavailable(r.reason, "new.example.com"),
    );
    expect(unavailable.length).toBeGreaterThan(0);
    expect(unavailable.every((r) => r.dataset.startsWith("browser_"))).toBe(true);
  });

  test("R92: two preview seeds at one clock time are equal", () => {
    const again = seeded(NOW);
    expect(JSON.stringify(again)).toBe(JSON.stringify(data));
    // A different day gives different figures: the seed is not a constant.
    expect(JSON.stringify(seeded(new Date(NOW.getTime() + DAY_MS)).hourly)).not.toBe(
      JSON.stringify(data.hourly),
    );
  });

  test("R93: seeded labels are paths, .example hosts, ISO country codes and user-agent strings", () => {
    const values = (breakdown: string) => [
      ...new Set(
        data.daily.rows.filter((r) => r.breakdown === breakdown && !r.other).map((r) => r.value),
      ),
    ];
    for (const breakdown of ["path", "browser_path", "path_404", "path_5xx", "security_path"]) {
      expect(values(breakdown).length).toBeGreaterThan(0);
      for (const value of values(breakdown)) expect(value).toMatch(/^\/[\w./-]*$/);
    }
    expect(values("path")).toContain("/");
    expect(values("path")).toContain("/about");
    expect(values("path")).toContain("/feed.xml");
    expect(values("path").some((p) => /^\/posts\/[a-z-]+$/.test(p))).toBe(true);
    for (const host of values("browser_referrer")) {
      expect(
        host === "(none)" || host.endsWith(".example") || PREVIEW_SITES.some((s) => s === host),
      ).toBe(true);
    }
    expect(values("browser_referrer")).toContain("search.example");
    const ISO = [
      "US",
      "GB",
      "DE",
      "FR",
      "BR",
      "IN",
      "PT",
      "NL",
      "CA",
      "ES",
      "AU",
      "JP",
      "SE",
      "IT",
      "PL",
    ];
    for (const breakdown of ["country", "browser_country"]) {
      expect(values(breakdown).length).toBeGreaterThan(0);
      for (const code of values(breakdown)) expect(ISO).toContain(code);
    }
    expect(values("user_agent").length).toBeGreaterThan(0);
    for (const agent of values("user_agent")) {
      expect(agent).toMatch(
        /^(Mozilla\/5\.0 \(|curl\/|python-requests\/|Go-http-client\/|\w+\/[\d.]+ )/,
      );
      // Any host in a user agent is a placeholder.
      for (const match of agent.matchAll(/https?:\/\/([^/\s;)]+)/g)) {
        expect(match[1]).toEndWith(".example");
      }
    }
    // Rule descriptions are words, not codes or expressions.
    expect(data.rules.length).toBeGreaterThan(0);
    for (const rule of new Set(data.rules.map((r) => r.rule))) {
      expect(rule).toMatch(/^[A-Z][a-z]+( [a-z]+)+$/);
    }
  });

  test("R89: a seed cut to fewer days holds the last of those days as the full seed does, and the same run log", () => {
    const short = seeded(NOW, 61);
    const daysOf = (rows: readonly { hour: string }[]) =>
      new Set(rows.map((r) => r.hour.slice(0, 10)));
    const full = daysOf(data.hourly);
    const cut = daysOf(short.hourly);
    expect(cut.size).toBe(full.size - (PREVIEW_DAYS - 61));
    for (const day of cut) expect(full.has(day)).toBe(true);
    const keep = <T extends { hour: string }>(rows: readonly T[]) =>
      rows.filter((r) => cut.has(r.hour.slice(0, 10)));
    expect(short.hourly).toEqual(keep(data.hourly));
    expect(short.runs).toEqual(data.runs);
  });
});

describe("the preview's failed runs (R368)", () => {
  const newest = (runs: Seeded["runs"]) => {
    const last = runs.at(-1)?.endedAt;
    return runs.filter((r) => r.endedAt === last);
  };

  test("R368: every seeded failure carries a code of the catalogue, and the newest run is good by default", () => {
    const failed = data.runs.filter((r) => r.outcome === "failed");
    expect(failed.length).toBeGreaterThan(0);
    for (const run of failed) expect(splitCode(run.reason ?? "").code).toBeDefined();
    for (const run of newest(data.runs)) expect(run.outcome).toBe("ok");
  });

  test("R368: with a code the newest run fails whole with it; the runs before stay as they are", () => {
    const failing = seeded(NOW, undefined, "V204");
    const last = newest(failing.runs);
    expect(last.length).toBeGreaterThan(1);
    for (const run of last) {
      expect(run.outcome).toBe("failed");
      expect(splitCode(run.reason ?? "").code).toBe("V204");
    }
    expect(failing.runs.slice(0, -last.length)).toEqual(data.runs.slice(0, -last.length));
  });
});
