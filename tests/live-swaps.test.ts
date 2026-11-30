import { describe, expect, it } from "vitest";
import { encodeAbiParameters, encodeFunctionResult, erc20Abi, parseAbiParameters } from "viem";
import { LAUNCHPAD_ABI } from "@/config/launchpad";
import { decodeSwapLog, LIVE_MAX_SWAPS, recentCoinSwaps, SWAP_TOPIC } from "@/skills/liveSwaps";
import { LAUNCHPAD, LX } from "./fixtures/launchpad";
import { net, useNet } from "./net";

const FACTORY = LAUNCHPAD.factory;
const TOKEN = LAUNCHPAD.test;
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const ZERO = "0x0000000000000000000000000000000000000000";
const TRADER = "0x1111111111111111111111111111111111111111";
const POOL_ID = `0x${"ab".repeat(32)}`;
const SQRT_1 = 2n ** 96n; // price = 1 quote/token when decimals match

function swapLog(opts: {
  block: number;
  tx: string;
  logIndex?: string;
  amount0: bigint;
  amount1: bigint;
  sqrtPriceX96?: bigint;
  fee?: number;
  blockTimestamp?: number;
}) {
  return {
    topics: [SWAP_TOPIC, POOL_ID, `0x${"0".repeat(24)}${TRADER.slice(2)}`],
    blockNumber: `0x${opts.block.toString(16)}`,
    transactionHash: opts.tx,
    logIndex: opts.logIndex ?? "0x0",
    ...(opts.blockTimestamp !== undefined ? { blockTimestamp: `0x${opts.blockTimestamp.toString(16)}` } : {}),
    data: encodeAbiParameters(parseAbiParameters("int128, int128, uint160, uint128, int24, uint24"), [
      opts.amount0,
      opts.amount1,
      opts.sqrtPriceX96 ?? SQRT_1,
      1000n,
      0,
      opts.fee ?? 10_000,
    ]),
  };
}

describe("decodeSwapLog", () => {
  it("returns null for non-objects and malformed logs", () => {
    const clock = (b: number) => b * 2;
    expect(decodeSwapLog(null, true, 18, clock)).toBeNull();
    expect(decodeSwapLog({ topics: ["0xdead"] }, true, 18, clock)).toBeNull();
    expect(decodeSwapLog({ topics: [SWAP_TOPIC], blockNumber: "0x1", data: "0x", transactionHash: "0x1" }, true, 18, clock)).toBeNull();
    expect(decodeSwapLog({ topics: [SWAP_TOPIC, POOL_ID], blockNumber: "bad", data: "0x", transactionHash: "0x1" }, true, 18, clock)).toBeNull();
  });

  it("decodes ETH-quoted buys and ERC-20-quoted sells with blockTimestamp or clock fallback", () => {
    const clock = (b: number) => 1_700_000_000 + b;
    // tokenIs0 = false (ETH is currency0, token is currency1): buy has amount1 > 0, amount0 < 0
    const buy = decodeSwapLog(
      swapLog({ block: 100, tx: `0x${"11".repeat(32)}`, amount0: -(10n ** 18n), amount1: 1_000n * 10n ** 18n, blockTimestamp: 1_750_000_123 }),
      false,
      18,
      clock,
    );
    expect(buy).toMatchObject({ side: "buy", at: 1_750_000_123, tokens: 1000, quote: 1, fee: 0.01, feeIn: "quote" });

    // tokenIs0 = true (token is currency0, USDC 6-dec is currency1): sell has amount0 < 0, amount1 > 0
    const sell = decodeSwapLog(
      swapLog({ block: 200, tx: `0x${"22".repeat(32)}`, amount0: -(500n * 10n ** 18n), amount1: 250n * 10n ** 6n, fee: 30_000 }),
      true,
      6,
      clock,
    );
    expect(sell).toMatchObject({ side: "sell", at: 1_700_000_200, tokens: 500, quote: 250, fee: 15, feeIn: "token" });
  });
});

