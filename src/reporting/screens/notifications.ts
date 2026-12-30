// The notifications of Settings (R451, R452, R544a): a switch per kind for this device, and one sentence
// under them. Written with its switches off: only the browser knows whether this device has
// notifications, so the script sets them and shows the section. Text in, escaped HTML out; no I/O.
import type { AlertKind } from "../../store";
import { type Html, html } from "../ui/html";
import { section } from "../ui/shell";

const KINDS: readonly (readonly [AlertKind, string, string])[] = [
  ["weekly", "Weekly summary", "Your week in visits, Sunday at 19:00"],
  ["busy", "Busy day", "When a site has 3 times its usual visits"],
];

const WHEN = "Sent to this device, never between 22:00 and 08:00.";

export interface NotificationsOptions {
  /** Sample data: there is nothing to tell anyone. */
  readonly preview: boolean;
  readonly pushContact: boolean;
}

/** Why no notification can come, as far as the server knows; the script knows the rest (R452). */
function offReason({ preview, pushContact }: NotificationsOptions): string | null {
  if (preview) return "This is sample data, so no notifications come.";
  if (!pushContact) return "No contact is set. Set VIGIA_PUSH_CONTACT, then restart Vigia.";
  return null;
}

/** The sentence says when they come, or in its place why they cannot and what failed (R544a). */
export function notificationsSection(options: NotificationsOptions): Html {
  const reason = offReason(options);
  const rows = KINDS.map(
    ([kind, name, when]) =>
      html`<div class="item"><span class="nm"><strong id="notify-${kind}">${name}</strong><small id="notify-${kind}-when">${when}</small></span><button type="button" role="switch" class="toggle" data-kind="${kind}" aria-checked="false" aria-labelledby="notify-${kind}" aria-describedby="notify-${kind}-when" disabled></button></div>`,
  );
  return section({
    part: "notifications",
    scripted: true,
    head: { title: "Notifications" },
    body: html`<div id="notifications"${reason === null ? "" : html` data-off`}>${rows}<p class="empty-list" role="status">${reason ?? WHEN}</p></div>`,
  });
}
