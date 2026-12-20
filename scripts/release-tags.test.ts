import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { parseTag, releaseTags } from "./release-tags";

describe("release tags", () => {
  test("Release: only vX.Y.Z tags are releases", () => {
    expect(parseTag("v2.0.0")).toEqual([2, 0, 0]);
    expect(parseTag("v10.20.30")).toEqual([10, 20, 30]);
    for (const tag of ["v2.0.0-rc.1", "2.0.0", "v2.0", "v02.0.0", "v2.0.0.1", "v2.0.0 "]) {
      expect(parseTag(tag)).toBeUndefined();
    }
    expect(() => releaseTags("v2.0", [])).toThrow();
  });

  test("Release: the first release moves every tag", () => {
    expect(releaseTags("v2.0.0", ["v2.0.0"])).toEqual({
      tags: ["2.0.0", "2.0", "2", "latest"],
      latest: true,
    });
  });

  test("Release: an empty tag list, or one without the tag, fails closed", () => {
    expect(() => releaseTags("v2.0.0", [])).toThrow("not in the list");
    expect(() => releaseTags("v2.0.1", ["v2.0.0", "v1.0.0"])).toThrow("not in the list");
  });

  test("Release: the command prints nothing on stdout and exits 1 when it fails closed", async () => {
    const run = async (tag: string, stdin: string) => {
      const proc = Bun.spawn(["bun", join(import.meta.dir, "release-tags.ts"), tag], {
        stdin: new TextEncoder().encode(stdin),
        stdout: "pipe",
        stderr: "pipe",
      });
      const out = await new Response(proc.stdout).text();
      return { code: await proc.exited, out };
    };
    expect(await run("v2.0.0", "v1.0.0\nv2.0.0\n")).toEqual({
      code: 0,
      out: "latest=true\ntags=2.0.0 2.0 2 latest\n",
    });
    expect(await run("v2.0.0", "")).toEqual({ code: 1, out: "" });
    expect(await run("v2.0.1", "v2.0.0\n")).toEqual({ code: 1, out: "" });
    expect(await run("v2.0", "v2.0\n")).toEqual({ code: 1, out: "" });
  });

  test("Release: the highest release moves every tag, compared as numbers", () => {
    const existing = ["v2.0.0", "v2.9.0", "v2.10.0", "v1.4.1"];
    expect(releaseTags("v2.10.0", existing)).toEqual({
      tags: ["2.10.0", "2.10", "2", "latest"],
      latest: true,
    });
  });

  test("Release: a fix to an older line moves only that line's tags and is not latest", () => {
    const existing = ["v1.4.0", "v1.5.0", "v2.0.0", "v1.4.1"];
    expect(releaseTags("v1.4.1", existing)).toEqual({ tags: ["1.4.1", "1.4"], latest: false });
    expect(releaseTags("v1.5.1", [...existing, "v1.5.1"])).toEqual({
      tags: ["1.5.1", "1.5", "1"],
      latest: false,
    });
  });

  test("Release: a tag pushed after a higher one in its own line moves only its version", () => {
    expect(releaseTags("v2.0.1", ["v2.0.2", "v2.0.1"])).toEqual({
      tags: ["2.0.1"],
      latest: false,
    });
  });

  test("Release: tags that are not releases are ignored", () => {
    expect(releaseTags("v2.0.0", ["v3.0.0-rc.1", "v9", "latest", "v2.0.0"])).toEqual({
      tags: ["2.0.0", "2.0", "2", "latest"],
      latest: true,
    });
  });
});
