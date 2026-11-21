// Hand-written response validation (R16). A shape checks one value and names the first problem by
// its path in the response, never by its value.

export type Problem = "missing" | "type" | "negative";

export type Parsed<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly path: string; readonly problem: Problem };

export type Shape<T> = (value: unknown, path: string) => Parsed<T>;

function pass<T>(value: T): Parsed<T> {
  return { ok: true, value };
}

function fail(path: string, problem: Problem): Parsed<never> {
  return { ok: false, path, problem };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const string: Shape<string> = (value, path) =>
  value === undefined || value === null
    ? fail(path, "missing")
    : typeof value === "string"
      ? pass(value)
      : fail(path, "type");

export const boolean: Shape<boolean> = (value, path) =>
  value === undefined || value === null
    ? fail(path, "missing")
    : typeof value === "boolean"
      ? pass(value)
      : fail(path, "type");

/** A finite number of any sign, for values that are not counts. */
export const number: Shape<number> = (value, path) =>
  value === undefined || value === null
    ? fail(path, "missing")
    : typeof value === "number" && Number.isFinite(value)
      ? pass(value)
      : fail(path, "type");

/** A count: a finite number that is not negative. */
export const count: Shape<number> = (value, path) => {
  const parsed = number(value, path);
  if (!parsed.ok) return parsed;
  return parsed.value < 0 ? fail(path, "negative") : parsed;
};

export function array<T>(item: Shape<T>): Shape<T[]> {
  return (value, path) => {
    if (value === undefined || value === null) return fail(path, "missing");
    if (!Array.isArray(value)) return fail(path, "type");
    const out: T[] = [];
    for (let i = 0; i < value.length; i++) {
      const parsed = item(value[i], `${path}[${i}]`);
      if (!parsed.ok) return parsed;
      out.push(parsed.value);
    }
    return pass(out);
  };
}

/** An object whose every key holds the same shape (for example the datasets of `settings`). */
export function record<T>(item: Shape<T>): Shape<Record<string, T>> {
  return (value, path) => {
    if (value === undefined || value === null) return fail(path, "missing");
    if (!isRecord(value)) return fail(path, "type");
    const out: Record<string, T> = {};
    for (const key of Object.keys(value)) {
      const parsed = item(value[key], `${path}.${key}`);
      if (!parsed.ok) return parsed;
      out[key] = parsed.value;
    }
    return pass(out);
  };
}

type ShapeOf<S> = { [K in keyof S]: S[K] extends Shape<infer U> ? U : never };

/** An object with the declared fields; fields not declared are ignored. */
export function object<S extends Record<string, Shape<unknown>>>(fields: S): Shape<ShapeOf<S>> {
  return (value, path) => {
    if (value === undefined || value === null) return fail(path, "missing");
    if (!isRecord(value)) return fail(path, "type");
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(fields)) {
      const shape = fields[key];
      if (shape === undefined) continue;
      const parsed = shape(value[key], `${path}.${key}`);
      if (!parsed.ok) return parsed;
      out[key] = parsed.value;
    }
    return pass(out as ShapeOf<S>);
  };
}
