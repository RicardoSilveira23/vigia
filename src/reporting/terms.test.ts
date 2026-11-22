import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startPreview } from "../preview";
import { PREVIEW_SITES } from "../preview-seed";
import { ALL_CLEAR, NOT_MEASURED, rateChecks, STATE_WORD, siteStatus } from "./checks";
import { seedBreakdown, seedTraffic } from "./seed";
import { codeLabel, TERMS, type TermKey, withTerm } from "./terms";
import { type Fixture, fixture, request } from "./test-support";

/** R141: the terms no page shows outside brackets and explanations. Abbreviations are case-sensitive. */
const LISTED: readonly { readonly term: string; readonly exact: boolean }[] = [
  { term: "5xx", exact: true },
  { term: "4xx", exact: true },
  { term: "3xx", exact: true },
  { term: "2xx", exact: true },
  { term: "LCP", exact: true },
  { term: "INP", exact: true },
  { term: "CLS", exact: true },
  { term: "edge", exact: false },
  { term: "hit ratio", exact: false },
  { term: "percentile", exact: false },
  { term: "client class", exact: false },
  { term: "dataset", exact: false },
  { term: "due", exact: false },
  { term: "stored row", exact: false },
];

const wholeWord = (term: string, exact: boolean) =>
  new RegExp(`(?<![A-Za-z0-9])${term.replace(/ /g, "\\s+")}(?![A-Za-z0-9])`, exact ? "" : "i");

/** The words of the table that are not the plain names of the page itself. */
const sentences = (text: string) => text.split(/(?<=[.!?])\s+/).filter((s) => s !== "");

describe("the table of terms", () => {
  test("R134: every term has a plain name and an explanation of one sentence of at most 25 words", () => {
    const keys = Object.keys(TERMS) as TermKey[];
    expect(keys.length).toBeGreaterThan(60);
    // Every part of the ticket's scope has an entry.
    for (const key of [
      "visits",
      "pageViews",
      "requests",
      "bytes",
      "viewsCloudflare",
      "viewsBrowser",
      "errors",
      "blocked",
      "speed",
      "cache",
      "collection",
      "good",
      "warn",
      "bad",
      "notMeasured",
      "allClear",
      "estimate",
      "soFar",
      "noData",
      "notYetCollected",
      "notListed",
      "statusOk",
      "statusRedirected",
      "statusClient",
      "statusServer",
      "statusOther",
      "notFound",
      "responsiveness",
      "visualStability",
      "pageLoad",
      "percentile75",
      "cacheShare",
      "cacheHit",
      "clients",
      "clientBrowser",
      "clientCrawler",
      "clientScript",
      "clientUnknown",
      "watched",
      "watchedExact",
      "watchedPrefix",
      "dataCollection",
      "utc",
    ] as const satisfies readonly TermKey[]) {
      expect(keys).toContain(key);
    }
    for (const key of keys) {
      const { name, term, explanation } = TERMS[key] as {
        name: string;
        term?: string;
        explanation: string;
      };
      expect(name.trim()).not.toBe("");
      if (term !== undefined) expect(term.trim()).not.toBe("");
      expect(sentences(explanation)).toHaveLength(1);
      expect(explanation.trim().endsWith(".")).toBe(true);
      const words = explanation.trim().split(/\s+/);
      expect(words.length).toBeGreaterThan(0);
      expect(words.length).toBeLessThanOrEqual(25);
      // No other technical term: none of the listed terms, and no other entry's term.
      for (const { term: listed, exact } of LISTED) {
        if (listed === term) continue;
        expect(wholeWord(listed, exact).test(explanation)).toBe(false);
      }
      for (const other of keys) {
        const t = (TERMS[other] as { term?: string }).term;
        if (other === key || t === undefined || t === term || t.includes("_")) continue;
        expect(wholeWord(t, true).test(explanation)).toBe(false);
      }
    }
  });
});

