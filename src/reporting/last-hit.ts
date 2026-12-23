// The header's last-hit slot (R56, R486). A plain rule: sites, the visits of the 7 days before the
// day of their last hit, the time now and the time zone in, the words out.
import type { Site } from "../store";
import { formatDay, formatTime, sameDay } from "./ui/format";

const HOUR_MS = 3_600_000;
/** Quiet for longer than this warns when each of the 7 days had a visit. */
const QUIET_MS = 24 * HOUR_MS;
/** Home warns this early when each of the 7 days had BUSY_VISITS over all sites. */
const BUSY_QUIET_MS = 6 * HOUR_MS;
const BUSY_VISITS = 24;

export interface LastHit {
  readonly text: string;
  /** Drawn in the warning colour. */
  readonly warn: boolean;
}

/** "14:02" today, else "8 Dec" (with the year when it is another year). */
function since(at: number, now: number, timeZone: string): string {
  return sameDay(at, now, timeZone) ? formatTime(at, timeZone) : formatDay(at, timeZone, now);
}

function slot(last: number | null, warn: boolean, now: number, timeZone: string): LastHit {
  if (last === null) return { text: "No hits yet", warn: false };
  return { text: `${warn ? "No hits since" : "Last hit"} ${since(last, now, timeZone)}`, warn };
}

/** Whether each of the 7 days before the day of the last hit had at least `visits`. */
const daily = (week: readonly number[], visits: number) =>
  week.length === 7 && week.every((day) => day >= visits);

/** Home: the latest hit of all sites; none when there are no sites (first run). */
export function homeLastHit(
  sites: readonly Site[],
  week: readonly number[],
  now: number,
  timeZone: string,
): LastHit | null {
  if (sites.length === 0) return null;
  const times = sites.map((s) => s.lastHitAt).filter((t): t is number => t !== null);
  const last = times.length === 0 ? null : Math.max(...times);
  const quiet = last === null ? 0 : now - last;
  const warn =
    (quiet > BUSY_QUIET_MS && daily(week, BUSY_VISITS)) || (quiet > QUIET_MS && daily(week, 1));
  return slot(last, warn, now, timeZone);
}

/** A site's screens: that site's last hit. */
export function siteLastHit(
  site: Site,
  week: readonly number[],
  now: number,
  timeZone: string,
): LastHit {
  const quiet = site.lastHitAt === null ? 0 : now - site.lastHitAt;
  return slot(site.lastHitAt, quiet > QUIET_MS && daily(week, 1), now, timeZone);
}
