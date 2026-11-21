import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { WatchedPath } from "../config";
import type { FetchLike } from "./client";
import { DATASETS, runDatasets } from "./datasets";
import { FakeClock } from "./fakes";
import { groupsShape } from "./hourly";
import { openStore, STORE_FILE, type Store, type WatchedDayRow } from "./store";
import {
  type CloudflareOptions,
  fakeCloudflare,
  SITES,
  testClient,
  testConfig,
  WATCHED_PATHS,
  watchedStatuses,
} from "./test-support";
import { EXACT_QUERY, PREFIX_QUERY, WATCHED_DATASETS, watchedGroup, watchedPaths } from "./watched";
import { sumByClass } from "./watched-rules";
import { DAY_MS } from "./window";

const SITE = SITES[0];
const OTHER = SITES[1];
const FIXTURES = join(import.meta.dir, "../../tests/fixtures/cloudflare");
const TODAY = "2024-01-15"; // the fake clock's day; the zone fixture reaches back to 2023-12-16
const YESTERDAY = "2024-01-14";
const ALL_DAYS = 31;

const FEED: WatchedPath = { site: SITE, path: "/feed.xml", label: "Feed" };
const DOWNLOADS: WatchedPath = { site: SITE, path: "/downloads/*", label: "Downloads" };

let dir = "";
let store: Store;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-watched-"));
  store = openStore(dir);
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

function setup(
  watched: readonly WatchedPath[],
  options: CloudflareOptions = {},
  wrap: (fetch: FetchLike) => FetchLike = (fetch) => fetch,
) {
  const clock = new FakeClock();
  const config = { ...testConfig(dir), watchedPaths: watched };
  const cloudflare = fakeCloudflare(options);
  const client = testClient(config, clock, wrap(cloudflare.fetch));
  const run = () => runDatasets([watchedPaths], { client, store, clock, config });
  return {
    run,
    calls: () => cloudflare.calls.filter((c) => c.operation === "WatchedPaths"),
  };
}

function tamper(...statements: string[]): void {
  const db = new Database(join(dir, STORE_FILE));
  for (const statement of statements) db.run(statement);
  db.close();
}

function allDays(): string[] {
  const first = Date.parse("2023-12-16T00:00:00Z");
  return Array.from({ length: ALL_DAYS }, (_, i) =>
    new Date(first + i * DAY_MS).toISOString().slice(0, 10),
  );
}

function rowsOf(site: string, pattern: string): WatchedDayRow[] {
  return store.readWatchedPaths().filter((r) => r.site === site && r.pattern === pattern);
}

/** What the fake holds for the paths a pattern matches, counted by class by this test itself. */
function expectedCounts(site: string, held: readonly string[], day: string, options = {}) {
  const sums = { s2xx: 0, s3xx: 0, s4xx: 0, s5xx: 0 };
  for (const path of held) {
    for (const [status, count] of watchedStatuses(site, path, day, options)) {
      if (status < 200 || status > 599) continue;
      const cls = (["s2xx", "s3xx", "s4xx", "s5xx"] as const)[Math.floor(status / 100) - 2];
      if (cls !== undefined) sums[cls] += count;
    }
  }
  return sums;
}

const counts = (r: WatchedDayRow) => ({
  s2xx: r.s2xx,
  s3xx: r.s3xx,
  s4xx: r.s4xx,
  s5xx: r.s5xx,
});

describe("registration", () => {
  test("R9: the watched paths dataset is registered with the run", () => {
    expect(WATCHED_DATASETS).toEqual([watchedPaths]);
    expect(DATASETS.map((d) => d.name)).toContain("watched_paths");
  });

  test("R9: with no watched paths nothing is asked and the run is logged ok", async () => {
    let sent = 0;
    const { run } = setup([], {}, (fetch) => (url, init) => {
      sent++;
      return fetch(url, init);
    });
    expect(await run()).toEqual([{ dataset: "watched_paths", result: { ok: true } }]);
    expect(sent).toBe(0);
    expect(store.readWatchedPaths()).toEqual([]);
    expect(store.readRunLog().map((r) => [r.dataset, r.outcome, r.reason])).toEqual([
      ["watched_paths", "ok", null],
    ]);
  });
});

