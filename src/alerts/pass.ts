// The pass that raises what is due and sends what is owed, every 5 minutes (R453 to R457). It reads
// and writes the store in short steps between the sends and waits for no send while a hit, a page or a
// stop waits for it (R459d). The log gets the kind of an alert and what became of a send: never a
// device, a site or a text (R459).
import type { ErrorCode } from "../errors/catalogue";
import type { Logger } from "../errors/logger";
import { forgetAlerts, type NewAlert, raiseAlert } from "../ingest/alerts";
import { recordOutcome } from "../ingest/devices";
import type { Outcome, PushSender } from "../push";
import { addDays, addedDay, todayIn } from "../reporting/dates";
import { homeView } from "../reporting/queries";
import type { AlertDevice, AlertKind, KeptAlert, Store } from "../store";
import { busyDay, messageText, weeklySummary } from "./message";
import {
  isBusy,
  isOwed,
  isQuiet,
  isWeeklyTime,
  MAX_AGE_MS,
  nextPassIn,
  secondPassIn,
  ttlSeconds,
  usualOf,
  WEEKDAYS_BACK,
} from "./rules";

export interface AlertDeps {
  readonly store: Store;
  /** The instance's; the store must be opened with the same. */
  readonly timeZone: string;
  readonly now: () => number;
  readonly log: Logger;
  /** Makes the sender for a signing key; null without a contact: nothing is raised or sent (R452). */
  readonly sender: ((signingKey: string) => PushSender) | null;
  /** Runs `work` once after `ms`, unless what it gives back is called first. */
  readonly after?: (work: () => void, ms: number) => () => void;
}

export interface Alerts {
  /** Runs a pass now, unless one is running; resolves when its sends have ended. */
  pass(): Promise<void>;
  /** No pass starts and nothing is written from here on. A send on its way is not waited for. */
  stop(): void;
}

/** What became of a send that the store would not take. */
interface Unrecorded {
  readonly device: string;
  readonly tag: string;
  readonly outcome: Outcome;
}

const RAISED: Readonly<Record<AlertKind, string>> = {
  weekly: "notification raised: weekly summary",
  busy: "notification raised: busy day",
};
const ENDED: Readonly<Record<"taken" | "gone", string>> = {
  taken: "notification taken by its push service",
  gone: "device removed: its push service no longer knows it",
};

function timer(work: () => void, ms: number): () => void {
  const id = setTimeout(work, ms);
  return () => clearTimeout(id);
}

