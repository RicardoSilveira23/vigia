// Drives the seeded preview's shell in a headless Chromium: with touch at 390 px and with mouse
// and keys at 1280 px (R54, R46, R52, the 44 px targets and the nav selection, Add site R49). One PASS or FAIL
// line per behaviour; exits 1 on a FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run shell [--shots <dir>]
//
// `--shots <dir>` also writes a screenshot of every screen at both widths in both themes, for
// comparing with the frames in tests/visual/frames/.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Preview, startPreview } from "../src/preview";
import type { Page } from "./browser";
import { runScreen, type Screen, type Check as ScreenCheck } from "./screen";

const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 900 };
/** The selected nav colour per theme (tokens.css --nav-on). */
const NAV_ON = { light: "rgb(138, 90, 16)", dark: "rgb(226, 169, 85)" } as const;
/** The page ground per theme (tokens.css --ground). */
const GROUND = { light: "rgb(244, 244, 245)", dark: "rgb(17, 18, 20)" } as const;

/** Home, a site, a page and a source: the screens that step back to an earlier range. */
const STEPPED = [
  "/",
  "/sites/example.com",
  "/sites/example.com/pages/docs/start",
  "/sites/example.com/referrer?name=Google",
] as const;

type Scheme = "light" | "dark";

async function size(page: Page, wide: boolean): Promise<void> {
  const s = wide ? WIDE : PHONE;
  await page.send("Emulation.setDeviceMetricsOverride", {
    ...s,
    deviceScaleFactor: wide ? 1 : 2,
    mobile: !wide,
  });
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: !wide, maxTouchPoints: 5 });
}

async function scheme(page: Page, value: Scheme): Promise<void> {
  await page.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value },
      { name: "prefers-reduced-motion", value: "reduce" },
    ],
  });
}

const ground = (page: Page) =>
  page.evaluate<string>("getComputedStyle(document.body).backgroundColor");

type Check = ScreenCheck<string>;

/** Every nav link and header control shown at this width is at least 44 by 44 px. */
async function targets(page: Page): Promise<string | null> {
  const small = await page.evaluate<string[]>(`[...document.querySelectorAll(
      ".tabbar a, .rail a, .home-mark, .icon-btn, .tbtn")]
    .filter((el) => el.getClientRects().length > 0)
    .map((el) => [el, el.getBoundingClientRect()])
    .filter(([, r]) => r.width < 44 || r.height < 44)
    .map(([el, r]) => (el.textContent.trim() || el.className) + " " + Math.round(r.width) + "x" + Math.round(r.height))`);
  return small.length === 0 ? null : `under 44 px: ${small.join(", ")}`;
}

/** The selected item is coloured whole, the others are not, and nothing is underlined. */
async function selection(page: Page, nav: string, theme: Scheme): Promise<string | null> {
  const seen = await page.evaluate<{ on: string[]; off: string[]; lines: string[] }>(`(() => {
    const links = [...document.querySelectorAll(${JSON.stringify(`${nav} a`)})];
    const colour = (el) => getComputedStyle(el).color;
    const lines = links.flatMap((a) => [a, ...a.querySelectorAll("*")]).filter((el) => {
      const s = getComputedStyle(el);
      return s.textDecorationLine !== "none" || (s.boxShadow !== "none" && s.boxShadow !== "") ||
        parseFloat(s.borderBottomWidth) > 0;
    }).map((el) => el.tagName);
    const on = links.filter((a) => a.getAttribute("aria-current") === "page");
    const icon = on.map((a) => getComputedStyle(a.querySelector("svg")).stroke);
    return { on: [...on.map(colour), ...icon], off: links.filter((a) => !on.includes(a)).map(colour), lines };
  })()`);
  const want = NAV_ON[theme];
  if (seen.on.length !== 2) return `expected one selected item, saw ${seen.on.length / 2}`;
  if (seen.on.some((c) => c !== want))
    return `selected item is ${seen.on.join(", ")}, want ${want}`;
  if (seen.off.some((c) => c === want)) return "an unselected item has the selected colour";
  if (seen.lines.length > 0) return `underline or line on ${seen.lines.join(", ")}`;
  return null;
}

