import { describe, expect, test } from "bun:test";
import { type CountedHit, openStore, type Store } from "../../store";
import { homeView } from "../queries";
import { DEFAULT_RANGE, route } from "../routes";
import { renderScreen } from "../screens";
import { seedStore } from "../seed";
import { changeLine, rowPlot } from "../ui/components";
import { formatChange, formatNumber } from "../ui/format";

const NOW = Date.UTC(2026, 11, 18, 14, 5);
const DAY = 86_400_000;

function hit(siteId: number, at: number): CountedHit {
  return {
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
  };
}

const context = (store: Store) => ({
  store,
  timeZone: "UTC",
  now: NOW,
  range: DEFAULT_RANGE,
});

function home(store: Store): string {
  const page = renderScreen(route("/"), {
    ...context(store),
    preview: false,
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

/** The site cards of a page, in order, as their visible parts. */
function cards(page: string): Card[] {
  const list = /<nav class="cards" aria-label="Sites">([\s\S]*?)<\/nav>/.exec(page)?.[1] ?? "";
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
    // The site added 20 days ago has no counted range before: no change (R42).
    expect(view.sites.some((s) => s.series.visitsChange === null)).toBe(true);
  });

  test("R57: the site that rose most is edged and named, and no other", () => {
    const marked = view.sites.filter((s) => s.mostNewVisits).map((s) => s.site.host);
    expect(marked.length).toBe(1);
    const hot = cards(page).filter((c) => c.cls.split(" ").includes("hot"));
    expect(hot.map((c) => [c.name, c.note])).toEqual([[marked[0] ?? "", "Most new visits"]]);
  });

  test("R41: the hero and each card plot carry one bar a day", () => {
    expect(page.match(/<g class="b/g)?.length).toBe(30);
    expect(page.match(/<svg class="mini"/g)?.length).toBe(view.sites.length);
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

  test("R56, S4: Home warns in the header when no site has had a hit for 6 hours", () => {
    const store = openStore(":memory:");
    const site = store.addSite("example.com", NOW - 9 * DAY);
    store.applyBatch({ hits: [hit(site.id, NOW - 7 * 3_600_000)] });
    expect(home(store)).toContain('<p class="live warn">No hits since 07:05</p>');
  });
});

describe("the change line and the row plot", () => {
  const base = {
    bars: [],
    pageViews: null,
    pageViewsChange: null,
    busiest: null,
  };
  // The total holds the running hour too: 500 visits that the change never counts (R403b).
  const line = (
    comparedVisits: number | null,
    previousVisits: number | null,
    visitsChange: number | null,
    why = false,
  ) => {
    const visits = (comparedVisits ?? 0) + 500;
    const series = { ...base, visits, comparedVisits, previousVisits, visitsChange };
    return strip(changeLine(series, { why }).text);
  };

  test("R42: rise, fall, level and nothing to compare", () => {
    expect(line(105, 100, 5)).toBe("+5% · 5 more visits");
    expect(line(97, 100, -3)).toBe("\u22123% · 3 fewer visits");
    expect(line(100, 100, 0)).toBe("0% · as many visits as before");
    expect(line(1001, 1000, 0)).toBe("0% · 1 more visit");
    expect(line(null, null, null)).toBe("");
    expect(line(5, 0, null)).toBe("");
  });

  test("R404: a page with no change says why", () => {
    expect(line(null, null, null, true)).toBe("Not counted for the whole period before");
    expect(line(5, 0, null, true)).toBe("No visits in the period before");
    expect(line(105, 100, 5, true)).toBe("+5% · 5 more visits");
    const quiet = { ...base, visits: 0, comparedVisits: 0, previousVisits: 0, visitsChange: null };
    expect(strip(changeLine(quiet, { why: true }).text)).toBe("No visits in this period");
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
