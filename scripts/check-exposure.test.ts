import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { badAuthors, decode, findExposures } from "./check-exposure";

const SCRIPT = join(import.meta.dir, "check-exposure.ts");

const one = (text: string, path = "docs/a.md") => findExposures([{ path, text }]);
const kinds = (text: string, path?: string) => one(text, path).map((h) => h.kind);

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function git(cwd: string, args: string[], env: Record<string, string> = {}): string {
  const run = Bun.spawnSync(["git", ...args], { cwd, env: { ...process.env, ...env } });
  if (run.exitCode !== 0) throw new Error(`git ${args[0]} failed`);
  return run.stdout.toString();
}

/** A throwaway repository with one commit of the given author and committer addresses. */
function repo(files: Record<string, string>, author = "1+a@users.noreply.github.com"): string {
  const dir = mkdtempSync(join(tmpdir(), "exposure-"));
  dirs.push(dir);
  git(dir, ["init", "-q"]);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  git(dir, ["add", "."]);
  git(dir, ["commit", "-q", "-m", "x"], {
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: author,
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: author,
  });
  return dir;
}

function run(cwd: string, args: string[] = []) {
  const done = Bun.spawnSync([process.execPath, SCRIPT, ...args], { cwd });
  return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
}

describe("R200: tracked files", () => {
  test("R200: a 32-digit hexadecimal id is a hit, one inside a longer run is not", () => {
    expect(kinds("id: 0123456789abcdef0123456789abcdef")).toEqual(["hex32"]);
    expect(one("commit 0123456789abcdef0123456789abcdef01234567")).toEqual([]);
  });

  test("R200: a GUID is a hit", () => {
    expect(kinds("{12345678-90ab-cdef-1234-567890abcdef}")).toEqual(["guid"]);
  });

  test("R200: an email address is a hit, a GitHub no-reply and the assistant's address are not", () => {
    expect(one("write to someone@example.org now")).toEqual([
      { path: "docs/a.md", line: 1, kind: "email", match: "someone@example.org" },
    ]);
    expect(one("Co-Authored-By: Claude <noreply@anthropic.com>")).toEqual([]);
    expect(one("12345+someone@users.noreply.github.com")).toEqual([]);
    expect(one("src: hero@2x.png and a@1x-dark.gif")).toEqual([]);
  });

  test("R200: a user folder is a hit in each spelling, a made-up one is not", () => {
    for (const text of [
      "C:\\Users\\mel\\file",
      "C:\\\\Users\\\\mel\\\\file",
      "c:\\users\\mel\\x",
      "/c/Users/mel/file",
      "/mnt/c/Users/mel/x",
      "/d/Users/mel/x",
      "C:\\Users\\Álvaro\\x",
      "C:\\Users\\Ólafur\\x",
      "/Users/mel/file",
      "/home/mel/file",
    ]) {
      expect(kinds(text), text).toEqual(["user-path"]);
    }
    for (const name of ["me", "a", "ana", "x", "<name>"]) {
      expect(one(`C:\\Users\\${name}\\file`), name).toEqual([]);
      expect(one(`/home/${name}/file`), name).toEqual([]);
    }
    expect(kinds("C:\\Users\\ana2\\x")).toEqual(["user-path"]);
    expect(one("C:\\Users\\ana silva\\x")[0]?.match).toBe("C:\\Users\\ana silva");
  });

  test("R200: a path under C:\\Dev is a hit in each spelling", () => {
    for (const text of [
      "C:\\Dev\\proj\\src",
      "C:\\\\Dev\\\\proj",
      "c:\\dev\\proj",
      "/c/Dev/proj",
      "/mnt/c/Dev/proj",
    ]) {
      expect(kinds(text), text).toEqual(["dev-path"]);
    }
  });

  test("R200: a PC name word and a scratch folder word are hits, in any case", () => {
    for (const word of ["DESKTOP", "worktrees", "SCRATCHPAD", "Claude-Data"]) {
      expect(kinds(`a ${word} b`), word).toEqual(["pc-word"]);
    }
    for (const name of ["DESKTOP-AB12CD3", "LAPTOP-QWERTYUI", "DESKTOP-PC"]) {
      const hits = one(`host ${name} here`);
      expect(hits.length, name).toBeGreaterThan(0);
      expect(
        hits.every((h) => h.kind === "pc-word"),
        name,
      ).toBe(true);
    }
    expect(one("a laptop and a desktop, desktop-first")).toEqual([]);
    expect(one("WM_DESKTOPSOMETHING and DESKTOP_X")).toEqual([]);
  });

  test("R200: an AppData folder and a local folder written as one name are hits", () => {
    for (const text of ["AppData\\Local\\Temp", "projects/C--Dev-x", "C--Users-mel-x"]) {
      expect(kinds(text), text).toEqual(["pc-word"]);
    }
  });

  test("R200: a concrete workers.dev host is a hit, the bare word and placeholders are not", () => {
    expect(one("see https://app.some-name.workers.dev/x")[0]?.match).toBe(
      "app.some-name.workers.dev",
    );
    expect(kinds("Some-Name.WORKERS.DEV")).toEqual(["pc-word"]);
    expect(one("the account's workers.dev host")).toEqual([]);
    expect(one("<name>.workers.dev")).toEqual([]);
  });

  test("R200: a tracked file's path is read too, as line 0", () => {
    const hits = one("clean", "docs/scratchpad/0123456789abcdef0123456789abcdef.md");
    expect(hits.map((h) => [h.line, h.kind])).toEqual([
      [0, "hex32"],
      [0, "pc-word"],
    ]);
  });

  test("R200: a binary file is read by its path only, other files are read whatever their bytes", () => {
    const text = "0123456789abcdef0123456789abcdef";
    expect(one(text, "a/b.png")).toEqual([]);
    expect(one(text, "a/b.ICO")).toEqual([]);
    expect(one(`${text}\0more`, "a.bin")).toHaveLength(1);
  });

  test("R200: UTF-16 text is decoded by its byte-order mark", () => {
    const sample = "see C:\\Users\\mel\\x";
    const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(sample, "utf16le")]);
    const be = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(sample, "utf16le").swap16()]);
    expect(decode(le)).toBe(sample);
    expect(decode(be)).toBe(sample);
    expect(decode(Buffer.from("plain \u00e9"))).toBe("plain \u00e9");
  });

  test("R200: the command exits 1 when a tracked file holds an identifier", () => {
    const dir = repo({ "a.md": "id: 0123456789abcdef0123456789abcdef\n" });
    expect(run(dir).code).toBe(1);
  });

  test("R200: the command exits 2 with a usage line for an unknown flag", () => {
    const done = run(repo({ "a.md": "ok\n" }), ["--bogus"]);
    expect(done.code).toBe(2);
    expect(done.err).toMatch(/usage/);
  });
});

