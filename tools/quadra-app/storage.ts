/**
 * Storage for a card that may have none. MEASURED 2026-12-02 in a host harness: inside an iframe sandboxed
 * WITHOUT `allow-same-origin`, reading `window.localStorage` throws a SecurityError, and WalletConnect's code
 * touches it while it loads, so the whole card died before it drew a pixel. With the flag, it ran.
 *
 * This module is imported FIRST (ES modules run in import order), so an opaque origin gets an in-memory
 * `localStorage` before WalletConnect looks, and the client is handed an in-memory key-value store. A
 * pairing then lives as long as the card does, which is all it needs: it signs what is on screen and ends.
 */
const memory = new Map<string, string>();

const memoryStorage: Storage = {
  get length() {
    return memory.size;
  },
  clear: () => memory.clear(),
  getItem: (k) => memory.get(k) ?? null,
  key: (i) => [...memory.keys()][i] ?? null,
  removeItem: (k) => void memory.delete(k),
  setItem: (k, v) => void memory.set(k, String(v)),
};

let usable = false;
try {
  const ls = window.localStorage;
  ls.setItem("__probe", "1");
  ls.removeItem("__probe");
  usable = true;
} catch {
  try {
    Object.defineProperty(window, "localStorage", { configurable: true, value: memoryStorage });
  } catch {
    // nothing more to do: the key-value store below does not depend on it
  }
}
export const persistent = usable;

/** WalletConnect's IKeyValueStorage, in memory. */
const kv = new Map<string, unknown>();
export const memoryKeyValue = {
  getKeys: async () => [...kv.keys()],
  getEntries: async <T = unknown>() => [...kv.entries()] as [string, T][],
  getItem: async <T = unknown>(key: string) => kv.get(key) as T | undefined,
  setItem: async <T = unknown>(key: string, value: T) => void kv.set(key, value),
  removeItem: async (key: string) => void kv.delete(key),
};
