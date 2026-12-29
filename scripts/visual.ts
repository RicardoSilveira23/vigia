// Compares every view with its reference image: the seeded dashboard in each state, drawn in a
// headless Chromium at 390 and 1280 px in both themes, fonts loaded and motion off, full page.
//
//   VIGIA_BROWSER=<path of the browser> bun run visual [--update]
//
// References are per platform, in tests/visual/<platform>/ (linux, win32, darwin), since each
// system draws text a little differently; CI compares against tests/visual/linux/, the only ones in
// the repository. `--update` writes the references of the platform it runs on. Every render is also written to
// reports/visual/<platform>/, with a diff image beside each view that fails; CI keeps that folder
// as an artifact, so Linux references can be taken from a CI run. A platform with no references
// yet compares nothing and passes, saying so. Exits 1 on a FAIL, 2 without a browser.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch, type Page } from "./browser";
import { browserPath, removeProfile } from "./screen";
import { startStates } from "./states";
import { show, sizeTo, THEMES, themeTo, VIEWS, WIDTHS, type Width } from "./views";
import {
  type Comparison,
  countDifferences,
  MAX_DIFFERING,
  parseArguments,
  passes,
  referenceDir,
  referenceName,
  resultLine,
  TOLERANCE,
} from "./visual-checks";

const SHOT_MS = 30_000;
const ROOT = join(import.meta.dir, "..");
const REFERENCES = referenceDir(ROOT, process.platform);
const OUT = join(ROOT, "reports", "visual", process.platform);
/** No caret, animation or transition: an inspector sheet, which the page's policy does not cover. */
const STILL =
  "* { caret-color: transparent !important; animation: none !important; transition: none !important; }";

async function stillStyle(page: Page): Promise<void> {
  const tree = (await page.send("Page.getFrameTree")) as { frameTree: { frame: { id: string } } };
  const sheet = (await page.send("CSS.createStyleSheet", { frameId: tree.frameTree.frame.id })) as {
    styleSheetId: string;
  };
  await page.send("CSS.addRule", {
    styleSheetId: sheet.styleSheetId,
    ruleText: STILL,
    location: { startLine: 0, startColumn: 0, endLine: 0, endColumn: 0 },
  });
}

async function capture(page: Page, options = {}): Promise<Buffer> {
  const shot = (await page.send(
    "Page.captureScreenshot",
    { format: "png", ...options },
    SHOT_MS,
  )) as { data?: string };
  if (shot.data === undefined) throw new Error("no screenshot");
  return Buffer.from(shot.data, "base64");
}

/**
 * The whole page in one shot. On a phone the window is made as tall as the page first, so that what
 * is fixed to it (the bar) is drawn once at the bottom, as scrolled to the end. When wide the graph
 * grows with the window, so the window stays as it is and the shot goes on below it, unless something
 * stands over the page: a sheet and a message belong to the window alone.
 */
async function fullPage(page: Page, width: Width): Promise<Buffer> {
  const metrics = (await page.send("Page.getLayoutMetrics")) as {
    cssContentSize?: { width: number; height: number };
  };
  const size = metrics.cssContentSize;
  if (size === undefined) throw new Error("the page has no size");
  const own = WIDTHS[width];
  const height = Math.max(own.height, Math.ceil(size.height));
  if (width !== 390) {
    const over = `document.querySelector("dialog[open], .message") !== null`;
    const shown = (await page.evaluate<boolean>(over)) ? own.height : height;
    const clip = { x: 0, y: 0, width: own.width, height: shown, scale: 1 };
    return capture(page, { captureBeyondViewport: true, clip });
  }
  await page.send("Emulation.setDeviceMetricsOverride", {
    width: own.width,
    height,
    deviceScaleFactor: 1,
    mobile: true,
  });
  try {
    await page.evaluate(
      `new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`,
    );
    return await capture(page);
  } finally {
    await sizeTo(page, width);
  }
}

