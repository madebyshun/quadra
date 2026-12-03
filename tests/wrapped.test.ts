import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeAbiParameters, encodeFunctionResult } from "viem";
import { USDC, WETH } from "@/config/chain";
import { CLANKER_ABI, DOPPLER_ABI } from "@/config/launchpads";
import { MULTICALL3_ABI } from "@/adapters/http/launchpad";
import type { Report } from "@/skills/types";

const card = vi.hoisted(() => ({ value: null as null | { headline: string; hero: string } }));
vi.mock("@/features/panels/KeyShare", () => ({ keyCard: () => card.value }));
vi.mock("@/skills/names", () => ({ nameOf: async (a: string) => (a.endsWith("aa") ? { kind: "verified", name: "me.base.eth" } : { kind: "none" }) }));
vi.mock("@/skills/keycheck", async (orig) => ({ ...(await orig<typeof import("@/skills/keycheck")>()), keyCheck: async () => ({ title: "k", rows: [], notes: [], sources: [] }) }));
vi.mock("@/adapters/http/markets", () => ({ baseStocks: async () => new Map([["AAPLc", { address: "0x00000000000000000000000000000000000000AB" }]]) }));
vi.mock("@/server/trades", async (orig) => ({ ...(await orig<typeof import("@/server/trades")>()), ethDaily: async () => new Map([["2026-01-02", 2000]]) }));

import {
  alchemy,
  alchemyBatch,
  codesFrom,
  inPages,
  IN_PAGE_CAP,
  keyOf,
  launchedFrom,
  launchpadOf,
  originOfCode,
  PAGE_CAP,
  parseTransfers,
  personaOf,
  RECEIPT_CAP,
  summarize,
  topShare,
  tradeArrivals,
  transfersOf,
  wrappedOf,
  YEAR_END,
  type Call,
  type Transfer,
} from "@/server/wrapped";

const ME = "0x00000000000000000000000000000000000000aa";
const POOL = "0x00000000000000000000000000000000000000bb";
const USD = USDC.address.toLowerCase();
const WE = WETH.address.toLowerCase();
const TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const word = (a: string) => `0x${a.slice(2).toLowerCase().padStart(64, "0")}`;

afterEach(() => {
  vi.useRealTimers();
  card.value = null;
});

async function timed<T>(p: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return p;
}

const tx = (o: Partial<Transfer> & { hash: string }): Transfer => ({ from: ME, to: POOL, category: "external", asset: "ETH", token: null, at: "2026-01-02T00:00:00Z", value: 1, ...o });
/** Alchemy's own shape for one transfer */
const raw = (t: Transfer) => ({ hash: t.hash, from: t.from, to: t.to, category: t.category, asset: t.asset, value: t.value, rawContract: { address: t.token }, metadata: { blockTimestamp: t.at } });

describe("inPages", () => {
  const now = Date.UTC(2026, 11, 1);
  it("reads the probe pages, never past the cap, and between only while the year fits", () => {
    const more = inPages(now);
    expect(more(0, [])).toBe(true);
    expect(more(IN_PAGE_CAP, [])).toBe(false);
    expect(more(10, [])).toBe(false);
    expect(more(10, [tx({ hash: "a", at: "2026-06-01T00:00:00Z" })])).toBe(true);
    expect(more(10, [tx({ hash: "a", at: "2026-01-02T00:00:00Z" })])).toBe(false);
    expect(inPages(Date.UTC(2030, 0, 1))(10, [tx({ hash: "a", at: "2026-06-01T00:00:00Z" })])).toBe(true);
  });
});

describe("parseTransfers", () => {
  it("drops what is malformed by field, never invents", () => {
    expect(parseTransfers(null)).toEqual({ transfers: [], pageKey: null });
    expect(parseTransfers({ transfers: "x", pageKey: 3 })).toEqual({ transfers: [], pageKey: null });
    const r = parseTransfers({
      pageKey: "next",
      transfers: [
        { hash: 1, from: "0x" },
        { hash: "0x1", from: "0xAB", to: "0xCD", category: "erc20", asset: "X", value: 2, rawContract: { address: "0xEF" }, metadata: { blockTimestamp: "2026-01-01T00:00:00Z" } },
        { hash: "0x2", from: "0xab", value: Infinity },
      ],
    });
    expect(r.pageKey).toBe("next");
    expect(r.transfers).toEqual([
      { hash: "0x1", from: "0xab", to: "0xcd", category: "erc20", asset: "X", token: "0xef", at: "2026-01-01T00:00:00Z", value: 2 },
      { hash: "0x2", from: "0xab", to: null, category: "", asset: null, token: null, at: null, value: null },
    ]);
  });
});

