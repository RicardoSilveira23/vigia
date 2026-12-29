import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type CountedHit, openStore, type Store, withPairs } from "../../store";
import { orderOf, rangeOf, route } from "../routes";
import { renderScreen } from "../screens";

const NOW = Date.UTC(2026, 11, 18, 14, 5);
const DAY = 86_400_000;

let store: Store;
const one = "example.com";
const two = "blog.example.com";

function hit(siteId: number, extra: Partial<CountedHit> = {}): CountedHit {
  return withPairs({
    ...{ siteId, at: NOW - 3 * DAY, page: "/docs", referrer: "Google", campaign: "launch" },
    ...{ browser: "Firefox", system: "Linux", size: "Laptop", country: "PT" },
    ...{ siteVisit: true, pageVisit: true, ...extra },
  });
}

function add(host: string, hits: number): void {
  const site = store.addSite(host, NOW - 90 * DAY);
  store.applyBatch({ hits: Array.from({ length: hits }, () => hit(site.id)) });
}

beforeEach(() => {
  store = openStore(":memory:");
  add(one, 3);
});
afterEach(() => store.close());

/** What an address answers; null is a 404. */
function get(path: string): string | null {
  const { pathname, searchParams } = new URL(path, "http://127.0.0.1");
  return renderScreen(route(pathname, searchParams), {
    store,
    timeZone: "UTC",
    now: NOW,
    range: rangeOf(searchParams, "2026-12-18"),
    order: orderOf(searchParams),
    preview: false,
    pushContact: true,
    ingestOrigin: "https://count.example.com",
  });
}
function page(path: string): string {
  const body = get(path);
  if (body === null) throw new Error(`${path} is not found`);
  return body;
}
const titleOf = (path: string) => /<title>([^<]*)<\/title>/.exec(page(path))?.[1];
const attr = (href: string) => href.replaceAll("&", "&amp;");
/** The links of the bar at the foot of a phone, in order. */
const places = (path: string) =>
  [...(/<nav class="tabs".*?<\/nav>/s.exec(page(path))?.[0] ?? "").matchAll(/href="([^"]*)"/g)].map(
    (m) => (m[1] ?? "").replaceAll("&amp;", "&"),
  );
const backOf = (path: string) =>
  /<a class="round" data-back href="([^"]*)"/.exec(page(path))?.[1]?.replaceAll("&amp;", "&");
const on = (path: string) =>
  /<nav class="tabs".*?aria-current="page"[^>]*>.*?<span>([^<]*)</s.exec(page(path))?.[1];

describe("the addresses", () => {
  test.each([
    ["/", "All sites", "Overview"],
    [`/sites/${one}`, one, "Overview"],
    ["/sources", "Sources, All sites", "Sources"],
    [`/sources?site=${one}`, `Sources, ${one}`, "Sources"],
    ["/sources/referrer?name=Google", "Google", "Sources"],
    ["/sources/campaign?name=launch", "launch", "Sources"],
    ["/sources/country?name=PT", "Portugal", "Sources"],
    [`/sites/${one}/referrer?name=Google`, "Google", "Sources"],
    ["/pages", "Pages, All sites", "Pages"],
    [`/pages?site=${one}`, `Pages, ${one}`, "Pages"],
    [`/sites/${one}/pages/docs`, "/docs", "Pages"],
    ["/settings", "Settings", "Settings"],
    [`/sites/${one}/settings`, `Settings of ${one}`, "Settings"],
    ["/sites", "Sites", "Overview"],
    [`/sites/${one}/marks`, "Add a note", "Overview"],
    ["/add", "Add a site", "Settings"],
    [`/sites/${one}/remove`, `Remove ${one}`, "Settings"],
  ])("R502: %s is the screen %p, under %s", (path, title, place) => {
    add(two, 1);
    expect(titleOf(path)).toBe(`${title}, Vigia`);
    expect(on(path)).toBe(place);
  });

  test("R502b: a site that is not listed is not found; an order that is not known is ignored", () => {
    for (const path of [
      "/sources?site=never.example.com",
      "/pages?site=never.example.com",
      "/pages?site=",
      "/sites/never.example.com/settings",
      "/sites/never.example.com/marks",
      "/sites/never.example.com/remove",
      "/sources/referrer?name=never.example.net",
      "/sources/referrer?name=Direct",
      "/sources/country?name=Other",
    ])
      expect(get(path)).toBeNull();
    add(two, 1);
    expect(page("/?order=size")).toBe(page("/"));
  });

  test("R502a: Sources adds the sites up and Pages shows the most visited page of them all; with a site both are of that site", () => {
    add(two, 2);
    const figure = (path: string) =>
      /data-part="figure" aria-label="([^"]*)"/.exec(page(path))?.[1];
    expect(figure("/sources")).toBe("5");
    expect(figure("/pages")).toBe("3");
    expect(figure(`/pages?site=${two}`)).toBe("2");
    for (const host of [one, two])
      expect(page("/pages")).toContain(attr(`href="/sites/${host}/pages/docs"`));
    expect(figure(`/sources?site=${two}`)).toBe("2");
    expect(figure("/sources/referrer?name=Google")).toBe("5");
    expect(figure(`/sites/${two}/referrer?name=Google`)).toBe("2");
  });
});

