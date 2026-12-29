// The days that come with a screen (R531, R537), read from its markup on random stores: what every row,
// band and graph carries is what the store counted, and adds up to the figure it shows.
import { describe, expect, test } from "bun:test";
import { prng } from "../../ingest/rules/test-gen";
import { type CountedHit, HOUR_MS, openStore, type Store, withPairs } from "../../store";
import { type RangeLength, rangeAt } from "../dates";
import { rangeOf, route } from "../routes";
import { renderScreen } from "../screens";

const DAY = 24 * HOUR_MS;
const HOSTS = ["example.com", "app.example.com", "docs.example.com"];
const PATHS = [
  ...["/", "/sources", "/pages", "/sites/example.com", "/sources?site=example.com"],
  ...["/pages?site=example.com", "/sites/example.com/pages/", "/sources/referrer?name=r0.example"],
  ...["/sites/example.com/country?name=PT", "/sites/example.com/referrer?name=r0.example"],
];
const LENGTHS: readonly RangeLength[] = ["7d", "30d", "12m"];

function fill(store: Store, next: () => number, now: number): void {
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() ** 2 * list.length)] as T;
  const hits = HOSTS.flatMap((host, i): CountedHit[] => {
    const days = [500, 90, 12][i] ?? 0;
    const { id } = store.addSite(host, now - days * DAY);
    return Array.from({ length: 900 }, () => {
      const siteVisit = next() < 0.8;
      return withPairs({
        siteId: id,
        at: now - Math.floor(next() * days * DAY),
        page: pick(Array.from({ length: 20 }, (_, n) => (n === 0 ? "/" : `/p${n}`))),
        referrer: pick(["", ...Array.from({ length: 12 }, (_, n) => `r${n}.example`)]),
        campaign: pick(["", "launch", "mail"]),
        browser: pick(["Firefox", "Chrome", "Safari"]),
        system: pick(["Linux", "Windows"]),
        size: pick(["Phone", "Laptop"]),
        country: pick(["PT", "US", "Unknown"]),
        siteVisit,
        pageVisit: siteVisit || next() < 0.5,
      });
    });
  });
  store.applyBatch({ hits });
}

const unpack = (text = "") => text.split(" ").map((one) => (one === "-" ? null : Number(one)));
const sum = (days: readonly (number | null)[]) =>
  days.reduce<number>((all, visits) => all + (visits ?? 0), 0);
const text = (markup: string) => markup.replace(/<[^>]*>/g, "").trim();

