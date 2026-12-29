import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createLogger } from "../errors/logger";
import { createHealth } from "../health/health";
import { openStore, type Store, withPairs } from "../store";
import { createDashboard, PAGE_HEADER, SECURITY_HEADERS, WAITS_HEADER } from "./server";

const NOW = Date.UTC(2026, 11, 18, 14, 5);
const DAY = 86_400_000;
const NAME = "vigia.example.com";
const [one, two] = ["example.com", "docs.example.com"];

let store: Store;
let ask: (path: string, init?: RequestInit) => Promise<Response>;

beforeEach(() => {
  store = openStore(":memory:");
  const log = createLogger({ write: () => {}, now: () => new Date(NOW) });
  const health = createHealth(
    { storeReachable: () => true, lastHitAt: () => null, dropsToday: () => ({}) },
    log,
  );
  const handle = createDashboard({
    ...{ store, timeZone: "UTC", now: () => NOW, health, log },
    ingestOrigin: "https://count.example.com",
    proxyHosts: [NAME],
  });
  ask = (path, init = {}) => {
    const headers = new Headers(init.headers);
    if (!headers.has("host")) headers.set("host", NAME);
    return handle(new Request(`https://${NAME}${path}`, { ...init, headers }));
  };
});
afterEach(() => store.close());

const add = (host: string) => store.addSite(host, NOW - 2 * DAY).id;
const visit = (siteId: number) =>
  store.applyBatch({
    hits: [
      withPairs({
        ...{ siteId, at: NOW - 60_000, siteVisit: true, pageVisit: true, page: "/" },
        ...{ referrer: "", campaign: "", country: "PT" },
        ...{ browser: "Firefox", system: "Linux", size: "Laptop" },
      }),
    ],
  });
const page = async (path: string) => (await ask(path)).text();
const waits = (path: string, headers: Record<string, string> = {}) =>
  ask(path, { headers: { [WAITS_HEADER]: "1", ...headers } });

/** The places that show the first visit of a site when it comes. */
const PLACES = [
  "/",
  `/sites/${one}`,
  `/sites/${one}?r=7d&back=1`,
  `/sites/${one}/settings`,
  "/sources",
  `/sources?site=${one}`,
  "/pages",
  `/pages?site=${one}`,
];

describe("waiting for the first visit", () => {
  test("R546: a screen that waits says so to the script; asked, the server says nothing until the visit, then sends the page", async () => {
    const id = add(one);
    for (const path of PLACES) {
      expect([
        path,
        (await page(path)).includes('<main id="main" tabindex="-1" data-waits="">'),
      ]).toEqual([path, true]);
      const answer = await waits(path);
      expect([path, answer.status, await answer.text()]).toEqual([path, 204, ""]);
      expect(answer.headers.get("cache-control")).toBe("no-store");
      expect(answer.headers.has(PAGE_HEADER)).toBe(false);
      for (const [name, value] of Object.entries(SECURITY_HEADERS))
        expect(answer.headers.get(name)).toBe(value);
    }
    visit(id);
    for (const path of PLACES) {
      const answer = await waits(path);
      expect([path, answer.status, answer.headers.has(PAGE_HEADER)]).toEqual([path, 200, true]);
      // The answer is the page that anyone gets.
      const body = await answer.text();
      expect(body).toBe(await page(path));
      expect(body).not.toContain("data-waits");
    }
  });

  test("R546: over all sites the first visit of any ends the wait; a site waits for its own", async () => {
    add(one);
    const other = add(two);
    expect((await waits("/")).status).toBe(204);
    visit(other);
    expect((await waits("/")).status).toBe(200);
    expect(await page("/")).not.toContain("data-waits");
    expect((await waits(`/sites/${one}`)).status).toBe(204);
    expect((await waits(`/pages?site=${one}`)).status).toBe(204);
    expect((await waits(`/sites/${two}`)).status).toBe(200);
  });

  test("R546: only a waiting screen has the short answer; any other request is answered as ever", async () => {
    // Before any site there is no visit to wait for.
    expect((await waits("/")).status).toBe(200);
    expect(await page("/")).not.toContain("data-waits");
    add(one);
    for (const path of [
      "/settings",
      "/add",
      `/add/snippet/${one}`,
      "/sites",
      `/sites/${one}/remove`,
    ])
      expect([path, (await waits(path)).status]).toEqual([path, 200]);
    expect((await waits("/sites/nowhere.example.com")).status).toBe(404);
    expect((await waits("/pages?site=nowhere.example.com")).status).toBe(404);
    expect((await ask(`/sites/${one}`)).status).toBe(200);
    // It opens nothing: the host is checked before it, and it writes nothing.
    expect((await waits(`/sites/${one}`, { host: "rebound.example.net" })).status).toBe(421);
    expect(
      (await ask(`/sites/${one}/remove`, { method: "POST", headers: { [WAITS_HEADER]: "1" } }))
        .status,
    ).toBe(403);
    expect(store.sites()).toHaveLength(1);
  });

  test("R546: the step after adding names what to ask, until the visit came", async () => {
    const id = add(one);
    const step = await page(`/add/snippet/${one}`);
    expect(step).toContain(
      `<p class="live" role="status" data-waits="/sites/${one}">Waiting for the first visit</p>`,
    );
    visit(id);
    expect(await page(`/add/snippet/${one}`)).not.toContain('class="live"');
  });

  test("S5: a waiting site shows its code and the way to remove it, under each place, and no figures", async () => {
    add(one);
    for (const path of [`/sites/${one}`, `/sources?site=${one}`, `/pages?site=${one}`]) {
      const body = await page(path);
      expect(body).toContain('<p class="notice-words">Waiting for the first visit</p>');
      expect(body).toContain(`Paste this code into every page of ${one}, before &lt;/head&gt;.`);
      expect(body).toContain(
        "&lt;script defer src=&quot;https://count.example.com/<wbr>count.js&quot;&gt;<wbr>&lt;/script&gt;",
      );
      expect(body).toContain(`href="/sites/${one}/remove"`);
      expect(body).toContain(`id="dialog-remove"`);
      for (const part of ["hero", "range", "graph", "notes"])
        expect(body).not.toContain(`data-part="${part}"`);
    }
    // Its settings have no notes either: there is no graph to write one on.
    expect(await page(`/sites/${one}/settings`)).not.toContain('data-part="notes"');
  });
});
