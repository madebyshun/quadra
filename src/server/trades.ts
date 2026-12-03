import { USDC, WETH } from "@/config/chain";
import type { Transfer } from "@/server/wrapped";

/**
 * A wallet's trades of the year, from its own transfers (Base Wrapped, 2026-12-03).
 *
 * A trade is ONE transaction in which the wallet paid ETH, WETH or USDC and got a token back (a buy), or
 * paid a token and got ETH, WETH or USDC back (a sell). ETH that a router hands back arrives as an INTERNAL
 * transfer, which Alchemy reads on Base (MEASURED 2026-12-03, block 0x3e00000), so the caller must ask for
 * the `internal` category. Dollars: USDC at face, ETH at that UTC day's ETH price (Coinbase's daily candle);
 * a day with no price leaves the trade out of every dollar figure rather than guessing one.
 *
 * Profit is REALIZED only: a sale's proceeds minus the average cost of what was sold. What a wallet still
 * holds is counted, never priced, because a fresh coin's price is one thin pool. A token sold that was never
 * bought here (an airdrop, a transfer in) has no known cost, so only the bought quantity is matched.
 */

/**
 * WHAT a coin is: ai and meme from CoinGecko's lists, stock from Coinbase's, creator for a Zora content or creator
 * coin (a coin that IS a post or a person; the owner: "creator coin"). Where it was LAUNCHED is a separate question (`Pad`): Clanker and
 * Zora are launchpads, and a Clanker coin can be an ai coin or a meme (the owner, 2026-12-03).
 */
export type Kind = "ai" | "meme" | "creator" | "stock" | "other";
export const KINDS: readonly Kind[] = ["ai", "meme", "creator", "stock", "other"];
/** the launchpad a coin came from, read from the launchpad's own record */
export type Pad = "zora" | "clanker" | "virtuals" | "doppler" | "b20" | "elsewhere";
export const PADS: readonly Pad[] = ["zora", "clanker", "virtuals", "doppler", "b20", "elsewhere"];
/** what the launchpad record says about one coin */
export type Origin = { readonly pad: Exclude<Pad, "elsewhere">; readonly kind: "creator" | "ai" | null };

export type Trades = {
  readonly swaps: number;
  readonly buys: number;
  readonly sells: number;
  /** the month with the most trades */
  readonly month: string | null;
  readonly monthCount: number;
  /** realized profit in dollars; null when no sale could be priced */
  readonly pnl: number | null;
  /** the UTC day with the largest realized profit: "14 mar" */
  readonly bestDay: { readonly day: string; readonly usd: number } | null;
  readonly bestToken: { readonly symbol: string; readonly usd: number } | null;
  /** the five coins it traded most, by trades: what it actually spent the year on */
  readonly top?: readonly { readonly symbol: string; readonly trades: number; readonly kind: Kind; readonly pad: Pad; readonly pnl: number | null }[];
  readonly worstToken: { readonly symbol: string; readonly usd: number } | null;
  /** the most a closed position multiplied: proceeds / cost, cost of at least $5 */
  readonly bestX: { readonly symbol: string; readonly x: number } | null;
  /** priced sales that made money, 0..100 */
  readonly winRate: number | null;
  /** median hours between buying and selling, first in first out */
  readonly holdHours: number | null;
  /** tokens bought and not fully sold */
  readonly holding: number;
  /** distinct tokens traded, by kind */
  readonly kinds: Readonly<Record<Kind, number>>;
  /** distinct tokens traded, by the launchpad they came from */
  readonly pads: Readonly<Record<Pad, number>>;
  /** trades per day of the year, index 0 = 1 jan */
  readonly days: readonly number[];
};

/** ETH's dollar price by UTC day ("2026-03-14"). */
export type EthDaily = ReadonlyMap<string, number>;

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const ETH_LIKE = new Set(["eth", WETH.address.toLowerCase()]);
const USD_LIKE = USDC.address.toLowerCase();
/** a position must have cost this much before its multiple is shown: a $0.30 buy that 40x'd is noise */
export const MIN_X_COST = 5;

const dayOf = (at: string) => at.slice(0, 10);
const keyOf = (t: Transfer) => (t.category === "external" || t.category === "internal" ? "eth" : (t.token ?? ""));
const isBase = (k: string) => ETH_LIKE.has(k) || k === USD_LIKE;

type Lot = { qty: number; at: number };
type Book = { symbol: string; qty: number; cost: number; lots: Lot[]; spent: number; got: number; pnl: number; bought: boolean; trades: number };

