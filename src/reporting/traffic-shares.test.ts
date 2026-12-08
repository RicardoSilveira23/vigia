import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { UNAVAILABLE_NOTE } from "./breakdowns";
import { seedBreakdown, seedTraffic } from "./seed";
import { type Fixture, fixture, request } from "./test-support";

// The fake clock starts at 2024-01-15T12:00:00Z; the default range holds the days 2023-12-17 to 2024-01-13.
const NOW = new Date("2024-01-15T12:00:00Z");
const FROM = new Date("2023-12-17T00:00:00Z");
const TO = new Date("2024-01-14T00:00:00Z");
const SITE = "example.com";

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
  seedTraffic(fx.store, { sites: [SITE], from: new Date("2023-06-01T00:00:00Z"), to: NOW });
});
afterEach(() => fx.close());

function seed(breakdown: string, values: { value: string; perDay: number }[]) {
  seedBreakdown(fx.store, { site: SITE, breakdown, from: FROM, to: TO, values });
}

async function get(): Promise<string> {
  return await fx
    .handler()(request(`/site/${SITE}`))
    .text();
}

function card(markup: string, id: string): string {
  return (
    new RegExp(`<section id="${id}" class="card[^"]*">[\\s\\S]*?</section>`).exec(markup)?.[0] ?? ""
  );
}

/** One share column (Devices or Browsers) of the one card they share. */
function column(markup: string, id: string): string {
  return (
    new RegExp(`<div class="share-col" id="${id}">[\\s\\S]*?\\n</div>\\n`).exec(markup)?.[0] ?? ""
  );
}

/** The legend of a card: label and percentage of each item. */
function legend(markup: string): [string, number][] {
  return [
    ...markup.matchAll(/<li><span class="sw sh\d"><\/span>(.*?) <strong>(\d+)%<\/strong><\/li>/g),
  ].map((m) => [m[1] ?? "", Number(m[2])]);
}

describe("devices and browsers", () => {
  test("R275: devices and browsers share one card, each under its own subhead", async () => {
    seed("device_type", [{ value: "desktop", perDay: 10 }]);
    seed("browser_family", [{ value: "Chrome", perDay: 10 }]);
    const body = await get();
    expect(body.match(/<section id="devices-browsers" class="card/g)).toHaveLength(1);
    expect(body).not.toContain('<section id="devices"');
    expect(body).not.toContain('<section id="browsers"');
    const shared = card(body, "devices-browsers");
    expect(shared).toContain("<h2>Devices and browsers");
    expect(shared).toContain("<h3>Devices</h3>");
    expect(shared).toContain("<h3>Browsers</h3>");
  });

  test("R163: device classes and browsers show as one bar split into shares with a legend; missing data says not collected", async () => {
    seed("device_type", [
      { value: "desktop", perDay: 58 },
      { value: "mobile", perDay: 38 },
      { value: "tablet", perDay: 4 },
    ]);
    seed("browser_family", [
      { value: "Chrome", perDay: 46 },
      { value: "Safari", perDay: 24 },
      { value: "Firefox", perDay: 12 },
      { value: "Edge", perDay: 9 },
      { value: "Samsung Internet", perDay: 4 },
      { value: "Opera", perDay: 3 },
    ]);
    const body = await get();
    expect(card(body, "devices-browsers")).toContain('<span class="unit">page views</span>');
    const devices = column(body, "devices");
    expect(legend(devices)).toEqual([
      ["Desktop", 58],
      ["Phone", 38],
      ["Tablet", 4],
    ]);
    // One bar: a part for each share, as flex-grow classes that add up to 100, in the share steps.
    const bar = /<div class="share-bar"[^>]*>(.*?)<\/div>\s*<ul/s.exec(devices)?.[1] ?? "";
    expect(
      [...bar.matchAll(/class="fg(\d+) sh(\d)"/g)].map((m) => [Number(m[1]), Number(m[2])]),
    ).toEqual([
      [58, 1],
      [38, 2],
      [4, 3],
    ]);
    const browsers = column(body, "browsers");
    expect(legend(browsers)).toEqual([
      ["Chrome", 47],
      ["Safari", 25],
      ["Firefox", 12],
      ["Edge", 9],
      ["Other", 7],
    ]);
    // The tab's order: referrers and countries, then these two, then the hours.
    expect(body.indexOf('id="countries"')).toBeLessThan(body.indexOf('id="devices"'));
    expect(body.indexOf('id="browsers"')).toBeLessThan(body.indexOf('id="hours"'));
    expect(devices).not.toContain("<a ");
    expect(devices).not.toContain("<table");
    // Nothing stored: both cards say it is not collected and the page still renders.
    const bare = await (async () => {
      fx.close();
      fx = fixture();
      seedTraffic(fx.store, { sites: [SITE], from: new Date("2023-06-01T00:00:00Z"), to: NOW });
      return await get();
    })();
    expect(column(bare, "devices")).toContain("Needs collected data for this range.");
    expect(column(bare, "browsers")).toContain("Needs collected data for this range.");
    expect(bare).toContain('id="hours"');
  });

  test("R42: a dataset the plan does not provide says it is not collected and the rest of the page renders", async () => {
    seed("browser_family", [{ value: "Chrome", perDay: 10 }]);
    fx.run({ dataset: "daily_device_types", reason: `${SITE}: unavailable (no plan)` });
    fx.run({
      dataset: "daily_device_types",
      outcome: "failed",
      reason: "x cannot be queried: disabled",
    });
    const body = await get();
    expect(column(body, "devices")).toContain(UNAVAILABLE_NOTE);
    expect(legend(column(body, "browsers"))).toEqual([["Chrome", 100]]);
    expect(body).toContain('id="countries"');
  });

  test("R163: a browser stored without a name joins Other", async () => {
    seed("browser_family", [
      { value: "Chrome", perDay: 30 },
      { value: "", perDay: 10 },
    ]);
    expect(legend(column(await get(), "browsers"))).toEqual([
      ["Chrome", 75],
      ["Other", 25],
    ]);
  });

  test("R52: markup in a browser name is shown as text", async () => {
    seed("browser_family", [{ value: "<script>alert(1)</script>", perDay: 10 }]);
    const body = await get();
    expect(body).not.toContain("<script>alert(1)");
    expect(column(body, "browsers")).toContain("&lt;script&gt;");
  });
});
