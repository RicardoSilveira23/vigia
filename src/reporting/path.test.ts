import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { beforeLine, beforeReading } from "./path-view";
import { openReadDatabase, VALUE_DAYS_SQL } from "./read-store";
import { seedBreakdown, seedTraffic } from "./seed";
import { type Fixture, fixture, readMarks, request } from "./test-support";

// The fake clock starts at 2024-01-15T12:00:00Z. The default range (30 days) is 2023-12-16 up to
// 2024-01-14, the 30 whole days (R333). The range before it starts on
// 2023-11-16.
const SITE = "example.com";
const BEFORE = new Date("2023-11-16T00:00:00Z");
const START = new Date("2023-12-16T00:00:00Z");
const DUE = new Date("2024-01-15T00:00:00Z");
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

const decode = (value: string): string =>
  value.replaceAll("&#39;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&");

interface Slot {
  readonly day: string;
  readonly text: string;
  readonly on: boolean;
  /** What is drawn: a bar, the pale box of a day that is not listed, or nothing. */
  readonly kind: "bar" | "box" | "none";
}

/** R121, R122: the slots of the daily bars, one per day or month, oldest first. */
function slots(view: string): Slot[] {
  return [
    ...view.matchAll(
      /<g class="slot( on)?" data-day="([^"]*)" data-text="([^"]*)"[^>]*>(.*?)<rect class="hit"/g,
    ),
  ].map((m) => ({
    day: decode(m[2] ?? ""),
    text: decode(m[3] ?? ""),
    on: m[1] !== undefined,
    kind: (m[4] ?? "").includes("pv-box")
      ? "box"
      : (m[4] ?? "").includes("pv-bar")
        ? "bar"
        : "none",
  }));
}

const textOf = (markup: string): string => decode(markup.replace(/<[^>]*>/g, "")).trim();

/** R121: the two figures of the path view and the line above the bars. */
function figures(view: string) {
  const blocks = [...view.matchAll(/<div class="path-figure">([\s\S]*?)<\/div>/g)].map(
    (m) => m[1] ?? "",
  );
  const [firstBlock = "", second = ""] = blocks;
  // The incomplete mark is an icon with hidden words: a text reader hears " (incomplete)".
  const first = readMarks(firstBlock);
  const part = (block: string, re: RegExp) => textOf(re.exec(block)?.[1] ?? "");
  const big = part(first, /<span class="big">([\s\S]*?)<\/span>/);
  const marks = part(
    first,
    /<span class="big">[\s\S]*?<\/span>((?: <span class="marks">[\s\S]*?<\/span>)?(?: \(incomplete\))?)/,
  );
  return {
    views: marks === "" ? big : `${big} ${marks}`,
    change: part(first, /<span class="chg [^"]*">([\s\S]*?)<\/span>/),
    prev: part(first, /<span class="meta small">(vs [\s\S]*?)<\/span><\/span>/),
    share: part(second, /<span class="big">([\s\S]*?)<\/span>/),
    rank: part(second, /<span class="meta small">([\s\S]*?)<\/span>/),
    // Each part of the readout is read as a word of its own, as on the Traffic chart.
    reading: textOf(
      (/<p class="path-readout"[^>]*>([\s\S]*?)<\/p>/.exec(view)?.[1] ?? "").replace(
        /<\/span><span/g,
        "</span> <span",
      ),
    ).replace(/\s+/g, " "),
  };
}

function hrefs(markup: string): string[] {
  return [...markup.matchAll(/href="([^"]*)"/g)].map((m) => (m[1] ?? "").replaceAll("&amp;", "&"));
}

const NOT_LISTED_TEXT = "Not listed: the page was outside the day's top 200";

