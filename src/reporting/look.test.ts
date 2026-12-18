import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pngSize } from "../../scripts/icons";
import {
  assetPath,
  CSS,
  HOME_ICON_SVG,
  hashedName,
  ICON_SVG,
  MARK_RING,
  STATIC_FILES,
} from "./assets";
import { renderLegend } from "./chart";
import { SECURITY_HEADERS } from "./security-headers";
import { seedStatuses, seedTraffic, seedWatched } from "./seed";
import { renderStateMark } from "./state-mark";
import { type Fixture, fixture, request, SITES } from "./test-support";
import { BAND, BAND_DARK, BAND_GROUND, TOKEN_NAMES } from "./tokens";

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

async function get(path: string) {
  const response = fx.handler()(request(path));
  return { response, body: await response.text() };
}

describe("the look", () => {
  test("R74: each state mark carries a shape of its own and its word, so no state is told by colour alone", () => {
    const shapes = { good: "<circle", warn: '<path d="M4 .2 7.9 7.6H.1z"', bad: "<rect" } as const;
    const drawn = (["good", "warn", "bad"] as const).map((s) =>
      renderStateMark(s, "")
        .toString()
        .replace(/class="state [a-z]+"/, ""),
    );
    expect(new Set(drawn).size).toBe(3);
    for (const state of ["good", "warn", "bad"] as const) {
      const visible = renderStateMark(state, "word").toString();
      expect(visible).toContain(`class="state ${state}"`);
      expect(visible).toContain(shapes[state]);
      expect(visible).toContain('viewBox="0 0 8 8"');
      expect(visible.endsWith("</svg>word")).toBe(true);
      const hidden = renderStateMark(state, "word", false).toString();
      expect(hidden).toContain('<span class="visually-hidden">word</span>');
    }
    // A status class that is a state keeps its shape and its word in a legend.
    const legend = renderLegend([
      { cls: "c2xx", label: "2xx" },
      { cls: "c4xx", label: "4xx" },
      { cls: "c5xx", label: "5xx" },
    ]).toString();
    expect(legend).toContain("<circle");
    expect(legend).toContain('class="state warn"');
    expect(legend).toContain('class="state bad"');
    expect(legend).toContain("2xx</li>");
    expect(legend).not.toContain('class="dot');
  });

  test("R370, R79: the page icon is served as SVG from this origin, linked as the icon, and the mark leads the header", async () => {
    const icon = await get(assetPath("icon.svg"));
    expect(icon.response.status).toBe(200);
    expect(icon.response.headers.get("content-type")).toMatch(/^image\/svg\+xml/);
    expect(icon.body).not.toMatch(/style=|<style|href=/);
    expect((await get("/assets/mark.svg")).response.status).toBe(404);
    seedTraffic(fx.store, {
      sites: SITES,
      from: new Date("2023-12-01T00:00:00Z"),
      to: fx.clock.now(),
    });
    for (const path of ["/", "/site/example.com", "/status", "/nothing-here"]) {
      const { body } = await get(path);
      expect(body).toContain(
        `<link rel="icon" href="${assetPath("icon.svg")}" type="image/svg+xml">`,
      );
      expect(body).toContain(`<link rel="apple-touch-icon" href="${assetPath("icon-180.png")}">`);
      const header = /<header[^>]*>([\s\S]*?)<\/header>/.exec(body)?.[1] ?? "";
      expect(header).toMatch(
        /^\s*<div class="bar">\s*<a class="brand(?: wide)?" href="\/"><svg class="mark" [^>]*>.*?<\/svg><span class="brand-name">Vigia<\/span><\/a>/s,
      );
      expect(header).toContain('fill="currentColor"');
      // An error page holds the link alone and Collection status adds its link back; the overview and a
      // site page add the range (R365). The theme button is two more links, only one of which is shown.
      if (path === "/nothing-here") expect(header.match(/<a /g)?.length).toBe(3);
      if (path === "/status") expect(header.match(/<a /g)?.length).toBe(4);
      // The UTC note sits in the footer of every page, and the link to the status page in every footer but its own.
      const footer = /<footer>([\s\S]*?)<\/footer>/.exec(body)?.[1] ?? "";
      if (path === "/status") expect(footer).not.toContain('href="/status"');
      // It carries the page it is followed from, for the status page's back link; Sites and an error page carry none.
      else
        expect(footer).toContain(
          path === "/" || path === "/nothing-here"
            ? '<a href="/status">Collection status</a>'
            : `<a href="/status?from=${encodeURIComponent(path)}">Collection status</a>`,
        );
      expect(footer).not.toContain("UTC");
      expect(body).not.toMatch(/ style=|<style/);
    }
  });

  test("R370: the page icon and the home screen icon are the drawing of the look doc, on the band's navy", async () => {
    const drawing = (radius: number) =>
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><title>Vigia</title><rect width="32" height="32" rx="${radius}" fill="#1c2f47"/><circle cx="16" cy="16" r="9.6" fill="none" stroke="#f2b33d" stroke-width="3"/><path d="M10.9 19.4l3-2.9 2.6 1.6 4.7-5.1" fill="none" stroke="#f1f4f8" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>\n`;
    expect(ICON_SVG).toBe(drawing(7));
    expect(HOME_ICON_SVG).toBe(drawing(0));
    expect((await get(assetPath("icon.svg"))).body).toBe(ICON_SVG);
    // The ring, 3 wide about a radius of 9.6, stays inside the circle of 40% that no phone cuts off.
    expect(9.6 + 3 / 2).toBeLessThanOrEqual(32 * 0.4);
    for (const size of [180, 192, 512]) {
      const response = fx.handler()(request(assetPath(`icon-${size}.png`)));
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("image/png");
      const bytes = new Uint8Array(await response.arrayBuffer());
      expect([...bytes.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
      expect(pngSize(bytes)).toEqual({ width: size, height: size });
      expect(response.headers.get("content-length")).toBe(String(bytes.length));
    }
  });

  test("R176: the header draws the porthole mark inline in the style sheet's colours", async () => {
    const ring = MARK_RING;
    const line = "M6.6 15.6l3-2.9 2.5 1.5 5-5.4";
    // The ring is an even-odd fill: two circles and four rivet holes, each drawn as two arcs.
    expect(ring.match(/M/g)?.length).toBe(6);
    expect(ring).toContain("M1.6 12a10.4 10.4 ");
    expect(ring).toContain("M4.2 12a7.8 7.8 ");
    for (const at of ["4.72 5.57", "17.58 5.57", "4.72 18.43", "17.58 18.43"]) {
      expect(ring).toContain(`M${at}a.85 .85 `);
    }
    const { body } = await get("/");
    // The icon link is a path on the dashboard's own origin.
    const href = /<link rel="icon" href="([^"]*)"/.exec(body)?.[1] ?? "";
    expect(href).toBe(assetPath("icon.svg"));
    expect(href.startsWith("/") && !href.startsWith("//")).toBe(true);
    const header = /<a class="brand"[^>]*>([\s\S]*?)<\/a>/.exec(body)?.[1] ?? "";
    expect(header).toContain('viewBox="0 0 24 24"');
    expect(header.match(/<path /g)?.length).toBe(2);
    expect(header).toContain(`<path fill="currentColor" fill-rule="evenodd" d="${ring}"/>`);
    expect(header).toContain(
      `<path class="mark-line" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" d="${line}"/>`,
    );
    // The inline mark holds no colour of its own; the visual references show it in both themes.
    expect(header).not.toMatch(/#[0-9a-f]{6}/);
  });

  test("R80: the look parameter changes nothing and the candidate style sheets answer 404", async () => {
    seedTraffic(fx.store, {
      sites: SITES,
      from: new Date("2023-12-01T00:00:00Z"),
      to: fx.clock.now(),
    });
    for (const path of ["/", "/site/example.com?range=7d", "/status"]) {
      const plain = await get(path);
      const joined = path.includes("?") ? "&" : "?";
      for (const look of ["a", "b", "c", "x"]) {
        const asked = await get(`${path}${joined}look=${look}`);
        expect(asked.response.status).toBe(plain.response.status);
        expect(asked.body).toBe(plain.body);
      }
      expect(plain.body).not.toMatch(/look[=-]/i);
    }
    for (const id of ["a", "b", "c"]) {
      expect((await get(`/assets/look-${id}.css`)).response.status).toBe(404);
    }
  });

  test("R376: Inter in two weights is served from this origin, shown with swap, with its licence beside it", async () => {
    const faces = [...CSS.matchAll(/@font-face \{([^}]*)\}/g)].map((m) => m[1] ?? "");
    expect(faces.length).toBe(2);
    for (const [i, weight] of [400, 600].entries()) {
      const face = faces[i] ?? "";
      expect(face).toContain("font-family: Inter;");
      expect(face).toContain(`font-weight: ${weight};`);
      // The system font shows until the file arrives, and for any character the file lacks.
      expect(face).toContain("font-display: swap;");
      expect(face).toContain(`src: url("${assetPath(`inter-${weight}.woff2`)}") format("woff2");`);
      expect(face).toContain("unicode-range: U+0000-00FF");
      const response = fx.handler()(request(assetPath(`inter-${weight}.woff2`)));
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("font/woff2");
      const bytes = new Uint8Array(await response.arrayBuffer());
      expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("wOF2");
    }
    expect(CSS).toMatch(/--font: Inter, system-ui, /);
    expect(CSS).not.toMatch(/@import|\.ttf|\.otf/);
    const licence = readFileSync(join(import.meta.dir, "static", "LICENSE-inter.txt"), "utf8");
    expect(licence).toContain("SIL Open Font License, Version 1.1");
    const { body } = await get("/status");
    for (const weight of [400, 600]) {
      expect(body).toContain(
        `<link rel="preload" href="${assetPath(`inter-${weight}.woff2`)}" as="font" type="font/woff2" crossorigin>`,
      );
    }
  });

  test("R376, R370: a font or an icon is kept a year at its hashed address; every other answer keeps the constant headers", async () => {
    seedTraffic(fx.store, {
      sites: SITES,
      from: new Date("2023-12-01T00:00:00Z"),
      to: fx.clock.now(),
    });
    const files = ["inter-400.woff2", "inter-600.woff2", "icon.svg"].concat(
      [180, 192, 512].map((size) => `icon-${size}.png`),
    );
    for (const name of files) {
      for (const method of ["GET", "HEAD"]) {
        const response = fx.handler()(request(assetPath(name), { method }));
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
        for (const [header, value] of Object.entries(SECURITY_HEADERS)) {
          if (header !== "Cache-Control") expect(response.headers.get(header)).toBe(value);
        }
      }
      // The address without the hash is linked by nothing and answers the 404 page, kept by nobody.
      const bare = fx.handler()(request(`/assets/${name}`));
      expect(bare.status).toBe(404);
      expect(bare.headers.get("cache-control")).toBe("no-store");
    }
    // An address of the hashed shape that holds no file answers the 404 page, kept by nobody.
    const stale = fx.handler()(request("/assets/inter-400.00000000.woff2"));
    expect(stale.status).toBe(404);
    expect(stale.headers.get("cache-control")).toBe("no-store");
    for (const path of [
      "/",
      "/site/example.com",
      "/site/example.com?range=30d&format=csv",
      "/status",
      "/health",
      "/nothing-here",
      "/assets/vigia.css",
      "/assets/vigia.js",
      "/theme?to=dark&back=/",
    ]) {
      const response = fx.handler()(request(path));
      for (const [header, value] of Object.entries(SECURITY_HEADERS)) {
        expect(response.headers.get(header), `${path} ${header}`).toBe(value);
      }
    }
  });

  test("R376: a file's address carries the first 8 hex digits of the SHA-256 of its bytes, so new bytes get a new address", () => {
    const a = new TextEncoder().encode("one");
    const b = new TextEncoder().encode("two");
    expect(hashedName("inter-400.woff2", a)).toMatch(/^inter-400\.[0-9a-f]{8}\.woff2$/);
    expect(hashedName("inter-400.woff2", a)).toBe(hashedName("inter-400.woff2", a));
    expect(hashedName("inter-400.woff2", a)).not.toBe(hashedName("inter-400.woff2", b));
    for (const [path, file] of STATIC_FILES) {
      const hash = new Bun.CryptoHasher("sha256").update(file.bytes).digest("hex").slice(0, 8);
      expect(path).toContain(`.${hash}.`);
    }
    expect(STATIC_FILES.get(assetPath("icon.svg"))?.bytes).toEqual(
      new TextEncoder().encode(ICON_SVG),
    );
  });

  test("R376, R370: no page, style sheet or icon asks another host for anything", async () => {
    seedTraffic(fx.store, {
      sites: SITES,
      from: new Date("2023-12-01T00:00:00Z"),
      to: fx.clock.now(),
    });
    const bodies = [CSS, ICON_SVG, HOME_ICON_SVG];
    for (const path of ["/", "/site/example.com", "/site/example.com?tab=health", "/status"]) {
      bodies.push((await get(path)).body);
    }
    for (const body of bodies) {
      const asked = [...body.matchAll(/(?:href|src)="([^"]*)"|url\(["']?([^"')]*)/g)].map(
        (m) => m[1] ?? m[2] ?? "",
      );
      for (const address of asked) {
        // A link to the page's own paths, a fragment or the SVG namespace; never another origin.
        expect(address, address).toMatch(/^(\/(?!\/)|#|\?|$)/);
      }
    }
    // The namespace of an SVG file names a format and is never fetched.
    expect(ICON_SVG).toContain('xmlns="http://www.w3.org/2000/svg"');
  });
});

