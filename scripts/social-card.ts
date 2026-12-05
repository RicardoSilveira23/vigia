// Draws the demo's link preview image, 1200 by 630: the mark, the name, one line and a crop of the
// Traffic capture in docs/images, rendered by a Chromium browser already on this machine.
//
//   VIGIA_BROWSER=<path of the browser> bun scripts/social-card.ts [light|dark] [out.png]

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { CARD_FILE, CARD_HEIGHT, CARD_LINE, CARD_WIDTH } from "../src/demo/link-preview";
import { markShapes } from "../src/reporting/assets";
import { DARK, LIGHT } from "../src/reporting/tokens";

const theme = process.argv[2] === "light" ? "light" : "dark";
const out = resolve(process.argv[3] ?? CARD_FILE);
const browser = process.env.VIGIA_BROWSER;
if (browser === undefined || browser === "") {
  console.error("social-card: VIGIA_BROWSER is not set");
  process.exit(2);
}

const t = theme === "light" ? LIGHT : DARK;
const capture = readFileSync(join(import.meta.dir, `../docs/images/traffic-${theme}.png`));
// The measures and chart card of the 1440 by 900 capture.
const crop = { x: 180, y: 159, width: 1080 };
const page = `<!doctype html><meta charset="utf-8"><style>
* { margin: 0; padding: 0; }
body { width: ${CARD_WIDTH}px; height: ${CARD_HEIGHT}px; overflow: hidden; position: relative;
  background: ${t.bg}; color: ${t.text}; font-family: system-ui, "Segoe UI", sans-serif; }
header { position: absolute; left: 60px; top: 30px; }
h1 { display: flex; align-items: center; gap: 14px; font-size: 52px; line-height: 64px; font-weight: 600; }
p { font-size: 28px; line-height: 40px; color: ${t.muted}; }
div { position: absolute; left: 60px; top: 164px; width: ${crop.width}px; height: ${CARD_HEIGHT - 164}px; overflow: hidden; }
img { position: absolute; left: -${crop.x}px; top: -${crop.y}px; width: 1440px; }
</style>
<header><h1><svg viewBox="0 0 24 24" width="60" height="60">${markShapes(t.accent)}</svg>Vigia</h1>
<p>${CARD_LINE}</p></header>
<div><img src="data:image/png;base64,${capture.toString("base64")}" alt=""></div>
`;

const dir = mkdtempSync(join(tmpdir(), "vigia-card-"));
try {
  const file = join(dir, "card.html");
  writeFileSync(file, page);
  const run = spawnSync(
    browser,
    [
      "--headless",
      "--disable-gpu",
      "--hide-scrollbars",
      "--force-device-scale-factor=1",
      `--user-data-dir=${join(dir, "profile")}`,
      `--window-size=${CARD_WIDTH},${CARD_HEIGHT}`,
      `--screenshot=${out}`,
      pathToFileURL(file).href,
    ],
    { stdio: "ignore", timeout: 60_000 },
  );
  if (run.status !== 0) {
    console.error("social-card: the browser failed");
    process.exitCode = 1;
  }
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
