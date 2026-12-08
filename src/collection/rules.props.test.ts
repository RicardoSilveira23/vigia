import { describe, expect, test } from "bun:test";
import { forAll, type Random } from "../test-props";
import { planDays } from "./daily-rules";
import { dayIso, hourIso, hourKey } from "./store";
import { blocksOf, type StatusGroup, sumByClass } from "./watched-rules";
import { DAY_MS, floorDay, floorHour, HOUR_MS, planWindow } from "./window";
import {
  firstDay,
  MAX_HISTORY_DAYS,
  neededDays,
  type ZoneTotals,
  zoneRows,
} from "./zone-daily-rules";

const CASES = 300;
const BASE = Date.UTC(2024, 0, 1);
const SITES = ["a.example.com", "b.example.com"];

interface WindowCase {
  readonly now: number;
  readonly oldest: number;
  readonly existing: string[];
}

function genWindow(r: Random): WindowCase {
  const now = BASE + r.int(24, 24 * 200) * HOUR_MS + r.int(0, 3_599_999);
  const oldest = floorHour(new Date(now - r.int(1, 24 * 20) * HOUR_MS)).getTime();
  const existing: string[] = [];
  for (let h = oldest; h < now; h += HOUR_MS) {
    for (const site of SITES) {
      if (r.bool(0.7)) existing.push(hourKey(site, hourIso(new Date(h))));
    }
  }
  return { now, oldest, existing };
}

describe("window properties", () => {
  test("R11: every missing hour of the window lies in exactly one chunk; chunks are sorted, disjoint, at most a day and inside the window", () => {
    forAll(20, CASES, genWindow, (c) => {
      const existing = new Set(c.existing);
      const plan = planWindow({
        now: new Date(c.now),
        oldest: new Date(c.oldest),
        sites: SITES,
        existing,
      });
      const end = floorHour(new Date(c.now)).getTime();
      let previousEnd = -Infinity;
      for (const chunk of plan.chunks) {
        const [s, e] = [chunk.start.getTime(), chunk.end.getTime()];
        expect(e).toBeGreaterThan(s);
        expect(e - s).toBeLessThanOrEqual(DAY_MS);
        expect(s).toBeGreaterThanOrEqual(previousEnd);
        expect(s).toBeGreaterThanOrEqual(c.oldest);
        expect(e).toBeLessThanOrEqual(end);
        // A chunk never crosses a UTC day.
        expect(floorDay(new Date(s)).getTime()).toBe(floorDay(new Date(e - 1)).getTime());
        previousEnd = e;
      }
      for (let h = c.oldest; h < end; h += HOUR_MS) {
        const missing = SITES.some((site) => !existing.has(hourKey(site, hourIso(new Date(h)))));
        const covering = plan.chunks.filter(
          (k) => k.start.getTime() <= h && h < k.end.getTime(),
        ).length;
        if (missing) expect(covering).toBe(1);
        else expect(covering).toBeLessThanOrEqual(1);
      }
    });
  });

  test("R12: the replaced period covers yesterday and today inside the window, and every chunk of those days", () => {
    forAll(21, CASES, genWindow, (c) => {
      const plan = planWindow({
        now: new Date(c.now),
        oldest: new Date(c.oldest),
        sites: SITES,
        existing: new Set(c.existing),
      });
      const end = floorHour(new Date(c.now)).getTime();
      const from = Math.max(floorDay(new Date(c.now)).getTime() - DAY_MS, c.oldest);
      if (from >= end) {
        expect(plan.replace).toBeUndefined();
        return;
      }
      expect(plan.replace?.start.getTime()).toBe(from);
      expect(plan.replace?.end.getTime()).toBe(end);
      const covered = plan.chunks.reduce(
        (sum, k) => sum + Math.max(0, k.end.getTime() - Math.max(k.start.getTime(), from)),
        0,
      );
      expect(covered).toBe(end - from);
    });
  });

  test("R11: the daily plan has one chunk per day, never crossing a day, none before the oldest hour, a marker-less day always planned", () => {
    forAll(
      22,
      CASES,
      (r) => {
        const c = genWindow(r);
        const markers: string[] = [];
        for (let d = Math.floor(c.oldest / DAY_MS) * DAY_MS; d <= c.now; d += DAY_MS) {
          for (const site of SITES) if (r.bool(0.8)) markers.push(`${site}|${dayIso(new Date(d))}`);
        }
        return { c, markers };
      },
      ({ c, markers }) => {
        const existing = new Set(markers);
        const plan = planDays({
          now: new Date(c.now),
          oldest: new Date(c.oldest),
          sites: SITES,
          existing,
        });
        const end = floorHour(new Date(c.now)).getTime();
        const days = new Set<string>();
        for (const chunk of plan.chunks) {
          const [s, e] = [chunk.start.getTime(), chunk.end.getTime()];
          expect(s % DAY_MS).toBe(0);
          expect(e).toBeGreaterThan(s);
          expect(e - s).toBeLessThanOrEqual(DAY_MS);
          expect(s).toBeGreaterThanOrEqual(c.oldest);
          expect(e).toBeLessThanOrEqual(end);
          const day = dayIso(chunk.start);
          expect(days.has(day)).toBe(false);
          days.add(day);
        }
        const first = Math.ceil(c.oldest / DAY_MS) * DAY_MS;
        const today = floorDay(new Date(c.now)).getTime();
        for (let d = first; d <= today; d += DAY_MS) {
          const day = dayIso(new Date(d));
          const lacks = SITES.some((site) => !existing.has(`${site}|${day}`));
          // A day with no completed hour yet has nothing to fetch.
          if (lacks && d < end) expect(days.has(day)).toBe(true);
        }
      },
    );
  });
});

