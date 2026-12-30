import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BEACON_SETTING,
  beaconOrigin,
  DEMO_NOTE,
  fileOf,
  headersFile,
  inertForms,
  linksOf,
  NOT_FOUND_FILE,
  rangePrefix,
  rewritePage,
  snapshot,
  sourceFolder,
  staticHref,
  staticPath,
  viewKey,
  withBeacon,
} from "./snapshot";

const BASE = new URL("http://127.0.0.1:4173/sites/example.com?r=7d&back=1");
const ASSETS = new Set(["/assets/app.css", "/favicon.svg"]);
const all = () => true;

describe("#331: static addresses", () => {
  test("#331: the default range has no prefix, others carry length and step back", () => {
    expect(rangePrefix({ length: "30d", back: 0 })).toBe("");
    expect(rangePrefix({ length: "7d", back: 0 })).toBe("/7d");
    expect(rangePrefix({ length: "30d", back: 1 })).toBe("/30d/back-1");
    expect(rangePrefix({ length: "12m", back: 1 })).toBe("/12m/back-1");
  });

  test("#331: a screen's static path ends in a slash and the query becomes a prefix", () => {
    const at = (href: string) => staticPath(new URL(href, BASE));
    expect(at("/")).toBe("/");
    expect(at("/?r=12m")).toBe("/12m/");
    expect(at("/sites/example.com?back=1&r=7d")).toBe("/7d/back-1/sites/example.com/");
    expect(at("/sites/example.com/pages/")).toBe("/sites/example.com/pages/");
    expect(at("/add/snippet/example.com")).toBe("/add/snippet/example.com/");
  });

  test("R415: a source has one file per name and range, whichever page led to it", () => {
    const at = (query: string) => new URL(`/sites/example.com/campaign?${query}`, BASE);
    expect(staticPath(at("name=launch"))).toBe(
      `/sites/example.com/campaign/${sourceFolder("launch")}/`,
    );
    expect(staticPath(at("name=launch&page=%2Fdocs&r=7d"))).toBe(
      `/7d/sites/example.com/campaign/${sourceFolder("launch")}/`,
    );
    expect(viewKey(at("r=7d&page=%2Fdocs&name=a+b"))).toBe(viewKey(at("name=a%20b&r=7d")));
    expect(viewKey(at("name=a"))).not.toBe(viewKey(at("name=b")));
    expect(viewKey(at("name="))).toBeNull();
  });

  test("R521: Overview has a file for each order and range; an order not known is the one it has", () => {
    const at = (query: string) => new URL(`/?${query}`, BASE);
    expect(staticPath(at("order=name"))).toBe("/order-name/");
    expect(staticPath(at("order=change&r=7d&back=1"))).toBe("/7d/back-1/order-change/");
    expect(staticPath(at("order=size&r=7d"))).toBe("/7d/");
    expect(viewKey(at("r=7d&order=name"))).toBe(viewKey(at("order=name&r=7d")));
    expect(new Set(["", "order=name", "order=change"].map((q) => viewKey(at(q)))).size).toBe(3);
    expect(viewKey(at("order=most"))).toBe(viewKey(at("")));
    // No other screen has an order.
    expect(staticPath(new URL("/pages?order=name", BASE))).toBe("/pages/");
  });

  test("R415: a source's folder is safe and its own, whatever its name", () => {
    const names = ["launch", "Launch", "..", ".", "a/b", "a\\b", "a b", "a-b", "con", "nul.txt"];
    names.push("%2e%2e", "<b>", '"', "a:b", "?", "*", "лето", "зима", "🌞", " ", "x".repeat(255));
    const folders = names.map(sourceFolder);
    for (const folder of folders) {
      expect(folder).toMatch(/^(?:[a-z0-9-]{1,40}-)?[0-9a-f]{12}$/);
      expect(fileOf("out", `/${folder}/`)).toBe(join("out", folder, "index.html"));
    }
    expect(new Set(folders).size).toBe(names.length);
    expect(sourceFolder("launch").startsWith("launch-")).toBe(true);
  });

  test("#331: assets keep their path, fragments stay, other origins are left alone", () => {
    expect(staticHref("/assets/app.css", BASE, ASSETS, all)).toBe("/assets/app.css");
    expect(staticHref("#main", BASE, ASSETS, all)).toBe("#main");
    expect(staticHref("https://count.example.com/count.js", BASE, ASSETS, all)).toBe(
      "https://count.example.com/count.js",
    );
  });

  test("#331: a screen not written, or no screen at all, has no static address", () => {
    expect(staticHref("/sites/example.com?back=2", BASE, ASSETS, () => false)).toBeNull();
    expect(staticHref("/health", BASE, ASSETS, all)).toBeNull();
  });

  test("#331: a page's file is its decoded path's index.html; an unsafe segment throws", () => {
    expect(fileOf("out", "/sites/example.com/pages/a%20b/")).toBe(
      join("out", "sites", "example.com", "pages", "a b", "index.html"),
    );
    expect(fileOf("out", "/")).toBe(join("out", "index.html"));
    expect(() => fileOf("out", "/sites/%2E%2E/")).toThrow();
    expect(() => fileOf("out", "/sites/a%3Ab/")).toThrow();
  });
});

