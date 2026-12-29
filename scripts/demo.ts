// Serves a written snapshot as a plain static server would and opens it in a headless Chromium:
// Overview, also by name, a site, a page, the sources, Settings, Add site and an earlier range, at 390 px with touch and 1280 px with a
// mouse. Each must load with its style sheet and fonts, ask for no address the folder lacks, break
// no content policy and switch its theme. One PASS or FAIL line per view; exits 1 on a FAIL, 2
// without a browser or a folder.
//
//   VIGIA_BROWSER=<path of the browser> bun run demo <dir> [--shots <dir>]
//
// `--shots <dir>` also writes Home at both widths in both themes, the README's pictures.

import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { SECURITY_HEADERS } from "../src/reporting/server";
import { launch, type Page } from "./browser";

const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 900 };

const VIEWS: Readonly<Record<string, string>> = {
  home: "/",
  order: "/7d/order-name/",
  site: "/sites/example.com/",
  page: "/sites/example.com/pages/blog/",
  sources: "/sources/",
  settings: "/settings/",
  add: "/add/",
  earlier: "/7d/back-1/sites/example.com/",
};

/** A static server over the folder: a path ending in a slash is its `index.html`, anything missing a 404. */
function serveFolder(dir: string, missing: string[]) {
  const root = resolve(dir);
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      let path: string;
      try {
        path = decodeURIComponent(url.pathname);
      } catch {
        return new Response(null, { status: 400 });
      }
      const file = resolve(root, `.${path}${path.endsWith("/") ? "index.html" : ""}`);
      if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) {
        missing.push(url.pathname);
        return new Response("Not found", { status: 404 });
      }
      return new Response(Bun.file(file), { headers: SECURITY_HEADERS });
    },
  });
}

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

/** What is wrong with the loaded view, or null. */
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
  const sheets = await sheetsOpen(page);
  if (sheets !== null) return sheets;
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
  if (shotDir !== undefined) {
    mkdirSync(shotDir, { recursive: true });
    for (const wide of [false, true]) {
      await size(page, wide);
      for (const theme of ["light", "dark"] as const) {
        await scheme(page, theme);
        await page.navigate(`${origin}/`);
        await page.evaluate("document.fonts.ready.then(() => true)");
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
