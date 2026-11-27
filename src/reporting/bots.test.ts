import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DAY_MS } from "../collection/window";
import {
  CHART_RULES,
  NO_BLOCKED_NOTE,
  NO_RULE_NAME,
  NO_USER_AGENT,
  OTHER_RULES,
  USER_AGENT_LIMIT,
} from "./bots";
import { NO_DATA_NOTE, TOP_LIMIT, UNAVAILABLE_NOTE } from "./breakdowns";
import { NOT_DUE_NOTE } from "./errors";
import {
  type BreakdownSeed,
  expectedRule,
  type RuleSeed,
  ruleFigure,
  seedBreakdown,
  seedRules,
} from "./seed";
import { formatNumber, NO_DATA, NOT_YET } from "./series";
import { type Fixture, fixture, getTabsWithSections, refusedReason } from "./test-support";

// The fake clock starts at 2024-01-15T12:00:00Z. The default range (30 days) is the days
// 2023-12-17 up to 2024-01-15; the days due are those before 2024-01-14.
const FROM = new Date("2023-12-17T00:00:00Z");
const TO = new Date("2024-01-14T00:00:00Z");
const DAYS = (TO.getTime() - FROM.getTime()) / DAY_MS;
const SITE = "example.com";
const SCRIPTY = `<script>alert(1)</script>"'`;
const ESCAPED = "&lt;script&gt;alert(1)&lt;/script&gt;&quot;&#39;";

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

