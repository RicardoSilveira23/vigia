// A fast check of the pages on a touch screen (R241): the seeded preview, served in-process, is
// driven in a headless Chromium that emulates a phone, with real touch events over the DevTools
// protocol. One line per behaviour; exits 1 when one is broken.
//
//   VIGIA_BROWSER=<path of the browser> bun run touch

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TOKEN_PAGE } from "../src/errors/catalogue";
import { startPreview } from "../src/preview";
import { DROPPED_PATH } from "../src/preview-seed";
import { BAND, BAND_DARK, DARK, LIGHT, TOKEN_NAMES, type TokenName } from "../src/reporting/tokens";
import { launch, type Page, pause } from "./browser";
import {
  type AnimationRecord,
  animationFailures,
  type BandSample,
  bandFailures,
  CARD_EXCEPTIONS,
  type ChartSample,
  type ChromeSample,
  type ClaimCount,
  type ClickCase,
  CONTRAST_EXCEPTIONS,
  chartFailures,
  chromeFailures,
  clickFailures,
  contrastFailures,
  type DatesSample,
  datesFailures,
  dragPoints,
  type EmptyCardSample,
  emptyCardFailures,
  type FilterSample,
  type FooterLineSample,
  failureText,
  filterFailures,
  filterNameFailures,
  followedFinger,
  type HoursGridSample,
  type HoursViewSample,
  hoursGridFailures,
  hoursViewFailures,
  type IncompleteNoteSample,
  incompleteNoteFailures,
  type LayoutRecord,
  layoutFailures,
  type MarkCentreSample,
  type MarkSample,
  markCentreFailures,
  markFailures,
  mismatchText,
  moreFailures,
  overviewFooterFailures,
  type PeakSeen,
  peakMarkFailures,
  type ReadingSample,
  type ReducedRecord,
  type Ring,
  type RuleInfo,
  readingFailures,
  reducedFailures,
  resultLine,
  ringFault,
  type StyleCheck,
  type StyleRecord,
  sameColour,
  styleFailures,
  styleMismatches,
  TARGET_EXCEPTIONS,
  type TargetSample,
  type TextSample,
  type ThemeSample,
  type TodaySample,
  type TransitionRecord,
  targetFailures,
  themeButtonFailures,
  todayFailures,
  transitionFailures,
  typeFailures,
  unguardedHoverRules,
  unmeasuredRoles,
  vacuousClaims,
} from "./touch-checks";
import {
  CLICKS,
  FOCUS,
  MOVING,
  PEAK_SEEN,
  RECORD_ANIMATIONS,
  SWEEP,
  TRANSITIONS,
} from "./touch-page";

const browser = process.env.VIGIA_BROWSER;
if (browser === undefined || browser === "") {
  console.error("touch: VIGIA_BROWSER is not set");
  process.exit(2);
}

const SITE = "example.com";
const PHONE = { width: 393, height: 852 };
const WIDE = { width: 1280, height: 900 };

type Scenario = {
  id: string;
  what: string;
  /** Null when the behaviour holds, else what was seen. */
  run: (page: Page, base: string) => Promise<string | null>;
};

/** Every style rule of the page, with the media conditions around it. */
const RULES = `(() => {
  const found = [];
  const walk = (rules, media) => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule) walk(rule.cssRules, [...media, rule.conditionText ?? rule.media.mediaText]);
      else if (rule instanceof CSSStyleRule) {
        found.push({ selector: rule.selectorText, media });
        walk(rule.cssRules, media);
      } else if (rule.cssRules) walk(rule.cssRules, media);
    }
  };
  for (const sheet of document.styleSheets) walk(sheet.cssRules, []);
  return found;
})()`;

/** The readings an element shows while a finger crosses another, drawn from 10 % to 90 % of it. */
async function readingsOnDrag(page: Page, drawing: string, readout: string): Promise<string[]> {
  const box = await page.box(drawing);
  const read = () =>
    page.evaluate<string>(`document.querySelector(${JSON.stringify(readout)})?.textContent ?? ""`);
  const readings = [await read()];
  await page.drag(dragPoints(box, 0.1, 0.9, 10), async () => {
    readings.push(await read());
  });
  return readings;
}

/** The selectors of a list row, as the style sheet names them; a column head is not a row. */
const ROW_SELECTOR = ":is(.site-row, .mover-row, .top-row, .page-row, .hl-row):not(.col-head)";

/**
 * Rows on the page ground, with no card (Collection status, frame H7): alike among themselves.
 * They join the rows above once the lists leave their cards.
 */
const GROUND_ROW_SELECTOR = ".st-rows > li:not(.st-fold), .st-rows summary";

/**
 * The computed style of the elements of every role on the page in view (R256), as records without
 * the page and window size: what each element is, which property, and what it shows.
 */
const COLLECT = `((exceptions, rowSelector, groundSelector) => {
  const out = [];
  const round = (value) => Math.round(value * 2) / 2 + "px";
  const name = (el) =>
    el.id ? el.tagName.toLowerCase() + "#" + el.id : el.tagName.toLowerCase() + [...el.classList].slice(0, 3).map((c) => "." + c).join("");
  const add = (role, property, value, el) => out.push({ role, property, value, item: name(el) });
  const left = (el) => !exceptions.some((selector) => el.matches(selector));
  const kebab = (property) => property.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
  const style = (role, el, properties) => {
    const computed = getComputedStyle(el);
    for (const property of properties) add(role, kebab(property), computed[property], el);
  };
  for (const card of document.querySelectorAll(".card")) {
    if (!left(card)) continue;
    style("cards", card, ["paddingTop", "paddingLeft", "paddingRight", "borderTopWidth", "borderTopLeftRadius"]);
    // A card a list ends has no bottom padding: the list runs to the edge (the look doc, Parts > Card).
    add("cards", card.classList.contains("rows-end") ? "padding-bottom of a card a list ends" : "padding-bottom", getComputedStyle(card).paddingBottom, card);
    const next = card.nextElementSibling;
    if (next && next.matches(".card")) {
      const [a, b] = [card.getBoundingClientRect(), next.getBoundingClientRect()];
      if (b.top >= a.bottom - 0.5) add("cards", "gap to the next card", round(b.top - a.bottom), card);
    }
  }
  for (const head of document.querySelectorAll(".card-head")) {
    const card = head.closest(".card");
    if (!card || !left(card)) continue;
    const title = head.querySelector("h2");
    // A title or an aside that wraps to a second line (a chart's reading, a long unit, on a phone) makes its head taller by its own text.
    const aside = head.querySelector(".aside");
    const wraps = title && aside && aside.getBoundingClientRect().top >= title.getBoundingClientRect().bottom - 0.5;
    const oneLine = title && title.getBoundingClientRect().height < parseFloat(getComputedStyle(title).lineHeight) * 1.5;
    if (oneLine && !wraps) add("card heads", "height", round(head.getBoundingClientRect().height), card);
    add("card heads", "min-height", getComputedStyle(head).minHeight, card);
    if (title) {
      style("card titles", title, ["fontSize", "fontWeight", "lineHeight"]);
      add("card titles", "offset from card top", round(title.getBoundingClientRect().top - card.getBoundingClientRect().top), card);
    }
    for (const unit of head.querySelectorAll(".unit")) style("units", unit, ["fontSize", "fontWeight", "color"]);
  }
  for (const head of document.querySelectorAll(".col-head")) {
    style("column heads", head, ["minHeight", "fontSize", "fontWeight", "textTransform", "letterSpacing", "color", "borderTopWidth"]);
  }
  for (const row of document.querySelectorAll(groundSelector)) {
    style("rows on the ground", row, ["minHeight", "paddingLeft", "paddingRight", "borderTopWidth"]);
  }
  for (const row of document.querySelectorAll(rowSelector)) {
    style("rows", row, ["minHeight", "paddingLeft", "paddingRight", "borderTopWidth"]);
    for (const figure of row.querySelectorAll(".c-visits, .c-views, .hl-num")) {
      style("row figures", figure, ["fontSize", "fontWeight", "textAlign"]);
    }
  }
  // The reading line of the Traffic chart and of the one-page chart is one part: the same pieces, swatches and type.
  for (const readout of document.querySelectorAll(".measure-card .chart-readout, .path-readout")) {
    style("chart readouts", readout, ["fontSize", "lineHeight", "columnGap", "display"]);
    const pieces = [...readout.children].map((part) => part.className + (part.querySelector(".r-sw, .swatch") ? " with a swatch" : "")).join(", ");
    add("chart readouts", "pieces", pieces, readout);
    for (const el of readout.querySelectorAll(".r-name")) style("readout days", el, ["fontSize", "fontWeight", "color"]);
    for (const el of readout.querySelectorAll(".r-cur .r-val")) style("readout figures", el, ["fontSize", "fontWeight", "color"]);
    for (const el of readout.querySelectorAll(".r-prev")) style("readout earlier figures", el, ["fontSize", "fontWeight", "color"]);
    for (const el of readout.querySelectorAll(".r-cur > .r-sw, .r-cur > .swatch")) style("readout swatches", el, ["display", "width", "height"]);
    for (const el of readout.querySelectorAll(".r-prev > .r-sw")) {
      const box = getComputedStyle(el);
      add("readout earlier figures", "swatch", box.display + " " + box.width + " x " + box.height, el);
    }
  }
  // A count bar is one colour on both charts (the bar read and an unfinished bar aside).
  const bar = document.querySelector(".bars rect.bar:not(.on, .partial, .estimate)");
  if (bar) style("chart bars", bar, ["fill"]);
  const pvBar = document.querySelector(".day-bars .slot:not(.on) .pv-bar");
  if (pvBar) style("chart bars", pvBar, ["fill"]);
  return { styles: out };
})(${JSON.stringify(CARD_EXCEPTIONS.map((x) => x.selector))}, ${JSON.stringify(ROW_SELECTOR)}, ${JSON.stringify(GROUND_ROW_SELECTOR)})`;

/** Every page whose elements of one role must look alike, at the phone size and at a desktop one. */
async function likeness(page: Page, base: string): Promise<string | null> {
  const records: StyleRecord[] = [];
  const sizes = [
    { viewport: "phone", size: PHONE, mobile: true, scale: 3 },
    { viewport: "desktop", size: WIDE, mobile: false, scale: 1 },
  ];
  try {
    for (const { viewport, size, mobile, scale } of sizes) {
      await page.send("Emulation.setDeviceMetricsOverride", {
        ...size,
        deviceScaleFactor: scale,
        mobile,
      });
      await page.navigate(`${base}site/${SITE}?tab=pages`);
      const href = await page.evaluate<string | null>(
        `document.querySelector("a.page-row")?.getAttribute("href") ?? null`,
      );
      if (href === null) return "the pages tab has no link to a page";
      const addresses = [
        "",
        `site/${SITE}`,
        `site/${SITE}?tab=pages`,
        `site/${SITE}?tab=health`,
        "status",
      ].map((path) => new URL(path, base).href);
      for (const address of [...addresses, new URL(href, base).href]) {
        await page.navigate(address);
        const seen = await page.evaluate<{
          styles: Omit<StyleRecord, "viewport" | "page">[];
        }>(COLLECT);
        const at = new URL(address);
        const where = { viewport, page: `${at.pathname}${at.search}` };
        for (const record of seen.styles) records.push({ ...record, ...where });
      }
    }
  } finally {
    await page.send("Emulation.setDeviceMetricsOverride", {
      ...PHONE,
      deviceScaleFactor: 3,
      mobile: true,
    });
  }
  const stale = unmeasuredRoles(
    records,
    sizes.map((s) => s.viewport),
  );
  if (stale.length > 0) return `nothing to compare for ${stale.join(", ")}`;
  const found = styleMismatches(records);
  return found.length === 0 ? null : mismatchText(found);
}

/** The instant the seed and the server clock stand at. */
const SEED_NOW = new Date("2026-06-15T15:00:00Z");
const NARROW = { width: 375, height: 812 };
const SMALL = { width: 320, height: 640 };

/** The window of a size: the phone with touch (the run's own), or a desktop with a mouse. */
/** The widths of the chrome's checks: each side of 700 and 1024 px, a phone and a desktop (R365, R366). */
const CHROME_WIDTHS = [375, 700, 1023, 1024, 1280] as const;

/** A window `width` px wide that takes touch; below 700 px it is a phone. */
async function useWidth(page: Page, width: number): Promise<void> {
  await page.send("Emulation.setDeviceMetricsOverride", {
    width,
    height: 900,
    deviceScaleFactor: width < 700 ? 3 : 1,
    mobile: width < 700,
  });
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
}

async function useWindow(
  page: Page,
  kind: "phone" | "narrow" | "small" | "desktop",
  touch = kind !== "desktop",
): Promise<void> {
  const size =
    kind === "phone" ? PHONE : kind === "narrow" ? NARROW : kind === "small" ? SMALL : WIDE;
  await page.send("Emulation.setDeviceMetricsOverride", {
    ...size,
    deviceScaleFactor: kind === "desktop" ? 1 : 3,
    mobile: kind !== "desktop",
  });
  await page.send("Emulation.setTouchEmulationEnabled", {
    enabled: touch,
    maxTouchPoints: 5,
  });
}

/** The colour scheme and the motion preference the page is drawn with. */
async function useMedia(
  page: Page,
  scheme: "light" | "dark",
  motion: "reduce" | "no-preference" = "reduce",
): Promise<void> {
  await page.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: scheme },
      { name: "prefers-reduced-motion", value: motion },
    ],
  });
}

