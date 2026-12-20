// Redraws the app icons (R55) from `src/reporting/assets/icons/icon.svg`: the mark on Graphite,
// as PNG at 180 (home screen on iOS), 192 and 512 px, in a headless Chromium.
//
//   VIGIA_BROWSER=<path of the browser> bun scripts/icons.ts

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch } from "./browser";

const DIR = join(import.meta.dir, "..", "src", "reporting", "assets", "icons");
const SIZES: readonly (readonly [string, number])[] = [
  ["apple-touch-icon.png", 180],
  ["icon-192.png", 192],
  ["icon-512.png", 512],
];

const browser = process.env.VIGIA_BROWSER;
if (browser === undefined || browser === "") {
  console.error("icons: set VIGIA_BROWSER to the path of a Chromium browser");
  process.exit(2);
}

const svg = readFileSync(join(DIR, "icon.svg"), "utf8");
const profile = mkdtempSync(join(tmpdir(), "vigia-icons-"));
const { page, stop } = await launch(browser, profile, () => {});
try {
  for (const [name, size] of SIZES) {
    await page.send("Emulation.setDeviceMetricsOverride", {
      width: size,
      height: size,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const doc = `<!DOCTYPE html><html><body style="margin:0">${svg.replace("<svg ", `<svg width="${size}" height="${size}" style="display:block" `)}</body></html>`;
    await page.navigate(`data:text/html;base64,${Buffer.from(doc).toString("base64")}`);
    const shot = (await page.send(
      "Page.captureScreenshot",
      { format: "png", clip: { x: 0, y: 0, width: size, height: size, scale: 1 } },
      20_000,
    )) as { data: string };
    writeFileSync(join(DIR, name), Buffer.from(shot.data, "base64"));
    console.log(`icons: wrote ${name}`);
  }
} finally {
  await stop();
  rmSync(profile, { recursive: true, force: true });
}
