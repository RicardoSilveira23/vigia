import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DAY_MS } from "../collection/window";
import { CSS } from "./assets";
import { seedBreakdown, seedTraffic } from "./seed";
import { type Fixture, fixture, request } from "./test-support";
import { formatAverage } from "./traffic-lists";

// The fake clock starts at 2024-01-15T12:00:00Z. The default range (30 days) is the days
// 2023-12-17 up to 2024-01-15; the days due are those before 2024-01-14.
const NOW = new Date("2024-01-15T12:00:00Z");
const FROM = new Date("2023-12-17T00:00:00Z");
const TO = new Date("2024-01-14T00:00:00Z");
const SITE = "example.com";

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

function seed(breakdown: string, values: { value: string; perDay: number }[], from = FROM) {
  seedBreakdown(fx.store, { site: SITE, breakdown, from, to: TO, values });
}

async function get(query = ""): Promise<string> {
  return await fx
    .handler()(request(`/site/${SITE}${query}`))
    .text();
}

function card(markup: string, id: string): string {
  return (
    new RegExp(`<section id="${id}" class="card[^"]*">[\\s\\S]*?</section>`).exec(markup)?.[0] ?? ""
  );
}

const PAGES = Array.from({ length: 10 }, (_, i) => ({ value: `/p${i}`, perDay: 100 - i * 5 }));

describe("pages under the chart", () => {
  test("R161: the 8 pages with the most page views follow the chart, each a link with its trend, figure and change", async () => {
    seedTraffic(fx.store, { sites: [SITE], from: new Date("2023-06-01T00:00:00Z"), to: NOW });
    seed("browser_path", PAGES);
    seed("browser_path", PAGES, new Date(FROM.getTime() - 28 * DAY_MS));
    const body = await get();
    const pages = card(body, "top-pages");
    const rows = [...pages.matchAll(/<a class="top-row" href="([^"]*)">(.*?)<\/a>/gs)];
    expect(rows.map((r) => r[1])).toEqual(
      PAGES.slice(0, 8).map((p) => `/site/${SITE}?page=${encodeURIComponent(p.value)}`),
    );
    for (const r of rows) {
      expect(r[2]).toContain('<svg class="row-trend"');
      expect(r[2]).toContain('<span class="chg ');
    }
    expect(pages).toContain('>All 10<span class="all-long"> pages</span> →</a>');
    expect(pages).toContain(`href="/site/${SITE}?tab=pages"`);
    expect(body.indexOf('id="top-pages"')).toBeGreaterThan(body.indexOf('id="traffic"'));
    // The lists that were under the chart before are gone.
    expect(body).not.toContain("Lists cover complete days");
    expect(body).not.toContain('id="user-agents"');
  });
});

describe("referrers and countries", () => {
  test("R162: 6 rows each with a share bar, figure and share, no row a link, the rest of the list opening in place under a Show more row", async () => {
    const values = Array.from({ length: 9 }, (_, i) => ({
      value: `h${i}.example.org`,
      perDay: 90 - i * 10,
    }));
    seed("browser_referrer", values);
    seed("browser_country", [
      { value: "PT", perDay: 50 },
      { value: "ES", perDay: 25 },
    ]);
    const body = await get();
    const referrers = card(body, "referrers");
    expect([...referrers.matchAll(/<div class="share-row">/g)]).toHaveLength(6);
    expect([...referrers.matchAll(/<div class="share-row share-rest">/g)]).toHaveLength(3);
    expect(referrers).toContain('<i class="pw100"></i>');
    expect(referrers).toContain('<i class="pw90"></i>');
    expect(referrers).not.toContain("<a ");
    // The rest opens in place: a checkbox before the rows, and a label with both states.
    expect(referrers).not.toContain("<details");
    expect(referrers).not.toContain("<table");
    expect(referrers).toContain(
      '<input type="checkbox" id="more-referrers" class="more-toggle visually-hidden">',
    );
    expect(referrers.indexOf('id="more-referrers"')).toBeLessThan(referrers.indexOf("share-row"));
    expect(referrers).toContain('<label class="more-row" for="more-referrers">');
    expect(referrers).toContain('<span class="when-closed">Show 3 more</span>');
    expect(referrers).toContain("h8.example.org");
    const countries = card(body, "countries");
    expect(countries).toContain('<i class="pw50"></i>');
    expect(countries).toContain('<span class="c-share">67%</span>');
    expect(countries).toContain("page views");
    // Side by side from 700 px, stacked below.
    expect(CSS).toContain(
      ".list-pair, .share-pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr))",
    );
    expect(CSS).toContain(".pw100 { width: 100%; }");
    // The rest stays hidden until the checkbox is checked.
    expect(CSS).toContain(".share-row.share-rest { display: none; }");
    expect(CSS).toContain(".more-toggle:checked ~ .share-row.share-rest { display: grid; }");
    // The phone board: 6 pages; the lists keep their 6 rows and the Show more row.
    expect(CSS).toContain(".traffic-lists #top-pages > :nth-child(n+8)");
    expect(CSS).not.toContain(".share-row:nth-child(n+7)");
  });

  test("R162: a site with no browser country figures counts requests and says so", async () => {
    seed("country", [{ value: "PT", perDay: 50 }]);
    const countries = card(await get(), "countries");
    expect(countries).toContain('<span class="unit">requests</span>');
  });
});

