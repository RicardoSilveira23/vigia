// The clock behind an interface, so day changes and the reload window are tested on a fake one.

export interface Clock {
  /** The current instant, in epoch milliseconds. */
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };
