import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { FakeClock } from "../collection/fakes";
import { PREVIEW_SITES, PREVIEW_WATCHED, seedPreview } from "../preview-seed";
import { CSS } from "./assets";
import { type Fixture, fixture, request } from "./test-support";

let fx: Fixture;
// One seed for the whole file, of 61 days: the 30-day range and the one before it in full, and
// enough months for the 12-month files to have figures to check. Seeding is the slow part, and
// every test here only reads.
// A test that needs another time brings its own clock and leaves the shared one alone.
beforeAll(() => {
  fx = fixture();
  seedPreview(fx.store, fx.clock.now(), 1, 61);
});
afterAll(() => fx.close());

async function csv(site: string, query: string, clock: FakeClock = fx.clock): Promise<string> {
  const handler = fx.handler({
    sites: PREVIEW_SITES,
    watchedPaths: PREVIEW_WATCHED,
    clock,
  });
  const response = handler(request(`/site/${site}?${query}&format=csv`));
  expect(response.status).toBe(200);
  return await response.text();
}

describe("figures", () => {
  // One test per site, tab and range, each rendering one to three files, so no test does it all.
  let figures = 0;
  for (const site of PREVIEW_SITES) {
    for (const tab of ["traffic", "pages", "health"]) {
      for (const range of ["30d", "12m"]) {
        test(`R173: no figure cell of the ${tab} files of ${site} on ${range} has float noise: at most 3 decimals`, async () => {
          for (const measure of tab === "traffic" ? ["visits", "speed", "notfound"] : ["visits"]) {
            const text = await csv(site, `tab=${tab}&range=${range}&measure=${measure}`);
            for (const line of text.split("\r\n")) {
              for (const cell of line.split(",")) {
                if (!/^-?\d+\.\d+/.test(cell)) continue;
                figures++;
                expect(cell).toMatch(/^-?\d+(\.\d{1,3})?( ?%| s| ms)?$/);
              }
            }
          }
        });
      }
    }
  }
  // Runs after the tests above (one file runs its tests in order), so they did meet decimals.
  test("R173: the float noise tests met figures with decimals", () => {
    expect(figures).toBeGreaterThan(0);
  });

  test("R173: the Health Speed block holds the page's buckets: one row per month on 12 months", async () => {
    const text = await csv("tool.example.com", "tab=health&range=12m");
    const speed = text.split("\r\n\r\n").find((b) => b.startsWith("Speed\r\n")) ?? "";
    const [, header, ...rows] = speed.split("\r\n").filter((l) => l !== "");
    expect(header).toBe("month,loading_speed_s,responsiveness_ms,layout_shift");
    expect(rows.length).toBeGreaterThanOrEqual(12);
    for (const row of rows) expect(row).toMatch(/^\d{4}-\d{2},/);
  });

  test("R172: below 700 px the actions wrapper is display: contents, with the rule that beats the desktop one", () => {
    expect(CSS).toContain(".site-header > .header-actions { display: contents; }");
  });
});

function blockOf(text: string, title: string): string[][] {
  const part = text.split("\r\n\r\n").find((b) => b.startsWith(`${title}\r\n`)) ?? "";
  return part
    .split("\r\n")
    .filter((l) => l !== "")
    .slice(1)
    .map((l) => l.split(","));
}

async function page(site: string, query: string, clock: FakeClock = fx.clock): Promise<string> {
  const handler = fx.handler({ sites: PREVIEW_SITES, watchedPaths: PREVIEW_WATCHED, clock });
  return await handler(request(`/site/${site}?${query}`)).text();
}

