// The day reads of one site, with its first hits on the day it was added. The store counts an hour
// for the day it starts in: where a zone is off by part of an hour, the hour that holds midnight
// counts for the day before, which is no day of a site added in it. Reads only.
import type { DayRange, Figures, HourRange, Site, Store } from "../../store";
import { addedDay, addedHour } from "../dates";

export type DayReads = Pick<
  Store,
  "days" | "dayBreakdown" | "dayNameSeries" | "dayPairs" | "pairSeries"
>;

/** Rows of the same key added up, by key. */
function joined<T extends Figures>(rows: readonly T[], keyOf: (row: T) => string): T[] {
  const byKey = new Map<string, T>();
  for (const row of rows) {
    const key = keyOf(row);
    const found = byKey.get(key);
    byKey.set(
      key,
      found === undefined
        ? row
        : {
            ...found,
            visits: found.visits + row.visits,
            pageViews: found.pageViews + row.pageViews,
          },
    );
  }
  return [...byKey.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, row]) => row);
}

/**
 * The store's day reads for `site`. They are the store's own unless the hour the site was added in
 * began the day before. Then a range that holds the first day begins there and has that hour's
 * figures on it; by month, they can stand beside the month's as a second row. The hour is read
 * whole, since the store keeps no times within it. Ingest takes no hit for a host that is not listed,
 * so what it holds came after the site was added; the one exception is hits still waiting to be
 * written when a host is removed and added again, which can count for the new site.
 */
export function dayReads(store: Store, site: Site, timeZone: string): DayReads {
  const added = addedHour(site.addedAt, timeZone);
  if (added === null) return store;
  const first = addedDay(site.addedAt, timeZone);
  const hour: HourRange = { siteId: site.id, ...added };

  function read<T extends Figures>(
    range: DayRange,
    keyOf: (row: T) => string,
    days: (range: DayRange) => T[],
    firstHour: () => T[],
  ): T[] {
    if (range.to < first) return [];
    if (range.from > first) return days(range);
    return joined([...firstHour(), ...days({ ...range, from: first })], keyOf);
  }
  const onFirst = <T extends Figures>(rows: readonly T[]) =>
    rows.map((row) => ({ ...row, day: first }));
  const byName = (row: { name: string }) => row.name;
  const byNameAndDay = (row: { name: string; day: string }) => `${row.name}\u0000${row.day}`;

  return {
    days: (range, only) =>
      read(
        range,
        (row) => row.day,
        (days) => store.days(days, only),
        () =>
          store
            .hours(hour, only)
            .map(({ visits, pageViews }) => ({ day: first, visits, pageViews })),
      ),
    dayBreakdown: (range, dimension) =>
      read(
        range,
        byName,
        (days) => store.dayBreakdown(days, dimension),
        () => store.hourBreakdown(hour, dimension),
      ),
    dayNameSeries: (range, dimension, names, by) =>
      read(
        range,
        byNameAndDay,
        (days) => store.dayNameSeries(days, dimension, names, by),
        () =>
          onFirst(store.hourBreakdown(hour, dimension).filter((row) => names.includes(row.name))),
      ),
    dayPairs: (range, kind, side) =>
      read(
        range,
        byName,
        (days) => store.dayPairs(days, kind, side),
        () => store.hourPairs(hour, kind, side),
      ),
    pairSeries: (range, kind, name, pages, by) =>
      read(
        range,
        byNameAndDay,
        (days) => store.pairSeries(days, kind, name, pages, by),
        () =>
          onFirst(store.hourPairs(hour, kind, { name }).filter((row) => pages.includes(row.name))),
      ),
  };
}
