// Drives a site's screen on the seeded preview in a headless Chromium: with touch at 390 px and
// with keys at 1280 px (R50, R64 to R66, F2). One PASS or FAIL line per behaviour; exits 1 on a
// FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run site

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Preview, startPreview } from "../src/preview";
import { launch, type Page, pause } from "./browser";

const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 900 };
/** A range that is not the default, so keeping it shows. */
const RANGE = "?r=7d&back=1";
const SITE = "/sites/example.com";
/** Removed by the last check; nothing after it needs it. */
const GONE = "shop.example.com";
/** The snippet line the preview shows (its ingest origin is a placeholder). */
const SNIPPET = '<script defer src="https://count.example.com/count.js"></script>';

async function size(page: Page, wide: boolean): Promise<void> {
  const s = wide ? WIDE : PHONE;
  await page.send("Emulation.setDeviceMetricsOverride", {
    ...s,
    deviceScaleFactor: wide ? 1 : 2,
    mobile: !wide,
  });
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: !wide, maxTouchPoints: 5 });
}

const count = (page: Page, selector: string) =>
  page.evaluate<number>(
    `[...document.querySelectorAll(${JSON.stringify(selector)})].filter((el) => el.getClientRects().length > 0).length`,
  );
const focused = (page: Page) =>
  page.evaluate<string>(
    `(() => { const el = document.activeElement; return el ? el.tagName + "." + (el.closest("details")?.className ?? "") : ""; })()`,
  );

async function at(page: Page, path: string, what: string): Promise<void> {
  await page.waitFor(
    `location.pathname + location.search === ${JSON.stringify(path)} && document.readyState === "complete"`,
    what,
  );
}

type Check = { what: string; run: (page: Page, url: string) => Promise<string | null> };

