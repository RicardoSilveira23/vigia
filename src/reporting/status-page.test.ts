import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DATASETS } from "../collection";
import { HOUR_MS } from "../collection/window";
import { CATALOGUE } from "../errors/catalogue";
import { coded } from "../errors/reason";
import { escapeHtml } from "./escape";
import { formatSize } from "./status";
import { type Fixture, fixture, HOSTILE, hours, request } from "./test-support";

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

const KINDS = ["hourly_totals", "daily_paths"] as const;
const stamp = (iso: string, text: string) => `<time datetime="${iso}">${text}</time>`;

/** The hourly rows of example.com that leave no gap at the fake clock's 12:00. */
function storeWholeHours(): void {
  fx.store.writeHourly(
    hours("example.com", "2024-01-10T00:00:00Z", "2024-01-15T11:00:00Z"),
    undefined,
  );
}

/** The status page of a store with no site to hold rows for, over the given kinds of data. */
async function status(datasets: readonly string[] = KINDS, path = "/status"): Promise<string> {
  return fx.handler({ sites: [], datasets })(request(path)).text();
}

function runAll(
  names: readonly string[],
  overrides: { outcome?: "ok" | "failed"; reason?: string } = {},
) {
  for (const dataset of names) fx.run({ dataset, ...overrides });
}

const band = (body: string) => /<header class="band top">[\s\S]*?<\/header>/.exec(body)?.[0] ?? "";
const lead = (body: string) => /<div class="status-lead">[\s\S]*?<\/div>/.exec(body)?.[0] ?? "";
const heading = (body: string) =>
  // The words are one span beside the dot, so the heading's gap never splits them around a time.
  /^<span>([\s\S]*)<\/span>$/.exec(
    (/<h1>([\s\S]*?)<\/h1>/.exec(body)?.[1] ?? "").replace(/<svg[\s\S]*?<\/svg>/, ""),
  )?.[1] ?? "";
const section = (body: string, id: string) =>
  new RegExp(`<section class="st-sec" aria-labelledby="${id}">[\\s\\S]*?</section>`).exec(
    body,
  )?.[0] ?? "";
