import { describe, expect, it } from "vitest";
import {
  BOT_TRADES,
  botsOf,
  callMove,
  callProblem,
  callTypedData,
  feedOf,
  holdingsOf,
  KEEP_MAX,
  KEEP_S,
  lastPrices,
  leadersOf,
  mergeTrades,
  NOTE_MAX,
  tradeKey,
  type FlowTrade,
} from "@/lib/flow";

const A = "0x" + "a".repeat(40);
const B = "0x" + "b".repeat(40);
const S1 = "0x" + "1".repeat(40);
const S2 = "0x" + "2".repeat(40);

function t(over: Partial<FlowTrade>): FlowTrade {
  return { tx: "0xt", at: 1000, pool: "0xp", stock: S1, symbol: "NVDAc", side: "buy", shares: 1, usd: 100, price: 100, trader: A, ...over };
}

describe("mergeTrades", () => {
  it("keeps one copy of a trade, newest first, and drops what is older than a week", () => {
    const now = 10 * 86_400;
    const old = t({ tx: "0xold", at: now - KEEP_S - 1 });
    const a = t({ tx: "0xa", at: now - 10 });
    const b = t({ tx: "0xb", at: now - 5 });
    expect(mergeTrades([a, old], [b, a], now).map((x) => x.tx)).toEqual(["0xb", "0xa"]);
  });
  it("keeps at most KEEP_MAX", () => {
    const many = Array.from({ length: KEEP_MAX + 3 }, (_, i) => t({ tx: `0x${i}`, at: 100 + i }));
    expect(mergeTrades([], many, 200)).toHaveLength(KEEP_MAX);
  });
  it("tells apart two swaps in one transaction", () => {
    expect(tradeKey(t({ side: "buy" }))).not.toBe(tradeKey(t({ side: "sell" })));
  });
});

describe("botsOf", () => {
  it("marks a sender with BOT_TRADES trades inside six hours, and not one spread over days", () => {
    const fast = Array.from({ length: BOT_TRADES }, (_, i) => t({ trader: A, at: i * 60, tx: `0xa${i}` }));
    const slow = Array.from({ length: BOT_TRADES }, (_, i) => t({ trader: B, at: i * 86_400, tx: `0xb${i}` }));
    const few = [t({ trader: "0x" + "c".repeat(40) })];
    expect([...botsOf([...fast, ...slow, ...few])]).toEqual([A]);
  });
});

describe("holdingsOf", () => {
  it("matches sales first in first out and leaves unknown cost out of profit", () => {
    const h = holdingsOf(
      [
        t({ at: 3, side: "sell", shares: 3, price: 130, usd: 390 }),
        t({ at: 1, side: "buy", shares: 1, price: 100 }),
        t({ at: 2, side: "buy", shares: 1, price: 120, usd: 120 }),
        t({ at: 4, side: "buy", shares: 2, price: 110, usd: 220, stock: S2, symbol: "TSLAc" }),
      ],
      new Map([[S2, 115]]),
    );
    expect(h[0]).toMatchObject({ stock: S1, shares: 0, cost: 0, realized: 40, last: 0, bought: 220, sold: 390 });
    expect(h[1]).toMatchObject({ stock: S2, shares: 2, cost: 220, realized: 0, last: 115 });
  });
  it("keeps the rest of a lot a sale only partly used", () => {
    const [h] = holdingsOf([t({ at: 1, shares: 2, price: 100 }), t({ at: 2, side: "sell", shares: 0.5, price: 120 })], new Map());
    expect(h).toMatchObject({ shares: 1.5, cost: 150, realized: 10 });
  });
});

describe("lastPrices", () => {
  it("is each stock's newest price", () => {
    expect(lastPrices([t({ at: 1, price: 1 }), t({ at: 3, price: 3 }), t({ at: 2, price: 2 })]).get(S1)).toBe(3);
  });
});

describe("leadersOf", () => {
  it("ranks humans by realized profit then volume, inside the window, without bots", () => {
    const bot = Array.from({ length: BOT_TRADES }, (_, i) => t({ trader: "0x" + "9".repeat(40), at: 500 + i, tx: `0x9${i}`, usd: 1e6 }));
    const rows = leadersOf(
      [
        ...bot,
        t({ trader: A, at: 600, side: "buy", price: 100, usd: 100 }),
        t({ trader: A, at: 700, side: "sell", price: 150, usd: 150, tx: "0xa2" }),
        t({ trader: A, at: 710, side: "buy", stock: S2, symbol: "TSLAc", price: 10, usd: 10, tx: "0xa3" }),
        t({ trader: B, at: 650, side: "buy", price: 100, usd: 500 }),
        t({ trader: B, at: 1, side: "buy", price: 100, usd: 999, tx: "0xold" }),
      ],
      100,
    );
    expect(rows.map((r) => r.trader)).toEqual([A, B]);
    expect(rows[0]).toMatchObject({ realized: 50, volume: 260, trades: 3, top: "NVDAc" });
    expect(rows[1]).toMatchObject({ realized: 0, volume: 500, open: 50, trades: 1 });
  });
  it("breaks a tie in profit by volume", () => {
    const rows = leadersOf([t({ trader: A, usd: 10 }), t({ trader: B, usd: 20, tx: "0xb" })], 0);
    expect(rows.map((r) => r.trader)).toEqual([B, A]);
  });
});

