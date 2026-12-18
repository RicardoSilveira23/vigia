import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { hourIso } from "../collection/store";
import { DAY_MS, HOUR_MS } from "../collection/window";
import { type Fixture, fixture, request } from "./test-support";

// The fake clock starts at 2024-01-15T12:00:00Z. The default range is the 30 whole days that end with
// yesterday, 2023-12-15 to 2024-01-14.
const NOW = new Date("2024-01-15T12:00:00Z");
const FIRST = new Date("2023-12-01T00:00:00Z");
const QUIET = "a.example.com";
const BUSY = "b.example.com";
const FAILING = "c.example.com";
const SITES = [QUIET, BUSY, FAILING];

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

/** Every hour from FIRST to NOW with `visits` visits an hour, so the busiest site is the one with the largest number. */
function seedVisits(site: string, visits: number): void {
  const rows = [];
  for (let t = FIRST.getTime(); t < NOW.getTime(); t += HOUR_MS) {
    rows.push({
      site,
      hour: hourIso(new Date(t)),
      requests: visits * 10,
      pageViews: visits * 2,
      visits,
      bytes: 1,
      cachedRequests: visits * 8,
    });
  }
  fx.store.writeHourly(rows, undefined);
}

/** Half of every day's requests answered 5xx over the last 30 whole days: a Bad check (R349). */
function seedErrors(site: string): void {
  const days = Array.from({ length: 30 }, (_, i) =>
    new Date(Date.parse("2023-12-16T00:00:00Z") + i * DAY_MS).toISOString().slice(0, 10),
  );
  fx.store.writeDaily(
    "status",
    days.flatMap((day) => [
      { site, day, other: false, value: "200", requests: 500, sampled: false },
      { site, day, other: false, value: "500", requests: 500, sampled: false },
    ]),
    days.map((day) => ({ site, day, total: 1000, sampled: false, complete: true })),
    undefined,
  );
}

function handler() {
  return fx.handler({ sites: SITES });
}

async function get(path: string): Promise<string> {
  const response = handler()(request(path));
  expect(response.status).toBe(200);
  return response.text();
}

const bar = (body: string) =>
  /<nav class="tabbar narrow" aria-label="Sections">[\s\S]*?<\/nav>/.exec(body)?.[0] ?? "";
/** An address with its parameters in one order, to compare two addresses of the same page. */
const canon = (address: string) => {
  const url = new URL(address, "http://127.0.0.1");
  url.searchParams.sort();
  return url.pathname + url.search;
};
const hrefs = (markup: string) =>
  [...markup.matchAll(/href="([^"]*)"/g)].map((m) => (m[1] ?? "").replaceAll("&amp;", "&"));

describe("the bottom bar from Sites and Collection status", () => {
  test("R363: Traffic and Pages lead to the site with the most visits in the range, Health to the site with the worst check", async () => {
    seedVisits(QUIET, 2);
    seedVisits(BUSY, 9);
    seedVisits(FAILING, 5);
    seedErrors(FAILING);
    for (const [path, range] of [
      ["/?range=7d", "range=7d&"],
      ["/status", ""],
    ] as const) {
      const links = hrefs(bar(await get(path)));
      expect(links).toEqual([
        range === "" ? "/" : "/?range=7d",
        `/site/${BUSY}${range === "" ? "" : "?range=7d"}`,
        `/site/${BUSY}?${range}tab=pages`,
        `/site/${FAILING}?${range}tab=health`,
      ]);
    }
    // Sites is the current place on Sites; Collection status is none of the four.
    expect(bar(await get("/"))).toMatch(/<a href="\/" aria-current="page">/);
    expect(bar(await get("/status"))).not.toContain("aria-current");
  });

  test("R363: with every check Good, Health leads to the first site of the list, the busiest", async () => {
    seedVisits(QUIET, 2);
    seedVisits(BUSY, 9);
    seedVisits(FAILING, 5);
    const links = hrefs(bar(await get("/")));
    expect(links[3]).toBe(`/site/${BUSY}?tab=health`);
  });

  test("R363: the busiest is counted in the range shown, not over all the stored days", async () => {
    // QUIET was the busiest site before the last 7 days, BUSY within them.
    seedVisits(QUIET, 9);
    const recent = [];
    for (let t = NOW.getTime() - 8 * DAY_MS; t < NOW.getTime(); t += HOUR_MS) {
      recent.push({
        site: BUSY,
        hour: hourIso(new Date(t)),
        requests: 200,
        pageViews: 40,
        visits: 20,
        bytes: 1,
        cachedRequests: 160,
      });
    }
    fx.store.writeHourly(recent, undefined);
    expect(hrefs(bar(await get("/?range=7d")))[1]).toBe(`/site/${BUSY}?range=7d`);
    expect(hrefs(bar(await get("/?range=90d")))[1]).toBe(`/site/${QUIET}?range=90d`);
  });
});

