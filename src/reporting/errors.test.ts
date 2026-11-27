import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { isPlanRefusal } from "../collection/limits";
import { DAY_MS } from "../collection/window";
import { NO_DATA_NOTE, TOP_LIMIT, UNAVAILABLE_NOTE } from "./breakdowns";
import { NO_5XX_NOTE, NOT_DUE_NOTE } from "./errors";
import { type BreakdownSeed, expectedClass, seedBreakdown, seedStatuses } from "./seed";
import { formatNumber, NO_DATA, NOT_YET } from "./series";
import { type Fixture, fixture, getTabsWithSections, refusedReason } from "./test-support";

// The fake clock starts at 2024-01-15T12:00:00Z. The default range (30 days) is the days
// 2023-12-17 up to 2024-01-15; the days due are those before 2024-01-14.
const FROM = new Date("2023-12-17T00:00:00Z");
const TO = new Date("2024-01-14T00:00:00Z");
const DAYS = (TO.getTime() - FROM.getTime()) / DAY_MS;
const SITE = "example.com";
const SCRIPTY = `<script>alert(1)</script>"'`;

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

function seedPaths(
  breakdown: string,
  values: BreakdownSeed["values"],
  extra: Partial<BreakdownSeed> = {},
) {
  seedBreakdown(fx.store, { site: SITE, breakdown, from: FROM, to: TO, values, ...extra });
}

async function get(path = `/site/${SITE}`) {
  return getTabsWithSections(fx, path, ["health", "traffic"]);
}

function section(markup: string, id: string): string {
  return new RegExp(`<section id="${id}">[\\s\\S]*?</section>`).exec(markup)?.[0] ?? "";
}

/** The rows of a table. A list that opens to more rows repeats its heads (R107): the repeat is left out. */
function rows(markup: string): string[][] {
  const all = [...markup.matchAll(/<tr>(.*?)<\/tr>/g)].map((m) =>
    [...(m[1] ?? "").replace(/<svg.*?<\/svg>/g, "").matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map(
      (c) => (c[1] ?? "").replace(/<time datetime="([^"]*)">[^<]*<\/time>/g, "$1"),
    ),
  );
  const head = all[0]?.join("|");
  return all.filter((r, i) => i === 0 || r.join("|") !== head);
}

/** The rows of a ranked list: its share column (R108) has its own tests. */
function listRows(markup: string): string[][] {
  return rows(markup).map((r) => r.slice(0, -1));
}

function statusRows(body: string): Map<string, string[]> {
  return new Map(
    rows(section(body, "status"))
      .slice(1)
      .map((r) => [r[0] ?? "", r.slice(1, -1)]),
  );
}

/** The Total cell at the end of each status row: the bucket's figures added up. */
function statusTotals(body: string): Map<string, string> {
  return new Map(
    rows(section(body, "status"))
      .slice(1)
      .map((r) => [r[0] ?? "", r.at(-1) ?? ""]),
  );
}

async function elementCount(markup: string, selector: string): Promise<number> {
  let count = 0;
  await new HTMLRewriter()
    .on(selector, {
      element() {
        count++;
      },
    })
    .transform(new Response(markup))
    .text();
  return count;
}

/** R52: the elements inside the row heads of `scope` besides the bar (an svg.rank-bar and what it holds); `bars` counts the bars. */
async function rowHeadElements(
  markup: string,
  scope: string,
): Promise<{ extra: number; bars: number }> {
  const all = await elementCount(markup, `${scope} th[scope=row] *`);
  const bars = await elementCount(markup, `${scope} th[scope=row] svg.rank-bar`);
  const inner = await elementCount(markup, `${scope} th[scope=row] svg.rank-bar *`);
  return { extra: all - bars - inner, bars };
}

function cellNumber(cell: string | undefined): number {
  return Number((cell ?? "").replace(/ \(.*\)$/, "").replace(/[^\d]/g, ""));
}

function column(body: string, index: number): number {
  let sum = 0;
  for (const cells of statusRows(body).values()) {
    sum += Number((cells[index] ?? "0").replace(/,/g, "")) || 0;
  }
  return sum;
}

