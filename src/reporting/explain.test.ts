import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startPreview } from "../preview";
import { PREVIEW_SITES } from "../preview-seed";
import {
  renderChart,
  renderChartCard,
  renderSeriesChart,
  renderSeriesTable,
  renderTable,
} from "./chart";
import { html } from "./escape";
import { marksIn, renderExplain, roundBase } from "./explain";
import type { Point } from "./series";
import { TERMS, type TermKey, withTerm } from "./terms";

const point = (key: string, over: Partial<Point> = {}): Point => ({
  key,
  label: key,
  value: 10,
  estimate: false,
  partial: false,
  pending: false,
  ...over,
});

/** A chart card: its figures, then its disclosure. */
const CARD =
  /<div class="chart-card">[\s\S]*?<\/details>\n(?:<details class="explain">[\s\S]*?<\/details>\n)?<\/div>\n?/g;

const MARK_NAMES = ["estimate", "partial", "no data", "not yet collected", "not listed"] as const;

/** The explanation of a card: its heads (term names) and its text, or null when it has none. */
function explainOf(markup: string): { heads: string[]; texts: string[]; open: boolean } | null {
  const found = /<details class="explain"([^>]*)>([\s\S]*?)<\/details>/.exec(markup);
  if (found === null) return null;
  const body = found[2] ?? "";
  expect(body).toMatch(/^\n<summary>What is this\?<\/summary>\n<dl data-explanation>\n/);
  return {
    heads: [...body.matchAll(/<dt>([\s\S]*?)<\/dt>/g)].map((m) => decode(m[1] ?? "")),
    texts: [...body.matchAll(/<dd>([\s\S]*?)<\/dd>/g)].map((m) => decode(m[1] ?? "")),
    open: /\bopen\b/.test(found[1] ?? ""),
  };
}

