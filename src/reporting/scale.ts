// The one chart scale: the top of the value axis of every chart, row trend and sparkline.
// A plain function, no I/O (docs/design.md, Parts > Row trend).

/** R103: the value axis has four equal steps, one per grid line. */
export const AXIS_STEPS = 4;

/** R236: the step sizes the value axis may take, as multiples of a power of ten. */
const AXIS_FACTORS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8];

/**
 * R103, R236, R242: the top of the value axis for the values drawn on it: four steps of the smallest
 * of 1, 1.5, 2, 2.5, 3, 4, 5, 6 and 8 times a power of ten that reach the largest value, so every
 * grid line reads as a round figure. A gap (null or undefined) and a negative value draw nothing.
 * Nothing drawn (no value above zero, or not a figure) gives 4. With `whole` (a scale of counts) a
 * step is a whole number, so a count never reads as 0.8 or 1.5, and four is the lowest top: a few
 * small counts sit low in their box instead of filling it.
 */
export function scaleTop(
  values: Iterable<number | null | undefined>,
  options: { readonly whole?: boolean } = {},
): number {
  let largest = 0;
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value) && value > largest) largest = value;
  }
  if (largest <= 0) return AXIS_STEPS;
  if (options.whole === true && largest <= AXIS_STEPS) return AXIS_STEPS;
  const need = largest / AXIS_STEPS;
  const power = Math.floor(Math.log10(need));
  for (const exponent of [power, power + 1]) {
    for (const factor of AXIS_FACTORS) {
      const step = Number((factor * 10 ** exponent).toPrecision(12));
      if (options.whole === true && !Number.isInteger(step)) continue;
      if (step * AXIS_STEPS >= largest) return Number((step * AXIS_STEPS).toPrecision(12));
    }
  }
  return AXIS_STEPS * 10 ** (power + 1);
}
