import { describe, expect, test } from "bun:test";
import { CATALOGUE } from "./catalogue";
import { findCodes } from "./explain";
import { runExplain } from "./explain-command";
import { readCapped } from "./stdin";

function run(args: string[], stdin?: { text: string; cut: boolean }) {
  const out: string[] = [];
  const err: string[] = [];
  const code = runExplain(args, {
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    readStdin: () => {
      if (stdin === undefined) throw new Error("stdin must not be read");
      return stdin;
    },
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("explain", () => {
  test("R60: finds codes as words inside a sentence, once each, in order", () => {
    expect(findCodes(["vigia | V100 open ... V001", "V100 again xV002 V0021 V002"])).toEqual([
      "V100",
      "V001",
      "V002",
    ]);
  });

  test("R60: prints the title, cause and fix of a code found in a sentence, exit 0", () => {
    const { code, out } = run(["2026-12-20T10:00:00Z error V100 open failed. Why: x"]);
    expect(code).toBe(0);
    expect(out).toBe(
      `V100: ${CATALOGUE.V100.title}\n  Why: ${CATALOGUE.V100.cause}\n  Fix: ${CATALOGUE.V100.fix}`,
    );
  });

  test("R60: - reads standard input once and a repeated code is explained once", () => {
    const { code, out } = run(["-", "-"], { text: "x V001 y V001", cut: false });
    expect(code).toBe(0);
    expect(out.match(/V001:/g)?.length).toBe(1);
  });

  test("R60: standard input is capped, and the output says so", () => {
    const data = Buffer.from("V001 ".repeat(10));
    let at = 0;
    const read = (buffer: Uint8Array): number => {
      const n = Math.min(buffer.length, data.length - at, 7);
      buffer.set(data.subarray(at, at + n));
      at += n;
      return n;
    };
    expect(readCapped(read, 12)).toEqual({ text: "V001 V001 V0", cut: true });
    expect(run(["-"], { text: "V001", cut: true }).out).toContain("input was cut at 64 MiB");
  });

  test("R60: no code found says so, exit 1; an unknown code is said so, exit 1", () => {
    expect(run(["nothing V12 V1234"])).toMatchObject({ code: 1, out: "no error code found" });
    const unknown = run(["V999 V001"]);
    expect(unknown.code).toBe(1);
    expect(unknown.out).toContain("V999: unknown code");
    expect(unknown.out).toContain(`V001: ${CATALOGUE.V001.title}`);
  });

  test("R60: no argument prints the usage with its code, exit 2", () => {
    const { code, err } = run([]);
    expect(code).toBe(2);
    expect(err).toStartWith("V400 usage:");
  });

  test("R60: the text around a code is never printed", () => {
    const secret = "SECRET-MARKER";
    expect(run([`${secret} V001 ${secret}`]).out).not.toContain(secret);
  });

  test("R60: bun run explain works with no setting, store or network", async () => {
    const proc = Bun.spawn([process.execPath, `${import.meta.dir}/explain-command.ts`, "V001"], {
      env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const out = await new Response(proc.stdout).text();
    expect(await proc.exited).toBe(0);
    expect(out).toContain("V001:");
  });
});
