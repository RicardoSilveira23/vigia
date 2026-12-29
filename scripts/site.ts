// Drives a site's screen on the seeded preview in a headless Chromium: with touch at 390 px and
// with keys at 1280 px (R50, R64 to R66, F2). One PASS or FAIL line per behaviour; exits 1 on a
// FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run site

import { type Preview, startPreview } from "../src/preview";
import { type Page, pause } from "./browser";
import { runScreen, type Screen, type Check as ScreenCheck } from "./screen";

const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 900 };
/** A range that is not the default, so keeping it shows. */
const RANGE = "?r=7d&back=1";
const SITE = "/sites/example.com";
/** Removed by the last check; nothing after it needs it. */
const GONE = "shop.example.com";
/** The snippet line the preview shows (its ingest origin is a placeholder). */
const SNIPPET = '<script defer src="https://count.example.com/count.js"></script>';

async function size(page: Page, wide: boolean): Promise<void> {
  const s = wide ? WIDE : PHONE;
  await page.send("Emulation.setDeviceMetricsOverride", {
    ...s,
    deviceScaleFactor: wide ? 1 : 2,
    mobile: !wide,
  });
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: !wide, maxTouchPoints: 5 });
}

const count = (page: Page, selector: string) =>
  page.evaluate<number>(
    `[...document.querySelectorAll(${JSON.stringify(selector)})].filter((el) => el.getClientRects().length > 0).length`,
  );

async function at(page: Page, path: string, what: string): Promise<void> {
  await page.waitFor(
    `location.pathname + location.search === ${JSON.stringify(path)} && document.readyState === "complete"`,
    what,
  );
}

type Check = ScreenCheck<string>;

const NOTES = "[data-part=notes]";
const LIST = `[...document.querySelectorAll(".notes li")].map((li) => li.innerText.replace(/\\s+/g, " ")).join("|")`;
const READOUT = `document.querySelector(".readout").textContent`;

/** Goes from the notes to the form that adds one, with a tap or a click. */
async function openForm(page: Page, touch: boolean): Promise<void> {
  if (touch) await page.tapOn(`${NOTES} .quiet-btn`);
  else {
    const box = await page.box(`${NOTES} .quiet-btn`);
    await page.click(box.x + box.width / 2, box.y + box.height / 2);
  }
  await page.waitFor(
    `location.pathname === "${SITE}/marks" && document.querySelector("#mark-form") !== null`,
    "the form",
  );
}

/** What is wrong with the marked bar when it is read by touch, or null. */
async function readMarked(page: Page, text: string): Promise<string | null> {
  const seen = await page.evaluate<{ x: number; y: number; off: number; gap: number }>(`(() => {
    const g = document.querySelector("g.b[data-m]"), bar = g.querySelector("line").getBoundingClientRect();
    const chart = document.querySelector(".chart");
    chart.scrollIntoView({ block: "center" });
    const line = g.querySelector("line").getBoundingClientRect(), box = chart.getBoundingClientRect();
    const dot = [...document.querySelectorAll(".dots circle")].map((c) => c.getBoundingClientRect())
      .sort((a, b) => Math.abs(a.x - line.x) - Math.abs(b.x - line.x))[0];
    const read = document.querySelector(".readout").getBoundingClientRect();
    return { x: line.x + line.width / 2, y: box.y + box.height / 2,
      off: Math.abs(dot.x + dot.width / 2 - line.x - line.width / 2),
      gap: Math.min(dot.top - box.bottom, read.top - dot.bottom) }; })()`);
  if (seen.off > 0.6) return `the dot is ${seen.off} px off the middle of its bar`;
  if (seen.gap < 0) return `the dot reaches ${-seen.gap} px into the chart or the text`;
  await page.tap(seen.x, seen.y);
  const read = await page.evaluate<string>(READOUT);
  return read.endsWith(` · ${text}`) ? null : `the marked bar reads "${read}"`;
}