/** The rows of a section as text: name, sub line and value, split by " | ". */
function rows(body: string, id: string): string[] {
  const part = section(body, id)
    .replace(/<details>[\s\S]*?<summary>/, "")
    .replace(/<\/summary>[\s\S]*?<\/details>/, "");
  return [...part.matchAll(/<(?:li|summary)[^>]*>([\s\S]*?)<\/(?:li|summary)>/g)].map((m) =>
    [
      ...(m[1] ?? "").matchAll(
        /<span class="st-(?:name|sub|value)">([\s\S]*?)<\/span>(?=<span class="st-|<\/span>|$)/g,
      ),
    ]
      .map((s) => (s[1] ?? "").replace(/<[^>]*>/g, ""))
      .join(" | "),
  );
}

describe("Collection status, the band (frame H7)", () => {
  test("R47, R140: all well: the state with its dot, the last run and the next, as times of day", async () => {
    runAll(KINDS);
    const body = await status();
    const top = band(body);
    expect(top).toContain(lead(body));
    expect(heading(body)).toBe("Collecting normally");
    expect(lead(body)).toContain('<svg class="state good"');
    expect(lead(body)).toContain(
      `<p>Last run ${stamp("2024-01-15T12:00Z", "12:00")}, next at ${stamp("2024-01-15T13:00Z", "13:00")}</p>`,
    );
    expect(top).toMatch(
      /<div class="bar">\s*<a class="brand wide" href="\/">.*?Vigia<\/span><\/a>\s*<span class="slash wide" aria-hidden="true">\/<\/span>\s*<span class="where wide">Collection status<\/span>/s,
    );
  });

  test("R47: with no run at all the state says so, and no time is made up", async () => {
    const body = await status();
    expect(heading(body)).toBe("Nothing has been collected yet");
    expect(lead(body)).toContain("No run has copied anything from Cloudflare yet");
    expect(lead(body)).not.toContain("next");
  });

  test("R47: a last copy over two hours old says collection has stopped", async () => {
    runAll(KINDS);
    await fx.clock.sleep(3 * HOUR_MS);
    const body = await status();
    expect(heading(body)).toBe("Collection has stopped");
    expect(lead(body)).toContain(`<p>Last run ${stamp("2024-01-15T12:00Z", "12:00")}</p>`);
  });

  test("R368: when the newest hourly run failed, the heading names its time and the line when the figures are from", async () => {
    runAll(KINDS);
    await fx.clock.sleep(HOUR_MS);
    fx.run({ dataset: "hourly_totals", outcome: "failed", reason: coded("V204", "x") });
    const body = await status();
    expect(heading(body)).toBe(`The ${stamp("2024-01-15T13:00Z", "13:00")} run failed`);
    expect(lead(body)).toContain('<svg class="state bad"');
    expect(lead(body)).toContain(
      `<p>Figures from ${stamp("2024-01-15T12:00Z", "12:00")}, next try at ${stamp("2024-01-15T14:00Z", "14:00")}</p>`,
    );
    // The page says it in its own words: no notice tile and no outside address here.
    expect(body).not.toContain('class="run-failed"');
    expect(body).not.toMatch(/https?:/);
  });

  test("R130: a kind that never ran or whose last run failed is the heading, worst first", async () => {
    fx.run({ dataset: "hourly_totals" });
    fx.run({ dataset: "zone_daily", outcome: "failed", reason: "limits discovery: rate limited" });
    const body = await status(["hourly_totals", "daily_paths", "zone_daily"]);
    expect(heading(body)).toBe("Pages: not collected yet and 1 more");
    expect(lead(body)).toContain('<svg class="state warn"');
  });

  test("R130: the heading names the worst problem: a failed run before missing data", async () => {
    fx.store.writeHourly(
      hours("example.com", "2024-01-10T00:00:00Z", "2024-01-15T11:00:00Z", [
        "2024-01-12T05:00:00Z",
      ]),
      undefined,
    );
    fx.run({ dataset: "hourly_totals" });
    const page = (names: readonly string[]) =>
      fx
        .handler({ sites: ["example.com"], datasets: names })(request("/status"))
        .text();
    expect(heading(await page(["hourly_totals"]))).toBe(
      "Visits, page views, requests, data served: 1 hour missing",
    );
    fx.run({ dataset: "zone_daily", outcome: "failed", reason: "x" });
    expect(heading(await page(["hourly_totals", "zone_daily"]))).toBe(
      "Totals for the whole zone: the last run failed and 1 more",
    );
  });
});

describe("Collection status, the store (frame H7)", () => {
  test("R47: the rows: sites, stored since in UTC days, store size, runs in 30 days with how many failed", async () => {
    runAll(KINDS);
    storeWholeHours();
    const body = await fx.handler({ datasets: KINDS })(request("/status")).text();
    const found = rows(body, "st-store");
    expect(found[0]).toBe("Sites | 2");
    expect(found[1]).toBe("Stored since | every day is a UTC day | 10 Jan 2024");
    expect(found[2]).toMatch(/^Store size \| \d+(\.\d)? (B|kB|MB|GB)$/);
    expect(found[3]).toBe("Runs in 30 days | none failed | 1");
    expect(found[4]).toMatch(/^Kinds of data \| .+ \| 2$/);
  });

  test("R47: the store size reads in decimal units, and is left out when the file cannot be read", async () => {
    expect(formatSize(212_000_000)).toBe("212 MB");
    expect(formatSize(1_540_000)).toBe("1.5 MB");
    expect(formatSize(999)).toBe("999 B");
    runAll(KINDS);
    const unreadable = new Proxy(fx.reading, {
      get: (target, key) =>
        key === "storeSize" ? () => null : (Reflect.get(target, key) as unknown),
    });
    const body = await fx.handler({ store: unreadable })(request("/status")).text();
    expect(body).not.toContain("Store size");
    expect(body).toContain("Runs in 30 days");
  });

  test("R129, R130: the kinds of data are one row that opens in place, without script, into a row per kind", async () => {
    runAll(KINDS);
    const body = await status();
    const fold = /<li class="st-fold"><details>[\s\S]*?<\/details><\/li>/.exec(body)?.[0] ?? "";
    expect(fold).toContain("<summary>");
    expect(fold).toContain('<svg class="chev"');
    expect(fold).toContain(
      `<li><span class="st-what"><span class="st-name">Visits, page views, requests, data served</span><span class="st-sub">Hourly</span></span><span class="st-value">${stamp("2024-01-15T12:00Z", "12:00")}</span></li>`,
    );
    expect(fold).toContain(
      `<li><span class="st-what"><span class="st-name">Pages</span><span class="st-sub">Daily</span></span><span class="st-value">${stamp("2024-01-15", "15 Jan")}</span></li>`,
    );
  });

  test("R130: a kind behind is said on the fold and on its own row", async () => {
    fx.run({ dataset: "hourly_totals" });
    const one = await status(["hourly_totals", "daily_paths"]);
    expect(rows(one, "st-store").at(-1)).toBe("Kinds of data | Pages: not collected yet | 2");
    expect(one).toContain(
      '<span class="st-name">Pages</span><span class="st-sub">Daily, not collected yet</span></span><span class="st-value">never</span>',
    );
    fx.run({ dataset: "zone_daily", outcome: "failed", reason: "x" });
    const two = await status(["hourly_totals", "daily_paths", "zone_daily"]);
    expect(rows(two, "st-store").at(-1)).toBe("Kinds of data | 2 not up to date | 3");
  });

  test("R129: a kind is named in words, never by its stored name", async () => {
    const names = DATASETS.map((d) => d.name);
    runAll(names);
    fx.run({ dataset: "never_run", outcome: "failed", reason: "x" });
    const body = await status([...names, "never_run"]);
    const main = /<main[^>]*>([\s\S]*)<\/main>/.exec(body)?.[1] ?? "";
    for (const name of [...names, "never_run"]) expect(main).not.toContain(name);
    for (const word of ["Referrers", "Speed", "Blocked or challenged requests", "Watched paths"]) {
      expect(main).toContain(word);
    }
  });

  test("R129, R130: a kind the plan refuses is not a failure; its row says for which site and why", async () => {
    storeWholeHours();
    for (const reason of [
      "V214 daily_paths cannot be queried: disabled",
      "daily_paths cannot be queried: disabled",
    ]) {
      fx.close();
      fx = fixture();
      storeWholeHours();
      for (let i = 0; i < 3; i++) {
        fx.run({ dataset: "hourly_totals" });
        fx.run({ dataset: "daily_paths", outcome: "failed", reason });
      }
      const handler = fx.handler({ sites: ["example.com"], datasets: KINDS });
      const body = await handler(request("/status")).text();
      expect(heading(body)).toBe("Collecting normally");
      expect(body).toContain("the Cloudflare plan does not provide pages for example.com");
      expect(rows(body, "st-store")).toContain("Runs in 30 days | none failed | 3");
      expect(rows(body, "st-failed")).toEqual(["No run failed"]);
    }
  });

  test("R129: a browser kind a site lacks says it needs Web Analytics there, and still counts as up to date", async () => {
    storeWholeHours();
    fx.run({ dataset: "hourly_totals" });
    fx.run({
      dataset: "browser_referrers",
      reason: "example.com: unavailable (the plan does not provide it)",
    });
    const body = await fx
      .handler({ sites: ["example.com"], datasets: ["hourly_totals", "browser_referrers"] })(
        request("/status"),
      )
      .text();
    expect(heading(body)).toBe("Collecting normally");
    expect(body).toContain("Daily, needs Cloudflare Web Analytics on example.com");
    expect(rows(body, "st-store").at(-1)).toBe("Kinds of data | all up to date | 2");
  });
});

describe("Collection status, failed runs (frame H7)", () => {
  test("R47, R368: newest first: when, what failed and the catalogue's words, and how many runs", async () => {
    runAll(KINDS);
    await fx.clock.sleep(HOUR_MS);
    fx.run({ dataset: "hourly_totals" });
    fx.run({ dataset: "daily_paths", outcome: "failed", reason: coded("V200", "no answer") });
    await fx.clock.sleep(HOUR_MS);
    runAll(KINDS);
    await fx.clock.sleep(HOUR_MS);
    runAll(KINDS, { outcome: "failed", reason: coded("V203", "refused") });
    const body = await status();
    expect(rows(body, "st-failed")).toEqual([
      `15 Jan, 15:00 | Every site. ${CATALOGUE.V203.title}. | 1 run`,
      `15 Jan, 13:00 | Pages. ${CATALOGUE.V200.title}. | 1 run`,
    ]);
    expect(section(body, "st-failed")).toContain('<p class="st-aside">last 30 days</p>');
    expect(rows(body, "st-store")).toContain("Runs in 30 days | 2 failed | 4");
    // The stored text is not shown: the catalogue's words are.
    expect(body).not.toContain("refused<");
  });

  test("R368: consecutive runs that failed alike fold into one span; a good run or another code starts a new row", async () => {
    runAll(KINDS);
    for (let i = 0; i < 3; i++) {
      await fx.clock.sleep(HOUR_MS);
      runAll(KINDS, { outcome: "failed", reason: coded("V204", `run ${i}`) });
    }
    await fx.clock.sleep(HOUR_MS);
    runAll(KINDS, { outcome: "failed", reason: coded("V201", "unreachable") });
    await fx.clock.sleep(HOUR_MS);
    runAll(KINDS);
    await fx.clock.sleep(HOUR_MS);
    runAll(KINDS, { outcome: "failed", reason: coded("V201", "unreachable") });
    const body = await status();
    // 13:00, 14:00 and 15:00 failed with one code; 16:00 with another; 17:00 was good; 18:00 failed.
    expect(rows(body, "st-failed")).toEqual([
      `15 Jan, 18:00 | Every site. ${CATALOGUE.V201.title}. | 1 run`,
      `15 Jan, 16:00 | Every site. ${CATALOGUE.V201.title}. | 1 run`,
      `15 Jan, 13:00 to 15:00 | Every site. ${CATALOGUE.V204.title}. | 3 runs`,
    ]);
    expect(rows(body, "st-store")).toContain("Runs in 30 days | 5 failed | 7");
  });

  test("R368: a span across midnight names both days", async () => {
    await fx.clock.sleep(11 * HOUR_MS);
    runAll(KINDS, { outcome: "failed", reason: coded("V202", "x") });
    await fx.clock.sleep(2 * HOUR_MS);
    runAll(KINDS, { outcome: "failed", reason: coded("V202", "x") });
    const body = await status();
    expect(rows(body, "st-failed")).toEqual([
      `15 Jan, 23:00 to 16 Jan, 01:00 | Every site. ${CATALOGUE.V202.title}. | 2 runs`,
    ]);
  });

  test("R217, R368: a reason with no code the catalogue knows reads as the general entry", async () => {
    for (const reason of ["limits discovery: no answer within 30 s", "V999 x"]) {
      fx.close();
      fx = fixture();
      fx.run({ dataset: "hourly_totals" });
      fx.run({ dataset: "daily_paths", outcome: "failed", reason });
      const body = await status();
      expect(rows(body, "st-failed")).toEqual([
        `15 Jan, 12:00 | Pages. ${CATALOGUE.V217.title}. | 1 run`,
      ]);
    }
  });

  test("R47: the list is cut, and says how many rows more there are", async () => {
    // Thirteen failed runs, each with a code of its own, so none fold.
    const codes = ["V200", "V201", "V202", "V203", "V204", "V205", "V206"] as const;
    for (let i = 0; i < 13; i++) {
      runAll(KINDS, {
        outcome: "failed",
        reason: coded(codes[i % 2 === 0 ? 0 : 1] ?? "V200", "x"),
      });
      await fx.clock.sleep(HOUR_MS);
    }
    runAll(KINDS);
    const found = rows(await status(), "st-failed");
    expect(found.length).toBe(11);
    expect(found.at(-1)).toBe("and 3 earlier");
  });

  test("R47: a failure older than 30 days is not counted or listed", async () => {
    fx.run({ dataset: "hourly_totals", outcome: "failed", reason: "long ago" });
    await fx.clock.sleep(31 * 24 * HOUR_MS);
    runAll(KINDS);
    const body = await status();
    expect(rows(body, "st-failed")).toEqual(["No run failed"]);
    expect(rows(body, "st-store")).toContain("Runs in 30 days | none failed | 1");
  });

  test("R47: a run that began before the 30 day cut is not counted", async () => {
    fx.run({ dataset: "hourly_totals" });
    await fx.clock.sleep(30 * 24 * HOUR_MS - 1000);
    fx.run({ dataset: "daily_paths" });
    await fx.clock.sleep(2000);
    runAll(KINDS);
    expect(rows(await status(), "st-store")).toContain("Runs in 30 days | none failed | 1");
  });

  test("R52: markup in a site name and in a reason is shown as text", async () => {
    fx.run({ dataset: "hourly_totals", outcome: "failed", reason: HOSTILE });
    fx.run({ dataset: "browser_referrers", reason: `${HOSTILE}: unavailable (x)` });
    const body = await fx
      .handler({ sites: [HOSTILE], datasets: ["hourly_totals", "browser_referrers"] })(
        request("/status"),
      )
      .text();
    expect(body).toContain(`Web Analytics on ${escapeHtml(HOSTILE)}`);
    expect(body).not.toContain("<script");
    expect(body).not.toContain(String.fromCodePoint(0x202e));
  });
});

describe("Collection status, the way back (frame H7)", () => {
  const back = (body: string) =>
    /<a class="back title narrow" href="([^"]*)">[\s\S]*?<\/svg>([^<]*)<\/a>/.exec(body)?.slice(1);

  test("R368: each page's foot links here with where it was, and the back link returns there, named as the page", async () => {
    fx.run({ dataset: "hourly_totals" });
    const cases: [string, string][] = [
      ["/?range=7d", "Sites"],
      ["/site/example.com?range=7d", "Traffic"],
      ["/site/example.com?tab=pages", "Pages"],
      ["/site/example.com?tab=health", "Health"],
      ["/site/example.com?page=%2F", "Pages"],
    ];
    for (const [path, name] of cases) {
      const page = await fx.handler()(request(path)).text();
      const link = /<footer>[\s\S]*?<a href="([^"]*)">Collection status<\/a>/.exec(page)?.[1] ?? "";
      expect(link, path).toStartWith("/status?from=");
      const opened = await fx
        .handler()(request(link.replaceAll("&amp;", "&")))
        .text();
      expect(back(opened), path).toEqual([escapeHtml(path), name]);
    }
    // From Sites with no range the link needs nothing, and the way back is Sites.
    const plain = await fx.handler()(request("/")).text();
    expect(plain).toContain('<a href="/status">Collection status</a>');
    expect(back(await status())).toEqual(["/", "Sites"]);
  });

  test("R368: a from that is not a path of this origin leads back to Sites, never elsewhere", async () => {
    const hostile = [
      "//evil.example.com/",
      "/\\evil.example.com",
      "/\\/evil.example.com",
      "https://evil.example.com/",
      "javascript:alert(1)",
      "evil.example.com",
      "/./\\evil.example.com",
      "/%0d%0aSet-Cookie:x",
      "/\u0000x",
      "/\u001bx",
      `/${"a".repeat(3000)}`,
      "",
    ];
    for (const from of hostile) {
      const body = await status(KINDS, `/status?from=${encodeURIComponent(from)}`);
      const found = back(body);
      if (from === "/%0d%0aSet-Cookie:x") {
        // A path with escapes is still a path of this origin; it is written as text.
        expect(found?.[0], from).toStartWith("/");
        expect(found?.[0], from).not.toStartWith("//");
        continue;
      }
      expect(found, from).toEqual(["/", "Sites"]);
      expect(body, from).not.toContain("evil.example.com");
    }
  });

  test("R368: the theme button keeps the way back, and the page links to itself in its foot nowhere", async () => {
    const from = "/site/example.com?tab=health";
    const body = await status(KINDS, `/status?from=${encodeURIComponent(from)}`);
    expect(body).toContain(
      `href="/theme?to=dark&amp;back=${encodeURIComponent(`/status?from=${encodeURIComponent(from)}`)}"`,
    );
    const footer = /<footer>([\s\S]*?)<\/footer>/.exec(body)?.[1] ?? "";
    expect(footer).not.toContain("/status");
    expect(footer).not.toContain('class="updated"');
  });
});