const median = (xs: number[]) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** The year's trades. Pure: transfers both ways, ETH's daily price and a kind for each token address. */
export function tradesOf(address: string, sent: readonly Transfer[], got: readonly Transfer[], eth: EthDaily, kindOf: (token: string, symbol: string) => Kind, year: number, padOf: (token: string) => Pad = () => "elsewhere"): Trades {
  const me = address.toLowerCase();
  const byTx = new Map<string, { out: Transfer[]; in: Transfer[] }>();
  const add = (t: Transfer, side: "out" | "in") => {
    if (t.value === null || t.value <= 0 || !t.at || (t.category !== "erc20" && t.category !== "external" && t.category !== "internal")) return;
    const e = byTx.get(t.hash) ?? { out: [], in: [] };
    e[side].push(t);
    byTx.set(t.hash, e);
  };
  for (const t of sent) if (t.from === me) add(t, "out");
  for (const t of got) if (t.to === me) add(t, "in");

  const usdOf = (ts: Transfer[], day: string): number | null => {
    let usd = 0;
    for (const t of ts) {
      const k = keyOf(t);
      if (k === USD_LIKE) usd += t.value!;
      else {
        const p = eth.get(day);
        if (p === undefined) return null;
        usd += t.value! * p;
      }
    }
    return usd;
  };

  const books = new Map<string, Book>();
  const months = new Map<number, number>();
  const start = Date.UTC(year, 0, 1);
  const days: number[] = new Array(Math.round((Date.UTC(year + 1, 0, 1) - start) / 86_400_000)).fill(0);
  const dayPnl = new Map<string, number>();
  const holds: number[] = [];
  let buys = 0;
  let sells = 0;
  let wins = 0;
  let priced = 0;

  const trades = [...byTx.values()].sort((a, b) => [...a.out, ...a.in][0]!.at!.localeCompare([...b.out, ...b.in][0]!.at!));
  for (const { out, in: inn } of trades) {
    const baseOut = out.filter((t) => isBase(keyOf(t)));
    const baseIn = inn.filter((t) => isBase(keyOf(t)));
    const tokOut = out.filter((t) => !isBase(keyOf(t)));
    const tokIn = inn.filter((t) => !isBase(keyOf(t)));
    const buy = baseOut.length > 0 && tokIn.length > 0 && tokOut.length === 0;
    const sell = tokOut.length > 0 && baseIn.length > 0 && tokIn.length === 0;
    if (!buy && !sell) continue;
    const t0 = (buy ? tokIn : tokOut)[0]!;
    // a vault or wrapped receipt (mwUSDC, aBasWETH, stETH) is a deposit, not a trade
    if (/usd|eth/i.test(t0.asset ?? "")) continue;
    const at = t0.at!;
    const day = dayOf(at);
    const when = Date.parse(at);
    const m = new Date(when).getUTCMonth();
    months.set(m, (months.get(m) ?? 0) + 1);
    const i = Math.floor((when - start) / 86_400_000);
    if (i >= 0 && i < days.length) days[i]!++;
    const token = t0.token!;
    const qty = (buy ? tokIn : tokOut).filter((t) => t.token === token).reduce((a, t) => a + t.value!, 0);
    const book = books.get(token) ?? { symbol: t0.asset ?? "?", qty: 0, cost: 0, lots: [], spent: 0, got: 0, pnl: 0, bought: false, trades: 0 };
    books.set(token, book);
    book.trades++;
    if (buy) {
      buys++;
      const usd = usdOf(baseOut, day);
      book.bought = true;
      book.qty += qty;
      book.lots.push({ qty, at: when });
      // an unpriced buy still adds the tokens; its cost is unknown, so the position's later profit is too
      book.cost = usd === null || Number.isNaN(book.cost) ? NaN : book.cost + usd;
      if (usd !== null) book.spent += usd;
      continue;
    }
    sells++;
    const proceeds = usdOf(baseIn, day);
    const matched = Math.min(qty, book.qty);
    // first in, first out: how long the sold tokens were held
    let left = matched;
    while (left > 0 && book.lots.length > 0) {
      const lot = book.lots[0]!;
      const take = Math.min(lot.qty, left);
      holds.push((when - lot.at) / 3_600_000);
      lot.qty -= take;
      left -= take;
      if (lot.qty <= 1e-12) book.lots.shift();
    }
    if (matched <= 0 || proceeds === null || Number.isNaN(book.cost)) {
      book.qty -= matched;
      continue;
    }
    const share = proceeds * (matched / qty);
    const basis = book.cost * (matched / book.qty);
    const pnl = share - basis;
    book.cost -= basis;
    book.qty -= matched;
    book.got += share;
    book.pnl += pnl;
    priced++;
    if (pnl > 0) wins++;
    dayPnl.set(day, (dayPnl.get(day) ?? 0) + pnl);
  }

  const all = [...books.entries()];
  const closed = all.filter(([, b]) => b.got > 0);
  const byPnl = [...closed].sort((a, b) => b[1].pnl - a[1].pnl);
  const best = byPnl[0];
  const worst = byPnl[byPnl.length - 1];
  const xs = closed.filter(([, b]) => b.spent >= MIN_X_COST).map(([, b]) => ({ symbol: b.symbol, x: b.got / b.spent })).sort((a, b) => b.x - a.x);
  const topDay = [...dayPnl.entries()].sort((a, b) => b[1] - a[1])[0];
  const busiest = [...months.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  const kinds: Record<Kind, number> = { ai: 0, meme: 0, creator: 0, stock: 0, other: 0 };
  const pads: Record<Pad, number> = { zora: 0, clanker: 0, virtuals: 0, doppler: 0, b20: 0, elsewhere: 0 };
  for (const [token, b] of all) {
    kinds[kindOf(token, b.symbol)]++;
    pads[padOf(token)]++;
  }
  const top = [...all]
    .sort((a, b) => b[1].trades - a[1].trades || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([token, b]) => ({ symbol: b.symbol, trades: b.trades, kind: kindOf(token, b.symbol), pad: padOf(token), pnl: b.got > 0 ? b.pnl : null }));
  const fmtDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).toLowerCase();

  return {
    swaps: buys + sells,
    buys,
    sells,
    month: busiest ? MONTHS[busiest[0]]! : null,
    monthCount: busiest ? busiest[1] : 0,
    pnl: priced > 0 ? closed.reduce((a, [, b]) => a + b.pnl, 0) : null,
    bestDay: topDay && topDay[1] > 0 ? { day: fmtDay(topDay[0]), usd: topDay[1] } : null,
    top,
    bestToken: best && best[1].pnl > 0 ? { symbol: best[1].symbol, usd: best[1].pnl } : null,
    worstToken: worst && worst[1].pnl < 0 ? { symbol: worst[1].symbol, usd: worst[1].pnl } : null,
    bestX: xs[0] && xs[0].x > 1 ? xs[0] : null,
    winRate: priced >= 3 ? Math.round((wins / priced) * 100) : null,
    holdHours: median(holds),
    holding: all.filter(([, b]) => b.bought && b.qty > 1e-9).length,
    kinds,
    pads,
    days,
  };
}

