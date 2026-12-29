// `bun run phone`: how long a tap takes on a phone. The seeded sites, not marked as sample data (so
// the worker runs, R476), behind a relay that adds a mobile link's round trip and bandwidth, in a
// headless Chromium with touch and a slowed CPU, driven through one visit: open, open again, a site,
// a range, a page, back, Sources. Each round starts as a phone never seen. For each step it prints
// the time from the finger lifting to the new screen's first frame (median and worst of the rounds),
// and the bytes and requests it took. Reports only; exits 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run phone [--json <file>]
//   VIGIA_PHONE_RTT (ms, 80), VIGIA_PHONE_MBPS (10), VIGIA_PHONE_CPU (4), VIGIA_PHONE_ROUNDS (7),
//   VIGIA_PHONE_THINK (ms between steps, 700)

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PREVIEW_NOW } from "../src/preview";
import { launch, type Page, pause } from "./browser";
import { percentile } from "./perf-stats";
import { browserPath, removeProfile } from "./screen";
import { startSlowLink } from "./slow-link";
import { seeded, serve } from "./states";

const setting = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};
const RTT = setting("VIGIA_PHONE_RTT", 80);
const MBPS = setting("VIGIA_PHONE_MBPS", 10);
const CPU = setting("VIGIA_PHONE_CPU", 4);
const ROUNDS = Math.round(setting("VIGIA_PHONE_ROUNDS", 7));
const THINK = setting("VIGIA_PHONE_THINK", 700);

/**
 * Runs in every document before its own scripts. The start (finger up, or `begin()` for history)
 * is kept in sessionStorage, so it outlives a page load. The end is the first frame that shows
 * another address: a new document's first contentful paint, a page restored from the back-forward
 * cache, or the frame after the address changed in place. All in epoch milliseconds.
 */
const PROBE = `(() => {
  const now = () => performance.timeOrigin + performance.now();
  const set = (k, v) => sessionStorage.setItem("probe-" + k, String(v));
  const has = (k) => sessionStorage.getItem("probe-" + k) !== null;
  const begin = () => { set("from", now()); sessionStorage.removeItem("probe-to"); };
  const end = (at, how) => { if (has("from") && !has("to")) { set("to", at); set("how", how); } };
  window.probeBegin = begin;
  addEventListener("touchend", begin, { capture: true, passive: true });
  // Called in an animation frame: the message runs right after that frame is drawn.
  const drawn = (how) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => end(now(), how);
    c.port2.postMessage(0);
  };
  new PerformanceObserver((list) => {
    for (const e of list.getEntries())
      if (e.name === "first-contentful-paint") end(performance.timeOrigin + e.startTime, "load");
  }).observe({ type: "paint", buffered: true });
  addEventListener("pageshow", (e) => { if (e.persisted) requestAnimationFrame(() => drawn("restored")); });
  let at = location.href;
  const watch = () => {
    if (location.href !== at) { at = location.href; drawn("in place"); }
    requestAnimationFrame(watch);
  };
  requestAnimationFrame(watch);
})()`;

interface Step {
  readonly name: string;
  readonly act: (page: Page, base: string) => Promise<unknown>;
}

const tap = (selector: string) => (page: Page) => page.tapOn(selector);

const STEPS: readonly Step[] = [
  { name: "open, nothing cached", act: (page, base) => page.navigate(`${base}/`) },
  { name: "open again", act: (page, base) => page.navigate(`${base}/`) },
  { name: "tap a site", act: tap("a.site") },
  { name: "tap 7 days", act: tap('.lengths a[href*="r=7d"]') },
  { name: "tap a page", act: tap("[data-part=pages] .page-row") },
  { name: "tap the back arrow", act: tap(".head [data-back]") },
  {
    name: "swipe back (history)",
    act: (page) => page.evaluate("probeBegin(), setTimeout(() => history.back())"),
  },
  // On the screen of a site the first place of the bar is that screen itself.
  { name: "tap Sources in the bar", act: tap(".tabs a:nth-child(2)") },
];

interface Sample {
  readonly ms: number;
  readonly how: string;
  readonly bytes: number;
}