function ruleSeed(rules: RuleSeed["rules"], extra: Partial<RuleSeed> = {}): RuleSeed {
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

async function get(path = `/site/${SITE}`) {
  return getTabsWithSections(fx, path, ["health", "visitors", "traffic"]);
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

function dayRows(body: string): Map<string, string[]> {
  return new Map(
    rows(section(body, "blocked"))
      .slice(1)
      .map((r) => [r[0] ?? "", r.slice(1, -1)]),
  );
}

/** The Total cell at the end of each row of the blocked-by-rule table. */
function dayTotals(body: string): Map<string, string> {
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
async function rowHeadElements(
  markup: string,
  scope: string,
): Promise<{ extra: number; bars: number }> {
  const all = await elementCount(markup, `${scope} th[scope=row] *`);
  const bars = await elementCount(markup, `${scope} th[scope=row] svg.rank-bar`);
  const inner = await elementCount(markup, `${scope} th[scope=row] svg.rank-bar *`);
  return { extra: all - bars - inner, bars };
}

async function textOf(markup: string, selector: string): Promise<string> {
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

describe("Blocked requests by rule", () => {
  test("R36: per-day counts add the actions of a rule and match the seed; columns rank by total", async () => {
    const seed = ruleSeed([
      { rule: "Block bad bots", perDay: 30 },
      { rule: "Block bad bots", action: "managed_challenge", perDay: 5 },
      { rule: "Rate limit login", perDay: 10 },
      { rule: "Country challenge", perDay: 20, action: "challenge" },
    ]);
    const { response, body } = await get();
    expect(response.status).toBe(200);
    const table = rows(section(body, "blocked"));
    expect(table[0]).toEqual([
      "Day (UTC)",
      "Block bad bots",
      "Country challenge",
      "Rate limit login",
      "Total",
    ]);
    const day = "2023-12-20";
    const next = "2023-12-21";
    expect(dayRows(body).get(day)).toEqual(
      ["Block bad bots", "Country challenge", "Rate limit login"].map((r) =>
        formatNumber(expectedRule(seed, r, day, next)),
      ),
    );
    expect(dayRows(body).get(day)?.[0]).toBe(
      formatNumber(ruleFigure(30, day) + ruleFigure(5, day)),
    );
    expect(dayTotals(body).get(day)).toBe(
      formatNumber(
        ["Block bad bots", "Country challenge", "Rate limit login"].reduce(
          (sum, r) => sum + expectedRule(seed, r, day, next),
          0,
        ),
      ),
    );
    expect(dayRows(body).get("2024-01-14")?.[0]).toBe(NOT_YET);
    expect(section(body, "blocked")).toContain("<svg");
  });

  test("R36: monthly counts beyond 180 days match the seed per month", async () => {
    const seed = ruleSeed(
      [
        { rule: "Rule A", perDay: 7 },
        { rule: "Rule B", perDay: 3 },
      ],
      { from: new Date("2023-07-01T00:00:00Z") },
    );
    const { body } = await get(`/site/${SITE}?range=custom&from=2023-07-18&to=2024-01-14`);
    const table = rows(section(body, "blocked"));
    expect(table[0]).toEqual(["Month (UTC)", "Rule A", "Rule B", "Total"]);
    const bounds: [string, string, string][] = [
      ["2023-07", "2023-07-18", "2023-08-01"],
      ["2023-08", "2023-08-01", "2023-09-01"],
      ["2023-12", "2023-12-01", "2024-01-01"],
      ["2024-01", "2024-01-01", "2024-01-14"],
    ];
    for (const [month, from, to] of bounds) {
      const cells = table.find((r) => r[0] === month) ?? [];
      for (const [i, rule] of ["Rule A", "Rule B"].entries()) {
        expect(cells[i + 1]).toStartWith(formatNumber(expectedRule(seed, rule, from, to)));
      }
    }
    expect(table.find((r) => r[0] === "2023-07")?.[1]).toContain("(partial)");
  });

  test("R36: the chart draws the top rules and groups the rest; the table lists up to 50", async () => {
    ruleSeed(
      Array.from({ length: 12 }, (_, i) => ({
        rule: `Rule ${String(i).padStart(2, "0")}`,
        perDay: 100 - i,
      })),
    );
    const { body } = await get();
    const block = section(body, "blocked");
    const classes = new Set([...block.matchAll(/class="bar seg (s\d)/g)].map((m) => m[1]));
    expect(classes.size).toBe(CHART_RULES + 1);
    expect(block).toContain(`${own(OTHER_RULES)}.`);
    // Twelve rules are fewer than 50: all are table columns and none is grouped there.
    const head = rows(block)[0] ?? [];
    expect(head).toHaveLength(1 + 12 + 1);
    expect(head).not.toContain(own(OTHER_RULES));
  });

  test("R36: beyond 50 rules the table groups the rest as other rules", async () => {
    const seed = ruleSeed(
      Array.from({ length: 53 }, (_, i) => ({
        rule: `Rule ${String(i).padStart(2, "0")}`,
        perDay: 200 - i,
      })),
    );
    const { body } = await get();
    const table = rows(section(body, "blocked"));
    expect(table[0]).toHaveLength(1 + TOP_LIMIT + 1 + 1);
    expect(table[0]?.[TOP_LIMIT + 1]).toBe(own(OTHER_RULES));
    const day = table.find((r) => r[0] === "2023-12-20") ?? [];
    const rest = ["Rule 50", "Rule 51", "Rule 52"].reduce(
      (sum, r) => sum + expectedRule(seed, r, "2023-12-20", "2023-12-21"),
      0,
    );
    expect(day[TOP_LIMIT + 1]).toBe(formatNumber(rest));
  });

  test("R36: a rule with no description gets a name, and a day with no blocks reads zero", async () => {
    const second = new Date(FROM.getTime() + DAY_MS);
    seedRules(fx.store, { site: SITE, from: FROM, to: second, rules: [{ rule: "", perDay: 4 }] });
    seedRules(fx.store, { site: SITE, from: second, to: TO, rules: [] });
    const { body } = await get();
    expect(rows(section(body, "blocked"))[0]).toEqual(["Day (UTC)", own(NO_RULE_NAME), "Total"]);
    expect(dayRows(body).get("2023-12-18")).toEqual(["0"]);
  });

  test("R36: stored rules named like the app's labels stay their own columns, as text", async () => {
    ruleSeed([
      { rule: OTHER_RULES, perDay: 9 },
      { rule: NO_RULE_NAME, perDay: 7 },
      { rule: "", perDay: 5 },
    ]);
    const table = rows(section((await get()).body, "blocked"));
    expect(table[0]).toEqual(["Day (UTC)", OTHER_RULES, NO_RULE_NAME, own(NO_RULE_NAME), "Total"]);
  });

  test("R39: a day that is not complete is a gap that reads no data", async () => {
    ruleSeed([{ rule: "Rule A", perDay: 3 }], { incompleteDays: ["2024-01-05"] });
    const { body } = await get();
    expect(dayRows(body).get("2024-01-05")).toEqual([NO_DATA]);
    expect(dayRows(body).get("2024-01-06")?.[0]).not.toBe(NO_DATA);
    expect(section(body, "blocked")).toContain('class="gap"');
  });

  test("R41: sampled days mark the series as estimates", async () => {
    ruleSeed([{ rule: "Rule A", perDay: 3 }], { sampledDays: ["2024-01-05"] });
    const { body } = await get();
    expect(dayRows(body).get("2024-01-05")?.[0]).toContain("(estimate)");
    expect(dayRows(body).get("2024-01-06")?.[0]).not.toContain("estimate");
    expect(body).toContain("Estimates are marked");
  });
});

describe("Most blocked paths", () => {
  test("R36: paths rank by count up to 50", async () => {
    const many = Array.from({ length: 55 }, (_, i) => ({
      value: `/p${String(i).padStart(2, "0")}`,
      perDay: 100 - i,
    }));
    seedList("security_path", many);
    const { body } = await get();
    const list = section(body, "blocked-paths");
    expect(list).toContain("up to 50</caption>");
    const table = listRows(list).slice(1);
    expect(table).toHaveLength(TOP_LIMIT);
    expect(table[0]).toEqual(["/p00", formatNumber(100 * DAYS)]);
    expect(table[TOP_LIMIT - 1]).toEqual(["/p49", formatNumber(51 * DAYS)]);
    expect(list).not.toContain("/p50");
  });

  test("R36: ties break by path", async () => {
    seedList("security_path", [
      { value: "/b", perDay: 3 },
      { value: "/a", perDay: 3 },
      { value: "/c", perDay: 9 },
    ]);
    const { body } = await get();
    expect(
      listRows(section(body, "blocked-paths"))
        .slice(1)
        .map((r) => r[0]),
    ).toEqual(["/c", "/a", "/b"]);
  });

  test("R36: stored days with no blocked path say so", async () => {
    seedList("security_path", []);
    expect(section((await get()).body, "blocked-paths")).toContain(NO_BLOCKED_NOTE);
  });
});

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

describe("Bots and blocked requests, notes", () => {
  test("R36: no stored data reads as no data for every part", async () => {
    const { response, body } = await get();
    expect(response.status).toBe(200);
    for (const id of ["blocked", "blocked-paths", "client-classes", "user-agents"]) {
      expect(section(body, id)).toContain(NO_DATA_NOTE);
    }
  });

  test("R40: a range with no whole day due says so in each part", async () => {
    const { response, body } = await get(`/site/${SITE}?range=24h`);
    expect(response.status).toBe(200);
    for (const id of ["blocked", "blocked-paths", "client-classes", "user-agents"]) {
      expect(section(body, id)).toContain(NOT_DUE_NOTE);
      expect(section(body, id)).not.toContain(NO_DATA_NOTE);
    }
    expect(section(body, "bots")).toContain("nothing to show below");
  });

  test("R42: a part whose latest run failed with a limits refusal says the plan lacks it, and the rest renders", async () => {
    const now = fx.clock.now();
    seedList("security_path", [{ value: "/a", perDay: 2 }]);
    fx.run({
      dataset: "security_rules",
      outcome: "failed",
      reason: refusedReason("disabled", now),
    });
    fx.run({
      dataset: "daily_user_agents",
      outcome: "failed",
      reason: refusedReason("field-unavailable", now),
    });
    const { response, body } = await get();
    expect(response.status).toBe(200);
    expect(section(body, "blocked")).toContain(UNAVAILABLE_NOTE);
    expect(section(body, "client-classes")).toContain(UNAVAILABLE_NOTE);
    expect(section(body, "user-agents")).toContain(UNAVAILABLE_NOTE);
    expect(section(body, "blocked-paths")).not.toContain(UNAVAILABLE_NOTE);
    expect(rows(section(body, "blocked-paths"))[1]?.[0]).toBe("/a");
    expect(section(body, "traffic")).toContain("<table>");
  });

  test("R42: a refused paths dataset says so; another failure does not", async () => {
    const now = fx.clock.now();
    fx.run({
      dataset: "security_paths",
      outcome: "failed",
      reason: refusedReason("unknown-dataset", now),
    });
    fx.run({ dataset: "security_rules", outcome: "failed", reason: "limits discovery: timeout" });
    const { body } = await get();
    expect(section(body, "blocked-paths")).toContain(UNAVAILABLE_NOTE);
    expect(section(body, "blocked")).toContain(NO_DATA_NOTE);
    expect(section(body, "blocked")).not.toContain(UNAVAILABLE_NOTE);
  });
});

describe("Escaping", () => {
  test("R52: a hostile user agent, rule description and blocked path are text in the parsed document", async () => {
    ruleSeed([{ rule: `Rule ${SCRIPTY}`, perDay: 5 }]);
    seedList("security_path", [{ value: `/x${SCRIPTY}`, perDay: 5 }]);
    seedList("user_agent", [{ value: `Agent ${SCRIPTY}`, perDay: 5 }]);
    const { body } = await get();
    expect(await elementCount(body, "script:not([src])")).toBe(0);
    expect(await elementCount(body, "#blocked th[scope=col] *")).toBe(0);
    for (const id of ["#blocked-paths", "#user-agents"]) {
      expect(await rowHeadElements(body, id)).toEqual({ extra: 0, bars: 1 });
    }
    expect(await textOf(body, "#blocked th[scope=col]")).toContain(ESCAPED);
    expect(await textOf(body, "#blocked-paths th[scope=row]")).toContain(ESCAPED);
    expect(await textOf(body, "#user-agents th[scope=row]")).toContain(ESCAPED);
    // The chart's hover labels carry the rule too, escaped.
    expect(section(body, "blocked")).toMatch(/data-label="[^"]*Rule &lt;script&gt;/);
    expect(section(body, "blocked")).not.toContain("<script");
  });
});
