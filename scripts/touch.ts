// The behaviour checks of every screen script in one run and one browser (touch emulated at 390 px,
// mouse and keys at 1280 px, as each check says), then a sweep of every view: text contrast from the
// rendered colours (ancestor opacity counted) at both widths in both themes, and targets of at least
// 44 by 44 px at 390 px with touch. One PASS or FAIL line each; exits 1 on a FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run touch

import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  contrastFailures,
  SWEEP,
  summary,
  type TargetSample,
  type TextSample,
  targetFailures,
} from "./a11y";
import { launch, type Page } from "./browser";
import { chartScreen } from "./chart";
import { dayScreen } from "./day";
import { homeScreen } from "./home";
import { keptScreen } from "./kept";
import { linksScreen } from "./links";
import { motionScreen } from "./motion";
import { notifyScreen } from "./notify";
import { pageScreen } from "./page";
import { browserPath, removeProfile, runChecks, type Screen, WATCH_BLOCKED } from "./screen";
import { settingsScreen } from "./settings";
import { shellScreen } from "./shell";
import { siteScreen } from "./site";
import { sourceScreen } from "./source";
import { startStates, type Urls } from "./states";
import { show, sizeTo, THEMES, themeTo, VIEWS, type Width } from "./views";

// biome-ignore lint/suspicious/noExplicitAny: each screen has a context of its own.
const SCREENS: readonly Screen<any>[] = [
  shellScreen,
  chartScreen,
  homeScreen,
  dayScreen,
  pageScreen,
  siteScreen,
  sourceScreen,
  linksScreen,
  motionScreen,
  settingsScreen,
  notifyScreen,
  keptScreen,
];

const sweep = (page: Page) =>
  page.evaluate<{ texts: TextSample[]; targets: TargetSample[] }>(SWEEP, 15_000);

function line(what: string, found: readonly string[]): boolean {
  console.log(found.length === 0 ? `PASS ${what}` : `FAIL ${what}: ${summary(found)}`);
  return found.length === 0;
}

/** Contrast at both widths and themes, and targets at 390 with touch, for every view. */
async function sweepViews(page: Page, urls: Urls): Promise<boolean> {
  let passed = true;
  const contrast = new Map<string, string[]>();
  const targets = new Map<string, string[]>();
  for (const width of [390, 1280] as Width[]) {
    await sizeTo(page, width, width === 390 ? 2 : 1);
    for (const theme of THEMES) {
      await themeTo(page, theme);
      for (const view of VIEWS) {
        const seen = contrast.get(view.name) ?? [];
        contrast.set(view.name, seen);
        try {
          await show(page, view, urls);
          const drawn = await sweep(page);
          // A sweep that reads nothing proves nothing.
          if (drawn.texts.length === 0 || drawn.targets.length === 0) {
            seen.push(`${width} ${theme}: no text or no target read`);
          }
          seen.push(...contrastFailures(drawn.texts).map((f) => `${width} ${theme}: ${f}`));
          if (width === 390 && theme === "light")
            targets.set(view.name, targetFailures(drawn.targets));
        } catch (error) {
          seen.push(`${width} ${theme}: ${error instanceof Error ? error.message : "failed"}`);
        }
      }
    }
  }
  for (const view of VIEWS) {
    const where = `${view.name} (${view.frame})`;
    passed =
      line(`contrast: ${where}, 390 and 1280, light and dark`, contrast.get(view.name) ?? []) &&
      passed;
  }
  for (const view of VIEWS) {
    const where = `${view.name} (${view.frame})`;
    const found = targets.get(view.name) ?? ["not swept"];
    passed = line(`390 touch: every target of ${where} is at least 44 by 44 px`, found) && passed;
  }
  return passed;
}

const browser = browserPath("touch");
const started = performance.now();
const profile = mkdtempSync(join(tmpdir(), "vigia-touch-"));
let stopBrowser: (() => Promise<void>) | undefined;
let failed = false;
try {
  mkdirSync(join(profile, "browser"));
  const driver = await launch(browser, join(profile, "browser"), (stop) => {
    stopBrowser = stop;
  });
  stopBrowser = driver.stop;
  const page = driver.page;
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: WATCH_BLOCKED });
  for (const [i, screen] of SCREENS.entries()) {
    // Each screen gets what it drives fresh: some checks add or remove sites.
    const root = join(profile, `store-${i}`);
    mkdirSync(root);
    const run = await screen.start(root);
    try {
      if (!(await runChecks(page, screen, run.context, `${screen.name}: `))) failed = true;
    } finally {
      await run.stop();
    }
  }
  const root = join(profile, "store-views");
  mkdirSync(root);
  const states = await startStates(root);
  try {
    if (!(await sweepViews(page, states.urls))) failed = true;
  } finally {
    await states.stop();
  }
} catch (error) {
  failed = true;
  console.error(`touch: ${error instanceof Error ? error.message : "failed"}`);
} finally {
  await stopBrowser?.();
  removeProfile(profile, "touch");
}
console.log(`touch: ${((performance.now() - started) / 1000).toFixed(1)} s`);
process.exit(failed ? 1 : 0);
