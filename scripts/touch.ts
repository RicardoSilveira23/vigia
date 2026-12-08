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
  dragPoints,
  followedFinger,
  type RuleInfo,
  resultLine,
  unguardedHoverRules,
} from "./touch-checks";

const browser = process.env.VIGIA_BROWSER;
if (browser === undefined || browser === "") {
  console.error("touch: VIGIA_BROWSER is not set");
  process.exit(2);
}

const SITE = "example.com";
const PHONE = { width: 393, height: 852 };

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
