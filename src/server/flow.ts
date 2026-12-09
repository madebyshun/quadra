import { recoverTypedDataAddress } from "viem";
import { parsePoolTrades, type BaseStock } from "@/adapters/http/markets";
import { messageOf } from "@/lib/errors";
import {
  activeStocks,
  callProblem,
  callTypedData,
  feedOf,
  holdingsOf,
  hourOf,
  lastPrices,
  leadersOf,
  mergeTrades,
  type Call,
  type FlowTrade,
} from "@/lib/flow";
import type { Store } from "@/server/indexStore";

/**
 * Flow on the server (2026-12-09): the stock trades on Base, collected from GeckoTerminal's pool
 * trades, kept in the project's Blob store, and served as a live tape, a board of human traders, one
 * trader's book, and signed calls.
 *
 * 🔴 WHY GeckoTerminal and not the chain: Alchemy's free tier answers eth_getLogs for 10 blocks at a
 * time, and mainnet.base.org refused the 93 stock pools' swap logs for one hour with "request limit
 * reached" (both MEASURED 2026-12-09). GeckoTerminal names each trade's sender, side, shares, dollars
 * and price, 300 trades a pool a call; NVDAc's deepest pool fills 300 in about 26 minutes, so its
 * deepest pools are asked first and most often.
 *
 * Every request steps the collection forward once a `STEP_S` at most, within a few pool reads, and
 * saves. A step that fails or cannot save still answers with what is stored, marked with why.
 */

export const FLOW_PATH = "/api/flow";
/** Where the flow lives in the Blob store. */
export const FLOW_STATE = "flow/state.json";
export const GECKO = "https://api.geckoterminal.com/api/v2";
/** Aero's concentrated pools, where 99.3% of the stocks' DEX volume trades (MEASURED, config/aero.ts). */
export const DEXSCREENER = "https://api.dexscreener.com/tokens/v1/base";
/** MEASURED 2026-12-09: 64 of Coinbase's 478 stocks traded on Base that day, 30 above $1k. Three pages of Aero's
 * pools on GeckoTerminal had found 22 (no TTWOc, ORCLc, HIMSc, and none on Uniswap), so the pools now come from
 * DexScreener, one per stock, any DEX. */
export const POOL_MIN_USD = 500;
export const POOLS_MAX = 50;
/** How often the pool list is read again. */
export const POOLS_EVERY_S = 6 * 3600;
/** How often a request may step the collection. */
/** MEASURED 2026-12-09: at 60 s and 4 pools a step, each of 22 pools was read every ~6 minutes and Live looked
 * stale. 30 s and 5 pools reads each about every 2 minutes, ~10 GeckoTerminal requests a minute of its 30. */
export const STEP_S = 30;
/** Pools read per step: GeckoTerminal's free tier allows 30 calls a minute. */
export const POOLS_PER_STEP = 5;
export const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";

export type FlowPool = {
  readonly pool: string;
  readonly stock: string;
  readonly symbol: string;
  /** the pool's 24 h volume when the list was read */
  readonly volume: number;
  /** unix seconds of the last read of its trades, 0 for never */
  readonly polled: number;
};

export type FlowState = {
  readonly v: 1;
  readonly pools: readonly FlowPool[];
  readonly poolsAt: number;
  readonly stepAt: number;
  readonly trades: readonly FlowTrade[];
  readonly calls: readonly Call[];
};

export const EMPTY: FlowState = { v: 1, pools: [], poolsAt: 0, stepAt: 0, trades: [], calls: [] };