const CHECKS: Check[] = [
  {
    what: "390 touch: header and tab bar targets are at least 44 px; no rail",
    run: async (page, url) => {
      await size(page, false);
      await scheme(page, "light");
      await page.navigate(`${url}/`);
      const rail = await page.evaluate<boolean>(
        `document.querySelector(".rail").getClientRects().length > 0`,
      );
      if (rail) return "the rail shows on the phone";
      return targets(page);
    },
  },
  {
    what: "#371: 390 touch: the tab bar is one 48 px row with a 4 px edge, and the last row clears it",
    run: async (page, url) => {
      await size(page, false);
      await scheme(page, "dark");
      await page.navigate(`${url}/`);
      const seen = await page.evaluate<{ bar: number; item: number; gap: number }>(`(() => {
        const bar = document.querySelector(".tabbar").getBoundingClientRect();
        const item = document.querySelector(".tabbar a").getBoundingClientRect();
        scrollTo(0, document.documentElement.scrollHeight);
        const rows = [...document.querySelectorAll("main *")].filter((el) => el.checkVisibility() && el.getClientRects().length > 0);
        const last = Math.max(...rows.map((el) => el.getBoundingClientRect().bottom));
        return { bar: bar.height, item: item.height, gap: bar.top - last };
      })()`);
      if (seen.item !== 48) return `a tab is ${seen.item} px tall`;
      if (seen.bar !== 56) return `the bar is ${seen.bar} px tall without a safe area`;
      if (seen.gap < 0) return `the bar covers the last ${-seen.gap} px of the page`;
      return null;
    },
  },
  {
    what: "390 touch: the selected tab is coloured whole, no underline, on every screen",
    run: async (page, url) => {
      for (const [path, theme] of [
        ["/", "light"],
        ["/sites/example.com", "dark"],
        ["/add", "light"],
      ] as const) {
        await scheme(page, theme);
        await page.navigate(`${url}${path}`);
        const fault = await selection(page, ".tabbar", theme);
        if (fault !== null) return `${path} ${theme}: ${fault}`;
      }
      return null;
    },
  },
  {
    what: "390 touch: the theme follows the device, a tap switches it and it holds across pages",
    run: async (page, url) => {
      await page.navigate(`${url}/`);
      await page.evaluate("localStorage.clear()");
      await scheme(page, "dark");
      await page.navigate(`${url}/`);
      if ((await ground(page)) !== GROUND.dark) return "a dark device does not get the dark theme";
      await page.tapOn(".tbtn");
      if ((await ground(page)) !== GROUND.light) return "a tap did not switch to light";
      const label = await page.evaluate<string>(
        `document.querySelector(".tbtn").getAttribute("aria-label")`,
      );
      if (label !== "Switch to dark theme") return `the button says "${label}" after the tap`;
      const kept = await page.evaluate<string>(`localStorage.getItem("vigia-theme") ?? "nothing"`);
      if (!kept.includes('"theme":"light"')) return `the page kept ${kept} after the tap`;
      // On to the next page as a person goes: a tap on the tab bar.
      await page.tapOn('.tabbar a[href="/add"]');
      await landed(page, "/add");
      if ((await ground(page)) !== GROUND.light) {
        const now = await page.evaluate<string>(`localStorage.getItem("vigia-theme") ?? "nothing"`);
        return `the switch did not hold on the next page (it keeps ${now})`;
      }
      await scheme(page, "light");
      await page.navigate(`${url}/`);
      if ((await ground(page)) !== GROUND.light) return "a light device does not get light";
      await scheme(page, "dark");
      await page.waitFor(
        `getComputedStyle(document.body).backgroundColor === ${JSON.stringify(GROUND.dark)}`,
        "the theme to follow the device",
      );
      // The light pick was made against a dark device that has since turned: it stays forgotten.
      await page.navigate(`${url}/add`);
      if ((await ground(page)) !== GROUND.dark) return "an old pick came back on a dark device";
      return null;
    },
  },
  {
    what: "390 touch: a tapped header button keeps its rest background (no hover left behind)",
    run: async (page, url) => {
      await scheme(page, "light");
      await page.navigate(`${url}/`);
      await page.evaluate("localStorage.clear()");
      await page.navigate(`${url}/`);
      const background = () =>
        page.evaluate<string>(`getComputedStyle(document.querySelector(".tbtn")).backgroundColor`);
      const rest = await background();
      await page.tapOn(".tbtn");
      const tapped = await background();
      await page.tapOn(".tbtn");
      return tapped === rest ? null : `after a tap it is ${tapped}, at rest ${rest}`;
    },
  },
  {
    what: "#375: 1280 mouse: names keep a plain hyphen (no tabular figures); counts stay tabular",
    run: async (page, url) => {
      await size(page, true);
      await page.navigate(`${url}/sites/example.com`);
      const seen = await page.evaluate<{
        names: string[];
        counts: string[];
        hyphen: number[];
      }>(`(() => {
        const style = (sel) => [...document.querySelectorAll(sel)].map((el) => getComputedStyle(el).fontVariantNumeric);
        const width = (el, text) => { const s = document.createElement("span"); s.textContent = text; el.append(s); const w = s.getBoundingClientRect().width; s.remove(); return w; };
        const name = document.querySelector(".row .nm strong");
        return { names: style(".row .nm strong, .brow .nm, h1"), counts: style(".v"),
          hyphen: [width(name, "-"), width(name, "0")] };
      })()`);
      const tabular = seen.names.filter((v) => v !== "normal");
      if (tabular.length > 0) return `${tabular.length} names use ${tabular[0]}`;
      if (seen.counts.some((v) => v !== "tabular-nums")) return "a count lost its tabular figures";
      // A tabular set may give the hyphen the width of a figure.
      const [hyphen = 0, figure = 0] = seen.hyphen;
      if (hyphen >= figure * 0.9)
        return `a hyphen in a name is ${hyphen.toFixed(1)} px, a figure ${figure.toFixed(1)} px`;
      return null;
    },
  },
  {
    what: "#380: 1280 mouse: text follows the browser's default font size; controls keep their size",
    run: async (page, url) => {
      await size(page, true);
      await page.send("Page.setFontSizes", { fontSizes: { standard: 20 } });
      try {
        await page.navigate(`${url}/`);
        const seen = await page.evaluate<{ body: number; mark: number }>(`({
          body: parseFloat(getComputedStyle(document.body).fontSize),
          mark: document.querySelector(".brand svg, header svg").getBoundingClientRect().width,
        })`);
        if (Math.abs(seen.body - 18.75) > 0.01)
          return `body text is ${seen.body} px at a 20 px default, not 18.75`;
        if (Math.abs(seen.mark - 28) > 0.5) return `the mark is ${seen.mark} px, not 28`;
        return null;
      } finally {
        await page.send("Page.setFontSizes", { fontSizes: { standard: 16 } });
      }
    },
  },
  {
    what: "1280 mouse: rail of 208 px, targets at least 44 px, no tab bar",
    run: async (page, url) => {
      await size(page, true);
      await scheme(page, "light");
      await page.navigate(`${url}/`);
      const shown = await page.evaluate<{ rail: number; bar: boolean }>(`({
        rail: document.querySelector(".rail").getBoundingClientRect().width,
        bar: document.querySelector(".tabbar").getClientRects().length > 0 })`);
      if (shown.rail !== 208) return `the rail is ${shown.rail} px wide`;
      if (shown.bar) return "the tab bar shows on the desktop";
      return targets(page);
    },
  },
  {
    what: "1280 mouse: the selected rail item is coloured whole, no underline, both themes",
    run: async (page, url) => {
      for (const [path, theme] of [
        ["/", "dark"],
        ["/sites/example.com/pages/", "light"],
        ["/add", "dark"],
      ] as const) {
        await scheme(page, theme);
        await page.navigate(`${url}${path}`);
        const fault = await selection(page, ".rail nav", theme);
        if (fault !== null) return `${path} ${theme}: ${fault}`;
      }
      return null;
    },
  },
  {
    what: "1280 mouse and keys: a click and the Enter key each switch the theme",
    run: async (page, url) => {
      await page.navigate(`${url}/`);
      await page.evaluate("localStorage.clear()");
      await scheme(page, "light");
      await page.navigate(`${url}/`);
      const box = await page.box(".tbtn");
      await page.click(box.x + box.width / 2, box.y + box.height / 2);
      if ((await ground(page)) !== GROUND.dark) return "a click did not switch to dark";
      await page.evaluate(`document.querySelector(".tbtn").focus()`);
      await page.press("Enter", 13, "\r");
      if ((await ground(page)) !== GROUND.light) return "Enter did not switch back to light";
      return null;
    },
  },
  {
    what: "#420: 320 to 1440 px: a screen stepped back is no wider than the window; the lengths and Back to today take 44 px of touch on one row",
    run: async (page, url) => {
      for (const width of [320, 340, 359, 360, 390, 600, 768, 879, 880, 1024, 1280, 1440]) {
        await page.send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 900,
          deviceScaleFactor: 1,
          mobile: width < 880,
        });
        for (const path of STEPPED) {
          for (const range of ["r=7d", "r=30d", "r=12m"]) {
            const address = `${path}${path.includes("?") ? "&" : "?"}${range}&back=1`;
            await page.navigate(`${url}${address}`);
            const seen = await page.evaluate<{
              wide: number;
              row: number;
              small: string[];
            }>(`(() => {
              const root = document.documentElement;
              const links = [...document.querySelectorAll(".tabs a")];
              // The touch target, which may reach past the box: what a finger hits just inside 22 px from the middle.
              const small = links.filter((a) => {
                const r = a.getBoundingClientRect();
                const x = r.x + r.width / 2, y = r.y + r.height / 2;
                return ![[0, -21.5], [0, 21.5], [-21.5, 0], [21.5, 0]]
                  .every(([dx, dy]) => document.elementFromPoint(x + dx, y + dy) === a);
              }).map((a) => a.textContent);
              if (links.length !== 4) small.push(links.length + " links");
              return { wide: root.scrollWidth - Math.min(root.clientWidth, ${width}),
                row: document.querySelector(".tabs").getBoundingClientRect().height, small };
            })()`);
            const where = `${width} px, ${address}`;
            if (seen.wide > 0) return `${where}: ${seen.wide} px too wide`;
            if (seen.small.length > 0) return `${where}: under 44 px: ${seen.small.join(", ")}`;
            if (seen.row !== 44) return `${where}: the row is ${seen.row} px high`;
          }
        }
      }
      return null;
    },
  },
  {
    what: "no request to another origin and no blocked script or style on any screen",
    run: async (page, url) => {
      for (const path of ["/", "/sites/example.com", "/sites/example.com/pages/blog", "/add"]) {
        await page.navigate(`${url}${path}`);
        const seen = await page.evaluate<{ blocked: number; foreign: string[] }>(`({
          blocked: window.__vigiaBlocked ?? -1,
          foreign: performance.getEntriesByType("resource").map((e) => e.name)
            .filter((n) => !n.startsWith(location.origin)) })`);
        if (seen.blocked !== 0) return `${path}: ${seen.blocked} content security policy reports`;
        if (seen.foreign.length > 0) return `${path}: fetched ${seen.foreign.join(", ")}`;
      }
      return null;
    },
  },
];

