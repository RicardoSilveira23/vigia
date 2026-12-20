// The header's last-hit slot (R56). A plain rule: sites, the time now and the time zone in, the
// words out.
import type { Site } from "../store";
import { formatDay, formatTime, sameDay } from "./ui/format";

const HOUR_MS = 3_600_000;
/** A site is stopped when its last hit is older than this. */
export const SITE_QUIET_MS = 24 * HOUR_MS;
/** Home warns when no site has had a hit for this long. */
export const HOME_QUIET_MS = 6 * HOUR_MS;

export interface LastHit {
  readonly text: string;
  /** Drawn in the warning colour. */
  readonly warn: boolean;
}

/** "14:02" today, else "8 Dec" (with the year when it is another year). */
function since(at: number, now: number, timeZone: string): string {
  return sameDay(at, now, timeZone) ? formatTime(at, timeZone) : formatDay(at, timeZone, now);
}

function slot(last: number | null, quietMs: number, now: number, timeZone: string): LastHit {
  if (last === null) return { text: "No hits yet", warn: false };
  if (now - last > quietMs)
    return { text: `No hits since ${since(last, now, timeZone)}`, warn: true };
  return { text: `Last hit ${formatTime(last, timeZone)}`, warn: false };
}

/** Home: the latest hit of all sites; none when there are no sites (first run). */
export function homeLastHit(sites: readonly Site[], now: number, timeZone: string): LastHit | null {
  if (sites.length === 0) return null;
  const times = sites.map((s) => s.lastHitAt).filter((t): t is number => t !== null);
  const last = times.length === 0 ? null : Math.max(...times);
  return slot(last, HOME_QUIET_MS, now, timeZone);
}

/** A site's screens: that site's last hit. */
export function siteLastHit(site: Site, now: number, timeZone: string): LastHit {
  return slot(site.lastHitAt, SITE_QUIET_MS, now, timeZone);
}
