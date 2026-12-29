// The figures of every day (R531, R535, R537) and the days before (R526) on random stores: each is
// what the store counted for that day, and a row's days add up to the row.
import { describe, expect, test } from "bun:test";
import { prng } from "../../ingest/rules/test-gen";
import {
  type CountedHit,
  HOUR_MS,
  type NameFigures,
  openStore,
  PAIR_KINDS,
  type Store,
  withPairs,
} from "../../store";
import { addDays, comparison, RANGE_LENGTHS, type Range, rangeAt, todayIn } from "../dates";
import { type ListRow, listedName, NO_NAME, OTHER } from "./lists";
import { sourceView } from "./source";
import { homeView, LIST_DIMENSIONS, pageView, type QueryContext, siteView } from "./views";

const DAY = 24 * HOUR_MS;
const ZONES = ["UTC", "Asia/Kolkata", "America/New_York"];

/** Hits with more pages and referrers than a list has rows, over the days since `from`. */
function hits(next: () => number, siteId: number, from: number, to: number): CountedHit[] {
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() ** 2 * list.length)] as T;
  const pages = ["/", OTHER, ...Array.from({ length: 140 }, (_, i) => `/p${i}`)];
  const referrers = ["", "Direct", OTHER, ...Array.from({ length: 130 }, (_, i) => `r${i}`)];
  return Array.from({ length: 3000 }, () => {
    const siteVisit = next() < 0.6;
    return withPairs({
      siteId,
      at: from + Math.floor(next() * (to - from)),
      page: pick(pages),
      referrer: pick(referrers),
      campaign: pick(["", "launch", "mail"]),
      browser: pick(["Firefox", "Chrome"]),
      system: "Linux",
      size: pick(["Phone", "Laptop"]),
      country: pick(["PT", "US", "Unknown"]),
      siteVisit,
      pageVisit: siteVisit || next() < 0.5,
    });
  });
}

/** Checks a list bar by bar against `counted`, the store's own figures of the days of a bar. */
function check(
  rows: readonly ListRow[],
  range: Range,
  since: string,
  what: string,
  counted: (from: string, to: string) => readonly { name: string | null; visits: number }[],
): void {
  for (const row of rows) {
    expect(row.days.length, what).toBe(range.buckets.length);
    const sum = row.days.reduce<number>((total, visits) => total + (visits ?? 0), 0);
    expect([row.name, sum], what).toEqual([row.name, row.visits]);
  }
  const listed = new Set(rows.map((row) => row.name));
  range.buckets.forEach((bar, index) => {
    const seen = rows.map((row) => [row.name, row.days[index]]);
    if (bar.to < since) {
      expect(seen, what).toEqual(rows.map((row) => [row.name, null]));
      return;
    }
    const figures = new Map<string, number>();
    for (const { name, visits } of counted(bar.from < since ? since : bar.from, bar.to)) {
      if (name === null) continue;
      const row = listed.has(name) ? name : OTHER;
      figures.set(row, (figures.get(row) ?? 0) + visits);
    }
    expect(seen, `${what}, ${bar.key}`).toEqual(
      rows.map((row) => [row.name, figures.get(row.name) ?? 0]),
    );
  });
}

const named = (dimension: "page" | (typeof LIST_DIMENSIONS)[number], rows: NameFigures[]) =>
  rows.map(({ name, visits }) => ({ name: listedName(dimension, name), visits }));