describe("recentCoinSwaps", () => {
  useNet();

  it("throws when the RPC returns a latest block without number or timestamp", async () => {
    const rpc = async (m: string) => (m === "eth_call" ? LX.launchesTest : { number: null });
    await expect(recentCoinSwaps(FACTORY, TOKEN, { rpc })).rejects.toThrow(/without a number or a time/);
    const rpcNonObj = async (m: string) => (m === "eth_call" ? LX.launchesTest : null);
    await expect(recentCoinSwaps(FACTORY, TOKEN, { rpc: rpcNonObj })).rejects.toThrow(/without a number or a time/);
  });

  it("returns reachedSync=true with empty trades when afterBlock is already at or past head", async () => {
    const rpc = async (m: string) =>
      m === "eth_call" ? LX.launchesTest : m === "eth_getBlockByNumber" ? { number: "0x100", timestamp: "0x67000000" } : [];
    const res = await recentCoinSwaps(FACTORY, TOKEN, { rpc, afterBlock: 0x100 });
    expect(res.reachedSync).toBe(true);
    expect(res.trades).toEqual([]);
    expect(res.points).toEqual([]);
  });

  it("walks backwards in waves, deduplicates swaps, enriches traders best-effort, and computes 24h/afterSync totals", async () => {
    const headTs = 1_750_000_000;
    const tx1 = `0x${"aa".repeat(32)}`;
    const tx2 = `0x${"bb".repeat(32)}`;
    const tx3 = `0x${"cc".repeat(32)}`;
    const log1 = swapLog({ block: 5101, tx: tx1, logIndex: "0x1", amount0: -(2n * 10n ** 18n), amount1: 100n * 10n ** 18n, blockTimestamp: headTs - 60 });
    const log2 = swapLog({ block: 5100, tx: tx2, logIndex: "0x0", amount0: 1n * 10n ** 18n, amount1: -(50n * 10n ** 18n), blockTimestamp: headTs - 90_000 });
    const log2b = swapLog({ block: 5100, tx: tx2, logIndex: "0x1", amount0: 1n * 10n ** 18n, amount1: -(50n * 10n ** 18n), blockTimestamp: headTs - 90_000 });
    const log3 = swapLog({ block: 4500, tx: tx3, logIndex: "0x0", amount0: -(1n * 10n ** 18n), amount1: 80n * 10n ** 18n });

    const rpc = async (m: string, p: readonly unknown[]) => {
      if (m === "eth_call") return LX.launchesTest;
      if (m === "eth_getBlockByNumber") return { number: `0x${(5500).toString(16)}`, timestamp: `0x${headTs.toString(16)}` };
      if (m === "eth_getLogs") {
        const filter = p[0] as { fromBlock: string };
        const from = Number(filter.fromBlock);
        if (from === 4501) return [log1, log1, log2b, log2, { bad: true }];
        return [log3];
      }
      if (m === "eth_getTransactionByHash") {
        const tx = p[0] as string;
        if (tx === tx1) return { from: TRADER.toLowerCase() };
        if (tx === tx2) throw new Error("tx lookup failed");
        return null;
      }
      throw new Error(`unexpected ${m}`);
    };

    const res = await recentCoinSwaps(FACTORY, TOKEN, { rpc, afterBlock: 4000, maxChunks: 4, waveSize: 2, lookTraders: 5 });
    expect(res.reachedSync).toBe(true);
    expect(res.fromBlock).toBe(4001);
    expect(res.tradesAfterSync).toBe(4);
    expect(res.volumeAfterSync).toBe(5);
    // log1 is within 24h, log2 & log2b are > 24h old, log3 uses clock(4500) which is within 24h of head 5500
    expect(res.trades24h).toBe(2);
    expect(res.volume24hQuote).toBe(3);
    expect(res.trades).toHaveLength(4);
    expect(res.trades[0]).toMatchObject({ tx: tx1, side: "buy", trader: TRADER });
    expect(res.trades[1]).toMatchObject({ tx: tx2, side: "sell", trader: null });
    expect(res.trades[3]).toMatchObject({ tx: tx3, side: "buy", trader: null });
    expect(res.points).toHaveLength(4);
  });

  it("reads ERC-20 quote decimals when the quote is not ETH, and handles tokenIs0 = true", async () => {
    const launchRec = encodeFunctionResult({
      abi: LAUNCHPAD_ABI,
      functionName: "launches",
      result: {
        creator: TRADER as `0x${string}`,
        creatorRecipient: TRADER as `0x${string}`,
        key: { currency0: TOKEN as `0x${string}`, currency1: USDC as `0x${string}`, fee: 10_000, tickSpacing: 200, hooks: ZERO as `0x${string}` },
      },
    });
    const dec6 = encodeFunctionResult({ abi: erc20Abi, functionName: "decimals", result: 6 });
    const rpc = async (m: string, p: readonly unknown[]) => {
      if (m === "eth_call") {
        const to = (p[0] as { to: string }).to.toLowerCase();
        return to === USDC.toLowerCase() ? dec6 : launchRec;
      }
      if (m === "eth_getBlockByNumber") return { number: "0x10", timestamp: "0x67000000" };
      if (m === "eth_getLogs") {
        return [swapLog({ block: 16, tx: `0x${"dd".repeat(32)}`, amount0: 100n * 10n ** 18n, amount1: -(50n * 10n ** 6n), blockTimestamp: 0x67000000 })];
      }
      if (m === "eth_getTransactionByHash") return { from: null };
      throw new Error(`unexpected ${m}`);
    };
    const res = await recentCoinSwaps(FACTORY, TOKEN, { rpc, afterBlock: 0, maxChunks: 1 });
    expect(res.trades[0]).toMatchObject({ side: "buy", quote: 50, tokens: 100, trader: null });
  });

  it("throws on wave-0 failure, keeps partial waves on later failure, and stops early on budget or LIVE_MAX_SWAPS", async () => {
    // Wave-0 failure throws
    const fail0 = async (m: string) => {
      if (m === "eth_call") return LX.launchesTest;
      if (m === "eth_getBlockByNumber") return { number: "0x1000", timestamp: "0x67000000" };
      throw new Error("rpc exploded");
    };
    await expect(recentCoinSwaps(FACTORY, TOKEN, { rpc: fail0 })).rejects.toThrow("rpc exploded");

    // Partial wave failure after contiguous > 0 keeps first chunk's swaps
    let calls = 0;
    const failLater = async (m: string) => {
      if (m === "eth_call") return LX.launchesTest;
      if (m === "eth_getBlockByNumber") return { number: "0x2000", timestamp: "0x67000000" };
      if (m === "eth_getLogs") {
        calls++;
        if (calls === 1) return [swapLog({ block: 0x2000, tx: `0x${"ee".repeat(32)}`, amount0: -(10n ** 18n), amount1: 10n ** 18n, blockTimestamp: 0x67000000 })];
        throw new Error("later chunk failed");
      }
      return null;
    };
    const partial = await recentCoinSwaps(FACTORY, TOKEN, { rpc: failLater, maxChunks: 4, waveSize: 2, afterBlock: 0 });
    expect(partial.trades).toHaveLength(1);
    expect(partial.reachedSync).toBe(false);

    // Budget elapsed stops after first wave
    let t = 0;
    let waveCalls = 0;
    const slowRpc = async (m: string) => {
      if (m === "eth_call") return LX.launchesTest;
      if (m === "eth_getBlockByNumber") return { number: "0x4000", timestamp: "0x67000000" };
      if (m === "eth_getLogs") {
        waveCalls++;
        t += 5_000;
        return [];
      }
      return null;
    };
    await recentCoinSwaps(FACTORY, TOKEN, { rpc: slowRpc, maxChunks: 10, waveSize: 1, budgetMs: 1_000, now: () => t });
    expect(waveCalls).toBe(1);

    // LIVE_MAX_SWAPS stops after first wave
    let maxCalls = 0;
    const busyRpc = async (m: string) => {
      if (m === "eth_call") return LX.launchesTest;
      if (m === "eth_getBlockByNumber") return { number: "0x4000", timestamp: "0x67000000" };
      if (m === "eth_getLogs") {
        maxCalls++;
        return Array.from({ length: LIVE_MAX_SWAPS + 5 }, (_, i) =>
          swapLog({ block: 0x4000 - i, tx: `0x${i.toString(16).padStart(64, "0")}`, amount0: -(10n ** 18n), amount1: 10n ** 18n, blockTimestamp: 0x67000000 }),
        );
      }
      return null;
    };
    const capped = await recentCoinSwaps(FACTORY, TOKEN, { rpc: busyRpc, maxChunks: 10, waveSize: 1, lookTraders: 0 });
    expect(maxCalls).toBe(1);
    expect(capped.trades).toHaveLength(LIVE_MAX_SWAPS);
  });

  it("uses the default Base RPC pool when no custom rpc is supplied", async () => {
    net({
      rpc: (m) =>
        m === "eth_call" ? LX.launchesTest : m === "eth_getBlockByNumber" ? { number: "0x1", timestamp: "0x67000000" } : m === "eth_getLogs" ? [] : undefined,
    });
    const res = await recentCoinSwaps(FACTORY, TOKEN);
    expect(res.head).toBe(1);
    expect(res.trades).toEqual([]);
  });
});
