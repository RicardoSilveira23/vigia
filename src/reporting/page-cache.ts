// R286: rendered pages kept in memory until the store's last run changes. A plain structure with no
// I/O: the handler says which generation a request belongs to and how large an entry is.

/** R286: the most memory the kept pages may take. */
export const PAGE_CACHE_BYTES = 32 * 1024 * 1024;

/** A rough upper bound of what a string holds in memory: two bytes a code unit. */
export function stringBytes(text: string): number {
  return text.length * 2;
}

export interface PageCache<V> {
  /**
   * The page kept for `key` in `generation`; null when there is none. A generation other than the
   * one kept empties the cache first.
   */
  get(generation: string, key: string): V | null;
  /** Keeps a page; the oldest pages go first until the total fits. A page larger than the cap is not kept. */
  set(generation: string, key: string, value: V, bytes: number): void;
  /** What the kept pages take, and how many there are. */
  readonly size: { readonly bytes: number; readonly entries: number };
}

export function createPageCache<V>(maxBytes = PAGE_CACHE_BYTES): PageCache<V> {
  // A Map keeps the order pages were put in, so its first entry is the oldest.
  const kept = new Map<string, { readonly value: V; readonly bytes: number }>();
  let current: string | null = null;
  let total = 0;
  const enter = (generation: string) => {
    if (generation === current) return;
    kept.clear();
    total = 0;
    current = generation;
  };
  return {
    get(generation, key) {
      enter(generation);
      return kept.get(key)?.value ?? null;
    },
    set(generation, key, value, bytes) {
      enter(generation);
      const size = bytes + stringBytes(key);
      const old = kept.get(key);
      if (old !== undefined) {
        kept.delete(key);
        total -= old.bytes;
      }
      if (size > maxBytes) return;
      for (const [oldest, entry] of kept) {
        if (total + size <= maxBytes) break;
        kept.delete(oldest);
        total -= entry.bytes;
      }
      kept.set(key, { value, bytes: size });
      total += size;
    },
    get size() {
      return { bytes: total, entries: kept.size };
    },
  };
}
