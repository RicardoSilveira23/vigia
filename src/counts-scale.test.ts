import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Preview, PreviewScaleError, previewScale, startPreview } from "./preview";
import { PREVIEW_SITES } from "./preview-seed";
import { CSS } from "./reporting/assets";
import { formatNumber, formatValue } from "./reporting/series";

const SCALE = 1000;
const root = mkdtempSync(join(tmpdir(), "vigia-counts-scale-test-"));
let preview: Preview;
const pages = new Map<string, string>();

/** Every page kind the dashboard serves, for each site (the perf run's list, one range each). */
function paths(): string[] {
  const list = ["", "?range=90d", "status", "health"];
  for (const site of PREVIEW_SITES) {
    const base = `site/${site}`;
    list.push(base, `${base}?range=90d`, `${base}?range=7d&grain=hour`);
    for (const measure of ["views", "speed", "notfound"]) list.push(`${base}?measure=${measure}`);
    for (const tab of ["pages", "health"]) list.push(`${base}?tab=${tab}`);
    list.push(`${base}?page=${encodeURIComponent("/page/0")}`);
  }
  return list;
}

beforeAll(async () => {
  preview = await startPreview({ port: 0, scale: SCALE, root });
  for (const path of paths()) {
    const response = await fetch(`${preview.url}${path}`);
    expect(response.status).toBe(200);
    pages.set(path, await response.text());
  }
}, 120_000);

afterAll(async () => {
  await preview.stop();
  rmSync(root, { recursive: true, force: true });
});

/** What a reader sees, plus the texts the script shows: tags, scripts and styles are left out. */
function visibleText(html: string): string {
  const attributes = [...html.matchAll(/\b(?:data-text|aria-label|title)="([^"]*)"/g)].map(
    (m) => m[1] ?? "",
  );
  const body = html.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, " ").replace(/<[^>]*>/g, " ");
  return `${body} ${attributes.join(" ")}`;
}

