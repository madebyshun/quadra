import { hasAddressShape, toChecksumAddress } from "@/lib/address";
import { CONTRACTS } from "@/config/chain";
import { BLOCKSCOUT } from "@/skills/blockscout";
import { isObj, listOf, numOf, strOf } from "@/skills/json";
import { LAUNCHED_TOPIC } from "@/skills/launchpad";
import { INDEXER_PATH } from "@/server/indexerPath";

/**
 * The browser's half of the launchpad index (`server/indexer.ts`): every launch on this app's
 * factories with its trades, volume and 24h figures, read from one route on this app's server.
 *
 * 🔴 The dev server's SPA fallback answers a route nobody mounted with `index.html` and HTTP 200
 * (MEASURED — CLAUDE.md, "A dev server's SPA fallback…"), and a static host does the same. So "the
 * route is absent" is recognised by the body not being JSON, not by the status, and is said as
 * such — never as "no coins", which would read as an empty launchpad.
 */

/** The header this app's own server routes require — against another site spending them. */
const SERVER_HEADER = "x-quadra";

export const INDEXER_ABSENT = "The launchpad indexer is not running here — this build has no server for it.";

export type IndexedCoin = {
  readonly token: string;
  readonly factory: string;
  readonly creator: string;
  readonly poolId: string;
  readonly launchBlock: number;
  /** unix seconds */
  readonly launchedAt: number;
  readonly launchTx: string;
  readonly name: string | null;
  readonly symbol: string | null;
  /** `null` while the index has not read the launch's pair yet */
  readonly quote: string | null;
  readonly quoteSymbol: string | null;
  readonly quoteDecimals: number | null;
  /** the coin's fee in basis points (100 = 1%, 300 = 3%) — `null` when the index has not read it */
  readonly feeBps: number | null;
  /** a v3 coin's anti-sniper opening: the fee at its first second, in basis points, and how long it fell — `null` on v1/v2 */
  readonly opening: { readonly fromBps: number; readonly seconds: number } | null;
  /** a v3 coin's approved referrer (its fees split 80 / 5 / ~15) — `null` for none, and on v1/v2 */
  readonly referrer: string | null;
  /** a v4 coin's routes for the creator's 80%, in bps of it — `null` on v1..v3 and while unread */
  readonly routes: { readonly burnBps: number; readonly rewardsBps: number; readonly walletBps: number } | null;
  /** whole quote units per whole token at the last trade — `null` before the first one */
  readonly price: number | null;
  readonly mcapInQuote: number | null;
  readonly trades: number;
  readonly buys: number | null;
  readonly sells: number | null;
  readonly volume: number | null;
  readonly trades24h: number;
  readonly buys24h: number | null;
  readonly sells24h: number | null;
  readonly volume24h: number | null;
  /** a floor while `tradersPending24h` is above 0 */
  readonly traders24h: number;
  readonly tradersPending24h: number;
  readonly firstTradeAt: number | null;
  readonly lastTradeAt: number | null;
};

export type IndexedCreator = { readonly creator: string; readonly launches: number; readonly tokens: readonly string[] };

export type LaunchpadIndex = {
  readonly syncedTo: number;
  /** blocks the index is behind the chain's head — `null` when the head could not be read */
  readonly behind: number | null;
  /** why the last read of the chain stopped, when it did */
  readonly error: string | null;
  readonly coins: readonly IndexedCoin[];
  readonly creators: readonly IndexedCreator[];
  /** newest launches and trades, newest first — empty from a server that does not send them */
  readonly activity: readonly IndexedActivity[];
};

export type IndexedActivity = {
  readonly kind: "launch" | "buy" | "sell";
  readonly at: number;
  readonly tx: string;
  readonly token: string;
  readonly symbol: string | null;
  readonly quoteSymbol: string | null;
  readonly quote: number | null;
  readonly who: string | null;
};