describe("agreement with the page", () => {
  test("R173: the Devices and Browsers blocks hold the shares the page's bar shows", async () => {
    const text = await csv("example.com", "range=30d");
    const body = await page("example.com", "range=30d");
    for (const [id, title] of [
      ["devices", "Devices"],
      ["browsers", "Browsers"],
    ] as const) {
      const section = new RegExp(`<section id="${id}"[\\s\\S]*?</section>`).exec(body)?.[0] ?? "";
      const legend = [...section.matchAll(/<\/span>([^<]*?) <strong>(\d+)%<\/strong>/g)].map(
        (m) => [m[1] ?? "", m[2] ?? ""],
      );
      expect(legend.length).toBeGreaterThan(0);
      const rows = blockOf(text, title).slice(1);
      expect(rows.map((r) => [r[0], r[2]])).toEqual(legend);
    }
  });

  test("R173: the Pages file writes the page's views, its marks and the paired figures the change rests on", async () => {
    const text = await csv("example.com", "tab=pages&range=30d");
    const body = await page("example.com", "tab=pages&range=30d");
    const [header, ...rows] = blockOf(text, "Pages");
    expect(header).toEqual([
      "rank",
      "path",
      "page_views",
      "estimate",
      "partial",
      "paired_now",
      "paired_before",
      "change_estimate",
      "change_partial",
    ]);
    const shown = [
      ...body.matchAll(/<span class="c-views">[\s\S]*?<span class="num">~?([\d,]+)</g),
    ];
    expect(shown.length).toBeGreaterThan(0);
    for (const [i, m] of shown.entries()) {
      expect(rows[i]?.[2]).toBe((m[1] ?? "").replaceAll(",", ""));
    }
    const first = rows[0] ?? [];
    const change = Math.round(((Number(first[5]) - Number(first[6])) / Number(first[6])) * 100);
    expect(body).toContain(`${Math.abs(change)}%`);
  });

  test("R173: the bucket that is not over yet is marked partial, as the page says so far", async () => {
    // Half past twelve: today is a bucket that is still running.
    const later = new FakeClock();
    await later.sleep(30 * 60_000);
    expect(later.now().getTime()).toBe(fx.clock.now().getTime() + 30 * 60_000);
    const text = await csv("example.com", "range=30d", later);
    const body = await page("example.com", "range=30d", later);
    expect(body).toContain("so far");
    const rows = blockOf(text, "Visits per day");
    expect(rows[rows.length - 1]?.slice(2, 4)).toEqual(["", "1"]);
    expect(rows[1]?.[3]).toBe("");
    expect(blockOf(text, "Measures")[0]).toEqual([
      "measure",
      "unit",
      "value",
      "earlier_value",
      "estimate",
      "partial",
      "earlier_estimate",
      "earlier_partial",
    ]);
  });

  test("R173: the file name holds the range's first and last UTC day, an end day included", async () => {
    const handler = fx.handler({ sites: PREVIEW_SITES });
    const response = handler(request("/site/example.com?range=7d&end=2023-12-20&format=csv"));
    const disposition = response.headers.get("content-disposition") ?? "";
    expect(disposition).toMatch(
      /^attachment; filename="example\.com-traffic-\d{4}-\d{2}-\d{2}-to-2023-12-20\.csv"$/,
    );
  });

  test("R173: Health opens with the chart's buckets and ends with the checks as figures", async () => {
    const text = await csv("example.com", "tab=health");
    const titles = text.split("\r\n\r\n").map((b) => b.split("\r\n")[0]);
    expect(titles[0]).toBe("Answers per day");
    expect(titles[titles.length - 1]).toBe("Checks");
    const [header, ...rows] = blockOf(text, "Checks");
    expect(header).toEqual(["check", "state", "value", "unit"]);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row[1]).toMatch(/^(Good|Warning|Bad|Not measured|[A-Za-z ]+)$/);
      expect(row[2] ?? "").toMatch(/^(-?\d+(\.\d+)?)?$/);
    }
    // A check with a number on its card carries it, with its unit.
    const notFound = rows.find((r) => r[0]?.startsWith("Pages not found"));
    expect(notFound?.[2]).toMatch(/^\d+(\.\d+)?$/);
    expect(notFound?.[3]).toBe("pct");
    const speed = rows.find((r) => r[0]?.startsWith("Loading speed"));
    expect(speed?.[2]).toMatch(/^\d+(\.\d+)?$/);
    expect(speed?.[3]).toBe("s");
    // A check with no single number leaves its value empty.
    const watched = rows.find((r) => r[0] === "Watched paths");
    expect(watched?.[2]).toBe("");
  });
});
