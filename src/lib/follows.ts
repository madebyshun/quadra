/**
 * The wallets this browser follows (2026-12-09), kept on this device, no account. A display
 * preference like the watchlist: an unreadable record is an empty list, and every entry is
 * re-checked as a lowercase address so nothing odd reaches a URL.
 *
 * `FOLLOWS_KEY` is a frozen identifier (tests/brand.test.ts): written out, never templated.
 */
export const FOLLOWS_KEY = "quadra.follows.v1";
/** The most wallets one browser follows. */
export const FOLLOWS_MAX = 100;

const ADDRESS = /^0x[0-9a-f]{40}$/;

export function loadFollows(storage: Storage = localStorage): string[] {
  try {
    const list = JSON.parse(storage.getItem(FOLLOWS_KEY) ?? "[]") as unknown;
    if (!Array.isArray(list)) return [];
    return [...new Set(list.filter((a): a is string => typeof a === "string").map((a) => a.toLowerCase()).filter((a) => ADDRESS.test(a)))].slice(0, FOLLOWS_MAX);
  } catch {
    return [];
  }
}

/** Follow or unfollow `address`; the new list, saved. */
export function toggleFollow(address: string, storage: Storage = localStorage): string[] {
  const a = address.toLowerCase();
  const now = loadFollows(storage);
  const next = now.includes(a) ? now.filter((x) => x !== a) : [a, ...now].slice(0, FOLLOWS_MAX);
  storage.setItem(FOLLOWS_KEY, JSON.stringify(next));
  return next;
}
