import { describe, expect, test } from "bun:test";
import { type Check, type RangeFigures, rateChecks, worstCheck } from "./checks";
import {
  changeWords,
  earlierName,
  type Needing,
  renderSentence,
  type SentenceInput,
} from "./overview-sentence";

const CLEAN: RangeFigures = {
  status: { days: [{ day: "2024-01-01", requests: 1000, serverErrors: 0 }] },
  blocked: { requests: 1000, blocked: 0 },
  speed: { median: 2 },
  cache: { requests: 1000, cached: 800 },
};

function needing(site: string, over: Partial<RangeFigures>, count: string | null = null): Needing {
  const checks: readonly Check[] = rateChecks({ ...CLEAN, ...over });
  const worst = worstCheck(checks);
  if (worst === null) throw new Error("the figures are all Good");
  return { site, ...worst, count, href: `/site/${site}?tab=health` };
}

const SLOW = { speed: { median: 4.78 } };
const BASE: SentenceInput = {
  sites: 2,
  visits: 20848,
  change: 42.2,
  earlier: "the 30 days before",
  needing: [],
};
const words = (markup: ReturnType<typeof renderSentence>) =>
  (markup?.toString() ?? "").replace(/<[^>]*>/g, "");

describe("the sentence", () => {
  test("R264: with no site there is no sentence", () => {
    expect(renderSentence({ ...BASE, sites: 0, visits: null })).toBeNull();
  });

  test("R264: with every check Good it gives the visits and the change in words and names no site", () => {
    const sentence = renderSentence(BASE);
    expect(sentence?.toString()).toBe(
      "<strong>20,848 visits</strong>, 42% more than the 30 days before.",
    );
    expect(sentence?.toString()).not.toContain("<a ");
  });

  test("R264: one site not Good is named as a link to its check, with the check's value", () => {
    const sentence = renderSentence({
      ...BASE,
      needing: [needing("tool.example.com", SLOW)],
    });
    expect(sentence?.toString()).toBe(
      '<strong>20,848 visits</strong>, 42% more than the 30 days before. <span class="look-line"><a class="look-link" href="/site/tool.example.com?tab=health#check-speed">tool.example.com</a> needs a look: pages are slow to load, 4.78 s.</span>',
    );
  });

  test("R264, R353: a check with a share reads name, share; the others are counted, the window said", () => {
    const shared = renderSentence({
      ...BASE,
      needing: [{ ...needing("a.example.com", SLOW), count: "about 20 in every 1,000 requests" }],
    });
    expect(words(shared)).toContain(
      "needs a look: loading speed, about 20 in every 1,000 requests.",
    );
    // R351: away from the latest 30 days the words say which days. The sentence already counts sites,
    // so a site's other checks are counted on its row (R353), not here.
    const counted = renderSentence({
      ...BASE,
      window: true,
      needing: [{ ...needing("a.example.com", SLOW), more: 2 }],
    });
    expect(words(counted)).toContain("needs a look: pages are slow to load, 4.78 s, last 30 days.");
    expect(words(counted)).not.toContain("2 more");
  });

  test("R264: several sites not Good name the first one and count the rest", () => {
    const sentence = renderSentence({
      ...BASE,
      sites: 4,
      needing: [
        needing("a.example.com", SLOW),
        needing("b.example.com", { speed: { median: 3 } }),
        needing("c.example.com", { blocked: { requests: 1000, blocked: 600 } }),
      ],
    });
    expect(words(sentence)).toBe(
      "20,848 visits, 42% more than the 30 days before. a.example.com and 2 more need a look: pages are slow to load, 4.78 s.",
    );
    expect(sentence?.toString().match(/<a /g)).toHaveLength(1);
  });

  test("R264: a fall reads fewer, no change reads the same, and a name is escaped", () => {
    expect(changeWords(-12.4, "the 7 days before")).toBe("12% fewer than the 7 days before");
    expect(changeWords(0.3, "the 7 days before")).toBe("the same as the 7 days before");
    expect(changeWords(-0.4, "the 7 days before")).toBe("the same as the 7 days before");
    const hostile = renderSentence({ ...BASE, needing: [needing("<b>x</b>", SLOW)] });
    expect(hostile?.toString()).toContain("&lt;b&gt;x&lt;/b&gt;</a>");
  });

  test("R264: with no earlier figures it says so plainly", () => {
    for (const change of ["no earlier figures", "no preceding range", "n/a"]) {
      expect(words(renderSentence({ ...BASE, change }))).toBe(
        "20,848 visits, with no earlier figures to compare.",
      );
    }
    expect(words(renderSentence({ ...BASE, change: "incomplete data" }))).toBe(
      "20,848 visits, with the earlier data incomplete.",
    );
  });

  test("R264: one visit is singular, and no stored visit says so", () => {
    expect(words(renderSentence({ ...BASE, visits: 1, change: 0 }))).toBe(
      "1 visit, the same as the 30 days before.",
    );
    expect(words(renderSentence({ ...BASE, visits: null, change: "no earlier figures" }))).toBe(
      "No visits are stored for this range.",
    );
  });

  test("R264: the preceding range is named from the range", () => {
    expect(earlierName(1, "24h")).toBe("the 24 hours before");
    expect(earlierName(7, "7d")).toBe("the 7 days before");
    expect(earlierName(30, "30d")).toBe("the 30 days before");
    expect(earlierName(365, "12m")).toBe("the 12 months before");
    expect(earlierName(1, "custom")).toBe("the day before");
    expect(earlierName(12, "custom")).toBe("the 12 days before");
  });
});
