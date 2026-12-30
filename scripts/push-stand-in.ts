// A stand-in for the browser's push calls, for the checks and pictures of the notification switches: a
// headless browser has no push service, and none of the real ones may be used. The service worker,
// its registration and the page's requests stay real.

import type { Page } from "./browser";

/**
 * Run in the page. What it keeps is in localStorage, so it lasts over a load: `standin` holds the
 * permission, what the reader answers, and the subscription. `window.__push` counts the calls.
 */
export const PUSH_STAND_IN = `(() => {
  if (window.__push || !window.PushManager) return;
  const read = () => JSON.parse(localStorage.getItem("standin") || "{}");
  const write = (part) => localStorage.setItem("standin", JSON.stringify({ ...read(), ...part }));
  const text = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  window.__push = { asked: 0, subscribed: [], write, read };
  const own = () => {
    const kept = read().subscription;
    if (!kept) return null;
    const { endpoint, p256dh, auth } = kept;
    return { endpoint, toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh, auth } }),
      unsubscribe: async () => { write({ subscription: null }); return true; } };
  };
  Object.defineProperty(Notification, "permission", { configurable: true, get: () => read().permission || "default" });
  Notification.requestPermission = async () => {
    window.__push.asked += 1;
    window.__push.gesture = navigator.userActivation.isActive;
    if (read().waits) await new Promise((done) => { window.__push.answer = done; });
    write({ permission: read().answer || "granted" });
    return Notification.permission;
  };
  PushManager.prototype.getSubscription = async () => own();
  PushManager.prototype.subscribe = async (options) => {
    if (Notification.permission !== "granted") throw new DOMException("no", "NotAllowedError");
    if (read().subscription) throw new DOMException("already", "InvalidStateError");
    if (read().late) {
      await new Promise((done) => { window.__push.give = done; });
      // A browser has one subscription: one made meanwhile is the same.
      if (read().subscription) return own();
    }
    if (read().fails) throw new DOMException("no push service", "AbortError");
    window.__push.subscribed.push({ visible: options.userVisibleOnly, key: text(options.applicationServerKey) });
    const next = read().next;
    if (next) { write({ next: null, subscription: next }); return own(); }
    const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const id = text(crypto.getRandomValues(new Uint8Array(12)));
    write({ subscription: { endpoint: (read().service || "https://fcm.googleapis.com/fcm/send/") + id,
      p256dh: text(await crypto.subtle.exportKey("raw", pair.publicKey)),
      auth: text(crypto.getRandomValues(new Uint8Array(16))) } });
    return own();
  };
})()`;

/** Waits until the switches of Settings say how they stand: the script has drawn them. */
export async function drawnSwitches(page: Page): Promise<void> {
  await page.waitFor(
    `document.querySelector("#notifications [data-kind][aria-busy]") !== null`,
    "the switches to be drawn",
  );
}
