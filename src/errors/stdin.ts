import { readSync } from "node:fs";

/** R222: standard input is read to its end, but no further than this many bytes. */
export const STDIN_LIMIT = 64 * 1024 * 1024;

export interface StdinText {
  readonly text: string;
  readonly cut: boolean;
}

export type ReadChunk = (buffer: Uint8Array) => number;

/** Reads chunks until one is empty or `limit` bytes are held; `cut` says more was waiting. */
export function readCapped(read: ReadChunk, limit: number): StdinText {
  const chunks: Buffer[] = [];
  let total = 0;
  let cut = false;
  const buffer = Buffer.alloc(64 * 1024);
  while (true) {
    const n = read(buffer);
    if (n === 0) break;
    if (n < 0) continue;
    const room = limit - total;
    if (n > room) {
      if (room > 0) chunks.push(Buffer.from(buffer.subarray(0, room)));
      cut = true;
      break;
    }
    chunks.push(Buffer.from(buffer.subarray(0, n)));
    total += n;
  }
  return { text: Buffer.concat(chunks).toString("utf8"), cut };
}

/** Standard input, synchronously. An already-closed or absent input reads as empty. */
export function readStdin(limit = STDIN_LIMIT): StdinText {
  const read: ReadChunk = (buffer) => {
    try {
      return readSync(0, buffer);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "EOF" || code === "EBADF") return 0;
      if (code === "EAGAIN") {
        // A non-blocking input with nothing yet: wait a moment, then try again.
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
        return -1;
      }
      throw error;
    }
  };
  return readCapped(read, limit);
}
