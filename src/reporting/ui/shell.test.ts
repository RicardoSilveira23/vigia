import { describe, expect, test } from "bun:test";
import { addDays, type RangeLength, rangeAt } from "../dates";
import { type Series, series } from "../queries/series";
import { html } from "./html";
import {
  type Heading,
  type Hero,
  heroWords,
  type Navigation,
  type RangeControl,
  renderShell,
  type ScreenParts,
  section,
} from "./shell";

const TODAY = "2026-12-18";

const control = (length: RangeLength, back = 0, since: string | null = "2025-01-01") =>
  ({
    range: rangeAt(length, TODAY, back),
    today: TODAY,
    since,
    href: (link) => `/?r=${link.length}${link.back > 0 ? `&back=${link.back}` : ""}`,
  }) satisfies RangeControl;

const nav: Navigation = {
  place: "overview",
  links: { overview: "/", sources: "/sources", pages: "/pages", settings: "/settings" },
  host: null,
  sites: 1,
  side: null,
};

const page = (parts: Partial<ScreenParts>, over: Partial<Navigation> = {}) =>
  renderShell({
    title: "All sites",
    panel: { heading: { title: "All sites" } },
    ...parts,
    screen: "home",
    nav: { ...nav, ...over },
    preview: false,
  });

const ranged = (range: RangeControl) => page({ panel: { heading: { title: "All sites" }, range } });

describe("the range", () => {
  test("R40: today's range: later is disabled, earlier steps one whole range back", () => {
    const markup = ranged(control("30d"));
    expect(markup).toContain(
      '<a class="step" href="/?r=30d&amp;back=1" aria-label="Earlier 30 days">',
    );
    expect(markup).toContain(
      '<button type="button" class="step" disabled aria-label="Later 30 days">',
    );
    expect(markup).not.toContain('class="today"');
  });

  test.each([
    ["7d", 2969],
    ["30d", 690],
    ["12m", 54],
  ] as const)(
    "R40: %s: earlier is disabled at the furthest range, back %p + 1",
    (length, before) => {
      expect(ranged(control(length, before, "1970-01-01"))).toContain(
        `href="/?r=${length}&amp;back=${before + 1}" aria-label="Earlier `,
      );
      const last = ranged(control(length, before + 1, "1970-01-01"));
      expect(last).toContain('<button type="button" class="step" disabled aria-label="Earlier ');
      expect(last).toContain(`href="/?r=${length}&amp;back=${before}" aria-label="Later `);
    },
  );

  test("R40: a range stepped back steps both ways and offers Today", () => {
    const markup = ranged(control("7d", 2));
    expect(markup).toContain('href="/?r=7d&amp;back=3" aria-label="Earlier 7 days"');
    expect(markup).toContain('href="/?r=7d&amp;back=1" aria-label="Later 7 days"');
    expect(markup).toContain('<a class="today" href="/?r=7d">Today');
  });

  test("R40: the lengths mark the current one and lead to ranges ending today", () => {
    const markup = ranged(control("12m", 1));
    const lengths = /<nav class="lengths".*?<\/nav>/.exec(markup)?.[0] ?? "";
    expect(
      [...lengths.matchAll(/<a href="([^"]*)" aria-label="([^"]*)"/g)].map((m) => [m[1], m[2]]),
    ).toEqual([
      ["/?r=7d", "7 days"],
      ["/?r=30d", "30 days"],
      ["/?r=12m", "12 months"],
    ]);
    expect(lengths.match(/aria-current/g)).toHaveLength(1);
    expect(lengths).toContain('aria-label="12 months" aria-current="true"');
  });

  test.each([
    ["30d", 0, "2026-11-18", true],
    ["30d", 0, "2026-11-19", false],
    ["30d", 0, "2026-12-16", false],
    ["30d", 1, "2026-11-10", false],
    ["30d", 1, "2026-10-19", true],
    ["7d", 0, "2026-12-11", true],
    ["7d", 0, "2026-12-12", false],
    ["12m", 0, "2025-12-31", true],
    ["12m", 0, "2026-01-01", false],
    ["30d", 3, "2026-12-16", false],
    ["30d", 0, null, false],
  ] as const)(
    "R482: %s, %p back, counting since %s: an earlier step is offered: %p",
    (length, back, since, offered) => {
      const off = '<button type="button" class="step" disabled aria-label="Earlier ';
      expect(ranged(control(length, back, since)).includes(off)).toBe(!offered);
    },
  );
});

