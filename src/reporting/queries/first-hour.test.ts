// A site added shortly after midnight where the zone is off by part of an hour: the hour of its
// first hits began the day before, and the store counts it for that day (R43).
import { afterEach, describe, expect, test } from "bun:test";
import { type CountedHit, openStore, type Store, withPairs } from "../../store";
import { RANGE_LENGTHS } from "../dates";
import { sourceView } from "./source";
import { sourcesView } from "./sources";
import { hasPage, homeView, LIST_DIMENSIONS, lastWeek, pageView, siteView } from "./views";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const open: Store[] = [];
afterEach(() => {
  for (const store of open.splice(0)) store.close();
});

function hit(siteId: number, at: number, page = "/"): CountedHit {
  return withPairs({
    siteId,
    at,
    page,
    referrer: "Google",
    campaign: "launch",
    browser: "Firefox",
    system: "Linux",
    size: "Laptop",
    country: "PT",
    siteVisit: true,
    pageVisit: true,
  });
}

/** 1 June, so that on 12 months the hour before belongs to another month. */
const FIRST = "2026-06-01";
const ZONES = [
  // The hour of midnight began at 23:30, at 23:15 and at 00:00.
  ["Asia/Kolkata", "+05:30"],
  ["Asia/Kathmandu", "+05:45"],
  ["Europe/Lisbon", "+01:00"],
] as const;

/** A site added at 00:05 on FIRST and hit at the given times of that day. */
function added(zone: string, offset: string, times: readonly string[], began = 0) {
  const store = openStore(":memory:", { timeZone: zone, now: () => began });
  open.push(store);
  const time = (clock: string, day = FIRST) => Date.parse(`${day}T${clock}:00${offset}`);
  const site = store.addSite("example.com", time("00:05"));
  store.applyBatch({ hits: times.map((clock) => hit(site.id, time(clock))) });
  const context = (now: number) => ({ store, timeZone: zone, now });
  return { store, site, time, context };
}

/** The visits every screen shows for the site, each figure once. */
function shown(store: Store, zone: string, now: number, length: (typeof RANGE_LENGTHS)[number]) {
  const context = { store, timeZone: zone, now };
  const choice = { length };
  const home = homeView(context, choice);
  const id = home.sites[0]?.site.id ?? 0;
  const site = siteView(context, id, choice);
  const page = pageView(context, id, "/", choice);
  const source = sourceView(context, id, "referrer", "Google", choice);
  const series = [
    home.total,
    home.sites[0]?.series,
    home.mostRead[0]?.series,
    site?.series,
    page?.series,
    source?.series,
  ];
  const sources = sourcesView(context, id, choice);
  const rows = [
    ...LIST_DIMENSIONS.map((dimension) => sources?.lists[dimension]),
    ...Object.values(site?.lists ?? {}),
    ...Object.values(page?.lists ?? {}),
    site?.pages,
    source?.pages,
  ];
  return { series, rows };
}

