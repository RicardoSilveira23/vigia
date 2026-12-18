// `bun run preview`: the dashboard on a seeded temporary store, for looking at pages by hand.
// The reporting side only: nothing here reaches Cloudflare, needs a token or opens a store that
// holds real data. It listens on the loopback address and removes the store when it stops (R88).
import {
  closeSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DATASETS } from "./collection";
import { openStore } from "./collection/store";
import { CATALOGUE, type ErrorCode, errorLine } from "./errors/catalogue";
import { PREVIEW_DAYS, PREVIEW_SITES, PREVIEW_WATCHED, seedPreview } from "./preview-seed";
import { createHandler, createPageCache, openReadStore, startServer } from "./reporting";

const ADDRESS = "127.0.0.1";
const DEFAULT_PORT = 4173;

/** `VIGIA_PREVIEW_PORT` picks the port; a value that is not a port gives the default. */
export function previewPort(value: string | undefined): number {
  if (value === undefined || !/^[0-9]+$/.test(value)) return DEFAULT_PORT;
  const port = Number(value);
  return port >= 1 && port <= 65535 ? port : DEFAULT_PORT;
}

/** The largest scale the preview takes: far past the counts the pages are built for. */
export const MAX_PREVIEW_SCALE = 100_000;

/** The setting does not hold a whole number from 1 to `MAX_PREVIEW_SCALE`. */
export class PreviewScaleError extends Error {
  constructor() {
    super(errorLine("V402", "VIGIA_PREVIEW_SCALE: must be a whole number from 1 to 100000"));
  }
}

/**
 * `VIGIA_PREVIEW_FAILED` names a code of the catalogue that the newest seeded run fails with, to
 * show the notice of a failed run (R368); unset, or anything but a collection code, fails nothing.
 */
export function previewFailed(value: string | undefined): ErrorCode | undefined {
  if (value === undefined || !/^V2\d\d$/.test(value) || !Object.hasOwn(CATALOGUE, value)) {
    return undefined;
  }
  return value as ErrorCode;
}

/** `VIGIA_PREVIEW_SCALE` multiplies every seeded count: unset gives 1, anything but a whole number in range throws. */
export function previewScale(value: string | undefined): number {
  if (value === undefined) return 1;
  const scale = Number(value);
  if (
    !/^[0-9]+$/.test(value) ||
    !Number.isSafeInteger(scale) ||
    scale < 1 ||
    scale > MAX_PREVIEW_SCALE
  ) {
    throw new PreviewScaleError();
  }
  return scale;
}

const PREFIX = "vigia-preview-";
const PID_FILE = "preview.pid";
const STALE_MS = 24 * 60 * 60 * 1000;

/** Whether a process with this id is running; a process that may not be signalled still is. */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function remove(dir: string): boolean {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    return true;
  } catch {
    return false;
  }
}

