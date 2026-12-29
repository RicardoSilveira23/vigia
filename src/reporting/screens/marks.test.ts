// Marked days through the real handler (R420 to R424): the two posts, the screens they lead to and
// the three graphs that show the marks.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createLogger } from "../../errors/logger";
import { createHealth } from "../../health/health";
import { openStore, type Site, type Store, withPairs } from "../../store";
import { createDashboard, MAX_FORM_BYTES, SECURITY_HEADERS } from "../server";

const DAY = 86_400_000;
const ORIGIN = "http://127.0.0.1:8081";
const SITE = "/sites/example.com";

let store: Store;
let site: Site;
let now: number;
let zone: string;
let lines: string[];
let handle: (req: Request) => Promise<Response>;

function serve() {
  lines = [];
  const log = createLogger({ write: (l) => lines.push(l), now: () => new Date(now) });
  const health = createHealth(
    { storeReachable: () => true, lastHitAt: () => now, dropsToday: () => ({}) },
    log,
  );
  handle = createDashboard({
    store,
    timeZone: zone,
    now: () => now,
    health,
    log,
    ingestOrigin: "https://count.example.com",
  });
}

beforeEach(() => {
  now = Date.UTC(2026, 11, 18, 14, 5);
  zone = "UTC";
  store = openStore(":memory:", { now: () => 0 });
  site = store.addSite("example.com", Date.UTC(2026, 9, 1, 9));
  store.applyBatch({
    hits: [1, 2, 11, 30].map((ago) =>
      withPairs({
        siteId: site.id,
        at: now - ago * DAY,
        page: "/docs",
        referrer: "Google",
        campaign: "",
        browser: "Firefox",
        system: "Linux",
        size: "Laptop",
        country: "PT",
        siteVisit: true,
        pageVisit: true,
      }),
    ),
  });
  serve();
});
afterEach(() => store.close());

const ask = (path: string, init: RequestInit = {}) =>
  handle(
    new Request(`${ORIGIN}${path}`, {
      ...init,
      headers: { host: "127.0.0.1:8081", ...(init.headers as Record<string, string>) },
    }),
  );
const post = (
  path: string,
  fields: Record<string, string>,
  headers: Record<string, string> = { origin: ORIGIN },
) => ask(path, { method: "POST", headers, body: new URLSearchParams(fields) });
const page = async (path: string) => (await ask(path)).text();
const marks = () => store.marks(site.id);

