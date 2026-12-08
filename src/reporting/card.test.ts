import { describe, expect, test } from "bun:test";
import { CSS } from "./assets";
import { card, cardHead } from "./card";
import { html } from "./escape";

describe("the card part", () => {
  test("R243: a card is one section whose head holds the title, the unit inline and the aside", () => {
    const markup = card({
      id: "pages",
      cls: "list-card",
      title: "Pages",
      unit: "page views",
      aside: "against the period before",
      body: html`<p class="note">none</p>
`,
    }).toString();
    expect(markup).toBe(
      `<section id="pages" class="card list-card">
<div class="card-head"><h2>Pages <span class="unit">page views</span></h2><p class="aside">against the period before</p></div>
<p class="note">none</p>
</section>
`,
    );
  });

  test("R243: a head with no unit and no aside is only the title, and rows-end is only for a card a list ends", () => {
    expect(cardHead("Sites").toString()).toBe(`<div class="card-head"><h2>Sites</h2></div>\n`);
    expect(card({ title: "A", body: null }).toString()).toContain('<section class="card">');
    expect(card({ title: "A", body: null, endsWithRows: true }).toString()).toContain(
      '<section class="card rows-end">',
    );
  });

  test("R243: a title, unit and aside that are text are escaped; a reading can be a live region", () => {
    const hostile = '<script>x</script>"';
    const markup = card({
      title: hostile,
      unit: hostile,
      aside: hostile,
      asideCls: "chart-readout",
      live: true,
      body: null,
    }).toString();
    expect(markup).not.toContain("<script>");
    expect(markup).toContain('<p class="aside chart-readout" aria-live="polite">&lt;script&gt;');
  });

  test("R243: the head keeps one height with or without an aside, and a phone keeps only the readings", () => {
    expect(CSS).toMatch(/\.card-head \{[^}]*min-height: 28px/);
    expect(CSS).toContain(
      ".card-head .aside:not(.chart-readout, .busiest, :has(.all-link)), .against { display: none; }",
    );
  });

  test("R155: every stack of cards is one card gap apart and every page keeps its scrollbar gutter", () => {
    expect(CSS).toContain("main > .card, #zone > .card { margin-top: var(--card-gap); }");
    expect(CSS).toContain("scrollbar-gutter: stable");
    for (const stack of [".status", ".traffic-lists", ".hl", ".hl-checks", ".totals"]) {
      const line = CSS.split(String.fromCharCode(10)).find((l) => l.startsWith(`${stack} {`)) ?? "";
      expect(line, stack).toContain("gap: var(--card-gap)");
    }
  });
});
