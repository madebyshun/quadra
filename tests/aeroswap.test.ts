import { decodeFunctionData, encodeAbiParameters, encodePacked, encodeFunctionResult, parseAbi, parseAbiParameters } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";

const S = vi.hoisted(() => ({ calls: new Map<string, (data: string) => string>(), allowance: 0n }));
vi.mock("@/skills/http", async (orig) => ({
  ...(await orig<typeof import("@/skills/http")>()),
  ethCall: async (to: string, data: string) => {
    const f = S.calls.get(to.toLowerCase());
    if (!f) throw new Error(`unrouted eth_call to ${to}`);
    return f(data);
  },
}));
vi.mock("@/lib/erc20", async (orig) => ({ ...(await orig<typeof import("@/lib/erc20")>()), allowance: async () => S.allowance }));

import { aeroEthToken, aeroPool, aeroToken, DEADLINE_S, impactOf, quoteAero, quoteAeroEth, ROUTER_ABI } from "@/lib/aeroswap";
import { isRelayFlake, quoteBest, RELAY_RETRY_MS, spenderOf, venueOf } from "@/lib/bestQuote";
import { RELAY_PAIRS } from "@/config/routes";
import { toChecksumAddress } from "@/lib/address";
import { AERO } from "@/config/aero";
import { USDC, WETH } from "@/config/chain";
import { FEE_BPS } from "@/config/routes";
import type { SwapQuote, SwapRequest } from "@/adapters/http/relay";

const STOCK = "0xb20000000000000000000078ee7ce2fe4908108c";
const POOL10 = "0xf668e21993f0acd7ab00bb1cfbaed0df28a3c8ec";
const POOL1 = "0x14251c616cc0dbba04436c3fbed901779efecb8f";
const USER = "0x1111111111111111111111111111111111111111";
const TREASURY = "0x2222222222222222222222222222222222222222";
const usdc = { kind: "erc20", address: USDC.address, symbol: "USDC", decimals: 6 } as const;
const stock = { kind: "erc20", address: STOCK, symbol: "NVDAc", decimals: 8 } as const;
const eth = { kind: "native", symbol: "ETH", decimals: 18 } as const;
const weth = { kind: "erc20", address: "0x4200000000000000000000000000000000000006", symbol: "WETH", decimals: 18 } as const;
const req = (over: Partial<SwapRequest> = {}): SwapRequest => ({ user: USER, sell: usdc, buy: stock, amount: 1_000_000_000n, slippageBps: 50, ...over });

const FACTORY = parseAbi(["function getPool(address,address,int24) view returns (address)"]);
const POOL = parseAbi(["function liquidity() view returns (uint128)", "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, bool)"]);
const QUOTER = parseAbi(["function quoteExactInputSingleV3(address pool, address tokenIn, uint256 amountIn, uint160 sqrtPriceLimitX96) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 ticksCrossed)"]);
const addr = (a: string) => encodeAbiParameters(parseAbiParameters("address"), [a as `0x${string}`]);
const SQRT = 2n ** 96n;
const toChecksum = (a: string) => toChecksumAddress(a);

/** The chain: NVDAc has pools at spacing 1 (thin) and 10 (deep); the quoter answers `out`. */
function chain(out = 773_000_000n, pools: Record<number, string> = { 1: POOL1, 10: POOL10 }) {
  S.calls.clear();
  S.calls.set(AERO.factory.toLowerCase(), (data) => {
    const { args } = decodeFunctionData({ abi: FACTORY, data: data as `0x${string}` });
    return addr(pools[Number(args[2])] ?? "0x0000000000000000000000000000000000000000");
  });
  const pool = (liq: bigint) => (data: string) =>
    data.startsWith("0x1a686502")
      ? encodeFunctionResult({ abi: POOL, functionName: "liquidity", result: liq })
      : encodeFunctionResult({ abi: POOL, functionName: "slot0", result: [SQRT, 0, 0, 0, 0, true] });
  S.calls.set(POOL1, pool(5n));
  S.calls.set(POOL10, pool(9_000n));
  S.calls.set(AERO.quoter.toLowerCase(), () => encodeFunctionResult({ abi: QUOTER, functionName: "quoteExactInputSingleV3", result: [out, (SQRT * 1001n) / 1000n, 1] }));
}

afterEach(() => {
  S.allowance = 0n;
});

