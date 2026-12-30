// Every view of the dashboard the frames draw, for `bun run visual` and the sweeps of `bun run touch`.

import type { Page } from "./browser";
import { focusGraph, leaveGraph } from "./graph";
import { drawnSwitches, PUSH_STAND_IN } from "./push-stand-in";
import { EARLY_SITE, NEW_SITE, STOPPED_SITE, type Urls } from "./states";

export interface View {
  /** The reference name: `<name>-<width>-<theme>.png`. */
  readonly name: string;
  /** Which frame of tests/visual/frames/ draws this view, or the screen it is a state of. */
  readonly frame: string;
  readonly url: (urls: Urls) => string;
  /** Brings the loaded page to the state drawn, as posting a refused name. */
  readonly prepare?: (page: Page) => Promise<void>;
}

/** Opens a sheet by its control, which a width may not show. */
async function open(page: Page, name: string, control: string): Promise<void> {
  await page.evaluate(`document.querySelector(${JSON.stringify(control)}).click(), true`);
  await page.waitFor(`document.querySelector("#dialog-${name}:modal") !== null`, `${name} to open`);
}

/** Every form sent from now on is answered with a page there is, so that nothing changes. */
const answered = (page: Page, path: string) =>
  page.evaluate(`(() => { const real = window.fetch;
    window.fetch = (to, options) => options?.method === "POST" ? real("${path}") : real(to, options); })()`);

const ADD = '.head a[href="/add"]';
const ADD_NOTE = "[data-part=notes] .quiet-btn";

/** Opens the graph under the line of the total; it stands open on a wide screen. */
async function openTotal(page: Page): Promise<void> {
  await page.evaluate(`(() => { const line = document.querySelector(".total summary");
    if (line?.checkVisibility() && !line.parentElement.open) line.click(); })()`);
}

/** Holds the day so many columns before the last one. */
const holdDay = (back: number) => async (page: Page) => {
  await openTotal(page);
  await focusGraph(page);
  for (let i = 0; i <= back; i += 1) await page.press("ArrowLeft", 37);
  await page.press("Enter", 13, "\r");
  await leaveGraph(page);
};

/** What opens over a screen: the sheets and the message. */
const OVER: readonly View[] = [
  {
    name: "sheet-sites",
    frame: "V10",
    url: (u) => `${u.normal}/`,
    prepare: (page) => open(page, "sites", ".choose"),
  },
  {
    name: "sheet-order",
    frame: "V10",
    url: (u) => `${u.normal}/`,
    prepare: (page) => open(page, "order", "[popovertarget=dialog-order]"),
  },
  {
    name: "sheet-add",
    frame: "V10",
    url: (u) => `${u.normal}/`,
    prepare: (page) => open(page, "add", ADD),
  },
  {
    name: "sheet-add-error",
    frame: "V10",
    url: (u) => `${u.normal}/`,
    prepare: async (page) => {
      await open(page, "add", ADD);
      await page.evaluate(`(() => { const f = document.querySelector("#add-form");
        f.host.value = "my site"; f.requestSubmit(); })()`);
      await page.waitFor(`document.querySelector("#host-err").textContent !== ""`, "the reason");
    },
  },
  {
    name: "sheet-added",
    frame: "V10",
    url: (u) => `${u.stopped}/`,
    prepare: async (page) => {
      await answered(page, `/add/snippet/${NEW_SITE}`);
      await open(page, "add", ADD);
      await page.evaluate(`document.querySelector("#add-form").requestSubmit(), true`);
      await page.waitFor(`document.querySelector("#dialog-add .live") !== null`, "the code");
    },
  },
  {
    name: "sheet-note",
    frame: "V10",
    url: (u) => `${u.normal}/sites/example.com`,
    prepare: (page) => open(page, "note", ADD_NOTE),
  },
  {
    name: "sheet-note-error",
    frame: "V10",
    url: (u) => `${u.normal}/sites/example.com`,
    prepare: async (page) => {
      await open(page, "note", ADD_NOTE);
      await page.evaluate(`document.querySelector("#mark-form").requestSubmit(), true`);
      await page.waitFor(
        `document.querySelector("#mark-text-err")?.textContent === "Say what happened."`,
        "the reason",
      );
    },
  },
  {
    name: "sheet-remove",
    frame: "V10",
    url: (u) => `${u.normal}/sites/example.com/settings`,
    prepare: (page) => open(page, "remove", "[data-part=remove] a"),
  },
  {
    name: "message",
    frame: "V10",
    url: (u) => `${u.normal}/sites/example.com`,
    prepare: async (page) => {
      await answered(page, "/sites/example.com");
      await page.evaluate(`document.querySelector("#marks-list button").click(), true`);
      await page.waitFor(
        `document.querySelector(".message span")?.textContent === "Note removed"`,
        "the message",
      );
    },
  },
];

