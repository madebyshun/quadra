/**
 * Hand-run: builds the app's own Aero swap (`lib/aeroswap.ts`) for real stocks and runs it with
 * `eth_simulateV1` on mainnet state, approve then swap, from an address that holds USDC (the NVDAc/USDC
 * of another pool; validation is off in a simulation, so nothing is signed or sent). Prints the quote, what
 * the user's balance rose by, and what the treasury got.
 *
 *   npx vite-node scripts/simulate-aeroswap.ts
 */
import { decodeFunctionResult, encodeFunctionData, parseAbi } from "viem";
import { quoteAero } from "@/lib/aeroswap";
import { CONTRACTS, USDC } from "@/config/chain";
import { rpc } from "@/skills/http";

const NVDA_POOL = "0xF668e21993f0ACd7ab00BB1cFbAeD0df28A3C8EC";
const AAPL_POOL = "0xF5FCB9CDAFcE67d50AfEf298F88E709d2B946BA6";
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const usdc = { kind: "erc20", address: USDC.address, symbol: "USDC", decimals: 6 } as const;
type Res = { status: string; returnData: `0x${string}` };

async function token1(pool: string): Promise<string> {
  const raw = (await rpc("eth_call", [{ to: pool, data: "0xd21220a7" }, "latest"])) as string;
  return `0x${raw.slice(26)}`;
}

async function run(symbol: string, token: string, usd: bigint, HOLDER: string, sell = false) {
  const stock = { kind: "erc20", address: token, symbol, decimals: 8 } as const;
  const amount = sell ? 10_000_000n : usd * 1_000_000n;
  const q = await quoteAero({ user: HOLDER, sell: sell ? stock : usdc, buy: sell ? usdc : stock, amount, slippageBps: 50 });
  const outToken = sell ? USDC.address : token;
  const bal = (who: string) => ({ from: HOLDER, to: outToken, data: encodeFunctionData({ abi: ERC20, functionName: "balanceOf", args: [who as `0x${string}`] }) });
  const calls = [bal(HOLDER), bal(CONTRACTS.treasury!), ...q.steps.map((s) => ({ from: HOLDER, to: s.tx.to, data: s.tx.data })), bal(HOLDER), bal(CONTRACTS.treasury!)];
  const blocks = (await rpc("eth_simulateV1", [{ blockStateCalls: [{ calls }], validation: false }, "latest"])) as { calls: Res[] }[];
  const res = blocks[0]!.calls;
  const num = (i: number) => decodeFunctionResult({ abi: ERC20, functionName: "balanceOf", data: res[i]!.returnData });
  const n = res.length;
  const got = num(n - 2) - num(0);
  const fee = num(n - 1) - num(1);
  console.log(`${symbol} ${sell ? "sell 0.1 share" : `buy $${usd}`}: ${q.steps.map((s) => s.label).join(" + ")}; statuses ${res.map((r) => r.status).join(",")} ${JSON.stringify(res.find((r) => r.status === "0x0") ?? "")}`);
  console.log(`  quoted out ${q.out}, min ${q.min}, impact ${q.impact}% | user got ${got} (${got === q.out ? "EXACT" : `diff ${got - q.out}`}), treasury got ${fee}`);
}

const NVDA = await token1(NVDA_POOL);
// a holder must not be the pool it trades through: the AAPLc pool holds USDC, the NVDAc/WETH pool holds NVDAc
const NVDA_SIDE_POOL = "0xCe56168C09f4B7FCa30523822C48008705C01156"; // NVDAc/WETH
await run("NVDAc", NVDA, 1_000n, AAPL_POOL);
await run("NVDAc", NVDA, 10n, AAPL_POOL);
await run("AAPLc", await token1(AAPL_POOL), 1_000n, NVDA_POOL);
await run("NVDAc", NVDA, 0n, NVDA_SIDE_POOL, true);
