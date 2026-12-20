import { describe, expect, test } from "bun:test";
import { clientKey, LIMIT_CLIENTS, LIMIT_HITS, LIMIT_WINDOW_MS, RateLimiter } from "./limiter";

describe("rate limiter", () => {
  test("R15: the 61st hit within 60 s is refused, and allowed again once the first ages out", () => {
    const limiter = new RateLimiter();
    for (let i = 0; i < LIMIT_HITS; i++) expect(limiter.allow("192.0.2.1", 1000 + i)).toBe(true);
    expect(limiter.allow("192.0.2.1", 1000 + LIMIT_HITS)).toBe(false);
    expect(limiter.allow("192.0.2.1", 1000 + LIMIT_WINDOW_MS - 1)).toBe(false);
    expect(limiter.allow("192.0.2.1", 1000 + LIMIT_WINDOW_MS)).toBe(true);
    expect(limiter.allow("192.0.2.1", 1000 + LIMIT_WINDOW_MS)).toBe(false);
  });

  test("R15: refused hits do not extend the wait, and clients are counted apart", () => {
    const limiter = new RateLimiter(2, 100);
    expect(limiter.allow("192.0.2.1", 0)).toBe(true);
    expect(limiter.allow("192.0.2.1", 10)).toBe(true);
    for (let t = 20; t < 100; t += 10) expect(limiter.allow("192.0.2.1", t)).toBe(false);
    expect(limiter.allow("192.0.2.2", 50)).toBe(true);
    expect(limiter.allow("192.0.2.1", 100)).toBe(true);
  });

  test("R15: at most 10,000 clients are held; the idlest is forgotten", () => {
    const limiter = new RateLimiter(1, LIMIT_WINDOW_MS);
    for (let i = 0; i < LIMIT_CLIENTS + 5; i++) limiter.allow(`10.0.${i >> 8}.${i & 255}`, 0);
    expect(limiter.size).toBe(LIMIT_CLIENTS);
    // 10.0.0.0 was forgotten, so it is allowed again; the newest is still limited.
    expect(limiter.allow("10.0.0.0", 1)).toBe(true);
    const newest = LIMIT_CLIENTS + 4;
    expect(limiter.allow(`10.0.${newest >> 8}.${newest & 255}`, 1)).toBe(false);
  });

  test("R15: an IPv6 client is limited as its /64; a mapped IPv4 address as the IPv4 one", () => {
    expect(clientKey("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
    expect(clientKey("2001:DB8:1:2:ffff:ffff:ffff:ffff")).toBe("2001:db8:1:2::/64");
    expect(clientKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(clientKey("::1")).toBe("0:0:0:0::/64");
    expect(clientKey("::ffff:192.0.2.7")).toBe("192.0.2.7");
    expect(clientKey("::FFFF:c000:207")).toBe("192.0.2.7");
    expect(clientKey("0:0:0:0:0:ffff:192.0.2.8")).toBe("192.0.2.8");
    expect(clientKey("192.0.2.7")).toBe("192.0.2.7");
    const limiter = new RateLimiter(1, 1000);
    expect(limiter.allow("2001:db8:1:2::1", 0)).toBe(true);
    expect(limiter.allow("2001:db8:1:2::2", 1)).toBe(false);
    expect(limiter.allow("2001:db8:1:3::1", 1)).toBe(true);
  });
});
