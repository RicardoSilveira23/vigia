import { describe, expect, test } from "bun:test";
import { differsFromSite, renderChange } from "./change-mark";
import { changeValue } from "./series";
import { renderState } from "./state-mark";

const read = (markup: { toString(): string }) => markup.toString().replace(/<[^>]*>/g, "");
const cls = (markup: { toString(): string }) =>
  /class="chg ([a-z-]+)"/.exec(markup.toString())?.[1];

describe("the change part", () => {
  test("R148: under 2% a change reads → and muted", () => {
    // 1.96% reads "→ +2%": rounded for the eye, judged on the unrounded value.
    const small = renderChange(changeValue(101.96, 100));
    expect(read(small)).toBe("→ +2%");
    expect(cls(small)).toBe("chg-flat");
    expect(read(renderChange(changeValue(98.04, 100)))).toBe("→ -2%");
    expect(cls(renderChange(changeValue(98.04, 100)))).toBe("chg-flat");
    // Exactly 0 reads "→ 0%".
    expect(read(renderChange(changeValue(100, 100)))).toBe("→ 0%");
    expect(cls(renderChange(changeValue(100, 100)))).toBe("chg-flat");
    // From 2% the arrow follows the direction and the colour is not muted.
    expect(read(renderChange(changeValue(102, 100)))).toBe("↗ +2%");
    expect(cls(renderChange(changeValue(102, 100)))).toBe("chg-pos");
    expect(read(renderChange(changeValue(98, 100)))).toBe("↘ -2%");
    // Words stand in place of a percentage, muted.
    for (const words of ["no earlier data", "not listed"]) {
      const word = renderChange(words);
      expect(read(word)).toBe(words);
      expect(cls(word)).toBe("chg-word");
    }
    // The marks of an estimate and of an incomplete sum are kept.
    expect(read(renderChange(10, { estimate: true, partial: true }))).toBe(
      "↗ ~+10% (estimate) (incomplete)",
    );
  });

  test("R149: a 6% fall in loading speed is positive; a 6% rise in visits is positive; a 6% fall in visits is negative", () => {
    const fall = changeValue(94, 100);
    const rise = changeValue(106, 100);
    expect(cls(renderChange(fall, { fallIsBetter: true }))).toBe("chg-pos");
    expect(read(renderChange(fall, { fallIsBetter: true }))).toBe("↘ -6%");
    expect(cls(renderChange(rise))).toBe("chg-pos");
    expect(read(renderChange(rise))).toBe("↗ +6%");
    expect(cls(renderChange(fall))).toBe("chg-neg");
    expect(read(renderChange(fall))).toBe("↘ -6%");
    // A rise in the not-found share is worse; a rise in loading speed is worse too.
    expect(cls(renderChange(rise, { fallIsBetter: true }))).toBe("chg-neg");
    // Under 2% a lower-is-better measure is still muted.
    expect(cls(renderChange(changeValue(99, 100), { fallIsBetter: true }))).toBe("chg-flat");
  });
});

describe("the state part", () => {
  test("R263: a row's change is coloured by how it differs from its site's, only past 5 points, and keeps its arrow and sign", () => {
    // Exactly 5 points apart is not more than 5.
    const near = renderChange(49, { siteChange: 44 });
    expect(cls(near)).toBe("chg-flat");
    expect(read(near)).toBe("↗ +49%");
    expect(cls(renderChange(49.01, { siteChange: 44 }))).toBe("chg-pos");
    expect(cls(renderChange(-10, { siteChange: 44 }))).toBe("chg-neg");
    const below = renderChange(39, { siteChange: 44 });
    expect(cls(below)).toBe("chg-flat");
    expect(read(below)).toBe("↗ +39%");
    // A rise well short of its site's rise is coloured as worse, and keeps its up arrow.
    const short = renderChange(30, { siteChange: 47 });
    expect(cls(short)).toBe("chg-neg");
    expect(read(short)).toBe("↗ +30%");
    // A fall smaller than the site's fall did better than the site.
    expect(cls(renderChange(-5, { siteChange: -30 }))).toBe("chg-pos");
    // A fall that is the site's own fall keeps its arrow.
    const own = renderChange(-30, { siteChange: -28 });
    expect(cls(own)).toBe("chg-flat");
    expect(read(own)).toBe("↘ -30%");
    // Without a site's change (the totals), R149 holds.
    expect(cls(renderChange(49))).toBe("chg-pos");
    expect(differsFromSite(10, 4.99)).toBe(true);
    expect(differsFromSite(10, 5)).toBe(false);
    expect(differsFromSite(5, 10)).toBe(false);
    expect(differsFromSite(4.99, 10)).toBe(true);
  });

  test("R150: each state reads as its word and its shape", () => {
    const shapes = { good: "<circle", warn: "<circle", bad: "<circle" } as const;
    const words = { good: "Good", warn: "Warning", bad: "Bad" } as const;
    for (const state of ["good", "warn", "bad"] as const) {
      const markup = renderState(state, words[state]).toString();
      expect(markup).toContain(shapes[state]);
      expect(markup).toContain(`class="state ${state}"`);
      expect(read(markup)).toBe(words[state]);
    }
    // Not measured has no shape and is muted.
    const none = renderState("none", "Not measured").toString();
    expect(none).not.toContain("<svg");
    expect(none).toContain('class="state-none"');
    expect(read(none)).toBe("Not measured");
  });
});
