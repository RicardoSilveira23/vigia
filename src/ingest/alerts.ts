// What is raised for the devices: kept with its text and a random tag before anything is sent (R456).
// Ingest owns every write, so the pass that raises and sends goes through here and `devices.ts`.
import { randomBytes } from "node:crypto";
import type { Alert, Store } from "../store";

export type NewAlert = Omit<Alert, "tag">;

/** Forgets what was raised at `raisedBy` or earlier about a day before `today`. */
export function forgetAlerts(store: Store, raisedBy: number, today: string): void {
  store.dropAlerts(raisedBy, today);
}

/** Keeps an alert under a tag of its own; false when its kind was already raised for its site and day. */
export function raiseAlert(store: Store, alert: NewAlert): boolean {
  return store.addAlert({ ...alert, tag: randomBytes(24).toString("base64url") });
}
