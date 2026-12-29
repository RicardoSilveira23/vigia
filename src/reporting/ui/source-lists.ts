// The lists of where visits come from (R540, R541): referrers, campaigns, countries and devices, of a
// site, of a page or over all sites, each row leading to its source. Text in, escaped HTML out.
import type { PairKind } from "../../store";
import { isSource, type RangeChoice, type Row, type SourcesView } from "../queries";
import { sourceHref, sourcesHref } from "../routes";
import { flag } from "./flag";
import { formatNumber } from "./format";
import { type Html, html } from "./html";
import { type BarRow, band, barRow, countryName, openList } from "./lists";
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
  range: Parameters<typeof rowWords>[1],
): NonNullable<BarRow["change"]> => ({
  shown: rowWords(row, range),
  full: rowWords(row, range, formatNumber),
});

type ChangeOf<T> = (row: T) => NonNullable<BarRow["change"]>;

function sourceRows<T extends Row>(
  kind: PairKind,
  rows: readonly T[],
  { host, hosts, range, page }: SourceScope,
  whole: number,
  change?: ChangeOf<T>,
): Html[] {
  return rows.map((row) =>
    barRow({
      href: isSource(kind, row.name, hosts) ? sourceHref(host, kind, row.name, range, page) : null,
      ...(kind === "country" ? { lead: flag(row.name) } : {}),
      name: sourceName(kind, row.name),
      ...(change === undefined ? {} : { change: change(row) }),
      visits: row.visits,
      whole,
    }),
  );
}

export interface SourceCard<T> {
  readonly title?: string;
  /** What each row says of its change; left out where the rows compare nothing. */
  readonly change?: ChangeOf<T>;
}

/** A whole list, the rest of it opened in place; nothing for one without rows. */
export function sourceCard<T extends Row>(
  kind: PairKind,
  rows: readonly T[],
  scope: SourceScope,
  { title = TITLES[kind], change }: SourceCard<T> = {},
): Html[] {
  if (rows.length === 0) return [];
  const items = sourceRows(kind, rows, scope, shareWhole(kind, rows, scope.visits), change);
  if (kind !== "campaign")
    return [section({ part: kind, head: { title }, body: openList(items, { id: kind }) })];
  // A visit by a campaign's link has a referrer or none too, so it stands in that list as well.
  const side = html`<span class="aside">also counted above</span>`;
  const body = openList(items, { id: kind, first: FIRST_CAMPAIGNS });
  return [section({ part: kind, width: "full", head: { title, side }, body })];
}

/**
 * The first rows of a list, for a screen that leads to the whole of it on Sources (R540). `whole` is
 * what their shares are parts of; `rows` may be only the first ones.
 */
export function firstSources(
  kind: PairKind,
  rows: readonly Row[],
  scope: SourceScope,
  whole = shareWhole(kind, rows, scope.visits),
): Html {
  const first = sourceRows(kind, rows.slice(0, FIRST_ON_OTHER_SCREENS), scope, whole);
  return html`<ul class="list">${first.map((row) => html`<li>${row}</li>`)}</ul>`;
}

/** The first rows of a list as a card with its link to the whole; nothing for one without rows. */
export function firstSourcesCard(kind: PairKind, rows: readonly Row[], scope: SourceScope): Html[] {
  if (rows.length === 0) return [];
  const { host, range } = scope;
  const all = {
    href: sourcesHref(host, range),
    label: kind === "country" ? "All countries" : "All sources",
  };
  const head = { title: TITLES[kind], all };
  return [section({ part: kind, head, body: firstSources(kind, rows, scope) })];
}

const BANDS = [
  ["size", "Phone or computer"],
  ["browser", "Browsers"],
  ["system", "Systems"],
] as const;

/** Screens, browsers and systems as bands (R541); nothing when none has a visit. */
export function devicesCard(lists: Pick<SourcesView["lists"], (typeof BANDS)[number][0]>): Html[] {
  const bands = BANDS.filter(([dimension]) => lists[dimension].length > 0).map(
    ([dimension, title]) => band(title, lists[dimension]),
  );
  if (bands.length === 0) return [];
  const body = html`<div class="bands">${bands}</div>`;
  return [section({ part: "devices", head: { title: "Devices" }, body })];
}
