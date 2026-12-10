import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionResult, parseAbiParameters } from "viem";
import { BASE, CONTRACTS, UNISWAP_V4_POOL_MANAGER } from "@/config/chain";
import { DYNAMIC_FEE_FLAG, LAUNCH_HOOK_V4_ABI, LAUNCHPAD_V3_EXPECTS, LAUNCHPAD_V4_ABI, LAUNCHPAD_V4_LIMITS } from "@/config/launchpad";
import { checkFactory, launchFactory, launchTx, launchTxV4, type Metadata, type Pair } from "@/adapters/http/launchpad";
import { coinFeeOf, factories, isHooked, isV3, isV4, poolIdOf, v3FeeOf, v3ReferrerOf } from "@/skills/launchpad";
import { feeOf, prepareLaunch } from "@/skills/prepare";
import { versionOf } from "@/features/panels/CoinsPanel";
import { BaseLaunch } from "@/features/panels/BaseLaunch";
import { FeeBuilder } from "@/features/panels/FeeBuilder";
import { CoinRoutes } from "@/features/panels/CoinRoutes";
import {
  choiceOf,
  creatorBps,
  describe as describeTerms,
  draftOf,
  FEE_CHOICES,
  NO_ROUTES,
  ofWholeFee,
  PRESETS,
  presetOf,
  routesProblem,
  termsProblem,
  type Draft,
  type Terms,
} from "@/lib/feeBuilder";
import { burnMinOut, burnTx, mayBurn, routesOf } from "@/lib/feeRoutes";
import { toChecksumAddress, assertChecksummedAddress } from "@/lib/address";
import { BLOCKSCOUT } from "@/skills/blockscout";
import { STOCKS_PATH } from "@/server/stocks";
import { forgetCatalog } from "@/adapters/http/markets";
import { UNISWAP_V4 } from "@/config/uniswap";
import { WalletProvider } from "@/ui/WalletProvider";
import type { Eip1193Provider, Eip1193Request } from "@/lib/wallet";
import { contractAt, DOWN, ethCalls, net, simulated, useNet } from "./net";

useNet();
vi.mock("@/lib/connectors", () => ({ walletConnectProvider: vi.fn(), coinbaseProvider: vi.fn() }));