describe("states", () => {
  const rate = (figures: Parameters<typeof rateChecks>[0]) => rateChecks(figures);

  test("R94: states read Good, Warning, Bad or Not measured on every page", async () => {
    // The words of the table.
    expect(STATE_WORD).toEqual({ good: "Good", warn: "Warning", bad: "Bad" });
    expect(NOT_MEASURED).toBe("Not measured");
    // Every check of the three ratings, speed included, carries one of the four words.
    const none = rate({
      status: null,
      blocked: null,
      speed: null,
      cache: null,
      collection: { missing: 0, first: null },
    });
    const bad = rate({
      status: { days: [{ day: "2024-01-01", requests: 10_000, serverErrors: 500 }] },
      blocked: { requests: 1000, blocked: 100 },
      speed: { median: 4.5 },
      cache: { requests: 1000, cached: 100 },
      collection: { missing: 3, first: "2024-01-01 00:00" },
    });
    const good = rate({
      status: { days: [{ day: "2024-01-01", requests: 10_000, serverErrors: 0 }] },
      blocked: { requests: 1000, blocked: 0 },
      speed: { median: 1 },
      cache: { requests: 1000, cached: 900 },
      collection: { missing: 0, first: null },
    });
    const words = new Set(["Good", "Warning", "Bad", "Not measured"]);
    for (const check of [...none, ...bad, ...good]) expect(words.has(check.word)).toBe(true);
    expect(bad.find((c) => c.id === "speed")?.word).toBe("Bad");
    expect(bad.find((c) => c.id === "errors")?.word).toBe("Bad");

    // The served pages: no other word for a state, and the cards, rows and lines use the four.
    const preview = await servePreview();
    try {
      for (const body of preview.pages) {
        expect(body).not.toMatch(/Needs work|Poor\b|All normal|Needs attention|Critical/);
      }
      const checks = preview.pages.flatMap((p) =>
        [...p.matchAll(/<p class="check-state">([\s\S]*?)<\/p>/g)].map((m) => textOf(m[1] ?? "")),
      );
      expect(checks.length).toBeGreaterThan(0);
      for (const word of checks) expect(words.has(word)).toBe(true);
      const lines = preview.pages.flatMap((p) =>
        [...p.matchAll(/<p class="status-line">([\s\S]*?)<\/p>/g)].map((m) => textOf(m[1] ?? "")),
      );
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) expect(/^(Good|Warning|Bad|Not measured)\b/.test(line)).toBe(true);
    } finally {
      await preview.stop();
    }
  }, 120_000);
});

describe("an all-clear site", () => {
  let fx: Fixture;
  beforeEach(() => {
    fx = fixture();
  });
  afterEach(() => fx.close());

  test("R95: a site with nothing to check reads All clear on its row and its status line", async () => {
    const site = "clean.example.com";
    seedTraffic(fx.store, {
      sites: [site],
      from: new Date("2023-12-01T00:00:00Z"),
      to: fx.clock.now(),
    });
    const handler = fx.handler({ sites: [site] });
    // Unit: with no check at all there is nothing to rate, so the status is "Not measured".
    expect(siteStatus([]).text).toBe(NOT_MEASURED);
    const page = await handler(request(`/site/${site}`)).text();
    const line = /<p class="status-line">[\s\S]*?<\/p>/.exec(page)?.[0] ?? "";
    // Cache and collection are rated; the other three have nothing stored.
    expect(textOf(line)).toBe(`Good, ${ALL_CLEAR}: 2 checks rated, 3 not measured`);
    expect(line).not.toContain("<a ");
    const overview = await handler(request("/")).text();
    const row = /<a class="site-row"[\s\S]*?<\/a>/.exec(overview)?.[0] ?? "";
    expect(textOf(row)).toContain(ALL_CLEAR);
    expect(textOf(row)).not.toContain("to check");
  });
});

