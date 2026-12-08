// R247: the style sheet may set type, spacing and radius only through the tokens of its `:root`
// block (R246). This reads the sheet as text and lists each declaration that writes a raw size
// instead. A custom property is a token or a local value and is not read here.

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

const TEXT_SIZE = /^(var\(--text-(axis|meta|body|title|figure|key)\)|inherit)$/;
const FONT_WEIGHT = /^(var\(--weight-(regular|strong)\)|inherit)$/;
const SPACING_PROPERTY =
  /^((scroll-)?(padding|margin)(-[a-z]+)*|gap|row-gap|column-gap|inset(-[a-z]+)*|top|left|right|bottom)$/;
const RADIUS_PROPERTY = /^border(-[a-z]+)*-radius$/;
const BORDER_PROPERTY = /^(border|outline)(-[a-z]+)*(-width)?$|^outline-offset$/;
const RAW_LENGTH = /(?<![\w.-])-?(\d*\.)?\d+(px|rem|em)\b/g;
const ALLOW_COMMENT = /\/\*\s*allow:\s*[^*\s][^*]*\*\//;

/** The comments other than an allow marker, blanked out so the lines keep their numbers. */
function withoutComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (comment) =>
    ALLOW_COMMENT.test(comment) ? comment : comment.replace(/[^\n]/g, " "),
  );
}

function rawLengths(value: string): { text: string; px: number | null }[] {
  return [...value.matchAll(RAW_LENGTH)].map((m) => ({
    text: m[0],
    px: m[2] === "px" ? Math.abs(Number.parseFloat(m[0])) : null,
  }));
}

function reasonFor(property: string, value: string): string | null {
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
  if (RADIUS_PROPERTY.test(property)) {
    return rawLengths(value).length > 0 ? "raw radius, use a radius token" : null;
  }
  if (SPACING_PROPERTY.test(property)) {
    return rawLengths(value).length > 0 ? "raw spacing, use a spacing token" : null;
  }
  if (BORDER_PROPERTY.test(property)) {
    const over = rawLengths(value).some((l) => l.px === null || l.px > BORDER_MAX_PX);
    return over ? `border or outline over ${BORDER_MAX_PX}px` : null;
  }
  return null;
}

/** Every declaration of `css` that writes a raw size where a token is required. */
export function lintStyle(css: string): StyleFinding[] {
  const text = withoutComments(css);
  const findings: StyleFinding[] = [];
  const lineAt = (index: number) => text.slice(0, index).split("\n").length;
  const declaration =
    /(?<![-\w])([a-z][a-z-]*)\s*:\s*([^;{}]+?)\s*(?:;|(?=\}))(\s*\/\*\s*allow:\s*[^*\s][^*]*\*\/)?/g;
  for (const m of text.matchAll(declaration)) {
    const [, property, value, allowed] = m;
    if (allowed) continue;
    const reason = reasonFor(property as string, (value as string).trim());
    if (reason) {
      findings.push({
        line: lineAt(m.index),
        text: `${property}: ${(value as string).trim().replace(/\s+/g, " ")}`,
        reason,
      });
    }
  }
  const allows = [...text.matchAll(new RegExp(ALLOW_COMMENT.source, "g"))];
  for (const extra of allows.slice(ALLOW_LIMIT)) {
    findings.push({
      line: lineAt(extra.index),
      text: extra[0],
      reason: `more than ${ALLOW_LIMIT} allow comments`,
    });
  }
  return findings;
}
