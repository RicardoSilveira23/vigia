// Plain functions: no I/O. Finds error codes in text and writes what the catalogue says (R220-R227).
import { CATALOGUE, type ErrorCode, entryOf } from "./catalogue";

/** R220: a code is `V` and three digits standing as a word anywhere in a line. */
const CODE = /\bV\d{3}\b/g;

/** Distinct codes in order of first appearance. */
export function findCodes(texts: readonly string[]): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    for (const match of text.matchAll(CODE)) found.add(match[0]);
  }
  return [...found];
}

function isCatalogued(code: string): code is ErrorCode {
  return Object.hasOwn(CATALOGUE, code);
}

export interface Explanation {
  readonly lines: readonly string[];
  readonly exitCode: 0 | 1;
}

/** R220, R223, R224, R226: only found codes are written, never the text around them. */
export function explainCodes(codes: readonly string[], cut = false): Explanation {
  const lines: string[] = [];
  let exitCode: 0 | 1 = 0;
  if (codes.length === 0) {
    lines.push("no error code found");
    exitCode = 1;
  }
  for (const code of codes) {
    if (!isCatalogued(code)) {
      lines.push(`${code}: unknown code`, "");
      exitCode = 1;
      continue;
    }
    const entry = entryOf(code);
    lines.push(
      `${code}: ${entry.title}${entry.retired ? " (retired)" : ""}`,
      `  Why: ${entry.cause}`,
      `  Fix: ${entry.fix}`,
      "",
    );
  }
  if (cut) lines.push("input was cut at 64 MiB; later codes were not read");
  while (lines[lines.length - 1] === "") lines.pop();
  return { lines, exitCode };
}
