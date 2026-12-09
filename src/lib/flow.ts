/**
 * Flow: who is trading Coinbase's stocks on Base, read from the pools' own trades (2026-12-09, the
 * owner: "make trading here 100x better", after bopzop's social terminal).
 *
 * Everything here is PURE and shared by the server (which collects the trades) and the windows (which
 * draw them). A trade is one swap in a stock/USDC pool as GeckoTerminal reports it, with the address
 * that SENT the transaction as the trader.
 *
 * 🔴 MEASURED 2026-12-09: on NVDAc's deepest pool, 300 trades covered 26 minutes, and one sender made
 * 33 of them; on TSLAc's, one sender made 91 of 300 in 44 minutes. Earlier (6 h of logs) addresses
 * with 30+ swaps did 83-92% of the dollar volume. Those are bots, and a board that ranks them ranks
 * arbitrage machines. `botsOf` marks them; every human view leaves them out by default.
 *
 * Profit is REALIZED, first in first out, over the trades this app has SEEN. A sale of shares bought
 * before collection began has no known cost, so it counts towards volume and never towards profit:
 * an unknown cost is not a zero cost (the missing-answer rule).
 */

export type FlowSide = "buy" | "sell";

export type FlowTrade = {
  /** transaction hash, lowercase */
  readonly tx: string;
  /** unix seconds */
  readonly at: number;
  /** the pool, lowercase */
  readonly pool: string;
  /** the stock token, lowercase */
  readonly stock: string;
  /** the token's symbol, e.g. "NVDAc" */
  readonly symbol: string;
  readonly side: FlowSide;
  /** stock tokens moved */
  readonly shares: number;
  /** dollars moved */
  readonly usd: number;
  /** the stock's dollar price at the trade */
  readonly price: number;
  /** the address that sent the transaction, lowercase */
  readonly trader: string;
};

/** A trade's identity: one transaction can swap in two pools, and the same pool twice. */
export function tradeKey(t: Pick<FlowTrade, "tx" | "pool" | "side" | "shares">): string {
  return `${t.tx}:${t.pool}:${t.side}:${t.shares}`;
}

/** How far back the server keeps trades. */
export const KEEP_S = 7 * 86_400;
/** The most trades kept, newest first: a cap so the stored document stays small. */
export const KEEP_MAX = 60_000;

/** New trades folded into the kept ones: no duplicates, newest first, nothing older than `KEEP_S`. */
export function mergeTrades(kept: readonly FlowTrade[], incoming: readonly FlowTrade[], nowS: number): FlowTrade[] {
  const seen = new Set<string>();
  const out: FlowTrade[] = [];
  for (const t of [...incoming, ...kept]) {
    const k = tradeKey(t);
    if (seen.has(k) || t.at < nowS - KEEP_S) continue;
    seen.add(k);
    out.push(t);
  }
  return out.sort((a, b) => b.at - a.at).slice(0, KEEP_MAX);
}

/** A sender with this many trades inside any `BOT_WINDOW_S` is a machine. */
export const BOT_TRADES = 20;
export const BOT_WINDOW_S = 6 * 3600;

/** The senders that trade like machines: `BOT_TRADES` or more within some `BOT_WINDOW_S`. */
export function botsOf(trades: readonly FlowTrade[]): Set<string> {
  const times = new Map<string, number[]>();
  for (const t of trades) {
    const list = times.get(t.trader) ?? [];
    list.push(t.at);
    times.set(t.trader, list);
  }
  const bots = new Set<string>();
  for (const [trader, list] of times) {
    if (list.length < BOT_TRADES) continue;
    list.sort((a, b) => a - b);
    for (let i = 0; i + BOT_TRADES - 1 < list.length; i++) {
      if (list[i + BOT_TRADES - 1]! - list[i]! <= BOT_WINDOW_S) {
        bots.add(trader);
        break;
      }
    }
  }
  return bots;
}

