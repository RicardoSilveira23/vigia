// A tiny seeded property runner: no dependency, the same cases on every run. On a failure it
// reports the seed of the case and the input, so the case can be replayed with `forAll(seed, 1, ...)`.

/** mulberry32: a 32-bit seeded generator. */
export function rng(seed: number): Random {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (items) => items[Math.floor(next() * items.length)] as never,
    bool: (chance = 0.5) => next() < chance,
  };
}

export interface Random {
  /** A float in [0, 1). */
  next(): number;
  /** An integer from `min` to `max`, both included. */
  int(min: number, max: number): number;
  pick<T>(items: readonly [T, ...T[]]): T;
  bool(chance?: number): boolean;
}

/**
 * Runs `check` on `count` inputs made by `gen`, case i from seed `seed + i`. A throw (a failed
 * `expect`) is rethrown with the case's seed and input.
 */
export function forAll<T>(
  seed: number,
  count: number,
  gen: (random: Random) => T,
  check: (input: T) => void,
): void {
  for (let i = 0; i < count; i++) {
    const caseSeed = seed + i;
    const input = gen(rng(caseSeed));
    try {
      check(input);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(
        `property failed: seed ${caseSeed}, input ${JSON.stringify(input)}: ${reason}`,
        { cause: error },
      );
    }
  }
}
