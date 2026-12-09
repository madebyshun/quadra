import { describe, expect, it } from "vitest";
import { FLOW_ABSENT, parseActive, flowCalls, flowLeaders, flowTrader, flowTrades, parseCall, parseHolding, parseLeader, parseTrade, postCall } from "@/adapters/http/flow";
import { json, net, useNet } from "./net";

useNet();

const A = "0x" + "a".repeat(40);
const S = "0x" + "1".repeat(40);
const TRADE = { tx: "0xt", at: 5, pool: "0xp", stock: S, symbol: "TSLAc", side: "buy", shares: 1, usd: 400, price: 400, trader: A };
const LEADER = { trader: A, top: "TSLAc", realized: 1, open: 2, volume: 3, trades: 4 };
const HOLDING = { stock: S, symbol: "TSLAc", shares: 1, cost: 1, realized: 0, last: 1, bought: 1, sold: 0 };
const CALL = { author: A, stock: S, symbol: "TSLAc", side: "sell", note: "x", at: 5, price: 400, signature: "0x1" };
const META = { stepAt: 9, since: 1, pools: 7, error: null };

describe("parsing flow rows", () => {
  it("keeps whole rows and drops any with a field missing or wrong", () => {
    expect(parseTrade(TRADE)).toEqual(TRADE);
    expect([parseTrade(null), parseTrade({ ...TRADE, trader: "bob" }), parseTrade({ ...TRADE, stock: "x" }), parseTrade({ ...TRADE, side: "hold" }), parseTrade({ ...TRADE, usd: "x" }), parseTrade({ ...TRADE, tx: null })]).toEqual([null, null, null, null, null, null]);
    expect(parseLeader(LEADER)).toEqual(LEADER);
    expect([parseLeader(1), parseLeader({ ...LEADER, trader: "x" }), parseLeader({ ...LEADER, top: null }), parseLeader({ ...LEADER, open: null })]).toEqual([null, null, null, null]);
    expect(parseHolding(HOLDING)).toEqual(HOLDING);
    expect([parseHolding(1), parseHolding({ ...HOLDING, cost: null }), parseHolding({ ...HOLDING, symbol: null })]).toEqual([null, null, null]);
    expect(parseCall(CALL)).toEqual(CALL);
    expect([parseCall(1), parseCall({ ...CALL, author: "x" }), parseCall({ ...CALL, note: 1 }), parseCall({ ...CALL, side: "x" }), parseCall({ ...CALL, price: null }), parseCall({ ...CALL, signature: null })]).toEqual([null, null, null, null, null, null]);
  });
});

describe("the hour and the busiest stocks", () => {
  it("keeps whole entries and reads a missing hour as zeros", async () => {
    const ACT = { stock: S, symbol: "TSLAc", usd: 9, trades: 2, last: 400 };
    expect(parseActive(ACT)).toEqual(ACT);
    expect([parseActive(1), parseActive({ ...ACT, stock: "x" }), parseActive({ ...ACT, symbol: 1 }), parseActive({ ...ACT, usd: "9" }), parseActive({ ...ACT, last: null })]).toEqual([null, null, null, null, null]);
    net({ get: () => ({ ...META, trades: [], hour: { trades: 3, traders: "x", usd: Infinity }, active: [ACT, { bad: 1 }] }) });
    expect(await flowTrades()).toMatchObject({ hour: { trades: 3, traders: 0, usd: 0 }, active: [ACT] });
  });
});

describe("reading flow", () => {
  it("asks for the tape with its filters, and reads the board, a book and the calls", async () => {
    const calls = net({
      get: (u) =>
        u.startsWith("/api/flow/trades") ? { ...META, trades: [TRADE, { bad: 1 }] } : u.startsWith("/api/flow/leaders") ? { ...META, leaders: [LEADER] } : u.startsWith("/api/flow/trader") ? { ...META, trades: [TRADE], holdings: [HOLDING] } : u.startsWith("/api/flow/calls") ? { ...META, error: "429", calls: [CALL], prices: { [S]: 410, junk: "x" }, symbols: { [S]: "TSLAc", junk: 1 } } : undefined,
    });
    expect((await flowTrades({ stock: S, traders: [A], bots: true, limit: 5 })).trades).toEqual([TRADE]);
    expect(calls[0]!.url).toBe(`/api/flow/trades?stock=${S}&trader=${A}&bots=1&limit=5`);
    await flowTrades();
    expect(calls[1]!.url).toBe("/api/flow/trades?");
    expect(await flowLeaders(7, S)).toMatchObject({ pools: 7, leaders: [LEADER] });
    expect(calls[2]!.url).toBe(`/api/flow/leaders?days=7&stock=${S}`);
    await flowLeaders(1);
    expect((await flowTrader(A)).holdings).toEqual([HOLDING]);
    const c = await flowCalls(S);
    expect(c.prices.get(S)).toBe(410);
    expect(c.prices.size).toBe(1);
    expect([...c.symbols]).toEqual([[S, "TSLAc"]]);
    expect(c.error).toBe("429");
    await flowCalls();
    expect(calls.at(-1)!.url).toBe("/api/flow/calls");
  });

  it("reads a body with no meta as nothing read yet", async () => {
    net({ get: () => ({ trades: "x" }) });
    expect(await flowTrades()).toEqual({ stepAt: 0, since: null, pools: 0, error: null, trades: [], hour: { trades: 0, traders: 0, usd: 0 }, active: [] });
  });

  it("says the server is absent when the answer is not JSON, and passes the server's own words on a refusal", async () => {
    net({ get: (u) => (u.includes("trades") ? new Response("<html>", { status: 200 }) : u.includes("leaders") ? json([1]) : u.includes("calls") ? json({ detail: "busy" }, 503) : json({}, 500)) });
    await expect(flowTrades()).rejects.toThrow(FLOW_ABSENT);
    await expect(flowLeaders(1)).rejects.toThrow(FLOW_ABSENT);
    await expect(flowCalls()).rejects.toThrow("busy");
    await expect(flowTrader(A)).rejects.toThrow("HTTP 500");
  });

  it("posts a call and reads it back", async () => {
    net({ post: (_u, b) => ((b as { note: string }).note === "bad" ? json({ call: null }, 201) : json({ call: CALL }, 201)) });
    const call = { author: A, stock: S, side: "sell" as const, note: "x", at: 5, signature: "0x1" };
    expect(await postCall(call)).toEqual(CALL);
    await expect(postCall({ ...call, note: "bad" })).rejects.toThrow("did not send the call back");
  });
});
