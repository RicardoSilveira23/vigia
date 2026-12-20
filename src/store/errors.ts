// Store failures carry a stable code; the catalogue in src/errors gives cause and fix.

export const STORE_NEWER = "V101";
export const STORE_ZONE_UNKNOWN = "V102";
export const STORE_SITE_LISTED = "V103";

export type StoreErrorCode =
  | typeof STORE_NEWER
  | typeof STORE_ZONE_UNKNOWN
  | typeof STORE_SITE_LISTED;

/** A store failure. The message names a setting, never its value. */
export class StoreError extends Error {
  override readonly name = "StoreError";
  readonly code: StoreErrorCode;

  constructor(code: StoreErrorCode, message: string) {
    super(`${message} (${code})`);
    this.code = code;
  }
}
