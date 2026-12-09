import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { SCRIPT } from "./assets";
import { type Fixture, fixture, request } from "./test-support";

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

async function get(path: string, cookie?: string) {
  const response = fx.handler()(request(path, cookie === undefined ? {} : { cookie }));
  return { response, body: await response.text() };
}

const PAGES = ["/", "/site/example.com", "/status", "/nothing-here"];
/** The pages whose header holds the theme button (R321: the site pages too). */
const HEADED = ["/", "/status", "/nothing-here", "/site/example.com", "/site/example.com?page=%2F"];
const PLAIN = '<html lang="en">';
const root = (body: string) => /<html[^>]*>/.exec(body)?.[0] ?? "";
const footer = (body: string) => /<footer>[\s\S]*?<\/footer>/.exec(body)?.[0] ?? "";
const header = (body: string) => /<header[^>]*>[\s\S]*?<\/header>/.exec(body)?.[0] ?? "";

describe("the theme button", () => {
  test("R177: with no pick no page carries a theme class and the style sheet follows the system", async () => {
    for (const path of PAGES) {
      const { response, body } = await get(path);
      expect(root(body)).toBe(PLAIN);
      expect(response.headers.get("set-cookie")).toBeNull();
    }
    // A bad value is no pick.
    expect(root((await get("/", "vigia-theme=blue")).body)).toBe(PLAIN);
  });

  test("R178: every page header holds one button that names the theme it switches to, with a moon or a sun", async () => {
    for (const path of HEADED) {
      const head = header((await get(path)).body);
      // The moon belongs to the link to dark and the sun to the link to light.
      const dark = /<a class="btn theme to-dark"[\s\S]*?<\/a>/.exec(head)?.[0] ?? "";
      const light = /<a class="btn theme to-light"[\s\S]*?<\/a>/.exec(head)?.[0] ?? "";
      expect(dark).toContain('aria-label="Switch to dark"');
      expect(dark).toContain("ti-moon");
      expect(dark).toContain('href="/theme?to=dark&amp;back=');
      expect(light).toContain('aria-label="Switch to light"');
      expect(light).toContain("ti-sun");
      expect(light).toContain('href="/theme?to=light&amp;back=');
    }
    // The link returns to the page it is on, range and tab kept.
    const site = header((await get("/site/example.com?range=7d&tab=pages")).body);
    expect(site).toContain(
      `back=${encodeURIComponent("/site/example.com?range=7d&tab=pages").replaceAll("&", "&amp;")}`,
    );
  });

  test("R321, R324: every site page, each tab and the one-page view, has one theme button in its header and no theme link in its footer", async () => {
    for (const path of [
      "/site/example.com",
      "/site/example.com?tab=pages",
      "/site/example.com?tab=health",
      "/site/example.com?page=%2F",
    ]) {
      const { body } = await get(path);
      expect(header(body).match(/<a class="btn theme /g)).toHaveLength(2);
      expect(header(body)).toContain('format=csv" download');
      expect(header(body).match(/data-share/g)).toHaveLength(1);
      expect(footer(body)).not.toContain("theme");
      expect(footer(body)).toContain("format=csv");
      expect(footer(body)).toContain("data-share");
      expect(footer(body)).toContain("Collection status");
    }
  });

  test("R228: both theme links carry rel=nofollow, so crawlers do not walk /theme", async () => {
    for (const path of HEADED) {
      const head = header((await get(path)).body);
      const links = head.match(/<a class="btn theme [^>]*>/g) ?? [];
      expect(links).toHaveLength(2);
      for (const link of links) expect(link).toContain('rel="nofollow"');
    }
  });

  test("R179: a pick is a class on the root written by the server, from the cookie alone", async () => {
    for (const path of PAGES) {
      for (const theme of ["light", "dark"]) {
        const { response, body } = await get(path, `other=1; vigia-theme=${theme}; a=b`);
        expect(root(body)).toBe(`<html lang="en" class="${theme}">`);
        expect(response.headers.get("set-cookie")).toBeNull();
      }
    }
    // The cookie is set by the theme link: a year, every path, no script access.
    const { response } = await get("/theme?to=dark&back=/status");
    expect(response.headers.get("set-cookie")).toBe(
      "vigia-theme=dark; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly",
    );
  });

  test("R180: the button is a link that sets the cookie and returns to the same address, with or without script", async () => {
    const { response, body } = await get("/theme?to=light&back=%2Fsite%2Fexample.com%3Frange%3D7d");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/site/example.com?range=7d");
    expect(response.headers.get("set-cookie")).toContain("vigia-theme=light;");
    expect(body).not.toContain("example.com");
    // The overview link keeps its range.
    expect(header((await get("/?range=7d")).body)).toContain("back=%2F%3Frange%3D7d");
    // Script does not take the click over: the link does the work, and script holds no theme code.
    expect(SCRIPT).not.toContain("theme");
    expect(SCRIPT).not.toContain("cookie");
  });

  test("R181: a cookie value other than light or dark is ignored, and the link sets nothing for one", async () => {
    for (const value of ["", "system", "Dark", '"dark"', "light,dark", "1", "<b>"]) {
      expect(root((await get("/", `vigia-theme=${value}`)).body)).toBe(PLAIN);
    }
    // The first cookie of the name decides; a name that only ends with it does not count.
    expect(root((await get("/", "vigia-theme=nope; vigia-theme=dark")).body)).toBe(PLAIN);
    expect(root((await get("/", "x-vigia-theme=dark")).body)).toBe(PLAIN);
    for (const to of ["", "system", "DARK", "dark,light"]) {
      const { response } = await get(`/theme?to=${encodeURIComponent(to)}&back=/status`);
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe("/status");
      expect(response.headers.get("set-cookie")).toBeNull();
    }
    expect((await get("/theme?back=/status")).response.headers.get("set-cookie")).toBeNull();
  });

  test("R182: a return address that is not a path on this origin returns to the overview", async () => {
    const bad = [
      "https://other.example",
      "https://other.example/x",
      "http://localhost/x",
      "//other.example",
      "//other.example/x",
      "/\\other.example",
      "\\\\other.example",
      "\\other.example",
      "/ok\\x",
      "other.example",
      "status",
      "",
      "/\u0000x",
      "/a\nb",
      "/a\rLocation: https://other.example",
      "/\tother.example",
      "/\u007f",
      "javascript:alert(1)",
      "/.//other.example",
      "/%2e//other.example",
      "/%2E//other.example/x",
      "/a/..//other.example",
      "/a/%2e%2e//other.example",
      "/".padEnd(3000, "a"),
    ];
    for (const back of bad) {
      const { response } = await get(`/theme?to=dark&back=${encodeURIComponent(back)}`);
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe("/");
    }
    expect((await get("/theme?to=dark")).response.headers.get("location")).toBe("/");
    // A path is kept, with its query; a non-ASCII path comes back encoded, so the header stays valid.
    for (const [back, expected] of [
      ["/", "/"],
      ["/status", "/status"],
      ["/site/example.com?range=30d&tab=health", "/site/example.com?range=30d&tab=health"],
      ["/café?x=é", "/caf%C3%A9?x=%C3%A9"],
    ] as const) {
      const { response } = await get(`/theme?to=dark&back=${encodeURIComponent(back)}`);
      expect(response.headers.get("location")).toBe(expected);
    }
  });
});
