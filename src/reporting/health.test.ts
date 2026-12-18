import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { isPlanRefusal } from "../collection/limits";
import { isUnavailable, NO_DATA_NOTE, UNAVAILABLE_NOTE } from "./breakdowns";
import { type CheckId, type RangeFigures, rateChecks, rateDay } from "./checks";
import { NOT_DUE_NOTE } from "./errors";
import { dayStates, type HealthCard, healthCards, renderHeading, splitCards } from "./health";
import type { ResolvedRange } from "./range";
import type { ReportingStore } from "./read-store";
import {
  seedBreakdown,
  seedRules,
  seedStatuses,
  seedTraffic,
  seedVitals,
  seedWatched,
  statusDays,
} from "./seed";
import { type Fixture, fixture, getTabs, refusedReason } from "./test-support";

// The fake clock starts at 2024-01-15T12:00:00Z; the 30 whole days of the default range are 2023-12-16
// up to 2024-01-14 (R333).
const FROM = new Date("2023-12-16T00:00:00Z");
const TO = new Date("2024-01-15T00:00:00Z");
const SITE = "example.com";
const SCRIPTY = `<script>alert(1)</script>"'`;
const ESCAPED = "&lt;script&gt;alert(1)&lt;/script&gt;&quot;&#39;";

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

async function health(
  path = `/site/${SITE}`,
  watchedPaths: { site: string; path: string; label: string }[] = [],
) {
  return (await getTabs(fx.handler({ watchedPaths }), path, ["health"])).body;
}

/** One figure for every day: LCP in seconds, INP in milliseconds, CLS as stored; null is not measured. */
function seedFixed(v: { lcp: number | null; inp: number | null; cls: number | null }) {
  const rows = [];
  const days = [];
  for (let t = FROM.getTime(); t < TO.getTime(); t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10);
    rows.push({
      site: SITE,
      day,
      lcpP75UsUnconfirmed: v.lcp === null ? null : v.lcp * 1_000_000,
      inpP75UsUnconfirmed: v.inp === null ? null : v.inp * 1_000,
      clsP75: v.cls,
      pageLoadP75UsUnconfirmed: null,
      sampled: false,
    });
    days.push({ site: SITE, day, total: 0, sampled: false, complete: true });
  }
  fx.store.writeBrowserVitals("browser_vitals", rows, days, undefined);
}

/** A section of the page by its id: a card while its check is not Good, a folded row (R284) otherwise. */
const section = (body: string, id: string): string =>
  new RegExp(
    `<section id="${id}"[\\s\\S]*?</section>|<details id="${id}"[\\s\\S]*?</details>\\n`,
  ).exec(body)?.[0] ?? "";