/** The Add site field's state: the note under it, the focus and the value. */
const fieldState = (page: Page) =>
  page.evaluate<{ err: string; hint: boolean; focus: string; value: string; invalid: string }>(`({
    err: document.querySelector(".field .err")?.textContent ?? "",
    hint: document.querySelector(".field .hint") !== null,
    focus: document.activeElement?.id ?? "",
    value: document.querySelector("#host")?.value ?? "",
    invalid: document.querySelector("#host")?.getAttribute("aria-invalid") ?? "" })`);

/** A refused name is back: the browser focuses its field (autofocus) a moment after the error shows. */
const REFUSED = `document.querySelector(".field .err") && document.activeElement.id === "host"`;

/** Waits for the page at a path to finish loading after a submit. */
async function landed(page: Page, path: string): Promise<void> {
  await page.waitFor(
    `location.pathname === ${JSON.stringify(path)} && document.readyState === "complete"`,
    `landing on ${path}`,
  );
}

/** What the clipboard holds, read with the page's permission. */
const clipboard = (page: Page) => page.evaluate<string>("navigator.clipboard.readText()");

/** The snippet line the preview shows (its ingest origin is a placeholder). */
const SNIPPET = '<script defer src="https://count.example.com/count.js"></script>';

async function grantClipboard(page: Page, url: string): Promise<void> {
  await page.send("Browser.grantPermissions", {
    origin: url,
    permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"],
  });
}

