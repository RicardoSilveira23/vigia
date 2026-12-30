import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { MAX_MESSAGE } from "../push";
import { homeView } from "../reporting/queries";
import { renderScreen } from "../reporting/screens";
import { seedStore } from "../reporting/seed";
import { type CountedHit, openStore, type Store, withPairs } from "../store";
import { busyDay, clean, messageText, weeklySummary } from "./message";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Sunday 8 November 2026, 19:00. */
const SUNDAY = Date.UTC(2026, 10, 8, 19);

let store: Store;
beforeEach(() => {
  store = openStore(":memory:", { now: () => 0 });
});
afterEach(() => store.close());

/** `visits` visits to one page at an instant. */
function visit(siteId: number, at: number, visits: number, page = "/"): void {
  const hit: CountedHit = withPairs({
    siteId,
    at,
    page,
    referrer: "",
    campaign: "",
    browser: "Firefox",
    system: "Linux",
    size: "Laptop",
    country: "PT",
    siteVisit: true,
    pageVisit: true,
  });
  store.applyBatch({ hits: Array.from({ length: visits }, () => hit) });
}

const weekly = (now = SUNDAY, late = false) =>
  weeklySummary(homeView({ store, timeZone: "UTC", now }, { length: "7d" }), late);
const lines = (now = SUNDAY, late = false) => weekly(now, late).body.split("\n");