/** What one trader did in one stock, over the trades seen. */
export type Holding = {
  readonly stock: string;
  readonly symbol: string;
  /** shares still held from buys this app saw */
  readonly shares: number;
  /** what those shares cost */
  readonly cost: number;
  /** profit on sales of shares whose buy was seen */
  readonly realized: number;
  /** the last price seen for the stock */
  readonly last: number;
  readonly bought: number;
  readonly sold: number;
};

type Lot = { shares: number; price: number };

/** A trader's holdings, first in first out, oldest trade first. `lastPrice` is each stock's latest price seen. */
export function holdingsOf(trades: readonly FlowTrade[], lastPrice: ReadonlyMap<string, number>): Holding[] {
  const books = new Map<string, { symbol: string; lots: Lot[]; realized: number; bought: number; sold: number }>();
  for (const t of [...trades].sort((a, b) => a.at - b.at)) {
    const book = books.get(t.stock) ?? { symbol: t.symbol, lots: [], realized: 0, bought: 0, sold: 0 };
    books.set(t.stock, book);
    if (t.side === "buy") {
      book.lots.push({ shares: t.shares, price: t.price });
      book.bought += t.usd;
      continue;
    }
    book.sold += t.usd;
    let left = t.shares;
    while (left > 0 && book.lots.length > 0) {
      const lot = book.lots[0]!;
      const take = Math.min(lot.shares, left);
      book.realized += take * (t.price - lot.price);
      lot.shares -= take;
      left -= take;
      if (lot.shares <= 1e-12) book.lots.shift();
    }
    // shares sold beyond the buys seen: their cost is unknown, so they earn nothing here
  }
  return [...books].map(([stock, b]) => {
    const shares = b.lots.reduce((s, l) => s + l.shares, 0);
    const cost = b.lots.reduce((s, l) => s + l.shares * l.price, 0);
    return { stock, symbol: b.symbol, shares, cost, realized: b.realized, last: lastPrice.get(stock) ?? 0, bought: b.bought, sold: b.sold };
  });
}

/** Each stock's newest price among `trades` (newest first or not). */
export function lastPrices(trades: readonly FlowTrade[]): Map<string, number> {
  const latest = new Map<string, { at: number; price: number }>();
  for (const t of trades) {
    const seen = latest.get(t.stock);
    if (!seen || t.at > seen.at) latest.set(t.stock, { at: t.at, price: t.price });
  }
  return new Map([...latest].map(([k, v]) => [k, v.price]));
}

export type Leader = {
  readonly trader: string;
  /** realized profit over the window */
  readonly realized: number;
  /** open profit on shares still held, at the last price */
  readonly open: number;
  readonly volume: number;
  readonly trades: number;
  /** the stock this trader moved the most dollars in */
  readonly top: string;
};

/** Humans ranked by realized profit, then by volume, over trades at or after `sinceS`. Bots are left out. */
export function leadersOf(trades: readonly FlowTrade[], sinceS: number, limit = 50): Leader[] {
  const bots = botsOf(trades);
  const prices = lastPrices(trades);
  const byTrader = new Map<string, FlowTrade[]>();
  for (const t of trades) {
    if (t.at < sinceS || bots.has(t.trader)) continue;
    const list = byTrader.get(t.trader) ?? [];
    list.push(t);
    byTrader.set(t.trader, list);
  }
  const rows: Leader[] = [];
  for (const [trader, list] of byTrader) {
    const holdings = holdingsOf(list, prices);
    const perStock = new Map<string, number>();
    for (const t of list) perStock.set(t.symbol, (perStock.get(t.symbol) ?? 0) + t.usd);
    rows.push({
      trader,
      realized: holdings.reduce((s, h) => s + h.realized, 0),
      open: holdings.reduce((s, h) => s + (h.shares * h.last - h.cost), 0),
      volume: list.reduce((s, t) => s + t.usd, 0),
      trades: list.length,
      top: [...perStock].sort((a, b) => b[1] - a[1])[0]![0],
    });
  }
  return rows.sort((a, b) => b.realized - a.realized || b.volume - a.volume).slice(0, limit);
}

