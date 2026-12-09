import { decodeFunctionResult, encodeFunctionData, encodePacked, parseAbi } from "viem";
import type { SwapQuote, SwapRequest } from "@/adapters/http/relay";
import { AERO, AERO_SPACINGS } from "@/config/aero";
import { USDC, WETH } from "@/config/chain";
import { FEE_BPS } from "@/config/routes";
import { CONTRACTS } from "@/config/chain";
import { toChecksumAddress } from "@/lib/address";
import { allowance, approveData } from "@/lib/erc20";
import { ethCall } from "@/skills/http";

/**
 * A direct swap through Aero's concentrated-liquidity pools — where Coinbase's stocks actually trade —
 * with no aggregator in between.
 *
 * Why: MEASURED 2026-12-09, quoting the same moment for NVDAc, GOOGLc, AAPLc, SPCXc and TSLAc at $10,
 * $1k and $10k, the pool's own quoter gave 10–16 bps MORE than Relay every time. The pools' fee is
 * 1.6–3.2 bps; Relay's quote names a 0.15% relayer fee.
 *
 * USDC ↔ one token only, through the deepest of that token's USDC pools (the one with the most
 * in-range liquidity). Quoted by Aero's own Metaquoter, signed to Aero's own SwapRouter (both pinned in
 * `config/aero.ts`). With a fee address set, the router's own `multicall` swaps INTO ITSELF and then
 * `sweepTokenWithFee` pays the user everything but `FEE_BPS` and the rest to the treasury, in the same
 * transaction; the minimum out is enforced by the router at both calls. Without one, the swap pays the
 * user directly. Nothing here signs (hard rule 5): UNSIGNED steps, simulated by `lib/transact.ts`
 * before the wallet sees them (hard rule 17). Approvals are EXACT.
 */

const FACTORY_ABI = parseAbi(["function getPool(address,address,int24) view returns (address)"]);
const POOL_ABI = parseAbi(["function liquidity() view returns (uint128)", "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, bool)"]);
const QUOTER_ABI = parseAbi([
  "function quoteExactInput(address[] pools, address tokenIn, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] ticksCrossedList)","function quoteExactInputSingleV3(address pool, address tokenIn, uint256 amountIn, uint160 sqrtPriceLimitX96) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 ticksCrossed)"]);
export const ROUTER_ABI = parseAbi([
  "struct ExactInputSingleParams { address tokenIn; address tokenOut; int24 tickSpacing; address recipient; uint256 deadline; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }",
  "function exactInputSingle(ExactInputSingleParams params) payable returns (uint256)",
  "function sweepTokenWithFee(address token, uint256 amountMinimum, address recipient, uint256 feeBips, address feeRecipient) payable",
  "function multicall(bytes[] data) payable returns (bytes[])",
  "struct ExactInputParams { bytes path; address recipient; uint256 deadline; uint256 amountIn; uint256 amountOutMinimum; }",
  "function exactInput(ExactInputParams params) payable returns (uint256)",
  "function unwrapWETH9(uint256 amountMinimum, address recipient) payable",
  "function unwrapWETH9WithFee(uint256 amountMinimum, address recipient, uint256 feeBips, address feeRecipient) payable",
]);

const ZERO = "0x0000000000000000000000000000000000000000";
/** How long a signed swap stays valid. */
export const DEADLINE_S = 20 * 60;

export type AeroPool = { readonly address: string; readonly spacing: number; readonly liquidity: bigint };

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The token on the other side of USDC, when the pair is USDC ↔ one ERC-20; else null. */
export function aeroToken(req: Pick<SwapRequest, "sell" | "buy">): string | null {
  const { sell, buy } = req;
  if (sell.kind !== "erc20" || buy.kind !== "erc20") return null;
  if (same(sell.address, USDC.address) && !same(buy.address, USDC.address)) return buy.address;
  if (same(buy.address, USDC.address) && !same(sell.address, USDC.address)) return sell.address;
  return null;
}

/**
 * ETH ↔ a token through Aero in two hops, ETH ⇄ USDC ⇄ token, in one transaction: the token and whether
 * it is bought; else null. MEASURED 2026-12-09: Relay, the only ETH route before, refused about a third of
 * ETH → stock quotes ("Final transaction simulation failed"). USDC and WETH themselves are not routed here.
 */
export function aeroEthToken(req: Pick<SwapRequest, "sell" | "buy">): { readonly token: string; readonly buying: boolean } | null {
  const { sell, buy } = req;
  const plain = (a: SwapRequest["sell"]) => a.kind === "erc20" && !same(a.address, USDC.address) && !same(a.address, WETH.address);
  if (sell.kind === "native" && plain(buy)) return { token: (buy as { address: string }).address, buying: true };
  if (buy.kind === "native" && plain(sell)) return { token: (sell as { address: string }).address, buying: false };
  return null;
}

