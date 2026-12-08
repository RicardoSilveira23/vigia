import { describe, expect, test } from "bun:test";
import { rowFigure } from "./card";
import { rateChecks } from "./checks";
import { roundBase } from "./explain";
import { formatNumber, INCOMPLETE_MARK } from "./series";
import { renderStatus, type StatusModel } from "./status";

const text = (markup: { toString(): string }) => markup.toString().replace(/<[^>]*>/g, "");

describe("one number format (R256)", () => {
  test("R256: a count of a sentence is written by formatNumber, with the thousands separator", () => {
    expect(formatNumber(1234567)).toBe("1,234,567");
    // The share words: "about 12 in every 10,000".
    expect(roundBase(0.1234)).toBe("about 12 in every 10,000 requests");
    expect(roundBase(50)).toBe("about 50 in every 100 requests");
    // The collection check: hours without data.
    const [collection] = rateChecks({
      status: null,
      blocked: null,
      speed: null,
      cache: null,
      collection: { missing: 1500, first: null },
    }).filter((c) => c.id === "collection");
    expect(collection?.figure).toBe("1,500 hours");
  });

  test("R256: the facts of the status page write their counts the same way", () => {
    const model: StatusModel = {
      now: "2024-01-15T12:00:00Z",
      datasets: [],
      sites: ["example.com"],
      lastCopy: null,
      nextCopy: null,
      storedSince: null,
      storeBytes: null,
      runs: { total: 12345, failed: 1200, notRetried: 1100 },
      failures: [],
      moreFailures: 0,
    };
    const words = text(renderStatus(model));
    expect(words).toContain("12,345");
    expect(words).toContain("1,200 failed, 1,100 not retried yet");
  });
});

describe("one row figure (R256)", () => {
  test("R256: a count is its number whole in num, in the cell the column names", () => {
    expect(rowFigure({ cls: "c-views", value: 1234 }).toString()).toBe(
      '<span class="c-views"><span class="num">1,234</span></span>',
    );
  });

  test("R256: its name is for screen readers, its marks follow the number", () => {
    const markup = rowFigure({
      cls: "c-visits",
      label: "Visits",
      value: 1234,
      estimate: true,
      partial: true,
    }).toString();
    expect(markup).toBe(
      `<span class="c-visits"><span class="visually-hidden">Visits: </span><span class="num">~1,234</span> <span class="marks">(estimate)</span>${INCOMPLETE_MARK}</span>`,
    );
  });

  test("R256: a missing value is a word with no marks", () => {
    expect(
      rowFigure({ cls: "hl-num", value: null, estimate: true, partial: true }).toString(),
    ).toBe('<span class="hl-num"><span class="num">no data</span></span>');
    expect(rowFigure({ cls: "hl-num", value: null, word: "not listed" }).toString()).toBe(
      '<span class="hl-num"><span class="num">not listed</span></span>',
    );
  });
});
