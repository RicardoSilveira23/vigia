// `bun run snapshot <dir>`: copies every view of the seeded preview into <dir> (R183 to R190).
// The preview runs in-process on a free loopback port and is fetched over HTTP; its temporary
// store is removed on every exit, as the preview does (R88).
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { startPreview } from "../preview";
import { crawl, LIMITS, type Limits, SnapshotError } from "./crawl";
import { BODY_DIR, MANIFEST_FILE } from "./manifest";

export interface SnapshotResult {
  readonly files: number;
  readonly bytes: number;
  readonly entries: number;
}

/**
 * Crawls a fresh preview into `dir`. The manifest is written last, and any manifest already there
 * is removed first, so a failed run leaves none (R188, R189).
 */
export async function runSnapshot(
  dir: string,
  options: {
    readonly limits?: Limits;
    readonly root?: string;
    /** Aborting ends the run with an error, after the store is removed. */
    readonly signal?: AbortSignal;
  } = {},
): Promise<SnapshotResult> {
  const target = resolve(dir);
  rmSync(join(target, MANIFEST_FILE), { force: true });
  const preview = await startPreview({
    port: 0,
    ...(options.root === undefined ? {} : { root: options.root }),
  });
  try {
    const crawled = await crawl((request) => {
      if (options.signal?.aborted) throw new SnapshotError("stopped");
      const { pathname, search } = new URL(request.url);
      return fetch(`${preview.url.slice(0, -1)}${pathname}${search}`, {
        headers: request.headers,
        redirect: "manual",
      });
    }, options.limits ?? LIMITS);
    if (options.signal?.aborted) throw new SnapshotError("stopped");
    const manifest = JSON.stringify(crawled.manifest);
    // R189: the manifest is a file too.
    if (Buffer.byteLength(manifest) > (options.limits ?? LIMITS).maxFileBytes) {
      throw new SnapshotError("the manifest is larger than the file limit");
    }
    rmSync(join(target, BODY_DIR), { recursive: true, force: true });
    mkdirSync(join(target, BODY_DIR), { recursive: true });
    let bytes = 0;
    for (const [name, body] of crawled.files) {
      const file = join(target, name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, body);
      bytes += body.byteLength;
    }
    writeFileSync(join(target, MANIFEST_FILE), manifest);
    return {
      files: crawled.files.size + 1,
      bytes: bytes + Buffer.byteLength(manifest),
      entries: Object.keys(crawled.manifest.entries).length,
    };
  } finally {
    await preview.stop();
  }
}

async function main(): Promise<void> {
  const dir = process.argv[2];
  if (dir === undefined || dir === "") {
    console.error("usage: bun run snapshot <dir>");
    process.exit(2);
  }
  // R190: a stop signal ends the crawl at its next request; the store is removed as it unwinds.
  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) {
    process.once(signal, () => stop.abort());
  }
  try {
    const result = await runSnapshot(dir, { signal: stop.signal });
    console.log(
      `snapshot: ${result.files} files, ${result.bytes} bytes, ${result.entries} entries in ${resolve(dir)}`,
    );
  } catch (error) {
    console.error(
      error instanceof SnapshotError
        ? `snapshot: ${error.message}`
        : `snapshot: failed: ${error instanceof Error ? error.message : "unknown error"}`,
    );
    process.exitCode = 1;
  }
}

if (import.meta.main) await main();