describe("codes", () => {
  let fx: Fixture;
  beforeEach(() => {
    fx = fixture();
  });
  afterEach(() => fx.close());

  test("R139: a reported code shows as a word with the code in brackets, an unknown code as itself", async () => {
    expect(codeLabel("status-class", "2xx")).toBe("OK (2xx)");
    expect(codeLabel("status-class", "3xx")).toBe("Redirected (3xx)");
    expect(codeLabel("status-class", "4xx")).toBe("Not found or refused (4xx)");
    expect(codeLabel("status-class", "5xx")).toBe("Server error (5xx)");
    expect(codeLabel("status-class", "other")).toBe("Other");
    expect(codeLabel("status-class", "9xx")).toBe("9xx");
    expect(codeLabel("cache-status", "hit")).toBe("Served from cache (hit)");
    expect(codeLabel("cache-status", "dynamic")).toBe("Not stored (dynamic)");
    expect(codeLabel("cache-status", "zz-unknown")).toBe("zz-unknown");
    expect(codeLabel("cache-status", "constructor")).toBe("constructor");
    expect(withTerm("notFound")).toBe("Not found (404)");
    expect(withTerm("errors")).toBe("Server errors (status 500 to 599)");
    expect(withTerm("speed")).toBe("Loading speed (LCP)");

    // On a page: a cache status the table knows and one it does not.
    const from = new Date("2023-12-17T00:00:00Z");
    const to = new Date("2024-01-14T00:00:00Z");
    seedBreakdown(fx.store, {
      site: "example.com",
      breakdown: "cache",
      from,
      to,
      values: [
        { value: "hit", perDay: 30 },
        { value: "zz-unknown", perDay: 10 },
      ],
      otherPerDay: 0,
    });
    const body = await fx.handler()(request("/site/example.com?tab=health")).text();
    const table = /<section id="cache-status">[\s\S]*?<\/section>/.exec(body)?.[0] ?? "";
    expect(table).toContain('<th scope="row">Served from cache (hit)</th>');
    expect(table).toContain('<th scope="row">zz-unknown</th>');
  });
});

describe("served pages", () => {
  test("R141: no served page shows a listed term outside brackets and explanations", async () => {
    const preview = await servePreview();
    try {
      expect(preview.pages.length).toBeGreaterThan(40);
      const found: string[] = [];
      for (const [i, body] of preview.pages.entries()) {
        const text = visibleText(body);
        for (const { term, exact } of LISTED) {
          const hit = wholeWord(term, exact).exec(text);
          if (hit !== null) {
            const at = hit.index;
            found.push(
              `${preview.paths[i]}: "${term}" in "${text.slice(Math.max(0, at - 40), at + 40)}"`,
            );
          }
        }
      }
      expect(found).toEqual([]);
    } finally {
      await preview.stop();
    }
  }, 180_000);
});

describe("where a technical term shows", () => {
  test("R135: a technical term in brackets stands only in the heading of its own section", async () => {
    const terms = [
      "edge",
      "404",
      "status 500 to 599",
      "LCP",
      "INP",
      "CLS",
      "bytes",
      "cache",
      "blocked or challenged",
      "client class",
      "user agents",
      "web vitals",
      "watched paths",
      "cache hit ratio",
      "cache status",
      "status classes",
      "75th percentile",
      "exact match",
      "prefix match",
    ];
    const bracketed = new RegExp(`\\((${terms.map((t) => t.replace(/ /g, "\\s+")).join("|")})\\)`);
    const preview = await servePreview();
    try {
      let headings = 0;
      for (const [i, page] of preview.pages.entries()) {
        const heads = [...page.matchAll(/<th scope="col"[^>]*>([\s\S]*?)<\/th>/g)].map((m) => m[1]);
        const captions = [...page.matchAll(/<caption>([\s\S]*?)<\/caption>/g)].map((m) => m[1]);
        const filters = [...page.matchAll(/data-filter="([^"]*)"/g)].map((m) => m[1]);
        for (const raw of [...heads, ...captions, ...filters]) {
          const text = textOf(raw ?? "");
          expect(`${preview.paths[i]}: ${text}`).not.toMatch(bracketed);
        }
        headings += [...page.matchAll(/<h[23]>([^<]*)<\/h[23]>/g)].filter((m) =>
          bracketed.test(decode(m[1] ?? "")),
        ).length;
      }
      // The terms do show where they belong: in the headings of their own sections.
      expect(headings).toBeGreaterThan(0);
    } finally {
      await preview.stop();
    }
  }, 180_000);

  test("R83: the readout names of the status classes and of watched outcomes are whole", async () => {
    const preview = await servePreview();
    try {
      const names = new Set<string>();
      for (const page of preview.pages) {
        for (const id of ["status", "watched"]) {
          const section = new RegExp(`<section id="${id}">[\\s\\S]*?</section>`).exec(page)?.[0];
          for (const m of (section ?? "").matchAll(/data-read="([^"]*)"/g)) {
            names.add(decode(m[1] ?? ""));
          }
        }
      }
      for (const name of names) expect(name).not.toContain("…");
      for (const whole of ["OK", "Redirected", "Not found or refused", "Server error", "Other"]) {
        expect(names.has(whole)).toBe(true);
      }
      expect(names.has("successful")).toBe(true);
      expect(names.has("failed")).toBe(true);
    } finally {
      await preview.stop();
    }
  }, 180_000);
});

