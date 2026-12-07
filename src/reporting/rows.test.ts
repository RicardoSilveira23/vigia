import { describe, expect, test } from "bun:test";
import { CSS } from "./assets";
import { html } from "./escape";
import { renderPage } from "./layout";
import { DARK, LIGHT } from "./tokens";

/** Every line of the style sheet that is a rule starting with `selector`, joined. */
function rule(selector: string): string {
  const found = CSS.split(String.fromCharCode(10))
    .map((line) => line.trim())
    .filter((line) => line.startsWith(`${selector} {`));
  expect(found.length).toBeGreaterThan(0);
  return found.join(String.fromCharCode(10));
}

describe("rows and layout", () => {
  test("R155: a row that lights up on hover reaches 8 px each side with a 6 px pill, inside the card", () => {
    const shared = rule(".site-row, .change-row, .top-row, .page-row, .more-row");
    expect(shared).toContain("margin-inline: -8px");
    expect(shared).toContain("padding-inline: 8px");
    expect(shared).toContain("width: auto");
    expect(
      rule(
        "a.site-row:hover, a.change-row:hover, a.top-row:hover, a.page-row:hover, .more-row:hover",
      ),
    ).toContain("border-radius: 6px");
  });

  test("R155: the hover token shows on the card and differs from the row hairline in both schemes", () => {
    for (const scheme of [LIGHT, DARK]) {
      expect(scheme.hover).not.toBe(scheme.card);
      expect(scheme.hover).not.toBe(scheme.row);
    }
    expect(LIGHT.hover).toBe("#edf0f5");
    expect(DARK.hover).toBe("#222a35");
  });

  test("R152: the rows of a site header are 8 px apart, at every width", () => {
    expect(rule(".site-header")).toContain("row-gap: 8px");
    expect(CSS).not.toContain("row-gap: 2px");
  });

  test("R155: a two-line row keeps 6 px above and below, so its lines do not touch the dividers", () => {
    expect(rule(".change-row")).toContain("padding: 6px 0");
    expect(rule(".hl-row:has(> .hl-stack)")).toContain("padding-block: 6px");
  });

  test("R121: the path view sits close under the dates and its title starts on the first line of the figures", () => {
    expect(rule("main > section:has(> .back)")).toContain("margin-top: 12px");
    expect(rule(".path-head")).toContain("align-items: baseline");
  });

  test("R40: the footer follows the content and keeps to the column of the page", () => {
    const footer = rule("body > footer");
    expect(footer).toContain("margin: 8px auto 0");
    expect(footer).not.toContain("margin: auto");
    expect(rule("body:has(> main > .status) > footer")).toContain("max-width: 880px");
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
    expect(block).toContain(".page-tools .segmented a { flex: 1;");
    expect(rule(".page-row > .c-rank, .page-cap > :first-child")).toContain("display: none");
    expect(rule(".card.pages")).toContain(
      "grid-template-columns: minmax(0, 1fr) auto minmax(64px, auto)",
    );
  });

  test("R166: a user agent wraps instead of ending in an ellipsis, and the paired cards size to their content", () => {
    expect(rule(".hl-trunc.hl-mono")).toContain("white-space: normal");
    expect(rule(".hl-pair")).toContain("align-items: start");
    expect(rule(".list-pair, .share-pair")).toContain("align-items: start");
  });

  test("R162: an All link is a real 44 px box pulled out by a negative block margin, with no overlay", () => {
    const link = rule(".all-link");
    expect(link).toContain("min-height: 44px");
    expect(link).toContain("margin-block: -12px");
    expect(CSS).not.toContain(".all-link::after");
  });
});