describe("a site narrowed to one path", () => {
  test("R68: with a path the site page shows that path's figures, change and daily bars, and no breadcrumb", async () => {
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
    expect(body).not.toContain("Breadcrumb");
    expect(body).toContain(`<title>${SITE}: /a - Vigia</title>`);
    const view = section(body);
    // The browser source ranks the list, so its days are the figures and the bars; it holds nothing before.
    expect(figures(view)).toMatchObject({ views: "60", change: "no earlier figures", prev: "" });
    const days = slots(view);
    // The 30 whole days at 2 a day, and today as one more bar, not collected yet (R335).
    expect(days).toHaveLength(31);
    expect(days.find((d) => d.day === "Fri 5 Jan")).toMatchObject({
      text: "2 page views",
      kind: "bar",
    });
    expect(days.find((d) => d.day === "Sun 14 Jan")).toMatchObject({
      text: "2 page views",
      kind: "bar",
    });
    expect(days.find((d) => d.day === "Mon 15 Jan")).toMatchObject({
      text: "not yet collected",
      kind: "none",
    });
    // Only this path: not the other one, and not the list.
    // Only the geometry of the drawings is removed (positions, sizes, heights of the marks); labels and figures stay.
    const written = view.replace(
      / (?:x|y|x1|x2|y1|y2|cx|cy|r|rx|d|width|height|data-y)="[^"]*"/g,
      "",
    );
    expect(written).not.toContain("/b");
    expect(written).not.toContain("99");
    expect(written).not.toContain("77");
    expect(body).not.toContain('<section id="pages">');
  });

  test("R121: the path view has Pages as its current tab, a link back to the list, the path as its title and no tiles, peak line or table", async () => {
    seed("path", BEFORE, DUE, [{ value: "/a", perDay: 3 }]);
    const { body } = await get(`/site/${SITE}?range=90d&end=2023-12-31&page=/a`);
    const bar = /<nav aria-label="Tabs">[\s\S]*?<\/nav>/.exec(body)?.[0] ?? "";
    expect(bar).toContain(
      `<a href="/site/${SITE}?range=90d&amp;end=2023-12-31&amp;tab=pages" aria-current="page">`,
    );
    expect(bar.match(/aria-current/g)).toHaveLength(1);
    const view = section(body);
    expect(view).toContain(
      `<a class="back" href="/site/${SITE}?range=90d&amp;end=2023-12-31&amp;tab=pages">← Back</a>`,
    );
    expect(view).toContain('<h2 class="page-name">/a</h2>');
    for (const gone of ['class="tiles"', 'class="tile"', "Peak:", "<table", "daily points"]) {
      expect(view).not.toContain(gone);
    }
    expect(view).toContain(
      "Cloudflare counts referrers and countries for the whole site only, so they are not shown per page.",
    );
    expect(textOf(/<p class="path-legend">[\s\S]*?<\/p>/.exec(view)?.[0] ?? "")).toBe(
      "Page views that dayNot listed: outside that day's top 200",
    );
  });

  test("R121: the share of the site and the rank among its pages are of the list the figure belongs to", async () => {
    seed("path", START, DUE, [
      { value: "/a", perDay: 30 },
      { value: "/b", perDay: 10 },
      { value: "/c", perDay: 60 },
    ]);
    const first = figures(section((await get(`/site/${SITE}?page=/c`)).body));
    expect(first).toMatchObject({ share: "60.0%", rank: "1st of 3 pages" });
    const second = figures(section((await get(`/site/${SITE}?page=/a`)).body));
    expect(second).toMatchObject({
      share: "30.0%",
      rank: "2nd of 3 pages",
      views: String(30 * 30),
    });
    expect(figures(section((await get(`/site/${SITE}?page=/b`)).body)).rank).toBe("3rd of 3 pages");
  });

  test("R122: the reading is the last listed day without script, and every bucket has its reading as text in the page", async () => {
    seed("path", START, DUE, [{ value: "/a", perDay: 7 }]);
    const { body } = await get(`/site/${SITE}?page=/a`);
    const view = section(body);
    expect(figures(view).reading).toBe("Sun 14 Jan 7 page views vs no data");
    const days = slots(view);
    expect(days.filter((d) => d.on).map((d) => d.day)).toEqual(["Sun 14 Jan"]);
    // R140, I3: each day is a time element in a list that only a screen reader reads.
    const listed = /<ul class="visually-hidden">([\s\S]*?)<\/ul>/.exec(view)?.[1] ?? "";
    expect(listed.match(/<li><time datetime="\d{4}-\d{2}-\d{2}">/g)).toHaveLength(31);
    expect(textOf(listed)).toContain("Sun 14 Jan: 7 page views");
  });

  test("R68: the figures stop at the last whole day that is due and the bars are daily for 24 hours and 7 days", async () => {
    seed("path", BEFORE, DUE, [{ value: "/a", perDay: 3 }]);
    for (const range of ["24h", "7d"]) {
      const { response, body } = await get(`/site/${SITE}?range=${range}&page=/a`);
      expect(response.status).toBe(200);
      expect(section(body)).toContain('aria-label="Page views per day for /a"');
      expect(slots(section(body)).length).toBeGreaterThan(0);
    }
    const week = await get(`/site/${SITE}?range=7d&page=/a`);
    // 7d is the 7 whole days 08 to 14 January, 3 a day.
    expect(figures(section(week.body)).views).toBe("21");
  });

  test("R68: a range longer than 180 days draws one bar per month, with the running month partial", async () => {
    seed("path", new Date("2023-01-01T00:00:00Z"), DUE, [{ value: "/a", perDay: 1 }]);
    const { body } = await get(`/site/${SITE}?range=12m&page=/a`);
    const view = section(body);
    expect(view).toContain('aria-label="Page views per month for /a"');
    const months = slots(view);
    expect(months.find((m) => m.day === "Jun 2023")?.text).toBe("30 page views");
    // January 2024 is running (the unfinished bar) and holds the 14 whole days stored, 1 a day.
    expect(months.find((m) => m.day === "Jan 2024")?.text).toBe("14 page views (incomplete)");
  });

  test("R104: the reading of the running month puts the noun before its marks", async () => {
    seed("path", new Date("2024-01-01T00:00:00Z"), DUE, [{ value: "/a", perDay: 1 }]);
    const { body } = await get(`/site/${SITE}?range=12m&page=/a`);
    expect(figures(section(body)).reading).toMatch(
      /^Jan 2024 [\d,]+ page views \(incomplete\)$/,
    );
  });

  test("R68: a sampled day makes the figures estimates on both ranges", async () => {
    seed("path", BEFORE, DUE, [{ value: "/a", perDay: 4 }], { sampled: true });
    const { body } = await get(`/site/${SITE}?page=/a`);
    expect(figures(section(body))).toMatchObject({
      views: "~120 (estimate)", // 30 whole days at 4
      change: "→ ~0% (estimate)",
      prev: "vs ~120 (estimate)",
    });
    expect(body).toContain("Estimates are marked ~ and (estimate).");
  });

  test("R68: a range with an end day has no unfinished bucket and its links keep the path", async () => {
    seed("path", new Date("2023-01-01T00:00:00Z"), DUE, [{ value: "/a", perDay: 1 }]);
    const { body } = await get(`/site/${SITE}?range=90d&end=2023-12-31&page=/a`);
    const view = section(body);
    expect(view).not.toContain("(incomplete)");
    expect(view).not.toContain("not yet collected");
    expect(figures(view).views).toBe("90");
  });

  test("R68: a path with nothing stored renders the view and reads no data", async () => {
    seed("path", BEFORE, DUE, [{ value: "/a", perDay: 3 }]);
    const { response, body } = await get(`/site/${SITE}?page=/nothing`);
    expect(response.status).toBe(200);
    expect(section(body)).toContain("This path has no data. It is not listed on any day");
    expect(section(body)).toContain("← Back");
  });

  test('R327, R328: the view holds one back link reading "← Back" to the Pages tab with the range kept, also for a path with no data', async () => {
    seed("path", BEFORE, DUE, [{ value: "/a", perDay: 3 }]);
    for (const page of ["/a", "/nothing"]) {
      const { body } = await get(`/site/${SITE}?page=${page}&range=90d&end=2023-12-31`);
      const view = section(body);
      expect(view.match(/class="back"/g)).toHaveLength(1);
      expect(view).toContain(
        `<a class="back" href="/site/${SITE}?range=90d&amp;end=2023-12-31&amp;tab=pages">← Back</a>`,
      );
      expect(body).not.toContain("← All pages");
    }
  });

  test("R68: with no complete day stored the view says no data and gives no cause about lists", async () => {
    const { response, body } = await get(`/site/${SITE}?page=/a`);
    expect(response.status).toBe(200);
    expect(section(body)).toContain("<p>This path has no data.</p>");
  });

  test("R122: a day without the path in the stored list is a pale box, not a zero and not no data", async () => {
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
    const days = slots(view);
    expect(days.find((d) => d.day === "Mon 25 Dec")).toMatchObject({
      text: NOT_LISTED_TEXT,
      kind: "box",
    });
    // A day stored incomplete is no data, a different thing from a day without the path.
    expect(days.find((d) => d.day === "Sat 30 Dec")).toMatchObject({
      text: "no data",
      kind: "none",
    });
    expect(days.find((d) => d.day === "Sun 24 Dec")).toMatchObject({
      text: "10 page views",
      kind: "bar",
    });
    // 30 whole days: the 30th of December is incomplete, so 29 complete days, 28 of them listed
    // (the 25th is unlisted: adds nothing, is not a zero): 9 days from the 16th at 10 plus 19 from the 26th.
    expect(figures(view).views).toBe("280 (incomplete)");
    expect(view).toContain("Not listed: outside that day's top 200");
    expect(view).toContain("Page views that day");
    // Hovered or last, one bar is the accent one.
    expect(days.filter((d) => d.on)).toHaveLength(1);
  });

  test("R41: a path view whose figure and change are both incomplete shows the icon once", async () => {
    seed("path", BEFORE, START, [{ value: "/a", perDay: 5 }]);
    seed("path", START, DUE, [{ value: "/a", perDay: 10 }], { incompleteDays: ["2023-12-30"] });
    const { body } = await get(`/site/${SITE}?page=/a`);
    // The figure and its change, up to the preceding figure, which keeps its own mark.
    const line =
      /<span class="figure-line">[\s\S]*?(?=<span class="meta small">)/.exec(section(body))?.[0] ??
      "";
    expect(line).toContain("(incomplete)");
    expect(line.match(/class="mark-incomplete"/g)).toHaveLength(1);
  });

  test("R232: the page chart has a value label on every grid line up to a rounded top, and its bars reach that scale", async () => {
    seed("path", START, DUE, [{ value: "/a", perDay: 7 }]);
    const { body } = await get(`/site/${SITE}?page=/a`);
    expect(body).toContain(
      '<div class="y-axis"><span>8</span><span>6</span><span>4</span><span>2</span><span>0</span></div>',
    );
    // 7 of a top of 8 is 210 of the 240 px, drawn from 2 px above to hide the bottom corners.
    expect(body).toContain('y="28"');
    expect(body.indexOf('class="y-axis"')).toBeLessThan(body.indexOf('class="day-plot"'));
  });

  test("R122: a path the lists of the range do not hold reads not listed, with no change, preceding figure, rank or share value", async () => {
    seed("path", BEFORE, START, [{ value: "/a", perDay: 5 }]);
    seed("path", START, DUE, [{ value: "/b", perDay: 3 }]);
    const { body } = await get(`/site/${SITE}?page=/a`);
    const view = section(body);
    expect(figures(view).views).toBe("not listed");
    expect(figures(view)).toMatchObject({ change: "", prev: "", share: "not listed", rank: "" });
    expect(view).not.toContain('class="chg ');
    expect(slots(view).find((d) => d.day === "Fri 5 Jan")?.text).toBe(NOT_LISTED_TEXT);
  });

  test("R69, R122: with no complete day in the range, as in every 24h path view, page views and share both read no data", async () => {
    seed("path", BEFORE, DUE, [{ value: "/a", perDay: 3 }]);
    const { body } = await get(`/site/${SITE}?range=24h&page=/a`);
    expect(figures(section(body))).toMatchObject({
      views: "no data",
      share: "no data",
      change: "",
    });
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
      expect(body, query).toContain("The parameter page is not valid (V301).");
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
    expect(body).toContain(`<title>${SITE}: ${escaped} - Vigia</title>`);
    expect(body).toContain(`<h2 class="page-name">${escaped}</h2>`);
    expect(body).toContain(`aria-label="Page views per day for ${escaped}"`);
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
    // Earlier and later periods keep range, end and path; the Traffic tab leaves the path.
    expect(links).toContain(`/site/${SITE}?range=90d&end=2023-10-02&${page}`);
    expect(links).toContain(`/site/${SITE}?range=90d&${page}`);
    // The Traffic tab drops the path and keeps the range; the other tabs cannot carry it.
    expect(links).toContain(`/site/${SITE}?range=90d&end=2023-12-31`);
    expect(links).toContain(`/site/${SITE}?range=90d&end=2023-12-31&tab=pages`);
    expect(links).toContain(`/site/${SITE}?range=90d&end=2023-12-31&tab=health`);
    // The presets keep the path and drop the end day; the site switcher drops the path.
    expect(links).toContain(`/site/${SITE}?range=7d&${page}`);
  });

  test("R68: a path and a range with the range form answers and keeps the path for a custom range", async () => {
    seed("path", BEFORE, DUE, [{ value: "/a", perDay: 3 }]);
    const { response, body } = await get(
      `/site/${SITE}?range=custom&from=2023-12-20&to=2023-12-29&page=/a`,
    );
    expect(response.status).toBe(200);
    expect(figures(section(body)).views).toBe("30");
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

  test("R165: the days of several values come in one read, the same as each value's own, without a day that is not complete", () => {
    seed(
      "path",
      START,
      new Date("2023-12-20T00:00:00Z"),
      [
        { value: "/a", perDay: 2 },
        { value: "/b", perDay: 3 },
      ],
      { incompleteDays: ["2023-12-18"] },
    );
    seed("path", new Date("2023-12-20T00:00:00Z"), new Date("2023-12-21T00:00:00Z"), [
      { value: "/b", perDay: 5 },
    ]);
    const many = fx.reading.valueDaysMany(
      SITE,
      "path",
      ["/a", "/b", "/none"],
      "2023-12-17",
      "2023-12-22",
    );
    for (const value of ["/a", "/b"]) {
      const own = fx.reading
        .valueDays(SITE, "path", value, "2023-12-17", "2023-12-22")
        .flatMap((d): [string, number][] => (d.n === null ? [] : [[d.day, d.n]]));
      expect([...(many.get(value) ?? new Map<string, number>())]).toEqual(own);
    }
    expect(many.has("/none")).toBe(false);
    expect(many.get("/a")?.has("2023-12-18")).toBe(false);
    expect(fx.reading.valueDaysMany(SITE, "path", [], "2023-12-17", "2023-12-22").size).toBe(0);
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

  test("R279: the preceding range is a dashed line over the bars, and the readout gives 'vs' the same day before", async () => {
    seed("path", BEFORE, START, [{ value: "/a", perDay: 5 }]);
    seed("path", START, DUE, [{ value: "/a", perDay: 10 }]);
    const { body } = await get(`/site/${SITE}?page=/a`);
    const view = section(body);
    expect(view).toContain('<svg class="pv-before"');
    expect(view).toMatch(/<svg class="pv-before"[^>]*><path d="M[^"]+"\/><\/svg>/);
    // The reading without script: the last listed day with the figure of the day it is paired with.
    expect(figures(view).reading).toBe("Sun 14 Jan 10 page views vs 5");
    expect(view).toContain('data-before="vs 5"');
    // No preceding range, no line and no clause.
    const all = section((await get(`/site/${SITE}?page=/a&range=all`)).body);
    expect(all).not.toContain("pv-before");
    expect(figures(all).reading).not.toContain(" vs ");
  });

  test("R279: the days not yet collected are marked as dotted boxes and read not yet collected", async () => {
    seed("path", START, DUE, [{ value: "/a", perDay: 10 }]);
    const view = section((await get(`/site/${SITE}?page=/a`)).body);
    // Only today, 2024-01-15, has not been collected: yesterday is stored.
    expect(view.match(/<svg class="pv-wait"/g)).toHaveLength(1);
    expect(slots(view).filter((d) => d.text === "not yet collected")).toHaveLength(1);
  });

  test("R338: at 00:30 UTC yesterday, not stored yet, is incomplete, not missing, beside today", async () => {
    seed("path", START, DUE, [{ value: "/a", perDay: 10 }]);
    // The clock moves to 2024-01-16 00:30: yesterday is the 15th and the first run has not stored it.
    await fx.clock.sleep(12.5 * 3_600_000);
    const view = section((await get(`/site/${SITE}?page=/a`)).body);
    expect(view.match(/<svg class="pv-wait"/g)).toHaveLength(2);
    const waiting = slots(view).filter((d) => d.text === "not yet collected");
    expect(waiting.map((d) => d.day)).toEqual(["Mon 15 Jan", "Tue 16 Jan"]);
    expect(slots(view).some((d) => d.text === "no data")).toBe(false);
  });
});

describe("the line of the preceding range", () => {
  test("R295: a run of buckets is one straight stroke through every bucket centre, on the scale of the bars", () => {
    // Four buckets: centres at 12.5, 37.5, 62.5 and 87.5 of 100; a value of the top is at height 0.
    expect(beforeLine([10, 20, 10, 0], 20, 100)).toEqual({
      line: "M12.5 50L37.5 0L62.5 50L87.5 100",
      dots: "",
    });
  });

  test("R296: a bucket with no figure ends the stroke, and a run of one is a dot", () => {
    expect(beforeLine([5, null, 5, null, 5, 5], 10, 10)).toEqual({
      line: "M75 5L91.667 5",
      dots: "M8.333 5h.01 M41.667 5h.01",
    });
    expect(beforeLine([null, null], 10, 10)).toEqual({ line: "", dots: "" });
  });

  test("R279: the reading gives the same bucket before as 'vs' its figure, 'vs no data' without one, and nothing without a preceding range", () => {
    const point = (value: number | null, pending = false) => ({
      key: "2024-01-01",
      label: "1 Jan",
      value,
      estimate: false,
      partial: false,
      pending,
    });
    expect(beforeReading(point(1234))).toBe("vs 1,234");
    expect(beforeReading(point(null))).toBe("vs no data");
    expect(beforeReading(point(5, true))).toBe("vs no data");
    expect(beforeReading(undefined)).toBeNull();
  });
});
