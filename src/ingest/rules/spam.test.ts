import { expect, test } from "bun:test";
import { isSpamReferrer } from "./referrer";

test.each([
  ["https://semalt.com/x", true],
  ["https://www.semalt.com/", true],
  ["http://sub.semalt.com/a?b=1", true],
  ["https://notsemalt.com/", false],
  ["https://example.com/semalt.com", false],
  ["", false],
  [undefined, false],
  ["not a url", false],
])("R14a: spam referrer %s is %p", (referrer, spam) => {
  expect(isSpamReferrer(referrer)).toBe(spam);
});
