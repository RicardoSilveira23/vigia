// Plain functions: no I/O. Sorts a user-agent string into a client class (R36). The rules are one
// table, read top to bottom; the first match wins. Nothing here is stored, so editing the table
// reclassifies history at the next render. A declared crawler is a claim, not a verified fact.

import { plain } from "./terms";

export type ClientClass = "browser" | "crawler" | "script" | "empty-or-other";

export const CLIENT_CLASSES: readonly ClientClass[] = [
  "browser",
  "crawler",
  "script",
  "empty-or-other",
];

export const CLASS_LABELS: Readonly<Record<ClientClass, string>> = {
  browser: plain("clientBrowser"),
  crawler: plain("clientCrawler"),
  script: plain("clientScript"),
  "empty-or-other": plain("clientUnknown"),
};

export interface ClassRule {
  readonly class: ClientClass;
  readonly pattern: RegExp;
}

/**
 * The ordered rules. Headless and automation tools come before crawlers, and both before browsers,
 * because their strings carry browser tokens too. What no rule matches is "empty or other".
 */
export const CLASS_RULES: readonly ClassRule[] = [
  // Nothing useful: empty, whitespace or a bare dash.
  { class: "empty-or-other", pattern: /^[\s-]*$/ },
  // Headless browsers and automation drivers.
  {
    class: "script",
    pattern: /headless|phantomjs|puppeteer|playwright|selenium|webdriver|lighthouse|cypress/i,
  },
  // Command-line tools and HTTP libraries, by the start of their default string.
  {
    class: "script",
    pattern:
      /^(?:curl|wget|httpie|python-requests|python-urllib|python-httpx|aiohttp|go-http-client|okhttp|axios|node|node-fetch|undici|libwww-perl|lwp-trivial|java\/|apache-httpclient|postmanruntime|insomnia|scrapy|ruby|php|guzzle|reqwest|rust|dart|deno|bun)(?![a-z])/i,
  },
  // Libraries whose string does not start with their name: Guzzle ("GuzzleHttp/7 curl/8 PHP/8"),
  // aiohttp ("Python/3.11 aiohttp/3.9"), got ("got (https://...)") and Faraday ("Faraday v2").
  { class: "script", pattern: /^guzzlehttp\/|\baiohttp\/|^got \(|^faraday v\d/i },
  // Declared crawlers and link-preview or monitoring bots. A "bot" counts only as a crawler-shaped
  // token: a name followed by "/", a name inside "compatible;", or a "bot" page in a "+http" URL.
  // A device model such as "CUBOT NOTE 20 PRO" is none of these.
  {
    class: "crawler",
    pattern:
      /bot[a-z0-9_-]{0,40}\/|compatible;[^);]*bot|\+https?:\/\/[^\s)+]*\/bots?\b|crawl|spider|slurp|mediapartners|facebookexternalhit|facebot|embedly|quora link preview|pinterestbot|bingpreview|ia_archiver|uptimerobot|pingdom|feedfetcher|feedly|netcraft/i,
  },
  // Link previews and Google tools that also appear inside a browser-like string.
  {
    class: "crawler",
    pattern: /google-inspectiontool|google-read-aloud|^whatsapp\//i,
  },
  // Mobile app HTTP stacks, not browsers: Android's Dalvik, Apple's CFNetwork and "<App>/<version>
  // (iPhone|iPad|Android|Linux; Android ...)". A Mozilla or Opera string is a browser and is left to the rules below.
  {
    class: "script",
    pattern:
      /^dalvik\/|^cfnetwork\/|^(?!mozilla\/|opera\/)[^\s/()]+\/[\w.]+ \((?:iphone|ipad|android|linux; android)/i,
  },
  // The usual browser engines and their Mozilla-style strings.
  {
    class: "browser",
    pattern:
      /^Mozilla\/\d[\s\S]*(?:chrome|chromium|crios|safari|firefox|fxios|gecko|edg|opr|trident|msie|opera)/i,
  },
  { class: "browser", pattern: /^opera\/\d/i },
];

/** The class of one stored user-agent string. */
export function classifyUserAgent(userAgent: string): ClientClass {
  for (const rule of CLASS_RULES) {
    if (rule.pattern.test(userAgent)) return rule.class;
  }
  return "empty-or-other";
}
