import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { openReadDatabase, VALUE_DAYS_SQL } from "./read-store";
import { seedBreakdown, seedTraffic } from "./seed";
import { type Fixture, fixture, request } from "./test-support";

// The fake clock starts at 2024-01-15T12:00:00Z. The default range (30 days) is 2023-12-17 up to
// 2024-01-15; the days due are those before 2024-01-14, so 28 days. The range before it starts on
// 2023-11-17.
const SITE = "example.com";
const BEFORE = new Date("2023-11-17T00:00:00Z");
const START = new Date("2023-12-17T00:00:00Z");
const DUE = new Date("2024-01-14T00:00:00Z");
const SCRIPTY = `/<script>alert(1)</script>"'`;

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

function seed(
  breakdown: string,
  from: Date,
  to: Date,
  values: { value: string; perDay: number }[],
  extra: { sampled?: boolean; incompleteDays?: string[] } = {},
) {
  seedBreakdown(fx.store, { site: SITE, breakdown, from, to, values, ...extra });
}

async function get(path: string) {
  const response = fx.handler()(request(path));
  return { response, body: await response.text() };
}

function section(markup: string): string {
  return /<section id="traffic">[\s\S]*?<\/section>/.exec(markup)?.[0] ?? "";
}

function rows(markup: string): string[][] {
  return [...markup.matchAll(/<tr>(.*?)<\/tr>/g)].map((m) =>
    [...(m[1] ?? "").matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map((c) =>
      (c[1] ?? "")
        .replace(/<time datetime="([^"]*)">[^<]*<\/time>/g, "$1")
        .replace(/<span class="chg [^"]*">(.*)<\/span>/, "$1"),
    ),
  );
}

function tiles(markup: string): { label: string; figure: string; change: string; prev: string }[] {
  return [...markup.matchAll(/<div class="tile">([\s\S]*?)<\/div>/g)].map((m) => {
    const text = (cls: string) =>
      (
        new RegExp(`<span class="${cls}[^"]*">([\\s\\S]*?)</span>(?:</span>)?\\n`).exec(
          m[1] ?? "",
        )?.[1] ?? ""
      )
        .replace(/<[^>]*>/g, "")
        .trim();
    return {
      label: text("t-label"),
      figure: text("t-figure"),
      change: text("t-change").replace(/^Change: /, ""),
      prev: text("t-prev"),
    };
  });
}

function hrefs(markup: string): string[] {
  return [...markup.matchAll(/href="([^"]*)"/g)].map((m) => (m[1] ?? "").replaceAll("&amp;", "&"));
}