describe("without script", () => {
  /** The address a GET form sends: its action with its fields, a select sending `value`. */
  function submitted(form: string, value: string): string {
    const action = /action="([^"]*)"/.exec(form)?.[1] ?? "";
    const params = new URLSearchParams();
    for (const m of form.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)">/g))
      params.append(m[1] ?? "", m[2] ?? "");
    params.append("site", value);
    return `${action}?${params.toString()}`;
  }

  /** The controls of the chrome: the header, the range under the band and the bottom bar. */
  function chrome(body: string): string {
    const header = /<header[\s\S]*?<\/header>/.exec(body)?.[0] ?? "";
    const row = /<nav class="range in-row"[\s\S]*?<\/nav>/.exec(body)?.[0] ?? "";
    return header + row + bar(body);
  }

  test("R361: every control of the header, the range and the bottom bar leads somewhere by its address or its form alone, with the range and the measure kept", async () => {
    seedVisits(QUIET, 2);
    seedVisits(BUSY, 9);
    seedVisits(FAILING, 5);
    seedErrors(FAILING);
    const run = handler();
    const kept = "range=7d&measure=views";
    for (const path of [
      `/?${kept}`,
      `/site/${BUSY}?${kept}`,
      `/site/${BUSY}?${kept}&tab=pages`,
      `/site/${BUSY}?${kept}&tab=health`,
      `/site/${BUSY}?range=7d&page=%2F`,
      "/status",
    ]) {
      const body = await get(path);
      // The page names no script-only control: every control is a link, a summary or a form.
      expect(chrome(body)).not.toMatch(/<button(?! type="submit">Show<\/button>)/);
      // The range links set the range themselves; every other link keeps it.
      const ranges = new Set(
        hrefs(/<nav class="range in-row"[\s\S]*?<\/nav>/.exec(body)?.[0] ?? ""),
      );
      for (const href of hrefs(chrome(body))) {
        const response = run(request(href));
        if (href.startsWith("/theme?")) {
          // The theme link sets the cookie and returns to this same page.
          expect(response.status).toBe(302);
          expect(canon(response.headers.get("location") ?? "")).toBe(canon(path));
          continue;
        }
        expect(response.status).toBe(200);
        if (href.includes("format=csv")) {
          expect(response.headers.get("content-type")).toStartWith("text/csv");
          continue;
        }
        // From a page with a range, every link to another page with figures keeps the range; one
        // that does not change the measure keeps the measure too (R361, R72).
        if (path.includes("range=7d") && href !== "/status") {
          if (!ranges.has(href)) expect(href).toContain("range=7d");
          if (path.includes("measure=views")) expect(href).toContain("measure=views");
        }
      }
      // Copy link is a link to the page itself.
      const copy = /<a class="copy" href="([^"]*)"/.exec(body)?.[1]?.replaceAll("&amp;", "&");
      if (path.startsWith("/site/")) expect(canon(copy ?? "")).toBe(canon(path));
      else expect(copy).toBeUndefined();
      // The share menu opens without script: it is a details element.
      if (path.startsWith("/site/")) expect(body).toContain('<details class="menu share-menu">');
      // The site switcher is a form: sent with another site it lands there with the range and the tab kept.
      const form = /<form class="switcher[^"]*"[\s\S]*?<\/form>/.exec(body)?.[0];
      if (!path.startsWith("/site/")) {
        expect(form).toBeUndefined();
        continue;
      }
      const moved = run(request(submitted(form ?? "", QUIET)));
      expect(moved.status).toBe(302);
      const location = moved.headers.get("location") ?? "";
      expect(location).toStartWith(`/site/${QUIET}?range=7d`);
      expect(location).not.toContain("page=");
      expect(run(request(location)).status).toBe(200);
    }
  });
});
