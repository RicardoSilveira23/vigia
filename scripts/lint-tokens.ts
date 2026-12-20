import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

/** The folder the rule covers, and the one file that may hold raw values. */
export const SCOPE = "src/reporting";
export const TOKEN_FILE = "src/reporting/ui/tokens.css";

export type Finding = { path: string; line: number; kind: string; text: string };

type Exception = { kind: string; line: RegExp; reason: string };

/** Lines that may break a rule, each with the reason. Keep this list short. */
export const EXCEPTIONS: Exception[] = [
  {
    kind: "length",
    line: /^\s*@(media|container)\b/,
    reason: "custom properties cannot be used in a media or container query",
  },
];

const RULES: { kind: string; pattern: RegExp }[] = [
  { kind: "colour", pattern: /#[0-9a-fA-F]{3,8}\b/ },
  { kind: "length", pattern: /(?<![\w.-])\d*\.?\d+(?:px|rem)\b/ },
  { kind: "weight", pattern: /\bfont-weight\s*:\s*\d{3}\b|\bfontWeight\s*:\s*\d{3}\b/ },
];

const normal = (path: string) => path.split(sep).join("/");

/** Raw values in one file. The token file and files outside the scope are not checked. */
export function lintSource(path: string, text: string): Finding[] {
  const file = normal(path);
  if (file === TOKEN_FILE) return [];
  if (!file.startsWith(`${SCOPE}/`) || !/\.(css|ts)$/.test(file)) return [];
  // Block comments keep their line count so findings name the right line.
  const code = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  const findings: Finding[] = [];
  code.split("\n").forEach((line, i) => {
    for (const { kind, pattern } of RULES) {
      const hit = pattern.exec(line);
      if (!hit) continue;
      if (EXCEPTIONS.some((e) => e.kind === kind && e.line.test(line))) continue;
      findings.push({ path: file, line: i + 1, kind, text: hit[0] });
    }
  });
  return findings;
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

export function lintTree(root: string): Finding[] {
  return walk(join(root, SCOPE)).flatMap((full) =>
    lintSource(relative(root, full), readFileSync(full, "utf8")),
  );
}

if (import.meta.main) {
  const findings = lintTree(join(import.meta.dir, ".."));
  for (const f of findings) {
    console.error(`${f.path}:${f.line}: raw ${f.kind} "${f.text}"; use a token from ${TOKEN_FILE}`);
  }
  process.exit(findings.length > 0 ? 1 : 0);
}