describe("counts by status class", () => {
  test("R9: an exact and a prefix path store the expected counts per day, 1xx and 6xx left out", async () => {
    const { run } = setup([FEED, DOWNLOADS], { watched: { oddStatuses: true } });
    expect(await run()).toEqual([{ dataset: "watched_paths", result: { ok: true } }]);

    const feed = rowsOf(SITE, "/feed.xml");
    const downloads = rowsOf(SITE, "/downloads/*");
    expect(feed.map((r) => r.day)).toEqual(allDays());
    expect(downloads.map((r) => r.day)).toEqual(allDays());
    for (const day of allDays()) {
      const options = { oddStatuses: true };
      expect(counts(feed.find((r) => r.day === day) as WatchedDayRow)).toEqual(
        expectedCounts(SITE, ["/feed.xml"], day, options),
      );
      expect(counts(downloads.find((r) => r.day === day) as WatchedDayRow)).toEqual(
        expectedCounts(SITE, ["/downloads/a.zip", "/downloads/b.zip"], day, options),
      );
    }
    // Two values worked out by hand: the 101 and the 600 are not in the feed's 2xx and 5xx.
    expect(counts(feed.find((r) => r.day === YESTERDAY) as WatchedDayRow)).toEqual({
      s2xx: 21,
      s3xx: 6,
      s4xx: 0,
      s5xx: 0,
    });
    expect(counts(downloads.find((r) => r.day === YESTERDAY) as WatchedDayRow)).toEqual({
      s2xx: 21,
      s3xx: 2,
      s4xx: 0,
      s5xx: 0,
    });
  });

  test("R9: the prefix and the exact path match only what they should, LIKE characters included", async () => {
    const watched: WatchedPath[] = [
      { site: SITE, path: "/a_b/*", label: "Underscore" },
      { site: SITE, path: "/50%/*", label: "Percent" },
      { site: SITE, path: "/50%/z", label: "Exact percent" },
      { site: SITE, path: "/*", label: "Everything" },
    ];
    const { run } = setup(watched);
    await run();
    const day = YESTERDAY;
    const of = (pattern: string) =>
      counts(rowsOf(SITE, pattern).find((r) => r.day === day) as WatchedDayRow);
    // "_" is no wildcard: /aXb/y is not counted for /a_b/*.
    expect(of("/a_b/*")).toEqual(expectedCounts(SITE, ["/a_b/x"], day));
    // "%" is no wildcard either.
    expect(of("/50%/*")).toEqual(expectedCounts(SITE, ["/50%/z"], day));
    expect(of("/50%/z")).toEqual(expectedCounts(SITE, ["/50%/z"], day));
    expect(of("/*")).toEqual(expectedCounts(SITE, WATCHED_PATHS, day));
  });

  test("R9: a day without requests stores zeros and is a known day", async () => {
    const { run, calls } = setup([FEED], { watched: { silentDay: "2024-01-05" } });
    await run();
    const quiet = rowsOf(SITE, "/feed.xml").find((r) => r.day === "2024-01-05");
    expect(quiet).toEqual({
      site: SITE,
      pattern: "/feed.xml",
      day: "2024-01-05",
      s2xx: 0,
      s3xx: 0,
      s4xx: 0,
      s5xx: 0,
      sampled: false,
      complete: true,
    });
    const asked = calls().length;
    await run();
    // The second run asks for yesterday and today only: the quiet day is not fetched again.
    expect(calls().length - asked).toBe(1);
  });

  test("R9: the same path on two hosts is kept apart", async () => {
    const { run } = setup([FEED, { ...FEED, site: OTHER }]);
    await run();
    const day = YESTERDAY;
    const first = rowsOf(SITE, "/feed.xml").find((r) => r.day === day) as WatchedDayRow;
    const second = rowsOf(OTHER, "/feed.xml").find((r) => r.day === day) as WatchedDayRow;
    expect(counts(first)).toEqual(expectedCounts(SITE, ["/feed.xml"], day));
    expect(counts(second)).toEqual(expectedCounts(OTHER, ["/feed.xml"], day));
    expect(counts(first)).not.toEqual(counts(second));
  });

  test("R9: today is stored as not whole, every earlier day as whole", async () => {
    const { run } = setup([FEED]);
    await run();
    const rows = rowsOf(SITE, "/feed.xml");
    expect(rows.filter((r) => !r.complete).map((r) => r.day)).toEqual([TODAY]);
  });

  test("R20: a sampled answer sets the flag on every row", async () => {
    const { run } = setup([FEED], { watched: { sampleInterval: 2 } });
    await run();
    expect(rowsOf(SITE, "/feed.xml").every((r) => r.sampled)).toBe(true);
    const plain = setup([{ ...FEED, path: "/downloads/*" }]);
    await plain.run();
    expect(rowsOf(SITE, "/downloads/*").some((r) => r.sampled)).toBe(false);
  });
});

