// Keeps account identifiers, local PC paths and personal email addresses out of the tracked
// files and out of the commits. It reads every file `git ls-files` lists and reports a line for
// each hit; the exit code is 1 when there is one.
//
//   bun scripts/check-exposure.ts                   checks the tracked files
//   bun scripts/check-exposure.ts --commits <range> checks author and committer addresses
//
// Kinds: hex32 (32 hexadecimal digits), guid, email, user-path (a user's folder on Windows,
// macOS or Linux), dev-path (a folder under C:\Dev), pc-word (a word that names a PC, a tool's
// scratch folder or an account's hosting subdomain).

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export interface Hit {
  readonly path: string;
  readonly line: number;
  readonly kind: string;
  readonly match: string;
}

interface SourceFile {
  readonly path: string;
  readonly text: string;
}

// Files that are not read at all. One line of reason each.
const SKIPPED_PATHS: readonly { readonly path: string; readonly reason: string }[] = [
  { path: "bun.lock", reason: "generated; holds checksums that look like identifiers" },
  { path: "scripts/check-exposure.ts", reason: "holds the patterns the check looks for" },
  { path: "scripts/check-exposure.test.ts", reason: "holds the samples the check looks for" },
];

// User folder names that are made up, used in examples and tests.
const ALLOWED_USER_NAMES: readonly string[] = [
  "me", // example of a user folder
  "a", // example of a user folder
  "ana", // example of a user folder
  "x", // example of a user folder
  "<name>", // placeholder in documentation
];

// Extensions of binary files, which are not read. Every other file is read.
const BINARY_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "ttf", "woff2", "ico"]);

// Addresses that are not a person's: the assistant's co-author line and GitHub's no-reply
// addresses.
const ALLOWED_ADDRESSES: readonly string[] = ["noreply@anthropic.com"];
const NOREPLY_SUFFIX = "@users.noreply.github.com";

// Commit addresses allowed besides the no-reply suffix.
const ALLOWED_COMMIT_ADDRESSES: readonly string[] = [
  "noreply@github.com", // GitHub's own committer: merge commits, web edits, its bots
];

// One value allowed in one file. A path matches exactly; the value is what the hit equals
// (for an identifier) or starts with (for a path).
interface AllowedValue {
  readonly kind: string;
  readonly value: string;
  readonly paths: readonly string[];
  readonly reason: string;
}

const ALLOWED_IN_FILE: readonly AllowedValue[] = [
  {
    kind: "hex32",
    value: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    paths: [
      "config.example.json",
      "tests/fixtures/cloudflare/error-no-access.json",
      "tests/fixtures/cloudflare/error-time-range.json",
    ],
    reason: "a made-up zone tag, one letter repeated",
  },
  {
    kind: "hex32",
    value: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    paths: ["config.example.json"],
    reason: "a made-up account tag, one letter repeated",
  },
  {
    kind: "hex32",
    value: "cccccccccccccccccccccccccccccccc",
    paths: [
      "config.example.json",
      "tests/fixtures/cloudflare/rum-countries.json",
      "tests/fixtures/cloudflare/rum-page-load-time.json",
      "tests/fixtures/cloudflare/rum-pageloads.json",
      "tests/fixtures/cloudflare/rum-paths.json",
      "tests/fixtures/cloudflare/rum-referrers.json",
      "tests/fixtures/cloudflare/rum-web-vitals.json",
    ],
    reason: "a made-up browser analytics tag, one letter repeated",
  },
  {
    kind: "hex32",
    value: "11111111111111111111111111111111",
    paths: ["tests/fixtures/cloudflare/security-events-raw.json"],
    reason: "a made-up id, one digit repeated",
  },
  {
    kind: "hex32",
    value: "22222222222222222222222222222222",
    paths: ["tests/fixtures/cloudflare/security-events-raw.json"],
    reason: "a made-up id, one digit repeated",
  },
  {
    kind: "hex32",
    value: "33333333333333333333333333333333",
    paths: ["tests/fixtures/cloudflare/security-events-raw.json"],
    reason: "a made-up id, one digit repeated",
  },
  {
    kind: "hex32",
    value: "44444444444444444444444444444444",
    paths: ["tests/fixtures/cloudflare/security-events-raw.json"],
    reason: "a made-up id, one digit repeated",
  },
  {
    kind: "email",
    value: "Pw@Ref.Example.com",
    paths: ["src/collection/daily-rules.test.ts"],
    reason:
      "a sample referrer URL with a password in it, which the code must strip; not an address",
  },
  {
    kind: "email",
    value: "user@ref.example.com",
    paths: ["src/collection/daily-rules.test.ts"],
    reason:
      "a sample referrer URL with a user name in it, which the code must strip; not an address",
  },
  {
    kind: "email",
    value: "Secret@Referrer.Example.com",
    paths: ["src/collection/test-support.ts"],
    reason:
      "a sample referrer URL with a credential in it, which the code must strip; not an address",
  },
  {
    kind: "email",
    value: "secret@host.example.org",
    paths: ["src/reporting/breakdowns.test.ts"],
    reason:
      "a sample referrer URL with a credential in it, which the page must not show; not an address",
  },
  {
    kind: "email",
    value: "localhost@evil.example.com",
    paths: ["src/reporting/handler.test.ts", "src/reporting/rules.test.ts"],
    reason:
      "a sample Host header that tries to pass the Host check with a user name; not an address",
  },
];

