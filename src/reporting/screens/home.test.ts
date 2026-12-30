import { describe, expect, test } from "bun:test";
import { type CountedHit, openStore, type Store, withPairs } from "../../store";
import { homeView } from "../queries";
import { DEFAULT_RANGE, orderOf, rangeOf, route } from "../routes";
import { renderScreen } from "../screens";
import { seedStore } from "../seed";
import { formatNumber } from "../ui/format";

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

const context = (store: Store) => ({ store, timeZone: "UTC", now: NOW, range: DEFAULT_RANGE });

function screen(store: Store, path: string): string {
  const { pathname, searchParams } = new URL(path, "http://127.0.0.1");
  const page = renderScreen(route(pathname, searchParams), {
    ...context(store),
    range: rangeOf(searchParams, "2026-12-18"),
    order: orderOf(searchParams),
    preview: false,
    pushContact: true,
    ingestOrigin: "https://count.example.com",
  });
  if (page === null) throw new Error(`${path} rendered nothing`);
  return page;
}
const home = (store: Store, params = "") => screen(store, `/?${params}`);

/** Adds a site counted for 90 days, with so many visits 5 days ago and so many 40 days ago. */
function add(store: Store, host: string, now: number, before: number, added = 90): number {
  const { id } = store.addSite(host, NOW - added * DAY);
  const at = (n: number, days: number) =>
    Array.from({ length: n }, () => hit(id, NOW - days * DAY));
  const hits = [...at(before, 40), ...at(now, 5)];
  if (hits.length > 0) store.applyBatch({ hits });
  return id;
}

const strip = (s: string) => s.replace(/<[^>]*>/g, "");
const words = (page: string, cls: string) =>
  strip(new RegExp(`class="${cls}"[^>]*>(.*?)</p>`, "s").exec(page)?.[1] ?? "");

interface Row {
  readonly name: string;
  readonly href: string;
  readonly spoken: string | null;
  readonly value: string | null;
  readonly change: string | null;
  readonly tone: string | null;
  /** Each piece of the bar with its width in percent. */
  readonly bar: Readonly<Record<string, number>>;
  readonly days: string | null;
  readonly scale: string | null;
  readonly waits: boolean;
}

/** The rows of the sites, in order, as what they show and carry. */
const rows = (page: string): Row[] =>
  [...page.matchAll(/<a class="site( waits)? site-\d+"([^>]*)>(.*?)<\/a>/gs)].map((m) => {
    const [, waits, attrs = "", inner = ""] = m;
    const attr = (name: string) => new RegExp(` ${name}="([^"]*)"`).exec(attrs)?.[1] ?? null;
    const part = (cls: string) => {
      const found = new RegExp(`<span class="${cls}">(.*?)</span>`, "s").exec(inner);
      return found === null ? null : strip(found[1] ?? "");
    };
    const pieces = inner.matchAll(/<svg class="(\w+)" width="([\d.]+)%"\/>/g);
    return {
      name: part("nm") ?? "",
      href: (attr("href") ?? "").replaceAll("&amp;", "&"),
      spoken: attr("aria-label"),
      value: part("v"),
      change: part("c(?: none)?"),
      tone: /<b class="(up|down)">/.exec(inner)?.[1] ?? null,
      bar: Object.fromEntries([...pieces].map(([, name, width]) => [name, Number(width)])),
      days: attr("data-days"),
      scale: attr("data-scale"),
      waits: waits !== undefined,
    };
  });

/** The one row of a store with two sites that has this name. */
function row(store: Store, host: string, params = ""): Row {
  const found = rows(home(store, params)).find(({ name }) => name === host);
  if (found === undefined) throw new Error(`no row of ${host}`);
  return found;
}

