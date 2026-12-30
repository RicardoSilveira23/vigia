// Turning notifications on and off for a device (R451, R459 to R459f). Ingest owns every write, so
// the dashboard and the sender go through here. Nothing here writes a log line: an endpoint, a key
// or an id must be in none.
import { createHash, randomBytes } from "node:crypto";
import { createSigningKey, endpointOf, type Outcome, publicKeyFor, validKeys } from "../push";
import type { AlertDevice, AlertKind, SendResult, Store } from "../store";

/** The most devices kept (R459). */
export const MAX_DEVICES = 10;

/** SHA-256 in base64url: what the store keeps of an id, and what is told of an endpoint. */
export const digestOf = (text: string) => createHash("sha256").update(text).digest("base64url");

/** The id a device keeps: 24 random bytes in base64url. */
const ID = /^[A-Za-z0-9_-]{32}$/;

/** What a device sends of itself when its first kind is switched on. */
export interface NewDevice {
  /** The id it made for itself; without one it gets one made here. */
  readonly id?: string | null;
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
  /** An origin of the dashboard, checked by the caller (R459e). */
  readonly origin: string;
  readonly kind: AlertKind;
  /** The id it had before, if any: that device goes. */
  readonly replaces: string | null;
}

/** `id` is for the device alone; the store holds its digest. */
export type AddDeviceResult =
  | { readonly ok: true; readonly id: string }
  | { readonly ok: false; readonly error: "id" | "address" | "keys" | "full" };

/** The public key a browser subscribes with; makes the instance's signing key the first time. */
export function subscribeKey(store: Store): string {
  return publicKeyFor(store.signingKey() ?? store.keepSigningKey(createSigningKey()));
}

/** Adds a device with one kind on, or says why not; nothing changes then. */
export function addDevice(store: Store, device: NewDevice, now: number): AddDeviceResult {
  const { endpoint, p256dh, auth, origin, kind, replaces } = device;
  const id = device.id ?? randomBytes(24).toString("base64url");
  if (!ID.test(id)) return { ok: false, error: "id" };
  if (endpointOf(endpoint) === null) return { ok: false, error: "address" };
  if (!validKeys({ p256dh, auth })) return { ok: false, error: "keys" };
  const added = store.addDevice(
    {
      id: digestOf(id),
      endpoint,
      p256dh,
      auth,
      origin,
      addedAt: now,
      since: { weekly: null, busy: null, [kind]: now },
      lastSend: null,
    },
    replaces === null ? null : digestOf(replaces),
    MAX_DEVICES,
  );
  return added ? { ok: true, id } : { ok: false, error: "full" };
}

/** The device that keeps this id, or null. */
export function deviceOf(store: Store, id: string): AlertDevice | null {
  return ID.test(id) ? store.device(digestOf(id)) : null;
}

/**
 * Switches a kind on or off for the device that keeps this id; the last one off removes it (R451).
 * False when there is no such device.
 */
export function switchKind(
  store: Store,
  id: string,
  kind: AlertKind,
  on: boolean,
  now: number,
): boolean {
  return ID.test(id) && store.switchDevice(digestOf(id), kind, on ? now : null);
}

const RESULTS: Readonly<Record<Exclude<Outcome["result"], "gone">, SendResult>> = {
  taken: "taken",
  later: "unanswered",
  refused: "refused",
};

/**
 * Notes what became of the alert `tag` sent to a device, in one transaction. It is done unless it is
 * to be sent again; a device the push service no longer knows goes (R456, R457).
 */
export function recordOutcome(store: Store, id: string, tag: string, outcome: Outcome): void {
  if (outcome.result === "gone") store.removeDevice(id);
  else store.recordSend(id, RESULTS[outcome.result], outcome.result === "later" ? null : tag);
}