/** a node that pages each direction from a list, 1 transfer a page */
function pager(lists: { from?: Transfer[]; to?: Transfer[]; toEth?: Transfer[]; toBase?: Transfer[] }, extra: Record<string, (p: readonly unknown[]) => unknown> = {}): Call & { asked: string[] } {
  const asked: string[] = [];
  const call = (async (method: string, params: readonly unknown[]) => {
    asked.push(method);
    if (method === "alchemy_getAssetTransfers") {
      const q = params[0] as { fromAddress?: string; category: string[]; contractAddresses?: string[]; pageKey?: string };
      const list = q.fromAddress ? lists.from : q.contractAddresses ? lists.toBase : q.category.length === 2 ? lists.toEth : lists.to;
      const at = Number(q.pageKey ?? 0);
      const all = list ?? [];
      return { transfers: all.slice(at, at + 1).map(raw), ...(at + 1 < all.length ? { pageKey: String(at + 1) } : {}) };
    }
    const h = extra[method];
    if (!h) throw new Error(`unrouted ${method}`);
    return h(params);
  }) as Call & { asked: string[] };
  call.asked = asked;
  return call;
}

describe("transfersOf", () => {
  it("pages until the node has no more, or until the cap", async () => {
    const list = [tx({ hash: "1" }), tx({ hash: "2" }), tx({ hash: "3" })];
    expect(await transfersOf(pager({ from: list }), ME, "fromAddress", 1)).toMatchObject({ capped: false });
    const cut = await transfersOf(pager({ from: list }), ME, "fromAddress", 1, undefined, 2);
    expect(cut.transfers.map((t) => t.hash)).toEqual(["1", "2"]);
    expect(cut.capped).toBe(true);
    expect((await transfersOf(pager({ from: list }), ME, "fromAddress", 1, undefined, (p) => p < 1)).capped).toBe(true);
    expect(PAGE_CAP).toBeGreaterThan(0);
  });
});

describe("alchemy", () => {
  const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  it("asks again after a 429, and names the method (never the key) when it fails", async () => {
    vi.useFakeTimers();
    let n = 0;
    const flaky = (async () => (n++ === 0 ? answer(429, {}) : answer(200, { result: "0x1" }))) as unknown as typeof fetch;
    expect(await timed(alchemy("KEY", flaky)("eth_blockNumber", []))).toBe("0x1");
    await expect(alchemy("KEY", (async () => answer(500, {})) as unknown as typeof fetch)("m", [])).rejects.toThrow("Alchemy answered 500 to m");
    await expect(alchemy("KEY", (async () => answer(200, { error: { message: "nope" } })) as unknown as typeof fetch)("m", [])).rejects.toThrow("Alchemy refused m: nope");
    await expect(alchemy("KEY", (async () => answer(200, { error: {} })) as unknown as typeof fetch)("m", [])).rejects.toThrow("no reason given");
  });
  it("uses the global fetch by default", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ result: 7 })));
    expect(await alchemy("KEY")("m", [])).toBe(7);
    spy.mockRestore();
  });
});

