// The real script on generated pages, with stand-ins for the few browser objects it reads. What it
// sends must pass `parseHitBody`, unchanged since 2.2.1, and be counted by the ingest rules under
// the page's own path and campaign.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseBody } from "../ingest/body";
import { classifyCampaign, classifyHit, cleanPath } from "../ingest/rules";
import { prng, randomText } from "../ingest/rules/test-gen";
import { MAX_BODY_BYTES, parseHitBody } from "./body";

const HOST = "site.example";
const NAMES = [
  "location",
  "navigator",
  "document",
  "Document",
  "top",
  "self",
  "screen",
  "History",
  "history",
  "addEventListener",
  "fetch",
];
const script = new Function(...NAMES, readFileSync(join(import.meta.dir, "count.js"), "utf8"));

type Visit = { url: string; canonical?: string; title?: string; referrer?: string };

/** The body the script sends for a visit. */
function sent({ url, canonical, title = "", referrer = "" }: Visit): string {
  const bodies: string[] = [];
  class Document {
    visibilityState = "visible";
  }
  Object.assign(Document.prototype, {
    currentScript: { src: "https://count.example.com/count.js" },
    querySelector: () => (canonical === undefined ? null : { href: new URL(canonical).href }),
    addEventListener: () => {},
    visibilityState: "visible",
    title,
    referrer,
  });
  const send = async (_url: string, { body }: { body: string }) => void bodies.push(body);
  const page = {};
  class History {
    pushState() {}
    replaceState() {}
  }
  const screen = { width: 99_999 };
  const at = new URL(url);
  script(
    at,
    {},
    new Document(),
    Document,
    page,
    page,
    screen,
    History,
    new History(),
    () => {},
    send,
  );
  expect(bodies).toHaveLength(1);
  return bodies[0] ?? "";
}

/** The hit as the ingest rules count it. */
function counted(body: string) {
  const parsed = parseBody(body);
  if (parsed === null) throw new Error("the body was refused");
  expect(parsed.host).toBe(HOST);
  const result = classifyHit({
    userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0",
    purposes: [],
    address: parsed.address,
    title: parsed.title,
    referrer: parsed.referrer,
    width: parsed.width,
    country: null,
    siteHost: HOST,
    siteHosts: [HOST],
  });
  if (!result.ok) throw new Error(`dropped: ${result.reason}`);
  return result.hit;
}

const LOCATION = `https://${HOST}/long/address`;
const CANONICAL = `https://${HOST}/nice`;

