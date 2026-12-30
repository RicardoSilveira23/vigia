// What every screen script shares: its checks as data, so that `bun run touch` runs them all in one
// browser, and the command-line run of one script (`bun run shell`, `home`, `page`, `site`, `chart`).

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch, type Page } from "./browser";

/** One behaviour: null when it holds, else what was seen. */
export type Check<C> = { what: string; run: (page: Page, context: C) => Promise<string | null> };

/** A screen's checks and what they drive: the preview, or servers of their own. */
export interface Screen<C> {
  readonly name: string;
  /** Starts what the checks drive; `root` is an empty folder for its stores. */
  start(root: string): Promise<{ context: C; stop(): Promise<void> }>;
  readonly checks: readonly Check<C>[];
  /** Screenshots of the screen for comparing with the frames (`--shots <dir>`). */
  shots?(page: Page, context: C, dir: string): Promise<void>;
}

/** Counts the content security policy reports of each page in `window.__vigiaBlocked`. */
export const WATCH_BLOCKED = `window.__vigiaBlocked = 0;
  document.addEventListener("securitypolicyviolation", () => { window.__vigiaBlocked += 1; });`;

/** Runs every check of a screen in order, one PASS or FAIL line each; true when all pass. */
export async function runChecks<C>(
  page: Page,
  screen: Screen<C>,
  context: C,
  prefix = "",
): Promise<boolean> {
  let passed = true;
  for (const check of screen.checks) {
    await page.forgetTab();
    let seen: string | null;
    try {
      seen = await check.run(page, context);
    } catch (error) {
      seen = error instanceof Error ? error.message : "failed";
    }
    if (seen !== null) passed = false;
    console.log(
      seen === null ? `PASS ${prefix}${check.what}` : `FAIL ${prefix}${check.what}: ${seen}`,
    );
  }
  return passed;
}

/** The browser named by `VIGIA_BROWSER`; without one the run ends with exit code 2. */
export function browserPath(name: string): string {
  const browser = process.env.VIGIA_BROWSER;
  if (browser === undefined || browser === "") {
    console.error(`${name}: set VIGIA_BROWSER to the path of a Chromium browser`);
    process.exit(2);
  }
  return browser;
}

/**
 * Removes a run's temporary folder. A browser that is slow to let go of its profile (Windows locks
 * open files) leaves it behind with a note; the run's result does not change.
 */
export function removeProfile(profile: string, name: string): void {
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    console.error(`${name}: could not remove ${profile}; the system clears it later`);
  }
}

/** One screen script run from the command line: exits 1 on a FAIL, 2 without a browser. */
export async function runScreen<C>(screen: Screen<C>): Promise<never> {
  const browser = browserPath(screen.name);
  const shotsAt = process.argv.indexOf("--shots");
  const shotDir = shotsAt > 0 ? process.argv[shotsAt + 1] : undefined;
  const profile = mkdtempSync(join(tmpdir(), `vigia-${screen.name}-`));
  let stopServers: (() => Promise<void>) | undefined;
  let stopBrowser: (() => Promise<void>) | undefined;
  let failed = false;
  try {
    mkdirSync(join(profile, "browser"));
    mkdirSync(join(profile, "store"));
    const started = await screen.start(join(profile, "store"));
    stopServers = started.stop;
    const driver = await launch(browser, join(profile, "browser"), (stop) => {
      stopBrowser = stop;
    });
    stopBrowser = driver.stop;
    await driver.page.send("Page.addScriptToEvaluateOnNewDocument", { source: WATCH_BLOCKED });
    if (!(await runChecks(driver.page, screen, started.context))) failed = true;
    if (shotDir !== undefined && screen.shots !== undefined) {
      await screen.shots(driver.page, started.context, shotDir);
    }
  } catch (error) {
    failed = true;
    console.error(`${screen.name}: ${error instanceof Error ? error.message : "failed"}`);
  } finally {
    await stopBrowser?.();
    await stopServers?.();
    removeProfile(profile, `${screen.name}`);
  }
  process.exit(failed ? 1 : 0);
}
