import { describe, expect, test } from "bun:test";
import { classifyReferrer, referrerHost, registrableDomain } from "./referrer";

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