describe("Errors and broken links", () => {
  test("R35: class totals per day match the seed and the table lists every figure", async () => {
    const seed = { site: SITE, from: FROM, to: TO };
    seedStatuses(fx.store, seed);
    const { response, body } = await get();
    expect(response.status).toBe(200);
    expect(rows(section(body, "status"))[0]).toEqual([
      "Day (UTC)",
      "OK (2xx)",
      "Redirected (3xx)",
      "Not found or refused (4xx)",
      "Server error (5xx)",
      "Other",
      "Total",
    ]);
    for (const [index, cls] of ([2, 3, 4, 5] as const).entries()) {
      expect(column(body, index)).toBe(expectedClass(seed, cls, "2023-12-17", "2024-01-14"));
    }
    const day = statusRows(body).get("2023-12-20") ?? [];
    const one = (cls: 2 | 3 | 4 | 5) =>
      formatNumber(expectedClass(seed, cls, "2023-12-20", "2023-12-21"));
    expect(day).toEqual([one(2), one(3), one(4), one(5), "0"]);
    expect(statusTotals(body).get("2023-12-20")).toBe(
      formatNumber(
        ([2, 3, 4, 5] as const).reduce(
          (sum, cls) => sum + expectedClass(seed, cls, "2023-12-20", "2023-12-21"),
          0,
        ),
      ),
    );
    expect(section(body, "status")).toContain("<svg");
    expect(statusRows(body).get("2024-01-14")).toEqual(Array(5).fill(NOT_YET));
  });

  test("R35: the 404 and the 5xx lists rank paths by count, ties by path, up to 50", async () => {
    const many = Array.from({ length: 55 }, (_, i) => ({
      value: `/p${String(i).padStart(2, "0")}`,
      perDay: 100 - i,
    }));
    seedPaths("path_404", [
      ...many,
      { value: "/tie-b", perDay: 40 },
      { value: "/tie-a", perDay: 40 },
    ]);
    seedPaths("path_5xx", [
      { value: "/api/b", perDay: 3 },
      { value: "/api/a", perDay: 9 },
      { value: "/api/c", perDay: 3 },
    ]);
    const { body } = await get();
    const list404 = section(body, "paths-404");
    expect(list404).toContain("up to 50</caption>");
    const table = listRows(list404).slice(1);
    expect(table).toHaveLength(TOP_LIMIT);
    expect(table[0]).toEqual(["/p00", formatNumber(100 * DAYS)]);
    expect(table[TOP_LIMIT - 1]).toEqual(["/p49", formatNumber(51 * DAYS)]);
    expect(list404).not.toContain("/p50");
    expect(listRows(section(body, "paths-5xx")).slice(1)).toEqual([
      ["/api/a", formatNumber(9 * DAYS)],
      ["/api/b", formatNumber(3 * DAYS)],
      ["/api/c", formatNumber(3 * DAYS)],
    ]);
  });

  test("R35: a range with no 5xx responses shows an empty state, not an error", async () => {
    seedStatuses(fx.store, { site: SITE, from: FROM, to: TO, no5xx: true });
    seedPaths("path_5xx", []);
    const { response, body } = await get();
    expect(response.status).toBe(200);
    expect(section(body, "paths-5xx")).toContain(NO_5XX_NOTE);
    expect(section(body, "paths-5xx")).not.toContain("<table>");
    expect(statusRows(body).get("2023-12-20")?.[3]).toBe("0");
  });

  test("R35: no stored data reads as no data for all three parts", async () => {
    const { response, body } = await get();
    expect(response.status).toBe(200);
    for (const id of ["status", "paths-404", "paths-5xx"]) {
      expect(section(body, id)).toContain(NO_DATA_NOTE);
    }
  });

  test("R39: a missing day is a gap that reads no data, and a partial list says so", async () => {
    seedStatuses(fx.store, { site: SITE, from: FROM, to: TO, missingDays: ["2024-01-05"] });
    seedPaths("path_404", [{ value: "/a", perDay: 2 }], { incompleteDays: ["2024-01-05"] });
    const { body } = await get();
    expect(statusRows(body).get("2024-01-05")).toEqual(Array(5).fill(NO_DATA));
    expect(statusRows(body).get("2024-01-06")?.[0]).not.toBe(NO_DATA);
    expect(section(body, "status")).toContain('class="gap"');
    const list = section(body, "paths-404");
    expect(list).toContain(`covers ${DAYS - 1} of ${DAYS} whole days`);
    expect(listRows(list)[1]).toEqual(["/a", `${formatNumber(2 * (DAYS - 1))} (partial)`]);
  });

  test("R41: sampled days mark the series and the lists as estimates", async () => {
    seedStatuses(fx.store, { site: SITE, from: FROM, to: TO, sampledDays: ["2024-01-05"] });
    seedPaths("path_404", [{ value: "/a", perDay: 2 }], { sampled: true });
    const { body } = await get();
    expect(statusRows(body).get("2024-01-05")?.[0]).toContain("(estimate)");
    expect(statusRows(body).get("2024-01-06")?.[0]).not.toContain("estimate");
    expect(listRows(section(body, "paths-404"))[1]).toEqual([
      "/a",
      `~${formatNumber(2 * DAYS)} (estimate)`,
    ]);
    expect(body).toContain("Estimates are marked");
  });

  test("R35: requests outside the four classes fill an other column, so the row adds up to the day's total", async () => {
    const seed = {
      site: SITE,
      from: FROM,
      to: TO,
      extraRows: [
        { value: "201", requests: 1 },
        { value: "499", requests: 2 },
        { value: "520", requests: 4 },
        { value: "101", requests: 8 },
        { value: "0", requests: 16 },
        { value: "1000", requests: 32 },
        { value: "99", requests: 64 },
        { value: "other", requests: 128, other: true },
      ],
    };
    seedStatuses(fx.store, seed);
    const { body } = await get();
    const day = statusRows(body).get("2023-12-20") ?? [];
    const one = (cls: 2 | 3 | 4 | 5) => expectedClass(seed, cls, "2023-12-20", "2023-12-21");
    // 201 is 2xx, 499 is 4xx, 520 is 5xx; the rest (101, 0, 1000, 99, other) is 8+16+32+64+128.
    expect(day).toEqual([
      formatNumber(one(2) + 1),
      formatNumber(one(3)),
      formatNumber(one(4) + 2),
      formatNumber(one(5) + 4),
      formatNumber(8 + 16 + 32 + 64 + 128),
    ]);
    // The row adds up to the day's stored total: the six codes plus every extra row.
    const total = ([2, 3, 4, 5] as const).reduce((a, c) => a + one(c), 0) + 255;
    expect(day.reduce((a, c) => a + cellNumber(c), 0)).toBe(total);
    expect(section(body, "status")).toContain('class="bar seg cother"');
  });

  test("R35: monthly class figures over 181 days match the seed per month and class", async () => {
    const seed = { site: SITE, from: new Date("2023-07-01T00:00:00Z"), to: TO };
    seedStatuses(fx.store, seed);
    const { body } = await get(`/site/${SITE}?range=custom&from=2023-07-18&to=2024-01-14`);
    const table = rows(section(body, "status"));
    expect(table[0]?.[0]).toBe("Month (UTC)");
    const bounds: [string, string, string][] = [
      ["2023-07", "2023-07-18", "2023-08-01"],
      ["2023-08", "2023-08-01", "2023-09-01"],
      ["2023-09", "2023-09-01", "2023-10-01"],
      ["2023-10", "2023-10-01", "2023-11-01"],
      ["2023-11", "2023-11-01", "2023-12-01"],
      ["2023-12", "2023-12-01", "2024-01-01"],
      ["2024-01", "2024-01-01", "2024-01-14"],
    ];
    expect(table.slice(1).map((r) => r[0])).toEqual(bounds.map((b) => b[0]));
    for (const [month, from, to] of bounds) {
      const cells = table.find((r) => r[0] === month) ?? [];
      for (const [index, cls] of ([2, 3, 4, 5] as const).entries()) {
        expect(cellNumber(cells[index + 1])).toBe(expectedClass(seed, cls, from, to));
      }
      expect(cellNumber(cells[5])).toBe(0);
    }
  });

  test("R40: a range with no whole day due says so in each section and fixes the intro", async () => {
    const { response, body } = await get(`/site/${SITE}?range=24h`);
    expect(response.status).toBe(200);
    for (const id of ["status", "paths-404", "paths-5xx"]) {
      expect(section(body, id)).toContain(NOT_DUE_NOTE);
      expect(section(body, id)).not.toContain(NO_DATA_NOTE);
    }
    expect(section(body, "errors")).toContain("nothing to show below");
    expect(section(body, "errors")).not.toContain("hold no figures");
  });

  test("R31: a range of 180 days is one bar per day and one of 181 days is one bar per month", async () => {
    seedStatuses(fx.store, { site: SITE, from: new Date("2023-07-01T00:00:00Z"), to: TO });
    const at = async (first: string) =>
      rows(
        section(
          (await get(`/site/${SITE}?range=custom&from=${first}&to=2024-01-14`)).body,
          "status",
        ),
      );
    const daily = await at("2023-07-19");
    expect(daily[0]?.[0]).toBe("Day (UTC)");
    expect(daily).toHaveLength(1 + 180);
    const monthly = await at("2023-07-18");
    expect(monthly[0]?.[0]).toBe("Month (UTC)");
    expect(monthly.slice(1).map((r) => r[0])).toEqual([
      "2023-07",
      "2023-08",
      "2023-09",
      "2023-10",
      "2023-11",
      "2023-12",
      "2024-01",
    ]);
    // The range starts on the 18th, so July is cut and its figure is partial.
    expect(monthly[1]?.[1]).toContain("(partial)");
  });

  test("R42: a source whose latest run failed with a limits refusal says the plan lacks it, and the rest of the page renders", async () => {
    const now = fx.clock.now();
    seedPaths("path_404", [{ value: "/a", perDay: 2 }]);
    fx.run({
      dataset: "daily_statuses",
      outcome: "failed",
      reason: refusedReason("disabled", now),
    });
    fx.run({
      dataset: "daily_paths_5xx",
      outcome: "failed",
      reason: refusedReason("field-unavailable", now),
    });
    const { response, body } = await get();
    expect(response.status).toBe(200);
    expect(section(body, "status")).toContain(UNAVAILABLE_NOTE);
    expect(section(body, "paths-5xx")).toContain(UNAVAILABLE_NOTE);
    expect(section(body, "paths-404")).not.toContain(UNAVAILABLE_NOTE);
    expect(rows(section(body, "paths-404"))[1]?.[0]).toBe("/a");
    expect(section(body, "traffic")).toContain("<table>");
  });

  test("R42: an unknown dataset reads as unavailable; another failure or a newer success does not", async () => {
    const now = fx.clock.now();
    fx.run({
      dataset: "daily_statuses",
      outcome: "failed",
      reason: refusedReason("unknown-dataset", now),
    });
    fx.run({ dataset: "daily_paths_404", outcome: "failed", reason: "limits discovery: timeout" });
    fx.run({
      dataset: "daily_paths_5xx",
      outcome: "failed",
      reason: refusedReason("disabled", now),
    });
    fx.run({
      dataset: "daily_paths_5xx",
      outcome: "ok",
      endedAt: new Date(now.getTime() + 60_000).toISOString(),
    });
    const { body } = await get();
    expect(section(body, "status")).toContain(UNAVAILABLE_NOTE);
    expect(section(body, "paths-404")).toContain(NO_DATA_NOTE);
    expect(section(body, "paths-404")).not.toContain(UNAVAILABLE_NOTE);
    expect(section(body, "paths-5xx")).toContain(NO_DATA_NOTE);
  });

  test("R42: the reasons collection writes for a refused dataset are the ones reporting detects", () => {
    const now = fx.clock.now();
    for (const kind of [
      "disabled",
      "field-unavailable",
      "unknown-dataset",
      "no-history",
    ] as const) {
      expect(isPlanRefusal(refusedReason(kind, now))).toBe(true);
    }
    expect(isPlanRefusal("limits discovery: timeout")).toBe(false);
    expect(isPlanRefusal("httpRequestsAdaptiveGroups cannot be queried: too-old")).toBe(false);
    expect(isPlanRefusal(null)).toBe(false);
  });

  test("R52: hostile paths in the 404 and the 5xx lists are escaped", async () => {
    seedPaths("path_404", [{ value: `/x${SCRIPTY}`, perDay: 5 }]);
    seedPaths("path_5xx", [{ value: `/y${SCRIPTY}`, perDay: 5 }]);
    const { body } = await get();
    expect(await elementCount(body, "script:not([src])")).toBe(0);
    for (const id of ["paths-404", "paths-5xx"]) {
      expect(await rowHeadElements(body, `#${id}`)).toEqual({ extra: 0, bars: 1 });
      let text = "";
      await new HTMLRewriter()
        .on(`#${id} th[scope=row]`, {
          text(chunk) {
            text += chunk.text;
          },
        })
        .transform(new Response(body))
        .text();
      expect(text).toContain("&lt;script&gt;alert(1)&lt;/script&gt;&quot;&#39;");
    }
  });
});
