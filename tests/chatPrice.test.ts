import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseAbi } from "viem";

const M = vi.hoisted(() => ({ spots: new Map<string, unknown>() }));
vi.mock("@/adapters/http/markets", async (orig) => ({ ...(await orig<typeof import("@/adapters/http/markets")>()), parseSpots: () => M.spots }));

import { forgetCatalog } from "@/adapters/http/markets";
import { STOCK_FEEDS } from "@/config/stockFeeds";
import { readPrice, SITE } from "@/lib/chatPrice";
import { resolveChatAsset } from "@/lib/chatLaunchParser";
import { ETH } from "@/lib/erc20";
import { contractAt, ethCalls, net, RpcError, useNet } from "./net";

useNet();

/**
 * Prices the chat and the bot can say: a market price, Chainlink's per-share reference for a Coinbase stock
 * with no pool, or why there is none — and the tokens they can now be asked about by name: every stock on
 * Coinbase's list, and a coin launched here by its ticker.
 */
const AAPL = "0xb20000000000000000000000000000000000aaa1";
const RKT = "0xb20000000000000000000000000000000000bbb2";
const COINBASE = "/api/stocks/base";
const list = {
  tokens: [
    { contract_address: AAPL, symbol: "AAPLc", name: "Apple Inc.", decimals: 8, multiplier: 1.0004 },
    { contract_address: RKT, symbol: "RKTc", name: "Rocket Companies, Inc.", decimals: 8, multiplier: 1 },
    { contract_address: "0xb20000000000000000000000000000000000ccc3", symbol: "SPCc", name: "Spc Corp", decimals: 8, multiplier: 1 },
    { contract_address: "0xb20000000000000000000000000000000000ddd4", symbol: "SPc", name: "Sp Corp", decimals: 8, multiplier: 1 },
  ],
};
const FEED = parseAbi(["function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)"]);
const aapl = { kind: "erc20", address: AAPL, symbol: "AAPLc", decimals: 8 } as const;
const dex = (u: string) => u.startsWith("https://api.dexscreener.com/");

beforeEach(() => {
  forgetCatalog();
  M.spots = new Map();
});

describe("readPrice", () => {
  it("is the market price when a pool trades it, ETH priced as WETH", async () => {
    M.spots = new Map([["0x4200000000000000000000000000000000000006", { price: 3000, change: 1, depth: 1, pool: "0x", symbol: "WETH" }]]);
    net({ get: (u) => (dex(u) ? [] : undefined) });
    const r = await readPrice(ETH);
    expect(r).toMatchObject({ kind: "market", symbol: "ETH", spot: { price: 3000 } });
  });

  it("refuses to read DexScreener's refusal as no market", async () => {
    net({ get: (u) => (dex(u) ? new Response("no", { status: 429 }) : undefined) });
    await expect(readPrice(aapl)).rejects.toThrow("DexScreener returned HTTP 429.");
  });

  it("is Chainlink's per-share reference for a Coinbase stock with no pool", async () => {
    const calls = ethCalls({ [STOCK_FEEDS.AAPL!]: contractAt(FEED, { latestRoundData: [1n, 35_084_000_000n, 0n, 1_764_600_000n, 1n] }) });
    net({ get: (u) => (dex(u) ? [] : u === COINBASE ? list : undefined), rpc: (m, p) => calls(m, p) });
    const r = await readPrice(aapl);
    expect(r).toEqual({ kind: "reference", symbol: "AAPLc", address: AAPL, ticker: "AAPL", perShare: 350.84, multiplier: 1.0004, updatedAt: 1_764_600_000 });
  });

  it("says why there is no price: a feed that answers nothing usable, a stock with no feed, a token nobody lists", async () => {
    const zero = ethCalls({ [STOCK_FEEDS.AAPL!]: contractAt(FEED, { latestRoundData: [1n, 0n, 0n, 1n, 1n] }) });
    net({ get: (u) => (dex(u) ? [] : u === COINBASE ? list : undefined), rpc: (m, p) => zero(m, p) });
    expect(await readPrice(aapl)).toMatchObject({ kind: "none", why: expect.stringMatching(/Chainlink feed could not be read/) });

    net({ get: (u) => (dex(u) ? [] : u === COINBASE ? list : undefined), rpc: () => new RpcError("execution reverted") });
    expect((await readPrice(aapl)).kind).toBe("none");

    net({ get: (u) => (dex(u) ? [] : u === COINBASE ? list : undefined) });
    const rkt = await readPrice({ kind: "erc20", address: RKT, symbol: "RKTc", decimals: 8 });
    expect(rkt).toMatchObject({ kind: "none", why: "RKTc (Rocket Companies, Inc.) is on Coinbase's list, but no pool on Base trades it and Chainlink publishes no feed for it, so there is no price to show." });

    const other = await readPrice({ kind: "erc20", address: "0x1111111111111111111111111111111111111111", symbol: "X", decimals: 18 });
    expect(other).toMatchObject({ kind: "none", why: "No live DexScreener market found for X on Base." });
  });

  it("treats an unreachable stock list as not a stock, and ETH as never one", async () => {
    net({ get: (u) => (dex(u) ? [] : u === COINBASE ? new Response("down", { status: 503 }) : undefined) });
    expect((await readPrice(aapl)).kind).toBe("none");
    expect((await readPrice(ETH)).kind).toBe("none");
  });

  it("names the public site for code with no page", () => {
    expect(SITE).toBe("https://quadracomputer.xyz");
  });
});