describe("what the beacon sends", () => {
  test.each([
    ["?utm_campaign=Spring&page=2", "?utm_campaign=spring"],
    ["?ref=r&campaign=c", "?campaign=c"],
    ["?utm_campaign=%20&campaign=%00&utm_source=s", "?utm_source=s"],
    ["?source=s&src=a%26b%3Dc", "?src=a%26b%3Dc"],
    ["?page=2&token=abc", ""],
    ["", ""],
  ])("R401: of %p only %p is sent, with and without a canonical link", (search, kept) => {
    const url = LOCATION + search;
    expect(parseHitBody(sent({ url }))?.page).toBe(LOCATION + kept);
    const canonical = `${CANONICAL}?utm_campaign=other#top`;
    expect(parseHitBody(sent({ url, canonical }))?.page).toBe(CANONICAL + kept);
  });

  test("R401: the campaign is cut to 64 characters without splitting one", () => {
    const page = (name: string) =>
      new URL(
        parseHitBody(sent({ url: `${LOCATION}?ref=${encodeURIComponent(name)}` }))?.page ?? "",
      ).searchParams.get("ref");
    expect(page("b".repeat(70))).toBe("b".repeat(64));
    expect(page(`${"b".repeat(63)}\u{1F600}b`)).toBe("b".repeat(63));
    expect(page(`${"b".repeat(62)}\u{1F600}b`)).toBe(`${"b".repeat(62)}\u{1F600}`);
  });

  test("R401a: a 200-character title of 3 bytes each and a long campaign count under their page", () => {
    const name = "春".repeat(80);
    const hit = counted(
      sent({
        url: `${LOCATION}?utm_campaign=${encodeURIComponent(name)}`,
        canonical: CANONICAL,
        title: "文".repeat(200),
        referrer: "https://www.example.org/",
      }),
    );
    expect(hit.path).toBe("/nice");
    expect(hit.campaign).toBe("春".repeat(64));
    expect(hit.referrer).toBe("example.org");
    expect(hit.title).toMatch(/^文{30,}$/);
  });

  test("R401a: the longest address and campaign still fit, whatever the title and referrer", () => {
    const hit = parseHitBody(
      sent({
        url: `${LOCATION}?utm_campaign=${encodeURIComponent("春".repeat(80))}`,
        canonical: `https://${HOST}${"/".repeat(400)}`,
        title: "文".repeat(200),
        referrer: `https://www.example.org/${"/".repeat(400)}`,
      }),
    );
    const page = new URL(hit?.page ?? "");
    expect(page.origin + page.pathname).toBe(`https://${HOST}${"/".repeat(400)}`.slice(0, 300));
    expect(page.searchParams.get("utm_campaign")).toBe("春".repeat(64));
    expect(hit?.title).toBe("");
    expect(hit?.referrer).toStartWith("https://www.example.org/");
  });

  test("R401, R401a, R402: any page counts under its own path and campaign (property)", () => {
    const next = prng(401);
    const keys = ["utm_campaign", "campaign", "utm_source", "ref", "src", "source", "page"];
    const letters = "aZ09 /&=%+#?~('\n\u0001éİΣ文\u{1F600}";
    const pick = <T>(from: readonly T[]) => from[Math.floor(next() * from.length)] as T;
    // Now a text of any mix, now one character over and over, which reaches the limits.
    const text = (max: number) =>
      next() < 0.5 ? randomText(next, letters, max) : randomText(next, pick([...letters]), max);
    let cut = 0;
    for (let i = 0; i < 3_000; i += 1) {
      const address = () =>
        `https://${HOST}/${text(120).replace(/[?#%\\]/g, (c) => (next() < 0.5 ? "" : encodeURIComponent(c)))}`;
      const query = Array.from(
        { length: Math.floor(next() * 4) },
        () => `${pick(keys)}=${encodeURIComponent(text(100))}`,
      ).join("&");
      const url = `${address()}?${query}`;
      const canonical = next() < 0.5 ? `${address()}?ref=no` : undefined;
      const title = text(250).trim();
      const referrer = next() < 0.5 ? "" : new URL(`https://www.example.org/${text(400)}`).href;
      const body = sent({
        url,
        title,
        referrer,
        ...(canonical === undefined ? {} : { canonical }),
      });

      expect(body.length).toBeLessThanOrEqual(MAX_BODY_BYTES);
      const parsed = parseHitBody(body);
      if (parsed === null) throw new Error(`refused: ${body}`);
      const page = new URL(parsed.page);
      expect([...page.searchParams].length).toBeLessThanOrEqual(1);
      const hit = counted(body);
      expect(hit.campaign).toBe(classifyCampaign(new URL(url).search));
      const own = new URL(canonical ?? url);
      const clean = cleanPath(new URL((own.origin + own.pathname).slice(0, 300)).pathname);
      expect(hit.path).toBe(clean.ok ? clean.path : "");
      expect(hit.referrer).toBe(referrer === "" ? null : "example.org");

      // Cut from the end, never inside a character, the title first and no further than needed.
      expect(title.slice(0, 200)).toStartWith(parsed.title);
      expect(referrer.slice(0, 300)).toStartWith(parsed.referrer);
      expect(parsed.title).not.toMatch(/\p{Cs}$/u);
      const titleCut = parsed.title.length < Math.min(title.length, 200) - 1;
      const referrerCut = parsed.referrer.length < Math.min(referrer.length, 300);
      if (titleCut || referrerCut) {
        cut += 1;
        expect(body.length).toBeGreaterThan(MAX_BODY_BYTES - 12);
      }
      if (referrerCut) expect(parsed.title).toBe("");
    }
    expect(cut).toBeGreaterThan(20);
  });
});