describe("#331: pages rewritten for the demo", () => {
  test("#331: links become static, a link not written loses its address, &amp; is read as &", () => {
    const html = `<a href="/?r=7d&amp;back=1">Home</a><a href="/sites/example.com?r=7d&amp;back=2">Earlier</a><link href="/assets/app.css">`;
    const written = (key: string) => !key.endsWith("|2");
    const out = rewritePage(html, BASE, ASSETS, written);
    expect(out).toContain(`<a href="/7d/back-1/">Home</a>`);
    expect(out).toContain(`<a aria-disabled="true">Earlier</a>`);
    expect(out).toContain(`<link href="/assets/app.css">`);
    expect(linksOf(out)).not.toContain("/sites/example.com?r=7d&back=2");
  });

  test.each([
    ["Add site", "/add", '<input id="host">'],
    ["Remove", "/sites/x/remove", ""],
    ["Add note", "/sites/x/marks", '<input type="date">'],
  ])(
    "#331: the form of %s posts nowhere, its button is off and it ends in the note",
    (name, action, fields) => {
      const form = `<form class="ask" method="post" action="${action}" novalidate>${fields}<button class="main-btn" type="submit">${name}</button></form>`;
      const out = inertForms(form);
      expect(out).not.toContain(`method="post"`);
      expect(out).toContain(`action="#"`);
      expect(out).not.toContain(action);
      expect(out).toContain(
        `type="submit" disabled>${name}</button><p class="told" data-demo>${DEMO_NOTE}</p></form>`,
      );
    },
  );

  test("R420: the demo's notes are shown, their Remove is off, and only a form that asks has the words", () => {
    const form = `<form id="marks-list" method="post" action="/sites/x/marks/remove"><ul><li><button type="submit" name="day" value="2026-12-07" aria-label="Remove Newsletter sent, 7 December"></button></li></ul></form>`;
    const out = inertForms(form);
    expect(out).not.toContain("/marks");
    expect(out).not.toContain('method="post"');
    expect(out.match(/ disabled>/g)).toHaveLength(1);
    expect(out).not.toContain(DEMO_NOTE);
  });

  test("R507: a sheet knows its page by the address that the links to it get", () => {
    const html = `<a href="/sites/x/marks?r=7d">Add a note</a><dialog data-opens="/sites/x/marks?r=7d"></dialog>`;
    const out = rewritePage(html, BASE, ASSETS, () => true);
    expect(out).toBe(
      `<a href="/7d/sites/x/marks/">Add a note</a><dialog data-opens="/7d/sites/x/marks/"></dialog>`,
    );
  });

  test("#331: the headers file puts the dashboard's content policy on every path", () => {
    const text = headersFile();
    expect(text.startsWith("/*\n")).toBe(true);
    expect(text).toContain("content-security-policy: default-src 'none'");
  });
});

const COUNTER = "https://count.example.com";

describe("#367: the demo counts its own visits", () => {
  test("#367: unset or empty means none; only a bare https origin is taken", () => {
    expect(beaconOrigin(undefined)).toBeNull();
    expect(beaconOrigin("")).toBeNull();
    expect(beaconOrigin(COUNTER)).toBe(COUNTER);
    expect(beaconOrigin(`${COUNTER}/`)).toBe(COUNTER);
    expect(beaconOrigin("https://count.example.com:8443")).toBe("https://count.example.com:8443");
    for (const bad of [
      "http://count.example.com",
      "count.example.com",
      "https://count.example.com/count.js",
      "https://count.example.com?x=1",
      "https://count.example.com#top",
      'https://count.example.com"onerror="x',
      "https://count.example.com;script-src",
      "https://*.example.com",
      "https://count.example.com$\x27",
      "https://localhost",
      'https://count.example.com"><script>',
    ]) {
      expect(() => beaconOrigin(bad)).toThrow(BEACON_SETTING);
      expect(() => beaconOrigin(bad)).not.toThrow(bad);
    }
  });

  test("#367, R561: the script goes once at the end of the head, deferred, and changes nothing else", () => {
    const out = withBeacon(
      "<html data-sample><head><title>x</title></head><body></body></html>",
      COUNTER,
    );
    expect(out).toBe(
      `<html data-sample><head><title>x</title><script defer src="${COUNTER}/count.js"></script></head><body></body></html>`,
    );
    expect(() => withBeacon("<p>no head</p>", COUNTER)).toThrow();
  });

  test("#367: the policy allows its origin for script, connect and img only", () => {
    const policy = (text: string) =>
      new Map(
        (/content-security-policy: (.*)/.exec(text)?.[1] ?? "")
          .split("; ")
          .map((d) => [d.split(" ")[0], d] as const),
      );
    const plain = policy(headersFile());
    const counted = policy(headersFile(COUNTER));
    for (const [name, value] of plain) {
      const expected = ["script-src", "connect-src", "img-src"].includes(name ?? "")
        ? `${value} ${COUNTER}`
        : value;
      expect(counted.get(name)).toBe(expected);
    }
    expect(counted.size).toBe(plain.size);
    expect(headersFile()).not.toContain("example.com");
  });
});