describe("the token style sheet", () => {
  const sources = [...new Bun.Glob("*.ts").scanSync(import.meta.dir)]
    .filter((name) => !name.endsWith(".test.ts") && name !== "tokens.ts")
    .sort();

  test("R142: no colour literal outside the token table", () => {
    expect(sources).toContain("assets.ts");
    const named =
      /\b(?:red|green|blue|black|white|gray|grey|orange|yellow|purple|pink|brown|silver|gold|navy|teal|aqua|maroon|olive|lime|fuchsia|cyan|magenta|crimson|coral|tomato|salmon)\b/i;
    for (const name of sources) {
      const code = readFileSync(join(import.meta.dir, name), "utf8");
      expect(code, name).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(code, name).not.toMatch(/\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?\(/);
      for (const m of code.matchAll(
        /(?:color|background|fill|stroke|border[a-z-]*|outline)(?:=|:\s*)["']?([^;"'}]*)/g,
      )) {
        expect(m[1] ?? "", name).not.toMatch(named);
      }
    }
    // The values are written in tokens.ts alone, once per value; the icon files read the table.
    const table = readFileSync(join(import.meta.dir, "tokens.ts"), "utf8");
    const band = [...Object.values(BAND), ...Object.values(BAND_DARK)].filter((v) =>
      v?.startsWith("#"),
    );
    const stops = BAND_GROUND.light.length + BAND_GROUND.dark.length;
    expect(table.match(/#[0-9a-f]{6}/g)?.length).toBe(TOKEN_NAMES.length * 2 + band.length + stops);
    expect(ICON_SVG).toContain(`fill="${BAND_GROUND.light.at(-1)?.colour}"`);
    // Every property the style sheet reads is a token or one of the layout values.
    for (const m of CSS.matchAll(/var\(--([a-z0-9]+)\)/g)) {
      expect([...TOKEN_NAMES, "font", "gutter", "target", "edge", "pad"]).toContain(m[1] ?? "");
    }
  });
});

describe("states on served pages", () => {
  test("R74: a site page holds the state marks of its charts, each with its shape and its word", async () => {
    const from = new Date("2023-12-01T00:00:00Z");
    const to = fx.clock.now();
    seedTraffic(fx.store, { sites: SITES, from, to });
    seedStatuses(fx.store, { site: "example.com", from, to });
    seedWatched(fx.store, { site: "example.com", pattern: "/", from, to });
    const handler = fx.handler({
      watchedPaths: [{ site: "example.com", path: "/", label: "Home" }],
      watchedScopes: ["example.com /"],
    });
    const body =
      (await handler(request("/site/example.com?range=30d&tab=health")).text()) +
      (await handler(request("/site/example.com?range=30d&tab=pages")).text());
    for (const section of [
      // R74 (amended by I6, R165, R283): only the Health charts hold a legend; it names each limit with the dashed swatch of its line.
      /<section class="card hl-chart[^"]*">[\s\S]*?<\/section>/,
    ]) {
      const markup = section.exec(body)?.[0] ?? "";
      const legend = /<ul class="legend">[\s\S]*?<\/ul>/.exec(markup)?.[0] ?? "";
      expect(legend).not.toBe("");
      if (markup.includes("hl-chart")) {
        expect(legend).toMatch(/<span class="dot k-lim-warn"><\/span>Warning from [\d.]+%<\/li>/);
        continue;
      }
      // Good, warning and bad each carry their shape and a visible word.
      expect(legend).toMatch(
        /<svg class="state good"[^>]*><circle[^>]*\/><\/svg>(OK \(2xx\)|successful)<\/li>/,
      );
      expect(legend).toMatch(
        /<svg class="state bad"[^>]*><rect[^>]*\/><\/svg>(Server error \(5xx\)|failed)<\/li>/,
      );
      if (markup.includes('id="status"')) {
        expect(legend).toMatch(
          /<svg class="state warn"[^>]*><path[^>]*\/><\/svg>Not found or refused \(4xx\)<\/li>/,
        );
      }
    }
  });
});

describe("one look across cards", () => {
  async function served(): Promise<string> {
    const from = new Date("2023-12-01T00:00:00Z");
    const to = fx.clock.now();
    seedTraffic(fx.store, { sites: SITES, from, to });
    seedStatuses(fx.store, { site: "example.com", from, to });
    seedWatched(fx.store, { site: "example.com", pattern: "/", from, to });
    const handler = fx.handler({
      watchedPaths: [{ site: "example.com", path: "/", label: "Home" }],
      watchedScopes: ["example.com /"],
    });
    let body = "";
    for (const path of [
      "/",
      "/site/example.com?range=30d",
      "/site/example.com?range=30d&tab=pages",
      "/site/example.com?range=30d&tab=health",
    ]) {
      body += await handler(request(path)).text();
    }
    return body;
  }

  test("R243: every card of rows shows its title, the unit inline after it and any context on the right", async () => {
    const body = await served();
    const cards = [...body.matchAll(/<section[^>]*class="card[^"]*"[^>]*>[\s\S]*?<\/section>/g)]
      .map((m) => m[0])
      // R284: the folded list has no title of its own; each row's summary is the title of its section.
      .filter((card) => !card.startsWith('<section class="card hl-folds"'));
    expect(cards.length).toBeGreaterThan(5);
    for (const card of cards) {
      // A visible heading: none hidden, none missing.
      expect(card).toMatch(/<h2>/);
      expect(card).not.toContain('<h2 class="visually-hidden">');
      // One part: the title opens the card, in the one head.
      expect(card).toMatch(/^<section[^>]*>\s*<div class="card-head"><h2>/);
    }
    // The overview's lists read alike: a title, then the unit inline, not as a sentence on the right.
    expect(body).toContain('<div class="card-head"><h2>Sites</h2></div>');
    expect(body).toContain(
      '<h2>Rising <span class="unit">page views</span></h2><p class="aside">against the period before</p>',
    );
    expect(body).toContain(
      '<h2>Falling <span class="unit">page views</span></h2><p class="aside">against the period before</p>',
    );
  });

  test("R244: every figure in a row of a table is set the same way, a row's figure at 14/600", async () => {
    const body = await served();
    const rows = [...body.matchAll(/<li class="hl-row hl-wrow">([\s\S]*?)<\/li>/g)].map(
      (m) => m[1] ?? "",
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const figures = [
        ...row.matchAll(
          /<span class="hl-num"><span class="visually-hidden">[A-Za-z ]+: <\/span><span class="num">[\d,]+<\/span><\/span>/g,
        ),
      ];
      expect(figures).toHaveLength(4);
    }
  });

  test("R155: the Path head is cut like the paths under it, so wide figures never push it out of its column", () => {
    expect(CSS).toContain(
      ".hl-cap > span:first-child { overflow: hidden; text-overflow: ellipsis; }",
    );
  });

  test("R245: a column head is one line that sizes its column: words from 700 px, one short word below", async () => {
    const body = await served();
    const head =
      /<li class="hl-row hl-wrow hl-cap col-head" aria-hidden="true">[\s\S]*?<\/li>/.exec(
        body,
      )?.[0] ?? "";
    for (const [long, short] of [
      ["Successful", "OK"],
      ["Redirected", "Moved"],
      ["Failed", "Failed"],
      ["Server errors", "Errors"],
    ]) {
      expect(head).toContain(
        `<span class="hl-long">${long}</span><span class="hl-short" aria-hidden="true">${short}</span>`,
      );
    }
  });
});
