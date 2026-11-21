import { loadConfigFromEnvironment } from "./config";

const result = loadConfigFromEnvironment();
if (result.ok) {
  console.log("configuration is valid");
} else {
  process.stderr.write(`${result.errors.join("\n")}\n`);
  process.exitCode = 1;
}
