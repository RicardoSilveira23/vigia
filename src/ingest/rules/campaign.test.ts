import { expect, test } from "bun:test";
import { classifyCampaign, MAX_CAMPAIGN } from "./campaign";
import { prng, randomText } from "./test-gen";

test.each([
  ["utm_campaign=Spring", "spring"],
  ["?utm_campaign=Spring", "spring"],
  ["campaign=a&utm_source=b", "a"],
  ["utm_campaign=x&campaign=y", "x"],
  ["utm_source=News", "news"],
  ["ref=r&src=s", "r"],
  ["src=s&source=t", "s"],
  ["source=T", "t"],
  ["utm_campaign=&utm_source=fallback", "fallback"],
  ["utm_campaign=%20%20&ref=r", "r"],
  ["utm_campaign=A%20B", "a b"],
  ["page=2&q=x", null],
  ["", null],
  [undefined, null],
])("R18: %p gives %p", (search, expected) => {
  expect(classifyCampaign(search)).toBe(expected);
});

test("R18: cut to 64 characters", () => {
  expect(classifyCampaign(`utm_campaign=${"A".repeat(100)}`)).toBe("a".repeat(MAX_CAMPAIGN));
});

test.each([
  ["utm_campaign=a%00%01b", "a b"],
  ["utm_campaign=a%0Ab", "a b"],
  ["utm_campaign=%00%1F", null],
  ["utm_campaign=%00&ref=r", "r"],
  ["utm_campaign=+&source=s", "s"],
  [null, null],
])("R18: control characters become one space; %p gives %p", (search, expected) => {
  expect(classifyCampaign(search)).toBe(expected);
});

test("R18: the cut counts from the first character that is not a space", () => {
  expect(classifyCampaign(`utm_campaign=%20%20${"b".repeat(70)}`)).toBe("b".repeat(MAX_CAMPAIGN));
});

test("R18: a cut that ends on a space leaves no space at the end", () => {
  const name = `${"a".repeat(MAX_CAMPAIGN - 1)}%20${"b".repeat(10)}`;
  expect(classifyCampaign(`utm_campaign=${name}`)).toBe("a".repeat(MAX_CAMPAIGN - 1));
});

test.each([
  ["U+10000 (lowest pair)", "\u{10000}"],
  ["U+1F600", "\u{1F600}"],
  ["U+10FC00 (highest lead)", "\u{10FC00}"],
])("R18: a cut never splits a surrogate pair: %s", (_what, char) => {
  const value = `${"a".repeat(MAX_CAMPAIGN - 1)}${char}${"a".repeat(10)}`;
  expect(classifyCampaign(`utm_campaign=${encodeURIComponent(value)}`)).toBe(
    "a".repeat(MAX_CAMPAIGN - 1),
  );
});

test("R18: a character above the surrogates is kept whole at the cut", () => {
  const value = `${"a".repeat(MAX_CAMPAIGN - 1)}\uff41${"a".repeat(10)}`;
  expect(classifyCampaign(`utm_campaign=${encodeURIComponent(value)}`)).toBe(
    `${"a".repeat(MAX_CAMPAIGN - 1)}\uff41`,
  );
});

test("R18: any query gives a name of at most 64 units, lower case, trimmed, no lone lead (property)", () => {
  const next = prng(18);
  for (let i = 0; i < 1000; i += 1) {
    const raw = randomText(next, "aZ %&=\n\u0001\u{1F600}é+", 120);
    const name = classifyCampaign(`utm_campaign=${encodeURIComponent(raw)}`);
    if (name === null) continue;
    expect(name.length).toBeLessThanOrEqual(MAX_CAMPAIGN);
    expect(name).toBe(name.trim().toLowerCase());
    expect(name).not.toMatch(/\p{Cc}/u);
    expect(name).not.toMatch(/[\ud800-\udbff]$/);
  }
});