// ---------------------------------------------------------------------------------------------

function decode(text: string): string {
  return text
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** The text of a fragment: tags gone, entities decoded, spaces collapsed. */
function textOf(markup: string): string {
  return decode(markup.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

const START_TAG =
  /<([a-zA-Z0-9]+)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/?>/g;
const ATTRIBUTE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?/g;

/** Whether the attributes of a start tag include `name`, as an attribute name and nowhere else. */
function hasAttribute(attributes: string, name: string): boolean {
  for (const m of attributes.matchAll(ATTRIBUTE)) if (m[1] === name) return true;
  return false;
}

/** Removes every element whose start tag has the attribute `name`, with its content. */
function removeElementsWith(page: string, name: string): string {
  const voids = new Set(["br", "hr", "img", "input", "link", "meta"]);
  let out = "";
  let at = 0;
  for (const m of page.matchAll(START_TAG)) {
    const kind = (m[1] ?? "").toLowerCase();
    if (m.index < at || voids.has(kind) || !hasAttribute(m[2] ?? "", name)) continue;
    // Walk on to the matching end tag, counting elements of the same name.
    const walk = new RegExp(`<(/?)${kind}\\b[^>]*>`, "gi");
    walk.lastIndex = m.index + m[0].length;
    let depth = 1;
    let end = -1;
    for (let w = walk.exec(page); w !== null; w = walk.exec(page)) {
      depth += w[1] === "/" ? -1 : 1;
      if (depth === 0) {
        end = w.index + w[0].length;
        break;
      }
    }
    // An unclosed explanation would hide the rest of the page from the check: fail instead.
    if (end < 0) throw new Error(`unclosed <${kind}> with ${name}`);
    out += page.slice(at, m.index);
    at = end;
  }
  return out + page.slice(at);
}

/** Strips balanced bracket pairs from one text node; an unbalanced bracket stays. */
function withoutBrackets(node: string): string {
  let text = node;
  for (let before = ""; before !== text; ) {
    before = text;
    text = text.replace(/\([^()]*\)/g, " ");
  }
  return text;
}

/**
 * The text of a page as a reader sees it: no scripts or styles, no explanation elements (those
 * with a `data-explanation` attribute), the text of drawings kept, and the bracketed text of each
 * text node removed.
 */
function visibleText(page: string): string {
  const kept = removeElementsWith(
    page.replace(/<(script|style)[\s\S]*?<\/\1>/g, " "),
    "data-explanation",
  );
  return kept
    .split(/<[^>]*>/)
    .map((node) => withoutBrackets(decode(node)))
    .join(" ")
    .replace(/\s+/g, " ");
}

describe("the test's own stripping", () => {
  test("R141: only an element with a data-explanation attribute is removed, and only balanced brackets", () => {
    const page =
      '<p data-explanation>LCP <span>x</span> LCP</p><p>keep</p><p title="data-explanation">kept LCP</p>' +
      "<p data-explanation-foo>foo LCP</p><p>edge (LCP) INP (open</p>";
    const text = visibleText(page);
    expect(text).toContain("keep");
    expect(text).toContain("kept LCP");
    expect(text).toContain("foo LCP");
    expect(text).not.toContain("x");
    expect(text).toContain("INP (open");
    expect(text).not.toMatch(/edge\s+LCP/);
  });
});

interface Served {
  readonly pages: readonly string[];
  readonly paths: readonly string[];
  stop(): Promise<void>;
}

/** Starts the preview and reads the overview, the status page and every tab of every seeded site. */
async function servePreview(): Promise<Served> {
  const root = mkdtempSync(join(tmpdir(), "vigia-terms-test-"));
  const preview = await startPreview({ port: 0, root });
  const stop = async () => {
    await preview.stop();
    rmSync(root, { recursive: true, force: true });
  };
  try {
    const paths: string[] = ["/status"];
    const ranges = ["", "&range=24h", "&range=7d", "&range=90d", "&range=all"];
    for (const range of ranges) paths.push(`/?${range.slice(1)}`);
    for (const site of PREVIEW_SITES) {
      for (const tab of ["traffic", "pages", "visitors", "health"]) {
        for (const range of ranges) paths.push(`/site/${site}?tab=${tab}${range}`);
      }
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
    // One path view of each site: the first path its Pages list links to.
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
