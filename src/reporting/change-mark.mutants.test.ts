// Tests that kill the surviving mutants of change-mark.ts (issue 175). Equivalent survivors, by line:
// 29:40 `pct > 0` as `pct >= 0` (sign of the text): at 0 the whole part is 0 and the text is "0%" before the sign is used.
// 31:33, 31:43 `pct < 0`, `pct > 0` as `<=`, `>=`: a change of exactly 0 is under FLAT_BELOW and returns before they run.
// 32:19 `pct > 0` as `pct >= 0` (arrow): the same, 0 returns the flat arrow first.
import { describe, expect, test } from "bun:test";
import { renderChange } from "./change-mark";

const read = (markup: { toString(): string }) => markup.toString().replace(/<[^>]*>/g, "");

describe("the change part, mutants", () => {
  test("R150: a partial change keeps the incomplete mark, and hides it when the figure beside it carries one", () => {
    const marked = renderChange(10, { partial: true });
    expect(marked.toString()).toContain("mark-incomplete");

    const hidden = renderChange(10, { partial: true, figurePartial: true });
    expect(hidden.toString()).not.toContain("mark-incomplete");
    expect(hidden.toString()).toContain('<span class="visually-hidden"> (incomplete)</span>');
    expect(read(hidden)).toBe("↗ +10% (incomplete)");
  });

  test("R150: a complete change says nothing of incompleteness, whatever the figure beside it", () => {
    for (const options of [{}, { figurePartial: true }, { figurePartial: false }]) {
      const text = renderChange(10, options).toString();
      expect(text).not.toContain("mark-incomplete");
      expect(text).not.toContain("visually-hidden");
    }
    expect(read(renderChange(10, { partial: false, figurePartial: true }))).toBe("↗ +10%");
  });

  test("R150: a decorated change has its text decorated, an undecorated one is as it was", () => {
    expect(read(renderChange(10, { decorate: (text) => `${text} so far` }))).toBe("↗ +10% so far");
    expect(read(renderChange(10))).toBe("↗ +10%");
  });
});
