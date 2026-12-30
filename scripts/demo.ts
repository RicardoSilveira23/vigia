// Serves a written snapshot as a plain static server would and opens every kind of screen it holds in
// a headless Chromium, at 390 px with touch and 1280 px with a mouse. Each must load with its style
// sheet and fonts, ask for no address the folder lacks, link to none, break no content policy, open
// its sheets and leave nothing on that needs a server; Settings must switch the theme. Then taps from
// screen to screen must open them in place, with their movement. One PASS or FAIL line per view and per
// width of those taps; exits 1 on a FAIL, 2 without a browser or a folder.
//
//   VIGIA_BROWSER=<path of the browser> bun run demo <dir> [--shots <dir>]
//
// `--shots <dir>` also writes Overview at both widths in both themes, the README's pictures.

import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { SECURITY_HEADERS } from "../src/reporting/server";
import { launch, type Page } from "./browser";
import { DEMO_NOTE, NOT_FOUND_FILE, sourceFolder } from "./snapshot";

const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 900 };

const SITE = "/sites/example.com/";
const GOOGLE = `referrer/${sourceFolder("Google")}/`;
const VIEWS: Readonly<Record<string, string>> = {
  overview: "/",
  "overview by name": "/7d/order-name/",
  "overview over 12 months": "/12m/",
  "the list of sites": "/sites/",
  "a site": SITE,
  "a site a week earlier": `/7d/back-1${SITE}`,
  sources: "/sources/",
  "sources of a site": "/7d/sources/example.com/",
  "a source": `/sources/${GOOGLE}`,
  "a source of a site": `${SITE}${GOOGLE}`,
  "a country": `${SITE}country/${sourceFolder("PT")}/`,
  pages: "/pages/",
  "pages of a site": "/12m/pages/example.com/",
  "a page": `${SITE}pages/blog/`,
  settings: "/settings/",
  "settings of a site": `${SITE}settings/`,
  "remove a site": `${SITE}remove/`,
  "add a note": `/7d${SITE}marks/`,
  "add a site": "/add/",
  "the code of a site": "/add/snippet/example.com/",
  "not found": `/${NOT_FOUND_FILE}`,
};

/** The file a static server answers a path with, one ending in a slash with its `index.html`; null without one. */
function fileAt(dir: string, pathname: string): string | null {
  const root = resolve(dir);
  let path: string;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const file = resolve(root, `.${path}${path.endsWith("/") ? "index.html" : ""}`);
  return file.startsWith(root + sep) && existsSync(file) && statSync(file).isFile() ? file : null;
}

/** A static server over the folder; what it lacks is answered with the page for that and noted. */
function serveFolder(dir: string, missing: string[]) {
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const { pathname } = new URL(req.url);
      const file = fileAt(dir, pathname);
      if (file !== null) return new Response(Bun.file(file), { headers: SECURITY_HEADERS });
      missing.push(pathname);
      return new Response(Bun.file(join(dir, NOT_FOUND_FILE)), {
        status: 404,
        headers: SECURITY_HEADERS,
      });
    },
  });
}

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

async function scheme(
  page: Page,
  value: "light" | "dark",
  motion: "reduce" | "no-preference" = "reduce",
): Promise<void> {
  await page.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value },
      { name: "prefers-reduced-motion", value: motion },
    ],
  });
}

/** The look of a step arrow that goes nowhere, per width, from the first view that has one. */
const offLooks = new Map<number, string>();

/**
 * Every step arrow that goes nowhere (a real `disabled` at today, or a link the snapshot did not
 * write) must look the same, here and on every other view at this width, and unlike a live one.
 */
async function stepsLook(page: Page, width: number): Promise<string | null> {
  const steps = await page.evaluate<
    { off: boolean; look: string }[]
  >(`[...document.querySelectorAll(".step")].map((el) => {
    const s = getComputedStyle(el);
    return { off: el.matches("[disabled], [aria-disabled=\x27true\x27]"), look: s.opacity + " " + s.backgroundColor };
  })`);
  const off = new Set(steps.filter((s) => s.off).map((s) => s.look));
  const live = new Set(steps.filter((s) => !s.off).map((s) => s.look));
  for (const look of off) {
    if (live.has(look)) return "a step that goes nowhere looks like a live one";
    const first = offLooks.get(width);
    if (first === undefined) offLooks.set(width, look);
    else if (first !== look) return `steps that go nowhere look different (${first} and ${look})`;
  }
  return null;
}

/** Every link leads to a file of the folder. */
async function linksLead(page: Page): Promise<string | null> {
  const links = await page.evaluate<string[]>(
    `[...document.querySelectorAll("a[href]")].map((a) => a.getAttribute("href"))`,
  );
  const lost = links.filter((href) => {
    if (href.startsWith("#")) return false;
    return !href.startsWith("/") || fileAt(dir ?? "", href.split("?")[0] ?? "") === null;
  });
  return lost.length === 0 ? null : `links to ${[...new Set(lost)].join(", ")}`;
}