describe("resolveChatAsset beyond the launch pairs", () => {
  const launches = (coins: unknown[]) => ({ coins });
  const coin = (token: string, symbol: string | null) => ({ token, factory: "0x006Da367654a487bb277fe25ff54f0fE0f741377", creator: "0x00FD29B7D6dbf13afb879AfBb239dB1D48Ce746F", launchBlock: 1, launchedAt: 1, symbol });

  it("finds any stock on Coinbase's list by its ticker, its symbol, or its ticker with the c", async () => {
    net({ get: (u) => (u === COINBASE ? list : undefined) });
    const rkt = await resolveChatAsset("rkt", []);
    expect(rkt).toMatchObject({ kind: "erc20", symbol: "RKTc", decimals: 8 });
    expect((rkt as { address: string }).address.toLowerCase()).toBe(RKT);
    expect((await resolveChatAsset("RKTc", [])).symbol).toBe("RKTc");
    expect((await resolveChatAsset("spc", [])).symbol).toBe("SPCc"); // the exact ticker, not SP with a c
    expect((await resolveChatAsset("spcc", [])).symbol).toBe("SPCc");
  });

  it("finds a coin launched here by its ticker, and refuses a ticker two launches share", async () => {
    const one = "0xb200000000000000000000000000000000000111";
    const two = "0xb200000000000000000000000000000000000222";
    net({ get: (u) => (u === COINBASE ? list : u === "/api/launchpad/coins" ? launches([coin(one, "NVCAT"), coin(two, "DUP"), coin(one.replace("111", "333"), "DUP"), coin(two.replace("222", "444"), null)]) : undefined) });
    expect(await resolveChatAsset("$nvcat", [])).toMatchObject({ symbol: "NVCAT", decimals: 18 });
    await expect(resolveChatAsset("dup", [])).rejects.toThrow(/2 coins launched here use the ticker DUP: .* Use the address\./);
    await expect(resolveChatAsset("nothing", [])).rejects.toThrow(/Unknown token "nothing"/);
  });

  it("is an unknown token when neither list can be read", async () => {
    net({ get: (u) => (u === COINBASE || u === "/api/launchpad/coins" ? new Response("down", { status: 503 }) : undefined) });
    await expect(resolveChatAsset("rkt", [])).rejects.toThrow(/Unknown token/);
  });
});
