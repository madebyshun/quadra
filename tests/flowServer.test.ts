import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { privateKeyToAccount } from "viem/accounts";
import type { BaseStock } from "@/adapters/http/markets";
import { BOT_TRADES, callTypedData, type FlowTrade } from "@/lib/flow";
import {
  stepFlow,
  CALLS_PER_DAY,
  callVerifier,
  decodeFlow,
  EMPTY,
  flowHandler,
  memoryStore,
  parseDexPools,
  POOL_MIN_USD,
  poolsToPoll,
  STEP_S,
  toFlowTrades,
  type FlowState,
} from "@/server/flow";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "fixtures/flow");
const DEX = JSON.parse(readFileSync(resolve(ROOT, "dexscreener-tokens.json"), "utf8")) as { pairAddress: string; baseToken: { symbol: string } }[];
const TRADES = JSON.parse(readFileSync(resolve(ROOT, "trades-tslac.json"), "utf8")) as unknown;

const TSLA = "0xb2000000000000000000001e800a7f5189430cd0";
const NVDA = "0xb20000000000000000000078ee7ce2fe4908108c";
const STOCKS = new Map<string, BaseStock>([
  ["TSLA", { address: "0xB2000000000000000000001e800a7F5189430cd0", symbol: "TSLAc" } as BaseStock],
  ["NVDA", { address: "0xB20000000000000000000078ee7CE2fe4908108C", symbol: "NVDAc" } as BaseStock],
]);
const NOW = Date.parse("2026-12-09T12:40:00Z");
/** TSLAc's pool as DexScreener names it (a Uniswap v4 pool id) */
const TSLA_POOL = DEX.find((p) => p.baseToken.symbol === "TSLAc")!.pairAddress.toLowerCase();

/** GeckoTerminal as the captures say it: page 1 has the pools, later pages none; every pool answers with TSLAc's trades. */
function gecko(status = 200) {
  return vi.fn(async (url: string | URL | Request) => {
    const u = String(url);
    if (status !== 200) return new Response("no", { status });
    if (u.includes("dexscreener")) return Response.json(DEX);
    return Response.json(u.includes(TSLA_POOL) ? TRADES : { data: [] });
  }) as unknown as typeof fetch;
}

function handler(over: Partial<Parameters<typeof flowHandler>[0]> = {}, store = memoryStore()) {
  return { store, h: flowHandler({ store, fetchImpl: gecko(), now: () => NOW, stocks: async () => STOCKS, verify: async () => true, ...over }) };
}
const get = (h: ReturnType<typeof flowHandler>, path: string) => h(new Request(`http://x/api/flow${path}`));

describe("the pool list and trades from GeckoTerminal", () => {
  it("keeps Aero's stock/USDC pools and nothing else", () => {
    const symbols = new Map([...STOCKS.values()].map((s) => [s.address.toLowerCase(), s.symbol]));
    expect(parseDexPools(DEX, symbols).map((p) => p.symbol)).toEqual(["TSLAc", "NVDAc"]);
    const one = DEX[0]!;
    expect(parseDexPools([1, { ...one, chainId: "eth" }, { ...one, pairAddress: 1 }, { ...one, baseToken: null }, { ...one, baseToken: { address: 1 } }, { ...one, volume: { h24: POOL_MIN_USD - 1 } }, { ...one, volume: null }], symbols)).toEqual([]);
    expect(parseDexPools(null, symbols)).toEqual([]);
  });
  it("reads each trade's sender, side, shares, dollars and price, and drops one with no sender", () => {
    const pool = { pool: "0x7a33", stock: TSLA, symbol: "TSLAc" };
    const trades = toFlowTrades(TRADES, pool);
    expect(trades).toHaveLength(40);
    expect(trades[0]).toMatchObject({ stock: TSLA, symbol: "TSLAc", pool: "0x7a33" });
    expect(trades.every((t) => /^0x[0-9a-f]{40}$/.test(t.trader) && t.price > 0)).toBe(true);
    const body = { data: [{ ...(TRADES as { data: { attributes: object }[] }).data[0]!, attributes: { ...(TRADES as { data: { attributes: object }[] }).data[0]!.attributes, tx_from_address: null } }] };
    expect(toFlowTrades(body, pool)).toEqual([]);
  });
  it("reads never-read pools first, then the busiest by time since", () => {
    const p = (pool: string, volume: number, polled: number) => ({ pool, stock: NVDA, symbol: "NVDAc", volume, polled });
    expect(poolsToPoll([p("a", 1, 50), p("b", 100, 90), p("c", 0, 0)], 100, 2).map((x) => x.pool)).toEqual(["c", "b"]);
  });
});