describe("feedOf", () => {
  const bot = Array.from({ length: BOT_TRADES }, (_, i) => t({ trader: B, at: i, tx: `0xb${i}` }));
  const human = t({ trader: A, at: 50, tx: "0xh" });
  const other = t({ trader: A, at: 60, tx: "0xo", stock: S2 });
  it("leaves bots out unless asked and filters by stock and trader", () => {
    expect(feedOf([...bot, human, other], {}).map((x) => x.tx)).toEqual(["0xo", "0xh"]);
    expect(feedOf([...bot, human], { bots: true }, 3)).toHaveLength(3);
    expect(feedOf([human, other], { stock: S2.toUpperCase() }).map((x) => x.tx)).toEqual(["0xo"]);
    expect(feedOf([human, ...bot], { traders: new Set([B]), bots: true })).toHaveLength(BOT_TRADES);
  });
});

describe("calls", () => {
  it("signs over the app's domain on Base", () => {
    const d = callTypedData({ author: A, stock: S1, side: "buy", note: "x", at: 5 });
    expect(d.domain).toEqual({ name: "base stock calls", version: "1", chainId: 8453 });
    expect(d.message.at).toBe(5n);
  });
  it("moves with the price for a buy and against it for a sell, and is not read without both prices", () => {
    expect(callMove({ side: "buy", price: 100 }, 110)).toBeCloseTo(0.1);
    expect(callMove({ side: "sell", price: 100 }, 110)).toBeCloseTo(-0.1);
    expect(callMove({ side: "buy", price: 100 }, undefined)).toBeNull();
    expect(callMove({ side: "buy", price: 0 }, 1)).toBeNull();
    expect(callMove({ side: "buy", price: 1 }, 0)).toBeNull();
  });
  it("refuses a bad side, a long or non-ASCII note, or a stale time", () => {
    expect(callProblem({ side: "hold", note: "", at: 0 }, 0)).toMatch(/buy or a sell/);
    expect(callProblem({ side: "buy", note: "x".repeat(NOTE_MAX + 1), at: 0 }, 0)).toMatch(/at most/);
    expect(callProblem({ side: "buy", note: 5, at: 0 }, 0)).toMatch(/at most/);
    expect(callProblem({ side: "buy", note: "Ε", at: 0 }, 0)).toMatch(/ASCII/);
    expect(callProblem({ side: "buy", note: "ok", at: 0 }, 601)).toMatch(/ten minutes/);
    expect(callProblem({ side: "buy", note: "ok", at: 1.5 }, 1)).toMatch(/ten minutes/);
    expect(callProblem({ side: "sell", note: "ok", at: 10 }, 20)).toBeNull();
  });
});

describe("the hour", () => {
  it("counts people's trades in the last hour and ranks the stocks by dollars, the last price the newest", async () => {
    const { activeStocks, hourOf } = await import("@/lib/flow");
    const N = 100_000;
    const t = (o: Record<string, unknown>) => ({ tx: "0x1", at: N - 10, pool: "0xp", stock: "0x" + "1".repeat(40), symbol: "TSLAc", side: "buy" as const, shares: 1, usd: 10, price: 400, trader: "0x" + "a".repeat(40), ...o });
    const trades = [t({ at: N - 5, price: 410 }), t({ at: N - 50, price: 390 }), t({ at: N - 7200 }), t({ stock: "0x" + "2".repeat(40), symbol: "NVDAc", usd: 50, trader: "0x" + "b".repeat(40) })];
    expect(hourOf(trades, N)).toEqual({ trades: 3, traders: 2, usd: 70 });
    expect(activeStocks(trades, N)).toEqual([
      { stock: "0x" + "2".repeat(40), symbol: "NVDAc", usd: 50, trades: 1, last: 400 },
      { stock: "0x" + "1".repeat(40), symbol: "TSLAc", usd: 20, trades: 2, last: 410 },
    ]);
  });
});
