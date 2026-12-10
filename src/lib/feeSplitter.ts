import { decodeFunctionResult, encodeFunctionData, parseAbi } from "viem";
import { CONTRACTS } from "@/config/chain";
import { checkAddress, toChecksumAddress } from "@/lib/address";
import { ethCall, rpc } from "@/skills/http";

/**
 * A v3 coin's creator share split between several wallets (2026-12-10), with no new hook: a
 * FeeSplitter (contracts/src/FeeSplitter.sol) made by `CONTRACTS.feeSplitterFactory` becomes the coin's
 * creator recipient through the launchpad's own `setCreatorRecipient`. The pool and its fees do not
 * change, so nothing waits on Uniswap's hook allowlist.
 *
 * A recipient is shown as a split only when the FACTORY says it made it (`made`): a look-alike with
 * the same `payees()` is just a contract.
 */

export const MAX_PAYEES = 8;

export const SPLITTER_FACTORY_ABI = parseAbi([
  "function create(address[] payees, uint16[] shares, bytes32 salt) returns (address splitter)",
  "function predict(address creator, address[] payees, uint16[] shares, bytes32 salt) view returns (address)",
  "function made(address splitter) view returns (bool)",
]);

export const SPLITTER_ABI = parseAbi([
  "function payees() view returns (address[], uint16[])",
  "function pending(address currency) view returns (uint256)",
  "function distribute(address currency) returns (uint256)",
]);

export type Payee = { readonly address: string; readonly bps: number };
export type Splitter = { readonly address: string; readonly payees: readonly Payee[] };

/** The factory, or null while the owner has not deployed it. */
export function splitterFactory(): string | null {
  return CONTRACTS.feeSplitterFactory;
}

/** A percentage as typed, "12.5" → 1250 bps; anything else is refused by name. */
export function percentToBps(raw: string): number {
  const t = raw.trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) throw new Error(`"${raw}" is not a percentage like 25 or 12.5.`);
  const [whole, frac = ""] = t.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

/** The rows as typed → payees the contract will accept, or the reason it would not (its own `checkPayees`). */
export function parsePayees(rows: readonly { readonly address: string; readonly percent: string }[]): Payee[] {
  const used = rows.filter((r) => r.address.trim() !== "" || r.percent.trim() !== "");
  if (used.length === 0) throw new Error("Name at least one wallet.");
  if (used.length > MAX_PAYEES) throw new Error(`At most ${MAX_PAYEES} wallets.`);
  const out: Payee[] = [];
  for (const [i, r] of used.entries()) {
    const c = checkAddress(r.address);
    if (c.kind === "malformed" || c.kind === "mismatch") throw new Error(`Wallet ${i + 1}: ${c.why}`);
    const address = toChecksumAddress(c.address);
    if (out.some((p) => p.address === address)) throw new Error(`Wallet ${i + 1} is listed twice.`);
    const bps = percentToBps(r.percent);
    if (bps === 0) throw new Error(`Wallet ${i + 1} has a 0% share.`);
    out.push({ address, bps });
  }
  const sum = out.reduce((n, p) => n + p.bps, 0);
  if (sum !== 10_000) throw new Error(`The shares add up to ${sum / 100}%, not 100%.`);
  return out;
}

const lists = (payees: readonly Payee[]) => [payees.map((p) => p.address as `0x${string}`), payees.map((p) => p.bps)] as const;

/** Where `create` will put this creator's splitter — asked of the factory itself. */
export async function predictSplitter(at: string, creator: string, payees: readonly Payee[], salt: `0x${string}`): Promise<string> {
  const [a, s] = lists(payees);
  const data = encodeFunctionData({ abi: SPLITTER_FACTORY_ABI, functionName: "predict", args: [creator as `0x${string}`, a, s, salt] });
  return toChecksumAddress(decodeFunctionResult({ abi: SPLITTER_FACTORY_ABI, functionName: "predict", data: await ethCall(at, data) }));
}

export const createSplitterData = (payees: readonly Payee[], salt: `0x${string}`) => {
  const [a, s] = lists(payees);
  return encodeFunctionData({ abi: SPLITTER_FACTORY_ABI, functionName: "create", args: [a, s, salt] });
};

export const distributeData = (currency: string) => encodeFunctionData({ abi: SPLITTER_ABI, functionName: "distribute", args: [currency as `0x${string}`] });

/** The coin's splitter when its recipient is one the factory made; null for a wallet or any other contract. */
export async function splitterOf(recipient: string): Promise<Splitter | null> {
  const at = splitterFactory();
  if (at === null) return null;
  const code = (await rpc("eth_getCode", [recipient, "latest"])) as string;
  if (code === "0x" || code.toLowerCase().startsWith("0xef0100")) return null;
  const made = decodeFunctionResult({
    abi: SPLITTER_FACTORY_ABI,
    functionName: "made",
    data: await ethCall(at, encodeFunctionData({ abi: SPLITTER_FACTORY_ABI, functionName: "made", args: [recipient as `0x${string}`] })),
  });
  if (!made) return null;
  const [addresses, shares] = decodeFunctionResult({ abi: SPLITTER_ABI, functionName: "payees", data: await ethCall(recipient, encodeFunctionData({ abi: SPLITTER_ABI, functionName: "payees" })) });
  return { address: toChecksumAddress(recipient), payees: addresses.map((a, i) => ({ address: toChecksumAddress(a), bps: shares[i]! })) };
}

/** What `distribute(currency)` would split now. */
export async function pendingOf(splitter: string, currency: string): Promise<bigint> {
  const data = encodeFunctionData({ abi: SPLITTER_ABI, functionName: "pending", args: [currency as `0x${string}`] });
  return decodeFunctionResult({ abi: SPLITTER_ABI, functionName: "pending", data: await ethCall(splitter, data) });
}
