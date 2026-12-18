import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DATASETS } from "../collection";
import { HOUR_MS } from "../collection/window";
import { assetPath } from "./assets";
import { escapeHtml } from "./escape";
import { GAP_SOURCES, type ReportingStore } from "./read-store";
import { statusWord } from "./terms";
import { ALLOWED, type Fixture, fixture, HOSTILE, request, SITES } from "./test-support";

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

async function get(path: string, options?: Parameters<typeof request>[1]) {
  const response = fx.handler()(request(path, options));
  return { response, body: await response.text() };
}

const ROUTES = [
  "/",
  "/site/example.com",
  "/status",
  "/health",
  "/nothing-here",
  assetPath("icon.svg"),
];

/** The SVG namespace is an identifier, not a reference: the one string allowed to name a host. */
const SVG_NAMESPACE = 'xmlns="http://www.w3.org/2000/svg"';

/** Inline scripts: those without a `src`. */
function scriptElements(markup: string): number {
  let count = 0;
  new HTMLRewriter()
    .on("script", {
      element(element) {
        if (element.getAttribute("src") === null) count++;
      },
    })
    .transform(new Response(markup));
  return count;
}

async function elementCount(markup: string, selector: string): Promise<number> {
  let count = 0;
  await new HTMLRewriter()
    .on(selector, {
      element() {
        count++;
      },
    })
    .transform(new Response(markup))
    .text();
  return count;
}

describe("status page", () => {
  test("R47: every collected dataset has a place to look for its gaps", () => {
    for (const dataset of DATASETS) expect(GAP_SOURCES).toHaveProperty(dataset.name);
  });

  test("R129: every collected dataset has a status word of its own", () => {
    const words = DATASETS.map((dataset) => statusWord(dataset.name));
    expect(new Set(words).size).toBe(words.length);
    expect(words).not.toContain("Other data");
  });

  test("R52: markup in a site name is shown as text on the overview and the site page", async () => {
    const sites = [HOSTILE];
    const handler = fx.handler({ sites });
    const overview = await handler(request("/")).text();
    const shown = escapeHtml(HOSTILE);
    expect(overview).toContain(`>${shown}</span>`);
    expect(overview).toContain(`href="/site/${escapeHtml(encodeURIComponent(HOSTILE))}"`);
    expect(scriptElements(overview)).toBe(0);
    const page = handler(request(`/site/${encodeURIComponent(HOSTILE)}`));
    const body = await page.text();
    expect(page.status).toBe(200);
    expect(body).toContain(`<h1 class="visually-hidden">${shown}</h1>`);
    expect(body).toContain(`<title>Traffic · ${shown} - Vigia</title>`);
    expect(scriptElements(body)).toBe(0);
    expect(await elementCount(body, "head > title")).toBe(1);
  });
});

describe("health", () => {
  test("R48: 200 with the word ok when the last success is under 3 hours old", async () => {
    fx.run({ dataset: "hourly_totals" });
    await fx.clock.sleep(3 * HOUR_MS - 1);
    const { response, body } = await get("/health");
    expect(response.status).toBe(200);
    expect(body).toBe("ok");
  });

  test("R48: 503 with the word stale at 3 hours, and when no run has succeeded", async () => {
    expect((await get("/health")).response.status).toBe(503);
    expect((await get("/health")).body).toBe("stale");
    fx.run({ dataset: "hourly_totals" });
    await fx.clock.sleep(3 * HOUR_MS);
    const late = await get("/health");
    expect(late.response.status).toBe(503);
    expect(late.body).toBe("stale");
    fx.run({ dataset: "hourly_totals", outcome: "failed", reason: "x" });
    expect((await get("/health")).response.status).toBe(503);
  });

  test("R48: the hourly dataset succeeding within 3 hours gives 200 and a body with no site data", async () => {
    fx.run({ dataset: "hourly_totals" });
    await fx.clock.sleep(2 * HOUR_MS);
    const { response, body } = await get("/health");
    expect(response.status).toBe(200);
    for (const site of SITES) expect(body).not.toContain(site);
    expect(body).not.toContain("<");
  });

  test("R48: the hourly dataset failing for over 3 hours gives 503 while another dataset logs ok", async () => {
    fx.run({ dataset: "hourly_totals" });
    for (let i = 0; i < 4; i++) {
      await fx.clock.sleep(HOUR_MS);
      fx.run({ dataset: "hourly_totals", outcome: "failed", reason: "x" });
      fx.run({ dataset: "daily_paths" });
    }
    const { response, body } = await get("/health");
    expect(response.status).toBe(503);
    expect(body).toBe("stale");
  });

  test("R48: no hourly run ever gives 503 even when another dataset has succeeded", async () => {
    fx.run({ dataset: "daily_paths" });
    expect((await get("/health")).response.status).toBe(503);
  });
});

