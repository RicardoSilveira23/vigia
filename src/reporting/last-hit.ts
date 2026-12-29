// When a site was last hit, and whether it has gone quiet. A plain rule: sites, the visits of the 7 days before the
// day of their last hit, the time now and the time zone in, the words out.
import type { Site } from "../store";
import { formatDay, formatTime, sameDay } from "./ui/format";

const HOUR_MS = 3_600_000;
/** Quiet for longer than this warns when each of the 7 days had a visit. */
const QUIET_MS = 24 * HOUR_MS;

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

/** Whether each of the 7 days before the day of the last hit had a visit. */
const daily = (week: readonly number[]) => week.length === 7 && week.every((day) => day > 0);

/** A site's last hit. */
export function siteLastHit(
  site: Site,
  week: readonly number[],
  now: number,
  timeZone: string,
): LastHit {
  const quiet = site.lastHitAt === null ? 0 : now - site.lastHitAt;
  return slot(site.lastHitAt, quiet > QUIET_MS && daily(week), now, timeZone);
}
