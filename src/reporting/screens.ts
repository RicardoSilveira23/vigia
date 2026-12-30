// The screens in the frame: which screen an address names, and where the navigation leads from it.
// Reads only.
import type { Site, Store } from "../store";
import { type AddForm, addDialog, addedScreen, addScreen } from "./add";
import { todayIn } from "./dates";
import {
  allSourceView,
  hasPage,
  pageView,
  type RangeChoice,
  sitesByVisits,
  siteView,
  siteVisits,
  sourceView,
} from "./queries";
import {
  homeHref,
  type Order,
  pagesHref,
  type Route,
  SETTINGS_HREF,
  siteHref,
  sourcesHref,
} from "./routes";
import { firstRun, homeScreen } from "./screens/home";
import { type MarkForm, noteScreen } from "./screens/marks";
import { pageScreen } from "./screens/page";
import { pagesScreen, sourcesScreen } from "./screens/places";
import { removeScreen, settingsScreen, siteSettingsScreen } from "./screens/settings";
import { siteScreen } from "./screens/site";
import { sitesDialog, sitesScreen } from "./screens/sites";
import { sourceOverAllScreen, sourceScreen } from "./screens/source";
import { allWaitingScreen, waitingScreen } from "./screens/waiting";
import type { Html } from "./ui/html";
import {
  mainLink,
  type Navigation,
  notice,
  type Place,
  renderShell,
  type Screen,
  type ScreenParts,
} from "./ui/shell";

export interface ScreenContext {
  readonly store: Store;
  readonly timeZone: string;
  readonly now: number;
  readonly range: Required<RangeChoice>;
  /** How Overview sorts its sites. */
  readonly order: Order;
  readonly preview: boolean;
  /** Origin the snippet loads count.js from (VIGIA_INGEST_ORIGIN). */
  readonly ingestOrigin: string;
  /** Whether a push contact is set; without one the notification switches are off (R452). */
  readonly pushContact: boolean;
  /** Add a site shown again with the typed text and its error, after a refused POST. */
  readonly addForm?: AddForm;
  /** The form of a note shown again with what was typed and its errors, after a refused POST. */
  readonly markForm?: MarkForm;
}

/** The place each screen stands in; null for an address that names nothing. */
const PLACE: Readonly<Record<Screen, Place | null>> = {
  home: "overview",
  site: "overview",
  sites: "overview",
  sources: "sources",
  source: "sources",
  pages: "pages",
  page: "pages",
  settings: "settings",
  "site-settings": "settings",
  add: "settings",
  marks: "overview",
  remove: "settings",
  missing: null,
};

/** The one site there is, once it is counted: it stands for all sites everywhere (R504). */
function soloOf(sites: readonly Site[]): Site | null {
  const [only] = sites;
  return only !== undefined && sites.length === 1 && only.lastHitAt !== null ? only : null;
}

/** Where a site, or all of them, leads from a screen: the place and the range are kept (R503). */
function toSite({ range, order }: ScreenContext, screen: Screen): (host: string | null) => string {
  const place = PLACE[screen];
  if (place === "sources") return (host) => sourcesHref(host, range);
  if (place === "pages") return (host) => pagesHref(host, range);
  return (host) => (host === null ? homeHref(range, order) : siteHref(host, range));
}

/**
 * Where the navigation leads: the range and the site chosen are kept (R503), but from a site's own
 * screen Overview leads to all sites. A site chosen on Sources or Pages keeps the place. The side list
 * leaves the sites out where the screen lists them itself, or where one site stands for all.
 */
function navigation(context: ScreenContext, screen: Screen, site: Site | null): Navigation {
  const { range, store } = context;
  const sites = store.sites();
  const solo = soloOf(sites);
  const place = PLACE[screen];
  const chosen = solo === null ? (site?.host ?? null) : null;
  const to = toSite(context, screen);
  const counted = sites.some(({ lastHitAt }) => lastHitAt !== null);
  const listed =
    solo !== null ? place === "settings" || place === null : screen !== "home" || !counted;
  return {
    place,
    links: {
      overview: toSite(context, "home")(screen === "site" ? null : chosen),
      sources: sourcesHref(chosen, range),
      pages: pagesHref(chosen, range),
      settings: SETTINGS_HREF,
    },
    host: site?.host ?? null,
    sites: sites.length,
    side: !listed
      ? null
      : {
          all: sites.length < 2 ? null : to(null),
          sites: sitesByVisits(context).map(({ host, lastHitAt }) => ({
            host,
            href: to(host),
            waiting: lastHitAt === null,
          })),
        },
  };
}

/** The screens that show the first visit of what they are about when it comes (R546). */
const WATCHING: readonly string[] = ["home", "site", "sources", "pages", "site-settings"];

/** Whether a screen waits for a first visit: that of its site, or of any site there is. */
function waits(screen: string, site: Site | null, sites: readonly Site[]): boolean {
  const shown = site === null ? sites : [site];
  if (!WATCHING.includes(screen) || shown.length === 0) return false;
  return shown.every(({ lastHitAt }) => lastHitAt === null);
}

/** The same of an address, for the short answer to a screen that asks whether the visit came. */
export function waitsAt(asked: Route, store: Store): boolean {
  const sites = store.sites();
  const host = "host" in asked ? asked.host : null;
  const site = host === null ? null : sites.find((one) => one.host === host);
  return site !== undefined && waits(asked.screen, site, sites);
}