describe("alchemyBatch and codesFrom", () => {
  it("asks again for items refused for rate, keeps other refusals as answered, and survives a dead batch", async () => {
    vi.useFakeTimers();
    const seen: number[][] = [];
    let round = 0;
    const fake = (async (_url: string, init: { body: string }) => {
      const items = JSON.parse(init.body) as { id: number }[];
      seen.push(items.map((i) => i.id));
      round++;
      if (round === 1) return new Response(JSON.stringify([{ id: 0, result: "a" }, { id: 1, error: { code: 429 } }, { id: 2, error: { code: -32000 } }, { id: "x" }]));
      if (round === 2) throw new Error("down");
      if (round === 3) return new Response("not json");
      return new Response(JSON.stringify([{ id: 1, result: "b" }]));
    }) as unknown as typeof fetch;
    const out = await timed(alchemyBatch("KEY", fake, 3, 1)("m", [[1], [2], [3]]));
    expect(out).toEqual(["a", "b", undefined]);
    expect(seen).toEqual([[0, 1, 2], [1], [1], [1]]);
  });
  it("gives up after five rounds, and answers nothing for a refused batch", async () => {
    vi.useFakeTimers();
    let n = 0;
    const out = await timed(alchemyBatch("KEY", (async () => (n++, new Response("", { status: 500 }))) as unknown as typeof fetch)("m", [[1]]));
    expect(out).toEqual([undefined]);
    expect(n).toBe(5);
    expect(await alchemyBatch("KEY", (async () => new Response("{}")) as unknown as typeof fetch)("m", [])).toEqual([]);
  });
  it("uses the global fetch by default", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify([{ id: 0, result: 1 }])));
    expect(await alchemyBatch("KEY")("m", [[]])).toEqual([1]);
    spy.mockRestore();
  });
  it("keeps the codes that came back, by lowercase address", async () => {
    const codes = codesFrom(async () => ["0xef", undefined]);
    expect([...(await codes(["0xAB", "0xCD"])).entries()]).toEqual([["0xab", "0xef"]]);
  });
});

describe("originOfCode", () => {
  it("knows a B20 and the pinned templates, and nothing else", () => {
    expect(originOfCode("0xEF")).toEqual({ pad: "b20", kind: null });
    expect(originOfCode("0x363d3d373d3d3d363d7336853f9f48faee51bd3db15db21eb4b9038bb7955af43d82")).toEqual({ pad: "zora", kind: "creator" });
    expect(originOfCode("0x363d3d373d3d3d363d73" + "1".repeat(40) + "5af4")).toBeNull();
    expect(originOfCode("0x6080")).toBeNull();
  });
});

describe("topShare", () => {
  it("ranks only the top half, rounded up", () => {
    expect(topShare(null)).toBeNull();
    expect(topShare(0)).toBeNull();
    expect(topShare(1)).toBeNull();
    expect(topShare(2)).toBe(37);
    expect(topShare(1000)).toBe(0.3);
    expect(topShare(100_000)).toBe(0.1);
  });
});

describe("personaOf", () => {
  const f = { signed: null, sent: 0, received: 0, nfts: 0, counterparties: 0, launched: null };
  it("takes the first rule that holds", () => {
    expect(personaOf({ ...f, launched: 1 }).persona).toBe("the launcher");
    expect(personaOf({ ...f, signed: 1000 }).persona).toBe("the machine");
    expect(personaOf({ ...f, nfts: 20 }).persona).toBe("the collector");
    expect(personaOf({ ...f, counterparties: 100 }).persona).toBe("the connector");
    expect(personaOf({ ...f, sent: 20 }).persona).toBe("the regular");
    expect(personaOf({ ...f, sent: 1 }).persona).toBe("the visitor");
    expect(personaOf({ ...f, received: 1 }).persona).toBe("the vault");
    expect(personaOf(f).persona).toBe("the ghost");
  });
});