/** Nothing is on that a server would have to answer: forms, switches, and the wait for a first visit. */
async function inert(page: Page): Promise<string | null> {
  const seen = await page.evaluate<{ on: string[]; bare: number; waits: number }>(`(() => ({
    on: [...document.querySelectorAll("form [type=submit], [role=switch]")]
      .filter((el) => !el.disabled).map((el) => el.getAttribute("aria-label") ?? el.textContent),
    bare: [...document.querySelectorAll("form.ask")]
      .filter((form) => form.querySelector("[data-demo]")?.textContent !== ${JSON.stringify(DEMO_NOTE)}).length,
    waits: document.querySelectorAll("[data-waits]").length,
  }))()`);
  if (seen.on.length > 0) return `these are on: ${seen.on.join(", ")}`;
  if (seen.bare > 0) return "a form does not say that this is a demo";
  return seen.waits > 0 ? "it waits for a first visit" : null;
}

/** Every control of a sheet that shows opens it over the page, and Escape closes it. */
async function sheetsOpen(page: Page): Promise<string | null> {
  const controls = await page.evaluate<number>(`(() => {
    const opens = [...document.querySelectorAll("dialog[data-opens]")].map((d) => d.dataset.opens);
    window.controls = [...document.querySelectorAll("[popovertarget]:not([data-close]), a[href]")]
      .filter((el) => el.checkVisibility() && !el.closest("dialog") &&
        (el.matches("button") || opens.includes(el.getAttribute("href"))));
    return window.controls.length; })()`);
  for (let i = 0; i < controls; i++) {
    const name = await page.evaluate<string>(
      `window.controls[${i}].getAttribute("aria-label") ?? window.controls[${i}].textContent`,
    );
    await page.evaluate(`window.controls[${i}].click(), true`);
    await page.waitFor(`document.querySelector("dialog:modal") !== null`, `${name} to open`);
    await page.press("Escape", 27);
    await page.waitFor(
      `document.querySelector("dialog:modal") === null && !history.state?.sheet`,
      `${name} to close`,
    );
  }
  return null;
}

/** What is wrong with the loaded view, or null. */
async function look(page: Page, width: number): Promise<string | null> {
  const seen = await page.evaluate<{
    styled: boolean;
    fonts: boolean;
    blocked: number;
  }>(`(async () => {
    await document.fonts.ready;
    return {
      styled: getComputedStyle(document.documentElement).getPropertyValue("--sheet").trim() !== "",
      fonts: document.fonts.check('16px "Hanken Grotesk"'),
      blocked: window.__vigiaBlocked,
    };
  })()`);
  if (!seen.styled) return "no style sheet";
  if (!seen.fonts) return "fonts not loaded";
  if (seen.blocked > 0) return `${seen.blocked} content policy violation(s)`;
  const steps = await stepsLook(page, width);
  if (steps !== null) return steps;
  for (const check of [linksLead, inert, sheetsOpen]) {
    const fault = await check(page);
    if (fault !== null) return fault;
  }
  // The theme is chosen on Settings and nowhere else.
  if (!(await page.evaluate<boolean>(`location.pathname === "/settings/"`))) return null;
  const before = await page.evaluate<string>("getComputedStyle(document.body).backgroundColor");
  const pick = (theme: "auto" | "light" | "dark") =>
    page.evaluate(`document.querySelector(".seg [value=${theme}]").click(), true`);
  await pick("light");
  const light = await page.evaluate<string>("getComputedStyle(document.body).backgroundColor");
  await pick("dark");
  const dark = await page.evaluate<string>("getComputedStyle(document.body).backgroundColor");
  await pick("auto");
  const after = await page.evaluate<string>("getComputedStyle(document.body).backgroundColor");
  if (light === dark || before !== after) return "the choice of a theme changed nothing";
  return null;
}

/** From screen to screen: what is tapped, and the address it leads to. */
const TAPS: readonly (readonly [what: string, tap: string, to: string])[] = [
  ["the tab Sources", `document.querySelector('.tabs a[href="/sources/"]').click()`, "/sources/"],
  ["the tab Overview", `document.querySelector('.tabs a[href="/"]').click()`, "/"],
  ["a site", `document.querySelector('main a[href="${SITE}"]').click()`, SITE],
  [
    "its last 7 days",
    `document.querySelector('.lengths a[href="/7d${SITE}"]').click()`,
    `/7d${SITE}`,
  ],
  ["the browser's Back", "history.back()", SITE],
  ["Back to all sites", "history.back()", "/"],
];