function activityOf(v: unknown): IndexedActivity | null {
  if (!isObj(v)) return null;
  const kind = v.kind === "launch" || v.kind === "buy" || v.kind === "sell" ? v.kind : null;
  const token = addr(v.token);
  const at = numOf(v.at);
  const tx = strOf(v.tx);
  if (!kind || !token || at === null || !tx) return null;
  return { kind, at, tx, token, symbol: strOf(v.symbol), quoteSymbol: strOf(v.quoteSymbol), quote: numOf(v.quote), who: addr(v.who) };
}

const addr = (v: unknown): string | null => {
  const s = strOf(v);
  return s !== null && hasAddressShape(s) ? toChecksumAddress(s) : null;
};
const count = (v: unknown): number => Math.max(0, numOf(v) ?? 0);
function openingOf(v: unknown): IndexedCoin["opening"] {
  const fromBps = isObj(v) ? numOf(v.fromBps) : null;
  const seconds = isObj(v) ? numOf(v.seconds) : null;
  return fromBps === null || seconds === null ? null : { fromBps, seconds };
}

function routesOf(v: unknown): IndexedCoin["routes"] {
  if (!isObj(v)) return null;
  const [burnBps, rewardsBps, walletBps] = [numOf(v.burnBps), numOf(v.rewardsBps), numOf(v.walletBps)];
  return burnBps === null || rewardsBps === null || walletBps === null ? null : { burnBps, rewardsBps, walletBps };
}

function coinOf(v: unknown): IndexedCoin | null {
  if (!isObj(v)) return null;
  const token = addr(v.token);
  const factory = addr(v.factory);
  const creator = addr(v.creator);
  const launchBlock = numOf(v.launchBlock);
  const launchedAt = numOf(v.launchedAt);
  if (!token || !factory || !creator || launchBlock === null || launchedAt === null) return null;
  return {
    token,
    factory,
    creator,
    poolId: strOf(v.poolId) ?? "",
    launchBlock,
    launchedAt,
    launchTx: strOf(v.launchTx) ?? "",
    name: strOf(v.name),
    symbol: strOf(v.symbol),
    quote: addr(v.quote),
    quoteSymbol: strOf(v.quoteSymbol),
    quoteDecimals: numOf(v.quoteDecimals),
    feeBps: numOf(v.feeBps),
    opening: openingOf(v.opening),
    referrer: addr(v.referrer),
    routes: routesOf(v.build),
    price: numOf(v.price),
    mcapInQuote: numOf(v.mcapInQuote),
    trades: count(v.trades),
    buys: numOf(v.buys),
    sells: numOf(v.sells),
    volume: numOf(v.volume),
    trades24h: count(v.trades24h),
    buys24h: numOf(v.buys24h),
    sells24h: numOf(v.sells24h),
    volume24h: numOf(v.volume24h),
    traders24h: count(v.traders24h),
    tradersPending24h: count(v.tradersPending24h),
    firstTradeAt: numOf(v.firstTradeAt),
    lastTradeAt: numOf(v.lastTradeAt),
  };
}

function creatorOf(v: unknown): IndexedCreator | null {
  const creator = isObj(v) ? addr(v.creator) : null;
  if (!creator) return null;
  const tokens = listOf((v as Record<string, unknown>).tokens).flatMap((t) => addr(t) ?? []);
  return { creator, launches: count((v as Record<string, unknown>).launches), tokens };
}

/** The route's JSON, read without trusting its shape: a row missing its identity is dropped, an absent figure is `null`. */
export function parseIndex(body: unknown): LaunchpadIndex {
  const b = isObj(body) ? body : {};
  return {
    syncedTo: numOf(b.syncedTo) ?? 0,
    behind: numOf(b.behind),
    error: strOf(b.error),
    coins: listOf(b.coins).flatMap((c) => coinOf(c) ?? []),
    creators: listOf(b.creators).flatMap((c) => creatorOf(c) ?? []),
    activity: listOf(b.activity).flatMap((a) => activityOf(a) ?? []),
  };
}