describe("the figures of every day", () => {
  for (let seed = 1; seed <= 6; seed += 1) {
    const timeZone = ZONES[seed % ZONES.length] as string;

    test(`R531, R535, R537: every list says what the store counted on each day, and adds up to its rows (seed ${seed}, ${timeZone})`, () => {
      const next = prng(seed * 531);
      const now = Date.UTC(2026, 11, 18, 14, 20) + Math.floor(next() * DAY);
      // Odd seeds: a site younger than 30 days; page sources are counted for 5 days only.
      const added = now - (seed % 2 === 0 ? 800 : 20) * DAY;
      const store = openStore(":memory:", { timeZone, now: () => now - 5 * DAY });
      const site = store.addSite("example.com", added);
      store.applyBatch({ hits: hits(next, site.id, added, now) });
      const context: QueryContext = { store, timeZone, now };
      const siteId = site.id;
      const first = todayIn(added, timeZone);
      const since = store.pairsSince(site);
      let folded = 0;

      for (const length of RANGE_LENGTHS) {
        for (const back of [0, 1]) {
          const choice = { length, back };
          const what = `${length} back ${back}`;
          const view = siteView(context, siteId, choice);
          if (view === null) throw new Error("no such site");
          for (const dimension of ["page", ...LIST_DIMENSIONS] as const) {
            const rows = dimension === "page" ? view.pages : view.lists[dimension];
            if (rows.length === 100) folded += 1;
            check(rows, view.range, first, `${what}, ${dimension}`, (from, to) =>
              named(dimension, store.dayBreakdown({ siteId, from, to }, dimension)),
            );
          }
          for (const row of view.pages) {
            if (row.series === null) continue;
            expect(row.series.bars.map((bar) => bar.visits)).toEqual([...row.days]);
          }

          const page = pageView(context, siteId, "/", choice);
          for (const kind of PAIR_KINDS) {
            const rows = page?.lists[kind] ?? [];
            check(rows, view.range, since, `${what}, ${kind} of a page`, (from, to) =>
              named(kind, store.dayPairs({ siteId, from, to }, kind, { page: "/" })),
            );
          }
          for (const [kind, name, stored] of [
            ["referrer", "Direct", NO_NAME],
            ["country", "PT", "PT"],
          ] as const) {
            const source = sourceView(context, siteId, kind, name, choice);
            check(source?.pages ?? [], view.range, since, `${what}, pages of ${name}`, (from, to) =>
              named("page", store.dayPairs({ siteId, from, to }, kind, { name: stored })),
            );
          }
        }
      }
      // Lists longer than 100 rows were among them.
      expect(folded).toBeGreaterThan(0);
      store.close();
    });
  }

  test("R535: the hour a site was added in counts for its first day, also in its lists", () => {
    // Added at 00:10 on 10 December in Kolkata, in the hour that began at 23:30 the day before.
    const added = Date.UTC(2026, 11, 9, 18, 40);
    const now = added + 2 * DAY;
    const timeZone = "Asia/Kolkata";
    const store = openStore(":memory:", { timeZone, now: () => added });
    const site = store.addSite("example.com", added);
    const at = (time: number, page: string, referrer: string): CountedHit =>
      withPairs({
        siteId: site.id,
        at: time,
        page,
        referrer,
        campaign: "",
        browser: "Firefox",
        system: "Linux",
        size: "Laptop",
        country: "PT",
        siteVisit: true,
        pageVisit: true,
      });
    store.applyBatch({
      hits: [at(added + 60_000, "/", "a"), at(added + DAY / 2, "/", "a"), at(now, "/b", "a")],
    });
    const context: QueryContext = { store, timeZone, now };
    const days = (length: "7d" | "12m") => {
      const view = siteView(context, site.id, { length });
      const page = pageView(context, site.id, "/", { length });
      const source = sourceView(context, site.id, "referrer", "a", { length });
      return [view?.pages, view?.lists.referrer, page?.lists.referrer, source?.pages].map((rows) =>
        rows?.map((row) => [row.name, ...row.days]),
      );
    };
    const none = [null, null, null, null];
    // The visit of the running hour, which still counts for the 11th.
    expect(days("7d")).toEqual([
      [
        ["/", ...none, 2, 0, 0],
        ["/b", ...none, 0, 1, 0],
      ],
      [["a", ...none, 2, 1, 0]],
      [["a", ...none, 2, 0, 0]],
      [
        ["/", ...none, 2, 0, 0],
        ["/b", ...none, 0, 1, 0],
      ],
    ]);
    expect(days("12m").map((rows) => rows?.map((row) => row.at(-1)))).toEqual([
      [2, 1],
      [3],
      [2],
      [2, 1],
    ]);
    store.close();
  });
});

