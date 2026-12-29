import { describe, expect, test } from "bun:test";
import type { Site } from "../store";
import { siteLastHit } from "./last-hit";

const NOW = Date.UTC(2026, 11, 18, 14, 5);
const MIN = 60_000;
const HOUR = 60 * MIN;
/** Visits of the 7 days before the day of the last hit: one a day. */
const DAILY = [1, 1, 1, 1, 1, 1, 1];
const site = (host: string, lastHitAt: number | null): Site => ({
  id: 1,
  host,
  addedAt: NOW - 100 * HOUR,
  lastHitAt,
});

describe("last hit", () => {
  test("R486: a site hit lately shows the time of its last hit", () => {
    expect(siteLastHit(site("example.com", NOW - 3 * MIN), DAILY, NOW, "UTC")).toEqual({
      text: "Last hit 14:02",
      warn: false,
    });
  });

  test("R56: the time is read in the instance's time zone", () => {
    expect(siteLastHit(site("example.com", NOW - 3 * MIN), DAILY, NOW, "Europe/Berlin").text).toBe(
      "Last hit 15:02",
    );
  });

  test("R56: a site never hit says so, without a warning", () => {
    expect(siteLastHit(site("example.com", null), [], NOW, "UTC")).toEqual({
      text: "No hits yet",
      warn: false,
    });
  });

  test("R486: a site with daily visits warns after 24 h, with the date of its last hit", () => {
    const at = (ms: number) => siteLastHit(site("example.com", NOW - ms), DAILY, NOW, "UTC");
    expect(at(24 * HOUR)).toEqual({ text: "Last hit 17 Dec", warn: false });
    expect(at(24 * HOUR + 1)).toEqual({ text: "No hits since 17 Dec", warn: true });
  });

  test("R486: a site with a day of no visits in its last 7 never warns", () => {
    const old = site("example.com", NOW - 30 * 24 * HOUR);
    const plain = { text: "Last hit 18 Nov", warn: false };
    for (let i = 0; i < 7; i += 1) {
      expect(
        siteLastHit(
          old,
          DAILY.map((n, j) => (i === j ? 0 : n)),
          NOW,
          "UTC",
        ),
      ).toEqual(plain);
    }
    expect(siteLastHit(old, [], NOW, "UTC")).toEqual(plain);
  });

  test("R486: a last hit yesterday within 24 h is shown with its day", () => {
    const late = site("example.com", NOW - 15 * HOUR);
    expect(siteLastHit(late, DAILY, NOW, "UTC")).toEqual({ text: "Last hit 17 Dec", warn: false });
  });
});
