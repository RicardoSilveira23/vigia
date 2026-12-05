// Plain functions, no I/O: a failure reason as the run log stores it (R216, R217).
import { CATALOGUE, type ErrorCode } from "./catalogue";

/** R216: a reason as stored in the run log: its code, a space, then the reason text. */
export function coded(code: ErrorCode, text: string): string {
  return `${code} ${text}`;
}

const LEADING_CODE = /^(V\d{3}) ([\s\S]*)$/;

/**
 * R216, R217: a stored reason split into its code and its text. A reason written before codes
 * existed has no code, and neither has one that starts with a code the catalogue lacks.
 */
export function splitCode(reason: string): { code: ErrorCode | undefined; text: string } {
  const found = LEADING_CODE.exec(reason);
  const code = found?.[1];
  if (found === null || code === undefined || !Object.hasOwn(CATALOGUE, code)) {
    return { code: undefined, text: reason };
  }
  return { code: code as ErrorCode, text: found[2] ?? "" };
}

/** The reason text without its code, for a note that carries the reason inside its own words. */
export function withoutCode(reason: string): string {
  return splitCode(reason).text;
}
