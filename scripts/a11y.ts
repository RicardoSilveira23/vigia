// The accessibility sweep of `bun run touch`: what the page draws is read in the page (SWEEP), and
// whether it holds is decided here, where tests cover it. Contrast is computed from the rendered
// colours, every background up to the first opaque one, and the opacity of every ancestor.

/** A colour as red, green and blue from 0 to 255 and an alpha from 0 to 1. */
export type Rgba = [number, number, number, number];

function alphaOf(text: string | undefined): number {
  if (text === undefined) return 1;
  return text.endsWith("%") ? Number(text.slice(0, -1)) / 100 : Number(text);
}

/** A computed colour: `rgb()`, `rgba()`, `color(srgb ...)` or `transparent`; else null. */
export function parseColour(text: string): Rgba | null {
  const value = text.trim().toLowerCase();
  if (value === "transparent") return [0, 0, 0, 0];
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/.exec(
    value,
  );
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), alphaOf(rgb[4])];
  const srgb = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+%?)\s*)?\)$/.exec(
    value,
  );
  if (srgb) {
    return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255, alphaOf(srgb[4])];
  }
  return null;
}

/** One colour over another: what the eye sees of `top` on `under`. */
export function blend(top: Rgba, under: Rgba): Rgba {
  const alpha = top[3] + under[3] * (1 - top[3]);
  if (alpha === 0) return [0, 0, 0, 0];
  const channel = (i: 0 | 1 | 2) => (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / alpha;
  return [channel(0), channel(1), channel(2), alpha];
}

function luminance([red, green, blue]: Rgba): number {
  const linear = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

/** The contrast ratio of two opaque colours, from 1 to 21. */
export function contrastRatio(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

/** A piece of text as the page draws it. */
export type TextSample = {
  item: string;
  text: string;
  /** The computed text colour (the fill of an SVG text). */
  color: string;
  /** The background colours from the text's element up to the first opaque one. */
  layers: string[];
  /** The element's own opacity times every ancestor's. */
  opacity: number;
  size: number;
  weight: number;
};

/** Text of 24 px, or of 18.66 px at 700, needs 3:1; the rest 4.5:1 (WCAG 2.2, 1.4.3). */
export function neededContrast(size: number, weight: number): number {
  return size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
}

/** The contrast of a text against what it sits on, opacity counted; null when a colour cannot be read. */
export function textContrast(sample: TextSample): number | null {
  const colour = parseColour(sample.color);
  const layers = sample.layers.map(parseColour);
  if (colour === null || layers.some((layer) => layer === null)) return null;
  // Under every layer is the canvas: white when no layer is opaque.
  let ground: Rgba = [255, 255, 255, 1];
  for (const layer of [...layers].reverse()) ground = blend(layer as Rgba, ground);
  // Opacity fades the text and its own backgrounds alike; what shows through is the page under them.
  const ink = blend([colour[0], colour[1], colour[2], colour[3] * sample.opacity], ground);
  return contrastRatio(ink, ground);
}

/** The texts that do not reach their contrast, one entry each. */
export function contrastFailures(samples: readonly TextSample[]): string[] {
  const found: string[] = [];
  for (const sample of samples) {
    const ratio = textContrast(sample);
    const label = `${sample.item} "${sample.text}"`;
    if (ratio === null) {
      found.push(`${label} has a colour that cannot be read`);
      continue;
    }
    const needed = neededContrast(sample.size, sample.weight);
    if (ratio < needed) found.push(`${label} ${ratio.toFixed(2)}:1, needs ${needed}:1`);
  }
  return found;
}

/** A control or link as the page draws it. */
export type TargetSample = { item: string; width: number; height: number };

/** The least size of a touch target, both ways. */
export const TARGET_PX = 44;

/** The targets smaller than 44 by 44 px, one entry each. */
export function targetFailures(samples: readonly TargetSample[]): string[] {
  return samples
    .filter((s) => s.width < TARGET_PX - 0.5 || s.height < TARGET_PX - 0.5)
    .map((s) => `${s.item} ${Math.round(s.width)}x${Math.round(s.height)}`);
}

/** At most `shown` entries, then how many more. */
export function summary(found: readonly string[], shown = 4): string {
  const more = found.length - shown;
  return found.slice(0, shown).join("; ") + (more > 0 ? `; and ${more} more` : "");
}

/**
 * Run in the page: every drawn text with its colours and every target with its size. A link inside
 * running text is not a target of its own (WCAG 2.5.8 leaves inline links out).
 */
export const SWEEP = `(() => {
  const name = (el) => el.tagName.toLowerCase() + [...el.classList].slice(0, 2).map((c) => "." + c).join("");
  const opaque = (c) => /^rgb\\(/.test(c) || (/^color\\(/.test(c) && !c.includes("/"));
  const out = { texts: [], targets: [] };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue.trim();
    const el = node.parentElement;
    if (!text || !el || el.closest("script, style, noscript, title")) continue;
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: false })) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const r = range.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const cs = getComputedStyle(el);
    let opacity = 1;
    let found = false;
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      opacity *= Number(s.opacity);
      if (!found) {
        layers.push(s.backgroundColor);
        found = opaque(s.backgroundColor);
      }
    }
    out.texts.push({ item: name(el), text: text.slice(0, 24), color: el instanceof SVGElement ? cs.fill : cs.color,
      layers, opacity, size: parseFloat(cs.fontSize), weight: Number(cs.fontWeight) });
  }
  const inline = (el) => {
    if (el.tagName !== "A" || getComputedStyle(el).display !== "inline") return false;
    const block = el.parentElement;
    return block !== null && [...block.childNodes].some((n) => n !== el && n.nodeType === 3 && n.nodeValue.trim() !== "");
  };
  // A control hidden for screen readers only (1 by 1 px) is reached through its label.
  const hidden = (el) => { const r = el.getBoundingClientRect(); return r.width <= 2 && r.height <= 2; };
  const controls = [...document.querySelectorAll("a[href], button, summary, input:not([type=hidden]), select, textarea, [role=button]")];
  const labels = [...document.querySelectorAll("label")].filter((l) => l.control && hidden(l.control));
  for (const el of [...controls.filter((c) => !hidden(c)), ...labels]) {
    if (!el.checkVisibility({ visibilityProperty: true }) || inline(el)) continue;
    // A row whose link covers it with a pseudo-element is a target of the row's size.
    const over = getComputedStyle(el, "::after");
    const covers = over.content !== "none" && over.position === "absolute";
    const own = el.getBoundingClientRect();
    const r = covers ? { width: Math.max(own.width, parseFloat(over.width) || 0), height: Math.max(own.height, parseFloat(over.height) || 0) } : own;
    out.targets.push({ item: name(el) + " '" + (el.textContent.trim() || el.getAttribute("aria-label") || "").slice(0, 20) + "'", width: r.width, height: r.height });
  }
  return out;
})()`;
