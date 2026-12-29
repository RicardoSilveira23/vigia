// Sources, pages and one source over all sites, and of one (R513, R541, R541a, R541b): each list is the
// sum of what the sites counted, day by day, and its change that of the sites that have one.
import { afterEach, describe, expect, test } from "bun:test";
import { prng } from "../../ingest/rules/test-gen";
import {
  type CountedHit,
  type DayRange,
  HOUR_MS,
  type NameFigures,
  openStore,
  type PairNames,
  type Store,
  withPairs,
} from "../../store";
import { comparison, laterOf, RANGE_LENGTHS, type Range, rangeAt, todayIn } from "../dates";
import { seedStore } from "../seed";
import { changeOf, rowChangeWords, screenChangeWords, sitesChangeWords } from "../ui/words";
import { type ChangedRow, listedName, NO_NAME, OTHER } from "./lists";
import { pagesView } from "./pages";
import { allSourceView, sourceView } from "./source";
import { sourcesView } from "./sources";
import { homeView, LIST_DIMENSIONS, pageView, type QueryContext, siteView } from "./views";

const DAY = 24 * HOUR_MS;
const NOW = Date.UTC(2026, 11, 18, 14, 20);

const open: Store[] = [];
function storeAt(timeZone = "UTC", began = 0): Store {
  const store = openStore(":memory:", { timeZone, now: () => began });
  open.push(store);
  return store;
}
afterEach(() => {
  for (const store of open.splice(0)) store.close();
});

type Extra = Partial<Omit<CountedHit, "pairs">> & { pairs?: Partial<PairNames> };
function hit(siteId: number, at: number, { pairs, ...extra }: Extra = {}): CountedHit {
  const base = withPairs({
    siteId,
    at,
    page: "/",
    referrer: "Google",
    campaign: "",
    browser: "Firefox",
    system: "Linux",
    size: "Laptop",
    country: "PT",
    siteVisit: true,
    pageVisit: true,
    ...extra,
  });
  return { ...base, pairs: { ...base.pairs, ...pairs } };
}
const many = (n: number, siteId: number, at: number, extra: Extra = {}) =>
  Array.from({ length: n }, () => hit(siteId, at, extra));

const names = (rows: readonly { name: string }[] | undefined) => rows?.map((row) => row.name);
const at = (store: Store, now = NOW, timeZone = "UTC"): QueryContext => ({ store, timeZone, now });

/** Three sites on one store: one counted for years, one added inside the last 30 days, one in 5 weeks. */
function randomStore(next: () => number, timeZone: string, now: number, values: number) {
  const store = storeAt(timeZone);
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() ** 2 * list.length)] as T;
  const list = (prefix: string, ...others: string[]) => [
    ...others,
    ...Array.from({ length: values }, (_, i) => `${prefix}${i}`),
  ];
  const pages = list("/p", "/", OTHER);
  const referrers = list("r", NO_NAME, OTHER);
  const campaigns = list("c", NO_NAME, NO_NAME);
  const countries = ["PT", "US", "Unknown"];
  const browsers = ["Firefox", "Chrome", "Safari", "Edge", "Opera", "Samsung", OTHER];
  for (const [host, days] of [
    ["old.example.com", 1200],
    ["young.example.com", 20],
    ["recent.example.com", 35],
  ] as const) {
    const added = now - days * DAY;
    const site = store.addSite(host, added);
    const from = Math.max(added, now - 760 * DAY);
    const hits = Array.from({ length: 1500 }, () => {
      const siteVisit = next() < 0.6;
      return hit(site.id, from + Math.floor(next() ** 0.5 * (now - from)), {
        page: pick(pages),
        referrer: pick(referrers),
        campaign: pick(campaigns),
        browser: pick(browsers),
        country: pick(countries),
        siteVisit,
        pageVisit: siteVisit || next() < 0.5,
      });
    });
    store.applyBatch({ hits });
  }
  return store;
}

/** Runs `check` on random stores in three zones, over every length and one range back. */
function overStores(
  seed: number,
  values: number,
  check: (context: QueryContext, choice: { length: Range["length"]; back: number }) => void,
): void {
  const next = prng(seed);
  for (const timeZone of ["UTC", "Asia/Kolkata", "America/New_York"]) {
    const now = Date.UTC(2026, 11, 18) + Math.floor(next() * DAY);
    const context = at(randomStore(next, timeZone, now, values), now, timeZone);
    for (const length of RANGE_LENGTHS) {
      for (const back of [0, 1]) check(context, { length, back });
    }
  }
}

/** Figures that may be missing added up; null when all are. */
const sum = (list: readonly (number | null | undefined)[]) =>
  list.every((value) => value === null || value === undefined)
    ? null
    : list.reduce<number>((total, value) => total + (value ?? 0), 0);

