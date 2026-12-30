// Drives the seeded preview's shell in a headless Chromium: with touch at 390 px and with mouse
// and keys at 1280 px (R501 to R507, R543, R550 to R552, R571, R52, Add site R49). One PASS or FAIL
// line per behaviour; exits 1 on a FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run shell [--shots <dir>]
//
// `--shots <dir>` also writes a screenshot of every screen at both widths in both themes, for
// comparing with the frames in tests/visual/frames/.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Preview, startPreview } from "../src/preview";
import { type Page, pause } from "./browser";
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

const shows = (page: Page, selector: string) =>
  page.evaluate<boolean>(
    `document.querySelector(${JSON.stringify(selector)})?.checkVisibility({ visibilityProperty: true }) ?? false`,
  );

type Check = ScreenCheck<string>;

/**
 * Every press area of the frame takes 44 by 44 px (R571): what is hit 21 px from the
 * middle, as an area may reach past what is drawn. `part` looks at one part of the screen only.
 */
async function targets(page: Page, part = "dialog:modal"): Promise<string | null> {
  const small = await page.evaluate<string[]>(`(async () => {
    const sheet = document.querySelector("${part}");
    if (!sheet) scrollTo(0, 0);
    // The small bar over the heading goes with the scroll.
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    // Behind an open sheet nothing can be pressed.
    return [...(sheet ?? document).querySelectorAll(
      ".tabs a, .side a, .head a, .head button:not([disabled]), .sec-head :is(a, button), .main-btn, " +
      ".dialog button, .choice, .ask input, .message button")]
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
      if (await shows(page, "[data-back]")) return "a Back on a site";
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
      await page.evaluate("history.go(-2)");
      await reach("/?r=7d");
      if ((await at()) !== `/?r=7d ${first}`) return `Back from the site led to ${await at()}`;
      for (const [typed, home] of [
        [`${SITE}/pages/docs`, SITE],
        ["/sources/campaign?name=launch", "/sources"],
        [`${SITE}/settings`, "/settings"],
      ] as const) {
        await page.navigate(`${url}${typed}`);
        await page.tapOn(".head [data-back]");
        await reach(home);
      }
      return null;
    },
  },
  {
    what: "R506: without the script nothing shows that needs it, and every link still leads on",
    run: async (page, url) => {
      await page.send("Emulation.setScriptExecutionDisabled", { value: true });
      try {
        for (const [path, hidden] of [
          ["/settings", ".stack, .seg, #notifications, [data-copy]"],
          [`${SITE}/settings`, "[data-copy]"],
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

/** The state of the address field: the reason under it, the focus and the value. */
const fieldState = (page: Page) =>
  page.evaluate<{ err: string; focus: string; value: string; invalid: string }>(`({
    err: document.querySelector("#host-err")?.textContent ?? "",
    focus: document.activeElement?.id ?? "",
    value: document.querySelector("#host")?.value ?? "",
    invalid: document.querySelector("#host")?.getAttribute("aria-invalid") ?? "" })`);

/** A refused name is back: the browser focuses its field (autofocus) a moment after the error shows. */
const REFUSED = `document.querySelector(".err:not(:empty)") && document.activeElement.id === "host"`;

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

/** Presses the middle of an element, with a finger or the mouse. */
async function pressOn(page: Page, wide: boolean, selector: string): Promise<void> {
  if (!wide) return page.tapOn(selector);
  const box = await page.box(selector);
  await page.click(box.x + box.width / 2, box.y + box.height / 2);
}

const ADD_CHECKS: Check[] = [
  {
    what: "390 touch and 1280 keys: on its own page a bad name comes back with the reason, a good one leads to its code, and Copy works",
    run: async (page, url) => {
      await grantClipboard(page, url);
      for (const wide of [false, true]) {
        await size(page, wide);
        await scheme(page, wide ? "dark" : "light");
        await page.navigate(`${url}/add`);
        if (wide) {
          for (let i = 0; i < 24 && (await fieldState(page)).focus !== "host"; i++)
            await page.press("Tab", 9);
        } else await page.tapOn("#host");
        if ((await fieldState(page)).focus !== "host") return "the field cannot be reached";
        const ring = await page.evaluate<string>(
          `getComputedStyle(document.querySelector(".address")).outlineStyle`,
        );
        if (ring === "none") return "the field in use shows no ring";
        const send = () =>
          wide ? page.press("Enter", 13, "\r") : page.tapOn("#add-form .main-btn");
        const typed = wide ? "SHOP.example.com" : "cork-oak.example:8080";
        await page.type(typed);
        await send();
        await page.waitFor(REFUSED, "the reason, its field in focus");
        const bad = await fieldState(page);
        const reason = wide
          ? "This site is already counted."
          : "That is not an address. Try blog.example.com.";
        if (bad.err !== reason) return `the reason is "${bad.err}"`;
        if (bad.invalid !== "true") return "the field is not marked invalid";
        if (bad.value !== typed) return "the typed text was lost";
        await page.evaluate(`document.querySelector("#host").select()`);
        const host = wide ? "pine.example" : "cork-oak.example";
        await page.type(wide ? host : `https://${host}/posts`);
        await send();
        await landed(page, `/add/snippet/${host}`);
        const shown = await page.evaluate<{ code: string; overflow: boolean }>(
          `({ code: document.querySelector(".code").textContent,
            overflow: document.documentElement.scrollWidth > innerWidth })`,
        );
        if (shown.code !== SNIPPET) return `the code is "${shown.code}"`;
        if (shown.overflow) return "the page scrolls sideways";
        const small = await targets(page);
        if (small !== null) return small;
        await page.evaluate(`navigator.clipboard.writeText("")`);
        const colour = () =>
          page.evaluate<string>(
            `getComputedStyle(document.querySelector("[data-copy]")).backgroundColor`,
          );
        const rest = await colour();
        if (wide) {
          await page.evaluate(`document.querySelector("[data-copy]").focus()`);
          await page.press("Enter", 13, "\r");
        } else await page.tapOn("[data-copy]");
        await page.waitFor(`${SAID} === "Code copied"`, "the message");
        if (!wide && (await colour()) !== rest)
          return `after a tap Copy is ${await colour()}, at rest ${rest}`;
        const held = await clipboard(page);
        if (held !== SNIPPET) return `the clipboard holds "${held}"`;
      }
      return null;
    },
  },
];

/** What the message at the foot says; empty without one. */
const SAID = `(document.querySelector(".message span")?.textContent ?? "")`;
/** The sheet that is open, by name; empty without one, two names when two are. */
const OPEN = `[...document.querySelectorAll("dialog:is(:modal, :popover-open)")].map((d) => d.id.slice(7)).join()`;
const FOCUS = `(document.activeElement.getAttribute("aria-label") ?? document.activeElement.id)`;

const opened = (page: Page, name: string) =>
  page.waitFor(`${OPEN} === ${JSON.stringify(name)}`, name === "" ? "it to close" : `${name} open`);
/** The history has settled after a sheet closed: its entry is left. */
const settled = (page: Page) =>
  page.waitFor(`${OPEN} === "" && !history.state?.sheet`, "the sheet's entry to be left");

/** Loads a screen, marked so that a load after it shows. */
async function begin(page: Page, wide: boolean, url: string): Promise<void> {
  await size(page, wide);
  await scheme(page, "light");
  await page.navigate(url);
  await page.evaluate("window.stayed = true");
}

const NOTE = "[data-part=notes] .quiet-btn";
/** Each sheet: the screen it is on, what opens it, on which width it is there. */
const SHEETS: readonly { name: string; path: string; opener: string; wide?: false }[] = [
  { name: "sites", path: "/pages?site=example.com&r=7d", opener: ".choose", wide: false },
  { name: "order", path: "/", opener: "[popovertarget=dialog-order]" },
  { name: "note", path: SITE, opener: NOTE },
  { name: "remove", path: `${SITE}/settings`, opener: "[data-part=remove] a" },
];

/** The ways to close a sheet, but for the device's Back. */
const CLOSES = ["Close", "outside", "Escape"] as const;
async function close(page: Page, wide: boolean, way: (typeof CLOSES)[number]): Promise<void> {
  if (way === "Escape") return page.press("Escape", 27);
  if (way === "Close") return pressOn(page, wide, "dialog:modal [data-close]");
  return wide ? page.click(20, 450) : page.tap(195, 40);
}

