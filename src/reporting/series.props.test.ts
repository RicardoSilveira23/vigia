import { describe, expect, test } from "bun:test";
import { hourIso } from "../collection/store";
import { DAY_MS, HOUR_MS } from "../collection/window";
import { forAll, type Random } from "../test-props";
import {
  buildPoints,
  changeText,
  changeValue,
  type HourFigures,
  type MeasureKey,
  pairedChange,
  pairHours,
} from "./series";

const CASES = 300;
const BASE = Date.UTC(2023, 0, 1);
const MEASURES: readonly MeasureKey[] = ["visits", "pageViews", "requests", "bytes"];

function genHours(r: Random, start: number, count: number, chance: number): HourFigures[] {
  const rows: HourFigures[] = [];
  for (let i = 0; i < count; i++) {
    if (!r.bool(chance)) continue;
    rows.push({
      key: hourIso(new Date(start + i * HOUR_MS)),
      visits: r.int(0, 50),
      pageViews: r.int(0, 100),
      requests: r.int(0, 1000),
      bytes: r.int(0, 100_000),
    });
  }
  return rows;
}

describe("series properties", () => {
  test("R29: the sign of a change matches the sign of the difference", () => {
    forAll(
      10,
      CASES,
      (r) => ({ now: r.int(0, 5000), before: r.int(0, 5000) }),
      ({ now, before }) => {
        const value = changeValue(now, before);
        if (before === 0) {
          expect(value).toBe("n/a");
          return;
        }
        expect(typeof value).toBe("number");
        if (typeof value !== "number") return;
        expect(Math.sign(value)).toBe(Math.sign(now - before));
        const text = changeText(now, before);
        if (now > before) expect(text).toMatch(/^\+|^0\.0%$/);
        if (now < before) expect(text).toMatch(/^-|^0\.0%$/);
        if (now === before) expect(text).toBe("0.0%");
      },
    );
  });

  test("R29: an incomplete earlier range never gives a percentage", () => {
    forAll(
      11,
      CASES,
      (r) => ({ now: r.int(0, 99), before: r.int(1, 99) }),
      ({ now, before }) => {
        expect(changeValue(now, before, true)).toBe("incomplete data");
        expect(changeValue(now, null, true)).toBe("no earlier figures");
      },
    );
  });

  test("R29: a range compared with a copy of itself, shifted, changes by 0.0% on every measure", () => {
    forAll(
      12,
      CASES,
      (r) => {
        const count = r.int(1, 72);
        const shiftHours = r.int(count, count + 100);
        return { rows: genHours(r, BASE, count, 0.8), count, shiftHours };
      },
      ({ rows, count, shiftHours }) => {
        const shiftMs = shiftHours * HOUR_MS;
        const before = rows.map((row) => ({
          ...row,
          key: hourIso(new Date(Date.parse(row.key) - shiftMs)),
        }));
        const paired = pairHours(rows, before, shiftMs, count);
        expect(paired.pairs).toBe(rows.length);
        for (const m of MEASURES) {
          expect(paired.current[m]).toBe(paired.previous[m]);
          if (rows.length * 2 >= count && rows.length > 0 && paired.current[m] > 0) {
            const change = pairedChange(paired, m, true, true);
            expect(change.text).toMatch(/^0\.0%$/);
            expect(change.partial).toBe(rows.length < count);
          }
        }
      },
    );
  });

  test("R29: the paired sums are the sums of the hours stored in both ranges, none counted twice", () => {
    forAll(
      13,
      CASES,
      (r) => {
        const count = r.int(1, 48);
        const shiftHours = count + r.int(0, 24);
        return {
          current: genHours(r, BASE + shiftHours * HOUR_MS, count, 0.7),
          previous: genHours(r, BASE, count, 0.7),
          shiftMs: shiftHours * HOUR_MS,
          count,
        };
      },
      ({ current, previous, shiftMs, count }) => {
        const paired = pairHours(current, previous, shiftMs, count);
        const prevKeys = new Map(previous.map((p) => [p.key, p]));
        let pairs = 0;
        let requestsNow = 0;
        let requestsThen = 0;
        for (const row of current) {
          const other = prevKeys.get(hourIso(new Date(Date.parse(row.key) - shiftMs)));
          if (other === undefined) continue;
          pairs++;
          requestsNow += row.requests;
          requestsThen += other.requests;
        }
        expect(paired.pairs).toBe(pairs);
        expect(paired.current.requests).toBe(requestsNow);
        expect(paired.previous.requests).toBe(requestsThen);
        // The figure is partial exactly when a due hour was left out.
        if (pairs > 0 && pairs * 2 >= count) {
          expect(pairedChange(paired, "requests", true, true).partial).toBe(pairs < count);
        }
      },
    );
  });

  test("R39: a day is partial exactly when fewer hours are stored than are due, and empty when none is stored", () => {
    forAll(
      14,
      CASES,
      (r) => {
        const days = r.int(1, 6);
        const hours = new Map<string, number>();
        const values = new Map<string, number>();
        const keys: string[] = [];
        for (let d = 0; d < days; d++) {
          const key = hourIso(new Date(BASE + d * DAY_MS)).slice(0, 10);
          keys.push(key);
          const stored = r.int(0, 24);
          if (stored > 0) {
            hours.set(key, stored);
            values.set(key, r.int(0, 999));
          }
        }
        return { days, hours: [...hours], values: [...values], keys };
      },
      ({ days, hours, values, keys }) => {
        const span = { start: new Date(BASE), end: new Date(BASE + days * DAY_MS) };
        const points = buildPoints(
          span,
          "day",
          new Map(values),
          new Set(),
          new Map(hours),
          span.end,
        );
        expect(points.map((p) => p.key)).toEqual(keys);
        const stored = new Map(hours);
        for (const p of points) {
          const n = stored.get(p.key) ?? 0;
          expect(p.partial).toBe(n > 0 && n < 24);
          expect(p.value === null).toBe(n === 0);
          expect(p.pending).toBe(false);
        }
      },
    );
  });

  test("R41: an estimate day marks its own day and its month, and no other bucket", () => {
    forAll(
      15,
      CASES,
      (r) => ({ days: r.int(1, 60), pick: r.int(0, 59) }),
      ({ days, pick }) => {
        const marked = new Date(BASE + (pick % days) * DAY_MS).toISOString().slice(0, 10);
        const span = { start: new Date(BASE), end: new Date(BASE + days * DAY_MS) };
        for (const resolution of ["day", "month"] as const) {
          const points = buildPoints(span, resolution, new Map(), new Set([marked]));
          const length = resolution === "day" ? 10 : 7;
          for (const p of points) {
            expect(p.estimate).toBe(p.key === marked.slice(0, length));
          }
        }
      },
    );
  });

  test("R39: the hourly points of a day carry the same expected hours as the day, so the day is partial iff an hour is missing", () => {
    forAll(
      16,
      CASES,
      (r) => ({ missing: r.int(0, 23), hasMissing: r.bool(), cut: r.int(1, 24) }),
      ({ missing, hasMissing, cut }) => {
        const dayStart = new Date(BASE);
        const due = new Date(BASE + cut * HOUR_MS);
        const span = { start: dayStart, end: new Date(BASE + DAY_MS) };
        const stored = new Set<number>();
        for (let h = 0; h < cut; h++) if (!(hasMissing && h === missing)) stored.add(h);
        const hourValues = new Map<string, number>();
        const hourCounts = new Map<string, number>();
        for (const h of stored) {
          const key = hourIso(new Date(BASE + h * HOUR_MS));
          hourValues.set(key, 1);
          hourCounts.set(key, 1);
        }
        const hourly = buildPoints(span, "hour", hourValues, new Set(), hourCounts, due);
        const day = buildPoints(
          span,
          "day",
          new Map(stored.size > 0 ? [[hourIso(dayStart).slice(0, 10), stored.size]] : []),
          new Set(),
          new Map(stored.size > 0 ? [[hourIso(dayStart).slice(0, 10), stored.size]] : []),
          due,
        );
        const sum = hourly.reduce((total, p) => total + (p.value ?? 0), 0);
        expect(sum).toBe(stored.size);
        const dayPoint = day[0];
        const anyHourPartial = hourly.some((p) => p.partial);
        expect(anyHourPartial).toBe(false);
        // The day is partial iff a due hour is not stored.
        expect(dayPoint?.partial).toBe(stored.size > 0 && stored.size < cut);
      },
    );
  });
});
