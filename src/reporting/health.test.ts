import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { isPlanRefusal } from "../collection/limits";
import { NO_DATA_NOTE, UNAVAILABLE_NOTE } from "./breakdowns";
import { rateChecks } from "./checks";
import { NOT_DUE_NOTE } from "./errors";
import { healthCards } from "./health";
import type { ResolvedRange } from "./range";
import type { ReportingStore } from "./read-store";
import { seedBreakdown, seedRules, seedStatuses, seedVitals, seedWatched } from "./seed";
import { type Fixture, fixture, getTabs, refusedReason } from "./test-support";

// The fake clock starts at 2024-01-15T12:00:00Z; the days due of the default range are 2023-12-17
// up to 2024-01-14.
const FROM = new Date("2023-12-17T00:00:00Z");
const TO = new Date("2024-01-14T00:00:00Z");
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

const section = (body: string, id: string): string =>
  new RegExp(`<section id="${id}"[\\s\\S]*?</section>`).exec(body)?.[0] ?? "";

const list = (body: string, title: string): string =>
  new RegExp(`<section class="hl-card hl-list">\\s*<h2>${title}[\\s\\S]*?</section>`).exec(
    body,
  )?.[0] ?? "";

const rowTexts = (markup: string): string[] =>
  [...markup.matchAll(/<li class="hl-row[^"]*">([\s\S]*?)<\/li>/g)].map((m) =>
    (m[1] ?? "")
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );

describe("the served Health tab", () => {
  test("R35: the answers chart has the board's legend and ticks and reads the latest day", async () => {
    seedStatuses(fx.store, { site: SITE, from: FROM, to: TO });
    const errors = section(await health(), "errors");
    for (const label of [
      "Successful (2xx)",
      "Redirected (3xx)",
      "Not found and other client errors (4xx)",
      "Server errors (5xx)",
    ]) {
      expect(errors).toContain(label);
    }
    expect(errors).toMatch(
      /<p class="chart-readout"[^>]*><time datetime="2024-01-13">[^<]*<\/time>: [\d,]+ requests/,
    );
    // The ticks: the first, middle and last day, without the weekday.
    const ticks = /<div class="x-axis">([\s\S]*?)<\/div>/.exec(errors)?.[1] ?? "";
    expect([...ticks.matchAll(/<time datetime="[^"]*">([^<]*)<\/time>/g)].map((m) => m[1])).toEqual(
      ["17 Dec", "1 Jan", "15 Jan"],
    );
    expect(errors).toContain('preserveAspectRatio="none"');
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
    const rows = rowTexts(list(body, "Paths not found"));
    expect(rows.map((r) => r.split(" ")[0])).toEqual(["/n0", "/n1", "/n2", "/n3", "/n4"]);
    expect(rowTexts(list(body, "Paths with server errors"))[0]).toStartWith("/boom ");
  });

  test("R35: nothing stored reads as no data in every list", async () => {
    const body = await health();
    expect(list(body, "Paths not found")).toContain("No data is stored for this range.");
    expect(list(body, "Who is asking")).toContain("No data is stored for this range.");
  });

  test("R37: speed shows each vital with the line where Good ends", async () => {
    seedVitals(fx.store, { site: SITE, from: FROM, to: TO });
    const speed = section(await health(), "speed");
    for (const good of ["2.5 s", "200 ms", "0.1"]) {
      expect(speed).toContain(`Dashed: where Good ends, ${good}`);
    }
    expect(speed.match(/<svg class="hl-spark"/g)).toHaveLength(3);
  });

  test("R42: a site without browser data says so in the speed section", async () => {
    expect(section(await health(), "speed")).toContain("No browser-measured data");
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
    expect(rowTexts(list(body, "Who is asking"))[0]).toStartWith("curl/8.5.0 ");
    const watched = section(body, "watched");
    expect(watched).toContain("Server err.");
    expect(rowTexts(watched)[1]).toStartWith("Feed ");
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
    expect(list(body, "Who is asking")).toContain(`Agent ${ESCAPED}`);
    expect(list(body, "Paths not found")).toContain(`/x${ESCAPED}`);
    expect(list(body, "Paths with server errors")).toContain(`/y${ESCAPED}`);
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
    expect(list(body, "Who is asking")).toContain(UNAVAILABLE_NOTE);
    expect(list(body, "Paths not found")).toContain(NO_DATA_NOTE);
    expect(list(body, "Paths not found")).not.toContain(UNAVAILABLE_NOTE);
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
