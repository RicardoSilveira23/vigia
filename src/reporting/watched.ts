// The watched paths of the configuration, as Health lists them: the configured pattern and its label.
// The label comes from configuration, never from the store (R52).
import { plain } from "./terms";

export const NO_WATCHED_NOTE =
  "No addresses are watched for this site. Add some under the configuration key watchedPaths.";
export const NO_LONGER_WATCHED = plain("noLongerWatched");

/** A watched path of the configuration: the pattern (`path`, with a trailing `*` for a prefix) and its label. */
export interface WatchedConfig {
  readonly site: string;
  readonly path: string;
  readonly label: string;
}
