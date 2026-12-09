import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chartCookie, chartTypeOf, renderChartTypes } from "./chart-type";
import { createPageCache } from "./page-cache";
import { seedBreakdown, seedTraffic } from "./seed";
import { type Fixture, fixture, request } from "./test-support";

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
  seedTraffic(fx.store, {
    sites: ["example.com"],
    from: new Date("2023-11-01T00:00:00Z"),
    to: new Date("2024-01-15T00:00:00Z"),
  });
  seedBreakdown(fx.store, {
    site: "example.com",
    breakdown: "path",
    from: new Date("2023-11-01T00:00:00Z"),
    to: new Date("2024-01-15T00:00:00Z"),
    values: [{ value: "/a", perDay: 20 }],
  });
});
afterEach(() => fx.close());

async function get(path: string, cookie?: string) {
  const response = fx.handler()(request(path, cookie === undefined ? {} : { cookie }));
  return { response, body: await response.text() };
}

const TRAFFIC = "/site/example.com?range=30d";
const PAGE = "/site/example.com?range=30d&page=%2Fa";
const BARS = '<svg class="bars';
const LINE = '<path class="now"';

describe("the chart type link", () => {
  test("R308: each value sets the cookie as the theme's is set and returns to the page", async () => {
    for (const to of ["bars", "line"] as const) {
      const { response } = await get(`/chart?to=${to}&back=${encodeURIComponent(TRAFFIC)}`);
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe(TRAFFIC);
      expect(response.headers.get("set-cookie")).toBe(chartCookie(to));
    }
    const theme = (await get("/theme?to=dark&back=/")).response.headers.get("set-cookie") ?? "";
    const attributes = (c: string) => c.split("; ").slice(1);
    expect(attributes(chartCookie("line"))).toEqual(attributes(theme));
  });

  test("R308: a value other than bars or line sets nothing and still returns", async () => {
    for (const to of ["", "area", "LINE", "line,bars"]) {
      const { response } = await get(`/chart?to=${encodeURIComponent(to)}&back=/status`);
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe("/status");
      expect(response.headers.get("set-cookie")).toBeNull();
    }
    expect((await get("/chart?back=/status")).response.headers.get("set-cookie")).toBeNull();
  });

  test("R311: a return address that is not a path on this origin lands on the overview", async () => {
    for (const back of [
      "https://other.example/x",
      "//other.example/x",
      "/\\other.example",
      "\\other.example",
      "/ok\\x",
      "other.example",
      "",
      "/a\nb",
      "/.//other.example",
    ]) {
      const { response } = await get(`/chart?to=line&back=${encodeURIComponent(back)}`);
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe("/");
    }
    expect((await get("/chart?to=line")).response.headers.get("location")).toBe("/");
    expect((await get("/chart?to=line&back=/status?x=1")).response.headers.get("location")).toBe(
      "/status?x=1",
    );
  });
});

describe("the chart type cookie", () => {
  test("R310: no cookie, or a value that is not bars or line, draws bars on both charts", async () => {
    for (const cookie of [
      undefined,
      "vigia-chart=",
      "vigia-chart=area",
      "vigia-chart=Line",
      "x-vigia-chart=line",
    ]) {
      const traffic = (await get(TRAFFIC, cookie)).body;
      expect(traffic).toContain(BARS);
      expect(traffic).not.toContain(LINE);
      const page = (await get(PAGE, cookie)).body;
      expect(page).toContain('class="pv-bar"');
      expect(page).not.toContain('class="pv-line"');
    }
    expect(chartTypeOf(null)).toBe("bars");
    expect(chartTypeOf("vigia-chart=nope; vigia-chart=line")).toBe("bars");
  });

  test("R309: the line pick draws a line on Traffic and on the one-page view", async () => {
    const cookie = "vigia-theme=dark; vigia-chart=line";
    const traffic = (await get(TRAFFIC, cookie)).body;
    expect(traffic).toContain(LINE);
    expect(traffic).not.toContain(BARS);
    const page = (await get(PAGE, cookie)).body;
    expect(page).toContain('class="pv-line"');
    expect(page).not.toContain('class="pv-bar"');
  });

  test("R309: a page kept for one type is not served to the other", async () => {
    const handler = fx.handler({ pages: createPageCache() });
    const as = (cookie: string) => handler(request(TRAFFIC, { cookie })).text();
    expect(await as("vigia-chart=line")).toContain(LINE);
    expect(await as("vigia-chart=bars")).toContain(BARS);
    expect(await as("vigia-chart=line")).toContain(LINE);
  });
});

describe("the chart type control", () => {
  test("R307, R308, R315: two links to /chart named by their words, the current one marked", () => {
    const markup = renderChartTypes("/site/example.com?range=7d", "line").toString();
    expect(markup).toContain('role="group" aria-label="Chart type"');
    const links = [...markup.matchAll(/<a [^>]*>[\s\S]*?<\/a>/g)].map((m) => m[0]);
    expect(links).toHaveLength(2);
    const [bars, line] = links as [string, string];
    expect(bars).toContain('href="/chart?to=bars&amp;back=%2Fsite%2Fexample.com%3Frange%3D7d"');
    expect(bars).toContain('title="Bars"');
    expect(bars).toContain('<span class="visually-hidden">Bars</span>');
    expect(bars).not.toContain("aria-current");
    expect(line).toContain("/chart?to=line&amp;back=");
    expect(line).toContain('title="Line"');
    expect(line).toContain('aria-current="true"');
    // 16 px icons in the text colour; the fill is a colour mix in the style sheet, not opacity.
    for (const link of links) {
      expect(link).toContain('width="16" height="16"');
      expect(link).not.toContain("opacity");
    }
    expect(bars).toContain('fill="currentColor"');
    expect(line).toContain('stroke="currentColor"');
    expect(
      renderChartTypes("/", "bars")
        .toString()
        .match(/aria-current/g),
    ).toHaveLength(1);
  });

  test("R307: Traffic and the one-page view each hold the control, returning to the page", async () => {
    const traffic = (await get("/site/example.com?range=7d&grain=hour")).body;
    expect(traffic.match(/aria-label="Chart type"/g)).toHaveLength(1);
    expect(traffic).toContain(
      "/chart?to=line&amp;back=%2Fsite%2Fexample.com%3Frange%3D7d%26grain%3Dhour",
    );
    // Beside the grain control, before it.
    expect(traffic.indexOf("Chart type")).toBeLessThan(traffic.indexOf("Per day"));
    const page = (await get(PAGE)).body;
    expect(page.match(/aria-label="Chart type"/g)).toHaveLength(1);
    expect(page).toContain("/chart?to=bars&amp;back=");
    // Health, the Pages list and the overview draw no count chart and carry no control.
    expect((await get("/site/example.com?tab=health")).body).not.toContain("Chart type");
    expect((await get("/site/example.com?tab=pages")).body).not.toContain("Chart type");
    expect((await get("/")).body).not.toContain("Chart type");
  });
});
