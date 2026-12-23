import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore, type Store, withPairs } from "../store";
import { addSite, checkHost, MAX_SITES, removeSite } from "./sites";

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

  test("R49: an empty field asks for the hostname", () => {
    expect(error("")).toBe("Enter the site’s hostname, like blog.example.com.");
    expect(error("   ")).toBe("Enter the site’s hostname, like blog.example.com.");
  });

  test("R49: a scheme or a path is refused, naming the bare hostname", () => {
    const want = "Use the hostname only, without https:// or a path: blog.example.com";
    expect(error("https://blog.example.com")).toBe(want);
    expect(error("http://blog.example.com/posts?x=1")).toBe(want);
    expect(error("blog.example.com/posts")).toBe(want);
    expect(error("blog.example.com#top")).toBe(want);
    expect(error("blog.example.com?a")).toBe(want);
    expect(error("https://")).toBe("Use the hostname only, like blog.example.com.");
    expect(error("blog example.com")).toBe("Use the hostname only, like blog.example.com.");
  });

  test("R49: a port is refused, naming the bare hostname", () => {
    expect(error("blog.example.com:8080")).toBe(
      "Use the hostname without a port: blog.example.com",
    );
    expect(error("blog.example.com:")).toBe("Use the hostname without a port: blog.example.com");
  });

  test("R49: an address is refused", () => {
    const want = "Use a hostname, not an IP address, like blog.example.com.";
    expect(error("192.0.2.1")).toBe(want);
    expect(error("192.0.2.1:80")).toBe(want);
    expect(error("[2001:db8::1]")).toBe(want);
    expect(error("2001:db8::1")).toBe(want);
  });

  test("R49: anything else that is not a hostname is refused, never echoing the input", () => {
    for (const bad of [
      "localhost",
      "example",
      "-blog.example.com",
      "blog-.example.com",
      "blog..example.com",
      "blog.example.com.",
      "blog.example.123",
      "@example.com",
      "<script>.example.com",
      "bücher.example",
      `${"a".repeat(64)}.example.com`,
      `${"a.".repeat(127)}com`,
    ]) {
      const message = error(bad);
      expect(message).toBe(
        "That is not a hostname. Use letters, digits, dots and hyphens, like blog.example.com.",
      );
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
    expect(addSite(store, "https://shop.example.com", 2_000)).toEqual({
      ok: false,
      error: "Use the hostname only, without https:// or a path: shop.example.com",
    });
    expect(addSite(store, "BLOG.example.com", 2_000)).toEqual({
      ok: false,
      error: "blog.example.com is already added.",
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
