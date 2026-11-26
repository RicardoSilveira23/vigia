// Plain functions: no I/O. R153: the banner that names a site's worst check, only when one is
// rated warning or bad. It links to the check's section on the Health tab.
import type { Check } from "./checks";
import { html, type SafeHtml } from "./escape";
import { renderStateMark, type State } from "./state-mark";
import { plain, type TermKey } from "./terms";

export interface Banner {
  readonly check: Check;
  readonly state: State;
  /** The check's share in words (R137); null when it has none. */
  readonly count: string | null;
  /** The Health tab of the site, the range kept (R72); the check's section is added here. */
  readonly href: string;
  /** The site's name, on the overview where banners of several sites meet. */
  readonly site?: string;
}

/** One line: the state shape and word, the check's name, and its share in words or its sentence. */
export function renderBanner(banner: Banner): SafeHtml {
  const { check, state, count, href, site } = banner;
  const said = html`${check.label} — ${count ?? check.sentenceMarkup}`;
  return html`<a class="banner ${state}" href="${href}#check-${check.id}">${renderStateMark(state, check.word)}${site === undefined ? null : html`<span class="look-site">${site}</span>`}<span class="look-text">${said}</span></a>
`;
}

const NAMED: readonly TermKey[] = [
  "errors",
  "blocked",
  "speed",
  "cache",
  "cacheShare",
  "collection",
];

/** I2: the terms a banner shows: its state word, its check, a name its sentence spells, and the requests of a share. */
export function bannerTerms(banner: Pick<Banner, "check" | "state" | "count">): TermKey[] {
  const { check, state, count } = banner;
  const sentence = check.sentence.toLowerCase();
  return [
    state,
    check.id,
    ...NAMED.filter((k) => sentence.includes(plain(k).toLowerCase())),
    ...(count === null ? [] : (["requests"] as const)),
  ];
}