describe("the hours grid", () => {
  test("R119: for a range of 7 to 90 days a 7 by 24 grid in five steps with its figures in a table; other ranges have none", async () => {
    seedTraffic(fx.store, { sites: [SITE], from: new Date("2023-06-01T00:00:00Z"), to: NOW });
    for (const range of ["7d", "30d", "90d"]) {
      const hours = card(await get(`?range=${range}`), "hours");
      expect([...hours.matchAll(/<div class="hc s[1-5]"><\/div>/g)]).toHaveLength(168);
      expect(hours).toContain('<div class="visually-hidden"><table>');
      expect(hours).toContain("visits, UTC");
      expect(hours).toContain("Mon 00:00");
    }
    expect(card(await get("?range=24h"), "hours")).toBe("");
    expect(card(await get("?range=12m"), "hours")).toBe("");
    expect(CSS).toContain(".hc.s5 { background: var(--hours5); }");
  });

  test("R164: the grid ends the tab with one sentence naming the busiest stretch", async () => {
    seedTraffic(fx.store, { sites: [SITE], from: new Date("2023-06-01T00:00:00Z"), to: NOW });
    const body = await get();
    const hours = card(body, "hours");
    expect(hours.match(/Busiest: <strong>[^<]+<\/strong>/g)).toHaveLength(1);
    expect(body.indexOf('id="hours"')).toBeGreaterThan(body.indexOf('id="countries"'));
  });
});

test("R119: the hidden table gives each average to one decimal place", () => {
  expect([0, 0.5, 1.94, 1.96, 12.04, 1234.5].map(formatAverage)).toEqual([
    "0",
    "0.5",
    "1.9",
    "2",
    "12",
    "1,234.5",
  ]);
});

describe("data that starts inside the range", () => {
  test("R120: the dates line says where the data begins and every change reads no earlier data", async () => {
    const start = new Date("2024-01-03T00:00:00Z");
    seedTraffic(fx.store, { sites: [SITE], from: start, to: NOW });
    seed("browser_path", PAGES, start);
    const body = await get();
    expect(body).toContain(
      '<span class="starts"> · no earlier data before <time datetime="2024-01-03">',
    );
    const pages = card(body, "top-pages");
    const changes = [...pages.matchAll(/<span class="chg ([^"]*)">([^<]*)<\/span>/g)];
    expect(changes).toHaveLength(8);
    for (const c of changes) expect(c[2]).toBe("no earlier data");
  });

  test("R120: a range that starts mid-day notices data that begins later on its first day", async () => {
    // 7d at 12:00 starts on 2024-01-08T12:00; the data begins that day at 18:00.
    seedTraffic(fx.store, { sites: [SITE], from: new Date("2024-01-08T18:00:00Z"), to: NOW });
    expect(await get("?range=7d")).toContain("no earlier data before");
  });

  test("R120: the whole stored history says nothing of where it begins, whatever its first hour", async () => {
    seedTraffic(fx.store, { sites: [SITE], from: new Date("2024-01-03T05:00:00Z"), to: NOW });
    seed("browser_path", PAGES, new Date("2024-01-03T00:00:00Z"));
    const body = await get("?range=all");
    expect(body).not.toContain("no earlier data before");
    expect(card(body, "top-pages")).not.toContain(">no earlier data<");
  });

  test("R120: data that begins before the range says nothing of it", async () => {
    seedTraffic(fx.store, { sites: [SITE], from: new Date("2023-06-01T00:00:00Z"), to: NOW });
    expect(await get()).not.toContain("no earlier data before");
  });
});

describe("the Pages card's count", () => {
  test("R161: the link to the Pages tab shows the count the tab shows, without a plus", async () => {
    seedTraffic(fx.store, { sites: [SITE], from: new Date("2023-06-01T00:00:00Z"), to: NOW });
    seed("browser_path", PAGES);
    const pages = card(await get(), "top-pages");
    expect(pages).toContain('>All 10<span class="all-long"> pages</span> →</a>');
    expect(pages).not.toContain("+<span");
  });
});