const SHEET_CHECKS: Check[] = [
  {
    what: "R506: both widths: every sheet closes by Close, a press outside, Escape and Back; the screen and its scroll stay, the focus returns, and Forward does no harm",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        for (const sheet of SHEETS) {
          if (wide && sheet.wide === false) continue;
          const where = `${wide ? 1280 : 390} ${sheet.name}`;
          await begin(page, wide, `${url}${sheet.path}`);
          await page.evaluate(
            `document.querySelector(${JSON.stringify(sheet.opener)}).scrollIntoView({ block: "center" })`,
          );
          const y = await page.evaluate<number>("scrollY");
          const length = await page.evaluate<number>("history.length");
          for (const way of [...CLOSES, "Back"] as const) {
            await pressOn(page, wide, sheet.opener);
            await opened(page, sheet.name);
            if (
              !(await page.evaluate<boolean>(`document.activeElement.closest("dialog") !== null`))
            )
              return `${where}: the focus is not in the sheet`;
            if (way === "Back") await page.evaluate("history.back()");
            else await close(page, wide, way);
            await settled(page);
            const seen = await page.evaluate<string>(
              `[scrollY, location.pathname + location.search, window.stayed,
                document.activeElement === document.querySelector(${JSON.stringify(sheet.opener)}),
                document.activeElement.matches(":focus-visible") && ${way !== "Escape"}].join()`,
            );
            const want = [y, sheet.path, true, true, false].join();
            if (seen !== want) return `${where}, ${way}: ${seen}, not ${want}`;
            if ((await page.evaluate<number>("history.length")) > length + 1)
              return `${where}, ${way}: each sheet adds to the history`;
          }
          await page.evaluate("history.forward()");
          await pause(200);
          await settled(page);
          if (!(await page.evaluate<boolean>("window.stayed === true")))
            return `${where}: Forward left the page`;
          // The screen still answers: the sheet opens again.
          await pressOn(page, wide, sheet.opener);
          await opened(page, sheet.name);
        }
      }
      return null;
    },
  },
  {
    what: "R506: 1280 keys: Enter opens a sheet, Tab stays in it, and Escape returns to its control with a ring",
    run: async (page, url) => {
      for (const sheet of SHEETS.filter(({ wide }) => wide !== false)) {
        await begin(page, true, `${url}${sheet.path}`);
        await page.press("Tab", 9);
        await page.evaluate(`document.querySelector(${JSON.stringify(sheet.opener)}).focus()`);
        await page.press("Enter", 13, "\r");
        await opened(page, sheet.name);
        const met = new Set<string>();
        for (let i = 0; i < 14; i++) {
          const on = await page.evaluate<string>(
            `document.activeElement === document.body ? "" : document.activeElement.closest("dialog") ? ${FOCUS} || document.activeElement.textContent : "outside"`,
          );
          if (on === "outside") return `${sheet.name}: the focus left the sheet`;
          met.add(on);
          await page.press("Tab", 9);
        }
        if (!met.has("Close")) return `${sheet.name}: Tab met ${[...met].join(", ")}`;
        await page.press("Escape", 27);
        await settled(page);
        const back = await page.evaluate<string>(
          `[document.activeElement === document.querySelector(${JSON.stringify(sheet.opener)}), document.activeElement.matches(":focus-visible")].join()`,
        );
        if (back !== "true,true") return `${sheet.name}: after Escape ${back}`;
      }
      return null;
    },
  },
  {
    what: "R503, R506: 390 touch: a site chosen keeps the place and the range and takes the sheet's place in the history",
    run: async (page, url) => {
      await begin(page, false, `${url}/pages?site=example.com&r=7d`);
      await page.tapOn(".choose");
      await opened(page, "sites");
      const small = await targets(page);
      if (small !== null) return small;
      await page.tapOn('#dialog-sites a[href*="blog.example.com"]');
      await landed(page, "/pages");
      await page.waitFor(
        `document.querySelector("h1").textContent.includes("blog.example.com")`,
        "the site chosen",
      );
      const seen = () =>
        page.evaluate<string>(
          `[location.search, ${OPEN}, window.stayed, scrollY, document.querySelector(".tabs [aria-current]").textContent].join()`,
        );
      if ((await seen()) !== "?site=blog.example.com&r=7d,,true,0,Pages")
        return `chosen: ${await seen()}`;
      await page.evaluate("history.back()");
      await page.waitFor(`location.search === "?site=example.com&r=7d"`, "the site before");
      await pause(100);
      if ((await seen()) !== "?site=example.com&r=7d,,true,0,Pages") return `Back: ${await seen()}`;
      // The one shown is chosen again: the sheet closes and nothing else.
      await page.tapOn(".choose");
      await opened(page, "sites");
      await page.tapOn("#dialog-sites [aria-current]");
      await settled(page);
      // Opened before the script was there.
      await page.evaluate(`document.querySelector("#dialog-sites").showPopover()`);
      await page.tapOn("#dialog-sites [data-close]");
      await opened(page, "");
      return (await seen()) === "?site=example.com&r=7d,,true,0,Pages" ? null : await seen();
    },
  },
  {
    what: "R521: both widths: the order chosen sorts the sites at once and its control names it",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        await begin(page, wide, `${url}/?r=7d`);
        await pressOn(page, wide, "[popovertarget=dialog-order]");
        await opened(page, "order");
        const small = await targets(page);
        if (small !== null) return small;
        await pressOn(page, wide, "#dialog-order .choice:last-child");
        await page.waitFor(
          `document.querySelector("[popovertarget=dialog-order]").getAttribute("aria-label") === "Order: Name"`,
          "the order by name",
        );
        const seen = await page.evaluate<string>(
          `[location.search, ${OPEN}, window.stayed].join()`,
        );
        if (seen !== "?order=name&r=7d,,true") return seen;
      }
      return null;
    },
  },
  {
    what: "R506, R51: both widths: a site is added in the sheet: one sheet at a time, a refused name keeps its text, then the code, which is copied; the site is on the screen",
    run: async (page, url) => {
      await grantClipboard(page, url);
      for (const wide of [false, true]) {
        const where = wide ? 1280 : 390;
        await begin(page, wide, `${url}/`);
        if (!wide) {
          await page.tapOn(".choose");
          await opened(page, "sites");
        }
        await pressOn(page, wide, wide ? '.head a[href="/add"]' : '#dialog-sites a[href="/add"]');
        await opened(page, "add");
        if ((await fieldState(page)).focus !== "host") return `${where}: the field has no focus`;
        await page.type("cork oak");
        // Its button is where the finger was: at once, this would be the second tap of a double one.
        await pause(600);
        await pressOn(page, wide, "#add-form .main-btn");
        await page.waitFor(REFUSED, "the reason, its field in focus");
        const bad = await fieldState(page);
        if (bad.value !== "cork oak" || bad.invalid !== "true")
          return `${where}: refused: ${JSON.stringify(bad)}`;
        const small = await targets(page);
        if (small !== null) return small;
        await page.evaluate(`document.querySelector("#host").select()`);
        const host = wide ? "elm.example" : "oak.example";
        await page.type(host);
        await page.press("Enter", 13, "\r");
        await page.waitFor(`document.querySelector("#dialog-add .live") !== null`, "the code");
        const added = await page.evaluate<string>(
          `[document.querySelector("#dialog-add h2").textContent, document.querySelector("#dialog-add .code").textContent, location.pathname].join("|")`,
        );
        if (added !== `${host} is added|${SNIPPET}|/`) return `${where}: ${added}`;
        await page.evaluate(`navigator.clipboard.writeText("")`);
        await pressOn(page, wide, "#dialog-add [data-copy]");
        await page.waitFor(`${SAID} === "Code copied"`, "the message");
        if ((await clipboard(page)) !== SNIPPET) return `${where}: the code was not copied`;
        await close(page, wide, "Close");
        await settled(page);
        await page.waitFor(
          `document.querySelector("main").textContent.includes("${host}")`,
          "the site on the screen",
        );
        if (!(await page.evaluate<boolean>("window.stayed === true")))
          return `${where}: a page was loaded`;
        // Opened again it asks anew.
        await page.evaluate(`document.querySelector('.head a[href="/add"]').click()`);
        await opened(page, "add");
        const again = await fieldState(page);
        if (again.value !== "" || again.err !== "" || again.invalid !== "")
          return `${where}: opened again: ${JSON.stringify(again)}`;
      }
      return null;
    },
  },
  {
    what: "R506: 390 touch: over a phone's keyboard the field and the button of each form stay in sight, no field makes the page zoom, and the page behind stands still",
    run: async (page, url) => {
      const KEYS = 336;
      for (const { name, path, opener } of [
        { name: "add", path: "/", opener: '.head a[href="/add"]' },
        { name: "note", path: SITE, opener: NOTE },
      ]) {
        await begin(page, false, `${url}${path}`);
        await page.evaluate(`document.querySelector(${JSON.stringify(opener)}).click()`);
        await opened(page, name);
        const y = await page.evaluate<number>("scrollY");
        // The keyboard lies over the page: only what is seen of it gets smaller.
        await page.evaluate(`(() => {
          Object.defineProperty(visualViewport, "height", { configurable: true, value: innerHeight - ${KEYS} });
          visualViewport.dispatchEvent(new Event("resize")); })()`);
        const seen = await page.evaluate<{ top: number; bottom: number; text: number }>(`(() => {
          const dialog = document.querySelector("dialog:modal");
          const boxes = [...dialog.querySelectorAll("h2, input, .main-btn")].map((el) => el.getBoundingClientRect());
          return { top: Math.min(...boxes.map((b) => b.top)), bottom: Math.max(...boxes.map((b) => b.bottom)),
            text: Math.min(...[...dialog.querySelectorAll("input")].map((el) => parseFloat(getComputedStyle(el).fontSize))) };
        })()`);
        if (seen.top < 0 || seen.bottom > PHONE.height - KEYS)
          return `${name}: from ${seen.top} to ${seen.bottom}, with ${PHONE.height - KEYS} px in sight`;
        if (seen.text < 16) return `${name}: a field has text of ${seen.text} px`;
        await page.drag(
          [160, 120, 80, 40].map((at) => ({ x: 195, y: at })),
          async () => {},
        );
        if ((await page.evaluate<number>("scrollY")) !== y) return `${name}: the page behind moved`;
        await page.evaluate(`delete visualViewport.height,
          visualViewport.dispatchEvent(new Event("resize")), true`);
        const foot = await page.evaluate<number>(
          `Math.round(document.querySelector("dialog:modal").getBoundingClientRect().bottom)`,
        );
        if (foot !== PHONE.height) return `${name}: afterwards it ends at ${foot}`;
      }
      return null;
    },
  },
  {
    what: "R543: both widths: a note added and one removed are said, and Undo takes each back",
    run: async (page, url) => {
      const list = `[...document.querySelectorAll("#marks-list .note-row")].map((li) => li.querySelector("bdi").textContent).join("|")`;
      const before = "Newsletter sent|New docs published";
      for (const wide of [false, true]) {
        const where = wide ? 1280 : 390;
        await begin(page, wide, `${url}${SITE}`);
        await pressOn(page, wide, NOTE);
        await opened(page, "note");
        const focus = await page.evaluate<string>(FOCUS);
        if ((focus === "mark-text") !== wide) return `${where}: the focus is on ${focus}`;
        // Refused first: the reason is said at its field and the text stays.
        await pressOn(page, wide, "#mark-form .main-btn");
        await page.waitFor(
          `document.querySelector("#mark-text-err")?.textContent === "Say what happened." && document.activeElement.id === "mark-text"`,
          "the reason",
        );
        const small = await targets(page);
        if (small !== null) return small;
        await page.type('A "new" <post> & 🎉');
        await page.evaluate(`document.querySelector("#mark-day").value = "2026-12-05", true`);
        await pressOn(page, wide, "#mark-form .main-btn");
        await page.waitFor(`${SAID} === "Note added on 5 Dec"`, "the message");
        const added = await page.evaluate<string>(`[${list}, ${OPEN}].join()`);
        if (added !== 'Newsletter sent|A "new" <post> & 🎉|New docs published,')
          return `${where}: added: ${added}`;
        await pressOn(page, wide, ".message button");
        await page.waitFor(`${list} === ${JSON.stringify(before)}`, "Undo to take it away");
        await pressOn(page, wide, "#marks-list [value='2026-12-07']");
        await page.waitFor(`${SAID} === "Note removed"`, "the message");
        if ((await page.evaluate<string>(list)) !== "New docs published")
          return `${where}: the note is still listed`;
        const tight = await targets(page, ".message");
        if (tight !== null) return `${where}: ${tight}`;
        await pressOn(page, wide, ".message button");
        await page.waitFor(`${list} === ${JSON.stringify(before)}`, "Undo to put it back");
        const after = await page.evaluate<string>(`[${SAID}, window.stayed].join()`);
        if (after !== ",true") return `${where}: after Undo ${after}`;
      }
      return null;
    },
  },
  {
    what: "R543: a message stands 7 s, longer while pointed at or in focus, over the bar on a phone; light over the dark panel; by keys Undo has the focus and Enter meant for the button before does nothing",
    run: async (page, url) => {
      // The 7 s are asked for as such and pass in half a second.
      const { identifier } = (await page.send("Page.addScriptToEvaluateOnNewDocument", {
        source: `(() => { const real = setTimeout;
          window.setTimeout = (run, ms, ...rest) => real(run, ms === 7000 ? 500 : ms, ...rest); })()`,
      })) as { identifier: string };
      const said = (page: Page) => page.waitFor(`${SAID} === "Note removed"`, "the message");
      try {
        await begin(page, false, `${url}${SITE}`);
        await page.tapOn("#marks-list [value='2026-12-07']");
        await said(page);
        const place = await page.evaluate<{ gap: number; panel: boolean }>(
          `({ gap: document.querySelector(".tabs").getBoundingClientRect().top - document.querySelector(".message").getBoundingClientRect().bottom,
            panel: document.querySelector(".message").hasAttribute("data-on-panel") })`,
        );
        if (place.gap < 0) return `it covers the bar by ${-place.gap} px`;
        if (place.panel) return "over the light sheet it is drawn as over the panel";
        await page.tapOn(".message button");
        await page.waitFor(
          `document.querySelector("#marks-list [value='2026-12-07']") !== null`,
          "Undo",
        );
        await begin(page, true, `${url}${SITE}`);
        await pressOn(page, true, "#marks-list [value='2026-12-07']");
        await said(page);
        const box = await page.box(".message");
        await page.hover(box.x + 30, box.y + 10);
        await pause(900);
        if ((await page.evaluate<string>(SAID)) === "") return "it went while pointed at";
        await page.hover(20, 20);
        await page.waitFor(`${SAID} === ""`, "it to go once left");
        await page.evaluate(`document.querySelector("#marks-list [value='2026-11-24']").focus()`);
        await page.press("Enter", 13, "\r");
        await said(page);
        await page.press("Enter", 13, "\r");
        if ((await page.evaluate<string>("document.activeElement.textContent")) !== "Undo")
          return "by keys Undo has no focus, or an Enter too soon pressed it";
        await pause(900);
        if ((await page.evaluate<string>(SAID)) === "") return "it went while it had the focus";
        await page.press("Enter", 13, "\r");
        await page.waitFor(
          `document.querySelector("#marks-list [value='2026-11-24']") !== null`,
          "Undo by Enter",
        );
        await page.evaluate(`fetch("${SITE}/marks", { method: "POST",
          body: new URLSearchParams({ day: "2026-12-07", text: "Newsletter sent" }) }).then(() => true)`);
        // In a window this low the message lies over the panel.
        await begin(page, true, `${url}${SITE}`);
        await page.send("Emulation.setDeviceMetricsOverride", {
          ...{ width: 1280, height: 360, deviceScaleFactor: 1, mobile: false },
        });
        await page.evaluate(
          `document.querySelector("#marks-list [value='2026-12-07']").click(), true`,
        );
        await said(page);
        const look = await page.evaluate<string[]>(
          `[".message", "body"].map((sel) => getComputedStyle(document.querySelector(sel)).backgroundColor)`,
        );
        const light = await token(page, "--message-panel");
        if (look[0] !== light) return `over the panel it is ${look[0]}, not ${light}`;
        await pressOn(page, true, ".message button");
        await page.waitFor(
          `document.querySelector("#marks-list [value='2026-12-07']") !== null`,
          "Undo",
        );
        return null;
      } finally {
        await page.dropScript(identifier);
      }
    },
  },
  {
    what: "R507, R547: 390 touch: Keep it removes nothing; Remove leads to Overview, which says so without Undo; Back does not return to the site's question",
    run: async (page, url) => {
      const gone = "news.example.com";
      await begin(page, false, `${url}/settings`);
      await page.tapOn(`[data-part=sites] .item[href*="${gone}"]`);
      await landed(page, `/sites/${gone}/settings`);
      await page.tapOn("[data-part=remove] a");
      await opened(page, "remove");
      await page.tapOn("#dialog-remove [data-back]");
      await settled(page);
      await page.tapOn("[data-part=remove] a");
      await opened(page, "remove");
      const small = await targets(page);
      if (small !== null) return small;
      await page.tapOn("#dialog-remove [type=submit]");
      await page.waitFor(`${SAID} === "${gone} removed"`, "the message");
      // The name is that of a source as well, which stays: only the rows of sites count.
      const seen = await page.evaluate<string>(
        `[location.pathname, ${OPEN}, window.stayed, document.querySelector(".message button") === null, document.querySelector(".sites").textContent.includes("${gone}")].join()`,
      );
      return seen === "/,,true,true,false" ? null : seen;
    },
  },
  {
    what: "R506: 390, without the script: the lists open, close and lead on; a form is its page",
    run: async (page, url) => {
      await size(page, false);
      await page.send("Emulation.setScriptExecutionDisabled", { value: true });
      try {
        await page.navigate(`${url}/sources?r=7d`);
        await page.tapOn(".choose");
        await opened(page, "sites");
        await page.tapOn("#dialog-sites [data-close]");
        await opened(page, "");
        await page.tapOn(".choose");
        await opened(page, "sites");
        await page.tap(195, 40);
        await opened(page, "");
        await page.tapOn(".choose");
        await opened(page, "sites");
        await page.tapOn('#dialog-sites a[href*="blog.example.com"]');
        await page.waitFor(
          `location.search === "?site=blog.example.com&r=7d" && document.readyState === "complete"`,
          "the site chosen",
        );
        await page.navigate(`${url}/`);
        await page.tapOn("[popovertarget=dialog-order]");
        await opened(page, "order");
        await page.tapOn("#dialog-order .choice:last-child");
        await page.waitFor(
          `location.search === "?order=name" && document.readyState === "complete"`,
          "the order",
        );
        await page.tapOn(".choose");
        await opened(page, "sites");
        await page.tapOn('#dialog-sites a[href="/add"]');
        await landed(page, "/add");
        await page.navigate(`${url}${SITE}/settings`);
        await page.tapOn("[data-part=remove] a");
        await landed(page, `${SITE}/remove`);
        await page.tapOn("[data-part=remove] [data-back]");
        await landed(page, `${SITE}/settings`);
      } finally {
        await page.send("Emulation.setScriptExecutionDisabled", { value: false });
      }
      return null;
    },
  },
];

