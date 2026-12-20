// Seeded generators for the property tests in this folder. No dependency, same run every time.

export function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A string of up to `max` characters (code points) drawn from `alphabet`. */
export function randomText(next: () => number, alphabet: string, max: number): string {
  const chars = [...alphabet];
  const length = Math.floor(next() * (max + 1));
  let out = "";
  for (let i = 0; i < length; i += 1) out += chars[Math.floor(next() * chars.length)] ?? "";
  return out;
}
