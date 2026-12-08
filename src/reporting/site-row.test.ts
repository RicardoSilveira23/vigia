import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { renderSparkline } from "./chart";
import { type Check, type RangeFigures, rateChecks, serverErrorShare, siteStatus } from "./checks";
import type { Point } from "./series";
import { type Fixture, fixture, request } from "./test-support";

function point(value: number | null, i = 0): Point {
  return {
    key: `2024-01-${String(i + 1).padStart(2, "0")}`,
    label: "",
    value,
    estimate: false,
    partial: false,
    pending: false,
  };
}

const line = (values: readonly (number | null)[], cls: string, other = values) => {
  const markup = String(
    renderSparkline({
      title: "Visits per day for example.com",
      current: cls === "now" ? values.map(point) : other.map(point),
      previous: cls === "then" ? values.map(point) : other.map(point),
    }),
  );
  return new RegExp(`<path class="${cls}" d="([^"]*)"`).exec(markup)?.[1] ?? "";
};

describe("small series", () => {
  test("R29: an empty series draws two empty paths and no NaN", () => {
    const markup = String(renderSparkline({ title: "t", current: [], previous: [] }));
    expect(markup).toContain('<path class="now" d=""');
    expect(markup).toContain('<path class="then" d=""');
    expect(markup).not.toContain("NaN");
  });

  test("R29: one point is a dot in the middle; all zeros lie on the baseline", () => {
    // On the count scale (R256) five is a little over half of eight, not the top of the box.
    expect(line([5], "now")).toBe("M80 15.5h.01");
    const zeros = line([0, 0, 0], "now");
    expect(zeros).toBe("M0 38 L80 38 L160 38");
    expect(zeros).not.toContain("NaN");
  });

  test("R39: a gap breaks the line and is not drawn as zero", () => {
    const d = line([1, null, 3, 4], "now");
    expect(d.match(/M/g)).toHaveLength(2);
    expect(d).toContain("h.01");
    expect(d).not.toContain("NaN");
  });

  test("R29: both ranges share one scale", () => {
    const markup = String(
      renderSparkline({
        title: "t",
        current: [point(10), point(10)],
        previous: [point(5), point(5)],
      }),
    );
    // Ten and five on the one scale of twelve (R256).
    expect(markup).toContain('class="now" d="M0 8 L160 8"');
    expect(markup).toContain('class="then" d="M0 23 L160 23"');
  });
});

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