type Swept = {
  texts: TextSample[];
  targets: TargetSample[];
  layout: LayoutRecord[];
  styles: StyleCheck[];
  charts: ChartSample[];
  claims: ClaimCount[];
};
type Raw = {
  texts: Omit<TextSample, "where">[];
  targets: Omit<TargetSample, "where" | "window">[];
  layout: Record<string, unknown>[];
  styles: Record<string, unknown>[];
  charts: Omit<ChartSample, "where">[];
  claims: ClaimCount[];
};

/** The seven views the sweep reads: the overview, the three tabs of a site, the status page, a page of the site and one with days outside the stored list. */
async function views(page: Page, base: string): Promise<string[]> {
  await page.navigate(`${base}site/${SITE}?tab=pages`);
  const href = await page.evaluate<string | null>(
    `document.querySelector("a.page-row")?.getAttribute("href") ?? null`,
  );
  if (href === null) throw new Error("the pages tab has no link to a page");
  return [
    "",
    `site/${SITE}`,
    `site/${SITE}?tab=pages`,
    `site/${SITE}?tab=health`,
    `site/${SITE}?grain=hour`,
    "status",
    "site/nope.example.com",
  ]
    .map((path) => new URL(path, base).href)
    .concat(new URL(href, base).href)
    .concat(new URL(`site/${SITE}?${new URLSearchParams({ page: DROPPED_PATH })}`, base).href);
}

let sweeping: Promise<Swept> | undefined;

/**
 * Every view at 375 and at 1280 px, light and dark: the texts with their colours, and (in light)
 * the targets, layout and styles, then the layout again with every figure at 9,999,999. Read once
 * and shared by the lines that judge it.
 */
function sweep(page: Page, base: string): Promise<Swept> {
  sweeping ??= (async () => {
    const found: Swept = { texts: [], targets: [], layout: [], styles: [], charts: [], claims: [] };
    const cfg = {
      rowSelector: `${ROW_SELECTOR}, ${GROUND_ROW_SELECTOR}`,
      textExceptions: CONTRAST_EXCEPTIONS.map((x) => x.selector),
      targetExceptions: TARGET_EXCEPTIONS.map((x) => x.selector),
    };
    const read = (extra: object) =>
      page.evaluate<Raw>(`${SWEEP}(${JSON.stringify({ ...cfg, narrow, ...extra })})`, 15_000);
    let narrow = false;
    try {
      const addresses = await views(page, base);
      for (const kind of ["narrow", "desktop"] as const) {
        await useWindow(page, kind);
        const window = kind === "narrow" ? NARROW.width : WIDE.width;
        narrow = window < 700;
        for (const address of addresses) {
          const at = new URL(address);
          const place = `${kind === "narrow" ? "375" : "1280"} ${at.pathname}${at.search}`;
          const geometry = { where: place, narrow: window < 700 };
          await useMedia(page, "light");
          await page.navigate(address);
          const light = await read({ texts: true, geometry: true });
          for (const t of light.texts) found.texts.push({ ...t, where: `light ${place}` });
          for (const t of light.targets) found.targets.push({ ...t, where: place, window });
          found.layout.push(
            ...(light.layout.map((r) => ({ ...r, ...geometry })) as LayoutRecord[]),
          );
          found.styles.push(...(light.styles.map((r) => ({ ...r, ...geometry })) as StyleCheck[]));
          found.charts.push(...light.charts.map((c) => ({ ...c, where: place })));
          found.claims.push(...light.claims);
          await useMedia(page, "dark");
          const dark = await read({ texts: true, geometry: false });
          for (const t of dark.texts) found.texts.push({ ...t, where: `dark ${place}` });
          await useMedia(page, "light");
          const stress = await read({ texts: false, geometry: true, stress: true });
          const stressed = { ...geometry, where: `${place} at 9,999,999` };
          found.layout.push(
            ...(stress.layout.map((r) => ({ ...r, ...stressed })) as LayoutRecord[]),
          );
        }
      }
    } finally {
      await useMedia(page, "light");
      await useWindow(page, "phone");
    }
    return found;
  })();
  return sweeping;
}

/** A line over the sweep: the failures it finds, and a failure when there was nothing to read. */
function over(
  least: number,
  count: (found: Swept) => number,
  failures: (found: Swept) => string[],
): Scenario["run"] {
  return async (page, base) => {
    const found = await sweep(page, base);
    if (count(found) < least)
      return `only ${count(found)} readings, the selectors may have gone stale`;
    return failureText(failures(found));
  };
}

/** The ring of the element in focus, or why there is none. */
async function focused(page: Page): Promise<{
  item: string;
  href: string | null;
  visible: boolean;
  ring: Ring;
} | null> {
  return page.evaluate(FOCUS);
}

/** Whether an element is drawn: shown, with some height. A code string, so it names no page text. */
const SHOWN = `((el) => Boolean(el) && el.checkVisibility() && el.getBoundingClientRect().height > 0)`;

/** What the page tokens draw for a colour. */
const TOKEN = (token: string) => `(() => {
  const probe = document.createElement("div");
  probe.style.color = "var(--${token})";
  document.body.append(probe);
  const colour = getComputedStyle(probe).color;
  probe.remove();
  return colour;
})()`;

/** The reading of a chart after a tap at a fraction of its width, with the plot it sits in. */
async function readingAfterTap(page: Page, where: string, at: number): Promise<ReadingSample> {
  const box = await page.box(".plot > svg");
  await page.tap(box.x + box.width * at, box.y + box.height / 2);
  const seen = await page.evaluate<Omit<ReadingSample, "where">>(`(() => {
    const reading = document.querySelector(".plot .reading");
    const rect = (r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    const shown = reading && !reading.hidden && reading.getBoundingClientRect().width > 0;
    return {
      text: document.querySelector(".chart-readout").textContent,
      reading: shown ? rect(reading.getBoundingClientRect()) : null,
      plot: rect(document.querySelector(".plot").getBoundingClientRect()),
    };
  })()`);
  return { ...seen, where: `${where} at ${Math.round(at * 100)} % of the chart` };
}

/** R308: the reader's pick, set the way the control sets it (a link to `/chart`), so the pages after it draw that type. */
async function pickChart(page: Page, base: string, type: "bars" | "line"): Promise<void> {
  await page.navigate(`${base}chart?to=${type}&back=%2F`);
}

