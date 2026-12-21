// A TCP relay that adds a phone's distance to a loopback server: every byte waits half the round
// trip in each direction, a new connection pays one round trip first, and the answer is held to a
// bandwidth. The browser needs no emulation, so prefetches, reuse and revalidation cost what they
// would on the real link.
import { connect, createServer, type Socket } from "node:net";

export interface Link {
  /** Round trip in milliseconds. */
  readonly rttMs: number;
  /** Bytes the server's answers may take per millisecond, over all connections. */
  readonly bytesPerMs: number;
}

export interface SlowLink {
  readonly url: string;
  /** Bytes sent to the browser since the last call. */
  taken(): number;
  stop(): Promise<void>;
}

/** When a chunk that arrives at `now` is delivered: after the link is free, its size and the delay. */
export function deliverAt(
  now: number,
  freeAt: number,
  bytes: number,
  link: Link,
): { readonly freeAt: number; readonly at: number } {
  const free = Math.max(now, freeAt) + bytes / link.bytesPerMs;
  return { freeAt: free, at: free + link.rttMs / 2 };
}

/** Hands chunks on in order, each at its own time. */
function delayed(write: (chunk: Buffer) => void) {
  const queue: { at: number; chunk: Buffer }[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pump = () => {
    timer = undefined;
    for (let next = queue[0]; next !== undefined; next = queue[0]) {
      const wait = next.at - performance.now();
      if (wait > 0) {
        timer = setTimeout(pump, wait);
        return;
      }
      queue.shift();
      write(next.chunk);
    }
  };
  return (chunk: Buffer, at: number) => {
    queue.push({ at, chunk });
    if (timer === undefined) pump();
  };
}

export async function startSlowLink(target: string, link: Link): Promise<SlowLink> {
  const { hostname, port } = new URL(target);
  const open = new Set<Socket>();
  let sent = 0;
  let freeAt = 0;
  const server = createServer((client) => {
    const upstream = connect(Number(port), hostname);
    const ready = performance.now() + link.rttMs;
    client.setNoDelay(true);
    upstream.setNoDelay(true);
    const up = delayed((chunk) => upstream.write(chunk));
    const down = delayed((chunk) => client.write(chunk));
    client.on("data", (chunk: Buffer) => {
      up(chunk, Math.max(performance.now(), ready) + link.rttMs / 2);
    });
    upstream.on("data", (chunk: Buffer) => {
      sent += chunk.length;
      const next = deliverAt(performance.now(), freeAt, chunk.length, link);
      freeAt = next.freeAt;
      down(chunk, next.at);
    });
    for (const [socket, other] of [
      [client, upstream],
      [upstream, client],
    ] as const) {
      open.add(socket);
      socket.on("error", () => socket.destroy());
      socket.on("close", () => {
        open.delete(socket);
        // What is still on its way arrives before the other side closes.
        setTimeout(() => other.destroy(), link.rttMs);
      });
    }
  });
  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", done);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("the relay has no port");
  return {
    url: `http://127.0.0.1:${address.port}`,
    taken() {
      const bytes = sent;
      sent = 0;
      return bytes;
    },
    async stop() {
      for (const socket of open) socket.destroy();
      await new Promise((done) => server.close(done));
    },
  };
}