describe("the days before", () => {
  /** What the store counted for each bar of the range before, cut where the change is (R403). */
  function counted(store: Store, siteId: number, context: QueryContext, before: Range, cut: Range) {
    const spans = comparison(cut, context.now, context.timeZone);
    return before.buckets.map((bar) => {
      const to = bar.to < spans.to ? bar.to : spans.to;
      const days = bar.from > to ? [] : store.days({ siteId, from: bar.from, to });
      const day = addDays(spans.to, 1);
      const hours =
        spans.hours !== null && day >= bar.from && day <= bar.to
          ? store.hours({ siteId, ...spans.hours })
          : [];
      return [...days, ...hours].reduce((sum, row) => sum + row.visits, 0);
    });
  }

  test("R526: each earlier day stands on its own bar, today's up to the hours that have ended (property)", () => {
    const next = prng(526);
    let rows = 0;
    for (let run = 0; run < 12; run += 1) {
      const timeZone = ZONES[run % ZONES.length] as string;
      const now = Date.UTC(2027, 2, 10) + Math.floor(next() * 40 * DAY);
      const store = openStore(":memory:", { timeZone, now: () => 0 });
      const site = store.addSite("example.com", now - 1200 * DAY);
      store.applyBatch({ hits: hits(next, site.id, now - 760 * DAY, now) });
      const context: QueryContext = { store, timeZone, now };
      const today = todayIn(now, timeZone);
      for (const length of RANGE_LENGTHS) {
        for (const back of [0, 1]) {
          const choice = { length, back };
          const before = rangeAt(length, today, back + 1);
          const own = rangeAt(length, today, back);
          const what = `run ${run}, ${timeZone}, now ${now}, ${length} back ${back}`;
          const view = siteView(context, site.id, choice);
          expect(view?.series.earlier, what).toEqual(counted(store, site.id, context, before, own));
          expect(homeView(context, choice).total.earlier).toEqual(view?.series.earlier ?? []);
          const page = pageView(context, site.id, "/", choice)?.series;
          const source = sourceView(context, site.id, "country", "PT", choice)?.series;
          for (const series of [
            view?.series,
            page,
            source,
            ...(view?.pages ?? []).map((p) => p.series),
          ]) {
            if (series === undefined || series === null) continue;
            expect(
              series.earlier?.reduce((sum, n) => sum + n, 0),
              what,
            ).toBe(series.previousVisits ?? -1);
          }
          // A page's row and its own screen say the same of each day.
          const row = view?.pages.find(({ name }) => name === "/");
          if (row === undefined) continue;
          expect(row.series?.earlier, what).toEqual(page?.earlier ?? []);
          rows += 1;
        }
      }
      store.close();
    }
    expect(rows).toBeGreaterThan(50);
  });

  test("R526: today is matched up to the hour, and nothing earlier is shown without a change", () => {
    const now = Date.UTC(2026, 11, 18, 14, 20);
    const store = openStore(":memory:", { now: () => 0 });
    const old = store.addSite("old.example.com", now - 60 * DAY);
    const young = store.addSite("young.example.com", now - 9 * DAY);
    const at = (siteId: number, daysAgo: number, hour: number) =>
      withPairs({
        siteId,
        at: Date.UTC(2026, 11, 18 - daysAgo, hour, 5),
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
    store.applyBatch({
      hits: [old.id, young.id].flatMap((id) => [
        at(id, 7, 13), // the matching day, in the last hour that has ended
        at(id, 7, 14), // and in the running one
        at(id, 8, 23),
        at(id, 8, 0),
      ]),
    });
    const context: QueryContext = { store, timeZone: "UTC", now };
    const earlier = (siteId: number) =>
      siteView(context, siteId, { length: "7d" })?.series.earlier ?? null;
    expect(earlier(old.id)).toEqual([0, 0, 0, 0, 0, 2, 1]);
    expect(earlier(young.id)).toBeNull();
    expect(homeView(context, { length: "7d" }).total.earlier).toEqual([0, 0, 0, 0, 0, 2, 1]);
    store.close();
  });
});
