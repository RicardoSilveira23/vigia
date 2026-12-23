// The frame every screen sits in: the desktop rail, the header and the phone tab bar.
// Complete in the HTML (R46); the one script only adds the theme switch and the chart reading.
import type { LastHit } from "../last-hit";
import { assetHref, FONT_PRELOAD } from "./assets";
import { type Html, html } from "./html";
import { type IconName, icon, MARK } from "./icons";

export type Screen = "home" | "site" | "page" | "source" | "add" | "missing";
type Destination = "home" | "pages" | "add";

export interface ShellOptions {
  readonly screen: Screen;
  /** The document title, before " · Vigia". */
  readonly title: string;
  /** What sits in the header's title slot. */
  readonly heading: Html;
  /** On a page's or a source's screen the back arrow replaces the mark. */
  readonly back?: { readonly href: string; readonly label: string };
  /** The last-hit slot; null shows none (Add site, first run). An empty text shows
   * nothing either, until the script says there is no connection (a source). */
  readonly lastHit: LastHit | null;
  /** Where the three destinations lead (the range is kept). */
  readonly links: Readonly<Record<Destination, string>>;
  /** The seeded preview: "Sample data" at the rail's foot, and no worker (R476). */
  readonly preview: boolean;
  readonly body: Html;
}

const NAV: readonly (readonly [Destination, string])[] = [
  ["home", "Home"],
  ["pages", "Pages"],
  ["add", "Add site"],
];

const SELECTED: Readonly<Record<Screen, Destination | null>> = {
  home: "home",
  site: "pages",
  page: "pages",
  source: "pages",
  add: "add",
  missing: null,
};

function navItems(options: ShellOptions): Html[] {
  const on = SELECTED[options.screen];
  return NAV.map(
    ([key, label]) =>
      html`<a href="${options.links[key]}"${key === on ? html` aria-current="page"` : ""}>${icon(key as IconName)}<span>${label}</span></a>`,
  );
}

function lastHitSlot(options: ShellOptions): Html {
  const last = options.lastHit;
  if (last === null) return html``;
  const classes = ["live"];
  // On a site's screens the phone shows the slot under the change line, not in the header.
  if (options.screen === "site" || options.screen === "page") classes.push("wide-only");
  if (last.warn) classes.push("warn");
  return html`<p class="${classes.join(" ")}">${last.text}</p>`;
}

function header(options: ShellOptions): Html {
  const lead =
    options.back === undefined
      ? html`<a class="home-mark" href="${options.links.home}" aria-label="Vigia home">${MARK}</a>`
      : html`<a class="icon-btn" href="${options.back.href}" aria-label="${options.back.label}">${icon("back")}</a>`;
  return html`<header class="head">${lead}<div class="ttl">${options.heading}</div>${lastHitSlot(options)}<button type="button" class="tbtn" data-theme-flip aria-label="Switch theme">${icon("moon", "to-dark")}${icon("sun", "to-light")}</button></header>`;
}

/** A whole page: the document, the rail, the header, the screen's body and the tab bar. */
export function renderShell(options: ShellOptions): string {
  const items = navItems(options);
  return html`<!DOCTYPE html>
<html lang="en"${options.preview ? html` data-sample` : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>${options.title} · Vigia</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
${FONT_PRELOAD.map((href) => html`<link rel="preload" href="${assetHref(href)}" as="font" type="font/woff2" crossorigin>\n`)}<link rel="stylesheet" href="${assetHref("/assets/app.css")}">
<script src="${assetHref("/assets/app.js")}"></script>
</head>
<body data-screen="${options.screen}">
<aside class="rail"><a class="brand" href="${options.links.home}">${MARK}<span>Vigia</span></a><nav aria-label="Main">${items}</nav>${options.preview ? html`<p class="sample">Sample data</p>` : ""}</aside>
<div class="page">
<div class="wrap">${header(options)}</div>
<main id="main" class="wrap" tabindex="-1">${options.body}</main>
</div>
<nav class="tabbar" aria-label="Main">${items}</nav>
</body>
</html>
`.text;
}
