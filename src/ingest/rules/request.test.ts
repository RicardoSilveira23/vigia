import { expect, test } from "bun:test";
import { parseClientAddress, parseCountry } from "./request";

test.each([
  ["PT", "PT"],
  ["pt", "PT"],
  [" us ", "US"],
  [undefined, "Unknown"],
  [null, "Unknown"],
  ["", "Unknown"],
  ["XX", "Unknown"],
  ["T1", "Unknown"],
  ["USA", "Unknown"],
  ["P", "Unknown"],
  ["1A", "Unknown"],
  ["<b", "Unknown"],
])("R20: country %p is %p", (value, expected) => {
  expect(parseCountry(value)).toBe(expected);
});

test.each([
  ["203.0.113.7", "10.0.0.1", "203.0.113.7"],
  ["198.51.100.9, 203.0.113.7", "10.0.0.1", "203.0.113.7"],
  ["spoofed, 198.51.100.9,203.0.113.7", "10.0.0.1", "203.0.113.7"],
  ["203.0.113.7, not-an-ip", "10.0.0.1", "10.0.0.1"],
  ["2001:db8::1", "10.0.0.1", "2001:db8::1"],
  ["[2001:db8::1]", "10.0.0.1", "2001:db8::1"],
  [undefined, "10.0.0.1", "10.0.0.1"],
  ["", "10.0.0.1", "10.0.0.1"],
  ["not-an-ip", "10.0.0.1", "10.0.0.1"],
])("R20: client address from %p, socket %p is %p", (header, socket, expected) => {
  expect(parseClientAddress(header, socket)).toBe(expected);
});

test.each([
  ["[2001:db8::1", "10.0.0.1", "2001:db8::1"],
  ["2001:db8::1]", "10.0.0.1", "2001:db8::1"],
  ["2001:db8::[1", "10.0.0.1", "10.0.0.1"],
  ["2001:db8:]:1", "10.0.0.1", "10.0.0.1"],
  [null, "10.0.0.1", "10.0.0.1"],
  ["203.0.113.7,", "10.0.0.1", "10.0.0.1"],
  [",203.0.113.7", "10.0.0.1", "203.0.113.7"],
])(
  "R20: brackets only at the ends, the last entry only: %p, socket %p is %p",
  (header, socket, expected) => {
    expect(parseClientAddress(header, socket)).toBe(expected);
  },
);
