// Store failures carry a stable code; the catalogue in src/errors gives cause and fix.

export const STORE_UNREACHABLE = "V100";
export const STORE_NEWER = "V103";
export const STORE_ZONE_UNKNOWN = "V004";
export const STORE_SITE_LISTED = "V104";
export const STORE_BACKUP = "V105";

export type StoreErrorCode =
  | typeof STORE_UNREACHABLE
  | typeof STORE_NEWER
  | typeof STORE_ZONE_UNKNOWN
  | typeof STORE_SITE_LISTED
  | typeof STORE_BACKUP;

/** A store failure. The message names a setting, never its value. */
export class StoreError extends Error {
  override readonly name = "StoreError";
  readonly code: StoreErrorCode;

  constructor(code: StoreErrorCode, message: string) {
    super(`${message} (${code})`);
    this.code = code;
  }
}