describe("summarize", () => {
  it("counts the year, lures apart, and the longest run of days", () => {
    const sent = [
      tx({ hash: "1", at: "2026-03-01T10:00:00Z", value: 1 }),
      tx({ hash: "1", at: "2026-03-01T10:00:00Z", category: "erc20", asset: "DOG", token: "0xd0", value: 5 }),
      tx({ hash: "2", at: "2026-03-02T10:00:00Z", to: ME, category: "erc721", asset: null }),
      tx({ hash: "3", at: "2026-03-03T11:00:00Z", to: null, category: "erc20", asset: "USDC", token: USD, value: 10 }),
      tx({ hash: "4", at: "2026-05-09T11:00:00Z", category: "erc1155", asset: "ΕΤΗ" }),
      tx({ hash: "5", at: null }),
    ];
    const got = [
      tx({ hash: "6", from: POOL, to: ME, category: "erc20", asset: "ΕΤΗ", token: "0xbad" }),
      tx({ hash: "7", from: POOL, to: ME, category: "erc20", asset: "DOG", token: "0xd0", value: 1 }),
      tx({ hash: "8", from: POOL, to: ME, category: "erc20", asset: null, token: "0xd1" }),
    ];
    const s = summarize(ME, sent, got);
    expect(s).toMatchObject({ sent: 5, received: 2, lures: 1, busiestMonth: "march", busiestCount: 4, firstMove: "1 mar", topToken: "DOG", counterparties: 1, nfts: 2, ethMoved: 2, usdcMoved: 10, tokens: 2, peakHour: 10, streak: 3 });
  });
  it("dates a wallet that only receives by what it received, and has nothing for an empty one", () => {
    expect(summarize(ME, [], [tx({ hash: "1", from: POOL, to: ME, at: "2026-07-01T00:00:00Z" }), tx({ hash: "2", at: null })]).busiestMonth).toBe("july");
    const ties = summarize(ME, [tx({ hash: "1", at: "2026-02-01T05:00:00Z", value: null }), tx({ hash: "2", at: "2026-01-01T03:00:00Z", category: "erc20", asset: "B", token: "0xb" }), tx({ hash: "3", at: "2026-01-01T09:00:00Z", category: "erc20", asset: "A", token: "0xa" }), tx({ hash: "7", at: "2026-02-02T03:00:00Z", category: "erc721", asset: null })], [tx({ hash: "4", from: POOL, to: ME, category: "erc20", asset: "ETH", token: null }), tx({ hash: "5", from: POOL, to: ME, category: "erc20", asset: "B", token: "0xb", at: "2026-02-01T00:00:00Z" }), tx({ hash: "6", from: POOL, to: ME, category: "erc20", asset: "A", token: "0xa" })]);
    expect(ties).toMatchObject({ lures: 1, busiestMonth: "january", topToken: "A", peakHour: 3, ethMoved: 0 });
    expect(summarize(ME, [], [])).toMatchObject({ busiestMonth: null, busiestCount: 0, firstMove: null, topToken: null, peakHour: null, streak: 0 });
  });
});

describe("keyOf", () => {
  const report = { title: "k" } as unknown as Report;
  it("reads the key's state from the Key Check card", () => {
    expect(keyOf(null)).toEqual({ key: null, keyAge: null });
    expect(keyOf(report)).toEqual({ key: null, keyAge: null });
    card.value = { headline: "NOT FULLY CHECKED", hero: "" };
    expect(keyOf(report).key).toBeNull();
    card.value = { headline: "KEY HIDDEN", hero: "hidden" };
    expect(keyOf(report)).toEqual({ key: "hidden", keyAge: null });
    card.value = { headline: "KEY ON CHAIN", hero: "6 months" };
    expect(keyOf(report)).toEqual({ key: "on chain", keyAge: "6 months" });
    card.value = { headline: "KEY ON CHAIN", hero: "2 passkeys" };
    expect(keyOf(report).keyAge).toBeNull();
    card.value = { headline: "KEY ON CHAIN", hero: "public" };
    expect(keyOf(report).keyAge).toBeNull();
  });
});

const COIN = "0x00000000000000000000000000000000000000c1";
const receipt = (token: string, amount: string, to = ME, topics?: string[]) => ({ logs: [{ address: token, topics: topics ?? [TOPIC, word(POOL), word(to)], data: amount }] });

