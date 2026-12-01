// Plain functions: no I/O. R153: the banner that names a site's worst check, only when one is
// rated warning or bad. It links to the check's section on the Health tab.
import type { Check } from "./checks";
import { html, type SafeHtml } from "./escape";
import { renderStateShape, type State } from "./state-mark";

export interface Banner {
  readonly check: Check;
  readonly state: State;
  /** The check's share in words (R137); null when it has none. */
  readonly count: string | null;
  /** The Health tab of the site, the range kept (R72); the check's section is added here. */
  readonly href: string;
  /** The site's name, on the overview where banners of several sites meet. */
  readonly site?: string;
  /** The first words of the banner; the check's state word when absent. */
  readonly title?: string;
}

/**
 * R153: the shape, the title ("Needs a look" on the overview, the state's word on a site page), the
 * site (on the overview) with the check and its share or sentence, and "Open". Below 700 px it is
 * one line: the open mark goes and the title takes a colon.
 */
export function renderBanner(banner: Banner): SafeHtml {
  const { check, state, count, href, site, title } = banner;
  const lower = (text: string) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
  // A check with a share reads "name, share"; one without reads as its own sentence.
  // Its banner markup (a date kept in its time element), else the plain sentence, first letter lower-cased.
  const said =
    count !== null
      ? html`${lower(check.label)}, ${count}`
      : (check.bannerMarkup ?? html`${lower(check.sentence)}`);
  const where = site === undefined ? null : html`<span class="look-site">${site}</span>`;
  return html`<a class="banner ${state}" href="${href}#check-${check.id}">${renderStateShape(state, check.word)}<span class="look-body"><span class="look-title">${title ?? check.word}</span><span class="look-text">${where}${said}</span></span><span class="look-open">Open →</span></a>
`;
}
