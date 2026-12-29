import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type CountedHit, openStore, type Store, withPairs } from "../../store";
import { orderOf, pageHref, rangeOf, route } from "../routes";
import { renderScreen } from "../screens";

const NOW = Date.UTC(2026, 11, 18, 14, 5);
const DAY = 86_400_000;
const one = "example.com";
const two = "blog.example.com";

let store: Store;
const hit = (siteId: number, days: number): CountedHit =>
  withPairs({
    ...{ siteId, at: NOW - days * DAY, page: "/", referrer: "", campaign: "", country: "PT" },
    ...{ browser: "Firefox", system: "Linux", size: "Laptop", siteVisit: true, pageVisit: true },
  });
/** Adds a site 90 days ago, visited so many times 3 and 20 days ago. */
function add(host: string, recent: number, before = 0): void {
  const { id } = store.addSite(host, NOW - 90 * DAY);
  const times = (n: number, days: number) => Array.from({ length: n }, () => hit(id, days));
  store.applyBatch({ hits: [...times(recent, 3), ...times(before, 20)] });
}

beforeEach(() => {
  store = openStore(":memory:");
  add(one, 3, 1);
});
afterEach(() => store.close());

function page(path: string): string {
  const { pathname, searchParams } = new URL(path, "http://127.0.0.1");
  const body = renderScreen(route(pathname, searchParams), {
    ...{ store, timeZone: "UTC", now: NOW, preview: false, pushContact: true },
    range: rangeOf(searchParams, "2026-12-18"),
    order: orderOf(searchParams),
    ingestOrigin: "https://count.example.com",
  });
  if (body === null) throw new Error(`${path} is not found`);
  return body;
}
const dialogs = (path: string) =>
  [...page(path).matchAll(/<dialog class="dialog" id="dialog-([^"]*)"/g)].map((m) => m[1]);
const sheet = (path: string, name: string) =>
  new RegExp(`<dialog class="dialog" id="dialog-${name}".*?</dialog>`, "s").exec(page(path))?.[0] ??
  "";
/** Each row of a list: where it leads, its name, what stands at its end and whether it is chosen. */
const rows = (html: string) =>
  [...html.matchAll(/<a class="choice"([^>]*)>(.*?)<\/a>/gs)].map(([, attrs = "", inner = ""]) => [
    (/href="([^"]*)"/.exec(attrs)?.[1] ?? "").replaceAll("&amp;", "&"),
    /<span class="tt">([^<]*)</.exec(inner)?.[1],
    /<em[^>]*>([^<]*)</.exec(inner)?.[1] ?? "",
    attrs.includes('aria-current="true"'),
  ]);

describe("the sheets of a screen", () => {
  test("R506, R507: each screen holds the sheets that its controls open, and no id twice", () => {
    add(two, 1);
    const each: [string, string[]][] = [
      ["/", ["sites", "order", "add"]],
      ["/sources", ["sites", "add"]],
      ["/pages?site=example.com", ["sites", "add"]],
      [`/sites/${one}`, ["sites", "note", "add"]],
      [`/sites/${one}/settings`, ["note", "remove", "add"]],
      ["/settings", ["add"]],
      ["/sites", ["add"]],
      // A page of a form has no sheet with the same form.
      ["/add", []],
      [`/sites/${one}/marks`, ["add"]],
      [`/sites/${one}/remove`, ["add"]],
      [pageHref(one, "/"), ["add"]],
    ];
    for (const [path, names] of each) {
      expect([path, ...dialogs(path)]).toEqual([path, ...names]);
      const ids = [...page(path).matchAll(/ id="([^"]*)"/g)].map((m) => m[1]);
      expect(ids).toEqual([...new Set(ids)]);
    }
  });

  test("R506: a list opens and closes without the script; the control of a form is a link to its page", () => {
    add(two, 1);
    for (const [path, name] of [
      ["/", "sites"],
      ["/", "order"],
    ] as const) {
      expect(page(path)).toMatch(
        new RegExp(`<button type="button" class="[^"]*" popovertarget="dialog-${name}"`),
      );
      const html = sheet(path, name);
      expect(html).toStartWith(
        `<dialog class="dialog" id="dialog-${name}" popover aria-labelledby=`,
      );
      expect(html).toMatch(/data-close popovertarget="[^"]*" popovertargetaction="hide"/);
    }
    for (const [path, name, to] of [
      ["/", "add", "/add"],
      [`/sites/${one}?r=7d`, "note", `/sites/${one}/marks?r=7d`],
      [`/sites/${one}/settings`, "remove", `/sites/${one}/remove`],
    ] as const) {
      const html = sheet(path, name);
      expect(html).toContain(`data-opens="${to}"`);
      expect(html).not.toContain("popover");
      expect(page(path).replace(html, "")).toContain(`href="${to}"`);
      // The sheet asks what its page asks.
      const form = /<form class="ask".*?<\/form>/s;
      expect(form.exec(html)?.[0]).toBe(form.exec(page(to))?.[0] as string);
    }
  });
});