/** A card of the checks that are not Good, from its opening tag to the next card or the end of the row. */
const check = (body: string, id: string): string => {
  const start = body.indexOf(`<div id="check-${id}"`);
  if (start < 0) return "";
  const next = body.slice(start + 1).search(/<div id="check-|<section|id="checks-good"/);
  return next < 0 ? body.slice(start) : body.slice(start, start + 1 + next);
};

const list = (body: string, title: string): string =>
  new RegExp(
    `<section class="card[^"]*">\\s*<div class="card-head"><h2>${title}[\\s\\S]*?</section>`,
  ).exec(body)?.[0] ?? "";

const rowTexts = (markup: string): string[] =>
  [...markup.matchAll(/<li class="hl-row[^"]*">([\s\S]*?)<\/li>/g)].map((m) =>
    (m[1] ?? "")
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );

describe("the served Health tab", () => {
  test("R284: the change of data served keeps its arrow and sign and takes no colour", async () => {
    seedTraffic(fx.store, {
      sites: [SITE],
      from: new Date(FROM.getTime() - 60 * 86_400_000),
      to: TO,
    });
    const body = await health();
    const row = /<details id="served"[\s\S]*?<\/summary>/.exec(body)?.[0] ?? "";
    expect(row).toMatch(/<span class="chg chg-flat">[↗↘→] /);
  });

  test("R283: not found and server errors are one chart each, with the worst day above and no stacked chart of all answers", async () => {
    seedStatuses(fx.store, { site: SITE, from: FROM, to: TO });
    const body = await health();
    expect(body).not.toContain('id="errors"');
    expect(body).not.toContain("Answers per day");
    expect(body).not.toContain("bar seg");
    for (const title of ["Pages not found", "Server errors"]) {
      const card = list(body, title);
      expect(card).toContain("share of requests per day");
      expect(card).toMatch(
        /Worst day: <strong><time datetime="\d{4}-\d\d-\d\d">[^<]*<\/time><\/strong>, [\d.]+% of [\d,]+ requests/,
      );
      // The value axis is in percent, with zero written as 0%.
      expect(card).toMatch(
        /<div class="y-axis"><span>[\d.]+%<\/span>[\s\S]*<span>0%<\/span><\/div>/,
      );
      // The chart comes before the list of paths.
      expect(card.indexOf("<svg")).toBeLessThan(
        card.indexOf("hl-rows") < 0 ? Infinity : card.indexOf("hl-rows"),
      );
    }
    // The ticks: the first, middle and last day, without the weekday.
    const ticks =
      /<div class="x-axis">([\s\S]*?)<\/div>/.exec(list(body, "Pages not found"))?.[1] ?? "";
    expect([...ticks.matchAll(/<time datetime="[^"]*">([^<]*)<\/time>/g)].map((m) => m[1])).toEqual(
      ["16 Dec", "31 Dec", "15 Jan"],
    );
  });

  test("R302: the Health tab keeps its charts per day and has no row trend", async () => {
    seedStatuses(fx.store, { site: SITE, from: FROM, to: TO });
    const body = await health();
    expect(body).not.toContain("row-trend");
    expect(body).toContain('class="hl-days"');
  });

  test("R283: each bar takes the colour of its own day against the limits, whatever the check's rating", async () => {
    seedStatuses(fx.store, { site: SITE, from: FROM, to: TO });
    const body = await health();
    for (const [title, warn, bad] of [
      ["Pages not found", 2, 5],
      ["Server errors", 0.4, 1],
    ] as const) {
      const bars = [
        ...list(body, title).matchAll(
          /<rect class="bar[^"]*tone-(\w+)"[^>]*data-label="[^"]*: ~?([\d.]+)%"/g,
        ),
      ].map((m) => ({ tone: m[1], share: Number(m[2]) }));
      expect(bars.length).toBeGreaterThan(0);
      // A share written within a rounding step of a limit could fall either side of it.
      const clear = bars.filter(
        (b) => Math.abs(b.share - warn) > 0.01 && Math.abs(b.share - bad) > 0.01,
      );
      for (const b of clear)
        expect(b.tone).toBe(b.share >= bad ? "bad" : b.share >= warn ? "warn" : "good");
      // On this seed not found rates Warning yet has days above Bad: one colour for all would fail here.
      if (title === "Pages not found")
        expect(new Set(clear.map((b) => b.tone))).toEqual(new Set(["warn", "bad"]));
    }
  });

  test("R281: a vital's line takes the colour of the zone it runs through", async () => {
    // Speed sits above its Bad limit; responsiveness and layout shift between Good and Bad.
    seedFixed({ lcp: 4.8, inp: 420, cls: 0.17 });
    const body = await health();
    for (const [id, zone] of [
      ["speed", "bad"],
      ["responsiveness", "warn"],
      ["visualStability", "warn"],
    ] as const) {
      const card = check(body, id);
      expect(card).not.toContain('<path class="hl-line" ');
      const copy = new RegExp(
        `<clipPath id="([^"]+)"><rect x="0" y="([-\\d.]+)" width="\\d+" height="([\\d.]+)"/></clipPath><path class="hl-line z-${zone}" clip-path="url\\(#\\1\\)" d="([^"]+)"`,
      ).exec(card);
      expect(copy).not.toBeNull();
      const [, , top, height, d] = copy ?? [];
      // Every point of the line lies inside the clip of the copy coloured for its zone.
      const ys = [...(d ?? "").matchAll(/[ML][\d.]+ ([\d.]+)/g)].map((m) => Number(m[1]));
      expect(ys.length).toBeGreaterThan(0);
      for (const y of ys) {
        expect(y).toBeGreaterThan(Number(top));
        expect(y).toBeLessThan(Number(top) + Number(height));
      }
    }
  });

  test("R283: the days not yet collected are dotted boxes and a day without requests is a gap", async () => {
    seedStatuses(fx.store, { site: SITE, from: FROM, to: TO, missingDays: ["2024-01-10"] });
    const card = list(await health(), "Pages not found");
    expect(card).toMatch(/<rect class="pending"/);
    expect(card.match(/<rect class="gap"/g)).toHaveLength(1);
  });

  test("R283: a limit is drawn and named in the legend under the chart only when it is within the scale", async () => {
    seedStatuses(fx.store, { site: SITE, from: FROM, to: TO });
    const body = await health();
    for (const title of ["Pages not found", "Server errors"]) {
      const card = list(body, title);
      const legend = /<ul class="legend">[\s\S]*?<\/ul>/.exec(card)?.[0] ?? "";
      const named = [
        ...legend.matchAll(
          /<li><span class="dot k-lim-(warn|bad)"><\/span>(Warning|Bad) from ([\d.]+)%<\/li>/g,
        ),
      ];
      // Every limit drawn is named, and every limit named is drawn.
      expect(named.length).toBe(card.match(/<line class="limit /g)?.length ?? 0);
      expect(named.length).toBeGreaterThan(0);
      expect(card.indexOf('<ul class="legend">')).toBeGreaterThan(card.indexOf("</svg>"));
    }
    const notFound = list(body, "Pages not found");
    expect(notFound).toContain("Warning from 2%");
    expect(notFound).toContain("Bad from 5%");
  });

  test("R283: the total of requests in the range is stated above the two charts", async () => {
    seedStatuses(fx.store, { site: SITE, from: FROM, to: TO });
    const body = await health();
    const at = body.indexOf(
      'requests in the range<span class="visually-hidden"> · every count per day is in the figures table</span>',
    );
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(body.indexOf('class="hl-pair"'));
  });

  test("R35: the 404 and the 5xx lists rank paths by count, five rows at most", async () => {
    seedBreakdown(fx.store, {
      site: SITE,
      breakdown: "path_404",
      from: FROM,
      to: TO,
      values: Array.from({ length: 8 }, (_, i) => ({ value: `/n${i}`, perDay: 10 - i })),
    });
    seedBreakdown(fx.store, {
      site: SITE,
      breakdown: "path_5xx",
      from: FROM,
      to: TO,
      values: [{ value: "/boom", perDay: 2 }],
    });
    const body = await health();
    const rows = rowTexts(list(body, "Pages not found"));
    expect(rows.map((r) => r.split(" ")[0])).toEqual(["/n0", "/n1", "/n2", "/n3", "/n4"]);
    expect(rowTexts(list(body, "Server errors"))[0]).toStartWith("/boom Requests: ");
    // WCAG 1.3.1: each figure is read with its column name, so the visual head row is hidden from readers.
    expect(list(body, "Pages not found")).toContain(
      '<li class="hl-row hl-cap col-head" aria-hidden="true">',
    );
  });

  test("R35: nothing stored reads as no data in every list", async () => {
    const body = await health();
    expect(list(body, "Pages not found")).toContain("No data is stored for this range.");
    expect(section(body, "agents")).toContain("No data is stored for this range.");
  });

  test("R281: a vital that is not Good has its line with the Good band and the Bad limit named beside the plot; the Speed card is gone", async () => {
    seedFixed({ lcp: 4.8, inp: 420, cls: 0.17 });
    const body = await health();
    expect(body).not.toContain('id="speed"');
    for (const [id, bad, good] of [
      ["speed", "4 s", "2.5 s"],
      ["responsiveness", "500 ms", "200 ms"],
      ["visualStability", "0.25", "0.1"],
    ] as const) {
      const card = check(body, id);
      expect(card).toContain('class="hl-spark"');
      expect(card).toContain(`>Bad above ${bad}</text>`);
      expect(card).toContain(`>Good up to ${good}</text>`);
      expect(card).toContain('class="hl-band"');
      expect(card).toContain('class="hl-limit"');
    }
  });

  test("R281: a Good check in the Good list has no line", async () => {
    seedFixed({ lcp: 1.2, inp: 90, cls: 0.02 });
    const body = await health();
    expect(body).not.toContain("hl-spark");
    expect(body).not.toContain("hl-gutter");
  });

  test("R42: a site without browser data has no line and no Speed card", async () => {
    const body = await health();
    expect(body).not.toContain('id="speed"');
    expect(body).not.toContain("hl-spark");
  });

  test("R36: blocked rules, user agents and watched paths are listed", async () => {
    seedRules(fx.store, {
      site: SITE,
      from: FROM,
      to: TO,
      rules: [{ rule: "Rule A", perDay: 5 }],
    });
    seedBreakdown(fx.store, {
      site: SITE,
      breakdown: "user_agent",
      from: FROM,
      to: TO,
      values: [{ value: "curl/8.5.0", perDay: 3 }],
    });
    seedWatched(fx.store, { site: SITE, pattern: "/feed.xml", from: FROM, to: TO });
    const body = await health(`/site/${SITE}`, [{ site: SITE, path: "/feed.xml", label: "Feed" }]);
    expect(rowTexts(section(body, "blocked"))[0]).toStartWith("Rule A ");
    expect(rowTexts(section(body, "agents"))[0]).toStartWith("curl/8.5.0 ");
    const watched = section(body, "watched");
    expect(watched).toContain("Server errors");
    // R36 (amended): a watched path reads as its path, not its label.
    expect(rowTexts(watched)[0]).toStartWith("/feed.xml Successful: ");
    // R36: the column heads are read with each figure, so the visual head row is hidden from readers.
    expect(watched).toContain('<li class="hl-row hl-wrow hl-cap col-head" aria-hidden="true">');
    expect(watched).not.toContain(">Feed<");
  });

  test("R284: watched paths and blocked requests are rows while their check is Good and open sections otherwise; who is asking and data served are always rows", async () => {
    seedRules(fx.store, { site: SITE, from: FROM, to: TO, rules: [{ rule: "Rule A", perDay: 5 }] });
    seedWatched(fx.store, { site: SITE, pattern: "/feed.xml", from: FROM, to: TO });
    const body = await health(`/site/${SITE}`, [{ site: SITE, path: "/feed.xml", label: "Feed" }]);
    const good = (id: string) => body.includes(`<li id="check-${id}" class="hl-grow">`);
    for (const id of ["watched", "blocked"]) {
      expect(body.includes(`<details id="${id}" class="hl-fold">`)).toBe(good(id));
      expect(body.includes(`<section id="${id}"`)).toBe(!good(id));
    }
    for (const id of ["agents", "served"]) {
      expect(body).not.toContain(`<section id="${id}"`);
    }
    // Each row is a details with its one figure in the summary: it opens without script.
    const rows = [
      ...body.matchAll(
        /<details id="(\w+)" class="hl-fold">\s*<summary class="hl-fold-head">(.*?)<\/summary>/g,
      ),
    ];
    expect(rows.length).toBeGreaterThanOrEqual(2);
    for (const [, , head] of rows) expect(head).toContain('class="hl-fold-figure"');
  });

  test("R284: a section with nothing stored is a row whose figure says no data", async () => {
    const body = await health();
    expect(section(body, "agents")).toContain('<span class="hl-fold-figure">no data</span>');
    expect(section(body, "agents")).toContain("No data is stored for this range.");
  });

  test("R285: who is asking names agents in words, marks crawlers, shows people against crawlers with both shares and keeps the full strings", async () => {
    const chrome =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
    const bot = "Mozilla/5.0 (compatible; ExampleBot/2.1; +https://crawler.example/bot)";
    seedBreakdown(fx.store, {
      site: SITE,
      breakdown: "user_agent",
      from: FROM,
      to: TO,
      values: [
        { value: chrome, perDay: 90 },
        { value: bot, perDay: 10 },
      ],
    });
    const who = section(await health(), "agents");
    expect(who).toContain('<span class="hl-fold-figure">90% people, 10% crawlers</span>');
    expect(who).toContain("People <strong>90%</strong>");
    expect(who).toContain("Crawlers <strong>10%</strong>");
    expect(who.match(/class="share-bar"/g)).toHaveLength(1);
    expect(rowTexts(who)[0]).toStartWith("Chrome on Windows ");
    expect(rowTexts(who)[1]).toStartWith("ExampleBot crawler ");
    // The full strings stay reachable, in a details of their own.
    const raw = /<details class="hl-raw">[\s\S]*?<\/details>/.exec(who)?.[0] ?? "";
    expect(raw).toContain(chrome);
    expect(raw).toContain("+https://crawler.example/bot");
  });

  test("R52: a hostile rule, user agent and path are text in the served lists", async () => {
    seedRules(fx.store, {
      site: SITE,
      from: FROM,
      to: TO,
      rules: [{ rule: `Rule ${SCRIPTY}`, perDay: 5 }],
    });
    for (const [breakdown, value] of [
      ["user_agent", `Agent ${SCRIPTY}`],
      ["path_404", `/x${SCRIPTY}`],
      ["path_5xx", `/y${SCRIPTY}`],
    ] as const) {
      seedBreakdown(fx.store, {
        site: SITE,
        breakdown,
        from: FROM,
        to: TO,
        values: [{ value, perDay: 5 }],
      });
    }
    const body = await health();
    expect(body).not.toMatch(/<script(?![^>]* src=)/);
    expect(section(body, "blocked")).toContain(`Rule ${ESCAPED}`);
    expect(section(body, "agents")).toContain(`Agent ${ESCAPED}`);
    // R166: the whole agent is the row's tooltip, escaped like its text.
    expect(section(body, "agents")).toContain(`title="Agent ${ESCAPED}">Agent ${ESCAPED}<`);
    expect(list(body, "Pages not found")).toContain(`/x${ESCAPED}`);
    expect(list(body, "Server errors")).toContain(`/y${ESCAPED}`);
  });

  test("R41: a sampled day and a sampled list are marked as estimates", async () => {
    seedStatuses(fx.store, { site: SITE, from: FROM, to: TO, sampledDays: ["2024-01-05"] });
    seedBreakdown(fx.store, {
      site: SITE,
      breakdown: "path_404",
      from: FROM,
      to: TO,
      values: [{ value: "/a", perDay: 2 }],
      sampled: true,
    });
    const body = await health();
    expect(rowTexts(list(body, "Pages not found"))[0]).toStartWith("/a Requests: ~");
    expect(rowTexts(list(body, "Pages not found"))[0]).toEndWith("(estimate)");
    expect(body).toContain("Estimates are marked");
  });

  test("R41: a sampled day on a share chart is an estimate in its bar, its reading and its figures table", async () => {
    seedStatuses(fx.store, { site: SITE, from: FROM, to: TO, sampledDays: ["2024-01-05"] });
    const body = await health();
    for (const title of ["Pages not found", "Server errors"]) {
      const card = list(body, title);
      expect(card).toMatch(/data-label="[^"]*5 Jan[^"]*: ~[\d.]+% \(estimate\)/);
      expect(card).toMatch(/<td data-label="Share of requests">~[\d.]+% \(estimate\)<\/td>/);
    }
    expect(list(body, "Pages not found").match(/<rect class="bar estimate[ "]/g)).toHaveLength(1);
  });

  test("R41: the worst day line carries ~ when that day is sampled", async () => {
    seedStatuses(fx.store, { site: SITE, from: FROM, to: TO });
    const worst = /Worst day: <strong><time datetime="(\d{4}-\d\d-\d\d)">/.exec(
      list(await health(), "Pages not found"),
    )?.[1];
    expect(worst).toBeDefined();
    fx.close();
    fx = fixture();
    seedStatuses(fx.store, { site: SITE, from: FROM, to: TO, sampledDays: [worst ?? ""] });
    expect(list(await health(), "Pages not found")).toMatch(/<\/strong>, ~[\d.]+% of /);
  });

  test("R39: a missing day is a gap in the chart and a day that is not complete makes the list partial", async () => {
    const seed = { site: SITE, from: FROM, to: TO, missingDays: ["2024-01-10"] };
    seedStatuses(fx.store, seed);
    seedBreakdown(fx.store, {
      site: SITE,
      breakdown: "path_404",
      from: FROM,
      to: TO,
      values: [{ value: "/a", perDay: 2 }],
      incompleteDays: ["2024-01-10"],
    });
    const body = await health();
    // The missing day is a gap box, not a bar.
    expect(list(body, "Pages not found").match(/<rect class="gap"/g)).toHaveLength(1);
    expect(statusDays(seed)).not.toContain("2024-01-10");
    expect(rowTexts(list(body, "Pages not found"))[0]).toEndWith("(incomplete)");
  });

  test("R42: a refused metric has no line and the others keep theirs", async () => {
    seedFixed({ lcp: 4.8, inp: null, cls: 0.17 });
    fx.run({ dataset: "browser_vitals", reason: "INP unavailable: field not offered" });
    const body = await health();
    expect(check(body, "responsiveness")).not.toContain("hl-spark");
    expect(check(body, "speed")).toContain("hl-spark");
    expect(check(body, "visualStability")).toContain("hl-spark");
  });

  test("R52: a hostile watched label and pattern are text in the served table", async () => {
    seedWatched(fx.store, { site: SITE, pattern: "/feed", from: FROM, to: TO });
    const hostile = `/x${SCRIPTY}`;
    seedWatched(fx.store, { site: SITE, pattern: hostile, from: FROM, to: TO });
    const body = await health(`/site/${SITE}`, [
      { site: SITE, path: "/feed", label: `Feed ${SCRIPTY}` },
      { site: SITE, path: hostile, label: "Hostile" },
    ]);
    const watched = section(body, "watched");
    expect(watched).not.toContain("Feed ");
    expect(watched).toContain(`>/x${ESCAPED}<`);
    expect(watched).toContain(`title="/x${ESCAPED}"`);
    expect(body).not.toMatch(/<script(?![^>]* src=)/);
  });

  test("R36: nothing stored reads as no data in the blocked list", async () => {
    expect(section(await health(), "blocked")).toContain(NO_DATA_NOTE);
  });

  test("R40: a range with no whole day due says so in the blocked list", async () => {
    const blocked = section(await health(`/site/${SITE}?range=24h`), "blocked");
    expect(blocked).toContain(NOT_DUE_NOTE);
    expect(blocked).not.toContain(NO_DATA_NOTE);
  });

  test("R42: a blocked list whose latest run was refused says the plan lacks it; another failure does not", async () => {
    const now = fx.clock.now();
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
    fx.run({ dataset: "daily_paths_404", outcome: "failed", reason: "limits discovery: timeout" });
    const body = await health();
    expect(section(body, "blocked")).toContain(UNAVAILABLE_NOTE);
    expect(section(body, "agents")).toContain(UNAVAILABLE_NOTE);
    expect(list(body, "Pages not found")).toContain(NO_DATA_NOTE);
    expect(list(body, "Pages not found")).not.toContain(UNAVAILABLE_NOTE);
  });

  test("R42: the reasons collection writes for a refused dataset are the ones reporting detects", () => {
    const now = fx.clock.now();
    for (const kind of [
      "disabled",
      "field-unavailable",
      "unknown-dataset",
      "no-history",
    ] as const) {
      expect(isPlanRefusal(refusedReason(kind, now))).toBe(true);
    }
    expect(isPlanRefusal("limits discovery: timeout")).toBe(false);
    expect(isPlanRefusal(null)).toBe(false);
  });

  test("R217: plan refusals and unavailable notes are read with a leading code and without one", () => {
    const now = fx.clock.now();
    const withCode = refusedReason("disabled", now);
    expect(withCode).toMatch(/^V214 /);
    const legacy = withCode.replace(/^V\d{3} /, "");
    expect(legacy).not.toMatch(/^V\d{3}/);
    expect(isPlanRefusal(withCode)).toBe(true);
    expect(isPlanRefusal(legacy)).toBe(true);
    expect(isPlanRefusal("V200 limits discovery: no answer within 30 s")).toBe(false);
    expect(isPlanRefusal("limits discovery: no answer within 30 s")).toBe(false);
    const note = "example.com: unavailable (no plan)";
    for (const reason of [note, `V205 ${note}`, `x; ${note}`, `V205 x; ${note}`]) {
      expect(isUnavailable(reason, "example.com")).toBe(true);
      expect(isUnavailable(reason, "blog.example.com")).toBe(false);
    }
  });
});

describe("the figure of a card", () => {
  const range = {
    start: new Date("2024-01-01T00:00:00Z"),
    end: new Date("2024-01-31T00:00:00Z"),
    resolution: "day",
    previous: null,
  } as ResolvedRange;
  const cards = (figures: Parameters<typeof rateChecks>[0]) =>
    Object.fromEntries(
      healthCards({} as ReportingStore, SITE, range, new Date(), figures, rateChecks(figures)).map(
        (c) => [c.id, c],
      ),
    );

  const PER = 1_000_000;
  const empty: RangeFigures = {
    status: null,
    blocked: null,
    speed: null,
    cache: null,
    collection: { missing: 0, first: null },
  };
  /** The figures that give one check the value alone (a share in percent, or a median). */
  const figuresFor = (id: CheckId, value: number): RangeFigures => {
    const n = (value / 100) * PER;
    switch (id) {
      case "errors":
        return {
          ...empty,
          status: { days: [{ day: "2000-01-01", requests: PER, serverErrors: n }] },
        };
      case "notFound":
        return { ...empty, notFound: { requests: PER, notFoundCount: n } };
      case "blocked":
        return { ...empty, blocked: { requests: PER, blocked: n } };
      case "cache":
        return { ...empty, cache: { requests: PER, cached: n } };
      case "speed":
        return { ...empty, speed: { median: value } };
      case "responsiveness":
        return { ...empty, inp: { median: value } };
      default:
        return { ...empty, cls: { median: value } };
    }
  };
  const cardOf = (id: CheckId, value: number) => {
    const figures = figuresFor(id, value);
    const checks = rateChecks(figures);
    return {
      card: healthCards({} as ReportingStore, SITE, range, new Date(), figures, checks).find(
        (c) => c.id === id,
      ),
      own: checks.find((c) => c.id === id)?.rating,
    };
  };
  const ratingOf = (id: CheckId, value: number) =>
    rateChecks(figuresFor(id, value)).find((c) => c.id === id)?.rating;

  test("R166: the value a card shows, rated again with the same thresholds, gives the card's own state", () => {
    const limits: Record<string, number[]> = {
      notFound: [2, 5],
      errors: [0.4, 1],
      blocked: [5],
      cache: [45],
      speed: [2.5, 4],
      responsiveness: [200, 500],
      visualStability: [0.1, 0.25],
    };
    const offsets = [-0.05, -0.02, -0.005, -0.001, -0.0001, 0, 0.0001, 0.001, 0.005, 0.02, 0.05];
    let checked = 0;
    for (const [id, edges] of Object.entries(limits)) {
      for (const edge of edges) {
        for (const r of offsets) {
          const value = edge * (1 + r);
          const { card, own } = cardOf(id as CheckId, value);
          expect(card?.rating).toBe(own);
          const shown = Number.parseFloat(card?.value ?? "");
          expect(`${id} ${value} shows ${card?.value}: ${ratingOf(id as CheckId, shown)}`).toBe(
            `${id} ${value} shows ${card?.value}: ${own}`,
          );
          checked++;
        }
      }
    }
    expect(checked).toBe(12 * 11);
  });

  test("R166: the examples of the rounding", () => {
    expect(cardOf("notFound", 1.96).card?.value).toBe("1.9%");
    expect(cardOf("notFound", 4.96).card?.value).toBe("4.9%");
    expect(cardOf("errors", 0.39).card?.value).toBe("0.3%");
    expect(cardOf("errors", 0.96).card?.value).toBe("0.9%");
    expect(cardOf("speed", 2.54).card?.value).toBe("2.6 s");
  });

  test("R166: a Warning card never shows a value on the Good side of its limit", () => {
    const base = { status: null, blocked: null, collection: { missing: 0, first: null } };
    const warned = cards({
      ...base,
      speed: { median: 2.54 },
      inp: { median: 200.2 },
      cls: { median: 0.104 },
      cache: { requests: 1000, cached: 449 },
    });
    expect(warned.speed?.rating).toBe("warn");
    expect(warned.speed?.value).toBe("2.6 s");
    expect(warned.responsiveness?.value).toBe("201 ms");
    expect(warned.visualStability?.value).toBe("0.11");
    expect(warned.cache?.rating).toBe("warn");
    expect(warned.cache?.value).toBe("44%");
    // A Good card rounds to the nearest.
    const good = cards({ ...base, speed: { median: 2.44 }, cache: null });
    expect(good.speed?.value).toBe("2.4 s");
  });
});

describe("the Health tab's heading, legend and cards", () => {
  const rated = (ratings: readonly string[]) =>
    ratings.map((rating) => ({ rating }) as unknown as HealthCard);
  const text = (cards: readonly string[]) =>
    renderHeading(rated(cards))
      .toString()
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  test("R280: the heading counts every state, worst first, and names no date", () => {
    const heading = text(["bad", "bad", "warn", "warn", "good", "good", "good", "good"]);
    expect(heading).toBe("Health 2 bad 2 warnings · 4 good");
    expect(text(["warn", "good"])).toBe("Health 1 warning 1 good");
    expect(text(["bad", "good"])).not.toContain("warning");
    expect(text(["good", "good"])).toBe("Health 2 good");
    expect(text(["good", "none"])).toBe("Health 1 good · 1 not measured");
    expect(heading).not.toContain("2024");
  });

  test("R280: checks that are not Good come first, Bad before Warning, each in the order of the board", () => {
    const card = (id: string, rating: string) => ({ id, rating }) as unknown as HealthCard;
    const split = splitCards([
      card("notFound", "warn"),
      card("errors", "good"),
      card("speed", "bad"),
      card("responsiveness", "none"),
      card("visualStability", "warn"),
      card("cache", "good"),
      card("blocked", "bad"),
    ]);
    expect(split.attention.map((c) => c.id)).toEqual([
      "speed",
      "blocked",
      "notFound",
      "visualStability",
      "responsiveness",
    ]);
    expect(split.good.map((c) => c.id)).toEqual(["errors", "cache"]);
  });

  test("R280: with every check Good there are no cards, and with none Good no list", () => {
    const card = (rating: string) => ({ id: "cache", rating }) as unknown as HealthCard;
    const all = splitCards([card("good"), card("good")]);
    expect(all.attention).toEqual([]);
    expect(all.good).toHaveLength(2);
    const none = splitCards([card("bad"), card("warn")]);
    expect(none.good).toEqual([]);
    expect(none.attention.map((c) => c.rating)).toEqual(["bad", "warn"]);
  });

  test("R36: the watched table spells its headers out", async () => {
    seedWatched(fx.store, { site: SITE, pattern: "/feed.xml", from: FROM, to: TO });
    const body = await health(`/site/${SITE}`, [{ site: SITE, path: "/feed.xml", label: "Feed" }]);
    expect(section(body, "watched")).not.toContain("err.");
  });
});

describe("the state of one day of a check", () => {
  test("R282: a day is rated by the limits of its check, Good below and Bad at or above the Bad limit", () => {
    const share = (id: "errors" | "notFound", count: number) =>
      rateDay(id, { requests: 1000, count });
    expect(share("errors", 3)).toBe("good");
    expect(share("errors", 4)).toBe("warn");
    expect(share("errors", 9)).toBe("warn");
    expect(share("errors", 10)).toBe("bad");
    expect(share("notFound", 19)).toBe("good");
    expect(share("notFound", 20)).toBe("warn");
    expect(share("notFound", 50)).toBe("bad");
    expect(rateDay("speed", { value: 2.5 })).toBe("good");
    expect(rateDay("speed", { value: 2.6 })).toBe("warn");
    expect(rateDay("speed", { value: 4.1 })).toBe("bad");
    expect(rateDay("responsiveness", { value: 200 })).toBe("good");
    expect(rateDay("responsiveness", { value: 201 })).toBe("warn");
    expect(rateDay("responsiveness", { value: 501 })).toBe("bad");
    expect(rateDay("visualStability", { value: 0.1 })).toBe("good");
    expect(rateDay("visualStability", { value: 0.11 })).toBe("warn");
    expect(rateDay("visualStability", { value: 0.26 })).toBe("bad");
  });

  test("R282: a day without data has no state, and a check without figures per day has none", () => {
    expect(rateDay("errors", null)).toBeNull();
    expect(rateDay("errors", { requests: 0, count: 0 })).toBeNull();
    expect(rateDay("cache", { requests: 100, count: 1 })).toBeNull();
    expect(rateDay("blocked", { value: 1 })).toBeNull();
  });

  test("R282: the days of a range take their state from the stored figures, none where nothing is stored", () => {
    seedStatuses(fx.store, { site: SITE, from: FROM, to: TO, missingDays: ["2023-12-20"] });
    seedVitals(fx.store, { site: SITE, from: FROM, to: TO, emptyDays: ["2023-12-21"] });
    const window = { from: "2023-12-16", to: "2024-01-15", due: 30 };
    const days = dayStates(fx.reading, SITE, window);
    for (const id of ["errors", "speed", "responsiveness", "visualStability"] as const) {
      const states = days.get(id) ?? [];
      expect(states).toHaveLength(30);
      expect(states.filter((s) => s === null)).toHaveLength(1);
      expect(states[id === "errors" ? 4 : 5]).toBeNull();
      expect(states[0]).not.toBeNull();
    }
    expect(days.has("cache")).toBe(false);
    expect(dayStates(fx.reading, SITE, { ...window, due: 0 }).size).toBe(0);
  });
});