describe("the lists over all sites", () => {
  test("R541a, R513: are the sum of the sites' own, day by day, with their change (property)", () => {
    let rows = 0;
    // So few values that no list is cut.
    overStores(541, 40, (context, choice) => {
      const all = sourcesView(context, null, choice);
      const own = context.store.sites().map((site) => sourcesView(context, site.id, choice));
      const what = `${context.timeZone}, now ${context.now}, ${choice.length} back ${choice.back}`;
      for (const dimension of ["referrer", "campaign", "country"] as const) {
        const found = all?.lists[dimension] ?? [];
        const lists = own.map((view) => view?.lists[dimension] ?? []);
        const listed = new Set(lists.flatMap((list) => list.map((row) => row.name)));
        expect(new Set(names(found)), what).toEqual(listed);
        for (const row of found) {
          rows += 1;
          const parts = lists.map((list) => list.find(({ name }) => name === row.name));
          expect([row.visits, row.newVisits], `${what}, ${dimension} ${row.name}`).toEqual([
            sum(parts.map((part) => part?.visits)) ?? 0,
            sum(parts.map((part) => part?.newVisits)) ?? 0,
          ]);
          // What a site without the row counted of it is 0 on the days the site was counted.
          const days = all?.range.buckets.map((bar) => {
            const at = own.map((view, i) => {
              const bars = view?.total.bars.find(({ key }) => key === bar.key);
              if (bars === undefined || bars.visits === null) return null;
              const index = view?.range.buckets.findIndex(({ key }) => key === bar.key) ?? -1;
              return parts[i]?.days[index] ?? 0;
            });
            return sum(at);
          });
          expect(row.days, `${what}, ${dimension} ${row.name}`).toEqual(days ?? []);
          expect(sum(row.days) ?? 0).toBe(row.visits);
        }
      }
      for (const of of ["total", "referred"] as const) {
        const parts = own.map((view) => view?.[of]);
        for (const figure of [
          "visits",
          "pageViews",
          "comparedVisits",
          "previousVisits",
          "newVisits",
        ] as const) {
          expect(all?.[of][figure] ?? null, `${what}, ${of} ${figure}`).toBe(
            sum(parts.map((part) => part?.[figure])),
          );
        }
      }
    });
    expect(rows).toBeGreaterThan(500);
  });

  test("R541, R541a, R513: every row is what the store counted, what is cut in Other last (property)", () => {
    let folded = 0;
    overStores(542, 130, (context, choice) => {
      const { store, timeZone, now } = context;
      const view = sourcesView(context, null, choice);
      if (view === null) throw new Error("no view");
      const today = todayIn(now, timeZone);
      const spans = comparison(rangeAt(choice.length, today, choice.back), now, timeZone);
      const sites = store
        .sites()
        .map((site) => ({ siteId: site.id, first: todayIn(site.addedAt, timeZone) }));
      const what = `${timeZone}, now ${now}, ${choice.length} back ${choice.back}`;
      for (const dimension of LIST_DIMENSIONS) {
        const rows = view.lists[dimension];
        const band = ["size", "browser", "system"].includes(dimension);
        const limit = band ? 5 : 100;
        expect(rows.length, what).toBeLessThanOrEqual(limit);
        if (rows.length === limit) folded += 1;
        const listed = new Set(names(rows));
        const cut = rows.length === limit && rows.at(-1)?.name === OTHER;
        /** Visits by the row they stand in: a name in no row stands in Other only in a cut list. */
        const byRow = (figures: readonly NameFigures[]) => {
          const visits = new Map<string, number>();
          for (const { name: stored, visits: more } of figures) {
            const name = listedName(dimension, stored);
            if (name === null) continue;
            const row = listed.has(name) || !cut ? name : OTHER;
            visits.set(row, (visits.get(row) ?? 0) + more);
          }
          return visits;
        };
        const read = ({ siteId, from, to }: DayRange) =>
          from > to ? [] : store.dayBreakdown({ siteId, from, to }, dimension);
        const expected = view.range.buckets.map((bar) => {
          const counted = sites.filter(({ first }) => first <= bar.to);
          if (counted.length === 0) return null;
          return byRow(
            counted.flatMap(({ siteId, first }) =>
              read({ siteId, from: laterOf(bar.from, first), to: bar.to }),
            ),
          );
        });
        const whole = ({ siteId, first }: (typeof sites)[number]) =>
          read({ siteId, from: laterOf(view.range.from, first), to: view.range.to });
        const hours = (siteId: number, span: (typeof spans)["hours"]) =>
          span === null ? [] : store.hourBreakdown({ siteId, ...span }, dimension);
        const compared = sites.filter(({ first }) => first < spans.from);
        const now_ = byRow(compared.flatMap(whole));
        const leftOut = byRow(compared.flatMap(({ siteId }) => hours(siteId, spans.leftOut)));
        const before = byRow(
          compared.flatMap(({ siteId }) => [
            ...read({ siteId, from: spans.from, to: spans.to }),
            ...hours(siteId, spans.hours),
          ]),
        );
        const fresh = byRow(sites.filter((site) => !compared.includes(site)).flatMap(whole));
        for (const row of rows) {
          expect([row.name, ...row.days], `${what}, ${dimension}`).toEqual([
            row.name,
            ...expected.map((visits) => (visits === null ? null : (visits.get(row.name) ?? 0))),
          ]);
          // The parts of a band have no change.
          expect("comparedVisits" in row, `${what}, ${dimension}`).toBe(!band);
          if (!("comparedVisits" in row)) continue;
          const none = compared.length === 0;
          expect(
            [row.name, row.comparedVisits, row.previousVisits, row.newVisits],
            `${what}, ${dimension}`,
          ).toEqual([
            row.name,
            none ? null : (now_.get(row.name) ?? 0) - (leftOut.get(row.name) ?? 0),
            none ? null : (before.get(row.name) ?? 0),
            fresh.get(row.name) ?? 0,
          ]);
        }
        const order = rows.filter((row) => row.name !== OTHER);
        expect(rows.slice(0, order.length), what).toEqual(order);
        for (const [i, row] of order.entries()) {
          const above = order[i - 1];
          if (above === undefined) continue;
          expect(
            above.visits > row.visits || (above.visits === row.visits && above.name < row.name),
          ).toBe(true);
        }
      }
    });
    expect(folded).toBeGreaterThan(20);
  });

  test("R540, R541: a site's screen has the lists of its Sources, and their rows change as the sources do", () => {
    const store = storeAt();
    const [site] = seedStore(store, { years: 2.2, sites: 1, seed: 9, now: NOW });
    const id = site?.id ?? 0;
    for (const length of RANGE_LENGTHS) {
      const view = sourcesView(at(store), id, { length });
      const screen = siteView(at(store), id, { length });
      expect(view).toMatchObject({ site, today: screen?.today, range: screen?.range });
      expect(view?.total).toEqual(screen?.series as NonNullable<typeof screen>["series"]);
      for (const kind of ["referrer", "campaign", "country"] as const) {
        const plain = view?.lists[kind].map(({ name, visits, pageViews, days }) => ({
          name,
          visits,
          pageViews,
          days,
        }));
        if (kind !== "campaign") expect(plain).toEqual([...(screen?.lists[kind] ?? [])]);
        for (const row of view?.lists[kind] ?? []) {
          if (row.name === OTHER) continue;
          const own = sourceView(at(store), id, kind, row.name, { length })?.series;
          expect([row.comparedVisits, row.previousVisits]).toEqual([
            own?.comparedVisits ?? null,
            own?.previousVisits ?? null,
          ]);
        }
      }
    }
  });

  test("R502b: a site that is not listed has neither sources nor pages; all sites always have", () => {
    const store = storeAt();
    expect(sourcesView(at(store), 7, { length: "30d" })).toBeNull();
    expect(pagesView(at(store), 7, { length: "30d" })).toBeNull();
    const none = sourcesView(at(store), null, { length: "30d" });
    expect(none).toMatchObject({ site: null, hosts: [], marks: [] });
    expect(none?.total.visits).toBeNull();
    expect(none?.lists.referrer).toEqual([]);
    expect(pagesView(at(store), null, { length: "30d" })).toMatchObject({
      site: null,
      top: null,
      pages: [],
      rose: [],
      fell: [],
    });
  });

  test("R541: marks and hosts come with the sources of a site", () => {
    const store = storeAt();
    const site = store.addSite("example.com", NOW - 90 * DAY);
    store.addSite("docs.example.com", NOW - 90 * DAY);
    const mark = { day: "2026-12-10", text: "Launch" };
    store.setMark(site.id, mark);
    const hosts = ["docs.example.com", "example.com"];
    expect(sourcesView(at(store), site.id, { length: "30d" })).toMatchObject({
      marks: [mark],
      hosts,
    });
    expect(sourcesView(at(store), null, { length: "30d" })).toMatchObject({ marks: [], hosts });
    expect(pagesView(at(store), site.id, { length: "30d" })?.marks).toEqual([mark]);
    expect(pagesView(at(store), null, { length: "30d" })?.marks).toEqual([]);
  });
});

