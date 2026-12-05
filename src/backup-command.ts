import { backupStore } from "./collection/backup";
import type { Env } from "./config";
import { errorLine } from "./errors/catalogue";
import { explainCodes, findCodes } from "./errors/explain";
import { readStdin, type StdinText } from "./errors/stdin";

export interface BackupIo {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  /** Standard input, read to its end (capped); only `explain -` calls it. */
  readonly readStdin?: () => StdinText;
}

export const USAGE = "usage: vigia backup <path> [--force]";

/**
 * Routes the command line (arguments after the script). Returns the exit code when the arguments
 * were handled here, or `undefined` when there are none and the program should start as usual.
 * Any argument but `backup` is refused, so a typo never starts the collector.
 */
export function runCommand(args: readonly string[], env: Env, io: BackupIo): number | undefined {
  const [command, ...rest] = args;
  if (command === undefined) return undefined;
  if (command === "explain") return runExplain(rest, io);
  if (command !== "backup") {
    io.err(errorLine("V400", `unknown command (${USAGE}; ${EXPLAIN_USAGE})`));
    return 2;
  }
  return runBackup(rest, env, io);
}

/**
 * `vigia backup <path> [--force]`. Reads only `VIGIA_DATA`: it needs no configuration file and no
 * API token, and it starts neither the collector nor the server. Returns the exit code.
 */
export function runBackup(args: readonly string[], env: Env, io: BackupIo): number {
  const force = args.includes("--force");
  const rest = args.filter((a) => a !== "--force");
  if (rest.some((a) => a.startsWith("--"))) {
    io.err(errorLine("V400", `unknown option (${USAGE})`));
    return 2;
  }
  if (rest.length > 1) {
    io.err(errorLine("V400", `too many arguments (${USAGE})`));
    return 2;
  }
  const target = rest[0];
  if (target === undefined) {
    io.err(errorLine("V400", `target path: is required (${USAGE})`));
    return 2;
  }
  const dataDir = env.VIGIA_DATA;
  if (dataDir === undefined) {
    io.err(errorLine("V001", "VIGIA_DATA: is required"));
    return 1;
  }
  if (dataDir.trim() === "") {
    io.err(errorLine("V002", "VIGIA_DATA: must not be empty"));
    return 1;
  }
  const result = backupStore(dataDir, target, { force });
  if (!result.ok) {
    io.err(result.error);
    return 1;
  }
  io.out("backup written");
  return 0;
}

export const EXPLAIN_USAGE = "usage: vigia explain <text>... (use - to read standard input)";

/**
 * `vigia explain <text>... | -` (R220 to R227). Needs no setting, no store and no network. Prints
 * the entry of each code found and nothing else of the input. Returns the exit code.
 */
export function runExplain(args: readonly string[], io: BackupIo): number {
  if (args.length === 0) {
    io.err(errorLine("V400", EXPLAIN_USAGE));
    return 2;
  }
  const texts: string[] = [];
  let cut = false;
  let read = false;
  for (const arg of args) {
    if (arg !== "-") {
      texts.push(arg);
      continue;
    }
    // R222: standard input is read once, whatever the number of `-`; later ones add nothing.
    if (read) continue;
    read = true;
    const input = (io.readStdin ?? readStdin)();
    texts.push(input.text);
    cut = input.cut;
  }
  const { lines, exitCode } = explainCodes(findCodes(texts), cut);
  for (const line of lines) io.out(line);
  return exitCode;
}
