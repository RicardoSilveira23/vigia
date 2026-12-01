import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DAY_MS } from "../collection/window";
import { NO_USER_AGENT, renderClients, USER_AGENT_LIMIT } from "./bots";
import { resolveRange } from "./range";
import { parseQuery } from "./rules";
import { type BreakdownSeed, type RuleSeed, seedBreakdown, seedRules } from "./seed";
import { formatNumber } from "./series";
import { type Fixture, fixture } from "./test-support";

// The fake clock starts at 2024-01-15T12:00:00Z. The default range (30 days) is the days
// 2023-12-17 up to 2024-01-15; the days due are those before 2024-01-14.
const FROM = new Date("2023-12-17T00:00:00Z");
const TO = new Date("2024-01-14T00:00:00Z");
const DAYS = (TO.getTime() - FROM.getTime()) / DAY_MS;
const SITE = "example.com";
const _SCRIPTY = `<script>alert(1)</script>"'`;
const _ESCAPED = "&lt;script&gt;alert(1)&lt;/script&gt;&quot;&#39;";

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

function _ruleSeed(rules: RuleSeed["rules"], extra: Partial<RuleSeed> = {}): RuleSeed {
  const seed = { site: SITE, from: FROM, to: TO, rules, ...extra };
  seedRules(fx.store, seed);
  return seed;
}

function seedList(
  breakdown: string,
  values: BreakdownSeed["values"],
  extra: Partial<BreakdownSeed> = {},
) {
  seedBreakdown(fx.store, { site: SITE, breakdown, from: FROM, to: TO, values, ...extra });
}

/** The client sections of the 30 day range, rendered as the part that Traffic does not show today. */ async function get() {
  const now = fx.clock.now();
  const query = parseQuery(new URLSearchParams(), now);
  if (!query.ok) throw new Error("bad query in test");
  return {
    body: String(renderClients(fx.reading, SITE, resolveRange(query, now, null), now).markup),
  };
}

function section(markup: string, id: string): string {
  return new RegExp(`<section id="${id}">[\\s\\S]*?</section>`).exec(markup)?.[0] ?? "";
}

/** The rows of a table. A list that opens to more rows repeats its heads (R107): the repeat is left out. */
function rows(markup: string): string[][] {
  const all = [...markup.matchAll(/<tr>(.*?)<\/tr>/g)].map((m) =>
    [...(m[1] ?? "").replace(/<svg.*?<\/svg>/g, "").matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map(
      (c) => (c[1] ?? "").replace(/<time datetime="([^"]*)">[^<]*<\/time>/g, "$1"),
    ),
  );
  const head = all[0]?.join("|");
  return all.filter((r, i) => i === 0 || r.join("|") !== head);
}

/** The rows of a ranked list: its share column (R108) has its own tests. */
function listRows(markup: string): string[][] {
  return rows(markup).map((r) => r.slice(0, -1));
}

function _dayRows(body: string): Map<string, string[]> {
  return new Map(
    rows(section(body, "blocked"))
      .slice(1)
      .map((r) => [r[0] ?? "", r.slice(1, -1)]),
  );
}

/** The Total cell at the end of each row of the blocked-by-rule table. */
function _dayTotals(body: string): Map<string, string> {
  return new Map(
    rows(section(body, "blocked"))
      .slice(1)
      .map((r) => [r[0] ?? "", r.at(-1) ?? ""]),
  );
}

async function elementCount(markup: string, selector: string): Promise<number> {
  let count = 0;
  await new HTMLRewriter()
    .on(selector, {
      element() {
        count++;
      },
    })
    .transform(new Response(markup))
    .text();
  return count;
}

/** R52: the elements inside the row heads of `scope` besides the bar (an svg.rank-bar and what it holds); `bars` counts the bars. */
async function _rowHeadElements(
  markup: string,
  scope: string,
): Promise<{ extra: number; bars: number }> {
  const all = await elementCount(markup, `${scope} th[scope=row] *`);
  const bars = await elementCount(markup, `${scope} th[scope=row] svg.rank-bar`);
  const inner = await elementCount(markup, `${scope} th[scope=row] svg.rank-bar *`);
  return { extra: all - bars - inner, bars };
}

async function _textOf(markup: string, selector: string): Promise<string> {
  let text = "";
  await new HTMLRewriter()
    .on(selector, {
      text(chunk) {
        text += chunk.text;
      },
    })
    .transform(new Response(markup))
    .text();
  return text;
}

const CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const own = (label: string) => `<em class="own">${label}</em>`;
const BOT_UA = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.example.com/bot.html)";

describe("Client classes", () => {
  const UAS = [
    { value: CHROME_UA, perDay: 50 },
    { value: BOT_UA, perDay: 30 },
    { value: "curl/8.4.0", perDay: 10 },
    { value: "", perDay: 5 },
    { value: "junk", perDay: 3 },
  ];

  test("R36: class shares match the seed and the stored other row counts as empty or other", async () => {
    seedList("user_agent", UAS, { otherPerDay: 2 });
    const { body } = await get();
    const table = rows(section(body, "client-classes")).slice(1);
    const total = (50 + 30 + 10 + 5 + 3 + 2) * DAYS;
    const share = (n: number) => `${((n / total) * 100).toFixed(1)}%`;
    expect(table).toEqual([
      ["Browsers", formatNumber(50 * DAYS), share(50 * DAYS)],
      ["Crawlers that name themselves", formatNumber(30 * DAYS), share(30 * DAYS)],
      ["Scripts and tools", formatNumber(10 * DAYS), share(10 * DAYS)],
      ["Unidentified", formatNumber(10 * DAYS), share(10 * DAYS)],
      ["Total", formatNumber(total), "100.0%"],
    ]);
  });

  test("R36: the 20 most frequent user agents are listed with their class", async () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ value: `curl/7.${i}`, perDay: 100 - i }));
    seedList("user_agent", [...many, { value: BOT_UA, perDay: 500 }, { value: "", perDay: 450 }]);
    const { body } = await get();
    const table = listRows(section(body, "user-agents")).slice(1);
    expect(table).toHaveLength(USER_AGENT_LIMIT);
    expect(table[0]).toEqual([BOT_UA, "Crawlers that name themselves", formatNumber(500 * DAYS)]);
    expect(table[1]).toEqual([own(NO_USER_AGENT), "Unidentified", formatNumber(450 * DAYS)]);
    expect(table[2]).toEqual(["curl/7.0", "Scripts and tools", formatNumber(100 * DAYS)]);
    // Shares count all 27 values, not only the 20 listed.
    const scripts = rows(section(body, "client-classes")).find((r) => r[0] === "Scripts and tools");
    expect(scripts?.[1]).toBe(formatNumber(many.reduce((s, m) => s + m.perDay, 0) * DAYS));
  });

  test("R41: the Share column and the total sentence carry the estimate and partial marks", async () => {
    seedList("user_agent", UAS, { incompleteDays: ["2024-01-05"], sampled: true });
    const { body } = await get();
    const table = rows(section(body, "client-classes")).slice(1);
    for (const row of table) expect(row[2]).toStartWith("~");
    expect(table[0]?.[2]).toEndWith("% (estimate, partial)");
    expect(table[4]?.[2]).toBe("~100.0% (estimate, partial)");
    expect(section(body, "user-agents")).toMatch(
      /Total of ~[\d,]+ \(estimate, partial\) requests over/,
    );
  });

  test("R41: without sampling neither the shares nor the total carry an estimate mark", async () => {
    seedList("user_agent", UAS);
    const { body } = await get();
    for (const row of rows(section(body, "client-classes")).slice(1)) {
      expect(row[2]).not.toContain("estimate");
    }
    expect(section(body, "user-agents")).not.toContain("estimate");
  });

  test("R36: a stored (empty) user agent is text and the empty one is the app's own label", async () => {
    seedList("user_agent", [
      { value: NO_USER_AGENT, perDay: 9 },
      { value: "", perDay: 4 },
    ]);
    const table = listRows(section((await get()).body, "user-agents")).slice(1);
    expect(table.map((r) => r[0])).toEqual([NO_USER_AGENT, own(NO_USER_AGENT)]);
  });

  test("R39: a partial range says so and R41 marks an estimate", async () => {
    seedList("user_agent", UAS, { incompleteDays: ["2024-01-05"], sampled: true });
    const { body } = await get();
    const block = section(body, "client-classes");
    expect(block).toContain(`covers ${DAYS - 1} of ${DAYS} whole days`);
    expect(rows(block)[1]?.[1]).toBe(`~${formatNumber(50 * (DAYS - 1))} (estimate, partial)`);
  });
});
