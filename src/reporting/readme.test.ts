import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const readme = readFileSync(join(import.meta.dir, "..", "..", "README.md"), "utf8");

describe("README", () => {
  test("R55: states that there is no login and that a proxy that authenticates must sit in front", () => {
    const text = readme.replace(/\s+/g, " ");
    expect(text).toContain("The application has no login.");
    expect(text).toContain(
      "must sit behind an authenticating reverse proxy whenever other machines can reach it",
    );
  });

  test("R50: documents the settings, the defaults and the 421 for health probes", () => {
    const text = readme.replace(/\s+/g, " ");
    for (const part of [
      "`listen`",
      "`allowedHosts`",
      "127.0.0.1",
      "8787",
      "421",
      "health probes",
      "`405`",
    ]) {
      expect(text).toContain(part);
    }
  });

  // Public addresses the README may link: the repository host, the licence badge and the demo.
  const README_HOSTS = ["github.com", "img.shields.io", "demo-vigia.ricardosilveira.dev"];

  test("R44: the README and the example configuration name no host but example.com", () => {
    const config = readFileSync(join(import.meta.dir, "..", "..", "config.example.json"), "utf8");
    for (const text of [readme, config]) {
      for (const match of text.matchAll(/\b([a-z0-9-]+(?:\.[a-z0-9-]+)+)\b/g)) {
        const name = match[1] as string;
        if (
          /\.(json|md|ts|xml|yaml|yml|sqlite|txt|svg|png)$/.test(name) ||
          /^\d+(\.\d+)+$/.test(name)
        )
          continue;
        if (text === readme && README_HOSTS.includes(name)) continue;
        expect(name).toMatch(/(^|\.)example\.com$/);
      }
    }
  });
});
