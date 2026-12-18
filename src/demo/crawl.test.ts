import { describe, expect, test } from "bun:test";
import { fixture, request } from "../reporting/test-support";
import { crawl, extension, formTargets, type Limits, linksOf, withoutSteps } from "./crawl";
import { NOT_FOUND_KEY } from "./key";

const HTML = "text/html; charset=utf-8";
const SECURITY = {
  "Content-Security-Policy": "default-src 'self'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
};

function respond(status: number, type: string, body: string, extra: Record<string, string> = {}) {
  return new Response(body, { status, headers: { ...SECURITY, "Content-Type": type, ...extra } });
}

const SWITCHER = `<form method="get" action="/site/a.example.com">
<input type="hidden" name="range" value="7d"><select name="site">
<option value="a.example.com" selected>a</option><option value="b.example.com">b</option></select></form>`;

/** A small origin: pages by key, a theme class in the page when the cookie asks for it. */
function fake(
  pages: Record<string, () => Response>,
  seen: string[] = [],
): (request: Request) => Promise<Response> {
  return async (request) => {
    const url = new URL(request.url);
    seen.push(`${url.pathname}${url.search}`);
    const cookie = request.headers.get("cookie") ?? "";
    const made = pages[`${url.pathname}${url.search}`];
    if (made === undefined) return respond(404, HTML, `<p>Not found</p>${cookie}`);
    const response = made();
    if (!(response.headers.get("content-type") ?? "").startsWith("text/html")) return response;
    return new Response(`${await response.text()}<!--${cookie}-->`, response);
  };
}

const home = () =>
  respond(
    200,
    HTML,
    `<link href="/assets/a.css"><a href="/site/a.example.com?range=7d&amp;tab=pages">p</a>
<a href="/theme?to=dark&amp;back=/">t</a><a href="/?range=7d&amp;end=2026-01-01">earlier</a>
<a href="https://other.example.org/x">out</a><a href="#top">top</a><a href="/x#frag">x</a>`,
  );

const site = () => respond(200, HTML, SWITCHER);

const pages: Record<string, () => Response> = {
  "/": home,
  "/assets/a.css": () => respond(200, "text/css; charset=utf-8", "body{}"),
  "/site/a.example.com?range=7d&tab=pages": site,
  "/site/a.example.com?range=7d&site=a.example.com": () =>
    respond(302, "text/plain", "Found", { Location: "/site/a.example.com?range=7d" }),
  "/site/a.example.com?range=7d&site=b.example.com": () =>
    respond(302, "text/plain", "Found", { Location: "/site/b.example.com?range=7d" }),
  "/site/a.example.com?range=7d": site,
  "/site/b.example.com?range=7d": () => respond(200, HTML, "<p>b</p>"),
  "/x": () => respond(200, "text/csv; charset=utf-8", "a,b\n"),
};

