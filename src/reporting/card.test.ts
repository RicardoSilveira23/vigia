import { describe, expect, test } from "bun:test";
import { card, cardHead, widthClass } from "./card";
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
});

describe("the share bar", () => {
  test("R278: a bar is as wide as the row's figure is of the largest, in steps of 5%, and never past the whole", () => {
    expect(widthClass(100, 100)).toBe("pw100");
    expect(widthClass(40, 100)).toBe("pw40");
    expect(widthClass(2382, 5926)).toBe("pw40");
    expect(widthClass(3, 100)).toBe("pw5");
    expect(widthClass(2, 100)).toBe("pw0");
    expect(widthClass(150, 100)).toBe("pw100");
  });

  test("R278: a row with no figure, or a list with no largest figure, has an empty bar", () => {
    expect(widthClass(null, 100)).toBe("pw0");
    expect(widthClass(5, 0)).toBe("pw0");
  });
});
