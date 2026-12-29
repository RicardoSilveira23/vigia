// Drives Settings in a headless Chromium: the choice between Automatic, Light and Dark (R544, R552),
// the code that is copied, and the first visit of a new site as it comes (R546), in the sheet that adds
// it and on the screens that wait for it. One PASS or FAIL line per behaviour; exits 1 on a FAIL, 2
// without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run settings

import { PREVIEW_NOW } from "../src/preview";
import { openStore, type Store, withPairs } from "../src/store";
import { type Page, pause } from "./browser";
import { type Check, runScreen, type Screen } from "./screen";
import { NEW_SITE, seeded, serve } from "./states";
import { sizeTo, type Theme, themeTo } from "./views";

interface Context {
  readonly url: string;
  readonly store: Store;
}

const DAY = 86_400_000;
/** The first visit shows within so long of being counted (R546). */
const WITHIN_MS = 5_000;
const CAME = "The first visit is here";

const choice = (name: "auto" | "light" | "dark") => `.seg label:has([value=${name}])`;

/** The theme as it is drawn, the choice marked, and where the thumb stands. */
const drawn = (page: Page) =>
  page.evaluate<{ theme: string; marked: string; thumb: string }>(`(() => ({
    theme: matchMedia("(prefers-color-scheme: dark)").matches && !document.documentElement.dataset.theme
      ? "dark" : document.documentElement.dataset.theme ?? "light",
    marked: document.querySelector(".seg input:checked").value,
    thumb: getComputedStyle(document.querySelector(".seg"), "::before").translate }))()`);

/** The colours that say which theme is on: the page's and the browser's bar. */
const colours = (page: Page) =>
  page.evaluate<string>(`getComputedStyle(document.body).backgroundColor + " " +
    [...document.querySelectorAll("meta[name=theme-color]")]
      .find((bar) => matchMedia(bar.media || "all").matches)?.content`);

/** Settings on a device in a theme, as a browser that never chose. */
async function fresh(page: Page, { url }: Context, device: Theme): Promise<void> {
  await themeTo(page, device);
  await page.navigate(`${url}/settings`);
  await page.evaluate("localStorage.clear(), true");
  await page.navigate(`${url}/settings`);
}

/** Runs a script before every load, until `run` is over. */
async function before<T>(page: Page, source: string, run: () => Promise<T>): Promise<T> {
  const { identifier } = (await page.send("Page.addScriptToEvaluateOnNewDocument", { source })) as {
    identifier: string;
  };
  try {
    return await run();
  } finally {
    await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  }
}

/** Notes the questions for the first visit: when each was asked and what came back. */
const COUNT_ASKED = `window.__asked = [];
  { const real = window.fetch;
    window.fetch = async (to, options) => {
      if (!options?.headers?.["x-vigia-waits"]) return real(to, options);
      const one = { at: performance.now(), status: 0, size: 0 };
      window.__asked.push(one);
      if (window.__cut) throw new TypeError("no connection");
      const answer = await real(to, options);
      one.status = answer.status;
      one.size = (await answer.clone().text()).length;
      return answer; }; }`;
const asked = (page: Page) =>
  page.evaluate<{ at: number; status: number; size: number }[]>("window.__asked");

/** The first visit of a site, counted now. */
function visit(store: Store, host: string): void {
  const site = store.sites().find((one) => one.host === host);
  if (site === undefined) throw new Error(`${host} is not there`);
  store.applyBatch({
    hits: [
      withPairs({
        ...{ siteId: site.id, at: PREVIEW_NOW - 60_000, siteVisit: true, pageVisit: true },
        ...{ page: "/", referrer: "", campaign: "", country: "PT" },
        ...{ browser: "Firefox", system: "Linux", size: "Laptop" },
      }),
    ],
  });
}

/** Adds a site that waits, and takes it away after the check. */
const withNew = (
  what: string,
  run: (page: Page, context: Context) => Promise<string | null>,
): Check<Context> => ({
  what,
  run: async (page, context) => {
    context.store.addSite(NEW_SITE, PREVIEW_NOW - DAY);
    try {
      return await before(page, COUNT_ASKED, () => run(page, context));
    } finally {
      for (const { id, host } of context.store.sites())
        if (host === NEW_SITE || host.startsWith("added.")) context.store.removeSite(id);
    }
  },
});

