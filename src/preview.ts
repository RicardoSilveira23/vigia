// `bun run preview`: the dashboard on a seeded temporary store, for looking at pages by hand.
// The reporting side only: nothing here reaches Cloudflare, needs a token or opens a store that
// holds real data. It listens on the loopback address and removes the store when it stops.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DATASETS } from "./collection";
import { openStore } from "./collection/store";
import { DAY_MS } from "./collection/window";
import { SITES, seedAll, WATCHED } from "./perf";
import { createHandler, openReadStore, startServer } from "./reporting";

const DAYS = 120;
const ADDRESS = "127.0.0.1";
const DEFAULT_PORT = 4173;

/** `VIGIA_PREVIEW_PORT` picks the port; a value that is not a port gives the default. */
export function previewPort(value: string | undefined): number {
  const port = Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : DEFAULT_PORT;
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "vigia-preview-"));
  let closeAll = (): void => {};
  const stop = () => {
    closeAll();
    process.exit(0);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  process.once("exit", () => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Nothing left to do while exiting.
    }
  });
  const now = new Date();
  const to = new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS);
  const store = openStore(dir);
  try {
    seedAll(store, new Date(to.getTime() - DAYS * DAY_MS), to);
    for (const dataset of DATASETS) {
      store.logRun({
        dataset: dataset.name,
        startedAt: now.toISOString(),
        endedAt: now.toISOString(),
        outcome: "ok",
        reason: null,
      });
    }
  } finally {
    store.close();
  }
  const reading = openReadStore(dir);
  const watched = SITES.flatMap((site) => WATCHED.map((w) => ({ site, ...w })));
  let server: ReturnType<typeof startServer>;
  try {
    server = startServer({
      address: ADDRESS,
      port: previewPort(process.env.VIGIA_PREVIEW_PORT),
      handler: createHandler({
        sites: SITES,
        allowedHosts: ["localhost", ADDRESS],
        datasets: DATASETS.map((dataset) => dataset.name),
        watchedScopes: watched.map((w) => `${w.site} ${w.path}`),
        watchedPaths: watched,
        store: reading,
        clock: { now: () => new Date(), sleep: () => Promise.resolve(), after: () => () => {} },
      }),
    });
  } catch (error) {
    // The address is taken or cannot be bound: release the store so that it can be removed.
    reading.close();
    throw error;
  }
  closeAll = () => {
    void server.stop();
    reading.close();
  };
  console.log(
    `preview on http://${ADDRESS}:${server.port}/ (seeded ${DAYS} days; Ctrl+C removes the store)`,
  );
}

if (import.meta.main) await main();