/** One request to this app's launchpad index, its JSON or a thrown sentence saying why not. */
async function ask(path: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${INDEXER_PATH}${path}`, { headers: { [SERVER_HEADER]: "1" } });
  } catch {
    throw new Error("This app's server could not be reached for the launchpad index.");
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new Error(INDEXER_ABSENT);
  }
  if (!res.ok) {
    const detail = isObj(body) ? strOf(body.detail) : null;
    throw new Error(detail ?? `The launchpad index answered ${res.status}.`);
  }
  return body;
}

/** Timeout for optional recent-launches augmentation from Blockscout so slow external logs never block the index. */
export const RECENT_LAUNCHES_TIMEOUT_MS = 2_500;

/** Merge recent LaunchFactoryV3 `Launched` logs from Blockscout when the server snapshot is behind head. */
async function mergeRecentLaunches(index: LaunchpadIndex): Promise<LaunchpadIndex> {
  if (index.behind === 0 || !CONTRACTS.launchFactoryV3) return index;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), RECENT_LAUNCHES_TIMEOUT_MS);
  try {
    try {
      const res = await fetch(`${BLOCKSCOUT}/addresses/${CONTRACTS.launchFactoryV3}/logs`, { headers: { accept: "application/json" }, signal: ctrl.signal });
      if (!res.ok) return index;
      const body = (await res.json()) as unknown;
      const items = listOf(isObj(body) ? body.items : null);
      const seen = new Set(index.coins.map((c) => c.token.toLowerCase()));
      const fresh: IndexedCoin[] = [];
      for (const item of items) {
        if (!isObj(item)) continue;
        const topics = listOf(item.topics).filter((t): t is string => typeof t === "string");
        if (topics[0]?.toLowerCase() !== LAUNCHED_TOPIC.toLowerCase() || topics.length < 4) continue;
        const token = addr(`0x${topics[1]!.slice(-40)}`);
        const creator = addr(`0x${topics[2]!.slice(-40)}`);
        const poolId = topics[3]!.toLowerCase();
        const block = numOf(item.block_number) ?? 0;
        const tx = strOf(item.transaction_hash) ?? "";
        if (!token || !creator || seen.has(token.toLowerCase())) continue;
        seen.add(token.toLowerCase());
        const parsedAt = Date.parse(strOf(item.block_timestamp) ?? "");
        const launchedAt = Number.isNaN(parsedAt) ? Math.floor(Date.now() / 1000) : Math.floor(parsedAt / 1000);
        fresh.push({
          token,
          factory: CONTRACTS.launchFactoryV3,
          creator,
          poolId,
          launchBlock: block,
          launchedAt,
          launchTx: tx,
          name: null,
          symbol: null,
          quote: null,
          quoteSymbol: null,
          quoteDecimals: null,
          feeBps: null,
          opening: null,
          referrer: null,
          routes: null,
          price: null,
          mcapInQuote: null,
          trades: 0,
          buys: null,
          sells: null,
          volume: null,
          trades24h: 0,
          buys24h: null,
          sells24h: null,
          volume24h: null,
          traders24h: 0,
          tradersPending24h: 0,
          firstTradeAt: null,
          lastTradeAt: null,
        });
      }
      if (fresh.length === 0) return index;
      const coins = [...fresh, ...index.coins].sort((a, b) => b.launchBlock - a.launchBlock);
      return { ...index, coins };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return index;
  }
}

/**
 * The index at once, and the latest factory logs merged in later through `onRecent` (only when they add a coin).
 * MEASURED 2026-12-02: with 0.2 s blocks the stored index is almost always a few blocks behind, so waiting for
 * Blockscout first (which often does not answer a browser) held "Coins launched" back by up to 2.5 s.
 */
export async function launchpadCoinsThen(onRecent: (merged: LaunchpadIndex) => void): Promise<LaunchpadIndex> {
  const index = parseIndex(await ask("/coins"));
  void mergeRecentLaunches(index).then((merged) => {
    if (merged.coins.length > index.coins.length) onRecent(merged);
  });
  return index;
}

/** Every launch on this app's launchpad, from this app's server — merged with latest factory logs when behind. */
export async function launchpadCoins(): Promise<LaunchpadIndex> {
  const index = parseIndex(await ask("/coins"));
  return mergeRecentLaunches(index);
}

export type IndexedTrade = {
  readonly at: number;
  readonly tx: string;
  readonly side: "buy" | "sell";
  readonly price: number;
  readonly tokens: number;
  readonly quote: number;
  readonly fee: number;
  readonly feeIn: "quote" | "token";
  readonly trader: string | null;
};
export type IndexedCandle = { readonly at: number; readonly open: number; readonly high: number; readonly low: number; readonly close: number; readonly trades: number };
export type IndexedCoinPage = {
  readonly coin: IndexedCoin;
  readonly trades: readonly IndexedTrade[];
  readonly candles: readonly IndexedCandle[];
  /** every price, oldest first — the opening price at the launch when the index read it, then each trade's */
  readonly points: readonly { readonly at: number; readonly price: number }[];
  readonly feesQuote: number | null;
  readonly feesToken: number | null;
  readonly feeBps: number | null;
  /** the highest fee any trade paid, in basis points — above `feeBps` when a v3 opening charged more */
  readonly maxPaidBps: number | null;
  readonly behind: number | null;
  readonly syncedTo?: number | null;
};

function tradeOf(v: unknown): IndexedTrade | null {
  if (!isObj(v)) return null;
  const at = numOf(v.at);
  const tx = strOf(v.tx);
  const price = numOf(v.price);
  const tokens = numOf(v.tokens);
  const quote = numOf(v.quote);
  const fee = numOf(v.fee);
  if (at === null || !tx || price === null || tokens === null || quote === null || fee === null) return null;
  if ((v.side !== "buy" && v.side !== "sell") || (v.feeIn !== "quote" && v.feeIn !== "token")) return null;
  return { at, tx, side: v.side, price, tokens, quote, fee, feeIn: v.feeIn, trader: addr(v.trader) };
}

function candleOf(v: unknown): IndexedCandle | null {
  if (!isObj(v)) return null;
  const [at, open, high, low, close, trades] = [v.at, v.open, v.high, v.low, v.close, v.trades].map(numOf);
  return at == null || open == null || high == null || low == null || close == null || trades == null ? null : { at, open, high, low, close, trades };
}

/** One coin's page from the index: the row, its trades and candles; a row missing its identity is an error, a missing figure is `null`. */
export function parseCoinPage(body: unknown): IndexedCoinPage {
  const b = isObj(body) ? body : {};
  const coin = coinOf(b.coin);
  if (!coin) throw new Error("The launchpad index answered without the coin.");
  return {
    coin,
    trades: listOf(b.trades).flatMap((t) => tradeOf(t) ?? []),
    candles: listOf(b.candles).flatMap((c) => candleOf(c) ?? []),
    points: listOf(b.points).flatMap((v) => {
      const at = isObj(v) ? numOf(v.at) : null;
      const price = isObj(v) ? numOf(v.price) : null;
      return at === null || price === null ? [] : [{ at, price }];
    }),
    feesQuote: numOf(b.feesQuote),
    feesToken: numOf(b.feesToken),
    feeBps: numOf(b.feeBps),
    maxPaidBps: numOf(b.maxPaidBps),
    behind: numOf(b.behind),
    syncedTo: numOf(b.syncedTo),
  };
}

export async function launchpadCoin(token: string): Promise<IndexedCoinPage> {
  return parseCoinPage(await ask(`/coin?token=${token}`));
}

/** The live feed: the index's newest launches and trades, without the coin list (`/creators` omits it). */
export async function launchpadActivity(): Promise<readonly IndexedActivity[]> {
  return parseIndex(await ask("/creators")).activity;
}