/** The newest trades that match, bots left out unless asked for. */
export function feedOf(
  trades: readonly FlowTrade[],
  filter: { readonly stock?: string | undefined; readonly traders?: ReadonlySet<string> | undefined; readonly bots?: boolean },
  limit = 100,
): FlowTrade[] {
  const bots = filter.bots ? new Set<string>() : botsOf(trades);
  const stock = filter.stock?.toLowerCase();
  return [...trades]
    .sort((a, b) => b.at - a.at)
    .filter((t) => !bots.has(t.trader) && (!stock || t.stock === stock) && (!filter.traders || filter.traders.has(t.trader)))
    .slice(0, limit);
}

/** A call: somebody's public view on a stock, with the price when it was made. */
export type Call = {
  readonly author: string;
  readonly stock: string;
  readonly symbol: string;
  readonly side: FlowSide;
  readonly note: string;
  /** unix seconds, as signed */
  readonly at: number;
  /** the price this app had seen last when the call was posted */
  readonly price: number;
  readonly signature: string;
};

/** The longest note a call carries. */
export const NOTE_MAX = 140;

/** The EIP-712 message a call is signed as. The app's own name and Base's chain id are its domain. */
export function callTypedData(c: Pick<Call, "author" | "stock" | "side" | "note" | "at">) {
  return {
    domain: { name: "base stock calls", version: "1", chainId: 8453 },
    types: {
      Call: [
        { name: "author", type: "address" },
        { name: "stock", type: "address" },
        { name: "side", type: "string" },
        { name: "note", type: "string" },
        { name: "at", type: "uint256" },
      ],
    },
    primaryType: "Call" as const,
    message: { author: c.author, stock: c.stock, side: c.side, note: c.note, at: BigInt(c.at) },
  };
}

/** A call's move since it was made, as a fraction, signed so a right call is positive (a sell call gains when the price falls). */
export function callMove(c: Pick<Call, "side" | "price">, now: number | undefined): number | null {
  if (now === undefined || !(c.price > 0) || !(now > 0)) return null;
  const move = now / c.price - 1;
  return c.side === "buy" ? move : -move;
}

/** Why a call cannot be accepted, or null. Plain ASCII only, so a note cannot hide look-alike letters. */
export function callProblem(c: { readonly side?: unknown; readonly note?: unknown; readonly at?: unknown }, nowS: number): string | null {
  if (c.side !== "buy" && c.side !== "sell") return "A call is a buy or a sell.";
  if (typeof c.note !== "string" || c.note.length > NOTE_MAX) return `A note is text of at most ${NOTE_MAX} characters.`;
  if (!/^[\x20-\x7e]*$/.test(c.note)) return "A note is plain ASCII text.";
  if (typeof c.at !== "number" || !Number.isInteger(c.at) || Math.abs(c.at - nowS) > 600) return "A call is signed within ten minutes of being posted.";
  return null;
}

export type Active = { readonly stock: string; readonly symbol: string; readonly usd: number; readonly trades: number; readonly last: number };

/** The stocks with the most dollars traded by people in the last hour, busiest first. */
export function activeStocks(trades: readonly FlowTrade[], nowS: number, n = 50): Active[] {
  const by = new Map<string, { stock: string; symbol: string; usd: number; trades: number; last: number; at: number }>();
  for (const t of trades) {
    if (t.at < nowS - 3600) continue;
    const a = by.get(t.stock) ?? { stock: t.stock, symbol: t.symbol, usd: 0, trades: 0, last: t.price, at: t.at };
    a.usd += t.usd;
    a.trades += 1;
    if (t.at >= a.at) {
      a.at = t.at;
      a.last = t.price;
    }
    by.set(t.stock, a);
  }
  return [...by.values()].sort((a, b) => b.usd - a.usd).slice(0, n).map(({ at: _at, ...a }) => a);
}

/** The last hour in three numbers: trades, distinct traders, dollars. */
export function hourOf(trades: readonly FlowTrade[], nowS: number): { trades: number; traders: number; usd: number } {
  const hour = trades.filter((t) => t.at >= nowS - 3600);
  return { trades: hour.length, traders: new Set(hour.map((t) => t.trader)).size, usd: hour.reduce((a, t) => a + t.usd, 0) };
}