describe("the visits that had a referrer", () => {
  test("R541, R513: are all but those with none, in two parts over several sites", () => {
    const store = storeAt();
    const old = store.addSite("old.example.com", NOW - 90 * DAY);
    const young = store.addSite("young.example.com", NOW - 10 * DAY);
    const none = { referrer: NO_NAME };
    store.applyBatch({
      hits: [
        ...many(5, old.id, NOW - 2 * DAY),
        ...many(4, old.id, NOW - 2 * DAY, none),
        // The running hour is in the total and in no change, nor among the new.
        ...many(2, old.id, NOW),
        ...many(1, old.id, NOW, none),
        ...many(3, old.id, NOW - 32 * DAY, { referrer: OTHER }),
        ...many(8, old.id, NOW - 32 * DAY, none),
        ...many(7, young.id, NOW - 3 * DAY, { referrer: "Bing" }),
        ...many(6, young.id, NOW - 3 * DAY, none),
      ],
    });
    const all = sourcesView(at(store), null, { length: "30d" });
    expect(all?.total).toMatchObject({ visits: 25, comparedVisits: 9, previousVisits: 11 });
    expect(all?.total.newVisits).toBe(13);
    expect(all?.referred).toMatchObject({
      visits: 14,
      comparedVisits: 5,
      previousVisits: 3,
      newVisits: 7,
    });
    expect(all?.referred.bars.slice(-4).map((bar) => bar.visits)).toEqual([7, 5, 0, 2]);
    expect(all?.referred.earlier?.reduce((total, visits) => total + visits, 0)).toBe(3);
    expect(all?.fresh).toEqual([{ host: young.host, since: "2026-12-08" }]);
    expect(all?.lists.referrer).toMatchObject([
      { name: "Direct", visits: 11, comparedVisits: 4, previousVisits: 8, newVisits: 6 },
      { name: "Bing", visits: 7, comparedVisits: 0, previousVisits: 0, newVisits: 7 },
      { name: "Google", visits: 7, comparedVisits: 5, previousVisits: 0, newVisits: 0 },
    ]);

    const own = sourcesView(at(store), young.id, { length: "30d" });
    expect(own?.referred).toMatchObject({
      visits: 7,
      comparedVisits: null,
      previousVisits: null,
      newVisits: 7,
      since: "2026-12-08",
    });
  });

  test("R513: a site not counted before is named only with visits that came from somewhere", () => {
    const store = storeAt();
    const old = store.addSite("old.example.com", NOW - 90 * DAY);
    const typed = store.addSite("typed.example.com", NOW - 10 * DAY);
    store.addSite("quiet.example.com", NOW - 9 * DAY);
    store.applyBatch({
      hits: [
        ...many(5, old.id, NOW - 2 * DAY),
        ...many(4, typed.id, NOW - 3 * DAY, { referrer: "" }),
      ],
    });
    expect(sourcesView(at(store), null, { length: "30d" })?.fresh).toEqual([]);
  });

  test("R512, R513: a series and a row are said by the words of a change", () => {
    const store = storeAt();
    const old = store.addSite("old.example.com", NOW - 90 * DAY);
    const young = store.addSite("young.example.com", NOW - 10 * DAY);
    store.applyBatch({
      hits: [
        ...many(5, old.id, NOW - 2 * DAY),
        ...many(3, old.id, NOW - 32 * DAY),
        ...many(7, young.id, NOW - 3 * DAY),
      ],
    });
    const all = sourcesView(at(store), null, { length: "30d" });
    const own = sourcesView(at(store), young.id, { length: "30d" });
    const [row] = all?.lists.referrer ?? [];
    const [fresh] = own?.lists.referrer ?? [];
    if (!all || !own || !row || !fresh) throw new Error("nothing read");
    for (const changed of [row, all.referred]) {
      const change = changeOf(changed);
      if (change === null) throw new Error("no change");
      const words = sitesChangeWords(change, changed.newVisits);
      expect(words).toEqual({ moved: "2 more", added: "and 7 new" });
      expect(rowChangeWords(changed, all.range)).toBe("2 more");
    }
    for (const changed of [fresh, own.referred]) {
      expect(rowChangeWords(changed, own.range)).toBe("new");
      expect(screenChangeWords(changed, own.range, own.today)).toBe("Counted since 8 Dec");
    }
  });

  test("R541: are the sum of every referrer but Direct (property)", () => {
    overStores(543, 40, (context, choice) => {
      const view = sourcesView(context, null, choice);
      const rows = view?.lists.referrer.filter((row) => row.name !== "Direct") ?? [];
      const what = `${context.timeZone}, now ${context.now}, ${choice.length} back ${choice.back}`;
      expect(view?.referred.visits, what).toBe(sum(rows.map((row) => row.visits)) ?? 0);
      expect(
        view?.referred.bars.map((bar) => bar.visits),
        what,
      ).toEqual(
        view?.total.bars.map((bar, i) =>
          bar.visits === null ? null : (sum(rows.map((row) => row.days[i])) ?? 0),
        ) ?? [],
      );
      // A name that fell to 0 is in no row, but in what was before.
      const compared = sum(rows.map((row) => row.comparedVisits));
      expect(view?.referred.comparedVisits ?? null, what).toBe(compared);
    });
  });

  test("R533, R534: their usual is that of the same weekdays, today's up to the hours that have ended", () => {
    const store = storeAt();
    const one = store.addSite("a.example.com", NOW - 90 * DAY);
    const two = store.addSite("b.example.com", NOW - 90 * DAY);
    const none = { referrer: NO_NAME };
    store.applyBatch({
      hits: [
        // The two Fridays before; the first visits of each came before 14:00.
        ...many(4, one.id, NOW - 7 * DAY - 2 * HOUR_MS),
        ...many(3, one.id, NOW - 7 * DAY + 2 * HOUR_MS),
        ...many(9, one.id, NOW - 7 * DAY, none),
        ...many(8, one.id, NOW - 14 * DAY - 2 * HOUR_MS),
        ...many(16, two.id, NOW - 14 * DAY - 2 * HOUR_MS),
        ...many(5, two.id, NOW - 14 * DAY - 2 * HOUR_MS, none),
        // Today: before and in the running hour.
        ...many(2, one.id, NOW - 2 * HOUR_MS),
        ...many(1, one.id, NOW - 2 * HOUR_MS, none),
        ...many(6, one.id, NOW),
      ],
    });
    const usual = (id: number | null) => sourcesView(at(store), id, { length: "7d" })?.usual;
    // 8 Fridays each: 12 visits before 14:00 on one site, 16 on the other.
    expect(usual(one.id)?.bars.at(-1)).toBe(12 / 8);
    expect(usual(two.id)?.bars.at(-1)).toBe(16 / 8);
    expect(usual(null)?.bars.at(-1)).toBe(28 / 8);
    expect(usual(null)?.soFar).toBe(2);
    const back = sourcesView(at(store), one.id, { length: "7d", back: 1 })?.usual;
    expect(back?.bars.at(-1)).toBe(8 / 8);
    expect(back?.soFar).toBeNull();
  });
});

