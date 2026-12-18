import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { BACK_RULE, SCRIPT, SCRIPT_PATH } from "./assets";
import { CHART_RULES } from "./bots";
import { peakOf } from "./chart";
import type { SafeHtml } from "./escape";
import { SHOWN_PAGES as FILTER_ROWS } from "./pages-list";
import {
  seedBreakdown,
  seedRules,
  seedStatuses,
  seedTraffic,
  seedVitals,
  seedWatched,
} from "./seed";
import { type Fixture, fixture, getTabs, request } from "./test-support";

// The fake clock starts at 2024-01-15T12:00:00Z; the default range is 30 days.
const NOW = new Date("2024-01-15T12:00:00Z");
const FROM = new Date("2023-12-17T00:00:00Z");
const TO = new Date("2024-01-14T00:00:00Z");
const SITE = "example.com";
const TABS = ["traffic", "pages", "health"] as const;
const WATCHED = [{ site: SITE, path: "/feed.xml", label: "Feed" }];

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

/** More than 50 rules, each named at the 512-character limit, so the table has columns the chart does not draw. */
const LONG_RULES = Array.from({ length: 55 }, (_, i) => ({
  rule: `${String(i).padStart(2, "0")}${"x".repeat(510)}`,
  perDay: 100 - i,
}));

function seedAll(
  pages = 4,
  rules: { rule: string; perDay: number }[] = [{ rule: "Rule A", perDay: 5 }],
): void {
  seedTraffic(fx.store, { sites: [SITE], from: new Date("2023-06-01T00:00:00Z"), to: NOW });
  seedStatuses(fx.store, { site: SITE, from: FROM, to: TO });
  seedRules(fx.store, { site: SITE, from: FROM, to: TO, rules });
  seedVitals(fx.store, { site: SITE, from: FROM, to: TO });
  seedWatched(fx.store, { site: SITE, pattern: "/feed.xml", from: FROM, to: TO });
  seedBreakdown(fx.store, {
    site: SITE,
    breakdown: "path",
    from: FROM,
    to: TO,
    values: Array.from({ length: pages }, (_, i) => ({ value: `/p${i}`, perDay: 10 + i })),
  });
}

async function body(extra = ""): Promise<string> {
  const { body: markup } = await getTabs(
    fx.handler({ watchedPaths: WATCHED }),
    `/site/${SITE}${extra}`,
    TABS,
  );
  return markup;
}

const cards = (markup: string): string[] =>
  markup.match(
    /<div class="card chart-card">[\s\S]*?<\/details>\n(?:<p class="note">[\s\S]*?<\/p>\n)*\n?<\/div>|<div class="card chart-card measure-card(?: per-hour)?">[\s\S]*?<\/table>\n<\/div>\n<\/div>\n<\/div>\n<\/div>/g,
  ) ?? [];
const count = (markup: string, pattern: RegExp): number => markup.match(pattern)?.length ?? 0;