// A kind allowed for every value in one file. A path matches exactly.
const ALLOWED_KINDS_IN_FILE: readonly {
  readonly kind: string;
  readonly paths: readonly string[];
  readonly reason: string;
}[] = [];

const HEX = "[0-9a-fA-F]";
const PATTERNS: readonly { readonly kind: string; readonly re: RegExp }[] = [
  { kind: "hex32", re: new RegExp(`(?<!${HEX})${HEX}{32}(?!${HEX})`, "g") },
  {
    kind: "guid",
    re: new RegExp(`(?<!${HEX})${HEX}{8}-${HEX}{4}-${HEX}{4}-${HEX}{4}-${HEX}{12}(?!${HEX})`, "g"),
  },
  {
    kind: "email",
    re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g,
  },
  {
    kind: "user-path",
    // Separators may be doubled (`C:\\Users\\x` in a string literal or JSON); case is ignored.
    // The name runs to the next separator or quote when one follows on the line (so it may hold
    // spaces); otherwise it is one word, in any script. Also `/<drive>/Users` (Git Bash) and
    // `/mnt/<drive>/Users` (WSL).
    re: /(?:[A-Za-z]:[\\/]+Users[\\/]+|(?:\/mnt)?\/[a-z]\/Users\/|(?<![\p{L}\p{N}_:])\/(?:Users|home)\/)(<name>|[\p{L}\p{N}_.$%{}~-]+(?: [\p{L}\p{N}_.$%{}~-]+)*(?=[\\/"'`])|[\p{L}\p{N}_.$%{}~-]+)/giu,
  },
  {
    kind: "dev-path",
    re: /(?:[A-Za-z]:[\\/]+|(?<![\w.-])(?:\/mnt)?\/c\/)Dev[\\/]+[^\s"'`)<>|*?]*/gi,
  },
  {
    kind: "pc-word",
    re: /(?<![A-Za-z0-9_])DESKTOP(?![A-Za-z0-9_])/g,
  },
  {
    kind: "pc-word",
    // A machine name: DESKTOP- or LAPTOP- and 5 to 12 letters or digits, the suffix holding a
    // digit (any case) or the whole name upper case.
    re: /(?<![A-Za-z0-9_])(?:DESKTOP|LAPTOP)-(?=[A-Za-z0-9]{5,12}(?![A-Za-z0-9_]))[A-Za-z]*\d[A-Za-z0-9]*/gi,
  },
  {
    kind: "pc-word",
    re: /(?<![A-Za-z0-9_])(?:DESKTOP|LAPTOP)-[A-Z]{5,12}(?![A-Za-z0-9_])/g,
  },
  {
    kind: "pc-word",
    re: /(?<![A-Za-z0-9_])(?:worktrees|scratchpad|Claude-Data|AppData)(?![A-Za-z0-9_])/gi,
  },
  {
    kind: "pc-word",
    // A local folder written as one name, as some tools store it: `C--Dev-x`, `C--Users-x`.
    re: /(?<![A-Za-z0-9_])[A-Za-z]--(?:Dev|Users)-/gi,
  },
  {
    kind: "pc-word",
    re: /(?<![A-Za-z0-9_-])(?:[A-Za-z0-9-]+\.)+workers\.dev(?![A-Za-z0-9_])/gi,
  },
];

const slashes = (s: string): string => s.replace(/[\\/]+/g, "/").toLowerCase();

// "name@2x.png" is an image file, not an address; so is "name@1x-dark.gif".
const IMAGE_FILE = /@\dx(?:-(?:dark|light|still))?\.(?:png|jpe?g|gif|webp|avif|svg|ico)$/i;

// `rest` is the line from the start of the match, for values that hold a space.
function allowed(
  kind: string,
  match: string,
  rest: string,
  path: string,
  groups: RegExpMatchArray,
): boolean {
  if (kind === "user-path" && ALLOWED_USER_NAMES.includes(groups[1] ?? "")) return true;
  if (kind === "email") {
    if (ALLOWED_ADDRESSES.includes(match) || match.endsWith(NOREPLY_SUFFIX)) return true;
    if (IMAGE_FILE.test(match)) return true;
  }
  if (ALLOWED_KINDS_IN_FILE.some((a) => a.kind === kind && a.paths.includes(path))) return true;
  return ALLOWED_IN_FILE.some((a) => {
    if (a.kind !== kind || !a.paths.includes(path)) return false;
    if (kind === "email" || kind === "hex32" || kind === "guid") return match === a.value;
    // The value must end where the path name ends, not run on into a longer name.
    const restSlashes = slashes(rest);
    const value = slashes(a.value);
    return restSlashes.startsWith(value) && !/[\w-]/.test(restSlashes.charAt(value.length));
  });
}

const skipped = (path: string): boolean => SKIPPED_PATHS.some((s) => s.path === path);

const isBinary = (path: string): boolean =>
  BINARY_EXTENSIONS.has((path.match(/\.([^./]+)$/)?.[1] ?? "").toLowerCase());

// Text of a file's bytes: UTF-16 when they start with a byte-order mark, otherwise UTF-8.
export function decode(buffer: Buffer): string {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.subarray(2).toString("utf16le");
  if (buffer[0] === 0xfe && buffer[1] === 0xff) {
    const body = Buffer.from(buffer.subarray(2, 2 + ((buffer.length - 2) & ~1)));
    return body.swap16().toString("utf16le");
  }
  return buffer.toString("utf8");
}

// Reports the hits of one line of text; `line` 0 stands for the file's path.
function scan(hits: Hit[], path: string, line: number, text: string): void {
  for (const { kind, re } of PATTERNS) {
    for (const m of text.matchAll(re)) {
      if (allowed(kind, m[0], text.slice(m.index), path, m)) continue;
      hits.push({ path, line, kind, match: m[0] });
    }
  }
}

export function findExposures(files: readonly SourceFile[]): Hit[] {
  const hits: Hit[] = [];
  for (const { path, text } of files) {
    if (skipped(path)) continue;
    scan(hits, path, 0, path);
    if (isBinary(path)) continue;
    text.split("\n").forEach((line, i) => {
      scan(hits, path, i + 1, line);
    });
  }
  return hits;
}

// Each line is "<author address> <committer address>", as `git log --format='%ae %ce'` prints.
// Returns the lines in which an address is not a GitHub no-reply address
// or GitHub's own committer address.
export function badAuthors(lines: readonly string[]): string[] {
  const foreign = (address: string) =>
    !address.endsWith(NOREPLY_SUFFIX) && !ALLOWED_COMMIT_ADDRESSES.includes(address);
  return lines.filter((l) => l.trim() !== "" && l.trim().split(/\s+/).some(foreign));
}

function git(...args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });
}

export function main(argv: readonly string[]): number {
  if (argv.some((a) => a.startsWith("--") && a !== "--commits")) {
    console.error("usage: check-exposure.ts [--commits <range>]");
    return 2;
  }
  const at = argv.indexOf("--commits");
  if (at !== -1) {
    const range = argv[at + 1];
    if (!range) {
      console.error("usage: check-exposure.ts --commits <range>");
      return 2;
    }
    const bad = badAuthors(git("log", "--format=%ae %ce", range).split("\n"));
    for (const line of bad) console.log(`commit  author  ${line}`);
    return bad.length ? 1 : 0;
  }
  const files = git("ls-files", "-z")
    .split("\0")
    .filter(Boolean)
    .map((path) => ({ path, text: isBinary(path) ? "" : decode(readFileSync(path)) }));
  const hits = findExposures(files);
  for (const h of hits) console.log(`${h.path}:${h.line}  ${h.kind}  ${h.match}`);
  return hits.length ? 1 : 0;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