const CHECKS: readonly Check<Context>[] = [
  {
    what: "R544, R552: 390 touch: Automatic follows the device while it is open; a tap on Light or Dark holds, with the browser's bar, on every screen and page",
    run: async (page, context) => {
      await sizeTo(page, 390, 2);
      await fresh(page, context, "dark");
      const dark = await colours(page);
      if ((await drawn(page)).marked !== "auto") return "a new browser is not on Automatic";
      await themeTo(page, "light");
      const light = await colours(page);
      if (light === dark) return "Automatic did not follow the device";
      const before = await drawn(page);
      await page.tapOn(choice("dark"));
      const now = await drawn(page);
      if (now.marked !== "dark" || now.thumb === before.thumb)
        return `a tap: ${JSON.stringify(now)}`;
      if ((await colours(page)) !== dark) return `Dark is drawn as ${await colours(page)}`;
      await page.tapOn('.tabs a[href="/pages"]');
      await page.waitFor(`document.body.dataset.screen === "pages"`, "Pages");
      if ((await colours(page)) !== dark) return "it did not hold on the next screen";
      if (await page.evaluate<boolean>(`document.querySelector(".seg") !== null`))
        return "Pages has the choice too";
      await page.navigate(`${context.url}/`);
      if ((await colours(page)) !== dark) return "it did not hold on the next page";
      // Chosen, it stays whatever the device does.
      await themeTo(page, "dark");
      await themeTo(page, "light");
      if ((await colours(page)) !== dark) return "the device's change took the choice away";
      await page.tapOn('.tabs a[href="/settings"]');
      await page.waitFor(`document.querySelector(".seg") !== null`, "Settings");
      if ((await drawn(page)).marked !== "dark") return "Settings opened in place marks another";
      await page.tapOn(choice("auto"));
      if ((await colours(page)) !== light) return "Automatic did not go back to the device's";
      const kept = await page.evaluate<string | null>(`localStorage.getItem("vigia-theme")`);
      return kept === null ? null : `Automatic keeps ${kept}`;
    },
  },
  {
    what: "R544: a choice shows within 100 ms",
    run: async (page, context) => {
      await sizeTo(page, 390, 2);
      await fresh(page, context, "light");
      const took = await page.evaluate<number>(`(async () => {
        const was = getComputedStyle(document.body).backgroundColor;
        const from = performance.now();
        document.querySelector('.seg [value=dark]').click();
        while (getComputedStyle(document.body).backgroundColor === was) await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        return performance.now() - from; })()`);
      return took < 100 ? null : `it took ${Math.round(took)} ms`;
    },
  },
  {
    what: "R544: the first paint has the theme chosen and the thumb at its place, also against the device's own; a choice made in 2.3 is kept",
    run: async (page, context) => {
      await sizeTo(page, 390, 2);
      // Every frame until the page is whole: what the root says and where the thumb stands.
      const frames = `window.__frames = [];
        (function look() {
          const track = document.querySelector(".seg");
          if (document.body) window.__frames.push(getComputedStyle(document.documentElement).colorScheme +
            (track ? " " + getComputedStyle(track, "::before").translate : ""));
          if (document.readyState !== "complete" || window.__frames.length < 5) requestAnimationFrame(look);
          else window.__looked = true;
        })()`;
      for (const [device, kept, theme] of [
        ["light", "dark", "dark"],
        ["dark", "light", "light"],
        ["light", '{"theme":"dark","device":"light"}', "dark"],
        ["dark", '{"theme":"light","device":"dark"}', "light"],
        // The device turned since: 2.3 forgot the choice, it was made all the same.
        ["dark", '{"theme":"dark","device":"light"}', "dark"],
        ["dark", "neither", ""],
      ] as const) {
        await fresh(page, context, device);
        await page.evaluate(`localStorage.setItem("vigia-theme", ${JSON.stringify(kept)}), true`);
        const wrong = await before(page, frames, async () => {
          await page.navigate(`${context.url}/settings`);
          await page.waitFor("window.__looked", "the first frames");
          const seen = await page.evaluate<string[]>("window.__frames");
          const schemes = new Set(seen.map((one) => one.split(" ")[0]));
          const thumbs = new Set(seen.filter((one) => one.includes(" ")));
          if (schemes.size !== 1 || thumbs.size !== 1) return `it changed: ${seen.join(", ")}`;
          const { marked } = await drawn(page);
          if (marked !== (theme || "auto")) return `${marked} is marked`;
          const root = await page.evaluate<string>(`document.documentElement.dataset.theme ?? ""`);
          return root === theme ? null : `the root says "${root}"`;
        });
        if (wrong !== null) return `${kept} on a ${device} device: ${wrong}`;
      }
      await page.evaluate("localStorage.clear(), true");
      return null;
    },
  },
  {
    what: "R544, R561: 1280 keys: Tab reaches the choice once, the arrows move and apply it, the focus shows; another tab follows",
    run: async (page, context) => {
      await sizeTo(page, 1280);
      await fresh(page, context, "light");
      const second = await page.tab();
      try {
        await second.page.navigate(`${context.url}/settings`);
        await page.evaluate(`document.querySelector(".side a[href='/settings']").focus(), true`);
        await page.press("Tab", 9);
        const on = () => page.evaluate<string>("document.activeElement.value ?? ''");
        if ((await on()) !== "auto") return `Tab reached "${await on()}"`;
        await page.press("ArrowRight", 39);
        await page.press("ArrowRight", 39);
        const { theme, marked } = await drawn(page);
        if (theme !== "dark" || marked !== "dark" || (await on()) !== "dark")
          return `two arrows lead to ${marked}, drawn ${theme}`;
        const ring = await page.evaluate<string>(
          `getComputedStyle(document.activeElement.closest("label")).outlineStyle`,
        );
        if (ring !== "solid") return "the focus does not show";
        await second.page.waitFor(
          `document.documentElement.dataset.theme === "dark" && document.querySelector("[value=dark]").checked`,
          "the other tab to follow",
        );
        await page.press("Tab", 9);
        return (await on()) === "" ? null : `the next Tab stays at ${await on()}`;
      } finally {
        await second.end();
        await page.evaluate("localStorage.clear(), true");
      }
    },
  },
  {
    what: "R506: without the script neither the choice, the switches nor a button to copy stands there, and no empty card",
    run: async (page, { url }) => {
      await page.send("Emulation.setScriptExecutionDisabled", { value: true });
      try {
        for (const path of ["/settings", "/sites/example.com/settings"]) {
          await page.navigate(`${url}${path}`);
          const seen = await page.evaluate<string[]>(`[...document.querySelectorAll(
            ".stack, .seg, .toggle, [data-copy]")].filter((el) => el.checkVisibility()).map((el) => el.className)`);
          if (seen.length > 0) return `${path} shows ${seen.join(", ")}`;
          if (!(await page.evaluate<boolean>(`document.querySelector(".code").checkVisibility()`)))
            return `${path} has no code to select`;
        }
        return null;
      } finally {
        await page.send("Emulation.setScriptExecutionDisabled", { value: false });
      }
    },
  },
  {
    what: "R546: the code of all sites and of one is copied whole, and the message says so; refused, it is selected",
    run: async (page, { url }) => {
      await sizeTo(page, 390, 2);
      const line = '<script defer src="https://count.example.com/count.js"></script>';
      for (const path of ["/settings", "/sites/example.com/settings"]) {
        for (const refused of [false, true]) {
          await page.navigate(`${url}${path}`);
          await page.evaluate(`Object.defineProperty(navigator, "clipboard", { value: { writeText: (text) => {
            window.__copied = text; return ${refused ? "Promise.reject(new Error())" : "Promise.resolve()"}; } } });
            document.execCommand = () => false; true`);
          await page.tapOn("[data-copy]");
          const says = refused
            ? "Copying is blocked here. Select the text and copy it."
            : "Code copied";
          await page.waitFor(
            `document.querySelector(".message span")?.textContent === "${says}"`,
            says,
          );
          const got = await page.evaluate<string>(
            refused ? "getSelection().toString().replaceAll('\\n', '')" : "window.__copied",
          );
          if (got !== line) return `${path}: ${refused ? "selected" : "copied"} "${got}"`;
        }
      }
      return null;
    },
  },
  withNew(
    "R546: 390 touch: in the sheet that adds a site the first visit shows within 5 s of being counted, said once, and Overview behind it has the site",
    async (page, { url, store }) => {
      await sizeTo(page, 390, 2);
      await page.navigate(`${url}/`);
      await page.tapOn(".choose");
      await page.waitFor(`document.querySelector("#dialog-sites:modal") !== null`, "the sites");
      await page.tapOn('#dialog-sites a[href="/add"]');
      await page.waitFor(`document.querySelector("#dialog-add:modal") !== null`, "the sheet");
      await page.evaluate(`document.querySelector("#host").value = "added.example.com", true`);
      // Its button is where the finger was: at once, this would be the second tap of a double one.
      await pause(600);
      await page.tapOn("#add-form [type=submit]");
      await page.waitFor(`document.querySelector("#dialog-add .live") !== null`, "the code");
      // Nothing is said before there is something to say.
      await pause(4_500);
      const waits = await asked(page);
      if (waits.length === 0) return "it does not ask";
      if (waits.some(({ status, size }) => status !== 204 || size !== 0))
        return `the answers are ${JSON.stringify(waits)}`;
      visit(store, "added.example.com");
      const from = Date.now();
      await page.waitFor(
        `document.querySelector("#dialog-add .live")?.textContent === "${CAME}"`,
        "the first visit in the sheet",
        WITHIN_MS,
      );
      const took = Date.now() - from;
      if (took > WITHIN_MS) return `it took ${took} ms`;
      await page.waitFor(
        `[...document.querySelectorAll("#main a")].some((a) => a.getAttribute("href").startsWith("/sites/added.example.com") && !/[Ww]ait/.test(a.textContent))`,
        "the site on Overview",
      );
      const after = (await asked(page)).length;
      await pause(4_500);
      if ((await asked(page)).length !== after) return "it asks on after the visit came";
      return (await page.evaluate<boolean>(`document.querySelector("#dialog-add:modal") !== null`))
        ? null
        : "the sheet closed";
    },
  ),
  withNew(
    "R546: 1280 mouse: a waiting site's screen turns into the site's own within 5 s of the visit, says so once, and keeps a reader by keys in the page",
    async (page, { url, store }) => {
      await sizeTo(page, 1280);
      await page.navigate(`${url}/sites/${NEW_SITE}`);
      await page.evaluate(`(() => { window.__said = [];
        new MutationObserver((all) => { for (const { target } of all) {
          const line = (target.closest ? target : target.parentElement)?.closest("[role=status]");
          if (line?.textContent) window.__said.push(line.textContent); } })
          .observe(document.body, { childList: true, characterData: true, subtree: true });
        document.querySelector("#main [data-copy]").focus(); return true; })()`);
      await pause(4_500);
      visit(store, NEW_SITE);
      await page.waitFor(
        `document.querySelector("#main .figure")?.textContent === "1"`,
        "the first visit",
        WITHIN_MS,
      );
      await pause(300);
      const said = await page.evaluate<string[]>("window.__said");
      if (said.filter((one) => one === CAME).length !== 1) return `said ${JSON.stringify(said)}`;
      if (!(await page.evaluate<boolean>(`document.activeElement.id === "main"`)))
        return "the focus was lost";
      const times = (await asked(page)).map(({ at }) => at);
      const gaps = times.slice(1).map((at, i) => at - (times[i] ?? 0));
      if (gaps.some((gap) => gap < 2_000 || gap > WITHIN_MS))
        return `asked every ${gaps.join()} ms`;
      await pause(4_500);
      return (await asked(page)).length === times.length ? null : "it asks on after the visit came";
    },
  ),
  withNew(
    "R546: a page nobody looks at does not ask; without a connection it asks ever less, and at once when it is back",
    async (page, { url }) => {
      await sizeTo(page, 390, 2);
      await page.navigate(`${url}/sources?site=${NEW_SITE}`);
      await page.evaluate(
        `Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }), true`,
      );
      await pause(5_000);
      if ((await asked(page)).length > 0) return "it asks while hidden";
      await page.evaluate(`delete document.visibilityState; window.__cut = true;
        document.dispatchEvent(new Event("visibilitychange"))`);
      // After 5 s, then after 10, each at the next tick of a second.
      await page.waitFor("window.__asked.length >= 3", "the third question", 25_000);
      const tries = (await asked(page)).map(({ at }) => at);
      const gaps = tries.slice(1).map((at, i) => at - (tries[i] ?? 0));
      if (gaps.length < 2 || gaps.some((gap, i) => gap < (gaps[i - 1] ?? 0) * 1.5))
        return `without a connection it asks after ${gaps.map(Math.round).join()} ms`;
      await page.evaluate(`window.__cut = false; dispatchEvent(new Event("online"))`);
      await page.waitFor(`window.__asked.at(-1).status === 204`, "the question at once", 1_000);
      return null;
    },
  ),
  {
    what: "R546: over all sites it asks no more after 30 minutes until the reader is back, and says nothing of a visit when the last site is removed",
    run: (page) =>
      waiting([NEW_SITE], ({ url, store }) =>
        before(page, COUNT_ASKED, async () => {
          await sizeTo(page, 390, 2);
          await page.navigate(`${url}/`);
          await page.evaluate(`(() => { window.__said = [];
            new MutationObserver(() => { for (const { textContent } of document.querySelectorAll("[role=status]"))
              if (textContent) window.__said.push(textContent); })
              .observe(document.body, { childList: true, characterData: true, subtree: true });
            return true; })()`);
          await page.waitFor("window.__asked.at(-1)?.status === 204", "the first question");
          await page.evaluate(
            "window.__now = Date.now, Date.now = () => window.__now() + 31 * 60_000, true",
          );
          await pause(5_000);
          if ((await asked(page)).length > 1) return "it asks after 30 minutes";
          await page.evaluate(`document.dispatchEvent(new Event("visibilitychange"))`);
          await page.waitFor("window.__asked.at(1)?.status === 204", "the question on return");
          for (const { id } of store.sites()) store.removeSite(id);
          await page.waitFor(
            `document.querySelector("main[data-waits]") === null`,
            "the screen without a site",
            WITHIN_MS,
          );
          await pause(300);
          const said = await page.evaluate<string[]>("window.__said");
          return said.includes(CAME) ? `said ${JSON.stringify(said)}` : null;
        }),
      ),
  },
  {
    what: "R544a: 390 touch: the last site removed and another added in Settings: the switches come back as this device has them",
    run: (page) =>
      waiting(["typo.example.com"], async ({ url }) => {
        await sizeTo(page, 390, 2);
        await page.navigate(`${url}/settings`);
        const press = async (selector: string, until: string, what: string) => {
          await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click(), true`);
          await page.waitFor(until, what);
        };
        const screen = (name: string) => `document.body.dataset.screen === "${name}"`;
        await press(
          '#main a[href^="/sites/typo.example.com/settings"]',
          screen("site-settings"),
          "its settings",
        );
        await press(
          "[data-part=remove] a",
          `document.querySelector("#dialog-remove:modal") !== null`,
          "the question",
        );
        await press("#remove-form [type=submit]", `location.pathname === "/"`, "the site to go");
        await press('.tabs a[href="/settings"]', screen("settings"), "Settings");
        await press(
          '#main a[href="/add"]',
          `document.querySelector("#dialog-add:modal") !== null`,
          "the sheet",
        );
        await page.evaluate(`(() => { const form = document.querySelector("#add-form");
          form.host.value = "right.example.com"; form.requestSubmit(); return true; })()`);
        await page.waitFor(`document.querySelector("#dialog-add .live") !== null`, "the code");
        await page.waitFor(
          `document.querySelectorAll("#notifications [data-kind][aria-busy]").length === 2`,
          "the switches as this device has them",
        );
        return null;
      }),
  },
];

/** Sites of its own that wait, served for one check and gone after it. */
async function waiting<T>(
  hosts: readonly string[],
  run: (context: Context) => Promise<T>,
): Promise<T> {
  const store = openStore(":memory:", { now: () => PREVIEW_NOW });
  for (const host of hosts) store.addSite(host, PREVIEW_NOW - DAY);
  const server = serve(store, PREVIEW_NOW, { pushContact: true });
  try {
    return await run({ store, url: `http://127.0.0.1:${server.port}` });
  } finally {
    await server.stop(true);
    store.close();
  }
}

/** Settings on the preview's sites, served from a store the checks can write to. */
export const settingsScreen: Screen<Context> = {
  name: "settings",
  async start() {
    const store = seeded(PREVIEW_NOW);
    const server = serve(store, PREVIEW_NOW, { pushContact: true });
    return {
      context: { store, url: `http://127.0.0.1:${server.port}` },
      async stop() {
        await server.stop(true);
        store.close();
      },
    };
  },
  checks: CHECKS,
};

if (import.meta.main) await runScreen(settingsScreen);
