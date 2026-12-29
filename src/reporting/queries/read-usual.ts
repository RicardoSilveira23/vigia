// The figures behind what is usual for a site, read from the store. Which days count is decided in
// usual.ts. Reads only.
import type { DayFigures, Site } from "../../store";
import { addDays, type Bucket, firstHours, laterOf, runningDay, sameDayIn } from "../dates";
import { addUp, type BarVisits, isCounted, sumFigures } from "./series";
import {
  DAYS_BACK,
  mean,
  type UsualWeek,
  usualDays,
  usualMonths,
  usualWeek,
  wholeDays,
} from "./usual";
import type { QueryContext, SeriesReads, Window } from "./views";

/** What is usual for the bars of a range (R533). */
export interface Usual {
  /**
   * The usual visits of each bar, a mean that is not rounded; the running one's up to the hours that
   * have ended (R534). Null for a bar not counted, and where nothing says what is usual.
   */
  readonly bars: BarVisits;
  /** The running bar's own visits up to those hours, the other side of that comparison; null when the range has ended. */
  readonly soFar: number | null;
}

/** The visits of the days `from` to `to` among `days`. */
function between(days: readonly DayFigures[], from: string, to: string): number {
  return sumFigures(days.filter(({ day }) => day >= from && day <= to)).visits;
}

/**
 * What is usual for a site's bars, or for those of one page or source of it, from `days`, its days
 * over the range. The running bar's usual is
 * cut as its change is (R403): as many hours of each day as have ended of the running one, and on 12
 * months the days before it in the month. `reads` gives the figures of a part of the site's visits.
 */
export function readUsual(
  { store, timeZone, now }: QueryContext,
  site: Site,
  { range, comparison }: Window,
  first: string,
  days: readonly DayFigures[],
  reads: SeriesReads = store,
): Usual {
  const siteId = site.id;
  const running = runningDay(now, timeZone);
  const whole = wholeDays(first, running);
  const last = range.buckets.at(-1) as Bucket;
  // While the hour that holds midnight counts for yesterday, nothing of today has ended.
  const begun = running.day >= last.from;
  /** A day's visits up to the hours that have ended today. */
  const cutDay = (day: string) => {
    const hours = begun ? firstHours(day, running.ended, timeZone) : null;
    return hours === null ? 0 : sumFigures(reads.hours({ siteId, ...hours })).visits;
  };

  let usualOf: (bar: Bucket, cut: boolean) => number | null;
  if (range.length === "12m") {
    const months = usualMonths(range, whole);
    // Every month of the range has the same usual.
    const usual = mean(months.map((month) => between(days, month.from, month.to)));
    const cutMonth = (month: Bucket) => {
      const day = sameDayIn(month.to, running.day);
      return begun ? between(days, month.from, addDays(day, -1)) + cutDay(day) : 0;
    };
    usualOf = (_, cut) => (cut ? mean(months.map(cutMonth)) : usual);
  } else {
    // The days before the range; its own are in `days`. None of them is the day the site was added.
    const from = laterOf(addDays(range.from, -DAYS_BACK), whole.from);
    const to = addDays(range.from, -1);
    const before = from > to ? [] : reads.days({ siteId, from, to });
    const visits = new Map([...before, ...days].map((day) => [day.day, day.visits]));
    usualOf = (bar, cut) =>
      mean(
        usualDays(bar.key, range, whole).map((day) => (cut ? cutDay(day) : (visits.get(day) ?? 0))),
      );
  }

  let soFar: number | null = null;
  if (range.endsToday) {
    const { leftOut } = comparison;
    const hours = leftOut === null ? [] : reads.hours({ siteId, ...leftOut });
    soFar = begun ? between(days, last.from, last.to) - sumFigures(hours).visits : 0;
  }
  return {
    bars: range.buckets.map((bar) =>
      isCounted(bar.to, first) ? usualOf(bar, range.endsToday && bar === last) : null,
    ),
    soFar,
  };
}

/** The usual of several sites: the sum of theirs, bar by bar (R533). */
export function sumUsual(list: readonly Usual[]): Usual {
  const soFar = list.map((usual) => usual.soFar).filter((visits) => visits !== null);
  return {
    bars: addUp(list.map((usual) => usual.bars)),
    soFar: soFar.length === 0 ? null : soFar.reduce((sum, visits) => sum + visits, 0),
  };
}

/** A site's usual week, always up to its last finished day (R540a). */
export function readWeek(
  { store, timeZone, now }: QueryContext,
  site: Site,
  first: string,
): UsualWeek | null {
  const whole = wholeDays(first, runningDay(now, timeZone));
  const from = laterOf(addDays(whole.to, 1 - DAYS_BACK), whole.from);
  if (from > whole.to) return null;
  const days = store.days({ siteId: site.id, from, to: whole.to });
  const visits = new Map(days.map((day) => [day.day, day.visits]));
  return usualWeek(whole, (day) => visits.get(day) ?? 0);
}
