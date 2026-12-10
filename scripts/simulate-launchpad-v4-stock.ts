/**
 * Launchpad v4 with a STOCK pair (Coinbase's real NVDAc, the real B20 precompile and its transfer policy)
 * against Base mainnet state, without deploying or sending anything. Companion to
 * scripts/simulate-launchpad-v4.ts (ETH pair). The app's own `launchTxV4`, presets, `buildSwap`, Permit2
 * calldata and Quoter calls; NVDAc for the simulated wallets is moved out of its deepest Aerodrome pool
 * (eth_simulateV1 with validation off lets any address be the sender; nothing is signed).
 *
 *   T       deploy v4 → setQuote(NVDAc) at v3's live opening tick → launch a "mixed" coin paired with
 *           NVDAc with a 0.05 NVDAc first buy (approve + launch, exactly as the Launch window signs)
 *   T+400   a buyer buys with 1 NVDAc (Permit2 + Universal Router, quoted first); collect: the NVDAc side
 *           split 20 / 24 / 32 / 24 to the share-wei (protocol, rewards, creator, burnable); the buyer
 *           sells 1.5% of supply; collect the coin side (burnt at once); the TREASURY (the protocol recipient, the only caller allowed) burns what waits in
 *           `burnable` (NVDAc) at the Quoter's figure
 *
 *   PATH="$HOME/.foundry/bin:$PATH" npx vite-node scripts/simulate-launchpad-v4-stock.ts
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
import { DYNAMIC_FEE_FLAG, LAUNCHPAD_V4_ABI } from "../src/config/launchpad";
import { UNISWAP_V4 } from "../src/config/uniswap";
import { launchTxV4, type Pair } from "../src/adapters/http/launchpad";
import { presetOf } from "../src/lib/feeBuilder";
import { buildSwap, permit2ApproveData, quoteCall, quoteFrom, zeroForOneFor, type LaunchPool } from "../src/lib/v4swap";
import { approveData } from "../src/lib/erc20";
import { archiveRpc } from "../src/server/indexer";

const rpc = archiveRpc;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SIM = "0x5157000000000000000000000000000000005157";
const BUYER = "0x5157000000000000000000000000000000005159";
const REWARDS = "0x515700000000000000000000000000000000515b";
const B20_FACTORY = "0xB20f000000000000000000000000000000000000";
const DEAD = "0x000000000000000000000000000000000000dead";
const ETH_START = 191_200;
const SUPPLY = 10n ** 27n;
// beforeInitialize | beforeAddLiquidity | beforeSwap | afterSwap
const FLAGS = (1n << 13n) | (1n << 11n) | (1n << 7n) | (1n << 6n);

execFileSync("base-forge", ["build"], { cwd: resolve(ROOT, "contracts"), stdio: "ignore" });
const bytecode = (name: string) => JSON.parse(readFileSync(resolve(ROOT, `contracts/out/${name}.sol/${name}.json`), "utf8")).bytecode.object as Hex;

const TRANSFER = keccak256(toHex("Transfer(address,address,uint256)"));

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

const NVDA = "0xb20000000000000000000078ee7ce2fE4908108C" as Hex;
// NVDAc/USDC on Aerodrome Slipstream, its deepest pool (DexScreener, ~$4.3M, read 2026-12-10)
const NVDA_POOL = "0xF668e21993f0ACd7ab00BB1cFbAeD0df28A3C8EC";
const V3_QUOTES = parseAbi(["function quotes(address) view returns (bool enabled, int24 startTick)"]);
const [enabled, stockTick] = decodeFunctionResult({
  abi: V3_QUOTES,
  functionName: "quotes",
  data: (await rpc("eth_call", [{ to: CONTRACTS.launchFactoryV3, data: encodeFunctionData({ abi: V3_QUOTES, functionName: "quotes", args: [NVDA] }) }, AT])) as Hex,
});
if (!enabled) throw new Error("NVDAc is not enabled on v3; no live opening tick to copy");

const predict = async (salt: Hex) => {
  const data = encodeFunctionData({
    abi: parseAbi(["function getB20Address(uint8, address, bytes32) view returns (address)"]),
    args: [0, factory, keccak256(encodeAbiParameters(parseAbiParameters("address, bytes32"), [SIM, salt]))],
  });
  return `0x${((await rpc("eth_call", [{ to: B20_FACTORY, data }, AT])) as string).slice(-40)}` as Hex;
};
const salt = toHex(1, { size: 32 });
const coin = await predict(salt);
const coinIs0 = BigInt(coin) < BigInt(NVDA);

const call = (from: string, to: string | undefined, data: Hex, value = 0n) => ({ from, ...(to ? { to } : {}), data, value: `0x${value.toString(16)}`, gas: "0x1c9c380" });
const ERC20W = parseAbi(["function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)"]);
const NVDA_PAIR: Pair = { address: NVDA, symbol: "NVDAc", name: "NVIDIA", decimals: 8, startTick: stockTick };
const meta = { name: "Sim Stock Cat", symbol: "SSCAT", description: "simulated", image: "", website: "" };
const routes = { ...presetOf("mixed").routes, rewards: REWARDS };
const FIRST = 5n * 10n ** 6n; // 0.05 NVDAc (8 decimals)
const tx = launchTxV4(factory, meta, salt, NVDA_PAIR, FIRST, presetOf("mixed").terms, routes);
const pool: LaunchPool = {
  factory,
  key: { currency0: coinIs0 ? coin : NVDA, currency1: coinIs0 ? NVDA : coin, fee: DYNAMIC_FEE_FLAG, tickSpacing: 200, hooks: hook },
  token: coin,
  quote: NVDA,
  tokenIs0: coinIs0,
};
const deadline = Number(BigInt(pinned.timestamp) + 3600n);
const quote = (from: string, side: "buy" | "sell", amountIn: bigint) => {
  const q = quoteCall(pool.key, zeroForOneFor(pool, side), amountIn);
  return call(from, q.to, q.data);
};
const swap = (from: string, side: "buy" | "sell", amountIn: bigint) => {
  const s = buildSwap({ key: pool.key, zeroForOne: zeroForOneFor(pool, side), amountIn, minOut: 1n, deadline });
  return call(from, s.to, s.data, s.value);
};
const bal = (token: Hex, who: string) => call(SIM, token, encodeFunctionData({ abi: ERC20W, functionName: "balanceOf", args: [who as Hex] }));
const fact = (fn: "collect" | "burnable", t: Hex) => call(SIM, factory, encodeFunctionData({ abi: LAUNCHPAD_V4_ABI, functionName: fn, args: [t] }));
const BUY = 10n ** 8n; // 1 NVDAc
const SELL = (SUPPLY * 15n) / 1000n; // 1.5%: tier 3x, and less than the buyer holds
const T = BigInt(pinned.timestamp) + 2n;
const rich = { balance: `0x${(10n ** 20n).toString(16)}` };
type Step = readonly [name: string, call: ReturnType<typeof call>];
const SET_QUOTE = parseAbi(["function setQuote(address quote, bool enabled, int24 startTick)"]);

const run = async (burnIn: bigint, burnMin: bigint) => {
  const blocks: { blockOverrides: { time: string }; stateOverrides?: Record<string, unknown>; steps: Step[] }[] = [
    {
      blockOverrides: { time: toHex(T) },
      stateOverrides: { [SIM]: rich, [BUYER]: rich },
      steps: [
        ["deploy v4 (+ its hook)", call(SIM, undefined, deploy)],
        ["setQuote(NVDAc) at v3's opening tick", call(SIM, factory, encodeFunctionData({ abi: SET_QUOTE, functionName: "setQuote", args: [NVDA, true, stockTick] }))],
        ["NVDAc to the creator (from its Aero pool)", call(NVDA_POOL, NVDA, encodeFunctionData({ abi: ERC20W, functionName: "transfer", args: [SIM as Hex, FIRST] }))],
        ["NVDAc to the buyer (from its Aero pool)", call(NVDA_POOL, NVDA, encodeFunctionData({ abi: ERC20W, functionName: "transfer", args: [BUYER as Hex, BUY] }))],
        ["APP approveData: exactly 0.05 NVDAc for the launchpad", call(SIM, NVDA, approveData(factory, FIRST))],
        ["APP launchTxV4: mixed, NVDAc pair, 0.05 NVDAc first buy", call(SIM, tx.to, tx.data as Hex, tx.value)],
        ["coin held by the creator", bal(coin, SIM)],
      ],
    },
    {
      blockOverrides: { time: toHex(T + 400n) },
      steps: [
        ["APP approveData: NVDAc → Permit2", call(BUYER, NVDA, approveData(UNISWAP_V4.permit2, BUY))],
        ["APP permit2ApproveData: router (NVDAc)", call(BUYER, UNISWAP_V4.permit2, permit2ApproveData(NVDA, UNISWAP_V4.universalRouter, BUY, deadline))],
        ["Quoter, buy with 1 NVDAc", quote(BUYER, "buy", BUY)],
        ["buyer buys with 1 NVDAc", swap(BUYER, "buy", BUY)],
        ["collect (NVDAc side, routes)", fact("collect", coin)],
        ["APP approveData: coin → Permit2", call(BUYER, coin, approveData(UNISWAP_V4.permit2, SELL))],
        ["APP permit2ApproveData: router (coin)", call(BUYER, UNISWAP_V4.permit2, permit2ApproveData(coin, UNISWAP_V4.universalRouter, SELL, deadline))],
        ["Quoter, sell 1.5% (tier 3x)", quote(BUYER, "sell", SELL)],
        ["buyer sells 1.5%", swap(BUYER, "sell", SELL)],
        ["collect (coin side: burnt at once)", fact("collect", coin)],
        ["factory.burnable (NVDAc share-wei)", fact("burnable", coin)],
        ["Quoter, burn: buy with burnable", quote(factory, "buy", burnIn || 1n)],
        ["treasury burn(burnable, Quoter's figure)", call(CONTRACTS.treasury as string, factory, encodeFunctionData({ abi: LAUNCHPAD_V4_ABI, functionName: "burn", args: [coin, burnIn || 1n, burnMin] }))],
        ["NVDAc left in the factory", bal(NVDA, factory)],
      ],
    },
  ];
  const result = (await rpc("eth_simulateV1", [
    { blockStateCalls: blocks.map(({ steps, ...b }) => ({ ...b, calls: steps.map(([, c]) => c) })), traceTransfers: true, validation: false },
    AT,
  ])) as { timestamp: string; calls: { status: string; gasUsed: string; returnData: string; logs: { address: string; topics: string[]; data: string }[]; error?: { message: string; data?: string } }[] }[];
  return { blocks, result };
};

const find = (r: Awaited<ReturnType<typeof run>>, name: string) => {
  for (let b = 0; b < r.blocks.length; b++) {
    const i = r.blocks[b]!.steps.findIndex(([n]) => n === name);
    if (i >= 0) return r.result[b]!.calls[i]!;
  }
  throw new Error(name);
};
const first = await run(0n, 0n);
const burnIn = BigInt(find(first, "factory.burnable (NVDAc share-wei)").returnData);
const second = await run(burnIn, 0n);
const burnQuote = quoteFrom(find(second, "Quoter, burn: buy with burnable").returnData as Hex).amountOut;
const final = await run(burnIn, burnQuote);

const moved = (logs: { address: string; topics: string[]; data: string }[], token: string, from: string, to: string) =>
  logs
    .filter((l) => l.address.toLowerCase() === token.toLowerCase() && l.topics[0] === TRANSFER && `0x${l.topics[1]!.slice(-40)}` === from.toLowerCase() && `0x${l.topics[2]!.slice(-40)}` === to.toLowerCase())
    .reduce((s, l) => s + BigInt(l.data), 0n);
const pct = (a: bigint, b: bigint) => (b === 0n ? "-" : `${((Number(a) / Number(b)) * 100).toFixed(3)}%`);

console.log(`pinned on Base block ${Number(AT)} · NVDAc opening tick ${stockTick} (v3's) · coin is currency${coinIs0 ? 0 : 1}`);
let lastQuote = 0n;
let collects = 0;
final.result.forEach((block, b) => {
  console.log(`— block at T+${BigInt(block.timestamp) - T}s`);
  block.calls.forEach((c, i) => {
    const name = final.blocks[b]!.steps[i]![0];
    const ok = c.status === "0x1";
    let value = "";
    if (ok && name.startsWith("collect")) {
      const [a0, a1] = decodeFunctionResult({ abi: LAUNCHPAD_V4_ABI, functionName: "collect", data: c.returnData as Hex });
      const [stockSide, coinSide] = coinIs0 ? [a1, a0] : [a0, a1];
      collects++;
      if (collects === 1) {
        const side = (stockSide * 8000n) / 10000n;
        const burnt = (side * 3000n) / 10000n;
        const [protocol, rewards, creator] = [moved(c.logs, NVDA, factory, CONTRACTS.treasury as string), moved(c.logs, NVDA, factory, REWARDS), moved(c.logs, NVDA, factory, SIM)];
        const exact = protocol === stockSide - side && rewards === burnt && creator === side - burnt - rewards;
        value = `${stockSide} NVDAc share-wei → protocol ${protocol} (${pct(protocol, stockSide)}), rewards ${rewards} (${pct(rewards, stockSide)}), creator ${creator} (${pct(creator, stockSide)}), to burnable ${burnt} · ${exact ? "EXACTLY 20 / 24 / 32 / 24" : "NOT the expected split"}`;
      } else value = `${coinSide} coin-wei (burnt share to 0x…dEaD: ${moved(c.logs, coin, factory, DEAD)}) / ${stockSide} NVDAc share-wei`;
    } else if (ok && name.startsWith("Quoter")) {
      lastQuote = quoteFrom(c.returnData as Hex).amountOut;
      value = `quote ${lastQuote}`;
    } else if (ok && name === "buyer sells 1.5%") {
      const got = moved(c.logs, NVDA, UNISWAP_V4_POOL_MANAGER, UNISWAP_V4.universalRouter) || moved(c.logs, NVDA, UNISWAP_V4.universalRouter, BUYER);
      const toBuyer = c.logs.filter((l) => l.address.toLowerCase() === NVDA.toLowerCase() && l.topics[0] === TRANSFER && `0x${l.topics[2]!.slice(-40)}` === BUYER.toLowerCase()).reduce((s, l) => s + BigInt(l.data), 0n);
      value = `delivered ${toBuyer} NVDAc share-wei; quote ${lastQuote}; ${toBuyer === lastQuote ? "EXACTLY the quote" : `differs by ${toBuyer - lastQuote} (routed ${got})`}`;
    } else if (ok && name.startsWith("buyer buys")) {
      const toBuyer = moved(c.logs, coin, UNISWAP_V4_POOL_MANAGER, BUYER) || c.logs.filter((l) => l.address.toLowerCase() === coin.toLowerCase() && `0x${l.topics[2]?.slice(-40)}` === BUYER.toLowerCase()).reduce((s, l) => s + BigInt(l.data), 0n);
      value = `delivered ${toBuyer} coin-wei; quote ${lastQuote}; ${toBuyer === lastQuote ? "EXACTLY the quote" : `differs by ${toBuyer - lastQuote}`}`;
    } else if (ok && name.startsWith("treasury burn")) {
      const tokens = BigInt(c.returnData);
      value = `${tokens} coin-wei burnt for ${burnIn} NVDAc share-wei; quote ${burnQuote}; ${tokens === burnQuote ? "EXACTLY the quote" : `differs by ${tokens - burnQuote}`}`;
    } else if (ok && (name.includes("held") || name.includes("burnable") || name.includes("left"))) value = `${BigInt(c.returnData)}`;
    console.log(`${ok ? "✓" : "✗"} ${name.padEnd(48)} gas ${String(Number(BigInt(c.gasUsed))).padStart(9)}  ${ok ? value : `${c.error?.message ?? ""} ${c.error?.data?.slice(0, 10) ?? ""}`}`);
  });
});
console.log(`factory ${factory} · hook ${hook} · coin ${coin}`);
