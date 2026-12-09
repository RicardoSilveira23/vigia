import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { HOUR_MS } from "../collection/window";
import { countHoursNotCollected, hoursNotCollected } from "./incomplete-hours";
import { resolveRange } from "./range";
import { seedTraffic } from "./seed";
import { type Fixture, fixture, SITES } from "./test-support";
import { INCOMPLETE_NOTE, incompleteSentence } from "./traffic";

// The fake clock starts at 2024-01-15T12:00:00Z; hours are due up to 2024-01-15T10:00:00Z.
const NOW = new Date("2024-01-15T12:00:00Z");
const START = new Date("2023-12-17T00:00:00Z");
const END = new Date("2024-01-16T00:00:00Z");
const LIMIT = new Date("2024-01-15T10:00:00Z");
const WHOLE = (END.getTime() - START.getTime()) / HOUR_MS;
const DUE = (LIMIT.getTime() - START.getTime()) / HOUR_MS;
const RANGE = { start: START, end: END, limit: LIMIT };

describe("hours not collected", () => {
  test("R259: the count is the due hours from the first stored hour with no stored row, out of the hours of the range, those not yet due included", () => {
    expect(countHoursNotCollected({ ...RANGE, firstStored: START, stored: DUE - 5 })).toEqual({
      missing: 5,
      of: WHOLE,
    });
    expect(countHoursNotCollected({ ...RANGE, firstStored: START, stored: DUE })).toEqual({
      missing: 0,
      of: WHOLE,
    });
  });

  test("R259: hours before the first stored hour are not counted, and the total stays the range's", () => {
    const first = new Date(LIMIT.getTime() - 100 * HOUR_MS);
    expect(countHoursNotCollected({ ...RANGE, firstStored: first, stored: 98 })).toEqual({
      missing: 2,
      of: WHOLE,
    });
  });

  test("R259: a site with nothing stored, or a range with no due hour, counts none", () => {
    expect(countHoursNotCollected({ ...RANGE, firstStored: null, stored: 0 })).toEqual({
      missing: 0,
      of: WHOLE,
    });
    expect(
      countHoursNotCollected({
        start: LIMIT,
        end: LIMIT,
        limit: START,
        firstStored: START,
        stored: 0,
      }),
    ).toEqual({ missing: 0, of: 0 });
  });

  test("R259: the sentence says N of M hours with a thousands separator, and singular for one", () => {
    expect(incompleteSentence({ missing: 5, of: 8760 })).toBe(
      "Incomplete: 5 of 8,760 hours in this range were not collected.",
    );
    expect(incompleteSentence({ missing: 1, of: 720 })).toBe(
      "Incomplete: 1 of 720 hours in this range was not collected.",
    );
    expect(incompleteSentence({ missing: 0, of: 720 })).toBe(INCOMPLETE_NOTE);
  });
});

describe("hours not collected, from the store", () => {
  let fx: Fixture;
  beforeEach(() => {
    fx = fixture();
  });
  afterEach(() => fx.close());

  test("R259: the store's missing hours are counted over the 30 day range, out of its 720 hours", () => {
    seedTraffic(fx.store, {
      sites: SITES,
      from: new Date(NOW.getTime() - 200 * 24 * HOUR_MS),
      to: NOW,
      missingHours: ["2024-01-10T05:00:00Z", "2024-01-10T06:00:00Z"],
    });
    const range = resolveRange({ ok: true, range: "30d" } as never, NOW, null);
    expect(hoursNotCollected(fx.reading, [...SITES], range, NOW)).toEqual({ missing: 2, of: 720 });
  });

  test("R259: a site added inside the range with no gap since counts no hour, so the note keeps its general sentence", () => {
    // Three days stored, all of them: the 27 days before were never due for this site.
    seedTraffic(fx.store, { sites: SITES, from: new Date(NOW.getTime() - 72 * HOUR_MS), to: NOW });
    const range = resolveRange({ ok: true, range: "30d" } as never, NOW, null);
    const count = hoursNotCollected(fx.reading, [...SITES], range, NOW);
    expect(count).toEqual({ missing: 0, of: 720 });
    expect(incompleteSentence(count)).toBe(INCOMPLETE_NOTE);
    // A gap after the first stored hour is counted alone, not the days before it.
    fx.close();
    fx = fixture();
    seedTraffic(fx.store, {
      sites: SITES,
      from: new Date(NOW.getTime() - 72 * HOUR_MS),
      to: NOW,
      missingHours: ["2024-01-14T05:00:00Z"],
    });
    expect(hoursNotCollected(fx.reading, [...SITES], range, NOW)).toEqual({ missing: 1, of: 720 });
  });
});