describe("the weekly summary", () => {
  test("R453, P8: its title, its lines and Home at 7 days", () => {
    const one = store.addSite("example.com", 0).id;
    const two = store.addSite("blog.example.com", 0).id;
    visit(one, SUNDAY - 8 * DAY, 582);
    visit(one, SUNDAY - DAY, 430);
    visit(one, SUNDAY - DAY, 195, "/start");
    visit(two, SUNDAY - 8 * DAY, 43);
    visit(two, SUNDAY - DAY, 50);
    expect(weekly()).toEqual({
      title: "Weekly summary",
      body: [
        "675 visits, 8% more than the 7 days before.",
        "Most read: / on example.com, 430 visits.",
        "Biggest rise: example.com, 43 more visits.",
      ].join("\n"),
      path: "/?r=7d",
    });
  });

  test("R453: fewer visits, one visit and the same number read right", () => {
    const { id } = store.addSite("example.com", 0);
    visit(id, SUNDAY - 8 * DAY, 4);
    visit(id, SUNDAY - DAY, 1);
    expect(lines()).toEqual([
      "1 visit, 75% fewer than the 7 days before.",
      "Most read: / on example.com, 1 visit.",
    ]);
    visit(id, SUNDAY - DAY, 3);
    expect(lines()[0]).toBe("4 visits, as many as the 7 days before.");
    visit(id, SUNDAY - DAY, 1);
    expect(lines()[2]).toBe("Biggest rise: example.com, 1 more visit.");
    visit(id, SUNDAY - 8 * DAY, 1996);
    visit(id, SUNDAY - DAY, 1996);
    expect(lines()[0]).toBe("2,001 visits, about as many as the 7 days before.");
  });

  test("R453: a line without a figure is left out, and a week without visits says so", () => {
    const { id } = store.addSite("example.com", SUNDAY - 3 * DAY);
    expect(lines()).toEqual(["No visits this week."]);
    // Added this week: nothing to compare with, so neither a change nor a rise.
    visit(id, SUNDAY - DAY, 12, "Other");
    expect(lines()).toEqual(["12 visits."]);
  });

  test("R455: raised in the quiet hours, it names its day", () => {
    const { id } = store.addSite("example.com", 0);
    const late = SUNDAY + 3 * HOUR;
    expect(lines(late, true)).toEqual(["No visits in the 7 days to Sunday."]);
    visit(id, SUNDAY - 8 * DAY, 10);
    visit(id, SUNDAY - DAY, 12);
    expect(lines(late, true)[0]).toBe(
      "12 visits in the 7 days to Sunday, 20% more than the 7 days before.",
    );
  });

  test("R453: its figures are those on Overview's own screen at that moment", () => {
    seedStore(store, { years: 0.2, sites: 4, seed: 11, now: SUNDAY });
    const context = { store, timeZone: "UTC", now: SUNDAY };
    const html = renderScreen(
      { screen: "home" },
      {
        ...context,
        range: { length: "7d", back: 0 },
        order: "most",
        preview: false,
        ingestOrigin: "https://count.example.com",
        pushContact: true,
      },
    );
    const text = (html ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const [first = "", second = "", third = ""] = lines();
    const [, visits, way] = /^([\d,]+) visits, \d+% (more|fewer) than/.exec(first) ?? [];
    expect(text).toContain(` ${visits} `);
    expect(text).toMatch(new RegExp(` All visits ${visits} [\\d,]+ ${way} `));
    const [, page, host, read] =
      /^Most read: (\S+) on (\S+), ([\d,]+) visits\.$/.exec(second) ?? [];
    // A home page goes by its site's name.
    expect(page).toBe("/");
    expect(text.split("Most visited pages")[1]).toMatch(
      new RegExp(`^ All ${host?.replaceAll(".", "\\.")} Home page ${read} `),
    );
    const [, rose, more] = /^Biggest rise: (\S+), ([\d,]+) more visits?\.$/.exec(third) ?? [];
    const rises = [
      ...text.matchAll(/ (\S+\.example\.com|example\.com) [\d,]+ ([\d,]+) more(?= )/g),
    ];
    expect(rises.map(([, site, by]) => [site, by])).toContainEqual([rose, more]);
    expect(Math.max(...rises.map(([, , by]) => Number(by)))).toBe(Number(more));
  });
});

describe("a busy day", () => {
  test("R454, P8: its title, its line and the site", () => {
    expect(busyDay("example.com", "2026-10-20", 131, 43)).toEqual({
      title: "Busy day on example.com",
      body: "131 visits on Tuesday, 3 times its usual.",
      path: "/sites/example.com",
    });
  });

  test("R454: the times are rounded down, and a usual of 0 has none", () => {
    const body = (visits: number, usual: number) =>
      busyDay("example.com", "2026-10-21", visits, usual).body;
    expect(body(1999, 500)).toBe("1,999 visits on Wednesday, 3 times its usual.");
    expect(body(30, 0)).toBe("30 visits on Wednesday, when it usually has none.");
  });
});

describe("the message", () => {
  test("R459c: text from a hit is one line of 80 characters at most, a character never split", () => {
    expect(clean("/a\nb\u0000c\u2028d\u202Ee\u007f")).toBe("/abcde");
    expect(clean("x".repeat(80))).toBe("x".repeat(80));
    expect(clean("x".repeat(81))).toBe(`${"x".repeat(79)}…`);
    expect(clean("😀".repeat(200))).toBe(`${"😀".repeat(79)}…`);
    const { id } = store.addSite("example.com", 0);
    visit(id, SUNDAY - DAY, 5, `/${"y".repeat(200)}\n`);
    expect(lines()[1]).toBe(`Most read: /${"y".repeat(78)}… on example.com, 5 visits.`);
  });

  test("R459e: it opens an address at the device's origin, in the form an iPhone shows itself", () => {
    const alert = { title: "T", body: "B", path: "/?r=7d", tag: "tag-1" };
    expect(JSON.parse(messageText(alert, "https://vigia.example.com:8443"))).toEqual({
      web_push: 8030,
      notification: {
        title: "T",
        body: "B",
        lang: "en",
        navigate: "https://vigia.example.com:8443/?r=7d",
        tag: "tag-1",
      },
    });
  });

  test("R450: the longest one fits in a push message", () => {
    const host = `${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.example.com`;
    const { id } = store.addSite(host, 0);
    visit(id, SUNDAY - 8 * DAY, 1);
    visit(id, SUNDAY - DAY, 5, `/${"😀".repeat(120)}`);
    const text = messageText({ ...weekly(), tag: "t".repeat(32) }, `https://${host}:65535`);
    expect(text).toContain("Biggest rise");
    expect(Buffer.byteLength(text)).toBeLessThan(MAX_MESSAGE);
  });
});