const ADD_CHECKS: Check[] = [
  {
    what: "390 touch: a bad name shows the error in place of the hint; a good one leads to the snippet; Copy works",
    run: async (page, url) => {
      await size(page, false);
      await scheme(page, "light");
      await grantClipboard(page, url);
      await page.navigate(`${url}/add`);
      await page.tapOn("#host");
      if ((await fieldState(page)).focus !== "host") return "a tap on the field does not focus it";
      await page.type("https://cork-oak.example/posts");
      await page.tapOn(".form .btn");
      await page.waitFor(REFUSED, "the error, its field in focus");
      const bad = await fieldState(page);
      if (bad.err !== "Use the hostname only, without https:// or a path: cork-oak.example")
        return `error says "${bad.err}"`;
      if (bad.hint) return "the hint still shows beside the error";
      if (bad.invalid !== "true") return "the field is not marked invalid";
      if (bad.focus !== "host") return "the field does not have the focus after the error";
      if (bad.value !== "https://cork-oak.example/posts") return "the typed text was lost";
      await page.evaluate(`document.querySelector("#host").select()`);
      await page.type("cork-oak.example");
      await page.tapOn(".form .btn");
      await landed(page, "/add/snippet/cork-oak.example");
      const shown = await page.evaluate<{
        code: string;
        scrolls: boolean;
        overflow: boolean;
      }>(`(() => {
        const code = document.querySelector(".snip code");
        return { code: code.textContent, scrolls: code.scrollWidth > code.clientWidth,
          overflow: document.documentElement.scrollWidth > innerWidth };
      })()`);
      if (shown.code !== SNIPPET) return `the snippet is "${shown.code}"`;
      if (!shown.scrolls) return "the code box does not scroll sideways at 390 px";
      if (shown.overflow) return "the page scrolls sideways at 390 px";
      const small = await targets(page);
      if (small !== null) return small;
      // A tap leaves no hover background behind on Copy or Add another.
      const backgrounds = () =>
        page.evaluate<string[]>(`[".snip button", ".btns .btn.alt"].map((sel) =>
          getComputedStyle(document.querySelector(sel)).backgroundColor)`);
      const rest = await backgrounds();
      await page.evaluate(`document.querySelector(".btns .btn.alt")
        .addEventListener("click", (e) => e.preventDefault(), { once: true })`);
      await page.tapOn(".btns .btn.alt");
      await page.tapOn(".snip button");
      const tapped = await backgrounds();
      if (tapped.join() !== rest.join())
        return `after a tap Copy and Add another are ${tapped.join(" / ")}, at rest ${rest.join(" / ")}`;
      await page.waitFor(`document.querySelector(".snip button[data-copied]")`, "Copied");
      const said = await page.evaluate<string>(
        `document.querySelector("[data-copy-status]").textContent`,
      );
      if (said !== "Snippet copied") return `the status says "${said}"`;
      const held = await clipboard(page);
      if (held !== SNIPPET) return `the clipboard holds "${held}"`;
      return null;
    },
  },
  {
    what: "1280 mouse and keys: Tab reaches the field with a focus ring, Enter submits, a listed name is refused, Copy by key",
    run: async (page, url) => {
      await size(page, true);
      await scheme(page, "dark");
      await grantClipboard(page, url);
      await page.navigate(`${url}/add`);
      for (let i = 0; i < 12 && (await fieldState(page)).focus !== "host"; i++) {
        await page.press("Tab", 9);
      }
      if ((await fieldState(page)).focus !== "host") return "Tab does not reach the field";
      const ring = await page.evaluate<string>(
        `getComputedStyle(document.querySelector("#host")).outlineStyle`,
      );
      if (ring === "none") return "the focused field shows no focus ring";
      await page.type("SHOP.example.com");
      await page.press("Enter", 13, "\r");
      await page.waitFor(REFUSED, "the error, its field in focus");
      const listed = await fieldState(page);
      if (listed.err !== "shop.example.com is already added.") return `error says "${listed.err}"`;
      if (listed.focus !== "host") return "the field does not have the focus after the error";
      await page.evaluate(`document.querySelector("#host").select()`);
      await page.type("pine.example");
      await page.press("Enter", 13, "\r");
      await landed(page, "/add/snippet/pine.example");
      await page.evaluate(`document.querySelector(".snip button").focus()`);
      await page.press("Enter", 13, "\r");
      await page.waitFor(`document.querySelector(".snip button[data-copied]")`, "Copied");
      if ((await clipboard(page)) !== SNIPPET) return "Enter on Copy did not copy the snippet";
      const box = await page.box(".btns .btn");
      await page.click(box.x + box.width / 2, box.y + box.height / 2);
      await landed(page, "/sites/pine.example");
      return null;
    },
  },
];

