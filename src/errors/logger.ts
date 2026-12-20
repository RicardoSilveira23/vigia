// One line per event with a level (R61). Never called per accepted hit; callers pass only
// fixed words, never an address, a user agent or a setting value.
import { type ErrorCode, errorLine } from "./catalogue";

export type Level = "info" | "warn" | "error";

export interface Logger {
  info(what: string): void;
  warn(what: string): void;
  /** An error with its code; the line carries the catalogue's cause and fix. Returns the line. */
  fail(code: ErrorCode, what: string): string;
}

export interface LoggerDeps {
  readonly write: (line: string) => void;
  readonly now: () => Date;
}

/** A line is one line: line breaks and other control characters become a space. */
function oneLine(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
  return text.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
}

export function formatLine(at: Date, level: Level, text: string): string {
  return `${at.toISOString()} ${level} ${oneLine(text)}`;
}

export function createLogger({ write, now }: LoggerDeps): Logger {
  return {
    info: (what) => write(formatLine(now(), "info", what)),
    warn: (what) => write(formatLine(now(), "warn", what)),
    fail(code, what) {
      const line = formatLine(now(), "error", errorLine(code, what));
      write(line);
      return line;
    },
  };
}

/** The process logger: lines go to standard error. */
export function stderrLogger(): Logger {
  return createLogger({ write: (line) => console.error(line), now: () => new Date() });
}
