import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DAY_MS } from "../collection/window";
import { CSS } from "./assets";
import { type RangeTarget, resolveRange, stepRange } from "./range";
import { parseQuery } from "./rules";
import { seedTraffic } from "./seed";
import { type Fixture, fixture, HOSTILE, request, SITES } from "./test-support";

// The fake clock starts at 2024-01-15T12:00:00Z; the seeded data starts on 2023-06-01.
const NOW = new Date("2024-01-15T12:00:00Z");
const FIRST = new Date("2023-06-01T00:00:00Z");
const OLD = new Date("2020-01-01T00:00:00Z");

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
  seedTraffic(fx.store, { sites: SITES, from: FIRST, to: NOW });
});
afterEach(() => fx.close());

async function get(path: string) {
  const response = fx.handler()(request(path));
  return { response, body: await response.text() };
}

function parse(search: string) {
  const query = parseQuery(new URLSearchParams(search), NOW);
  if (!query.ok) throw new Error("bad query in test");
  return query;
}

/** The query string that sets a range; the plain 30 days needs none. */
function address(target: RangeTarget): string {
  if (target.range === "custom") {
    return `range=custom&from=${target.from}&to=${target.to}`;
  }
  if (target.end !== undefined) return `range=${target.range}&end=${target.end}`;
  return target.range === "30d" ? "" : `range=${target.range}`;
}

/** Where a step from `search` leads, or null when it is inert. */
function step(search: string, direction: "earlier" | "later", earliest: Date | null = FIRST) {
  const target = stepRange(parse(search), NOW, direction, earliest);
  return target === null ? null : address(target);
}

const control = (body: string) =>
  /<div class="range-control[^"]*">[\s\S]*?<\/nav>\n<\/div>/.exec(body)?.[0] ?? "";
/** The markup of an inert step: no address, an arrow drawn inline and a hidden name. */
const inert = (direction: "earlier" | "later") =>
  `<a class="step ${direction}" aria-disabled="true"><svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false"><path d="${direction === "earlier" ? "M12 4 6 10l6 6" : "M8 4l6 6-6 6"}"/></svg><span class="visually-hidden">${direction === "earlier" ? "Earlier" : "Later"} period</span></a>`;
const hrefs = (markup: string) => [...markup.matchAll(/href="([^"]*)"/g)].map((m) => m[1] ?? "");

describe("range with an end day", () => {
  test("R31: a named range with an end date covers whole UTC days ending that day", async () => {
    const resolved = (search: string) => {
      const range = resolveRange(parse(search), NOW, null);
      return { range, days: (range.end.getTime() - range.start.getTime()) / DAY_MS };
    };
    const month = resolved("range=30d&end=2024-01-10").range;
    expect(month.start.toISOString()).toBe("2023-12-12T00:00:00.000Z");
    expect(month.end.toISOString()).toBe("2024-01-11T00:00:00.000Z");
    expect(month.previous?.start.toISOString()).toBe("2023-11-12T00:00:00.000Z");
    expect(month.resolution).toBe("day");
    expect(resolved("range=24h&end=2024-01-10").days).toBe(1);
    expect(resolved("range=24h&end=2024-01-10").range.resolution).toBe("hour");
    expect(resolved("range=7d&end=2024-01-10").days).toBe(7);
    expect(resolved("range=90d&end=2024-01-10").days).toBe(90);
    expect(resolved("range=12m&end=2024-01-10").days).toBe(365);
    expect(resolved("range=12m&end=2024-01-10").range.resolution).toBe("month");

    const { response, body } = await get("/site/example.com?range=30d&end=2024-01-10");
    expect(response.status).toBe(200);
    expect(body).toContain(
      '<time datetime="2023-12-12">12 Dec 2023</time> to <time datetime="2024-01-10">10 Jan 2024</time><span class="against"> · against <time datetime="2023-11-12">12 Nov</time> to <time datetime="2023-12-11">11 Dec 2023</time>',
    );
    // Every day of the range has ended: no unfinished bucket.
    expect(body).not.toContain("(incomplete)");
    // The chart's table only: the lists under it have rows of their own.
    const chart = body.slice(0, body.indexOf('<div class="traffic-lists">'));
    expect((chart.match(/<tr[^>]*><th scope="row">/g) ?? []).length).toBe(30);
  });
});

