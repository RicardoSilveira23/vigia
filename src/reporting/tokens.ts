// The colour tokens of the look doc (Layout, the token table), the one place a colour value is
// written in the reporting code. The style sheet and the icon files are built from this table.
//
// Beside the table: `ctl`, `segon`, `hover`, `warnline` and `float` take the values of the Horizon frames;
// `bar`, `barread` and `previous` outside the band keep their values until the charts move into it.

export const TOKEN_NAMES = [
  "bg",
  "card",
  "line",
  "row",
  "text",
  "muted",
  "accent",
  "share",
  "pos",
  "neg",
  "warn",
  "warnbg",
  "badbg",
  "seg",
  "previous",
  "ctl",
  "segon",
  "hover",
  "warnline",
  "bar",
  "barread",
  "float",
] as const;

export type TokenName = (typeof TOKEN_NAMES)[number];

export const LIGHT: Record<TokenName, string> = {
  bg: "#f4f5f7",
  card: "#ffffff",
  line: "#dfe3e8",
  row: "#e6e9ed",
  text: "#141920",
  muted: "#586171",
  accent: "#c26a00",
  share: "#dde3ea",
  pos: "#157a4c",
  neg: "#bd2f2a",
  warn: "#b04a00",
  warnbg: "#fdf0e5",
  badbg: "#fcebea",
  seg: "#e6e9ee",
  previous: "#8c94a1",
  ctl: "#c3c9d2",
  segon: "#ffffff",
  hover: "#eaedf2",
  warnline: "#eec49f",
  bar: "#cc7d22",
  barread: "#854e0b",
  float: "#1b222c",
};

export const DARK: Record<TokenName, string> = {
  bg: "#0c0e11",
  card: "#15181d",
  line: "#272c34",
  row: "#20252b",
  text: "#e9ecf0",
  muted: "#97a0ad",
  accent: "#f2b33d",
  share: "#242c36",
  pos: "#4fc78e",
  neg: "#f4747c",
  warn: "#ff8f45",
  warnbg: "#291a10",
  badbg: "#2c1716",
  seg: "#1d2127",
  previous: "#6c7584",
  ctl: "#3c444f",
  segon: "#323943",
  hover: "#191d22",
  warnline: "#5c3a20",
  bar: "#a8781f",
  barread: "#f2b33d",
  float: "#1b222c",
};

/**
 * The band's own values for the shared tokens, the same in both themes but for `muted` (below).
 * A token the band leaves out (`row`, `share`) keeps the theme's value; `bg` is the gradient.
 */
export const BAND: Partial<Record<TokenName, string>> = {
  card: "rgb(255 255 255 / 6%)",
  line: "rgb(255 255 255 / 14%)",
  text: "#f1f4f8",
  muted: "#a8b4c3",
  accent: "#f2b33d",
  pos: "#62d49d",
  neg: "#ff969b",
  warn: "#ff9a55",
  warnbg: "#432d1b",
  badbg: "#4a1f29",
  seg: "rgb(255 255 255 / 8%)",
  previous: "#9fb0c5",
  ctl: "rgb(255 255 255 / 26%)",
  segon: "rgb(255 255 255 / 19%)",
  hover: "rgb(255 255 255 / 8%)",
  warnline: "#92592c",
  bar: "#d9951f",
  barread: "#ffe7b5",
};

/** The band in the dark theme: the same values but a lighter `muted` on its lighter foot. */
export const BAND_DARK: Partial<Record<TokenName, string>> = { muted: "#b3bfcd" };

/** The stops of the band's gradient, top to bottom, each with where it sits. */
export type Stop = { readonly colour: string; readonly at?: string };

export const BAND_GROUND: { readonly light: readonly Stop[]; readonly dark: readonly Stop[] } = {
  light: [{ colour: "#111924" }, { colour: "#1c2f47" }],
  dark: [{ colour: "#0c0e11" }, { colour: "#101b28", at: "40%" }, { colour: "#1e3855" }],
};

/** The band's gradient as a CSS value. */
export function gradient(stops: readonly Stop[]): string {
  return `linear-gradient(${stops.map((s) => (s.at === undefined ? s.colour : `${s.colour} ${s.at}`)).join(", ")})`;
}

/** The colours of the page icon (the look doc, The mark): the band's foot, its accent and its text. */
export const ICON = {
  ground: (BAND_GROUND.light.at(-1) as Stop).colour,
  ring: BAND.accent as string,
  line: BAND.text as string,
};

/** The declarations of one scheme, one per line, at the given indent. */
export function declarations(values: Partial<Record<TokenName, string>>, indent: string): string {
  return TOKEN_NAMES.filter((name) => values[name] !== undefined)
    .map((name) => `${indent}--${name}: ${values[name]};`)
    .join("\n");
}