describe("tradeArrivals", () => {
  it("reads the base side by itself and each later payment's coin from its receipt", async () => {
    const sent = [
      tx({ hash: "0x1", at: "2026-02-01T00:00:00Z" }),
      tx({ hash: "0x1", at: "2026-02-01T00:00:00Z" }),
      tx({ hash: "0x2", at: "2026-01-01T00:00:00Z" }),
      tx({ hash: "0x3", category: "erc20", token: USD, asset: "USDC", at: "2026-02-02T00:00:00Z" }),
      tx({ hash: "0x4", category: "internal", at: "2026-02-03T00:00:00Z" }),
      tx({ hash: "0x5", category: "erc20", token: WE, asset: "WETH", at: "2026-02-04T00:00:00Z" }),
      tx({ hash: "0x6", category: "erc20", token: "0xd0", asset: "DOG", at: "2026-02-05T00:00:00Z" }),
      tx({ hash: "0x7", at: null }),
    ];
    const receipts: Record<string, unknown> = {
      "0x1": receipt(COIN, "0x0de0b6b3a7640000"),
      "0x3": { logs: [receipt(USD, "0x1").logs[0], receipt(COIN, "0x", POOL).logs[0], receipt(COIN, "0x", ME, [TOPIC]).logs[0], { address: 1, topics: [TOPIC, word(POOL), word(ME)], data: "0x1" }, { topics: "x" }, ...receipt(COIN, "0x").logs] },
      "0x4": { logs: [...receipt("0x00000000000000000000000000000000000000c2", "0x1").logs, ...receipt("0x00000000000000000000000000000000000000c3", "0x1").logs] },
      "0x5": receipt("0x00000000000000000000000000000000000000c4", "zz"),
    };
    const call = pager(
      { toEth: [tx({ hash: "0xe1", from: POOL, to: ME, at: "2026-02-01T00:00:00Z" }), tx({ hash: "0xe0", from: POOL, to: ME, at: "2026-01-01T00:00:00Z" }), tx({ hash: "0xe2", at: null })], toBase: [] },
      {
        eth_getTransactionReceipt: ([h]) => receipts[h as string] ?? null,
        alchemy_getTokenMetadata: ([t]) => t === "0x00000000000000000000000000000000000000c3" ? undefined :  (t === COIN ? { symbol: "COIN", decimals: 18 } : t === "0x00000000000000000000000000000000000000c2" ? { symbol: 3, decimals: "x" } : { decimals: 0 }),
      },
    );
    const r = await tradeArrivals(call, ME, 1, sent, "2026-01-15T00:00:00Z");
    expect(r.capped).toBe(false);
    expect(r.transfers.map((t) => [t.hash, t.asset, t.value])).toEqual([["0xe1", "ETH", 1], ["0x1", "COIN", 1], ["0x3", "COIN", 0]]);
  });

  it("asks a failed read again through no batch at all, and cuts the base side at the last receipt past the cap", async () => {
    const sent = Array.from({ length: RECEIPT_CAP + 1 }, (_, k) => tx({ hash: `0x${k}`, at: new Date(Date.UTC(2026, 0, 1) + k * 60_000).toISOString() }));
    const late = tx({ hash: "0xlate", from: POOL, to: ME, at: "2026-12-01T00:00:00Z" });
    const early = tx({ hash: "0xearly", from: POOL, to: ME, at: "2026-01-01T00:01:00Z" });
    const call = pager({ toEth: [early, late], toBase: [] }, { eth_getTransactionReceipt: () => { throw new Error("x"); }, alchemy_getTokenMetadata: () => ({}) });
    const r = await tradeArrivals(call, ME, 1, sent);
    expect(r.capped).toBe(true);
    expect(r.transfers.map((t) => t.hash)).toEqual(["0xearly"]);
  });

  it("uses a batch when given one", async () => {
    const batch = vi.fn(async (_m: string, p: readonly (readonly unknown[])[]) => p.map(() => undefined));
    const r = await tradeArrivals(pager({ toEth: [], toBase: [] }), ME, 1, [tx({ hash: "0x1" })], null, batch);
    expect(batch).toHaveBeenCalledTimes(2);
    expect(r.transfers).toEqual([]);
  });
});

const ZORA_HIT = encodeAbiParameters([{ type: "uint8" }], [1]);
const clanker = (token: string) => encodeFunctionResult({ abi: CLANKER_ABI, functionName: "deploymentInfoForToken", result: [token as `0x${string}`, POOL, POOL] });
const doppler = (supply: bigint) => encodeFunctionResult({ abi: DOPPLER_ABI, functionName: "getAssetData", result: [POOL, POOL, POOL, POOL, POOL, POOL, POOL, 0n, supply, POOL] });
const multicall = (rows: { success: boolean; returnData: `0x${string}` }[]) => encodeFunctionResult({ abi: MULTICALL3_ABI, functionName: "aggregate3", result: rows } as never);
const no = { success: false, returnData: "0x" as `0x${string}` };
const coin = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const bought = (token: string, times = 1) => Array.from({ length: times }, (_, k) => tx({ hash: `${token}${k}`, category: "erc20", token, asset: "X" }));

