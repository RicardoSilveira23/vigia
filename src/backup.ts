// `bun run backup <file>` (R34): writes a consistent copy of the store named by VIGIA_STORE to a
// new file, while Vigia runs or not. Vigia starts from that copy when VIGIA_STORE names it.
import { type Env, SettingError, storePathOf } from "./config/common";
import { errorLine } from "./errors/catalogue";
import { backupStore, StoreError } from "./store";

export interface BackupIo {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

/** Returns the exit code: 0 written, 1 failed, 2 used wrongly. Lines never carry a path. */
export function runBackup(args: readonly string[], env: Env, io: BackupIo): 0 | 1 | 2 {
  const [target, ...rest] = args;
  if (target === undefined || target.trim() === "" || rest.length > 0) {
    io.err(errorLine("V400", "usage: bun run backup <file>"));
    return 2;
  }
  try {
    backupStore(storePathOf(env), target);
  } catch (error) {
    if (error instanceof SettingError) {
      io.err(errorLine(error.code, `setting ${error.setting} is wrong`));
      return 1;
    }
    if (error instanceof StoreError) {
      io.err(errorLine(error.code, error.message.replace(/ \(V\d{3}\)$/, "")));
      return 1;
    }
    throw error;
  }
  io.out("backup written");
  return 0;
}

if (import.meta.main) {
  process.exitCode = runBackup(process.argv.slice(2), process.env, {
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  });
}