describe("the rows of a seeded store", () => {
  const store = openStore(":memory:");
  seedStore(store, { years: 2, sites: 6, seed: 2026, now: NOW });
  const view = homeView(context(store), DEFAULT_RANGE);
  const page = home(store);

  test("R520: a row for each site, in the query's order, with its visits and a link at the same range", () => {
    expect(rows(page).map(({ name, value }) => [name, value])).toEqual(
      view.sites.map(({ site, series }) => [site.host, formatNumber(series.visits ?? -1)]),
    );
    for (const { name, href } of rows(home(store, "r=7d")))
      expect(href).toBe(`/sites/${name}?r=7d`);
  });

  test("R513: the total says the change of the sites that have one and the visits of new ones apart, added up", () => {
    const { total, sites } = view;
    const diff = (total.comparedVisits ?? 0) - (total.previousVisits ?? 0);
    const added = sites
      .filter(({ series }) => series.visitsChange === null)
      .reduce((sum, { series }) => sum + (series.visits ?? 0), 0);
    expect(words(page, "total-line")).toBe(
      `All visits${formatNumber(total.visits ?? -1)}${formatNumber(Math.abs(diff))} ${diff > 0 ? "more" : "fewer"} and ${formatNumber(added)} new`,
    );
    expect(added).toBeGreaterThan(0);
  });

  test("R510: no percent anywhere on the panel", () => {
    const panel = /<section class="panel.*?<\/section>/s.exec(page)?.[0] ?? "";
    expect(strip(panel)).not.toContain("%");
  });

  test("R523: each row carries the days and the scale of its own graph", () => {
    const seen = rows(page);
    view.sites.forEach(({ series }, i) => {
      const days = seen[i]?.days?.split(" ") ?? [];
      expect(days).toEqual(series.bars.map(({ visits }) => (visits === null ? "-" : `${visits}`)));
      expect(seen[i]?.scale).toMatch(/^\d+:[\d.]+( \d+:[\d.]+)*$/);
    });
  });

  test("R522: the graph is there once, with the line of the total for each width", () => {
    expect(page.match(/data-graph/g)).toHaveLength(1);
    expect(page.match(/<summary><span class="name">All visits/g)).toHaveLength(1);
    expect(page).toContain('<svg class="scale"');
  });
});

describe("what a row says", () => {
  const of = (now: number, before: number) => {
    const store = openStore(":memory:");
    add(store, "a.example.com", now, before);
    add(store, "b.example.com", 1, 1);
    return row(store, "a.example.com");
  };

  test.each([
    [103, 100, "3 more", null],
    [30, 27, "3 more", "up"],
    [29, 27, "2 more", null],
    [110, 100, "10 more", "up"],
    [109, 100, "9 more", null],
    [90, 100, "10 fewer", "down"],
    [91, 100, "9 fewer", null],
    [5, 5, "the same", null],
  ] as const)(
    "R510, R511: %p visits after %p reads %p, in the colour %p",
    (now, before, change, tone) => {
      expect(of(now, before)).toMatchObject({ change, tone, value: String(now) });
    },
  );

  test("R512: a site counted since a day of the range is new; before it there is nothing to say", () => {
    const store = openStore(":memory:");
    add(store, "a.example.com", 4, 0, 29);
    add(store, "b.example.com", 4, 0, 30);
    expect(row(store, "a.example.com")).toMatchObject({ change: "new", tone: null });
    expect(row(store, "b.example.com")).toMatchObject({ change: "", tone: null });
  });

  test("R512: where every site is new no row says it, the total says since when", () => {
    const store = openStore(":memory:");
    add(store, "a.example.com", 4, 0, 20);
    add(store, "b.example.com", 4, 0, 10);
    for (const host of ["a.example.com", "b.example.com"])
      expect(row(store, host)).toMatchObject({ change: "", tone: null });
    expect(home(store)).not.toContain("<small>new</small>");
    expect(home(store)).toContain("Counted since 28 Nov");
  });

  test("R510, R517: its spoken name has the visits and the change in words", () => {
    expect(of(6, 5).spoken).toBe("a.example.com, 6 visits, 1 more than the 30 days before");
    expect(of(1, 1).spoken).toBe("a.example.com, 1 visit, the same as the 30 days before");
    const store = openStore(":memory:");
    add(store, "a.example.com", 4, 0, 20);
    add(store, "b.example.com", 4, 1);
    expect(row(store, "a.example.com").spoken).toBe("a.example.com, 4 visits, new");
  });
});

