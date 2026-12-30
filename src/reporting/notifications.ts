// The Notifications row's requests (R451, R459b, R459e, R459f): what a post asks for, and the answer.
// Every answer is JSON that names at most a reason: never an endpoint, a device's key or its id
// again. The checks on the host, the origin and the size of a request have run before.
import type { Logger } from "../errors/logger";
import { addDevice, deviceOf, digestOf, subscribeKey, switchKind } from "../ingest/devices";
import { ALERT_KINDS, type AlertKind, type Store } from "../store";

/** Where a device reads its switches. The posts below are under it. */
export const NOTIFICATIONS = "/notifications";
/** Carries a device's id on a read: an address would leave it in a proxy's log. */
export const DEVICE_HEADER = "x-vigia-device";

const ACTIONS = ["key", "add", "switch"] as const;
export type NotificationAction = (typeof ACTIONS)[number];

/** What a post to `/notifications/<action>` asks for; null for any other address. */
export function notificationAction(pathname: string): NotificationAction | null {
  return ACTIONS.find((action) => pathname === `${NOTIFICATIONS}/${action}`) ?? null;
}

export interface Reply {
  readonly status: number;
  readonly body: Readonly<Record<string, unknown>>;
}

export interface NotificationDeps {
  readonly store: Store;
  readonly log: Logger;
  readonly now: () => number;
  /** False without a contact, and on sample data: no key is made and no device is added (R452). */
  readonly on: boolean;
}

/** The fields of a JSON object, or null for anything else. */
export function fieldsOf(text: string): Readonly<Record<string, unknown>> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const kindOf = (value: unknown): AlertKind | undefined => ALERT_KINDS.find((k) => k === value);

const refuse = (status: number, error: string): Reply => ({ status, body: { error } });

/** What a device may know of itself (R459f), or 404 when no device keeps this id. */
export function deviceState(store: Store, id: string): Reply {
  const device = deviceOf(store, id);
  if (device === null) return refuse(404, "unknown");
  const { since, endpoint, lastSend } = device;
  return {
    status: 200,
    body: {
      weekly: since.weekly !== null,
      busy: since.busy !== null,
      digest: digestOf(endpoint),
      last: lastSend,
    },
  };
}

/** Carries out a post. `originOf` gives the origin the device names when it is the dashboard's own. */
export function notify(
  deps: NotificationDeps,
  action: NotificationAction,
  fields: Readonly<Record<string, unknown>>,
  originOf: (text: string) => string | null,
): Reply {
  const { store, log } = deps;
  if (action === "switch") {
    const { id, on } = fields;
    const kind = kindOf(fields.kind);
    if (typeof id !== "string" || typeof on !== "boolean" || kind === undefined) {
      return refuse(400, "request");
    }
    if (!switchKind(store, id, kind, on, deps.now())) return refuse(404, "unknown");
    if (deviceOf(store, id) !== null) return deviceState(store, id);
    log.info("device removed");
    return { status: 200, body: { weekly: false, busy: false } };
  }
  if (!deps.on) return refuse(409, "off");
  if (action === "key") return { status: 200, body: { key: subscribeKey(store) } };
  const { id = null, endpoint, p256dh, auth, origin, replaces = null } = fields;
  const kind = kindOf(fields.kind);
  if (
    typeof endpoint !== "string" ||
    typeof p256dh !== "string" ||
    typeof auth !== "string" ||
    typeof origin !== "string" ||
    (id !== null && typeof id !== "string") ||
    (replaces !== null && typeof replaces !== "string") ||
    kind === undefined
  ) {
    return refuse(400, "request");
  }
  const from = originOf(origin);
  if (from === null) return refuse(422, "origin");
  const device = { id, endpoint, p256dh, auth, origin: from, kind, replaces };
  const added = addDevice(store, device, deps.now());
  if (!added.ok) return refuse(added.error === "full" ? 409 : 422, added.error);
  log.info("device added");
  return { status: 201, body: { id: added.id } };
}