export function decodeFlow(text: string | null): FlowState {
  if (text === null) return EMPTY;
  try {
    const d = JSON.parse(text) as Partial<FlowState>;
    if (d.v !== 1 || !Array.isArray(d.pools) || !Array.isArray(d.trades) || !Array.isArray(d.calls)) return EMPTY;
    return { v: 1, pools: d.pools, poolsAt: Number(d.poolsAt) || 0, stepAt: Number(d.stepAt) || 0, trades: d.trades, calls: d.calls };
  } catch {
    return EMPTY;
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** Each Coinbase stock's busiest pool on Base, from DexScreener's batch answer, on any DEX and against any quote. */
export function parseDexPools(body: unknown, stocks: ReadonlyMap<string, string>): Omit<FlowPool, "polled">[] {
  const out: Omit<FlowPool, "polled">[] = [];
  for (const p of Array.isArray(body) ? body : []) {
    if (!isObj(p) || p.chainId !== "base" || typeof p.pairAddress !== "string" || !isObj(p.baseToken)) continue;
    const stock = typeof p.baseToken.address === "string" ? p.baseToken.address.toLowerCase() : "";
    const symbol = stocks.get(stock);
    const vol = isObj(p.volume) ? Number(p.volume.h24) : NaN;
    if (!symbol || !(vol >= POOL_MIN_USD)) continue;
    out.push({ pool: p.pairAddress.toLowerCase(), stock, symbol, volume: vol });
  }
  return out;
}

/** One pool's trades as GeckoTerminal reports them, as flow trades. A trade with no sender or price is dropped: it ranks nobody. */
export function toFlowTrades(body: unknown, pool: Pick<FlowPool, "pool" | "stock" | "symbol">): FlowTrade[] {
  return parsePoolTrades(body, pool.stock, true).flatMap((t) =>
    t.trader && t.priceUsd !== null && t.priceUsd > 0 && t.usd !== null
      ? [{ tx: t.tx.toLowerCase(), at: t.at, pool: pool.pool, stock: pool.stock, symbol: pool.symbol, side: t.side, shares: t.tokens, usd: t.usd, price: t.priceUsd, trader: t.trader.toLowerCase() }]
      : [],
  );
}

/** The pools to read this step: never-read first, then by how many minutes of trades each is likely missing. */
export function poolsToPoll(pools: readonly FlowPool[], nowS: number, count = POOLS_PER_STEP): FlowPool[] {
  const due = (p: FlowPool) => (p.polled === 0 ? Infinity : (nowS - p.polled) * Math.max(p.volume, 1));
  return [...pools].sort((a, b) => due(b) - due(a)).slice(0, count);
}

export type FlowDeps = {
  readonly store: Store | null;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  /** Coinbase's stock list; lowercase address → symbol */
  readonly stocks: () => Promise<ReadonlyMap<string, BaseStock>>;
  /** checks a call's EIP-712 signature, for a plain or a smart-contract wallet */
  readonly verify: (address: string, typed: ReturnType<typeof callTypedData>, signature: string) => Promise<boolean>;
};

/**
 * Read the pool list again when it is old, then read the most overdue pools' trades. A refusal part way
 * (GeckoTerminal's 429 above all) keeps what was read before it, and says why it stopped.
 */
export async function stepFlow(state: FlowState, deps: Pick<FlowDeps, "fetchImpl" | "stocks">, nowS: number): Promise<{ readonly state: FlowState; readonly error: string | null }> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const get = async (url: string) => {
    const res = await fetchImpl(url, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`${new URL(url).hostname.includes("dexscreener") ? "DexScreener" : "GeckoTerminal"} answered HTTP ${res.status}.`);
    return res.json() as Promise<unknown>;
  };
  let pools = state.pools;
  let poolsAt = state.poolsAt;
  const incoming: FlowTrade[] = [];
  const read = new Set<string>();
  let error: string | null = null;
  try {
    if (nowS - poolsAt >= POOLS_EVERY_S || pools.length === 0) {
      const list = await deps.stocks();
      const symbols = new Map([...list.values()].map((s) => [s.address.toLowerCase(), s.symbol]));
      const found: Omit<FlowPool, "polled">[] = [];
      const addrs = [...symbols.keys()];
      for (let i = 0; i < addrs.length; i += 30) found.push(...parseDexPools(await get(`${DEXSCREENER}/${addrs.slice(i, i + 30).join(",")}`), symbols));
      found.sort((a, b) => b.volume - a.volume).splice(POOLS_MAX);
      const polled = new Map(pools.map((p) => [p.pool, p.polled]));
      pools = found.map((p) => ({ ...p, polled: polled.get(p.pool) ?? 0 }));
      poolsAt = nowS;
    }
    for (const p of poolsToPoll(pools, nowS)) {
      incoming.push(...toFlowTrades(await get(`${GECKO}/networks/base/pools/${p.pool}/trades`), p));
      read.add(p.pool);
    }
  } catch (e) {
    error = messageOf(e);
  }
  return {
    error,
    state: {
      ...state,
      pools: pools.map((p) => (read.has(p.pool) ? { ...p, polled: nowS } : p)),
      poolsAt,
      stepAt: nowS,
      trades: mergeTrades(state.trades, incoming, nowS),
    },
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "public, max-age=15, s-maxage=15" } });
}
function problem(status: number, detail: string): Response {
  return new Response(JSON.stringify({ status, detail, origin: "quadra-server" }), { status, headers: { "content-type": "application/problem+json" } });
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
/** Calls kept, newest first. */
export const CALLS_MAX = 2000;
/** Calls one author may post in a day. */
export const CALLS_PER_DAY = 10;
export const CALL_REPEAT_S = 3600;

/** The `/api/flow/*` routes. */
export function flowHandler(deps: FlowDeps) {
  const now = deps.now ?? Date.now;
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const sub = url.pathname.startsWith(FLOW_PATH) ? url.pathname.slice(FLOW_PATH.length) : url.pathname;
    if (!deps.store) return problem(503, "Flow needs a Vercel Blob store connected to this project.");
    if (request.method === "POST" && sub !== "/calls") return problem(405, "Only a call is posted here.");
    const nowS = Math.floor(now() / 1000);
    let state: FlowState;
    try {
      state = decodeFlow(await deps.store.load());
    } catch (e) {
      return problem(502, `The stored flow could not be read: ${messageOf(e)}`);
    }

    // one step a minute at most, and a failed step still answers with what is stored
    let error: string | null = null;
    if (request.method === "GET" && nowS - state.stepAt >= STEP_S) {
      const stepped = await stepFlow(state, deps, nowS);
      state = stepped.state;
      error = stepped.error;
      try {
        await deps.store.save(JSON.stringify(state));
      } catch (e) {
        error ??= `the step could not be saved: ${messageOf(e)}`;
      }
    }
    const meta = { stepAt: state.stepAt, since: state.trades.length ? state.trades[state.trades.length - 1]!.at : null, pools: state.pools.length, error };

    if (request.method === "POST") return postCall(request, state, deps, nowS);
    const stock = url.searchParams.get("stock") ?? undefined;
    if (stock !== undefined && !ADDRESS.test(stock)) return problem(400, "stock is a token address.");
    switch (sub) {
      case "/trades": {
        const trader = url.searchParams.get("trader");
        if (trader !== null && !trader.split(",").every((a) => ADDRESS.test(a))) return problem(400, "trader is one or more addresses, comma separated.");
        const traders = trader === null ? undefined : new Set(trader.toLowerCase().split(","));
        const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit")) || 100));
        // the hour is counted over every human trade read, not over the page of trades sent back
        const humans = feedOf(state.trades, { stock }, Number.MAX_SAFE_INTEGER);
        return json({ ...meta, trades: feedOf(state.trades, { stock, traders, bots: url.searchParams.get("bots") === "1" }, limit), hour: hourOf(humans, nowS), active: activeStocks(humans, nowS) });
      }
      case "/leaders": {
        const days = url.searchParams.get("days") === "7" ? 7 : 1;
        return json({ ...meta, days, leaders: leadersOf(stock ? state.trades.filter((t) => t.stock === stock.toLowerCase()) : state.trades, nowS - days * 86_400) });
      }
      case "/trader": {
        const a = url.searchParams.get("a");
        if (!a || !ADDRESS.test(a)) return problem(400, "a is an address.");
        const mine = state.trades.filter((t) => t.trader === a.toLowerCase());
        return json({ ...meta, trades: mine.slice(0, 200), holdings: holdingsOf(mine, lastPrices(state.trades)) });
      }
      case "/calls":
        return json({ ...meta, calls: stock ? state.calls.filter((c) => c.stock === stock.toLowerCase()) : state.calls.slice(0, 200), prices: Object.fromEntries(lastPrices(state.trades)), symbols: Object.fromEntries(state.trades.map((t) => [t.stock, t.symbol])) });
      default:
        return problem(404, "Served here: /trades, /leaders, /trader, /calls.");
    }
  };
}

