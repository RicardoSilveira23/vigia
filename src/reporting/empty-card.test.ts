import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { EMPTY_SENTENCES, emptyCardNote, emptyCause, linksToStatus } from "./empty-card";
import { type Fixture, fixture } from "./test-support";

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

describe("the sentence of an empty card", () => {
  test("R261: each cause is one sentence, and a missing source is named once", () => {
    for (const sentence of Object.values(EMPTY_SENTENCES)) {
      expect(sentence.match(/[.!?]/g)).toHaveLength(1);
      expect(sentence.endsWith(".")).toBe(true);
    }
    expect(EMPTY_SENTENCES["no referrers"]).toBe("Needs Cloudflare Web Analytics on this site.");
    expect(EMPTY_SENTENCES["no referrers"].match(/Cloudflare/g)).toHaveLength(1);
  });

  test("R261: the link to Collection status is there whenever collection is the cause, and only then", () => {
    expect(linksToStatus("not due")).toBe(false);
    for (const cause of ["plan", "no referrers", "not stored"] as const) {
      expect(linksToStatus(cause)).toBe(true);
      expect(emptyCardNote(cause).toString()).toBe(
        `<p class="note">${EMPTY_SENTENCES[cause]} <a href="/status">Collection status →</a></p>\n`,
      );
    }
    expect(emptyCardNote("not due").toString()).toBe(
      `<p class="note">${EMPTY_SENTENCES["not due"]}</p>\n`,
    );
  });

  test("R261: the cause is time before a whole day has ended, then a missing source, then the plan, else nothing stored", () => {
    const find = (due: number, noReferrers: boolean) =>
      emptyCause(fx.reading, "example.com", ["browser_paths"], due, noReferrers);
    expect(find(0, true)).toBe("not due");
    expect(find(5, true)).toBe("no referrers");
    expect(find(5, false)).toBe("not stored");
    fx.run({
      dataset: "browser_paths",
      outcome: "failed",
      reason: "x cannot be queried: field-unavailable (y)",
    });
    expect(find(5, false)).toBe("plan");
    // A missing source is said first: it is what the reader can act on.
    expect(find(5, true)).toBe("no referrers");
  });
});
