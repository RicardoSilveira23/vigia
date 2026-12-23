// R14b, R16a, R22 to R24, I1: whether an accepted hit adds a visit to the site and to the page.
// The visitor key is a keyed hash under a salt that lives for one calendar day in the instance's
// time zone; at the day's end the salt and every key go. The reload guard and the title counts
// live in memory, bounded, and are lost on restart. The address and user agent are only hashed.
import { createHmac } from "node:crypto";
import { localDay } from "../store/days";
import type { CountedHit, Store, TitleChange } from "../store/types";
import type { Clock } from "./clock";
import type { ClassifiedHit } from "./rules";
import { TitleTracker } from "./rules/title";

/** Bytes of the daily salt (R23). */
export const SALT_BYTES = 32;
/** A second hit on the same page by the same visitor within this many ms adds no page view (R14b). */
export const RELOAD_MS = 10_000;
/** At most this many (visitor, page) pairs are remembered for the reload guard. */
export const RELOAD_LIMIT = 10_000;
/** The name a hit without a referrer or a campaign is counted under. */
export const NO_NAME = "";

/** What the visit counter needs of the store. */
export type VisitStore = Pick<Store, "daySalt" | "startDay" | "isSeen">;

export interface VisitDeps {
  readonly store: VisitStore;
  readonly clock: Clock;
  /** IANA time zone the day is cut in (R24). */
  readonly timeZone: string;
  /** Source of a new day's salt; random by default. */
  readonly newSalt?: () => Uint8Array;
}

/**
 * The site a hit is counted for. Its host and the time it was added go into the visitor key with
 * its id: a site id can be given again after a removal, and a site removed and added again starts
 * with no visitors, so neither may meet a key of the site it replaces.
 */
export interface CountedSite {
  readonly id: number;
  readonly host: string;
  readonly addedAt: number;
}

/** One string per site identity (id, host, time added), for keys held in memory. */
export function siteIdentity(site: CountedSite): string {
  return JSON.stringify([site.id, site.host, site.addedAt]);
}

/** The request facts the key is made of; used in memory only. */
export interface Visitor {
  readonly address: string;
  readonly userAgent: string | null | undefined;
}

export type VisitResult =
  | {
      readonly ok: true;
      readonly hit: CountedHit;
      /** A title to write for the page, or null when the stored one stays. */
      readonly title: TitleChange | null;
    }
  | { readonly ok: false; readonly reason: "reload" };

function randomSalt(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(SALT_BYTES));
}

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("hex");
}

export class Visits {
  private readonly store: VisitStore;
  private readonly clock: Clock;
  private readonly timeZone: string;
  private readonly newSalt: () => Uint8Array;
  private readonly titles = new TitleTracker();
  private day = "";
  private salt: Uint8Array = new Uint8Array(0);
  /** Keys handed out today and not yet taken for a batch, by hex. */
  private pending = new Map<string, Uint8Array>();
  /** Last counted view of each (visitor, page) key, oldest first. */
  private lastView = new Map<string, number>();

  constructor(deps: VisitDeps) {
    this.store = deps.store;
    this.clock = deps.clock;
    this.timeZone = deps.timeZone;
    this.newSalt = deps.newSalt ?? randomSalt;
  }

  /**
   * Makes sure the current day has its salt: reuses the stored one after a restart, else starts
   * the day, which deletes the earlier salt and every seen key. Call at start and after each
   * local midnight, so yesterday's salt goes even when no hit comes. Returns the day.
   */
  startToday(): string {
    const day = localDay(this.clock.now(), this.timeZone);
    // A clock stepped back across midnight keeps the later day rather than reopening an old one.
    if (day <= this.day) return this.day;
    let salt = this.store.daySalt(day);
    if (salt === null) {
      salt = this.newSalt();
      if (salt.byteLength !== SALT_BYTES) throw new RangeError("a day's salt must be 32 bytes");
      this.store.startDay(day, salt);
    }
    this.day = day;
    this.salt = salt;
    this.pending = new Map();
    this.lastView = new Map();
    return day;
  }

  /** The day the salt and the pending keys belong to; empty before the first start. */
  get currentDay(): string {
    return this.day;
  }

  /** Counts one classified hit of a site; a reload of the same page within 10 s is dropped. */
  count(counted: CountedSite, hit: ClassifiedHit, visitor: Visitor): VisitResult {
    this.startToday();
    const at = this.clock.now();
    const siteId = counted.id;
    const parts = [visitor.address, visitor.userAgent ?? "", siteId, counted.host, counted.addedAt];
    const siteKey = this.key(JSON.stringify(parts));
    const pageKey = this.key(JSON.stringify([...parts, hit.path]));
    const page = hex(pageKey);

    const last = this.lastView.get(page);
    if (last !== undefined && at - last >= 0 && at - last < RELOAD_MS) {
      return { ok: false, reason: "reload" };
    }
    // Both reads come first: if the store fails, nothing of this hit is remembered or pending.
    const site = hex(siteKey);
    const siteVisit = this.isNew(siteKey, site);
    const pageVisit = this.isNew(pageKey, page);
    this.remember(page, at);
    if (siteVisit) this.pending.set(site, siteKey);
    if (pageVisit) this.pending.set(page, pageKey);
    const newTitle = this.titles.record(`${siteIdentity(counted)}\u0000${hit.path}`, hit.title);
    return {
      ok: true,
      hit: {
        siteId,
        at,
        siteVisit,
        pageVisit,
        page: hit.path,
        referrer: hit.referrer ?? NO_NAME,
        campaign: hit.campaign ?? NO_NAME,
        browser: hit.browser,
        system: hit.system,
        size: hit.size,
        country: hit.country,
        pairs: {
          referrer: hit.pairReferrer ?? NO_NAME,
          campaign: hit.campaign,
          country: hit.country,
        },
      },
      title: newTitle === null ? null : { siteId, page: hit.path, title: newTitle },
    };
  }

  /**
   * The seen keys of the current day handed out since the last call, for the next batch. Keys
   * of a day that has ended are never returned. Apply the batch before the next `count`.
   */
  takeSeen(): Uint8Array[] {
    const keys = [...this.pending.values()];
    this.pending = new Map();
    return keys;
  }

  private key(text: string): Uint8Array {
    return new Uint8Array(createHmac("sha256", this.salt).update(text).digest());
  }

  private isNew(key: Uint8Array, id: string): boolean {
    return !this.pending.has(id) && !this.store.isSeen(key);
  }

  private remember(page: string, at: number): void {
    this.lastView.delete(page);
    for (const [oldest, time] of this.lastView) {
      if (at - time < RELOAD_MS && this.lastView.size < RELOAD_LIMIT) break;
      this.lastView.delete(oldest);
    }
    this.lastView.set(page, at);
  }
}
