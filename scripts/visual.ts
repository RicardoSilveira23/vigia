// Compares the pages with reference images (R251 to R255): the seeded preview, served in-process at a
// fixed time, is drawn in a headless Chromium at the frame sizes, in both themes, and every full-page
// screenshot is compared pixel by pixel with tests/visual/<view>-<size>-<theme>.png.
//
//   VIGIA_BROWSER=<path of the browser> bun run visual [--update]
//
// The comparison runs in the browser (canvas), so nothing is installed. Diff images go to a temporary
// folder named in the output, which is kept only when a view fails.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startPreview } from "../src/preview";
import { launch, type Page } from "./browser";
import {
  type Comparison,
  countDifferences,
  MAX_DIFFERING,
  parseArguments,
  referenceName,
  resultLine,
  SIZES,
  type SizeName,
  THEMES,
  type ThemeName,
  TOLERANCE,
  VIEWS,
  verdict,
} from "./visual-checks";

const args = parseArguments(process.argv.slice(2));
if (args === null) {
  console.error("visual: usage: bun run visual [--update]");
  process.exit(2);
}
const browser = process.env.VIGIA_BROWSER;
if (browser === undefined || browser === "") {
  console.error("visual: VIGIA_BROWSER is not set");
  process.exit(2);
}

const REFERENCES = join(import.meta.dir, "..", "tests", "visual");
/** The instant the pages are drawn at, so that dates and relative words do not move between runs. */
const NOW = new Date("2026-06-15T12:00:00Z");
const SHOT_MS = 20_000;

/** Fixes the page's clock at NOW before any script of the page runs. */
const FIXED_CLOCK = `(() => {
  const fixed = ${NOW.getTime()};
  const Real = Date;
  class Fixed extends Real {
    constructor(...a) { if (a.length === 0) super(fixed); else super(...a); }
    static now() { return fixed; }
  }
  Date = Fixed;
})()`;

async function drawFullPage(page: Page, url: string): Promise<Buffer> {
  await page.navigate(url);
  await page.evaluate(`document.fonts.ready.then(() => true)`);
  // A frame or two for layout and charts, then the page's size.
  await page.evaluate(
    `new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`,
  );
  const metrics = (await page.send("Page.getLayoutMetrics")) as {
    cssContentSize?: { width: number; height: number };
  };
  const size = metrics.cssContentSize;
  if (size === undefined) throw new Error("the page has no size");
  const shot = (await page.send(
    "Page.captureScreenshot",
    {
      format: "png",
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: Math.ceil(size.width), height: Math.ceil(size.height), scale: 1 },
    },
    SHOT_MS,
  )) as { data?: string };
  if (shot.data === undefined) throw new Error("no screenshot");
  return Buffer.from(shot.data, "base64");
}

type PageAnswer = Comparison & { diff: string | null };

/** The comparison, run in the page: sizes, the count of differing pixels, and a diff image when over the limit. */
async function compareInBrowser(
  page: Page,
  reference: Buffer,
  render: Buffer,
): Promise<{ comparison: Comparison; diff: Buffer | null }> {
  await page.navigate("about:blank");
  const url = (png: Buffer) => `data:image/png;base64,${png.toString("base64")}`;
  const answer = await page.evaluate<PageAnswer>(
    `(async () => {
      const count = ${countDifferences.toString()};
      const load = (src) => new Promise((done, fail) => {
        const image = new Image();
        image.onload = () => done(image);
        image.onerror = () => fail(new Error("an image did not decode"));
        image.src = src;
      });
      const draw = (image) => {
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, canvas.width, canvas.height);
      };
      const a = draw(await load(${JSON.stringify(url(reference))}));
      const b = draw(await load(${JSON.stringify(url(render))}));
      const reference = { width: a.width, height: a.height };
      const render = { width: b.width, height: b.height };
      if (a.width !== b.width || a.height !== b.height) {
        return { reference, render, differing: 0, diff: null };
      }
      const differing = count(a.data, b.data, ${TOLERANCE});
      let diff = null;
      if (differing > ${MAX_DIFFERING}) {
        const out = new ImageData(a.width, a.height);
        for (let i = 0; i < a.data.length; i += 4) {
          const far = [0, 1, 2, 3].some((k) => Math.abs(a.data[i + k] - b.data[i + k]) > ${TOLERANCE});
          out.data[i] = far ? 255 : b.data[i] * 0.3 + 178;
          out.data[i + 1] = far ? 0 : b.data[i + 1] * 0.3 + 178;
          out.data[i + 2] = far ? 0 : b.data[i + 2] * 0.3 + 178;
          out.data[i + 3] = 255;
        }
        const canvas = document.createElement("canvas");
        canvas.width = a.width;
        canvas.height = a.height;
        canvas.getContext("2d").putImageData(out, 0, 0);
        diff = canvas.toDataURL("image/png").split(",")[1];
      }
      return { reference, render, differing, diff };
    })()`,
    SHOT_MS * 3,
  );
  const { diff, ...comparison } = answer;
  return { comparison, diff: diff === null ? null : Buffer.from(diff, "base64") };
}