describe("a site narrowed to one path", () => {
  test("R68: with a path the site page shows that path's figures, change and daily series, and a breadcrumb", async () => {
    seed("path", BEFORE, START, [{ value: "/a", perDay: 5 }]);
    seed("path", START, DUE, [
      { value: "/a", perDay: 10 },
      { value: "/b", perDay: 99 },
    ]);
    seed("browser_path", START, DUE, [
      { value: "/a", perDay: 2 },
      { value: "/b", perDay: 77 },
    ]);
    const { response, body } = await get(`/site/${SITE}?page=/a`);
    expect(response.status).toBe(200);
    expect(body).toContain(
      `<nav aria-label="Breadcrumb"><a href="/">All sites</a><span class="sep" aria-hidden="true">/</span><a href="/site/${SITE}">${SITE}</a><span class="sep" aria-hidden="true">/</span><span class="crumb" aria-current="page">/a</span></nav>`,
    );
    expect(body).toContain(`<title>${SITE}: /a - Vigia</title>`);
    const view = section(body);
    // 28 days at 10 against 28 days at 5; the browser source holds nothing before.
    expect(tiles(view)).toEqual([
      {
        label: "Page views counted by Cloudflare",
        figure: "280",
        change: "↗ +100%",
        prev: "vs 140",
      },
      {
        label: "Page views counted in readers&#39; browsers",
        figure: "56",
        change: "no earlier data",
        prev: "",
      },
    ]);
    // The browser source ranks the list, so its days are the series.
    expect(view).toContain("<h3>Page views counted in readers&#39; browsers per day</h3>");
    const table = rows(view);
    expect(table[0]).toEqual([
      "Day (UTC)",
      "Page views counted in readers&#39; browsers, this period",
      "Period before",
      "Change",
    ]);
    expect(table.find((r) => r[0] === "2024-01-05")).toEqual([
      "2024-01-05",
      "2",
      "no data",
      "no earlier data",
    ]);
    expect(table.find((r) => r[0] === "2024-01-14")?.[1]).toBe("not yet collected");
    expect(table.length - 1).toBe(30);
    // Only this path: not the other one, and not the list.
    // Only the geometry of the drawings is removed (positions, sizes, heights of the marks); labels and figures stay.
    const written = view.replace(/ (?:x|y|x1|x2|y1|y2|cx|cy|r|d|width|height|data-y)="[^"]*"/g, "");
    expect(written).not.toContain("/b");
    expect(written).not.toContain("99");
    expect(written).not.toContain("77");
    expect(body).not.toContain('<section id="pages">');
  });

  test("R68: the figures stop at the last whole day that is due and the series says daily for 24 hours and 7 days", async () => {
    seed("path", BEFORE, DUE, [{ value: "/a", perDay: 3 }]);
    for (const range of ["24h", "7d"]) {
      const { response, body } = await get(`/site/${SITE}?range=${range}&page=/a`);
      expect(response.status).toBe(200);
      expect(section(body)).toContain(
        "Path data is stored per UTC day, so this view shows daily points.",
      );
      expect(section(body)).toContain("<h3>Page views counted by Cloudflare per day</h3>");
    }
    const week = await get(`/site/${SITE}?range=7d&page=/a`);
    // 2024-01-08 12:00 up to 2024-01-15 12:00 touches eight days; 08 to 13 are whole days due.
    expect(tiles(section(week.body))[0]?.figure).toBe("18");
    const month = await get(`/site/${SITE}?page=/a`);
    expect(section(month.body)).not.toContain("daily points");
  });

  test("R68: a range longer than 180 days shows monthly points, with the running month partial", async () => {
    seed("path", new Date("2023-01-01T00:00:00Z"), DUE, [{ value: "/a", perDay: 1 }]);
    const { body } = await get(`/site/${SITE}?range=12m&page=/a`);
    const view = section(body);
    expect(view).toContain("<h3>Page views counted by Cloudflare per month</h3>");
    const table = rows(view);
    expect(table.find((r) => r[0] === "2023-06")?.[1]).toBe("30");
    // January 2024 is running and holds 13 due days.
    expect(table.find((r) => r[0] === "2024-01")?.[1]).toBe("13 (partial, so far)");
    // R104: the running month is a hollow marker named so far, with no segment into it.
    expect(view).toContain('<circle class="marker so-far"');
  });

  test("R104: the peak in the running month puts the noun before its marks", async () => {
    seed("path", new Date("2024-01-01T00:00:00Z"), DUE, [{ value: "/a", perDay: 1 }]);
    const { body } = await get(`/site/${SITE}?range=12m&page=/a`);
    const peak = /<p class="chart-readout"[^>]*>([\s\S]*?)<\/p>/.exec(section(body))?.[1] ?? "";
    expect(peak.replace(/<[^>]*>/g, "")).toMatch(
      /^Peak: .*, [\d,]+ page views \(partial, so far\)$/,
    );
  });

  test("R68: a sampled day makes the figures estimates on both ranges", async () => {
    seed("path", BEFORE, DUE, [{ value: "/a", perDay: 4 }], { sampled: true });
    const { body } = await get(`/site/${SITE}?page=/a`);
    const view = section(body);
    expect(tiles(view)[0]).toEqual({
      label: "Page views counted by Cloudflare",
      figure: "~112 (estimate)",
      change: "→ ~0% (estimate)",
      prev: "vs ~112 (estimate)",
    });
    expect(body).toContain("Estimates are marked ~ and (estimate).");
  });

  test("R68: a range with an end day has no unfinished bucket and its links keep the path", async () => {
    seed("path", new Date("2023-01-01T00:00:00Z"), DUE, [{ value: "/a", perDay: 1 }]);
    const { body } = await get(`/site/${SITE}?range=90d&end=2023-12-31&page=/a`);
    const view = section(body);
    expect(view).not.toContain("(partial)");
    expect(view).not.toContain("not yet collected");
    expect(tiles(view)[0]?.figure).toBe("90");
  });

  test("R68: a path with nothing stored renders the view and reads no data", async () => {
    seed("path", BEFORE, DUE, [{ value: "/a", perDay: 3 }]);
    const { response, body } = await get(`/site/${SITE}?page=/nothing`);
    expect(response.status).toBe(200);
    expect(section(body)).toContain("This path has no data. It is not listed on any day");
    expect(body).toContain('<span class="crumb" aria-current="page">/nothing</span>');
  });

  test("R68: with no complete day stored the view says no data and gives no cause about lists", async () => {
    const { response, body } = await get(`/site/${SITE}?page=/a`);
    expect(response.status).toBe(200);
    expect(section(body)).toContain("<p>This path has no data.</p>");
  });

  test("R69: a day without the path in the stored list reads not listed, not zero and not no data", async () => {
    seed("path", BEFORE, START, [{ value: "/a", perDay: 5 }]);
    seed("path", START, new Date("2023-12-25T00:00:00Z"), [{ value: "/a", perDay: 10 }]);
    seed("path", new Date("2023-12-25T00:00:00Z"), new Date("2023-12-26T00:00:00Z"), [
      { value: "/b", perDay: 10 },
    ]);
    seed("path", new Date("2023-12-26T00:00:00Z"), DUE, [{ value: "/a", perDay: 10 }], {
      incompleteDays: ["2023-12-30"],
    });
    const { body } = await get(`/site/${SITE}?page=/a`);
    const view = section(body);
    const table = rows(view);
    expect(table.find((r) => r[0] === "2023-12-25")).toEqual([
      "2023-12-25",
      "not listed",
      "5",
      "not listed",
    ]);
    // A day stored incomplete is no data, a different thing from a day without the path.
    expect(table.find((r) => r[0] === "2023-12-30")?.[1]).toBe("no data");
    expect(table.find((r) => r[0] === "2023-12-24")?.[1]).toBe("10");
    expect(view).toContain('<rect class="unlisted"');
    expect(view).toContain("<title>not listed</title>");
    expect(view).toContain('<span class="dot k-unlisted"></span>not listed');
    expect(view).toContain('<span class="dot k-gap"></span>no data');
    // 27 complete days, 26 of them listed; the unlisted day adds nothing and is not a zero.
    expect(tiles(view)[0]?.figure).toBe("260 (partial)");
  });

  test("R69: a path the lists of the range do not hold reads not listed in its tile", async () => {
    seed("path", BEFORE, START, [{ value: "/a", perDay: 5 }]);
    seed("path", START, DUE, [{ value: "/b", perDay: 3 }]);
    const { body } = await get(`/site/${SITE}?page=/a`);
    const view = section(body);
    expect(tiles(view)[0]?.figure).toBe("not listed");
    // The figure stays not listed; the change is down to zero from 140, as the Pages list and the overview read it.
    expect(tiles(view)[0]?.change).toBe("↘ -100%");
    expect(tiles(view)[0]?.prev).toBe("vs 140");
    expect(rows(view).find((r) => r[0] === "2024-01-05")?.[1]).toBe("not listed");
  });

  test("R32: each path in the Pages list links to the site narrowed to it, range kept", async () => {
    const paths = ["/a", "/a b&c?d#e%f", SCRIPTY, `/${"x".repeat(1100)}`, "/ü/日本"];
    seed(
      "path",
      new Date("2023-01-01T00:00:00Z"),
      DUE,
      paths.map((value, i) => ({ value, perDay: 100 - i })),
    );
    const { body } = await get(`/site/${SITE}?tab=pages&range=90d&end=2023-12-31&measure=bytes`);
    const links = hrefs(body);
    const enc = (p: string) =>
      `/site/${SITE}?range=90d&end=2023-12-31&page=${encodeURIComponent(p)}`;
    expect(links).toContain(enc("/a"));
    expect(links).toContain(enc("/a b&c?d#e%f"));
    expect(links).toContain(enc("/ü/日本"));
    expect(enc("/a b&c?d#e%f")).toContain("page=%2Fa%20b%26c%3Fd%23e%25f");
    // No link carries a measure, and one too long for the address is plain text.
    expect(links.filter((l) => l.includes("page=")).every((l) => !l.includes("measure="))).toBe(
      true,
    );
    expect(links.some((l) => l.includes("xxxxxxxxxx"))).toBe(false);
    expect(body).toContain("x".repeat(1100));
    // Every one of those links is answered.
    for (const link of links.filter((l) => l.includes("page="))) {
      expect(fx.handler()(request(link)).status).toBe(200);
    }
    expect(body).not.toContain("<script>alert");
  });

  test("R54: a bad or repeated page, or one with another tab or a measure, gets 400 naming page; an unstored path gets 200", async () => {
    seed("path", BEFORE, DUE, [{ value: "/a", perDay: 3 }]);
    const bad = [
      "page=a",
      "page=",
      "page=/a&page=/b",
      "page=/a&tab=health",
      "page=/a&tab=pages",
      "page=/a&tab=visitors",
      "page=/a&measure=views",
      "page=/a&measure=visits",
      `page=/${"a".repeat(1024)}`,
      "page=/a%00b",
      "page=/a%0Ab",
      "page=/a%1Fb",
      "page=/a%7Fb",
      "page=/a%C2%85b",
      "page=/a%E2%80%AEb",
      "page=/a%E2%80%8Bb",
      "page=/a%E2%80%A8b",
      "page=/a%EF%BF%BFb",
    ];
    for (const query of bad) {
      const { response, body } = await get(`/site/${SITE}?${query}`);
      expect(response.status, query).toBe(400);
      expect(body, query).toContain("The parameter page is not valid.");
    }
    // The value is never echoed.
    const secret = await get(`/site/${SITE}?page=secret-path&tab=health`);
    expect(secret.body).not.toContain("secret-path");
    // The longest path and a legal one are fine, and so is a path nothing stored.
    for (const query of [`page=/${"a".repeat(1023)}`, "page=/a&tab=traffic", "page=/never"]) {
      expect((await get(`/site/${SITE}?${query}`)).response.status, query).toBe(200);
    }
    // An earlier parameter is named first, and an unknown site is 404 whatever the page is.
    expect((await get(`/site/${SITE}?range=x&page=a`)).body).toContain("The parameter range");
    expect((await get("/site/unknown.example.com?page=a")).response.status).toBe(404);
  });

  test("R52: markup in a path renders as text in the path view", async () => {
    seed("path", BEFORE, DUE, [{ value: SCRIPTY, perDay: 3 }]);
    const { response, body } = await get(`/site/${SITE}?page=${encodeURIComponent(SCRIPTY)}`);
    expect(response.status).toBe(200);
    const escaped = "/&lt;script&gt;alert(1)&lt;/script&gt;&quot;&#39;";
    expect(body).toContain(`<span class="crumb" aria-current="page">${escaped}</span>`);
    expect(body).toContain(`<title>${SITE}: ${escaped} - Vigia</title>`);
    expect(body).toContain(`<h2>Page ${escaped}</h2>`);
    expect(body).toContain(
      `<title>Page views counted by Cloudflare per day for ${escaped}</title>`,
    );
    expect(body).toContain(`name="page" value="${escaped}"`);
    expect(body).not.toContain("<script>alert");
    expect(body.match(/<script[ >]/g)?.length).toBe(1);
  });

  test("R72: every link and form of a path view keeps what it does not change", async () => {
    seed("path", BEFORE, DUE, [{ value: "/a&b", perDay: 3 }]);
    seedTraffic(fx.store, { sites: [SITE], from: new Date("2023-01-01T00:00:00Z"), to: DUE });
    const { body } = await get(
      `/site/${SITE}?range=90d&end=2023-12-31&page=${encodeURIComponent("/a&b")}`,
    );
    const links = hrefs(body);
    const page = "page=%2Fa%26b";
    // Earlier and later periods, and the Traffic tab, keep range, end and path.
    expect(links).toContain(`/site/${SITE}?range=90d&end=2023-10-02&${page}`);
    expect(links).toContain(`/site/${SITE}?range=90d&${page}`);
    expect(links).toContain(`/site/${SITE}?range=90d&end=2023-12-31&${page}`);
    // The site drops the path and keeps the range; the other tabs cannot carry it.
    expect(links).toContain(`/site/${SITE}?range=90d&end=2023-12-31`);
    expect(links).toContain(`/site/${SITE}?range=90d&end=2023-12-31&tab=pages`);
    expect(links).toContain(`/site/${SITE}?range=90d&end=2023-12-31&tab=health`);
    expect(links).toContain("/?range=90d&end=2023-12-31");
    // Both forms keep the path and drop the end day.
    expect(body.match(/<input type="hidden" name="page" value="\/a&amp;b">/g)?.length).toBe(2);
  });

  test("R68: a path and a range with the range form answers and keeps the path for a custom range", async () => {
    seed("path", BEFORE, DUE, [{ value: "/a", perDay: 3 }]);
    const { response, body } = await get(
      `/site/${SITE}?range=custom&from=2023-12-20&to=2023-12-29&page=/a`,
    );
    expect(response.status).toBe(200);
    expect(tiles(section(body))[0]?.figure).toBe("30");
    expect(hrefs(body)).toContain(
      `/site/${SITE}?range=custom&from=2023-12-30&to=2024-01-08&page=%2Fa`,
    );
  });
});