describe("the main figure", () => {
  const hero = (over: Partial<Hero>) =>
    page({
      panel: {
        heading: { title: "All sites", back: { href: "/" } },
        range: control("30d"),
        hero: { label: "Visits", visits: 13370, words: html`said`, ...over },
      },
    });

  test("R551: the panel and the small top bar hold the same figure, once each", () => {
    const markup = hero({});
    const drawn = (part: string) =>
      new RegExp(`data-part="${part}"[^>]*>(.*?)</(?:p|b)>`).exec(markup)?.[1];
    expect(drawn("figure")).toBeDefined();
    expect(drawn("top-figure")).toBe(drawn("figure") ?? "");
    const bar = /<div class="top-bar">.*?<\/div>/.exec(markup)?.[0] ?? "";
    expect(bar).toContain("19 Nov – 18 Dec");
    expect(bar).toContain("data-back");
    // Its words are the heading's again: read once.
    expect(bar).toContain('<p aria-hidden="true">');
  });

  test("R551: the small top bar has the name the heading has on a phone", () => {
    const heading: Heading = { title: "Overview", narrow: "Vigia" };
    expect(page({ panel: { heading } })).toContain(
      '<div class="top-bar"><p aria-hidden="true"><span class="tt">Vigia</span></p></div>',
    );
  });

  test("R517, R551: from 100,000 up the small top bar shortens the figure, the panel does not yet", () => {
    const markup = hero({ visits: 142_300 });
    expect(markup).toMatch(/data-part="figure"[^>]*>142,300</);
    expect(markup).toContain('data-part="top-figure">142K</b>');
  });

  test("I5: the figure is spoken in full; a range with no counted day shows none", () => {
    expect(hero({})).toContain('data-part="figure" aria-label="13,370"');
    expect(hero({ visits: null })).toContain('data-part="figure" aria-label="Not counted">–</p>');
  });

  const of = (now: number, before: number | null, length: RangeLength = "30d"): string => {
    const range = rangeAt(length, TODAY);
    const at = (visits: number) => ({ visits, pageViews: visits });
    const days = [{ day: addDays(range.from, 3), ...at(now) }];
    // Counting began long before the range, or inside it.
    const [since, compared] =
      before === null
        ? [addDays(range.from, 2), null]
        : ["2020-01-01", { now: at(now), before: at(before), earlier: [] }];
    const made: Series = series(range, days, since, compared);
    return heroWords(made, range, TODAY).text.replace(/<[^>]*>/g, "");
  };

  test("R510: the words say how many more or fewer, and than what", () => {
    expect(of(105, 100)).toBe("5 more than the 30 days before");
    expect(of(97, 100)).toBe("3 fewer than the 30 days before");
    expect(of(100, 100)).toEndWith(" as the 30 days before");
    expect(of(9, 8, "7d")).toBe("1 more than the 7 days before");
    expect(of(9, 8, "12m")).toBe("1 more than the year before");
  });

  test("R526: with `before` the last words are the button that shows those days; no change, no button", () => {
    const range = rangeAt("30d", TODAY);
    const at = (visits: number) => ({ visits, pageViews: visits });
    const days = [{ day: TODAY, ...at(9) }];
    const compared = { now: at(9), before: at(4), earlier: [] };
    const words = (made: Series) => heroWords(made, range, TODAY, true).text;
    expect(words(series(range, days, "2020-01-01", compared))).toContain("data-compare");
    expect(words(series(range, days, TODAY, null))).not.toContain("data-compare");
    // R513: over several sites the visits of those without a comparison come after it.
    expect(words(series(range, days, "2020-01-01", compared, 1827))).toEndWith(
      "</button> and 1,827 new</p>",
    );
    expect(words(series(range, [], null, null))).toBe(
      '<p class="say">Nothing was counted in these days</p>',
    );
  });

  test("R512: without a change the words say why, with no figure of a change", () => {
    expect(of(9, null)).not.toMatch(/more|fewer/);
    expect(of(9, null)).not.toBe("");
  });
});

