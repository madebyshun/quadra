import { decodeAbiParameters, decodeFunctionResult, encodeFunctionData, erc20Abi } from "viem";
import { BASE, UNISWAP_V4_POOL_MANAGER } from "@/config/chain";
import { LAUNCHPAD_ABI } from "@/config/launchpad";
import type { IndexedTrade } from "@/adapters/http/indexer";
import { toChecksumAddress } from "@/lib/address";
import { keccak256, toHex, utf8 } from "@/lib/keccak";
import { timeOf } from "@/skills/blocktime";
import { rpcOn } from "@/skills/http";
import { isObj, listOf, strOf } from "@/skills/json";
import { poolIdOf, quotePerToken } from "@/skills/launchpad";
import { ARCHIVE_RPC } from "@/skills/origin";

/**
 * Recent on-chain `Swap` logs for one launchpad pool, walked BACKWARDS from the chain head.
 *
 * Used whenever the server's historical launchpad index is catching up (`behind > 0` or missing),
 * so a newly active coin's Transactions, chart edge and 24h/lifetime floors update immediately from
 * Base instead of staying frozen on an older snapshot.
 */

export const SWAP_TOPIC = toHex(keccak256(utf8("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)")));
export const LIVE_CHUNK = 1_000;
export const LIVE_MAX_CHUNKS = 20;
export const LIVE_WAVE = 5;
export const LIVE_MAX_SWAPS = 100;
export const LIVE_BUDGET_MS = 4_000;
export const LIVE_TRADERS = 12;

const DAY = 86_400;
const ETH_QUOTE = "0x0000000000000000000000000000000000000000";
const LIVE_RPC: readonly string[] = [...new Set([BASE.rpc, ...ARCHIVE_RPC])];
const SWAP_PARAMS = [
  { type: "int128" },
  { type: "int128" },
  { type: "uint160" },
  { type: "uint128" },
  { type: "int24" },
  { type: "uint24" },
] as const;

export type LiveCoinSwaps = {
  readonly poolId: string;
  readonly head: number;
  readonly fromBlock: number;
  /** True when the backwards walk reached `afterBlock + 1`, leaving zero unindexed gap. */
  readonly reachedSync: boolean;
  /** Newest first, capped at `LIVE_MAX_SWAPS`. */
  readonly trades: readonly IndexedTrade[];
  /** Oldest first, in quote units per whole token. */
  readonly points: readonly { readonly at: number; readonly price: number }[];
  readonly volumeAfterSync: number;
  readonly tradesAfterSync: number;
  readonly volume24hQuote: number;
  readonly trades24h: number;
};

type Decoded = {
  readonly key: string;
  readonly block: number;
  readonly at: number;
  readonly tx: string;
  readonly side: "buy" | "sell";
  readonly price: number;
  readonly tokens: number;
  readonly quote: number;
  readonly fee: number;
  readonly feeIn: "quote" | "token";
};

const hex = (n: number) => `0x${n.toString(16)}`;
const hexNum = (v: unknown) => (typeof v === "string" && /^0x[0-9a-fA-F]+$/.test(v) ? Number(v) : null);
const abs = (v: bigint) => (v < 0n ? -v : v);
const units = (raw: bigint, decimals: number) => Number(raw) / 10 ** decimals;

/** Decode one PoolManager `Swap` log for a known launchpad pool, or `null` when malformed. */
export function decodeSwapLog(
  log: unknown,
  tokenIs0: boolean,
  quoteDecimals: number,
  clock: (block: number) => number,
): Decoded | null {
  if (!isObj(log)) return null;
  const topics = listOf(log.topics).filter((t): t is string => typeof t === "string");
  const block = hexNum(log.blockNumber);
  const data = strOf(log.data);
  const tx = strOf(log.transactionHash);
  if (topics[0] !== SWAP_TOPIC || topics.length < 2 || block === null || data === null || tx === null) return null;
  const [amount0, amount1, sqrtPriceX96, , , lpFee] = decodeAbiParameters(SWAP_PARAMS, data as `0x${string}`);
  const tokenDelta = tokenIs0 ? amount0 : amount1;
  const quoteDelta = tokenIs0 ? amount1 : amount0;
  const buy = tokenDelta > 0n;
  const paid = abs(buy ? quoteDelta : tokenDelta);
  const feeRaw = (paid * BigInt(lpFee)) / 1_000_000n;
  return {
    key: `${tx}:${String(log.logIndex)}`,
    block,
    at: hexNum(log.blockTimestamp) ?? clock(block),
    tx,
    side: buy ? "buy" : "sell",
    price: quotePerToken(sqrtPriceX96, tokenIs0, quoteDecimals),
    tokens: units(abs(tokenDelta), 18),
    quote: units(abs(quoteDelta), quoteDecimals),
    fee: units(feeRaw, buy ? quoteDecimals : 18),
    feeIn: buy ? "quote" : "token",
  };
}

export type LiveSwapsOpts = {
  readonly afterBlock?: number | null | undefined;
  readonly maxChunks?: number;
  readonly waveSize?: number;
  readonly lookTraders?: number;
  readonly budgetMs?: number;
  readonly now?: () => number;
  readonly rpc?: (method: string, params: readonly unknown[]) => Promise<unknown>;
};

/**
 * Walk backwards from the Base chain head reading `Swap` logs for `token`'s launchpad pool.
 * Returns up to `LIVE_MAX_SWAPS` recent trades and price points, stopping early once `afterBlock`
 * is reached, `LIVE_MAX_SWAPS` are collected, or `budgetMs` elapses.
 */