export const VIEWS: readonly View[] = [
  { name: "home", frame: "V1", url: (u) => `${u.normal}/` },
  {
    name: "home-open",
    frame: "V1",
    url: (u) => `${u.normal}/`,
    prepare: openTotal,
  },
  // A range before one of the sites was added: it has no row.
  { name: "home-before", frame: "V1", url: (u) => `${u.normal}/?back=1` },
  // Both notification switches on, and why none can come.
  {
    name: "notifications",
    frame: "V9",
    url: (u) => `${u.contact}/settings`,
    prepare: async (page) => {
      await drawnSwitches(page);
      await page.evaluate(PUSH_STAND_IN);
      // Coming back to the page reads the device again, now the stand-in.
      await page.evaluate(`document.dispatchEvent(new Event("visibilitychange"))`);
      await page.waitFor(`!document.querySelector("[data-kind=weekly]").disabled`, "the switches");
      for (const kind of ["weekly", "busy"]) {
        await page.evaluate(`document.querySelector("[data-kind=${kind}]").click()`);
        await page.waitFor(
          `document.querySelector("[data-kind=${kind}][aria-checked=true][aria-busy=false]") !== null`,
          `${kind} to be on`,
        );
      }
    },
  },
  {
    name: "notifications-off",
    frame: "V9",
    url: (u) => `${u.quiet}/settings`,
    prepare: drawnSwitches,
  },
  { name: "site", frame: "V3", url: (u) => `${u.normal}/sites/example.com` },
  // Its foot: the usual week and the notes.
  {
    name: "site-below",
    frame: "V3",
    url: (u) => `${u.normal}/sites/example.com`,
    prepare: (page) =>
      page.evaluate(`scrollTo({ top: document.body.scrollHeight, behavior: "instant" })`),
  },
  // The 30 days before, over the graph.
  {
    name: "site-compared",
    frame: "V4",
    url: (u) => `${u.normal}/sites/example.com`,
    prepare: async (page) => {
      await page.evaluate(`document.querySelector("[data-compare]").click()`);
      await page.waitFor(
        `document.querySelector("[data-compare]").getAttribute("aria-pressed") === "true"`,
        "the days before",
      );
    },
  },
  // Twelve months, a column each.
  { name: "site-months", frame: "V3", url: (u) => `${u.normal}/sites/example.com?r=12m` },
  // A day with a note held.
  {
    name: "marked",
    frame: "V4",
    url: (u) => `${u.normal}/sites/example.com`,
    prepare: holdDay(11),
  },
  // A day held on the other screens, today, and a day on which a site was not counted.
  { name: "home-day", frame: "V2", url: (u) => `${u.normal}/`, prepare: holdDay(11) },
  { name: "sources-day", frame: "V2", url: (u) => `${u.normal}/sources`, prepare: holdDay(0) },
  { name: "pages-day", frame: "V2", url: (u) => `${u.normal}/pages`, prepare: holdDay(11) },
  {
    name: "page-day",
    frame: "V2",
    url: (u) => `${u.normal}/sites/example.com/pages/docs/start`,
    prepare: holdDay(11),
  },
  {
    name: "source-day",
    frame: "V2",
    url: (u) => `${u.normal}/sources/referrer?name=Google`,
    prepare: holdDay(11),
  },
  { name: "mixed-day", frame: "V2", url: (u) => `${u.mixed}/`, prepare: holdDay(11) },
  {
    name: "marks",
    frame: "V9",
    url: (u) => `${u.normal}/sites/example.com/marks`,
  },
  {
    name: "marks-error",
    frame: "V9",
    url: (u) => `${u.normal}/sites/example.com/marks?r=7d`,
    prepare: async (page) => {
      await page.evaluate(`(() => { const f = document.querySelector("#mark-form");
        f.day.value = "2026-12-24"; f.text.value = "New post published"; f.requestSubmit(); })()`);
      await page.waitFor(
        `document.readyState === "complete" && document.querySelector("#mark-day-err").textContent !== ""`,
        "the refused day to come back with its reason",
      );
    },
  },
  { name: "page", frame: "V7", url: (u) => `${u.normal}/sites/example.com/pages/docs/start` },
  // Just after an upgrade: the lists count fewer days than the figure.
  { name: "upgraded", frame: "V7", url: (u) => `${u.upgraded}/sites/example.com/pages/docs` },
  // The range before the upgrade: a figure without lists.
  {
    name: "upgraded-before",
    frame: "V7",
    url: (u) => `${u.upgraded}/sites/example.com/pages/docs?back=1`,
  },
  { name: "source", frame: "V8", url: (u) => `${u.normal}/sites/example.com/referrer?name=Google` },
  // A country, just after an upgrade: its pages count fewer days than its figure.
  {
    name: "upgraded-source",
    frame: "V8",
    url: (u) => `${u.upgraded}/sites/example.com/country?name=PT`,
  },
  // Counted once, with no visit in the range.
  {
    name: "source-empty",
    frame: "V8",
    url: (u) => `${u.stopped}/sites/${STOPPED_SITE}/referrer?name=Direct`,
  },
  { name: "sources", frame: "V5", url: (u) => `${u.normal}/sources?site=example.com` },
  { name: "sources-all", frame: "V5", url: (u) => `${u.normal}/sources` },
  // More of each kind than a list first shows.
  {
    name: "sources-long",
    frame: "V5",
    url: (u) => `${u.stopped}/sources?site=${STOPPED_SITE}&r=12m`,
  },
  { name: "source-all", frame: "V8", url: (u) => `${u.normal}/sources/referrer?name=Google` },
  { name: "pages", frame: "V6", url: (u) => `${u.normal}/pages?site=example.com` },
  { name: "pages-all", frame: "V6", url: (u) => `${u.normal}/pages` },
  { name: "settings", frame: "V9", url: (u) => `${u.normal}/settings` },
  { name: "site-settings", frame: "V9", url: (u) => `${u.normal}/sites/example.com/settings` },
  { name: "remove", frame: "V9", url: (u) => `${u.normal}/sites/example.com/remove` },
  { name: "sites", frame: "V10", url: (u) => `${u.normal}/sites` },
  { name: "not-found", frame: "V11", url: (u) => `${u.normal}/nope` },
  { name: "add", frame: "V10", url: (u) => `${u.normal}/add` },
  {
    name: "add-error",
    frame: "V10",
    url: (u) => `${u.normal}/add`,
    prepare: async (page) => {
      await page.evaluate(`(() => { const f = document.querySelector("#add-form");
        f.host.value = "my site"; f.requestSubmit(); })()`);
      // The post replaces the document: wait for the new one, loaded, with its error.
      await page.waitFor(
        `document.readyState === "complete" && document.querySelector("#host-err").textContent !== ""`,
        "the refused name to come back with its error",
      );
    },
  },
  // The step after adding the new site of S5.
  { name: "snippet", frame: "V10", url: (u) => `${u.stopped}/add/snippet/${NEW_SITE}` },
  { name: "first-run", frame: "V11", url: (u) => `${u.empty}/` },
  { name: "waiting", frame: "V11", url: (u) => `${u.waiting}/` },
  // Without a visit Sources and Pages say the same.
  { name: "waiting-sources", frame: "V11", url: (u) => `${u.waiting}/sources` },
  { name: "many", frame: "V12", url: (u) => `${u.many}/` },
  // Figures that are shortened.
  { name: "busy", frame: "V12", url: (u) => `${u.busy}/` },
  { name: "busy-site", frame: "V12", url: (u) => `${u.busy}/sites/example.com` },
  { name: "stopped", frame: "V3", url: (u) => `${u.stopped}/sites/${STOPPED_SITE}` },
  { name: "stopped-home", frame: "V1", url: (u) => `${u.stopped}/` },
  { name: "new-site", frame: "V11", url: (u) => `${u.stopped}/sites/${NEW_SITE}` },
  // The first weeks of counting.
  { name: "day1", frame: "V12", url: (u) => `${u.day1}/` },
  { name: "day4", frame: "V12", url: (u) => `${u.day4}/` },
  { name: "week3", frame: "V12", url: (u) => `${u.week3}/` },
  { name: "mixed", frame: "V12", url: (u) => `${u.mixed}/` },
  { name: "day4-site", frame: "V12", url: (u) => `${u.day4}/sites/${EARLY_SITE}` },
  // One visit, without a referrer.
  { name: "day1-page", frame: "V7", url: (u) => `${u.day1}/sites/${EARLY_SITE}/pages/docs` },
  {
    name: "day1-source",
    frame: "V12",
    url: (u) => `${u.day1}/sites/${EARLY_SITE}/referrer?name=Google`,
  },
  { name: "day4-page", frame: "V7", url: (u) => `${u.day4}/sites/${EARLY_SITE}/pages/docs` },
  ...OVER,
];