/** The notes listed, newest first. */
const NOTES_LISTED = `[...document.querySelectorAll("#marks-list bdi")].map((one) => one.textContent).join("|")`;
const SEEDED = "Newsletter sent|New docs published";
const removeOf = (day: string) => `#marks-list [value="${day}"]`;

/**
 * Stands between the page and Vigia: `window.link.post` says how a form is answered ("lost", "500",
 * "elsewhere" for a redirect to a page that is not Vigia's, "in front" for one that something else
 * answers), `wait` and `slow` after how many ms a form and a page are asked for.
 */
async function between(page: Page): Promise<void> {
  await page.evaluate(`(() => {
    const real = window.fetch;
    window.link = { post: "", wait: 0, slow: 0, posts: 0 };
    const redirected = (answer, url) =>
      Object.defineProperties(answer, { redirected: { value: true }, url: { value: url } });
    window.fetch = async (href, options) => {
      const post = options?.method === "POST";
      const { post: how, wait, slow } = link;
      if (post) link.posts += 1;
      await new Promise((done) => setTimeout(done, post ? wait : slow));
      if (!post || how === "") return real(href, options);
      if (how === "lost") throw new TypeError("lost");
      if (how === "500") return new Response("", { status: 500 });
      if (how === "elsewhere") return redirected(new Response("Sign in"), location.origin + "/health");
      const answer = await real(href, options);
      return redirected(new Response("Sign in"), answer.url);
    };
  })(), true`);
}
const link = (page: Page, now: { post?: string; wait?: number; slow?: number }) =>
  page.evaluate(
    `Object.assign(window.link, { post: "", wait: 0, slow: 0 }, ${JSON.stringify(now)}), true`,
  );