describe("decodeFlow", () => {
  it("reads only its own version, and anything else as empty", () => {
    expect(decodeFlow(null)).toBe(EMPTY);
    expect(decodeFlow("{")).toBe(EMPTY);
    expect(decodeFlow(JSON.stringify({ v: 2 }))).toBe(EMPTY);
    expect(decodeFlow(JSON.stringify({ v: 1, pools: [], trades: [], calls: [], poolsAt: "x" }))).toEqual({ ...EMPTY });
  });
});

describe("the /api/flow routes", () => {
  it("says it needs a store, and that the store could not be read", async () => {
    const off = flowHandler({ store: null, stocks: async () => STOCKS, verify: async () => true });
    expect((await get(off, "/trades")).status).toBe(503);
    const broken = flowHandler({ store: { load: async () => Promise.reject(new Error("down")), save: async () => {} }, stocks: async () => STOCKS, verify: async () => true });
    expect((await get(broken, "/trades")).status).toBe(502);
  });

  it("steps once, saves, serves the live tape and skips the step within a minute", async () => {
    const fetchImpl = gecko();
    const { h, store } = handler({ fetchImpl });
    const first = await (await get(h, "/trades?limit=5")).json();
    expect(first).toMatchObject({ pools: 2, error: null, stepAt: NOW / 1000 });
    expect(first.trades.length).toBeGreaterThan(0);
    const saved = decodeFlow(store.text());
    expect(saved.trades).toHaveLength(40);
    const calls = vi.mocked(fetchImpl).mock.calls.length;
    await get(h, "/trades");
    expect(vi.mocked(fetchImpl).mock.calls.length).toBe(calls);
  });

  it("answers with what is stored when DexScreener or GeckoTerminal refuses, naming which", async () => {
    const { h } = handler({ fetchImpl: gecko(429) });
    expect(await (await get(h, "/trades")).json()).toMatchObject({ error: "DexScreener answered HTTP 429.", trades: [] });
    const later: FlowState = { ...EMPTY, pools: [{ pool: TSLA_POOL, stock: TSLA, symbol: "TSLAc", volume: 1, polled: 0 }], poolsAt: NOW / 1000 };
    const two = handler({ fetchImpl: gecko(429) }, memoryStore(JSON.stringify(later)));
    expect(await (await get(two.h, "/trades")).json()).toMatchObject({ error: "GeckoTerminal answered HTTP 429." });
  });

  it("keeps the pools read before a refusal, and says when a step could not be saved", async () => {
    let n = 0;
    const fetchImpl = vi.fn(async (u: string) => (String(u).includes("/trades") && ++n > 1 ? new Response("no", { status: 429 }) : String(u).includes("dexscreener") ? Response.json(DEX) : Response.json(String(u).includes(TSLA_POOL) ? TRADES : { data: [] }))) as unknown as typeof fetch;
    const { h, store } = handler({ fetchImpl });
    const body = await (await get(h, "/trades?bots=1")).json();
    expect(body.error).toBe("GeckoTerminal answered HTTP 429.");
    expect(decodeFlow(store.text()).pools.filter((p) => p.polled > 0)).toHaveLength(1);
    const stuck = { ...memoryStore(), save: async () => Promise.reject(new Error("etag")) };
    expect((await (await get(handler({}, stuck).h, "/trades")).json()).error).toBe("the step could not be saved: etag");
  });

  it("filters the tape and checks its parameters", async () => {
    const { h } = handler();
    const all = await (await get(h, "/trades?bots=1&limit=500")).json();
    expect(all.trades).toHaveLength(40);
    const trader = all.trades[0].trader as string;
    const mine = await (await get(h, `/trades?bots=1&trader=${trader}&stock=${TSLA}`)).json();
    expect(mine.trades.every((t: FlowTrade) => t.trader === trader)).toBe(true);
    expect((await get(h, "/trades?stock=TSLA")).status).toBe(400);
    expect((await get(h, "/trades?trader=bob")).status).toBe(400);
    expect((await get(h, "/nope")).status).toBe(404);
  });

  it("serves the board, a trader's book and the calls", async () => {
    const { h } = handler();
    const day = await (await get(h, "/leaders")).json();
    expect(day.days).toBe(1);
    expect(Array.isArray(day.leaders)).toBe(true);
    const week = await (await get(h, `/leaders?days=7&stock=${TSLA}`)).json();
    expect(week.days).toBe(7);
    const trader = (await (await get(h, "/trades?bots=1&limit=1")).json()).trades[0].trader as string;
    const book = await (await get(h, `/trader?a=${trader}`)).json();
    expect(book.holdings[0].symbol).toBe("TSLAc");
    expect((await get(h, "/trader")).status).toBe(400);
    const calls = await (await get(h, `/calls?stock=${TSLA}`)).json();
    expect(calls.calls).toEqual([]);
    expect(calls.prices[TSLA]).toBeGreaterThan(0);
    expect((await (await get(h, "/calls")).json()).calls).toEqual([]);
  });
});