describe("watched properties", () => {
  const statuses = [100, 200, 204, 301, 404, 418, 500, 503, 599, 600, 0];

  test("R9: counts split at any point and summed per class equal the whole; sampled iff a part is", () => {
    forAll(
      23,
      CASES,
      (r) => {
        const groups: StatusGroup[] = [];
        for (let i = r.int(0, 20); i > 0; i--) {
          groups.push({
            status: r.pick(statuses as [number, ...number[]]),
            count: r.int(0, 10_000),
            sampleInterval: r.pick([1, 1, 1, 2, 10]),
          });
        }
        return { groups, cut: r.int(0, groups.length) };
      },
      ({ groups, cut }) => {
        const whole = sumByClass(groups);
        const [a, b] = [sumByClass(groups.slice(0, cut)), sumByClass(groups.slice(cut))];
        for (const cls of ["s2xx", "s3xx", "s4xx", "s5xx"] as const) {
          expect(a[cls] + b[cls]).toBe(whole[cls]);
        }
        expect(whole.sampled).toBe(a.sampled || b.sampled);
        const counted = groups
          .filter((g) => g.status >= 200 && g.status <= 599)
          .reduce((sum, g) => sum + g.count, 0);
        expect(whole.s2xx + whole.s3xx + whole.s4xx + whole.s5xx).toBe(counted);
      },
    );
  });

  test("R9: blocks keep every day once and in order, and none spans the limit", () => {
    forAll(
      24,
      CASES,
      (r) => {
        const days = r.int(0, 120);
        const chunks: { start: number; end: number }[] = [];
        for (let i = 0; i < days; i++) {
          if (r.bool(0.6)) {
            const start = BASE + i * DAY_MS;
            chunks.push({ start, end: start + r.int(1, 24) * HOUR_MS });
          }
        }
        return { chunks, maxDays: r.int(1, 400) };
      },
      ({ chunks, maxDays }) => {
        const input = chunks.map((c) => ({ start: new Date(c.start), end: new Date(c.end) }));
        const blocks = blocksOf(input, maxDays * DAY_MS);
        expect(blocks.flat()).toEqual(input);
        const limit = Math.max(DAY_MS, Math.min(maxDays * DAY_MS - DAY_MS, 31 * DAY_MS));
        for (const block of blocks) {
          const [first, last] = [block[0], block[block.length - 1]];
          expect(first).toBeDefined();
          if (first === undefined || last === undefined) continue;
          // A lone chunk is within a day; a longer block fits the limit.
          if (block.length > 1) {
            expect(last.end.getTime() - first.start.getTime()).toBeLessThanOrEqual(limit);
          }
        }
      },
    );
  });
});