/** Writes a note in the open sheet and sends it. */
const sendNote = (page: Page, text: string, day: string) =>
  page.evaluate(`(() => { const form = document.querySelector("#mark-form");
    form.text.value = ${JSON.stringify(text)}; form.day.value = "${day}"; form.requestSubmit(); })(), true`);
/** The sheet that is open, the text and the reason in its form, and what is said. */
const noteState = (page: Page) =>
  page.evaluate<string>(`[${OPEN}, document.querySelector("#mark-text").value,
    [...document.querySelectorAll("#mark-form .err")].map((one) => one.textContent).join(""), ${SAID}].join("|")`);

/** The screen shown is taken for an old one and brought up to date, as on coming back to it. */
async function broughtUp(page: Page): Promise<void> {
  await page.evaluate(`(() => { const real = Date.now; Date.now = () => real() + 20_000;
    document.dispatchEvent(new Event("visibilitychange")); })(), true`);
  await pause(500);
}

/** Two presses at once in one place: a double click, or two taps. */
async function pressTwice(page: Page, wide: boolean, selector: string): Promise<void> {
  const box = await page.box(selector);
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  if (!wide) {
    await page.tap(x, y);
    return page.tap(x, y);
  }
  await page.click(x, y);
  for (const type of ["mousePressed", "mouseReleased"])
    await page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 2 });
}