/** ETH's daily close from Coinbase Exchange's public candles (300 a request, no key). */
export async function ethDaily(year: number, fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<EthDaily> {
  const out = new Map<string, number>();
  const end = Math.min(Date.UTC(year + 1, 0, 1), now);
  for (let from = Date.UTC(year, 0, 1); from < end; from += 300 * 86_400_000) {
    const to = Math.min(end, from + 300 * 86_400_000);
    const r = await fetchImpl(`https://api.exchange.coinbase.com/products/ETH-USD/candles?granularity=86400&start=${new Date(from).toISOString()}&end=${new Date(to).toISOString()}`, { headers: { accept: "application/json" } });
    if (!r.ok) throw new Error(`Coinbase answered ${r.status} for ETH's price.`);
    const rows = (await r.json()) as unknown;
    if (!Array.isArray(rows)) throw new Error("Coinbase sent no candles.");
    // [time, low, high, open, close, volume]
    for (const c of rows) if (Array.isArray(c) && typeof c[0] === "number" && typeof c[4] === "number") out.set(new Date(c[0] * 1000).toISOString().slice(0, 10), c[4]);
  }
  return out;
}

/** Names that make a coin an AI coin to the people who buy it, when no category says so. */
const AI_NAME = /\b(ai|agent|agents|gpt|claude|anthropic|openai|grok|llm|bot|virtuals?|aixbt)\b/i;

/** A kind for a token: Coinbase's stock list, then CoinGecko's categories, then an AI name. */
export function kindFrom(stocks: ReadonlySet<string>, categories: ReadonlyMap<string, "ai" | "meme">, launched: ReadonlyMap<string, Origin> = new Map()) {
  return (token: string, symbol: string): Kind => {
    const t = token.toLowerCase();
    if (stocks.has(t)) return "stock";
    const c = categories.get(t);
    if (c) return c;
    // a Zora coin is a creator coin (a post's or a person's); a Clanker coin is whatever its name says, not "a clanker"
    const o = launched.get(t)?.kind;
    if (o) return o;
    return AI_NAME.test(symbol) ? "ai" : "other";
  };
}

/**
 * The power level: one self-mocking label for the trading year, the line people repost. The first rule that
 * holds wins; a wallet with no trades has none.
 */
export function levelOf(t: Trades | null): string | null {
  if (!t || t.swaps === 0) return null;
  const kinds = KINDS.reduce((a, k) => a + (t.kinds[k] ?? 0), 0);
  if (t.pnl !== null && t.pnl < 0 && (t.winRate ?? 0) < 40) return "exit liquidity";
  if (t.winRate !== null && t.winRate >= 60 && (t.pnl ?? 0) >= 100) return "money printer";
  if (t.holdHours !== null && t.holdHours < 1) return "paper hands";
  if (t.holdHours !== null && t.holdHours >= 24 * 30) return "diamond hands";
  if (kinds > 0 && t.kinds.stock / kinds >= 0.4) return "stock maxxer";
  if (kinds > 0 && t.kinds.ai / kinds >= 0.4) return "ai degen";
  if (kinds > 0 && t.kinds.meme / kinds >= 0.4) return "meme lord";
  if (kinds > 0 && (t.kinds.creator ?? 0) / kinds >= 0.4) return "creator collector";
  if (kinds > 0 && (t.pads?.clanker ?? 0) / kinds >= 0.4) return "clanker sniper";
  return t.swaps >= 100 ? "full-time degen" : "weekend trader";
}

/**
 * The power level (the owner 2026-12-03: "like checking a power level", the line people repost). A number from
 * the trading year, a tier for it, and one line about the wallet built from its own figures, so the joke is
 * always true. Each part is capped so no single figure carries it: trades 3,000, realized profit 3,000 ($30k),
 * win rate 1,500, best multiple 1,000, streak 500. At the 9,000 ceiling it is "over 9000".
 */
export function powerOf(t: Trades | null, streak: number): { score: number; tier: string; label: string | null; line: string } {
  const label = levelOf(t);
  if (!t || t.swaps === 0) return { score: 0, tier: "npc", label: null, line: "no trades this year. the safest wallet on base" };
  const score = Math.round(
    Math.min(3000, t.swaps * 3) +
      Math.min(3000, Math.max(0, t.pnl ?? 0) / 10) +
      Math.min(1500, (t.winRate ?? 0) * 15) +
      Math.min(1000, (t.bestX?.x ?? 0) * 50) +
      Math.min(500, streak * 20),
  );
  const tier = score >= 9000 ? "over 9000" : score >= 7000 ? "final boss" : score >= 5000 ? "main character" : score >= 3000 ? "certified degen" : score >= 1500 ? "regular" : score >= 500 ? "tourist" : "npc";
  const all = KINDS.reduce((a, k) => a + (t.kinds[k] ?? 0), 0) || 1;
  const pct = (k: Kind) => Math.round(((t.kinds[k] ?? 0) / all) * 100);
  // paper and diamond hands are the only lines with a hold, and each is chosen only with a read one, under an hour or over 30 days
  const h = t.holdHours!;
  const hold = h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : `${Math.round(h / 24)} days`;
  const money = (v: number) => `$${Math.abs(v) >= 1000 ? `${Math.floor(Math.abs(v) / 100) / 10}k` : Math.abs(v) >= 10 ? Math.floor(Math.abs(v)) : (Math.floor(Math.abs(v) * 100) / 100).toFixed(2)}`;
  const lines: Record<string, string> = {
    "exit liquidity": `${t.buys.toLocaleString("en-US")} buys, ${money(t.pnl ?? 0)} down. someone had to buy the top`,
    "money printer": `${money(t.pnl ?? 0)} realized, ${t.winRate}% of sells green. the chart owes you nothing`,
    "paper hands": `median hold ${hold}. sold before the candle closed`,
    "diamond hands": `median hold ${hold}. conviction, or a lost password`,
    "stock maxxer": `${pct("stock")}% stocks. wall street, but it settles on base`,
    "ai degen": `${pct("ai")}% ai coins. let the agents cook`,
    "meme lord": `${pct("meme")}% memes. fundamentals are a vibe`,
    "creator collector": `${t.buys.toLocaleString("en-US")} buys, ${t.sells.toLocaleString("en-US")} sells. you do not trade, you collect creators`,
    "clanker sniper": `${Math.round(((t.pads?.clanker ?? 0) / all) * 100)}% of its coins from clanker. first block or nothing`,
    "full-time degen": `${t.swaps.toLocaleString("en-US")} trades in one year. sleep is not on base`,
    "weekend trader": `${t.swaps.toLocaleString("en-US")} trades. part-time degen, full-time hope`,
  };
  return { score, tier, label, line: lines[label!]! };
}

/** Where a coin was launched, from the same record `kindFrom` reads. */
export function padFrom(launched: ReadonlyMap<string, Origin>): (token: string) => Pad {
  return (token) => launched.get(token.toLowerCase())?.pad ?? "elsewhere";
}