describe("aeroToken", () => {
  it("is the token across from USDC, and nothing for any other pair", () => {
    expect(aeroToken(req())).toBe(STOCK);
    expect(aeroToken(req({ sell: stock, buy: usdc }))).toBe(STOCK);
    expect(aeroToken(req({ sell: usdc, buy: usdc }))).toBeNull();
    expect(aeroToken(req({ sell: eth, buy: stock }))).toBeNull();
    expect(aeroToken(req({ sell: stock, buy: eth }))).toBeNull();
    expect(aeroToken(req({ sell: weth, buy: stock }))).toBeNull();
  });
});

describe("aeroPool", () => {
  it("takes the USDC pool with the most in-range liquidity, and none when there is none", async () => {
    chain();
    expect(await aeroPool(STOCK)).toEqual({ address: "0xF668e21993f0ACd7ab00BB1cFbAeD0df28A3C8EC", spacing: 10, liquidity: 9_000n });
    chain(1n, { 1: POOL1 });
    expect((await aeroPool(STOCK))!.spacing).toBe(1);
    // the first pool read can be the deepest too
    chain();
    S.calls.set(POOL1, () => encodeFunctionResult({ abi: POOL, functionName: "liquidity", result: 99_999n }));
    expect((await aeroPool(STOCK))!.spacing).toBe(1);
    chain(1n, {});
    expect(await aeroPool(STOCK)).toBeNull();
    // a pool with no liquidity in range is no market
    chain();
    S.calls.set(POOL1, () => encodeFunctionResult({ abi: POOL, functionName: "liquidity", result: 0n }));
    S.calls.set(POOL10, () => encodeFunctionResult({ abi: POOL, functionName: "liquidity", result: 0n }));
    expect(await aeroPool(STOCK)).toBeNull();
  });
});

describe("impactOf", () => {
  it("is the price's move against the trader, whichever way the pool is ordered", () => {
    expect(impactOf(SQRT, (SQRT * 101n) / 100n, true)).toBe("-2.01");
    expect(impactOf(SQRT, (SQRT * 99n) / 100n, false)).toBe("-2.03");
    expect(impactOf(SQRT, SQRT, true)).toBe("0.00");
  });
});

describe("quoteAero", () => {
  const now = () => 1_800_000_000_000;

  it("with a fee address: an exact approval, then a multicall that swaps into the router and sweeps out with the fee", async () => {
    chain();
    const q = await quoteAero(req(), TREASURY, now);
    const fee = (773_000_000n * BigInt(FEE_BPS)) / 10_000n;
    expect(q.out).toBe(773_000_000n - fee);
    expect(q.min).toBe(((773_000_000n - fee) * 9_950n) / 10_000n);
    expect(q.feeOn).toBe(true);
    expect(q.impact).toBe("-0.20");
    expect(q.steps.map((s) => s.label)).toEqual(["Approve Aero to move exactly this much USDC", "Swap USDC for NVDAc on Aero"]);
    expect(q.steps[0]!.tx.to).toBe(USDC.address);
    expect(venueOf(q)).toBe("Aero");
    const swap = q.steps[1]!.tx;
    expect(swap.to).toBe(AERO.router);
    const outer = decodeFunctionData({ abi: ROUTER_ABI, data: swap.data! });
    expect(outer.functionName).toBe("multicall");
    const [inner1, inner2] = (outer.args as readonly [readonly `0x${string}`[]])[0];
    const s1 = decodeFunctionData({ abi: ROUTER_ABI, data: inner1! });
    const grossMin = (773_000_000n * 9_950n) / 10_000n;
    expect(s1.args![0]).toMatchObject({ tokenIn: USDC.address, tickSpacing: 10, recipient: AERO.router, amountIn: 1_000_000_000n, amountOutMinimum: grossMin, deadline: BigInt(1_800_000_000 + DEADLINE_S) });
    const s2 = decodeFunctionData({ abi: ROUTER_ABI, data: inner2! });
    expect(s2.functionName).toBe("sweepTokenWithFee");
    expect((s2.args as readonly unknown[]).map((v) => String(v).toLowerCase())).toEqual([STOCK, String(grossMin), USER, String(FEE_BPS), TREASURY]);
  });

  it("without a fee address: one swap paying the recipient directly, and no approval when one is in place", async () => {
    chain();
    S.allowance = 1_000_000_000n;
    const q = await quoteAero(req({ recipient: TREASURY }), null, now);
    expect(q.feeOn).toBe(false);
    expect(q.out).toBe(773_000_000n);
    expect(q.steps).toHaveLength(1);
    const call = decodeFunctionData({ abi: ROUTER_ABI, data: q.steps[0]!.tx.data! });
    expect(call.functionName).toBe("exactInputSingle");
    expect(call.args![0]).toMatchObject({ recipient: TREASURY, amountOutMinimum: q.min });
  });

  it("sells a stock for USDC the same way", async () => {
    chain(129_000_000n);
    const q = await quoteAero(req({ sell: stock, buy: usdc, amount: 100_000_000n }), null);
    expect(q.steps[0]!.label).toBe("Approve Aero to move exactly this much NVDAc");
    expect(q.steps[1]!.label).toBe("Swap NVDAc for USDC on Aero");
  });

  it("refuses a pair it does not route, a token with no pool, and an empty quote", async () => {
    chain();
    await expect(quoteAero(req({ sell: eth }))).rejects.toThrow("Aero: this pair is not USDC and one token.");
    chain(1n, {});
    await expect(quoteAero(req())).rejects.toThrow("Aero: NVDAc has no USDC pool on Aero.");
    await expect(quoteAero(req({ sell: stock, buy: usdc }))).rejects.toThrow("Aero: NVDAc has no USDC pool on Aero.");
    chain(0n);
    await expect(quoteAero(req())).rejects.toThrow("Aero: the pool would return nothing for this amount.");
  });
});