describe("earlier and later", () => {
  test("R70: earlier and later move the range by its own length and keep its kind", () => {
    expect(step("", "earlier")).toBe("range=30d&end=2023-12-16");
    expect(step("range=24h", "earlier")).toBe("range=24h&end=2024-01-14");
    expect(step("range=7d", "earlier")).toBe("range=7d&end=2024-01-08");
    expect(step("range=12m", "earlier", new Date("2020-01-01T00:00:00Z"))).toBe(
      "range=12m&end=2023-01-15",
    );
    expect(step("range=30d&end=2023-12-16", "earlier")).toBe("range=30d&end=2023-11-16");
    expect(step("range=30d&end=2023-11-16", "later")).toBe("range=30d&end=2023-12-16");
    // A custom range gets both dates shifted by its length.
    expect(step("from=2023-12-12&to=2023-12-21", "earlier")).toBe(
      "range=custom&from=2023-12-02&to=2023-12-11",
    );
    expect(step("from=2023-12-01&to=2023-12-10", "later")).toBe(
      "range=custom&from=2023-12-11&to=2023-12-20",
    );
    // From any range, earlier and then later returns to the same address.
    for (const search of [
      "",
      "range=24h",
      "range=7d",
      "range=90d",
      "range=12m",
      "range=30d&end=2023-12-01",
      "range=7d&end=2023-12-01",
      "range=custom&from=2023-12-01&to=2023-12-10",
    ]) {
      const query = parse(search);
      const back = stepRange(query, NOW, "earlier", OLD);
      expect(back).not.toBeNull();
      const again = stepRange(parse(address(back as RangeTarget)), NOW, "later", OLD);
      expect(again === null ? null : address(again)).toBe(address(query));
    }
  });

  test("R71: later is inert at the current day, earlier before the oldest data, both for all", async () => {
    // Later: a range ending now, and a custom range ending on or after the current day.
    expect(step("", "later")).toBeNull();
    expect(step("range=7d", "later")).toBeNull();
    expect(step("from=2024-01-01&to=2024-01-15", "later")).toBeNull();
    expect(step("from=2024-01-01&to=2024-02-15", "later")).toBeNull();
    // A later step that would pass the current day lands on the plain named range, or ends today.
    expect(step("range=30d&end=2024-01-10", "later")).toBe("");
    expect(step("range=7d&end=2024-01-14", "later")).toBe("range=7d");
    expect(step("from=2024-01-01&to=2024-01-10", "later")).toBe(
      "range=custom&from=2024-01-06&to=2024-01-15",
    );
    // Earlier: inert when the earlier range ends before the oldest stored hour.
    expect(step("range=30d&end=2023-07-01", "earlier")).toBe("range=30d&end=2023-06-01");
    expect(step("range=30d&end=2023-06-30", "earlier")).toBeNull();
    expect(step("range=30d&end=2023-07-01", "earlier", null)).toBeNull();
    expect(step("from=2023-06-11&to=2023-06-20", "earlier")).toBe(
      "range=custom&from=2023-06-01&to=2023-06-10",
    );
    expect(step("from=2023-06-01&to=2023-06-10", "earlier")).toBeNull();
    // The range all has neither.
    expect(step("range=all", "earlier")).toBeNull();
    expect(step("range=all", "later")).toBeNull();
    // A range that would leave the calendar is inert, not an error.
    expect(
      step("from=0100-01-01&to=0100-01-10", "earlier", new Date("0010-01-01T00:00:00Z")),
    ).toBeNull();
    expect(step("from=9999-12-01&to=9999-12-31", "later")).toBeNull();

    // On the page the inert link is the same element without an address.
    const now = (await get("/")).body;
    expect(now).toContain(inert("later"));
    expect(now).toContain('<a class="step earlier" href="/?range=30d&amp;end=2023-12-16"><svg');
    const all = (await get("/site/example.com?range=all")).body;
    expect(all).toContain(inert("earlier"));
    expect(all).toContain(inert("later"));
    const oldest = (await get("/site/example.com?range=30d&end=2023-06-30")).body;
    expect(oldest).toContain(inert("earlier"));
    expect(oldest).toContain(
      '<a class="step later" href="/site/example.com?range=30d&amp;end=2023-07-30"><svg',
    );
  });
});