/** What comes late, twice or not at all while a sheet or a message is there. */
const LATE_CHECKS: Check[] = [
  {
    what: "R506, R530: both widths: with a day held, Escape closes the sheet and leaves the day; the next one lets it go",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        await begin(page, wide, `${url}${SITE}`);
        await pressOn(page, wide, ".plot");
        const held = () =>
          page.evaluate<string>(`document.querySelector("[data-graph]").dataset.held ?? "none"`);
        const day = await held();
        if (day === "none") return "no day is held";
        await page.evaluate(`document.querySelector(${JSON.stringify(NOTE)}).click(), true`);
        await opened(page, "note");
        await page.press("Escape", 27);
        await settled(page);
        if ((await held()) !== day) return `with the sheet the day went (${await held()})`;
        await page.press("Escape", 27);
        if ((await held()) !== "none") return "the next Escape left the day held";
      }
      return null;
    },
  },
  {
    what: "R506: both widths: a sheet opened as another closes stays open, and nothing goes back",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        await begin(page, wide, `${url}/`);
        const add = `document.querySelector('.head a[href="/add"]').click()`;
        for (const gap of [null, 0, 1, 10]) {
          await page.evaluate(`${add}, true`);
          await opened(page, "add");
          await pause(100);
          const again = gap === null ? add : `setTimeout(() => ${add}, ${gap})`;
          await page.evaluate(
            `document.querySelector("#dialog-add [data-close]").click(), ${again}, true`,
          );
          await pause(300);
          const seen = await page.evaluate<string>(
            `[${OPEN}, history.state.sheet, location.pathname, window.stayed].join()`,
          );
          if (seen !== "add,true,/,true") return `${wide ? 1280 : 390}, after ${gap} ms: ${seen}`;
          await page.press("Escape", 27);
          await settled(page);
        }
      }
      return null;
    },
  },
  {
    what: "R506, R505: both widths: closed by Close, Escape or Back, a sheet gives up the choice that is on its way",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        await begin(page, wide, `${url}/?r=7d`);
        await between(page);
        await link(page, { slow: 500 });
        for (const way of ["Close", "Escape", "Back"] as const) {
          // Past the age of what was fetched ahead.
          await page.evaluate(
            `(() => { const real = Date.now; Date.now = () => real() + 600_000; })()`,
          );
          await pressOn(page, wide, "[popovertarget=dialog-order]");
          await opened(page, "order");
          await pressOn(page, wide, "#dialog-order .choice:last-child");
          await pause(200);
          if (way === "Back") await page.evaluate("history.back()");
          else await close(page, wide, way);
          await settled(page);
          await pause(1_000);
          const seen = await page.evaluate<string>(
            `[location.search, ${OPEN}, window.stayed].join()`,
          );
          if (seen !== "?r=7d,,true") return `${wide ? 1280 : 390}, ${way}: ${seen}`;
        }
      }
      return null;
    },
  },
  {
    what: "R507: both widths, from a site's screen and its settings: a note that is not saved after its sheet was closed is said, and its text is there when the form opens again",
    run: async (page, url) => {
      for (const [wide, path] of [
        [false, SITE],
        [true, SITE],
        [false, `${SITE}/settings`],
        [true, `${SITE}/settings`],
      ] as const) {
        await begin(page, wide, `${url}${path}`);
        await between(page);
        for (const [post, day, why] of [
          ["lost", "2026-12-05", "No connection"],
          ["500", "2026-12-05", "That did not work. Try again."],
          ["", "2026-12-07", "That day already has a note."],
        ] as const) {
          const where = `${wide ? 1280 : 390} ${path}, ${why}`;
          for (const reopened of [false, true]) {
            const text = `My long text ${reopened}`;
            await pressOn(page, wide, NOTE);
            await opened(page, "note");
            await link(page, { post, wait: 500 });
            await sendNote(page, text, day);
            await close(page, wide, "Close");
            await settled(page);
            if (reopened) await pressOn(page, wide, NOTE);
            else {
              await page.waitFor(`${SAID} === ${JSON.stringify(why)}`, `${where} to be said`);
              await pressOn(page, wide, NOTE);
            }
            await opened(page, "note");
            await page.waitFor(
              `document.querySelector("#mark-text").value === ${JSON.stringify(text)}`,
              `${where}: the text to be back`,
            );
            if ((await page.evaluate(`document.querySelector("#mark-day").value`)) !== day)
              return `${where}: the day was lost`;
            const reason = (await noteState(page)).split("|")[2];
            if (reopened && reason !== why) return `${where}: the open form says "${reason}"`;
            await close(page, wide, "Close");
            await settled(page);
          }
          // Once only: after that the form is empty again.
          await pressOn(page, wide, NOTE);
          await opened(page, "note");
          const last = await noteState(page);
          if (!last.startsWith("note|||")) return `${where}: opened once more: ${last}`;
          await close(page, wide, "Close");
          await settled(page);
        }
      }
      return null;
    },
  },
  {
    what: "R507: both widths: a form led to a page that is not Vigia's failed and keeps its text; led to the page it is for, the browser goes there",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        const where = wide ? 1280 : 390;
        await begin(page, wide, `${url}${SITE}?r=7d`);
        await between(page);
        await pressOn(page, wide, NOTE);
        await opened(page, "note");
        await link(page, { post: "elsewhere" });
        await sendNote(page, "My long text", "2026-12-05");
        await pause(400);
        const seen = `${await page.evaluate(`[location.pathname, window.stayed].join()`)},${await noteState(page)}`;
        if (seen !== `${SITE},true,note|My long text|That did not work. Try again.|`)
          return `${where}: ${seen}`;
        await link(page, { post: "in front" });
        await sendNote(page, "By another way", "2026-12-05");
        await page.waitFor(
          `window.stayed === undefined && document.readyState === "complete" && ${NOTES_LISTED}.includes("By another way")`,
          "the browser to load the site",
        );
        const at = await page.evaluate<string>("location.pathname + location.search");
        if (at !== `${SITE}?r=7d`) return `${where}: it went to ${at}`;
        await pressOn(page, wide, removeOf("2026-12-05"));
        await page.waitFor(`${NOTES_LISTED} === ${JSON.stringify(SEEDED)}`, "the note to go");
      }
      return null;
    },
  },
  {
    what: "R543: both widths: an Undo that fails is offered again, and the note is not lost",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        await begin(page, wide, `${url}${SITE}`);
        await between(page);
        await pressOn(page, wide, removeOf("2026-12-07"));
        await page.waitFor(`${SAID} === "Note removed"`, "the message");
        for (const [post, why] of [
          ["lost", "No connection"],
          ["500", "That did not work. Try again."],
          ["elsewhere", "That did not work. Try again."],
        ] as const) {
          await link(page, { post });
          await page.evaluate(`document.querySelector(".message span").textContent = ""`);
          await pressOn(page, wide, ".message button");
          await page.waitFor(`${SAID} === ${JSON.stringify(why)}`, `${post}: why it failed`);
          if (!(await page.evaluate<boolean>(`document.querySelector(".message button") !== null`)))
            return `${wide ? 1280 : 390}, ${post}: no Undo any more`;
          // Not one press with the last.
          await pause(600);
        }
        await link(page, {});
        await pressOn(page, wide, ".message button");
        await page.waitFor(`${NOTES_LISTED} === ${JSON.stringify(SEEDED)}`, "the note to be back");
      }
      return null;
    },
  },
  {
    what: "R543: both widths: a message stays through a sheet, a range and another screen, its Undo works from there, and one that is over goes",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        const where = wide ? 1280 : 390;
        await begin(page, wide, `${url}${SITE}`);
        await between(page);
        await pressOn(page, wide, removeOf("2026-12-07"));
        await page.waitFor(`${SAID} === "Note removed"`, "the message");
        await pressOn(page, wide, NOTE);
        await opened(page, "note");
        await close(page, wide, "Close");
        await settled(page);
        await pressOn(page, wide, '.lengths a[href*="r=7d"]');
        await page.waitFor(`location.search === "?r=7d"`, "the range");
        await pressOn(
          page,
          wide,
          wide ? '.side a[href^="/settings"]' : '.tabs a[href^="/settings"]',
        );
        await landed(page, "/settings");
        // Brought up to date meanwhile.
        await broughtUp(page);
        const seen = await page.evaluate<string>(
          `[${SAID}, document.querySelectorAll(".message").length, window.stayed].join()`,
        );
        if (seen !== "Note removed,1,true") return `${where}: ${seen}`;
        await pressOn(page, wide, ".message button");
        await page.waitFor(`${SAID} === "" && link.posts === 2`, "Undo");
        await page.evaluate("history.back()");
        await page.waitFor(`${NOTES_LISTED} === ${JSON.stringify(SEEDED)}`, "the note to be back");
        // What could not be reached a moment ago is there.
        await page.evaluate(`(() => { const real = Date.now; Date.now = () => real() + 600_000;
          window.fetched = window.fetch; window.fetch = async () => { throw new TypeError("lost"); }; })()`);
        await pressOn(page, wide, '.lengths a[href*="r=12m"]');
        await page.waitFor(`${SAID} === "No connection"`, "no connection");
        await page.evaluate("window.fetch = window.fetched, true");
        await pressOn(page, wide, '.lengths a[href*="r=12m"]');
        await page.waitFor(`location.search === "?r=12m"`, "the range, once there is a connection");
        const left = await page.evaluate<string>(SAID);
        if (left !== "") return `${where}: with the screen there it still says "${left}"`;
      }
      return null;
    },
  },
  {
    what: "R543: both widths: a message with a sheet open covers no control of the sheet, and is there once after the screen was brought up to date",
    run: async (page, url) => {
      await grantClipboard(page, url);
      for (const wide of [false, true]) {
        const where = wide ? 1280 : 390;
        await begin(page, wide, `${url}/`);
        await page.evaluate(`document.querySelector('.head a[href="/add"]').click(), true`);
        await opened(page, "add");
        await page.evaluate(`(() => { const form = document.querySelector("#add-form");
          form.host.value = "${wide ? "ash" : "birch"}.example"; form.requestSubmit(); })(), true`);
        await page.waitFor(`document.querySelector("#dialog-add .live") !== null`, "the code");
        await pause(200);
        await pressOn(page, wide, "#dialog-add [data-copy]");
        await page.waitFor(`${SAID} === "Code copied"`, "the message");
        const covered = await page.evaluate<string>(`(() => {
          const line = document.querySelector(".message").getBoundingClientRect();
          const over = (el) => { const r = el.getBoundingClientRect();
            return r.left < line.right && r.right > line.left && r.top < line.bottom && r.bottom > line.top; };
          return [...document.querySelectorAll("#dialog-add :is(button, a, input)")]
            .filter(over).map((el) => el.textContent || el.name).join(); })()`);
        if (covered !== "") return `${where}: the message covers ${covered}`;
        await broughtUp(page);
        const lines = `[...document.querySelectorAll(".message, #message")].map((one) => one.closest("dialog") ? "sheet" : "page").join()`;
        if ((await page.evaluate<string>(lines)) !== "sheet")
          return `${where}: messages in ${await page.evaluate<string>(lines)}`;
      }
      return null;
    },
  },
  {
    what: "R543, R506: both widths: two presses at once on Undo and on what opens a sheet do it once; a later press beside the sheet closes it",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        const where = wide ? 1280 : 390;
        await begin(page, wide, `${url}${SITE}`);
        await between(page);
        await pressOn(page, wide, removeOf("2026-12-07"));
        await page.waitFor(`${SAID} === "Note removed"`, "the message");
        await page.evaluate(`window.hit = [], ["pointerdown", "click"].forEach((name) =>
          document.addEventListener(name, ({ target }) => {
            if (!target.closest(".message")) hit.push(name + " on " + target.localName); })), true`);
        await pressTwice(page, wide, ".message button");
        await page.waitFor(`${NOTES_LISTED} === ${JSON.stringify(SEEDED)}`, "Undo");
        const undone = await page.evaluate<string>(`[link.posts, ...hit].join()`);
        if (undone !== "2") return `${where}: Undo pressed twice: ${undone}`;
        await pressTwice(page, wide, NOTE);
        await pause(300);
        const open = await page.evaluate<string>(`[${OPEN}, history.state.sheet].join()`);
        if (open !== "note,true") return `${where}: Add a note pressed twice: ${open}`;
        await pause(300);
        await close(page, wide, "outside");
        await settled(page);
      }
      return null;
    },
  },
  {
    what: "R543: both widths: a slow removal is sent once, also when the screen is brought up to date meanwhile",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        await begin(page, wide, `${url}${SITE}`);
        await between(page);
        await link(page, { wait: 1_500 });
        await pressOn(page, wide, removeOf("2026-12-07"));
        await broughtUp(page);
        await pressOn(page, wide, removeOf("2026-12-07"));
        await page.waitFor(`${SAID} === "Note removed"`, "the message");
        const seen = await page.evaluate<string>(
          `[link.posts, document.querySelector("#marks-list").hasAttribute("aria-busy")].join()`,
        );
        await link(page, {});
        await pressOn(page, wide, ".message button");
        await page.waitFor(`${NOTES_LISTED} === ${JSON.stringify(SEEDED)}`, "Undo");
        if (seen !== "1,false") return `${wide ? 1280 : 390}: sent, still busy: ${seen}`;
      }
      return null;
    },
  },
  {
    what: "R547, R507: both widths: a late answer to Remove leaves the reader where they went, with what is typed there, and says it; one who stayed goes to Overview",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        for (const moved of [true, false]) {
          const gone = `${moved ? "alder" : "hazel"}${wide ? 2 : 1}.example`;
          const where = `${wide ? 1280 : 390}, ${moved ? "gone on" : "stayed"}`;
          await begin(page, wide, `${url}/`);
          await page.evaluate(
            `fetch("/add", { method: "POST", body: new URLSearchParams({ host: "${gone}" }) }).then(() => true)`,
          );
          await begin(page, wide, `${url}/sites/${gone}/settings`);
          await between(page);
          await page.evaluate(`document.querySelector("[data-part=remove] a").click(), true`);
          await opened(page, "remove");
          await link(page, { wait: 2_000 });
          await pressOn(page, wide, "#remove-form [type=submit]");
          await close(page, wide, "Close");
          await settled(page);
          if (moved) {
            if (wide) await pressOn(page, wide, `.side-sites a[href^="${SITE}"]`);
            else {
              await page.tapOn(".tabs a");
              await landed(page, `/sites/${gone}`);
              await page.waitFor(`document.querySelector(".choose") !== null`, "the site's name");
              await page.tapOn(".choose");
              await opened(page, "sites");
              await page.tapOn(`#dialog-sites a[href^="${SITE}"]`);
            }
            await landed(page, SITE);
            await page.waitFor(
              `document.querySelector(${JSON.stringify(NOTE)}) !== null`,
              "the site",
            );
            await pressOn(page, wide, NOTE);
            await opened(page, "note");
            await page.evaluate(`document.querySelector("#mark-text").value = "Half a text", true`);
          }
          await page.waitFor(`${SAID} === "${gone} removed"`, `${where}: the message`);
          const seen = await page.evaluate<string>(
            `[location.pathname, ${OPEN}, document.querySelector("#mark-text")?.value, window.stayed].join()`,
          );
          const want = moved ? `${SITE},note,Half a text,true` : "/,,,true";
          if (seen !== want) return `${where}: ${seen}`;
        }
      }
      return null;
    },
  },
  {
    what: "R506: both widths: a page the browser brings back as it was left closes a sheet whose entry is gone, and keeps one that is still there",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        await begin(page, wide, `${url}/`);
        const back = `dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })), true`;
        await pressOn(page, wide, "[popovertarget=dialog-order]");
        await opened(page, "order");
        await page.evaluate(back);
        await pause(100);
        if ((await page.evaluate(OPEN)) !== "order")
          return "the sheet was closed with its entry there";
        // As after a choice that the browser loaded in place of the sheet.
        await page.evaluate(`(() => { const { sheet, ...state } = history.state;
          history.replaceState(state, ""); })()`);
        await page.evaluate(back);
        await settled(page);
        await pause(100);
        const seen = await page.evaluate<string>(`[location.pathname, window.stayed].join()`);
        if (seen !== "/,true") return `${wide ? 1280 : 390}: ${seen}`;
        await pressOn(page, wide, "[popovertarget=dialog-order]");
        await opened(page, "order");
      }
      return null;
    },
  },
  {
    what: "R506, R543: 390 touch: two taps at once on Add a site in the list of sites open its form and send nothing",
    run: async (page, url) => {
      await begin(page, false, `${url}/`);
      await between(page);
      await page.tapOn(".choose");
      await opened(page, "sites");
      await pause(600);
      await pressTwice(page, false, '#dialog-sites a[href="/add"]');
      await pause(300);
      const seen = await page.evaluate<string>(
        `[${OPEN}, link.posts, document.querySelector("#host-err")?.textContent ?? ""].join()`,
      );
      return seen === "add,0," ? null : seen;
    },
  },
  {
    what: "R507: both widths: what failed does not come back once another text was taken for its day",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        await begin(page, wide, `${url}${SITE}`);
        await between(page);
        await pressOn(page, wide, NOTE);
        await opened(page, "note");
        await link(page, { post: "lost", wait: 1_200 });
        await sendNote(page, "Old", "2026-12-05");
        await close(page, wide, "Close");
        await settled(page);
        await pressOn(page, wide, NOTE);
        await opened(page, "note");
        await page.evaluate(`document.querySelector("#mark-text").value = "New", true`);
        await page.waitFor(`${SAID} === "No connection"`, "the failure");
        await link(page, {});
        await sendNote(page, "New", "2026-12-05");
        await page.waitFor(`${NOTES_LISTED}.includes("New|")`, "the note");
        await settled(page);
        await pause(600);
        await pressOn(page, wide, NOTE);
        await opened(page, "note");
        const seen = await noteState(page);
        if (!seen.startsWith("note||")) return `${wide ? 1280 : 390}: opened again: ${seen}`;
        // Close can stand where the press that opened the sheet was: at once it would be a double press.
        await pause(600);
        await close(page, wide, "Close");
        await settled(page);
        await pressOn(page, wide, ".message button");
        await page.waitFor(`${NOTES_LISTED} === ${JSON.stringify(SEEDED)}`, "Undo");
      }
      return null;
    },
  },
  {
    what: "R507: 390 touch: after a site was removed, Back says that it is not there",
    run: async (page, url) => {
      await begin(page, false, `${url}/sites/docs.example.com/settings`);
      await page.tapOn("[data-part=remove] a");
      await opened(page, "remove");
      await page.evaluate(`document.querySelector("#remove-form").requestSubmit(), true`);
      await page.waitFor(`${SAID} === "docs.example.com removed"`, "the message");
      await page.evaluate("history.back(), true");
      await page.waitFor(`location.pathname.endsWith("/settings")`, "Back");
      await page.waitFor(`document.body.dataset.screen === "missing"`, "that it is not there");
      return null;
    },
  },
];

