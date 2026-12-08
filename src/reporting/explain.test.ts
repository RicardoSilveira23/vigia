import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startPreview } from "../preview";
import { PREVIEW_SITES } from "../preview-seed";
import { type RangeFigures, rateChecks } from "./checks";
import { roundBase } from "./explain";
import { healthCards } from "./health";
import type { ResolvedRange } from "./range";
import type { ReportingStore } from "./read-store";

function decode(text: string): string {
  return text
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

interface Served {
  readonly pages: readonly string[];
  readonly paths: readonly string[];
  readonly url: string;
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
    paths.push("/status");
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
    return { pages, paths, url: preview.url, stop };
  } catch (error) {
    await stop();
    await stop();
    throw error;
  }
}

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
    let counted = 0;
    // A Good check is a row of the list with no count in words; the cards of checks that are not
    // Good carry it, so the figures are read from the cards of the preview and of shares over the limits.
    const verify = (id: string, figure: string, note: string) => {
      const share = Number.parseFloat(figure);
      if (!["notFound", "errors", "cache", "blocked"].includes(id)) return;
      if (Number.isNaN(share)) return;
      counted++;
      if (/^None/.test(note)) {
        expect(share).toBe(0);
        return;
      }
      const m = /about ([\d,]+) in every (100|1,000|10,000) requests/i.exec(note);
      if (m === null) {
        expect(note).toMatch(/^(Cloudflare answers )?[Ff]ewer than 1 in every 10,000 requests/);
        return;
      }
      const base = Number((m[2] ?? "").replace(",", ""));
      const count = Number((m[1] ?? "").replace(",", ""));
      // The count agrees with the figure beside it, to the rounding of both. The figure may
      // sit a whole step from the share, not half: `displayed` rounds toward the card's own
      // state when the nearest rounding would cross a threshold.
      const step = figure.includes(".")
        ? 10 ** -(figure.split(".")[1]?.replace("%", "").length ?? 0)
        : 1;
      expect(Math.abs((count / base) * 100 - share)).toBeLessThanOrEqual(50 / base + step);
      // The base is the smallest in which the rounded count is at least 10.
      if (base > 100) expect((share / 100) * (base / 10)).toBeLessThan(10.5);
    };
    const preview = await servePreview();
    try {
      for (const page of preview.pages) {
        for (const card of page.matchAll(
          /<div id="check-(\w+)" class="card hl-check[\s\S]*?<\/div>/g,
        )) {
          verify(
            card[1] ?? "",
            /<span class="hl-value">([^<]*)<\/span>/.exec(card[0])?.[1] ?? "",
            /<span class="hl-muted check-note">([^<]*)<\/span>/.exec(card[0])?.[1] ?? "",
          );
        }
      }
      const per = 1_000_000;
      const share = (pct: number) => (pct / 100) * per;
      for (const pct of [0.45, 1.3, 2.4, 6.2]) {
        const figures: RangeFigures = {
          status: { days: [{ day: "2000-01-01", requests: per, serverErrors: share(pct) }] },
          notFound: { requests: per, notFoundCount: share(pct) },
          blocked: { requests: per, blocked: share(pct) },
          cache: { requests: per, cached: share(pct * 7) },
          speed: null,
          collection: { missing: 0, first: null },
        };
        const range = {
          start: new Date("2024-01-01T00:00:00Z"),
          end: new Date("2024-01-31T00:00:00Z"),
          resolution: "day",
          previous: null,
        } as ResolvedRange;
        for (const c of healthCards(
          {} as ReportingStore,
          "example.com",
          range,
          new Date(),
          figures,
          rateChecks(figures),
        )) {
          if (c.rating !== "good") verify(c.id, c.value, c.note);
        }
      }
      expect(counted).toBeGreaterThan(0);
    } finally {
      await preview.stop();
    }
  }, 180_000);
});

describe("no explanation blocks", () => {
  test('I6: no page holds a "What is this?" block or a custom-dates control', async () => {
    const preview = await servePreview();
    try {
      expect(preview.pages.length).toBeGreaterThan(40);
      for (const [i, page] of preview.pages.entries()) {
        const where = preview.paths[i] ?? "";
        expect([where, page.includes("What is this?")]).toEqual([where, false]);
        expect([where, page.includes("data-explanation")]).toEqual([where, false]);
        expect([where, /class="explain"/.test(page)]).toEqual([where, false]);
        expect([where, /Custom dates|name="from"|type="date"/.test(page)]).toEqual([where, false]);
      }
      // The overview, a site tab, a path view and the status page are among them.
      expect(preview.paths.some((path) => path.startsWith("/?"))).toBe(true);
      expect(preview.paths).toContain("/status");
      expect(preview.paths.some((path) => path.includes("tab=health"))).toBe(true);
      expect(preview.paths.some((path) => path.includes("page="))).toBe(true);
    } finally {
      await preview.stop();
    }
  }, 180_000);

  test("I6: addresses with custom dates keep answering", async () => {
    const preview = await servePreview();
    try {
      for (const path of [
        "/?range=custom&from=2024-01-01&to=2024-01-31",
        `/site/${PREVIEW_SITES[0]}?range=custom&from=2024-01-01&to=2024-01-31`,
      ]) {
        const response = await fetch(`${preview.url}${path.slice(1)}`);
        expect(response.status).toBe(200);
        expect(await response.text()).not.toContain("What is this?");
      }
    } finally {
      await preview.stop();
    }
  }, 180_000);
});
