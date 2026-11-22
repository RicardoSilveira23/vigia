// R52: every stored string reaches a page through this module, so markup in it is shown as text.

const TRUSTED = Symbol("trusted");

/** HTML that is safe to write into a page: static template text, or already escaped values. */
export class SafeHtml {
  readonly #value: string;

  constructor(value: string, token: typeof TRUSTED) {
    if (token !== TRUSTED) throw new TypeError("SafeHtml is made by html() only");
    this.#value = value;
  }

  toString(): string {
    return this.#value;
  }
}

export function isUnsafeChar(code: number): boolean {
  return (
    code <= 0x1f || // C0 controls, NUL included
    (code >= 0x7f && code <= 0x9f) || // DEL and C1 controls
    code === 0x200b || // zero-width space
    code === 0x200e || // direction marks
    code === 0x200f ||
    code === 0x061c ||
    code === 0x2060 || // word joiner
    code === 0xfeff || // byte order mark
    code === 0x2028 ||
    code === 0x2029 ||
    (code >= 0x202a && code <= 0x202e) || // bidi embeddings and overrides
    (code >= 0x2066 && code <= 0x2069) || // bidi isolates
    code === 0xfffe ||
    code === 0xffff
  );
}

const ENTITIES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/**
 * Escapes `& < > " '`, maps tab, line feed and carriage return to a space, and replaces the other
 * control, bidi, zero-width and non-characters with U+FFFD.
 */
export function escapeHtml(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const char = value.charAt(i);
    const entity = ENTITIES[char];
    const code = value.charCodeAt(i);
    // Tab, line feed and carriage return are plain white space in a reason: shown as a space.
    const plain = code === 0x09 || code === 0x0a || code === 0x0d ? " " : undefined;
    out += entity ?? plain ?? (isUnsafeChar(code) ? "�" : char);
  }
  return out;
}

export type HtmlPart = string | number | SafeHtml | readonly SafeHtml[] | null | undefined;

function part(value: HtmlPart): string {
  if (value === null || value === undefined) return "";
  if (value instanceof SafeHtml) return value.toString();
  if (Array.isArray(value)) return value.map((item) => part(item)).join("");
  return escapeHtml(String(value));
}

/**
 * Tagged template: the fixed text is trusted, every interpolated string or number is escaped, and
 * only a value that an earlier `html` call made is kept as markup. There is no other way to make
 * a `SafeHtml`, so a page cannot write a stored string unescaped by forgetting a call.
 */
export function html(strings: TemplateStringsArray, ...values: readonly HtmlPart[]): SafeHtml {
  let out = strings[0] ?? "";
  for (const [i, value] of values.entries()) out += part(value) + (strings[i + 1] ?? "");
  return new SafeHtml(out, TRUSTED);
}
