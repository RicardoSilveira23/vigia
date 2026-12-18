// R247, R377: the style sheet may set type, spacing, radius and duration only through the tokens of
// its `:root` block (R246). This reads the sheet as text and lists each declaration that writes a raw
// length (px, rem or em), a raw duration (ms or s) or a numeric font weight instead. Every declaration is read, whatever its
// property (the name is lower-cased first) and whether it sets a custom property or not; only the
// token block, the first `:root` rule, may hold raw values, because it is where the scales are written.

export type StyleFinding = { line: number; text: string; reason: string };

/**
 * Exception: a border or outline width, and an outline offset, of up to this many px. They are
 * hairlines, the focus ring and the measure bar, which no spacing step names.
 */
export const BORDER_MAX_PX = 3;

/**
 * Exception: the size of a box or a chart is a measure of the content, not a step of the spacing
 * scale, so these properties are not read at all (a grid track, a flex basis, an svg stroke and
 * the corner radius `rx` of a chart mark included).
 */
export const DIMENSION_PROPERTY =
  /^(width|height|min-width|min-height|max-width|max-height|grid-template(-[a-z]+)?|flex-basis|stroke-width|rx)$/;

/**
 * Exception: a media query breakpoint is written in px because a custom property cannot be used
 * inside a query. The queries sit in the prelude of a rule, never in a declaration, so they are
 * not read; this says why.
 */
export const BREAKPOINT_EXCEPTION = "media query conditions are not declarations";

/** Exception: a declaration followed by `/* allow: <reason> *\/` is not read; the sheet may use this many. */
export const ALLOW_LIMIT = 10;

const TEXT_SIZE = /^(var\(--text-(axis|meta|body|row|title|figure|key|hero|hero-wide)\)|inherit)$/;
const FONT_WEIGHT = /^(var\(--weight-(regular|strong)\)|inherit)$/;
const SPACING_PROPERTY =
  /^((scroll-)?(padding|margin)(-[a-z]+)*|gap|row-gap|column-gap|inset(-[a-z]+)*|top|left|right|bottom)$/;
const RADIUS_PROPERTY = /^border(-[a-z]+)*-radius$/;
const BORDER_PROPERTY = /^(border|outline)(-[a-z]+)*(-width)?$|^outline-offset$/;
const MOTION_PROPERTY = /^(transition|animation)(-[a-z]+)*$/;
const RAW_TIME = /(?<![\w.-])-?(\d*\.)?\d+m?s\b/i;
const RAW_LENGTH = /(?<![\w.-])-?(\d*\.)?\d+(px|rem|em)\b/gi;
const ALLOW_SOURCE = String.raw`\/\*\s*allow:\s*[^*\s][^*]*\*\/`;
const ALLOW_COMMENT = new RegExp(ALLOW_SOURCE);
const ALLOW_AFTER = new RegExp(String.raw`\s*${ALLOW_SOURCE}`, "y");

/** The comments other than an allow marker, blanked out so the lines keep their numbers. */
function withoutComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (comment) =>
    ALLOW_COMMENT.test(comment) ? comment : comment.replace(/[^\n]/g, " "),
  );
}

function blank(text: string): string {
  return text.replace(/[^\n]/g, " ");
}

function rawLengths(value: string): { text: string; px: number | null }[] {
  return [...value.matchAll(RAW_LENGTH)].map((m) => ({
    text: m[0],
    px: m[2]?.toLowerCase() === "px" ? Math.abs(Number.parseFloat(m[0])) : null,
  }));
}

function reasonFor(property: string, value: string, inTokenBlock: boolean): string | null {
  if (inTokenBlock && property.startsWith("--")) return null;
  if (DIMENSION_PROPERTY.test(property)) return null;
  if (property === "font-size") {
    return TEXT_SIZE.test(value) ? null : "font size outside the type tokens";
  }
  if (property === "font-weight") {
    return FONT_WEIGHT.test(value) ? null : "font weight outside the weight tokens";
  }
  if (property === "font") {
    if (/^inherit$/.test(value)) return null;
    return rawLengths(value).length > 0 || /(^|\s)[1-9]00(\s|$)/.test(value)
      ? "font shorthand with a raw size or weight"
      : null;
  }
  if ((MOTION_PROPERTY.test(property) || property.startsWith("--")) && RAW_TIME.test(value))
    return "raw duration, use a duration token";
  if (RADIUS_PROPERTY.test(property)) {
    return rawLengths(value).length > 0 ? "raw radius, use a radius token" : null;
  }
  if (BORDER_PROPERTY.test(property)) {
    const over = rawLengths(value).some((l) => l.px === null || l.px > BORDER_MAX_PX);
    return over ? `border or outline over ${BORDER_MAX_PX}px` : null;
  }
  if (rawLengths(value).length === 0) return null;
  if (SPACING_PROPERTY.test(property)) return "raw spacing, use a spacing token";
  if (property.startsWith("--")) return "raw length in a custom property outside the token block";
  return "raw length, use a token";
}

/** Every declaration of `css` that writes a raw length or a numeric font weight where a token is required. */
export function lintStyle(css: string): StyleFinding[] {
  const text = withoutComments(css);
  const findings: StyleFinding[] = [];
  const lineAt = (index: number) => text.slice(0, index).split("\n").length;
  // One entry per open block: the token block (the first rule whose selector is `:root`), an
  // `@font-face` block, whose descriptors name a font file and are not read, or any other.
  const blocks: ("token" | "face" | "rule")[] = [];
  let tokenBlockSeen = false;
  let start = 0;
  let parens = 0;
  let quote: string | null = null;

  const declare = (end: number, allowed: boolean) => {
    const chunk = text.slice(start, end).replace(new RegExp(ALLOW_SOURCE, "g"), blank);
    const m = /^(\s*)(-{0,2}[a-z_][\w-]*)\s*:\s*([\s\S]*?)\s*$/i.exec(chunk);
    if (!m || allowed || blocks.length === 0 || blocks.at(-1) === "face") return;
    const property = (m[2] as string).toLowerCase();
    const value = m[3] as string;
    const reason = reasonFor(property, value, blocks.at(-1) === "token");
    if (reason) {
      findings.push({
        line: lineAt(start + (m[1] as string).length),
        text: `${m[2]}: ${value.replace(/\s+/g, " ")}`,
        reason,
      });
    }
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(") parens++;
    else if (ch === ")") parens = Math.max(0, parens - 1);
    else if (parens > 0) continue;
    else if (ch === "{") {
      const prelude = text.slice(start, i).trim();
      const token = !tokenBlockSeen && prelude === ":root";
      if (token) tokenBlockSeen = true;
      blocks.push(token ? "token" : prelude === "@font-face" ? "face" : "rule");
      start = i + 1;
    } else if (ch === ";" || ch === "}") {
      let next = i + 1;
      let allowed = false;
      if (ch === ";") {
        ALLOW_AFTER.lastIndex = next;
        const after = ALLOW_AFTER.exec(text);
        if (after) {
          allowed = true;
          next += after[0].length;
        }
      }
      declare(i, allowed);
      if (ch === "}") blocks.pop();
      start = next;
    }
  }
  const allows = [...text.matchAll(new RegExp(ALLOW_SOURCE, "g"))];
  for (const extra of allows.slice(ALLOW_LIMIT)) {
    findings.push({
      line: lineAt(extra.index),
      text: extra[0],
      reason: `more than ${ALLOW_LIMIT} allow comments`,
    });
  }
  return findings;
}