describe("the snapshot crawl", () => {
  test("R183: every view reachable by links from the overview is stored", async () => {
    const { manifest } = await crawl(fake(pages));
    expect(Object.keys(manifest.entries).sort()).toEqual(
      [
        "/",
        "/assets/a.css",
        "/site/a.example.com?range=7d&tab=pages",
        "/site/a.example.com?range=7d&site=a.example.com",
        "/site/a.example.com?range=7d&site=b.example.com",
        "/site/a.example.com?range=7d",
        "/site/b.example.com?range=7d",
        "/x",
        NOT_FOUND_KEY,
      ].sort(),
    );
  });

  test("R186, R368: the status page is followed by its path alone and stored once per variant, whatever page it was opened from", async () => {
    const seen: string[] = [];
    const status = () => respond(200, HTML, "<p>status</p>");
    const footed = (from: string) => () =>
      respond(
        200,
        HTML,
        `<a href="/status?from=${encodeURIComponent(from)}">Collection status</a>`,
      );
    const origin = {
      "/": () =>
        respond(200, HTML, '<a href="/a">a</a><a href="/b?x=1">b</a><a href="/status">s</a>'),
      "/a": footed("/a"),
      "/b?x=1": footed("/b?x=1"),
      "/status": status,
    };
    const { manifest } = await crawl(fake(origin, seen));
    expect(seen.filter((s) => s.startsWith("/status"))).toEqual(["/status", "/status", "/status"]);
    expect(Object.keys(manifest.entries).filter((k) => k.startsWith("/status"))).toEqual([
      "/status",
    ]);
    expect(Object.keys(manifest.entries["/status"]?.files ?? {}).sort()).toEqual([
      "dark",
      "light",
      "none",
    ]);
  });

  test("R184: links with an end date, the theme link and other origins are not followed", async () => {
    const seen: string[] = [];
    await crawl(fake(pages, seen));
    expect(seen.some((s) => s.includes("end="))).toBe(false);
    expect(seen.some((s) => s.startsWith("/theme"))).toBe(false);
    expect(seen.some((s) => s.includes("other.example.org"))).toBe(false);
  });

  test("R184: a switcher option whose address has an end date or is the theme link is not followed", async () => {
    const seen: string[] = [];
    const forms = `<form method="get" action="/s"><input type="hidden" name="end" value="2026-01-01">
<select name="site"><option value="b">b</option></select></form>
<form method="get" action="/theme"><select name="to"><option value="dark">d</option></select></form>`;
    await crawl(fake({ "/": () => respond(200, HTML, forms) }, seen));
    expect(seen.some((s) => s.includes("end="))).toBe(false);
    expect(seen.some((s) => s.startsWith("/theme"))).toBe(false);
  });

  test("R184: the links of a page are read with their entities decoded and no fragment", () => {
    const from = new URL("http://snapshot.invalid/");
    expect(linksOf('<a href="/p?a=1&amp;b=2#f">', from).map((u) => u.pathname + u.search)).toEqual([
      "/p?a=1&b=2",
    ]);
    expect(linksOf('<a href="/theme?to=dark"><img src="/m.svg">', from)).toHaveLength(1);
  });

  test("R184: each option of the site switcher is submitted with the hidden fields", () => {
    const targets = formTargets(SWITCHER, new URL("http://snapshot.invalid/site/a.example.com"));
    expect(targets.map((u) => u.pathname + u.search)).toEqual([
      "/site/a.example.com?range=7d&site=a.example.com",
      "/site/a.example.com?range=7d&site=b.example.com",
    ]);
  });

  test("R184: a redirect from the switcher is stored and its target is followed", async () => {
    const { manifest } = await crawl(fake(pages));
    const entry = manifest.entries["/site/a.example.com?range=7d&site=b.example.com"];
    expect(entry?.status).toBe(302);
    expect(entry?.headers.Location).toBe("/site/b.example.com?range=7d");
    expect(manifest.entries["/site/b.example.com?range=7d"]?.status).toBe(200);
  });

  test("R185: an HTML view is stored three times, with no cookie, light and dark", async () => {
    const { manifest, files } = await crawl(fake(pages));
    const entry = manifest.entries["/"];
    const text = (name: string | undefined) => new TextDecoder().decode(files.get(name ?? ""));
    expect(text(entry?.files.none)).toEndWith("<!---->");
    expect(text(entry?.files.light)).toEndWith("<!--vigia-theme=light-->");
    expect(text(entry?.files.dark)).toEndWith("<!--vigia-theme=dark-->");
  });

  test("R312: a view with the chart type control is stored again for the line, light and dark, and /chart is not followed", async () => {
    const charted: Record<string, () => Response> = {
      ...pages,
      "/": () =>
        respond(
          200,
          HTML,
          '<a href="/site/a.example.com?range=7d&amp;tab=pages">p</a><a href="/chart?to=line&amp;back=/">l</a><div aria-label="Chart type"></div>',
        ),
    };
    const seen: string[] = [];
    const { manifest, files } = await crawl(fake(charted, seen));
    const text = (name: string | undefined) => new TextDecoder().decode(files.get(name ?? ""));
    const entry = manifest.entries["/"];
    expect(text(entry?.files.line)).toEndWith("<!--vigia-chart=line-->");
    expect(text(entry?.files.lightLine)).toEndWith("<!--vigia-theme=light; vigia-chart=line-->");
    expect(text(entry?.files.darkLine)).toEndWith("<!--vigia-theme=dark; vigia-chart=line-->");
    expect(text(entry?.files.none)).toEndWith("<!---->");
    // A view without the control keeps its three files.
    const plain = manifest.entries["/site/a.example.com?range=7d&tab=pages"];
    expect(plain?.files.line).toBeUndefined();
    expect(seen.some((s) => s.startsWith("/chart"))).toBe(false);
  });

  test("R185: a file that is not HTML is stored once", async () => {
    const { manifest } = await crawl(fake(pages));
    const entry = manifest.entries["/x"];
    expect(entry?.files.light).toBeUndefined();
    expect(entry?.files.dark).toBeUndefined();
    expect(entry?.files.none).toEndWith(".csv");
  });

  test("R185, R376: a font, a PNG and an SVG icon are stored once, under their own extensions, byte for byte", async () => {
    expect(extension("font/woff2")).toBe("woff2");
    expect(extension("image/png")).toBe("png");
    expect(extension("image/svg+xml; charset=utf-8")).toBe("svg");
    const bytes = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x00, 0xff]);
    const IMMUTABLE = "public, max-age=31536000, immutable";
    const binary = (type: string) => () =>
      new Response(bytes, {
        status: 200,
        headers: { ...SECURITY, "Content-Type": type, "Cache-Control": IMMUTABLE },
      });
    const { manifest, files } = await crawl(
      fake({
        "/": () =>
          respond(
            200,
            HTML,
            '<link rel="preload" href="/assets/f.woff2"><link href="/assets/i.png"><link href="/assets/i.svg">',
          ),
        "/assets/f.woff2": binary("font/woff2"),
        "/assets/i.png": binary("image/png"),
        "/assets/i.svg": () => respond(200, "image/svg+xml; charset=utf-8", "<svg/>"),
      }),
    );
    for (const [path, ext] of [
      ["/assets/f.woff2", "woff2"],
      ["/assets/i.png", "png"],
      ["/assets/i.svg", "svg"],
    ] as const) {
      const entry = manifest.entries[path];
      expect(entry?.files.none).toEndWith(`.${ext}`);
      expect(entry?.files.light).toBeUndefined();
    }
    // R376: the cache header of a font or an icon is recorded so the demo replays it; a page keeps none.
    expect(manifest.entries["/assets/f.woff2"]?.headers["Cache-Control"]).toBe(IMMUTABLE);
    expect(manifest.entries["/assets/i.svg"]?.headers).not.toHaveProperty("Cache-Control");
    expect(manifest.entries["/"]?.headers).not.toHaveProperty("Cache-Control");
    const font = manifest.entries["/assets/f.woff2"]?.files.none ?? "";
    expect([...(files.get(font) ?? [])]).toEqual([...bytes]);
  });

  test("R186: the same view reached by two orders of its parameters is stored once", async () => {
    const twice = {
      ...pages,
      "/": () => respond(200, HTML, '<a href="/x?b=1&amp;a=2"><a href="/x?a=2&amp;b=1">'),
      "/x?a=2&b=1": () => respond(200, "text/csv", "a\n"),
    };
    const { manifest } = await crawl(fake(twice));
    expect(Object.keys(manifest.entries).filter((k) => k.startsWith("/x"))).toEqual(["/x?a=2&b=1"]);
  });

  test("R187: the status and the named headers are recorded, and no others", async () => {
    const { manifest } = await crawl(fake(pages));
    expect(manifest.entries["/"]).toMatchObject({
      status: 200,
      headers: {
        "Content-Type": HTML,
        "Content-Security-Policy": "default-src 'self'",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      },
    });
    expect(manifest.entries["/"]?.headers).not.toHaveProperty("Cache-Control");
    expect(manifest.entries["/"]?.headers).not.toHaveProperty("Location");
  });

  test("R187: the not-found page is stored in three variants with status 404", async () => {
    const { manifest } = await crawl(fake(pages));
    const entry = manifest.entries[NOT_FOUND_KEY];
    expect(entry?.status).toBe(404);
    expect(entry?.files.light).toBeDefined();
    expect(entry?.files.dark).toBeDefined();
  });

  test("R188: a crawled view with another status than 200 or 302 stops the run naming its path", async () => {
    const broken = { ...pages, "/x": () => respond(500, HTML, "boom") };
    await expect(crawl(fake(broken))).rejects.toThrow("/x answered 500");
  });

  test("R188: a view that answers 404 stops the run", async () => {
    const missing = { ...pages };
    delete missing["/assets/a.css"];
    await expect(crawl(fake(missing))).rejects.toThrow("/assets/a.css answered 404");
  });

  test("R189: more files than the limit stops the run", async () => {
    const limits: Limits = { maxFiles: 5, maxFileBytes: 1_000_000 };
    await expect(crawl(fake(pages), limits)).rejects.toThrow("more files");
  });

  test("R189: the manifest counts as a file", async () => {
    // One file for the overview and three for the not-found page: four bodies and the manifest.
    const only = { "/": () => respond(200, "text/csv", "a") };
    const four = crawl(fake(only), { maxFiles: 4, maxFileBytes: 100 });
    await expect(four).rejects.toThrow("more files");
    await expect(crawl(fake(only), { maxFiles: 5, maxFileBytes: 100 })).resolves.toBeDefined();
  });

  test("R189: a file over the size limit stops the run", async () => {
    const limits: Limits = { maxFiles: 100, maxFileBytes: 5 };
    await expect(crawl(fake(pages), limits)).rejects.toThrow("larger than");
  });

  test("R183: bodies are kept byte for byte", async () => {
    const bytes = new Uint8Array([0xff, 0xfe, 0x00, 0x41]);
    const { manifest, files } = await crawl(async (request) =>
      new URL(request.url).pathname === "/"
        ? new Response(bytes, { headers: { "Content-Type": "application/octet-stream" } })
        : respond(404, HTML, "nf"),
    );
    expect(files.get(manifest.entries["/"]?.files.none ?? "")).toEqual(bytes);
  });

  test("R233: every stored variant of a page loses its earlier and later period links, and nothing else", async () => {
    const nav = `<nav aria-label="Range"><a class="step earlier" href="/?end=2026-01-01"><svg><path d="M1"/></svg><span>Earlier period</span></a>
<a href="/?range=7d">7d</a><a class="step later" aria-disabled="true"><svg><path d="M2"/></svg><span>Later period</span></a>
</nav>`;
    const { manifest, files } = await crawl(
      fake({ "/": () => respond(200, HTML, nav), "/?range=7d": () => respond(200, HTML, "") }),
    );
    const entry = manifest.entries["/"];
    for (const name of [entry?.files.none, entry?.files.light, entry?.files.dark]) {
      const text = new TextDecoder().decode(files.get(name ?? ""));
      expect(text).not.toContain("step");
      expect(text).toStartWith(`<nav aria-label="Range"><a href="/?range=7d">7d</a></nav>`);
    }
  });

  test("R233: the step links of a real overview page are removed and its presets kept", async () => {
    const fx = fixture();
    try {
      const page = await fx.handler()(request("/")).text();
      expect(page).toContain('<a class="step earlier ib"');
      expect(page).toContain('<a class="step later ib"');
      const stripped = withoutSteps(page);
      expect(stripped).not.toContain('class="step');
      expect(stripped).toContain('aria-label="Range"');
      expect(stripped).toContain('href="/?range=7d"');
    } finally {
      fx.close();
    }
  });
});