describe("the readout, the filter and the range script", () => {
  test("R84: every chart is served with a readout line naming the peak and its table inside details", async () => {
    seedAll();
    const markup = await body();
    const found = cards(markup);
    // One card per chart: every chart that is not a sparkline.
    // R84 (amended by I6, R283): the Health share charts name the worst day above them, not the peak; health.test.ts covers them.
    const charts = count(
      markup.replace(/<section class="card hl-chart[^"]*">[\s\S]*?<\/section>/g, ""),
      /<svg (?:class="(?:line|measure)-chart" )?role="img"/g,
    );
    // R84 (amended by I6, R165): the Pages tab no longer serves the watched-paths chart.
    expect(charts).toBeGreaterThanOrEqual(1);
    expect(found.length).toBe(charts);
    for (const card of found) {
      const line = /<p class="chart-readout" aria-live="polite">(.*?)<\/p>/.exec(card);
      expect(line).not.toBeNull();
      expect(line?.[1]?.replace(/<[^>]*>/g, "")).toMatch(/^(Peak: .+|No data in this range)$/);
      expect(card.indexOf('<p class="chart-readout"')).toBeLessThan(card.indexOf("<svg"));
      // I6: the Traffic card's figures are visually hidden, with no disclosure; the others keep theirs.
      expect(card).toMatch(
        card.includes("measure-card")
          ? /<div class="visually-hidden">\n<div class="tablebox">\n<table>/
          : /<details>\n<summary>Figures<\/summary>\n<div class="tablebox">\n<table>/,
      );
      expect(card).not.toMatch(/<details[^>]* open/);
    }
  });

  test("R84: the peak is the bucket with the largest figure and a stacked chart adds its segments", () => {
    const point = (label: string, value: number | null) => ({
      key: label,
      label,
      value,
      estimate: false,
      partial: false,
      pending: false,
    });
    const shown = (markup: SafeHtml) => String(markup);
    expect(shown(peakOf([point("a", 3), point("b", 9), point("c", 9), point("d", null)]))).toBe(
      'Peak: <time datetime="b">b</time>, 9',
    );
    expect(shown(peakOf([point("a", null)]))).toBe("No data in this range");
  });

  test("R83 (amended by I6): each chart carries the plot bounds, a guide that is not displayed and one table row per bucket for the readout", async () => {
    seedAll();
    const found = cards(await body());
    // R83 (amended by I6): Health's chart moved to the board's stacked bars, so fewer chart cards are served.
    expect(found.length).toBeGreaterThanOrEqual(1);
    for (const card of found) {
      expect(card).toMatch(/<svg [^>]*data-plot-left="0" data-plot-width="(?:640|1000)"/);
      expect(card).toMatch(/<line class="guide" display="none" /);
      expect(count(card, /<tbody>[\s\S]*?<\/tbody>/g)).toBe(1);
      expect(count(card, /<tbody>\n(?:<tr[^>]*>[\s\S]*?<\/tr>\n)+<\/tbody>/g)).toBe(1);
    }
    // The Traffic chart: 30 whole days and today, 31 rows; before and change are read from the row.
    const traffic = found[0] ?? "";
    expect(
      count(
        traffic,
        /<tr[^>]*><th scope="row"><time datetime="\d{4}-\d{2}-\d{2}">[^<]*<\/time><\/th>/g,
      ),
    ).toBe(31);
    expect(traffic).toContain('<th scope="col" data-read="before">Period before</th>');
    expect(traffic).toContain('<th scope="col" data-read="change">Change</th>');
    // A bar chart: one bar per row.
    const bytes = found.find((c) => c.includes("Data sent, example.com")) ?? "";
    expect(count(bytes, /<rect class="(?:bar|gap|pending)/g)).toBe(
      count(bytes, /<tr[^>]*><th scope="row">/g),
    );
  });

  test("R83 (amended by I6): the reading names the drawn series in legend order and the total, and stays short enough for its place at 393 px and 1280 px", async () => {
    seedAll(4, LONG_RULES);
    // The reading beside the bucket wraps in half the plot; its length bounds its height: 40 characters a line at 393 px for 4 lines, 140 at 1280 px for 2.
    const budget = { phone: 4 * 40, desktop: 2 * 140 };
    let stacked = 0;
    for (const card of cards(await body())) {
      const heads = [...card.matchAll(/<th scope="col"( data-read="([^"]*)")?[^>]*>/g)].slice(1);
      const marks = heads.map((h) => h[2]);
      const rows = [
        ...card.matchAll(
          /<tr[^>]*><th scope="row">(?:<time[^>]*>)?([^<]*)(?:<\/time>)?<\/th>(.*?)<\/tr>/g,
        ),
      ];
      expect(rows.length).toBeGreaterThan(0);
      const marked = marks.some((m) => m !== undefined);
      if (card.includes('class="bar seg')) {
        stacked++;
        // A stacked chart marks its drawn series and the total, in table order, total last.
        expect(marked).toBe(true);
        expect(marks.at(-1)).toBe("total");
        expect(marks.filter((m) => m !== undefined).length).toBeLessThanOrEqual(CHART_RULES + 1);
      }
      for (const row of rows) {
        const cells = [...(row[2] ?? "").matchAll(/<td>([^<]*)<\/td>/g)].map((c) => c[1] ?? "");
        const readable = cells.flatMap((cell, i) => {
          const name = marks[i];
          if (marked && name === undefined) return [];
          return [{ name: name ?? "", cell }];
        });
        // A bucket with no figures reads one state in every column: it is said once.
        const once = readable.length > 1 && readable.every((r) => r.cell === readable[0]?.cell);
        const line = (figure: (name: string, cell: string) => string) =>
          once
            ? `${row[1]}: ${readable[0]?.cell}`
            : `${row[1]}: ${readable.map((r) => (r.name === "" ? figure(r.name, r.cell) : `${r.name} ${figure(r.name, r.cell)}`)).join(", ")}`;
        // What is read is the marked cells of the row, as they are; the worst case gives a series figure 6 digits and the total 7.
        const worst = line((name, cell) =>
          cell === "" ? cell : name === "total" ? "9,999,999" : "999,999",
        );
        for (const reading of [line((_, cell) => cell), worst]) {
          expect(reading.length).toBeLessThanOrEqual(budget.desktop);
          if (card.includes('class="bar seg'))
            expect(reading.length).toBeLessThanOrEqual(budget.phone);
        }
      }
    }
    // R83 (amended by I6, R165): the only stacked chart was the Pages tab's watched-paths chart, which the board lacks.
    expect(stacked).toBe(0);
  });

  test("R86 (amended by R165, R287): a list of more than 10 pages links to its rest and has the filter form, and a shorter one has no link", async () => {
    seedAll(FILTER_ROWS + 1);
    const long = await body();
    expect(count(long, /<div class="card pages rows-end" data-pages>/g)).toBe(1);
    expect(count(long, /<a class="more-row" href="[^"]*more=1#pages">/g)).toBe(1);
    expect(count(long, /<form class="field" role="search" method="get"[^>]*data-filter>/g)).toBe(1);
    fx.close();
    fx = fixture();
    seedAll(FILTER_ROWS);
    const short = await body();
    expect(short).toContain("data-pages>");
    expect(short).not.toContain("more-row");
  });

  test("R87 (amended by R287): without the script the site switcher has its button, the only field served is the Pages filter, a form the server answers, and the served lines and tables are in the page", async () => {
    seedAll(FILTER_ROWS + 1);
    const markup = await body();
    expect(markup).toContain('<button type="submit">Show</button>');
    expect(count(markup, /<input[^>]*type="search"/g)).toBe(1);
    expect(markup).toMatch(
      /<form class="field" role="search" method="get" action="\/site\/[^"]+" data-filter>/,
    );
    expect(markup).not.toMatch(/class="filter|No row matches/);
    expect(markup).not.toMatch(/<(?:tr|button|input)[^>]* hidden/);
    // R165: the Pages tab is a list of links now, so each readout has its table and no more.
    expect(count(markup, /<table>/g)).toBeGreaterThanOrEqual(
      count(markup, /class="chart-readout"/g),
    );
  });

  test("R44: the page names one script file of this origin, and no inline script, style or handler", async () => {
    seedAll();
    const markup = await body();
    expect(count(markup, /<script/g)).toBe(TABS.length);
    for (const tag of markup.match(/<script[^>]*>/g) ?? [])
      expect(tag).toBe(`<script src="${SCRIPT_PATH}" defer></script>`.replace("</script>", ""));
    expect(markup).not.toMatch(/\sstyle=|<style|\son[a-z]+=/i);
    expect(SCRIPT_PATH).toBe("/assets/vigia.js");
    const old = fx.handler()(request("/assets/hover.js"));
    expect(old.status).toBe(404);
  });
});

describe("keys", () => {
  type Key = { key: string } & Partial<
    Record<"ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "defaultPrevented" | "repeat", boolean>
  >;

  /** A target the script's `closest` asks about: it matches when it is one of `kinds`. */
  const target = (...kinds: string[]) => ({
    isContentEditable: kinds.includes("contenteditable"),
    closest: (selector: string) => (kinds.some((kind) => selector.includes(kind)) ? {} : null),
  });

  /** SCRIPT run against a small stand-in for the document: the range control and its keydown listener. */
  function run(hrefs: { earlier: string | null; later: string | null }) {
    const visited: string[] = [];
    const submitted: string[] = [];
    // The six links of the range: a digit follows one, as a link is followed.
    const menu = ["24h", "7d", "30d", "90d", "12m", "all"].map((range) => ({
      getAttribute: () => `/?range=${range}`,
      click: () => submitted.push(range),
    }));
    const link = (href: string | null) => ({
      getAttribute: () => href,
      click: () => visited.push(href ?? ""),
    });
    const listeners: Record<string, (event: unknown) => void> = {};
    const document = {
      querySelectorAll: (selector: string) => (selector.includes(".presets a") ? menu : []),
      querySelector: (selector: string) =>
        link(selector.includes(".earlier") ? hrefs.earlier : hrefs.later),
      addEventListener: (name: string, listener: (event: unknown) => void) => {
        listeners[name] = listener;
      },
      activeElement: null,
    };
    new Function("document", SCRIPT)(document);
    const press = (event: Key, where: unknown = target()) => {
      let prevented = false;
      listeners.keydown?.({
        ...event,
        target: where,
        preventDefault: () => {
          prevented = true;
        },
      });
      return prevented;
    };
    return { press, visited, submitted };
  }

  test("R101: arrow keys step and digits choose a range from inside the Range control, except with a modifier or inside a field, select or chart", async () => {
    // The selectors the script uses are in the served pages.
    seedAll();
    const overview = await fx.handler()(request("/")).text();
    const site = await body();
    for (const markup of [overview, site]) {
      expect(markup).toContain('<nav class="range in-head" aria-label="Range">');
      expect(markup).toContain('class="step earlier ib"');
      expect(markup).toContain('class="step later ib"');
      expect(markup).toMatch(
        /<nav class="range in-head" aria-label="Range">.*?<div class="presets"[^>]*><a /s,
      );
    }
    expect(site).toContain("data-plot-left");

    const page = run({ earlier: "/?range=30d&end=2023-12-16", later: null });
    // Arrows follow the step links; an inert step does nothing.
    expect(page.press({ key: "ArrowLeft" })).toBe(true);
    expect(page.visited).toEqual(["/?range=30d&end=2023-12-16"]);
    expect(page.press({ key: "ArrowRight" })).toBe(false);
    expect(page.visited).toHaveLength(1);
    const later = run({ earlier: null, later: "/?range=7d" });
    expect(later.press({ key: "ArrowLeft" })).toBe(false);
    expect(later.press({ key: "ArrowRight" })).toBe(true);
    expect(later.visited).toEqual(["/?range=7d"]);
    // Digits 1 to 6 follow the named ranges in their order, from inside the Range control only.
    const inRange = target('nav[aria-label="Range"]');
    for (const digit of ["1", "3", "6"]) expect(page.press({ key: digit })).toBe(false);
    expect(page.submitted).toHaveLength(0);
    for (const [digit, range] of [
      ["1", "24h"],
      ["2", "7d"],
      ["3", "30d"],
      ["4", "90d"],
      ["5", "12m"],
      ["6", "all"],
    ]) {
      expect(page.press({ key: digit as string }, inRange)).toBe(true);
      expect(page.submitted.at(-1)).toBe(range as string);
    }
    expect(page.submitted).toHaveLength(6);
    // Other keys do nothing.
    for (const key of ["0", "7", "a", "Enter", "ArrowUp"])
      expect(page.press({ key }, inRange)).toBe(false);
    expect(page.submitted).toHaveLength(6);
    expect(page.visited).toHaveLength(1);
    // A modifier, or a key another handler already took, does nothing.
    for (const held of [
      "ctrlKey",
      "metaKey",
      "altKey",
      "shiftKey",
      "defaultPrevented",
      "repeat",
    ] as const) {
      expect(page.press({ key: "ArrowLeft", [held]: true })).toBe(false);
      expect(page.press({ key: "3", [held]: true }, inRange)).toBe(false);
    }
    // Focus in a field, a select, an editable element or a chart does nothing.
    for (const where of [
      target("input"),
      target("textarea"),
      target("select"),
      target("contenteditable"),
      target("svg[data-plot-left]"),
    ]) {
      expect(page.press({ key: "ArrowLeft" }, where)).toBe(false);
      expect(page.press({ key: "2" }, where)).toBe(false);
    }
    expect(page.submitted).toHaveLength(6);
    expect(page.visited).toHaveLength(1);
  });
});

describe("the share menu", () => {
  /**
   * SCRIPT run against a stand-in for the document with one open share menu, its Copy link and its
   * Download CSV, and a copy command that works or not. `setTimeout` runs only the first callback it
   * is given, which writes the message, so the message stays to be read.
   */
  function run(copyWorks: boolean) {
    const copied: string[] = [];
    const focused: string[] = [];
    const toasts: { className: string; role: string | null; textContent: string }[] = [];
    const all: Record<string, ((event: unknown) => void)[]> = {};
    const listeners: Record<string, (event: unknown) => void> = {};
    const summary = { focus: () => focused.push("summary") };
    const menu = {
      open: true,
      querySelector: () => summary,
      contains: (node: unknown) => node === copy || node === csv || node === summary,
    };
    let copyClick: (event: { preventDefault: () => void }) => void = () => {};
    let csvClick: () => void = () => {};
    const copy = {
      getAttribute: () => "/site/example.com?range=7d",
      closest: () => menu,
      addEventListener: (_name: string, listener: typeof copyClick) => {
        copyClick = listener;
      },
    };
    const csv = {
      closest: () => menu,
      addEventListener: (_name: string, listener: typeof csvClick) => {
        csvClick = listener;
      },
    };
    const field = { className: "", readOnly: false, value: "", select: () => {}, remove: () => {} };
    const document = {
      baseURI: "http://127.0.0.1:4173/site/example.com",
      querySelectorAll: (selector: string) =>
        selector === "details.menu a.copy"
          ? [copy]
          : selector === "details.menu a.csv"
            ? [csv]
            : selector === "details.menu[open]" && menu.open
              ? [menu]
              : [],
      querySelector: () => null,
      createElement: (tag: string) => {
        if (tag === "input") return field;
        const toast = {
          className: "",
          role: null as string | null,
          textContent: "",
          setAttribute: (_name: string, value: string) => {
            toast.role = value;
          },
          remove: () => {},
        };
        toasts.push(toast);
        return toast;
      },
      body: { append: () => {} },
      execCommand: () => {
        if (copyWorks) copied.push(field.value);
        return copyWorks;
      },
      addEventListener: (name: string, listener: (event: unknown) => void) => {
        // Every listener of a kind hears the event, as in a browser.
        all[name] = [...(all[name] ?? []), listener];
        listeners[name] = (event) => {
          for (const each of all[name] ?? []) each(event);
        };
      },
      activeElement: null,
    };
    let timers = 0;
    const setTimeout = (callback: () => void) => {
      timers += 1;
      if (timers % 2 === 1) callback();
      return 0;
    };
    new Function("document", "setTimeout", SCRIPT)(document, setTimeout);
    return { copied, focused, toasts, menu, listeners, copyClick, csvClick: () => csvClick() };
  }

  test("R231: the script never builds markup from fetched text and never runs a fetched script", () => {
    // The swap uses the fetched page's nodes, not strings, and drops its scripts before putting it in place.
    expect(SCRIPT).toContain(
      'for (const script of page.querySelectorAll("script")) script.remove();',
    );
    expect(SCRIPT).not.toContain("innerHTML");
  });

  test("R366: Copy link copies the address of the page, closes the menu, gives the focus back to its button and says so; a refused copy follows the link", () => {
    const done = run(true);
    let prevented = false;
    done.copyClick({
      preventDefault: () => {
        prevented = true;
      },
    });
    expect(done.copied).toEqual(["http://127.0.0.1:4173/site/example.com?range=7d"]);
    expect(prevented).toBe(true);
    expect(done.menu.open).toBe(false);
    expect(done.focused).toEqual(["summary"]);
    expect(done.toasts.map((t) => [t.className, t.role, t.textContent])).toEqual([
      ["toast band", "status", "Link copied"],
    ]);
    const refused = run(false);
    let followed = true;
    refused.copyClick({
      preventDefault: () => {
        followed = false;
      },
    });
    expect(followed).toBe(true);
    expect(refused.menu.open).toBe(true);
    expect(refused.toasts).toHaveLength(0);
  });

  test("R366: Download CSV is followed as the link it is, closes the menu and says so", () => {
    const done = run(true);
    done.csvClick();
    expect(done.menu.open).toBe(false);
    expect(done.focused).toEqual(["summary"]);
    expect(done.toasts.map((t) => t.textContent)).toEqual(["Downloading the CSV"]);
  });

  test("R366: an open menu closes on a tap outside it and on Escape, which gives the focus back to its button", () => {
    const inside = run(true);
    inside.listeners.pointerdown?.({ target: inside.menu.querySelector() });
    expect(inside.menu.open).toBe(true);
    const outside = run(true);
    outside.listeners.pointerdown?.({ target: {} });
    expect(outside.menu.open).toBe(false);
    // A tap outside does not move the focus: it is where the reader tapped.
    expect(outside.focused).toEqual([]);
    const escaped = run(true);
    escaped.listeners.keydown?.({ key: "Escape" });
    expect(escaped.menu.open).toBe(false);
    expect(escaped.focused).toEqual(["summary"]);
    const other = run(true);
    other.listeners.keydown?.({ key: "Enter" });
    expect(other.menu.open).toBe(true);
  });
});

describe("the reading beside a bucket", () => {
  /** SCRIPT run against a stand-in for one chart: ten buckets, two series, the guide, the circles and the reading. */
  function chart(withParts = false) {
    const element = (extra: object = {}) => {
      const attributes: Record<string, string> = {};
      return {
        attributes,
        setAttribute: (name: string, value: string | number) => {
          attributes[name] = String(value);
        },
        ...extra,
      };
    };
    const guide = element();
    // The second series has no figure in the last bucket.
    const marks = [
      element({ dataset: { y: "10 20 30 40 50 60 70 80 90 100" } }),
      element({ dataset: { y: "5 5 5 5 5 5 5 5 5 -" } }),
    ];
    const reading = { hidden: true, textContent: "", className: "reading" };
    // The readout line as served: one text node holding the peak.
    const peak = { cloneNode: () => peak, textContent: "Peak: Day 10, 10 visits" };
    // R160: the three parts of a reading line that has them, and the tag that names the peak.
    const part = (text: string) => ({ textContent: text, hidden: false });
    const parts: Record<string, { textContent: string; hidden: boolean }> = {
      ".r-tag": part("Peak: "),
      ".r-name": part("Day 10"),
      ".r-cur .r-val": part("10 visits"),
      ".r-prev .r-val": part("vs 9"),
    };
    const readout = {
      textContent: "Peak: Day 10, 10 visits",
      querySelector: (selector: string) => (withParts ? (parts[selector] ?? null) : null),
      childNodes: [peak],
      replaceChildren: (...nodes: { textContent: string }[]) => {
        readout.textContent = nodes.map((node) => node.textContent).join("");
      },
    };
    const cell = (value: string) => ({ textContent: value });
    const rows = Array.from({ length: 10 }, (_, i) => ({
      dataset: withParts
        ? { now: `${i + 1} visits`, before: `vs ${i}` }
        : ({} as Record<string, string>),
      querySelectorAll: () => [cell(`${i + 1} visits`)],
      querySelector: () => cell(`Day ${i + 1}`),
    }));
    const heads = [
      { textContent: "Day", dataset: {} },
      { textContent: "Visits", dataset: { read: "" } },
    ];
    const plot = {
      querySelector: (selector: string) => (selector === ".reading" ? reading : null),
      querySelectorAll: (selector: string) => (selector === ".read" ? marks : []),
    };
    const card = {
      querySelector: (selector: string) => (selector === ".chart-readout" ? readout : null),
      querySelectorAll: (selector: string) => (selector === "tbody tr" ? rows : heads),
    };
    const listeners: Record<string, (event: unknown) => void> = {};
    const svg = {
      dataset: { plotLeft: "0", plotWidth: "640" },
      viewBox: { baseVal: { width: 640 } },
      tabIndex: -1,
      attributes: {} as Record<string, string>,
      setAttribute(name: string, value: string) {
        this.attributes[name] = value;
      },
      closest: (selector: string) =>
        selector === ".chart-card" ? card : selector === ".plot" ? plot : null,
      querySelector: (selector: string) => (selector === ".guide" ? guide : null),
      querySelectorAll: (selector: string) => (selector === ".read" ? marks : []),
      getBoundingClientRect: () => ({ left: 0, width: 640 }),
      addEventListener: (name: string, listener: (event: unknown) => void) => {
        listeners[name] = listener;
      },
    };
    const document = {
      querySelectorAll: (selector: string) => (selector === "svg[data-plot-left]" ? [svg] : []),
      addEventListener: () => {},
      activeElement: null,
    };
    new Function("document", SCRIPT)(document);
    /** Point at the bucket whose middle is `bucket` of ten. */
    const point = (bucket: number) =>
      listeners.pointermove?.({ clientX: bucket * 64 + 32, pointerType: "mouse" });
    const leave = () => listeners.pointerleave?.({ pointerType: "mouse" });
    return { svg, guide, marks, reading, readout, parts, point, leave };
  }

  test("R237: a chart the arrow keys read is a focusable chart group that names its keys, not a still image", () => {
    const { svg } = chart();
    expect(svg.tabIndex).toBe(0);
    expect(svg.attributes).toEqual({
      role: "group",
      "aria-roledescription": "chart",
      "aria-keyshortcuts": "ArrowLeft ArrowRight Escape",
    });
  });

  test("R160: with script the reading line follows the pointer part by part from the row's own text, and the peak comes back on leaving", () => {
    const { parts, readout, point, leave } = chart(true);
    point(2);
    // The bucket's name, its figure and the figure before it are the row's own text; the "Peak" tag is hidden.
    expect(parts[".r-name"]?.textContent).toBe("Day 3");
    expect(parts[".r-cur .r-val"]?.textContent).toBe("3 visits");
    expect(parts[".r-prev .r-val"]?.textContent).toBe("vs 2");
    expect(parts[".r-tag"]?.hidden).toBe(true);
    // Another bucket rewrites the parts, and nothing is computed: the next row's text is shown as it is.
    point(7);
    expect(parts[".r-name"]?.textContent).toBe("Day 8");
    expect(parts[".r-cur .r-val"]?.textContent).toBe("8 visits");
    expect(parts[".r-prev .r-val"]?.textContent).toBe("vs 7");
    // Leaving puts the reading line back as served: the peak.
    leave();
    expect(readout.textContent).toBe("Peak: Day 10, 10 visits");
  });

  test("R160: the script writes the reading with textContent, never as markup", () => {
    expect(SCRIPT).not.toContain("innerHTML");
  });

  test("R105: the script marks the bucket read on each series and places its reading beside it", () => {
    const { marks, reading, readout, point, leave } = chart();
    const [first, second] = marks;
    // Pointing at the fifth bucket: each series shows a circle at the height the server wrote for that bucket.
    point(4);
    expect(first?.attributes).toMatchObject({ cx: "288", cy: "50", display: "inline" });
    expect(second?.attributes).toMatchObject({ cx: "288", cy: "5", display: "inline" });
    // The reading is the row's own text, shown, and its place is a class: after the bucket in the left half.
    expect(reading.textContent).toBe("Day 5: 5 visits");
    // R83: the same reading is written into the readout line, which goes back to the peak on leaving.
    expect(readout.textContent).toBe("Day 5: 5 visits");
    expect(reading.hidden).toBe(false);
    expect(reading.className).toBe("reading after-46");
    // A series with no figure at the bucket shows no circle.
    point(9);
    expect(first?.attributes).toMatchObject({ cx: "608", cy: "100", display: "inline" });
    expect(second?.attributes.display).toBe("none");
    // The first and the last bucket keep the reading inside the plot: the style sheet puts it after the first and before the last.
    expect(reading.className).toBe("reading before-94");
    point(0);
    expect(reading.className).toBe("reading after-6");
    // Every place the script names is a rule of the style sheet that keeps the reading inside the plot.
    const seen = new Set<string>();
    for (let bucket = 0; bucket < 10; bucket++) {
      point(bucket);
      seen.add(reading.className.replace("reading ", ""));
    }
    for (const place of seen) {
      // The box never starts left of the bucket in the left half, nor ends right of it in the right half.
      const edge = Number(place.split("-")[1]);
      for (let b = 0; b < 10; b++) {
        point(b);
        if (reading.className !== `reading ${place}`) continue;
        const here = ((b + 0.5) / 10) * 100;
        expect(place.startsWith("after-") ? edge >= here : edge <= here).toBe(true);
      }
    }
    // Leaving the chart hides the circles and the reading.
    leave();
    expect(reading.hidden).toBe(true);
    expect(readout.textContent).toBe("Peak: Day 10, 10 visits");
    expect(first?.attributes.display).toBe("none");
    expect(second?.attributes.display).toBe("none");
  });
});

describe("the back link of the one-page view", () => {
  const ORIGIN = "https://vigia.example.com";
  const goesBack = new Function(`${BACK_RULE}; return goesBack;`)() as (
    nav: unknown,
    origin: string,
  ) => boolean;
  const backSteps = new Function(`${BACK_RULE}; return backSteps;`)() as (
    nav: unknown,
    origin: string,
  ) => number;
  const nav = (index: number, urls: (string | null)[]) => ({
    currentEntry: { index },
    entries: () => urls.map((url) => ({ url })),
  });

  test("R332: with the Navigation API it goes back only when the entry before is a page of this site", () => {
    const here = `${ORIGIN}/site/example.com?page=%2Fa`;
    expect(goesBack(nav(1, [`${ORIGIN}/`, here]), ORIGIN)).toBe(true);
    expect(goesBack(nav(0, [here]), ORIGIN)).toBe(false);
    expect(goesBack(nav(1, ["https://other.example.org/", here]), ORIGIN)).toBe(false);
    expect(goesBack(nav(1, [null, here]), ORIGIN)).toBe(false);
    expect(goesBack(nav(1, ["not an address", here]), ORIGIN)).toBe(false);
  });

  test("R332: it goes back past the theme switches and range changes of the same view to the page it was opened from", () => {
    const view = (range: string) => `${ORIGIN}/site/example.com?range=${range}&page=%2Fa`;
    const list = `${ORIGIN}/site/example.com?range=90d&tab=pages`;
    const theme = [list, view("90d"), view("90d"), view("30d"), view("30d")];
    expect(backSteps(nav(4, theme), ORIGIN)).toBe(4);
    expect(goesBack(nav(4, theme), ORIGIN)).toBe(true);
    expect(backSteps(nav(1, theme), ORIGIN)).toBe(1);
    // Another page of the same site is a different view: it is where Back lands.
    const other = `${ORIGIN}/site/example.com?range=90d&page=%2Fb`;
    expect(backSteps(nav(3, [list, other, view("90d"), view("30d")]), ORIGIN)).toBe(2);
  });

  test("R332: it follows the link when every earlier entry of this site is the same view", () => {
    const view = (range: string) => `${ORIGIN}/site/example.com?range=${range}&page=%2Fa`;
    expect(backSteps(nav(2, [view("90d"), view("90d"), view("30d")]), ORIGIN)).toBe(0);
    expect(goesBack(nav(2, [view("90d"), view("90d"), view("30d")]), ORIGIN)).toBe(false);
    // A foreign entry before the same-view ones stops the walk.
    expect(
      backSteps(nav(2, ["https://other.example.org/", view("90d"), view("30d")]), ORIGIN),
    ).toBe(0);
  });

  test("R332: without the Navigation API the link is followed", () => {
    expect(goesBack(undefined, ORIGIN)).toBe(false);
    expect(goesBack(null, ORIGIN)).toBe(false);
  });

  test("R332: the script only goes back or follows the link, and a modified click follows it", () => {
    const listeners: Record<string, (event: unknown) => void> = {};
    const back = {
      href: `${ORIGIN}/site/example.com?tab=pages`,
      addEventListener: (name: string, listener: (event: unknown) => void) => {
        listeners[name] = listener;
      },
    };
    const document = {
      querySelectorAll: (selector: string) => (selector === "a.back" ? [back] : []),
      addEventListener: () => {},
    };
    let backs = 0;
    const history = { go: (steps: number) => (backs += steps === -1 ? 1 : 100) };
    const navigation = {
      currentEntry: { index: 1 },
      entries: () => [{ url: `${ORIGIN}/` }, { url: back.href }],
    };
    new Function("document", "history", "navigation", SCRIPT)(document, history, navigation);
    const click = (extra: Record<string, unknown> = {}) => {
      let prevented = false;
      listeners.click?.({ button: 0, preventDefault: () => (prevented = true), ...extra });
      return prevented;
    };
    expect(click()).toBe(true);
    expect(backs).toBe(1);
    for (const extra of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }]) {
      expect(click(extra)).toBe(false);
    }
    expect(backs).toBe(1);
    navigation.currentEntry.index = 0;
    expect(click()).toBe(false);
    expect(backs).toBe(1);
  });
});
