import { describe, expect, test } from "bun:test";
import {
  androidPackage,
  classifyReferrer,
  MAX_REFERRER,
  pairReferrer,
  referrerHost,
  registrableDomain,
} from "./referrer";

const SITE = "example.com";
const SITES = ["example.com", "blog.example.com", "example.org", "other.example.co.uk"];
const name = (raw: string | undefined) => classifyReferrer(raw, SITE, SITES);

describe("R17: referrer names", () => {
  test.each([
    ["https://www.google.com/", "Google"],
    ["https://www.google.co.uk/search?q=x", "Google"],
    ["https://google.com.br/", "Google"],
    ["https://mail.google.com/mail/u/0/", "Gmail"],
    ["https://www.bing.com/", "Bing"],
    ["https://duckduckgo.com/", "DuckDuckGo"],
    ["https://yandex.ru/", "Yandex"],
    ["https://search.yahoo.com/", "Yahoo"],
    ["https://www.ecosia.org/", "Ecosia"],
    ["https://search.brave.com/", "Brave Search"],
    ["https://old.reddit.com/r/x", "Reddit"],
    ["https://news.ycombinator.com/", "Hacker News"],
    ["https://www.linkedin.com/feed", "LinkedIn"],
    ["https://l.facebook.com/l.php", "Facebook"],
    ["https://t.co/abc", "X"],
    ["https://twitter.com/", "X"],
    ["https://fosstodon.org/@a", "Mastodon"],
    ["https://github.com/a/b", "GitHub"],
    ["https://outlook.live.com/mail", "Outlook"],
    ["android-app://com.google.android.gm", "Gmail"],
    ["android-app://com.google.android.googlequicksearchbox/https/www.google.com", "Google"],
    ["android-app://com.reddit.frontpage", "Reddit"],
    ["android-app://org.example.Unknown", "org.example.unknown"],
  ])("R17: %p is %p", (raw, expected) => {
    expect(name(raw)).toBe(expected);
  });

  test("R17: any other host is kept lower case without www.", () => {
    expect(name("https://WWW.Some-Blog.Example.NET/post")).toBe("some-blog.example.net");
    expect(name("http://news.example.net:8080/")).toBe("news.example.net");
  });

  test("R17: a look-alike host is not grouped", () => {
    expect(name("https://notgoogle.com/")).toBe("notgoogle.com");
    expect(name("https://google.com.evil.example/")).toBe("google.com.evil.example");
  });

  test.each([
    ["the site's own host", "https://www.example.com/page"],
    ["a listed site on the same domain", "https://blog.example.com/"],
    ["empty", ""],
    ["not an address", "not a url"],
    ["a non-web scheme", "ftp://files.example.net/"],
    ["javascript", "javascript:alert(1)"],
  ])("R17: %s counts as none", (_what, raw) => {
    expect(name(raw)).toBeNull();
  });

  test("R17: a listed site on another registrable domain is kept as a host", () => {
    expect(name("https://example.org/")).toBe("example.org");
    expect(name("https://other.example.co.uk/")).toBe("other.example.co.uk");
  });

  test("R17: an unlisted host on the same domain is kept as a host", () => {
    expect(name("https://shop.example.com/")).toBe("shop.example.com");
  });

  test("R17: registrable domains and hosts", () => {
    expect(registrableDomain("a.b.example.co.uk")).toBe("example.co.uk");
    expect(registrableDomain("www.example.com")).toBe("example.com");
    expect(referrerHost("https://EXAMPLE.com./x")).toBe("example.com");
    expect(referrerHost(undefined)).toBeNull();
  });
});

