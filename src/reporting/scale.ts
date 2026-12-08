// The one chart scale: the top of the value axis of every chart, row trend and sparkline.
// A plain function, no I/O (the look doc, Parts > Row trend).

/** R103: the value axis has four equal steps, one per grid line. */
export const AXIS_STEPS = 4;

/** R236: the step sizes the value axis may take, as multiples of a power of ten. */
const AXIS_FACTORS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8];

/**
 * R103, R236, R262: the top of the value axis for the values drawn on it: four steps of the smallest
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

/** R281: where the Good limit, the Bad limit and their labels sit in a plot of one height. */
export interface LimitScale {
  /** The top of the value axis, which fits the line, the Good limit and the Bad limit. */
  readonly top: number;
  /** Distance of each limit from the top of the plot, in the units of `height`. */
  readonly goodY: number;
  readonly badY: number;
  /** The middle of each label's box, kept `gap` apart and inside the plot. */
  readonly goodLabelY: number;
  readonly badLabelY: number;
}

/**
 * R281: one scale for a check's line, its Good limit and its Bad limit (the Bad limit is the higher).
 * The labels are centred on their limits; where the limits sit too close for two labels of height
 * `gap`, the labels move apart, the Bad one up and the Good one down, and stay inside `height`.
 */
export function limitScale(
  values: Iterable<number | null | undefined>,
  good: number,
  bad: number,
  height: number,
  gap: number,
): LimitScale {
  const top = scaleTop([bad * 1.1, good, ...[...values].map((v) => (v == null ? null : v * 1.05))]);
  const at = (v: number) => height - (Math.min(v, top) / top) * height;
  const goodY = at(good);
  const badY = at(bad);
  const half = gap / 2;
  let goodLabelY = Math.min(Math.max(goodY, half), height - half);
  let badLabelY = Math.min(Math.max(badY, half), height - half);
  const short = gap - (goodLabelY - badLabelY);
  if (short > 0) {
    const up = Math.min(short / 2, badLabelY - half);
    badLabelY -= up;
    goodLabelY = Math.min(goodLabelY + (short - up), height - half);
    badLabelY = Math.min(badLabelY, goodLabelY - gap);
  }
  return { top, goodY, badY, goodLabelY, badLabelY };
}