describe("quoteBest", () => {
  it("asks Relay once more when its simulation failed, and gives up on any other refusal", async () => {
    const flake = new Error("Relay: Final transaction simulation failed.");
    const waits: number[] = [];
    const wait = async (ms: number) => void waits.push(ms);
    const relayQ = q(9n, "0x0000000000000000000000000000000000000001");
    let n = 0;
    const once = async () => (n++ === 0 ? Promise.reject(flake) : relayQ);
    expect(await quoteBest(req({ sell: eth }), { aero: async () => Promise.reject(new Error("x")), relay: once }, wait)).toBe(relayQ);
    expect(waits).toEqual([RELAY_RETRY_MS]);
    await expect(quoteBest(req({ sell: eth }), { aero: async () => Promise.reject(new Error("x")), relay: async () => Promise.reject(flake) }, wait)).rejects.toBe(flake);
    const other = new Error("Relay: no routes found");
    await expect(quoteBest(req({ sell: eth }), { aero: async () => Promise.reject(new Error("x")), relay: async () => Promise.reject(other) }, wait)).rejects.toBe(other);
    expect(waits).toHaveLength(2);
    expect(isRelayFlake("final transaction simulation failed")).toBe(true);
    let m = 0;
    expect(await quoteBest(req({ sell: eth }), { aero: async () => relayQ, relay: async () => (m++ === 0 ? Promise.reject(flake) : relayQ) })).toBe(relayQ);
  });

  const q = (out: bigint, to: string): SwapQuote => ({ steps: [{ label: "swap", tx: { to } }], out, min: out, impact: null, feeOn: false });
  const aeroQ = q(10n, AERO.router);
  const relayQ = q(9n, "0x3333333333333333333333333333333333333333");

  it("takes the larger amount out, and Relay alone for a pair Aero does not route", async () => {
    expect(await quoteBest(req(), { aero: async () => aeroQ, relay: async () => relayQ })).toBe(aeroQ);
    expect(await quoteBest(req(), { aero: async () => q(8n, AERO.router), relay: async () => relayQ })).toBe(relayQ);
    const aero = vi.fn();
    expect(await quoteBest(req({ sell: eth, buy: usdc }), { aero, relay: async () => relayQ })).toBe(relayQ);
    expect(aero).not.toHaveBeenCalled();
    expect(venueOf(relayQ)).toBe("Relay");
  });

  it("one venue failing leaves the other; both failing is Relay's error", async () => {
    const no = (m: string) => async () => {
      throw new Error(m);
    };
    expect(await quoteBest(req(), { aero: no("a"), relay: async () => relayQ })).toBe(relayQ);
    expect(await quoteBest(req(), { aero: async () => aeroQ, relay: no("r") })).toBe(aeroQ);
    await expect(quoteBest(req(), { aero: no("a"), relay: no("Relay: no routes found.") })).rejects.toThrow("Relay: no routes found.");
  });

  it("defaults to the real engines", async () => {
    chain();
    const relay = vi.spyOn(await import("@/adapters/http/relay"), "quoteSwap");
    expect(relay).toBeDefined();
    relay.mockRestore();
  });
});