describe("the bar of a row", () => {
  const store = openStore(":memory:");
  add(store, "rose.example.com", 50, 20);
  add(store, "fell.example.com", 30, 100);
  add(store, "new.example.com", 40, 0, 20);
  add(store, "same.example.com", 10, 10);

  test("R514: bars are measured against the largest figure, now or before; the mark is at the visits before", () => {
    expect(row(store, "rose.example.com").bar).toEqual({ gained: 50, kept: 20, was: 20 });
    expect(row(store, "fell.example.com").bar).toEqual({ lost: 100, kept: 30, was: 100 });
    expect(row(store, "same.example.com").bar).toEqual({ kept: 10, was: 10 });
  });

  test("R514: a site without a change has a plain bar and no mark", () => {
    expect(row(store, "new.example.com").bar).toEqual({ kept: 40 });
  });

  test("R514: the legend names the span before, and is seen only when a bar has the mark", () => {
    const hidden = (page: string) => /<p class="stands-for"[^>]* hidden>/.test(page);
    expect(words(home(store), "stands-for")).toBe("the 30 days before");
    expect(hidden(home(store))).toBe(false);
    expect(hidden(home(store, "r=12m"))).toBe(true);
    const early = openStore(":memory:");
    add(early, "a.example.com", 3, 0, 20);
    add(early, "b.example.com", 2, 0, 20);
    expect(hidden(home(early))).toBe(true);
  });

  test("R573: a width is an attribute: the page has no style attribute", () => {
    expect(home(store)).not.toMatch(/ style=/);
  });
});

