// The shapes the store takes and gives. Ingest writes counted hits; reporting reads figures.

/** Every dimension a hit is counted under, besides the site's total. */
export const DIMENSIONS = [
  "page",
  "referrer",
  "campaign",
  "browser",
  "system",
  "size",
  "country",
] as const;

export type Dimension = (typeof DIMENSIONS)[number];

/** The dimensions that say where a page's readers came from: each is paired with the page (R410). */
export const PAIR_KINDS = ["referrer", "campaign", "country"] as const;

export type PairKind = (typeof PAIR_KINDS)[number];

export interface Site {
  readonly id: number;
  /** Lower-case DNS hostname. */
  readonly host: string;
  /** When the site was added, in epoch milliseconds. */
  readonly addedAt: number;
  /** Time of the last counted hit, in epoch milliseconds; null before the first. */
  readonly lastHitAt: number | null;
}

/**
 * The names a hit's page is paired with, after their limits. Every hit has a referrer (the label
 * for none when it came without one) and a country, so a page's rows of each add up to the page
 * (I9); null stands for no campaign.
 */
export interface PairNames {
  readonly referrer: string;
  readonly campaign: string | null;
  readonly country: string;
}

type DimensionValues = { readonly [D in Dimension]: string };

/**
 * One accepted hit, already cleaned and classified by ingest: one page view, with the
 * name it is counted under in every dimension. Every dimension needs a value (ingest
 * picks the label for none or unknown), so the rows of each dimension add up to the total.
 */
export interface CountedHit extends DimensionValues {
  readonly siteId: number;
  /** When the hit arrived, in epoch milliseconds. */
  readonly at: number;
  /** First hit of this visitor on the site today: adds a visit to the total and every dimension but page. */
  readonly siteVisit: boolean;
  /** First hit of this visitor on this page today: adds a visit to the page row and its pairs. */
  readonly pageVisit: boolean;
  readonly pairs: PairNames;
}

/** Sets a page's title; an empty title removes it. */
export interface TitleChange {
  readonly siteId: number;
  readonly page: string;
  readonly title: string;
}

/** What the owner wrote about one day of a site (R420). */
export interface Mark {
  /** `YYYY-MM-DD`. */
  readonly day: string;
  readonly text: string;
}

/** The kinds of notification, each with a switch of its own on a device (R451). */
export const ALERT_KINDS = ["weekly", "busy"] as const;

export type AlertKind = (typeof ALERT_KINDS)[number];

/** What became of the last message to a device; one to be tried again is not answered (R459f). */
export type SendResult = "taken" | "refused" | "unanswered";

/** A device that gets notifications. Its endpoint and keys are secret (R459). */
export interface AlertDevice {
  /** A digest of the random id that only the device keeps (R459f). */
  readonly id: string;
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
  /** The origin the dashboard was open at when the device was added: a tap leads there (R459e). */
  readonly origin: string;
  /** In epoch milliseconds, as are the times each kind was switched on; null while off (R456a). */
  readonly addedAt: number;
  readonly since: Readonly<Record<AlertKind, number | null>>;
  readonly lastSend: SendResult | null;
}

/** Something the owner is told about, with the text it had when it was raised (R455, R456). */
export interface Alert {
  /** Random; every send carries it, so that a second one replaces the first. */
  readonly tag: string;
  readonly kind: AlertKind;
  /** The site it is about; null for all of them. */
  readonly siteId: number | null;
  /** The day it is about, `YYYY-MM-DD`: a kind is raised once for a site and day. */
  readonly day: string;
  /** In epoch milliseconds. */
  readonly raisedAt: number;
  /** This and the two below are empty once a site was removed that it may name: never sent then. */
  readonly title: string;
  readonly body: string;
  /** What a tap opens: a path of the dashboard, put after a device's origin (R459e). */
  readonly path: string;
}

/** An alert with the digests of the devices it is done for. */
export interface KeptAlert extends Alert {
  readonly doneFor: readonly string[];
}

/** Everything ingest writes at once; applied in one transaction. */
export interface Batch {
  readonly hits: readonly CountedHit[];
  readonly titles?: readonly TitleChange[];
  /** Visitor keys seen today, kept until the next `startDay`. */
  readonly seen?: readonly Uint8Array[];
}

export interface Figures {
  readonly pageViews: number;
  readonly visits: number;
}

export interface DayFigures extends Figures {
  /** Calendar day in the store's time zone, `YYYY-MM-DD`. */
  readonly day: string;
}

export interface HourFigures extends Figures {
  /** Start of the UTC hour, in epoch milliseconds. */
  readonly hour: number;
}

export interface NameFigures extends Figures {
  readonly name: string;
}

export interface NameDayFigures extends DayFigures {
  readonly name: string;
}

/** Days `from` to `to`, both included, as `YYYY-MM-DD` in the store's time zone. */
export interface DayRange {
  readonly siteId: number;
  readonly from: string;
  readonly to: string;
}

/** UTC hours whose start lies in `from` to `to`, both included, in epoch milliseconds. */
export interface HourRange {
  readonly siteId: number;
  readonly from: number;
  readonly to: number;
}

/** Narrows a series to one value of one dimension, for example one page. */
export interface Only {
  readonly dimension: Dimension;
  readonly name: string;
}