describe("zone daily properties", () => {
  test("R10: the first day is a whole day inside the reachable history", () => {
    forAll(
      25,
      CASES,
      (r) => {
        const now = BASE + r.int(0, 2000) * DAY_MS + r.int(0, DAY_MS - 1);
        return { now, oldest: floorHour(new Date(now - r.int(0, 800 * 24) * HOUR_MS)).getTime() };
      },
      ({ now, oldest }) => {
        const first = firstDay(new Date(oldest), new Date(now)).getTime();
        const today = floorDay(new Date(now)).getTime();
        expect(first % DAY_MS).toBe(0);
        expect(first).toBeGreaterThanOrEqual(today - (MAX_HISTORY_DAYS - 1) * DAY_MS);
        expect(first).toBeGreaterThanOrEqual(oldest);
        // No day is skipped: the day before it either starts before the oldest hour or is out of reach.
        const before = first - DAY_MS;
        expect(before < oldest || before < today - (MAX_HISTORY_DAYS - 1) * DAY_MS).toBe(true);
      },
    );
  });

  test("R12: needed days are sorted, unique, end today and always hold yesterday and today; a marked older day is left out", () => {
    forAll(
      26,
      CASES,
      (r) => {
        const now = BASE + r.int(0, 2000) * DAY_MS + r.int(0, DAY_MS - 1);
        const today = floorDay(new Date(now)).getTime();
        const first = today - r.int(0, 60) * DAY_MS;
        const complete: string[] = [];
        for (let d = first; d <= today; d += DAY_MS) {
          if (r.bool(0.6)) complete.push(dayIso(new Date(d)));
        }
        return { now, first, complete };
      },
      ({ now, first, complete }) => {
        const done = new Set(complete);
        const days = neededDays({ first: new Date(first), now: new Date(now), complete: done });
        const today = dayIso(new Date(floorDay(new Date(now)).getTime()));
        const yesterday = dayIso(new Date(floorDay(new Date(now)).getTime() - DAY_MS));
        expect([...new Set(days)].sort()).toEqual(days);
        expect(days.at(-1)).toBe(today);
        if (first <= floorDay(new Date(now)).getTime() - DAY_MS) expect(days).toContain(yesterday);
        for (const day of days) {
          expect(day >= yesterday || !done.has(day)).toBe(true);
        }
        for (let d = first; d <= Date.parse(today); d += DAY_MS) {
          const day = dayIso(new Date(d));
          if (day >= yesterday || !done.has(day)) expect(days).toContain(day);
        }
      },
    );
  });

  test("R10: zone rows keep every needed day from the first returned one, with its figures or zeros, and today is the only incomplete day", () => {
    forAll(
      27,
      CASES,
      (r) => {
        const today = BASE + r.int(10, 400) * DAY_MS;
        const count = r.int(1, 30);
        const needed: string[] = [];
        for (let i = count; i >= 0; i--)
          if (r.bool(0.8) || i === 0) needed.push(dayIso(new Date(today - i * DAY_MS)));
        const returned: [string, ZoneTotals][] = [];
        for (const day of needed) {
          if (r.bool(0.5)) {
            returned.push([
              day,
              { requests: r.int(1, 99), pageViews: 1, bytes: 1, cachedRequests: 0, uniques: 1 },
            ]);
          }
        }
        return { needed, returned, today: dayIso(new Date(today)) };
      },
      ({ needed, returned, today }) => {
        const map = new Map(returned);
        const rows = zoneRows({ needed, returned: map, today });
        const earliest = [...map.keys()].sort()[0];
        if (earliest === undefined) {
          expect(rows).toEqual([]);
          return;
        }
        expect(rows.map((row) => row.day)).toEqual(needed.filter((d) => d >= earliest));
        for (const row of rows) {
          expect(row.requests).toBe(map.get(row.day)?.requests ?? 0);
          expect(row.complete).toBe(row.day < today);
        }
        const total = rows.reduce((sum, row) => sum + row.requests, 0);
        const returnedTotal = [...map]
          .filter(([d]) => d >= earliest)
          .reduce((s, [, t]) => s + t.requests, 0);
        expect(total).toBe(returnedTotal);
      },
    );
  });
});
