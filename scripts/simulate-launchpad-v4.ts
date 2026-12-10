/**
 * Launchpad v4 (the fee builder) against REAL Base mainnet state, without deploying or sending anything.
 * The launches are built by the app's own `launchTxV4` (src/adapters/http/launchpad.ts) from the app's
 * own presets (src/lib/feeBuilder.ts); swaps by its own `buildSwap` through the real Universal Router
 * and Permit2; quotes by Uniswap's real Quoter, in the same block as the swap they price.
 *
 * One `eth_simulateV1` call over three simulated blocks pinned on one real block:
 *
 *   T       deploy v4 (+ its hook at the salt mined here) → launch a "mixed" coin (3%, opening 50% over
 *           30 s, tiered sells, 1% buy limit for 300 s; burn 30% / rewards 30% / creator 40% of the
 *           creator side) with a 0.5 ETH first buy — over the limit, allowed because the factory makes it
 *           — and a "creator" coin (v3's terms)
 *   T+1     a sniper's 0.5 ETH buy of the mixed coin: REFUSED (OverLaunchLimit); a 0.01 ETH buy: fills,
 *           at the opening fee
 *   T+400   the limit has lifted: a buyer buys 1 ETH; collect (every route's ETH traced to the wei);
 *           the buyer sells 2% of supply (tier 3x) and 0.1% (no tier), each quoted first; collect (the
 *           coin side: burnt at once, the rest along the routes); the TREASURY (the protocol recipient, the only caller allowed) burns what waits in
 *           `burnable` at the Quoter's figure as `minOut`
 *
 * Hand-run; never broadcasts, holds no key:
 *
 *   PATH="$HOME/.foundry/bin:$PATH" npx vite-node scripts/simulate-launchpad-v4.ts
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  concatHex,
  decodeFunctionResult,
  encodeAbiParameters,
  encodeFunctionData,
  getContractAddress,
  keccak256,
  parseAbi,
  parseAbiParameters,
  toHex,
  type Hex,
} from "viem";
import { CONTRACTS, UNISWAP_V4_POOL_MANAGER } from "../src/config/chain";
import { DYNAMIC_FEE_FLAG, LAUNCH_HOOK_V4_ABI, LAUNCHPAD_V4_ABI } from "../src/config/launchpad";
import { UNISWAP_V4 } from "../src/config/uniswap";
import { launchTxV4, type Pair } from "../src/adapters/http/launchpad";
import { presetOf } from "../src/lib/feeBuilder";
import { buildSwap, NATIVE, permit2ApproveData, quoteCall, quoteFrom, zeroForOneFor, type LaunchPool } from "../src/lib/v4swap";
import { approveData } from "../src/lib/erc20";
import { poolIdOf } from "../src/skills/launchpad";
import { archiveRpc } from "../src/server/indexer";

const rpc = archiveRpc;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SIM = "0x5157000000000000000000000000000000005157";
const SNIPER = "0x5157000000000000000000000000000000005158";
const BUYER = "0x5157000000000000000000000000000000005159";
const REWARDS = "0x515700000000000000000000000000000000515b";
const B20_FACTORY = "0xB20f000000000000000000000000000000000000";
const ETH = "0x0000000000000000000000000000000000000000";
const DEAD = "0x000000000000000000000000000000000000dead";
const ETH_START = 191_200;
const SUPPLY = 10n ** 27n;
// beforeInitialize | beforeAddLiquidity | beforeSwap | afterSwap
const FLAGS = (1n << 13n) | (1n << 11n) | (1n << 7n) | (1n << 6n);

execFileSync("base-forge", ["build"], { cwd: resolve(ROOT, "contracts"), stdio: "ignore" });
const bytecode = (name: string) => JSON.parse(readFileSync(resolve(ROOT, `contracts/out/${name}.sol/${name}.json`), "utf8")).bytecode.object as Hex;

const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const TRANSFER = keccak256(toHex("Transfer(address,address,uint256)"));
const NATIVE_LOGS = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";

const pinned = (await rpc("eth_getBlockByNumber", ["latest", false])) as { number: string; timestamp: string };
const AT = pinned.number;
const nonce = BigInt((await rpc("eth_getTransactionCount", [SIM, AT])) as string);
const factory = getContractAddress({ from: SIM, nonce });

const hookInit = keccak256(concatHex([bytecode("LaunchHookV4"), encodeAbiParameters(parseAbiParameters("address, uint256"), [UNISWAP_V4_POOL_MANAGER, SUPPLY])]));
let hookSalt: Hex = "0x";
let hook: Hex = "0x";
for (let i = 0n; ; i++) {
  const salt = toHex(i, { size: 32 });
  const at = getContractAddress({ opcode: "CREATE2", from: factory, salt, bytecodeHash: hookInit });
  if ((BigInt(at) & ((1n << 14n) - 1n)) === FLAGS) {
    [hookSalt, hook] = [salt, at];
    break;
  }
}
const deploy = concatHex([
  bytecode("LaunchFactoryV4"),
  encodeAbiParameters(parseAbiParameters("address, address, address, int24, bytes32"), [UNISWAP_V4_POOL_MANAGER, CONTRACTS.treasury as Hex, SIM, ETH_START, hookSalt]),
]);

const predict = async (salt: Hex) => {
  const data = encodeFunctionData({
    abi: parseAbi(["function getB20Address(uint8, address, bytes32) view returns (address)"]),
    args: [0, factory, keccak256(encodeAbiParameters(parseAbiParameters("address, bytes32"), [SIM, salt]))],
  });
  return `0x${((await rpc("eth_call", [{ to: B20_FACTORY, data }, AT])) as string).slice(-40)}` as Hex;
};
const [mixedSalt, plainSalt] = [toHex(1, { size: 32 }), toHex(2, { size: 32 })];
const [mixed, plain] = [await predict(mixedSalt), await predict(plainSalt)];

const call = (from: string, to: string | undefined, data: Hex, value = 0n) => ({ from, ...(to ? { to } : {}), data, value: `0x${value.toString(16)}`, gas: "0x1c9c380" });
const ETH_PAIR: Pair = { address: ETH, symbol: "ETH", name: "Ether", decimals: 18, startTick: ETH_START };
const meta = { name: "Sim Cat", symbol: "SCAT", description: "simulated", image: "", website: "" };

const MIXED = presetOf("mixed");
const mixedRoutes = { ...MIXED.routes, rewards: REWARDS };
const FIRST_BUY = 5n * 10n ** 17n;
const launch = (salt: Hex, which: "mixed" | "creator") => {
  const p = presetOf(which);
  const tx = launchTxV4(factory, meta, salt, ETH_PAIR, which === "mixed" ? FIRST_BUY : 10n ** 16n, p.terms, which === "mixed" ? mixedRoutes : p.routes);
  return call(SIM, tx.to, tx.data as Hex, tx.value);
};
const f = (fn: "collect" | "burnable", token: Hex) => call(SIM, factory, encodeFunctionData({ abi: LAUNCHPAD_V4_ABI, functionName: fn, args: [token] }));
const poolOf = (token: Hex): LaunchPool => ({ factory, key: { currency0: NATIVE, currency1: token, fee: DYNAMIC_FEE_FLAG, tickSpacing: 200, hooks: hook }, token, quote: NATIVE, tokenIs0: false });
const deadline = Number(BigInt(pinned.timestamp) + 3600n);
const quote = (from: string, token: Hex, side: "buy" | "sell", amountIn: bigint) => {
  const q = quoteCall(poolOf(token).key, zeroForOneFor(poolOf(token), side), amountIn);
  return call(from, q.to, q.data);
};
const swap = (from: string, token: Hex, side: "buy" | "sell", amountIn: bigint) => {
  const tx = buildSwap({ key: poolOf(token).key, zeroForOne: zeroForOneFor(poolOf(token), side), amountIn, minOut: 1n, deadline });
  return call(from, tx.to, tx.data, tx.value);
};
const balance = (token: Hex, who: string) => call(SIM, token, encodeFunctionData({ abi: ERC20, functionName: "balanceOf", args: [who as Hex] }));
const hookRead = (fn: "currentFee", token: Hex) => call(SIM, hook, encodeFunctionData({ abi: LAUNCH_HOOK_V4_ABI, functionName: fn, args: [poolIdOf(poolOf(token).key)] }));
const feeFor = (token: Hex, amount: bigint) =>
  call(SIM, hook, encodeFunctionData({ abi: LAUNCH_HOOK_V4_ABI, functionName: "feeFor", args: [poolIdOf(poolOf(token).key), false, -amount] }));

const BIG_SELL = SUPPLY / 50n; // 2%: tier 3x
const SMALL_SELL = SUPPLY / 1000n; // 0.1%: no tier
// the burn's size is read in the run (burnable after the coin-side collect); the step uses a placeholder
// the second pass fills in
const T = BigInt(pinned.timestamp) + 2n;
const rich = { balance: `0x${(10n ** 20n).toString(16)}` };
type Step = readonly [name: string, call: ReturnType<typeof call>];
const run = async (burnIn: bigint, burnMin: bigint) => {
  const blocks: { blockOverrides: { time: string }; stateOverrides?: Record<string, unknown>; steps: Step[] }[] = [
    {
      blockOverrides: { time: toHex(T) },
      stateOverrides: { [SIM]: rich, [SNIPER]: rich, [BUYER]: rich },
      steps: [
        ["deploy v4 (+ its hook)", call(SIM, undefined, deploy)],
        ["APP launchTxV4: mixed preset, 0.5 ETH first buy", launch(mixedSalt, "mixed")],
        ["APP launchTxV4: creator preset, 0.01 ETH", launch(plainSalt, "creator")],
        ["mixed coin held by the creator", balance(mixed, SIM)],
      ],
    },
    {
      blockOverrides: { time: toHex(T + 1n) },
      steps: [
        ["T+1s: hook.currentFee (mixed)", hookRead("currentFee", mixed)],
        ["T+1s: sniper buys 0.5 ETH (over the limit)", swap(SNIPER, mixed, "buy", 5n * 10n ** 17n)],
        ["T+1s: Quoter, sniper 0.01 ETH", quote(SNIPER, mixed, "buy", 10n ** 16n)],
        ["T+1s: sniper buys 0.01 ETH", swap(SNIPER, mixed, "buy", 10n ** 16n)],
        ["T+1s: mixed coin held by the sniper", balance(mixed, SNIPER)],
      ],
    },
    {
      blockOverrides: { time: toHex(T + 400n) },
      steps: [
        ["T+400s: hook.currentFee (mixed)", hookRead("currentFee", mixed)],
        ["T+400s: Quoter, buyer 1 ETH", quote(BUYER, mixed, "buy", 10n ** 18n)],
        ["T+400s: buyer buys 1 ETH (limit lifted)", swap(BUYER, mixed, "buy", 10n ** 18n)],
        ["T+400s: mixed coin held by the buyer", balance(mixed, BUYER)],
        ["collect mixed (ETH side, routes)", f("collect", mixed)],
        ["hook.feeFor sell 2% of supply", feeFor(mixed, BIG_SELL)],
        ["hook.feeFor sell 0.1% of supply", feeFor(mixed, SMALL_SELL)],
        ["APP approveData: coin → Permit2", call(BUYER, mixed, approveData(UNISWAP_V4.permit2, BIG_SELL + SMALL_SELL))],
        ["APP permit2ApproveData: router", call(BUYER, UNISWAP_V4.permit2, permit2ApproveData(mixed, UNISWAP_V4.universalRouter, BIG_SELL + SMALL_SELL, deadline))],
        ["Quoter, sell 2% (tier 3x)", quote(BUYER, mixed, "sell", BIG_SELL)],
        ["buyer sells 2%", swap(BUYER, mixed, "sell", BIG_SELL)],
        ["Quoter, sell 0.1% (no tier)", quote(BUYER, mixed, "sell", SMALL_SELL)],
        ["buyer sells 0.1%", swap(BUYER, mixed, "sell", SMALL_SELL)],
        ["dead held before the coin-side collect", balance(mixed, DEAD)],
        ["collect mixed (coin side: burnt at once)", f("collect", mixed)],
        ["dead held after", balance(mixed, DEAD)],
        ["factory.burnable(mixed)", f("burnable", mixed)],
        ["Quoter, burn: buy with burnable", quote(factory, mixed, "buy", burnIn || 1n)],
        ["treasury burn(burnable, Quoter's figure)", call(CONTRACTS.treasury as string, factory, encodeFunctionData({ abi: LAUNCHPAD_V4_ABI, functionName: "burn", args: [mixed, burnIn || 1n, burnMin] }))],
        ["dead held after the burn", balance(mixed, DEAD)],
      ],
    },
  ];
  const result = (await rpc("eth_simulateV1", [
    { blockStateCalls: blocks.map(({ steps, ...b }) => ({ ...b, calls: steps.map(([, c]) => c) })), traceTransfers: true, validation: false },
    AT,
  ])) as { timestamp: string; calls: { status: string; gasUsed: string; returnData: string; logs: { address: string; topics: string[]; data: string }[]; error?: { message: string; data?: string } }[] }[];
  return { blocks, result };
};

// pass one reads what waits in `burnable` and the Quoter's figure for it; pass two burns exactly that
const first = await run(0n, 0n);
const flat = first.result.flatMap((b, i) => b.calls.map((c, j) => [first.blocks[i]!.steps[j]![0], c] as const));
const read = (name: string) => flat.find(([n]) => n === name)![1];
const burnIn = BigInt(read("factory.burnable(mixed)").returnData);
const { blocks, result } = await run(burnIn, 0n);
const burnQuote = quoteFrom(result[2]!.calls[blocks[2]!.steps.findIndex(([n]) => n.startsWith("Quoter, burn"))]!.returnData as Hex).amountOut;
const final = await run(burnIn, burnQuote);

const ethTo = (logs: { address: string; topics: string[]; data: string }[], from: string, to: string) =>
  logs
    .filter((l) => l.address.toLowerCase() === NATIVE_LOGS && l.topics[0] === TRANSFER && `0x${l.topics[1]!.slice(-40)}` === from.toLowerCase() && `0x${l.topics[2]!.slice(-40)}` === to.toLowerCase())
    .reduce((sum, l) => sum + BigInt(l.data), 0n);
const pct = (a: bigint, b: bigint) => (b === 0n ? "-" : `${((Number(a) / Number(b)) * 100).toFixed(3)}%`);

console.log(`pinned on Base block ${Number(AT)} (time ${Number(pinned.timestamp)})`);
let lastQuote = 0n;
let collected = 0;
final.result.forEach((block, b) => {
  console.log(`— block at T+${BigInt(block.timestamp) - T}s`);
  block.calls.forEach((c, i) => {
    const name = final.blocks[b]!.steps[i]![0];
    const ok = c.status === "0x1";
    let value = "";
    if (ok && name.startsWith("collect")) {
      const [a0, a1] = decodeFunctionResult({ abi: LAUNCHPAD_V4_ABI, functionName: "collect", data: c.returnData as Hex });
      collected++;
      if (collected === 1) {
        const side = (a0 * 8000n) / 10000n;
        const [creator, rewards, protocol] = [ethTo(c.logs, factory, SIM), ethTo(c.logs, factory, REWARDS), ethTo(c.logs, factory, CONTRACTS.treasury as string)];
        const burnt = (side * 3000n) / 10000n;
        const exact = protocol === a0 - side && rewards === (side * 3000n) / 10000n && creator === side - burnt - rewards;
        value = `${a0} wei ETH → protocol ${protocol} (${pct(protocol, a0)}), rewards ${rewards} (${pct(rewards, a0)}), creator ${creator} (${pct(creator, a0)}), to burnable ${burnt} (${pct(burnt, a0)}) · ${exact ? "EXACTLY 20 / 24 / 32 / 24" : "NOT the expected split"}`;
      } else value = `${a1} coin-wei / ${a0} wei ETH`;
    } else if (ok && (name.includes("currentFee") || name.includes("feeFor"))) {
      value = `${Number(BigInt(c.returnData))} (${(Number(BigInt(c.returnData)) / 1e4).toFixed(2)}%)`;
    } else if (ok && name.startsWith("Quoter")) {
      lastQuote = quoteFrom(c.returnData as Hex).amountOut;
      value = `quote ${lastQuote}`;
    } else if (ok && name.startsWith("buyer sells")) {
      const got = c.logs.filter((l) => l.address.toLowerCase() === NATIVE_LOGS && `0x${l.topics[2]!.slice(-40)}` === BUYER.toLowerCase()).reduce((s, l) => s + BigInt(l.data), 0n);
      value = `delivered ${got} wei; quote ${lastQuote}; ${got === lastQuote ? "EXACTLY the quote" : `differs by ${got - lastQuote}`}`;
    } else if (ok && name.startsWith("treasury burn")) {
      const tokens = BigInt(c.returnData);
      value = `${tokens} coin-wei burnt for ${burnIn} wei; quote ${burnQuote}; ${tokens === burnQuote ? "EXACTLY the quote" : `differs by ${tokens - burnQuote}`}`;
    } else if (ok && (name.includes("held") || name.includes("burnable"))) {
      value = `${BigInt(c.returnData)}`;
    } else if (!ok && name.includes("over the limit")) {
      value = "";
    } else if (ok && name.includes("launch")) value = `0x${c.returnData.slice(-40)}`;
    console.log(`${ok ? "✓" : "✗"} ${name.padEnd(48)} gas ${String(Number(BigInt(c.gasUsed))).padStart(9)}  ${ok ? value : `${c.error?.message ?? ""}${c.error?.data?.includes("6ca065a6") ? " (the hook: OverLaunchLimit)" : ` ${c.error?.data?.slice(0, 10) ?? ""}`}`}`);
  });
});
console.log(`factory ${factory} · hook ${hook} (salt ${BigInt(hookSalt)}) · mixed ${mixed} · creator ${plain}`);
