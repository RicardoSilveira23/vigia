// The key of a request (R186): shared by the snapshot and the edge function, so it is pure and
// imports nothing from Bun or Node.

/** The key of the stored "Not found" page. Real keys start with a slash, so it cannot collide. */
export const NOT_FOUND_KEY = "!not-found";

/** Collection status: one stored page, whatever query (`from`, R368) its address carries. */
export const STATUS_PATH = "/status";

/**
 * The path, then `?` and the query parameters sorted by name (equal names keep their order).
 * Collection status is its path alone, so in the demo its back link leads to Sites (R368).
 */
export function requestKey(url: URL): string {
  if (url.pathname === STATUS_PATH) return STATUS_PATH;
  const params = [...url.searchParams].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  if (params.length === 0) return url.pathname;
  return `${url.pathname}?${new URLSearchParams(params).toString()}`;
}