describe("#331: the snapshot of the seeded preview", () => {
  test("#331: every view is written and every link of every page resolves to a written file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vigia-snapshot-"));
    try {
      const result = await snapshot(dir, COUNTER);
      expect(result.failures).toEqual([]);
      expect(result.views).toBeGreaterThan(100);
      const google = `referrer/${sourceFolder("Google")}/`;
      const figures = [
        ...["", "order-name/", "order-change/", "sources/", "pages/"],
        ...["sources/example.com/", "pages/example.com/", `sources/${google}`],
        ...["", "pages/", "pages/blog/first-post/", google, "marks/"].map(
          (under) => `sites/example.com/${under}`,
        ),
      ];
      const ranges = ["", "7d/", "12m/", "30d/back-1/", "7d/back-1/", "12m/back-1/"];
      const paths = [
        ...ranges.flatMap((range) => figures.map((path) => `${range}${path}index.html`)),
        ...["sites/", "settings/", "add/", "sites/example.com/settings/"].map(
          (path) => `${path}index.html`,
        ),
        ...["sites/example.com/remove/index.html", NOT_FOUND_FILE],
        ...["assets/app.css", "assets/app.js", "_headers"],
      ];
      expect(paths.filter((path) => !existsSync(join(dir, path)))).toEqual([]);
      expect(readFileSync(join(dir, "_headers"), "utf8")).toContain(`script-src 'self' ${COUNTER}`);
      const snippets = readdirSync(join(dir, "add", "snippet"));
      expect(snippets.length).toBe(1);
      expect(existsSync(join(dir, "add", "snippet", snippets[0] ?? "", "index.html"))).toBe(true);
      const pages = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((p) =>
        p.endsWith(".html"),
      );
      let sources = 0;
      for (const page of pages) {
        const html = readFileSync(join(dir, page), "utf8");
        // Nothing is left on that a server would have to answer.
        expect(html).not.toContain(`method="post"`);
        expect(html).not.toContain("data-waits");
        expect(html.match(/<button\b[^>]*(?:type="submit"|role="switch")[^>]*>/g) ?? []).toEqual(
          html.match(/<button\b[^>]*(?:type="submit"|role="switch")[^>]* disabled>/g) ?? [],
        );
        expect(html.split(`<script defer src="${COUNTER}/count.js"></script></head>`).length).toBe(
          2,
        );
        if (/[\\/](?:referrer|campaign|country)[\\/]/.test(page)) {
          sources += 1;
          // Its way back is its site, or the list of sources: one file serves every page that leads to it.
          expect(html).toMatch(
            /<a class="round" data-back href="[^"]*\/(sites\/[^/"]+|sources)\/" aria-label="Back">/,
          );
        }
        // Every row of a list that leads somewhere still does.
        expect(html).not.toMatch(/<a class="nm go" aria-disabled/);
        for (const link of linksOf(html)) {
          if (!link.startsWith("/")) continue;
          // A file's version rides in the query, which a static server ignores.
          const path = link.split("?")[0] ?? "";
          const file = path.endsWith("/") ? `${path}index.html` : path;
          expect(existsSync(join(dir, decodeURIComponent(file)))).toBe(true);
        }
      }
      expect(sources).toBeGreaterThan(100);
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  }, 60_000);

  test("#367: without a counter, no page loads one and the policy is the dashboard's", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vigia-snapshot-"));
    try {
      const result = await snapshot(dir);
      expect(result.failures).toEqual([]);
      expect(readFileSync(join(dir, "_headers"), "utf8")).toBe(headersFile());
      const pages = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((p) =>
        p.endsWith("index.html"),
      );
      expect(pages.length).toBeGreaterThan(100);
      for (const page of pages) {
        expect(readFileSync(join(dir, page), "utf8")).not.toContain(`count.js"></script></head>`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  }, 60_000);
});