export const WIDTHS = { 390: { width: 390, height: 844 }, 1280: { width: 1280, height: 900 } };
export type Width = keyof typeof WIDTHS;
export type Theme = "light" | "dark";
export const THEMES: readonly Theme[] = ["light", "dark"];

/** The window at a width: a phone with touch at 390, a desktop with a mouse at 1280. */
export async function sizeTo(page: Page, width: Width, scale = 1): Promise<void> {
  const phone = width === 390;
  await page.send("Emulation.setDeviceMetricsOverride", {
    ...WIDTHS[width],
    deviceScaleFactor: scale,
    mobile: phone,
  });
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: phone, maxTouchPoints: 5 });
}

/** The device's theme, with motion reduced. */
export async function themeTo(page: Page, theme: Theme): Promise<void> {
  await page.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: theme },
      { name: "prefers-reduced-motion", value: "reduce" },
    ],
  });
}

/** Loads a view and waits for its fonts and two frames, so that it is drawn whole. */
export async function show(page: Page, view: View, urls: Urls): Promise<void> {
  await page.navigate(view.url(urls));
  // A theme picked on an earlier view would win over the device's, and a graph opened there stay open.
  await page.evaluate("localStorage.clear()");
  await page.forgetTab();
  await page.navigate(view.url(urls));
  if (!(await page.evaluate<boolean>(`document.querySelector(".tabs") !== null`))) {
    throw new Error(
      `${view.name} did not load: "${await page.evaluate<string>("document.body.innerText.slice(0, 40)")}"`,
    );
  }
  if (view.prepare !== undefined) await view.prepare(page);
  await page.evaluate(`document.fonts.ready.then(() => document.fonts.status === "loaded")`);
  await page.evaluate(
    `new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`,
  );
}