/** Every row with days: its name, its days, and the visits it shows. */
const rowsIn = (part: string) =>
  [
    ...part.matchAll(
      /class="(?:site|src|page-row)[^"]*"[^>]*? data-days="([^"]*)".*?class="nm">(.*?)<\/(?:b|span)>.*?class="(?:v|count)">(?:<b>)?([\d,]+)</gs,
    ),
  ].map(([, days, name = "", shown = ""]) => ({
    name: text(name),
    days: unpack(days),
    shown: Number(shown.replaceAll(",", "")),
  }));
const partsOf = (page: string) =>
  [...page.matchAll(/<section class="sec[^>]*data-part="([^"]*)".*?<\/section>/gs)].map(
    ([markup, part = ""]) => ({ part, markup }),
  );

describe("the days that come with a screen", () => {
  for (let seed = 1; seed <= 4; seed += 1) {
    const next = prng(seed * 537);
    const now = Date.UTC(2026, 11, 18, 14, 20) + Math.floor(next() * DAY);
    const timeZone = ["UTC", "Asia/Kolkata"][seed % 2] as string;
    const store = openStore(":memory:", { timeZone, now: () => now - 500 * DAY });
    fill(store, next, now);
    const today = rangeAt("7d", new Date(now).toLocaleDateString("sv", { timeZone }), 0).to;
    const draw = (path: string, length: RangeLength, back: number) => {
      const url = new URL(path, "http://127.0.0.1");
      url.searchParams.set("r", length);
      url.searchParams.set("back", String(back));
      const page = renderScreen(route(url.pathname, url.searchParams), {
        ...{ store, timeZone, now, range: rangeOf(url.searchParams, today), order: "most" },
        ...{ preview: false, pushContact: false, ingestOrigin: "https://count.example.com" },
      });
      if (page === null) throw new Error(`${path} rendered nothing`);
      return page;
    };
    const screens = PATHS.flatMap((path) =>
      LENGTHS.flatMap((length) =>
        [0, 1].map((back) => ({ path, length, back, page: draw(path, length, back) })),
      ),
    );

    test(`R531, R537: every row has a figure for every column, and they add up to the row (seed ${seed})`, () => {
      let seen = 0;
      for (const { path, length, back, page } of screens) {
        const what = `${path} ${length} back ${back}`;
        const { buckets } = rangeAt(length, today, back);
        for (const { name, days, shown } of rowsIn(page)) {
          expect(days, `${what}, ${name}`).toHaveLength(buckets.length);
          expect(sum(days), `${what}, ${name}`).toBe(shown);
          seen += 1;
        }
      }
      expect(seen).toBeGreaterThan(1000);
    });

    test(`R515, R531: what the shares of a day are parts of is all the rows of that day (seed ${seed})`, () => {
      for (const { path, length, back, page } of screens) {
        const graph = unpack(/data-graph data-days="([^"]*)"/.exec(page)?.[1]);
        for (const { part, markup } of partsOf(page)) {
          const whole = /<ul class="list" data-whole="([^"]*)"/.exec(markup)?.[1];
          if (whole === undefined) continue;
          const what = `${path} ${length} back ${back}, ${part}`;
          const days = rowsIn(markup).map((row) => row.days);
          const all = unpack(whole);
          const added = all.map((_, i) => sum(days.map((row) => row[i] ?? null)));
          // Overview and a site show the first six rows, and a campaign's visits are parts of all.
          if (part === "campaign" || path === "/" || path === "/sites/example.com") {
            all.forEach((visits, i) => {
              expect(added[i], what).toBeLessThanOrEqual(visits ?? 0);
            });
          } else expect(added, what).toEqual(all.map((visits) => visits ?? 0));
          if (path === "/" || path === "/sites/example.com") expect(all, what).toEqual(graph);
        }
      }
    });

    test(`R515, R528: a day's share is of all visits of that day, of the site or of all sites (seed ${seed})`, () => {
      const page = (path: string, length: RangeLength, back: number) =>
        screens.find((s) => s.path === path && s.length === length && s.back === back)?.page ?? "";
      let seen = 0;
      for (const [path, over] of [
        ["/sources", "/"],
        ["/sources?site=example.com", "/sites/example.com"],
        ["/pages", "/"],
        ["/pages?site=example.com", "/sites/example.com"],
        ["/sources/referrer?name=r0.example", "/"],
        ["/sites/example.com/country?name=PT", "/sites/example.com"],
        ["/sites/example.com/pages/", "/sites/example.com"],
      ] as const)
        for (const length of LENGTHS)
          for (const back of [0, 1]) {
            const all = unpack(
              /data-graph data-days="([^"]*)"/.exec(page(over, length, back))?.[1],
            );
            const part = page(path, length, back);
            const own = unpack(/data-graph data-days="([^"]*)"/.exec(part)?.[1]);
            const says = [...part.matchAll(/ data-says="([^"]*)"/g)].map((m) => m[1] ?? "");
            expect(says).toHaveLength(all.length);
            for (const [i, said] of says.entries()) {
              const what = `${path} ${length} back ${back}, ${i}`;
              const [visits, whole] = [own[i] ?? null, all[i] ?? 0];
              const share = /, (?:under )?(\d+)% of ([\d,]+)$/.exec(said);
              if (visits === null || whole === 0) {
                expect(share, what).toBeNull();
                continue;
              }
              seen += 1;
              expect(share?.[2], what).toBe(whole.toLocaleString("en-US"));
              expect(Math.abs(Number(share?.[1]) - (visits / whole) * 100), what).toBeLessThan(1);
            }
          }
      expect(seen).toBeGreaterThan(200);
    });

    test(`R531, R535: a day's rows are the store's figures of that day (seed ${seed})`, () => {
      const sites = store.sites();
      for (const { path, length, back, page } of screens) {
        if (path !== "/" && path !== "/sites/example.com") continue;
        const of = path === "/" ? sites : sites.filter((site) => site.host === "example.com");
        for (const [bar, { from, to }] of rangeAt(length, today, back).buckets.entries()) {
          const counted = new Map<string, number>();
          for (const { id, host } of of)
            for (const { name, visits } of store.dayBreakdown({ siteId: id, from, to }, "page"))
              counted.set(`${host}${name}`, visits);
          for (const { part, markup } of partsOf(page)) {
            if (part !== "pages") continue;
            for (const row of markup.matchAll(
              /href="\/sites\/([^/]*)\/pages\/([^?"]*)[^>]*data-days="([^"]*)"/g,
            )) {
              const address = `${row[1]}/${row[2]}`;
              const shown = unpack(row[3])[bar];
              expect(shown ?? 0, `${path} ${from}, ${address}`).toBe(counted.get(address) ?? 0);
            }
          }
        }
      }
    });
  }
});