describe("posting a call", () => {
  const AUTHOR = "0x" + "a".repeat(40);
  const nowS = NOW / 1000;
  const ready = (): FlowState => {
    const trade: FlowTrade = { tx: "0x1", at: nowS - 10, pool: "0xp", stock: TSLA, symbol: "TSLAc", side: "buy", shares: 1, usd: 400, price: 400, trader: AUTHOR };
    return { ...EMPTY, stepAt: nowS, poolsAt: nowS, pools: [{ pool: "0xp", stock: TSLA, symbol: "TSLAc", volume: 1, polled: nowS }], trades: [trade] };
  };
  const body = (over: Record<string, unknown> = {}) => JSON.stringify({ author: AUTHOR, stock: TSLA, side: "buy", note: "deliveries", at: nowS, signature: "0x12", ...over });
  const post = (h: ReturnType<typeof flowHandler>, b: string, path = "/calls") => h(new Request(`http://x/api/flow${path}`, { method: "POST", body: b }));

  it("records a signed call at the last price seen", async () => {
    const { h, store } = handler({}, memoryStore(JSON.stringify(ready())));
    const res = await post(h, body());
    expect(res.status).toBe(201);
    expect((await res.json()).call).toMatchObject({ author: AUTHOR, symbol: "TSLAc", price: 400 });
    expect(decodeFlow(store.text()).calls).toHaveLength(1);
  });

  it("refuses what is not a call", async () => {
    const { h } = handler({}, memoryStore(JSON.stringify(ready())));
    expect((await post(h, body(), "/trades")).status).toBe(405);
    expect((await post(h, "{")).status).toBe(400);
    expect((await post(h, "5")).status).toBe(400);
    expect((await post(h, body({ author: "bob" }))).status).toBe(400);
    expect((await post(h, body({ stock: "TSLA" }))).status).toBe(400);
    expect((await post(h, body({ signature: "zz" }))).status).toBe(400);
    expect((await post(h, body({ side: "hold" }))).status).toBe(400);
    expect((await post(h, body({ stock: NVDA }))).status).toBe(400);
  });

  it("allows a day's limit per wallet", async () => {
    const full: FlowState = { ...ready(), calls: Array.from({ length: CALLS_PER_DAY }, (_, i) => ({ author: AUTHOR, stock: TSLA, symbol: "TSLAc", side: "buy" as const, note: "", at: nowS - 4000 - i, price: 1, signature: `0x${i}` })) };
    const { h } = handler({}, memoryStore(JSON.stringify(full)));
    expect((await post(h, body())).status).toBe(429);
  });

  it("refuses the same call again within the hour, and takes the other side", async () => {
    const once: FlowState = { ...ready(), calls: [{ author: AUTHOR, stock: TSLA, symbol: "TSLAc", side: "buy", note: "", at: nowS - 60, price: 1, signature: "0x1" }] };
    const res = await post(handler({}, memoryStore(JSON.stringify(once))).h, body());
    expect(res.status).toBe(409);
    expect((await res.json()).detail).toMatch(/within the hour/);
  });

  it("says when the signature is not the wallet's, could not be checked, or the call could not be saved", async () => {
    expect((await post(handler({ verify: async () => false }, memoryStore(JSON.stringify(ready()))).h, body())).status).toBe(401);
    expect((await post(handler({ verify: async () => Promise.reject(new Error("rpc")) }, memoryStore(JSON.stringify(ready()))).h, body())).status).toBe(502);
    const store = { ...memoryStore(JSON.stringify(ready())), save: async () => Promise.reject(new Error("etag")) };
    expect((await post(handler({}, store).h, body())).status).toBe(503);
  });
});