describe("the frame", () => {
  test("R503: the four places are in the bar and in the side list, each a way of its own; one is on", () => {
    const markup = page({}, { place: "pages" });
    for (const name of ["tabs", "side"]) {
      const list = new RegExp(`<nav class="${name}".*?</nav>`, "s").exec(markup)?.[0] ?? "";
      expect([...list.matchAll(/<a data-root href="([^"]*)"/g)].map((m) => m[1])).toEqual([
        "/",
        "/sources",
        "/pages",
        "/settings",
      ]);
      expect(list.match(/aria-current="page"/g)).toHaveLength(1);
      expect(list).toContain('href="/pages" aria-current="page"');
    }
  });

  test("R550: each place in the bar has a name of its own, for its words are not shown in the small bar", () => {
    const bar = /<nav class="tabs".*?<\/nav>/s.exec(page({}))?.[0] ?? "";
    const names = [...bar.matchAll(/aria-label="(\w+)"><svg.*?<\/svg><span>(\w+)<\/span><\/a>/gs)];
    expect(names.map(([, name]) => name)).toEqual(["Overview", "Sources", "Pages", "Settings"]);
    expect(names.map(([, , words]) => words)).toEqual(names.map(([, name]) => name));
  });

  test("R552: the bars take the panel's colour on a phone and the page's when wide, in both themes", () => {
    const metas = [
      ...page({}).matchAll(/<meta name="theme-color" media="([^"]*)" content="(#[0-9a-f]{6})">/g),
    ].map((m) => [m[1] ?? "", m[2] ?? ""] as const);
    expect(metas).toHaveLength(4);
    for (const scheme of ["light", "dark"]) {
      const of = metas.filter(([media]) => media.includes(`prefers-color-scheme: ${scheme}`));
      expect(of.map(([media]) => media.includes("min-width"))).toEqual([true, false]);
      expect(of[0]?.[1]).not.toBe(of[1]?.[1]);
    }
    expect(page({})).toContain(
      '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
    );
  });

  test("R52: a heading's words are escaped wherever they stand", () => {
    const heading: Heading = { title: "<b>x", under: "<i>y", back: { href: "/" } };
    const markup = page({ title: "<b>x", panel: { heading } });
    expect(markup).toContain("<title>&lt;b&gt;x, Vigia</title>");
    expect(markup).not.toMatch(/<b>x|<i>y/);
  });

  test("R503: a section's All starts a new way; a heading alone makes a low panel, and no card no sheet", () => {
    const all = { href: "/pages", label: "All pages" };
    const card = section({ part: "pages", head: { title: "Pages", all }, body: html`rows` });
    expect(card.text).toBe(
      `<section class="sec" data-part="pages" aria-labelledby="sec-pages"><div class="sec-head"><h2 id="sec-pages">Pages</h2>${/<a class="all".*?<\/a>/.exec(card.text)?.[0]}</div>rows</section>`,
    );
    expect(card.text).toContain(
      '<a class="all" data-root href="/pages" aria-label="All pages">All',
    );
    expect(page({ cards: [card], layout: "half" })).toContain('<div class="sheet half">');
    expect(page({})).not.toContain('class="sheet');
    expect(page({})).toContain('<section class="panel low"');
  });
});