describe("overview links", () => {
  test("R52: a site name with a lone surrogate does not break the overview", async () => {
    const handler = fx.handler({ sites: [`a${String.fromCharCode(0xd800)}b.example.com`] });
    const response = handler(request("/"));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('href="/site/a%EF%BF%BDb.example.com"');
  });
});

describe("host check", () => {
  test("R50: an unlisted, missing or empty Host gets 421 on every route, without site data", async () => {
    fx.run({ dataset: "hourly_totals" });
    for (const host of ["evil.example.com", null, "", "localhost.", "localhost@evil.example.com"]) {
      for (const path of ROUTES) {
        const { response, body } = await get(path, { host });
        expect(response.status).toBe(421);
        for (const site of SITES) expect(body).not.toContain(site);
        expect(body).not.toContain("hourly_totals");
      }
    }
  });

  test("R50: the check runs before the method check and before routing", async () => {
    const post = await get("/site/example.com", { method: "POST", host: "evil.example.com" });
    expect(post.response.status).toBe(421);
    expect(post.response.headers.get("allow")).toBeNull();
  });

  test("R50: listed hosts pass, with a port, in capitals and in bracket form", async () => {
    for (const host of [
      "localhost",
      "LocalHost:8787",
      "127.0.0.1:1",
      "[::1]:8787",
      "vigia.example.com",
    ]) {
      expect((await get("/", { host })).response.status).toBe(200);
    }
    expect(ALLOWED).toContain("::1");
  });
});

describe("methods", () => {
  test("R51: only GET and HEAD are served; any other method gets 405 with Allow on every route", async () => {
    for (const method of [
      "POST",
      "PUT",
      "DELETE",
      "PATCH",
      "OPTIONS",
      "TRACE",
      "CONNECT",
      "PROPFIND",
    ]) {
      for (const path of ROUTES) {
        const { response } = await get(path, { method });
        expect(response.status).toBe(405);
        expect(response.headers.get("allow")).toBe("GET, HEAD");
      }
    }
  });

  test("R51: HEAD answers with the headers of GET and no body", async () => {
    fx.run({ dataset: "hourly_totals" });
    for (const path of ROUTES) {
      const got = await get(path);
      const head = await get(path, { method: "HEAD" });
      expect(head.response.status).toBe(got.response.status);
      expect(head.body).toBe("");
      expect([...head.response.headers]).toEqual([...got.response.headers]);
      expect(Number(head.response.headers.get("content-length"))).toBe(
        new TextEncoder().encode(got.body).length,
      );
    }
  });

  test("R51: no source file of this module writes to the store", () => {
    const here = import.meta.dir;
    const files = readdirSync(here).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    expect(files).toContain("read-store.ts");
    for (const file of files) {
      if (file === "test-support.ts" || file === "seed.ts") continue;
      const source = readFileSync(join(here, file), "utf8");
      expect(source).not.toMatch(
        /\b(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|REPLACE\s+INTO|VACUUM|ATTACH)\b/,
      );
      expect(source).not.toMatch(/PRAGMA\s+\w+\s*=/);
      expect(source).not.toMatch(new RegExp(["openStore", "logRun", "write[A-Z]"].join("|")));
    }
  });
});