const SCREENS: readonly (readonly [string, string])[] = [
  ["home", "/"],
  ["site", "/sites/example.com"],
  ["page", "/sites/example.com/pages/docs/start"],
  ["add", "/add"],
  // Shot after posting a refused name (see shots).
  ["add-error", "/add"],
  ["add-snippet", "/add/snippet/cork-oak.example"],
];

async function shots(page: Page, url: string, dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  for (const wide of [false, true]) {
    await size(page, wide);
    for (const theme of ["light", "dark"] as const) {
      await scheme(page, theme);
      for (const [name, path] of SCREENS) {
        await page.navigate(`${url}${path}`);
        if (name === "add-error") {
          await page.evaluate(`(() => { const f = document.querySelector(".form");
            f.host.value = "https://blog.example.com/posts"; f.requestSubmit(); })()`);
          await page.waitFor(`document.querySelector(".field .err")`, "the error");
        }
        await page.evaluate("document.fonts.ready.then(() => true)");
        const shot = (await page.send("Page.captureScreenshot", { format: "png" }, 20_000)) as {
          data: string;
        };
        const file = join(dir, `${name}-${wide ? 1280 : 390}-${theme}.png`);
        writeFileSync(file, Buffer.from(shot.data, "base64"));
      }
    }
  }
}

/** The shell and Add site on the seeded preview. */
export const shellScreen: Screen<string> = {
  name: "shell",
  async start(root) {
    const preview: Preview = await startPreview({ port: 0, root, quiet: true });
    return { context: preview.url, stop: () => preview.stop() };
  },
  checks: [...CHECKS, ...ADD_CHECKS],
  shots,
};

if (import.meta.main) await runScreen(shellScreen);
