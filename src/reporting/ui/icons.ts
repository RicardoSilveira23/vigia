// The icon set: outline on a 24-unit grid, stroke 1.8, round ends and joins (set in app.css),
// and the mark. Colours come from the style sheet, never from here.
import { type Html, trusted } from "./html";

const PATHS = {
  // the four places of the navigation
  dial: '<circle cx="12" cy="12" r="8.6"/><path d="M12 12l3.6-3.4"/><path d="M12 3.4v1.8M20.6 12h-1.8M3.4 12h1.8"/>',
  from: '<path d="M3.5 5.5c5.5 0 5 6.5 10.5 6.5h6M3.5 18.5c5.5 0 5-6.5 10.5-6.5M3.5 12h10.5"/><path d="M17.2 8.8l3.3 3.2-3.3 3.2"/>',
  page: '<path d="M6 4.8A1.8 1.8 0 0 1 7.8 3h5.7L18 7.5v11.7a1.8 1.8 0 0 1-1.8 1.8H7.8A1.8 1.8 0 0 1 6 19.2z"/><path d="M13 3.3V8h4.7M9 12.5h6M9 16h4"/>',
  set: '<path d="M4 7.5h8M18 7.5h2M4 16.5h2M12 16.5h8"/><circle cx="15" cy="7.5" r="2.6"/><circle cx="9" cy="16.5" r="2.6"/>',
  left: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
  right: '<path d="M9.5 5.5L16 12l-6.5 6.5"/>',
  down: '<path d="M7 10l5 5 5-5"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  sort: '<path d="M5 7.5h14M7.5 12h9M10 16.5h4"/>',
  globe:
    '<circle cx="12" cy="12" r="8.3"/><path d="M3.7 12h16.6M12 3.7c-4.3 4.8-4.3 11.8 0 16.6M12 3.7c4.3 4.8 4.3 11.8 0 16.6"/>',
  check: '<path d="M5.5 12.5l4.2 4.2 8.8-9.2"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5V7A2.5 2.5 0 0 0 13 4.5H7A2.5 2.5 0 0 0 4.5 7v6A2.5 2.5 0 0 0 7 15.5h1.5"/>',
  trash:
    '<path d="M5 7.5h14M9.5 7.5V5.8A1.3 1.3 0 0 1 10.8 4.5h2.4a1.3 1.3 0 0 1 1.3 1.3v1.7M7 7.5l.8 10.7a1.5 1.5 0 0 0 1.5 1.3h5.4a1.5 1.5 0 0 0 1.5-1.3L17 7.5"/>',
  note: '<path d="M6 20V5M6 5.5h11l-2.5 3.7L17 13H6"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5"/><path d="M12 16h.01"/>',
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
