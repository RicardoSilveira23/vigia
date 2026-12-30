// The lists of where visits come from (R540, R541): referrers, campaigns, countries and devices, of a
// site, of a page or over all sites, each row leading to its source. Text in, escaped HTML out.
import type { PairKind } from "../../store";
import {
  addUp,
  type BarVisits,
  isSource,
  type ListRow,
  type RangeChoice,
  type SourcesView,
} from "../queries";
import { sourceHref, sourcesHref } from "../routes";
import { flag } from "./flag";
import { formatNumber } from "./format";
import { type Html, html } from "./html";
import {
  type BarRow,
  band,
  barRow,
  countryName,
  listItem,
  type NamedRow,
  openList,
  wholeOf,
} from "./lists";
import { section } from "./shell";
import { listName, rowWords, shareWhole } from "./words";

const TITLES: Readonly<Record<PairKind, string>> = {
  referrer: "Where visits come from",
  campaign: "Campaign links",
  country: "Countries",
};

/** The rows of campaigns shown at first (R541c). */
const FIRST_CAMPAIGNS = 6;
/** The rows of a list whose whole is on Sources (R540). */
const FIRST_ON_OTHER_SCREENS = 6;

/** What the lists are of. */
export interface SourceScope {
  /** The site whose sources the rows lead to; null over all sites. */
  readonly host: string | null;
  /** Every site of the instance: as referrers they lead nowhere (R415). */
  readonly hosts: readonly string[];
  /** All visits, which campaigns are parts of (R515). */
  readonly visits: number;
  /** The same day by day. */
  readonly days: BarVisits;
  readonly range: Required<RangeChoice>;
  /** The page whose sources they are: the way back from them. */
  readonly page?: string;
}

/** A source as it is named: a country from its code, no referrer as "Typed or unknown" (R516). */
export const sourceName = (kind: PairKind, name: string) =>
  kind === "country" ? countryName(name) : listName(kind, name);

/** The words of a change as a row shows and speaks them. */
export const changeOfRow = (
  row: Parameters<typeof rowWords>[0],
  whole: Parameters<typeof rowWords>[1],
): NonNullable<BarRow["change"]> => ({
  shown: rowWords(row, whole),
  full: rowWords(row, whole, formatNumber),
});

type ChangeOf<T> = (row: T) => NonNullable<BarRow["change"]>;

function sourceRows<T extends ListRow>(
  kind: PairKind,
  rows: readonly T[],
  { host, hosts, range, page }: SourceScope,
  whole: number,
  change?: ChangeOf<T>,
): NamedRow[] {
  return rows.map((row) => ({
    name: row.name,
    row: barRow({
      href: isSource(kind, row.name, hosts) ? sourceHref(host, kind, row.name, range, page) : null,
      ...(kind === "country" ? { lead: flag(row.name) } : {}),
      name: sourceName(kind, row.name),
      ...(change === undefined ? {} : { change: change(row) }),
      visits: row.visits,
      whole,
      days: row.days,
    }),
  }));
}

/** What the shares of a list are parts of on each day, as `shareWhole` says it for the range. */
const wholeDays = (kind: PairKind, rows: readonly ListRow[], { days }: SourceScope): BarVisits =>
  kind === "campaign" ? days : addUp(rows.map((row) => row.days));

export interface SourceCard<T> {
  readonly title?: string;
  /** What each row says of its change; left out where the rows compare nothing. */
  readonly change?: ChangeOf<T>;
}

/** A whole list, the rest of it opened in place; nothing for one without rows. */
export function sourceCard<T extends ListRow>(
  kind: PairKind,
  rows: readonly T[],
  scope: SourceScope,
  { title = TITLES[kind], change }: SourceCard<T> = {},
): Html[] {
  if (rows.length === 0) return [];
  const items = sourceRows(kind, rows, scope, shareWhole(kind, rows, scope.visits), change);
  const list = { id: kind, whole: wholeDays(kind, rows, scope) };
  if (kind !== "campaign")
    return [section({ part: kind, head: { title, daily: true }, body: openList(items, list) })];
  // A visit by a campaign's link has a referrer or none too, so it stands in that list as well.
  const side = html`<span class="aside">also counted above</span>`;
  const body = openList(items, { ...list, first: FIRST_CAMPAIGNS });
  return [section({ part: kind, width: "full", head: { title, side, daily: true }, body })];
}

/** What the shares of a list are parts of, over the range and on each day. */
export interface Whole {
  readonly visits: number;
  readonly days: BarVisits;
}

/**
 * The first rows of a list as a card with its link to the whole of it on Sources (R540); nothing for
 * one without rows. `whole` is said where `rows` are not all there are.
 */
export function firstSourcesCard(
  kind: PairKind,
  rows: readonly ListRow[],
  scope: SourceScope,
  whole: Whole = {
    visits: shareWhole(kind, rows, scope.visits),
    days: wholeDays(kind, rows, scope),
  },
): Html[] {
  if (rows.length === 0) return [];
  const { host, range } = scope;
  const all = {
    href: sourcesHref(host, range),
    label: kind === "country" ? "All countries" : "All sources",
  };
  const head = { title: TITLES[kind], all, daily: true };
  const first = sourceRows(kind, rows.slice(0, FIRST_ON_OTHER_SCREENS), scope, whole.visits);
  const body = html`<ul class="list"${wholeOf(whole.days)}>${first.map(listItem)}</ul>`;
  return [section({ part: kind, head, body })];
}

const BANDS = [
  ["size", "Phone or computer"],
  ["browser", "Browsers"],
  ["system", "Systems"],
] as const;

/** Screens, browsers and systems as bands (R541); nothing when none has a visit. */
export function devicesCard(lists: Pick<SourcesView["lists"], (typeof BANDS)[number][0]>): Html[] {
  const bands = BANDS.filter(([dimension]) => lists[dimension].length > 0).map(
    ([dimension, title]) => band(dimension, title, lists[dimension]),
  );
  if (bands.length === 0) return [];
  const body = html`<div class="bands">${bands}</div>`;
  return [section({ part: "devices", head: { title: "Devices", daily: true }, body })];
}
