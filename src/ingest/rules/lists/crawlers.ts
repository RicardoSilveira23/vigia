// R14: user agents that are not a person. Each entry is a lower-case substring of the lower-cased
// user agent. The words bot, crawler and spider are checked separately in `../bot.ts`, so names
// that contain them need no entry here.
//
// To update: add a line under the group it belongs to, lower case, long enough not to match a
// real browser (check it against the browser tests in `../ua.test.ts`). Keep the groups sorted by
// what they are, not alphabetically.

/** HTTP libraries and command-line clients. */
const LIBRARIES = [
  "curl/",
  "libcurl",
  "wget",
  "httpie",
  "python-requests",
  "python-urllib",
  "python-httpx",
  "aiohttp",
  "httpx/",
  "go-http-client",
  "okhttp",
  "java/",
  "apache-httpclient",
  "jakarta",
  "libwww-perl",
  "lwp::",
  "node-fetch",
  "axios/",
  "undici",
  "got (",
  "superagent",
  "reqwest",
  "ureq/",
  "hackney",
  "guzzlehttp",
  "restsharp",
  "winhttp",
  "http_request2",
  "dart:io",
  "deno/",
  "bun/",
  "scrapy",
  "mechanize",
  "colly",
  "postmanruntime",
  "insomnia/",
] as const;

/** Headless browsers and drivers. */
const HEADLESS = [
  "headlesschrome",
  "headless",
  "phantomjs",
  "puppeteer",
  "playwright",
  "selenium",
  "webdriver",
  "jsdom",
  "electron/",
] as const;

/** Link preview fetchers: a person shared the link, nobody opened the page. */
const PREVIEWS = [
  "facebookexternalhit",
  "facebot",
  "whatsapp/",
  "skypeuripreview",
  "embedly",
  "quora link preview",
  "vkshare",
  "slack-imgproxy",
  "bingpreview",
  "google-read-aloud",
  "google-pagerenderer",
  "mastodon/",
  "pleroma",
  "misskey",
  "w3c_validator",
  "mediapartners",
] as const;

/** Speed, uptime and monitoring checks. */
const MONITORS = [
  "lighthouse",
  "pagespeed",
  "gtmetrix",
  "pingdom",
  "statuscake",
  "site24x7",
  "newrelicpinger",
  "datadog",
  "zabbix",
  "nagios",
  "monitis",
  "uptime",
  "webpagetest",
] as const;

/** Crawlers that do not say bot, crawler or spider. */
const CRAWLERS = [
  "ahrefs",
  "semrush",
  "mj12",
  "dotbot",
  "petalbot",
  "feedfetcher",
  "feedly",
  "flipboard",
  "feedparser",
  "netcraft",
  "archive.org",
  "ia_archiver",
  "yandex",
  "baiduspider",
  "sogou",
  "seznam",
  "screaming frog",
  "zgrab",
  "masscan",
  "nmap",
  "nikto",
  "sqlmap",
] as const;

export const CRAWLER_AGENTS: readonly string[] = [
  ...LIBRARIES,
  ...HEADLESS,
  ...PREVIEWS,
  ...MONITORS,
  ...CRAWLERS,
];