describe("R201: commit addresses", () => {
  test("R201: a no-reply author and GitHub's committer pass, any other address is reported", () => {
    expect(badAuthors(["1+a@users.noreply.github.com 1+a@users.noreply.github.com"])).toEqual([]);
    expect(badAuthors(["1+a@users.noreply.github.com noreply@github.com"])).toEqual([]);
    expect(badAuthors(["me@example.org 1+a@users.noreply.github.com"])).toEqual([
      "me@example.org 1+a@users.noreply.github.com",
    ]);
    expect(badAuthors(["", "1+a@users.noreply.github.com me@example.org"])).toEqual([
      "1+a@users.noreply.github.com me@example.org",
    ]);
    expect(badAuthors(["1+a@users.noreply.github.com noreply@example.com"])).toHaveLength(1);
  });

  test("R201: with --commits the command exits 1 for a commit by another address, 0 otherwise", () => {
    const bad = repo({ "a.md": "ok\n" }, "someone@example.org");
    const done = run(bad, ["--commits", "HEAD"]);
    expect(done.code).toBe(1);
    expect(done.out).toBe("commit  author  someone@example.org someone@example.org\n");
    expect(run(repo({ "a.md": "ok\n" }), ["--commits", "HEAD"]).code).toBe(0);
  });

  test("R201: --commits without a range exits 2", () => {
    expect(run(repo({ "a.md": "ok\n" }), ["--commits"]).code).toBe(2);
  });
});

describe("R202: the allow list", () => {
  test("R202: a made-up tag is allowed only in the files that list it, and only that value", () => {
    const tag = "a".repeat(32);
    expect(one(tag, "config.example.json")).toEqual([]);
    expect(kinds(tag, "docs/other.md")).toEqual(["hex32"]);
    expect(kinds(`${"a".repeat(31)}b`, "config.example.json")).toEqual(["hex32"]);
    expect(kinds("d".repeat(32), "config.example.json")).toEqual(["hex32"]);
  });

  test("R202: the check's own script and test, and the lock file, are the only files not read", () => {
    const text = "C:\\Users\\mel";
    expect(one(text, "scripts/check-exposure.ts")).toEqual([]);
    expect(one(text, "scripts/check-exposure.test.ts")).toEqual([]);
    expect(one("0123456789abcdef0123456789abcdef", "bun.lock")).toEqual([]);
    expect(one(text, "sub/check-exposure.ts")).toHaveLength(1);
    expect(one("0123456789abcdef0123456789abcdef", "sub/bun.lock")).toHaveLength(1);
  });
});

describe("R203: the report", () => {
  test("R203: each hit is printed as path:line, kind and value, and the exit code is 1", () => {
    const dir = repo({ "a.md": "first\nid: 0123456789abcdef0123456789abcdef\n" });
    const done = run(dir);
    expect(done.out).toBe("a.md:2  hex32  0123456789abcdef0123456789abcdef\n");
    expect(done.code).toBe(1);
  });

  test("R203: with no hit nothing is printed and the exit code is 0", () => {
    const done = run(repo({ "a.md": "nothing to see\n" }));
    expect(done.out).toBe("");
    expect(done.code).toBe(0);
  });
});
