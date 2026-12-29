import { describe, expect, test } from "bun:test";
import { type CountedHit, openStore, type Store, withPairs } from "../../store";
import { rangeAt } from "../dates";
import { homeView, type Series } from "../queries";
import { DEFAULT_RANGE, pageHref, rangeOf, route } from "../routes";
import { renderScreen } from "../screens";
import { seedStore } from "../seed";
import { changeLine, rowPlot } from "../ui/components";
import { formatChange, formatNumber } from "../ui/format";

const NOW = Date.UTC(2026, 11, 18, 14, 5);
const DAY = 86_400_000;

function hit(siteId: number, at: number): CountedHit {
  return withPairs({
    siteId,
    at,
    page: "/",
    referrer: "",
    campaign: "",
    browser: "Firefox",
    system: "Linux",
    size: "Laptop",
    country: "PT",
    siteVisit: true,
    pageVisit: true,
  });
}

/** A visit on each of the 7 days before `last`. */
const week = (siteId: number, last: number) =>
  Array.from({ length: 7 }, (_, i) => hit(siteId, last - (7 - i) * DAY));

const context = (store: Store) => ({
  store,
  timeZone: "UTC",
  now: NOW,
  range: DEFAULT_RANGE,
});

function home(store: Store, params = ""): string {
  const page = renderScreen(route("/"), {
    ...context(store),
    range: rangeOf(new URLSearchParams(params), "2026-12-18"),
    preview: false,
    pushContact: true,
    ingestOrigin: "https://count.example.com",
  });
  if (page === null) throw new Error("Home rendered nothing");
  return page;
}

interface Card {
  readonly cls: string;
  readonly href: string;
  readonly name: string;
  readonly note: string | null;
  readonly value: string;
  readonly change: string;
}

const strip = (s: string) => s.replace(/<[^>]*>/g, "");

/** The cards of one of a page's lists, the sites unless named, in order, as their visible parts. */
function cards(page: string, label = "Sites"): Card[] {
  const nav = new RegExp(`<nav class="cards(?: flush)?" aria-label="${label}">([\\s\\S]*?)</nav>`);
  const list = nav.exec(page)?.[1] ?? "";
  return [...list.matchAll(/<a class="([^"]*)" href="([^"]*)">([\s\S]*?)<\/a>/g)].map((m) => {
    const body = m[3] ?? "";
    const part = (re: RegExp) => strip(re.exec(body)?.[1] ?? "");
    return {
      cls: m[1] ?? "",
      href: m[2] ?? "",
      name: part(/<strong>([\s\S]*?)<\/strong>/),
      note: /<small/.test(body) ? part(/<small[^>]*>([\s\S]*?)<\/small>/) : null,
      value: part(/<span class="v">([\s\S]*?)<\/span>/),
      change: part(/<span class="c[^"]*">([\s\S]*?)<\/span>/),
    };
  });
}

