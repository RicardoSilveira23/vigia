import { describe, expect, test } from "bun:test";
import { DAY_MS, HOUR_MS } from "../collection/window";
import { forAll, type Random } from "../test-props";
import { dayWindow } from "./breakdowns";
import { resolveRange, stepRange } from "./range";
import { parseQuery } from "./rules";
import { bucketKeys, expectedHours } from "./series";

const CASES = 300;
const BASE = Date.UTC(2020, 0, 1);
const dayText = (ms: number) => new Date(ms).toISOString().slice(0, 10);

interface Case {
  readonly search: string;
  readonly now: number;
  readonly earliest: number | null;
}

/** A query for a named range (with or without an end day) or a custom one, at a random moment. */
function genCase(r: Random): Case {
  const now = BASE + r.int(0, 2000 * 24) * HOUR_MS + r.int(0, 59) * 60_000;
  const todayMs = Math.floor(now / DAY_MS) * DAY_MS;
  const earliest = r.bool(0.2) ? null : now - r.int(1, 1500) * DAY_MS;
  const kind = r.pick(["named", "ended", "custom"] as const);
  const range = r.pick(["24h", "7d", "30d", "90d", "12m"] as const);
  const from = todayMs - r.int(0, 800) * DAY_MS;
  const to = from + r.int(0, 400) * DAY_MS;
  let search = `range=${range}`;
  if (kind === "ended") search += `&end=${dayText(todayMs - r.int(1, 600) * DAY_MS)}`;
  if (kind === "custom") search = `from=${dayText(from)}&to=${dayText(Math.min(to, todayMs))}`;
  return { search, now, earliest };
}

function resolve(c: Case) {
  const query = parseQuery(new URLSearchParams(c.search), new Date(c.now));
  if (!query.ok) return null;
  const earliest = c.earliest === null ? null : new Date(c.earliest);
  return { query, range: resolveRange(query, new Date(c.now), earliest) };
}

