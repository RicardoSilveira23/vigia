import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { hourIso } from "../collection/store";
import { DAY_MS, HOUR_MS } from "../collection/window";
import { NO_DATA_NOTE, UNAVAILABLE_NOTE } from "./breakdowns";
import { renderChart } from "./chart";
import { NOT_DUE_NOTE } from "./errors";
import {
  expectedBucket,
  type Measure,
  type SeedOptions,
  seedBreakdown,
  seedTraffic,
  seedVitals,
  vitalsFigure,
} from "./seed";
import { NO_DATA, NOT_YET, type Point } from "./series";
import {
  formatBytes,
  MONTH_NOTE,
  median,
  metricRefused,
  NO_THRESHOLD_NOTE,
  NO_VITALS_NOTE,
  UNIT_NOTE,
} from "./speed";
import { type Fixture, fixture, getTabsWithSections } from "./test-support";
import { ESTIMATE_NOTE } from "./traffic";

// The fake clock starts at 2024-01-15T12:00:00Z. The default range (30 days) is the days
// 2023-12-17 up to 2024-01-15; the days due are those before 2024-01-14.
const FROM = new Date("2023-12-17T00:00:00Z");
const TO = new Date("2024-01-14T00:00:00Z");
const YEAR_FROM = new Date("2023-01-01T00:00:00Z");
const SITE = "example.com";
const SCRIPTY = `<script>alert(1)</script>"'`;

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

async function get(path = `/site/${SITE}`) {
  return getTabsWithSections(fx, path, ["health", "traffic"]);
}

function section(markup: string, id: string): string {
  return new RegExp(`<section id="${id}">[\\s\\S]*?</section>`).exec(markup)?.[0] ?? "";
}

function rows(markup: string): string[][] {
  return [...markup.matchAll(/<tr>(.*?)<\/tr>/g)].map((m) =>
    [...(m[1] ?? "").matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map((c) =>
      (c[1] ?? "").replace(/<time datetime="([^"]*)">[^<]*<\/time>/g, "$1"),
    ),
  );
}

/** The table rows of a markup, by the label in the first column. */
function table(markup: string): Map<string, string> {
  return new Map(
    rows(markup)
      .slice(1)
      .map((r) => [r[0] ?? "", r[1] ?? ""]),
  );
}

