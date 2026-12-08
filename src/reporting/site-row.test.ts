import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type Check, type RangeFigures, rateChecks, serverErrorShare, siteStatus } from "./checks";
import { type Fixture, fixture, request } from "./test-support";

const CLEAN: RangeFigures = {
  status: { days: [{ day: "2024-01-01", requests: 1000, serverErrors: 0 }] },
  blocked: { requests: 1000, blocked: 0 },
  speed: { median: 2 },
  cache: { requests: 1000, cached: 800 },
  collection: { missing: 0, first: null },
};
const rated = (over: Partial<RangeFigures>): readonly Check[] => rateChecks({ ...CLEAN, ...over });

describe("site status", () => {
  test("R60: no check rated warning or bad reads All clear with a good state", () => {
    expect(siteStatus(rated({}))).toEqual({ state: "good", toCheck: 0, text: "All clear" });
  });

  test("R60: the worst state wins and N counts the warning and bad checks", () => {
    const warn = siteStatus(rated({ blocked: { requests: 1000, blocked: 100 } }));
    expect(warn).toEqual({ state: "warn", toCheck: 1, text: "1 to check" });
    const bad = siteStatus(
      rated({
        blocked: { requests: 1000, blocked: 100 },
        status: { days: [{ day: "2024-01-01", requests: 1000, serverErrors: 20 }] },
      }),
    );
    expect(bad).toEqual({ state: "bad", toCheck: 2, text: "2 to check" });
  });

  test("R60: with nothing rated the status says Not measured and has no state", () => {
    const none = rated({
      status: null,
      blocked: null,
      speed: null,
      cache: null,
      collection: { missing: 0, first: null },
    }).filter((c) => c.id !== "collection");
    expect(siteStatus(none)).toEqual({ state: null, toCheck: 0, text: "Not measured" });
  });
});

describe("5xx share", () => {
  test("R61: the share is the 5xx requests over all requests of the days, to one decimal", () => {
    expect(
      serverErrorShare({
        days: [
          { day: "2024-01-01", requests: 1000, serverErrors: 10 },
          { day: "2024-01-02", requests: 1000, serverErrors: 20 },
        ],
      }),
    ).toBe("1.5%");
  });

  test("R61: nothing stored, an unavailable dataset or no requests read as no figure", () => {
    expect(serverErrorShare(null)).toBeNull();
    expect(serverErrorShare("unavailable")).toBeNull();
    expect(serverErrorShare({ days: [] })).toBeNull();
    expect(
      serverErrorShare({ days: [{ day: "2024-01-01", requests: 0, serverErrors: 0 }] }),
    ).toBeNull();
  });
});

describe("overview without sites", () => {
  let fx: Fixture;
  beforeEach(() => {
    fx = fixture();
  });
  afterEach(() => fx.close());

  test("R29: with no site configured the overview has no empty Sites heading", async () => {
    const body = await fx.handler({ sites: [] })(request("/")).text();
    expect(body).not.toContain('id="sites"');
    expect(body).not.toContain("<h2>Sites</h2>");
  });
});