describe("range properties", () => {
  test("R339: the previous period is the equal period that ends where the current one starts", () => {
    forAll(1, CASES, genCase, (c) => {
      const got = resolve(c);
      if (got === null) return;
      const { range } = got;
      expect(range.end.getTime()).toBeGreaterThan(range.start.getTime());
      const prev = range.previous;
      expect(prev).not.toBeNull();
      if (prev === null) return;
      expect(prev.end.getTime()).toBe(range.start.getTime());
      if (got.query.range === "12m") {
        // Twelve whole months before: the same months a year earlier.
        const [a, b] = [range.start, prev.start];
        expect(b.getUTCMonth()).toBe(a.getUTCMonth());
        expect(b.getUTCFullYear()).toBe(a.getUTCFullYear() - 1);
        return;
      }
      expect(prev.end.getTime() - prev.start.getTime()).toBe(
        range.end.getTime() - range.start.getTime(),
      );
    });
  });

  test("R333: every range but a plain 24h ends on a UTC day boundary, and none counts today", () => {
    forAll(2, CASES, genCase, (c) => {
      const got = resolve(c);
      if (got === null || (got.query.range === "24h" && got.query.end === undefined)) return;
      expect(got.range.end.getTime() % DAY_MS).toBe(0);
    });
  });

  test("R31: the bucket keys are unique and ordered, and their expected hours add up to the range", () => {
    forAll(3, CASES, genCase, (c) => {
      const got = resolve(c);
      if (got === null) return;
      const { range } = got;
      const keys = bucketKeys(range, range.resolution);
      expect(new Set(keys).size).toBe(keys.length);
      expect([...keys].sort()).toEqual(keys);
      const total = keys.reduce(
        (sum, k) => sum + expectedHours(k, range.resolution, range.start, range.end),
        0,
      );
      expect(total).toBe(Math.round((range.end.getTime() - range.start.getTime()) / HOUR_MS));
    });
  });

  test("R39: split at any whole hour, the expected hours of each bucket add up to the whole", () => {
    forAll(
      4,
      CASES,
      (r) => ({ c: genCase(r), cut: r.next() }),
      ({ c, cut }) => {
        const got = resolve(c);
        if (got === null) return;
        const { range } = got;
        const hours = Math.round((range.end.getTime() - range.start.getTime()) / HOUR_MS);
        const at = new Date(range.start.getTime() + Math.floor(cut * (hours + 1)) * HOUR_MS);
        for (const key of bucketKeys(range, range.resolution)) {
          const whole = expectedHours(key, range.resolution, range.start, range.end);
          const left = expectedHours(key, range.resolution, range.start, at);
          const right = expectedHours(key, range.resolution, at, range.end);
          expect(left + right).toBe(whole);
        }
      },
    );
  });

  test("R337: neighbouring named periods share no day and leave none out", () => {
    forAll(7, CASES, genCase, (c) => {
      const got = resolve(c);
      if (got === null || got.query.range === "custom" || got.query.range === "all") return;
      const now = new Date(c.now);
      const earlier = stepRange(got.query, now, "earlier", new Date(BASE - 5000 * DAY_MS));
      if (earlier === null) return;
      const search = `range=${earlier.range}&end=${earlier.end}`;
      const query = parseQuery(new URLSearchParams(search), now);
      if (!query.ok) return;
      const prior = resolveRange(query, now, null);
      if (got.query.range === "24h" && got.query.end === undefined) {
        // The first step from the last 24 hours is yesterday as a whole day.
        const today = Math.floor(c.now / DAY_MS) * DAY_MS;
        expect(prior.start.getTime()).toBe(today - DAY_MS);
        expect(prior.end.getTime()).toBe(today);
        return;
      }
      expect(prior.end.getTime()).toBe(got.range.start.getTime());
      // The step is the range's own previous period.
      expect(prior.start.getTime()).toBe(got.range.previous?.start.getTime() ?? Number.NaN);
    });
  });

  test("R333, R335, R338: the lists count whole days up to yesterday, and today is never in them", () => {
    forAll(8, CASES, genCase, (c) => {
      const got = resolve(c);
      if (got === null) return;
      const { range } = got;
      const now = new Date(c.now);
      const today = Math.floor(c.now / DAY_MS) * DAY_MS;
      const window = dayWindow(range, now);
      expect(Date.parse(`${window.to}T00:00:00Z`)).toBeLessThanOrEqual(today);
      if (range.resolution === "hour") return;
      // The figure is the sum of the whole days in [from, to); the bars add up to the same days.
      const bars = bucketKeys(range, range.resolution).reduce(
        (n, k) =>
          n +
          expectedHours(
            k,
            range.resolution,
            range.start,
            new Date(Math.min(today, range.end.getTime())),
          ),
        0,
      );
      expect(bars).toBe(window.due * 24);
      if (range.unfinished !== null) {
        expect(range.unfinished.end.getTime()).toBeGreaterThan(today);
        expect(range.unfinished.start.getTime()).toBeLessThanOrEqual(today);
      }
    });
  });

  test("R70: a named range steps earlier and later back to its own end day, with the same length", () => {
    forAll(5, CASES, genCase, (c) => {
      const got = resolve(c);
      if (got === null || got.query.range === "custom" || got.query.range === "all") return;
      const now = new Date(c.now);
      const earlier = stepRange(got.query, now, "earlier", new Date(BASE - 5000 * DAY_MS));
      expect(earlier).not.toBeNull();
      if (earlier === null) return;
      const search = `range=${earlier.range}${earlier.end === undefined ? "" : `&end=${earlier.end}`}`;
      const query = parseQuery(new URLSearchParams(search), now);
      if (!query.ok) return;
      const back = stepRange(query, now, "later", null);
      expect(back).not.toBeNull();
      // At 12m the end day is any day of the last month shown, so only the month is the same.
      if (got.query.range === "12m") {
        if (back?.end !== undefined)
          expect(back.end.slice(0, 7)).toBe(got.query.end?.slice(0, 7) ?? "");
      } else expect(back?.end).toBe(got.query.end);
      if (got.query.range === "12m") return;
      const [prior, mine] = [resolveRange(query, now, null), resolveRange(got.query, now, null)];
      expect(prior.end.getTime() - prior.start.getTime()).toBe(
        mine.end.getTime() - mine.start.getTime(),
      );
    });
  });

  test("R70: a custom range steps earlier by its own length, ending the day before it starts", () => {
    forAll(6, CASES, genCase, (c) => {
      const got = resolve(c);
      if (got === null || got.query.range !== "custom") return;
      const { from, to } = got.query;
      if (from === undefined || to === undefined) return;
      const length = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
      const earlier = stepRange(
        got.query,
        new Date(c.now),
        "earlier",
        new Date(BASE - 5000 * DAY_MS),
      );
      if (earlier === null || earlier.from === undefined || earlier.to === undefined) return;
      expect(earlier.to).toBe(dayText(Date.parse(from) - DAY_MS));
      expect((Date.parse(earlier.to) - Date.parse(earlier.from)) / DAY_MS + 1).toBe(length);
    });
  });
});