describe("the list of sites", () => {
  test("R503: a choice keeps the place and the range; the one shown is marked", () => {
    add(two, 5);
    expect(rows(sheet("/?r=7d", "sites"))).toEqual([
      ["/?r=7d", "All sites", "8", true],
      [`/sites/${two}?r=7d`, two, "5", false],
      [`/sites/${one}?r=7d`, one, "3", false],
      ["/add", "Add a site", "", false],
    ]);
    const to = (path: string) => rows(sheet(path, "sites")).map(([href]) => href);
    expect(to(`/sources?site=${one}&r=7d`)).toEqual([
      "/sources?r=7d",
      `/sources?site=${two}&r=7d`,
      `/sources?site=${one}&r=7d`,
      "/add",
    ]);
    expect(to("/pages")).toEqual(["/pages", `/pages?site=${two}`, `/pages?site=${one}`, "/add"]);
    expect(to("/?order=name")[0]).toBe("/?order=name");
    const chosen = rows(sheet(`/pages?site=${one}`, "sites")).filter(([, , , on]) => on);
    expect(chosen.map(([, name]) => name)).toEqual([one]);
  });

  test("R506: the visits are those of the range shown; a site never hit waits, one not there yet has a dash", () => {
    add(two, 5);
    store.addSite("new.example.com", NOW - 2 * DAY);
    const ends = (path: string) => rows(sheet(path, "sites")).map(([, name, end]) => [name, end]);
    expect(ends("/")).toEqual([
      ["All sites", "9"],
      [two, "5"],
      [one, "4"],
      ["new.example.com", "waiting"],
      ["Add a site", ""],
    ]);
    const { id } = store.addSite("late.example.com", NOW - 2 * DAY);
    store.applyBatch({ hits: [hit(id, 1)] });
    expect(ends("/?r=7d&back=1").find(([name]) => name === "late.example.com")?.[1]).toBe("–");
  });

  test("R506: with one site there is no All sites to choose and no order", () => {
    expect(rows(sheet(`/sites/${one}`, "sites")).map(([, name]) => name)).toEqual([
      one,
      "Add a site",
    ]);
    expect(dialogs("/")).not.toContain("order");
    expect(page("/")).not.toContain("dialog-order");
  });
});

describe("the order of Overview", () => {
  test("R521: the control names the order and the sheet leads to each, at the range shown", () => {
    add(two, 5);
    expect(page("/")).toContain('aria-label="Order: Most visits"');
    expect(page("/?order=change")).toContain('aria-label="Order: Biggest change"');
    expect(rows(sheet("/?order=name&r=7d", "order"))).toEqual([
      ["/?r=7d", "Most visits", "", false],
      ["/?order=change&r=7d", "Biggest change", "", false],
      ["/?order=name&r=7d", "Name", "", true],
    ]);
  });
});

describe("what a form tells the script", () => {
  test("R543: the notes and the form that adds one say what was done and where Undo posts", () => {
    const [site] = store.sites();
    store.setMark(site?.id ?? 0, { day: "2026-12-07", text: "A <post>" });
    const body = page(`/sites/${one}?r=7d`);
    expect(body).toContain(
      `id="marks-list" method="post" action="/sites/${one}/marks/remove?r=7d" data-said="Note removed" data-undo="/sites/${one}/marks?r=7d" data-to="/sites/${one}?r=7d"`,
    );
    // The text Undo puts back is that of the row.
    expect(body).toContain("<bdi>A &lt;post&gt;</bdi>");
    expect(sheet(`/sites/${one}?r=7d`, "note")).toContain(
      `data-said="Note added on {day}" data-undo="/sites/${one}/marks/remove?r=7d" data-to="/sites/${one}?r=7d"`,
    );
  });

  test("R543: a removed site is named and cannot be put back", () => {
    const html = sheet(`/sites/${one}/settings`, "remove");
    expect(html).toContain(`data-said="${one} removed" data-to="/"`);
    expect(html).not.toContain("data-undo");
  });

  test("R507: a site added leads to its code, whose address ends in its name", () => {
    expect(sheet("/", "add")).toContain('data-to="/add/snippet/"');
  });
});