describe("a site added at 00:05", () => {
  test("R43: its first hits are in every total, bar and list, whatever the zone's offset", () => {
    for (const [zone, offset] of ZONES) {
      const { store, time } = added(zone, offset, ["00:10", "00:20", "03:00"]);
      for (const now of [time("04:00"), time("12:00") + 3 * DAY]) {
        for (const length of RANGE_LENGTHS) {
          const { series, rows } = shown(store, zone, now, length);
          for (const one of series) {
            expect([zone, length, one?.visits, one?.pageViews]).toEqual([zone, length, 3, 3]);
            expect(one?.since).toBe(FIRST);
            // All on the day of adding, and nothing on the bar before it.
            const counted = one?.bars.filter((bar) => bar.visits !== null) ?? [];
            expect(counted[0]?.visits).toBe(3);
            expect(counted[0]?.key).toBe(length === "12m" ? "2026-06" : FIRST);
            expect(one?.visitsChange).toBeNull();
          }
          for (const list of rows) {
            expect(list?.map((row) => [row.visits, row.pageViews])).toEqual([[3, 3]]);
          }
        }
      }
    }
  });

  test("R43: they are shown while that hour still runs", () => {
    for (const [zone, offset] of ZONES) {
      const { store, site, time, context } = added(zone, offset, ["00:06"]);
      const now = time("00:07");
      expect(hasPage(context(now), site.id, "/")).toBe(true);
      for (const one of shown(store, zone, now, "7d").series) expect(one?.visits).toBe(1);
    }
  });

  test("R43: hits of the hours before the one it was added in are not counted", () => {
    for (const [zone, offset] of ZONES) {
      const { store, site, time } = added(zone, offset, ["00:10", "03:00"]);
      const before = [time("22:50", "2026-05-31"), time("12:00", "2026-05-31")];
      store.applyBatch({ hits: before.map((at) => hit(site.id, at)) });
      for (const length of RANGE_LENGTHS) {
        const { series, rows } = shown(store, zone, time("04:00"), length);
        for (const one of series) expect([zone, one?.visits]).toEqual([zone, 2]);
        for (const list of rows) expect(list?.map((row) => row.visits)).toEqual([2]);
      }
    }
  });

  test("R43: names of that hour join the same names of the day, and only the pages asked for", () => {
    const { store, site, time, context } = added("Asia/Kolkata", "+05:30", []);
    store.applyBatch({
      hits: [
        hit(site.id, time("00:10"), "/a"),
        hit(site.id, time("00:20"), "/b"),
        hit(site.id, time("03:00"), "/b"),
        hit(site.id, time("04:00"), "/c"),
      ],
    });
    const now = time("12:00");
    for (const length of RANGE_LENGTHS) {
      const view = siteView(context(now), site.id, { length });
      const paired = sourceView(context(now), site.id, "country", "PT", { length });
      for (const pages of [view?.pages, paired?.pages]) {
        expect(pages?.map((row) => [row.name, row.visits, row.days.at(-1)])).toEqual([
          ["/b", 2, 2],
          ["/a", 1, 1],
          ["/c", 1, 1],
        ]);
      }
      const read = homeView(context(now), { length }).mostRead;
      expect(read.map((row) => [row.page, row.series.visits])).toEqual([
        ["/b", 2],
        ["/a", 1],
        ["/c", 1],
      ]);
    }
  });

  test("R43: a range that does not hold the day of adding leaves them out", () => {
    const { site, time, context } = added("Asia/Kolkata", "+05:30", ["00:10", "03:00"]);
    // The 7 days before end on 31 May; from 8 June the 7 days start after the day of adding.
    const before = siteView(context(time("12:00")), site.id, { length: "7d", back: 1 });
    expect(before?.series.visits).toBeNull();
    expect(before?.pages).toEqual([]);
    const after = siteView(context(time("12:00") + 7 * DAY), site.id, { length: "7d" });
    expect(after?.series.visits).toBe(0);
    expect(after?.pages).toEqual([]);
  });

  test("R404: the first change is the one against days after the day of adding", () => {
    const { store, site, time, context } = added("Asia/Kolkata", "+05:30", ["00:10", "03:00"]);
    const noon = time("12:00");
    store.applyBatch({ hits: [hit(site.id, noon + DAY), hit(site.id, noon + 8 * DAY)] });
    const changeOn = (days: number) => {
      const view = siteView(context(noon + days * DAY + 2 * HOUR), site.id, { length: "7d" });
      return [view?.series.previousVisits, view?.pages[0]?.previousVisits];
    };
    expect(changeOn(13)).toEqual([null, null]);
    expect(changeOn(14)).toEqual([1, 1]);
  });

  test("R486: the days before the last hit hold them on the day of adding", () => {
    const { store, site, time, context } = added("Asia/Kolkata", "+05:30", ["00:10", "03:00"]);
    const last = time("12:00") + 2 * DAY;
    store.applyBatch({ hits: [hit(site.id, last)] });
    expect(lastWeek(context(last + 30 * DAY), store.sites())).toEqual([0, 0, 0, 0, 0, 2, 0]);
  });

  test("R416: added in the hour in which sources were first counted, the lists count from the next day", () => {
    const began = Date.parse(`${FIRST}T00:15:00+05:30`);
    const { store, site, time, context } = added(
      "Asia/Kolkata",
      "+05:30",
      ["00:20", "03:00"],
      began,
    );
    store.applyBatch({ hits: [hit(site.id, time("03:00") + DAY)] });
    const at = context(time("12:00") + DAY);
    const page = pageView(at, site.id, "/", { length: "7d" });
    const source = sourceView(at, site.id, "referrer", "Google", { length: "7d" });
    expect([page?.series.visits, source?.series.visits]).toEqual([3, 3]);
    expect(page?.lists.referrer.map((row) => row.visits)).toEqual([1]);
    expect(source?.pages.map((row) => row.visits)).toEqual([1]);
  });
});

test("R43: added just before midnight, a site counts from that day, the shared hour included", () => {
  const zone = "Asia/Kolkata";
  const store = openStore(":memory:", { timeZone: zone, now: () => 0 });
  open.push(store);
  const site = store.addSite("example.com", Date.parse("2026-05-31T23:45:00+05:30"));
  const times = ["2026-05-31T23:50", "2026-06-01T00:10", "2026-06-01T03:00"];
  store.applyBatch({ hits: times.map((t) => hit(site.id, Date.parse(`${t}:00+05:30`))) });
  const view = siteView(
    { store, timeZone: zone, now: Date.parse("2026-06-01T12:00:00+05:30") },
    site.id,
    { length: "7d" },
  );
  expect(view?.series.since).toBe("2026-05-31");
  expect(view?.series.bars.slice(-2).map((bar) => bar.visits)).toEqual([2, 1]);
});
