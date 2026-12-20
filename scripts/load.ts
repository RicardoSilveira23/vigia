// R26's load: beacon hits sent to `POST /count` at a steady rate, each timed to its answer. Shared by
// the timing test and `bun run perf`.

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

export interface LoadOptions {
  /** Hits a second. */
  readonly rate: number;
  readonly seconds: number;
  /** The site the hits are for, as `https://<host>`. */
  readonly origin: string;
  /** The header the listener reads the client address from. */
  readonly addressHeader: string;
}

export interface LoadResult {
  /** Milliseconds from send to the whole answer, in the order the answers came. */
  readonly latencies: number[];
  readonly statuses: ReadonlySet<number>;
}

/** Sends `rate * seconds` hits, each due at its own slot, and waits for every answer. */
export async function countLoad(url: string, options: LoadOptions): Promise<LoadResult> {
  const latencies: number[] = [];
  const statuses = new Set<number>();
  const send = async (i: number) => {
    const body = new URLSearchParams({
      p: `${options.origin}/page/${i % 700}?utm_source=s${i % 30}`,
      t: `Page ${i % 700}`,
      r: i % 3 === 0 ? `https://ref${i % 300}.example.net/x` : "",
      w: String(360 + (i % 1600)),
    }).toString();
    const started = performance.now();
    const res = await fetch(url, {
      method: "POST",
      headers: {
        origin: options.origin,
        "user-agent": UA,
        "content-type": "text/plain;charset=UTF-8",
        // A client per 50 hits keeps every client under the rate limit.
        [options.addressHeader]: `198.51.${(i / 50) >> 8}.${(i / 50) & 255}`,
      },
      body,
    });
    await res.arrayBuffer();
    latencies.push(performance.now() - started);
    statuses.add(res.status);
  };
  const pending: Promise<void>[] = [];
  const startedAt = performance.now();
  for (let i = 0; i < options.rate * options.seconds; i++) {
    const wait = startedAt + (i * 1000) / options.rate - performance.now();
    if (wait > 0) await Bun.sleep(wait);
    pending.push(send(i));
  }
  await Promise.all(pending);
  return { latencies, statuses };
}