describe("pages", () => {
  test("R541b, R44: over all sites the 24 most visited, by visits, then host, then path, with titles", () => {
    const store = storeAt();
    const a = store.addSite("a.example.com", NOW - 90 * DAY);
    const b = store.addSite("b.example.com", NOW - 90 * DAY);
    const when = NOW - 2 * DAY;
    const pages = (id: number, n: number) =>
      Array.from({ length: n }, (_, i) =>
        many(2, id, when, { page: `/p${String(i).padStart(2, "0")}` }),
      ).flat();
    store.applyBatch({
      hits: [
        ...pages(b.id, 20),
        ...pages(a.id, 20),
        ...many(5, b.id, when, { page: "/" }),
        ...many(9, a.id, when, { page: OTHER }),
        ...many(4, a.id, when, { page: "/" }),
        hit(a.id, when, { page: "/seen", siteVisit: false, pageVisit: false }),
      ],
      titles: [
        { siteId: a.id, page: "/", title: "A" },
        { siteId: b.id, page: "/", title: "B" },
        { siteId: b.id, page: "/p00", title: "First" },
      ],
    });
    const view = pagesView(at(store), null, { length: "30d" });
    const listed = view?.pages.map((row) => [row.site?.host, row.name, row.visits, row.title]);
    expect(listed).toHaveLength(24);
    expect(listed?.slice(0, 3)).toEqual([
      ["b.example.com", "/", 5, "B"],
      ["a.example.com", "/", 4, "A"],
      ["a.example.com", "/p00", 2, null],
    ]);
    expect(listed?.slice(-3)).toEqual([
      ["a.example.com", "/p19", 2, null],
      ["b.example.com", "/p00", 2, "First"],
      ["b.example.com", "/p01", 2, null],
    ]);
    expect(view?.top).toMatchObject({ site: { id: b.id }, page: "/", title: "B" });
    expect(view?.top?.series).toEqual(
      pageView(at(store), b.id, "/", { length: "30d" })?.series as never,
    );
    expect(view?.total.visits).toBe(98);
  });

  test("R541b, R541c: of one site 100 rows, Other last with its days and its change, and Other is not the most visited", () => {
    const store = storeAt();
    const site = store.addSite("example.com", NOW - 90 * DAY);
    const when = NOW - 2 * DAY;
    store.applyBatch({
      hits: [
        ...many(50, site.id, when, { page: OTHER }),
        ...Array.from({ length: 120 }, (_, i) =>
          many(120 - i, site.id, when, { page: `/p${i}` }),
        ).flat(),
        // Among the folded ones, and one that fell to 0.
        ...many(4, site.id, NOW - 32 * DAY, { page: "/p110" }),
        ...many(3, site.id, NOW - 32 * DAY, { page: "/gone" }),
        ...many(2, site.id, NOW - 32 * DAY, { page: OTHER }),
      ],
    });
    const view = pagesView(at(store), site.id, { length: "30d" });
    expect(view?.pages).toHaveLength(100);
    expect(view?.top).toMatchObject({ page: "/p0" });
    const rest = 50 + (21 * 22) / 2;
    const other = view?.pages.at(-1);
    expect(other).toMatchObject({
      name: OTHER,
      site: null,
      title: null,
      visits: rest,
      comparedVisits: rest,
      previousVisits: 9,
      newVisits: 0,
    });
    expect(other?.days.at(-3)).toBe(rest);
    expect(view?.pages[98]).toMatchObject({ name: "/p98", site: { id: site.id }, visits: 22 });

    const only = store.addSite("only.example.com", NOW - 90 * DAY);
    store.applyBatch({ hits: many(2, only.id, when, { page: OTHER }) });
    const few = pagesView(at(store), only.id, { length: "30d" });
    expect(names(few?.pages)).toEqual([OTHER]);
    expect(few?.top).toBeNull();
  });

  test("R541b, R404: what rose and fell most is out of every page of either span, of sites with a change", () => {
    const store = storeAt();
    const old = store.addSite("old.example.com", NOW - 90 * DAY);
    const other = store.addSite("other.example.com", NOW - 90 * DAY);
    const young = store.addSite("young.example.com", NOW - 40 * DAY);
    const now = NOW - 2 * DAY;
    const before = NOW - 32 * DAY;
    const moves = (id: number, page: string, from: number, to: number) => [
      ...many(from, id, before, { page }),
      ...many(to, id, now, { page }),
    ];
    store.applyBatch({
      hits: [
        // Beyond the 24 most visited, so that the list alone would not name them.
        ...Array.from({ length: 24 }, (_, i) => moves(old.id, `/top${i}`, 20, 20)).flat(),
        ...moves(old.id, "/up", 0, 7),
        ...moves(old.id, "/up3", 1, 4),
        ...moves(old.id, "/up2", 1, 3),
        ...moves(old.id, "/gone", 9, 0),
        ...moves(other.id, "/gone", 4, 0),
        ...moves(old.id, "/down2", 4, 2),
        ...moves(old.id, OTHER, 0, 30),
        // The running hour is not compared.
        ...many(9, old.id, NOW, { page: "/just" }),
        // Added inside the range before: no change to show.
        ...moves(young.id, "/up", 1, 9),
      ],
      titles: [{ siteId: old.id, page: "/gone", title: "Gone" }],
    });
    const moved = (rows: readonly (ChangedRow & { site: { host: string } | null })[] | undefined) =>
      rows?.map((row) => [row.site?.host, row.name, row.comparedVisits, row.previousVisits]);
    const view = pagesView(at(store), null, { length: "30d" });
    expect(names(view?.pages)).not.toContain("/up");
    expect(moved(view?.rose)).toEqual([
      ["old.example.com", "/up", 7, 0],
      ["old.example.com", "/up3", 4, 1],
    ]);
    expect(moved(view?.fell)).toEqual([
      ["old.example.com", "/gone", 0, 9],
      ["other.example.com", "/gone", 0, 4],
    ]);
    expect(view?.fell.map((row) => row.title)).toEqual(["Gone", null]);
    const own = pagesView(at(store), young.id, { length: "30d" });
    expect(own).toMatchObject({ rose: [], fell: [] });
    expect(own?.pages).toMatchObject([
      { name: "/up", comparedVisits: null, previousVisits: null, newVisits: 9 },
    ]);
  });

  test("R541b, R537: a row has the days and the change its page's own screen has (property)", () => {
    let rows = 0;
    overStores(544, 30, (context, choice) => {
      const view = pagesView(context, null, choice);
      const what = `${context.timeZone}, now ${context.now}, ${choice.length} back ${choice.back}`;
      for (const row of [...(view?.pages ?? []), ...(view?.rose ?? []), ...(view?.fell ?? [])]) {
        const { site, name } = row;
        if (site === null) throw new Error("Other over all sites");
        const own = pageView(context, site.id, name, choice);
        const series = own?.series;
        expect(
          [row.visits, row.pageViews, row.comparedVisits, row.previousVisits, row.newVisits],
          `${what}, ${name}`,
        ).toEqual([
          series?.visits ?? 0,
          series?.pageViews ?? 0,
          series?.comparedVisits ?? null,
          series?.previousVisits ?? null,
          series?.newVisits ?? 0,
        ]);
        const keys = own?.range.buckets.map((bar) => bar.key) ?? [];
        const days = view?.range.buckets.map((bar) => {
          const index = keys.indexOf(bar.key);
          return index < 0 ? null : (series?.bars[index]?.visits ?? null);
        });
        expect(row.days, `${what}, ${name}`).toEqual(days ?? []);
        expect(row.since, what).toBe(series?.since ?? null);
        rows += 1;
      }
    });
    expect(rows).toBeGreaterThan(300);
  });
});

