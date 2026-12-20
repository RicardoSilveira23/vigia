import { expect, test } from "bun:test";
import { classifyCampaign, MAX_CAMPAIGN } from "./campaign";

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