describe("R17: referrer edges", () => {
  test.each(["com", "org", "net", "gov", "edu", "ac", "or", "ne", "go", "co"])(
    "R17: under a two-letter country, %p takes three labels",
    (second) => {
      expect(registrableDomain(`a.example.${second}.br`)).toBe(`example.${second}.br`);
    },
  );

  test("R17: two labels or fewer are the domain as they are", () => {
    expect(registrableDomain("co.uk")).toBe("co.uk");
    expect(registrableDomain("localhost")).toBe("localhost");
    expect(registrableDomain("example.com")).toBe("example.com");
  });

  test("R17: a second-level label only counts under a two-letter last label", () => {
    expect(registrableDomain("a.b.com.net")).toBe("com.net");
    expect(registrableDomain("a.example.xy.uk")).toBe("xy.uk");
  });

  test("R17: trailing dots and a leading www. are dropped, nothing else", () => {
    expect(registrableDomain("www.example.com..")).toBe("example.com");
    expect(referrerHost("https://new-www.example.net/")).toBe("new-www.example.net");
    expect(referrerHost("https://www.www.example.net/")).toBe("www.example.net");
  });

  test("R17: surrounding white space is ignored", () => {
    expect(referrerHost("\u00a0https://example.net/\u2028")).toBe("example.net");
    expect(name("\u00a0android-app://com.example.app\u00a0")).toBe("com.example.app");
  });

  test("R17: an address longer than 2,048 characters counts as none", () => {
    const at = (length: number) => `https://example.net/${"a".repeat(length - 20)}`;
    expect(at(2048)).toHaveLength(2048);
    expect(referrerHost(at(2048))).toBe("example.net");
    expect(referrerHost(at(2049))).toBeNull();
  });

  test("R17: a host of dots only counts as none", () => {
    expect(referrerHost("http://./")).toBeNull();
    expect(name("http://../")).toBeNull();
  });

  test("R17: an android-app address only counts at the start", () => {
    expect(androidPackage("https://example.net/?u=android-app://com.example.app")).toBeNull();
    expect(name("https://example.net/?u=android-app://com.example.app")).toBe("example.net");
    expect(androidPackage("android-app://com.example.app/path")).toBe("com.example.app");
  });

  test.each([undefined, null])("R17: %p counts as none", (raw) => {
    expect(androidPackage(raw)).toBeNull();
    expect(referrerHost(raw)).toBeNull();
    expect(classifyReferrer(raw, SITE, SITES)).toBeNull();
  });

  test("R17: the site's own host counts as none even when no site is listed", () => {
    expect(classifyReferrer("https://www.example.com/", "example.com", [])).toBeNull();
    expect(classifyReferrer("https://blog.example.com/", "example.com", [])).toBe(
      "blog.example.com",
    );
  });

  test("R17: a host longer than 255 is cut to 255", () => {
    const host = Array.from({ length: 5 }, (_, i) => String.fromCharCode(97 + i).repeat(60)).join(
      ".",
    );
    expect(name(`https://${host}.net/`)).toBe(`${host}.net`.slice(0, MAX_REFERRER));
    expect(name(`https://${host}.net/`)).toHaveLength(MAX_REFERRER);
  });
});

describe("R411: referrer names beside a page", () => {
  const beside = (raw: string | undefined, siteHost = SITE, hosts: readonly string[] = SITES) =>
    pairReferrer(raw, siteHost, hosts);

  test("R411: the site's own host is This site, with or without www. on either side", () => {
    expect(beside("https://example.com/a")).toBe("This site");
    expect(beside("https://www.example.com/a")).toBe("This site");
    expect(beside("https://example.com/a", "www.example.com", ["www.example.com"])).toBe(
      "This site",
    );
    expect(beside("https://example.com/a", SITE, [])).toBe("This site");
  });

  test("R411: another listed site is named by its host as listed, on the same domain or not", () => {
    expect(beside("https://blog.example.com/a")).toBe("blog.example.com");
    expect(beside("https://www.example.org/")).toBe("example.org");
    expect(beside("https://example.org/", SITE, [SITE, "www.example.org"])).toBe("www.example.org");
  });

  test("R411: a listed site on a grouped host keeps its host; only the exact host counts", () => {
    expect(beside("https://news.google.com/", SITE, [SITE, "news.google.com"])).toBe(
      "news.google.com",
    );
    expect(beside("https://deep.blog.example.com/")).toBe("deep.blog.example.com");
  });

  test("R411: anything else is named as on the site's own list", () => {
    for (const raw of [
      undefined,
      "",
      "not an address",
      "https://www.google.com/",
      "https://news.example.net/a",
      "android-app://com.google.android.gm/",
    ]) {
      expect(beside(raw)).toBe(name(raw) as string);
    }
  });
});