describe("what the lists carry for a day that is read", () => {
  const marks = (tag: string) =>
    Object.fromEntries([...tag.matchAll(/data-([a-z-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  /** The attributes of the row of a site and of the total. */
  const carried = (page: string, host: string) =>
    marks(new RegExp(`<a class="site[^>]*aria-label="${host},[^>]*>`).exec(page)?.[0] ?? "");
  const total = (page: string) => marks(/<div class="total"[^>]*>/.exec(page)?.[0] ?? "");
  const nth = (packed: string | undefined, bar: number) => packed?.split(" ").at(bar);

  // A visit an hour for ten weeks, and a site without a whole day yet, so without a usual.
  const store = openStore(":memory:");
  const old = store.addSite("old.example.com", NOW - 70 * DAY).id;
  const young = store.addSite("young.example.com", NOW - DAY / 2).id;
  const hourly = (id: number, days: number) =>
    Array.from({ length: days * 24 }, (_, i) => hit(id, NOW - i * (DAY / 24)));
  store.applyBatch({ hits: [...hourly(old, 60), ...hourly(young, 0.5)] });

  test("R533, R534: a site carries its usual of every day, and for today its visits up to the last full hour", () => {
    const row = carried(home(store), "old.example.com");
    // 14:05: 15 visits so far, 14 of them in hours that have ended, as on every day before.
    expect([nth(row.days, -1), nth(row.usual, -1), row["so-far"]]).toEqual(["15", "14", "14"]);
    expect([nth(row.days, -2), nth(row.usual, -2)]).toEqual(["24", "24"]);
    expect(carried(home(store, "back=1"), "old.example.com")["so-far"]).toBeUndefined();
  });

  test("R513, R533: the total carries the usual of the sites that have one, and what the others had apart", () => {
    const young = carried(home(store), "young.example.com");
    expect(young.usual).toBe(Array(30).fill("-").join(" "));
    expect(young["so-far"]).toBeUndefined();
    const all = total(home(store));
    expect([nth(all.usual, -2), nth(all.new, -2)]).toEqual(["24", "-"]);
    expect([nth(all.usual, -1), all["so-far"], nth(all.new, -1)]).toEqual(["14", "14", "12"]);
  });

  test("R533: the legend names what is usual on each day", () => {
    const names = (page: string) =>
      /class="stands-for" data-usual="([^"]*)"/.exec(page)?.[1]?.split("|");
    expect(names(home(store, "r=7d"))).toEqual([
      ...["a usual Sat", "a usual Sun", "a usual Mon", "a usual Tue", "a usual Wed", "a usual Thu"],
      "usual by now",
    ]);
    expect(names(home(store, "r=12m&back=1"))).toEqual(Array(12).fill("a usual month"));
  });

  test("R515: a source's share is its part of all visits, not of the rows shown", () => {
    const many = openStore(":memory:");
    const { id } = many.addSite("example.com", NOW - 90 * DAY);
    const from = Array.from({ length: 20 }, (_, i) => ({
      ...hit(id, NOW - DAY),
      ...withPairs({ ...hit(id, NOW - DAY), referrer: `r${i}.example` }),
    }));
    many.applyBatch({ hits: from });
    add(many, "app.example.com", 0, 0);
    const list = /data-part="referrer".*?<\/section>/s.exec(home(many))?.[0] ?? "";
    const shares = [...list.matchAll(/<span class="part">([^<]*)</g)].map((m) => m[1]);
    expect(shares).toEqual(Array(6).fill("5%"));
  });
});

describe("which sites have a row", () => {
  test("R520: a range that ends before a site was added has no row of it", () => {
    const store = openStore(":memory:");
    add(store, "old.example.com", 2, 3);
    add(store, "late.example.com", 2, 0, 29);
    const names = (params: string) => rows(home(store, params)).map(({ name }) => name);
    expect(names("")).toEqual(["late.example.com", "old.example.com"]);
    expect(names("back=1")).toEqual(["old.example.com"]);
  });

  test("R520: a site that waits for its first visit comes last, without a bar, a figure or days", () => {
    const store = openStore(":memory:");
    store.addSite("a.example.com", NOW - DAY);
    add(store, "z.example.com", 1, 0);
    for (const order of ["", "order=name", "order=change"]) {
      const last = rows(home(store, order)).at(-1);
      expect(last).toMatchObject({ name: "a.example.com", waits: true, value: null, days: null });
      expect(last?.bar).toEqual({});
    }
    expect(home(store)).toContain("Waiting for its first visit");
  });

  test.each([
    [8, null],
    [9, "Show all 9 sites"],
    [24, "Show all 24 sites"],
  ] as const)("R520: with %p sites the button after the first 8 reads %p", (count, button) => {
    const store = openStore(":memory:");
    for (let i = 0; i < count; i += 1) add(store, `s${i}.example.com`, 1, 0);
    const page = home(store);
    expect(rows(page)).toHaveLength(count);
    const [first = "", rest] = page.split('id="more-sites"');
    expect(rows(first)).toHaveLength(8);
    expect(/<summary>(Show[^<]*)/.exec(rest ?? "")?.[1] ?? null).toBe(button);
  });
});

describe("the order of the sites", () => {
  const store = openStore(":memory:");
  add(store, "b.example.com", 9, 9);
  add(store, "c.example.com", 7, 1);
  add(store, "a.example.com", 2, 3);
  add(store, "d.example.com", 3, 0, 20);
  store.addSite("0.example.com", NOW - DAY);
  const names = (params: string) => rows(home(store, params)).map(({ name }) => name.slice(0, 1));

  test("R521: by visits, by the size of the change with sites without one after, or by name", () => {
    expect(names("")).toEqual(["b", "c", "d", "a", "0"]);
    expect(names("order=change")).toEqual(["c", "a", "b", "d", "0"]);
    expect(names("order=name")).toEqual(["a", "b", "c", "d", "0"]);
    expect(names("order=size")).toEqual(names(""));
  });

  test("R521: the button says the order, and without script opens the three to choose from", () => {
    const page = home(store, "order=change&r=7d");
    expect(page).toContain('popovertarget="dialog-order" aria-label="Order: Biggest change"');
    const list = /<dialog [^>]*id="dialog-order" popover.*?<\/dialog>/s.exec(page)?.[0] ?? "";
    const link =
      /<a class="choice" href="([^"]*)"( aria-current="true")?><span class="tt">([^<]*)/g;
    expect(
      [...list.matchAll(link)].map((m) => [
        m[1]?.replaceAll("&amp;", "&"),
        m[3],
        m[2] !== undefined,
      ]),
    ).toEqual([
      ["/?r=7d", "Most visits", false],
      ["/?order=change&r=7d", "Biggest change", true],
      ["/?order=name&r=7d", "Name", false],
    ]);
  });

  test("R521: another range keeps the order", () => {
    expect(home(store, "order=name")).toContain('href="/?order=name&amp;r=7d"');
    expect(home(store, "order=size")).not.toContain("order=size");
  });
});

describe("all visits", () => {
  const sites = (count: number) => {
    const store = openStore(":memory:");
    for (let i = 0; i < count; i += 1) add(store, `s${i}.example.com`, 1, 0, 20);
    return store;
  };

  test("R522: the graph of a phone comes closed, however few sites there are", () => {
    for (const count of [2, 3, 4]) expect(home(sites(count))).toContain("<details><summary>");
  });

  test("R541d, I5: a range without a visit says so, one that was not counted says that", () => {
    const store = openStore(":memory:");
    add(store, "a.example.com", 0, 3);
    add(store, "b.example.com", 0, 0);
    expect(words(home(store), "total-line")).toBe("All visits03 fewer");
    expect(words(home(store, "back=4"), "total-line")).toBe(
      "All visits–Nothing was counted in these days",
    );
    const early = openStore(":memory:");
    const { id } = early.addSite("a.example.com", NOW - 10 * DAY);
    early.addSite("b.example.com", NOW - 10 * DAY);
    early.applyBatch({ hits: [hit(id, NOW - 9 * DAY)] });
    expect(words(home(early, "r=7d"), "total-line")).toEndWith("No visits in these days");
    expect(home(early, "r=7d")).toContain('data-part="none"');
  });

  test("R525: on the fourth day the graph has all 30 days, those before it not counted", () => {
    const store = openStore(":memory:");
    const a = store.addSite("example.com", NOW - 3 * DAY);
    const b = store.addSite("blog.example.com", NOW - 2 * DAY);
    store.applyBatch({ hits: [hit(a.id, NOW - 3 * DAY), hit(a.id, NOW - DAY), hit(b.id, NOW)] });
    const page = home(store);
    expect(page.match(/<div class="col[ "]/g)).toHaveLength(30);
    expect(page.match(/<div class="col none/g)).toHaveLength(26);
    expect(page).toContain('disabled aria-label="Earlier 30 days"');
    expect(words(page, "total-line")).toBe("All visits3Counted since 15 Dec");
  });
});

describe("before the first visit", () => {
  const PLACES = ["/", "/sources", "/pages"] as const;

  test("R524: without a site each place says so and how it works; no figure, no range, no order", () => {
    for (const path of PLACES) {
      const page = screen(openStore(":memory:"), path);
      expect(page).toContain('<p class="notice-words">No sites yet</p>');
      expect(page).toMatch(/<a class="main-btn" href="\/add">.*?Add a site<\/a>/);
      expect(page).toContain("How it works</h2>");
      expect(page.match(/<ol class="how">.*?<\/ol>/s)?.[0].match(/<li>/g)).toHaveLength(3);
      expect(page).not.toMatch(/data-part="(hero|range|total)"|popovertarget="dialog-order"/);
    }
  });

  test("R524: a phone says Vigia over the first run of Overview, a wide screen the place", () => {
    const page = screen(openStore(":memory:"), "/");
    expect(page).toContain('<span class="tt narrow">Vigia</span>');
    expect(page).toContain('<span class="whole"><span class="tt">Overview</span></span>');
  });

  test("R524: with sites and no visit each place has the code to paste and the sites that wait", () => {
    const store = openStore(":memory:");
    store.addSite("a.example.com", NOW - DAY);
    store.addSite("b.example.com", NOW - DAY);
    for (const path of PLACES) {
      const page = screen(store, path);
      expect(page).toContain('<p class="notice-words">Waiting for the first visit</p>');
      const code = /<code class="code">(.*?)<\/code>/s.exec(page)?.[1] ?? "";
      expect(strip(code)).toBe(
        "&lt;script defer src=&quot;https://count.example.com/count.js&quot;&gt;&lt;/script&gt;",
      );
      expect(page).toContain("Paste this code into every page, before &lt;/head&gt;.");
      expect(page.match(/<small>Waiting for its first visit<\/small>/g)).toHaveLength(2);
      // Each row leads to its site, and there is a way to add one more.
      expect(page).toMatch(/<a class="item" href="\/sites\/b\.example\.com">/);
      expect(page).toMatch(/<a class="quiet-btn" href="\/add" aria-label="Add a site">/);
      // Copying needs the script: without it the code is there to select (R506).
      expect(page).toMatch(/<button type="button" class="main-btn" data-copy data-scripted>/);
      expect(page).not.toMatch(/data-part="(hero|range|total)"|popovertarget="dialog-order"/);
    }
    // One visit of one of them brings the figures.
    store.applyBatch({ hits: [hit(1, NOW)] });
    for (const path of PLACES) expect(screen(store, path)).toContain('data-part="range"');
  });
});