function decode(text: string): string {
  return text
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** Whether a section holds a list or a table of its own (a chart card's figures left out). */
const isList = (markup: string) => /<table>|<ul class="(sites|looks|changes)">/.test(markup);

/** The heads of every disclosure in a piece of markup. */
const allHeads = (markup: string) =>
  [...markup.matchAll(/<details class="explain"[\s\S]*?<\/details>/g)].flatMap(
    (m) => explainOf(m[0])?.heads ?? [],
  );

/** The text of a fragment: tags gone, entities decoded, spaces collapsed. */
function textOf(markup: string): string {
  return decode(markup.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/** The column heads and legend entries a block shows outside its disclosures. */
function shownLabels(block: string): string[] {
  const outside = block.replace(/<details class="explain"[\s\S]*?<\/details>/g, "");
  const heads = [...outside.matchAll(/<th scope="col"[^>]*>([\s\S]*?)<\/th>/g)].map((m) =>
    textOf(m[1] ?? ""),
  );
  const legend = [...outside.matchAll(/<ul class="legend">([\s\S]*?)<\/ul>/g)].flatMap((m) =>
    [...(m[1] ?? "").matchAll(/<li>([\s\S]*?)<\/li>/g)].map((x) => textOf(x[1] ?? "")),
  );
  return [...heads, ...legend];
}

/** The entries of the table of terms a shown label stands for: by its name, or by "(UTC)". */
function termsFor(label: string): TermKey[] {
  const lower = label.toLowerCase();
  const keys = (Object.keys(TERMS) as TermKey[]).filter((key) => {
    const name = TERMS[key].name.toLowerCase();
    return lower === name || lower === withTerm(key).toLowerCase() || lower.startsWith(`${name},`);
  });
  if (/\(UTC\)$/.test(label)) keys.push("utc");
  return keys;
}

/** Every label a block shows that the table of terms names must have one of its terms listed. */
function expectLabelsExplained(where: string, block: string): number {
  const listed = new Set(allHeads(block));
  let checked = 0;
  for (const label of shownLabels(block)) {
    const keys = termsFor(label);
    if (keys.length === 0) continue;
    checked++;
    expect(`${where} ${label}: ${keys.some((k) => listed.has(withTerm(k)))}`).toBe(
      `${where} ${label}: true`,
    );
  }
  return checked;
}

/** The marks a piece of markup shows, read independently of the code under test. */
function shownMarks(markup: string): string[] {
  const text = markup
    .replace(/<details class="explain"[\s\S]*?<\/details>/g, " ")
    .replace(/<svg\b[\s\S]*?<\/svg>/g, " ")
    .replace(/<th\b[\s\S]*?<\/th>/g, " ")
    .replace(/<caption>[\s\S]*?<\/caption>/g, " ")
    .replace(/<ul class="legend">[\s\S]*?<\/ul>/g, " ")
    .replace(/<p class="chart-readout"[\s\S]*?<\/p>/g, " ")
    .replace(/<span class="c-(name|path|site)">[\s\S]*?<\/span>/g, " ")
    .replace(/<[^>]*>/g, " ");
  return MARK_NAMES.filter((name) =>
    name === "estimate"
      ? /\(estimate/.test(text)
      : name === "partial"
        ? /partial\)/.test(text)
        : new RegExp(`(?<![A-Za-z])${name}(?![A-Za-z])`).test(text),
  );
}

interface Served {
  readonly pages: readonly string[];
  readonly paths: readonly string[];
  stop(): Promise<void>;
}

async function servePreview(): Promise<Served> {
  const root = mkdtempSync(join(tmpdir(), "vigia-explain-test-"));
  const preview = await startPreview({ port: 0, root });
  const stop = async () => {
    await preview.stop();
    rmSync(root, { recursive: true, force: true });
  };
  try {
    const paths: string[] = [];
    for (const range of ["", "&range=7d", "&range=90d", "&range=all"]) {
      paths.push(`/?${range.slice(1)}`);
      for (const site of PREVIEW_SITES) {
        for (const tab of ["traffic", "pages", "visitors", "health"]) {
          paths.push(`/site/${site}?tab=${tab}${range}`);
        }
      }
    }
    for (const site of PREVIEW_SITES) {
      for (const measure of ["views", "requests", "bytes"]) {
        paths.push(`/site/${site}?measure=${measure}`);
      }
    }
    const pages: string[] = [];
    for (const path of paths) {
      const response = await fetch(`${preview.url}${path.slice(1)}`);
      expect(response.status).toBe(200);
      pages.push(await response.text());
    }
    for (const site of PREVIEW_SITES) {
      const list = pages[paths.indexOf(`/site/${site}?tab=pages`)] ?? "";
      const link = /href="(\/site\/[^"]*[?&]page=[^"]*)"/.exec(list)?.[1];
      if (link === undefined) continue;
      const path = decode(link);
      const response = await fetch(`${preview.url}${path.slice(1)}`);
      expect(response.status).toBe(200);
      paths.push(path);
      pages.push(await response.text());
    }
    return { pages, paths, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

const EXPLANATIONS = new Map<string, string>(
  (Object.keys(TERMS) as TermKey[]).map((key) => [withTerm(key), TERMS[key].explanation]),
);

describe("the explanation of a card", () => {
  test("R136: each card offers the explanations of the terms it shows behind a disclosure", async () => {
    const preview = await servePreview();
    try {
      let tileGroups = 0;
      let checks = 0;
      let charts = 0;
      let lists = 0;
      let labels = 0;
      const seen = new Set<string>();
      for (const [i, page] of preview.pages.entries()) {
        const where = preview.paths[i] ?? "";
        // A group of tiles: the disclosure follows its list.
        for (const group of page.matchAll(/<ul class="tiles">[\s\S]*?<\/ul>\n([^\n]*)/g)) {
          tileGroups++;
          expect(`${where} ${group[1]}`).toContain('<details class="explain">');
        }
        // A check card.
        for (const card of page.matchAll(/<li class="check"[\s\S]*?<\/li>/g)) {
          checks++;
          labels += expectLabelsExplained(where, card[0]);
          expect(`${where} ${explainOf(card[0]) === null}`).toBe(`${where} false`);
        }
        // A chart card: its figures, then its disclosure.
        const cards =
          page.match(
            /<div class="chart-card">[\s\S]*?<\/details>\n(?:<details class="explain">[\s\S]*?<\/details>\n)?<\/div>/g,
          ) ?? [];
        expect(cards.length).toBe((page.match(/<div class="chart-card">/g) ?? []).length);
        for (const card of cards) {
          charts++;
          labels += expectLabelsExplained(where, card);
          expect(`${where} ${explainOf(card) === null}`).toBe(`${where} false`);
        }
        // A list outside a chart card: a section with a table, its disclosure above the list.
        for (const section of page.matchAll(/<section id="[^"]*">[\s\S]*?<\/section>/g)) {
          const outside = section[0].replace(CARD, "");
          if (!isList(outside)) continue;
          lists++;
          labels += expectLabelsExplained(where, outside);
          const at = outside.search(/<table>|<ul class="(sites|looks|changes)">/);
          expect(`${where} ${outside.indexOf('<details class="explain">') < at}`).toBe(
            `${where} true`,
          );
          expect(`${where} ${explainOf(outside) === null}`).toBe(`${where} false`);
        }
        // Every disclosure is closed as served and holds the table's own words, each term once.
        for (const block of page.matchAll(/<details class="explain"[\s\S]*?<\/details>/g)) {
          const explain = explainOf(block[0]);
          if (explain === null) throw new Error("unreachable");
          expect(explain.open).toBe(false);
          expect(new Set(explain.heads).size).toBe(explain.heads.length);
          for (const [k, head] of explain.heads.entries()) {
            expect(EXPLANATIONS.get(head)).toBe(explain.texts[k]);
            seen.add(head);
          }
        }
        // The grey expert lines under the headings are gone.
        expect(page).not.toContain("Requests by how your site answered");
        expect(page).not.toContain("Cached requests over all requests");
        expect(page).not.toContain("What visitors' browsers measured");
      }
      expect(tileGroups).toBeGreaterThan(0);
      expect(checks).toBeGreaterThan(0);
      expect(charts).toBeGreaterThan(0);
      expect(lists).toBeGreaterThan(0);
      expect(labels).toBeGreaterThan(50);
      expect(seen.has(withTerm("visits"))).toBe(true);
      expect(seen.has(withTerm("speed"))).toBe(true);
    } finally {
      await preview.stop();
    }
  }, 180_000);

  test("R136: a term shown twice on a card is explained once, and a card with no term has no disclosure", () => {
    const explain = String(renderExplain(["visits", "visits", "pageViews"]));
    expect(explain.match(/<dt>/g)?.length).toBe(2);
    expect(explain).toContain(TERMS.visits.explanation);
    expect(explain).toContain('<details class="explain">\n<summary>What is this?</summary>');
    expect(explain).not.toMatch(/<details[^>]* open/);
    expect(renderExplain([])).toBeNull();
    // A caveat alone is enough for a disclosure, and it is marked as explanation text.
    expect(String(renderExplain([], { notes: ["A caveat."] }))).toContain(
      "<p data-explanation>A caveat.</p>",
    );
  });
});

describe("the count of a share", () => {
  test("R137: a check's share also reads as a count in a round base", async () => {
    expect(roundBase(0)).toBe("none");
    expect(roundBase(85)).toBe("about 85 in every 100 requests");
    expect(roundBase(84.1)).toBe("about 84 in every 100 requests");
    expect(roundBase(100)).toBe("about 100 in every 100 requests");
    expect(roundBase(1.3)).toBe("about 13 in every 1,000 requests");
    expect(roundBase(0.2)).toBe("about 20 in every 10,000 requests");
    expect(roundBase(0.05)).toBe("about 5 in every 10,000 requests");
    expect(roundBase(0.0004)).toBe("fewer than 1 in every 10,000 requests");
    const preview = await servePreview();
    try {
      let counted = 0;
      for (const [i, page] of preview.pages.entries()) {
        for (const card of page.matchAll(/<li class="check"[\s\S]*?<\/li>/g)) {
          const figure = /<p class="check-figure">([^<]*)<\/p>/.exec(card[0])?.[1] ?? "";
          const share = Number.parseFloat(figure);
          const line = /<p class="check-counts">([^<]*)<\/p>/.exec(card[0])?.[1];
          const id = /id="check-([a-z]+)"/.exec(card[0])?.[1];
          if (id === "speed" || id === "collection") {
            expect(`${preview.paths[i]} ${id} ${line}`).toBe(`${preview.paths[i]} ${id} undefined`);
            continue;
          }
          if (line === undefined) continue;
          counted++;
          expect(Number.isNaN(share)).toBe(false);
          if (line === "none") {
            expect(share).toBe(0);
            continue;
          }
          const m = /^about ([\d,]+) in every (100|1,000|10,000) requests$/.exec(line);
          if (m === null) {
            expect(line).toBe("fewer than 1 in every 10,000 requests");
            continue;
          }
          const base = Number((m[2] ?? "").replace(",", ""));
          const count = Number((m[1] ?? "").replace(",", ""));
          // The count agrees with the figure beside it, to the rounding of both.
          expect(Math.abs((count / base) * 100 - share)).toBeLessThanOrEqual(50 / base + 0.05);
          // The base is the smallest in which the rounded count is at least 10.
          if (base > 100) expect((share / 100) * (base / 10)).toBeLessThan(10.5);
        }
      }
      expect(counted).toBeGreaterThan(0);
    } finally {
      await preview.stop();
    }
  }, 180_000);
});

describe("the marks of a card", () => {
  const card = (points: readonly Point[]) =>
    String(
      renderChartCard({
        readout: "Peak",
        chart: renderChart({ title: "t", description: "d", points }),
        table: renderTable({ caption: "c", period: "Day", measure: "Visits", points }),
        explain: { terms: ["visits"] },
      }),
    );

  test("R138: a card explains each mark it shows and no other", async () => {
    // A plain chart explains no mark; each mark is explained when, and only when, it is shown.
    const plain = explainOf(card([point("2024-01-01"), point("2024-01-02")]));
    expect(plain?.heads).toEqual([withTerm("visits")]);
    const cases: readonly [string, Partial<Point>, TermKey[]][] = [
      ["estimate", { estimate: true }, ["estimate"]],
      ["partial", { partial: true }, ["partial"]],
      ["no data", { value: null }, ["noData"]],
      ["not yet collected", { value: null, pending: true }, ["notYetCollected"]],
      ["not listed", { value: null, unlisted: true }, ["notListed"]],
    ];
    for (const [name, over, keys] of cases) {
      const html = card([point("2024-01-01"), point("2024-01-02", over)]);
      expect(marksIn(html)).toEqual(keys);
      expect(explainOf(html)?.heads).toEqual([withTerm("visits"), ...keys.map(withTerm)]);
      expect(shownMarks(html)).toEqual([name]);
    }
    // A stored label that spells a mark adds none: rule names, paths, heads and captions.
    const rule = "Block bots (partial) no data (estimate)";
    const series = [{ name: rule, cls: "s0", points: [point("2024-01-01"), point("2024-01-02")] }];
    const stored = String(
      renderChartCard({
        readout: "Peak",
        chart: renderSeriesChart({ title: rule, description: "/a/(estimate)", series }),
        table: renderSeriesTable({ caption: "/a/(estimate)", period: "Day", series }),
        legend: html`<ul class="legend">\n<li>${rule}</li>\n</ul>`,
        explain: { terms: ["blocked"] },
      }),
    );
    expect(marksIn(stored)).toEqual([]);
    expect(explainOf(stored)?.heads).toEqual([withTerm("blocked")]);
    const changed = `<ul class="changes"><li><span class="c-path">/a/(estimate)</span><span class="c-site">no data (partial)</span><span class="c-views">12</span></li></ul><table><tr><th scope="row">/not listed (partial)</th><td>3</td></tr></table>`;
    expect(marksIn(changed)).toEqual([]);
    expect(marksIn(`${changed}<table><tr><td>~5 (estimate)</td></tr></table>`)).toEqual([
      "estimate",
    ]);
    // A share is clamped to 0 to 100 and a figure that is not a number is no figure.
    expect(roundBase(Number.NaN)).toBeNull();
    expect(roundBase(Number.POSITIVE_INFINITY)).toBeNull();
    expect(roundBase(250)).toBe("about 100 in every 100 requests");
    expect(roundBase(-3)).toBe("none");

    // Every mark at once.
    const all = card([
      point("2024-01-01", { estimate: true, partial: true }),
      point("2024-01-02", { value: null }),
      point("2024-01-03", { value: null, pending: true }),
      point("2024-01-04", { value: null, unlisted: true }),
    ]);
    expect(explainOf(all)?.heads.length).toBe(1 + 5);

    // On the served pages, a card or list explains exactly the marks it shows.
    const preview = await servePreview();
    try {
      let withMarks = 0;
      for (const [i, page] of preview.pages.entries()) {
        const blocks = [
          ...(page.match(
            /<div class="chart-card">[\s\S]*?<\/details>\n<details class="explain">[\s\S]*?<\/details>\n<\/div>/g,
          ) ?? []),
          ...[...page.matchAll(/<section id="[^"]*">[\s\S]*?<\/section>/g)]
            .map((s) => s[0].replace(CARD, ""))
            .filter(isList),
        ];
        for (const block of blocks) {
          const explained = allHeads(block).filter((h) =>
            (MARK_NAMES as readonly string[]).includes(h),
          );
          const shown = shownMarks(block);
          expect(`${preview.paths[i]}: ${explained.sort().join(",")}`).toBe(
            `${preview.paths[i]}: ${shown.sort().join(",")}`,
          );
          if (shown.length > 0) withMarks++;
        }
      }
      expect(withMarks).toBeGreaterThan(0);
    } finally {
      await preview.stop();
    }
  }, 180_000);
});