const scenarios: Scenario[] = [
  {
    id: "R238",
    what: "no :hover rule applies on a touch screen, and a tapped row does not stay lit",
    async run(page, base) {
      await page.navigate(base);
      const hover = await page.evaluate<boolean>(`matchMedia("(hover: hover)").matches`);
      if (hover) return "the emulated phone reports (hover: hover)";
      const rules = await page.evaluate<RuleInfo[]>(RULES);
      const loose = unguardedHoverRules(rules);
      if (loose.length > 0) {
        return `${loose.length} :hover rules outside @media (hover: hover), first ${loose[0]}`;
      }
      await page.waitFor(`document.querySelector("a.site-row")`, "a site row");
      await page.tapOn("a.site-row");
      await page.waitFor(`location.pathname !== "/"`, "the tap to open the site");
      await page.evaluate(`history.back()`);
      await page.waitFor(`location.pathname === "/"`, "going back to the overview");
      await page.waitFor(`document.querySelector("a.site-row")`, "a site row after going back");
      const seen = await page.evaluate<{ row: string; hover: string }>(`(() => {
        const probe = document.createElement("div");
        probe.style.background = "var(--hover)";
        document.body.append(probe);
        const hover = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return { row: getComputedStyle(document.querySelector("a.site-row")).backgroundColor, hover };
      })()`);
      return seen.row === seen.hover ? `the row is still ${seen.hover}, the hover colour` : null;
    },
  },
  {
    id: "R237",
    what: "the bars of a path follow a finger sliding across them",
    async run(page, base) {
      await page.navigate(`${base}site/${SITE}?tab=pages`);
      const href = await page.evaluate<string | null>(
        `document.querySelector("a.page-row")?.getAttribute("href") ?? null`,
      );
      if (href === null) return "the pages tab has no link to a page";
      await page.navigate(new URL(href, base).href);
      await page.waitFor(`document.querySelector("svg.day-bars")`, "the path's bars");
      const readings = await readingsOnDrag(page, "svg.day-bars", ".path-readout");
      if (!followedFinger(readings)) {
        return `${new Set(readings).size} different readings over ${readings.length}, first "${readings[0]}", last "${readings[readings.length - 1]}"`;
      }
      const action = await page.evaluate<string>(
        `getComputedStyle(document.querySelector("svg.day-bars")).touchAction`,
      );
      if (!action.includes("pan-y"))
        return `the bars have touch-action ${action}: a slide would scroll the page`;
      // The keys: Escape puts the served reading back, the arrows move off it.
      const read = () =>
        page.evaluate<string>(`document.querySelector(".path-readout").textContent`);
      await page.evaluate(`document.querySelector("svg.day-bars").focus()`);
      await page.press("Escape", 27);
      const served = await read();
      if (served !== readings[0]) return `Escape leaves "${served}", not the served reading`;
      await page.press("ArrowLeft", 37);
      const left = await read();
      await page.press("ArrowRight", 39);
      await page.press("ArrowRight", 39);
      const right = await read();
      return left !== served || right !== served ? null : "the arrow keys do not move the reading";
    },
  },
  {
    id: "R237",
    what: "a tap or a click on a chart leaves no focus frame; Tab to it shows the accent ring (2 px solid)",
    async run(page, base) {
      const failures: string[] = [];
      try {
        await page.navigate(`${base}site/${SITE}?tab=pages`);
        const href = await page.evaluate<string | null>(
          `document.querySelector("a.page-row")?.getAttribute("href") ?? null`,
        );
        if (href === null) return "the pages tab has no link to a page";
        // The selectors and the code that finds them are constants, kept apart from the address read from the page.
        const FIND = {
          main: {
            selector: ".plot > svg.measure-chart",
            code: `document.querySelector(".plot > svg.measure-chart")`,
          },
          path: { selector: "svg.day-bars", code: `document.querySelector("svg.day-bars")` },
        } as const;
        const charts = [
          { name: "the main chart", url: `${base}site/${SITE}`, key: "main" },
          { name: "the path's bars", url: new URL(href, base).href, key: "path" },
        ] as const;
        for (const kind of ["narrow", "desktop"] as const) {
          await useWindow(page, kind);
          const accent = await page.evaluate<string>(TOKEN("accent"));
          for (const chart of charts) {
            const size = kind === "narrow" ? "375" : "1280";
            const pointer = kind === "narrow" ? "a tap" : "a click";
            const where = `${chart.name} at ${size}`;
            const { selector, code: find } = FIND[chart.key];
            await page.navigate(chart.url);
            await page.waitFor(find, where);
            const box = await page.box(selector);
            const x = box.x + box.width / 2;
            const y = box.y + box.height / 2;
            if (kind === "narrow") await page.tap(x, y);
            else await page.click(x, y);
            const style = await page.evaluate<string>(`getComputedStyle(${find}).outlineStyle`);
            if (style !== "none")
              failures.push(`${where}: outline-style is ${style} after ${pointer}`);
            // A fresh load, then Tab until the chart has focus.
            await page.navigate(chart.url);
            await page.waitFor(find, where);
            let reached = false;
            for (let i = 0; i < 60 && !reached; i++) {
              await page.press("Tab", 9);
              reached = await page.evaluate<boolean>(`document.activeElement === ${find}`);
            }
            if (!reached) {
              failures.push(`${where}: Tab never reached the chart`);
              continue;
            }
            const ring = await page.evaluate<Ring>(
              `(() => { const s = getComputedStyle(${find}); return { style: s.outlineStyle, width: parseFloat(s.outlineWidth), colour: s.outlineColor }; })()`,
            );
            const fault = ringFault(ring, accent);
            if (fault !== null) failures.push(`${where} after Tab: ${fault}`);
          }
        }
      } finally {
        await useWindow(page, "phone");
      }
      return failureText(failures);
    },
  },
  {
    id: "R237",
    what: "the main chart follows a finger sliding across it (the reference)",
    async run(page, base) {
      await page.navigate(`${base}site/${SITE}`);
      await page.waitFor(`document.querySelector(".plot > svg")`, "the main chart");
      const readings = await readingsOnDrag(page, ".plot > svg", ".chart-readout");
      return followedFinger(readings)
        ? null
        : `${new Set(readings).size} different readings over ${readings.length}, first "${readings[0]}", last "${readings[readings.length - 1]}"`;
    },
  },
  {
    id: "R237",
    what: "the first Tab shows the skip link, and Enter on it moves the focus to the main content",
    async run(page, base) {
      await page.navigate(`${base}site/${SITE}?tab=health`);
      await page.waitFor(`document.querySelector("a.skip")`, "the skip link");
      const hidden = await page.evaluate<number>(
        `document.querySelector("a.skip").getBoundingClientRect().bottom`,
      );
      if (hidden > 0) return `the skip link shows before it has focus (bottom at ${hidden} px)`;
      await page.press("Tab", 9);
      const seen = await page.evaluate<{ skip: boolean; top: number; ring: string }>(`(() => {
        const el = document.activeElement;
        const box = el.getBoundingClientRect();
        return { skip: el.matches("a.skip"), top: box.top, ring: getComputedStyle(el).outlineStyle };
      })()`);
      if (!seen.skip) return "the first Tab does not land on the skip link";
      if (seen.top < 0) return `the focused skip link is above the page (top at ${seen.top} px)`;
      if (seen.ring === "none") return "the focused skip link shows no ring";
      await page.press("Enter", 13, "\r");
      await page.waitFor(
        `document.activeElement === document.querySelector("main")`,
        "the focus on main",
      );
      // The focus must stay there: a late jump to the address could still hand it to the body.
      const kept = await page.evaluate<string>(
        `new Promise((done) => setTimeout(() => done(document.activeElement.tagName), 400))`,
      );
      return kept === "MAIN" ? null : `the focus left main for ${kept.toLowerCase()}`;
    },
  },
  {
    id: "R237",
    what: "a pointer moving within the bucket already read leaves the live readout as it is",
    async run(page, base) {
      const failures: string[] = [];
      // The same point twice is a move within one bucket; a point far off is another bucket.
      // The readout is the one of the chart's own card.
      const writes = (svg: string, card: string, readout: string) => `(() => {
        const svg = document.querySelector(${JSON.stringify(svg)});
        const readout = svg.closest(${JSON.stringify(card)}).querySelector(${JSON.stringify(readout)});
        const box = svg.getBoundingClientRect();
        const y = box.top + box.height / 2;
        const move = (x) => svg.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: x, clientY: y, pointerType: "mouse" }));
        const watch = new MutationObserver(() => {});
        move(box.left + box.width * 0.45);
        watch.observe(readout, { subtree: true, childList: true, characterData: true, attributes: true });
        move(box.left + box.width * 0.45);
        const same = watch.takeRecords().length;
        move(box.left + box.width * 0.95);
        const other = watch.takeRecords().length;
        watch.disconnect();
        return { same, other };
      })()`;
      await page.navigate(`${base}site/${SITE}`);
      await page.waitFor(`document.querySelector("svg[data-plot-left]")`, "the main chart");
      const main = await page.evaluate<{ same: number; other: number }>(
        writes("svg[data-plot-left]", ".chart-card", ".chart-readout"),
      );
      if (main.same > 0)
        failures.push(`main chart: ${main.same} changes to the readout within one bucket`);
      if (main.other === 0) failures.push("main chart: another bucket did not change the readout");
      await page.navigate(`${base}site/${SITE}?page=%2F`);
      await page.waitFor(`document.querySelector("svg.day-bars .hit")`, "the one-page chart");
      const bars = await page.evaluate<{ same: number; other: number }>(
        writes("svg.day-bars", "[data-bars]", ".path-readout"),
      );
      if (bars.same > 0)
        failures.push(`one-page chart: ${bars.same} changes to the readout within one bucket`);
      if (bars.other === 0)
        failures.push("one-page chart: another bucket did not change the readout");
      return failureText(failures);
    },
  },
  {
    id: "R239",
    what: "a tap on a link that survives the page swap leaves no focus ring and no focus on the link",
    async run(page, base) {
      // A link whose address is still a link on the page it lands on (the tabs carry the range and
      // its end), so a script that moves focus to "the same link" would find it.
      const link = "nav.in-row a.step.earlier";
      await page.navigate(`${base}site/${SITE}`);
      await page.waitFor(
        `document.querySelector(${JSON.stringify(link)})`,
        "the earlier period link",
      );
      // A tap gives a link focus in some browsers (Safari, Firefox); this one does not, so it is given.
      await page.evaluate(`document.querySelector(${JSON.stringify(link)}).focus()`);
      await page.tapOn(link);
      await page.waitFor(`location.search.includes("end=")`, "the period to change");
      await page.waitFor(
        `document.documentElement.classList.contains("swapped")`,
        "the page to be swapped in place",
      );
      await pause(300);
      const seen = await page.evaluate<{ active: string; link: boolean; ring: string }>(`(() => {
        const el = document.activeElement;
        const shown = Boolean(el && el !== document.body && el.matches(":focus-visible"));
        return {
          active: el ? el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") : "none",
          link: Boolean(el && el.closest("a[href]")),
          ring: shown ? getComputedStyle(el).outlineStyle : "none",
        };
      })()`);
      if (seen.link) return `focus is on a link (${seen.active}) after the tap`;
      if (seen.ring !== "none")
        return `${seen.active} shows a focus ring (outline ${seen.ring}) after the tap`;
      return null;
    },
  },
  {
    id: "R366",
    what: "the share menu opens on a tap, closes on a tap outside it and on Escape, which gives the focus back to its button, at 375, 700, 1023, 1024 and 1280 px",
    async run(page, base) {
      const found: string[] = [];
      const summary = "details.share-menu > summary";
      const open = `document.querySelector("details.share-menu").open`;
      try {
        for (const width of CHROME_WIDTHS) {
          await useWidth(page, width);
          await page.navigate(`${base}site/${SITE}`);
          await page.waitFor(`document.querySelector(${JSON.stringify(summary)})`, "the menu");
          await page.tapOn(summary);
          await page.waitFor(open, "the menu to open");
          await page.tapOn("main p.dates");
          await pause(150);
          if (await page.evaluate<boolean>(open))
            found.push(`${width} px: the menu is still open after a tap outside it`);
          await page.tapOn(summary);
          await page.waitFor(open, "the menu to open again");
          await page.press("Escape", 27);
          await pause(100);
          const after = await page.evaluate<{ open: boolean; onSummary: boolean }>(`({
            open: ${open},
            onSummary: document.activeElement === document.querySelector(${JSON.stringify(summary)}),
          })`);
          if (after.open) found.push(`${width} px: the menu is still open after Escape`);
          else if (!after.onSummary)
            found.push(`${width} px: the focus does not return to the menu's button after Escape`);
        }
        return failureText(found);
      } finally {
        await useWindow(page, "phone");
      }
    },
  },
  {
    id: "R365",
    what: "on a site page each control is shown once, where the frame has it: the range in the header from 1024 px and in a row under the band below, the tabs from 700 px, the bottom bar below 700 px on the window's bottom edge, every target at least 44 px below 700 px; at 375, 700, 1023, 1024 and 1280 px",
    async run(page, base) {
      const found: string[] = [];
      try {
        for (const width of CHROME_WIDTHS) {
          await useWidth(page, width);
          for (const address of [`${base}site/${SITE}`, `${base}site/${SITE}?tab=health`]) {
            await page.navigate(address);
            const sample = await page.evaluate<ChromeSample>(`(() => {
              const shown = (el) => el.checkVisibility() && el.getBoundingClientRect().height > 0;
              const kinds = [["brand", "a.brand"], ["switcher", "form.switcher"], ["range", 'nav[aria-label="Range"]'], ["tabs", 'nav[aria-label="Tabs"]'], ["share", "details.share-menu"], ["theme", "a.theme"], ["tabbar", "nav.tabbar"]];
              const controls = [];
              for (const [name, sel] of kinds)
                for (const el of document.querySelectorAll(sel))
                  if (shown(el)) controls.push({ name, where: el.closest("header") ? "header" : "below" });
              const targets = [...document.querySelectorAll("header a[href], header summary, header select, nav.in-row a[href], nav.tabbar a")]
                .filter(shown)
                .map((el) => ({ item: el.tagName.toLowerCase() + " '" + el.textContent.trim().slice(0, 16) + "'", height: Math.round(el.getBoundingClientRect().height) }));
              const head = document.querySelector("body > header").getBoundingClientRect();
              const row = document.querySelector("nav.in-row");
              const bar = document.querySelector("nav.tabbar");
              return {
                width: innerWidth,
                controls,
                targets,
                rowGap: row && shown(row) ? Math.round(row.getBoundingClientRect().top - head.bottom) : null,
                barOffset: bar && shown(bar) ? Math.round(bar.getBoundingClientRect().bottom - innerHeight) : null,
              };
            })()`);
            found.push(...chromeFailures(`${width} px ${address.slice(base.length)}`, sample));
          }
        }
        return failureText(found);
      } finally {
        await useWindow(page, "phone");
      }
    },
  },
  {
    id: "R257",
    what: "the dates of the range and of the range it is set against are shown at 375 px and wrap inside the window",
    async run(page, base) {
      await useWindow(page, "narrow");
      try {
        await page.navigate(`${base}site/${SITE}`);
        const sample = await page.evaluate<DatesSample>(`(() => {
          const el = document.querySelector("main p.dates");
          const box = el.getBoundingClientRect();
          return {
            shown: getComputedStyle(el).display !== "none" && box.height > 0,
            text: el.innerText,
            width: Math.round(box.width),
            scrollWidth: el.scrollWidth,
            window: innerWidth,
          };
        })()`);
        return failureText(datesFailures("375 px", sample));
      } finally {
        await useWindow(page, "phone");
      }
    },
  },
  {
    id: "R259",
    what: "the incomplete note reads N of M hours and links to Collection status",
    async run(page, base) {
      await page.navigate(base);
      const sample = await page.evaluate<IncompleteNoteSample>(`(() => {
        const el = document.querySelector("p.incomplete-note");
        if (el === null || getComputedStyle(el).display === "none") return null;
        const a = el.querySelector("a");
        return {
          text: el.innerText.trim(),
          link: a === null ? null : { href: a.getAttribute("href"), text: a.innerText.trim() },
        };
      })()`);
      return failureText(incompleteNoteFailures("the overview", sample));
    },
  },
  {
    id: "R260",
    what: "at 320 px, on the 12 months view, no incomplete mark sits on a line of its own",
    async run(page, base) {
      await useWindow(page, "small");
      try {
        const found: string[] = [];
        for (const path of [`site/${SITE}?range=12m`, `?range=12m`]) {
          await page.navigate(`${base}${path}`);
          const samples = await page.evaluate<MarkSample[]>(`(() => {
            const out = [];
            for (const mark of document.querySelectorAll(".mark-incomplete")) {
              if (mark.closest(".incomplete-note")) continue;
              const box = mark.getBoundingClientRect();
              if (box.width === 0 || box.height === 0) continue;
              let last = null;
              for (let scope = mark.parentElement, depth = 0; scope && last === null && depth < 3; scope = scope.parentElement, depth++) {
                const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
                for (let n = walker.nextNode(); n; n = walker.nextNode()) {
                  if (mark.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING || mark.contains(n)) break;
                  if (n.textContent.trim() === "" || n.parentElement.closest(".visually-hidden")) continue;
                  last = n;
                }
              }
              if (last === null) continue;
              const range = document.createRange();
              range.selectNodeContents(last);
              const rects = [...range.getClientRects()].filter((r) => r.width > 0);
              const line = rects[rects.length - 1];
              if (line === undefined) continue;
              out.push({ figure: last.textContent.trim().slice(-24), markTop: box.top, markBottom: box.bottom, figureTop: line.top, figureBottom: line.bottom });
            }
            return out;
          })()`);
          found.push(...markFailures(`320 px ${path}`, samples));
        }
        return failureText(found);
      } finally {
        await useWindow(page, "phone");
      }
    },
  },
  {
    id: "R41",
    what: "each incomplete mark is centred on the cap height of the text before it, within 1 px, at 375 and 1280 px (overview, a site page, 12 months)",
    async run(page, base) {
      const found: string[] = [];
      try {
        for (const kind of ["narrow", "desktop"] as const) {
          await useWindow(page, kind);
          for (const path of ["", "site/tool.example.com", "site/tool.example.com?range=12m"]) {
            await page.navigate(`${base}${path}`);
            const samples = await page.evaluate<MarkCentreSample[]>(`(() => {
              const ctx = document.createElement("canvas").getContext("2d");
              const out = [];
              for (const mark of document.querySelectorAll(".mark-incomplete")) {
                const icon = mark.querySelector("svg");
                const box = icon && icon.getBoundingClientRect();
                if (!box || box.width === 0) continue;
                let last = null;
                const walker = document.createTreeWalker(mark.parentElement, NodeFilter.SHOW_TEXT);
                for (let n = walker.nextNode(); n; n = walker.nextNode()) {
                  if (mark.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING || mark.contains(n)) break;
                  if (n.textContent.trim() === "" || n.parentElement.closest(".visually-hidden")) continue;
                  last = n;
                }
                if (last === null) continue;
                const s = getComputedStyle(last.parentElement);
                ctx.font = s.fontWeight + " " + s.fontSize + " " + s.fontFamily;
                const m = ctx.measureText("0123456789");
                const range = document.createRange();
                range.selectNodeContents(last);
                const rects = [...range.getClientRects()].filter((r) => r.width > 0);
                const line = rects[rects.length - 1];
                if (line === undefined) continue;
                const baseline = line.bottom - (line.height - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 - m.fontBoundingBoxDescent;
                const capMiddle = baseline - m.actualBoundingBoxAscent / 2;
                out.push({ figure: last.textContent.trim().slice(-24), offset: box.top + box.height / 2 - capMiddle });
              }
              return out;
            })()`);
            found.push(
              ...markCentreFailures(`${kind === "narrow" ? 375 : 1280} px /${path}`, samples),
            );
          }
        }
      } finally {
        await useWindow(page, "phone");
      }
      return failureText(found);
    },
  },
  {
    id: "R261",
    what: "each empty card says one sentence, and links to Collection status where collection is the cause",
    async run(page, base) {
      await page.navigate(`${base}site/new.example.com`);
      const cards = await page.evaluate<
        EmptyCardSample[]
      >(`[...document.querySelectorAll(".card")].filter((c) => c.children.length === 2 && c.querySelector(":scope > p.note") !== null).map((c) => {
        const note = c.querySelector(":scope > p.note");
        return {
          title: c.querySelector("h2").innerText.trim(),
          text: note.innerText.trim(),
          links: [...note.querySelectorAll("a")].map((a) => ({ href: a.getAttribute("href"), text: a.innerText.trim() })),
        };
      })`);
      return failureText(emptyCardFailures("new.example.com", cards));
    },
  },
  {
    id: "R272",
    what: 'the buckets before the first stored hour are one band with one label "No data before" and a date, and no box per bucket, at 375 and 1280 px',
    async run(page, base) {
      const found: string[] = [];
      try {
        for (const kind of ["narrow", "desktop"] as const) {
          await useWindow(page, kind);
          for (const path of [`site/new.example.com`, `site/${SITE}?range=12m`]) {
            await page.navigate(`${base}${path}`);
            const sample = await page.evaluate<BandSample>(`(() => {
              const svg = document.querySelector("svg.measure-chart");
              const band = svg.querySelector("rect.band");
              const edge = band === null ? 0 : Number(band.getAttribute("x")) + Number(band.getAttribute("width"));
              return {
                bands: svg.querySelectorAll("rect.band").length,
                boxesInBand: [...svg.querySelectorAll("rect.gap")].filter((r) => Number(r.getAttribute("x")) < edge).length,
                labels: [...document.querySelectorAll(".measure-card .band-label")].map((el) => {
                  const box = el.getBoundingClientRect();
                  const band = el.closest(".band-box").getBoundingClientRect();
                  return { text: el.innerText.trim(), shown: box.width > 0, width: Math.round(box.width), room: Math.round(band.width), inside: box.left >= band.left - 0.5 && box.right <= band.right + 0.5 && box.top >= band.top - 0.5 && box.bottom <= band.bottom + 0.5 };
                }),
              };
            })()`);
            found.push(...bandFailures(`${kind === "narrow" ? 375 : 1280} px ${path}`, sample));
          }
        }
      } finally {
        await useWindow(page, "phone");
      }
      return failureText(found);
    },
  },
  {
    id: "R266",
    what: "at 375 px the Today so far card keeps its label, figure and change on one line with the usual figure under the label, and the overview footer keeps its sentence and Collection status link on one line (frame M1)",
    async run(page, base) {
      try {
        await useWindow(page, "narrow");
        await page.navigate(base);
        const sample = await page.evaluate<{
          today: TodaySample;
          footer: FooterLineSample;
        }>(`(() => {
          const edges = (el) => {
            if (el === null) return null;
            const r = el.getBoundingClientRect();
            return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left) };
          };
          const card = document.getElementById("today");
          const pick = (selector) => (card === null ? null : edges(card.querySelector(selector)));
          return {
            today: { label: pick(".t-label"), figure: pick(".t-figure"), change: pick(".t-change"), usual: pick(".t-prev") },
            footer: (() => {
              const foot = document.querySelector("body > footer");
              const p = foot?.querySelector("p") ?? null;
              const a = foot?.querySelector(":scope > a") ?? null;
              const style = foot === null ? null : getComputedStyle(foot);
              const width = (el) => (el === null ? 0 : el.getBoundingClientRect().width);
              return {
                sentence: edges(p),
                link: edges(a),
                needed: Math.ceil(width(p) + width(a) + (style === null ? 0 : parseFloat(style.columnGap) || 0)),
                room: style === null ? 0 : Math.floor(foot.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)),
              };
            })(),
          };
        })()`);
        return failureText([
          ...todayFailures("375 px", sample.today),
          ...overviewFooterFailures("375 px", sample.footer),
        ]);
      } finally {
        await useWindow(page, "phone");
      }
    },
  },
  {
    id: "R273",
    what: "at 24 hours no card counted per whole day is shown, one sentence links to the last 7 days, and the time axis shows three hour labels, at 375 and 1280 px",
    async run(page, base) {
      const found: string[] = [];
      try {
        for (const kind of ["narrow", "desktop"] as const) {
          await useWindow(page, kind);
          await page.navigate(`${base}site/${SITE}?range=24h`);
          const sample = await page.evaluate<HoursViewSample>(`(() => {
            const note = document.querySelector("#whole-days p.note");
            return {
              listCards: ["top-pages", "referrers", "countries", "devices-browsers", "hours"].filter((id) => document.getElementById(id) !== null),
              emptyCards: [...document.querySelectorAll(".card")].filter((c) => c.id !== "whole-days" && c.querySelector(":scope > p.note") !== null && c.children.length <= 2).length,
              note: note === null ? null : { text: note.innerText.trim(), links: [...note.querySelectorAll("a")].map((a) => ({ href: a.getAttribute("href"), text: a.innerText.trim() })) },
              ticks: [...document.querySelectorAll(".measure-card .x-axis time")].map((t) => ({ text: t.innerText.trim(), shown: t.getBoundingClientRect().width > 0 })),
            };
          })()`);
          found.push(
            ...hoursViewFailures(
              `${kind === "narrow" ? 375 : 1280} px`,
              sample,
              kind === "desktop",
            ),
          );
        }
      } finally {
        await useWindow(page, "phone");
      }
      return failureText(found);
    },
  },
  {
    id: "R276",
    what: "at 375 px the hours grid names the weekdays in two letters and states the busiest weekday and hour",
    async run(page, base) {
      await useWindow(page, "narrow");
      try {
        await page.navigate(`${base}site/${SITE}?range=7d`);
        const sample = await page.evaluate<HoursGridSample>(`(() => {
          const card = document.getElementById("hours");
          const aside = card === null ? null : card.querySelector(".aside.busiest");
          return {
            days: card === null ? [] : [...card.querySelectorAll(".hours-days > span")].map((d) => d.innerText.trim()),
            busiest: aside === null ? "" : aside.innerText.trim(),
            busiestShown: aside !== null && aside.getBoundingClientRect().height > 0,
            cells: card === null ? 0 : card.querySelectorAll(".hours-grid > .hc").length,
          };
        })()`);
        return failureText(hoursGridFailures("375 px", sample));
      } finally {
        await useWindow(page, "phone");
      }
    },
  },
  {
    id: "R256",
    what: "elements of one role look alike",
    run: likeness,
  },
  {
    id: "R377",
    what: "every token resolves to its light value, and to its dark value under prefers-color-scheme: dark or a picked dark theme (R177), and to the band's own value inside the band",
    async run(page, base) {
      await page.navigate(base);
      // The band's values, read from an element of the band put in the page for the reading.
      const read = (inBand = false) =>
        page.evaluate<Record<string, string>>(`(() => {
          const probe = document.createElement("div");
          probe.className = "band";
          if (${inBand}) document.body.append(probe);
          const style = getComputedStyle(${inBand} ? probe : document.documentElement);
          const out = Object.fromEntries(${JSON.stringify(TOKEN_NAMES.filter((n) => n !== "bg"))}.map((name) => [name, style.getPropertyValue("--" + name).trim()]));
          probe.remove();
          return out;
        })()`);
      const faults: string[] = [];
      const compare = (
        what: string,
        seen: Record<string, string>,
        want: Record<string, string>,
      ) => {
        for (const name of TOKEN_NAMES) {
          if (name === "bg") continue;
          if (seen[name] !== want[name])
            faults.push(`${what}: --${name} is ${seen[name]}, not ${want[name]}`);
        }
      };
      const band = (theme: Record<TokenName, string>, dark: boolean) => ({
        ...theme,
        ...BAND,
        ...(dark ? BAND_DARK : {}),
      });
      const both = async (what: string, theme: Record<TokenName, string>, dark: boolean) => {
        compare(what, await read(), theme);
        compare(`${what}, in the band`, await read(true), band(theme, dark));
      };
      try {
        const buttons = () =>
          page.evaluate<ThemeSample>(`(() => ({
            dark: getComputedStyle(document.querySelector("a.theme.to-dark")).display,
            light: getComputedStyle(document.querySelector("a.theme.to-light")).display,
            scheme: getComputedStyle(document.documentElement).colorScheme,
          }))()`);
        await useMedia(page, "light");
        await both("light", LIGHT, false);
        faults.push(...themeButtonFailures("light", await buttons(), "light", false));
        await useMedia(page, "dark");
        await both("dark", DARK, true);
        faults.push(...themeButtonFailures("dark", await buttons(), "dark", false));
        // A theme the reader picked wins over the browser's: the root's class is set by the server.
        await page.evaluate(`document.documentElement.className = "light"`);
        await both("light picked in a dark browser", LIGHT, false);
        faults.push(
          ...themeButtonFailures("light picked in a dark browser", await buttons(), "light", true),
        );
        await useMedia(page, "light");
        await page.evaluate(`document.documentElement.className = "dark"`);
        await both("dark picked in a light browser", DARK, true);
        faults.push(
          ...themeButtonFailures("dark picked in a light browser", await buttons(), "dark", true),
        );
      } finally {
        await useMedia(page, "light");
      }
      return failureText(faults);
    },
  },
  {
    id: "R75",
    what: "every text on every view reaches 4.5:1 (3:1 when large) against what it sits on, light and dark, at 375 and 1280 px",
    run: over(
      1000,
      (f) => f.texts.length,
      (f) => contrastFailures(f.texts),
    ),
  },
  {
    id: "R377",
    what: "every text is one of the twelve sizes and the two weights",
    run: over(
      1000,
      (f) => f.texts.length,
      (f) => typeFailures(f.texts),
    ),
  },
  {
    id: "R377",
    what: "every corner is the card's 8, the control's 6, the inner 5 or the mark's 2 px, and only the selected segment has a shadow",
    run: over(
      50,
      (f) => f.styles.length,
      (f) => styleFailures(f.styles.filter((s) => s.kind === "radius" || s.kind === "shadow")),
    ),
  },
  {
    id: "R78, R147",
    what: "links and controls are 44 px tall below 700 px and 36 px from it",
    run: over(
      100,
      (f) => f.targets.length,
      (f) => targetFailures(f.targets),
    ),
  },
  {
    id: "R155",
    what: "rows run the card's full width and keep their height, nothing leaves or overlaps in its card, figures stay on one line in one column (also at 9,999,999) and Health heads follow the width (R244, R245)",
    run: over(
      1000,
      (f) => f.layout.length,
      (f) => layoutFailures(f.layout),
    ),
  },
  {
    id: "R243",
    what: "units, state marks, the mark, measures, figures, card heads, the All link, the site header and paired cards are set as the look doc says (R152, R270, R162, R280, R244)",
    run: over(
      50,
      (f) => f.styles.length,
      (f) => [
        ...styleFailures(f.styles.filter((s) => s.kind !== "radius" && s.kind !== "shadow")),
        ...vacuousClaims(f.claims).map(
          (c) => `the claim or floor ${c} checked no element on any view`,
        ),
      ],
    ),
  },
  {
    id: "R236",
    what: "no chart mark is drawn outside its plot and the value axis ends at or above the peak (R232)",
    run: over(
      4,
      (f) => f.charts.length,
      (f) => chartFailures(f.charts),
    ),
  },
  {
    id: "R77",
    what: "nothing moves under reduced motion; otherwise entrances last 120 to 400 ms, ease out, once, on opacity, transform or a clip, and a state change fades a colour within 120 ms (R146)",
    async run(page, base) {
      const reduced: ReducedRecord[] = [];
      let running = 0;
      for (const path of ["", `site/${SITE}`, `site/${SITE}?tab=health`]) {
        await page.navigate(new URL(path, base).href);
        const seen = await page.evaluate<{ found: ReducedRecord[]; running: number }>(MOVING);
        reduced.push(...seen.found);
        running += seen.running;
      }
      if (reduced.length > 0) return failureText(reducedFailures(reduced));
      if (running > 0) return `${running} animations run under reduced motion`;
      await useMedia(page, "light", "no-preference");
      const added = await page.send("Page.addScriptToEvaluateOnNewDocument", {
        source: RECORD_ANIMATIONS,
      });
      try {
        const animations = new Map<string, AnimationRecord>();
        const transitions = new Map<string, TransitionRecord>();
        for (const path of ["", `site/${SITE}`, `site/${SITE}?tab=pages`]) {
          await page.navigate(new URL(path, base).href);
          await page.waitFor(`window.__animations !== undefined`, "the animations to be read");
          for (const a of await page.evaluate<AnimationRecord[]>(`window.__animations`))
            animations.set(`${a.item} ${a.name}`, a);
          for (const t of await page.evaluate<TransitionRecord[]>(TRANSITIONS))
            transitions.set(t.item, t);
        }
        return failureText([
          ...animationFailures([...animations.values()]),
          ...transitionFailures([...transitions.values()]),
        ]);
      } finally {
        await page.send("Page.removeScriptToEvaluateOnNewDocument", {
          identifier: String(added.identifier),
        });
        await useMedia(page, "light");
      }
    },
  },
  {
    id: "R231",
    what: "a link of this origin swaps the page in without a reload or a replayed entrance; a file, another origin, a modifier or another window loads as before",
    async run(page, base) {
      await page.navigate(`${base}site/${SITE}`);
      const failures = clickFailures(await page.evaluate<ClickCase[]>(CLICKS));
      await useMedia(page, "light", "no-preference");
      try {
        // The clicks above may have started a swap; a fresh load clears it.
        await page.navigate(`${base}site/${SITE}`);
        await page.evaluate(`window.__kept = 1`);
        await page.tapOn('nav.tabbar a[href*="tab=pages"]');
        await page.waitFor(
          `location.search.includes("tab=pages") && document.documentElement.classList.contains("swapped")`,
          "the page to be swapped in",
        );
        const seen = await page.evaluate<{ kept: boolean; cards: number }>(`({
          kept: window.__kept === 1,
          cards: document.getAnimations().filter((a) => a.effect?.target?.matches(".card")).length,
        })`);
        if (!seen.kept) failures.push("a tap on a tab reloaded the page");
        // WCAG 2.4.2: the swapped page carries its own title.
        const title = await page.evaluate<string>(`document.title`);
        if (!title.startsWith("Pages · ")) failures.push(`the swapped page is titled "${title}"`);
        if (seen.cards > 0) failures.push(`${seen.cards} entrances replay on the swapped page`);
        await page.evaluate(`history.back()`);
        await page.waitFor(`!location.search.includes("tab=pages")`, "going back");
        await pause(100);
        if (!(await page.evaluate<boolean>(`window.__kept === 1`)))
          failures.push("going back reloaded the page");
      } finally {
        await useMedia(page, "light");
      }
      return failureText(failures);
    },
  },
  {
    id: "R239",
    what: "after the keyboard focus stays on the link with its ring, the one used where another shares its address; an arrow key on the site switcher stays and Enter goes; a chart the keys read is a chart group; Tab shows the accent ring; after a tap main takes focus and shows no ring",
    async run(page, base) {
      await page.navigate(`${base}site/${SITE}`);
      const accent = await page.evaluate<string>(TOKEN("accent"));
      await page.press("Tab", 9);
      const first = await focused(page);
      if (first === null) return "Tab moved focus nowhere";
      const start = first.visible ? ringFault(first.ring, accent) : "no :focus-visible";
      if (start !== null) return `${first.item} after Tab: ${start}`;
      const link = "nav.in-row a.step.earlier";
      await page.waitFor(`document.querySelector(${JSON.stringify(link)})`, "the earlier link");
      await page.evaluate(`document.querySelector(${JSON.stringify(link)}).focus()`);
      await page.press("Enter", 13, "\r");
      await page.waitFor(
        `location.search.includes("end=") && document.documentElement.classList.contains("swapped")`,
        "the period to change",
      );
      await pause(300);
      const kept = await focused(page);
      if (kept === null || kept.href === null) return "focus left the links after Enter on one";
      const lost = kept.visible ? ringFault(kept.ring, accent) : "no :focus-visible";
      if (lost !== null) return `${kept.item} after Enter: ${lost}`;
      // A tab whose address a range preset shares: focus stays on the tab that was used, not the preset.
      const tab = 'nav.tabbar a[href*="tab=health"]';
      await page.navigate(`${base}site/${SITE}`);
      await page.waitFor(`document.querySelector(${JSON.stringify(tab)})`, "the Health tab link");
      await page.evaluate(`document.querySelector(${JSON.stringify(tab)}).focus()`);
      await page.press("Enter", 13, "\r");
      await page.waitFor(`location.search.includes("tab=health")`, "the Health tab");
      await pause(300);
      const onTab = await page.evaluate<string>(
        `(document.activeElement.closest("nav") ? document.activeElement.closest("nav").getAttribute("aria-label") : "") + " " + document.activeElement.textContent.trim()`,
      );
      if (!onTab.startsWith("Sections Health"))
        return `after Enter on the Health tab focus is on "${onTab}"`;
      // WCAG 4.1.2: a chart the arrow keys read is a chart group that names its keys, not a still image.
      await page.navigate(`${base}site/${SITE}`);
      await page.waitFor(
        `document.querySelector("svg[data-plot-left][tabindex]")`,
        "the Traffic chart",
      );
      const chart = await page.evaluate<string>(
        `(() => { const svg = document.querySelector("svg[data-plot-left]"); return svg ? [svg.getAttribute("role"), svg.getAttribute("aria-roledescription"), svg.getAttribute("aria-keyshortcuts")].join("|") : "none"; })()`,
      );
      if (chart !== "group|chart|ArrowLeft ArrowRight Escape")
        return `the Traffic chart is exposed as "${chart}"`;
      // WCAG 3.2.2: an arrow key on the site switcher moves through the sites and stays; Enter goes.
      const picker = "form.switcher select";
      await page.evaluate(`document.querySelector(${JSON.stringify(picker)}).focus()`);
      const before = await page.evaluate<string>("location.pathname");
      await page.press("ArrowDown", 40);
      await pause(400);
      const after = await page.evaluate<string>("location.pathname");
      if (after !== before) return `an arrow key on the site switcher left ${before} for ${after}`;
      await page.press("Enter", 13, "\r");
      await page.waitFor(
        `location.pathname !== ${JSON.stringify(before)}`,
        "Enter on the switcher to go",
      );
      await page.tapOn('nav.tabbar a[href*="tab=pages"]');
      await page.waitFor(`location.search.includes("tab=pages")`, "the tab to change");
      await pause(300);
      const main = await focused(page);
      if (main === null || !main.item.startsWith("main"))
        return `after a tap focus is on ${main?.item ?? "nothing"}, not main`;
      return main.ring.style === "none" ? null : `main shows a ring (outline ${main.ring.style})`;
    },
  },
  {
    id: "R86",
    what: "typing in the page filter asks the server for the matching rows of the whole range, past the ten sent, and shows them only, the order links keeping the text; clearing puts the list back as open as it was (R287); a tap anywhere on the field, its icon included, focuses the text",
    async run(page, base) {
      const rows = `[...document.querySelectorAll("[data-pages] li")].filter((li) => li.querySelector(".c-path"))`;
      // A page past the ten sent: the last row of the whole list.
      await page.navigate(`${base}site/${SITE}?tab=pages&more=1`);
      await page.waitFor(`document.querySelector("a.more-row.open")`, "the whole list");
      const target = await page.evaluate<string>(
        `${rows}.at(-1).querySelector(".c-path").textContent.trim()`,
      );
      const answered = () =>
        page.waitFor(
          `!document.querySelector("[data-pages][aria-busy]") && !document.body.hasAttribute("aria-busy")`,
          "the filtered list",
        );
      // The page gives back the paths; matching runs here, so no page text is built into code.
      // Every order link names the text in the field, or no text when the field is empty.
      const state = `({
        shown: ${rows}.filter((li) => li.checkVisibility() && li.getBoundingClientRect().height > 0).length,
        open: !document.querySelector("[data-pages] .more-row:not(.open)"),
        paths: ${rows}.filter((li) => li.checkVisibility() && li.getBoundingClientRect().height > 0).map((li) => li.querySelector(".c-path").textContent.trim()),
        orderFollows: [...document.querySelectorAll('nav[aria-label="Order of pages"] a')].every((a) => (new URL(a.href).searchParams.get("filter") ?? "") === document.querySelector('input[type="search"]').value.trim()),
      })`;
      type State = { shown: number; open: boolean; paths: string[]; orderFollows: boolean };
      // From the first ten rows, and from the whole list (more=1), which clearing must keep open.
      const from = async (query: string, list: string): Promise<string[]> => {
        await page.navigate(`${base}site/${SITE}?${query}`);
        await page.waitFor(`document.querySelector('input[type="search"]')`, "the filter field");
        const first = await page.evaluate<State>(state);
        await page.evaluate(`document.querySelector('input[type="search"]').focus()`);
        await page.type(target);
        await pause(150);
        await answered();
        const typed = await page.evaluate<State>(state);
        const needle = target.toLowerCase();
        const matches = typed.paths.filter((path) => path.toLowerCase().includes(needle)).length;
        await page.evaluate(`(() => {
          const field = document.querySelector('input[type="search"]');
          field.value = "";
          field.dispatchEvent(new Event("input", { bubbles: true }));
        })()`);
        await pause(150);
        await answered();
        const cleared = await page.evaluate<State>(state);
        const sample: FilterSample = {
          shownAtFirst: first.shown,
          shownTyped: typed.shown,
          matches,
          shownCleared: cleared.shown,
          openedByTyping: typed.open,
          openAfterClear: cleared.open,
          firstOpen: first.open,
          hiddenRowFound: typed.paths.includes(target),
          orderFollowsText: typed.orderFollows && cleared.orderFollows,
        };
        return filterFailures(sample).map((f) => `${list}: ${f}`);
      };
      // The whole drawn field is the target: a tap on its icon or its far corner focuses the text.
      const taps: string[] = [];
      await page.navigate(`${base}site/${SITE}?tab=pages`);
      await page.waitFor(`document.querySelector('input[type="search"]')`, "the filter field");
      const field = await page.box(".page-tools .field");
      const spots: [number, number, string][] = [
        [field.x + 4, field.y + 4, "its icon side"],
        [field.x + field.width - 4, field.y + field.height - 4, "its far corner"],
      ];
      for (const [x, y, where] of spots) {
        await page.evaluate("document.activeElement?.blur()");
        await page.tap(x, y);
        await pause(100);
        const id = await page.evaluate<string>("document.activeElement?.id ?? ''");
        if (id !== "page-filter") taps.push(`a tap on ${where} leaves the filter unfocused`);
      }
      return failureText([
        ...taps,
        ...(await from("tab=pages", "first ten")),
        ...(await from("tab=pages&more=1", "whole list")),
      ]);
    },
  },
  {
    id: "R165",
    what: "the Pages filter is named and says when nothing matches, and a Show more row opens and closes the rest of its list and takes the keyboard's ring, on the Pages tab (a link, R287) and in the Referrers list (R162)",
    async run(page, base) {
      const accent = await page.evaluate<string>(TOKEN("accent"));
      await page.navigate(`${base}site/${SITE}?tab=pages`);
      const field = `document.querySelector('input[type="search"]')`;
      await page.waitFor(field, "the filter field");
      const rows = `[...document.querySelectorAll("[data-pages] li")].filter((li) => li.querySelector(".c-path"))`;
      const state = `({
        miss: ${SHOWN}(document.querySelector(".no-match")),
        missText: document.querySelector(".no-match").textContent,
        rows: ${rows}.filter(${SHOWN}).length,
        more: ${SHOWN}(document.querySelector(".more-row")),
      })`;
      const named = await page.evaluate<{ label: string; placeholder: string }>(`({
        label: [...${field}.labels].map((l) => l.textContent).join(" ").trim(),
        placeholder: ${field}.placeholder,
      })`);
      const first = await page.evaluate<{ miss: boolean }>(state);
      const typeInto = async (text: string) => {
        await page.evaluate(`${field}.focus()`);
        await page.type(text);
        await pause(150);
        await page.waitFor(
          `!document.querySelector("[data-pages][aria-busy]") && !document.body.hasAttribute("aria-busy")`,
          "the filtered list",
        );
        return page.evaluate<{ miss: boolean; missText: string; rows: number; more: boolean }>(
          state,
        );
      };
      const clear = async () => {
        await page.evaluate(`(() => {
          ${field}.value = "";
          ${field}.dispatchEvent(new Event("input", { bubbles: true }));
        })()`);
        await pause(150);
        await page.waitFor(
          `!document.querySelector("[data-pages][aria-busy]") && !document.body.hasAttribute("aria-busy")`,
          "the list back",
        );
        return page.evaluate<{ miss: boolean }>(state);
      };
      const missed = await typeInto("no page has this text");
      const afterMiss = await clear();
      // The page gives back a path; matching runs here, so no page text is built into code.
      const target = await page.evaluate<string>(
        `${rows}.at(-1).querySelector(".c-path").textContent.trim()`,
      );
      const narrowed = await typeInto(target);
      await clear();
      const faults = filterNameFailures({
        ...named,
        missShownAtFirst: first.miss,
        missShownAfterClear: afterMiss.miss,
        missShown: missed.miss,
        missText: missed.missText,
        rowsOnMiss: missed.rows,
        moreRowWhileFiltering: narrowed.more,
      });
      // R287: the Pages list's row is a link that asks for the rest and one that asks for ten again.
      {
        await page.navigate(`${base}site/${SITE}?tab=pages`);
        const count = () => page.evaluate<number>(`${rows}.filter(${SHOWN}).length`);
        const closedRows = await count();
        const offersMoreWhenClosed = await page.evaluate<boolean>(
          `${SHOWN}(document.querySelector("a.more-row:not(.open)")) && document.querySelector("a.more-row").textContent.startsWith("Show ")`,
        );
        await page.tapOn("a.more-row");
        await page.waitFor(`document.querySelector("a.more-row.open")`, "the rest of the list");
        const openRows = await count();
        const offersFewerWhenOpen = await page.evaluate<boolean>(
          `${SHOWN}(document.querySelector("a.more-row.open")) && document.querySelector("a.more-row.open").textContent.trim() === "Show fewer"`,
        );
        await page.tapOn("a.more-row.open");
        await page.waitFor(`document.querySelector("a.more-row:not(.open)")`, "the first ten rows");
        const closedAgainRows = await count();
        await page.press("Tab", 9);
        await page.evaluate(`document.querySelector("a.more-row").focus()`);
        const ring = await page.evaluate<Ring | null>(`(() => {
          const link = document.querySelector("a.more-row");
          if (!link.matches(":focus-visible")) return null;
          const s = getComputedStyle(link);
          return { style: s.outlineStyle, width: parseFloat(s.outlineWidth), colour: s.outlineColor };
        })()`);
        faults.push(
          ...moreFailures(
            {
              list: "Pages",
              closedRows,
              openRows,
              closedAgainRows,
              offersMoreWhenClosed,
              offersFewerWhenOpen,
              ring,
            },
            accent,
          ),
        );
      }
      const lists = [
        {
          url: `${base}site/${SITE}`,
          list: "Referrers",
          rows: `[...document.querySelectorAll("#referrers .share-row")]`,
          toggle: "more-referrers",
        },
      ];
      for (const { url, list, rows: listRows, toggle } of lists) {
        await page.navigate(url);
        const row = `label.more-row[for="${toggle}"]`;
        const count = () => page.evaluate<number>(`${listRows}.filter(${SHOWN}).length`);
        const offers = (part: string) =>
          page.evaluate<boolean>(`${SHOWN}(document.querySelector('${row} .${part}'))`);
        const closedRows = await count();
        const offersMoreWhenClosed = await offers("when-closed");
        await page.tapOn(row);
        await pause(100);
        const openRows = await count();
        const offersFewerWhenOpen = await offers("when-open");
        await page.tapOn(row);
        await pause(100);
        const closedAgainRows = await count();
        // The ring shows on the keyboard's focus, not on a tap.
        await page.press("Tab", 9);
        await page.evaluate(`document.getElementById("${toggle}").focus()`);
        const ring = await page.evaluate<Ring | null>(`(() => {
          if (!document.getElementById("${toggle}").matches(":focus-visible")) return null;
          const s = getComputedStyle(document.querySelector('${row}'));
          return { style: s.outlineStyle, width: parseFloat(s.outlineWidth), colour: s.outlineColor };
        })()`);
        faults.push(
          ...moreFailures(
            {
              list,
              closedRows,
              openRows,
              closedAgainRows,
              offersMoreWhenClosed,
              offersFewerWhenOpen,
              ring,
            },
            accent,
          ),
        );
      }
      return failureText(faults);
    },
  },
  {
    id: "R83",
    what: "a tap at the first, middle and last bucket puts that bucket in the readout, and a reading that is shown stays inside the plot, at 375 and 1280 px, with bars and with the line (R105, R307); on the one-page chart the tap draws the guide, the marked bar or point and the comparison dot at that bucket (R294)",
    async run(page, base) {
      const failures: string[] = [];
      try {
        for (const type of ["bars", "line"] as const) {
          await pickChart(page, base, type);
          const samples: ReadingSample[] = [];
          for (const kind of ["narrow", "desktop"] as const) {
            await useWindow(page, kind, true);
            await page.navigate(`${base}site/${SITE}`);
            await page.waitFor(`document.querySelector(".plot > svg")`, "the main chart");
            for (const at of [0.02, 0.5, 0.98])
              samples.push(
                await readingAfterTap(page, `${type}, ${kind === "narrow" ? 375 : 1280} px`, at),
              );
          }
          const texts = samples.map((s) => s.text);
          const moved = followedFinger(texts.slice(0, 3)) && followedFinger(texts.slice(3));
          failures.push(...readingFailures(samples));
          if (!moved)
            failures.push(`${type}: the readout does not follow taps at three places of the chart`);
          for (const kind of ["narrow", "desktop"] as const) {
            await useWindow(page, kind, true);
            await page.navigate(`${base}site/${SITE}?page=%2F`);
            await page.waitFor(`document.querySelector("svg.day-bars .hit")`, "the one-page chart");
            const where = `one page, ${type}, ${kind === "narrow" ? 375 : 1280} px`;
            const box = await page.box("svg.day-bars");
            await page.tap(box.x + box.width * 0.5, box.y + box.height / 2);
            const seen = await page.evaluate<{
              guide: number | null;
              point: number | null;
              dot: number | null;
              lit: number;
              slots: number;
              width: number;
              hasPoint: boolean;
              hasDot: boolean;
            }>(`(() => {
              const svg = document.querySelector("svg.day-bars");
              const r = svg.getBoundingClientRect();
              const slots = [...svg.querySelectorAll(".slot")];
              const centre = (el) => {
                if (!el || el.getAttribute("display") === "none") return null;
                const b = el.getBoundingClientRect();
                return (b.left + b.right) / 2 - r.left;
              };
              const point = svg.querySelector("circle.read.now");
              const dot = svg.querySelector("circle.read.then");
              return {
                guide: centre(svg.querySelector("line.guide")),
                point: centre(point),
                dot: centre(dot),
                lit: slots.findIndex((s) => s.classList.contains("on")),
                slots: slots.length,
                width: r.width,
                hasPoint: point !== null,
                hasDot: dot !== null,
              };
            })()`);
            const at = seen.lit < 0 ? -1 : ((seen.lit + 0.5) / seen.slots) * seen.width;
            const near = (x: number | null) => x !== null && Math.abs(x - at) <= 2;
            if (seen.lit < 0) failures.push(`${where}: no bucket is marked after the tap`);
            if (!near(seen.guide)) failures.push(`${where}: no guide line at the bucket tapped`);
            if ((type === "line") !== seen.hasPoint)
              failures.push(
                `${where}: the line point mark is ${seen.hasPoint ? "drawn with bars" : "missing"}`,
              );
            if (seen.hasPoint && !near(seen.point))
              failures.push(`${where}: the point is not marked at the bucket tapped`);
            if (!seen.hasDot || !near(seen.dot))
              failures.push(`${where}: no dot on the comparison line at the bucket tapped`);
          }
        }
      } finally {
        await useWindow(page, "phone");
        await pickChart(page, base, "bars");
      }
      return failureText(failures);
    },
  },
  {
    id: "R307",
    what: "the chart type control sits in the chart head beside Per day / Per hour on Traffic and beside the readout on the one-page view, at the grain control's height at 1280 px, beside the readout at 44 px targets at 375 px (R143), where a tap on Line draws the line, names its two segments and marks the current one",
    async run(page, base) {
      const failures: string[] = [];
      type Seen = {
        found: boolean;
        names: string;
        current: string;
        shown: boolean;
        height: number;
        top: number;
        right: number;
        grainHeight: number | null;
        grainTop: number | null;
        grainLeft: number | null;
        target: number;
        left: number;
        bottom: number;
        readoutRight: number | null;
        readoutTop: number | null;
        readoutBottom: number | null;
        prevLines: number;
      };
      const measure = (head: string) => `(() => {
        const head = document.querySelector("${head}");
        const el = head && head.querySelector(".ctype");
        if (!el) return { found: false };
        const grain = head.querySelector(".grains:not(.ctype)");
        const r = el.getBoundingClientRect();
        const g = grain ? grain.getBoundingClientRect() : null;
        const readout = head.querySelector(".chart-readout, .path-readout");
        const o = readout ? readout.getBoundingClientRect() : null;
        const links = [...el.querySelectorAll("a")];
        return {
          found: true,
          names: links.map((a) => a.textContent.trim() + "/" + a.title).join(","),
          current: links.filter((a) => a.getAttribute("aria-current") === "true").map((a) => a.title).join(","),
          shown: el.checkVisibility() && r.width > 0,
          height: r.height, top: r.top, right: r.right,
          grainHeight: g && g.height, grainTop: g && g.top, grainLeft: g && g.left,
          target: Math.min(...links.flatMap((a) => { const b = a.getBoundingClientRect(); return [b.width, b.height]; })),
          left: r.left, bottom: r.bottom,
          readoutRight: o && o.right, readoutTop: o && o.top, readoutBottom: o && o.bottom,
          prevLines: readout && readout.querySelector(".r-prev") ? readout.querySelector(".r-prev").getClientRects().length : 0,
        };
      })()`;
      try {
        await pickChart(page, base, "bars");
        for (const [where, url, head] of [
          ["Traffic", `${base}site/${SITE}?range=7d`, ".measure-head"],
          ["one page", `${base}site/${SITE}?page=%2F`, ".pv-head"],
        ] as const) {
          for (const kind of ["desktop", "narrow"] as const) {
            const size = kind === "desktop" ? 1280 : 375;
            await useWindow(page, kind, true);
            await page.navigate(url);
            await page.waitFor(`document.querySelector("${head}")`, "the chart head");
            const seen = await page.evaluate<Seen>(measure(head));
            const here = `${where} at ${size} px`;
            if (!seen.found) {
              failures.push(`${here}: no chart type control in the chart head`);
              continue;
            }
            if (seen.names !== "Bars/Bars,Line/Line")
              failures.push(`${here}: the segments are named "${seen.names}"`);
            if (seen.current !== "Bars")
              failures.push(`${here}: the current segment is "${seen.current}"`);
            if (kind === "narrow") {
              if (!seen.shown) {
                failures.push(`${here}: the control is not shown`);
                continue;
              }
              if (seen.target < 44)
                failures.push(`${here}: a segment is ${seen.target} px across, under 44`);
              if (
                seen.readoutRight === null ||
                seen.readoutTop === null ||
                seen.readoutBottom === null
              )
                failures.push(`${here}: no readout in the chart head`);
              else if (
                seen.left < seen.readoutRight - 0.5 ||
                seen.top >= seen.readoutBottom ||
                seen.bottom <= seen.readoutTop
              )
                failures.push(`${here}: the control is not beside the readout`);
              if (seen.prevLines > 1)
                failures.push(
                  `${here}: "vs" and its figure are split over ${seen.prevLines} lines`,
                );
              // A tap on Line sets the pick and comes back to the same view drawn as a line.
              try {
                await page.tapOn(`${head} .ctype a[title="Line"]`);
                await page.waitFor(
                  `document.querySelector('${head} .ctype a[aria-current="true"]')?.title === "Line" && !document.querySelector(".plot svg.bars")`,
                  `the tap on Line to draw the ${where} chart as a line`,
                );
              } catch (e) {
                failures.push(`${here}: ${e instanceof Error ? e.message : String(e)}`);
              }
              await pickChart(page, base, "bars");
              continue;
            }
            if (!seen.shown) {
              failures.push(`${here}: the control is not shown`);
              continue;
            }
            if (seen.target < 36)
              failures.push(`${here}: a segment is ${seen.target} px high, under 36`);
            if (seen.grainHeight !== null && seen.grainTop !== null && seen.grainLeft !== null) {
              if (Math.abs(seen.height - seen.grainHeight) > 0.5)
                failures.push(
                  `${here}: the control is ${seen.height} px high, the grain control ${seen.grainHeight}`,
                );
              if (Math.abs(seen.top - seen.grainTop) > 0.5)
                failures.push(`${here}: the control and the grain control are not on one line`);
              if (seen.right > seen.grainLeft + 0.5)
                failures.push(`${here}: the control is not before the grain control`);
            } else if (where === "Traffic") {
              failures.push(`${here}: no Per day / Per hour control to sit beside`);
            }
          }
        }
      } finally {
        await useWindow(page, "phone");
      }
      return failureText(failures);
    },
  },
  {
    id: "R342",
    what: "the seeded spike is tagged with its multiple beside its point (read as rendered text, inside the plot) and the line under the chart gives figures that agree with it, at 375 and 1280 px; Traffic offers two measures (R270)",
    async run(page, base) {
      const failures: string[] = [];
      try {
        for (const kind of ["narrow", "desktop"] as const) {
          const size = kind === "narrow" ? 375 : 1280;
          await useWindow(page, kind, true);
          await page.navigate(`${base}site/${SITE}`);
          await page.waitFor(`document.querySelector(".plot > svg")`, "the main chart");
          const seen = await page.evaluate<{
            tag: string;
            line: string;
            tiles: string[];
            drawn: boolean;
            inside: boolean;
          }>(`(() => {
            /* Past the middle the bars' tag is written for both sides and the style sheet shows one: read the one that is drawn. */
            const tags = [...document.querySelectorAll(".peak-tag span")];
            const tag = tags.find((el) => el.getBoundingClientRect().width > 0) || tags[0] || null;
            const area = document.querySelector(".measure-card .plot").getBoundingClientRect();
            const box = tag ? tag.getBoundingClientRect() : null;
            const line = document.querySelector(".peak-line");
            return {
              tag: tag ? tag.innerText.trim() : "",
              line: line ? line.innerText.trim() : "",
              tiles: [...document.querySelectorAll("a.measure .m-label")].map((el) => el.innerText.trim()),
              drawn: box !== null && box.width > 0 && box.height > 0,
              inside: box !== null && box.left >= area.left - 1 && box.right <= area.right + 1,
            };
          })()`);
          if (seen.tiles.join(",") !== "Visits,Page views")
            failures.push(`${size} px: the measures are ${seen.tiles.join(", ")}`);
          const multiple = /^(\d+)× a usual day$/.exec(seen.tag)?.[1];
          if (multiple === undefined) {
            failures.push(`${size} px: the tag reads "${seen.tag}", not "N× a usual day"`);
            continue;
          }
          if (!seen.drawn || !seen.inside)
            failures.push(`${size} px: the tag is not drawn inside the plot`);
          const figures = /: ([\d,]+) visits against a usual ([\d,]+)\./.exec(seen.line);
          if (figures === null) {
            failures.push(`${size} px: the line reads "${seen.line}"`);
            continue;
          }
          const peak = Number((figures[1] ?? "").replace(/,/g, ""));
          const usual = Number((figures[2] ?? "").replace(/,/g, ""));
          if (Math.round(peak / usual) !== Number(multiple))
            failures.push(
              `${size} px: the tag says ${multiple}x but the line gives ${peak} against ${usual}`,
            );
          if (!/Most of the rise went to \/\S* \(/.test(seen.line) || !/came from /.test(seen.line))
            failures.push(`${size} px: the line names no page or referrer: "${seen.line}"`);
        }
      } finally {
        await useWindow(page, "phone");
      }
      return failureText(failures);
    },
  },
  {
    id: "R316 to R320",
    what: "on every one-page view of the seeded pages that has a peak, the ring is inside the card and the tag inside the plot, level with the ring or, where the ring is within 12 px of the plot's top, with its top on that edge, at 375 and 1280 px; at least one such view has its peak within 12 px of the top",
    async run(page, base) {
      const failures: string[] = [];
      let marked = 0;
      let clamped = 0;
      try {
        for (const kind of ["narrow", "desktop"] as const) {
          const size = kind === "narrow" ? 375 : 1280;
          await useWindow(page, kind, true);
          await page.navigate(`${base}site/${SITE}?tab=pages`);
          const hrefs = await page.evaluate<string[]>(
            `[...document.querySelectorAll("a.page-row")].map((a) => a.getAttribute("href") || "")`,
          );
          for (const href of hrefs.filter((h) => h !== "")) {
            await page.navigate(new URL(href, base).href);
            await page.waitFor(`document.querySelector("svg.day-bars")`, "the path's bars");
            const seen = await page.evaluate<PeakSeen | null>(PEAK_SEEN);
            if (seen === null) continue;
            marked++;
            if (seen.ringY - seen.plotTop < 12) clamped++;
            const here = `${size} px ${href}`;
            for (const found of peakMarkFailures(seen)) failures.push(`${here}: ${found}`);
          }
        }
      } finally {
        await useWindow(page, "phone");
      }
      if (marked === 0) failures.push("no seeded one-page view has a peak to check");
      else if (clamped === 0)
        failures.push(`${marked} peaks checked, none within 12 px of the plot's top`);
      return failureText(failures);
    },
  },
  {
    id: "R280, R282",
    what: "Health leads with the checks that are not Good as cards, Bad before Warning, then one list of the Good ones titled with their count; a bar per day shows from 700 px only (read as rendered text), at 375 and 1280 px",
    async run(page, base) {
      const failures: string[] = [];
      type Seen = {
        title: string;
        cards: string[];
        listTitle: string;
        listAfterCards: boolean;
        rows: { text: string; bars: boolean }[];
      };
      try {
        for (const kind of ["narrow", "desktop"] as const) {
          const size = kind === "narrow" ? 375 : 1280;
          await useWindow(page, kind, true);
          for (const [site, bad] of [
            ["tool.example.com", true],
            [SITE, false],
          ] as const) {
            await page.navigate(`${base}site/${site}?tab=health`);
            await page.waitFor(`document.querySelector(".hl-goodlist")`, "the Good list");
            const seen = await page.evaluate<Seen>(`(() => {
              const list = document.querySelector("#checks-good");
              const cards = [...document.querySelectorAll(".hl-checks .hl-check")];
              const last = cards[cards.length - 1];
              return {
                title: document.querySelector(".hl-title").innerText.replace(/\\s+/g, " ").trim(),
                cards: cards.map((c) => c.innerText.replace(/\\s+/g, " ").trim()),
                listTitle: list.querySelector("h2").innerText.trim(),
                listAfterCards: last === undefined || Boolean(last.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING),
                rows: [...list.querySelectorAll("li")].map((li) => ({
                  text: li.innerText.replace(/\\s+/g, " ").trim(),
                  bars: li.querySelector(".hl-days") !== null && li.querySelector(".hl-days").getBoundingClientRect().width > 0,
                })),
              };
            })()`);
            const where = `${size} px, ${site}`;
            const count = (word: string) =>
              Number(new RegExp(`(\\d+) ${word}`).exec(seen.title)?.[1] ?? 0);
            if (seen.listTitle !== `${seen.rows.length} good`)
              failures.push(
                `${where}: the list is titled "${seen.listTitle}" with ${seen.rows.length} rows`,
              );
            if (count("good") !== seen.rows.length)
              failures.push(`${where}: the title "${seen.title}" does not count the Good rows`);
            if (/\d{4}|\bto\b/.test(seen.title))
              failures.push(`${where}: the title states dates: "${seen.title}"`);
            if (!seen.listAfterCards) failures.push(`${where}: the Good list comes before a card`);
            const words = seen.cards.map((c) => c.split(" ")[0]);
            if (words.some((w, i) => w === "Bad" && words.slice(0, i).some((p) => p !== "Bad")))
              failures.push(
                `${where}: a Bad card follows a card that is not Bad: ${words.join(", ")}`,
              );
            if (words.some((w) => w === "Good")) failures.push(`${where}: a Good check is a card`);
            if (bad === (seen.cards.length === 0))
              failures.push(`${where}: ${seen.cards.length} cards`);
            if (!bad && seen.rows.length !== 8)
              failures.push(`${where}: ${seen.rows.length} Good rows, not 8`);
            if (seen.rows.some((r) => !r.text.startsWith("Good ")))
              failures.push(`${where}: a row does not start with its state`);
            const withBars = seen.rows.filter((r) => r.bars).length;
            if (kind === "narrow" && withBars > 0)
              failures.push(`${where}: ${withBars} rows draw bars below 700 px`);
            if (kind === "desktop" && withBars === 0)
              failures.push(`${where}: no row draws bars from 700 px`);
          }
        }
      } finally {
        await useWindow(page, "phone");
      }
      return failureText(failures);
    },
  },
  {
    id: "R284, R285",
    what: "Health's folded sections are one row each with one figure, a section whose check is not Good is open as a card, and with scripting off each row opens on a tap and shows its section (read as rendered text); who is asking names agents in words, marks crawlers, shows people against crawlers as one bar and keeps the full agent strings, at 375 and 1280 px",
    async run(page, base) {
      const failures: string[] = [];
      type Row = { id: string; open: boolean; head: string; body: string; shown: boolean };
      type Seen = { rows: Row[]; cards: string[]; raw: string; bar: boolean };
      const read = (): Promise<Seen> =>
        page.evaluate<Seen>(`(() => {
          const text = (el) => el.innerText.replace(/\\s+/g, " ").trim();
          const raw = document.querySelector(".hl-raw");
          return {
            rows: [...document.querySelectorAll(".hl-fold")].map((d) => ({
              id: d.id,
              open: d.open,
              head: text(d.querySelector("summary")),
              body: text(d.querySelector(".hl-fold-body")),
              shown: d.querySelector(".hl-fold-body").checkVisibility(),
            })),
            cards: ["watched", "blocked", "agents", "served"].filter((id) => document.querySelector("section#" + id)),
            raw: raw === null ? "" : text(raw),
            bar: document.querySelectorAll(".hl-people .share-bar > div").length > 0,
          };
        })()`);
      /** The summaries of the folded rows, tapped one at a time with scripting off; the page is read again afterwards. */
      const tapSummaries = async (selector: string): Promise<void> => {
        await page.send("Emulation.setScriptExecutionDisabled", { value: true });
        try {
          const root = (await page.send("DOM.getDocument", { depth: 0 })) as {
            root: { nodeId: number };
          };
          const found = (await page.send("DOM.querySelectorAll", {
            nodeId: root.root.nodeId,
            selector,
          })) as { nodeIds: number[] };
          for (const nodeId of found.nodeIds) {
            await page.send("DOM.scrollIntoViewIfNeeded", { nodeId });
            const model = (await page.send("DOM.getBoxModel", { nodeId })) as {
              model: { content: number[] };
            };
            const [x1 = 0, y1 = 0, , , x3 = 0, y3 = 0] = model.model.content;
            await page.tap((x1 + x3) / 2, (y1 + y3) / 2);
          }
        } finally {
          await page.send("Emulation.setScriptExecutionDisabled", { value: false });
        }
      };
      try {
        for (const kind of ["narrow", "desktop"] as const) {
          const size = kind === "narrow" ? 375 : 1280;
          await useWindow(page, kind, true);
          for (const [site, cards, rows] of [
            ["tool.example.com", ["watched"], ["blocked", "agents", "served"]],
            [SITE, [], ["watched", "blocked", "agents", "served"]],
          ] as const) {
            const where = `${size} px, ${site}`;
            await page.navigate(`${base}site/${site}?tab=health`);
            await page.waitFor(`document.querySelector(".hl-folds")`, "the folded sections");
            const before = await read();
            if (before.rows.map((r) => r.id).join() !== rows.join())
              failures.push(
                `${where}: the folded rows are ${before.rows.map((r) => r.id).join(", ")}, not ${rows.join(", ")}`,
              );
            if (before.cards.join() !== cards.join())
              failures.push(
                `${where}: the open sections are [${before.cards.join(", ")}], not [${cards.join(", ")}]`,
              );
            for (const r of before.rows) {
              if (r.open) failures.push(`${where}: ${r.id} starts open`);
              if (r.shown) failures.push(`${where}: ${r.id} shows its section while folded`);
              if (!/\d|no data/.test(r.head))
                failures.push(`${where}: ${r.id} states no figure: "${r.head}"`);
            }
            await tapSummaries(".hl-fold > summary");
            const opened = await read();
            for (const r of opened.rows) {
              if (!r.open) failures.push(`${where}: a tap with scripting off did not open ${r.id}`);
              else if (!r.shown || r.body === "")
                failures.push(`${where}: ${r.id} opened and shows nothing`);
            }
            const who = opened.rows.find((r) => r.id === "agents");
            if (who !== undefined) {
              if (!/People \d+%/.test(who.body) || !/Crawlers \d+%/.test(who.body) || !opened.bar)
                failures.push(
                  `${where}: people and crawlers are not one bar with both shares: "${who.body.slice(0, 80)}"`,
                );
              if (!/Chrome on Windows/.test(who.body) || !/ExampleBot crawler/.test(who.body))
                failures.push(`${where}: agents are not named in words with crawlers marked`);
              await tapSummaries(".hl-raw > summary");
              const strings = await read();
              if (!/Mozilla\/5\.0 \(Windows NT/.test(strings.raw))
                failures.push(
                  `${where}: the full agent strings are not reachable from the section`,
                );
            }
          }
        }
      } finally {
        await page.send("Emulation.setScriptExecutionDisabled", { value: false });
        await useWindow(page, "phone");
      }
      return failureText(failures);
    },
  },
  {
    id: "R281",
    what: "a card for loading speed, responsiveness or layout shift has its line, the Good band and the Bad limit, each named in a gutter beside the plot: no label box meets the line, the other label or the card's sentence, and the Speed card is gone, at 375 and 1280 px",
    async run(page, base) {
      const failures: string[] = [];
      type Box = [number, number, number, number];
      type Seen = {
        speedCard: boolean;
        cards: {
          id: string;
          band: boolean;
          limit: boolean;
          labels: { text: string; box: Box }[];
          line: Box;
          plot: Box;
          sentence: Box;
          card: Box;
        }[];
      };
      try {
        for (const kind of ["narrow", "desktop"] as const) {
          const size = kind === "narrow" ? 375 : 1280;
          await useWindow(page, kind, true);
          await page.navigate(`${base}site/tool.example.com?tab=health`);
          await page.waitFor(`document.querySelector(".hl-plot")`, "a speed line");
          const seen = await page.evaluate<Seen>(`(() => {
            const rect = (r) => [r.left, r.top, r.right, r.bottom];
            const ink = (el) => { const r = document.createRange(); r.selectNodeContents(el); return rect(r.getBoundingClientRect()); };
            return {
              speedCard: document.querySelector("#speed") !== null,
              cards: [...document.querySelectorAll(".hl-check")].filter((c) => c.querySelector(".hl-plot")).map((c) => ({
                id: c.id,
                band: c.querySelector(".hl-band") !== null,
                limit: c.querySelector(".hl-limit") !== null,
                labels: [...c.querySelectorAll(".hl-gutter text")].map((t) => ({ text: t.textContent, box: rect(t.getBoundingClientRect()) })),
                line: rect(c.querySelector(".hl-line").getBoundingClientRect()),
                plot: rect(c.querySelector(".hl-spark").getBoundingClientRect()),
                sentence: ink(c.querySelector(".check-note")),
                card: rect(c.getBoundingClientRect()),
              })),
            };
          })()`);
          const meets = (a: Box, b: Box) =>
            a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
          if (seen.speedCard) failures.push(`${size} px: the Speed card is shown`);
          if (seen.cards.length !== 3)
            failures.push(`${size} px: ${seen.cards.length} cards with a line, not 3`);
          for (const c of seen.cards) {
            const where = `${size} px, ${c.id}`;
            if (!c.band || !c.limit)
              failures.push(`${where}: the Good band or the Bad limit is not drawn`);
            if (
              c.labels.length !== 2 ||
              !/^Bad above /.test(c.labels[0]?.text ?? "") ||
              !/^Good up to /.test(c.labels[1]?.text ?? "")
            )
              failures.push(`${where}: the labels read ${c.labels.map((l) => l.text).join(" | ")}`);
            for (const l of c.labels) {
              if (meets(l.box, c.line)) failures.push(`${where}: "${l.text}" meets the line`);
              if (meets(l.box, c.plot)) failures.push(`${where}: "${l.text}" is over the plot`);
              if (meets(l.box, c.sentence))
                failures.push(`${where}: "${l.text}" meets the sentence`);
              if (l.box[0] < c.card[0] || l.box[2] > c.card[2])
                failures.push(`${where}: "${l.text}" leaves the card`);
            }
            if (c.labels[0] && c.labels[1] && meets(c.labels[0].box, c.labels[1].box))
              failures.push(`${where}: the two labels meet`);
          }
        }
      } finally {
        await useWindow(page, "phone");
      }
      return failureText(failures);
    },
  },
  {
    id: "R270",
    what: "with a mouse a row and a measure light up in the hover colour, and a measure not picked keeps its muted figure until then (R155)",
    async run(page, base) {
      await useWindow(page, "desktop");
      try {
        await page.navigate(base);
        if (!(await page.evaluate<boolean>(`matchMedia("(hover: hover)").matches`)))
          return "the emulated desktop reports no (hover: hover)";
        const hover = await page.evaluate<string>(TOKEN("hover"));
        const row = await page.box("a.site-row");
        await page.hover(row.x + 20, row.y + row.height / 2);
        await pause(50);
        const lit = await page.evaluate<string>(
          `getComputedStyle(document.querySelector("a.site-row")).backgroundColor`,
        );
        if (!sameColour(lit, hover)) return `a row under the mouse is ${lit}, not ${hover}`;
        await page.navigate(`${base}site/${SITE}`);
        const measure = 'a.measure:not([aria-current="true"])';
        const before = await page.evaluate<string>(
          `getComputedStyle(document.querySelector(${JSON.stringify(`${measure} .m-value`)})).color`,
        );
        const muted = await page.evaluate<string>(TOKEN("muted"));
        if (!sameColour(before, muted))
          return `a measure not picked shows its figure in ${before}, not muted`;
        const box = await page.box(measure);
        await page.hover(box.x + 10, box.y + box.height / 2);
        await pause(50);
        const seen = await page.evaluate<{ ground: string; figure: string }>(`(() => {
          const el = document.querySelector(${JSON.stringify(measure)});
          return { ground: getComputedStyle(el).backgroundColor, figure: getComputedStyle(el.querySelector(".m-value")).color };
        })()`);
        if (!sameColour(seen.ground, hover))
          return `a measure under the mouse is ${seen.ground}, not ${hover}`;
        const text = await page.evaluate<string>(TOKEN("text"));
        if (!sameColour(seen.figure, text))
          return `its figure is ${seen.figure}, not the text colour`;
        // A period step with a link lights up in the hover colour too: the band's own in the header.
        const step = await page.box("nav.in-head a.step[href]");
        await page.hover(step.x + step.width / 2, step.y + step.height / 2);
        await pause(50);
        const stepGround = await page.evaluate<string>(
          `getComputedStyle(document.querySelector("nav.in-head a.step[href]")).backgroundColor`,
        );
        const bandHover = await page.evaluate<string>(`(() => {
          const p = document.createElement("i");
          p.style.color = "var(--hover)";
          document.querySelector("nav.in-head").append(p);
          const c = getComputedStyle(p).color;
          p.remove();
          return c;
        })()`);
        return sameColour(stepGround, bandHover)
          ? null
          : `a period step under the mouse is ${stepGround}, not ${bandHover}`;
      } finally {
        await useWindow(page, "phone");
      }
    },
  },
  {
    id: "R332",
    what: 'each one-page back link (the header one reading the site at 375 px, "← Back" in the page from 700 px) returns to the page before it was opened from (a row of Rising, the Traffic tab\'s top pages, the Pages list) with the range kept, also after the theme was switched and the range changed on the view, goes to the Pages list when the view is opened directly, and is 44 px tall at 375 px (R327, R329)',
    async run(page, base) {
      await useWindow(page, "narrow", true);
      try {
        const here = () => page.evaluate<string>(`location.pathname + location.search`);
        const settle = async (want: string): Promise<string | null> => {
          for (let i = 0; i < 60; i++) {
            if ((await here()) === want) return null;
            await pause(50);
          }
          return `landed on ${await here()}, not ${want}`;
        };
        const flows: [string, string, string][] = [
          ["a row of Rising", `${base}?range=90d`, ".movers-pair a.mover-row"],
          ["the Traffic tab's top pages", `${base}site/${SITE}?range=90d`, "a.top-row"],
          ["the Pages list", `${base}site/${SITE}?range=90d&tab=pages`, "a.page-row"],
        ];
        const failures: string[] = [];
        // Below 700 px the header holds the back link and reads the site (H4); from 700 px it sits in the page.
        const links: ["narrow" | "desktop", string, string][] = [
          ["narrow", "header a.back", SITE],
          ["desktop", "main a.back", "← Back"],
        ];
        for (const [kind, link, words] of links) {
          await useWindow(page, kind, true);
          for (const [from, start, row] of flows) {
            await page.navigate(start);
            const was = await here();
            await page.tapOn(row);
            await page.waitFor(
              `location.search.includes("page=")`,
              `the one-page view from ${from}`,
            );
            const shown = await page.evaluate<string[]>(
              `[...document.querySelectorAll("a.back")].filter((a) => a.checkVisibility()).map((a) => a.textContent.trim())`,
            );
            if (shown.join("|") !== words)
              failures.push(`${link}, from ${from}: the shown back links read ${shown.join("|")}`);
            await page.tapOn(link);
            const lost = await settle(was);
            if (lost !== null) failures.push(`${link}, from ${from}: ${lost}`);
          }
        }
        await useWindow(page, "narrow", true);
        // A theme switch and a range change on the one-page view each add entries of that same view; Back skips them.
        await page.navigate(`${base}site/${SITE}?range=90d&tab=pages`);
        const opened = await here();
        await page.tapOn("a.page-row");
        await page.waitFor(
          `location.search.includes("page=")`,
          "the one-page view to switch the theme on",
        );
        const toggle = await page.evaluate<string>(
          `getComputedStyle(document.querySelector("a.theme.to-dark")).display === "none" ? "a.theme.to-light" : "a.theme.to-dark"`,
        );
        await page.tapOn(toggle);
        await page.waitFor(
          `location.pathname.startsWith("/site/") && location.search.includes("page=") && document.readyState === "complete"`,
          "the one-page view after the theme switch",
        );
        await page.tapOn('nav.in-row a[href*="range=7d"]');
        await page.waitFor(`location.search.includes("range=7d")`, "the one-page view at 7 days");
        await page.tapOn("header a.back");
        const skipped = await settle(opened);
        if (skipped !== null) failures.push(`after a theme switch and a range change: ${skipped}`);
        // Opened directly, with another origin before it in the tab: the link is followed.
        await page.navigate(`${base}site/${SITE}?range=90d&tab=pages`);
        await page.navigate("about:blank");
        await page.navigate(`${base}site/${SITE}?range=90d&page=%2F`);
        await page.tapOn("header a.back");
        await page.waitFor(`location.search.includes("tab=pages")`, "the Pages list");
        const direct = await here();
        if (direct !== `/site/${SITE}?range=90d&tab=pages`)
          failures.push(`opened directly: landed on ${direct}`);
        // The hit area.
        await page.navigate(`${base}site/${SITE}?range=90d&page=%2F`);
        const box = await page.box("header a.back");
        if (box.height < 44) failures.push(`the back link is ${box.height} px tall at 375 px`);
        return failureText(failures);
      } finally {
        await useWindow(page, "phone");
      }
    },
  },
  {
    id: "R152, R243",
    what: "on a site page and its one-page view, with the longest seeded site name, the mark, the switcher, the range control and the tools (CSV, Share view, theme) overlap in no pair, the mark, switcher and tools stay on one line and the range control stays inside the window, at every width from 700 to 1440 px in 20 px steps (R152)",
    async run(page, base) {
      type Box = { left: number; right: number; top: number; bottom: number };
      const probe = `(() => {
        const box = (sel) => {
          const el = document.querySelector(".site-header > " + sel);
          if (!el || !el.checkVisibility()) return null;
          const r = el.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
        };
        const parts = [".brand", ".switcher", ".range-control", "a.csv", "a.share", "a.theme"];
        return parts.map((sel) => [sel, box(sel)]);
      })()`;
      const failures: string[] = [];
      try {
        for (const path of [
          "site/tool.example.com",
          "site/new.example.com",
          "site/tool.example.com?page=%2F",
        ]) {
          for (let width = 700; width <= 1440; width += 20) {
            await page.send("Emulation.setDeviceMetricsOverride", {
              width,
              height: 900,
              deviceScaleFactor: 1,
              mobile: false,
            });
            await page.navigate(`${base}${path}`);
            const found = await page.evaluate<[string, Box | null][]>(probe);
            const shown = found.filter((f): f is [string, Box] => f[1] !== null);
            for (let i = 0; i < shown.length; i++) {
              for (let j = i + 1; j < shown.length; j++) {
                const first = shown[i];
                const second = shown[j];
                if (first === undefined || second === undefined) continue;
                const [an, a] = first;
                const [bn, b] = second;
                const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
                const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
                if (across > 0.5 && down > 0.5)
                  failures.push(
                    `${path} at ${width} px: ${an} and ${bn} overlap by ${Math.round(across)} px`,
                  );
              }
            }
            for (const [n, r] of shown)
              if (r.left < 0 || r.right > width)
                failures.push(`${path} at ${width} px: ${n} leaves the window`);
            const tops = shown.filter(([n]) => n !== ".range-control").map(([, r]) => r.top);
            if (tops.length > 0 && Math.max(...tops) - Math.min(...tops) > 24)
              failures.push(`${path} at ${width} px: row one wraps`);
          }
        }
        return failureText(failures);
      } finally {
        await useWindow(page, "phone");
      }
    },
  },
  {
    id: "R368",
    what: "with the newest run refused (V204), the notice sits in the band of every page under the header's rows; its token link opens the token page in a new tab with no referrer, is on the text's row from 700 px and on a line of its own at least 44 px tall on a phone; the status page's back link returns to the page whose foot opened it",
    async run(page, base) {
      const failures: string[] = [];
      const root = join(profile, "failed-store");
      mkdirSync(root, { recursive: true });
      const failing = await startPreview({ port: 0, root, now: SEED_NOW, failed: "V204" });
      try {
        const views = [
          "",
          `site/${SITE}`,
          `site/${SITE}?tab=pages`,
          `site/${SITE}?tab=health`,
          `site/${SITE}?page=%2F`,
        ];
        for (const [kind, width] of [
          ["narrow", 375],
          ["desktop", 1280],
        ] as const) {
          await useWindow(page, kind);
          for (const view of views) {
            await page.navigate(`${failing.url}${view}`);
            const seen = await page.evaluate<{
              inBand: boolean;
              href: string;
              target: string;
              rel: string;
              link: { top: number; bottom: number; height: number; left: number } | null;
              text: { top: number; bottom: number; right: number } | null;
            } | null>(`(() => {
              const tile = document.querySelector(".run-failed");
              if (!tile) return null;
              const a = tile.querySelector("a");
              const p = tile.querySelector("p");
              const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height, left: r.left, right: r.right }; };
              return { inBand: !!tile.closest("header.band"), href: a ? a.getAttribute("href") : "", target: a ? a.target : "", rel: a ? a.rel : "", link: a ? box(a) : null, text: p ? box(p) : null };
            })()`);
            const where = `${view || "/"} at ${width} px`;
            if (seen === null) {
              failures.push(`${where}: no notice`);
              continue;
            }
            if (!seen.inBand) failures.push(`${where}: the notice is not in the band`);
            if (
              seen.href !== TOKEN_PAGE ||
              seen.target !== "_blank" ||
              !seen.rel.split(" ").includes("noreferrer")
            )
              failures.push(`${where}: the link is ${seen.href} ${seen.target} ${seen.rel}`);
            const { link, text } = seen;
            if (link === null || text === null) continue;
            if (kind === "narrow") {
              if (link.top < text.bottom - 1)
                failures.push(`${where}: the link is not under the text`);
              if (link.height < 44) failures.push(`${where}: the link is ${link.height} px tall`);
            } else if (link.left < text.right || link.bottom < text.top || link.top > text.bottom) {
              failures.push(`${where}: the link is not on the text's row`);
            }
          }
        }
      } finally {
        await failing.stop();
      }
      // The way back, without script on the status page: the foot's link carries the page.
      await useWindow(page, "narrow");
      try {
        const start = `site/${SITE}?range=90d&tab=health`;
        await page.navigate(`${base}${start}`);
        await page.tapOn('footer a[href^="/status"]');
        await page.waitFor(`location.pathname === "/status"`, "Collection status");
        const words = await page.evaluate<string>(
          `document.querySelector("header a.back").textContent.trim()`,
        );
        if (words !== "Health") failures.push(`the back link reads ${words}`);
        const back = await page.box("header a.back");
        if (back.height < 44) failures.push(`the back link is ${back.height} px tall`);
        await page.tapOn("header a.back");
        await page.waitFor(
          `location.pathname.startsWith("/site/")`,
          "the page the status page was opened from",
        );
        const landed = await page.evaluate<string>(`location.pathname + location.search`);
        if (landed !== `/${start}`) failures.push(`the back link landed on ${landed}`);
      } finally {
        await useWindow(page, "phone");
      }
      return failureText(failures);
    },
  },
];

const started = performance.now();
const profile = mkdtempSync(join(tmpdir(), "vigia-touch-"));
let preview: Awaited<ReturnType<typeof startPreview>> | undefined;
let driver: Awaited<ReturnType<typeof launch>> | undefined;
// Set while the browser is still starting, so a signal then still ends it.
let stopBrowser: (() => Promise<void>) | undefined;
let failed = false;
let cleaning: Promise<void> | undefined;

/** Ends the browser and the server and removes the folder; once, however often it is asked for. */
function cleanUp(): Promise<void> {
  cleaning ??= (async () => {
    await stopBrowser?.();
    await preview?.stop();
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      console.error("touch: could not remove the temporary folder");
    }
  })();
  return cleaning;
}

const onSignal = () => void cleanUp().finally(() => process.exit(130));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) {
  process.once(signal, onSignal);
}
try {
  mkdirSync(join(profile, "browser"));
  mkdirSync(join(profile, "store"));
  // A fixed instant, mid-afternoon UTC, so that checks of today and of the last 24 hours do not
  // depend on the hour the run starts (past midnight no hour of today has ended).
  preview = await startPreview({ port: 0, root: join(profile, "store"), now: SEED_NOW });
  driver = await launch(browser, join(profile, "browser"), (stop) => {
    stopBrowser = stop;
  });
  await driver.page.send("Emulation.setDeviceMetricsOverride", {
    ...PHONE,
    deviceScaleFactor: 3,
    mobile: true,
  });
  await driver.page.send("Emulation.setTouchEmulationEnabled", {
    enabled: true,
    maxTouchPoints: 5,
  });
  for (const scenario of scenarios) {
    let seen: string | null;
    try {
      seen = await scenario.run(driver.page, preview.url);
    } catch (error) {
      seen = error instanceof Error ? error.message : "failed";
    }
    if (seen !== null) failed = true;
    console.log(resultLine(scenario.id, scenario.what, seen));
  }
} catch (error) {
  failed = true;
  console.error(`touch: ${error instanceof Error ? error.message : "failed"}`);
} finally {
  await cleanUp();
}
console.log(`touch: ${((performance.now() - started) / 1000).toFixed(1)} s`);
process.exit(failed ? 1 : 0);
