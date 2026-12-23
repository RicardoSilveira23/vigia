// `bun run preview`: the dashboard on a seeded temporary store, for looking at pages by hand and
// for the browser checks. The reporting side only: no ingest listener, no real data. It listens on
// loopback, its "now" is fixed so figures stay put, and the store is removed when it stops.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger, stderrLogger } from "./errors/logger";
import { createHealth } from "./health/health";
import { seedMarks, seedStore } from "./reporting/seed";
import { startDashboard } from "./reporting/server";
import { openStore, type Store } from "./store";

const ADDRESS = "127.0.0.1";
export const DEFAULT_PREVIEW_PORT = 4173;
/** The preview's fixed time now: 18 Dec 2026, 14:05 UTC. */
export const PREVIEW_NOW = Date.UTC(2026, 11, 18, 14, 5);
export const PREVIEW_SITES = 6;
export const PREVIEW_YEARS = 2;
const SEED = 2026;
/** The snippet origin the preview shows; a placeholder, nothing listens there. */
export const PREVIEW_INGEST_ORIGIN = "https://count.example.com";

/** `VIGIA_PREVIEW_PORT` picks the port; a value that is not a port gives the default. */
export function previewPort(value: string | undefined): number {
  if (value === undefined || !/^[0-9]{1,5}$/.test(value)) return DEFAULT_PREVIEW_PORT;
  const port = Number(value);
  return port >= 1 && port <= 65535 ? port : DEFAULT_PREVIEW_PORT;
}

export interface Preview {
  readonly url: string;
  /** Stops the listener and removes the store. */
  stop(): Promise<void>;
}

export interface PreviewOptions {
  /** 0 picks a free port. */
  readonly port: number;
  readonly now?: number;
  /** Where the temporary store goes; the system's temporary folder by default. */
  readonly root?: string;
  readonly quiet?: boolean;
  /** Years of seeded traffic; the default suits the screens. */
  readonly years?: number;
}

export async function startPreview(options: PreviewOptions): Promise<Preview> {
  const now = options.now ?? PREVIEW_NOW;
  const dir = mkdtempSync(join(options.root ?? tmpdir(), "vigia-preview-"));
  const remove = () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  let store: Store | undefined;
  try {
    // Sources counted from the start: counted from the real time, they would miss the seeded days.
    const db = openStore(join(dir, "preview.db"), { now: () => 0 });
    store = db;
    seedStore(db, { years: options.years ?? PREVIEW_YEARS, sites: PREVIEW_SITES, seed: SEED, now });
    seedMarks(db, now);
    const log =
      options.quiet === true
        ? createLogger({ write: () => {}, now: () => new Date(now) })
        : stderrLogger();
    const lastHit = () => Math.max(0, ...db.sites().map((s) => s.lastHitAt ?? 0)) || null;
    const health = createHealth(
      { storeReachable: () => true, lastHitAt: lastHit, dropsToday: () => ({}) },
      log,
    );
    const server = startDashboard(
      {
        store: db,
        timeZone: "UTC",
        now: () => now,
        health,
        log,
        preview: true,
        ingestOrigin: PREVIEW_INGEST_ORIGIN,
      },
      { hostname: ADDRESS, port: options.port },
    );
    return {
      url: `http://${ADDRESS}:${server.port}`,
      async stop() {
        await server.stop(true);
        db.close();
        remove();
      },
    };
  } catch (error) {
    // The store holds the file open (Windows refuses to remove an open file): close it first.
    try {
      store?.close();
    } catch {
      // The original error is the one that matters.
    }
    try {
      remove();
    } catch {
      // Left for the system to clear; the original error is rethrown.
    }
    throw error;
  }
}

if (import.meta.main) {
  const preview = await startPreview({ port: previewPort(process.env.VIGIA_PREVIEW_PORT) });
  console.log(`preview: ${preview.url} (seeded, removed on exit)`);
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    void preview.stop().finally(() => process.exit(0));
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) {
    process.once(signal, stop);
  }
}