/** The recorded process id: undefined when there is no record, null when it cannot be told. */
function readPid(dir: string): number | undefined | null {
  const file = join(dir, PID_FILE);
  try {
    if (!lstatSync(file).isFile()) return null;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? undefined : null;
  }
  try {
    const fd = openSync(file, "r");
    try {
      const buffer = Buffer.alloc(32);
      const text = buffer.toString("utf8", 0, readSync(fd, buffer, 0, 32, 0)).trim();
      const pid = Number(text);
      // A record that is not a process id is as good as none.
      return /^[0-9]+$/.test(text) && pid > 0 ? pid : undefined;
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}

/**
 * Removes the `vigia-preview-*` directories in `root` whose preview is gone: the recorded process
 * is not running, or there is no record and the directory is older than a day. Links and files
 * are never followed or removed, nothing else in `root` is looked at, and a directory that
 * cannot be read or removed is skipped.
 */
function removeLeftovers(root: string): void {
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return;
  }
  for (const name of names) {
    if (!name.startsWith(PREFIX)) continue;
    const dir = join(root, name);
    try {
      const info = lstatSync(dir);
      if (!info.isDirectory()) continue;
      const pid = readPid(dir);
      if (pid === null) continue;
      if (pid === undefined ? Date.now() - info.mtimeMs < STALE_MS : isRunning(pid)) continue;
      remove(dir);
    } catch {
      // Skipped.
    }
  }
}

export interface Preview {
  readonly url: string;
  stop(): Promise<void>;
}

/** The port is already in use (EADDRINUSE). */
export class PreviewPortError extends Error {
  constructor() {
    super(errorLine("V401", "VIGIA_PREVIEW_PORT: the preview port is not available"));
  }
}

/** Seeds a store in a new temporary directory and serves it; `stop` removes the directory. */
export async function startPreview(options: {
  readonly port: number;
  /** What the seeded counts are multiplied by; 1 when left out. */
  readonly scale?: number;
  /** Where the temporary directory goes and where leftovers are looked for; the system one. */
  readonly root?: string;
  /** The instant the seed and the clock stand at; the real time when left out (a fixed one makes pages repeatable). */
  readonly now?: Date;
  /** R368: the newest run fails whole with this code, so every page carries the notice. */
  readonly failed?: ErrorCode;
}): Promise<Preview> {
  const root = options.root ?? tmpdir();
  removeLeftovers(root);
  const dir = mkdtempSync(join(root, PREFIX));
  let reading: ReturnType<typeof openReadStore> | undefined;
  let server: ReturnType<typeof startServer> | undefined;
  let stopped: Promise<void> | undefined;
  const stop = (): Promise<void> => {
    stopped ??= (async () => {
      try {
        await server?.stop();
        reading?.close();
      } finally {
        if (!remove(dir)) console.error(errorLine("V403", "preview store: could not be removed"));
      }
    })();
    return stopped;
  };
  try {
    writeFileSync(join(dir, PID_FILE), String(process.pid));
    const store = openStore(dir);
    try {
      seedPreview(store, options.now ?? new Date(), options.scale ?? 1, undefined, options.failed);
    } finally {
      store.close();
    }
    reading = openReadStore(dir);
    const handler = createHandler({
      sites: PREVIEW_SITES,
      allowedHosts: ["localhost", ADDRESS],
      datasets: DATASETS.map((dataset) => dataset.name),
      watchedScopes: PREVIEW_WATCHED.map((w) => `${w.site} ${w.path}`),
      watchedPaths: PREVIEW_WATCHED,
      store: reading,
      clock: {
        now: () => options.now ?? new Date(),
        sleep: () => Promise.resolve(),
        after: () => () => {},
      },
      log: (line) => console.error(line),
      pages: createPageCache(),
    });
    try {
      server = startServer({
        address: ADDRESS,
        port: options.port,
        handler,
        log: (line) => console.error(line),
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") throw new PreviewPortError();
      throw error;
    }
  } catch (error) {
    await stop();
    throw error;
  }
  return { url: `http://${server.hostname}:${server.port}/`, stop };
}

async function main(): Promise<void> {
  // The handlers come first: the seed blocks the event loop, and a stop that arrives meanwhile is
  // acted on as soon as the start returns.
  let preview: Preview | undefined;
  let stopRequested = false;
  const onSignal = () => {
    stopRequested = true;
    if (preview) void preview.stop().finally(() => process.exit(0));
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) {
    process.once(signal, onSignal);
  }
  const failed = previewFailed(process.env.VIGIA_PREVIEW_FAILED);
  try {
    preview = await startPreview({
      ...(failed === undefined ? {} : { failed }),
      port: previewPort(process.env.VIGIA_PREVIEW_PORT),
      scale: previewScale(process.env.VIGIA_PREVIEW_SCALE),
    });
  } catch (error) {
    console.error(
      error instanceof PreviewPortError || error instanceof PreviewScaleError
        ? error.message
        : errorLine("V404", "preview: could not start"),
    );
    process.exit(1);
  }
  if (stopRequested) {
    await preview.stop();
    process.exit(0);
  }
  console.log(`preview on ${preview.url} (seeded ${PREVIEW_DAYS} days; Ctrl+C removes the store)`);
}

if (import.meta.main) await main();