describe("filling and replacing", () => {
  test("R9: a path added to a store holding a month of data is filled for the month", async () => {
    await setup([FEED]).run();
    expect(rowsOf(SITE, "/feed.xml")).toHaveLength(ALL_DAYS);
    // An older day of the first path, changed behind the program's back, must stay as it is.
    tamper("UPDATE watched_counts SET s2xx = 999 WHERE day = '2024-01-01'");
    const before = rowsOf(SITE, "/feed.xml");
    const second = setup([FEED, DOWNLOADS]);
    expect(await second.run()).toEqual([{ dataset: "watched_paths", result: { ok: true } }]);

    expect(rowsOf(SITE, "/downloads/*").map((r) => r.day)).toEqual(allDays());
    for (const row of rowsOf(SITE, "/downloads/*")) {
      expect(counts(row)).toEqual(
        expectedCounts(SITE, ["/downloads/a.zip", "/downloads/b.zip"], row.day),
      );
    }
    // R12, R21: the first path's old rows are untouched, its recent rows are fetched again.
    const after = rowsOf(SITE, "/feed.xml");
    expect(after.find((r) => r.day === "2024-01-01")?.s2xx).toBe(999);
    expect(after.filter((r) => r.day < YESTERDAY)).toEqual(before.filter((r) => r.day < YESTERDAY));
    // The new path takes 2 queries (30 days and 1 day), the first path one for yesterday and today.
    const byPath = second.calls().map((c) => c.path);
    expect(byPath.filter((p) => p === "/feed.xml")).toHaveLength(1);
    expect(byPath.filter((p) => p === "/downloads/%")).toHaveLength(2);
  });

  test("R12: yesterday and today are replaced, an older whole day is not", async () => {
    await setup([FEED]).run();
    tamper(
      `UPDATE watched_counts SET s2xx = 777 WHERE day IN ('${YESTERDAY}', '${TODAY}', '2024-01-10')`,
    );
    await setup([FEED]).run();
    const rows = rowsOf(SITE, "/feed.xml");
    const of = (day: string) => rows.find((r) => r.day === day)?.s2xx;
    expect(of(YESTERDAY)).toBe(expectedCounts(SITE, ["/feed.xml"], YESTERDAY).s2xx);
    expect(of(TODAY)).toBe(expectedCounts(SITE, ["/feed.xml"], TODAY).s2xx);
    expect(of("2024-01-10")).toBe(777);
  });

  test("R12: two runs over the same data leave identical rows", async () => {
    const { run } = setup([FEED, DOWNLOADS]);
    await run();
    const first = store.readWatchedPaths();
    await run();
    expect(store.readWatchedPaths()).toEqual(first);
  });

  test("R11: a day missing from the store is filled on the next run", async () => {
    const { run } = setup([FEED]);
    await run();
    tamper("DELETE FROM watched_counts WHERE day = '2024-01-05'");
    expect(rowsOf(SITE, "/feed.xml")).toHaveLength(ALL_DAYS - 1);
    await run();
    expect(rowsOf(SITE, "/feed.xml")).toHaveLength(ALL_DAYS);
  });

  test("R11: a day stored as not whole is fetched again", async () => {
    const { run } = setup([FEED]);
    await run();
    tamper("UPDATE watched_counts SET complete = 0, s2xx = 5 WHERE day = '2024-01-05'");
    await run();
    const row = rowsOf(SITE, "/feed.xml").find((r) => r.day === "2024-01-05");
    expect(row?.complete).toBe(true);
    expect(row?.s2xx).toBe(expectedCounts(SITE, ["/feed.xml"], "2024-01-05").s2xx);
  });
});

