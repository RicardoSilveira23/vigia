import { describe, expect, test } from "bun:test";
import { escapeHtml, html } from "./escape";

describe("escaping", () => {
  test("R52: escapes the five markup characters", () => {
    expect(escapeHtml(`<a href="x">&'</a>`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;",
    );
  });

  test("R52: replaces control, bidi and non-characters with U+FFFD", () => {
    const codes = [0x00, 0x07, 0x7f, 0x85, 0x9f, 0x202a, 0x202e, 0x2066, 0x2069];
    const more = [0x200e, 0x200f, 0x061c, 0x200b, 0x2060, 0xfeff, 0xfffe, 0xffff, 0x2028];
    const bad = [...codes, ...more].map((c) => String.fromCodePoint(c)).join("");
    expect(escapeHtml(`a${bad}b`)).toBe(`a${String.fromCodePoint(0xfffd).repeat(18)}b`);
    expect(escapeHtml("a\tb\nc\rd")).toBe("a b c d");
    expect(escapeHtml("plain text, ünïcode 日本")).toBe("plain text, ünïcode 日本");
  });

  test("R52: html escapes interpolated strings and numbers, not the fixed text", () => {
    const value = "<script>x</script>";
    expect(html`<p>${value} ${3}</p>`.toString()).toBe("<p>&lt;script&gt;x&lt;/script&gt; 3</p>");
  });

  test("R52: html keeps a value made by html, and a string that looks like one is escaped", () => {
    const inner = html`<b>${"<i>"}</b>`;
    expect(html`<p>${inner}</p>`.toString()).toBe("<p><b>&lt;i&gt;</b></p>");
    expect(html`<p>${[inner, inner]}</p>`.toString()).toBe(
      "<p><b>&lt;i&gt;</b><b>&lt;i&gt;</b></p>",
    );
    expect(html`${inner.toString()}`.toString()).toBe("&lt;b&gt;&amp;lt;i&amp;gt;&lt;/b&gt;");
    expect(html`${null}${undefined}`.toString()).toBe("");
  });
});