describe("launchpadOf", () => {
  it("names a coin from its template first, then asks Zora, Clanker and the Airlock, and remembers what it read", async () => {
    const [b20, zora, clank, notClank, dop, dopEmpty, none] = [1, 2, 3, 4, 5, 6, 7].map((n) => coin(0x1000 + n));
    const transfers = [...bought(b20!), ...bought(zora!, 3), ...bought(clank!, 2), ...bought(notClank!), ...bought(dop!), ...bought(dopEmpty!), ...bought(none!), tx({ hash: "s", category: "erc20", token: "0xab" }), tx({ hash: "e", token: null, category: "erc20" }), tx({ hash: "u", category: "erc20", token: USD })];
    let calls = 0;
    const call: Call = async () => {
      calls++;
      return multicall([
        { success: true, returnData: ZORA_HIT }, no, no,
        no, { success: true, returnData: clanker(clank!) }, no,
        no, { success: true, returnData: clanker(POOL) }, no,
        no, { success: true, returnData: "0x" }, { success: true, returnData: doppler(5n) },
        { success: true, returnData: "0x00" }, no, { success: true, returnData: doppler(0n) },
        no, no, { success: true, returnData: "0x" },
      ]);
    };
    const codes = async () => new Map([[b20!, "0xef"], [zora!, "0x6080"]]);
    const out = await launchpadOf(call, transfers, new Set(["0xab"]), codes);
    expect(Object.fromEntries(out)).toEqual({
      [b20!]: { pad: "b20", kind: null },
      [zora!]: { pad: "zora", kind: "creator" },
      [clank!]: { pad: "clanker", kind: null },
      [dop!]: { pad: "doppler", kind: null },
    });
    expect(calls).toBe(1);
    // read again: b20 and zora came from the cache; the rest had no code read, so they are asked again
    const again = await launchpadOf(call, transfers, new Set(["0xab"]), codes);
    expect(again.get(b20!)).toEqual({ pad: "b20", kind: null });
    expect(again.get(zora!)).toEqual({ pad: "zora", kind: "creator" });
  });

  it("leaves a coin unnamed when its code or its factories go unanswered", async () => {
    const t = coin(0x2001);
    const out = await launchpadOf(async () => { throw new Error("down"); }, bought(t), new Set(), async () => { throw new Error("down"); });
    expect(out.size).toBe(0);
    expect((await launchpadOf(async () => multicall([no, no, no]), bought(t), new Set())).size).toBe(0);
    const u = coin(0x2002);
    expect((await launchpadOf(async () => { throw new Error("down"); }, bought(u), new Set(), async () => new Map([[u, "0x6080"]]))).size).toBe(0);
    const v = coin(0x2003);
    expect((await launchpadOf(async () => multicall([no, no, no]), bought(v), new Set(), async () => new Map([[v, "0x6080"]]))).size).toBe(0);
    expect((await launchpadOf(vi.fn(), bought(v), new Set())).size).toBe(0);
  });

  it("skips the multicall when every coin was named from its code", async () => {
    const t = coin(0x3001);
    const call = vi.fn();
    await launchpadOf(call, bought(t), new Set(), async () => new Map([[t, "0xef"]]));
    expect(call).not.toHaveBeenCalled();
  });
});

describe("launchedFrom", () => {
  it("counts the coins this address launched, and nothing it cannot read", async () => {
    const index = (body: unknown, ok = true) => async () => new Response(JSON.stringify(body), { status: ok ? 200 : 500 });
    expect(await launchedFrom(index({ coins: [{ creator: ME.toUpperCase().replace("0X", "0x") }, { creator: POOL }, {}] }), "/api/launchpad")(ME)).toBe(1);
    expect(await launchedFrom(index({}, false), "/p")(ME)).toBeNull();
    expect(await launchedFrom(index({ coins: 1 }), "/p")(ME)).toBeNull();
  });
});

