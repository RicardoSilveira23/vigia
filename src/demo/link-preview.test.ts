import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crawl } from "./crawl";
import { NOT_FOUND_KEY } from "./key";
import { CARD_FILE, CARD_PATH, demoOrigin, withLinkPreview } from "./link-preview";
import type { Manifest } from "./manifest";
import { runSnapshot } from "./snapshot";
import worker from "./worker";

const ORIGIN = "https://demo.example.com";
const PAGE = '<html lang="en"><head><title>t</title></head><body><p>b</p></body></html>';
const CARD = new Uint8Array([137, 80, 78, 71]);

const dirs: string[] = [];
function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "vigia-card-test-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const origin = async (request: Request) => {
  const { pathname } = new URL(request.url);
  const found = pathname === "/";
  return new Response(PAGE, {
    status: found ? 200 : 404,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
};

describe("the demo's link preview", () => {
  test("R228: the tags go at the end of the head, with absolute addresses, escaped", () => {
    const made = withLinkPreview(PAGE, ORIGIN, "/?a=1&b=$&");
    expect(made).toContain(`<meta property="og:url" content="${ORIGIN}/?a=1&amp;b=$&amp;">`);
    expect(made).toContain(`<meta property="og:image" content="${ORIGIN}${CARD_PATH}">`);
    expect(made).toContain('<meta name="twitter:card" content="summary_large_image">');
    expect(made).toContain('<meta property="og:title" content="Vigia demo">');
    expect(made).toContain('<meta property="og:description" content="');
    expect(made.slice(made.indexOf("</head>"))).toBe(PAGE.slice(PAGE.indexOf("</head>")));
  });

  test("R228: every variant of a view answered 200 gets the tags, the not-found page none", async () => {
    const { manifest, files } = await crawl(origin, undefined, { origin: ORIGIN, card: CARD });
    const text = (name: string | undefined) => new TextDecoder().decode(files.get(name ?? ""));
    const home = manifest.entries["/"]?.files;
    for (const name of [home?.none, home?.light, home?.dark]) {
      expect(text(name)).toContain(`<meta property="og:url" content="${ORIGIN}/">`);
    }
    expect(text(manifest.entries[NOT_FOUND_KEY]?.files.none)).toBe(PAGE);
  });

  test("R228: without a preview the pages are kept as served and no picture is stored", async () => {
    const { manifest, files } = await crawl(origin);
    expect(new TextDecoder().decode(files.get(manifest.entries["/"]?.files.none ?? ""))).toBe(PAGE);
    expect(manifest.entries[CARD_PATH]).toBeUndefined();
  });

  test("R229: the edge function serves the picture as a PNG at the address the tags name", async () => {
    const { manifest, files } = await crawl(origin, undefined, { origin: ORIGIN, card: CARD });
    const env = {
      ASSETS: {
        fetch: async (request: Request) => {
          const name = new URL(request.url).pathname.slice(1);
          const body = name === "manifest.json" ? JSON.stringify(manifest) : files.get(name);
          return new Response(body, { status: body === undefined ? 404 : 200 });
        },
      },
    };
    const response = await worker.fetch(new Request(`${ORIGIN}${CARD_PATH}`), env);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(CARD);
  });

  test("R229: the committed picture is a PNG of 1200 by 630", () => {
    const bytes = readFileSync(CARD_FILE);
    expect(bytes.subarray(1, 4).toString("latin1")).toBe("PNG");
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1200, 630]);
  });

  test("R230: only a bare host name makes an origin", () => {
    expect(demoOrigin("demo.example.com")).toBe(ORIGIN);
    for (const bad of [
      "https://demo.example.com",
      "demo.example.com/x",
      "a b.com",
      "x",
      'a".com',
    ]) {
      expect(demoOrigin(bad)).toBeNull();
    }
  });

  test("R230: a host that is not bare stops the run without naming it or leaving a manifest", async () => {
    const out = temp();
    const failed = runSnapshot(out, { root: temp(), host: "demo.example.com/x" });
    await expect(failed).rejects.toThrow(/^VIGIA_DEMO_HOST is not a bare host name$/);
    expect(existsSync(join(out, "manifest.json"))).toBe(false);
  });

  test("R228: a snapshot with a host tags the preview's overview and stores the picture", async () => {
    const out = temp();
    await runSnapshot(out, { root: temp(), host: "demo.example.com" });
    const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8")) as Manifest;
    const home = readFileSync(join(out, manifest.entries["/"]?.files.none ?? ""), "utf8");
    expect(home).toContain(`<meta property="og:image" content="${ORIGIN}${CARD_PATH}">`);
    expect(manifest.entries[CARD_PATH]?.headers["Content-Type"]).toBe("image/png");
  }, 120_000);
});