/** Each tap changes the screen in place, never by loading a page, and something moves (R561). */
async function tapsMove(page: Page): Promise<string | null> {
  await page.navigate(`${origin}/`);
  await page.evaluate("(window.__samePage = true)");
  for (const [what, tap, to] of TAPS) {
    // The numbers of the screen before have to be at rest, or their movement is taken for this one.
    await page.waitFor(
      "document.getAnimations().length === 0",
      `the screen before ${what} to rest`,
    );
    await page.evaluate(`(() => {
      window.__moved = false;
      const look = () => {
        window.__moved ||= document.getAnimations().some((a) => a.playState === "running");
        if (!window.__moved) requestAnimationFrame(look);
      };
      look();
      ${tap};
      return true;
    })()`);
    await page.waitFor(`location.pathname === ${JSON.stringify(to)}`, `${what} to open`);
    if (!(await page.evaluate<boolean>("window.__samePage === true")))
      return `${what} loads a page`;
    await page.waitFor("window.__moved", `something to move after ${what}`);
  }
  return null;
}

const args = process.argv.slice(2);
const shotsAt = args.indexOf("--shots");
const shotDir = shotsAt >= 0 ? args[shotsAt + 1] : undefined;
const dir = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--shots")[0];
const browser = process.env.VIGIA_BROWSER;
if (browser === undefined || browser === "") {
  console.error("demo: set VIGIA_BROWSER to the path of a Chromium browser");
  process.exit(2);
}
if (dir === undefined || !existsSync(join(dir, "index.html")) || (shotsAt >= 0 && !shotDir)) {
  console.error("usage: bun run demo <snapshot dir> [--shots <dir>]");
  process.exit(2);
}

const missing: string[] = [];
const server = serveFolder(dir, missing);
const origin = `http://127.0.0.1:${server.port}`;
const profile = mkdtempSync(join(tmpdir(), "vigia-demo-"));
let stopBrowser: (() => Promise<void>) | undefined;
let failed = false;
try {
  const driver = await launch(browser, profile, (stop) => {
    stopBrowser = stop;
  });
  stopBrowser = driver.stop;
  const page = driver.page;
  await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.__vigiaBlocked = 0;
      document.addEventListener("securitypolicyviolation", () => { window.__vigiaBlocked += 1; });`,
  });
  await scheme(page, "light");
  for (const wide of [false, true]) {
    await size(page, wide);
    for (const [name, path] of Object.entries(VIEWS)) {
      const before = missing.length;
      let wrong: string | null;
      try {
        await page.navigate(`${origin}${path}`);
        wrong = await look(page, wide ? WIDE.width : PHONE.width);
      } catch (error) {
        wrong = error instanceof Error ? error.message : "failed";
      }
      const lacking = missing.slice(before);
      if (lacking.length > 0) wrong = `asked for ${lacking.join(", ")}`;
      const label = `${name} at ${wide ? WIDE.width : PHONE.width} px`;
      console.log(wrong === null ? `PASS ${label}` : `FAIL ${label}: ${wrong}`);
      if (wrong !== null) failed = true;
    }
  }
  await scheme(page, "light", "no-preference");
  for (const wide of [false, true]) {
    await size(page, wide);
    const wrong = await tapsMove(page).catch((error) =>
      error instanceof Error ? error.message : "failed",
    );
    const label = `taps open in place and move at ${wide ? WIDE.width : PHONE.width} px`;
    console.log(wrong === null ? `PASS ${label}` : `FAIL ${label}: ${wrong}`);
    if (wrong !== null) failed = true;
  }
  await scheme(page, "light");
  if (shotDir !== undefined) {
    mkdirSync(shotDir, { recursive: true });
    for (const wide of [false, true]) {
      await size(page, wide);
      for (const theme of ["light", "dark"] as const) {
        await scheme(page, theme);
        await page.navigate(`${origin}/`);
        await page.evaluate("document.fonts.ready.then(() => true)");
        // A wide screen whole, a phone as it opens.
        if (wide) {
          const height = await page.evaluate<number>("document.documentElement.scrollHeight");
          await size(page, wide, height);
        }
        const shot = (await page.send("Page.captureScreenshot", { format: "png" }, 20_000)) as {
          data: string;
        };
        const file = join(shotDir, `demo-${wide ? WIDE.width : PHONE.width}-${theme}.png`);
        writeFileSync(file, Buffer.from(shot.data, "base64"));
      }
    }
  }
  page.close();
} catch (error) {
  console.log(`FAIL ${error instanceof Error ? error.message : "the browser failed"}`);
  failed = true;
} finally {
  await stopBrowser?.();
  await server.stop(true);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
process.exit(failed ? 1 : 0);