async function postCall(request: Request, state: FlowState, deps: FlowDeps, nowS: number): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    const parsed = (await request.json()) as unknown;
    if (!isObj(parsed)) throw new Error("not an object");
    body = parsed;
  } catch {
    return problem(400, "A call is a JSON object.");
  }
  const { author, stock, signature } = body;
  if (typeof author !== "string" || !ADDRESS.test(author)) return problem(400, "author is an address.");
  if (typeof stock !== "string" || !ADDRESS.test(stock)) return problem(400, "stock is a token address.");
  if (typeof signature !== "string" || !/^0x[0-9a-fA-F]+$/.test(signature)) return problem(400, "signature is hex.");
  const why = callProblem(body, nowS);
  if (why) return problem(400, why);
  const price = lastPrices(state.trades).get(stock.toLowerCase());
  const pool = state.pools.find((p) => p.stock === stock.toLowerCase());
  if (!pool || price === undefined) return problem(400, "Calls are taken on the stocks whose trades this app reads, once a trade has been seen.");
  const lower = author.toLowerCase();
  // MEASURED 2026-12-09: the owner's first call showed twice (two signatures, seconds apart, same view)
  if (state.calls.some((c) => c.author === lower && c.stock === stock.toLowerCase() && c.side === body.side && c.at > nowS - CALL_REPEAT_S))
    return problem(409, "You made that call within the hour already.");
  if (state.calls.filter((c) => c.author === lower && c.at > nowS - 86_400).length >= CALLS_PER_DAY) return problem(429, `At most ${CALLS_PER_DAY} calls a day from one wallet.`);
  const call: Call = { author: lower, stock: stock.toLowerCase(), symbol: pool.symbol, side: body.side as Call["side"], note: body.note as string, at: body.at as number, price, signature };
  let ok: boolean;
  try {
    ok = await deps.verify(author, callTypedData({ ...call, author }), signature);
  } catch (e) {
    return problem(502, `The signature could not be checked: ${messageOf(e)}`);
  }
  if (!ok) return problem(401, "The signature is not this wallet's. Nothing was posted.");
  const next: FlowState = { ...state, calls: [call, ...state.calls].slice(0, CALLS_MAX) };
  try {
    await deps.store!.save(JSON.stringify(next));
  } catch (e) {
    return problem(503, `The call could not be saved, try again: ${messageOf(e)}`);
  }
  return json({ call }, 201);
}

/** A store kept in memory: the dev server's, and a test's. */
export function memoryStore(initial: string | null = null): Store & { text: () => string | null } {
  let text = initial;
  return { load: async () => text, save: async (t) => void (text = t), text: () => text };
}

/**
 * A call's signature checker: recovered locally for a plain wallet, else asked of the chain (ERC-1271 /
 * ERC-6492), so a Coinbase Smart Wallet's passkey signature counts too.
 */
export function callVerifier(client: { readonly verifyTypedData: (args: { address: `0x${string}`; signature: `0x${string}` } & ReturnType<typeof callTypedData>) => Promise<boolean> }): FlowDeps["verify"] {
  return async (address, typed, signature) => {
    try {
      const signer = await recoverTypedDataAddress({ ...typed, signature: signature as `0x${string}` });
      if (signer.toLowerCase() === address.toLowerCase()) return true;
    } catch {
      // not a 65-byte signature: a smart wallet's, checked on chain below
    }
    return client.verifyTypedData({ address: address as `0x${string}`, signature: signature as `0x${string}`, ...typed });
  };
}
