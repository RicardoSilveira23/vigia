import { describe, expect, test } from "bun:test";
import { CSS } from "./assets";
import { html } from "./escape";
import { renderPage } from "./layout";
import { DARK, LIGHT } from "./tokens";

/** Every line of the style sheet that is a rule starting with `selector`, joined. */
function rule(selector: string): string {
  const found = CSS.split(String.fromCharCode(10))
    .map((line) => line.trim().replace(/^@media \(hover: hover\) \{ (.*) \}$/, "$1"))
    .filter((line) => line.startsWith(`${selector} {`));
  expect(found.length).toBeGreaterThan(0);
  return found.join(String.fromCharCode(10));
}

describe("rows and layout", () => {
  test("R155: a row runs the card's full width, its text on the card's padding, clipped to the card's corners", () => {
    const shared = rule(
      ".site-row, .change-row, .top-row, .page-row, .hl-row, .more-row, .status .rows li",
    );
    expect(shared).toContain("min-height: 44px");
    expect(shared).toContain("margin-inline: calc(-1 * var(--card-pad-x))");
    expect(shared).toContain("padding-inline: var(--card-pad-x)");
    expect(shared).toContain("border-top: 1px solid var(--row)");
    expect(rule(".card, .tile")).toContain("padding: var(--card-pad-y) var(--card-pad-x)");
    // A list that ends its card meets the bottom edge, and the card clips the last row to its corners.
    expect(rule(".card.rows-end")).toContain("padding-bottom: 0; overflow: clip");
    expect(rule(".card.rows-only")).toContain("padding-block: 0; overflow: clip");
    // One rule gives a card its padding: no other rule sets it (a rule for a part inside a card is not a card's).
    const setters = CSS.split(String.fromCharCode(10))
      .filter((line) => /^[^@{]*\.card(?![-\w])[^{]*\{[^}]*\bpadding/.test(line.trim()))
      .map((line) => line.trim().split(" {")[0]);
    expect(setters).toEqual([".card, .tile", ".card.rows-end", ".card.rows-only"]);
  });

  test("R155: every control that lights up on hover is rounded, the tabs on their top corners", () => {
    expect(rule('nav[aria-label="Tabs"] a')).toContain(
      "border-radius: var(--radius-inner) var(--radius-inner) 0 0",
    );
    for (const selector of [".chart-card summary", "#banners summary"])
      expect(rule(selector)).toContain("border-radius: var(--radius-inner)");
  });

  test("R147: the Show more row and the phone range button meet their target heights", () => {
    expect(
      rule(".site-row, .change-row, .top-row, .page-row, .hl-row, .more-row, .status .rows li"),
    ).toContain("min-height: 44px");
    expect(rule(".range-menu summary")).toContain("min-height: var(--target)");
  });

  test("R155: the hover token shows on the card and differs from the row hairline in both schemes", () => {
    for (const scheme of [LIGHT, DARK]) {
      expect(scheme.hover).not.toBe(scheme.card);
      expect(scheme.hover).not.toBe(scheme.row);
    }
    expect(LIGHT.hover).toBe("#edf0f5");
    expect(DARK.hover).toBe("#222a35");
  });

  test("R157: a measure not picked is told by its muted figure, never by opacity, and lights up on hover", () => {
    expect(rule("a.measure")).not.toContain("opacity");
    expect(rule('a.measure:not([aria-current="true"]) .m-value')).toContain("color: var(--muted)");
    expect(rule("a.measure:hover")).toContain("background: var(--hover)");
    expect(rule("a.measure:hover .m-value")).toContain("color: var(--text)");
  });

  test("R152: the rows of a site header are 8 px apart, at every width", () => {
    expect(rule(".site-header")).toContain("row-gap: var(--sp-8)");
    expect(CSS).not.toContain("row-gap: 2px");
  });

  test("R152: the header buttons sit 10 px above the header's line, the tabs on it", () => {
    expect(rule(".site-header > .header-actions")).toContain("margin-bottom: var(--sp-10)");
    expect(rule(".site-header > .share")).toContain("margin-bottom: var(--sp-10)");
    expect(rule('.site-header > nav[aria-label="Tabs"]')).toContain("align-self: end");
  });

  test("R155: a two-line row keeps 6 px above and below, so its lines do not touch the dividers", () => {
    expect(rule(".change-row")).toContain("padding-block: var(--sp-6)");
  });

  test("R121: the path view sits close under the dates and its title starts on the first line of the figures", () => {
    expect(rule("main > section:has(> .back)")).toContain("margin-top: var(--sp-12)");
    expect(rule(".path-head")).toContain("align-items: baseline");
  });

  test("R40: the footer follows the content and keeps to the column of the page", () => {
    const footer = rule("body > footer");
    expect(footer).toContain("margin: var(--sp-8) auto 0");
    // The link sits on the same baseline as the footer text.
    expect(footer).toContain("align-items: baseline");
    expect(footer).not.toContain("margin: auto");
  });

  test("R40: the status page's footer does not link to the status page; other pages' do", () => {
    const status = renderPage("Collection status", html`<p>x</p>`).toString();
    expect(status).not.toContain('href="/status"');
    expect(status).toContain("Every day is a UTC day.");
    expect(renderPage("All sites", html`<p>x</p>`).toString()).toContain('href="/status"');
  });

  test("R165: below 700 px the filter and the order control take the full width and the rank column is left out", () => {
    const small = CSS.slice(CSS.indexOf("@media (max-width: 699px) {\n  .page-tools"));
    const block = small.slice(0, small.indexOf("\n}\n"));
    expect(block).toContain(".page-tools .field { width: 100%; }");
    expect(block).toContain(
      ".page-tools .segmented a { flex: 1; justify-content: center; min-height: var(--target); }",
    );
    expect(rule(".page-row > .c-rank, .page-cap > :first-child")).toContain("display: none");
    expect(rule(".card.pages")).toContain(
      "grid-template-columns: minmax(0, 1fr) auto minmax(64px, auto)",
    );
  });

  test("R166 (amended): a user agent is one line cut at its end, wrapped on a phone, and paired cards share one height with their rows at the top", () => {
    expect(CSS).toContain(
      ".hl-trunc.hl-mono { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
    );
    expect(CSS).toContain("  .hl-trunc.hl-mono { white-space: normal; overflow-wrap: anywhere; }");
    expect(rule(".hl-pair")).toContain("align-items: stretch");
    expect(rule(".list-pair, .share-pair")).toContain("align-items: stretch");
    expect(CSS).toContain(
      ".list-pair > .card, .share-pair > .card, .hl-pair > * { align-content: start; }",
    );
  });

  test("R166: a Health state label keeps its text baseline, so it lines up with the heading text beside it", () => {
    const label = rule(".hl-state");
    expect(label).toContain("display: inline-block");
    expect(label).not.toContain("flex");
    expect(rule(".hl-state > .state")).toContain("vertical-align: 1px; translate: none");
  });

  test("R162: an All link is a real 44 px box pulled out by a negative block margin, with no overlay", () => {
    const link = rule(".all-link");
    expect(link).toContain("min-height: 44px");
    expect(link).toContain("margin-block: calc(-1 * var(--sp-12))");
    expect(CSS).not.toContain(".all-link::after");
  });
});
