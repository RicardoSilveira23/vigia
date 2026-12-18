// The manifest a snapshot ends with (R186, R187). Types only: the edge function imports it.

export const MANIFEST_FILE = "manifest.json";
/** The folder of body files under the snapshot directory. */
export const BODY_DIR = "b";

/** The headers R187 records, when the response carried them, and a CSV's file name. */
export type RecordedHeaders = Partial<
  Record<
    | "Content-Type"
    | "Content-Security-Policy"
    | "Referrer-Policy"
    | "X-Content-Type-Options"
    | "Location"
    | "Content-Disposition"
    | "Cache-Control",
    string
  >
>;

export interface ManifestEntry {
  readonly status: number;
  readonly headers: RecordedHeaders;
  /**
   * Paths relative to the snapshot directory. `light` and `dark` exist only for HTML. The `line`
   * files (R312) exist only for a view that draws a count chart: the same view for a reader who
   * picked the line, with no theme pick, light and dark.
   */
  readonly files: {
    readonly none: string;
    readonly light?: string;
    readonly dark?: string;
    readonly line?: string;
    readonly lightLine?: string;
    readonly darkLine?: string;
  };
}

export interface Manifest {
  readonly version: 1;
  /** By request key (`requestKey`, or `NOT_FOUND_KEY`). */
  readonly entries: Record<string, ManifestEntry>;
}