/** One side of the pairs: a page, to read its names, or a name, to read its pages. */
export type PairSide = { readonly page: string } | { readonly name: string };

export interface Store {
  /** Adds a site; a host already listed fails with code V104. */
  addSite(host: string, addedAt: number): Site;
  /** Every site, by host. */
  sites(): Site[];
  /** Deletes the site, its counters, its pairs, its titles, its marks, its alerts and the names no other site uses. */
  removeSite(siteId: number): boolean;

  /** Applies one batch in one transaction; hits of a site no longer listed are skipped. */
  applyBatch(batch: Batch): void;
  /** The salt of `day`, or null when that day has none yet. */
  daySalt(day: string): Uint8Array | null;
  /** Starts `day`: deletes every salt and seen key, then keeps `salt` for the day. */
  startDay(day: string, salt: Uint8Array): void;
  /**
   * Empties the write-ahead log left by the last `startDay` when it could not be emptied then (a
   * reader was still on it); true when nothing is left to empty.
   */
  checkpoint(): boolean;
  /** Whether a visitor key was stored by a batch since the last `startDay`. */
  isSeen(key: Uint8Array): boolean;

  /** Day totals of the site (or of one value), ascending, only days with counts. */
  days(range: DayRange, only?: Only): DayFigures[];
  /** Hourly totals of the site (or of one value), ascending, only hours with counts. */
  hours(range: HourRange, only?: Only): HourFigures[];
  /** Figures per value of a dimension, summed over the days, by name. */
  dayBreakdown(range: DayRange, dimension: Dimension): NameFigures[];
  /**
   * Figures of the named values of a dimension per day, or per month keyed by the month's last
   * counted day; by name, then day; only days with counts. Names not stored are left out.
   */
  dayNameSeries(
    range: DayRange,
    dimension: Dimension,
    names: readonly string[],
    by?: "day" | "month",
  ): NameDayFigures[];
  /**
   * Figures of every value of a dimension per day, or per month keyed by the last day read of it;
   * only days with counts, in no order.
   */
  valueSeries(range: DayRange, dimension: Dimension, by: "day" | "month"): NameDayFigures[];
  /** Figures per value of a dimension, summed over the hours, by name. */
  hourBreakdown(range: HourRange, dimension: Dimension): NameFigures[];
  /**
   * The names paired with a page, or the pages paired with a name, summed over the days, by name.
   * A visit is one to the page: the first view of it by a visitor that day.
   */
  dayPairs(range: DayRange, kind: PairKind, side: PairSide): NameFigures[];
  /** The same as dayPairs, per day or per month as in valueSeries. */
  pairSeries(
    range: DayRange,
    kind: PairKind,
    side: PairSide,
    by: "day" | "month",
  ): NameDayFigures[];
  /** The same as dayPairs, summed over the hours. */
  hourPairs(range: HourRange, kind: PairKind, side: PairSide): NameFigures[];
  /** Every pair the site counted on a day, for the day's limit (R412). */
  pairsOn(siteId: number, day: string, kind: PairKind): { page: string; name: string }[];
  /**
   * The first day a site's pairs are complete (R416): the day it was added when pairs were already
   * counted then, else the first whole day after counting began.
   */
  pairsSince(site: Pick<Site, "addedAt">): string;
  /** Each page's stored title for the site, by path. */
  titles(siteId: number): Map<string, string>;

  /** The site's marked days, newest first (R424). */
  marks(siteId: number): Mark[];
  /** Marks a day of a listed site, in place of what it was marked with before (R422). */
  setMark(siteId: number, mark: Mark): void;
  /** Takes a day's mark away; false when it had none. */
  removeMark(siteId: number, day: string): boolean;

  /** The private key messages are signed with; null before the first device asked for it. */
  signingKey(): string | null;
  /** Keeps `key` when there is none yet, and gives the one kept. */
  keepSigningKey(key: string): string;
  /** Every device, the oldest first. */
  devices(): AlertDevice[];
  /** The device with this digest, or null. */
  device(id: string): AlertDevice | null;
  /**
   * Adds a device in place of the one with the digest `replaces` and of any with the same endpoint.
   * False, with nothing changed, when `limit` others are kept.
   */
  addDevice(device: AlertDevice, replaces: string | null, limit: number): boolean;
  /**
   * Switches a kind on from `since`, or off with null; a kind that is on keeps its time. A device
   * with no kind left is removed. False when no such device is kept.
   */
  switchDevice(id: string, kind: AlertKind, since: number | null): boolean;
  /** Removes a device; false when it was not there. */
  removeDevice(id: string): boolean;
  /**
   * Notes what became of the last message to a device, if it is still kept, and in the same
   * transaction that the alert `done` is done for it; null when it is to be sent again.
   */
  recordSend(id: string, result: SendResult, done: string | null): void;

  /**
   * Keeps an alert, on the disk when this returns, a power cut included; false when its kind was
   * already raised for its site and day.
   */
  addAlert(alert: Alert): boolean;
  /** Every alert kept, the oldest first. */
  alerts(): KeptAlert[];
  /** Deletes the alerts raised at `raisedBy` or earlier that are about a day before `day`. */
  dropAlerts(raisedBy: number, day: string): void;

  /** Rebuilds the day totals, of counters and of pairs, from the hourly ones. */
  rebuildDayTotals(): void;
  close(): void;
}