describe("Home on a seeded store", () => {
  const store = openStore(":memory:");
  seedStore(store, { years: 2, sites: 6, seed: 2026, now: NOW });
  const view = homeView(context(store), DEFAULT_RANGE);
  const page = home(store);

  test("R42: the total and its change line equal the query", () => {
    const total = view.total;
    expect(page).toContain(`<div class="big">${formatNumber(total.visits ?? -1)}</div>`);
    const line = strip(/<p class="chg">([\s\S]*?)<\/p>/.exec(page)?.[1] ?? "");
    const diff = (total.comparedVisits ?? 0) - (total.previousVisits ?? 0);
    const words = diff > 0 ? "more" : "fewer";
    expect(line).toBe(
      `${formatChange(total.visitsChange)} · ${formatNumber(Math.abs(diff))} ${words} visits`,
    );
  });

  test("R44, R42: one card per site, in the query's order, with its visits and change", () => {
    const seen = cards(page);
    expect(seen.map((c) => c.name)).toEqual(view.sites.map((s) => s.site.host));
    view.sites.forEach((summary, i) => {
      const card = seen[i];
      expect(card?.href).toBe(`/sites/${summary.site.host}`);
      expect(card?.value).toBe(formatNumber(summary.series.visits ?? -1));
      expect(card?.change).toBe(formatChange(summary.series.visitsChange));
    });
  });

  test("R483, R484, R485: the list has its heading; the site added 20 days ago says so and shows no change", () => {
    expect(page).toContain(
      '<div class="list-h"><h2 class="sec-h">Sites</h2><span>Visits</span></div><nav class="cards" aria-label="Sites">',
    );
    const fresh = cards(page).filter((c) => c.change === "");
    expect(fresh.map((c) => c.note)).toEqual(["Counting since 28 Nov"]);
  });

  test("R485: in a range wholly before a site was added its row has no figure and says since when it counts", () => {
    const rows = cards(home(store, "back=1"));
    expect(rows.filter((c) => c.value === "")).toEqual([
      {
        cls: "card row",
        href: expect.stringContaining("back=1"),
        name: expect.any(String),
        note: "Counting since 28 Nov",
        value: "",
        change: "",
      },
    ]);
    expect(rows.filter((c) => c.note?.startsWith("Counting"))).toHaveLength(1);
  });

  test("R57: the site that rose most is edged and named, and no other", () => {
    const marked = view.sites.filter((s) => s.mostNewVisits).map((s) => s.site.host);
    expect(marked.length).toBe(1);
    const hot = cards(page).filter((c) => c.cls.split(" ").includes("hot"));
    expect(hot.map((c) => [c.name, c.note])).toEqual([[marked[0] ?? "", "Most new visits"]]);
  });

  test("R41, R487: the hero carries one bar a day; each site and each most read page has its plot", () => {
    expect(page.match(/<div class="col[ "]/g)?.length).toBe(30);
    expect(page.match(/<svg class="mini"/g)?.length).toBe(view.sites.length + 3);
  });

  test("R487: the most read pages follow the sites, each with its site, visits and change", () => {
    const at = page.indexOf(
      '<div class="list-h"><h2 class="sec-h">Most read</h2><span>Visits</span></div><nav class="cards" aria-label="Most read">',
    );
    expect(at).toBeGreaterThan(page.indexOf('aria-label="Sites"'));
    expect(view.mostRead).toHaveLength(3);
    expect(cards(page, "Most read")).toEqual(
      view.mostRead.map((row) => ({
        cls: "card row",
        href: pageHref(row.site.host, row.page),
        name: row.page,
        note: row.site.host,
        value: formatNumber(row.series.visits ?? -1),
        change: formatChange(row.series.visitsChange),
      })),
    );
  });
});

