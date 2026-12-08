import { describe, expect, test } from "bun:test";
import { html } from "./escape";
import { renderPage } from "./layout";
import { DARK, LIGHT } from "./tokens";

describe("rows and layout", () => {
  test("R155: the hover token shows on the card and differs from the row hairline in both schemes", () => {
    for (const scheme of [LIGHT, DARK]) {
      expect(scheme.hover).not.toBe(scheme.card);
      expect(scheme.hover).not.toBe(scheme.row);
    }
    expect(LIGHT.hover).toBe("#edf0f5");
    expect(DARK.hover).toBe("#222a35");
  });

  test("R40: the status page's footer does not link to the status page; other pages' do", () => {
    const status = renderPage("Collection status", html`<p>x</p>`).toString();
    expect(status).not.toContain('href="/status"');
    expect(status).toContain("Every day is a UTC day.");
    expect(renderPage("All sites", html`<p>x</p>`).toString()).toContain('href="/status"');
  });
});
