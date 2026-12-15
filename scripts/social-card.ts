// Draws the demo's link preview image, 1200 by 630: the mark, the name and one line above the
// seeded overview in dark. The overview is served by the preview in-process and captured at twice
// its size by a Chromium browser already on this machine, so the image is as sharp as the page.
//
//   VIGIA_BROWSER=<path of the browser> bun scripts/social-card.ts [out.png]

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { CARD_FILE, CARD_HEIGHT, CARD_LINE, CARD_WIDTH } from "../src/demo/link-preview";
import { startPreview } from "../src/preview";
import { markShapes } from "../src/reporting/assets";
import { DARK } from "../src/reporting/tokens";

const out = resolve(process.argv[2] ?? CARD_FILE);
const browser = process.env.VIGIA_BROWSER;
if (browser === undefined || browser === "") {
  console.error("social-card: VIGIA_BROWSER is not set");
  process.exit(2);
}

/** A headless screenshot; asynchronous, so the preview in this process keeps answering. */
async function screenshot(url: string, file: string, width: number, height: number, scale: number) {
  const run = Bun.spawn(
    [
      browser as string,
      "--headless",
      "--disable-gpu",
      "--hide-scrollbars",
      // The page drawn at rest: no entrance motion caught half way.
      "--force-prefers-reduced-motion",
      `--force-device-scale-factor=${scale}`,
      `--user-data-dir=${join(dir, `profile-${scale}`)}`,
      `--window-size=${width},${height}`,
      `--screenshot=${file}`,
      url,
    ],
    { stdout: "ignore", stderr: "ignore" },
  );
  if ((await run.exited) !== 0) throw new Error("the browser failed");
}

const dir = mkdtempSync(join(tmpdir(), "vigia-card-"));
const preview = await startPreview({ port: 0, root: dir });
try {
  // The 30 days to yesterday, so no figure is marked as a day still going.
  const end = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const back = encodeURIComponent(`/?range=30d&end=${end}`);
  const capture = join(dir, "overview.png");
  // The theme link sets the cookie and returns to the overview in dark.
  await screenshot(`${preview.url}theme?to=dark&back=${back}`, capture, 1280, 800, 2);

  // In the 2560 by 1600 capture: from the title row to the bottom of the sites card.
  const crop = { x: 186, y: 150, width: 2160, height: 734, scale: 0.5 };
  const t = DARK;
  const page = `<!doctype html><meta charset="utf-8"><style>
* { margin: 0; padding: 0; }
body { width: ${CARD_WIDTH}px; height: ${CARD_HEIGHT}px; overflow: hidden; position: relative;
  background: ${t.bg}; color: ${t.text}; font-family: system-ui, "Segoe UI", sans-serif; }
h1 { position: absolute; left: 60px; top: 44px; display: flex; align-items: center; gap: 14px;
  font-size: 52px; line-height: 64px; font-weight: 600; }
p { position: absolute; left: 60px; top: 118px; font-size: 26px; line-height: 36px; color: ${t.muted}; }
div { position: absolute; left: 60px; top: 200px; overflow: hidden;
  width: ${crop.width * crop.scale}px; height: ${crop.height * crop.scale}px; }
img { position: absolute; left: ${-crop.x * crop.scale}px; top: ${-crop.y * crop.scale}px;
  width: ${2560 * crop.scale}px; }
</style>
<h1><svg viewBox="0 0 24 24" width="60" height="60">${markShapes(t.accent, t.text)}</svg>Vigia</h1>
<p>${CARD_LINE}</p>
<div><img src="data:image/png;base64,${readFileSync(capture).toString("base64")}" alt=""></div>
`;
  const file = join(dir, "card.html");
  writeFileSync(file, page);
  await screenshot(pathToFileURL(file).href, out, CARD_WIDTH, CARD_HEIGHT, 1);
} catch (error) {
  console.error(`social-card: ${error instanceof Error ? error.message : "failed"}`);
  process.exitCode = 1;
} finally {
  await preview.stop();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