const MARK_CHECKS: Check[] = [
  {
    what: "both widths: a marked bar has a dot under it and reads its text last, on a site, a page and a source",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        await size(page, wide);
        for (const path of [SITE, `${SITE}/pages/docs`, `${SITE}/referrer?name=Google`]) {
          await page.navigate(`${url}${path}`);
          const wrong = await readMarked(page, "New docs published");
          if (wrong !== null) return `${wide ? 1280 : 390} ${path}: ${wrong}`;
        }
        await page.navigate(`${url}/`);
        if ((await count(page, ".dots, [data-m]")) !== 0) return "Home shows a mark";
      }
      return null;
    },
  },
  {
    what: "320 to 1440 px: the longest text read shows whole and moves nothing under it; each note's Remove is 44 px and all end at one line; nothing is wider than the window",
    run: async (page, url) => {
      const texts = [
        "A longer text of sixty characters, as many as a mark can hol",
        "BLACK FRIDAY SALE STARTED AND THE NEWSLETTER WENT OUT TO ALL",
        "🎉".repeat(60),
      ];
      const paths = [SITE, `${SITE}/pages/docs`, `${SITE}/referrer?name=Google`];
      for (const [path, text] of paths.flatMap((p) => texts.map((t) => [p, t] as const))) {
        await size(page, false);
        await page.navigate(`${url}${path}`);
        await page.evaluate(`(() => { document.querySelector("g.b[data-m]").dataset.m = decodeURIComponent("${encodeURIComponent(text)}");
          document.querySelector("g.b[data-m]").dataset.t = " · 12,345 visits · 23,456 page views";
          for (const t of document.querySelectorAll(".nt bdi")) t.textContent = "W".repeat(60); })()`);
        for (let width = 320; width <= 1440; width += 40) {
          await page.send("Emulation.setDeviceMetricsOverride", {
            width,
            height: 844,
            deviceScaleFactor: 1,
            mobile: false,
          });
          await page.evaluate("document.activeElement.blur()");
          const spot = `(() => { const b = document.querySelector(".sheet").getBoundingClientRect(); return b.top + scrollY; })()`;
          await page.evaluate("scrollTo(0, 0)");
          const before = await page.evaluate<number>(spot);
          const at = await page.evaluate<{ x: number; y: number }>(
            `(() => { const b = document.querySelector("g.b[data-m] line").getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y - 20 }; })()`,
          );
          await page.click(at.x, at.y);
          const now = await page.evaluate<{
            top: number;
            wide: number;
            hidden: number;
            ends: number[];
            small: number;
            read: string;
          }>(`(() => {
            const out = document.querySelector(".readout"), range = document.createRange();
            range.selectNodeContents(out);
            const low = Math.max(...[...range.getClientRects()].map((r) => r.bottom));
            const style = getComputedStyle(out), box = out.querySelector("span").getBoundingClientRect();
            // Whole: nothing cuts the lines, each is on the box's own ground and is on top there.
            const top = [...out.querySelector("bdi").getClientRects()].every((r) => {
              out.querySelector("span").style.pointerEvents = "auto";
              const over = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
              out.querySelector("span").style.pointerEvents = "";
              return over !== null && out.contains(over);
            });
            const cut = style.overflow !== "visible" || style.clipPath !== "none" || !top;
            const links = [...document.querySelectorAll(".notes .lnk")].filter((l) => l.checkVisibility());
            const ends = links.map((l) => { const r = document.createRange(); r.selectNodeContents(l);
              return Math.round(Math.max(...[...r.getClientRects()].map((c) => c.right)) * 10) / 10; });
            const sizes = [...document.querySelectorAll(".notes .lnk")].map((l) => l.getBoundingClientRect());
            return { ends: [...new Set(ends)], small: Math.min(44, ...sizes.flatMap((b) => [b.width, b.height])),
              top: ${spot}, wide: document.documentElement.scrollWidth - innerWidth,
              hidden: cut ? 1 : Math.max(0, low - box.bottom), read: out.textContent }; })()`);
          if (!now.read.endsWith(text)) return `${width} ${path}: reads "${now.read}"`;
          if (now.top !== before)
            return `${width} ${path}: what follows moved by ${now.top - before} px`;
          if (now.hidden > 0) return `${width} ${path}: the end of "${text}" is cut or covered`;
          if (now.ends.length > 1)
            return `${width} ${path}: the notes' Remove end at ${now.ends.join(", ")} px`;
          if (now.small < 44) return `${width} ${path}: Remove is ${now.small} px`;
          if (now.wide > 0) return `${width} ${path}: ${now.wide} px wider than the window`;
        }
      }
      return null;
    },
  },
  {
    what: "390 touch: a day is marked on the form's own screen and shows on the chart and in the list; Remove takes it away; Back marks nothing twice",
    run: async (page, url) => {
      await size(page, false);
      await page.navigate(`${url}${SITE}?r=7d`);
      await openForm(page, true);
      await page.tapOn("#mark-text");
      await page.type("פוסט <b>חדש</b> 🎉");
      await page.tapOn("#mark-form .btn");
      await page.waitFor(
        `document.readyState === "complete" && document.querySelector("g.b[data-m]")`,
        "the dot",
      );
      await at(page, `${SITE}?r=7d`, "the site at the same range");
      const wrong = await readMarked(page, "פוסט <b>חדש</b> 🎉");
      if (wrong !== null) return wrong;
      const marked =
        "18 Dec פוסט <b>חדש</b> 🎉 Remove|7 Dec Newsletter sent Remove|24 Nov New docs published Remove";
      if ((await page.evaluate<string>(LIST)) !== marked)
        return `listed: ${await page.evaluate<string>(LIST)}`;
      await page.evaluate("setTimeout(() => history.back()), true");
      await pause(500);
      await page.navigate(`${url}${SITE}?r=7d`);
      if ((await page.evaluate<string>(LIST)) !== marked) return "Back changed the list";
      await page.tapOn(".notes li:first-child button");
      await page.waitFor(
        `document.readyState === "complete" && !document.querySelector("g.b[data-m]")`,
        "the dot to go",
      );
      await at(page, `${SITE}?r=7d`, "the site at the same range");
      const left = await page.evaluate<string>(LIST);
      return left === marked.split("|").slice(1).join("|") ? null : `after Remove: ${left}`;
    },
  },
  {
    what: "1280 keys: Tab goes through the marks and the form, the arrows change the day, Enter marks it",
    run: async (page, url) => {
      await size(page, true);
      await page.navigate(`${url}${SITE}`);
      await page.evaluate(`document.querySelector("${NOTES} .quiet-btn").focus()`);
      const on = () =>
        page.evaluate<string>(
          `document.activeElement.getAttribute("aria-label") ?? document.activeElement.id`,
        );
      const order: string[] = [];
      for (let i = 0; i < 2; i++) {
        await page.press("Tab", 9);
        order.push(await on());
      }
      if (order.join("|") !== "Remove Newsletter sent, 7 Dec|Remove New docs published, 24 Nov")
        return `Tab went through ${order.join("|")}`;
      await page.evaluate(`document.querySelector("${NOTES} .quiet-btn").focus()`);
      await page.press("Enter", 13, "\r");
      await page.waitFor(`document.querySelector("#mark-day") !== null`, "Enter to open the form");
      for (let i = 0; i < 30 && (await on()) !== "mark-day"; i++) await page.press("Tab", 9);
      if ((await on()) !== "mark-day") return "Tab does not reach the day";
      await page.press("ArrowDown", 40);
      const day = await page.evaluate<string>(`document.querySelector("#mark-day").value`);
      if (day === "2026-12-18" || day === "") return `the arrow left the day at "${day}"`;
      for (let i = 0; i < 6 && (await on()) !== "mark-text"; i++) await page.press("Tab", 9);
      await page.type("By keys");
      await page.press("Enter", 13, "\r");
      await page.waitFor(
        `document.readyState === "complete" && document.querySelectorAll(".notes li").length === 3`,
        "the third mark",
      );
      await page.evaluate(
        `document.querySelector("#mark-${day} button").form.requestSubmit(document.querySelector("#mark-${day} button"))`,
      );
      await page.waitFor(
        `document.readyState === "complete" && document.querySelectorAll(".notes li").length === 2`,
        "it to go",
      );
      return null;
    },
  },
  {
    what: "both widths, without script too: a refused day comes back on the form, said at its field, in sight, with what was typed",
    run: async (page, url) => {
      try {
        for (const [wide, script] of [
          [false, true],
          [true, true],
          [false, false],
        ] as const) {
          await size(page, wide);
          await page.send("Emulation.setScriptExecutionDisabled", { value: !script });
          await page.navigate(`${url}${SITE}?r=7d`);
          await openForm(page, !wide);
          await page.evaluate(`document.querySelector("#mark-day").value = "2020-01-01", true`);
          await (wide
            ? page.box("#mark-text").then((b) => page.click(b.x + 9, b.y + 9))
            : page.tapOn("#mark-text"));
          await page.type('Kept "as" <typed>');
          const button = await page.box("#mark-form .btn");
          const [x, y] = [button.x + button.width / 2, button.y + button.height / 2];
          await (wide ? page.click(x, y) : page.tap(x, y));
          await at(page, `${SITE}/marks?r=7d`, "the refusal");
          await page.waitFor(
            `document.querySelector("#mark-day-err") && document.activeElement.id === "mark-day"`,
            "the reason, its field in focus",
          );
          await pause(100);
          const seen = await page.evaluate<Record<string, unknown>>(`(() => {
            const day = document.querySelector("#mark-day"), text = document.querySelector("#mark-text");
            const err = document.querySelector("#mark-day-err"), box = err.getBoundingClientRect();
            const top = document.elementFromPoint(box.x + 30, box.y + box.height / 2);
            return { day: day.value, text: text.value,
              focus: document.activeElement === day, seen: err.contains(top) }; })()`);
          const want = {
            day: "2020-01-01",
            text: 'Kept "as" <typed>',
            focus: true,
            seen: true,
          };
          if (JSON.stringify(seen) !== JSON.stringify(want))
            return `${wide ? 1280 : 390}${script ? "" : " without script"}: ${JSON.stringify(seen)}`;
        }
        return null;
      } finally {
        await page.send("Emulation.setScriptExecutionDisabled", { value: false });
      }
    },
  },
];

