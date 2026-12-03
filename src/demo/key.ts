// The key of a request (R186): shared by the snapshot and the edge function, so it is pure and
// imports nothing from Bun or Node.

/** The key of the stored "Not found" page. Real keys start with a slash, so it cannot collide. */
export const NOT_FOUND_KEY = "!not-found";

/** The path, then `?` and the query parameters sorted by name (equal names keep their order). */
export function requestKey(url: URL): string {
  const params = [...url.searchParams].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  if (params.length === 0) return url.pathname;
  return `${url.pathname}?${new URLSearchParams(params).toString()}`;
}
