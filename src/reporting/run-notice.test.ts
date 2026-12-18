import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { HOUR_MS } from "../collection/window";
import { CATALOGUE, type ErrorCode, runNotice, TOKEN_PAGE } from "../errors/catalogue";
import { coded } from "../errors/reason";
import { escapeHtml } from "./escape";
import { type Fixture, fixture, request } from "./test-support";

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

/** Every page of figures: Sites, the three tabs of a site and a one-page view. */
const PAGES = [
  "/",
  "/site/example.com",
  "/site/example.com?tab=pages",
  "/site/example.com?tab=health",
  "/site/example.com?page=%2F",
];

/** The codes a run can store: the collection's range. */
const RUN_CODES = (Object.keys(CATALOGUE) as ErrorCode[]).filter((code) => {
  const n = Number(code.slice(1));
  return n >= 200 && n <= 299;
});

const LINKED: readonly string[] = ["V203", "V204", "V205"];

async function body(path: string): Promise<string> {
  return fx.handler()(request(path)).text();
}

const notice = (markup: string) => /<div class="run-failed">[\s\S]*?<\/div>/.exec(markup)?.[0];

/**
 * The fake clock stands at 12:00: a good hourly run then, and one hour later a run that failed
 * with `reason`. The figures are from 12:00, the failed run is the 13:00 one, the next is due at 14:00.
 */
async function goodThenFailed(reason: string | null): Promise<void> {
  fx.run({ dataset: "hourly_totals" });
  await fx.clock.sleep(HOUR_MS);
  fx.run({ dataset: "hourly_totals", outcome: "failed", reason });
}

const RUN_AT = '<time datetime="2024-01-15T13:00Z">13:00</time>';

/** The notice's sentence as a page writes it: the cause with the run's time, then the fix. */
function sentence(code: ErrorCode | undefined): string {
  const words = runNotice(code);
  const [before = "", after = ""] = words.cause.split("{time}");
  return `<p>${escapeHtml(before)}${RUN_AT}${escapeHtml(after)} ${escapeHtml(words.fix)}</p>`;
}

describe("the notice of a failed run (R368)", () => {
  test("R368: for each code a run can store, every page carries the notice with its cause and fix", async () => {
    for (const code of RUN_CODES) {
      fx.close();
      fx = fixture();
      await goodThenFailed(coded(code, "hourly_totals: what happened"));
      for (const path of PAGES) {
        const page = await body(path);
        const shown = notice(page);
        expect(shown, `${code} ${path}`).toBeDefined();
        expect(shown, `${code} ${path}`).toContain(sentence(code));
        // One notice, in the band under the header's rows.
        expect(page.split('class="run-failed"').length, `${code} ${path}`).toBe(2);
        const band = /<header class="band top">[\s\S]*?<\/header>/.exec(page)?.[0] ?? "";
        expect(band, `${code} ${path}`).toContain('<div class="run-failed">');
        // The stored text of the reason is not shown: the catalogue's words are.
        expect(page, `${code} ${path}`).not.toContain("what happened");
      }
    }
  });

  test("R368: only a refused token or permission holds an outside address, the token page, with no referrer and in a new tab", async () => {
    for (const code of RUN_CODES) {
      fx.close();
      fx = fixture();
      await goodThenFailed(coded(code, "x"));
      for (const path of [...PAGES, "/status"]) {
        const page = await body(path);
        const outside = [...page.matchAll(/https?:\/\/[^"\s<]*/g)].map((m) => m[0]);
        if (LINKED.includes(code) && path !== "/status") {
          expect(outside, `${code} ${path}`).toEqual([TOKEN_PAGE]);
          expect(page).toContain(
            `<a href="${TOKEN_PAGE}" target="_blank" rel="noreferrer noopener">Open the token`,
          );
        } else {
          expect(outside, `${code} ${path}`).toEqual([]);
        }
      }
    }
  });

  test("R368: no page holds an outside address when the newest run did not fail", async () => {
    fx.run({ dataset: "hourly_totals", outcome: "failed", reason: coded("V204", "x") });
    await fx.clock.sleep(HOUR_MS);
    fx.run({ dataset: "hourly_totals" });
    for (const path of [...PAGES, "/status"]) {
      const page = await body(path);
      expect(page, path).not.toMatch(/https?:/);
      expect(notice(page), path).toBeUndefined();
    }
  });

  test("R368: a reason without a code, or with one the catalogue lacks, gets the general entry", async () => {
    for (const reason of ["something went wrong", "V999 something went wrong", null]) {
      fx.close();
      fx = fixture();
      await goodThenFailed(reason);
      expect(notice(await body("/"))).toContain(sentence(undefined));
    }
  });

  test("R368: only the hourly run counts: another kind failing leaves the pages as they are", async () => {
    fx.run({ dataset: "hourly_totals" });
    fx.run({ dataset: "daily_paths", outcome: "failed", reason: coded("V204", "x") });
    expect(notice(await body("/"))).toBeUndefined();
  });

  test("R368: the foot says when the figures are from and when the next run tries again", async () => {
    await goodThenFailed(coded("V204", "x"));
    for (const path of PAGES) {
      expect(await body(path), path).toContain(
        '<span class="updated">Figures from <time datetime="2024-01-15T12:00Z">12:00 UTC</time>, next try at <time datetime="2024-01-15T14:00Z">14:00 UTC</time>.</span>',
      );
    }
  });

  test("R368: with no good run yet the foot gives the next try alone", async () => {
    fx.run({ dataset: "hourly_totals", outcome: "failed", reason: coded("V203", "x") });
    expect(await body("/")).toContain(
      '<span class="updated">Next try at <time datetime="2024-01-15T13:00Z">13:00 UTC</time>.</span>',
    );
  });

  test("R368: the next good run takes the notice away and the foot says Updated again", async () => {
    await goodThenFailed(coded("V204", "x"));
    await fx.clock.sleep(HOUR_MS);
    fx.run({ dataset: "hourly_totals" });
    for (const path of PAGES) {
      const page = await body(path);
      expect(notice(page), path).toBeUndefined();
      expect(page, path).toContain(
        '<span class="updated">Updated <time datetime="2024-01-15T14:00Z">14:00 UTC</time>, next at <time datetime="2024-01-15T15:00Z">15:00 UTC</time>.</span>',
      );
    }
  });
});
