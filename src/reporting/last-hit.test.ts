import { describe, expect, test } from "bun:test";
import type { Site } from "../store";
import { homeLastHit, siteLastHit } from "./last-hit";

const NOW = Date.UTC(2026, 11, 18, 14, 5);
const MIN = 60_000;
const HOUR = 60 * MIN;
const site = (host: string, lastHitAt: number | null): Site => ({
  id: 1,
  host,
  addedAt: NOW - 100 * HOUR,
  lastHitAt,
});

describe("last hit", () => {
  test("R56: a site hit lately shows the time of its last hit", () => {
    expect(siteLastHit(site("example.com", NOW - 3 * MIN), NOW, "UTC")).toEqual({
      text: "Last hit 14:02",
      warn: false,
    });
  });

  test("R56: the time is read in the instance's time zone", () => {
    expect(siteLastHit(site("example.com", NOW - 3 * MIN), NOW, "Europe/Berlin").text).toBe(
      "Last hit 15:02",
    );
  });

  test("R56: a site never hit says so, without a warning", () => {
    expect(siteLastHit(site("example.com", null), NOW, "UTC")).toEqual({
      text: "No hits yet",
      warn: false,
    });
  });

  test("R56: a site quiet for over 24 h warns with the date of its last hit", () => {
    expect(siteLastHit(site("example.com", NOW - 24 * HOUR), NOW, "UTC").warn).toBe(false);
    expect(siteLastHit(site("example.com", NOW - 24 * HOUR - 1), NOW, "UTC")).toEqual({
      text: "No hits since 17 Dec",
      warn: true,
    });
  });

  test("R56: Home shows the latest hit of all sites", () => {
    const sites = [site("a.example.com", NOW - 2 * HOUR), site("b.example.com", NOW - 3 * MIN)];
    expect(homeLastHit(sites, NOW, "UTC")).toEqual({ text: "Last hit 14:02", warn: false });
  });

  test("R56: Home warns when no site has had a hit for 6 h, with the time when it was today", () => {
    const sites = [site("a.example.com", NOW - 7 * HOUR), site("b.example.com", null)];
    expect(homeLastHit(sites, NOW, "UTC")).toEqual({ text: "No hits since 07:05", warn: true });
    const exactly = [site("a.example.com", NOW - 6 * HOUR)];
    expect(homeLastHit(exactly, NOW, "UTC")?.warn).toBe(false);
  });

  test("R56: Home with sites never hit says no hits yet; without sites it shows none", () => {
    expect(homeLastHit([site("a.example.com", null)], NOW, "UTC")).toEqual({
      text: "No hits yet",
      warn: false,
    });
    expect(homeLastHit([], NOW, "UTC")).toBeNull();
  });
});
