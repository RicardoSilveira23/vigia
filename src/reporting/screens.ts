// The screens in their shell. Bodies are filled by the screen tickets; this module decides
// each screen's header, last-hit slot and navigation. Reads only.
import type { Site, Store } from "../store";
import { type AddForm, addFormBody, snippetStepBody } from "./add";
import { homeLastHit, siteLastHit } from "./last-hit";
import { hasPage, lastWeek, pageView, type RangeChoice, siteView, sourceView } from "./queries";
import { ADD_HREF, homeHref, type Route, siteHref } from "./routes";
import { homeBody } from "./screens/home";
import type { MarkForm } from "./screens/marks";
import { backHref, pageBody, pageHeading } from "./screens/page";
import { siteBody, sitePicker } from "./screens/site";
import { sourceBack, sourceBody, sourceHeading, sourceName } from "./screens/source";
import { type Html, html } from "./ui/html";
import { renderShell, type Screen } from "./ui/shell";

export interface ScreenContext {
  readonly store: Store;
  readonly timeZone: string;
  readonly now: number;
  readonly range: Required<RangeChoice>;
  readonly preview: boolean;
  /** Origin the snippet loads count.js from (VIGIA_INGEST_ORIGIN). */
  readonly ingestOrigin: string;
  /** Whether a push contact is set; without one the Notifications row is off (R452). */
  readonly pushContact: boolean;
  /** Add site shown again with the typed text and its error, after a refused POST. */
  readonly addForm?: AddForm;
  /** A site's marked days shown again with what was typed and its errors, after a refused POST. */
  readonly markForm?: MarkForm;
}

/** Where "Pages" leads when no site is open: the site hit last, then by host; Home without sites. */
function pagesTarget(sites: readonly Site[], range: RangeChoice): string {
  const first = [...sites].sort(
    (a, b) => (b.lastHitAt ?? -1) - (a.lastHitAt ?? -1) || a.host.localeCompare(b.host),
  )[0];
  return first === undefined ? homeHref(range) : siteHref(first.host, range);
}

function links(sites: readonly Site[], range: RangeChoice, host?: string) {
  return {
    home: homeHref(range),
    pages: host === undefined ? pagesTarget(sites, range) : siteHref(host, range),
    add: ADD_HREF,
  };
}

function page(
  context: ScreenContext,
  screen: Screen,
  parts: Omit<Parameters<typeof renderShell>[0], "screen" | "preview" | "body"> & {
    body?: Html;
  },
): string {
  return renderShell({
    screen,
    preview: context.preview,
    body: parts.body ?? html``,
    ...parts,
  });
}

/** The page for an address that names nothing: the shell, with a way back to Home. */
export function renderMissing(context: ScreenContext): string {
  const sites = context.store.sites();
  return page(context, "missing", {
    title: "Not found",
    heading: html`<h1>Not found</h1>`,
    lastHit: null,
    links: links(sites, context.range),
    body: html`<p class="empty-list solo">Nothing is at this address. <a class="lnk" href="${homeHref(context.range)}">Go to Home</a></p>`,
  });
}

/** The page for a route, or null when it names nothing (an unknown site, a wrong path). */
export function renderScreen(route: Route, context: ScreenContext): string | null {
  const sites = context.store.sites();
  const { now, timeZone, range } = context;
  switch (route.screen) {
    case "home":
      return page(context, "home", {
        title: "Home",
        heading: html`<h1><span class="ph-only">Vigia</span><span class="dk-only">Home</span></h1>`,
        lastHit: homeLastHit(sites, lastWeek(context, sites), now, timeZone),
        links: links(sites, range),
        body: homeBody(context),
      });
    case "add":
      return page(context, "add", {
        title: "Add site",
        heading: html`<h1>Add site</h1>`,
        lastHit: null,
        links: links(sites, range),
        body: addFormBody(context.addForm),
      });
    case "snippet": {
      const site = sites.find((s) => s.host === route.host);
      if (site === undefined) return null;
      return page(context, "add", {
        title: "Add site",
        heading: html`<h1>Add site</h1>`,
        lastHit: null,
        links: links(sites, range),
        body: snippetStepBody(site.host, context.ingestOrigin),
      });
    }
    case "site":
    case "page": {
      const site = sites.find((s) => s.host === route.host);
      if (site === undefined) return null;
      const base = {
        lastHit: siteLastHit(site, lastWeek(context, [site]), now, timeZone),
        links: links(sites, range, site.host),
      };
      if (route.screen === "site") {
        const view = siteView(context, site.id, range);
        if (view === null) return null;
        return page(context, "site", {
          ...base,
          title: site.host,
          heading: sitePicker(sites, site.host, range),
          body: siteBody({ ...context, view, lastHit: base.lastHit }),
        });
      }
      const view = pageView(context, site.id, route.path, range);
      if (view === null) return null;
      return page(context, "page", {
        ...base,
        title: route.path,
        heading: pageHeading(view),
        back: { href: backHref(view, range), label: `Back to ${site.host}` },
        body: pageBody(view, base.lastHit, range),
      });
    }
    case "source": {
      const site = sites.find((s) => s.host === route.host);
      if (site === undefined) return null;
      const view = sourceView(context, site.id, route.kind, route.name, range);
      if (view === null) return null;
      const from = route.from !== null && hasPage(context, site.id, route.from) ? route.from : null;
      return page(context, "source", {
        title: sourceName(view),
        heading: sourceHeading(view),
        back: sourceBack(view, from, range),
        // The frame shows no last hit: the slot is there, empty, for "No connection".
        lastHit: { text: "", warn: false },
        links: links(sites, range, site.host),
        body: sourceBody(view, from, range),
      });
    }
    case "none":
      return null;
  }
}