/* ---------- the bar at the foot, the small bar at the top and the bars of the browser (R550 to R552) ---------- */

const NAMES = ["Overview", "Sources", "Pages", "Settings"];
/** The bar is its icons alone: smaller, and no name shows. */
const SMALL = `(() => {
  const names = [...document.querySelectorAll(".tabs span")].filter((el) => el.checkVisibility({ visibilityProperty: true }));
  const small = document.querySelector(".tabs").getBoundingClientRect().height < 60;
  return names.length === (small ? 0 : 4) ? small : "half of both";
})()`;
/** Waits until what was done is drawn. */
const DRAWN =
  "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))";
const isSmall = async (page: Page) => {
  await page.evaluate(DRAWN);
  const small = await page.evaluate<boolean | string>(SMALL);
  if (typeof small === "string") throw new Error(`the bar at the foot is ${small}`);
  return small;
};
/** Moves the page and says whether the bar is small then. */
async function movedTo(page: Page, y: number): Promise<boolean> {
  await page.evaluate(`scrollTo(0, ${y}), true`);
  return isSmall(page);
}
/** Taps what is in the window where it stands: `tapOn` moves the page to it first. */
async function tapHere(page: Page, selector: string): Promise<void> {
  const [x, y] = await page.evaluate<[number, number]>(`(() => {
    const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  })()`);
  await page.tap(x, y);
}
/** A finger goes down in the middle of the window, by each step in turn, and up. */
async function finger(page: Page, steps: readonly number[], each: () => Promise<void>) {
  let y = 300;
  const points = [y, ...steps.map((step) => (y += step))].map((at) => ({ x: 195, y: at }));
  await page.drag(points, async () => {
    await page.evaluate(DRAWN);
    await each();
  });
}