/** The columns with a note: their name, what is said of them and the notes the reading ends with. */
const marked = (html: string) =>
  [
    ...html.matchAll(
      /data-name="([^"]*)" data-says="([^"]*)"(?: data-earlier="[^"]*")? data-notes="([^"]*)"/g,
    ),
  ].map((m) => [m[1], m[2], m[3]]);
/** The words beside the lines of the graph. */
const written = (html: string) =>
  [...html.matchAll(/<svg class="note"[^>]*\/><bdi>([^<]*)<\/bdi>/g)].map((m) => m[1]);

describe("marking a day", () => {
  test("R420: a day is marked and the site follows at the same range", async () => {
    const answer = await post(`${SITE}/marks?r=7d&back=1`, {
      day: "2026-12-07",
      text: " Newsletter\u0007 sent ",
    });
    expect(answer.status).toBe(303);
    expect(answer.headers.get("location")).toBe(`${SITE}?r=7d&back=1`);
    expect(marks()).toEqual([{ day: "2026-12-07", text: "Newsletter sent" }]);
    // The log says that, not what.
    expect(lines.some((l) => l.includes("day marked"))).toBe(true);
    expect(lines.join()).not.toContain("Newsletter");
  });

  test("R51: a foreign origin, none or a bare null marks and removes nothing", async () => {
    store.setMark(site.id, { day: "2026-12-07", text: "Kept" });
    const refused: Record<string, string>[] = [
      { origin: "https://evil.example.net" },
      { origin: "http://127.0.0.1:9999" },
      { origin: "null" },
      { origin: "null", "sec-fetch-site": "cross-site" },
      { origin: ORIGIN, "sec-fetch-site": "same-site" },
      {},
    ];
    for (const headers of refused) {
      for (const path of [`${SITE}/marks`, `${SITE}/marks/remove`]) {
        const answer = await post(path, { day: "2026-12-07", text: "Changed" }, headers);
        expect(answer.status).toBe(403);
        for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
          expect(answer.headers.get(name)).toBe(value);
        }
      }
    }
    expect(marks()).toEqual([{ day: "2026-12-07", text: "Kept" }]);
    const unknown = { host: "rebound.example.net", origin: "http://rebound.example.net" };
    expect((await post(`${SITE}/marks`, { day: "2026-12-07", text: "x" }, unknown)).status).toBe(
      421,
    );
    // A form posted under no-referrer carries "null", with the browser's own mark.
    const own = { origin: "null", "sec-fetch-site": "same-origin" };
    expect((await post(`${SITE}/marks/remove`, { day: "2026-12-07" }, own)).status).toBe(303);
    expect(marks()).toEqual([]);
  });

  test("R420: a body larger than a form is refused; an unknown site or address is not found", async () => {
    const large = { day: "2026-12-07", text: "x".repeat(MAX_FORM_BYTES) };
    for (const path of [`${SITE}/marks`, `${SITE}/marks/remove`]) {
      expect((await post(path, large)).status).toBe(413);
      expect((await post(path.replace("example", "nowhere"), { day: "2026-12-07" })).status).toBe(
        404,
      );
    }
    expect((await post(`${SITE}/marks/other`, {})).status).toBe(404);
    expect(marks()).toEqual([]);
  });

  test("R421: a refused day comes back with the reason and what was typed, and nothing is stored", async () => {
    const answer = await post(`${SITE}/marks?r=7d`, { day: "2026-09-30", text: "Too soon" });
    expect(answer.status).toBe(422);
    expect(answer.headers.get("content-security-policy")).not.toBeNull();
    const html = await answer.text();
    expect(html).toContain("<title>Add a note, Vigia</title>");
    expect(html).toContain(">Counting began on 1 Oct. Pick that day or a later one.</p>");
    expect(html).toContain('type="date" value="2026-09-30" min="2026-10-01" max="2026-12-18"');
    expect(html).toContain('value="Too soon"');
    expect(html).toContain(`action="${SITE}/marks?r=7d"`);
    expect(html.match(/ autofocus/g)).toHaveLength(1);
    expect(marks()).toEqual([]);
  });

  test("R421: each reason is said at its own field", async () => {
    const say = async (day: string, text: string) => {
      const html = await (await post(`${SITE}/marks`, { day, text })).text();
      const page = html.slice(html.indexOf('id="mark-form"'), html.indexOf("Add note</button>"));
      return [...page.matchAll(/<p class="err" id="([^"]+)" role="alert">([^<]+)</g)].flatMap((m) =>
        m.slice(1),
      );
    };
    expect(await say("2026-12-19", "x")).toEqual([
      "mark-day-err",
      "Today is 18 Dec. Pick today or an earlier day.",
    ]);
    expect(await say("", "   ")).toEqual([
      "mark-text-err",
      "Say what happened.",
      "mark-day-err",
      "Pick a day.",
    ]);
    expect(await say("2026-12-07", "x".repeat(61))).toEqual([
      "mark-text-err",
      "Use at most 60 characters.",
    ]);
    for (let i = 0; i < 500; i++) {
      store.setMark(site.id, {
        day: new Date(Date.UTC(2024, 0, 1) + i * DAY).toISOString().slice(0, 10),
        text: "x",
      });
    }
    expect(await say("2026-12-07", "x")).toEqual([
      "mark-day-err",
      "A site holds at most 500 notes. Remove one to add another.",
    ]);
  });

  test("R502: the form has an address of its own, with a way back to the site; Remove's own is no page", async () => {
    const answer = await ask(`${SITE}/marks?r=7d`);
    expect(answer.status).toBe(200);
    const html = await answer.text();
    expect(html).toContain(
      `<form class="ask" id="mark-form" method="post" action="${SITE}/marks?r=7d"`,
    );
    expect(html).toContain(`data-back href="${SITE}?r=7d"`);
    expect((await ask(`${SITE}/marks/remove`)).status).toBe(404);
    expect((await ask("/sites/nowhere.example.com/marks")).status).toBe(404);
  });

  test("R421: just after midnight in a zone half an hour off, the form offers the new day and takes it", async () => {
    now = Date.UTC(2026, 11, 18, 18, 31);
    zone = "Asia/Kolkata";
    serve();
    const html = await page(`${SITE}/marks`);
    expect(html).toContain('type="date" value="2026-12-19" min="2026-10-01" max="2026-12-19"');
    expect((await post(`${SITE}/marks`, { day: "2026-12-19", text: "Now" })).status).toBe(303);
    expect(marked(await page(SITE))).toEqual([["Today so far", "0 visits, usual by now 0", "Now"]]);
  });

  test("R542: a second note on a day is refused with the reason, and the first stays", async () => {
    await post(`${SITE}/marks`, { day: "2026-12-07", text: "First" });
    const answer = await post(`${SITE}/marks`, { day: "2026-12-07", text: "Second" });
    expect(answer.status).toBe(422);
    const html = await answer.text();
    expect(html).toContain(">That day already has a note.</p>");
    expect(html).toContain('value="Second"');
    expect(marks()).toEqual([{ day: "2026-12-07", text: "First" }]);
  });

  test("R542: a note of 60 emoji, each of many code points, is taken", async () => {
    const text = "👩🏽‍👩🏽‍👧🏽‍👦🏽".repeat(60);
    expect((await post(`${SITE}/marks`, { day: "2026-12-07", text })).status).toBe(303);
    expect(marks()).toEqual([{ day: "2026-12-07", text }]);
  });

  test("R543: removing a note and adding its day and text again puts it back", async () => {
    const typed = { day: "2026-12-07", text: '👩‍👩‍👧 "New" <post> & + %20 פוסט' };
    await post(`${SITE}/marks`, typed);
    const before = marks();
    expect((await post(`${SITE}/marks/remove`, { day: typed.day })).status).toBe(303);
    expect(marks()).toEqual([]);
    expect((await post(`${SITE}/marks`, typed)).status).toBe(303);
    expect(marks()).toEqual(before);
    expect(before).toEqual([typed]);
  });

  test("R424: Remove takes the day it names; pressed again, it leads to the site as before", async () => {
    store.setMark(site.id, { day: "2026-12-07", text: "Gone" });
    store.setMark(site.id, { day: "2026-12-08", text: "Kept" });
    for (let i = 0; i < 2; i++) {
      const answer = await post(`${SITE}/marks/remove?r=12m`, { day: "2026-12-07" });
      expect(answer.status).toBe(303);
      expect(answer.headers.get("location")).toBe(`${SITE}?r=12m`);
    }
    expect(marks()).toEqual([{ day: "2026-12-08", text: "Kept" }]);
    expect(lines.filter((l) => l.includes("mark removed"))).toHaveLength(1);
  });
});

