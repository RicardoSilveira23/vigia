import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { NO_DATA_NOTE, UNAVAILABLE_NOTE } from "./breakdowns";
import { NOT_DUE_NOTE } from "./errors";
import { resolveRange } from "./range";
import { parseQuery } from "./rules";
import { expectedWatched, seedWatched, type WatchedSeed } from "./seed";
import { formatNumber, NO_DATA, NOT_YET } from "./series";
import { type Fixture, fixture, refusedReason } from "./test-support";
import { earliestOf } from "./traffic";
import { NO_LONGER_WATCHED, NO_WATCHED_NOTE, renderWatched } from "./watched";

// The fake clock starts at 2024-01-15T12:00:00Z. The default range (30 days) is the days
// 2023-12-17 up to 2024-01-15; the days due are those before 2024-01-14.
const FROM = new Date("2023-12-17T00:00:00Z");
const TO = new Date("2024-01-14T00:00:00Z");
const SITE = "example.com";
const FEED = "/feed.xml";
const DOWNLOADS = "/downloads/*";
const SCRIPTY = `<script>alert(1)</script>"'`;
const CONFIG = [
  { site: SITE, path: FEED, label: "Feed" },
  { site: SITE, path: DOWNLOADS, label: "Downloads" },
  { site: "blog.example.com", path: "/other", label: "Other site" },
];

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

function seed(pattern: string, extra: Partial<WatchedSeed> = {}): WatchedSeed {
  const s = { site: SITE, pattern, from: FROM, to: TO, ...extra };
  seedWatched(fx.store, s);
  return s;
}

/** R165: the Pages tab no longer serves the section, so the tests read what `renderWatched` writes for the range the address names. */
async function get(path = `/site/${SITE}`, watchedPaths = CONFIG) {
  const now = fx.clock.now();
  const query = parseQuery(new URL(path, "http://localhost").searchParams, now);
  if (!query.ok) throw new Error(`bad query: ${query.parameter}`);
  const earliest =
    query.range === "all" || query.range === "custom"
      ? earliestOf(fx.reading, [SITE], false)
      : null;
  const range = resolveRange(query, now, earliest);
  const { markup, estimate } = renderWatched(fx.reading, SITE, range, now, watchedPaths);
  return { response: new Response(null, { status: 200 }), body: String(markup), estimate };
}

function section(markup: string): string {
  return /<section id="watched">[\s\S]*?<\/section>/.exec(markup)?.[0] ?? "";
}

/** The part of the section from the `<h3>` containing `heading` up to the next `<h3>`. */
function block(markup: string, heading: string): string {
  const parts = section(markup).split("<h3>").slice(1);
  return parts.find((p) => p.startsWith(`${heading}</h3>`)) ?? "";
}

function tables(markup: string): string[][][] {
  return markup
    .split("<table>")
    .slice(1)
    .map((t) =>
      [...t.matchAll(/<tr>(.*?)<\/tr>/g)].map((m) =>
        [...(m[1] ?? "").matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map((c) =>
          (c[1] ?? "").replace(/<time datetime="([^"]*)">[^<]*<\/time>/g, "$1"),
        ),
      ),
    );
}

function cellNumber(cell: string | undefined): number {
  return Number((cell ?? "").replace(/ \(.*\)$/, "").replace(/[^\d]/g, ""));
}

