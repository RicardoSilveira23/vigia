import { describe, expect, test } from "bun:test";
import {
  capBreakdown,
  type Entry,
  MAX_VALUE_CHARS,
  NONE,
  normalizePath,
  planDays,
  referrerHost,
  truncate,
} from "./daily-rules";
import { dayKey } from "./store";
import { DAY_MS } from "./window";

const NOW = new Date("2024-01-15T12:00:00Z");
const OLDEST = new Date("2023-12-15T13:00:00Z");
const SITES = ["example.com", "blog.example.com"];
const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const days = (chunks: readonly { start: Date }[]) =>
  chunks.map((c) => c.start.toISOString().slice(0, 10));

/** A marker for every site on every day from `from` up to, not including, `to`. */
function marked(from: string, to: string): Set<string> {
  const out = new Set<string>();
  for (let d = day(from); d < day(to); d += DAY_MS) {
    for (const site of SITES) out.add(dayKey(site, new Date(d).toISOString().slice(0, 10)));
  }
  return out;
}

describe("planDays", () => {
  test("R11: with nothing stored every reachable day to today is planned, from the first whole day", () => {
    const plan = planDays({ now: NOW, oldest: OLDEST, sites: SITES, existing: new Set() });
    const planned = days(plan.chunks);
    expect(planned).toHaveLength(31);
    expect(planned[0]).toBe("2023-12-16");
    expect(planned.at(-1)).toBe("2024-01-15");
  });

  test("R11: today's window ends at the last completed hour, an earlier day's at its end", () => {
    const plan = planDays({ now: NOW, oldest: OLDEST, sites: SITES, existing: new Set() });
    const last = plan.chunks.at(-1);
    expect(last?.end.toISOString()).toBe("2024-01-15T12:00:00.000Z");
    expect(plan.chunks.at(-2)?.end.toISOString()).toBe("2024-01-15T00:00:00.000Z");
  });

  test("R12: when every day is marked, yesterday and today are still planned and replaced", () => {
    const plan = planDays({
      now: NOW,
      oldest: OLDEST,
      sites: SITES,
      existing: marked("2023-12-15", "2024-01-16"),
    });
    expect(days(plan.chunks)).toEqual(["2024-01-14", "2024-01-15"]);
    expect(plan.replace?.start.toISOString()).toBe("2024-01-14T00:00:00.000Z");
    expect(plan.replace?.end.toISOString()).toBe("2024-01-16T00:00:00.000Z");
  });

  test("R11: a day missing a marker for one site is planned", () => {
    const existing = marked("2023-12-15", "2024-01-16");
    existing.delete(dayKey("blog.example.com", "2024-01-10"));
    const plan = planDays({ now: NOW, oldest: OLDEST, sites: SITES, existing });
    expect(days(plan.chunks)).toEqual(["2024-01-10", "2024-01-14", "2024-01-15"]);
  });

  test("R11: a day that begins before the oldest reachable hour is skipped", () => {
    const plan = planDays({ now: NOW, oldest: OLDEST, sites: SITES, existing: new Set() });
    expect(days(plan.chunks)).not.toContain("2023-12-15");
  });

  test("R11: a day with no completed hour is skipped and not replaced", () => {
    const now = new Date("2024-01-15T00:30:00Z");
    const plan = planDays({
      now,
      oldest: OLDEST,
      sites: SITES,
      existing: marked("2023-12-15", "2024-01-16"),
    });
    expect(days(plan.chunks)).toEqual(["2024-01-14"]);
    expect(plan.replace?.start.toISOString()).toBe("2024-01-14T00:00:00.000Z");
    expect(plan.replace?.end.toISOString()).toBe("2024-01-15T00:00:00.000Z");
  });

  test("R11: nothing is planned when no day has a completed hour", () => {
    const plan = planDays({
      now: new Date("2024-01-15T00:30:00Z"),
      oldest: new Date("2024-01-15T00:00:00Z"),
      sites: SITES,
      existing: new Set(),
    });
    expect(plan.chunks).toEqual([]);
    expect(plan.replace).toBeUndefined();
  });
});

describe("normalisation", () => {
  test("R19: values that differ only by an unpaired surrogate become one value", () => {
    expect(truncate("\ud800")).toBe("�");
    expect(truncate("a\ud801b")).toBe(truncate("a\ud800b"));
    expect(truncate(`${"x".repeat(600)}\ud800`)).toBe("x".repeat(512));
  });

  test("R18: a path is cut at the first query string or fragment", () => {
    expect(normalizePath("/search?q=secret")).toBe("/search");
    expect(normalizePath("/page#section")).toBe("/page");
    expect(normalizePath("/a#b?c")).toBe("/a");
    expect(normalizePath("/plain/")).toBe("/plain/");
    expect(normalizePath("?only=query")).toBe("");
  });

  test("R19: a string is cut to 512 characters", () => {
    expect(truncate("x".repeat(2000))).toHaveLength(MAX_VALUE_CHARS);
    expect(truncate("short")).toBe("short");
    expect(normalizePath(`/${"y".repeat(2000)}?q=1`)).toHaveLength(MAX_VALUE_CHARS);
  });

  test("R19: a surrogate pair is never split", () => {
    const cut = truncate(`${"a".repeat(511)}\u{1F600}\u{1F600}`);
    expect(Array.from(cut)).toHaveLength(MAX_VALUE_CHARS);
    expect(cut.endsWith("\u{1F600}")).toBe(true);
    expect(cut.codePointAt(cut.length - 1)).not.toBeUndefined();
    expect(cut.isWellFormed()).toBe(true);
  });
});

