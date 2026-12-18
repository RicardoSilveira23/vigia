import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { seedTraffic } from "./seed";
import { type Fixture, fixture, request, SITES } from "./test-support";

// The fake clock starts at 2024-01-15T12:00:00Z.
const NOW = new Date("2024-01-15T12:00:00Z");
const SITE = SITES[0];

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
  seedTraffic(fx.store, { sites: SITES, from: new Date("2023-06-01T00:00:00Z"), to: NOW });
});
afterEach(() => fx.close());

async function get(path: string) {
  const response = fx.handler()(request(path));
  return { response, body: await response.text() };
}

describe("the chart type and the grain are gone", () => {
  test("R343: /chart answers the Not found page like any unknown address, 404, V302, and sets no cookie", async () => {
    const unknown = await get("/no-such-address");
    expect(unknown.response.status).toBe(404);
    for (const path of ["/chart", "/chart?to=line&back=/", "/chart?to=bars"]) {
      const { response, body } = await get(path);
      expect(response.status).toBe(404);
      expect(response.headers.get("set-cookie")).toBeNull();
      expect(response.headers.get("location")).toBeNull();
      expect(body).toContain("Not found");
      expect(body).toContain("V302");
      expect(body).toBe(unknown.body);
    }
  });

  test("R343: a site page that names a grain is the page without it, at 7 and 30 days, once or repeated", async () => {
    for (const range of ["7d", "30d"]) {
      const plain = await get(`/site/${SITE}?range=${range}`);
      expect(plain.response.status).toBe(200);
      for (const grain of ["grain=hour", "grain=day", "grain=hour&grain=day", "grain=zzz"]) {
        const named = await get(`/site/${SITE}?range=${range}&${grain}`);
        expect(named.response.status).toBe(200);
        expect(named.body).toBe(plain.body);
      }
    }
  });

  test("R343: the other tabs and the overview ignore a grain too", async () => {
    for (const path of [
      `/site/${SITE}?tab=pages`,
      `/site/${SITE}?tab=health`,
      `/site/${SITE}?measure=views`,
      "/?range=7d",
    ]) {
      const joined = path.includes("?") ? "&" : "?";
      const plain = await get(path);
      expect(plain.response.status).toBe(200);
      expect((await get(`${path}${joined}grain=hour`)).body).toBe(plain.body);
    }
  });

  test("R343: no page holds a link to /chart or an address that carries a grain", async () => {
    const paths = [
      "/",
      "/?range=7d",
      "/status",
      `/site/${SITE}`,
      `/site/${SITE}?range=24h`,
      `/site/${SITE}?range=7d&measure=views`,
      `/site/${SITE}?range=30d&grain=hour`,
      `/site/${SITE}?tab=pages`,
      `/site/${SITE}?tab=health`,
    ];
    for (const path of paths) {
      const { response, body } = await get(path);
      expect(response.status).toBe(200);
      expect(body).not.toContain("/chart");
      expect(body).not.toContain("grain=");
      expect(body).not.toContain('name="grain"');
    }
  });

  test("R343: the range is drawn per hour at 24h and per day at 7 and 30 days, whatever the address says", async () => {
    const title = async (search: string) =>
      /<caption>(Visits per [a-z]+) for/.exec((await get(`/site/${SITE}?${search}`)).body)?.[1];
    expect(await title("range=24h")).toBe("Visits per hour");
    for (const grain of ["", "&grain=hour"]) {
      expect(await title(`range=7d${grain}`)).toBe("Visits per day");
      expect(await title(`range=30d${grain}`)).toBe("Visits per day");
    }
  });
});