describe("Home's states", () => {
  test("R46, S1: with no sites it says what to do and links to Add site; no figures, no last hit", () => {
    const page = home(openStore(":memory:"));
    expect(strip(page)).toContain(
      "Nothing counted yet. Add a site’s hostname, paste one line into its pages, and visits show here an instant after the first hit.",
    );
    expect(page).toMatch(/<a class="btn" href="\/add">[\s\S]*?Add site<\/a>/);
    expect(page).not.toContain('class="hero"');
    expect(page).not.toContain('class="cards"');
    expect(page).not.toContain('class="live');
  });

  test("R56, S3, S5: a stopped site names when it stopped; a site never hit waits, last", () => {
    const store = openStore(":memory:");
    const live = store.addSite("live.example.com", NOW - 90 * DAY);
    const stopped = store.addSite("old-blog.example.com", NOW - 90 * DAY);
    store.addSite("aaa-new.example.com", NOW - 2 * DAY);
    store.applyBatch({
      hits: [
        hit(live.id, NOW - 40 * DAY),
        hit(live.id, NOW - 6 * DAY),
        hit(live.id, NOW - 5 * DAY),
        hit(live.id, NOW - 60_000),
        ...week(stopped.id, NOW - 70 * DAY),
        hit(stopped.id, NOW - 70 * DAY),
      ],
    });
    const seen = cards(home(store));
    expect(seen.map((c) => c.name)).toEqual([
      "live.example.com",
      "old-blog.example.com",
      "aaa-new.example.com",
    ]);
    expect(seen[1]).toMatchObject({ note: "No hits since 9 Oct", value: "0", change: "" });
    expect(home(store)).toContain('<small class="warn">No hits since 9 Oct</small>');
    expect(seen[2]).toMatchObject({
      cls: "card row wait",
      note: "Waiting for its first hit",
      value: "",
      change: "",
    });
    // The live site doubled (1 to 2): it rose most, and the stopped site is never marked.
    expect(seen[0]).toMatchObject({ cls: "card row hot", note: "Most new visits", value: "3" });
  });

  test("R486, S4: Home warns after 6 hours when the sites together had 24 visits on each of the 7 days before, however few the last day had", () => {
    const store = openStore(":memory:");
    const a = store.addSite("example.com", NOW - 9 * DAY);
    const b = store.addSite("blog.example.com", NOW - 9 * DAY);
    const last = NOW - 7 * 3_600_000;
    const hits = [
      ...Array.from({ length: 12 }, () => week(a.id, last)).flat(),
      ...Array.from({ length: 12 }, () => week(b.id, last - 60_000)).flat(),
      hit(a.id, last),
    ];
    store.applyBatch({ hits: hits.slice(1) });
    // One of the 7 days had 23.
    expect(home(store)).toContain('<p class="live">Last hit 07:05</p>');
    store.applyBatch({ hits: hits.slice(0, 1) });
    expect(home(store)).toContain('<p class="live warn">No hits since 07:05</p>');
  });

  test("R485: a row before its site was added says so when no other shows a change, and in place of a stop", () => {
    const store = openStore(":memory:");
    const old = store.addSite("old.example.com", NOW - 50 * DAY);
    const late = store.addSite("late.example.com", NOW - 20 * DAY);
    store.applyBatch({
      hits: [
        hit(old.id, NOW - 40 * DAY),
        ...week(late.id, NOW - 5 * DAY),
        hit(late.id, NOW - 5 * DAY),
      ],
    });
    const row = (params: string) =>
      cards(home(store, params)).find((c) => c.name === "late.example.com");
    expect(row("back=1")).toMatchObject({ note: "Counting since 28 Nov", value: "", change: "" });
    expect(home(store, "back=1")).not.toContain('<small class="warn">');
    expect(row("")).toMatchObject({ note: "No hits since 13 Dec", value: "8" });
  });

  test("R486: a site without daily visits that goes quiet keeps a plain card and a plain last hit", () => {
    const store = openStore(":memory:");
    const site = store.addSite("example.com", NOW - 90 * DAY);
    store.applyBatch({ hits: [hit(site.id, NOW - 5 * DAY), hit(site.id, NOW - 3 * DAY)] });
    const page = home(store);
    expect(page).toContain('<p class="live">Last hit 15 Dec</p>');
    expect(cards(page)[0]?.value).toBe("2");
    expect(page).not.toContain("No hits since");
  });

  test("R56, R486: only a site that warns hides its change at 0 and its rise", () => {
    const store = openStore(":memory:");
    const habit = store.addSite("daily.example.com", NOW - 90 * DAY);
    const rare = store.addSite("rare.example.com", NOW - 90 * DAY);
    const back = [41, 40, 39, 38, 37, 36, 35, 34].map((d) => NOW - d * DAY);
    store.applyBatch({
      hits: [
        ...back.map((at) => hit(habit.id, at)),
        hit(rare.id, NOW - 40 * DAY),
        hit(rare.id, NOW - 38 * DAY),
      ],
    });
    const seen = () => Object.fromEntries(cards(home(store)).map((c) => [c.name, c]));
    expect(seen()["daily.example.com"]).toMatchObject({
      value: "0",
      change: "",
      note: "No hits since 14 Nov",
    });
    expect(seen()["rare.example.com"]).toMatchObject({
      value: "0",
      change: "\u2212100%",
      note: null,
    });
    // More visits than before, then quiet for 3 days: the warning takes the place of the rise.
    const lately = Array.from({ length: 8 }, (_, i) => NOW - (3 + i) * DAY);
    store.applyBatch({ hits: [...lately, ...lately].map((at) => hit(habit.id, at)) });
    expect(seen()["daily.example.com"]).toMatchObject({
      cls: "card row",
      note: "No hits since 15 Dec",
      change: "+100%",
    });
  });

  test("R525, R482 to R485: on the fourth day the graph has all 30 days, and nothing leaves room for a change", () => {
    const store = openStore(":memory:");
    const a = store.addSite("example.com", NOW - 3 * DAY);
    const b = store.addSite("blog.example.com", NOW - 2 * DAY);
    store.applyBatch({ hits: [hit(a.id, NOW - 3 * DAY), hit(a.id, NOW - DAY), hit(b.id, NOW)] });
    const page = home(store);
    expect(page).toContain('<div class="lab">19 Nov – 18 Dec</div>');
    expect(page.match(/<div class="col[ "]/g)?.length).toBe(30);
    expect(page.match(/<div class="col none/g)?.length).toBe(26);
    expect(page).toContain('<p class="chg">visits since 15 Dec</p>');
    expect(page).toContain('disabled aria-label="Earlier range"');
    expect(page).toContain(
      '<div class="list-h flush"><h2 class="sec-h">Sites</h2><span>Visits</span></div><nav class="cards flush" aria-label="Sites">',
    );
    expect(cards(page).map((c) => c.note)).toEqual([null, null]);
    // A row's small plot is on the graph's days: a bar of 30.
    expect(/<path class="pk" d="M[\d.]+ 100V0h([\d.]+)V/.exec(page)?.[1]).toBe("2.66");
  });
});

describe("Most read on Home", () => {
  const read = (store: Store, path: string, params = "") =>
    renderScreen(route(path), {
      ...context(store),
      range: rangeOf(new URLSearchParams(params), "2026-12-18"),
      preview: false,
      pushContact: true,
      ingestOrigin: "https://count.example.com",
    }) ?? "";

  test("R487: a row opens that page's screen at the same range", () => {
    const store = openStore(":memory:");
    const site = store.addSite("example.com", NOW - 90 * DAY);
    const page = "/blog/a b?c";
    store.applyBatch({ hits: [{ ...hit(site.id, NOW - 8 * DAY), page }] });
    const [row] = cards(read(store, "/", "r=7d&back=1"), "Most read");
    expect(row).toMatchObject({ name: page, note: "example.com", value: "1" });
    const url = new URL((row?.href ?? "").replaceAll("&amp;", "&"), "http://127.0.0.1");
    expect(route(url.pathname)).toEqual({ screen: "page", host: "example.com", path: page });
    expect(rangeOf(url.searchParams, "2026-12-18")).toEqual({ length: "7d", back: 1 });
  });

  test("R487, R484: with no change the list keeps no room for one", () => {
    const store = openStore(":memory:");
    const site = store.addSite("example.com", NOW - 3 * DAY);
    store.applyBatch({ hits: [hit(site.id, NOW - DAY)] });
    expect(home(store)).toContain(
      '<div class="list-h flush"><h2 class="sec-h">Most read</h2><span>Visits</span></div><nav class="cards flush" aria-label="Most read">',
    );
  });

  test("R487: with no visit in the range the list is left out, heading and all", () => {
    const store = openStore(":memory:");
    const site = store.addSite("example.com", NOW - 90 * DAY);
    expect(home(store)).not.toContain("Most read");
    store.applyBatch({ hits: [hit(site.id, NOW - 40 * DAY)] });
    expect(home(store)).not.toContain("Most read");
    expect(read(store, "/", "r=12m")).toContain("Most read");
  });
});

describe("the change line and the row plot", () => {
  const base = {
    bars: [],
    pageViews: null,
    pageViewsChange: null,
    earlier: null,
    busiest: null,
    newVisits: 0,
    since: "2020-01-01",
  };
  const RANGE = rangeAt("30d", "2026-12-18");
  const read = (series: Series, range = RANGE) =>
    strip(changeLine(series, range, "2026-12-18").text);
  // The total holds the running hour too: 500 visits that the change never counts (R403b).
  const line = (
    comparedVisits: number | null,
    previousVisits: number | null,
    visitsChange: number | null,
  ) => {
    const visits = (comparedVisits ?? 0) + 500;
    const series = { ...base, visits, comparedVisits, previousVisits, visitsChange };
    return read(series);
  };

  test("R42: rise, fall, level and nothing to compare", () => {
    expect(line(105, 100, 5)).toBe("+5% · 5 more visits");
    expect(line(97, 100, -3)).toBe("\u22123% · 3 fewer visits");
    expect(line(100, 100, 0)).toBe("0% · as many visits as before");
    expect(line(1001, 1000, 0)).toBe("0% · 1 more visit");
  });

  test("R481: with no change the line says what the total counts, and since when inside the range", () => {
    expect(line(null, null, null)).toBe("visits");
    expect(line(5, 0, null)).toBe("visits");
    const none = { comparedVisits: null, previousVisits: null, visitsChange: null };
    const of = (visits: number | null, since: string | null, range = RANGE) =>
      read({ ...base, ...none, visits, since }, range);
    expect(of(1, "2020-01-01")).toBe("visit");
    expect(of(0, "2020-01-01")).toBe("visits");
    expect(of(9, "2026-11-19")).toBe("visits");
    expect(of(9, "2026-11-20")).toBe("visits since 20 Nov");
    expect(of(9, "2026-12-18")).toBe("visits since 18 Dec");
    expect(of(9, "2026-02-10", rangeAt("12m", "2026-12-18"))).toBe("visits since 10 Feb");
    // Counting began after the range, which has nothing to count.
    expect(of(null, "2026-12-01", rangeAt("30d", "2026-12-18", 1))).toBe("visits");
    expect(of(null, null)).toBe("visits");
  });

  test("R43: days not counted draw no bar; the busiest is marked", () => {
    const bar = (key: string, visits: number | null) => ({
      key,
      from: key,
      to: key,
      visits,
      pageViews: visits,
      soFar: false,
    });
    const plot = rowPlot(
      {
        ...base,
        bars: [bar("a", null), bar("b", 2), bar("c", 4)],
        visits: 6,
        comparedVisits: null,
        previousVisits: null,
        visitsChange: null,
        busiest: "c",
      },
      "7d",
    ).text;
    expect(plot.match(/<path/g)?.length).toBe(2);
    expect(plot).toMatch(/<path d="M[\d.]+ 100V50h[\d.]+V100z"\/>/);
    expect(plot).toMatch(/<path class="pk" d="M[\d.]+ 100V0h[\d.]+V100z"\/>/);
  });
});
