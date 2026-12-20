// R15: more than 60 hits in 60 s from one client gets 429. A sliding window per client, held in
// memory for at most 10,000 clients and never written. An IPv6 client is its /64 network, since
// one host usually holds a whole /64 and could otherwise rotate past the limit and the table.
import { isIPv4, isIPv6 } from "node:net";

export const LIMIT_HITS = 60;
export const LIMIT_WINDOW_MS = 60_000;
export const LIMIT_CLIENTS = 10_000;

/** The key a client is limited under: an IPv4 address, or the first four groups of an IPv6 one. */
export function clientKey(address: string): string {
  if (!isIPv6(address)) return address;
  const groups = ipv6Groups(address);
  // An IPv4-mapped address (::ffff:a.b.c.d, in either spelling) is that IPv4 client.
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    const [hi = 0, lo = 0] = groups.slice(6);
    return [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
  }
  return `${groups
    .slice(0, 4)
    .map((g) => g.toString(16))
    .join(":")}::/64`;
}

/** The eight 16-bit groups of a valid IPv6 address. */
function ipv6Groups(address: string): number[] {
  const parse = (part: string): number[] => {
    if (part === "") return [];
    return part.split(":").flatMap((g) => {
      if (!isIPv4(g)) return [Number.parseInt(g, 16)];
      const [a = 0, b = 0, c = 0, d = 0] = g.split(".").map(Number);
      return [(a << 8) | b, (c << 8) | d];
    });
  };
  const [head = "", tail] = address.toLowerCase().split("::");
  const front = parse(head);
  if (tail === undefined) return front;
  const back = parse(tail);
  return [...front, ...Array<number>(8 - front.length - back.length).fill(0), ...back];
}

interface Window {
  /** Times of the hits allowed in the window, oldest first; a ring of LIMIT_HITS slots. */
  readonly times: Float64Array;
  next: number;
  size: number;
}

export class RateLimiter {
  /** Least recently seen first: a full table forgets the client idle the longest. */
  private readonly clients = new Map<string, Window>();

  constructor(
    private readonly hits = LIMIT_HITS,
    private readonly windowMs = LIMIT_WINDOW_MS,
    private readonly maxClients = LIMIT_CLIENTS,
  ) {}

  get size(): number {
    return this.clients.size;
  }

  /** Records a hit at `now` and says whether it is allowed. A refused hit is not recorded. */
  allow(address: string, now: number): boolean {
    const key = clientKey(address);
    let window = this.clients.get(key);
    if (window === undefined) {
      if (this.clients.size >= this.maxClients) {
        const oldest = this.clients.keys().next().value;
        if (oldest !== undefined) this.clients.delete(oldest);
      }
      window = { times: new Float64Array(this.hits), next: 0, size: 0 };
    } else {
      this.clients.delete(key);
    }
    this.clients.set(key, window);

    if (window.size === this.hits) {
      // The ring is full: the slot about to be overwritten holds the oldest hit.
      const oldest = window.times[window.next] ?? 0;
      if (now - oldest < this.windowMs && now >= oldest) return false;
    } else {
      window.size += 1;
    }
    window.times[window.next] = now;
    window.next = (window.next + 1) % this.hits;
    return true;
  }
}
