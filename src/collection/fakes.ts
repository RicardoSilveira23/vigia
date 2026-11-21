import type { Clock } from "./clock";

/** A clock that never waits: it records the sleeps and keeps timers until a test fires them. */
export class FakeClock implements Clock {
  readonly sleeps: number[] = [];
  /** The delay of every timer set up with `after`. */
  readonly delays: number[] = [];
  #timers = new Set<() => void>();
  #time = new Date("2024-01-15T12:00:00Z");

  now(): Date {
    return this.#time;
  }

  sleep(ms: number): Promise<void> {
    this.sleeps.push(ms);
    this.#time = new Date(this.#time.getTime() + ms);
    return Promise.resolve();
  }

  after(ms: number, fn: () => void): () => void {
    this.delays.push(ms);
    this.#timers.add(fn);
    return () => {
      this.#timers.delete(fn);
    };
  }

  /** Makes every pending timeout go off. */
  fireTimers(): void {
    for (const fn of [...this.#timers]) fn();
    this.#timers.clear();
  }
}

export type Reply =
  | { readonly kind: "json"; readonly status: number; readonly body: unknown }
  | { readonly kind: "text"; readonly status: number; readonly body: string }
  | { readonly kind: "throw"; readonly message: string }
  | { readonly kind: "hang" };

/** A fetch that answers from a list of replies, one per call, and records what it was asked. */
export function fakeFetch(clock: FakeClock, replies: readonly Reply[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = (url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    const reply = replies[Math.min(calls.length - 1, replies.length - 1)];
    if (reply === undefined) return Promise.reject(new Error("no reply set up"));
    switch (reply.kind) {
      case "json":
        return Promise.resolve(new Response(JSON.stringify(reply.body), { status: reply.status }));
      case "text":
        return Promise.resolve(new Response(reply.body, { status: reply.status }));
      case "throw":
        return Promise.reject(new Error(reply.message));
      case "hang":
        return new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
          clock.fireTimers();
        });
    }
  };
  return { fetch, calls };
}
