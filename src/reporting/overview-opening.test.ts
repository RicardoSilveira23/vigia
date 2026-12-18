import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { PREVIEW_SITES, PREVIEW_WATCHED, seedPreview } from "../preview-seed";
import { type Fixture, fixture, request } from "./test-support";

let fx: Fixture;
// One seed of 61 days for the whole file: the 30-day range and the one before it in full.
beforeAll(() => {
  fx = fixture();
  seedPreview(fx.store, fx.clock.now(), 1, 61);
});
afterAll(() => fx.close());

async function overview(path = "/"): Promise<string> {
  const handler = fx.handler({ sites: PREVIEW_SITES, watchedPaths: PREVIEW_WATCHED });
  const response = handler(request(path));
  expect(response.status).toBe(200);
  return response.text();
}

const words = (markup: string) =>
  markup
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** The Measures block of a site's Traffic file: the visits figure and the one it is compared with. */
async function visitsLine(site: string, range: string): Promise<{ now: number; before: string }> {
  const handler = fx.handler({ sites: PREVIEW_SITES, watchedPaths: PREVIEW_WATCHED });
  const text = await handler(request(`/site/${site}?range=${range}&format=csv`)).text();
  const line = text.split("\r\n").find((l) => l.startsWith("Visits,visits,")) ?? "";
  const [, , now, before] = line.split(",");
  return { now: Number(now), before: before ?? "" };
}

describe("the opening of the overview", () => {
  test("R264, R265: the sentence's figure and the total's preceding figure equal the Traffic files of the sites that have a change", async () => {
    const body = await overview("/?range=30d");
    // The totals add up the sites whose own change is a figure: those with earlier data.
    let now = 0;
    let before = 0;
    for (const site of PREVIEW_SITES) {
      const line = await visitsLine(site, "30d");
      if (line.before === "") continue;
      now += line.now;
      before += Number(line.before);
    }
    expect(now).toBeGreaterThan(0);
    const sentence = words(/<p class="sentence">[\s\S]*?<\/p>/.exec(body)?.[0] ?? "");
    expect(sentence).toContain(`${now.toLocaleString("en-US")} visits,`);
    const percent = Math.round(((now - before) / before) * 100);
    expect(sentence).toContain(`${percent}% more than the 30 days before.`);
    expect(words(/<ul class="totals"[\s\S]*?<\/ul>/.exec(body)?.[0] ?? "")).toContain(
      `vs ${before.toLocaleString("en-US")}`,
    );
  });

  test("R264: the seeded preview names tool.example.com for its loading speed, as a link to its Health", async () => {
    const body = await overview("/?range=30d");
    const sentence = /<p class="sentence">[\s\S]*?<\/p>/.exec(body)?.[0] ?? "";
    expect(sentence).toContain(
      '<span class="look-line"><a class="look-link" href="/site/tool.example.com?tab=health#check-speed">tool.example.com</a> and 2 more need a look: pages are slow to load, ',
    );
    expect(body).not.toContain('class="banner');
  });

  test("R264: a range with no preceding range says so and R265 shows no earlier figure", async () => {
    const body = await overview("/?range=all");
    expect(words(/<p class="sentence">[\s\S]*?<\/p>/.exec(body)?.[0] ?? "")).toContain(
      "visits, with no earlier figures to compare.",
    );
    expect(body).not.toContain('class="t-prev">vs');
  });

  test("R266: Today so far gives today's visits, the usual figure by the same hour and the change", async () => {
    const body = await overview();
    const card = words(/<div id="today"[\s\S]*?<\/div>/.exec(body)?.[0] ?? "");
    expect(card).toMatch(/^Today so far [\d,]+ visits \S+ [+-]?\d+% usually [\d,]+ by 12:00 UTC$/);
  });

  test("R266: with fewer than 7 earlier days it shows today's figure alone", async () => {
    const short = fixture();
    seedPreview(short.store, short.clock.now(), 1, 4);
    const handler = short.handler({ sites: PREVIEW_SITES, watchedPaths: PREVIEW_WATCHED });
    const body = await handler(request("/")).text();
    short.close();
    const card = words(/<div id="today"[\s\S]*?<\/div>/.exec(body)?.[0] ?? "");
    expect(card).toMatch(/^Today so far [\d,]+ visits$/);
  });

  test("R266: before an hour of today has ended the overview has no Today so far card", async () => {
    const early = fixture();
    seedPreview(early.store, early.clock.now(), 1, 61);
    // From 12:00 to 00:20 the next day: no hour of that day has ended.
    await early.clock.sleep(12 * 3_600_000 + 20 * 60_000);
    const handler = early.handler({ sites: PREVIEW_SITES, watchedPaths: PREVIEW_WATCHED });
    const body = await handler(request("/")).text();
    early.close();
    expect(body).toContain('<section id="sites"');
    expect(body).not.toContain('id="today"');
    expect(body).not.toContain("Today so far");
  });
});
