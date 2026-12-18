import { describe, expect, test } from "bun:test";
import { NOT_FOUND_KEY, requestKey } from "./key";

const key = (address: string) => requestKey(new URL(address, "http://example.com"));

describe("the key of a request", () => {
  test("R186: the same parameters in another order give one key", () => {
    expect(key("/site/example.com?tab=pages&range=7d")).toBe(
      key("/site/example.com?range=7d&tab=pages"),
    );
    expect(key("/site/example.com?tab=pages&range=7d")).toBe(
      "/site/example.com?range=7d&tab=pages",
    );
  });

  test("R186: a path without a query has no question mark", () => {
    expect(key("/")).toBe("/");
    expect(key("/status?")).toBe("/status");
  });

  test("R186: equal names keep their order and values are encoded again", () => {
    expect(key("/?b=2&a=y&a=x&c=a%20b")).toBe("/?a=y&a=x&b=2&c=a+b");
  });

  test("R186, R368: Collection status has one key, whatever page it was opened from", () => {
    expect(key("/status?from=%2Fsite%2Fexample.com%3Ftab%3Dpages")).toBe("/status");
    expect(key("/status?from=%2F&x=1")).toBe("/status");
    expect(key("/status")).toBe("/status");
    // Only that path: another keeps its query.
    expect(key("/statuses?from=%2F")).toBe("/statuses?from=%2F");
  });

  test("R186: the key of the not-found page cannot be the key of a path", () => {
    expect(NOT_FOUND_KEY.startsWith("/")).toBe(false);
  });
});
