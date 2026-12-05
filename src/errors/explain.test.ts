import { describe, expect, test } from "bun:test";
import { runCommand } from "../backup-command";
import { CATALOGUE } from "./catalogue";
import { explainCodes, findCodes } from "./explain";
import { readCapped } from "./stdin";

function run(args: string[], stdin?: { text: string; cut: boolean }) {
  const out: string[] = [];
  const err: string[] = [];
  const code = runCommand(
    ["explain", ...args],
    {},
    {
      out: (line) => out.push(line),
      err: (line) => err.push(line),
      readStdin: () => {
        if (stdin === undefined) throw new Error("stdin must not be read");
        return stdin;
      },
    },
  );
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("explain", () => {
  test("R220: finds codes as words anywhere in a line, once each, in order of appearance", () => {
    expect(findCodes(["vigia-1  | V040 listen ... V001", "V040 again xV002 V0021 V002"])).toEqual([
      "V040",
      "V001",
      "V002",
    ]);
  });

  test("R220: prints the code, title, cause and fix of an entry and exits 0", () => {
    const { code, out } = run(["vigia-1  | V001 VIGIA_DATA: is required. Why: x"]);
    expect(code).toBe(0);
    expect(out).toBe(
      `V001: ${CATALOGUE.V001.title}\n  Why: ${CATALOGUE.V001.cause}\n  Fix: ${CATALOGUE.V001.fix}`,
    );
  });

  test("R221: an argument - reads standard input, and a repeated code is explained once", () => {
    const { code, out } = run(["-"], { text: "x V001 y V001\nz", cut: false });
    expect(code).toBe(0);
    expect(out.match(/V001:/g)?.length).toBe(1);
  });

  test("R221: standard input is read only for the argument -", () => {
    expect(run(["V001"]).code).toBe(0);
  });

  test("R222: standard input is cut at the limit, and the output says so", () => {
    const data = Buffer.from("V001 ".repeat(10));
    let at = 0;
    const read = (buffer: Uint8Array): number => {
      const n = Math.min(buffer.length, data.length - at, 7);
      buffer.set(data.subarray(at, at + n));
      at += n;
      return n;
    };
    const cut = readCapped(read, 12);
    expect(cut.cut).toBe(true);
    expect(cut.text).toBe("V001 V001 V0");
    at = 0;
    expect(readCapped(read, data.length)).toEqual({ text: data.toString(), cut: false });
    const { code, out } = run(["-"], { text: "V001", cut: true });
    expect(code).toBe(0);
    expect(out).toContain("input was cut at 64 MiB");
  });

  test("R222: several - arguments read standard input once, so the cap holds", () => {
    let reads = 0;
    const out: string[] = [];
    const code = runCommand(
      ["explain", "-", "-", "-"],
      {},
      {
        out: (line) => out.push(line),
        err: () => {},
        readStdin: () => {
          reads += 1;
          return { text: "V001", cut: true };
        },
      },
    );
    expect(code).toBe(0);
    expect(reads).toBe(1);
    expect(out.join(" ")).toContain("input was cut at 64 MiB");
  });

  test("R223: no code found says so and exits 1", () => {
    const { code, out } = run(["nothing here V12 V1234 xV123"]);
    expect(code).toBe(1);
    expect(out).toBe("no error code found");
  });

  test("R224: an unknown code is said so, the others are explained, exit 1", () => {
    const { code, out } = run(["V999 V001"]);
    expect(code).toBe(1);
    expect(out).toContain("V999: unknown code");
    expect(out).toContain(`V001: ${CATALOGUE.V001.title}`);
    expect(explainCodes(["constructor"]).lines[0]).toBe("constructor: unknown code");
  });

  test("R225: no argument prints the usage with its code and exits 2", () => {
    const { code, err } = run([]);
    expect(code).toBe(2);
    expect(err).toStartWith("V400 usage: vigia explain");
    expect(err).toContain("Why:");
  });

  test("R226: no input text other than found codes is printed", () => {
    const secret = "SECRET-MARKER-do-not-print";
    const { out } = run([`${secret} V001 ${secret}`], undefined);
    expect(out).not.toContain(secret);
    const piped = run(["-"], { text: `${secret} V999 ${secret}`, cut: false });
    expect(piped.out).not.toContain(secret);
  });

  test("R227: runs with no setting, no store and no network", async () => {
    const proc = Bun.spawn([process.execPath, `${import.meta.dir}/../main.ts`, "explain", "V001"], {
      env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const out = await new Response(proc.stdout).text();
    expect(await proc.exited).toBe(0);
    expect(out).toContain("V001:");
  });
});
