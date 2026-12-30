import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore, type Store, withPairs } from "../store";
import { addSite, checkHost, MAX_SITES, removeSite } from "./sites";

// Written apart, so that no sample reads as a person’s address.
const AT = "@";

const error = (input: string) => {
  const check = checkHost(input);
  return check.ok ? null : check.error;
};

describe("the hostname rule", () => {
  test("R49: a DNS hostname is accepted, trimmed and lower-cased", () => {
    expect(checkHost("  Blog.Example.COM ")).toEqual({ ok: true, host: "blog.example.com" });
    expect(checkHost("cork-oak.example")).toEqual({ ok: true, host: "cork-oak.example" });
    expect(checkHost("a.b.c.example.co.uk")).toEqual({ ok: true, host: "a.b.c.example.co.uk" });
    expect(checkHost("xn--bcher-kva.example")).toEqual({ ok: true, host: "xn--bcher-kva.example" });
    expect(checkHost("shop.xn--p1ai")).toEqual({ ok: true, host: "shop.xn--p1ai" });
  });

  test("R545: an empty field asks for the address", () => {
    expect(error("")).toBe("Type the address of the site first.");
    expect(error(" \t\n ")).toBe("Type the address of the site first.");
  });

  test("R545: scheme, path, query and fragment of a pasted address are taken off", () => {
    for (const pasted of [
      "https://blog.example.com",
      "http://blog.example.com/",
      "HTTPS://Blog.Example.COM/Posts?x=1#top",
      "  https://blog.example.com/a b/c  ",
      "//blog.example.com/posts",
      "ftp://blog.example.com/pub",
      "blog.example.com/posts",
      `blog.example.com?utm_source=a${AT}b.example:80`,
      "blog.example.com#top",
      "https://blog.example.com\\@evil.example.net",
      "https://blog.example.com/\u0000\u001b[31m\r\nevil.example.net",
      `https://blog.example.com/${"a".repeat(5_000)}`,
      "https://blog.example.com/<script>alert(1)</script>",
    ]) {
      expect(checkHost(pasted)).toEqual({ ok: true, host: "blog.example.com" });
    }
    expect(checkHost("https://xn--bcher-kva.example/s")).toEqual({
      ok: true,
      host: "xn--bcher-kva.example",
    });
    // Only the hostname is kept, whatever scheme stood before it.
    expect(checkHost("javascript://example.com/%0Aalert(1)")).toEqual({
      ok: true,
      host: "example.com",
    });
  });

  test("R545: what holds no hostname is not an address: R49 still takes no port, user or IP", () => {
    for (const bad of [
      "https://",
      "/posts",
      "blog example.com",
      "https://blog .example.com",
      "exam\nple.com",
      "\u0000example.com",
      "example\u200b.com",
      "javascript:alert(1)",
      "data:text/html,x",
      `mailto:someone${AT}example.com`,
      "https:/example.com",
      "blog.example.com:8080",
      "https://blog.example.com:443/",
      "blog.example.com:",
      `user${AT}example.com`,
      `https://user:secret${AT}example.com/`,
      "192.0.2.1",
      "http://192.0.2.1/admin",
      "[2001:db8::1]",
      "http://[2001:db8::1]:8080/",
      "2001:db8::1",
      "localhost",
      "http://localhost/",
      "-blog.example.com",
      "blog-.example.com",
      "blog..example.com",
      "blog.example.com.",
      "blog.example.123",
      "<script>.example.com",
      "bücher.example",
      "https://bücher.example/",
      "example%2ecom",
      `${"a".repeat(64)}.example.com`,
      `${"a.".repeat(127)}com`,
      "a".repeat(100_000),
    ]) {
      expect(error(bad)).toBe("That is not an address. Try blog.example.com.");
    }
  });
});

describe("adding a site", () => {
  let dir: string;
  let store: Store;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "vigia-sites-"));
    store = openStore(join(dir, "vigia.db"));
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test("R49: a good name is stored lower-cased with the time it was added", () => {
    const added = addSite(store, "Blog.Example.com", 1_000);
    expect(added.ok).toBe(true);
    expect(store.sites().map((s) => [s.host, s.addedAt])).toEqual([["blog.example.com", 1_000]]);
  });

  test("R49: a refused or listed name writes nothing and says why", () => {
    addSite(store, "blog.example.com", 1_000);
    expect(addSite(store, "shop.example.com:8080", 2_000)).toEqual({
      ok: false,
      error: "That is not an address. Try blog.example.com.",
    });
    expect(addSite(store, "https://BLOG.example.com/feed", 2_000)).toEqual({
      ok: false,
      error: "This site is already counted.",
    });
    expect(store.sites()).toHaveLength(1);
  });

  test("R49: at most 50 sites", () => {
    for (let i = 0; i < MAX_SITES; i++) {
      expect(addSite(store, `s${i}.example.com`, i).ok).toBe(true);
    }
    expect(addSite(store, "one-more.example.com", 99)).toEqual({
      ok: false,
      error: "Vigia counts at most 50 sites. Remove one to add another.",
    });
    expect(store.sites()).toHaveLength(MAX_SITES);
  });
});

describe("removing a site", () => {
  let dir: string;
  let store: Store;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "vigia-sites-"));
    store = openStore(join(dir, "vigia.db"));
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test("R50: the named site goes with its counts; the others stay", () => {
    const gone = store.addSite("gone.example.com", 1_000);
    store.addSite("kept.example.com", 1_000);
    const hit = withPairs({
      siteId: gone.id,
      at: 2_000,
      page: "/",
      referrer: "",
      campaign: "",
      browser: "Firefox",
      system: "Linux",
      size: "Laptop",
      country: "PT",
      siteVisit: true,
      pageVisit: true,
    });
    store.applyBatch({ hits: [hit] });
    expect(removeSite(store, "gone.example.com")).toBe(true);
    expect(store.sites().map((s) => s.host)).toEqual(["kept.example.com"]);
    expect(store.days({ siteId: gone.id, from: "1970-01-01", to: "1970-01-01" })).toEqual([]);
  });

  test("R50: a host that is not listed removes nothing", () => {
    store.addSite("kept.example.com", 1_000);
    expect(removeSite(store, "unknown.example.com")).toBe(false);
    expect(removeSite(store, "KEPT.example.com")).toBe(false);
    expect(store.sites()).toHaveLength(1);
  });
});