describe("end in the address", () => {
  test("R54: a bad, future or repeated end date, or one with all or custom, gets 400 naming end", async () => {
    for (const search of [
      "end=2024-02-30",
      "end=x",
      "end=2024-01-15",
      "end=2024-01-16",
      "end=2024-01-10&end=2024-01-09",
      "range=all&end=2023-12-01",
      "range=custom&from=2023-12-01&to=2023-12-10&end=2023-12-01",
      "from=2023-12-01&to=2023-12-10&end=2023-12-01",
      `end=${encodeURIComponent(HOSTILE)}`,
      `end=${"9".repeat(5000)}`,
    ]) {
      for (const path of ["/", "/site/example.com"]) {
        const { response, body } = await get(`${path}?${search}`);
        expect(response.status).toBe(400);
        expect(body).toContain("The parameter end is not valid (V301).");
        expect(body).not.toContain("<script>alert");
        expect(body).not.toContain("2023-12-01");
        expect(body).not.toContain("2024-02-30");
      }
    }
    // An earlier parameter is named first; the day before today is the newest end that is allowed.
    expect((await get("/?range=x&end=x")).body).toContain(
      "The parameter range is not valid (V301).",
    );
    expect((await get("/?end=x&tab=x")).body).toContain("The parameter end is not valid (V301).");
    expect((await get("/?range=7d&end=2024-01-14")).response.status).toBe(200);
    expect((await get("/?range=12m&end=2023-12-01")).response.status).toBe(200);
  });
});

describe("links and forms", () => {
  test("R72: every link and form keeps the parameters it does not change", async () => {
    const page = (await get("/site/example.com?range=30d&end=2023-12-20&tab=pages&measure=speed"))
      .body;
    const kept = "/site/example.com?range=30d&amp;end=2023-12-20";
    const nav = control(page);
    // Earlier, the five presets (each sets the whole range) and later.
    expect(hrefs(nav)).toEqual([
      "/site/example.com?range=30d&amp;end=2023-11-20&amp;tab=pages&amp;measure=speed",
      "/site/example.com?range=24h&amp;tab=pages&amp;measure=speed",
      "/site/example.com?range=7d&amp;tab=pages&amp;measure=speed",
      "/site/example.com?tab=pages&amp;measure=speed",
      "/site/example.com?range=90d&amp;tab=pages&amp;measure=speed",
      "/site/example.com?range=12m&amp;tab=pages&amp;measure=speed",
      // The menu below 700 px holds the six named ranges.
      "/site/example.com?range=24h&amp;tab=pages&amp;measure=speed",
      "/site/example.com?range=7d&amp;tab=pages&amp;measure=speed",
      "/site/example.com?tab=pages&amp;measure=speed",
      "/site/example.com?range=90d&amp;tab=pages&amp;measure=speed",
      "/site/example.com?range=12m&amp;tab=pages&amp;measure=speed",
      "/site/example.com?range=all&amp;tab=pages&amp;measure=speed",
      "/site/example.com?tab=pages&amp;measure=speed",
    ]);
    // The tabs keep the range with its end day.
    const tabs = /<nav aria-label="Tabs">[\s\S]*?<\/nav>/.exec(page)?.[0] ?? "";
    expect(hrefs(tabs)).toEqual([
      `${kept}&amp;measure=speed`,
      `${kept}&amp;tab=pages&amp;measure=speed`,
      `${kept}&amp;tab=health&amp;measure=speed`,
    ]);
    // The one form, the site switcher, keeps the range with its end day, the tab and the measure.
    expect(nav).not.toContain("<form");
    const forms = [...page.matchAll(/<form [\s\S]*?<\/form>/g)].map((m) => m[0]);
    expect(forms).toHaveLength(1);
    for (const form of forms) {
      expect(form).toContain('<input type="hidden" name="tab" value="pages">');
      expect(form).toContain('<input type="hidden" name="measure" value="speed">');
      expect(form).toContain('<input type="hidden" name="end" value="2023-12-20">');
      expect(form).toContain('action="/site/example.com"');
    }

    // The Traffic tab's tiles, and the overview's rows and entries, keep it too.
    const traffic = (await get("/site/example.com?range=7d&end=2023-12-20&measure=views")).body;
    const tiles = [...traffic.matchAll(/<a class="measure" href="([^"]*)"/g)].map((m) => m[1]);
    expect(tiles).toHaveLength(4);
    for (const href of tiles) expect(href).toContain("range=7d&amp;end=2023-12-20");
    // A site with half its requests answered 5xx has a check to look at on the overview.
    const days = Array.from({ length: 120 }, (_, i) =>
      new Date(Date.parse("2023-08-01T00:00:00Z") + i * DAY_MS).toISOString().slice(0, 10),
    );
    fx.store.writeDaily(
      "status",
      days.flatMap((day) => [
        { site: "example.com", day, other: false, value: "200", requests: 500, sampled: false },
        { site: "example.com", day, other: false, value: "500", requests: 500, sampled: false },
      ]),
      days.map((day) => ({
        site: "example.com",
        day,
        total: 1000,
        sampled: false,
        complete: true,
      })),
      undefined,
    );
    const overview = (await get("/?range=90d&end=2023-12-20&measure=speed")).body;
    const entries = /<section id="banners"[\s\S]*?<\/section>/.exec(overview)?.[0] ?? "";
    const entryLinks = hrefs(entries);
    expect(entryLinks.length).toBeGreaterThan(0);
    for (const href of entryLinks) {
      expect(href).toBe(
        "/site/example.com?range=90d&amp;end=2023-12-20&amp;tab=health&amp;measure=speed#check-errors",
      );
    }
    const rows = [...overview.matchAll(/<a class="site-row" href="([^"]*)"/g)].map((m) => m[1]);
    expect(rows).toHaveLength(SITES.length);
    for (const href of rows)
      expect(href).toContain("range=90d&amp;end=2023-12-20&amp;measure=speed");
    for (const href of hrefs(overview).filter((h) => h.startsWith("/site/"))) {
      expect(href).toContain("range=90d&amp;end=2023-12-20");
      expect(href).toContain("measure=speed");
    }
    // A custom range keeps its dates in every link, and its steps shift both.
    const custom = (await get("/site/example.com?from=2023-12-01&to=2023-12-10&tab=health")).body;
    const steps = hrefs(control(custom)).filter((href) => href.includes("custom"));
    expect(steps).toEqual([
      "/site/example.com?range=custom&amp;from=2023-11-21&amp;to=2023-11-30&amp;tab=health",
      "/site/example.com?range=custom&amp;from=2023-12-11&amp;to=2023-12-20&amp;tab=health",
    ]);
  });
});

