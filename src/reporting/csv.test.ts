import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type CsvBlock, formatCsv, safeFileName } from "./csv";
import { seedBreakdown, seedTraffic } from "./seed";
import { type Fixture, fixture, request } from "./test-support";

// The fake clock starts at 2024-01-15T12:00:00Z; the 30 whole days of the default range are
// 2023-12-16 up to, not including, 2024-01-15 (R333).
const NOW = new Date("2024-01-15T12:00:00Z");
const FROM = new Date("2023-12-16T00:00:00Z");
const TO = new Date("2024-01-15T00:00:00Z");
const SITE = "example.com";
const DAYS = 30;

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
  seedTraffic(fx.store, { sites: [SITE], from: new Date("2023-06-01T00:00:00Z"), to: NOW });
});
afterEach(() => fx.close());

function seedPaths(values: { value: string; perDay: number }[]) {
  seedBreakdown(fx.store, { site: SITE, breakdown: "browser_path", from: FROM, to: TO, values });
}

async function csv(query: string): Promise<{ response: Response; text: string }> {
  const response = fx.handler()(request(`/site/${SITE}${query}`));
  return { response, text: await response.text() };
}

async function page(path: string): Promise<string> {
  return await fx.handler()(request(path)).text();
}

/** The lines of the named block after its name, up to the empty line. */
function block(text: string, title: string): string[][] {
  const lines = text.split("\r\n");
  const at = lines.indexOf(title);
  if (at < 0) throw new Error(`no block ${title}`);
  const end = lines.indexOf("", at);
  return lines.slice(at + 1, end < 0 ? lines.length : end).map((l) => l.split(","));
}

const titlesOf = (text: string) => text.split("\r\n\r\n").map((b) => b.split("\r\n")[0]);

describe("the link", () => {
  test("R172: Traffic, Pages and Health offer a CSV link with the same address and format=csv; the one-page view too; no other page does", async () => {
    // R322, R323: a button in the header and a text link in the footer, both to the same address.
    const links = (body: string) =>
      [...body.matchAll(/<a class="(?:btn tool csv|csv foot-only)" href="([^"]*)" download/g)].map(
        (m) => m[1],
      );
    const base = `/site/${SITE}`;
    const cases = [
      [
        `${base}?range=7d&measure=views&grain=hour`,
        `${base}?range=7d&amp;measure=views&amp;grain=hour&amp;format=csv`,
      ],
      [`${base}?tab=pages&order=changed`, `${base}?tab=pages&amp;order=changed&amp;format=csv`],
      [`${base}?tab=health&range=90d`, `${base}?range=90d&amp;tab=health&amp;format=csv`],
      [base, `${base}?format=csv`],
      [`${base}?page=%2Fa`, `${base}?page=%2Fa&amp;format=csv`],
    ] as const;
    for (const [path, href] of cases) {
      const body = await page(path);
      expect(links(body)).toEqual([href, href]);
      expect(body).toContain('aria-label="Download CSV"');
      expect(body).toContain('aria-label="Download CSV">CSV</a>');
      expect(body).not.toContain('style="stroke');
    }
    for (const path of ["/", "/status", "/nothing-here"]) {
      const body = await page(path);
      expect(body).not.toContain("format=csv");
      expect(body).not.toContain("csv foot-only");
      expect(body).not.toContain("tool csv");
    }
  });

  test("R172: the link is a plain anchor with no script of its own", async () => {
    const body = await page(`/site/${SITE}`);
    for (const anchor of body.match(/<a class="(?:btn tool csv|csv foot-only)"[^>]*>/g) ?? []) {
      expect(anchor).toContain(" download");
      expect(anchor).not.toMatch(/ onw+=|data-/);
    }
    expect(body.match(/<a class="(?:btn tool csv|csv foot-only)"/g)).toHaveLength(2);
  });
});

