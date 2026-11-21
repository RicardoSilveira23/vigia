import { readFileSync } from "node:fs";
import { startApp } from "./app";
import { systemClock } from "./collection";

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
        console.error("shutdown failed");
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