/** The token's USDC pool with the most in-range liquidity, or null when it has none. */
export async function aeroPool(token: string): Promise<AeroPool | null> {
  const found: (AeroPool | null)[] = await Promise.all(
    AERO_SPACINGS.map(async (spacing) => {
      const raw = await ethCall(AERO.factory, encodeFunctionData({ abi: FACTORY_ABI, functionName: "getPool", args: [USDC.address, token as `0x${string}`, spacing] }));
      const address = decodeFunctionResult({ abi: FACTORY_ABI, functionName: "getPool", data: raw });
      if (same(address, ZERO)) return null;
      const liq = await ethCall(address, encodeFunctionData({ abi: POOL_ABI, functionName: "liquidity" }));
      return { address: toChecksumAddress(address), spacing: spacing as number, liquidity: decodeFunctionResult({ abi: POOL_ABI, functionName: "liquidity", data: liq }) };
    }),
  );
  const pools = found.filter((p): p is AeroPool => p !== null && p.liquidity > 0n);
  return pools.length === 0 ? null : pools.reduce((a, b) => (b.liquidity > a.liquidity ? b : a));
}

/** Price impact in percent from the pool's price before and after, as Relay words it ("-0.11"). */
export function impactOf(before: bigint, after: bigint, sellIsToken0: boolean): string {
  // price of token1 in token0 is (sqrt)^2; the trader's price moves against them either way
  const ratio = Number(after) / Number(before);
  const moved = sellIsToken0 ? ratio * ratio - 1 : 1 / (ratio * ratio) - 1;
  return (-Math.abs(moved) * 100).toFixed(2);
}

/**
 * A quote and the steps to sign, in Relay's shape so the Swap window treats both alike. Throws when the
 * pair is not USDC ↔ a token, or the token has no Aero USDC pool.
 */
export async function quoteAero(req: SwapRequest, treasury: string | null = CONTRACTS.treasury, now: () => number = Date.now): Promise<SwapQuote> {
  const token = aeroToken(req);
  if (token === null) throw new Error("Aero: this pair is not USDC and one token.");
  const sell = req.sell as Extract<SwapRequest["sell"], { kind: "erc20" }>;
  const buy = req.buy as Extract<SwapRequest["buy"], { kind: "erc20" }>;
  const pool = await aeroPool(token);
  if (pool === null) throw new Error(`Aero: ${req.buy.symbol === "USDC" ? req.sell.symbol : req.buy.symbol} has no USDC pool on Aero.`);
  const [quoted, slot0] = await Promise.all([
    ethCall(AERO.quoter, encodeFunctionData({ abi: QUOTER_ABI, functionName: "quoteExactInputSingleV3", args: [pool.address as `0x${string}`, sell.address as `0x${string}`, req.amount, 0n] })),
    ethCall(pool.address, encodeFunctionData({ abi: POOL_ABI, functionName: "slot0" })),
  ]);
  const [gross, after] = decodeFunctionResult({ abi: QUOTER_ABI, functionName: "quoteExactInputSingleV3", data: quoted });
  const [before] = decodeFunctionResult({ abi: POOL_ABI, functionName: "slot0", data: slot0 });
  if (gross === 0n) throw new Error("Aero: the pool would return nothing for this amount.");
  const fee = treasury ? (gross * BigInt(FEE_BPS)) / 10_000n : 0n;
  const out = gross - fee;
  const min = (out * BigInt(10_000 - req.slippageBps)) / 10_000n;
  const grossMin = (gross * BigInt(10_000 - req.slippageBps)) / 10_000n;
  const recipient = req.recipient ?? req.user;
  const deadline = BigInt(Math.floor(now() / 1000) + DEADLINE_S);
  const swap = (to: string, minimum: bigint) =>
    encodeFunctionData({
      abi: ROUTER_ABI,
      functionName: "exactInputSingle",
      args: [{ tokenIn: sell.address as `0x${string}`, tokenOut: buy.address as `0x${string}`, tickSpacing: pool.spacing, recipient: to as `0x${string}`, deadline, amountIn: req.amount, amountOutMinimum: minimum, sqrtPriceLimitX96: 0n }],
    });
  const data = treasury
    ? encodeFunctionData({
        abi: ROUTER_ABI,
        functionName: "multicall",
        args: [[swap(AERO.router, grossMin), encodeFunctionData({ abi: ROUTER_ABI, functionName: "sweepTokenWithFee", args: [buy.address as `0x${string}`, grossMin, recipient as `0x${string}`, BigInt(FEE_BPS), treasury as `0x${string}`] })]],
      })
    : swap(recipient, min);
  const steps: SwapQuote["steps"][number][] = [];
  if ((await allowance(sell.address, req.user, AERO.router)) < req.amount) {
    steps.push({ label: `Approve Aero to move exactly this much ${req.sell.symbol}`, tx: { to: sell.address, data: approveData(AERO.router, req.amount) } });
  }
  steps.push({ label: `Swap ${req.sell.symbol} for ${req.buy.symbol} on Aero`, tx: { to: AERO.router, data } });
  const sellIsToken0 = BigInt(sell.address) < BigInt(buy.address);
  return { steps, out, min, impact: impactOf(before, after, sellIsToken0), feeOn: treasury !== null };
}