const CHECKS: Check[] = [
  {
    what: "390 touch: the picker switches site and keeps the range",
    run: async (page, url) => {
      await size(page, false);
      await page.navigate(`${url}${SITE}${RANGE}`);
      await page.tapOn(".pick > summary");
      await page.waitFor(`document.querySelector(".pick").open`, "the picker to open");
      await page.tapOn('.pick-list a[href^="/sites/blog.example.com"]');
      await at(page, `/sites/blog.example.com${RANGE}`, "blog.example.com at the same range");
      return null;
    },
  },
  {
    what: "390 touch: Show more opens the pages in place, without scrolling",
    run: async (page, url) => {
      await page.navigate(`${url}${SITE}${RANGE}`);
      const before = await count(page, ".site-pages .cards > a");
      const box = await page.box(".site-pages .more");
      const y = await page.evaluate<number>("scrollY");
      await page.tap(box.x + box.width / 2, box.y + box.height / 2);
      await pause(100);
      const after = await count(page, ".site-pages .cards > a");
      const moved = (await page.evaluate<number>("scrollY")) - y;
      if (before !== 6) return `${before} pages before Show more`;
      if (after <= before) return `still ${after} pages after Show more`;
      return moved === 0 ? null : `the page scrolled by ${moved} px`;
    },
  },
  {
    what: "390 touch: Snippet opens and Copy copies the line",
    run: async (page, url) => {
      await page.send("Browser.grantPermissions", {
        origin: url,
        permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"],
      });
      await page.navigate(`${url}${SITE}${RANGE}`);
      await page.tapOn(".tools details:not(.rm) > summary");
      await page.tapOn(".tools .snip button");
      await page.waitFor(`document.querySelector(".snip button[data-copied]")`, "Copied");
      const held = await page.evaluate<string>("navigator.clipboard.readText()");
      return held === SNIPPET ? null : `the clipboard holds "${held}"`;
    },
  },
  {
    what: "1280 keys: Enter opens the picker; Escape closes it and gives the focus back",
    run: async (page, url) => {
      await size(page, true);
      await page.navigate(`${url}${SITE}${RANGE}`);
      await page.evaluate(`document.querySelector(".pick > summary").focus()`);
      await page.press("Enter", 13, "\r");
      await page.waitFor(`document.querySelector(".pick").open`, "Enter to open the picker");
      await page.press("Escape", 27);
      if (await page.evaluate<boolean>(`document.querySelector(".pick").open`)) {
        return "Escape left the picker open";
      }
      const on = await focused(page);
      return on === "SUMMARY.pick" ? null : `the focus is on ${on}`;
    },
  },
  {
    what: "1280 keys: Tab reaches Remove; it asks, and Keep it closes it",
    run: async (page, url) => {
      await page.navigate(`${url}${SITE}${RANGE}`);
      await page.evaluate(`document.querySelector(".tools details:not(.rm) > summary").focus()`);
      await page.press("Tab", 9);
      if ((await focused(page)) !== "SUMMARY.tool rm") return `Tab went to ${await focused(page)}`;
      await page.press("Enter", 13, "\r");
      await page.waitFor(`document.querySelector("details.rm").open`, "Enter to open Remove");
      const asks = await page.evaluate<string>(`document.querySelector("details.rm").innerText`);
      if (!asks.includes("Its counts are deleted")) return `Remove says "${asks}"`;
      await page.press("Tab", 9);
      if ((await focused(page)) !== "BUTTON.tool rm") return `Tab went to ${await focused(page)}`;
      await page.press("Tab", 9);
      await page.press("Enter", 13, "\r");
      await pause(100);
      const open = await page.evaluate<boolean>(`document.querySelector("details.rm").open`);
      if (open) return "Keep it left Remove open";
      const on = await focused(page);
      return on === "SUMMARY.tool rm" ? null : `after Keep it by key the focus is on ${on}`;
    },
  },
  {
    what: "390 touch: Keep it closes Remove and leaves no focus ring on its row",
    run: async (page, url) => {
      await size(page, false);
      await page.navigate(`${url}${SITE}${RANGE}`);
      await page.tapOn("details.rm > summary");
      await page.waitFor(`document.querySelector("details.rm").open`, "Remove to ask");
      await page.evaluate("document.activeElement.blur()");
      await page.tapOn("details.rm [data-keep]");
      await pause(100);
      if (await page.evaluate<boolean>(`document.querySelector("details.rm").open`)) {
        return "Keep it left Remove open";
      }
      const on = await focused(page);
      return on === "SUMMARY.tool rm" ? "a tap on Keep it moved the focus to the row" : null;
    },
  },
  {
    what: "no blocked script or style on a site's screen",
    run: async (page, url) => {
      await page.navigate(`${url}${SITE}`);
      const blocked = await page.evaluate<number>("window.__vigiaBlocked ?? -1");
      return blocked === 0 ? null : `${blocked} content security policy reports`;
    },
  },
  {
    what: "390 touch: Remove asks, then removes the site and lands Home at the range",
    run: async (page, url) => {
      await size(page, false);
      await page.navigate(`${url}/sites/${GONE}${RANGE}`);
      await page.tapOn("details.rm > summary");
      await page.waitFor(`document.querySelector("details.rm").open`, "Remove to ask");
      await page.tapOn("details.rm button.danger");
      await at(page, `/${RANGE}`, "Home at the same range");
      const listed = await page.evaluate<boolean>(
        `document.body.innerHTML.includes(${JSON.stringify(GONE)})`,
      );
      return listed ? `${GONE} is still listed` : null;
    },
  },
];

const browser = process.env.VIGIA_BROWSER;
if (browser === undefined || browser === "") {
  console.error("site: set VIGIA_BROWSER to the path of a Chromium browser");
  process.exit(2);
}

const profile = mkdtempSync(join(tmpdir(), "vigia-site-"));
let preview: Preview | undefined;
let stopBrowser: (() => Promise<void>) | undefined;
let failed = false;
try {
  mkdirSync(join(profile, "browser"));
  preview = await startPreview({ port: 0, root: profile, quiet: true });
  const driver = await launch(browser, join(profile, "browser"), (stop) => {
    stopBrowser = stop;
  });
  stopBrowser = driver.stop;
  await driver.page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.__vigiaBlocked = 0;
      document.addEventListener("securitypolicyviolation", () => { window.__vigiaBlocked += 1; });`,
  });
  for (const check of CHECKS) {
    let seen: string | null;
    try {
      seen = await check.run(driver.page, preview.url);
    } catch (error) {
      seen = error instanceof Error ? error.message : "failed";
    }
    if (seen !== null) failed = true;
    console.log(seen === null ? `PASS ${check.what}` : `FAIL ${check.what}: ${seen}`);
  }
} catch (error) {
  failed = true;
  console.error(`site: ${error instanceof Error ? error.message : "failed"}`);
} finally {
  await stopBrowser?.();
  await preview?.stop();
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
process.exit(failed ? 1 : 0);
