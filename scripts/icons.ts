// Draws the PNG icons (R370) from the home screen icon's one SVG, at 180, 192 and 512 px, into
// src/reporting/static/. A Chromium browser already on this machine draws them, so the PNGs are the
// SVG as a browser paints it. Run it again whenever the drawing in assets.ts changes.
//
//   VIGIA_BROWSER=<path of the browser> bun scripts/icons.ts

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { HOME_ICON_SVG } from "../src/reporting/assets";

/** The sizes drawn: the phone's home screen (180) and the two an installed app asks for. */
export const ICON_SIZES = [180, 192, 512] as const;

/** The size the page is laid out at, in CSS pixels. */
const DRAWN = 512;

/** The width and height a PNG file states in its header. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

async function main() {
  const browser = process.env.VIGIA_BROWSER;
  if (browser === undefined || browser === "") {
    console.error("icons: VIGIA_BROWSER is not set");
    process.exit(2);
  }
  const dir = mkdtempSync(join(tmpdir(), "vigia-icons-"));
  try {
    const page = join(dir, "icon.html");
    writeFileSync(
      page,
      `<!doctype html><meta charset="utf-8"><style>html, body { margin: 0; overflow: hidden; } svg { display: block; width: ${DRAWN}px; height: ${DRAWN}px; }</style>${HOME_ICON_SVG}`,
    );
    for (const size of ICON_SIZES) {
      const shot = join(dir, `icon-${size}.png`);
      const run = Bun.spawn(
        [
          browser,
          "--headless",
          "--disable-gpu",
          "--hide-scrollbars",
          // A window narrower than the browser allows is widened; the page is laid out at 512 px and
          // drawn at the size asked for.
          `--force-device-scale-factor=${size / DRAWN}`,
          `--user-data-dir=${join(dir, "profile")}`,
          `--window-size=${DRAWN},${DRAWN}`,
          `--screenshot=${shot}`,
          pathToFileURL(page).href,
        ],
        { stdout: "ignore", stderr: "ignore" },
      );
      if ((await run.exited) !== 0) throw new Error("the browser failed");
      const bytes = new Uint8Array(readFileSync(shot));
      const drawn = pngSize(bytes);
      if (drawn.width !== size || drawn.height !== size) {
        throw new Error(`icon-${size}.png is ${drawn.width} by ${drawn.height}`);
      }
      writeFileSync(new URL(`../src/reporting/static/icon-${size}.png`, import.meta.url), bytes);
      console.log(`icons: icon-${size}.png`);
    }
  } catch (error) {
    console.error(`icons: ${error instanceof Error ? error.message : "failed"}`);
    process.exitCode = 1;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) await main();
