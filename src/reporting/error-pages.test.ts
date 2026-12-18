import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { errorLine } from "../errors/catalogue";
import type { ReportingStore } from "./read-store";
import { type Fixture, fixture, request } from "./test-support";

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

const SECRET = "secret-detail-do-not-print";

function broken(): ReportingStore {
  return new Proxy(fx.reading, {
    get(target, key) {
      if (key === "lastSuccessfulRun") {
        return () => {
          throw new Error(SECRET);
        };
      }
      return Reflect.get(target, key) as unknown;
    },
  }) as ReportingStore;
}

describe("error pages carry their code", () => {
  test("R218: each error page holds its catalogued code inside its one sentence", async () => {
    const cases: [string, Request, number, string][] = [
      ["/?range=bad", request("/?range=bad"), 400, "The parameter range is not valid (V301)."],
      ["custom", request("/?range=custom"), 400, "The parameter from is not valid (V301)."],
      [
        "format",
        request("/site/example.com?format=xml"),
        400,
        "The parameter format is not valid (V301).",
      ],
      ["404", request("/nothing-here"), 404, "There is nothing at this address (V302)."],
      [
        "404 site",
        request("/site/other.example.net"),
        404,
        "There is nothing at this address (V303).",
      ],
      ["405", request("/", { method: "POST" }), 405, "Only GET and HEAD are served (V304)."],
      [
        "421",
        request("/", { host: "evil.example.com" }),
        421,
        "This host is not served here (V305).",
      ],
    ];
    for (const [name, req, status, sentence] of cases) {
      const response = fx.handler()(req);
      expect(response.status, name).toBe(status);
      expect(await response.text(), name).toContain(`<p>${sentence}</p>`);
    }
    const failing = fx.handler({ store: broken() })(request("/health"));
    expect(failing.status).toBe(500);
    expect(await failing.text()).toContain("<p>Something went wrong (V306).</p>");
  });

  test("R218: an error page has no element beyond its heading and its sentence", async () => {
    const body = await fx.handler()(request("/nothing-here")).text();
    const main = /<h1>Not found<\/h1>\n<p>There is nothing at this address \(V302\)\.<\/p>/;
    expect(body).toMatch(main);
  });

  test("R234: an error page's header is the board's, not the narrower status column's", async () => {
    const body = await fx.handler()(request("/nothing-here")).text();
    expect(body).toContain('<header class="band top">');
    expect(body).not.toContain("Collection status</span>");
    // An error page has no figures to move between: no range and no bottom bar.
    expect(body).not.toContain('aria-label="Range"');
    expect(body).not.toContain('aria-label="Sections"');
  });
});

describe("the 500 is logged once", () => {
  test("R219: a thrown error answers 500 and logs one exact coded line naming nothing of the request", async () => {
    const lines: string[] = [];
    const handler = fx.handler({ store: broken(), log: (line) => lines.push(line) });
    const response = handler(request("/health?token=hunter2", { host: "localhost" }));
    const body = await response.text();
    expect(response.status).toBe(500);
    expect(lines).toEqual([errorLine("V306", "dashboard: a request could not be answered")]);
    const [line] = lines;
    for (const text of [SECRET, "/health", "hunter2", "localhost", "Error:"]) {
      expect(line).not.toContain(text);
      expect(body).not.toContain(text);
    }
  });

  test("R219: a log that throws does not make the handler throw", async () => {
    const handler = fx.handler({
      store: broken(),
      log: () => {
        throw new Error("log failed");
      },
    });
    const response = handler(request("/health", { host: "localhost" }));
    expect(response.status).toBe(500);
    expect(await response.text()).toContain("Something went wrong (V306).");
  });

  test("R219: answers below 500 log nothing", async () => {
    const lines: string[] = [];
    const handler = fx.handler({ log: (line) => lines.push(line) });
    for (const req of [
      request("/?range=bad"),
      request("/missing"),
      request("/", { method: "POST" }),
      request("/", { host: "evil.example.com" }),
      request("/"),
    ]) {
      await handler(req).text();
    }
    expect(lines).toEqual([]);
  });
});