describe("queries", () => {
  test("R11: the first run takes one query per path and block of days, a later run one per path", async () => {
    const { run, calls } = setup([FEED, DOWNLOADS]);
    await run();
    // The zone allows 30 days per query and a block stays a day under it: 29 days, then the last two.
    expect(calls()).toHaveLength(4);
    expect(calls().map((c) => [c.path, c.start.slice(0, 10), c.end.slice(0, 10)])).toEqual([
      ["/feed.xml", "2023-12-16", "2024-01-14"],
      ["/feed.xml", "2024-01-14", "2024-01-15"],
      ["/downloads/%", "2023-12-16", "2024-01-14"],
      ["/downloads/%", "2024-01-14", "2024-01-15"],
    ]);
    const asked = calls().length;
    await run();
    // Yesterday and today are one block per path.
    expect(
      calls()
        .slice(asked)
        .map((c) => [c.path, c.start.slice(0, 10)]),
    ).toEqual([
      ["/feed.xml", YESTERDAY],
      ["/downloads/%", YESTERDAY],
    ]);
  });

  test("R9: every query carries the host filter and the path as a variable only", async () => {
    const watched: WatchedPath[] = [
      FEED,
      DOWNLOADS,
      { site: OTHER, path: "/a_b/*", label: "Underscore" },
      { site: SITE, path: "/50%/z", label: "Percent" },
    ];
    const { run, calls } = setup(watched);
    await run();
    expect(calls().length).toBeGreaterThan(0);
    for (const call of calls()) {
      expect(call.query).toContain("clientRequestHTTPHost: $host");
      expect(call.query).toContain('requestSource: "eyeball"');
      expect(call.query).toMatch(/clientRequestPath(_like)?: \$path/);
      expect(call.query).not.toMatch(/feed|downloads|a_b|50%/);
    }
    const sent = new Set(calls().map((c) => `${c.host} ${c.path}`));
    expect(sent).toEqual(
      new Set([`${SITE} /feed.xml`, `${SITE} /downloads/%`, `${OTHER} /a\\_b/%`, `${SITE} /50%/z`]),
    );
    const like = calls().filter((c) => c.query.includes("clientRequestPath_like: $path"));
    expect(like.map((c) => c.path).every((p) => p?.endsWith("%"))).toBe(true);
    expect(calls().filter((c) => c.path === "/50%/z")[0]?.query).toContain(
      "clientRequestPath: $path",
    );
  });
});

describe("failures", () => {
  /** Fills the store, changes a recent row to a marker value, and returns what is stored. */
  async function filled() {
    await setup([FEED, DOWNLOADS]).run();
    tamper(`UPDATE watched_counts SET s2xx = 777 WHERE day = '${TODAY}'`);
    return store.readWatchedPaths();
  }

  test("R16: a reply that reaches the row limit changes nothing and is logged as failed", async () => {
    const before = await filled();
    const outcomes = await setup([FEED, DOWNLOADS], { watched: { overLimit: true } }).run();
    const result = outcomes[0]?.result;
    expect(result?.ok).toBe(false);
    expect(!result?.ok && result?.reason).toContain("limit of 10000 groups");
    expect(store.readWatchedPaths()).toEqual(before);
    expect(store.readRunLog().at(-1)?.outcome).toBe("failed");
  });

  test("R16: a negative count changes nothing and is logged as failed", async () => {
    const before = await filled();
    const outcomes = await setup([FEED, DOWNLOADS], { watched: { malformedDay: TODAY } }).run();
    const result = outcomes[0]?.result;
    expect(!result?.ok && result?.reason).toContain("negative");
    expect(store.readWatchedPaths()).toEqual(before);
    expect(store.readRunLog().at(-1)?.outcome).toBe("failed");
  });

  test("R16: a malformed body changes nothing and is logged as failed", async () => {
    const before = await filled();
    const bad: (fetch: FetchLike) => FetchLike = (fetch) => (url, init) =>
      String(init.body).includes("WatchedPaths")
        ? Promise.resolve(new Response("<html>not json</html>", { status: 200 }))
        : fetch(url, init);
    const outcomes = await setup([FEED, DOWNLOADS], {}, bad).run();
    expect(outcomes[0]?.result.ok).toBe(false);
    expect(store.readWatchedPaths()).toEqual(before);
    expect(store.readRunLog().at(-1)?.outcome).toBe("failed");
  });

  test("R16: a reply of the wrong shape changes nothing", async () => {
    const before = await filled();
    const wrong: (fetch: FetchLike) => FetchLike = (fetch) => (url, init) =>
      String(init.body).includes("WatchedPaths")
        ? Promise.resolve(
            new Response(
              JSON.stringify({
                data: { viewer: { zones: [{ t: [{ count: "3", dimensions: {} }] }] } },
              }),
              { status: 200 },
            ),
          )
        : fetch(url, init);
    const outcomes = await setup([FEED, DOWNLOADS], {}, wrong).run();
    expect(outcomes[0]?.result.ok).toBe(false);
    expect(store.readWatchedPaths()).toEqual(before);
  });

  test("R16: when a later block of the first run fails, no row of any path is written", async () => {
    // The first path's first block is fine; the day of the second block holds a negative count.
    const outcomes = await setup([FEED, DOWNLOADS], { watched: { malformedDay: TODAY } }).run();
    expect(outcomes[0]?.result.ok).toBe(false);
    expect(store.readWatchedPaths()).toEqual([]);
  });

  test("R13: a field Cloudflare does not offer fails the dataset before any query", async () => {
    const { run, calls } = setup([FEED], { missingFields: ["dimensions_date"] });
    const outcomes = await run();
    const result = outcomes[0]?.result;
    expect(!result?.ok && result?.reason).toContain("dimensions_date");
    expect(calls()).toHaveLength(0);
    expect(store.readWatchedPaths()).toEqual([]);
  });
});