describe("the range control", () => {
  const PAGES = ["/", "/site/example.com", "/site/example.com?tab=health&measure=speed"];
  const SEARCHES = [
    "",
    "range=24h",
    "range=7d",
    "range=90d",
    "range=12m",
    "range=all",
    "range=30d&end=2023-12-20",
    "range=24h&end=2023-12-20",
    "from=2023-12-01&to=2023-12-10",
  ];

  /** The control with what changes from range to range taken out: values, labels and targets. */
  const skeleton = (markup: string) =>
    markup
      .replace(/ href="[^"]*"/g, "")
      .replace(/ aria-disabled="true"/g, "")
      .replace(/ aria-current="true"/g, "")
      .replace(/<summary>[\s\S]*?<\/summary>/g, "<summary></summary>");

  test("R76: the range control is the same markup on every range but for values and link targets", async () => {
    for (const page of PAGES) {
      const join = page.includes("?") ? "&" : "?";
      const first = skeleton(control((await get(page)).body));
      expect(first).not.toBe("");
      for (const search of SEARCHES) {
        const next = (await get(`${page}${join}${search}`)).body;
        expect(skeleton(control(next))).toBe(first);
      }
    }
    // Both pages hold one dates line under the title, for a height that does not change.
    for (const page of ["/", "/site/example.com"]) {
      expect((await get(page)).body).toContain('<p class="dates">');
    }
  });

  test("R87: range, earlier and later work as links, with no form and no script", async () => {
    const page = (await get("/site/example.com?tab=pages")).body;
    const nav = control(page);
    expect(nav).toMatch(
      /<a class="step earlier" href="[^"]+"><svg[^>]*>.*?<\/svg><span class="visually-hidden">Earlier period<\/span><\/a>/,
    );
    expect(nav).not.toMatch(/<form|<select|<option|<input|<button/);
    // The five presets are links, named in full; the menu below 700 px holds the six named ranges.
    const presets = /<div class="presets"[\s\S]*?<\/div>/.exec(nav)?.[0] ?? "";
    expect([...presets.matchAll(/<a [^>]*aria-label="([^"]*)"/g)].map((m) => m[1])).toEqual([
      "24 hours",
      "7 days",
      "30 days",
      "90 days",
      "12 months",
    ]);
    expect([...presets.matchAll(/>([^<]*)<\/a>/g)].map((m) => m[1])).toEqual([
      "24h",
      "7d",
      "30d",
      "90d",
      "12m",
    ]);
    const menu = /<details class="range-menu">[\s\S]*?<\/details>/.exec(nav)?.[0] ?? "";
    expect([...menu.matchAll(/<li><a [^>]*>([^<]*)<\/a>/g)].map((m) => m[1])).toEqual([
      "24 hours",
      "7 days",
      "30 days",
      "90 days",
      "12 months",
      "All",
    ]);
    expect(nav).not.toMatch(/ on[a-z]+=|<script|style=/);
    // The chosen range is marked in both.
    expect(presets).toContain('aria-label="30 days" aria-current="true">30d</a>');
    expect(menu).toContain('aria-current="true">30 days</a>');
    // The button names the range and, on a site page, its dates under it (R152).
    expect(menu).toContain('<span class="range-name">Last 30 days');
    expect(menu).toMatch(
      /<span class="range-dates"><time [^>]*>\d+ \w+<\/time> to <time [^>]*>\d+ \w+<\/time><\/span>/,
    );
    const ending = control((await get("/?range=30d&end=2023-12-20")).body);
    expect(ending).toContain('<span class="range-name">30 days');
    expect(ending).not.toContain("range-dates");
  });

  test("R152: below 700 px one button names the range, between the two steps; no custom dates", async () => {
    const nav = control((await get("/site/example.com")).body);
    const at = (needle: string) => nav.indexOf(needle);
    expect(at('<nav aria-label="Range">')).toBeGreaterThan(-1);
    expect(at('class="step earlier"')).toBeGreaterThan(at('<nav aria-label="Range">'));
    expect(at('<details class="range-menu">')).toBeGreaterThan(at('class="step earlier"'));
    expect(at('class="step later"')).toBeGreaterThan(at('<details class="range-menu">'));
    expect(at("</nav>")).toBeGreaterThan(at('class="step later"'));
    // Earlier, the presets, the button and later are the direct children of the nav, and nothing else.
    const row = nav.slice(at("<nav"), at("</nav>"));
    expect(row).not.toContain("Custom");
    expect(row).not.toContain('type="date"');
    // The presets and the steps' icon sit between the steps; the menu holds its own six links.
    expect(row.match(/<a /g)).toHaveLength(2 + 5 + 6);
    // The row is a flex row at every width; no breakpoint puts a step or the button on a second row.
    expect(CSS).toContain('nav[aria-label="Range"] { display: flex; align-items: center;');
    for (const rule of CSS.split(String.fromCharCode(10)).filter((line) =>
      line.includes(`nav[aria-label="Range"]`),
    ))
      expect(rule).not.toMatch(/grid-template|flex-wrap|flex-direction: column/);
    expect(CSS).toContain("width: var(--target); height: var(--target); padding: 0;");
    // Below 700 px the presets give way to the button; from 700 px the button gives way to them.
    const small = CSS.slice(CSS.indexOf("@media (max-width: 699px) {"));
    expect(small.slice(0, small.indexOf("\n}\n"))).toMatch(/\.presets[^{]*\{ display: none; \}/);
    const hidden = CSS.indexOf(".range-menu { display: none; }");
    expect(hidden).toBeGreaterThan(-1);
    expect(CSS.lastIndexOf("@media", hidden)).toBe(
      CSS.lastIndexOf("@media (min-width: 700px) {", hidden),
    );
  });

  test("R100: the step controls are named Earlier period and Later period and are inert as R71 says", async () => {
    const live = control((await get("/site/example.com?range=30d&end=2023-12-20")).body);
    for (const [direction, name] of [
      ["earlier", "Earlier period"],
      ["later", "Later period"],
    ] as const) {
      const link =
        new RegExp(`<a class="step ${direction}" href="[^"]+">(.*?)</a>`).exec(live)?.[1] ?? "";
      expect(link).toMatch(/^<svg [^>]*aria-hidden="true" focusable="false">/);
      expect(link).toContain(`<span class="visually-hidden">${name}</span>`);
      // The only text is the name: the arrow is a drawn path, not a character.
      expect(link.replace(/<svg.*?<[/]svg>/, "").replace(/<[^>]*>/g, "")).toBe(name);
    }
    // Inert: the same element, no address, marked disabled, named the same way.
    const now = control((await get("/")).body);
    expect(now).toContain(inert("later"));
    expect(now).not.toMatch(/<a class="step later"[^>]*href/);
    const all = control((await get("/?range=all")).body);
    expect(all).toContain(inert("earlier"));
    expect(all).toContain(inert("later"));
    expect(CSS).toContain("a.step:not([href]) svg { stroke: var(--line2); }");
    expect(CSS).toContain("a.step[href]:hover");
  });
});
