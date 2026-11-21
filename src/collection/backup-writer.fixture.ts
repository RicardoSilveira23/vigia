// Test helper, run as its own process: commits one hourly row at a time until it is killed.
// It never talks to the network and does not start the collector.
import { openStore } from "./store";

const dataDir = process.argv[2] ?? "";
const store = openStore(dataDir);
for (let n = 0; ; n++) {
  const hour = new Date(Date.UTC(2024, 0, 1) + n * 3_600_000).toISOString().replace(".000Z", "Z");
  store.writeHourly(
    [
      {
        site: "example.com",
        hour,
        requests: n,
        pageViews: 1,
        visits: 1,
        bytes: 1,
        cachedRequests: 0,
      },
    ],
    undefined,
  );
  if (n % 20 === 19) process.stdout.write(`${n + 1}\n`);
  // A pause between commits, as the collector has: back-to-back commits would starve readers.
  Bun.sleepSync(5);
}
