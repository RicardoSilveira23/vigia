// The figures and words of a day (R517, R531): the script has the server's own functions, made of one
// file, and says with them the same of every number.
import { describe, expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { prng } from "../../ingest/rules/test-gen";
import { loadAssets } from "./assets";
import * as server from "./figures";

/** The functions as the browser has them: what stands before the script it is sent. */
function sent(): typeof server {
  const script = new TextDecoder().decode(loadAssets().get("/assets/app.js")?.body);
  const end = script.indexOf("\n})();\n");
  return runInNewContext(`${script.slice(0, end)}\n})();\nfigures;`, { Intl, Math });
}

describe("figures and words shared with the script", () => {
  const browser = sent();
  const next = prng(531);
  /** Numbers of every size, and those around which the words change. */
  const values = [
    ...[0, 1, 2, 3, 9, 10, 999, 1000, 99_949, 99_950, 99_999, 100_000, 999_499, 999_500, 1_000_000],
    ...Array.from({ length: 400 }, () => Math.floor(10 ** (next() * 8))),
  ];
  const pairs = values.map((value) => [value, Math.floor(value * next() * 2)] as const);

  test("R575: a figure is written as `Intl` writes it, without loading it", () => {
    const intl = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
    const all = values.flatMap((value) => [value, value + 0.5, value + 0.49, -value - 1]);
    expect(all.map(server.formatNumber)).toEqual(all.map((value) => intl.format(value)));
  });

  test("R517, R531: the script writes a figure, a share and a change as the server does", () => {
    const { formatNumber, rowFigure, headlineFigure, counted, share, percentOf } = server;
    const { changeTone, changeWords, dayChangeWords, newWords, siteDayWords } = server;
    const said = (of: typeof server) =>
      pairs.flatMap(([a, b]) => [
        ...[of.formatNumber(a), of.rowFigure(a), of.headlineFigure(a), of.counted(a, "visit")],
        ...[of.share(a, b), of.percentOf(a, b), of.changeTone({ diff: a - b, before: b })],
        ...[of.changeWords(a - b), of.dayChangeWords(a - b, of.formatNumber), of.newWords(a)],
        ...[of.siteDayWords("example.com", a, a - b, "a usual Mon")],
        JSON.stringify(of.barPieces(a, b, Math.max(a, b))),
      ]);
    expect(Object.keys(browser)).toEqual(Object.keys(server));
    expect(said(browser)).toEqual(
      said({
        ...{ formatNumber, rowFigure, headlineFigure, counted, share, percentOf, changeTone },
        ...{ changeWords, dayChangeWords, newWords, siteDayWords, barPieces: server.barPieces },
      }),
    );
  });

  test("R533, R535: a site's day in words says what changed against what", () => {
    const say = (visits: number | null, diff: number | null, usual = "a usual Mon") =>
      browser.siteDayWords("example.com", visits, diff, usual);
    expect(say(42, -8)).toBe("example.com, 42 visits, 8 fewer than a usual Mon");
    expect(say(120_500, 100_000, "usual by now")).toBe(
      "example.com, 120,500 visits, 100,000 more than usual by now",
    );
    expect(say(1, 0)).toBe("example.com, 1 visit, as usual");
    expect(say(7, null)).toBe("example.com, 7 visits");
    expect(say(null, null)).toBe("example.com, not counted");
  });

  test("R514: the pieces of a bar never pass its largest figure, and the mark is at what was before", () => {
    for (const [visits, before] of pairs) {
      const most = Math.max(visits, before);
      const pieces = new Map(server.barPieces(visits, before, most));
      for (const width of pieces.values()) expect(width).toBeWithin(0, 100.01);
      expect(pieces.get("was")).toBe(server.barPieces(before, null, most)[0]?.[1]);
    }
    expect(server.barPieces(0, 0, 0)).toEqual([
      ["kept", 0],
      ["was", 0],
    ]);
  });
});