describe("showing the marks", () => {
  test("R527: the site, its pages and its sources show a line with the text and end the day's reading with it; all sites do not", async () => {
    store.setMark(site.id, { day: "2026-12-07", text: "Newsletter sent" });
    for (const [path, against] of [
      [SITE, "usual 0"],
      [`${SITE}/pages/docs`, "100% of 1"],
      [`${SITE}/referrer?name=Google`, "100% of 1"],
      [`${SITE}/country?name=PT`, "100% of 1"],
    ] as const) {
      const html = await page(path);
      expect(marked(html)).toEqual([["Mon 7 Dec", `1 visit, ${against}`, "Newsletter sent"]]);
      expect(written(html)).toEqual(["Newsletter sent"]);
    }
    store.addSite("other.example.com", now - 90 * DAY);
    const home = await page("/");
    expect(home).toContain('data-name="Mon 7 Dec" data-says="1 visit, usual 0"');
    expect(home).not.toContain("Newsletter sent");
    expect(home).not.toContain('class="note"');
  });

  test("R527: on 12 months a month reads every note of its days, the earliest first, and writes the newest", async () => {
    store.setMark(site.id, { day: "2026-11-30", text: "Alone" });
    store.setMark(site.id, { day: "2026-12-01", text: "One" });
    store.setMark(site.id, { day: "2026-12-18", text: "Two" });
    const html = await page(`${SITE}?r=12m`);
    expect(marked(html)).toEqual([
      ["Nov", "1 visit, usual 1", "Alone"],
      ["This month so far", "3 visits, usual by now 0", "One, Two"],
    ]);
    expect(written(html)).toEqual(["Alone", "Two"]);
  });

  test("R424: marks are listed newest first, with their year when it is not this one", async () => {
    store.setMark(site.id, { day: "2025-12-07", text: "Last year" });
    store.setMark(site.id, { day: "2026-12-07", text: "Newest" });
    store.setMark(site.id, { day: "2026-11-24", text: "Middle" });
    const html = await page(SITE);
    const rows = [...html.matchAll(/<b><bdi>([^<]*)<\/bdi><\/b><small>([^<]*)/g)];
    expect(rows.map((m) => [m[1], m[2]])).toEqual([
      ["Newest", "7 December"],
      ["Middle", "24 November"],
      ["Last year", "7 December 2025"],
    ]);
    expect(html).toContain('name="day" value="2026-11-24" aria-label="Remove Middle, 24 November"');
    // The site's settings list the same.
    expect(await page(`${SITE}/settings`)).toContain("<bdi>Newest</bdi>");
  });

  test("R541c: of more than 9 notes the first 8 stand there, and a button opens the rest in place", async () => {
    for (let day = 1; day <= 9; day += 1)
      store.setMark(site.id, { day: `2026-12-0${day}`, text: `Note ${day}` });
    const rest = /<summary>([^<]*)/;
    expect(await page(SITE)).not.toMatch(rest);
    store.setMark(site.id, { day: "2026-11-24", text: "The first" });
    const html = await page(SITE);
    expect(rest.exec(html)?.[1]).toBe("Show 2 more");
    expect(html.match(/class="note-row"/g)).toHaveLength(10);
    // The button stands after the eighth.
    expect(html.split("<summary>")[0]?.match(/class="note-row"/g)).toHaveLength(8);
  });

  test("R424: without a note there is no list and no line, but what a note is for and the way to add one", async () => {
    const html = await page(SITE);
    expect(html).not.toContain('id="marks-list"');
    expect(html).toContain("Mark a launch or a post, and it shows on the graph above that day.");
    expect(html).not.toContain('class="note"');
    expect(html).toContain(`href="${SITE}/marks"`);
  });

  test("R66: a site never hit has no chart to mark", async () => {
    store.addSite("new.example.com", now - DAY);
    const html = await page("/sites/new.example.com");
    expect(html).toContain("Waiting for the first visit");
    expect(html).not.toContain('data-part="notes"');
  });

  test("R420: markup, quotes, emoji and right-to-left text are shown as typed, escaped everywhere", async () => {
    const typed = `"><script>alert('1')</script>&amp;`;
    const escaped = "&quot;&gt;&lt;script&gt;alert(&#39;1&#39;)&lt;/script&gt;&amp;amp;";
    await post(`${SITE}/marks`, { day: "2026-12-07", text: typed });
    await post(`${SITE}/marks`, { day: "2026-12-08", text: "פוסט חדש! 🎉" });
    expect(marks()[1]?.text).toBe(typed);
    const html = await page(SITE);
    expect(html).not.toContain("<script>");
    expect(html).toContain(`data-notes="${escaped}"`);
    expect(written(html)).toContain(escaped);
    expect(html).toContain(`<bdi>${escaped}</bdi>`);
    expect(html).toContain(`aria-label="Remove ${escaped}, 7 December"`);
    expect(html).toContain('data-notes="פוסט חדש! 🎉"');
    // In the form too, both fields.
    const refused = await (
      await post(`${SITE}/marks`, { day: `"><script>`, text: `"><script>` })
    ).text();
    expect(refused).not.toContain("<script>");
    expect(refused).toContain('type="date" value="&quot;&gt;&lt;script&gt;"');
  });

  test("R424: a removed site takes its marks along; a site added again has none", async () => {
    store.setMark(site.id, { day: "2026-12-07", text: "Gone" });
    await post(`${SITE}/remove`, {});
    expect(store.marks(site.id)).toEqual([]);
    expect(store.addSite("example.com", now - 60 * DAY).id).toBe(site.id);
    expect(await page(SITE)).not.toContain("Gone");
  });
});
