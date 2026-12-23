// The Notifications row at the foot of Home (R451, R452, P7): a switch per kind for this device.
// Written hidden with its switches off: the script shows it and sets them, as only the browser knows
// whether this device has notifications. Text in, escaped HTML out; no I/O.
import type { AlertKind } from "../../store";
import { type Html, html } from "../ui/html";
import { icon } from "../ui/icons";

const KINDS: readonly (readonly [AlertKind, string])[] = [
  ["weekly", "Weekly summary"],
  ["busy", "Busy day"],
];

const WHEN =
  "Weekly summary comes on Sunday at 19:00. Busy day comes when a site passes 3 times its usual. Nothing comes between 22:00 and 08:00.";

export interface NotificationsRow {
  /** Sample data: there is nothing to tell anyone. */
  readonly preview: boolean;
  readonly pushContact: boolean;
}

/** Why no notification can come, as far as the server knows; the script knows the rest (R452). */
function offReason({ preview, pushContact }: NotificationsRow): string | null {
  if (preview) return "This is sample data, so no notifications come.";
  if (!pushContact) return "No contact is set. Set VIGIA_PUSH_CONTACT, then restart Vigia.";
  return null;
}

export function notificationsRow(options: NotificationsRow): Html {
  const reason = offReason(options);
  const switches = KINDS.map(
    ([kind, name]) =>
      html`<li><span>${name}</span><button type="button" role="switch" class="sw" data-kind="${kind}" aria-checked="false" aria-label="${name}" disabled></button></li>`,
  );
  return html`<section class="card tools home-tools" id="notifications" aria-label="Notifications"${reason === null ? "" : html` data-off`} hidden><details class="tool"><summary class="sbrow"><span class="sbt"><strong class="sbt-n">Notifications</strong><small class="sbt-d">On this device</small></span><span class="lnk"><span class="t-shut">Show</span><span class="t-open">Hide</span></span></summary><div class="sbbody"><ul class="sws">${switches}</ul><div role="status"><p class="err" hidden>${icon("alert", "i-xs")}<span></span></p></div><p class="pnote">${reason ?? WHEN}</p></div></details></section>`;
}
