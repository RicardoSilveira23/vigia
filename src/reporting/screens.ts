// The screens in the frame: which screen an address names, and where the navigation leads from it.
// Reads only.
import type { Site, Store } from "../store";
import { type AddForm, addedScreen, addScreen } from "./add";
import { todayIn } from "./dates";
import {
  allSourceView,
  hasPage,
  pageView,
  type RangeChoice,
  sitesByVisits,
  siteView,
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
import { beforeFirstVisit, homeScreen } from "./screens/home";
import { type MarkForm, noteScreen } from "./screens/marks";
import { pageScreen } from "./screens/page";
import { pagesScreen, sourcesScreen } from "./screens/places";
import { removeScreen, settingsScreen, siteSettingsScreen, sitesScreen } from "./screens/settings";
import { siteScreen } from "./screens/site";
import { sourceOverAllScreen, sourceScreen } from "./screens/source";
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

/**
 * Where the navigation leads: the range and the site chosen are kept (R503), and a site chosen on
 * Sources or Pages keeps the place. The side list leaves the sites out where the screen lists them
 * itself, or where one site stands for all.
 */
function navigation(context: ScreenContext, screen: Screen, site: Site | null): Navigation {
  const { range, order, store } = context;
  const sites = store.sites();
  const solo = soloOf(sites);
  const place = PLACE[screen];
  const chosen = solo === null ? (site?.host ?? null) : null;
  const overview = (host: string | null) =>
    host === null ? homeHref(range, order) : siteHref(host, range);
  const ofPlace = place === "sources" ? sourcesHref : place === "pages" ? pagesHref : null;
  const to = (host: string | null) => ofPlace?.(host, range) ?? overview(host);
  const counted = sites.some(({ lastHitAt }) => lastHitAt !== null);
  const listed =
    solo !== null ? place === "settings" || place === null : screen !== "home" || !counted;
  return {
    place,
    links: {
      overview: overview(chosen),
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

function page(
  context: ScreenContext,
  screen: Screen,
  site: Site | null,
  parts: ScreenParts | null,
): string | null {
  if (parts === null) return null;
  const { preview } = context;
  return renderShell({ screen, preview, nav: navigation(context, screen, site), ...parts });
}

/** The page for an address that names nothing: the frame, with a way back to Overview. */
export function renderMissing(context: ScreenContext): string {
  return renderShell({
    screen: "missing",
    title: "Not found",
    preview: context.preview,
    nav: navigation(context, "missing", null),
    panel: {
      heading: { title: "Not found" },
      notice: notice({
        words: "Nothing is at this address",
        action: mainLink("Go to Overview", homeHref(context.range)),
      }),
    },
  });
}

/** A site's screen; `solo` when it is the only one and stands at `/`. */
function ofSite(context: ScreenContext, site: Site, solo = false): string | null {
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
        ? page(context, "home", null, homeScreen(context))
        : ofSite(context, solo, true);
    case "settings":
      return page(context, "settings", null, settingsScreen(context));
    case "sites":
      return page(context, "sites", null, sitesScreen(context));
    case "add":
      return page(context, "add", null, addScreen(context.addForm));
    case "sources":
    case "pages": {
      const site = route.host === null ? solo : sites.find(({ host }) => host === route.host);
      if (site === undefined) return null;
      const before =
        site === null
          ? beforeFirstVisit(route.screen === "sources" ? "Sources" : "Pages", context)
          : null;
      if (before !== null) return page(context, route.screen, null, before);
      const parts = route.screen === "sources" ? sourcesScreen : pagesScreen;
      return page(context, route.screen, site, parts(site, context));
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
      return page(context, "add", null, addedScreen(site.host, context.ingestOrigin));
  }
}