describe("response headers", () => {
  const CSP = "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

  function expectHeaders(response: Response): void {
    expect(response.headers.get("content-security-policy")).toBe(CSP);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toMatch(/charset=utf-8/);
    expect(CSP).not.toContain("unsafe-inline");
  }

  test("R53: every route carries the headers, for GET and HEAD", async () => {
    fx.run({ dataset: "hourly_totals" });
    // R376: a font or an icon is kept at its hashed address; look.test.ts holds its headers.
    const pages = ROUTES.filter((path) => !path.startsWith("/assets/"));
    for (const path of [...pages, "/site/unknown.example.com", "/?range=x"]) {
      for (const method of ["GET", "HEAD"]) expectHeaders((await get(path, { method })).response);
    }
  });

  test("R53: error answers carry them too: 400, 404, 405, 421", async () => {
    const answers = [
      await get("/?range=x"),
      await get("/missing"),
      await get("/", { method: "POST" }),
      await get("/", { host: "evil.example.com" }),
    ];
    expect(answers.map((a) => a.response.status)).toEqual([400, 404, 405, 421]);
    for (const { response } of answers) expectHeaders(response);
  });

  test("R53: a failure inside gives a plain 500 with the headers and nothing of the error", async () => {
    const secret = "secret-detail-do-not-print";
    const broken = new Proxy(fx.reading, {
      get(target, key) {
        if (key === "runSummary" || key === "lastSuccessfulRun") {
          return () => {
            throw new Error(secret);
          };
        }
        return Reflect.get(target, key) as unknown;
      },
    }) as ReportingStore;
    const handler = fx.handler({ store: broken });
    for (const path of ["/status", "/health"]) {
      for (const method of ["GET", "HEAD"]) {
        const response = handler(request(path, { method }));
        const body = await response.text();
        expect(response.status).toBe(500);
        expectHeaders(response);
        expect(body).not.toContain(secret);
        expect(body).not.toContain("Error:");
        expect(body).not.toContain(" at ");
      }
    }
  });

  test("R53: a page uses no inline script or style, so the policy needs no exception", async () => {
    for (const path of ["/", "/site/example.com", "/status"]) {
      const { body } = await get(path);
      // A script is allowed only as a same-origin file: never one with a body.
      expect(body).not.toMatch(/<style|\sstyle=|\son[a-z]+=/i);
      expect(body).not.toMatch(/<script(?![^>]*\ssrc="\/assets\/)/i);
      expect(body).not.toMatch(/<script[^>]*>[^<]/i);
    }
  });
});

describe("parameters", () => {
  test("R54: an invalid range gives 400 naming range, without the value", async () => {
    const { response, body } = await get("/?range=%3Cb%3Ebad-value");
    expect(response.status).toBe(400);
    expect(body).toContain("The parameter range is not valid (V301).");
    expect(body).not.toContain("bad-value");
  });

  test("R54: an end before the start gives 400 naming to; a bad date names its parameter", async () => {
    const end = await get("/site/example.com?from=2024-01-10&to=2024-01-09");
    expect(end.response.status).toBe(400);
    expect(end.body).toContain("The parameter to is not valid (V301).");
    const bad = await get("/?from=2024-02-30&to=2024-03-01");
    expect(bad.response.status).toBe(400);
    expect(bad.body).toContain("The parameter from is not valid (V301).");
    expect(bad.body).not.toContain("2024-02-30");
  });

  test("R54: an unknown site gives 404 before the parameters are read, and the name is not echoed", async () => {
    const unknown = await get("/site/nobody.example.org?range=x");
    expect(unknown.response.status).toBe(404);
    expect(unknown.body).not.toContain("nobody");
    for (const path of [
      "/site/%3Cscript%3E",
      "/site/%zz",
      "/site/..%2Fstatus",
      "/site/example.com%2F",
    ]) {
      expect((await get(path)).response.status).toBe(404);
    }
  });

  test("R54: all seven ranges are accepted, and custom dates are shown", async () => {
    for (const range of ["24h", "7d", "30d", "90d", "12m", "all"]) {
      for (const path of ["/", "/site/example.com"]) {
        const { response, body } = await get(`${path}?range=${range}`);
        expect(response.status).toBe(200);
        // R96: a range with a preceding range names it; the range all has none. The range took
        // effect when its link in the range control is the current one.
        if (range !== "all") expect(body).toContain(" · against ");
        else expect(body).not.toContain(" · against ");
        const label = {
          "24h": "24h",
          "7d": "7d",
          "30d": "30d",
          "90d": "90d",
          "12m": "12m",
          all: "All",
        }[range];
        expect(body).toContain(`aria-current="true">${label}</a>`);
        if (path !== "/") expect(body).toContain('<p class="dates">');
      }
    }
    const custom = await get("/site/blog.example.com?range=custom&from=2024-01-01&to=2024-01-31");
    expect(custom.response.status).toBe(200);
    expect(custom.body).toContain(
      '<time datetime="2024-01-01">1 Jan</time> to <time datetime="2024-01-31">31 Jan 2024</time><span class="against"> · against ',
    );
    expect((await get("/?from=2024-01-01&to=2024-01-31")).body).toContain(
      '<time datetime="2024-01-01">1 Jan</time> to <time datetime="2024-01-31">31 Jan 2024</time><span class="against"> · against ',
    );
    expect((await get("/site/example.com")).body).not.toContain("Range: ");
  });
});

describe("pages", () => {
  test("R40: the footer holds no UTC sentence; frame H1 drops it", async () => {
    for (const path of ["/", "/site/example.com", "/status", "/site/example.com?range=7d"]) {
      const { body } = await get(path);
      const footer = /<footer>([\s\S]*?)<\/footer>/.exec(body)?.[1] ?? "";
      expect(footer).not.toContain("UTC");
    }
  });

  test("R40: the overview and every site page say when the data was last updated; status does not", async () => {
    fx.run({ dataset: "hourly_totals" });
    for (const path of [
      "/",
      "/site/example.com",
      "/site/example.com?tab=pages",
      "/site/example.com?tab=health",
    ]) {
      // The run ended at the fake clock's 12:00; the next is one hour later.
      expect((await get(path)).body).toMatch(
        /<span class="updated">Updated <time datetime="[^"]*">12:00 UTC<\/time>, next at <time datetime="[^"]*">13:00 UTC<\/time>\.<\/span>/,
      );
    }
    expect((await get("/status")).body).not.toContain('class="updated"');
  });

  test("R44: no response refers to another host", async () => {
    fx.run({ dataset: "hourly_totals" });
    for (const path of [...ROUTES, "/?range=x", "/site/none.example.com"]) {
      for (const status of [get(path), get(path, { host: "evil.example.com" })]) {
        const { response, body } = await status;
        const text = body.replaceAll(SVG_NAMESPACE, "");
        expect(text).not.toMatch(/https?:/i);
        expect(text).not.toContain("//");
        const headers = [...response.headers].map(([k, v]) => `${k}: ${v}`).join("\n");
        expect(headers).not.toMatch(/https?:|\/\//i);
      }
    }
    const overview = (await get("/")).body;
    for (const link of overview.matchAll(/(?:href|src)="([^"]*)"/g)) {
      // The skip link is the one link within the page.
      expect(link[1]).toMatch(/^(?:\/(?!\/)|#main$)/);
    }
    expect(await elementCount(overview, "img, iframe")).toBe(0);
  });
});
