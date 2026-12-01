import { decodeFunctionResult, encodeFunctionData, parseAbi } from "viem";
import { BRAND } from "@/brand";
import { baseStocks, DEXSCREENER, parseSpots, type BaseStock, type Spot } from "@/adapters/http/markets";
import { STOCK_FEED_DECIMALS, STOCK_FEEDS } from "@/config/stockFeeds";
import type { Asset } from "@/lib/erc20";
import { ethCall } from "@/skills/http";

/** The public site, for code with no page behind a relative URL (the bot's function, the MCP server). */
export const SITE = `https://${BRAND.domain}`;

const WETH_ON_BASE = "0x4200000000000000000000000000000000000006";
const FEED_ABI = parseAbi(["function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)"]);

/**
 * A price as it can honestly be said. Three answers kept apart, never collapsed into a number:
 * - `market`: the deepest DexScreener pair on Base — a trade price;
 * - `reference`: a Coinbase stock with no market, valued by Chainlink's equity feed — per SHARE, not a
 *   trade price, with when it was published and how many shares one token is;
 * - `none`: nothing on chain prices it, and why.
 */
export type PriceRead =
  | { readonly kind: "market"; readonly symbol: string; readonly address: string; readonly spot: Spot & { readonly price: number } }
  | {
      readonly kind: "reference";
      readonly symbol: string;
      readonly address: string;
      readonly ticker: string;
      readonly perShare: number;
      readonly multiplier: number;
      readonly updatedAt: number;
    }
  | { readonly kind: "none"; readonly symbol: string; readonly address: string; readonly why: string };

async function stockAt(address: string): Promise<BaseStock | null> {
  const list = await baseStocks().catch(() => null);
  if (!list) return null;
  return [...list.values()].find((s) => s.address.toLowerCase() === address.toLowerCase()) ?? null;
}

async function feedRead(feed: string): Promise<{ readonly answer: number; readonly updatedAt: number } | null> {
  try {
    const data = await ethCall(feed, encodeFunctionData({ abi: FEED_ABI, functionName: "latestRoundData" }));
    const [, answer, , updatedAt] = decodeFunctionResult({ abi: FEED_ABI, functionName: "latestRoundData", data });
    if (answer <= 0n) return null;
    return { answer: Number(answer) / 10 ** STOCK_FEED_DECIMALS, updatedAt: Number(updatedAt) };
  } catch {
    return null;
  }
}

export async function readPrice(asset: Asset): Promise<PriceRead> {
  const address = asset.kind === "native" ? WETH_ON_BASE : asset.address;
  const res = await fetch(`${DEXSCREENER}/base/${address}`);
  if (!res.ok) throw new Error(`DexScreener returned HTTP ${res.status}.`);
  const spot = parseSpots(await res.json()).get(address.toLowerCase());
  if (spot && spot.price !== null) return { kind: "market", symbol: asset.symbol, address, spot: { ...spot, price: spot.price } };

  const stock = asset.kind === "erc20" ? await stockAt(address) : null;
  if (!stock) return { kind: "none", symbol: asset.symbol, address, why: `No live DexScreener market found for ${asset.symbol} on Base.` };
  const feed = STOCK_FEEDS[stock.ticker];
  const read = feed ? await feedRead(feed) : null;
  if (!read) {
    return {
      kind: "none",
      symbol: stock.symbol,
      address,
      why: `${stock.symbol} (${stock.name}) is on Coinbase's list, but no pool on Base trades it${feed ? " and its Chainlink feed could not be read" : " and Chainlink publishes no feed for it"}, so there is no price to show.`,
    };
  }
  return { kind: "reference", symbol: stock.symbol, address, ticker: stock.ticker, perShare: read.answer, multiplier: stock.multiplier, updatedAt: read.updatedAt };
}