describe("callVerifier", () => {
  const account = privateKeyToAccount(`0x${"11".repeat(32)}`);
  const typed = callTypedData({ author: account.address, stock: TSLA, side: "buy", note: "x", at: 1 });
  it("accepts a plain wallet's own signature without asking the chain", async () => {
    const chain = vi.fn(async () => false);
    const sig = await account.signTypedData(typed);
    expect(await callVerifier({ verifyTypedData: chain })(account.address, typed, sig)).toBe(true);
    expect(chain).not.toHaveBeenCalled();
  });
  it("asks the chain for anything else, a smart wallet's signature included", async () => {
    const chain = vi.fn(async () => true);
    const other = await privateKeyToAccount(`0x${"22".repeat(32)}`).signTypedData(typed);
    expect(await callVerifier({ verifyTypedData: chain })(account.address, typed, other)).toBe(true);
    expect(await callVerifier({ verifyTypedData: chain })(account.address, typed, "0x1234")).toBe(true);
    expect(chain).toHaveBeenCalledTimes(2);
  });
});

it("keeps BOT_TRADES in step with the bots the capture shows", () => {
  expect(BOT_TRADES).toBe(20);
  expect(STEP_S).toBe(30);
});

describe("stepFlow", () => {
  const nowS = NOW / 1000;
  const pool = (n: number, polled: number) => ({ pool: `0x${n}`, stock: TSLA, symbol: "TSLAc", volume: n, polled });
  it("keeps a fresh pool list, reads only the most overdue pools, and uses the page's fetch by default", async () => {
    const pools = [1, 2, 3, 4, 5, 6].map((n) => pool(n, nowS - 100));
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string) => (seen.push(u), Response.json({ data: [] }))));
    try {
      const { state: next, error } = await stepFlow({ ...EMPTY, pools, poolsAt: nowS - 60 }, { stocks: async () => STOCKS }, nowS);
      expect(seen).toHaveLength(5);
      expect(next.pools.find((p) => p.pool === "0x1")!.polled).toBe(nowS - 100);
      expect(next.poolsAt).toBe(nowS - 60);
      expect(error).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("is served at a bare path too", async () => {
    const { h } = handler();
    expect((await h(new Request("http://x/leaders"))).status).toBe(200);
  });
});