/**
 * ETH ↔ a token through Aero's router `exactInput` over WETH/USDC and the token's USDC pool. Buying sends
 * ETH as value (the router wraps it); selling unwraps WETH to the user at the end. With a fee address the
 * output lands in the router first and `sweepTokenWithFee` / `unwrapWETH9WithFee` pay the user and the
 * treasury in the same call, the minimum enforced there.
 */
export async function quoteAeroEth(req: SwapRequest, treasury: string | null = CONTRACTS.treasury, now: () => number = Date.now): Promise<SwapQuote> {
  const route = aeroEthToken(req);
  if (route === null) throw new Error("Aero: this pair is not ETH and one token.");
  const [ethPool, tokenPool] = await Promise.all([aeroPool(WETH.address), aeroPool(route.token)]);
  const name = route.buying ? req.buy.symbol : req.sell.symbol;
  if (ethPool === null) throw new Error("Aero: no WETH/USDC pool on Aero.");
  if (tokenPool === null) throw new Error(`Aero: ${name} has no USDC pool on Aero.`);
  const hops = route.buying
    ? { pools: [ethPool, tokenPool], tokens: [WETH.address, USDC.address, route.token] }
    : { pools: [tokenPool, ethPool], tokens: [route.token, USDC.address, WETH.address] };
  const [quoted, slot0] = await Promise.all([
    ethCall(AERO.quoter, encodeFunctionData({ abi: QUOTER_ABI, functionName: "quoteExactInput", args: [hops.pools.map((p) => p.address as `0x${string}`), hops.tokens[0] as `0x${string}`, req.amount] })),
    ethCall(tokenPool.address, encodeFunctionData({ abi: POOL_ABI, functionName: "slot0" })),
  ]);
  const [gross, afters] = decodeFunctionResult({ abi: QUOTER_ABI, functionName: "quoteExactInput", data: quoted });
  const [before] = decodeFunctionResult({ abi: POOL_ABI, functionName: "slot0", data: slot0 });
  if (gross === 0n) throw new Error("Aero: the pools would return nothing for this amount.");
  const fee = treasury ? (gross * BigInt(FEE_BPS)) / 10_000n : 0n;
  const out = gross - fee;
  const min = (out * BigInt(10_000 - req.slippageBps)) / 10_000n;
  const grossMin = (gross * BigInt(10_000 - req.slippageBps)) / 10_000n;
  const recipient = (req.recipient ?? req.user) as `0x${string}`;
  const deadline = BigInt(Math.floor(now() / 1000) + DEADLINE_S);
  const path = encodePacked(
    ["address", "int24", "address", "int24", "address"],
    [hops.tokens[0] as `0x${string}`, hops.pools[0]!.spacing, hops.tokens[1] as `0x${string}`, hops.pools[1]!.spacing, hops.tokens[2] as `0x${string}`],
  );
  // selling ends in WETH, which the router unwraps; buying with a fee ends in the router, which sweeps
  const toRouter = !route.buying || treasury !== null;
  const swap = encodeFunctionData({ abi: ROUTER_ABI, functionName: "exactInput", args: [{ path, recipient: toRouter ? AERO.router : recipient, deadline, amountIn: req.amount, amountOutMinimum: toRouter ? grossMin : min }] });
  const pay = route.buying
    ? treasury
      ? [encodeFunctionData({ abi: ROUTER_ABI, functionName: "sweepTokenWithFee", args: [route.token as `0x${string}`, grossMin, recipient, BigInt(FEE_BPS), treasury as `0x${string}`] })]
      : []
    : treasury
      ? [encodeFunctionData({ abi: ROUTER_ABI, functionName: "unwrapWETH9WithFee", args: [grossMin, recipient, BigInt(FEE_BPS), treasury as `0x${string}`] })]
      : [encodeFunctionData({ abi: ROUTER_ABI, functionName: "unwrapWETH9", args: [min, recipient] })];
  const data = pay.length === 0 ? swap : encodeFunctionData({ abi: ROUTER_ABI, functionName: "multicall", args: [[swap, ...pay]] });
  const steps: SwapQuote["steps"][number][] = [];
  if (!route.buying && (await allowance(route.token, req.user, AERO.router)) < req.amount) {
    steps.push({ label: `Approve Aero to move exactly this much ${req.sell.symbol}`, tx: { to: route.token, data: approveData(AERO.router, req.amount) } });
  }
  steps.push({ label: `Swap ${req.sell.symbol} for ${req.buy.symbol} on Aero, through USDC`, tx: route.buying ? { to: AERO.router, data, value: req.amount } : { to: AERO.router, data } });
  // the stock's own pool is where a size moves the price; its price after the swap is that hop's
  const after = afters[route.buying ? 1 : 0]!;
  const inIsToken0 = route.buying ? BigInt(USDC.address) < BigInt(route.token) : BigInt(route.token) < BigInt(USDC.address);
  return { steps, out, min, impact: impactOf(before, after, inIsToken0), feeOn: treasury !== null };
}
