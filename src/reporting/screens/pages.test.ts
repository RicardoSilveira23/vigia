import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type CountedHit, openStore, type Site, type Store, withPairs } from "../../store";
import { orderOf, rangeOf, route } from "../routes";
import { renderScreen } from "../screens";

const NOW = Date.UTC(2026, 11, 18, 14, 5);
const DAY = 86_400_000;

let store: Store;
let one: Site;
let two: Site;

/** `n` visits of a page, `ago` days before now. */
const visits = (site: Site, page: string, n: number, ago: number): CountedHit[] =>
  Array.from({ length: n }, () =>
    withPairs({
      ...{ siteId: site.id, at: NOW - ago * DAY, page, referrer: "", campaign: "" },
      ...{ browser: "Firefox", system: "Linux", size: "Laptop", country: "PT" },
      ...{ siteVisit: true, pageVisit: true },
    }),
  );

beforeEach(() => {
  store = openStore(":memory:");
  one = store.addSite("example.com", NOW - 90 * DAY);
  two = store.addSite("blog.example.com", NOW - 90 * DAY);
  store.applyBatch({
    hits: [
      ...visits(one, "/", 8, 2),
      ...visits(one, "/docs", 2, 2),
      ...visits(one, "/docs", 9, 32),
      ...visits(one, "/gone", 4, 32),
      ...visits(two, "/first", 6, 2),
    ],
    titles: [
      { siteId: one.id, page: "/", title: "Example" },
      { siteId: two.id, page: "/first", title: "A first post" },
    ],
  });
  store.setMark(one.id, { day: "2026-12-07", text: "Newsletter sent" });
});
afterEach(() => store.close());

function page(path: string): string {
  const { pathname, searchParams } = new URL(path, "http://127.0.0.1");
  const body = renderScreen(route(pathname, searchParams), {
    ...{ store, timeZone: "UTC", now: NOW, preview: false, pushContact: true },
    range: rangeOf(searchParams, "2026-12-18"),
    order: orderOf(searchParams),
    ingestOrigin: "https://count.example.com",
  });
  if (body === null) throw new Error(`${path} is not found`);
  return body;
}

/** The label, the words beside it, the figure and the lines under it. */
function hero(body: string): string[] {
  const markup = /data-part="hero">(.*?)<\/div>/s.exec(body)?.[1] ?? "";
  return markup
    .replace(/<[^>]*>/g, "|")
    .split("|")
    .map((words) => words.trim())
    .filter((words) => words !== "");
}
const headings = (body: string) =>
  [...body.matchAll(/<h2 id="sec-([^"]*)">([^<]*)</g)].map((m) => m[2]);
/** The names of the rows of a list. */
const rows = (body: string, part: string) => {
  const list = new RegExp(`data-part="${part}".*?</section>`, "s").exec(body)?.[0] ?? "";
  return [...list.matchAll(/<strong>([^<]*)<\/strong>/g)].map((m) => m[1]);
};

describe("Pages", () => {
  test("R541b, R515: it heads with the most visited page and its part of all visits, never with a total", () => {
    expect(hero(page("/pages"))).toEqual([
      ...["Most visited page", "50% of all", "8", "Home page", "example.com"],
    ]);
    expect(hero(page("/pages?site=example.com"))).toEqual([
      ...["Most visited page", "80% of all", "8", "Home page", "example.com"],
    ]);
    expect(hero(page("/pages?site=blog.example.com"))).toEqual([
      ...["Most visited page", "100% of all", "6", "A first post", "blog.example.com/first"],
    ]);
  });

  test("R526, R527: no button of the days before; the notes stand only on the graph of one site", () => {
    for (const path of ["/pages", "/pages?site=example.com"]) {
      expect(page(path)).not.toContain("data-compare");
      expect(page(path)).not.toContain('class="was"');
    }
    expect(page("/pages")).not.toContain("Newsletter sent");
    expect(page("/pages?site=example.com")).toContain("Newsletter sent");
  });

  test("R541b: the pages, then what rose and what fell, one that fell to 0 among them", () => {
    const all = page("/pages");
    expect(headings(all)).toEqual([
      ...["Most visited pages", "More visits than before", "Fewer visits than before"],
    ]);
    expect(rows(all, "pages")).toEqual(["example.com", "A first post", "/docs"]);
    expect(rows(all, "rose")).toEqual(["example.com", "A first post"]);
    expect(rows(all, "fell")).toEqual(["/docs", "/gone"]);
    const own = page("/pages?site=blog.example.com");
    expect(headings(own)).toEqual(["Most visited pages", "More visits than before"]);
  });

  test("R541d: without a visit it says so and lists nothing, also not what fell", () => {
    const none = page("/pages?site=example.com&r=7d&back=1");
    expect(none).toContain('<p class="empty-list">No visits in these days</p>');
    expect(headings(none)).toEqual([]);
    const before = page("/pages?back=4");
    expect(before).toContain('<p class="empty-list">Nothing was counted in these days</p>');
    expect(headings(before)).toEqual([]);
  });

  test("R512: the pages of a new site say so beside older ones, and not where all are new", () => {
    const young = store.addSite("young.example.com", NOW - 9 * DAY);
    store.applyBatch({ hits: visits(young, "/young", 3, 2) });
    expect(page("/pages").match(/<small>new<\/small>/g)).toHaveLength(1);
    expect(page("/pages?site=young.example.com")).not.toContain("<small>new</small>");
    store.removeSite(one.id);
    store.removeSite(two.id);
    expect(page("/pages")).toContain("/young");
    expect(page("/pages")).not.toContain("<small>new</small>");
  });
});