/** The comparison, run in a blank page: sizes, the count of differing pixels, and a diff image when over the limit. */
async function compare(
  page: Page,
  reference: Buffer,
  render: Buffer,
): Promise<{ comparison: Comparison; diff: Buffer | null }> {
  await page.navigate("about:blank");
  const url = (png: Buffer) => `data:image/png;base64,${png.toString("base64")}`;
  const answer = await page.evaluate<Comparison & { diff: string | null }>(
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
      if (a.width !== b.width || a.height !== b.height) return { reference, render, differing: 0, diff: null };
      const differing = count(a.data, b.data, ${TOLERANCE});
      if (differing <= ${MAX_DIFFERING}) return { reference, render, differing, diff: null };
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
      return { reference, render, differing, diff: canvas.toDataURL("image/png").split(",")[1] };
    })()`,
    SHOT_MS * 2,
  );
  const { diff, ...comparison } = answer;
  return { comparison, diff: diff === null ? null : Buffer.from(diff, "base64") };
}

const args = parseArguments(process.argv.slice(2));
if (args === null) {
  console.error("visual: usage: bun run visual [--update]");
  process.exit(2);
}
const browser = browserPath("visual");
const haveReferences =
  existsSync(REFERENCES) && readdirSync(REFERENCES).some((f) => f.endsWith(".png"));
const comparing = !args.update && haveReferences;

const started = performance.now();
const profile = mkdtempSync(join(tmpdir(), "vigia-visual-"));
let stopStates: (() => Promise<void>) | undefined;
let stopBrowser: (() => Promise<void>) | undefined;
let failed = false;
let compared = 0;
try {
  mkdirSync(join(profile, "browser"));
  mkdirSync(join(profile, "store"));
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  if (args.update) mkdirSync(REFERENCES, { recursive: true });
  const states = await startStates(join(profile, "store"));
  stopStates = states.stop;
  const driver = await launch(browser, join(profile, "browser"), (stop) => {
    stopBrowser = stop;
  });
  stopBrowser = driver.stop;
  const page = driver.page;
  await page.send("DOM.enable");
  await page.send("CSS.enable");
  await page.send("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
  // a scroll bar fades out in its own time
  await page.send("Emulation.setScrollbarsHidden", { hidden: true });
  for (const width of Object.keys(WIDTHS).map(Number) as Width[]) {
    await sizeTo(page, width);
    for (const theme of THEMES) {
      await themeTo(page, theme);
      for (const view of VIEWS) {
        const name = referenceName(view.name, width, theme);
        try {
          await show(page, view, states.urls);
          await stillStyle(page);
          const render = await fullPage(page, width);
          writeFileSync(join(OUT, name), render);
          if (args.update) {
            writeFileSync(join(REFERENCES, name), render);
            console.log(`WROTE ${name}`);
            continue;
          }
          if (!comparing) continue;
          compared++;
          const file = join(REFERENCES, name);
          if (!existsSync(file)) {
            failed = true;
            console.log(resultLine(name, null));
            continue;
          }
          const { comparison, diff } = await compare(page, readFileSync(file), render);
          if (!passes(comparison)) failed = true;
          if (diff !== null) writeFileSync(join(OUT, name.replace(/\.png$/, "-diff.png")), diff);
          console.log(resultLine(name, comparison));
        } catch (error) {
          failed = true;
          console.log(`FAIL ${name}: ${error instanceof Error ? error.message : "failed"}`);
        }
      }
    }
  }
  if (comparing)
    console.log(`visual: ${compared} views compared with tests/visual/${process.platform}/`);
  else if (!args.update) {
    console.log(
      `visual: no references for ${process.platform} in tests/visual/${process.platform}/; nothing compared (bun run visual --update writes them)`,
    );
  }
  console.log(`visual: renders in reports/visual/${process.platform}/`);
} catch (error) {
  failed = true;
  console.error(`visual: ${error instanceof Error ? error.message : "failed"}`);
} finally {
  await stopBrowser?.();
  await stopStates?.();
  removeProfile(profile, "visual");
}
console.log(`visual: ${((performance.now() - started) / 1000).toFixed(1)} s`);
process.exit(failed ? 1 : 0);
