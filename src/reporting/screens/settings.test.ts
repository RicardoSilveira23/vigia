import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { openStore, type Store, withPairs } from "../../store";
import { orderOf, rangeOf, route } from "../routes";
import { renderScreen } from "../screens";

const NOW = Date.UTC(2026, 11, 18, 14, 5);
const DAY = 86_400_000;
const HOUR = 3_600_000;

let store: Store;
beforeEach(() => {
  store = openStore(":memory:");
});
afterEach(() => store.close());

/** A site with so many visits, the last one so long ago. */
function add(host: string, visits: number, ago: number): number {
  const { id } = store.addSite(host, NOW - 400 * DAY);
  const hit = withPairs({
    ...{ siteId: id, at: NOW - ago, page: "/", referrer: "", campaign: "", country: "PT" },
    ...{ browser: "Firefox", system: "Linux", size: "Laptop", siteVisit: true, pageVisit: true },
  });
  store.applyBatch({ hits: Array.from({ length: visits }, () => hit) });
  return id;
}

function page(path: string): string {
  const { pathname, searchParams } = new URL(path, "http://127.0.0.1");
  const body = renderScreen(route(pathname, searchParams), {
    ...{ store, timeZone: "UTC", now: NOW, preview: false, pushContact: true },
    range: rangeOf(searchParams, "2026-12-18"),
    order: orderOf(searchParams),
    ingestOrigin: "https://count.example.com",
  });
  if (body === null) throw new Error(`${path} is not found`);
  // What opens over the screen stands after it.
  return body.split("<dialog")[0] ?? "";
}
const card = (html: string, part: string) =>
  new RegExp(`<section[^>]*data-part="${part}".*?</section>`, "s").exec(html)?.[0] ?? "";

describe("Settings", () => {
  test("R548: the sites stand by visits, each with its last visit, and the day of one that is not today's", () => {
    add("quiet.example.com", 1, 3 * DAY);
    add("example.com", 5, 70 * 60_000);
    add("blog.example.com", 3, 380 * DAY);
    store.addSite("new.example.com", NOW - HOUR);
    const rows = [
      ...card(page("/settings"), "sites").matchAll(
        /<a class="item" href="([^"]*)">.*?<strong>([^<]*)<\/strong><small>([^<]*)</g,
      ),
    ].map((m) => m.slice(1));
    expect(rows).toEqual([
      ["/sites/example.com/settings", "example.com", "Last visit 12:55"],
      ["/sites/quiet.example.com/settings", "quiet.example.com", "Last visit 15 Dec"],
      ["/sites/blog.example.com/settings", "blog.example.com", "Last visit 3 Dec 2025"],
      ["/sites/new.example.com/settings", "new.example.com", "Waiting for its first visit"],
    ]);
  });

  test("R544: light or dark is one choice of three, Automatic until the script knows better, here only", () => {
    add("example.com", 1, HOUR);
    const theme = card(page("/settings"), "theme");
    expect(theme).toContain('role="radiogroup" aria-labelledby="sec-theme"');
    expect(
      [...theme.matchAll(/value="([^"]*)"[^>]*?( checked)?>([^<]*)<\/label>/g)].map((m) =>
        m.slice(1).map((part) => part ?? ""),
      ),
    ).toEqual([
      ["auto", " checked", "Automatic"],
      ["light", "", "Light"],
      ["dark", "", "Dark"],
    ]);
    for (const path of ["/", "/sites/example.com", "/sites/example.com/settings", "/sites", "/add"])
      expect(page(path)).not.toContain('name="theme"');
  });

  test("R544a, R548: without a site there is the theme, the way to add one and the code", () => {
    const html = page("/settings");
    expect(
      [...html.matchAll(/<section class="sec[^>]*data-part="([^"]*)"/g)].map((m) => m[1]),
    ).toEqual(["theme", "sites", "code"]);
    expect(card(html, "sites")).toContain("No sites yet");
    expect(card(html, "sites")).toContain('href="/add" aria-label="Add a site"');
  });
});

describe("a site's settings", () => {
  test("R502: its notes, its code and its removal, each named; the code is told for this site", () => {
    const id = add("example.com", 1, HOUR);
    store.setMark(id, { day: "2025-12-07", text: "Launch" });
    const html = page("/sites/example.com/settings");
    expect([...html.matchAll(/<h2[^>]*>([^<]*)</g)].map((m) => m[1])).toEqual([
      "Notes on the graph",
      "Code for this site",
      "Remove this site",
    ]);
    expect(card(html, "notes")).toContain("<bdi>Launch</bdi></b><small>7 December 2025</small>");
    // R560: known by its day.
    expect(card(html, "notes")).toContain('<li data-row="2025-12-07">');
    expect(card(html, "code")).toContain(
      "Paste it into each page of example.com, before &lt;/head&gt;.",
    );
  });
});
