// Plain functions: no I/O. R153: the banner that names a site's worst check, only when one is
// rated warning or bad. It links to the check's section on the Health tab.
import { type Check, STATE_WINDOW } from "./checks";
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
  /** R353: how many other checks of the site are not Good. */
  readonly more?: number | undefined;
  /** R351: the page shows other days than the ones the state covers, so the words say which. */
  readonly window?: boolean | undefined;
}

/** R351, R353: what follows a check's words: "2 more" and, away from the latest 30 days, "last 30 days". */
export interface Tail {
  readonly more?: number | undefined;
  readonly window?: boolean | undefined;
}

function tailed(said: SafeHtml, tail: Tail): SafeHtml {
  const more = tail.more === undefined || tail.more <= 0 ? null : html`, ${tail.more} more`;
  const window = tail.window === true ? html`, ${STATE_WINDOW}` : null;
  return html`${said}${more}${window}`;
}

/**
 * The check as a banner words it: "name, share", or its own sentence, first letter in lower case.
 * With `inline` a colon inside the sentence becomes a comma, for a sentence that already has one (R264).
 */
export function bannerSaid(
  check: Check,
  count: string | null,
  inline = false,
  tail: Tail = {},
): SafeHtml {
  return tailed(bannerWords(check, count, inline), tail);
}

function bannerWords(check: Check, count: string | null, inline: boolean): SafeHtml {
  const lower = (text: string) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
  if (count !== null) return html`${lower(check.label)}, ${count}`;
  if (check.bannerMarkup !== undefined) return check.bannerMarkup;
  const own = lower(check.sentence);
  return html`${inline ? own.replace(": ", ", ") : own}`;
}

/**
 * R153: the shape, the title ("Needs a look" on the overview, the state's word on a site page), the
 * site (on the overview) with the check and its share or sentence, and "Open". Below 700 px it is
 * one line: the open mark goes and the title takes a colon.
 */
export function renderBanner(banner: Banner): SafeHtml {
  const { check, state, count, href, site, title, more, window } = banner;
  const said = bannerSaid(check, count, false, { more, window });
  const where = site === undefined ? null : html`<span class="look-site">${site}</span>`;
  return html`<a class="banner ${state}" href="${href}#check-${check.id}">${renderStateShape(state, check.word)}<span class="look-body"><span class="look-title">${title ?? check.word}</span><span class="look-text">${where}${said}</span></span><span class="look-open">Open →</span></a>
`;
}
