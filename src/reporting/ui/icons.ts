// The icon set: outline on a 24-unit grid, stroke 1.5, round ends and joins (set in app.css),
// and the mark. Colours come from the style sheet, never from here.
import { type Html, trusted } from "./html";

const PATHS = {
  left: '<path d="M15 18l-6-6 6-6"/>',
  right: '<path d="M9 6l6 6-6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  back: '<path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  rise: '<path d="M7 17L17 7"/><path d="M8 7h9v9"/>',
  fall: '<path d="M7 7l10 10"/><path d="M17 8v9H8"/>',
  flat: '<path d="M5 12h14"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="1"/><path d="M5 15V5a1 1 0 0 1 1-1h9"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5"/><path d="M12 16h.01"/>',
  home: '<path d="M4.5 10.3 12 4.5l7.5 5.8V19a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1z"/><path d="M10 20v-5.2h4V20"/>',
  pages:
    '<path d="M14 3.5H7a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7.5z"/><path d="M14 3.5v4h4"/><path d="M9.5 12.5h5M9.5 16h5"/>',
  add: '<circle cx="12" cy="12" r="8.5"/><path d="M12 8.5v7M8.5 12h7"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
} as const;

export type IconName = keyof typeof PATHS;
export const ICON_NAMES = Object.keys(PATHS) as IconName[];

/** One icon, hidden from assistive technology (the control it sits in carries the name). */
export function icon(name: IconName, className = ""): Html {
  const cls = className === "" ? "i" : `i ${className}`;
  return trusted(`<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name]}</svg>`);
}

/** The mark: a brass porthole ring with four rivets and a rising line in the text colour. */
export const MARK = trusted(
  '<svg class="mark" viewBox="0 0 24 24" aria-hidden="true">' +
    '<circle class="ring" cx="12" cy="12" r="9.2"/>' +
    '<circle class="rivet" cx="12" cy="3.9" r=".8"/><circle class="rivet" cx="12" cy="20.1" r=".8"/>' +
    '<circle class="rivet" cx="3.9" cy="12" r=".8"/><circle class="rivet" cx="20.1" cy="12" r=".8"/>' +
    '<path class="line" d="M6.6 15.6l3-2.9 2.5 1.5 5-5.4"/></svg>',
);