describe("a value's days", () => {
  test("R68: the days of one value come with null where the list holds another, and an incomplete day is left out", () => {
    seed("path", START, new Date("2023-12-20T00:00:00Z"), [{ value: "/a", perDay: 2 }], {
      incompleteDays: ["2023-12-18"],
    });
    seed("path", new Date("2023-12-20T00:00:00Z"), new Date("2023-12-21T00:00:00Z"), [
      { value: "/b", perDay: 2 },
    ]);
    expect(fx.reading.valueDays(SITE, "path", "/a", "2023-12-17", "2023-12-22")).toEqual([
      { day: "2023-12-17", sampled: false, n: 2 },
      { day: "2023-12-19", sampled: false, n: 2 },
      { day: "2023-12-20", sampled: false, n: null },
    ]);
    expect(fx.reading.valueDays(SITE, "path", "/a", "2022-01-01", "2022-02-01")).toEqual([]);
  });

  test("R46: the read of one value searches by key and never scans a table", () => {
    const db = openReadDatabase(fx.dir);
    const plan = db
      .query(`EXPLAIN QUERY PLAN ${VALUE_DAYS_SQL}`)
      .all(SITE, "path", "2023-12-17", "2024-01-14", "/a") as { detail: string }[];
    const details = plan.map((p) => p.detail).join(" ");
    expect(details).toContain("SEARCH");
    expect(details).not.toMatch(/SCAN/);
    db.close();
  });
});
