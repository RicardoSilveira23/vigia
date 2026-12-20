// Drives one page's screen on the seeded preview in a headless Chromium: with touch at 390 px
// and with mouse and keys at 1280 px (R45, R58, F3). One PASS or FAIL line per behaviour; exits 1
// on a FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run page [--shots <dir>]
//
// `--shots <dir>` also writes the screen at both widths in both themes, for comparing with F3
// in tests/visual/frames/.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Preview, startPreview } from "../src/preview";
import type { Page } from "./browser";
import { runScreen, type Screen, type Check as ScreenCheck } from "./screen";

const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 900 };
/** A page of the seeded preview, at a range that is not the default. */
const PAGE = "/sites/example.com/pages/docs/start";
const RANGE = "?r=7d&back=1";
const SITE = `/sites/example.com${RANGE}`;

async function size(page: Page, wide: boolean): Promise<void> {
  const s = wide ? WIDE : PHONE;
  await page.send("Emulation.setDeviceMetricsOverride", {
    ...s,
    deviceScaleFactor: wide ? 1 : 2,
    mobile: !wide,
  });
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: !wide, maxTouchPoints: 5 });
}

async function scheme(page: Page, value: "light" | "dark"): Promise<void> {
  await page.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value },
      { name: "prefers-reduced-motion", value: "reduce" },
    ],
  });
}

const readout = (page: Page) =>
  page.evaluate<string>(`document.querySelector(".readout").textContent`);
const shown = (page: Page, selector: string) =>
  page.evaluate<boolean>(
    `[...document.querySelectorAll(${JSON.stringify(selector)})].some((el) => el.getClientRects().length > 0)`,
  );

/** The middle of bar `i` on screen. */
async function barPoint(page: Page, i: number): Promise<{ x: number; y: number }> {
  const box = await page.box(".chart");
  const n = await page.evaluate<number>(`document.querySelectorAll(".chart g.b").length`);
  return { x: box.x + ((i + 0.5) / n) * box.width, y: box.y + box.height - 4 };
}

async function landedOnSite(page: Page): Promise<string | null> {
  await page.waitFor(
    `location.pathname + location.search === ${JSON.stringify(SITE)} && document.readyState === "complete"`,
    "the site's screen at the same range",
  );
  return null;
}

type Check = ScreenCheck<string>;

const CHECKS: Check[] = [
  {
    what: "390 touch: the header has the back arrow, no mark; the last hit sits under the change",
    run: async (page, url) => {
      await size(page, false);
      await scheme(page, "light");
      await page.navigate(`${url}${PAGE}${RANGE}`);
      if (await shown(page, ".head .home-mark")) return "the mark shows on a page's screen";
      if (!(await shown(page, ".head .icon-btn"))) return "no back arrow";
      if (await shown(page, ".head .live")) return "the last hit shows in the phone header";
      if (!(await shown(page, ".lines .live"))) return "no last hit under the change line";
      if (!(await shown(page, ".lines .pv"))) return "no page views line";
      return null;
    },
  },
  {
    what: "390 touch: a tapped bar reads its visits and page views",
    run: async (page, url) => {
      await page.navigate(`${url}${PAGE}${RANGE}`);
      const p = await barPoint(page, 2);
      await page.tap(p.x, p.y);
      const seen = await readout(page);
      return /· [\d,]+ visits? · [\d,]+ page views?$/.test(seen) ? null : `reads "${seen}"`;
    },
  },
  {
    what: "390 touch: back returns to the site at the same range",
    run: async (page, url) => {
      await page.navigate(`${url}${PAGE}${RANGE}`);
      await page.tapOn(".head .icon-btn");
      return landedOnSite(page);
    },
  },
  {
    what: "1280 keys: arrow keys read visits and page views; the last hit is in the header",
    run: async (page, url) => {
      await size(page, true);
      await scheme(page, "dark");
      await page.navigate(`${url}${PAGE}${RANGE}`);
      if (!(await shown(page, ".head .live"))) return "no last hit in the header";
      if (await shown(page, ".lines .live")) return "the last hit shows twice";
      await page.evaluate(`document.querySelector(".chart").focus()`);
      await page.press("ArrowLeft", 37);
      const seen = await readout(page);
      return /· [\d,]+ visits? · [\d,]+ page views?$/.test(seen) ? null : `reads "${seen}"`;
    },
  },
  {
    what: "1280 mouse: back returns to the site at the same range",
    run: async (page, url) => {
      await page.navigate(`${url}${PAGE}${RANGE}`);
      const box = await page.box(".head .icon-btn");
      await page.click(box.x + box.width / 2, box.y + box.height / 2);
      return landedOnSite(page);
    },
  },
  {
    what: "no blocked script or style on the page's screen",
    run: async (page, url) => {
      await page.navigate(`${url}${PAGE}`);
      const blocked = await page.evaluate<number>("window.__vigiaBlocked ?? -1");
      return blocked === 0 ? null : `${blocked} content security policy reports`;
    },
  },
];

async function shots(page: Page, url: string, dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  for (const wide of [false, true]) {
    await size(page, wide);
    for (const theme of ["light", "dark"] as const) {
      await scheme(page, theme);
      await page.navigate(`${url}${PAGE}`);
      await page.evaluate("document.fonts.ready.then(() => true)");
      const shot = (await page.send("Page.captureScreenshot", { format: "png" }, 20_000)) as {
        data: string;
      };
      const file = join(dir, `page-${wide ? 1280 : 390}-${theme}.png`);
      writeFileSync(file, Buffer.from(shot.data, "base64"));
    }
  }
}

/** One page's screen on the seeded preview. */
export const pageScreen: Screen<string> = {
  name: "page",
  async start(root) {
    const preview: Preview = await startPreview({ port: 0, root, quiet: true });
    return { context: preview.url, stop: () => preview.stop() };
  },
  checks: CHECKS,
  shots,
};

if (import.meta.main) await runScreen(pageScreen);