async function text(markup: string, selector: string): Promise<string> {
  let out = "";
  await new HTMLRewriter()
    .on(selector, {
      text(chunk) {
        out += chunk.text;
      },
    })
    .transform(new Response(markup))
    .text();
  return out;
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

describe("Watched paths", () => {
  test("R38: an exact and a prefix path show label, pattern, totals and a daily series that match the seed", async () => {
    const feed = seed(FEED);
    const downloads = seed(DOWNLOADS);
    const { response, body } = await get();
    expect(response.status).toBe(200);
    expect(section(body).indexOf("Feed")).toBeLessThan(section(body).indexOf("Downloads"));
    for (const [label, s] of [
      ["Feed", feed],
      ["Downloads", downloads],
    ] as const) {
      const part = block(body, label);
      expect(part).toContain(`<code>${s.pattern}</code>`);
      const [totals, daily] = tables(part);
      const want = expectedWatched(s, "2023-12-17", "2024-01-14");
      expect(want.days).toBe(28);
      expect(totals?.slice(1).map((r) => cellNumber(r[1]))).toEqual([
        want.succeeded,
        want.failed,
        want.succeeded + want.failed,
      ]);
      expect(daily?.[0]).toEqual(["Day (UTC)", "successful", "failed", "Total"]);
      expect(daily?.length).toBe(1 + 30);
      const day = expectedWatched(s, "2023-12-20", "2023-12-21");
      const row = daily?.find((r) => r[0] === "2023-12-20") ?? [];
      expect([row[1], row[2], row[3]]).toEqual([
        formatNumber(day.succeeded),
        formatNumber(day.failed),
        formatNumber(day.succeeded + day.failed),
      ]);
      expect(daily?.find((r) => r[0] === "2024-01-14")?.slice(1)).toEqual([
        NOT_YET,
        NOT_YET,
        NOT_YET,
      ]);
      expect(part).toContain("<svg");
      expect(part).toContain('class="bar seg c2xx"');
    }
    // A path of another site is not shown here.
    expect(section(body)).not.toContain("Other site");
  });

  test("R38: monthly figures over 181 days match the seed per month and outcome", async () => {
    const s = seed(DOWNLOADS, { from: new Date("2023-07-01T00:00:00Z") });
    const { body } = await get(`/site/${SITE}?range=custom&from=2023-07-18&to=2024-01-14`);
    const [, monthly] = tables(block(body, "Downloads"));
    expect(monthly?.[0]?.[0]).toBe("Month (UTC)");
    const bounds: [string, string, string][] = [
      ["2023-07", "2023-07-18", "2023-08-01"],
      ["2023-08", "2023-08-01", "2023-09-01"],
      ["2023-09", "2023-09-01", "2023-10-01"],
      ["2023-10", "2023-10-01", "2023-11-01"],
      ["2023-11", "2023-11-01", "2023-12-01"],
      ["2023-12", "2023-12-01", "2024-01-01"],
      ["2024-01", "2024-01-01", "2024-01-14"],
    ];
    expect(monthly?.slice(1).map((r) => r[0])).toEqual(bounds.map((b) => b[0]));
    for (const [month, from, to] of bounds) {
      const cells = monthly?.find((r) => r[0] === month) ?? [];
      const want = expectedWatched(s, from, to);
      expect([cellNumber(cells[1]), cellNumber(cells[2])]).toEqual([want.succeeded, want.failed]);
    }
    expect(monthly?.[1]?.[1]).toContain("(partial)");
  });

  test("R38: a site with no watched paths shows one line naming watchedPaths", async () => {
    const { response, body } = await get(`/site/${SITE}`, []);
    expect(response.status).toBe(200);
    expect(NO_WATCHED_NOTE).toContain("watchedPaths");
    expect(section(body)).toContain(NO_WATCHED_NOTE);
    expect(section(body)).not.toContain("<h3>");
    expect(section(body)).not.toContain("<table>");
  });

  test("R38: a path removed from the configuration is listed after the configured ones as no longer watched, with its history", async () => {
    seed(FEED);
    const old = seed("/old/*");
    const { body } = await get(`/site/${SITE}`, [{ site: SITE, path: FEED, label: "Feed" }]);
    const part = block(body, `<em class="own">${NO_LONGER_WATCHED}</em>`);
    expect(part).toContain("<code>/old/*</code>");
    expect(section(body).indexOf("Feed")).toBeLessThan(section(body).indexOf(NO_LONGER_WATCHED));
    const want = expectedWatched(old, "2023-12-17", "2024-01-14");
    expect(
      tables(part)[0]
        ?.slice(1)
        .map((r) => cellNumber(r[1])),
    ).toEqual([want.succeeded, want.failed, want.succeeded + want.failed]);
    expect(tables(part)[1]?.length).toBe(1 + 30);
  });

  test("R39: a day missing from the store reads no data, never zero; a stored zero stays zero", async () => {
    const s = seed(FEED, { missingDays: ["2023-12-25"] });
    const { body } = await get();
    const [totals, daily] = tables(block(body, "Feed"));
    expect(daily?.find((r) => r[0] === "2023-12-25")?.slice(1)).toEqual([
      NO_DATA,
      NO_DATA,
      NO_DATA,
    ]);
    expect(totals?.[1]?.[1]).toContain("(partial)");
    const want = expectedWatched(s, "2023-12-17", "2024-01-14");
    expect(want.days).toBe(27);
    expect(cellNumber(totals?.[1]?.[1])).toBe(want.succeeded);
    expect(daily?.some((r) => r.slice(1).every((c) => c === "0"))).toBe(true);
  });

  test("R41: a sampled day is marked as an estimate in the series and the totals", async () => {
    seed(FEED, { sampledDays: ["2023-12-20"] });
    const { body, estimate } = await get();
    const [totals, daily] = tables(block(body, "Feed"));
    expect(daily?.find((r) => r[0] === "2023-12-20")?.[1]).toContain("(estimate)");
    expect(daily?.find((r) => r[0] === "2023-12-21")?.[1]).not.toContain("estimate");
    expect(totals?.[1]?.[1]).toMatch(/^~.*\(estimate\)$/);
    // The page-level note ("Estimates are marked ~") follows from the section's estimate flag.
    expect(estimate).toBe(true);
  });

  test("R39: a range with no whole day due says so for each path", async () => {
    const { body } = await get(`/site/${SITE}?range=24h`);
    expect(block(body, "Feed")).toContain(NOT_DUE_NOTE);
    expect(block(body, "Downloads")).toContain(NOT_DUE_NOTE);
    expect(section(body)).not.toContain(NO_DATA_NOTE);
  });

  test("R42: a path with nothing stored says no data, or that the plan lacks the view", async () => {
    const empty = await get();
    expect(block(empty.body, "Feed")).toContain(NO_DATA_NOTE);
    fx.run({
      dataset: "watched_paths",
      outcome: "failed",
      reason: refusedReason("disabled", fx.clock.now()),
    });
    const refused = await get();
    expect(block(refused.body, "Feed")).toContain(UNAVAILABLE_NOTE);
    expect(refused.response.status).toBe(200);
  });

  test("R52: a hostile label and a hostile stored pattern appear as text only", async () => {
    seed(FEED);
    seed(`/x${SCRIPTY}`);
    const hostile = [{ site: SITE, path: FEED, label: `Feed${SCRIPTY}` }];
    const { body } = await get(`/site/${SITE}`, hostile);
    expect(await elementCount(body, "script:not([src])")).toBe(0);
    expect(await elementCount(body, "#watched h3 *:not(em)")).toBe(0);
    expect(await elementCount(body, "#watched code *")).toBe(0);
    const escaped = "&lt;script&gt;alert(1)&lt;/script&gt;&quot;&#39;";
    expect(await text(body, "#watched h3")).toContain(`Feed${escaped}`);
    expect(await text(body, "#watched code")).toContain(`/x${escaped}`);
    expect(body).not.toContain("<script>alert");
  });
});