const entry = (value: string, requests: number, sampled = false): Entry => ({
  value,
  requests,
  sampled,
});

describe("capBreakdown", () => {
  test("R5: values are ranked by count, then by value, and cut to the limit", () => {
    const capped = capBreakdown([entry("b", 5), entry("a", 5), entry("c", 9), entry("d", 1)], 3);
    expect(capped.kept.map((e) => e.value)).toEqual(["c", "a", "b"]);
  });

  test("R5: the rest becomes one other count, so that the rows add up to the total", () => {
    const entries = [entry("a", 10), entry("b", 7), entry("c", 3)];
    const capped = capBreakdown(entries, 2, { requests: 25, sampled: false });
    expect(capped.other?.requests).toBe(8);
    expect(capped.total).toBe(25);
    const sum = capped.kept.reduce((n, e) => n + e.requests, 0) + (capped.other?.requests ?? 0);
    expect(sum).toBe(25);
  });

  test("R5: no other row when nothing is left, and never a negative one", () => {
    expect(capBreakdown([entry("a", 4)], 5, { requests: 4, sampled: false }).other).toBeUndefined();
    const over = capBreakdown([entry("a", 6)], 5, { requests: 4, sampled: false });
    expect(over.other).toBeUndefined();
    expect(over.total).toBe(6);
  });

  test("R5: without a total, the total is the sum of the kept values", () => {
    const capped = capBreakdown([entry("a", 4), entry("b", 3), entry("c", 1)], 2);
    expect(capped.total).toBe(7);
    expect(capped.other).toBeUndefined();
  });

  test("R18: values that became equal are merged, counts added", () => {
    const capped = capBreakdown([entry("/s", 3), entry("/s", 2), entry("/t", 4)], 10);
    expect(capped.kept).toEqual([entry("/s", 5), entry("/t", 4)]);
  });

  test("R20: sampled when the total or any kept value is, and a merge keeps the flag", () => {
    expect(capBreakdown([entry("a", 1)], 5, { requests: 1, sampled: false }).sampled).toBe(false);
    expect(capBreakdown([entry("a", 1, true)], 5, { requests: 1, sampled: false }).sampled).toBe(
      true,
    );
    expect(capBreakdown([entry("a", 1)], 5, { requests: 3, sampled: true }).other?.sampled).toBe(
      true,
    );
    expect(capBreakdown([entry("a", 1, true), entry("a", 1)], 5).kept[0]?.sampled).toBe(true);
  });
});

describe("referrerHost", () => {
  test("R18: a host stays a lowercase host and an empty value gets an explicit key", () => {
    expect(referrerHost("News.Example.com")).toBe("news.example.com");
    expect(referrerHost("")).toBe(NONE);
    expect(referrerHost("   ")).toBe(NONE);
  });

  test("R18: a URL is reduced to its host, without scheme, credentials, port, path, query or fragment", () => {
    expect(referrerHost("https://User:Pw@Ref.Example.com:8443/a/b?q=1#top")).toBe(
      "ref.example.com",
    );
    expect(referrerHost("ref.example.com/a?b=c")).toBe("ref.example.com");
    expect(referrerHost("ref.example.com?x=1")).toBe("ref.example.com");
    expect(referrerHost("ref.example.com#frag")).toBe("ref.example.com");
    expect(referrerHost("user@ref.example.com")).toBe("ref.example.com");
  });

  test("R18: a value with no host in it is dropped", () => {
    expect(referrerHost("https://")).toBeUndefined();
    expect(referrerHost("/just/a/path")).toBeUndefined();
    expect(referrerHost("two words")).toBeUndefined();
    for (const odd of [
      "<script>alert(1)<",
      "javascript:alert(1)",
      "example.com%2fa%3fq=1",
      "ref.example.com;jsessionid=abc123",
    ]) {
      expect(referrerHost(odd)).toBeUndefined();
    }
    expect(referrerHost("[::1]:8080")).toBe("[::1]");
  });

  test("R18: one trailing dot is stripped and a value without a letter or digit is no host", () => {
    expect(referrerHost("ref.example.com.")).toBe("ref.example.com");
    expect(referrerHost("https://Ref.Example.com.:8443/a")).toBe("ref.example.com");
    expect(referrerHost("ref.example.com..")).toBe("ref.example.com.");
    for (const odd of ["...", "-", ".", "-.-", "https://.../x"]) {
      expect(referrerHost(odd)).toBeUndefined();
    }
  });

  test("R19: a host is cut to 512 code points", () => {
    const host = referrerHost("h".repeat(600));
    expect(Array.from(host ?? "").length).toBe(MAX_VALUE_CHARS);
  });
});