describe("one source over all sites", () => {
  test("R541a: the sites it led to, then the pages, each with its days and its change", () => {
    const store = storeAt();
    const a = store.addSite("a.example.com", NOW - 90 * DAY);
    const b = store.addSite("b.example.com", NOW - 3 * DAY);
    const c = store.addSite("c.example.com", NOW - 90 * DAY);
    const when = NOW - 2 * DAY;
    store.applyBatch({
      hits: [
        ...many(4, a.id, when, { page: "/x" }),
        ...many(2, a.id, when, { page: OTHER }),
        ...many(5, a.id, NOW - 9 * DAY, { page: "/x" }),
        ...many(6, b.id, when, { page: "/x" }),
        ...many(1, b.id, NOW - DAY, { page: OTHER }),
        ...many(9, c.id, when, { referrer: "Bing" }),
      ],
      titles: [{ siteId: a.id, page: "/x", title: "X" }],
    });
    const view = allSourceView(at(store), "referrer", "Google", { length: "7d" });
    expect(view).toMatchObject({ kind: "referrer", name: "Google", today: "2026-12-18" });
    expect(view?.total.visits).toBe(22);
    expect(view?.series).toMatchObject({
      visits: 13,
      comparedVisits: 6,
      previousVisits: 5,
      newVisits: 7,
    });
    const row = (rows: readonly ChangedRow[] | undefined) =>
      rows?.map((r) => [r.name, r.comparedVisits, r.previousVisits, r.newVisits, ...r.days]);
    expect(row(view?.sites)).toEqual([
      ["b.example.com", null, null, 7, null, null, null, 0, 6, 1, 0],
      ["a.example.com", 6, 5, 0, 0, 0, 0, 0, 6, 0, 0],
    ]);
    expect(view?.sites.map((s) => s.site.id)).toEqual([b.id, a.id]);
    // The Other rows of both sites are one, counted since the older of them.
    expect(row(view?.pages)).toEqual([
      ["/x", null, null, 6, null, null, null, 0, 6, 0, 0],
      ["/x", 4, 5, 0, 0, 0, 0, 0, 4, 0, 0],
      [OTHER, 2, 0, 1, 0, 0, 0, 0, 2, 1, 0],
    ]);
    expect(view?.pages.map((p) => [p.site?.host, p.title])).toEqual([
      ["b.example.com", null],
      ["a.example.com", "X"],
      [undefined, null],
    ]);
  });

  test("R535, R541a: Other is 0 on a day any site was counted, whichever site it is of", () => {
    const store = storeAt();
    store.addSite("a.example.com", NOW - 90 * DAY);
    const b = store.addSite("b.example.com", NOW - 3 * DAY);
    store.applyBatch({ hits: many(2, b.id, NOW - DAY, { page: OTHER }) });
    const view = allSourceView(at(store), "referrer", "Google", { length: "7d" });
    expect(view?.pages.map((p) => [...p.days])).toEqual([[0, 0, 0, 0, 0, 2, 0]]);
  });

  test("R541c: at most 100 pages, the rest of every site in one Other", () => {
    const store = storeAt();
    const ids = ["a", "b"].map((name) => store.addSite(`${name}.example.com`, NOW - 90 * DAY).id);
    const when = NOW - 2 * DAY;
    store.applyBatch({
      hits: ids.flatMap((id) =>
        Array.from({ length: 80 }, (_, i) =>
          many(1 + (i % 3), id, when, { page: `/p${i}` }),
        ).flat(),
      ),
    });
    const view = allSourceView(at(store), "country", "PT", { length: "7d" });
    expect(view?.pages).toHaveLength(100);
    expect(view?.pages.at(-1)).toMatchObject({ name: OTHER, site: null });
    expect(sum(view?.pages.map((page) => page.visits) ?? [])).toBe(view?.series.visits ?? -1);
  });

  test("R417, R541a: no site ever counted it, or its name leads nowhere: none", () => {
    const store = storeAt();
    const a = store.addSite("a.example.com", NOW - 90 * DAY);
    const b = store.addSite("b.example.com", NOW - 90 * DAY);
    store.applyBatch({
      hits: [
        hit(a.id, NOW - 2 * DAY),
        hit(b.id, NOW - 80 * DAY, { referrer: "Bing", campaign: "launch" }),
        hit(b.id, NOW - 80 * DAY, { pairs: { referrer: "gone.example.com" } }),
        hit(b.id, NOW - 2 * DAY, { referrer: OTHER, pairs: { referrer: "a.example.com" } }),
      ],
    });
    const read = (kind: "referrer" | "campaign" | "country", name: string) =>
      allSourceView(at(store), kind, name, { length: "7d" });
    expect(read("referrer", "DuckDuckGo")).toBeNull();
    // Counted, but as another kind.
    expect(read("campaign", "Bing")).toBeNull();
    expect(read("referrer", "Direct")).toBeNull();
    for (const name of [OTHER, "", "This site", "a.example.com"]) {
      expect(read("referrer", name)).toBeNull();
    }
    // One site counted it once, outside the range; another only beside a page.
    for (const [kind, name] of [
      ["referrer", "Bing"],
      ["campaign", "launch"],
      ["referrer", "gone.example.com"],
    ] as const) {
      expect(read(kind, name)).toMatchObject({ series: { visits: 0 }, sites: [], pages: [] });
    }
    expect(allSourceView(at(storeAt()), "referrer", "Google", { length: "7d" })).toBeNull();
  });

  test("R541a, R414: with one site it is that site's source, its pages since they were counted", () => {
    const store = storeAt("UTC", NOW - 40 * DAY);
    const [site] = seedStore(store, { years: 1.5, sites: 1, seed: 4, now: NOW });
    const id = site?.id ?? 0;
    for (const length of RANGE_LENGTHS) {
      for (const name of ["Google", "Direct"]) {
        const all = allSourceView(at(store), "referrer", name, { length });
        const own = sourceView(at(store), id, "referrer", name, { length });
        expect(all?.series).toEqual(own?.series as never);
        const figures = (rows: readonly { name: string; visits: number; days: unknown }[] = []) =>
          rows.map((row) => [row.name, row.visits, row.days]);
        expect(figures(all?.pages)).toEqual(figures(own?.pages));
        expect(all?.pages.map((p) => [p.comparedVisits, p.previousVisits])).toEqual(
          own?.pages.map((p) => [p.comparedVisits, p.previousVisits]) ?? [],
        );
      }
    }
  });
});

