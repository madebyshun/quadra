import { isObj, listOf, numOf, strOf } from "@/skills/json";
import type { Active, Call, FlowTrade, Leader } from "@/lib/flow";
import type { Holding } from "@/lib/flow";

/**
 * The browser's half of flow (`server/flow.ts`): the stocks' live trades, the human traders' board,
 * one trader's book, and calls, from one route on this app's server. Every row is re-read field by
 * field; a row missing a field is dropped, never filled in.
 */

export const FLOW_PATH = "/api/flow";
const SERVER_HEADER = "x-quadra";
export const FLOW_ABSENT = "Flow is not running here: this build has no server for it.";

const ADDRESS = /^0x[0-9a-f]{40}$/;

export type FlowMeta = {
  /** unix seconds of the server's last read */
  readonly stepAt: number;
  /** unix seconds of the oldest trade kept, or null with none */
  readonly since: number | null;
  readonly pools: number;
  /** why the last read failed, or null */
  readonly error: string | null;
};

function metaOf(body: Record<string, unknown>): FlowMeta {
  return { stepAt: numOf(body.stepAt) ?? 0, since: numOf(body.since), pools: numOf(body.pools) ?? 0, error: strOf(body.error) };
}

export function parseTrade(v: unknown): FlowTrade | null {
  if (!isObj(v)) return null;
  const tx = strOf(v.tx), pool = strOf(v.pool), stock = strOf(v.stock), symbol = strOf(v.symbol), trader = strOf(v.trader);
  const at = numOf(v.at), shares = numOf(v.shares), usd = numOf(v.usd), price = numOf(v.price);
  if (!tx || !pool || !stock || !symbol || !trader || !ADDRESS.test(trader) || !ADDRESS.test(stock)) return null;
  if (at === null || shares === null || usd === null || price === null || (v.side !== "buy" && v.side !== "sell")) return null;
  return { tx, at, pool, stock, symbol, side: v.side, shares, usd, price, trader };
}

export function parseLeader(v: unknown): Leader | null {
  if (!isObj(v)) return null;
  const trader = strOf(v.trader), top = strOf(v.top);
  const realized = numOf(v.realized), open = numOf(v.open), volume = numOf(v.volume), trades = numOf(v.trades);
  if (!trader || !ADDRESS.test(trader) || !top || realized === null || open === null || volume === null || trades === null) return null;
  return { trader, top, realized, open, volume, trades };
}

export function parseHolding(v: unknown): Holding | null {
  if (!isObj(v)) return null;
  const stock = strOf(v.stock), symbol = strOf(v.symbol);
  const n = ["shares", "cost", "realized", "last", "bought", "sold"].map((k) => numOf(v[k]));
  if (!stock || !symbol || n.some((x) => x === null)) return null;
  const [shares, cost, realized, last, bought, sold] = n as number[];
  return { stock, symbol, shares: shares!, cost: cost!, realized: realized!, last: last!, bought: bought!, sold: sold! };
}

export function parseCall(v: unknown): Call | null {
  if (!isObj(v)) return null;
  const author = strOf(v.author), stock = strOf(v.stock), symbol = strOf(v.symbol), signature = strOf(v.signature);
  const at = numOf(v.at), price = numOf(v.price);
  if (!author || !ADDRESS.test(author) || !stock || !symbol || !signature || at === null || price === null || typeof v.note !== "string" || (v.side !== "buy" && v.side !== "sell")) return null;
  return { author, stock, symbol, side: v.side, note: v.note, at, price, signature };
}

const pick = <T,>(list: unknown, parse: (v: unknown) => T | null): T[] => listOf(list).flatMap((v) => {
  const p = parse(v);
  return p === null ? [] : [p];
});

async function read(path: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const res = await fetch(`${FLOW_PATH}${path}`, { ...init, headers: { [SERVER_HEADER]: "1", accept: "application/json", ...(init?.headers ?? {}) } });
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(FLOW_ABSENT);
  }
  if (!isObj(body)) throw new Error(FLOW_ABSENT);
  if (!res.ok) throw new Error(strOf(body.detail) ?? `Flow answered HTTP ${res.status}.`);
  return body;
}

export async function flowTrades(q: { readonly stock?: string; readonly traders?: readonly string[]; readonly bots?: boolean; readonly limit?: number } = {}) {
  const p = new URLSearchParams();
  if (q.stock) p.set("stock", q.stock);
  if (q.traders) p.set("trader", q.traders.join(","));
  if (q.bots) p.set("bots", "1");
  if (q.limit) p.set("limit", String(q.limit));
  const body = await read(`/trades?${p}`);
  const h = isObj(body.hour) ? body.hour : {};
  const hour = { trades: numOr0(h.trades), traders: numOr0(h.traders), usd: numOr0(h.usd) };
  return { ...metaOf(body), trades: pick(body.trades, parseTrade), hour, active: pick(body.active, parseActive) };
}

const numOr0 = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

export function parseActive(v: unknown): Active | null {
  if (!isObj(v) || typeof v.stock !== "string" || !ADDRESS.test(v.stock) || typeof v.symbol !== "string") return null;
  if (typeof v.usd !== "number" || typeof v.trades !== "number" || typeof v.last !== "number") return null;
  return { stock: v.stock, symbol: v.symbol, usd: v.usd, trades: v.trades, last: v.last };
}

export async function flowLeaders(days: 1 | 7, stock?: string) {
  const p = new URLSearchParams({ days: String(days) });
  if (stock) p.set("stock", stock);
  const body = await read(`/leaders?${p}`);
  return { ...metaOf(body), leaders: pick(body.leaders, parseLeader) };
}

export async function flowTrader(address: string) {
  const body = await read(`/trader?a=${address}`);
  return { ...metaOf(body), trades: pick(body.trades, parseTrade), holdings: pick(body.holdings, parseHolding) };
}

export async function flowCalls(stock?: string) {
  const body = await read(`/calls${stock ? `?stock=${stock}` : ""}`);
  const prices = new Map<string, number>();
  if (isObj(body.prices)) for (const [k, v] of Object.entries(body.prices)) if (typeof v === "number") prices.set(k, v);
  const symbols = new Map<string, string>();
  if (isObj(body.symbols)) for (const [k, v] of Object.entries(body.symbols)) if (typeof v === "string") symbols.set(k, v);
  return { ...metaOf(body), calls: pick(body.calls, parseCall), prices, symbols };
}

export async function postCall(call: Pick<Call, "author" | "stock" | "side" | "note" | "at" | "signature">): Promise<Call> {
  const body = await read("/calls", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(call) });
  const c = parseCall(body.call);
  if (!c) throw new Error("The server did not send the call back.");
  return c;
}
