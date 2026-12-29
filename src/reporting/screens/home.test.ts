import { describe, expect, test } from "bun:test";
import { type CountedHit, openStore, type Store, withPairs } from "../../store";
import { homeView } from "../queries";
import { DEFAULT_RANGE, orderOf, pageHref, rangeOf, route } from "../routes";
import { renderScreen } from "../screens";
import { seedStore } from "../seed";
import { rowPlot } from "../ui/components";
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

const context = (store: Store, params = "") => ({
  store,
  timeZone: "UTC",
  now: NOW,
  range: DEFAULT_RANGE,
  order: orderOf(new URLSearchParams(params)),
});

function home(store: Store, params = ""): string {
  const page = renderScreen(route("/"), {
    ...context(store, params),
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
  const section = new RegExp(`<h2 id="[^"]*">${label}</h2>[\\s\\S]*?</section>`);
  const list = section.exec(page)?.[0] ?? "";
  return [...list.matchAll(/<a class="(row[^"]*)" href="([^"]*)">([\s\S]*?)<\/a>/g)].map((m) => {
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

  test("R510, R513: the total and its words equal the query; the visits of a new site are said apart", () => {
    const { total, sites } = view;
    expect(page).toContain(`aria-label="${formatNumber(total.visits ?? -1)}"`);
    const diff = (total.comparedVisits ?? 0) - (total.previousVisits ?? 0);
    const added = sites.find((s) => s.series.visitsChange === null)?.series.visits ?? 0;
    expect(strip(/<p class="say">([\s\S]*?)<\/p>/.exec(page)?.[1] ?? "")).toBe(
      `${formatNumber(Math.abs(diff))} ${diff > 0 ? "more" : "fewer"} than the 30 days before and ${formatNumber(added)} new`,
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

  test("R485: the site added 20 days ago says so and shows no change", () => {
    const fresh = cards(page).filter((c) => c.change === "");
    expect(fresh.map((c) => c.note)).toEqual(["Counting since 28 Nov"]);
  });

  test("R485: in a range wholly before a site was added its row has no figure and says since when it counts", () => {
    const rows = cards(home(store, "back=1"));
    expect(rows.filter((c) => c.value === "")).toEqual([
      {
        cls: "row",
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
    expect(page.indexOf('data-part="pages"')).toBeGreaterThan(page.indexOf('data-part="sites"'));
    expect(page).toContain('<a class="all" data-root href="/pages" aria-label="All pages">');
    expect(view.mostRead).toHaveLength(3);
    expect(cards(page, "Most read")).toEqual(
      view.mostRead.map((row) => ({
        cls: "row",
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
  test("R506: with no sites it says so and leads to adding one; no figure, no range, no sheet", () => {
    const page = home(openStore(":memory:"));
    expect(page).toContain('<p class="notice-words">No sites yet</p>');
    expect(page).toMatch(/<a class="main-btn" href="\/add">[\s\S]*?Add a site<\/a>/);
    for (const part of ["hero", "range", "graph"])
      expect(page).not.toContain(`data-part="${part}"`);
    expect(page).not.toContain('class="sheet');
  });

  test("R521: an order that is known sorts the sites and stays with another range; another is ignored", () => {
    const store = openStore(":memory:");
    const add = (host: string, before: number, now: number) => {
      const { id } = store.addSite(host, NOW - 90 * DAY);
      const at = (n: number, days: number) =>
        Array.from({ length: n }, () => hit(id, NOW - days * DAY));
      store.applyBatch({ hits: [...at(before, 40), ...at(now, 5)] });
    };
    add("b.example.com", 9, 9);
    add("c.example.com", 1, 7);
    add("a.example.com", 3, 2);
    store.addSite("0.example.com", NOW - DAY);
    const names = (params: string) => cards(home(store, params)).map((c) => c.name.slice(0, 1));
    expect(names("")).toEqual(["b", "c", "a", "0"]);
    expect(names("order=change")).toEqual(["c", "a", "b", "0"]);
    expect(names("order=name")).toEqual(["a", "b", "c", "0"]);
    expect(names("order=size")).toEqual(["b", "c", "a", "0"]);
    expect(home(store, "order=name")).toContain('href="/?order=name&amp;r=7d"');
    expect(home(store, "order=size")).toContain('href="/?r=7d"');
    expect(home(store, "order=size")).not.toContain("order=size");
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
      cls: "row wait",
      note: "Waiting for its first hit",
      value: "",
      change: "",
    });
    // The live site doubled (1 to 2): it rose most, and the stopped site is never marked.
    expect(seen[0]).toMatchObject({ cls: "row hot", note: "Most new visits", value: "3" });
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

  test("R486: a site without daily visits that goes quiet keeps a plain card", () => {
    const store = openStore(":memory:");
    const site = store.addSite("example.com", NOW - 90 * DAY);
    store.addSite("other.example.com", NOW - 90 * DAY);
    store.applyBatch({ hits: [hit(site.id, NOW - 5 * DAY), hit(site.id, NOW - 3 * DAY)] });
    const page = home(store);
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
      cls: "row",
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
    expect(page).toContain("<b>19 Nov – 18 Dec</b>");
    expect(page.match(/<div class="col[ "]/g)?.length).toBe(30);
    expect(page.match(/<div class="col none/g)?.length).toBe(26);
    expect(page).toContain('<p class="say">Counted since 15 Dec</p>');
    expect(page).toContain('disabled aria-label="Earlier 30 days"');
    expect(page).toContain('Sites</h2></div><div class="cards flush">');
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
    store.addSite("other.example.com", NOW - 90 * DAY);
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
    store.addSite("other.example.com", NOW - 90 * DAY);
    store.applyBatch({ hits: [hit(site.id, NOW - DAY)] });
    expect(home(store)).toMatch(/Most read<\/h2>.*?<\/div><div class="cards flush">/);
  });

  test("R487: with no visit in the range the list is left out, heading and all", () => {
    const store = openStore(":memory:");
    const site = store.addSite("example.com", NOW - 90 * DAY);
    store.addSite("other.example.com", NOW - 90 * DAY);
    expect(home(store)).not.toContain("Most read");
    store.applyBatch({ hits: [hit(site.id, NOW - 40 * DAY)] });
    expect(home(store)).not.toContain("Most read");
    expect(read(store, "/", "r=12m")).toContain("Most read");
  });
});

describe("the row plot", () => {
  const base = {
    bars: [],
    pageViews: null,
    pageViewsChange: null,
    earlier: null,
    busiest: null,
    newVisits: 0,
    since: "2020-01-01",
  };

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
