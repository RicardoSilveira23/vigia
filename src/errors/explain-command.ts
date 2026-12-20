// `bun run explain <text>... | -` (R60): looks up codes; needs no setting, store or network.
import { errorLine } from "./catalogue";
import { explainCodes, findCodes } from "./explain";
import { readStdin, type StdinText } from "./stdin";

export interface CommandIo {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  readonly readStdin: () => StdinText;
}

/** Arguments are texts to search; `-` stands for standard input, read once. Returns the exit code. */
export function runExplain(args: readonly string[], io: CommandIo): 0 | 1 | 2 {
  if (args.length === 0) {
    io.err(errorLine("V400", "usage: bun run explain <text>... | -"));
    return 2;
  }
  const texts: string[] = [];
  let cut = false;
  let stdin: StdinText | undefined;
  for (const arg of args) {
    if (arg !== "-") {
      texts.push(arg);
      continue;
    }
    stdin ??= io.readStdin();
    texts.push(stdin.text);
    cut = stdin.cut;
  }
  const { lines, exitCode } = explainCodes(findCodes(texts), cut);
  for (const line of lines) io.out(line);
  return exitCode;
}

if (import.meta.main) {
  process.exitCode = runExplain(process.argv.slice(2), {
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    readStdin,
  });
}