async function measure(page: Page, base: string, step: Step, taken: () => number): Promise<Sample> {
  taken();
  if (!step.name.startsWith("open")) {
    await page.evaluate(
      'sessionStorage.removeItem("probe-from"), sessionStorage.removeItem("probe-to")',
    );
  }
  const opened = Date.now();
  await step.act(page, base);
  const opens = step.name.startsWith("open");
  await page.waitFor(
    opens
      ? 'performance.getEntriesByName("first-contentful-paint").length > 0'
      : 'sessionStorage.getItem("probe-from") !== null && sessionStorage.getItem("probe-to") !== null',
    `${step.name}: the next screen`,
    15_000,
  );
  const read = await page.evaluate<{ ms: number; how: string }>(`(() => {
    if (${opens})
      return { ms: performance.getEntriesByName("first-contentful-paint")[0].startTime, how: "load" };
    const get = (k) => sessionStorage.getItem("probe-" + k);
    return { ms: Number(get("to")) - Number(get("from")), how: get("how") };
  })()`);
  if (!(read.ms >= 0) || read.ms > Date.now() - opened + 50) {
    throw new Error(`${step.name}: read ${read.ms} ms, which cannot be`);
  }
  await pause(THINK);
  return { ...read, bytes: taken() };
}

async function main(args: readonly string[]): Promise<number> {
  const browser = browserPath("phone");
  const out = args[0] === "--json" ? args[1] : undefined;
  if (args.length > 0 && out === undefined) {
    console.error("phone: usage: bun run phone [--json <file>]");
    return 2;
  }
  const profile = mkdtempSync(join(tmpdir(), "vigia-phone-"));
  const store = seeded(PREVIEW_NOW);
  const server = serve(store, PREVIEW_NOW);
  const link = await startSlowLink(`http://127.0.0.1:${server.port}`, {
    rttMs: RTT,
    bytesPerMs: (MBPS * 1000) / 8,
  });
  let stop: (() => Promise<void>) | undefined;
  try {
    const started = await launch(
      browser,
      profile,
      (s) => {
        stop = s;
      },
      { backForwardCache: true },
    );
    stop = started.stop;
    const { page } = started;
    await page.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 3,
      mobile: true,
    });
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    // The browser starts without movement; what a phone's owner sees moves (R575).
    await page.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
    });
    await page.send("Emulation.setCPUThrottlingRate", { rate: CPU });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: PROBE });
    await page.send("Network.enable");
    const samples = new Map<string, Sample[]>(STEPS.map((s) => [s.name, []]));
    for (let round = 0; round < ROUNDS; round++) {
      await page.send("Network.clearBrowserCache");
      await page.navigate("about:blank");
      await page.send("Storage.clearDataForOrigin", { origin: link.url, storageTypes: "all" });
      for (const step of STEPS) {
        samples.get(step.name)?.push(await measure(page, link.url, step, link.taken));
      }
    }
    console.log(
      `phone: ${RTT} ms round trip, ${MBPS} Mbit/s, CPU slowed ${CPU}x, ${ROUNDS} rounds`,
    );
    console.log(
      `${"step".padEnd(26)}${"median".padStart(9)}${"worst".padStart(9)}${"KB".padStart(8)}  how`,
    );
    const report = STEPS.map(({ name }) => {
      const seen = samples.get(name) ?? [];
      const ms = seen.map((s) => s.ms);
      return {
        name,
        median: percentile(ms, 50),
        worst: Math.max(...ms),
        bytes: percentile(
          seen.map((s) => s.bytes),
          50,
        ),
        how: [...new Set(seen.map((s) => s.how))].join(", "),
      };
    });
    for (const r of report) {
      console.log(
        `${r.name.padEnd(26)}${`${r.median.toFixed(0)} ms`.padStart(9)}${`${r.worst.toFixed(0)} ms`.padStart(9)}${(r.bytes / 1024).toFixed(1).padStart(8)}  ${r.how}`,
      );
    }
    if (out !== undefined) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
    return 0;
  } finally {
    await stop?.();
    await link.stop();
    await server.stop(true);
    store.close();
    removeProfile(profile, "phone");
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
