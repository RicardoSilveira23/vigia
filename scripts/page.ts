// Drives one page's screen on the seeded preview in a headless Chromium: with touch at 390 px
// and with mouse and keys at 1280 px (R45, R58, R413, F3, P1). One PASS or FAIL line per behaviour; exits 1
// on a FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run page [--shots <dir>]
//
// `--shots <dir>` also writes the screen at both widths in both themes, for comparing with F3
// in tests/visual/frames/ and P1.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "./browser";
import { runScreen, type Screen, type Check as ScreenCheck } from "./screen";
import { startStates, type Urls } from "./states";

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

type Check = ScreenCheck<Urls>;

const CHECKS: Check[] = [
  {
    what: "390 touch: the header has the back arrow, no mark; the last hit sits under the change",
    run: async (page, { normal: url }) => {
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
    what: "390 touch: a tapped bar reads its visits and page views, then what happened that day",
    run: async (page, { normal: url }) => {
      await page.navigate(`${url}${PAGE}${RANGE}`);
      const p = await barPoint(page, 2);
      await page.tap(p.x, p.y);
      const seen = await readout(page);
      return /· [\d,]+ visits? · [\d,]+ page views? · Newsletter sent$/.test(seen)
        ? null
        : `reads "${seen}"`;
    },
  },
  {
    what: "390 touch: back returns to the site at the same range",
    run: async (page, { normal: url }) => {
      await page.navigate(`${url}${PAGE}${RANGE}`);
      await page.tapOn(".head .icon-btn");
      return landedOnSite(page);
    },
  },
  {
    what: "1280 keys: arrow keys read visits and page views; the last hit is in the header",
    run: async (page, { normal: url }) => {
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
    run: async (page, { normal: url }) => {
      await page.navigate(`${url}${PAGE}${RANGE}`);
      const box = await page.box(".head .icon-btn");
      await page.click(box.x + box.width / 2, box.y + box.height / 2);
      return landedOnSite(page);
    },
  },
  {
    what: "both widths: the first list is open and the others open in place on the phone; wide, all are open side by side",
    run: async (page, { normal: url }) => {
      const lists = () =>
        page.evaluate<{ top: number; left: number; right: number }[]>(
          `[...document.querySelectorAll(".panels .rows")].filter((l) => l.getClientRects().length > 0).map((l) => {
            const b = l.closest("section").getBoundingClientRect(); return { top: Math.round(b.top), left: b.left, right: b.right }; })`,
        );
      await size(page, false);
      await page.navigate(`${url}${PAGE}`);
      if ((await lists()).length !== 1) return `${(await lists()).length} lists open at first`;
      await page.evaluate(
        `document.querySelector("#fold-country").scrollIntoView({ block: "center" })`,
      );
      await page.tapOn("#fold-country");
      await page.waitFor(
        `document.querySelector("#fold-country").closest("section").querySelector(".rows").getClientRects().length > 0`,
        "a tap to open Countries",
      );
      await size(page, true);
      await page.navigate(`${url}${PAGE}`);
      const wide = await lists();
      if (wide.length !== 3) return `wide: ${wide.length} lists open`;
      const row = wide.every(
        (l, i) => l.top === wide[0]?.top && l.left >= (wide[i - 1]?.right ?? 0),
      );
      return row ? null : "wide: the lists are not side by side";
    },
  },
  {
    what: "320 to 1440 px: just after an upgrade nothing is wider than the window and no heading wraps",
    run: async (page, { upgraded }) => {
      for (const width of [320, 360, 390, 600, 768, 879, 880, 960, 1024, 1280, 1440]) {
        await page.send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 900,
          deviceScaleFactor: 1,
          mobile: width < 880,
        });
        await page.navigate(`${upgraded}${PAGE}`);
        const wrapped = await page.evaluate<number>(
          `[...document.querySelectorAll(".panel .sec-h")].filter((h) =>
            h.getBoundingClientRect().height > 1.6 * parseFloat(getComputedStyle(h).fontSize)).length`,
        );
        if (wrapped > 0) return `${width} px: ${wrapped} headings on two lines`;
        const over = await page.evaluate<number>(
          "document.documentElement.scrollWidth - document.documentElement.clientWidth",
        );
        if (over > 0) return `${width} px: ${over} px too wide`;
      }
      return null;
    },
  },
  {
    what: "no blocked script or style on the page's screen",
    run: async (page, { normal: url }) => {
      await page.navigate(`${url}${PAGE}`);
      const blocked = await page.evaluate<number>("window.__vigiaBlocked ?? -1");
      return blocked === 0 ? null : `${blocked} content security policy reports`;
    },
  },
];

async function shots(page: Page, { normal: url }: Urls, dir: string): Promise<void> {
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

/** One page's screen on the seeded preview, and just after an upgrade. */
export const pageScreen: Screen<Urls> = {
  name: "page",
  async start(root) {
    const { urls, stop } = await startStates(root);
    return { context: urls, stop };
  },
  checks: CHECKS,
  shots,
};

if (import.meta.main) await runScreen(pageScreen);