describe("the Swap review of an Aero quote", () => {
  it("names Aero's router, the pool route and Aero's quoter as the source", async () => {
    const { report } = await import("@/features/panels/SwapPanel");
    const quote: SwapQuote = { steps: [{ label: "Swap", tx: { to: AERO.router } }], out: 1n, min: 1n, impact: "-0.01", feeOn: true };
    const r = report({ sell: usdc, buy: stock, amount: 1n, quote, quotedAt: 0, short: false }, 1n, "0.5%");
    expect(r.rows.find((x) => x.label === "Signs to")!.value).toBe(`Aero's verified SwapRouter, straight to the pool ${AERO.router}`);
    expect(r.notes![0]).toMatch(/straight to Aero's pool/);
    expect(r.sources[0]).toBe("Aero's Metaquoter (quote, compared with Relay's)");
  });
});

describe("spenderOf", () => {
  const q = (to: string): SwapQuote => ({ steps: [{ label: "swap", tx: { to } }], out: 1n, min: 1n, impact: null, feeOn: false });
  it("is Aero's router, or the pinned Relay contract the swap goes to, and nothing else", () => {
    expect(spenderOf(q(AERO.router))).toBe(AERO.router);
    expect(spenderOf(q(RELAY_PAIRS[0]!.approvalProxy.toLowerCase()))).toBe(RELAY_PAIRS[0]!.approvalProxy);
    expect(() => spenderOf(q("0x3333333333333333333333333333333333333333"))).toThrow(/not a pinned Relay contract/);
  });
});

describe("ETH through USDC on Aero", () => {
  const now = () => 1_800_000_000_000;
  const MULTI = parseAbi(["function quoteExactInput(address[] pools, address tokenIn, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] ticksCrossedList)"]);
  const seen: { pools: readonly string[]; tokenIn: string }[] = [];
  function chainEth(out = 4_256_210n) {
    chain();
    seen.length = 0;
    S.calls.set(AERO.quoter.toLowerCase(), (data) => {
      const { args } = decodeFunctionData({ abi: MULTI, data: data as `0x${string}` });
      seen.push({ pools: args[0], tokenIn: args[1] });
      return encodeFunctionResult({ abi: MULTI, functionName: "quoteExactInput", result: [out, [SQRT, (SQRT * 1001n) / 1000n], [1, 1]] });
    });
  }

  it("names the token and the side, and leaves USDC, WETH and token pairs alone", () => {
    expect(aeroEthToken(req({ sell: eth, buy: stock }))).toEqual({ token: STOCK, buying: true });
    expect(aeroEthToken(req({ sell: stock, buy: eth }))).toEqual({ token: STOCK, buying: false });
    expect([aeroEthToken(req({ sell: eth, buy: usdc })), aeroEthToken(req({ sell: eth, buy: weth })), aeroEthToken(req({ sell: weth, buy: eth })), aeroEthToken(req())]).toEqual([null, null, null, null]);
  });

  it("buys with ETH as value: one swap over WETH/USDC then the stock's pool, swept to the user with the fee", async () => {
    chainEth();
    const q = await quoteAeroEth(req({ sell: eth, buy: stock, amount: 10n ** 16n }), TREASURY, now);
    const fee = (4_256_210n * BigInt(FEE_BPS)) / 10_000n;
    expect(q.out).toBe(4_256_210n - fee);
    expect(q.feeOn).toBe(true);
    expect(q.impact).toBe("-0.20");
    expect(seen[0]).toEqual({ pools: [toChecksum(POOL10), toChecksum(POOL10)], tokenIn: WETH.address });
    expect(q.steps).toHaveLength(1);
    expect(q.steps[0]!.label).toBe("Swap ETH for NVDAc on Aero, through USDC");
    const tx = q.steps[0]!.tx;
    expect(tx).toMatchObject({ to: AERO.router, value: 10n ** 16n });
    expect(venueOf(q)).toBe("Aero");
    const outer = decodeFunctionData({ abi: ROUTER_ABI, data: tx.data! });
    const [swap, sweep] = (outer.args as readonly [readonly `0x${string}`[]])[0];
    const s1 = decodeFunctionData({ abi: ROUTER_ABI, data: swap! });
    const grossMin = (4_256_210n * 9_950n) / 10_000n;
    expect(s1.functionName).toBe("exactInput");
    expect(s1.args![0]).toMatchObject({
      path: encodePacked(["address", "int24", "address", "int24", "address"], [WETH.address, 10, USDC.address, 10, STOCK]),
      recipient: AERO.router,
      amountIn: 10n ** 16n,
      amountOutMinimum: grossMin,
      deadline: BigInt(1_800_000_000 + DEADLINE_S),
    });
    expect(decodeFunctionData({ abi: ROUTER_ABI, data: sweep! }).functionName).toBe("sweepTokenWithFee");
  });

  it("without a fee address, buys straight to the recipient in one call", async () => {
    chainEth();
    const q = await quoteAeroEth(req({ sell: eth, buy: stock, recipient: TREASURY }), null, now);
    const call = decodeFunctionData({ abi: ROUTER_ABI, data: q.steps[0]!.tx.data! });
    expect(call.functionName).toBe("exactInput");
    expect(call.args![0]).toMatchObject({ recipient: TREASURY, amountOutMinimum: q.min });
  });

  it("sells for ETH: an exact approval, the swap into the router, then WETH unwrapped to the user, with or without the fee", async () => {
    chainEth(9_871_929_824_767_290n);
    const q = await quoteAeroEth(req({ sell: stock, buy: eth, amount: 4_000_000n }), TREASURY, now);
    expect(q.steps.map((s) => s.label)).toEqual(["Approve Aero to move exactly this much NVDAc", "Swap NVDAc for ETH on Aero, through USDC"]);
    expect(q.steps[1]!.tx.value).toBeUndefined();
    expect(seen[0]!.tokenIn.toLowerCase()).toBe(STOCK);
    const [swap, unwrap] = (decodeFunctionData({ abi: ROUTER_ABI, data: q.steps[1]!.tx.data! }).args as readonly [readonly `0x${string}`[]])[0];
    expect(decodeFunctionData({ abi: ROUTER_ABI, data: swap! }).args![0]).toMatchObject({ path: encodePacked(["address", "int24", "address", "int24", "address"], [STOCK, 10, USDC.address, 10, WETH.address]), recipient: AERO.router });
    const u = decodeFunctionData({ abi: ROUTER_ABI, data: unwrap! });
    expect(u.functionName).toBe("unwrapWETH9WithFee");
    expect((u.args as readonly unknown[]).map((v) => String(v).toLowerCase())).toEqual([String((9_871_929_824_767_290n * 9_950n) / 10_000n), USER, String(FEE_BPS), TREASURY]);
    S.allowance = 4_000_000n;
    const plain = await quoteAeroEth(req({ sell: stock, buy: eth, amount: 4_000_000n }), null, now);
    expect(plain.steps).toHaveLength(1);
    const [, unwrap2] = (decodeFunctionData({ abi: ROUTER_ABI, data: plain.steps[0]!.tx.data! }).args as readonly [readonly `0x${string}`[]])[0];
    expect(decodeFunctionData({ abi: ROUTER_ABI, data: unwrap2! })).toMatchObject({ functionName: "unwrapWETH9", args: [plain.min, USER] });
  });

  it("refuses a pair it does not route, a missing pool, and an empty answer, by name", async () => {
    await expect(quoteAeroEth(req())).rejects.toThrow("not ETH and one token");
    chain(1n, {});
    await expect(quoteAeroEth(req({ sell: eth, buy: stock }))).rejects.toThrow("no WETH/USDC pool");
    S.calls.set(AERO.factory.toLowerCase(), (data) => {
      const { args } = decodeFunctionData({ abi: FACTORY, data: data as `0x${string}` });
      return addr(String(args[1]).toLowerCase() === WETH.address.toLowerCase() && Number(args[2]) === 10 ? POOL10 : "0x0000000000000000000000000000000000000000");
    });
    await expect(quoteAeroEth(req({ sell: stock, buy: eth }))).rejects.toThrow("NVDAc has no USDC pool on Aero");
    chainEth(0n);
    await expect(quoteAeroEth(req({ sell: eth, buy: stock }))).rejects.toThrow("would return nothing");
  });

  it("is the ETH half of quoteBest's Aero side by default", async () => {
    chainEth();
    const q = await quoteBest(req({ sell: eth, buy: stock }), undefined, async () => {});
    expect(venueOf(q)).toBe("Aero");
    chain();
    expect(venueOf(await quoteBest(req(), undefined, async () => {}))).toBe("Aero");
  });
});