describe("stored strings", () => {
  test("R19: a path longer than 512 code points is stored cut, without splitting a pair", async () => {
    const long = `/${"\u{1F600}".repeat(600)}`;
    const { run } = setup([{ site: SITE, path: long, label: "Long" }]);
    await run();
    const patterns = new Set(store.readWatchedPaths().map((r) => r.pattern));
    expect(patterns.size).toBe(1);
    const [stored = ""] = [...patterns];
    expect(Array.from(stored)).toHaveLength(512);
    expect(stored.isWellFormed()).toBe(true);
    expect(long.startsWith(stored)).toBe(true);
  });

  test("R19: a path of up to 512 characters is stored as configured", async () => {
    const path = `/${"x".repeat(511)}`;
    await setup([{ site: SITE, path, label: "Edge" }]).run();
    expect(store.readWatchedPaths().every((r) => r.pattern === path)).toBe(true);
  });

  test("R19: a lone surrogate in a path is stored as the replacement character", async () => {
    await setup([{ site: SITE, path: "/lone-\ud800", label: "Lone" }]).run();
    expect(new Set(store.readWatchedPaths().map((r) => r.pattern))).toEqual(new Set(["/lone-�"]));
  });

  test("R9: the store holds counts only: no label, no query string, no address", async () => {
    await setup([FEED]).run();
    const db = new Database(join(dir, STORE_FILE), { readonly: true });
    const columns = (db.query("PRAGMA table_info(watched_counts)").all() as { name: string }[]).map(
      (c) => c.name,
    );
    db.close();
    expect(columns).toEqual([
      "site",
      "pattern",
      "day",
      "s2xx",
      "s3xx",
      "s4xx",
      "s5xx",
      "sampled",
      "complete",
    ]);
  });
});

describe("recorded shape", () => {
  const read = (name: string) => readFileSync(join(FIXTURES, name), "utf8");
  const squash = (text: string) => text.replace(/\s+/g, " ").trim();

  test("R9: the fixture query is the one the collector sends, for an exact path", () => {
    expect(squash(EXACT_QUERY)).toBe(squash(read("http-watched-paths.graphql")));
    expect(squash(PREFIX_QUERY)).toBe(
      squash(read("http-watched-paths.graphql")).replace(
        "clientRequestPath: $path",
        "clientRequestPath_like: $path",
      ),
    );
  });

  test("R9, R16: the made-up fixture parses through the real shape", () => {
    const body = JSON.parse(read("http-watched-paths.json")) as { data: unknown };
    const parsed = groupsShape(watchedGroup)(body.data, "data");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const groups = parsed.value.viewer.zones[0]?.t ?? [];
    expect(groups).toHaveLength(4);
    const first = groups[0];
    expect(first?.dimensions).toEqual({ date: "2024-01-14", edgeResponseStatus: 200 });
    const day = (date: string) =>
      sumByClass(
        groups
          .filter((g) => g.dimensions.date === date)
          .map((g) => ({
            status: g.dimensions.edgeResponseStatus,
            count: g.count,
            sampleInterval: g.avg.sampleInterval,
          })),
      );
    expect(day("2024-01-14")).toEqual({ s2xx: 28, s3xx: 10, s4xx: 0, s5xx: 0, sampled: true });
    // The 101 is not counted.
    expect(day("2024-01-15")).toEqual({ s2xx: 0, s3xx: 0, s4xx: 5, s5xx: 0, sampled: false });
  });

  test("R16: a negative count or a text status in the fixture's shape is refused", () => {
    const shape = groupsShape(watchedGroup);
    const group = (count: unknown, status: unknown) => ({
      data: {
        viewer: {
          zones: [
            {
              t: [
                {
                  count,
                  avg: { sampleInterval: 1 },
                  dimensions: { date: "2024-01-14", edgeResponseStatus: status },
                },
              ],
            },
          ],
        },
      },
    });
    expect(shape(group(1, 200).data, "data").ok).toBe(true);
    expect(shape(group(-1, 200).data, "data").ok).toBe(false);
    expect(shape(group(1, "200").data, "data").ok).toBe(false);
    expect(shape(group(1, undefined).data, "data").ok).toBe(false);
  });
});
