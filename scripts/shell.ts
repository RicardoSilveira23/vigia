// Drives the seeded preview's shell in a headless Chromium: with touch at 390 px and with mouse
// and keys at 1280 px (R501 to R506, R551, R552, R571, R52, Add site R49). One PASS or FAIL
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
const SITE = "/sites/example.com";
/** All sites, a site, a page and a source: the screens that step back to an earlier range. */
const STEPPED = ["/", SITE, `${SITE}/pages/docs/start`, `${SITE}/referrer?name=Google`] as const;
/** Every kind of screen (R502). */
const ADDRESSES = [
  ...STEPPED,
  "/sources",
  "/pages?site=example.com",
  "/sources/country?name=PT",
  "/settings",
  "/sites",
  `${SITE}/settings`,
  `${SITE}/marks`,
  `${SITE}/remove`,
  "/add",
  "/nope",
] as const;

type Scheme = "light" | "dark";

async function size(page: Page, wide: boolean, height?: number): Promise<void> {
  const s = wide ? WIDE : PHONE;
  await page.send("Emulation.setDeviceMetricsOverride", {
    ...s,
    height: height ?? s.height,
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

/** A token's colour as the page draws it now. */
const token = (page: Page, name: string) =>
  page.evaluate<string>(`(() => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color = "var(${name})";
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  })()`);

/** Which theme is drawn, by the scheme in use on the root. */
const theme = (page: Page) =>
  page.evaluate<Scheme>(`(document.documentElement.dataset.theme ??
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"))`);

const shows = (page: Page, selector: string) =>
  page.evaluate<boolean>(
    `document.querySelector(${JSON.stringify(selector)})?.checkVisibility({ visibilityProperty: true }) ?? false`,
  );

type Check = ScreenCheck<string>;

/**
 * Every press area of the frame takes 44 by 44 px (R571): what is hit 21 px from the
 * middle, as an area may reach past what is drawn.
 */
async function targets(page: Page): Promise<string | null> {
  const small = await page.evaluate<string[]>(`(() => {
    scrollTo(0, 0);
    return [...document.querySelectorAll(
      ".tabs a, .side a, .head a, .head button:not([disabled]), .sec-head :is(a, button), .main-btn")]
    .filter((el) => el.checkVisibility() && el.getClientRects().length > 0)
    .filter((el) => {
      const r = el.getBoundingClientRect();
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      if (y + 22 > innerHeight) return false;
      // Under the floating bar nothing can be pressed.
      if (!el.closest(".tabs") && document.elementFromPoint(x, y)?.closest(".tabs")) return false;
      return ![[0, -21], [0, 21], [-21, 0], [21, 0]]
        .every(([dx, dy]) => el.contains(document.elementFromPoint(x + dx, y + dy)));
    })
    .map((el) => el.getAttribute("aria-label") || el.textContent.trim() || el.className);
  })()`);
  return small.length === 0 ? null : `under 44 px: ${small.join(", ")}`;
}

/** One place is on: its icon is brass and its words in ink; the others are neither. */
async function selection(page: Page, nav: string, name: string): Promise<string | null> {
  const seen = await page.evaluate<{ on: string[]; colours: string[]; off: string[] }>(`(() => {
    const links = [...document.querySelectorAll(${JSON.stringify(`${nav} > a`)})];
    const on = links.filter((a) => a.getAttribute("aria-current") === "page");
    const colours = (a) => [getComputedStyle(a).color, getComputedStyle(a.querySelector("svg")).color];
    return { on: on.map((a) => a.textContent), colours: on.flatMap(colours),
      off: links.filter((a) => !on.includes(a)).flatMap(colours) };
  })()`);
  if (seen.on.join() !== name) return `"${seen.on.join()}" is on, not ${name}`;
  const want = [await token(page, "--ink"), await token(page, "--brass-ink")];
  if (seen.colours.join() !== want.join()) return `it is ${seen.colours.join(" and ")}`;
  if (seen.off.some((colour) => want.includes(colour))) return "another place looks chosen";
  return null;
}

const CHECKS: Check[] = [
  {
    what: "R501: 390 touch: the bar floats 64 px high over the sheet, clear of the last row; no side list",
    run: async (page, url) => {
      await size(page, false);
      await scheme(page, "dark");
      await page.navigate(`${url}/`);
      if (await shows(page, ".side")) return "the side list shows on the phone";
      const seen = await page.evaluate<{ bar: number[]; under: number; gap: number }>(`(() => {
        const bar = document.querySelector(".tabs").getBoundingClientRect();
        scrollTo(0, document.documentElement.scrollHeight);
        const rows = [...document.querySelectorAll("main .sec *")].filter((el) => el.checkVisibility() && el.getClientRects().length > 0);
        const last = Math.max(...rows.map((el) => el.getBoundingClientRect().bottom));
        return { bar: [bar.x, bar.width, bar.height], under: innerHeight - bar.bottom, gap: bar.top - last };
      })()`);
      if (seen.bar.join() !== "16,358,64") return `the bar is ${seen.bar.join(", ")}`;
      if (seen.under !== 8) return `the bar stands ${seen.under} px over the edge`;
      if (seen.gap < 0) return `the bar covers the last ${-seen.gap} px of the page`;
      return null;
    },
  },
  {
    what: "R571: 390 touch and 1280 mouse: every press area of the frame takes 44 px, on every screen",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        await size(page, wide);
        for (const path of [...ADDRESSES, `${SITE}?r=7d&back=1`]) {
          await page.navigate(`${url}${path}`);
          const small = await targets(page);
          if (small !== null) return `${wide ? 1280 : 390} px, ${path}: ${small}`;
        }
      }
      return null;
    },
  },
  {
    what: "R503: the place a screen belongs to is on, in the bar at 390 and in the side list at 1280, both themes",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        await size(page, wide);
        for (const [path, name, value] of [
          ["/", "Overview", "light"],
          ["/sources/country?name=PT", "Sources", "dark"],
          [`${SITE}/pages/docs`, "Pages", "light"],
          ["/add", "Settings", "dark"],
        ] as const) {
          await scheme(page, value);
          await page.navigate(`${url}${path}`);
          const fault = wide
            ? await page.evaluate<string | null>(`(() => {
                const on = [...document.querySelectorAll(".side a[aria-current=page]")].map((a) => a.textContent);
                return on.join() === ${JSON.stringify(name)} ? null : on.join() + " is on in the side list";
              })()`)
            : await selection(page, ".tabs", name);
          if (fault !== null) return `${path} ${value}: ${fault}`;
        }
      }
      return null;
    },
  },
  {
    what: "R551: 390 touch: once the heading has gone a small bar holds the name and the screen's figure; at the top it is gone",
    run: async (page, url) => {
      await size(page, false);
      for (const path of ["/", SITE, `${SITE}/pages/docs`, "/sources"]) {
        await page.navigate(`${url}${path}`);
        if (await shows(page, ".top-bar")) return `${path}: it shows at the top`;
        const seen = await page.evaluate<{ tall: boolean; name: string; same: boolean }>(`(() => {
          const figure = document.querySelector("[data-part=figure], .total summary b").textContent;
          return { tall: document.documentElement.scrollHeight > innerHeight + 420,
            name: document.querySelector(".top-bar .tt").textContent,
            same: document.querySelector("[data-part=top-figure]").textContent === figure };
        })()`);
        if (!seen.same) return `${path}: it holds another figure`;
        if (seen.name === "") return `${path}: it holds no name`;
        // A screen without a list yet is no taller than the window.
        if (!seen.tall) continue;
        await page.evaluate("scrollTo(0, 400)");
        await page.waitFor(
          `document.querySelector(".top-bar").checkVisibility({ visibilityProperty: true })`,
          `${path}: the small bar`,
        );
        await page.evaluate("scrollTo(0, 0)");
        await page.waitFor(
          `!document.querySelector(".top-bar").checkVisibility({ visibilityProperty: true })`,
          `${path}: the small bar to go`,
        );
      }
      return null;
    },
  },
  {
    what: "R505: 390 touch: Back returns to the screen seen before at its scroll; on a typed address it leads to where the screen belongs",
    run: async (page, url) => {
      // Low enough for Overview to scroll.
      await size(page, false, 560);
      await page.navigate(`${url}/?r=7d`);
      const at = () =>
        page.evaluate<string>(`location.pathname + location.search + " " + Math.round(scrollY)`);
      const reach = (path: string) =>
        page.waitFor(`location.pathname + location.search === ${JSON.stringify(path)}`, path);
      /** Taps a row in the middle of the window and says where the screen stood then. */
      const tapRow = async (selector: string) => {
        const y = await page.evaluate<number>(`(() => {
          document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: "center" });
          return Math.round(scrollY);
        })()`);
        await page.tapOn(selector);
        return y;
      };
      // The first row is never in the middle of the window: it is tapped where it stands.
      const [first, x, y] = await page.evaluate<[number, number, number]>(`(() => {
        scrollTo(0, 40);
        const row = document.querySelector('.site[href="${SITE}?r=7d"]').getBoundingClientRect();
        return [Math.round(scrollY), row.x + row.width / 2, row.y + row.height / 2];
      })()`);
      await page.tap(x, y);
      await reach(`${SITE}?r=7d`);
      if (!(await shows(page, ".head [data-back]")))
        return "no Back on a site opened from Overview";
      // Another range is the same screen: Back passes it by.
      await page.tapOn('.lengths a[href$="r=12m"]');
      await reach(`${SITE}?r=12m`);
      const second = await tapRow(`.page-row[href^="${SITE}/pages/blog?"]`);
      if (first === 0 || second === 0) return "nothing was scrolled";
      await reach(`${SITE}/pages/blog?r=12m`);
      await page.tapOn(".head [data-back]");
      await reach(`${SITE}?r=12m`);
      if ((await at()) !== `${SITE}?r=12m ${second}`)
        return `Back from the page led to ${await at()}`;
      await page.evaluate("scrollTo(0, 0)");
      await page.tapOn(".head [data-back]");
      await reach("/?r=7d");
      if ((await at()) !== `/?r=7d ${first}`) return `Back from the site led to ${await at()}`;
      for (const [typed, home] of [
        [`${SITE}/pages/docs`, SITE],
        ["/sources/campaign?name=launch", "/sources"],
        [`${SITE}/settings`, "/settings"],
        [`${SITE}?r=7d`, "/?r=7d"],
      ] as const) {
        await page.navigate(`${url}${typed}`);
        await page.tapOn(".head [data-back]");
        await reach(home);
      }
      return null;
    },
  },
  {
    what: "R552: 390 touch: the theme follows the device; a tap in Settings switches it with the browser's bar, and it holds across screens",
    run: async (page, url) => {
      await page.navigate(`${url}/settings`);
      await page.evaluate("localStorage.clear()");
      await scheme(page, "dark");
      await page.navigate(`${url}/settings`);
      if ((await theme(page)) !== "dark") return "a dark device does not get the dark theme";
      const bars = () =>
        page.evaluate<string>(`[...document.querySelectorAll("meta[name=theme-color]")]
          .find((bar) => matchMedia(bar.media || "all").matches)?.content ?? "none"`);
      const dark = await bars();
      await page.tapOn(".tbtn");
      if ((await theme(page)) !== "light") return "a tap did not switch to light";
      if ((await bars()) === dark) return "the browser's bar kept the dark theme's colour";
      const label = await page.evaluate<string>(
        `document.querySelector(".tbtn").getAttribute("aria-label")`,
      );
      if (label !== "Switch to dark theme") return `the button says "${label}" after the tap`;
      const kept = await page.evaluate<string>(`localStorage.getItem("vigia-theme") ?? "nothing"`);
      if (!kept.includes('"theme":"light"')) return `the page kept ${kept} after the tap`;
      // On to the next screen as a person goes, then by its address.
      await page.tapOn('.tabs a[href="/pages"]');
      await landed(page, "/pages");
      if ((await theme(page)) !== "light") return "the switch did not hold on the next screen";
      await page.navigate(`${url}/`);
      if ((await theme(page)) !== "light") return "the switch did not hold on the next page";
      if (await page.evaluate<boolean>(`document.querySelector("[data-theme-flip]") !== null`))
        return "a heading has the theme button";
      await scheme(page, "light");
      await page.navigate(`${url}/`);
      if ((await theme(page)) !== "light") return "a light device does not get light";
      await scheme(page, "dark");
      // The light pick was made against a dark device that has since turned: it stays forgotten.
      await page.navigate(`${url}/settings`);
      if ((await theme(page)) !== "dark") return "an old pick came back on a dark device";
      return null;
    },
  },
  {
    what: "390 touch: a tapped button keeps its rest background (no hover left behind)",
    run: async (page, url) => {
      await page.navigate(`${url}/settings`);
      const background = () =>
        page.evaluate<string>(`getComputedStyle(document.querySelector(".tbtn")).backgroundColor`);
      const rest = await background();
      await page.tapOn(".tbtn");
      await page.tapOn(".tbtn");
      const tapped = await background();
      return tapped === rest ? null : `after a tap it is ${tapped}, at rest ${rest}`;
    },
  },
  {
    what: "R506: without the script nothing shows that needs it, and every link still leads on",
    run: async (page, url) => {
      await page.send("Emulation.setScriptExecutionDisabled", { value: true });
      try {
        for (const [path, hidden] of [
          ["/settings", ".tbtn, #notifications"],
          [`${SITE}/settings`, ".snip button"],
        ] as const) {
          await page.navigate(`${url}${path}`);
          const seen = await page.evaluate<string[]>(
            `[...document.querySelectorAll(${JSON.stringify(hidden)})].filter((el) => el.checkVisibility()).map((el) => el.className)`,
          );
          if (seen.length > 0) return `${path} shows ${seen.join(", ")}`;
          if (!(await shows(page, ".tabs"))) return `${path} has no bar`;
        }
      } finally {
        await page.send("Emulation.setScriptExecutionDisabled", { value: false });
      }
      return null;
    },
  },
  {
    what: "#375: 1280 mouse: names keep a plain hyphen (no tabular figures); counts stay tabular",
    run: async (page, url) => {
      await size(page, true);
      await page.navigate(`${url}${SITE}`);
      const seen = await page.evaluate<{
        names: string[];
        counts: string[];
        hyphen: number[];
      }>(`(() => {
        const style = (sel) => [...document.querySelectorAll(sel)].map((el) => getComputedStyle(el).fontVariantNumeric);
        const width = (el, text) => { const s = document.createElement("span"); s.textContent = text; el.append(s); const w = s.getBoundingClientRect().width; s.remove(); return w; };
        const name = document.querySelector(".page-row strong");
        return { names: style(".page-row strong, .src .nm, h1"), counts: style(".count b, .src .count"),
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
          mark: document.querySelector(".brand svg").getBoundingClientRect().width,
        })`);
        if (Math.abs(seen.body - 18.75) > 0.01)
          return `body text is ${seen.body} px at a 20 px default, not 18.75`;
        if (Math.abs(seen.mark - 32) > 0.5) return `the mark is ${seen.mark} px, not 32`;
        return null;
      } finally {
        await page.send("Page.setFontSizes", { fontSizes: { standard: 16 } });
      }
    },
  },
  {
    what: "R501: from 1000 px the side list stands with every site in rows of 44 px and no floating bar; under it the bar",
    run: async (page, url) => {
      for (const [width, side] of [
        [999, null],
        [1000, 200],
        [1299, 200],
        [1300, 236],
        [1760, 236],
      ] as const) {
        await page.send("Emulation.setDeviceMetricsOverride", {
          ...{ width, height: 900, deviceScaleFactor: 1, mobile: false },
        });
        await page.navigate(`${url}${SITE}`);
        const seen = await page.evaluate<{ side: number; rows: number[]; bar: boolean }>(`({
          side: document.querySelector(".side").getBoundingClientRect().width,
          rows: [...document.querySelectorAll(".side-sites a")].map((a) => a.getBoundingClientRect().height),
          bar: document.querySelector(".tabs").checkVisibility() })`);
        if (seen.bar !== (side === null))
          return `${width} px: the bar ${seen.bar ? "shows" : "is gone"}`;
        if (seen.side !== (side ?? 0)) return `${width} px: the side list is ${seen.side} px wide`;
        if (side === null) continue;
        if (seen.rows.length !== 7) return `${width} px: ${seen.rows.length} rows of sites`;
        if (seen.rows.some((height) => height !== 44))
          return `${width} px: rows of ${seen.rows.join()}`;
      }
      return null;
    },
  },
  {
    what: "1280 mouse and keys: a click and the Enter key each switch the theme",
    run: async (page, url) => {
      await size(page, true);
      await page.navigate(`${url}/settings`);
      await page.evaluate("localStorage.clear()");
      await scheme(page, "light");
      await page.navigate(`${url}/settings`);
      const box = await page.box(".tbtn");
      await page.click(box.x + box.width / 2, box.y + box.height / 2);
      if ((await theme(page)) !== "dark") return "a click did not switch to dark";
      await page.evaluate(`document.querySelector(".tbtn").focus()`);
      await page.press("Enter", 13, "\r");
      if ((await theme(page)) !== "light") return "Enter did not switch back to light";
      return null;
    },
  },
  {
    what: "#420, R40: 320 to 1760 px: a screen stepped back is no wider than the window; from 360 px the steps, lengths and Today take 44 px, and the later step stays where it is",
    run: async (page, url) => {
      for (const width of [
        320, 340, 360, 390, 600, 820, 999, 1000, 1100, 1240, 1280, 1380, 1440, 1760,
      ]) {
        await page.send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 900,
          deviceScaleFactor: 1,
          mobile: width < 1000,
        });
        for (const path of STEPPED) {
          const places = new Set<number>();
          for (const range of ["r=7d", "r=30d", "r=12m"]) {
            const address = `${path}${path.includes("?") ? "&" : "?"}${range}&back=1`;
            await page.navigate(`${url}${address}`);
            const where = `${width} px, ${address}`;
            const seen = await page.evaluate<{ wide: number; row: number; later: number }>(`(() => {
              const root = document.documentElement;
              const steps = [...document.querySelectorAll(".step")].map((el) => el.getBoundingClientRect());
              return { wide: root.scrollWidth - Math.min(root.clientWidth, ${width}),
                row: document.querySelector(".range").getBoundingClientRect().height,
                later: Math.round(steps[1].x - steps[0].x) };
            })()`);
            if (seen.wide > 0) return `${where}: ${seen.wide} px too wide`;
            if (seen.row !== 44) return `${where}: the range is ${seen.row} px high`;
            // Years in the days, as on 12 months, may need more room than the days alone.
            if (range !== "r=12m") places.add(seen.later);
            // The frames begin at 360 px; under it the lengths are narrower.
            const small = width < 360 ? null : await targets(page);
            if (small !== null) return `${where}: ${small}`;
          }
          if (places.size > 1) return `${width} px, ${path}: the later step moves with the days`;
        }
      }
      return null;
    },
  },
  {
    what: "no request to another origin and no blocked script or style on any screen",
    run: async (page, url) => {
      for (const path of ADDRESSES) {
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
      await page.type("cork-oak.example:8080");
      await page.tapOn(".form .btn");
      await page.waitFor(REFUSED, "the error, its field in focus");
      const bad = await fieldState(page);
      if (bad.err !== "That is not an address. Try blog.example.com.")
        return `error says "${bad.err}"`;
      if (bad.hint) return "the hint still shows beside the error";
      if (bad.invalid !== "true") return "the field is not marked invalid";
      if (bad.focus !== "host") return "the field does not have the focus after the error";
      if (bad.value !== "cork-oak.example:8080") return "the typed text was lost";
      await page.evaluate(`document.querySelector("#host").select()`);
      await page.type("https://cork-oak.example/posts");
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
      for (let i = 0; i < 24 && (await fieldState(page)).focus !== "host"; i++) {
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
      if (listed.err !== "This site is already counted.") return `error says "${listed.err}"`;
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
  ["sources", "/sources?site=example.com"],
  ["settings", "/settings"],
  ["site-settings", "/sites/example.com/settings"],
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