describe("the pages on a site's screen", () => {
  test("R540: are the first six of its Pages, with their titles, days and changes", () => {
    const store = storeAt();
    const sites = seedStore(store, { years: 2.2, sites: 3, seed: 12, now: NOW });
    let whole = 0;
    for (const { id } of sites)
      for (const length of RANGE_LENGTHS)
        for (const back of [0, 1, 40]) {
          const choice = { length, back };
          const all = pagesView(at(store), id, choice)?.pages.filter(({ site }) => site !== null);
          const { pages } = siteView(at(store), id, choice) ?? {};
          expect(pages).toEqual(all?.slice(0, 6) ?? []);
          if (pages?.length === 6 && pages.every((page) => page.comparedVisits !== null))
            whole += 1;
        }
    expect(whole).toBeGreaterThan(6);
  });
});

describe("the lists beside the sites on Overview", () => {
  test("R541a, R541b: are the first rows of Sources and of Pages over all sites", () => {
    const store = storeAt();
    seedStore(store, { years: 1.2, sites: 5, seed: 6, now: NOW });
    for (const length of RANGE_LENGTHS) {
      const view = homeView(at(store), { length });
      const sources = sourcesView(at(store), null, { length });
      const pages = pagesView(at(store), null, { length });
      expect(view.topSources).toEqual(
        (sources?.lists.referrer ?? [])
          .slice(0, 6)
          .map(({ name, visits, pageViews, days }) => ({ name, visits, pageViews, days })),
      );
      expect(view.topSources).toHaveLength(6);
      expect(view.topPages).toEqual(pages?.pages.slice(0, 12) ?? []);
      expect(view.topPages).toHaveLength(12);
      expect(view.total).toEqual(sources?.total as never);
      // What the weekly summary reads.
      expect(view.mostRead.map((row) => [row.site.host, row.page])).toEqual(
        view.topPages.slice(0, 3).map((row) => [row.site?.host ?? "", row.name]),
      );
    }
  });
});