describe("wrappedOf", () => {
  const signer = (code: unknown, nonce: (b: string) => unknown = (b) => (Number(b) >= YEAR_END ? "0x5" : "0x0")) => ({
    eth_getCode: () => (code instanceof Error ? (() => { throw code; })() : code),
    eth_getTransactionCount: ([, b]: readonly unknown[]) => nonce(b as string),
  });

  it("reads a year with every source answering", async () => {
    const out = [tx({ hash: "0x1", at: "2026-01-02T00:00:00Z", value: 0.01 }), tx({ hash: "0x2", at: "2026-01-02T05:00:00Z", category: "erc20", token: coin(0x9), asset: "X", value: 3 })];
    const got = [tx({ hash: "0x1", from: POOL, to: ME, category: "erc20", token: coin(0x9), asset: "X", value: 3 }), tx({ hash: "0x2", from: POOL, to: ME, category: "erc20", token: USD, asset: "USDC", value: 30 })];
    const call = pager({ from: out, to: got }, { ...signer("0xef0100" + "1".repeat(40)), eth_call: () => multicall([no, no, no]) });
    card.value = { headline: "KEY ON CHAIN", hero: "1 month" };
    const w = await wrappedOf(ME, { call, name: async () => null, key: async () => ({}) as Report, launched: async () => 2, latest: async () => YEAR_END + 100, eth: async () => new Map([["2026-01-02", 2000]]), stocks: async () => new Set(), codes: async () => new Map() });
    expect(w).toMatchObject({ name: null, signed: 5, sent: 2, received: 2, capped: false, launched: 2, key: "on chain", keyAge: "1 month", persona: "the launcher" });
    expect(w.trades).toMatchObject({ swaps: 2, through: null });
  });

  it("falls back to its own readers, and reads the head itself", async () => {
    const call = pager({ from: [], to: [] }, { eth_blockNumber: () => "0x10", ...signer("0x6080") });
    const w = await wrappedOf(ME, { call });
    expect(w).toMatchObject({ name: "me.base.eth", signed: null, launched: null, key: null, persona: "the ghost" });
    expect(w.trades).toMatchObject({ swaps: 0 });
    const other = await wrappedOf("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045", { call, eth: async () => { throw new Error("x"); } });
    expect(other.name).toBe("vitalik.eth");
    expect(other.trades).toBeNull();
  });

  it("says nothing signed when the code or a nonce cannot be read", async () => {
    const base = { latest: async () => 1, name: async () => null, key: async () => ({}) as Report, eth: async () => new Map(), stocks: async () => new Set<string>() };
    expect((await wrappedOf(ME, { ...base, call: pager({}, signer(new Error("x"))) })).signed).toBeNull();
    expect((await wrappedOf(ME, { ...base, call: pager({}, signer(5)) })).signed).toBeNull();
    expect((await wrappedOf(ME, { ...base, call: pager({}, signer("0x", () => { throw new Error("x"); })) })).signed).toBeNull();
  });

  it("reads a capped year's trades only up to the earlier of the two last days, with the arrivals from receipts", async () => {
    const many = Array.from({ length: IN_PAGE_CAP + 5 }, (_, k) => tx({ hash: `0xa${k}`, from: POOL, to: ME, category: "erc20", token: coin(0x77), asset: "AIR", at: "2026-01-01T00:00:00Z" }));
    const out = [...Array.from({ length: 41 }, (_, k) => tx({ hash: `0xb${k}`, at: "2026-03-01T00:00:00Z" })), tx({ hash: "0xbz", at: null })];
    const call = pager({ from: out, to: many, toEth: [], toBase: [] }, { ...signer("0x"), eth_getTransactionReceipt: () => receipt(COIN, "0x1"), alchemy_getTokenMetadata: () => ({ symbol: "COIN", decimals: 0 }), eth_call: () => multicall([no, no, no, no, no, no]) });
    const w = await wrappedOf(ME, { call, latest: async () => 1, name: async () => null, key: async () => ({}) as Report, eth: async () => new Map(), stocks: async () => { throw new Error("x"); } });
    expect(w.capped).toBe(true);
    expect(w.trades!.through).toBe("2026-03-01");
  });
});