/**
 * Launchpad v4 — the fee builder — as the app reads and sends to it. v4 is NOT DEPLOYED: every answer is
 * ENCODED with viem from the hand-written ABI (held to the Solidity by the first block), and the
 * addresses are stand-ins nothing is deployed at. The contract is tested in Solidity
 * (contracts/test/LaunchFactoryV4.t.sol) and against real Base state (scripts/simulate-launchpad-v4.ts,
 * which drives this app's own launchTxV4, presets and v4swap).
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BRAND_NAME = "Quadra";
const V4 = toChecksumAddress("0x00000000000000000000000000000000000000f4");
const HOOK = toChecksumAddress("0x00000000000000000000000000000000000028c0");
const TOKEN = "0xB200000000000000000000e326469391488619D9";
const ME = "0xabcdef0123456789abcdef0123456789abcdef01";
const OTHER = "0x1111111111111111111111111111111111111111";
const REWARDS = toChecksumAddress("0x5157000000000000000000000000000000005158");
const ETH_Q = "0x0000000000000000000000000000000000000000";
const SALT = `0x${"11".repeat(32)}` as const;
const OPENED = 1_790_000_000;
const META: Metadata = { name: "Night Cat", symbol: "NCAT", description: "", image: "", website: "" };
const ETH_PAIR: Pair = { address: ETH_Q, symbol: "ETH", name: "Ether", decimals: 18, startTick: 191_200 };
const KEY = { currency0: ETH_Q, currency1: TOKEN, fee: DYNAMIC_FEE_FLAG, tickSpacing: 200, hooks: HOOK };
const RECORD = { creator: ME, creatorRecipient: ME, key: KEY };
const MIXED_TERMS: Terms = presetOf("mixed").terms;

type Saved = Pick<typeof CONTRACTS, "launchFactory" | "launchFactoryV1" | "launchFactoryV3" | "launchFactoryV4">;
const saved: Saved = {
  launchFactory: CONTRACTS.launchFactory,
  launchFactoryV1: CONTRACTS.launchFactoryV1,
  launchFactoryV3: CONTRACTS.launchFactoryV3,
  launchFactoryV4: CONTRACTS.launchFactoryV4,
};
function pin(over: Partial<Saved> = {}) {
  Object.assign(CONTRACTS as { -readonly [K in keyof Saved]: Saved[K] }, { launchFactoryV4: V4, launchFactoryV3: null, launchFactory: null, launchFactoryV1: null, ...over });
}
afterEach(() => Object.assign(CONTRACTS as { -readonly [K in keyof Saved]: Saved[K] }, saved));

const ROUTES = { burnBps: 3_000, rewardsBps: 3_000, walletBps: 0, rewards: REWARDS, wallet: ETH_Q };
function factory(over: Record<string, unknown> = {}) {
  const getters = contractAt(LAUNCHPAD_V4_ABI, {
    TOTAL_SUPPLY: LAUNCHPAD_V3_EXPECTS.supply,
    CREATOR_SHARE_BPS: 8_000,
    REFERRER_SHARE_BPS: 500,
    TICK_SPACING: 200,
    protocolRecipient: CONTRACTS.treasury!,
    hook: HOOK,
    predictToken: TOKEN,
    referrerOf: ETH_Q,
    approvedReferrers: false,
    routesOf: ROUTES,
    burnable: 12_345n,
    ...over,
  });
  return (data: `0x${string}`): `0x${string}` => {
    const { functionName } = decodeFunctionData({ abi: LAUNCHPAD_V4_ABI, data });
    if (functionName === "quotes") return encodeFunctionResult({ abi: LAUNCHPAD_V4_ABI, functionName, result: [true, 191_200] });
    if (functionName === "launches") return encodeFunctionResult({ abi: LAUNCHPAD_V4_ABI, functionName, result: RECORD as never });
    return getters(data);
  };
}
function hook(over: Record<string, unknown> = {}) {
  return contractAt(LAUNCH_HOOK_V4_ABI, {
    factory: V4,
    supply: LAUNCHPAD_V3_EXPECTS.supply,
    pools: { terms: MIXED_TERMS, openedAt: OPENED, tokenIs1: true },
    ...over,
  });
}

describe("held to the Solidity", () => {
  const flat = (path: string) => readFileSync(resolve(ROOT, path), "utf8").replace(/\s+/g, " ");
  const factorySol = flat("contracts/src/LaunchFactoryV4.sol");
  const hookSol = flat("contracts/src/LaunchHookV4.sol");
  const script = readFileSync(resolve(ROOT, "contracts/script/DeployLaunchFactoryV4.s.sol"), "utf8");
  const n = (v: number) => v.toLocaleString("en-US").replace(/,/g, "_");

  it("the bounds the window checks are the hook's own constants", () => {
    const L = LAUNCHPAD_V4_LIMITS;
    for (const piece of [
      `uint24 public constant FEE_MIN = ${n(L.feeMin)};`,
      `uint24 public constant FEE_MAX = ${n(L.feeMax)};`,
      `uint24 public constant FEE_STEP = ${n(L.feeStep)};`,
      `uint24 public constant OPENING_MAX = ${n(L.openingMax)};`,
      `uint16 public constant WINDOW_MAX = ${L.windowMax};`,
      `uint16 public constant LIMIT_MIN_BPS = ${L.limitMinBps};`,
      `uint16 public constant LIMIT_MAX_BPS = ${L.limitMaxBps};`,
      `uint32 public constant LIMIT_MAX_SECS = ${n(L.limitMaxSecs)};`,
      `uint16 public constant TIER1_BPS = ${L.tier1Bps};`,
      `uint16 public constant TIER2_BPS = ${L.tier2Bps};`,
      "struct Terms { /// @notice the coin's fee, FEE_MIN..FEE_MAX in FEE_STEP steps uint24 fee;",
      "uint24 openingFee;",
      "uint16 window;",
      "bool tieredSells;",
      "uint16 limitBps;",
      "uint32 limitSecs; }",
      "function pools(PoolId id) external view returns (Pool memory)",
      "function currentFee(PoolId id) public view returns (uint24)",
      "function feeFor(PoolId id, bool zeroForOne, int256 amountSpecified) public view returns (uint24 fee)",
      "uint256 public immutable supply;",
      "address public immutable factory;",
    ]) {
      expect(hookSol, piece).toContain(piece);
    }
  });

  it("finds every v4 function and event the app calls in the factory", () => {
    for (const piece of [
      "struct Routes { uint16 burnBps; uint16 rewardsBps; uint16 walletBps; address rewards; address wallet; }",
      "struct LaunchParams { string name; string symbol; string contractURI; bytes32 salt; address quote; uint256 quoteIn; address referrer; LaunchHookV4.Terms terms; Routes routes; }",
      "function launch(LaunchParams calldata p) external payable nonReentrant returns (address token)",
      "function burn(address token, uint256 quoteIn, uint256 minOut) external nonReentrant returns (uint256 tokens)",
      "mapping(address token => uint256 amount) public burnable;",
      "function routesOf(address token) external view returns (Routes memory)",
      "function checkRoutes(Routes memory r) public pure",
      "event LaunchTerms(address indexed token, LaunchHookV4.Terms terms, Routes routes);",
      "event Burnt(address indexed token, uint256 quoteIn, uint256 tokens);",
      "uint16 public constant REFERRER_SHARE_BPS = 500;",
      "uint16 public constant CREATOR_SHARE_BPS = 8_000;",
      "uint256 public constant TOTAL_SUPPLY = 1_000_000_000e18;",
      "int24 public constant TICK_SPACING = 200;",
      "function collect(address token) external nonReentrant returns (uint256 amount0, uint256 amount1)",
      "function launches(address token) external view returns (Launch memory)",
      "event Launched( address indexed token, address indexed creator, PoolId indexed poolId, uint256 devBuyIn, uint256 devBuyTokens );",
    ]) {
      expect(factorySol, piece).toContain(piece);
    }
    expect(script).toContain(`address internal constant TREASURY = ${CONTRACTS.treasury};`);
    expect(script).toContain("int24 internal constant START_TICK = 191_200;");
  });

  it("is not deployed: the app launches on v3 until the owner sets the address", () => {
    expect(CONTRACTS.launchFactoryV4).toBeNull();
    expect(launchFactory()).toMatchObject({ version: 3 });
    expect(factories()).not.toContain(null);
  });
});

describe("the fee builder's rules, the contract's way", () => {
  const ok: Terms = { fee: 10_000, openingFee: 10_000, window: 0, tieredSells: false, limitBps: 0, limitSecs: 0 };

  it("every preset passes the hook's and the factory's checks once its addresses are named", () => {
    expect(PRESETS.map((p) => p.id)).toEqual(["creator", "burn", "rewards", "mixed"]);
    for (const p of PRESETS) {
      expect(termsProblem(p.terms), p.id).toBeNull();
      expect(routesProblem({ ...p.routes, rewards: p.routes.rewardsBps ? REWARDS : null }), p.id).toBeNull();
    }
    expect(FEE_CHOICES).toHaveLength(19);
    expect([FEE_CHOICES[0], FEE_CHOICES.at(-1)]).toEqual([5_000, 50_000]);
  });

  it("refuses terms in the hook's order, each with its own words", () => {
    expect(termsProblem(ok)).toBeNull();
    for (const [t, why] of [
      [{ fee: 2_500, openingFee: 2_500 }, "the fee must be 0.5% to 5% in 0.25% steps"],
      [{ fee: 52_500, openingFee: 52_500 }, "the fee must be 0.5% to 5% in 0.25% steps"],
      [{ fee: 11_000, openingFee: 11_000 }, "the fee must be 0.5% to 5% in 0.25% steps"],
      [{ fee: 10_000.5 }, "the fee must be 0.5% to 5% in 0.25% steps"],
      [{ openingFee: 9_000 }, "the opening fee must be between the fee and 50%"],
      [{ openingFee: 600_000, window: 10 }, "the opening fee must be between the fee and 50%"],
      [{ openingFee: 500_000 }, "an opening fee needs a window, and a window needs an opening fee"],
      [{ window: 10 }, "an opening fee needs a window, and a window needs an opening fee"],
      [{ openingFee: 500_000, window: 121 }, "the opening lasts at most 120 seconds"],
      [{ limitSecs: 60 }, "a limit time needs a limit"],
      [{ limitBps: 5, limitSecs: 60 }, "the buy limit must be 0.1% to 5% of the supply"],
      [{ limitBps: 600, limitSecs: 60 }, "the buy limit must be 0.1% to 5% of the supply"],
      [{ limitBps: 100 }, "the buy limit lasts 1 second to 1 hour"],
      [{ limitBps: 100, limitSecs: 3_601 }, "the buy limit lasts 1 second to 1 hour"],
    ] as const) {
      expect(termsProblem({ ...ok, ...t }), why).toBe(why);
    }
    expect(termsProblem({ ...ok, limitBps: 100, limitSecs: 3_600 })).toBeNull();
  });

  it("refuses routes the factory would, and says which address is missing", () => {
    expect(routesProblem(NO_ROUTES)).toBeNull();
    expect(routesProblem({ ...NO_ROUTES, burnBps: 10_000 })).toBeNull();
    expect(routesProblem({ ...NO_ROUTES, burnBps: -1 })).toBe("each share is a whole number of basis points");
    expect(routesProblem({ ...NO_ROUTES, burnBps: 0.5 })).toBe("each share is a whole number of basis points");
    expect(routesProblem({ ...NO_ROUTES, burnBps: 6_000, walletBps: 5_000, wallet: OTHER })).toBe("the shares add up to more than 100%");
    expect(routesProblem({ ...NO_ROUTES, rewardsBps: 100 })).toBe("name the rewards address");
    expect(routesProblem({ ...NO_ROUTES, rewards: OTHER })).toBe("a rewards address needs a share");
    expect(routesProblem({ ...NO_ROUTES, walletBps: 100 })).toBe("name the wallet");
    expect(routesProblem({ ...NO_ROUTES, wallet: OTHER })).toBe("a wallet needs a share");
  });

  it("turns a draft into the call, or the first thing wrong with it", () => {
    const door = (text: string, what: string) => toChecksumAddress(assertChecksummedAddress(text, what));
    expect(choiceOf(draftOf("creator"), door)).toEqual({ terms: presetOf("creator").terms, routes: NO_ROUTES });
    expect(choiceOf({ ...draftOf("creator"), terms: { ...ok, fee: 1 } }, door)).toEqual({ problem: "the fee must be 0.5% to 5% in 0.25% steps" });
    expect(choiceOf(draftOf("rewards"), door)).toEqual({ problem: "name the rewards address" });
    expect("problem" in choiceOf({ ...draftOf("rewards"), rewardsText: "0xnot" }, door)).toBe(true);
    expect(choiceOf({ ...draftOf("rewards"), rewardsText: REWARDS.toLowerCase() }, door)).toEqual({
      terms: presetOf("rewards").terms,
      routes: { ...NO_ROUTES, rewardsBps: 5_000, rewards: REWARDS },
    });
    const walleted: Draft = { ...draftOf("creator"), walletPct: 10, walletText: "" };
    expect(choiceOf(walleted, door)).toEqual({ problem: "name the wallet address" });
    expect(choiceOf({ ...walleted, walletText: "nope" }, () => {
      throw "a string, not an Error";
    })).toEqual({ problem: "a string, not an Error" });
    expect(choiceOf({ ...walleted, walletText: OTHER }, door)).toMatchObject({ routes: { walletBps: 1_000, wallet: OTHER } });
    expect(choiceOf({ ...draftOf("creator"), burnPct: 60, walletPct: 50, walletText: OTHER }, door)).toEqual({ problem: "the shares add up to more than 100%" });
  });

  it("says the terms and routes as a review shows them, each share of the WHOLE fee", () => {
    expect(ofWholeFee(5_000)).toBe("40%");
    expect(creatorBps({ ...NO_ROUTES, burnBps: 3_000, rewardsBps: 3_000 })).toBe(4_000);
    expect(describeTerms(MIXED_TERMS, { ...NO_ROUTES, burnBps: 3_000, rewardsBps: 3_000, walletBps: 1_000, rewards: REWARDS, wallet: OTHER })).toEqual([
      "fee 3% on every swap, for good",
      "opening fee 50%, falling to 3% over 30 s",
      "tiered sells: 6% above 0.5% of supply, 9% above 1%",
      "buy limit 1% of supply per buy for 300 s (per transaction, not per wallet)",
      "protocol 20% of every fee",
      "burn 24% of every fee",
      `rewards 24% to ${REWARDS}`,
      `wallet 8% to ${OTHER}`,
      "creator 24% of every fee",
    ]);
    expect(describeTerms(presetOf("creator").terms, NO_ROUTES)).toEqual([
      "fee 1% on every swap, for good",
      "opening fee 50%, falling to 1% over 15 s",
      "no sell tiers",
      "no buy limit",
      "protocol 20% of every fee",
      "creator 80% of every fee",
    ]);
    expect(describeTerms(ok, NO_ROUTES)[1]).toBe("no opening fee");
  });
});

describe("which factory new launches go to, with v4 set", () => {
  it("v4 first, then v3, and every reader knows it has a hook", () => {
    pin({ launchFactoryV3: saved.launchFactoryV3 });
    expect(launchFactory()).toEqual({ address: V4, version: 4 });
    expect(factories()).toEqual([V4, saved.launchFactoryV3]);
    expect([isV4(V4.toLowerCase()), isV3(V4), isHooked(V4), isHooked(saved.launchFactoryV3!), isHooked(OTHER)]).toEqual([true, false, true, true, false]);
    expect(versionOf(V4)).toBe("version 4");
  });

  it("builds v4's launch with the terms and routes, a missing address as zero; and v3's launchTx goes through it with v3's terms", () => {
    pin();
    const tx = launchTxV4(V4, META, SALT, ETH_PAIR, 5n, MIXED_TERMS, { ...NO_ROUTES, burnBps: 3_000, rewardsBps: 3_000, rewards: REWARDS }, OTHER);
    expect(tx.value).toBe(5n);
    const [p] = decodeFunctionData({ abi: LAUNCHPAD_V4_ABI, data: tx.data! }).args as unknown as [Record<string, unknown>];
    expect(p).toMatchObject({ name: "Night Cat", symbol: "NCAT", quote: ETH_Q, quoteIn: 5n, referrer: OTHER, terms: MIXED_TERMS });
    expect(p.routes).toEqual({ burnBps: 3_000, rewardsBps: 3_000, walletBps: 0, rewards: REWARDS, wallet: ETH_Q });
    const stock: Pair = { ...ETH_PAIR, address: OTHER, symbol: "NVDAc" };
    expect(launchTxV4(V4, META, SALT, stock, 5n, MIXED_TERMS, NO_ROUTES).value).toBe(0n);

    const viaV3 = launchTx(V4, META, SALT, ETH_PAIR, 0n, 30_000);
    const [q] = decodeFunctionData({ abi: LAUNCHPAD_V4_ABI, data: viaV3.data! }).args as unknown as [{ terms: Terms; referrer: string }];
    expect(q.terms).toEqual({ ...presetOf("creator").terms, fee: 30_000 });
    expect(q.referrer).toBe(ETH_Q);
    const [r] = decodeFunctionData({ abi: LAUNCHPAD_V4_ABI, data: launchTx(V4, META, SALT, ETH_PAIR, 0n).data! }).args as unknown as [{ terms: Terms }];
    expect(r.terms.fee).toBe(10_000);
  });
});

describe("checking v4 before anything is offered", () => {
  it("accepts it only when its numbers and its hook's are this build's", async () => {
    net({ rpc: ethCalls({ [V4]: factory(), [HOOK]: hook() }) });
    expect(await checkFactory(V4, 4)).toEqual({ kind: "ok" });
    for (const [f, h, why] of [
      [{ TOTAL_SUPPLY: 1n }, {}, `its supply is 1, not ${LAUNCHPAD_V3_EXPECTS.supply}`],
      [{ CREATOR_SHARE_BPS: 5_000 }, {}, "its launcher share is 5000 bps, not 8000"],
      [{ REFERRER_SHARE_BPS: 1_000 }, {}, "its referrer share is 1000 bps, not 500"],
      [{ TICK_SPACING: 60 }, {}, "its tick spacing is 60, not 200"],
      [{ protocolRecipient: OTHER }, {}, `its protocol share goes to ${OTHER}, not to this app's fee address`],
      [{}, { factory: OTHER }, `its hook ${HOOK} belongs to ${OTHER}, not to this launchpad`],
      [{}, { supply: 7n }, `its hook measures tiers against 7, not ${LAUNCHPAD_V3_EXPECTS.supply}`],
    ] as const) {
      net({ rpc: ethCalls({ [V4]: factory(f), [HOOK]: hook(h) }) });
      expect(await checkFactory(V4, 4)).toEqual({ kind: "refused", why: `This build will not sign for the launchpad at ${V4}: ${why}. Nothing was sent.` });
    }
  });
});

describe("reading a v4 coin", () => {
  it("takes the fee and the opening from the hook's terms; no opening when the window is 0; a pool it never opened is an error", async () => {
    pin();
    const id = poolIdOf(KEY);
    let asked: string | null = null;
    const h = hook();
    net({ rpc: ethCalls({ [V4]: factory(), [HOOK]: (d) => ((asked = decodeFunctionData({ abi: LAUNCH_HOOK_V4_ABI, data: d }).args![0] as string), h(d)) }) });
    expect(await coinFeeOf(V4, TOKEN)).toEqual({
      fee: 30_000,
      opening: { startFee: 500_000, window: 30, openedAt: OPENED },
      builder: { tieredSells: true, limitBps: 100, limitSecs: 300, openedAt: OPENED, routes: { burnBps: ROUTES.burnBps, rewardsBps: ROUTES.rewardsBps, walletBps: ROUTES.walletBps } },
    });
    expect(asked).toBe(id);
    net({ rpc: ethCalls({ [V4]: factory(), [HOOK]: hook({ pools: { terms: presetOf("creator").terms, openedAt: OPENED, tokenIs1: true } }) }) });
    expect((await coinFeeOf(V4, TOKEN)).opening).toMatchObject({ window: 15 });
    net({ rpc: ethCalls({ [V4]: factory(), [HOOK]: hook({ pools: { terms: { ...MIXED_TERMS, openingFee: 30_000, window: 0 }, openedAt: OPENED, tokenIs1: true } }) }) });
    expect(await coinFeeOf(V4, TOKEN)).toMatchObject({ fee: 30_000, opening: null });
    net({ rpc: ethCalls({ [V4]: factory(), [HOOK]: hook({ pools: { terms: MIXED_TERMS, openedAt: 0, tokenIs1: true } }) }) });
    await expect(coinFeeOf(V4, TOKEN)).rejects.toThrow(`the hook ${HOOK} has no terms for ${TOKEN}'s pool`);
    // the list's and the verdict's readers ask v4 like v3
    net({ rpc: ethCalls({ [V4]: factory({ referrerOf: OTHER }), [HOOK]: hook() }) });
    expect(await v3FeeOf({ factory: V4 }, TOKEN)).toMatchObject({ fee: 30_000 });
    expect(await v3ReferrerOf({ factory: V4 }, TOKEN)).toBe(OTHER);
  });

  it("reads the routes, what waits to be burnt and who may burn it — and builds the burn at 1% under the quote", async () => {
    net({ rpc: ethCalls({ [V4]: factory() }) });
    expect(await routesOf(V4, TOKEN)).toEqual({
      routes: { burnBps: 3_000, rewardsBps: 3_000, walletBps: 0, rewards: REWARDS, wallet: null },
      burnable: 12_345n,
      protocol: CONTRACTS.treasury,
    });
    // the protocol recipient only, as the contract: not the coin's creator (review V2)
    expect([mayBurn(OTHER.toUpperCase().replace("0X", "0x"), OTHER), mayBurn(ME, OTHER)]).toEqual([true, false]);
    expect(burnMinOut(10_000n)).toBe(9_900n);
    const tx = burnTx(V4, TOKEN, 5n, 4n);
    expect(tx.to).toBe(V4);
    expect(decodeFunctionData({ abi: LAUNCHPAD_V4_ABI, data: tx.data! }).args).toEqual([TOKEN, 5n, 4n]);
  });
});

describe("Launch (prepared) on v4", () => {
  const CREATOR = "0xD5C1dFc036F9911348EA8065F73c8123f4013FAB";
  const value = (r: Awaited<ReturnType<typeof prepareLaunch>>, label: string) => r.rows.find((x) => x.label === label)?.value;

  it("reads any fee in the builder's steps; refuses the rest by name", () => {
    expect([feeOf("", 4), feeOf("2.5%", 4), feeOf("0.5", 4), feeOf("5 %", 4)]).toEqual([10_000, 25_000, 5_000, 50_000]);
    expect(() => feeOf("2.6%", 4)).toThrow('The fee must be 0.5% to 5% in 0.25% steps; "2.6%" is not one.');
  });

  it("prepares a v4 launch with v3's terms at the fee asked for", async () => {
    pin();
    net({ rpc: (m, p) => (m === "eth_getBalance" ? `0x${(10n ** 17n).toString(16)}` : ethCalls({ [V4]: factory(), [HOOK]: hook() })(m, p)) });
    const r = await prepareLaunch(["Night_Cat", "NCAT", CREATOR, "", "", "2.5%"]);
    expect(value(r, "Fee")).toBe("2.5% of every trade, chosen for this coin and frozen (0.5% to 5%)");
    expect(value(r, "Opening protection")).toContain("the fee falls from 50% to 2.5%");
    expect(value(r, "Launchpad")).toBe(`${V4} (version 4) — checked: supply, 80/20 split, fee address, its hook`);
    const [p] = decodeFunctionData({ abi: LAUNCHPAD_V4_ABI, data: value(r, "Step 1 data") as `0x${string}` }).args as unknown as [{ terms: Terms }];
    expect(p.terms.fee).toBe(25_000);
  });
});

describe("the fee builder in the window", () => {
  function Harness({ start = draftOf("creator"), seen }: { start?: Draft; seen: Draft[] }) {
    return <FeeBuilder draft={seen.at(-1) ?? start} onChange={(d) => seen.push(d)} />;
  }

  it("picks a preset, then every term and route becomes custom; the opening never sits below the fee", () => {
    const seen: Draft[] = [];
    const { rerender } = render(<Harness seen={seen} />);
    const again = () => rerender(<Harness seen={seen} />);
    expect(screen.getByRole("button", { name: "creator" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("1% fee, all of the creator side to you. v3's terms.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "mixed" }));
    again();
    expect(seen.at(-1)!.preset).toBe("mixed");
    expect(screen.getByLabelText("Buy limit lasts")).toHaveValue("5");
    expect(screen.getByLabelText("Fee builder summary")).toHaveTextContent("3% · opening 30 s · sell tiers · limit 1% · burn 24% · rewards 24% · you 32%");
    fireEvent.change(screen.getByLabelText("Fee"), { target: { value: "50000" } });
    again();
    expect(seen.at(-1)!).toMatchObject({ preset: "custom", terms: { fee: 50_000, openingFee: 500_000 } });
    expect(screen.getByText("your own terms.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Opening"), { target: { value: "0" } });
    again();
    expect(seen.at(-1)!.terms).toMatchObject({ window: 0, openingFee: 50_000 });
    fireEvent.change(screen.getByLabelText("Fee"), { target: { value: "5000" } });
    again();
    expect(seen.at(-1)!.terms).toMatchObject({ fee: 5_000, openingFee: 5_000 });
    fireEvent.change(screen.getByLabelText("Opening"), { target: { value: "60" } });
    again();
    expect(seen.at(-1)!.terms).toMatchObject({ window: 60, openingFee: 500_000 });
    fireEvent.change(screen.getByLabelText("Opening"), { target: { value: "120" } });
    again();
    expect(seen.at(-1)!.terms).toMatchObject({ window: 120, openingFee: 500_000 });
    fireEvent.change(screen.getByLabelText("Fee"), { target: { value: "10000" } });
    again();
    expect(seen.at(-1)!.terms).toMatchObject({ fee: 10_000, openingFee: 500_000 });
    fireEvent.click(screen.getByLabelText("Sell tiers"));
    again();
    expect(seen.at(-1)!.terms.tieredSells).toBe(false);
    expect(screen.getByText("every sell pays the fee")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Sell tiers"));
    again();
    expect(screen.getByText("2% above 0.5%, 3% above 1% of supply")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Buy limit", { selector: "select" }), { target: { value: "0" } });
    again();
    expect(seen.at(-1)!.terms).toMatchObject({ limitBps: 0, limitSecs: 0 });
    expect(screen.queryByLabelText("Buy limit lasts")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Buy limit", { selector: "select" }), { target: { value: "200" } });
    again();
    expect(seen.at(-1)!.terms).toMatchObject({ limitBps: 200, limitSecs: 300 });
    fireEvent.change(screen.getByLabelText("Buy limit", { selector: "select" }), { target: { value: "50" } });
    again();
    expect(seen.at(-1)!.terms).toMatchObject({ limitBps: 50, limitSecs: 300 });
    fireEvent.change(screen.getByLabelText("Buy limit lasts"), { target: { value: "60" } });
    again();
    expect(seen.at(-1)!.terms.limitSecs).toBe(3_600);
  });

  it("routes: shares, addresses only when a share is set, the split bar, and a sum past 100% said in red", () => {
    const seen: Draft[] = [];
    const { rerender } = render(<Harness seen={seen} />);
    const again = () => rerender(<Harness seen={seen} />);
    expect(screen.queryByLabelText("Rewards address")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Split of every fee")).toHaveTextContent("protocol 20%you 80%");
    fireEvent.change(screen.getByLabelText("Burn share"), { target: { value: "25" } });
    again();
    fireEvent.change(screen.getByLabelText("Rewards share"), { target: { value: "25" } });
    again();
    fireEvent.change(screen.getByLabelText("Rewards address"), { target: { value: REWARDS } });
    again();
    fireEvent.change(screen.getByLabelText("Wallet share"), { target: { value: "10" } });
    again();
    fireEvent.change(screen.getByLabelText("Wallet address"), { target: { value: OTHER } });
    again();
    expect(seen.at(-1)!).toMatchObject({ burnPct: 25, rewardsPct: 25, walletPct: 10, rewardsText: REWARDS, walletText: OTHER });
    expect(screen.getByLabelText("Split of every fee")).toHaveTextContent("protocol 20%burn 20%rewards 20%wallet 8%you 32%");
    expect(screen.getByText(/you keep 32% of every fee/)).toBeInTheDocument();
    // the summary line says the whole build, so it can be read with the builder folded
    expect(screen.getByLabelText("Fee builder summary")).toHaveTextContent(/burn 20% · rewards 20% · wallet 8% · you 32%$/);
    fireEvent.change(screen.getByLabelText("Wallet share"), { target: { value: "75" } });
    again();
    expect(screen.getByLabelText("Fee builder summary")).toHaveTextContent(/over 100%$/);
    expect(screen.getByText("the shares add up to more than 100% of your side")).toBeInTheDocument();
    expect(screen.getByText(/you keep 0% of every fee/)).toBeInTheDocument();
  });
});

describe("a v4 coin's page", () => {
  const record = { factory: V4, creator: toChecksumAddress(ME), creatorRecipient: toChecksumAddress(ME) };

  function wallet(account = ME) {
    const sent: Record<string, string>[] = [];
    const provider: Eip1193Provider = {
      request(args: Eip1193Request) {
        if (args.method === "eth_accounts") return Promise.resolve([account]);
        if (args.method === "eth_chainId") return Promise.resolve(BASE.idHex);
        if (args.method === "eth_sendTransaction") {
          sent.push(args.params?.[0] as Record<string, string>);
          return Promise.resolve(`0x${"ef".repeat(32)}`);
        }
        return Promise.reject(new Error(`unstubbed ${args.method}`));
      },
    };
    vi.stubGlobal("ethereum", provider);
    return sent;
  }
  const quoter = () => encodeAbiParameters(parseAbiParameters("uint256, uint256"), [10_000n, 1n]);

  it("shows the routes, what waits to burn, and lets the treasury burn it at 1% under the quote", async () => {
    pin();
    const sent = wallet(CONTRACTS.treasury!);
    net({
      rpc: (m, p) =>
        simulated()(m, p) ??
        (m === "eth_getTransactionReceipt" ? { status: "0x1", blockNumber: "0x5", logs: [] } : ethCalls({ [V4]: factory(), [HOOK]: hook(), [UNISWAP_V4.quoter]: quoter })(m, p)),
    });
    render(
      <WalletProvider>
        <CoinRoutes token={TOKEN} symbol="NCAT" record={record} />
      </WalletProvider>,
    );
    expect(screen.getByText("Reading NCAT's fee builder…")).toBeInTheDocument();
    const box = await screen.findByRole("group", { name: "Fee builder" });
    expect(box).toHaveTextContent("protocol 20%burn 24%rewards 24% to");
    expect(box).toHaveTextContent("creator 32% to");
    expect(box).toHaveTextContent("waiting to burn: 0.000000000000012345 ETH".replace("0.000000000000012345", "<0.00000001"));
    await userEvent.click(await screen.findByRole("button", { name: "Buy back & burn" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(decodeFunctionData({ abi: LAUNCHPAD_V4_ABI, data: sent[0]!.data as `0x${string}` }).args).toEqual([TOKEN, 12_345n, 9_900n]);
  });

  it("offers no burn to the coin's own creator: only the treasury names the price (review V2)", async () => {
    pin();
    wallet(ME);
    net({ rpc: ethCalls({ [V4]: factory(), [HOOK]: hook(), [UNISWAP_V4.quoter]: quoter }) });
    render(
      <WalletProvider>
        <CoinRoutes token={TOKEN} symbol="NCAT" record={record} />
      </WalletProvider>,
    );
    const box = await screen.findByRole("group", { name: "Fee builder" });
    expect(box).toHaveTextContent("waiting to burn");
    expect(box).toHaveTextContent("only Quadra's treasury may press the buyback".replace("Quadra", BRAND_NAME));
    expect(screen.queryByRole("button", { name: "Buy back & burn" })).not.toBeInTheDocument();
  });

  it("offers no burn to anyone else or with nothing waiting; a stock pair is named; an unread factory is not checked", async () => {
    pin();
    wallet(OTHER);
    const NVDA = "0x2222222222222222222222222222222222222222";
    const STOCK_KEY = { ...KEY, currency0: NVDA };
    const erc20 = contractAt(
      [
        { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
        { type: "function", name: "name", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
        { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
        { type: "function", name: "totalSupply", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
      ],
      { symbol: "NVDAc", name: "NVIDIA", decimals: 8, totalSupply: 1n },
    );
    const f = factory({ routesOf: { ...ROUTES, burnBps: 0 }, burnable: 0n });
    net({
      get: () => DOWN,
      rpc: ethCalls({
        [V4]: (d) =>
          decodeFunctionData({ abi: LAUNCHPAD_V4_ABI, data: d }).functionName === "launches"
            ? encodeFunctionResult({ abi: LAUNCHPAD_V4_ABI, functionName: "launches", result: { ...RECORD, key: STOCK_KEY } as never })
            : f(d),
        [HOOK]: hook(),
        [NVDA]: erc20,
      }),
    });
    const { unmount } = render(
      <WalletProvider>
        <CoinRoutes token={TOKEN} symbol="NCAT" record={record} />
      </WalletProvider>,
    );
    const box = await screen.findByRole("group", { name: "Fee builder" });
    expect(box).toHaveTextContent("the NVDAc side waits here");
    expect(box).not.toHaveTextContent("waiting to burn");
    expect(screen.queryByRole("button", { name: "Buy back & burn" })).not.toBeInTheDocument();
    unmount();
    net({ rpc: () => DOWN });
    render(
      <WalletProvider>
        <CoinRoutes token={TOKEN} symbol="NCAT" record={record} />
      </WalletProvider>,
    );
    expect(await screen.findByText(/The fee builder was not checked —/)).toBeInTheDocument();
  });

  it("reads a coin no factory records as paired with ETH, the routes still read from the factory", async () => {
    pin();
    wallet(OTHER);
    const f = factory();
    net({
      rpc: ethCalls({
        [V4]: (d) =>
          decodeFunctionData({ abi: LAUNCHPAD_V4_ABI, data: d }).functionName === "launches"
            ? encodeFunctionResult({ abi: LAUNCHPAD_V4_ABI, functionName: "launches", result: { creator: ETH_Q, creatorRecipient: ETH_Q, key: KEY } as never })
            : f(d),
      }),
    });
    render(
      <WalletProvider>
        <CoinRoutes token={TOKEN} symbol="NCAT" record={record} />
      </WalletProvider>,
    );
    expect(await screen.findByRole("group", { name: "Fee builder" })).toHaveTextContent("the ETH side waits here");
  });

  it("refuses to burn a coin that is no longer on the launchpad, and nothing is sent", async () => {
    pin();
    const sent = wallet(CONTRACTS.treasury!);
    let gone = false;
    const f = factory();
    net({
      rpc: (m, p) =>
        simulated()(m, p) ??
        ethCalls({
          [V4]: (d) =>
            gone && decodeFunctionData({ abi: LAUNCHPAD_V4_ABI, data: d }).functionName === "launches"
              ? encodeFunctionResult({ abi: LAUNCHPAD_V4_ABI, functionName: "launches", result: { creator: ETH_Q, creatorRecipient: ETH_Q, key: KEY } as never })
              : f(d),
          [HOOK]: hook(),
        })(m, p),
    });
    render(
      <WalletProvider>
        <CoinRoutes token={TOKEN} symbol="NCAT" record={record} />
      </WalletProvider>,
    );
    const button = await screen.findByRole("button", { name: "Buy back & burn" });
    gone = true;
    await userEvent.click(button);
    expect(await screen.findByText(/has no pool on this app's launchpad. Nothing was sent./)).toBeInTheDocument();
    expect(sent).toHaveLength(0);
  });
});

describe("the Launch window on v4", () => {
  const LAUNCHED_LOG = {
    address: V4,
    topics: encodeEventTopics({ abi: LAUNCHPAD_V4_ABI, eventName: "Launched", args: { token: TOKEN, creator: ME as `0x${string}`, poolId: `0x${"22".repeat(32)}` } }) as string[],
    data: encodeAbiParameters(parseAbiParameters("uint256, uint256"), [0n, 0n]),
  };
  beforeEach(() => forgetCatalog());

  it("shows the fee builder, refuses a draft the contract would, and sends v4's launch with the terms and routes", async () => {
    pin();
    const sent: Record<string, string>[] = [];
    vi.stubGlobal("ethereum", {
      request(args: Eip1193Request) {
        if (args.method === "eth_accounts") return Promise.resolve([ME]);
        if (args.method === "eth_chainId") return Promise.resolve(BASE.idHex);
        if (args.method === "eth_sendTransaction") {
          sent.push(args.params?.[0] as Record<string, string>);
          return Promise.resolve(`0x${"ef".repeat(32)}`);
        }
        return Promise.reject(new Error(`unstubbed ${args.method}`));
      },
    } satisfies Eip1193Provider);
    const calls = ethCalls({ [V4]: factory(), [HOOK]: hook(), [UNISWAP_V4_POOL_MANAGER]: () => `0x${"00".repeat(32)}` });
    net({
      get: (u) => (u === `${STOCKS_PATH}/base` ? DOWN : u.startsWith(`${BLOCKSCOUT}/addresses/`) ? { items: [], next_page_params: null } : undefined),
      rpc: (m, p) =>
        simulated()(m, p) ??
        (m === "eth_getBalance" ? `0x${(10n ** 18n).toString(16)}` : m === "eth_getTransactionReceipt" ? { status: "0x1", blockNumber: "0x5", logs: [LAUNCHED_LOG] } : calls(m, p)),
    });
    render(
      <MemoryRouter>
        <WalletProvider>
          <BaseLaunch />
        </WalletProvider>
      </MemoryRouter>,
    );
    await act(async () => {});
    expect(screen.queryByRole("group", { name: "Fee" })).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Fee builder" })).toBeInTheDocument();
    expect(screen.getByText(/The fee builder above sets the fee and where it goes./)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Name"), "Night Cat");
    await userEvent.type(screen.getByLabelText("Symbol"), "NCAT");
    await userEvent.click(screen.getByRole("button", { name: "mixed" }));
    expect(document.querySelector(".mf__cta")).toHaveTextContent("Fee builder: name the rewards address");
    await userEvent.type(screen.getByLabelText("Rewards address"), REWARDS);
    expect(screen.getByText("3%, frozen")).toBeInTheDocument();
    await userEvent.click(document.querySelector<HTMLButtonElement>(".mf__cta")!);
    const review = await screen.findByLabelText(/ready to launch on Base/);
    expect(review).toHaveTextContent("Uniswap v4, NCAT/ETH, 3% fee on every trade — your choice");
    expect(review).toHaveTextContent(`fee 3% on every swap, for good; opening fee 50%, falling to 3% over 30 s;`);
    expect(review).toHaveTextContent(`rewards 24% to ${REWARDS}; creator 32% of every fee`);
    expect(review).toHaveTextContent("frozen at launch as above");
    expect(review).toHaveTextContent("Your terms were checked the contract's way");
    await userEvent.click(screen.getByRole("button", { name: "Launch in wallet" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    const [p] = decodeFunctionData({ abi: LAUNCHPAD_V4_ABI, data: sent[0]!.data as `0x${string}` }).args as unknown as [{ terms: Terms; routes: unknown }];
    expect(p.terms).toEqual(MIXED_TERMS);
    expect(p.routes).toEqual({ burnBps: 3_000, rewardsBps: 3_000, walletBps: 0, rewards: REWARDS, wallet: ETH_Q });
  });
});

describe("the index reads v4's fee builder and its burns", async () => {
  const { applyBuilds, emptyState, snapshot } = await import("@/server/indexer");
  const { encodeState, decodeState } = await import("@/server/indexStore");
  const { BURNT_TOPIC, LAUNCH_TERMS_TOPIC } = await import("@/skills/launchpad");
  const { encodeAbiParameters, parseAbiParameters, toEventSelector, getAbiItem } = await import("viem");
  const TOKEN = "0xb200000000000000000000e326469391488619d9";
  const topicOf = (a: string) => `0x${"0".repeat(24)}${a.slice(2).toLowerCase()}`;
  const terms = (rewards: string, wallet: string) =>
    encodeAbiParameters(parseAbiParameters("(uint24,uint24,uint16,bool,uint16,uint32), (uint16,uint16,uint16,address,address)"), [
      [30000, 500000, 30, true, 100, 300],
      [3000, 3000, 0, rewards as `0x${string}`, wallet as `0x${string}`],
    ]);
  const burnt = (q: bigint, t: bigint) => encodeAbiParameters(parseAbiParameters("uint256, uint256"), [q, t]);

  it("its topics are the events in the ABI held to the Solidity", () => {
    expect(LAUNCH_TERMS_TOPIC).toBe(toEventSelector(getAbiItem({ abi: LAUNCHPAD_V4_ABI, name: "LaunchTerms" }) as never));
    expect(BURNT_TOPIC).toBe(toEventSelector(getAbiItem({ abi: LAUNCHPAD_V4_ABI, name: "Burnt" }) as never));
  });

  it("keeps the first LaunchTerms, sums each Burnt once, skips what is not its own, and survives the store", () => {
    const state = emptyState();
    const REW = "0x515700000000000000000000000000000000515b";
    const logs = [
      { topics: [LAUNCH_TERMS_TOPIC, topicOf(TOKEN)], data: terms(REW, "0x0000000000000000000000000000000000000000") },
      { topics: [LAUNCH_TERMS_TOPIC, topicOf(TOKEN)], data: terms(REW, REW) },
      { topics: [BURNT_TOPIC, topicOf(TOKEN)], data: burnt(755999n, 10n ** 23n), transactionHash: "0xa", logIndex: "0x1" },
      { topics: [BURNT_TOPIC, topicOf(TOKEN)], data: burnt(755999n, 10n ** 23n), transactionHash: "0xa", logIndex: "0x1" },
      { topics: [BURNT_TOPIC, topicOf(TOKEN)], data: burnt(1n, 2n), transactionHash: "0xb", logIndex: "0x0" },
      { topics: [BURNT_TOPIC], data: "0x" },
      { topics: [LAUNCH_TERMS_TOPIC, topicOf(TOKEN)] },
      { topics: [LAUNCH_TERMS_TOPIC, topicOf(REW)], data: terms("0x0000000000000000000000000000000000000000", REW) },
      "junk",
    ];
    expect(applyBuilds(state, logs)).toBe(4);
    expect(state.builds.get(REW)).toMatchObject({ rewards: null, wallet: toChecksumAddress(REW) });
    const b = state.builds.get(TOKEN)!;
    expect(b).toMatchObject({ tieredSells: true, limitBps: 100, limitSecs: 300, burnBps: 3000, rewardsBps: 3000, walletBps: 0, wallet: null });
    expect(b.rewards?.toLowerCase()).toBe(REW);
    expect(state.burns.get(TOKEN)).toMatchObject({ quoteIn: "756000", tokens: (10n ** 23n + 2n).toString(), count: 2 });
    const back = decodeState(encodeState(state))!;
    expect(back.builds.get(TOKEN)).toEqual(b);
    expect(back.burns.get(TOKEN)).toEqual(state.burns.get(TOKEN));
    const coin = { token: TOKEN, factory: "0x4444444444444444444444444444444444444444", creator: REW, poolId: "0x01", block: 1, at: 1, tx: "0xc", devBuyIn: 0n, devBuyTokens: 0n, detail: null };
    state.coins.set("0x01", coin);
    state.coins.set("0x02", { ...coin, token: "0x4444444444444444444444444444444444444444", poolId: "0x02" });
    const rows = snapshot(state, 10).coins;
    const mine = rows.find((r) => r.token === TOKEN)!;
    expect(mine.build).toEqual(b);
    expect(mine.burnt).toEqual({ quoteIn: "756000", tokens: (10n ** 23n + 2n).toString(), count: 2 });
    const other = rows.find((r) => r.token === "0x4444444444444444444444444444444444444444")!;
    expect([other.build, other.burnt]).toEqual([null, null]);
  });
});

describe("a v4 coin's routes in the Coins list", async () => {
  const { routePills, fromIndexedCoin } = await import("@/features/panels/CoinsPanel");
  it("names burn and rewards as shares of the whole fee, and nothing for a coin without routes", () => {
    const base = { factory: "0x4444444444444444444444444444444444444444", token: "0xb200000000000000000000e326469391488619d9", creator: "0x4444444444444444444444444444444444444444", block: 1, at: new Date(0), tx: "0x" };
    expect(routePills({ ...base, routes: { burnBps: 3000, rewardsBps: 3000, walletBps: 1000 } })).toEqual(["burn 24%", "rewards 24%"]);
    expect(routePills({ ...base, routes: { burnBps: 5000, rewardsBps: 0, walletBps: 0 } })).toEqual(["burn 40%"]);
    expect(routePills({ ...base, routes: { burnBps: 0, rewardsBps: 2500, walletBps: 0 } })).toEqual(["rewards 20%"]);
    expect(routePills(base)).toEqual([]);
  });
  it("carries the index's routes into the list, and leaves them out when the index has none", async () => {
    const { parseIndex } = await import("@/adapters/http/indexer");
    const row = {
      token: "0xB200000000000000000000660433Ed1bB04B0dF9", factory: "0x4444444444444444444444444444444444444444", creator: "0xD5C1dFc036F9911348EA8065F73c8123f4013FAB",
      poolId: "0x01", launchBlock: 1, launchedAt: 1, launchTx: "0x", name: null, symbol: null, quote: null, quoteSymbol: null, quoteDecimals: null,
      feeBps: 300, opening: null, referrer: null, price: null, mcapInQuote: null, trades: 0, buys: null, sells: null, volume: null,
      trades24h: 0, buys24h: null, sells24h: null, volume24h: null, change24h: null, lastTradeAt: null,
    } as const;
    expect(fromIndexedCoin({ ...row, routes: { burnBps: 3000, rewardsBps: 0, walletBps: 0 } } as never).routes).toEqual({ burnBps: 3000, rewardsBps: 0, walletBps: 0 });
    expect("routes" in fromIndexedCoin({ ...row, routes: null } as never)).toBe(false);
    const parsed = parseIndex({
      coins: [
        { ...row, build: { burnBps: 3000, rewardsBps: 3000, walletBps: 0, tieredSells: true } },
        { ...row, build: { burnBps: "x" } },
        { ...row, build: null },
      ],
    }).coins;
    expect(parsed.map((c) => c.routes)).toEqual([{ burnBps: 3000, rewardsBps: 3000, walletBps: 0 }, null, null]);
  });
});

describe("Token Verdict reads a v4 coin's fee builder", async () => {
  const { BRAND } = await import("@/brand");
  const { builderRows, launchpadRows } = await import("@/skills/verdict");
  const b = { tieredSells: true, limitBps: 100, limitSecs: 300, openedAt: 1_000, routes: { burnBps: 3000, rewardsBps: 3000, walletBps: 1000 } };
  it("says what a large sell pays, whether the limit is on, and where the fees go", () => {
    const on = builderRows(30_000, b, 1_100);
    expect(on.map((r) => r.label)).toEqual(["Large sells", "Buy limit", "Where its fees go"]);
    expect(on[0]!.value).toContain("6%");
    expect(on[0]!.value).toContain("9%");
    expect(on[1]).toMatchObject({ tone: "warn" });
    expect(on[1]!.value).toContain("for 4 more minutes — per transaction, not per wallet");
    expect(on[2]!.value).toBe(
      `20% protocol, 24% burn (coin side at once; the rest bought back by ${BRAND.name}'s treasury), 24% rewards, 8% a wallet, 24% creator — fixed at launch, nobody can change them`,
    );
    const over = builderRows(30_000, b, 1_300);
    expect(over[1]!.value).toBe("was 1% of supply per transaction for the first 5 minutes; over");
    expect(over[1]!.tone).toBeUndefined();
    const plain = builderRows(10_000, { ...b, tieredSells: false, limitBps: 0, routes: { burnBps: 0, rewardsBps: 0, walletBps: 0 } }, 1_100);
    expect(plain.map((r) => [r.label, r.value])).toEqual([["Where its fees go", "20% protocol, 80% creator — fixed at launch, nobody can change them"]]);
  });
  it("names version 4 and its frozen fee", () => {
    pin();
    const rows = launchpadRows({ factory: V4, creator: ME } as never, { fee: 30_000, opening: null, builder: b }, null, 1_100);
    expect(rows[0]!.value).toMatch(/^version 4 — /);
    expect(rows[1]!.value).toBe("3% of every trade (chosen at launch and frozen, 0.5% to 5%)");
    expect(rows.map((r) => r.label)).toContain("Where its fees go");
  });
});