describe("going between the places", () => {
  test("R503: they keep the site and the range; Settings has neither", () => {
    add(two, 1);
    const q = "r=7d&back=1";
    const all = [`/?${q}`, `/sources?${q}`, `/pages?${q}`, "/settings"];
    for (const path of all.slice(0, 3)) expect(places(path)).toEqual(all);
    const ofSite = [
      `/sites/${one}?${q}`,
      `/sources?site=${one}&${q}`,
      `/pages?site=${one}&${q}`,
      "/settings",
    ];
    for (const path of [...ofSite.slice(0, 3), `/sites/${one}/pages/docs?${q}`])
      expect(places(path)).toEqual(ofSite);
  });

  test("R504: one site in all is its own Overview, at / and without its name in any place", () => {
    for (const path of ["/", `/sites/${one}`]) expect(titleOf(path)).toBe(`${one}, Vigia`);
    expect(places("/?r=7d")).toEqual(["/?r=7d", "/sources?r=7d", "/pages?r=7d", "/settings"]);
    expect(titleOf("/sources")).toBe(`Sources, ${one}, Vigia`);
    // Another range stays at /, and no Back leads from it.
    expect(page("/")).toContain('href="/?r=7d"');
    expect(backOf("/")).toBeUndefined();
    // A second one is added from the heading, on a phone from the list of sites its name opens.
    const plus = 'class="round wide-only" href="/add" aria-label="Add a site"';
    expect(page("/")).toContain(plus);
    // Opened by its own address it has Back like any site (R505).
    expect(backOf(`/sites/${one}?r=7d`)).toBe("/?r=7d");
    // A second site brings the sites back.
    add(two, 1);
    expect(titleOf("/")).toBe("All sites, Vigia");
    expect(page(`/sites/${one}`)).not.toContain(plus);
  });

  test("R505: Back leads to where a screen belongs, at its range", () => {
    add(two, 1);
    const q = "?r=7d";
    expect(backOf(`/sites/${one}/pages/docs${q}`)).toBe(`/sites/${one}${q}`);
    expect(backOf(`/sites/${one}/referrer?name=Google&r=7d`)).toBe(`/sites/${one}${q}`);
    expect(backOf("/sources/referrer?name=Google&r=7d")).toBe(`/sources${q}`);
    expect(backOf(`/sites/${one}/settings`)).toBe("/settings");
    expect(backOf(`/sites/${one}/remove`)).toBe(`/sites/${one}/settings`);
    for (const path of ["/", "/sources", "/pages", "/settings"])
      expect(backOf(path)).toBeUndefined();
    // A site belongs to Overview, also where it is opened by its address and without script.
    expect(backOf(`/sites/${one}${q}`)).toBe(`/${q}`);
  });

  test("R505: a page of a list over all sites, and one opened under a site, name the same screen", () => {
    add(two, 1);
    expect(page("/pages")).toContain(attr(`href="/sites/${one}/pages/docs"`));
    expect(page(`/pages?site=${one}`)).toContain(attr(`href="/sites/${one}/pages/docs"`));
  });

  test("R506: without the script no control shows that needs it", () => {
    // The theme, the switches and the button that copies are marked; so is the column of the first two.
    const settings = page("/settings");
    expect(settings).toContain('<div class="stack" data-scripted>');
    for (const part of ["theme", "notifications"])
      expect(new RegExp(`<section[^>]*data-part="${part}"[^>]*>`).exec(settings)?.[0]).toContain(
        "data-scripted",
      );
    for (const shown of [settings, page(`/sites/${one}/settings`)]) {
      const copies = shown.match(/<button[^>]*data-copy[^>]*>/g) ?? [];
      expect(copies).toHaveLength(1);
      expect(copies[0]).toContain("data-scripted");
    }
  });
});