function page(
  context: ScreenContext,
  screen: Screen,
  site: Site | null,
  parts: ScreenParts | null,
): string | null {
  if (parts === null) return null;
  const { preview } = context;
  const nav = navigation(context, screen, site);
  return renderShell({
    ...{ screen, preview, nav, ...parts },
    waits: waits(screen, site, context.store.sites()),
    dialogs: dialogsOf(context, screen, site, parts),
  });
}

/**
 * The sheets of a screen: the list of sites where its heading names one, its own, and the form that
 * adds a site, for the side list has a link to it everywhere. The page of that form needs none.
 */
function dialogsOf(
  context: ScreenContext,
  screen: Screen,
  site: Site | null,
  { panel, dialogs = [] }: Pick<ScreenParts, "panel" | "dialogs">,
): Html[] {
  const sites = () =>
    sitesDialog({
      sites: siteVisits(context, context.range),
      host: site?.host ?? null,
      to: toSite(context, screen),
    });
  return [
    ...(panel.heading.scope === undefined ? [] : [sites()]),
    ...dialogs,
    ...(screen === "add" ? [] : [addDialog()]),
  ];
}

/** The page for an address that names nothing: the frame, with a way back to Overview. */
export function renderMissing(context: ScreenContext): string {
  return renderShell({
    screen: "missing",
    title: "Not found",
    preview: context.preview,
    nav: navigation(context, "missing", null),
    dialogs: [addDialog()],
    panel: {
      heading: { title: "Not found" },
      notice: notice({
        words: "Nothing is at this address",
        action: mainLink("Go to Overview", homeHref(context.range)),
      }),
    },
  });
}

/**
 * What stands in the place of figures until there is a first visit (R524, R546): of a site, or of any
 * over all of them. Null from then on.
 */
function beforeFirst(
  context: ScreenContext,
  site: Site | null,
  view: "Overview" | "Sources" | "Pages",
): ScreenParts | null {
  const named = view === "Overview" ? undefined : view;
  if (site !== null) return site.lastHitAt === null ? waitingScreen(site, context, named) : null;
  const sites = context.store.sites();
  if (sites.length === 0) return firstRun(view);
  return sites.every(({ lastHitAt }) => lastHitAt === null)
    ? allWaitingScreen(sites, context, named)
    : null;
}

/** A site's screen; `solo` when it is the only one and stands at `/`. */
function ofSite(context: ScreenContext, site: Site, solo = false): string | null {
  const before = beforeFirst(context, site, "Overview");
  if (before !== null) return page(context, "site", site, before);
  const view = siteView(context, site.id, context.range);
  return page(context, "site", site, view && siteScreen(view, { ...context, solo }));
}

/** The page for a route, or null when it names nothing (an unknown site, a wrong path). */
export function renderScreen(route: Route, context: ScreenContext): string | null {
  const { range, store } = context;
  const sites = store.sites();
  const solo = soloOf(sites);
  switch (route.screen) {
    case "none":
      return null;
    case "home":
      return solo === null
        ? page(context, "home", null, beforeFirst(context, null, "Overview") ?? homeScreen(context))
        : ofSite(context, solo, true);
    case "settings":
      return page(context, "settings", null, settingsScreen(context));
    case "sites":
      return page(
        context,
        "sites",
        null,
        sitesScreen({ sites: siteVisits(context, range), to: toSite(context, "sites") }),
      );
    case "add":
      return page(context, "add", null, addScreen(context.addForm));
    case "sources":
    case "pages": {
      const site = route.host === null ? solo : sites.find(({ host }) => host === route.host);
      if (site === undefined) return null;
      const sources = route.screen === "sources";
      const parts =
        beforeFirst(context, site, sources ? "Sources" : "Pages") ??
        (sources ? sourcesScreen : pagesScreen)(site, context);
      return page(context, route.screen, site, parts);
    }
    default:
  }
  if (route.screen === "source" && route.host === null) {
    const view = allSourceView(context, route.kind, route.name, range);
    return page(context, "source", null, view && sourceOverAllScreen(view, range));
  }
  const site = sites.find(({ host }) => host === route.host);
  if (site === undefined) return null;
  const { timeZone, now } = context;
  const today = todayIn(now, timeZone);
  switch (route.screen) {
    case "site":
      return ofSite(context, site);
    case "page": {
      const view = pageView(context, site.id, route.path, range);
      return page(context, "page", site, view && pageScreen(view, range));
    }
    case "source": {
      const view = sourceView(context, site.id, route.kind, route.name, range);
      const from = route.from !== null && hasPage(context, site.id, route.from) ? route.from : null;
      return page(context, "source", site, view && sourceScreen(view, from, range));
    }
    case "site-settings":
      return page(context, "site-settings", site, siteSettingsScreen(site, today, context));
    case "remove":
      return page(context, "remove", site, removeScreen(site));
    case "marks": {
      const form = context.markForm;
      return page(
        context,
        "marks",
        site,
        noteScreen({ site, today, timeZone, range, ...(form === undefined ? {} : { form }) }),
      );
    }
    case "snippet":
      return page(context, "add", null, addedScreen(site, context.ingestOrigin));
  }
}