/** Whole numbers of four digits or more written without separators; a year or a date is not one. */
function bare(text: string): string[] {
  return [...text.matchAll(/(?<![\d,.:\-/#~\w])(\d{4,})(?![\d,.:\-/\w])/g)]
    .map((m) => m[1] ?? "")
    .filter((n) => !/^(19|20)\d\d$/.test(n));
}

describe("counts in full", () => {
  test("R170: a count is written in full with a thousands separator, never in a short form", () => {
    expect(formatNumber(1234567)).toBe("1,234,567");
    expect(formatNumber(9999999)).toBe("9,999,999");
    expect(formatNumber(999)).toBe("999");
    expect(formatNumber(1000)).toBe("1,000");
    expect(formatValue(1234567, true)).toStartWith("~1,234,567 ");
    expect(formatValue(1234567, false, true)).toStartWith("1,234,567 ");
  });

  test("R170: every page of a seed at x1000 writes its counts with separators", () => {
    const bad: string[] = [];
    let separated = 0;
    for (const [path, html] of pages) {
      const text = visibleText(html);
      for (const n of bare(text)) bad.push(`${path}: ${n}`);
      separated += (text.match(/\b\d{1,3}(?:,\d{3}){2,}\b/g) ?? []).length;
      const short = text.match(/\d(?:\.\d)?[KMB]\b/);
      if (short) bad.push(`${path}: ${short[0]}`);
    }
    expect(bad).toEqual([]);
    // The seed really reached millions, so the check above looked at figures that need it.
    expect(separated).toBeGreaterThan(50);
  });
});

describe("counts up to 9,999,999 keep their layout", () => {
  const blocks = [...CSS.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
    (m) => ({
      selectors: (m[1] ?? "").split(",").map((s) => s.trim()),
      body: m[2] ?? "",
    }),
  );
  const declared = (selector: string, property: string): string[] =>
    blocks
      .filter((b) => b.selectors.includes(selector))
      .flatMap((b) => [
        ...b.body.matchAll(new RegExp(String.raw`(?:^|[;\s])${property}:\s*([^;]+)`, "g")),
      ])
      .map((m) => (m[1] ?? "").trim());

  test("R171: the seed at x1000 has figures in the millions", () => {
    const sizes = new Set<number>();
    for (const html of pages.values()) {
      for (const m of visibleText(html).matchAll(/\b\d{1,3}(?:,\d{3})+\b/g)) {
        sizes.add(Number(m[0].replaceAll(",", "")));
      }
    }
    const largest = Math.max(...sizes);
    expect(largest).toBeGreaterThanOrEqual(1_000_000);
  });

  test("R171: every figure class on every page is written on one line", () => {
    const FIGURES = [
      "c-visits",
      "c-views",
      "c-change",
      "c-share",
      "t-figure",
      "m-value",
      "hl-num",
      "num",
      "big",
    ];
    const nowrap = new Set(
      blocks.filter((b) => /white-space:\s*nowrap/.test(b.body)).flatMap((b) => b.selectors),
    );
    for (const name of FIGURES) expect(nowrap.has(`.${name}`)).toBe(true);
    const used = new Set<string>();
    for (const html of pages.values()) {
      for (const m of html.matchAll(/class="([^"]*)"/g)) {
        for (const c of (m[1] ?? "").split(/\s+/)) if (FIGURES.includes(c)) used.add(c);
      }
    }
    // The pages do use the classes the rule covers: a rename that drops one shows here.
    for (const name of ["c-visits", "c-views", "c-share", "t-figure", "m-value", "hl-num", "num"]) {
      expect(used.has(name)).toBe(true);
    }
  });

  test("R171: the rows of a list share the list's tracks: the container holds the template, the rows are subgrids", () => {
    const CONTAINERS = [
      ".sites",
      ".movers",
      ".card:has(> .top-row)",
      ".card:has(> .share-row)",
      ".card.pages",
      ".hl-rows",
      ".hl-rows:has(> .hl-wrow)",
    ];
    // The trend (96 by 20 px) and the rank (one or two digits) are fixed; every figure is content-sized.
    const FIXED = new Set(["28px", "80px", "96px", "120px"]);
    for (const container of CONTAINERS) {
      const templates = declared(container, "grid-template-columns");
      expect(templates.length).toBeGreaterThan(0);
      for (const template of templates) {
        const tracks =
          template
            .replace(/repeat\(4, (minmax\([^)]*\))\)/, "$1 $1 $1 $1")
            .match(/minmax\([^)]*\)|\S+/g) ?? [];
        const name = tracks[0] === "28px" ? 1 : 0;
        expect(tracks[name]).toBe("minmax(0, 1fr)");
        for (const track of tracks.slice(name + 1)) {
          if (FIXED.has(track)) continue;
          expect(track).toMatch(/^(auto|minmax\(\d+px, auto\))$/);
        }
      }
    }
    // Every level between the container and a figure is a subgrid on the container's lines.
    const ROWS = [
      ".site-row",
      ".mover-row",
      ".top-row",
      ".share-row",
      ".page-row",
      ".hl-row",
      ".sites > li",
      ".movers > li",
      ".page-rows",
      ".page-rows > li",
    ];
    for (const row of ROWS) {
      expect(declared(row, "grid-template-columns")).toContain("subgrid");
      expect(declared(row, "grid-column")).toContain("1 / -1");
    }
    // A header never wraps.
    for (const head of [".hl-cap > span", ".page-cap > span"]) {
      expect(declared(head, "white-space")).toContain("nowrap");
    }
  });

  test("R171: the header and the rows of the watched paths are in one grid", () => {
    const html = pages.get("site/example.com?tab=health") ?? "";
    const lists = [...html.matchAll(/<ul class="hl-rows">([\s\S]*?)<\/ul>/g)].map(
      (m) => m[1] ?? "",
    );
    const watched = lists.filter((l) => l.includes("hl-wrow hl-cap"));
    expect(watched.length).toBe(1);
    const list = watched[0] ?? "";
    expect(list).not.toContain("<ul");
    expect((list.match(/<li class="hl-row hl-wrow hl-cap col-head"/g) ?? []).length).toBe(1);
    expect((list.match(/<li class="hl-row hl-wrow"/g) ?? []).length).toBeGreaterThan(0);
    // The pages tab: its header and its rows are children of the one card that holds the template.
    const tab = pages.get("site/example.com?tab=pages") ?? "";
    const card = tab.slice(tab.indexOf('<div class="card pages '));
    expect(card.indexOf("page-cap")).toBeGreaterThan(0);
    expect(card.indexOf("page-cap")).toBeLessThan(card.indexOf('<ol class="page-rows">'));
  });

  test("R171: figures are content-sized and the name shrinks", () => {
    for (const property of [
      "min-width: 0",
      "overflow: hidden",
      "text-overflow: ellipsis",
      "white-space: nowrap",
    ]) {
      const [name, value] = property.split(": ");
      for (const cls of [".trunc", ".hl-trunc"]) {
        expect(declared(cls, name ?? "")).toContain(value ?? "");
      }
    }
  });

  test("R171: the ranked tables never break inside a number", () => {
    expect(declared("td", "word-break")).toContain("keep-all");
    expect(declared("td", "overflow-wrap")).toContain("normal");
  });
});

describe("the preview scale setting", () => {
  test("R171: VIGIA_PREVIEW_SCALE is a whole number, 1 when unset, and anything else names the setting", () => {
    expect(previewScale(undefined)).toBe(1);
    expect(previewScale("1")).toBe(1);
    expect(previewScale("100")).toBe(100);
    expect(previewScale("1000")).toBe(1000);
    expect(previewScale("100000")).toBe(100000);
    for (const bad of [
      "",
      "0",
      "-5",
      "2.5",
      "1e3",
      "ten",
      " 7",
      "0x10",
      "100001",
      "99999999999999999999",
    ]) {
      let message = "";
      try {
        previewScale(bad);
      } catch (error) {
        expect(error).toBeInstanceOf(PreviewScaleError);
        message = (error as Error).message;
      }
      expect(message).toContain("VIGIA_PREVIEW_SCALE");
      if (bad.length > 1) expect(message).not.toContain(bad);
    }
  });
});