/** The part of the vitals section that belongs to the metric whose heading starts with `title`. */
function metric(body: string, title: string): string {
  const parts = section(body, "vitals").split("<h3>");
  return parts.find((p) => p.startsWith(title)) ?? "";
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

function traffic(extra: Partial<SeedOptions> = {}): SeedOptions {
  const options = { sites: [SITE], from: FROM, to: TO, ...extra };
  seedTraffic(fx.store, options);
  return options;
}

function days(from: Date, to: Date): string[] {
  const out: string[] = [];
  for (let t = from.getTime(); t < to.getTime(); t += DAY_MS)
    out.push(hourIso(new Date(t)).slice(0, 10));
  return out;
}

function monthsOf(from: string, to: string): string[] {
  const out: string[] = [];
  for (const d of days(new Date(`${from}T00:00:00Z`), new Date(`${to}T00:00:00Z`))) {
    if (!out.includes(d.slice(0, 7))) out.push(d.slice(0, 7));
  }
  return out;
}

/** The bytes shown for a bucket: the seed's sum, in its own readable unit. */
function bytesText(options: SeedOptions, _keys: readonly string[], key: string): string {
  return formatBytes(expectedBucket(options, SITE, "bytes", key) ?? 0);
}

/** Writes the 24 hours of a day with the same figures every hour. */
function writeDay(day: string, requests: number, cachedRequests: number, bytes: number): void {
  for (let h = 0; h < 24; h++) {
    fx.store.writeHourly(
      [
        {
          site: SITE,
          hour: hourIso(new Date(Date.parse(`${day}T00:00:00Z`) + h * HOUR_MS)),
          requests,
          pageViews: 0,
          visits: 0,
          bytes,
          cachedRequests,
        },
      ],
      undefined,
    );
  }
}

function ratioText(options: SeedOptions, key: string): string {
  const get = (m: Measure) => expectedBucket(options, SITE, m, key) ?? 0;
  return `${((get("cachedRequests") / get("requests")) * 100).toFixed(1)}%`;
}

describe("Speed and cache", () => {
  test("R37: bytes served per day match the seed, in one readable unit", async () => {
    const options = traffic();
    const { response, body } = await get();
    expect(response.status).toBe(200);
    const keys = days(FROM, TO);
    const shown = table(section(body, "bytes"));
    for (const day of ["2023-12-17", "2023-12-20", "2024-01-13"]) {
      expect(shown.get(day)).toBe(bytesText(options, keys, day));
    }
    expect(shown.get("2024-01-14")).toBe(NO_DATA);
    expect(section(body, "bytes")).toContain("<svg");
    expect(section(body, "bytes")).toContain("Decimal units");
    expect(section(body, "bytes")).toContain(" MB");
  });

  test("R37: cache hit ratio per day is cached requests over requests", async () => {
    const options = traffic();
    const { body } = await get();
    const shown = table(section(body, "cache-ratio"));
    for (const day of ["2023-12-17", "2023-12-20", "2024-01-13"]) {
      expect(shown.get(day)).toBe(ratioText(options, day));
    }
    expect(section(body, "cache-ratio")).toContain("<svg");
  });

  test("R37: a day with zero requests is a gap for the ratio, not 0% and not NaN", async () => {
    traffic({ missingDays: ["2023-12-25"] });
    for (let h = 0; h < 24; h++) {
      fx.store.writeHourly(
        [
          {
            site: SITE,
            hour: hourIso(new Date(Date.parse("2023-12-25T00:00:00Z") + h * HOUR_MS)),
            requests: 0,
            pageViews: 0,
            visits: 0,
            bytes: 0,
            cachedRequests: 0,
          },
        ],
        undefined,
      );
    }
    const { response, body } = await get();
    expect(response.status).toBe(200);
    const ratio = table(section(body, "cache-ratio"));
    expect(ratio.get("2023-12-25")).toBe(NO_DATA);
    expect(ratio.get("2023-12-24")).toMatch(/^\d+\.\d%$/);
    expect(table(section(body, "bytes")).get("2023-12-25")).toBe("0 B");
    expect(body).not.toContain("NaN");
    expect(body).not.toContain("Infinity");
    expect(section(body, "cache-ratio")).toContain('class="gap"');
  });

  test("R37: a day with no stored hour is a gap for bytes and ratio, not zero", async () => {
    traffic({ missingDays: ["2023-12-25"] });
    const { body } = await get();
    expect(table(section(body, "bytes")).get("2023-12-25")).toBe(NO_DATA);
    expect(table(section(body, "cache-ratio")).get("2023-12-25")).toBe(NO_DATA);
  });

  test("R37: bytes and ratio per month beyond 180 days sum the stored hours", async () => {
    const options = traffic({ from: YEAR_FROM, to: TO });
    const { body } = await get(`/site/${SITE}?range=12m`);
    const keys = monthsOf("2023-01-01", "2024-01-14");
    const bytes = table(section(body, "bytes"));
    const ratio = table(section(body, "cache-ratio"));
    for (const month of ["2023-06", "2023-11"]) {
      expect(bytes.get(month)).toBe(bytesText(options, keys, month));
      expect(ratio.get(month)).toBe(ratioText(options, month));
    }
    expect([...bytes.keys()]).toContain("2023-06");
    expect([...bytes.keys()].every((k) => /^\d{4}-\d{2}$/.test(k))).toBe(true);
    expect(bytes.get("2023-12")).toContain("MB");
    expect(section(body, "bytes")).toContain("per month");
  });

  test("R37: the cache statuses of the range as a table with requests and share", async () => {
    seedBreakdown(fx.store, {
      site: SITE,
      breakdown: "cache",
      from: FROM,
      to: TO,
      values: [
        { value: "hit", perDay: 30 },
        { value: "miss", perDay: 10 },
        { value: "", perDay: 0 },
      ],
      otherPerDay: 5,
    });
    const { body } = await get();
    const listed = rows(section(body, "cache-status")).slice(1);
    expect(listed[0]).toEqual(["Served from cache (hit)", "840", "66.7%"]);
    expect(listed[1]).toEqual(["Fetched from your site (miss)", "280", "22.2%"]);
    expect(listed.map((r) => r[0])).toContain('<em class="own">(empty)</em>');
    expect(listed.map((r) => r[0])).toContain('<em class="own">other</em>');
  });

  test("R37: cache statuses with no stored day say so", async () => {
    const { body } = await get();
    expect(section(body, "cache-status")).toContain(NO_DATA_NOTE);
  });

  test("R37: the four percentiles per day match the seed, timings converted from microseconds", async () => {
    seedVitals(fx.store, { site: SITE, from: FROM, to: TO });
    const { body } = await get();
    const day = "2023-12-20";
    const f = vitalsFigure(SITE, day);
    expect(table(metric(body, "Loading speed")).get(day)).toBe(`${(f.lcpUs / 1e6).toFixed(2)} s`);
    expect(table(metric(body, "Responsiveness")).get(day)).toBe(`${Math.round(f.inpUs / 1e3)} ms`);
    expect(table(metric(body, "Visual stability")).get(day)).toBe(f.clsP75.toFixed(3));
    expect(table(metric(body, "Page load time")).get(day)).toBe(
      `${(f.pageLoadUs / 1e6).toFixed(2)} s`,
    );
    expect(table(metric(body, "Page load time")).get("2024-01-14")).toBe(NOT_YET);
    expect(section(body, "vitals")).toContain(UNIT_NOTE);
    expect(section(body, "vitals")).not.toContain(MONTH_NOTE);
  });

  test("R37: the good thresholds are drawn for LCP, INP and CLS and none for page load time", async () => {
    seedVitals(fx.store, { site: SITE, from: FROM, to: TO });
    const { body } = await get();
    const line = '<line class="threshold"';
    expect(metric(body, "Loading speed")).toContain(line);
    expect(metric(body, "Loading speed")).toContain("Good: 2.5 s");
    expect(metric(body, "Responsiveness")).toContain(line);
    expect(metric(body, "Responsiveness")).toContain("Good: 200 ms");
    expect(metric(body, "Visual stability")).toContain(line);
    expect(metric(body, "Visual stability")).toContain("Good: 0.1");
    const load = metric(body, "Page load time");
    expect(load).not.toContain('class="threshold"');
    expect(load).toContain(NO_THRESHOLD_NOTE);
    expect(load).toContain("<svg");
    expect(await elementCount(section(body, "vitals"), "line.threshold")).toBe(3);
  });

  test("R37: the percentiles per month are the median of the daily values, and the page says so", async () => {
    seedVitals(fx.store, { site: SITE, from: YEAR_FROM, to: TO });
    const { body } = await get(`/site/${SITE}?range=12m`);
    const month = "2023-06";
    const perDay = days(new Date("2023-06-01T00:00:00Z"), new Date("2023-07-01T00:00:00Z")).map(
      (d) => vitalsFigure(SITE, d),
    );
    const mid = (values: number[]) => {
      const s = [...values].sort((a, b) => a - b);
      return s.length % 2 === 1
        ? (s[(s.length - 1) / 2] ?? 0)
        : ((s[s.length / 2 - 1] ?? 0) + (s[s.length / 2] ?? 0)) / 2;
    };
    expect(table(metric(body, "Loading speed")).get(month)).toBe(
      `${(mid(perDay.map((f) => f.lcpUs)) / 1e6).toFixed(2)} s`,
    );
    expect(table(metric(body, "Responsiveness")).get(month)).toBe(
      `${Math.round(mid(perDay.map((f) => f.inpUs)) / 1e3)} ms`,
    );
    expect(table(metric(body, "Visual stability")).get(month)).toBe(
      mid(perDay.map((f) => f.clsP75)).toFixed(3),
    );
    expect(table(metric(body, "Page load time")).get(month)).toBe(
      `${(mid(perDay.map((f) => f.pageLoadUs)) / 1e6).toFixed(2)} s`,
    );
    expect(section(body, "vitals")).toContain(MONTH_NOTE);
  });

  test("R37: a day Cloudflare reported nothing for is a gap in the vitals, not zero", async () => {
    seedVitals(fx.store, { site: SITE, from: FROM, to: TO, emptyDays: ["2023-12-25"] });
    const { body } = await get();
    expect(table(metric(body, "Loading speed")).get("2023-12-25")).toBe(NO_DATA);
    expect(table(metric(body, "Loading speed")).get("2023-12-24")).toMatch(/ s$/);
  });

  test("R37: unit formatting uses decimal units at the boundaries", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(999)).toBe("999 B");
    expect(formatBytes(1000)).toBe("1 kB");
    expect(formatBytes(1500)).toBe("1.5 kB");
    expect(formatBytes(999_999)).toBe("1 MB");
    expect(formatBytes(1_500_000)).toBe("1.5 MB");
    expect(formatBytes(999_000_000)).toBe("999 MB");
    expect(formatBytes(1_000_000_000)).toBe("1 GB");
    expect(formatBytes(2_500_000_000)).toBe("2.5 GB");
    expect(formatBytes(1_234_000_000_000)).toBe("1234 GB");
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
  });

  test("R42: a site without browser data says so and the rest of the page renders", async () => {
    traffic();
    const { response, body } = await get();
    expect(response.status).toBe(200);
    expect(section(body, "vitals")).toContain(NO_VITALS_NOTE);
    expect(NO_VITALS_NOTE).toBe(
      "No browser-measured data has been stored for this site (it may have no browser-analytics tag).",
    );
    expect(section(body, "vitals")).not.toContain(UNAVAILABLE_NOTE);
    expect(section(body, "vitals")).not.toContain("<svg");
    expect(section(body, "bytes")).toContain("<svg");
    expect(section(body, "cache-ratio")).toContain("<svg");
    expect(section(body, "traffic")).toContain("<svg");
  });

  test("R42: vitals recorded as unavailable say the plan does not provide them", async () => {
    traffic();
    fx.run({ dataset: "browser_vitals", reason: `${SITE}: unavailable (no plan)` });
    const { body } = await get();
    expect(section(body, "vitals")).toContain(UNAVAILABLE_NOTE);
    expect(section(body, "vitals")).not.toContain(NO_VITALS_NOTE);
    expect(section(body, "vitals")).not.toContain("browser-analytics tag");
    expect(section(body, "bytes")).toContain("<svg");
  });

  test("R42: a vitals part refused for the site says the plan does not provide those metrics", async () => {
    traffic();
    seedVitals(fx.store, { site: SITE, from: FROM, to: TO, nullMetrics: ["lcp", "inp", "cls"] });
    fx.run({ dataset: "browser_vitals", reason: `${SITE}: LCP, INP, CLS unavailable (no access)` });
    const vitals = section((await get()).body, "vitals");
    const blocks = vitals.split("<h3>").slice(1);
    expect(blocks).toHaveLength(4);
    for (const block of blocks.slice(0, 3)) {
      expect(block).toContain(UNAVAILABLE_NOTE);
      expect(block).not.toContain("<svg");
    }
    expect(blocks[3]).toStartWith("Page load time");
    expect(blocks[3]).toContain("<svg");
    expect(blocks[3]).not.toContain(UNAVAILABLE_NOTE);
  });

  test("R42: a metric the plan does not offer says so in its own block", async () => {
    traffic();
    seedVitals(fx.store, { site: SITE, from: FROM, to: TO, nullMetrics: ["inp"] });
    fx.run({ dataset: "browser_vitals", reason: "INP unavailable: field not offered" });
    const blocks = section((await get()).body, "vitals")
      .split("<h3>")
      .slice(1);
    expect(blocks.map((b) => b.includes(UNAVAILABLE_NOTE))).toEqual([false, true, false, false]);
    expect(blocks.filter((b) => b.includes("<svg"))).toHaveLength(3);
  });

  test("R42: a plan that offers no vitals metric says the plan does not provide them", async () => {
    traffic();
    fx.run({
      dataset: "browser_vitals",
      outcome: "failed",
      reason: "LCP: rumWebVitalsEventsAdaptiveGroups cannot be queried: disabled",
    });
    const vitals = section((await get()).body, "vitals");
    expect(vitals).toContain(UNAVAILABLE_NOTE);
    expect(vitals).not.toContain(NO_VITALS_NOTE);
  });

  test("R42: refused metrics say so when nothing at all is measured in the range", async () => {
    traffic();
    seedVitals(fx.store, { site: SITE, from: FROM, to: TO, emptyDays: days(FROM, TO) });
    fx.run({ dataset: "browser_vitals", reason: `${SITE}: LCP, INP, CLS unavailable (no access)` });
    const blocks = section((await get()).body, "vitals")
      .split("<h3>")
      .slice(1);
    expect(blocks.map((b) => b.includes(UNAVAILABLE_NOTE))).toEqual([true, true, true, false]);
    expect(blocks[3]).toContain(NO_DATA_NOTE);
  });

  test("R42: a whole-site refusal marks every metric, and stored values keep their chart", async () => {
    traffic();
    seedVitals(fx.store, { site: SITE, from: FROM, to: TO, nullMetrics: ["lcp", "inp", "cls"] });
    const inner = `browser vitals: ${SITE}: LCP, INP, CLS unavailable (r1); ${SITE}: page load time unavailable (r2)`;
    fx.run({ dataset: "browser_vitals", reason: `${SITE}: unavailable (${inner})` });
    const blocks = section((await get()).body, "vitals")
      .split("<h3>")
      .slice(1);
    expect(blocks.map((b) => b.includes(UNAVAILABLE_NOTE))).toEqual([true, true, true, false]);
    expect(blocks[3]).toContain("<svg");
  });

  test("R42: another site's note does not mark this site's metrics", async () => {
    traffic();
    seedVitals(fx.store, { site: SITE, from: FROM, to: TO, nullMetrics: ["lcp"] });
    fx.run({ dataset: "browser_vitals", reason: `www.${SITE}: LCP unavailable (x)` });
    const vitals = section((await get()).body, "vitals");
    expect(vitals).not.toContain(UNAVAILABLE_NOTE);
    expect(metricRefused(`www.${SITE}: LCP unavailable (x)`, SITE, "LCP")).toBe(false);
  });

  test("R42: a site without a tag keeps the missing-tag note beside an all-site refusal", async () => {
    traffic();
    fx.run({ dataset: "browser_vitals", reason: "LCP unavailable: field not offered" });
    const blocks = section((await get()).body, "vitals")
      .split("<h3>")
      .slice(1);
    expect(blocks.map((b) => b.includes(UNAVAILABLE_NOTE))).toEqual([true, false, false, false]);
    for (const block of blocks.slice(1)) expect(block).toContain(NO_VITALS_NOTE);
  });

  test("R42: run notes name a refused metric for one site or for all", () => {
    const notes = `${SITE}: LCP, INP, CLS unavailable (x); blog.${SITE}: unavailable (y); page load time unavailable: z`;
    expect(metricRefused(notes, SITE, "LCP")).toBe(true);
    expect(metricRefused(notes, SITE, "CLS")).toBe(true);
    expect(metricRefused(notes, SITE, "page load time")).toBe(true);
    expect(metricRefused(`${SITE}: LCP unavailable (x)`, SITE, "INP")).toBe(false);
    expect(metricRefused(notes, `blog.${SITE}`, "LCP")).toBe(true);
    expect(metricRefused(`${SITE}: LCP unavailable (x)`, `blog.${SITE}`, "LCP")).toBe(false);
    expect(metricRefused(null, SITE, "LCP")).toBe(false);
  });

  test("R42: vitals days with no figure at all say no data is stored", async () => {
    traffic();
    seedVitals(fx.store, {
      site: SITE,
      from: FROM,
      to: TO,
      emptyDays: days(FROM, TO),
    });
    const { body } = await get();
    expect(section(body, "vitals")).toContain(NO_DATA_NOTE);
    expect(section(body, "vitals")).not.toContain("<svg");
  });

  test("R39: before any whole day is due the sections say so", async () => {
    const { body } = await get(`/site/${SITE}?range=24h`);
    expect(section(body, "vitals")).toContain(NOT_DUE_NOTE);
    expect(section(body, "cache-status")).toContain(NOT_DUE_NOTE);
  });

  test("R52: a cache status with markup is escaped and appears as text", async () => {
    seedBreakdown(fx.store, {
      site: SITE,
      breakdown: "cache",
      from: FROM,
      to: TO,
      values: [
        { value: SCRIPTY, perDay: 5 },
        { value: "hit", perDay: 7 },
      ],
    });
    const { body } = await get();
    expect(await elementCount(body, "script:not([src])")).toBe(0);
    expect(await elementCount(body, "#cache-status th[scope=row] *")).toBe(0);
    let text = "";
    await new HTMLRewriter()
      .on("#cache-status th[scope=row]", {
        text(chunk) {
          text += chunk.text;
        },
      })
      .transform(new Response(body))
      .text();
    expect(text).toContain("&lt;script&gt;alert(1)&lt;/script&gt;&quot;&#39;");
  });

  test("R39: bytes and ratio with hours due but none stored show gaps, not the not-due note", async () => {
    traffic({ to: new Date("2024-01-10T00:00:00Z") });
    const { response, body } = await get(`/site/${SITE}?range=24h`);
    expect(response.status).toBe(200);
    for (const id of ["bytes", "cache-ratio"]) {
      const part = section(body, id);
      expect(part).not.toContain(NOT_DUE_NOTE);
      expect(part).toContain("<svg");
      expect(part).toContain('class="gap"');
      expect([...table(part).values()]).toContain(NO_DATA);
    }
    expect(section(body, "vitals")).toContain(NOT_DUE_NOTE);
    expect(section(body, "speed")).not.toContain("nothing to show below");
  });

  test("R37: the threshold label stays inside the chart when no bar reaches the threshold", () => {
    const point = (i: number, value: number): Point => ({
      key: `2024-01-0${i}`,
      label: `2024-01-0${i}`,
      value,
      estimate: false,
      partial: false,
      pending: false,
    });
    const svg = renderChart({
      title: "t",
      description: "d",
      points: [point(1, 1), point(2, 2), point(3, 3)],
      threshold: { value: 10, label: "good: 10" },
    }).toString();
    // R102: the label is text over the plot, at the line's height in whole percents; it sits above the line.
    const label = /<span class="threshold-label at-(\d+)">good: 10<\/span>/.exec(svg);
    const line = /<line class="threshold"[^>]* y1="([\d.]+)"/.exec(svg);
    expect(label).not.toBeNull();
    expect(line).not.toBeNull();
    const [labelAt, lineY] = [Number(label?.[1]), Number(line?.[1])];
    expect(lineY).toBeGreaterThan(8);
    expect(labelAt).toBe(Math.round((lineY / 184) * 100));
    // Like with like, in CSS px: at a plot 600 px wide (a 1280 px page) a viewBox unit is 600/640 px, and
    // the 16 px label sits above the line, so the line is at least 16 px down the plot.
    expect(lineY * (600 / 640)).toBeGreaterThanOrEqual(16);
    const heights = [...svg.matchAll(/<rect class="bar"[^>]* height="([\d.]+)"/g)].map((m) =>
      Number(m[1]),
    );
    expect(heights.length).toBe(3);
    expect(Math.max(...heights)).toBeLessThan(184 * (3 / 20) + 0.1);
  });

  test("R37: a small bucket is written in its own unit next to a large one, never as zero", async () => {
    traffic({ missingDays: ["2023-12-25", "2023-12-26", "2023-12-27"] });
    writeDay("2023-12-25", 10, 5, 150);
    writeDay("2023-12-26", 10, 5, 2_000_000_000);
    writeDay("2023-12-27", 10, 5, 1);
    const { body } = await get();
    const bytes = table(section(body, "bytes"));
    expect(bytes.get("2023-12-25")).toBe("3.6 kB");
    expect(bytes.get("2023-12-26")).toBe("48 GB");
    expect(bytes.get("2023-12-27")).toBe("24 B");
    expect(section(body, "bytes")).toContain('data-label="Mon 25 Dec 2023: 3.6 kB"');
    expect(section(body, "bytes")).toContain("the chart axis is drawn in GB");
    expect(formatBytes(1)).toBe("1 B");
  });

  test("R41: a ratio above 100% is clamped, marked as an estimate, on an axis fixed at 100%", async () => {
    traffic({ missingDays: ["2023-12-25"] });
    writeDay("2023-12-25", 100, 120, 1000);
    const { body } = await get();
    const part = section(body, "cache-ratio");
    expect(table(part).get("2023-12-25")).toBe("~100.0% (estimate)");
    expect(part).toContain('data-label="Mon 25 Dec 2023: ~100.0% (estimate)"');
    expect(part).toMatch(/<span>100\.0%<\/span>/);
    expect(body).toContain(ESTIMATE_NOTE);
    expect(body).not.toContain("120.0%");
    expect(table(part).get("2023-12-24")).not.toContain("~");
  });

  test("R41: sampled days carry the estimate mark on bytes, ratio and a vital, and the page notes it", async () => {
    const options = traffic({ sampledDays: [{ site: SITE, day: "2024-01-10" }] });
    seedVitals(fx.store, { site: SITE, from: FROM, to: TO, sampledDays: ["2024-01-10"] });
    const { body } = await get();
    const day = "2024-01-10";
    const keys = days(FROM, TO);
    expect(table(section(body, "bytes")).get(day)).toBe(
      `~${bytesText(options, keys, day)} (estimate)`,
    );
    expect(table(section(body, "cache-ratio")).get(day)).toBe(
      `~${ratioText(options, day)} (estimate)`,
    );
    const f = vitalsFigure(SITE, day);
    expect(table(metric(body, "Loading speed")).get(day)).toBe(
      `~${(f.lcpUs / 1e6).toFixed(2)} s (estimate)`,
    );
    expect(table(section(body, "bytes")).get("2024-01-09")).not.toContain("~");
    expect(table(metric(body, "Loading speed")).get("2024-01-09")).not.toContain("~");
    expect(body).toContain(ESTIMATE_NOTE);
    expect(section(body, "bytes")).toMatch(
      /<rect class="bar estimate"[^>]*data-label="Wed 10 Jan 2024: ~/,
    );
  });

  test("R43: each speed chart is one svg with a table beside it holding every seeded figure as text", async () => {
    const options = traffic();
    seedVitals(fx.store, { site: SITE, from: FROM, to: TO });
    const { body } = await get();
    const bytes = section(body, "bytes");
    const ratio = section(body, "cache-ratio");
    const vitals = section(body, "vitals");
    const speed = bytes + ratio + vitals;
    expect(await elementCount(speed, "svg")).toBe(6);
    expect(await elementCount(speed, "table")).toBe(6);
    for (const part of [bytes, ratio]) {
      expect(await elementCount(part, "svg")).toBe(1);
      expect(part).toMatch(
        /<\/svg>[\s\S]*?<details>\s*<summary>Figures<\/summary>\s*<div class="tablebox">\s*<table>/,
      );
    }
    expect(
      vitals.match(
        /<\/svg>[\s\S]*?<details>\s*<summary>Figures<\/summary>\s*<div class="tablebox">\s*<table>/g,
      )?.length,
    ).toBe(4);
    const keys = days(FROM, TO);
    const shownBytes = table(bytes);
    const shownRatio = table(ratio);
    const lcp = table(metric(body, "Loading speed"));
    const inp = table(metric(body, "Responsiveness"));
    const cls = table(metric(body, "Visual stability"));
    const load = table(metric(body, "Page load time"));
    for (const day of keys) {
      const f = vitalsFigure(SITE, day);
      expect(shownBytes.get(day)).toBe(bytesText(options, keys, day));
      expect(shownRatio.get(day)).toBe(ratioText(options, day));
      expect(lcp.get(day)).toBe(`${(f.lcpUs / 1e6).toFixed(2)} s`);
      expect(inp.get(day)).toBe(`${Math.round(f.inpUs / 1e3)} ms`);
      expect(cls.get(day)).toBe(f.clsP75.toFixed(3));
      expect(load.get(day)).toBe(`${(f.pageLoadUs / 1e6).toFixed(2)} s`);
    }
  });
});
