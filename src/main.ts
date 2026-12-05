import { readFileSync } from "node:fs";
import { startApp } from "./app";
import { runCommand } from "./backup-command";
import { systemClock } from "./collection";
import { errorLine } from "./errors/catalogue";

// Commands (the backup reads the store only; explain reads none; neither starts a collector, a server or needs a token).
const code = runCommand(process.argv.slice(2), process.env, {
  out: (line) => console.log(line),
  err: (line) => process.stderr.write(`${line}\n`),
});

if (code !== undefined) {
  process.exitCode = code;
} else {
  const result = startApp({
    env: process.env,
    readTextFile: (path) => readFileSync(path, "utf8"),
    fetch: (url, init) => fetch(url, init),
    clock: systemClock,
    log: (line) => console.log(line),
  });

  if (result.ok) {
    let stopping = false;
    const shutdown = (): void => {
      if (stopping) return;
      stopping = true;
      result.stop().then(
        () => process.exit(0),
        () => {
          console.error(errorLine("V050", "shutdown failed"));
          process.exit(1);
        },
      );
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  } else {
    process.stderr.write(`${result.errors.join("\n")}\n`);
    process.exitCode = 1;
  }
}