async function themed(page: Page, base: string, theme: ThemeName): Promise<void> {
  await page.send("Network.enable");
  await page.send("Network.setCookie", { name: "vigia-theme", value: theme, url: base });
}

const started = performance.now();
// A failed run keeps its diffs until a later run removes them; a folder younger than ten minutes may
// belong to a run still going, so it is left.
for (const old of readdirSync(tmpdir())) {
  if (!old.startsWith("vigia-visual-")) continue;
  try {
    const at = join(tmpdir(), old);
    if (Date.now() - statSync(at).mtimeMs < 10 * 60_000) continue;
    rmSync(at, { recursive: true, force: true });
  } catch {
    // Still in use by another run; left for the next one.
  }
}
const profile = mkdtempSync(join(tmpdir(), "vigia-visual-"));
const diffs = join(profile, "diffs");
let preview: Awaited<ReturnType<typeof startPreview>> | undefined;
let stopBrowser: (() => Promise<void>) | undefined;
let failed = false;
let keepFolder = false;
let cleaning: Promise<void> | undefined;

/** Ends the browser and the server and removes the folder (unless diffs are kept); once. */
function cleanUp(): Promise<void> {
  cleaning ??= (async () => {
    await stopBrowser?.();
    await preview?.stop();
    if (keepFolder) {
      try {
        rmSync(join(profile, "browser"), { recursive: true, force: true, maxRetries: 5 });
        rmSync(join(profile, "store"), { recursive: true, force: true, maxRetries: 5 });
      } catch {
        console.error("visual: could not remove the browser profile from the kept folder");
      }
      return;
    }
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      console.error("visual: could not remove the temporary folder");
    }
  })();
  return cleaning;
}

const onSignal = () => void cleanUp().finally(() => process.exit(130));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) {
  process.once(signal, onSignal);
}
try {
  mkdirSync(join(profile, "browser"));
  mkdirSync(join(profile, "store"));
  mkdirSync(diffs);
  if (args.update) mkdirSync(REFERENCES, { recursive: true });
  preview = await startPreview({ port: 0, root: join(profile, "store"), now: NOW });
  const base = preview.url;
  const driver = await launch(browser, join(profile, "browser"), (stop) => {
    stopBrowser = stop;
  });
  const page = driver.page;
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: FIXED_CLOCK });
  await page.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  await page.send("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
  let compared = 0;
  for (const sizeName of Object.keys(SIZES) as SizeName[]) {
    const size = SIZES[sizeName];
    await page.send("Emulation.setDeviceMetricsOverride", {
      ...size,
      deviceScaleFactor: 1,
      mobile: sizeName === "phone",
    });
    for (const theme of THEMES) {
      await themed(page, base, theme);
      let pageView: string | null = null;
      for (const view of VIEWS) {
        let path = view.path;
        if (path === null) {
          if (pageView === null) {
            await page.navigate(`${base}site/example.com?tab=pages`);
            pageView = await page.evaluate<string | null>(
              `document.querySelector("a.page-row")?.getAttribute("href") ?? null`,
            );
          }
          path = pageView;
        }
        const name = referenceName(view.name, sizeName, theme);
        if (path === null) {
          failed = true;
          console.log(`FAIL ${name}: the pages tab has no link to a page`);
          continue;
        }
        try {
          const render = await drawFullPage(page, new URL(path.replace(/^\//, ""), base).href);
          const file = join(REFERENCES, name);
          if (args.update) {
            writeFileSync(file, render);
            console.log(`WROTE ${name}`);
            continue;
          }
          compared++;
          if (!existsSync(file)) {
            failed = true;
            console.log(resultLine(name, null));
            continue;
          }
          const { comparison, diff } = await compareInBrowser(page, readFileSync(file), render);
          const where = join(diffs, `${name.replace(/\.png$/, "")}-diff.png`);
          if (!verdict(comparison).ok) {
            failed = true;
            keepFolder = true;
            if (diff !== null) writeFileSync(where, diff);
            writeFileSync(join(diffs, name), render);
          }
          console.log(resultLine(name, comparison, MAX_DIFFERING, diff === null ? null : where));
        } catch (error) {
          failed = true;
          console.log(`FAIL ${name}: ${error instanceof Error ? error.message : "failed"}`);
        }
      }
    }
  }
  if (!args.update) console.log(`visual: ${compared} views compared`);
  if (keepFolder) console.log(`visual: diff images in ${diffs}`);
} catch (error) {
  failed = true;
  console.error(`visual: ${error instanceof Error ? error.message : "failed"}`);
} finally {
  await cleanUp();
}
console.log(`visual: ${((performance.now() - started) / 1000).toFixed(1)} s`);
process.exit(failed ? 1 : 0);
