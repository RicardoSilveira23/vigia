// A fast check of the pages on a touch screen (R241): the seeded preview, served in-process, is
// driven in a headless Chromium that emulates a phone, with real touch events over the DevTools
// protocol. One line per behaviour; exits 1 when one is broken.
//
//   VIGIA_BROWSER=<path of the browser> bun run touch

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startPreview } from "../src/preview";
import { launch, type Page, pause } from "./browser";
import {
  CARD_EXCEPTIONS,
  dragPoints,
  followedFinger,
  mismatchText,
  type RuleInfo,
  resultLine,
  type StyleRecord,
  styleMismatches,
  unguardedHoverRules,
  unmeasuredRoles,
} from "./touch-checks";

const browser = process.env.VIGIA_BROWSER;
if (browser === undefined || browser === "") {
  console.error("touch: VIGIA_BROWSER is not set");
  process.exit(2);
}

const SITE = "example.com";
const PHONE = { width: 393, height: 852 };
const DESKTOP = { width: 1280, height: 900 };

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
const ROW_SELECTOR =
  ":is(.site-row, .change-row, .top-row, .page-row, .hl-row, .status .rows li):not(.col-head)";

/**
 * The computed style of the elements of every role on the page in view (R256), as records without
 * the page and window size: what each element is, which property, and what it shows.
 */
const COLLECT = `((exceptions, rowSelector) => {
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
    // A card a list ends has no bottom padding: the list runs to the edge (docs/design.md, Parts > Card).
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
  for (const row of document.querySelectorAll(rowSelector)) {
    style("rows", row, ["minHeight", "paddingLeft", "paddingRight", "borderTopWidth"]);
    for (const figure of row.querySelectorAll(".c-visits, .c-views, .hl-num")) {
      style("row figures", figure, ["fontSize", "fontWeight", "textAlign"]);
    }
  }
  for (const trend of document.querySelectorAll("svg.row-trend")) {
    add("row trends", "height attribute", trend.getAttribute("height"), trend);
    add("row trends", "viewBox", trend.getAttribute("viewBox").split(" ").slice(2).join(" "), trend);
    if (trend.getClientRects().length > 0) add("row trends", "drawn height", round(trend.getBoundingClientRect().height), trend);
  }
  return out;
})(${JSON.stringify(CARD_EXCEPTIONS.map((x) => x.selector))}, ${JSON.stringify(ROW_SELECTOR)})`;

/** Every page whose elements of one role must look alike, at the phone size and at a desktop one. */
async function likeness(page: Page, base: string): Promise<string | null> {
  const records: StyleRecord[] = [];
  const sizes = [
    { viewport: "phone", size: PHONE, mobile: true, scale: 3 },
    { viewport: "desktop", size: DESKTOP, mobile: false, scale: 1 },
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
        const seen = await page.evaluate<Omit<StyleRecord, "viewport" | "page">[]>(COLLECT);
        const at = new URL(address);
        for (const record of seen) {
          records.push({ ...record, viewport, page: `${at.pathname}${at.search}` });
        }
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
      const different = new Set(readings).size;
      return followedFinger(readings)
        ? null
        : `${different} different readings over ${readings.length}, first "${readings[0]}", last "${readings[readings.length - 1]}"`;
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
    id: "R239",
    what: "a tap on a link that survives the page swap leaves no focus ring and no focus on the link",
    async run(page, base) {
      // A link whose address is still a link on the page it lands on (the tabs carry the range and
      // its end), so a script that moves focus to "the same link" would find it.
      const link = 'nav[aria-label="Range"] a.step.earlier';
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
    id: "R240",
    what: "the range menu closes on a tap outside it",
    async run(page, base) {
      await page.navigate(base);
      await page.waitFor(`document.querySelector("details.range-menu")`, "the range menu");
      await page.tapOn("details.range-menu > summary");
      await page.waitFor(`document.querySelector("details.range-menu").open`, "the menu to open");
      await page.tapOn("h1");
      await pause(150);
      const open = await page.evaluate<boolean>(
        `document.querySelector("details.range-menu").open`,
      );
      return open ? "the menu is still open after a tap on the heading" : null;
    },
  },
  {
    id: "R256",
    what: "elements of one role look alike",
    run: likeness,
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
  preview = await startPreview({ port: 0, root: join(profile, "store") });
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