/** Runs a pass at once and then every 5 minutes, until stopped. */
export function startAlerts(deps: AlertDeps): Alerts {
  const { store, timeZone, now, log, after = timer } = deps;
  let running = false;
  let stopped = false;
  /** A step of this pass failed: nothing more is sent in it. */
  let failing = false;
  /** That it fails is in the log, until a pass goes well. */
  let said = false;
  let unrecorded: Unrecorded[] = [];
  let made: { readonly key: string; readonly sender: PushSender } | null = null;

  /** Does a step on the store; when it fails, says so once per run of failures. */
  function step<T>(code: ErrorCode, what: string, work: () => T): T | null {
    try {
      return work();
    } catch {
      if (!said) log.fail(code, what);
      said = true;
      failing = true;
      return null;
    }
  }

  /** What is due and was not raised yet, for the kinds some device has on. Reads only. */
  function dueNow(devices: readonly AlertDevice[]): NewAlert[] {
    const found: NewAlert[] = [];
    const at = now();
    const today = todayIn(at, timeZone);
    const sites = store.sites();
    const kept = store.alerts();
    const due = (kind: AlertKind, siteId: number | null) =>
      devices.some((device) => device.since[kind] !== null) &&
      !kept.some((a) => a.kind === kind && a.siteId === siteId && a.day === today);

    if (sites.length > 0 && isWeeklyTime(at, timeZone) && due("weekly", null)) {
      const view = homeView({ store, timeZone, now: at }, { length: "7d" });
      const said = weeklySummary(view, isQuiet(at, timeZone));
      found.push({ ...said, kind: "weekly", siteId: null, day: today, raisedAt: at });
    }
    for (const site of sites) {
      if (!due("busy", site.id)) continue;
      const from = addDays(today, -Math.max(...WEEKDAYS_BACK));
      // The day a site was added is counted only in part, as for a change (R404).
      if (from <= addedDay(site.addedAt, timeZone)) continue;
      const days = store.days({ siteId: site.id, from, to: today });
      const visits = new Map(days.map((day) => [day.day, day.visits]));
      const on = (back: number) => visits.get(addDays(today, -back)) ?? 0;
      const usual = usualOf(WEEKDAYS_BACK.map(on));
      if (usual !== null && isBusy(on(0), usual)) {
        const said = busyDay(site.host, today, on(0), usual);
        found.push({ ...said, kind: "busy", siteId: site.id, day: today, raisedAt: at });
      }
    }
    return found;
  }

  /** The part of a pass before any send; the devices to send to and with what, or null for none. */
  function prepare(): { sender: PushSender; devices: readonly AlertDevice[] } | null {
    const WRITE = "a notification could not be kept";
    // First of all what the store refused before: until it is written nothing is sent (R456).
    const written = step("V101", WRITE, () => {
      while (unrecorded[0] !== undefined) {
        const { device, tag, outcome } = unrecorded[0];
        recordOutcome(store, device, tag, outcome);
        unrecorded = unrecorded.slice(1);
      }
      const at = now();
      forgetAlerts(store, at - MAX_AGE_MS, todayIn(at, timeZone));
      return true;
    });
    if (written === null || deps.sender === null) return null;
    const make = deps.sender;
    const found = step("V102", "what is due for the devices could not be read", () => {
      const devices = store.devices();
      const key = store.signingKey();
      if (devices.length === 0 || key === null) return { none: true } as const;
      if (made?.key !== key) made = { key, sender: make(key) };
      return { none: false, devices, sender: made.sender, due: dueNow(devices) } as const;
    });
    if (found === null || found.none) return null;
    return step("V101", WRITE, () => {
      for (const alert of found.due) {
        if (raiseAlert(store, alert)) log.info(RAISED[alert.kind]);
      }
      return found;
    });
  }

  /** The oldest alert owed to a device that may be sent now, all read anew: a send can last long. */
  function nextFor(
    id: string,
  ): { device: AlertDevice; alert: KeptAlert; ttlSeconds: number } | null {
    const device = store.device(id);
    if (device === null) return null;
    for (const alert of store.alerts()) {
      if (!isOwed(alert, device)) continue;
      const ttl = ttlSeconds(alert.raisedAt, now(), timeZone);
      if (ttl !== null) return { device, alert, ttlSeconds: ttl };
    }
    return null;
  }

  /** Sends a device what it is owed, one after another, until one has to wait for the next pass. */
  async function sendTo(id: string, sender: PushSender): Promise<void> {
    while (!stopped && !failing) {
      const next = step("V102", "what is owed to a device could not be read", () => ({
        found: nextFor(id),
      }));
      if (next === null || next.found === null) return;
      const { device, alert, ttlSeconds: ttl } = next.found;
      const text = messageText(alert, device.origin);
      const outcome = await sender.send(device, { text, tag: alert.tag, ttlSeconds: ttl });
      // Stopped: the store is closed. The message is sent again after the start, under its tag.
      if (stopped) return;
      const record = { device: id, tag: alert.tag, outcome };
      const kept = step("V101", "what became of a notification could not be kept", () => {
        recordOutcome(store, id, alert.tag, outcome);
        return true;
      });
      if (kept === null) unrecorded.push(record);
      if (outcome.result === "taken" || outcome.result === "gone") log.info(ENDED[outcome.result]);
      if (outcome.result === "later") return;
    }
  }

  async function pass(): Promise<void> {
    if (running || stopped) return;
    running = true;
    failing = false;
    try {
      const ready = prepare();
      if (ready !== null) {
        // Side by side, so that one device's silence holds up no other.
        await Promise.all(ready.devices.map(({ id }) => sendTo(id, ready.sender)));
      }
      if (said && !failing && !stopped) {
        said = false;
        log.info("notifications work again");
      }
    } finally {
      running = false;
    }
  }

  let cancel = () => {};
  function schedule(wait: number): void {
    cancel = after(() => {
      schedule(nextPassIn(now()));
      void pass();
    }, wait);
  }
  schedule(secondPassIn(now()));
  void pass();

  return {
    pass,
    stop() {
      stopped = true;
      cancel();
    },
  };
}