describe("the file", () => {
  test("R173: the chart's buckets come first, then each list, each block named by its first row and set off by an empty line", async () => {
    seedPaths([
      { value: "/a", perDay: 100 },
      { value: "/b", perDay: 50 },
    ]);
    const { response, text } = await csv("?format=csv");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(text.endsWith("\r\n")).toBe(true);
    expect(text.replaceAll("\r\n", "").includes("\n")).toBe(false);
    expect(titlesOf(text).slice(0, 3)).toEqual(["Measures", "Visits per day", "Pages"]);
    const chart = block(text, "Visits per day");
    expect(chart[0]).toEqual([
      "bucket",
      "visits",
      "estimate",
      "partial",
      "earlier_bucket",
      "earlier_value",
    ]);
    expect(chart[1]?.[0]).toBe("2023-12-16");
    for (const row of chart.slice(1)) expect(row[0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Figures as stored: no separators.
    for (const row of chart.slice(1)) expect(row[1]).toMatch(/^\d*$/);
    expect(block(text, "Pages")).toEqual([
      ["path", "page_views"],
      ["/a", String(100 * DAYS)],
      ["/b", String(50 * DAYS)],
    ]);
  });

  test("R173: a figure in the file equals the page's for the same fixture", async () => {
    seedPaths([{ value: "/a", perDay: 7 }]);
    const pages = await page(`/site/${SITE}?tab=pages`);
    const { text } = await csv("?tab=pages&format=csv");
    expect(block(text, "Pages")[1]).toEqual([
      "1",
      "/a",
      String(7 * DAYS),
      "",
      "",
      "",
      "",
      "",
      "",
      "100",
    ]);
    expect(pages).toContain(`<span class="num">${String(7 * DAYS)}</span>`);
    const traffic = await csv("?format=csv");
    const visits = block(traffic.text, "Measures")[1];
    const body = await page(`/site/${SITE}`);
    expect(body).toContain(
      `<span class="m-value">${Number(visits?.[2]).toLocaleString("en-US")}</span>`,
    );
  });

  test("R173: the Health file holds the blocks of the tab", async () => {
    const { response, text } = await csv("?tab=health&format=csv");
    expect(titlesOf(text)).toEqual([
      "Answers per day",
      "Paths not found",
      "Paths with server errors",
      "Speed",
      "Blocked or challenged",
      "Who is asking",
      "Data served",
      "Watched paths",
      "Checks",
    ]);
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="example.com-health-2023-12-16-to-2024-01-14.csv"',
    );
  });

  test("R173: a field with a comma, a quote or a line break is quoted as RFC 4180 says", () => {
    const blocks: CsvBlock[] = [
      {
        title: "T",
        header: ["a", "b"],
        rows: [
          ['x,"y"', "line\nbreak"],
          [1, null],
        ],
      },
      { title: "U", header: ["c"], rows: [] },
    ];
    expect(formatCsv(blocks)).toBe('T\r\na,b\r\n"x,""y""","line\nbreak"\r\n1,\r\n\r\nU\r\nc\r\n');
  });

  test("R173: the file name keeps A-Za-z0-9._- only", () => {
    expect(safeFileName(["a/b c", "traffic", "30d"], "csv")).toBe("a-b-c-traffic-30d.csv");
  });

  test("R173: the response is an attachment named by site, tab and range, with the headers every page has", async () => {
    const { response } = await csv("?format=csv&range=7d");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="example.com-traffic-2024-01-08-to-2024-01-14.csv"',
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'self'");
    const custom = await csv("?format=csv&from=2024-01-01&to=2024-01-10");
    expect(custom.response.headers.get("content-disposition")).toBe(
      'attachment; filename="example.com-traffic-2024-01-01-to-2024-01-10.csv"',
    );
  });
});

describe("what a cell may begin with", () => {
  test("R174: a path =HYPERLINK(...) is written as '=HYPERLINK(...)", async () => {
    seedPaths([{ value: '=HYPERLINK("http://x.example","go")', perDay: 3 }]);
    const { text } = await csv("?tab=pages&format=csv");
    expect(text).toContain(`"'=HYPERLINK(""http://x.example"",""go"")"`);
    expect(text).not.toContain(",=HYPERLINK");
    expect(text).not.toContain(',"=HYPERLINK');
  });

  test("R174: a cell beginning with +, -, @, a tab or a carriage return is written behind a single quote", () => {
    for (const lead of ["=", "+", "-", "@", "\t", "\r"]) {
      const written = formatCsv([{ title: "T", header: ["h"], rows: [[`${lead}x`]] }]);
      const cell = (written.split("\r\nh\r\n")[1] ?? "").replaceAll('"', "");
      expect(cell).toBe(`'${lead}x\r\n`);
    }
    expect(formatCsv([{ title: "T", header: ["h"], rows: [["a=b"]] }])).toContain("\r\na=b\r\n");
  });
});

describe("errors", () => {
  test("R175: an unknown site gives 404 and no figures; a bad range gives 400", async () => {
    seedPaths([{ value: "/a", perDay: 100 }]);
    const missing = fx.handler()(request("/site/nope.example?format=csv"));
    expect(missing.status).toBe(404);
    expect(missing.headers.get("content-disposition")).toBeNull();
    expect(await missing.text()).not.toContain("bucket");
    const bad = await csv("?range=nope&format=csv");
    expect(bad.response.status).toBe(400);
    expect(bad.response.headers.get("content-disposition")).toBeNull();
    expect(bad.text).not.toContain("bucket");
    expect(bad.text).not.toContain("page_views");
    expect(fx.handler()(request(`/site/${SITE}?range=nope`)).status).toBe(400);
    for (const odd of [
      "?format=xml",
      "?format=csv&format=csv",
      "?format=",
      "?page=%2Fa&format=xml",
    ]) {
      expect((await csv(odd)).response.status).toBe(400);
    }
  });
  test("R175: on the one-page view an unknown site gives 404 and a bad range 400, with no file", async () => {
    const missing = fx.handler()(request("/site/nope.example?page=%2Fa&format=csv"));
    expect(missing.status).toBe(404);
    expect(missing.headers.get("content-disposition")).toBeNull();
    const bad = await csv("?page=%2Fa&range=nope&format=csv");
    expect(bad.response.status).toBe(400);
    expect(bad.response.headers.get("content-disposition")).toBeNull();
  });
});

describe("the one-page view's file", () => {
  const A = "?page=%2Fa&format=csv";
  const header = "bucket,page_views,estimate,partial,earlier_bucket,earlier_value";

  function seedBoth() {
    seedBreakdown(fx.store, {
      site: SITE,
      breakdown: "browser_path",
      from: new Date("2023-11-16T00:00:00Z"),
      to: TO,
      values: [
        { value: "/a", perDay: 40 },
        { value: "/b", perDay: 5 },
      ],
    });
  }

  test("R173: one row per day the bars draw, with the page's views and the preceding range's; a day not yet due is an empty cell", async () => {
    seedBoth();
    const { response, text } = await csv(A);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(titlesOf(text)).toEqual(["Page views per day"]);
    const rows = block(text, "Page views per day");
    expect(rows[0]?.join(",")).toBe(header);
    expect(rows[1]).toEqual(["2023-12-16", "40", "", "", "2023-11-16", "40"]);
    // Days due carry a figure; the day still open, 2024-01-15, is drawn pending and written empty.
    const due = rows.slice(1).filter((r) => r[1] !== "");
    expect(due).toHaveLength(DAYS);
    expect(rows.at(-1)).toEqual(["2024-01-15", "", "", "", "", ""]); // today has no day of the period before to sit against
    // The file's figures are the ones the page shows.
    const total = due.reduce((n, r) => n + Number(r[1]), 0);
    expect(await page(`/site/${SITE}?page=%2Fa`)).toContain(total.toLocaleString("en-US"));
  });

  test("R173: a path with no data answers 200 with the header row alone", async () => {
    seedBoth();
    const { response, text } = await csv("?page=%2Fnever&format=csv");
    expect(response.status).toBe(200);
    expect(text).toBe(`Page views per day\r\n${header}\r\n`);
  });

  test("R173: a 12-month range writes one row per month", async () => {
    seedBoth();
    const { text } = await csv("?page=%2Fa&range=12m&format=csv");
    expect(titlesOf(text)).toEqual(["Page views per month"]);
    const rows = block(text, "Page views per month").slice(1);
    expect(rows.length).toBeGreaterThan(1);
    for (const row of rows) expect(row[0]).toMatch(/^\d{4}-\d{2}$/);
  });

  test("R172: the file name names the site, the page and the first and last day; a hostile path cannot break out of it", async () => {
    seedBoth();
    const plain = await csv(A);
    expect(plain.response.headers.get("content-disposition")).toBe(
      'attachment; filename="example.com-page--a-2023-12-16-to-2024-01-14.csv"',
    );
    for (const hostile of [
      '/a"; filename="x.exe',
      "/a\r\nSet-Cookie: x=1",
      "/../../etc/passwd",
      "/café/☃\\x",
    ]) {
      const { response } = await csv(`?page=${encodeURIComponent(hostile)}&format=csv`);
      // A path the address rules refuse (control characters) is the page's 400 with no file.
      expect([200, 400]).toContain(response.status);
      const disposition = response.headers.get("content-disposition");
      if (response.status === 400) expect(disposition).toBeNull();
      else expect(disposition).toMatch(/^attachment; filename="[A-Za-z0-9._-]+\.csv"$/);
      expect(response.headers.get("set-cookie")).toBeNull();
    }
  });
});
