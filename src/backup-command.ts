import { backupStore } from "./collection/backup";
import type { Env } from "./config";

export interface BackupIo {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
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
  if (command !== "backup") {
    io.err(`unknown command\n${USAGE}`);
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
    io.err(`unknown option\n${USAGE}`);
    return 2;
  }
  if (rest.length > 1) {
    io.err(`too many arguments\n${USAGE}`);
    return 2;
  }
  const target = rest[0];
  if (target === undefined) {
    io.err(`target path: is required\n${USAGE}`);
    return 2;
  }
  const dataDir = env.VIGIA_DATA;
  if (dataDir === undefined || dataDir.trim() === "") {
    io.err("VIGIA_DATA: is required");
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