const BAR_CHECKS: Check[] = [
  {
    what: "R550: 390 touch: past 80 px down the bar is its icons, 8 px up bring the names back and less does not, on every screen",
    run: async (page, url) => {
      await scheme(page, "light");
      await size(page, false, 420);
      const steps = [
        [80, false],
        [81, true],
        [74, true],
        [73, false],
        [80, false],
        [81, true],
        [95, true],
        [88, true],
        [95, true],
        [87, false],
        [94, false],
        [95, true],
        [0, false],
      ] as const;
      let proved = 0;
      for (const path of ADDRESSES) {
        await page.navigate(`${url}${path}`);
        if (await isSmall(page)) return `${path}: it opens with the small bar`;
        const far = await page.evaluate<number>(
          "document.documentElement.scrollHeight - innerHeight",
        );
        // Too short to move that far: the bar stays whole.
        if (far < 95) {
          if (far <= 80 && (await movedTo(page, 95))) return `${path}: small on a short page`;
          continue;
        }
        proved += 1;
        for (const [i, [y, small]] of steps.entries())
          if ((await movedTo(page, y)) !== small)
            return `${path}: step ${i}, at ${y} px it is ${small ? "whole" : "small"}`;
      }
      return proved >= 8 ? null : `only ${proved} screens are long enough to prove it`;
    },
  },
  {
    what: "R550, R571: 390 touch: the small bar keeps its names for a screen reader and 44 px for a finger, clears the last row, and is whole with the focus of a key",
    run: async (page, url) => {
      await size(page, false);
      await page.navigate(`${url}/sources`);
      const end = await page.evaluate<number>("document.documentElement.scrollHeight");
      if (!(await movedTo(page, end))) return "at the end of the page it is whole";
      const gap = await page.evaluate<number>(`(() => {
        const rows = [...document.querySelectorAll("main .sec *")].filter((el) => el.checkVisibility() && el.getClientRects().length > 0);
        return document.querySelector(".tabs").getBoundingClientRect().top - Math.max(...rows.map((el) => el.getBoundingClientRect().bottom));
      })()`);
      if (gap < 0) return `it covers the last ${-gap} px of the page`;
      const tight = await page.evaluate<
        string[]
      >(`[...document.querySelectorAll(".tabs a")].filter((a) => {
        const r = a.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
        return ![[0, -22], [0, 21.9], [-22, 0], [21.9, 0]].every(([dx, dy]) => a.contains(document.elementFromPoint(x + dx, y + dy)));
      }).map((a) => a.textContent)`);
      if (tight.length > 0) return `under 44 px: ${tight.join(", ")}`;
      type Node = { role?: { value: string }; name?: { value: string } };
      const tree = (await page.send("Accessibility.getFullAXTree")) as { nodes: Node[] };
      const links = tree.nodes.filter((n) => n.role?.value === "link").map((n) => n.name?.value);
      const mute = NAMES.filter((name) => !links.includes(name));
      if (mute.length > 0) return `no name is read for ${mute.join(", ")}`;
      // The first key takes the focus, and the page, to its first link.
      await page.press("Tab", 9);
      await movedTo(page, end);
      await page.evaluate(`document.querySelectorAll(".tabs a")[2].focus({ preventScroll: true })`);
      if (await isSmall(page)) return "it is small though it has the focus of a key";
      await page.evaluate("document.activeElement.blur()");
      return (await isSmall(page)) ? null : "it is whole once the focus has gone";
    },
  },
  {
    what: "R550: 390 touch: a trembling finger, the bounce at both ends, a list, a sheet, a field, new figures and a higher window leave the bar as it is",
    run: async (page, url) => {
      await size(page, false);
      const path = "/pages?site=example.com";
      await page.navigate(`${url}${path}`);
      const seen: string[] = [];
      const keeps = async (what: string, small: boolean) => {
        if ((await isSmall(page)) !== small) seen.push(`${what}: ${small ? "whole" : "small"}`);
      };
      for (const y of [82, 300]) {
        // Up to 300 px it is small, down again by 20 px whole.
        for (const small of [true, false]) {
          await movedTo(page, 0);
          await movedTo(page, small ? y : y + 20);
          if (!small && (await movedTo(page, y))) return `at ${y} px it is not whole again`;
          await finger(page, [-3, 4, -5, 3, 2, -4, 5, -2], () =>
            keeps(`a finger trembles at ${y} px`, small),
          );
        }
      }

      // The bounce of a phone: the page is drawn past its end and comes back.
      const bounce = (ys: string) =>
        page.evaluate<string>(`(async () => {
          const most = document.documentElement.scrollHeight - innerHeight, was = [];
          const real = Object.getOwnPropertyDescriptor(window, "scrollY");
          for (const y of ${ys}) {
            Object.defineProperty(window, "scrollY", { ...real, get: () => y });
            dispatchEvent(new Event("scroll"));
            was.push(${SMALL});
          }
          Object.defineProperty(window, "scrollY", real);
          return was.join();
        })()`);
      await movedTo(page, 0);
      if ((await bounce("[0, -60, -20, -90, 0]")) !== Array(5).fill("false").join())
        seen.push("the bounce at the top");
      await page.evaluate("scrollTo(0, 400), true");
      await movedTo(page, 1e6);
      const ends = await bounce("[most, most + 60, most + 20, most + 90, most]");
      if (ends !== Array(5).fill("true").join()) seen.push("the bounce at the end");
      // Whole there, as on Back to the end of a screen.
      await page.evaluate("dispatchEvent(new PageTransitionEvent('pageshow')), true");
      await keeps("a new screen at its end", false);
      if ((await bounce("[most, most + 60, most + 20, most]")) !== Array(4).fill("false").join())
        seen.push("the bounce at the end, whole");
      await movedTo(page, 0);
      await movedTo(page, 1e6);

      // The bars of the browser go: the window is higher and the page at its end is pushed down.
      await size(page, false, PHONE.height + 80);
      await keeps("a higher window at the end", true);
      await size(page, false);
      await keeps("the window as it was", true);

      for (const small of [true, false]) {
        await page.navigate(`${url}${path}`);
        await movedTo(page, 0);
        await movedTo(page, small ? 200 : 260);
        if (!small) await movedTo(page, 200);
        await keeps("before a list is opened", small);
        const rest = "#rest-pages-narrow summary";
        const button = await page.evaluate<number>(
          `document.querySelector("${rest}").getBoundingClientRect().y + scrollY - 400`,
        );
        await movedTo(page, small ? button : button + 30);
        if (!small) await movedTo(page, button);
        await tapHere(page, rest);
        await keeps("a list was opened", small);

        // New figures: a row more over what is read moves the page with it.
        await page.evaluate(`document.querySelector(".sheet").prepend(Object.assign(
          document.createElement("p"), { id: "more", textContent: "More" })), true`);
        await keeps("the page grew", small);
        await page.evaluate(`document.querySelector("#more").remove(), true`);
        await keeps("the page shrank", small);

        await page.evaluate(`document.querySelector(".top-bar").insertAdjacentHTML("afterend",
          '<input id="typed" class="sr">'), document.querySelector("#typed").focus({ preventScroll: true }), true`);
        await page.evaluate(`scrollBy(0, ${small ? -60 : 60}), true`);
        await keeps("a field moves the page over the keyboard", small);
        await page.evaluate(`scrollBy(0, ${small ? 60 : -60}), true`);
        await page.evaluate("document.activeElement.blur()");
        await keeps("the keyboard goes", small);
        await page.evaluate(`document.querySelector("#typed").focus({ preventScroll: true })`);
        await movedTo(page, 0);
        await keeps("the top of the page, typing", false);
      }

      for (const small of [true, false]) {
        await page.navigate(`${url}${SITE}`);
        const y = await page.evaluate<number>(
          `Math.min(document.querySelector("${NOTE}").getBoundingClientRect().y + scrollY - 400,
            document.documentElement.scrollHeight - innerHeight - 40)`,
        );
        await movedTo(page, small ? y : y + 30);
        if (!small) await movedTo(page, y);
        await keeps("before the sheet", small);
        await tapHere(page, NOTE);
        await opened(page, "note");
        await keeps("a sheet is open", small);
        await page.evaluate(`scrollBy(0, ${small ? -30 : 30}), true`);
        await keeps("the page moves behind a sheet", small);
        await page.evaluate(`scrollBy(0, ${small ? 30 : -30}), true`);
        await close(page, false, "Close");
        await settled(page);
        await keeps("the sheet is closed", small);
      }
      return seen.length === 0 ? null : seen.join("; ");
    },
  },
  {
    what: "R550: 390 touch: the bar is whole on every new screen: after a tap on its small form, Back to where a screen was scrolled, and a reload there; at 1280 there is none",
    run: async (page, url) => {
      await size(page, false);
      await page.navigate(`${url}/sources`);
      if (!(await movedTo(page, 500))) return "the bar did not shrink";
      await tapHere(page, '.tabs a[href="/pages"]');
      await landed(page, "/pages");
      await page.waitFor(`document.body.dataset.screen === "pages"`, "the pages");
      if (await isSmall(page)) return "it is small on the screen opened from it";
      if (!(await movedTo(page, 300))) return "the bar of the next screen did not shrink";
      await page.evaluate("setTimeout(() => history.back()), true");
      await page.waitFor(`document.body.dataset.screen === "sources" && scrollY === 500`, "Back");
      if (await isSmall(page)) return "it is small on Back";
      if (await movedTo(page, 505)) return "it shrinks 5 px after Back";
      if (!(await movedTo(page, 520))) return "it does not shrink after Back";
      // Scrolled by the browser before all of it is there.
      const { identifier } = (await page.send("Page.addScriptToEvaluateOnNewDocument", {
        source: `document.addEventListener("DOMContentLoaded", () => {
          for (const y of [100, 300]) {
            scrollTo(0, y);
            dispatchEvent(new Event("scroll"));
          }
          window.early = document.documentElement.hasAttribute("data-small-bar");
        });`,
      })) as { identifier: string };
      const loaded = new Promise<void>((done) => page.on("Page.loadEventFired", () => done()));
      await page.send("Page.reload");
      await loaded;
      await page.dropScript(identifier);
      await pause(200);
      if (await page.evaluate<boolean>("scrollY < 100")) return "a reload does not scroll the page";
      if (await page.evaluate<boolean>("window.early")) return "it is small while the page loads";
      if (await isSmall(page)) return "it is small after a reload";
      await movedTo(page, 520);
      if (!(await movedTo(page, 540))) return "it does not shrink after a reload";
      await size(page, true);
      return (await shows(page, ".tabs")) ? "it shows at 1280 px" : null;
    },
  },
  {
    what: "R551: 390 touch: on every address the small top bar holds the name and the figure of its own screen, opened in place and brought up to date too",
    run: async (page, url) => {
      await size(page, false);
      const NAME = `[...document.querySelectorAll("h1 .tt, h1 .choose .tt")].find((el) => el.checkVisibility())?.textContent`;
      const FIGURE = `document.querySelector("[data-part=figure], .total summary b")?.textContent ?? "none"`;
      const BAR = `[document.querySelector(".top-bar .tt").textContent,
        document.querySelector("[data-part=top-figure]")?.textContent ?? "none"].join()`;
      const own = async (where: string) => {
        const [want, seen] = await page.evaluate<[string, string]>(
          `[[${NAME}, ${FIGURE}].join(), ${BAR}]`,
        );
        return want === seen ? null : `${where}: it says ${seen}, the screen ${want}`;
      };
      const figures = new Set<string>();
      for (const path of ADDRESSES) {
        await page.navigate(`${url}${path}`);
        const fault = await own(path);
        if (fault !== null) return fault;
        figures.add(await page.evaluate<string>(BAR));
      }
      if (figures.size < 8) return `only ${figures.size} different bars`;
      await page.navigate(`${url}/sources`);
      await page.evaluate("window.stayed = true");
      for (const [tap, screen] of [
        ['.lengths a[href*="r=7d"]', "sources"],
        ['.tabs a[href^="/pages"]', "pages"],
        ['.tabs a[href^="/settings"]', "settings"],
      ] as const) {
        const before = await page.evaluate<string>(`${BAR} + location.href`);
        await page.tapOn(tap);
        await page.waitFor(
          `document.body.dataset.screen === "${screen}" && ${BAR} + location.href !== ${JSON.stringify(before)}`,
          `${screen} in place`,
        );
        const fault = await own(`${screen} in place`);
        if (fault !== null) return fault;
      }
      // The server has newer figures: both places say them, though the page has been scrolled.
      await page.navigate(`${url}${SITE}`);
      await movedTo(page, 500);
      await page.evaluate(`(() => { const real = window.fetch, old = ${FIGURE};
        window.fetch = async (...asked) => { const answer = await real(...asked);
          return new Response((await answer.text()).replaceAll(">" + old + "<", ">98,765<"), answer); }; })()`);
      await broughtUp(page);
      if ((await page.evaluate(BAR)) !== "example.com,98,765")
        return `brought up to date it says ${await page.evaluate<string>(BAR)}`;
      const fault = await own("brought up to date");
      if (fault !== null) return fault;
      if (!(await page.evaluate<boolean>("window.stayed !== false && scrollY === 500")))
        return "the refresh moved the page";
      return (await isSmall(page)) ? null : "the refresh made the bar at the foot whole";
    },
  },
  {
    what: "R552: on a phone, installed and in a browser: the ground of the clock is the panel's colour and goes over into the panel without an edge, scrolled too",
    run: async (page, url) => {
      const insets = (top: number) =>
        page.send("Emulation.setSafeAreaInsetsOverride", { insets: { top, topMax: top } });
      await size(page, false);
      try {
        // An installed app paints that ground over what the page has there, a browser its own bar above it.
        for (const top of [59, 0]) {
          await insets(top);
          for (const value of ["light", "dark"] as const) {
            await scheme(page, value);
            for (const path of ["/pages", SITE])
              for (const y of [0, 20, 48]) {
                await page.navigate(`${url}${path}`);
                await page.evaluate(`scrollTo(0, ${y}), true`);
                await page.evaluate(DRAWN);
                await page.waitFor("document.getAnimations().length === 0", "the top at rest");
                const { data } = (await page.send("Page.captureScreenshot", {
                  format: "png",
                  clip: { x: 0, y: 0, width: 390, height: top + 120, scale: 1 },
                })) as { data: string };
                // In the margin, where nothing but the ground is drawn, on the side of the light.
                const rows = await page.evaluate<number[]>(`(async () => {
                  const bytes = Uint8Array.from(atob("${data}"), (one) => one.charCodeAt(0));
                  const image = await createImageBitmap(new Blob([bytes]));
                  const ink = new OffscreenCanvas(390, ${top + 120}).getContext("2d");
                  ink.drawImage(image, 0, 0, 390, ${top + 120});
                  const { data } = ink.getImageData(383, 0, 1, ${top + 120});
                  return Array.from({ length: ${top + 120} }, (_, i) => data[4 * i] + data[4 * i + 1] + data[4 * i + 2]);
                })()`);
                const [first = 0] = rows;
                const where = `${value}, ${path} at ${y} px, ${top} px of clock`;
                const other = rows.slice(0, top).findIndex((one) => Math.abs(one - first) > 3);
                if (other >= 0) return `${where}: another colour ${other} px down behind the clock`;
                const edge = rows.findIndex(
                  (one, i) => i > 0 && Math.abs(one - (rows[i - 1] ?? one)) > 6,
                );
                if (edge >= 0) return `${where}: an edge ${edge} px down`;
                if (Math.max(...rows) - first < 12)
                  return `${where}: no light, so nothing is proved`;
              }
          }
        }
      } finally {
        await insets(0);
      }
      return null;
    },
  },
  {
    what: "R552: installed on a phone that starts with a window too short by the clock, every screen is as high as the whole one, so that it gets it; with all of it no screen is higher than in a browser",
    run: async (page, url) => {
      await size(page, false);
      await page.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 59, topMax: 59 } });
      try {
        for (const path of ADDRESSES) {
          await page.navigate(`${url}${path}`);
          // A headless browser is never an installed app, nor is its window ever too short: the page's
          // own rules are put on it once more, for an installed app and with the largest window given.
          const heights = await page.evaluate<number[][]>(`(async () => {
            const { href } = document.querySelector("link[rel=stylesheet]");
            const text = await (await fetch(href)).text();
            const installed = text.replaceAll("(display-mode: standalone)", "all");
            const root = document.documentElement;
            const read = (rules) => {
              const sheet = new CSSStyleSheet();
              sheet.replaceSync(rules);
              document.adoptedStyleSheets = [sheet];
              return [root.scrollHeight, document.body.offsetHeight, innerHeight];
            };
            const seen = [text, installed, installed.replaceAll("100lvh", "903px")].map(read);
            document.adoptedStyleSheets = [];
            return installed === text ? [] : seen;
          })()`);
          const [plain, whole, short] = heights;
          if (!plain || !whole || !short) return "no rule for an installed app";
          if (plain.join() !== whole.join())
            return `${path}: ${whole.join(", ")} px installed, ${plain.join(", ")} px in a browser`;
          if (short.slice(0, 2).some((height) => height < 903))
            return `${path}: only ${short.join(", ")} px high on a screen of 903 px`;
        }
      } finally {
        await page.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 0, topMax: 0 } });
      }
      return null;
    },
  },
  {
    what: "R552: installed on a tablet: the clock stands on the panel's colour in both themes, and nothing of a screen lies under it",
    run: async (page, url) => {
      const insets = (top: number) =>
        page.send("Emulation.setSafeAreaInsetsOverride", { insets: { top, topMax: top } });
      await size(page, true);
      await insets(24);
      try {
        for (const value of ["light", "dark"] as const) {
          await scheme(page, value);
          for (const path of ADDRESSES)
            for (const y of [0, 300]) {
              await page.navigate(`${url}${path}`);
              await page.evaluate(`scrollTo(0, ${y}), true`);
              await page.evaluate(DRAWN);
              const fault = await page.evaluate<string | null>(`(() => {
                const strip = getComputedStyle(document.querySelector("#main"), "::before");
                const probe = document.body.appendChild(document.createElement("i"));
                probe.style.color = "var(--panel)";
                const want = getComputedStyle(probe).color;
                probe.remove();
                if (strip.display === "none" || strip.opacity !== "1" || strip.height !== "24px" || strip.backgroundColor !== want)
                  return [strip.display, strip.opacity, strip.height, strip.backgroundColor].join(" ");
                const under = [...document.querySelectorAll(".side, .side > *, .panel, .sheet, #main > *")]
                  .filter((el) => el.getClientRects().length > 0 && el.getBoundingClientRect().top + (el.closest(".side") ? 0 : scrollY) < 24);
                return under.length === 0 ? null : under[0].className + " lies under the clock";
              })()`);
              if (fault !== null) return `${value}, ${path} at ${y} px: ${fault}`;
            }
        }
      } finally {
        await insets(0);
      }
      return null;
    },
  },
  {
    what: "R552: both widths and themes: the browser's bar has the colour at the top of every screen, scrolled and opened in place too, and with a theme chosen against the device's",
    run: async (page, url) => {
      const FAULT = `(() => {
        const bar = [...document.querySelectorAll("meta[name=theme-color]")].find((one) => matchMedia(one.media || "all").matches);
        const probe = document.body.appendChild(document.createElement("i"));
        probe.style.color = bar?.content;
        const want = getComputedStyle(probe).color;
        probe.remove();
        const at = (x) => [...document.elementsFromPoint(x, 1), document.documentElement]
          .map((el) => getComputedStyle(el).backgroundColor).find((colour) => /^rgb\\(/.test(colour));
        const seen = [2, innerWidth / 2, innerWidth - 20].map(at).find((colour) => colour !== want);
        if (seen !== undefined) return "the bar is " + want + ", the top " + seen;
        // Safari on a phone takes its colour from what is fixed at the top edge, more than 10 px high and
        // as wide as the window, else from the body.
        const edge = innerWidth >= 1000 ? null : [...document.querySelectorAll("body, body *")].findLast((el) => {
          const { position, visibility } = getComputedStyle(el);
          const { top, bottom, width } = el.getBoundingClientRect();
          return position === "fixed" && visibility === "visible" && top <= 0 && bottom > 10 && width >= innerWidth * 0.9;
        });
        const taken = edge === null ? want : getComputedStyle(edge ?? document.body).backgroundColor;
        return taken === want ? null : "Safari takes " + taken + " for the top, not " + want;
      })()`;
      const seen = new Set<string>();
      for (const wide of [false, true])
        for (const value of ["light", "dark"] as const) {
          await size(page, wide, 500);
          await scheme(page, value);
          const where = `${wide ? 1280 : 390} ${value}`;
          for (const path of ADDRESSES) {
            await page.navigate(`${url}${path}`);
            for (const y of wide ? [0] : [0, 30, 120, 400]) {
              await page.evaluate(`scrollTo(0, ${y}), true`);
              await page.evaluate(DRAWN);
              const fault = await page.evaluate<string | null>(FAULT);
              if (fault !== null) return `${where}, ${path} at ${y} px: ${fault}`;
            }
          }
          await page.navigate(`${url}/`);
          await page.evaluate(
            `document.querySelector("${wide ? ".side" : ".tabs"} a[href='/settings']").click(), true`,
          );
          await landed(page, "/settings");
          const fault = await page.evaluate<string | null>(FAULT);
          if (fault !== null) return `${where}, Settings in place: ${fault}`;
          seen.add(
            await page.evaluate<string>(`[...document.querySelectorAll("meta[name=theme-color]")]
              .find((one) => matchMedia(one.media || "all").matches).content`),
          );
          // A theme chosen against the device's, at once and from the start of the next page.
          const other = value === "light" ? "dark" : "light";
          await page.evaluate(`document.querySelector(".seg [value=${other}]").click(), true`);
          try {
            for (const path of [null, "/", SITE, "/settings"]) {
              if (path !== null) await page.navigate(`${url}${path}`);
              const now = await page.evaluate("document.documentElement.dataset.theme");
              if (now !== other) return `${where}, ${path ?? "at once"}: ${other} is not on`;
              await page.evaluate(DRAWN);
              const wrong = await page.evaluate<string | null>(FAULT);
              if (wrong !== null)
                return `${where}, ${other} chosen, ${path ?? "at once"}: ${wrong}`;
            }
          } finally {
            await page.evaluate("localStorage.clear(), true");
          }
        }
      return seen.size === 4 ? null : `only ${seen.size} colours`;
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
  checks: [...CHECKS, ...ADD_CHECKS, ...SHEET_CHECKS, ...LATE_CHECKS, ...BAR_CHECKS],
  shots,
};

if (import.meta.main) await runScreen(shellScreen);