const CHECKS: Check[] = [
  ...MARK_CHECKS,
  {
    what: "390 touch: the site's name leads to the list of sites, and one of them opens at the same range",
    run: async (page, url) => {
      await size(page, false);
      await page.navigate(`${url}${SITE}${RANGE}`);
      await page.tapOn(".choose");
      await at(page, `/sites${RANGE}`, "the list of sites");
      await page.tapOn('.site-row[href^="/sites/blog.example.com"]');
      await at(page, `/sites/blog.example.com${RANGE}`, "blog.example.com at the same range");
      return null;
    },
  },
  {
    what: "both widths: the chart keeps its place at every range, with or without a period before",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        await size(page, wide);
        for (const path of ["/", SITE, "/sites/app.example.com", `${SITE}/pages/docs/start`]) {
          const tops = new Set<number>();
          for (const range of ["?r=7d", "?r=30d", "?r=12m", "?r=12m&back=2"]) {
            await page.navigate(`${url}${path}${range}`);
            tops.add(
              await page.evaluate<number>(
                `Math.round(document.querySelector(".chart").getBoundingClientRect().top + scrollY)`,
              ),
            );
          }
          if (tops.size > 1)
            return `${wide ? 1280 : 390} ${path}: the chart starts at ${[...tops].join(", ")} px`;
        }
      }
      return null;
    },
  },
  {
    what: "360 touch: the line under the chart says what the hatch is whole or not at all",
    run: async (page, url) => {
      await size(page, false);
      await page.navigate(`${url}${SITE}`);
      const shown = (figure: string, width: number) =>
        page.evaluate<string>(`(() => {
          const out = document.querySelector(".readout"); out.style.width = "${width}px";
          out.querySelector("b").textContent = "15 Dec · ${figure} visits";
          const box = out.getBoundingClientRect(), hint = out.querySelector(".hint").getBoundingClientRect();
          const clip = parseFloat(getComputedStyle(out).lineHeight);
          return hint.top >= box.top + clip - 1 && getComputedStyle(out).clipPath !== "none" ? "none" : hint.right <= box.right + 1 && hint.bottom <= box.bottom + 1 ? "whole" : "cut"; })()`);
      const roomy = await shown("70", 358);
      const tight = await shown("9,999,999", 328);
      return roomy === "whole" && tight === "none" ? null : `roomy: ${roomy}, tight: ${tight}`;
    },
  },
  {
    what: "390 touch: Show more opens the pages in place, without scrolling",
    run: async (page, url) => {
      await page.navigate(`${url}${SITE}${RANGE}`);
      const before = await count(page, "[data-part=pages] .cards > a");
      const box = await page.box("[data-part=pages] .more");
      const y = await page.evaluate<number>("scrollY");
      await page.tap(box.x + box.width / 2, box.y + box.height / 2);
      await pause(100);
      const after = await count(page, "[data-part=pages] .cards > a");
      const moved = (await page.evaluate<number>("scrollY")) - y;
      if (before !== 6) return `${before} pages before Show more`;
      if (after <= before) return `still ${after} pages after Show more`;
      return moved === 0 ? null : `the page scrolled by ${moved} px`;
    },
  },
  {
    what: "both widths: every list of a site shows whole or with Show more, and an opened one stays open on a refresh",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        await size(page, wide);
        await page.navigate(`${url}${SITE}`);
        const all = await page.evaluate<number>(`document.querySelectorAll(".sheet .rows").length`);
        if (all !== 6 || (await count(page, ".sheet .rows")) !== all) return `${all} lists`;
      }
      await size(page, false);
      const rows = "[data-part=pages] .cards > *";
      const before = await count(page, rows);
      await page.tapOn("[data-part=pages] .more");
      await pause(100);
      const open = await count(page, rows);
      if (before !== 6 || open <= before) return `${before} pages became ${open}`;
      await page.evaluate(`(() => { const now = Date.now; Date.now = () => now() + 10_000;
        document.dispatchEvent(new Event("visibilitychange")); })()`);
      await pause(500);
      return (await count(page, rows)) === open ? null : "a refresh closed the list";
    },
  },
  {
    what: "390 touch: in the site's settings Copy copies the line",
    run: async (page, url) => {
      await page.send("Browser.grantPermissions", {
        origin: url,
        permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"],
      });
      await page.navigate(`${url}${SITE}/settings`);
      await page.tapOn(".snip button");
      await page.waitFor(`document.querySelector(".snip button[data-copied]")`, "Copied");
      const held = await page.evaluate<string>("navigator.clipboard.readText()");
      return held === SNIPPET ? null : `the clipboard holds "${held}"`;
    },
  },
  {
    what: "1280 keys: Remove asks on a screen of its own, and Keep it leads back removing nothing",
    run: async (page, url) => {
      await size(page, true);
      await page.navigate(`${url}${SITE}/settings`);
      await page.evaluate(`document.querySelector("[data-part=remove] a").focus()`);
      await page.press("Enter", 13, "\r");
      await at(page, `${SITE}/remove`, "the question");
      const asks = await page.evaluate<string>(`document.querySelector("main").innerText`);
      if (!asks.includes("Remove example.com?") || !asks.includes("Its counts are deleted"))
        return `it says "${asks}"`;
      await page.evaluate(`document.querySelector(".btns [data-back]").focus()`);
      await page.press("Enter", 13, "\r");
      await at(page, `${SITE}/settings`, "the site's settings");
      return null;
    },
  },
  {
    what: "1280 mouse: a disabled Remove button is dimmed, and stays so on hover",
    run: async (page, url) => {
      await size(page, true);
      await page.navigate(`${url}${SITE}`);
      const look = `((el) => { const s = getComputedStyle(el);
        return s.opacity + " " + s.cursor + " " + s.backgroundColor; })`;
      await page.navigate(`${url}${SITE}/remove`);
      const live = await page.evaluate<string>(`${look}(document.querySelector(".btn.danger"))`);
      // The demo snapshot turns every submit button off this way.
      await page.evaluate(`document.querySelector(".btn.danger").disabled = true, true`);
      const off = await page.evaluate<string>(`${look}(document.querySelector(".btn.danger"))`);
      if (off === live) return `a disabled Remove looks enabled (${off})`;
      if (!/^0\.\d+ default /.test(off)) return `a disabled Remove (${off}) is not dimmed`;
      const box = await page.box(".btn.danger");
      await page.hover(box.x + box.width / 2, box.y + box.height / 2);
      const hovered = await page.evaluate<string>(`${look}(document.querySelector(".btn.danger"))`);
      return hovered === off ? null : `hover changes a disabled Remove (${off} to ${hovered})`;
    },
  },
  {
    what: "no blocked script or style on a site's screen",
    run: async (page, url) => {
      await page.navigate(`${url}${SITE}`);
      const blocked = await page.evaluate<number>("window.__vigiaBlocked ?? -1");
      return blocked === 0 ? null : `${blocked} content security policy reports`;
    },
  },
  {
    what: "R547: 390 touch: Remove asks, then removes the site and leads to Overview",
    run: async (page, url) => {
      await size(page, false);
      await page.navigate(`${url}/sites/${GONE}/settings`);
      await page.tapOn("[data-part=remove] a");
      await at(page, `/sites/${GONE}/remove`, "the question");
      await page.tapOn("button.danger");
      await at(page, "/", "Overview");
      const listed = await page.evaluate<boolean>(
        `document.body.innerHTML.includes(${JSON.stringify(GONE)})`,
      );
      return listed ? `${GONE} is still listed` : null;
    },
  },
];

/** A site's screen on the seeded preview. */
export const siteScreen: Screen<string> = {
  name: "site",
  async start(root) {
    const preview: Preview = await startPreview({ port: 0, root, quiet: true });
    return { context: preview.url, stop: () => preview.stop() };
  },
  checks: CHECKS,
};

if (import.meta.main) await runScreen(siteScreen);