export async function recentCoinSwaps(factory: string, token: string, opts: LiveSwapsOpts = {}): Promise<LiveCoinSwaps> {
  const rpc = opts.rpc ?? ((method: string, params: readonly unknown[]) => rpcOn(BASE.name, LIVE_RPC, method, params));
  const now = opts.now ?? Date.now;
  const maxChunks = opts.maxChunks ?? LIVE_MAX_CHUNKS;
  const waveSize = opts.waveSize ?? LIVE_WAVE;
  const lookTraders = opts.lookTraders ?? LIVE_TRADERS;
  const budgetMs = opts.budgetMs ?? LIVE_BUDGET_MS;
  const afterBlock = opts.afterBlock ?? null;

  const launchData = encodeFunctionData({ abi: LAUNCHPAD_ABI, functionName: "launches", args: [token as `0x${string}`] });
  const [rawLaunch, headBlock] = await Promise.all([
    rpc("eth_call", [{ to: factory, data: launchData }, "latest"]),
    rpc("eth_getBlockByNumber", ["latest", false]),
  ]);

  const headNumber = isObj(headBlock) ? hexNum(headBlock.number) : null;
  const headTimestamp = isObj(headBlock) ? hexNum(headBlock.timestamp) : null;
  if (headNumber === null || headTimestamp === null) {
    throw new Error("The Base RPC sent a latest block without a number or a time.");
  }

  const { key } = decodeFunctionResult({ abi: LAUNCHPAD_ABI, functionName: "launches", data: String(rawLaunch) as `0x${string}` });
  const poolId = poolIdOf(key);
  const tokenIs0 = key.currency0.toLowerCase() === token.toLowerCase();
  const quote = tokenIs0 ? key.currency1 : key.currency0;
  const quoteDecimals =
    quote.toLowerCase() === ETH_QUOTE
      ? 18
      : Number(
          decodeFunctionResult({
            abi: erc20Abi,
            functionName: "decimals",
            data: String(await rpc("eth_call", [{ to: quote, data: encodeFunctionData({ abi: erc20Abi, functionName: "decimals" }) }, "latest"])) as `0x${string}`,
          }),
        );

  const minBlock = Math.max(0, afterBlock !== null ? afterBlock + 1 : 0, headNumber - maxChunks * LIVE_CHUNK + 1);
  if (headNumber < minBlock) {
    return { poolId, head: headNumber, fromBlock: headNumber, reachedSync: true, trades: [], points: [], volumeAfterSync: 0, tradesAfterSync: 0, volume24hQuote: 0, trades24h: 0 };
  }

  const ranges: [number, number][] = [];
  for (let to = headNumber; to >= minBlock; ) {
    const from = Math.max(minBlock, to - LIVE_CHUNK + 1);
    ranges.push([from, to]);
    to = from - 1;
  }

  const clock = (block: number) => headTimestamp - (timeOf(headNumber) - timeOf(block));
  const seen = new Map<string, Decoded>();
  const started = now();
  let lowest = headNumber;
  let contiguous = 0;

  for (let i = 0; i < ranges.length; i += waveSize) {
    const wave = ranges.slice(i, i + waveSize);
    const settled = await Promise.allSettled(
      wave.map(([from, to]) =>
        rpc("eth_getLogs", [{ address: UNISWAP_V4_POOL_MANAGER, topics: [SWAP_TOPIC, poolId], fromBlock: hex(from), toBlock: hex(to) }]),
      ),
    );
    let stopped = false;
    for (let j = 0; j < settled.length; j++) {
      const res = settled[j]!;
      if (res.status === "rejected") {
        if (contiguous === 0) throw res.reason;
        stopped = true;
        break;
      }
      lowest = wave[j]![0];
      contiguous++;
      for (const raw of listOf(res.value)) {
        const d = decodeSwapLog(raw, tokenIs0, quoteDecimals, clock);
        if (d && !seen.has(d.key)) seen.set(d.key, d);
      }
    }
    if (stopped || seen.size >= LIVE_MAX_SWAPS || now() - started >= budgetMs) break;
  }

  const ordered = [...seen.values()].sort((a, b) => a.block - b.block || a.key.localeCompare(b.key));
  const newestFirst = [...ordered].reverse().slice(0, LIVE_MAX_SWAPS);
  const traders = new Map<string, string>();
  const uniqueTxs = [...new Set(newestFirst.map((s) => s.tx))].slice(0, lookTraders);
  await Promise.all(
    uniqueTxs.map(async (tx) => {
      try {
        const body = await rpc("eth_getTransactionByHash", [tx]);
        const from = isObj(body) ? strOf(body.from) : null;
        if (from) traders.set(tx, toChecksumAddress(from));
      } catch {
        // Trader lookup is best-effort enrichment; keep the swap row if RPC rejects a tx query.
      }
    }),
  );

  const since24h = headTimestamp - DAY;
  const recent24h = ordered.filter((s) => s.at > since24h);
  return {
    poolId,
    head: headNumber,
    fromBlock: lowest,
    reachedSync: afterBlock !== null && lowest <= afterBlock + 1,
    trades: newestFirst.map((s) => ({
      at: s.at,
      tx: s.tx,
      side: s.side,
      price: s.price,
      tokens: s.tokens,
      quote: s.quote,
      fee: s.fee,
      feeIn: s.feeIn,
      trader: traders.get(s.tx) ?? null,
    })),
    points: ordered.map((s) => ({ at: s.at, price: s.price })),
    volumeAfterSync: ordered.reduce((sum, s) => sum + s.quote, 0),
    tradesAfterSync: ordered.length,
    volume24hQuote: recent24h.reduce((sum, s) => sum + s.quote, 0),
    trades24h: recent24h.length,
  };
}
