import { decodeAbiParameters } from "viem";
import { toChecksumAddress } from "@/lib/address";
import { accountKind, kindOfCode, type AccountKind } from "@/lib/erc20";
import { priced, tokenBalances, type TokenBalance } from "@/skills/blockscout";
import { ethUsd } from "@/skills/dexscreener";
import { explorer, short, tokenAmount, usd } from "@/skills/format";
import { ethCall, hexData, quantity, rpc, rpcOn } from "@/skills/http";
import { isObj, listOf, strOf } from "@/skills/json";
import { resolveTarget } from "@/skills/target";
import { row, type Report, type Row, type Skill } from "@/skills/types";

/**
 * Key Check: is the public key behind this address already on chain? (2026-12-03, after the joint
 * post-quantum statement from Amazon, Anthropic, Apple, Cloudflare, Google, Microsoft, OpenAI and Oracle.)
 *
 * An EVM address is a hash of a public key, so a key that has never signed anything stays hidden behind
 * keccak256. The first transaction it SENDS publishes the key: anyone can recover it from (v, r, s). If
 * elliptic-curve signatures ever fall (a quantum computer, or anything else), the published keys are the
 * ones that can be worked back to a private key. This reads which ones those are. Nothing else.
 *
 * What other checkers stop short of, MEASURED 2026-12-03 on opeq.io/scan: a contract is reported as
 * "no private key behind this address", full stop. A Safe and a Coinbase Smart Wallet both have one;
 * it is their OWNERS' keys. So this reads the owners, one level down:
 * - Safe: `getOwners()` and `getThreshold()` (MEASURED on 0x84d3…320f: one owner, threshold 1).
 * - Coinbase Smart Wallet: `nextOwnerIndex()` then `ownerAtIndex(i)` (MEASURED on 0x61bd…2263: index 0 a
 *   64-byte passkey, 1 a 32-byte address, 2 another address; a removed owner answers empty bytes).
 *   A 64-byte owner is a P-256 passkey's public key (x, y), stored IN the wallet: on chain from day one,
 *   and P-256 is an elliptic curve too.
 *
 * Read-only: no wallet connection, nothing signed.
 */

/** Other chains that share an EVM address with Base; a key sent from any of them is public on all. */
export const OTHER_CHAINS: readonly { readonly name: string; readonly rpc: readonly string[] }[] = [
  // MEASURED 2026-12-03: each answers eth_getTransactionCount with access-control-allow-origin: *
  { name: "Ethereum", rpc: ["https://ethereum-rpc.publicnode.com"] },
  { name: "OP Mainnet", rpc: ["https://optimism-rpc.publicnode.com"] },
  { name: "Arbitrum One", rpc: ["https://arbitrum-one-rpc.publicnode.com"] },
];

/** The most smart-wallet owners read; a wallet with more says so. */
export const MAX_OWNERS = 8;

export const SELECTOR = {
  getOwners: "0xa0e67e2b",
  getThreshold: "0xe75235b8",
  nextOwnerIndex: "0xd948fd2e",
  ownerAtIndex: "0x8ea69029",
} as const;

/** Transactions sent from an address on one chain; `null` when that chain could not be read. */
export type Sent = { readonly chain: string; readonly count: bigint | null };

export type Owner =
  | { readonly kind: "address"; readonly address: string }
  | { readonly kind: "passkey" }
  | { readonly kind: "unknown"; readonly bytes: number };

export type Control =
  | { readonly kind: "wallet" }
  | { readonly kind: "delegated"; readonly to: string }
  | { readonly kind: "safe"; readonly owners: readonly string[]; readonly threshold: bigint }
  | { readonly kind: "smart-wallet"; readonly owners: readonly Owner[]; readonly more: boolean }
  | { readonly kind: "contract" };

const nonce = (v: unknown) => quantity(v, "the transaction count");

/** How many transactions the address has sent on Base and each other chain. A chain that fails is a row, not an absence. */
export async function sentFrom(address: string, chains: readonly string[] = ["Base", ...OTHER_CHAINS.map((c) => c.name)]): Promise<Sent[]> {
  return Promise.all(
    chains.map(async (chain): Promise<Sent> => {
      const other = OTHER_CHAINS.find((c) => c.name === chain);
      const params = [address, "latest"];
      try {
        const v = other ? await rpcOn(chain, other.rpc, "eth_getTransactionCount", params) : await rpc("eth_getTransactionCount", params);
        return { chain, count: nonce(v) };
      } catch {
        return { chain, count: null };
      }
    }),
  );
}

/** A Coinbase Smart Wallet owner from its raw bytes: 32 is an address, 64 a passkey's (x, y). */
export function ownerOf(hex: `0x${string}`): Owner {
  const bytes = (hex.length - 2) / 2;
  if (bytes === 32) return { kind: "address", address: toChecksumAddress(`0x${hex.slice(-40)}`) };
  if (bytes === 64) return { kind: "passkey" };
  return { kind: "unknown", bytes };
}

const uint = (i: number) => i.toString(16).padStart(64, "0");

/** A Safe's owners and threshold, or `null` when the contract does not answer as a Safe. */
export async function readSafe(address: string): Promise<{ owners: string[]; threshold: bigint } | null> {
  try {
    const [owners] = decodeAbiParameters([{ type: "address[]" }], await ethCall(address, SELECTOR.getOwners));
    const [threshold] = decodeAbiParameters([{ type: "uint256" }], await ethCall(address, SELECTOR.getThreshold));
    return owners.length > 0 ? { owners: owners.map((o) => toChecksumAddress(o)), threshold } : null;
  } catch {
    return null;
  }
}

/** A Coinbase Smart Wallet's live owners (removed ones skipped), or `null` when it does not answer as one. */
export async function readSmartWallet(address: string): Promise<{ owners: Owner[]; more: boolean } | null> {
  try {
    const [next] = decodeAbiParameters([{ type: "uint256" }], await ethCall(address, SELECTOR.nextOwnerIndex));
    const n = Number(next < BigInt(MAX_OWNERS) ? next : BigInt(MAX_OWNERS));
    const raw = await Promise.all(Array.from({ length: n }, (_, i) => ethCall(address, `${SELECTOR.ownerAtIndex}${uint(i)}`)));
    const owners = raw.map((r) => decodeAbiParameters([{ type: "bytes" }], r)[0]).filter((b) => b !== "0x").map(ownerOf);
    return owners.length > 0 ? { owners, more: next > BigInt(MAX_OWNERS) } : null;
  } catch {
    return null;
  }
}

/** Who controls the account: its own key, a delegated key, or the owners of a smart wallet. */
export async function controlOf(address: string, kind: AccountKind): Promise<Control> {
  if (kind.kind !== "contract") return kind;
  const safe = await readSafe(address);
  if (safe) return { kind: "safe", ...safe };
  const sw = await readSmartWallet(address);
  return sw ? { kind: "smart-wallet", ...sw } : { kind: "contract" };
}

const chainsText = (sent: readonly Sent[]) => sent.map((s) => s.chain).join(", ");

/** One key's exposure, as a row: published (warn), not seen anywhere read (ok), or partly unread (warn). */
export function keyRow(label: string, sent: readonly Sent[]): Row {
  const seen = sent.filter((s) => s.count !== null && s.count > 0n);
  if (seen.length > 0) {
    return row(label, `public key on chain: sent ${seen.map((s) => `${String(s.count)} tx on ${s.chain}`).join(", ")}`, { tone: "warn" });
  }
  const unread = sent.filter((s) => s.count === null);
  const read = sent.filter((s) => s.count !== null);
  if (unread.length === 0) return row(label, `no public key seen: nothing sent on ${chainsText(sent)}`, { tone: "ok" });
  return row(label, `nothing sent on ${read.length ? chainsText(read) : "any chain read"}; not checked on ${chainsText(unread)}`, { tone: "warn" });
}

/** An address-owner of a smart wallet: itself, a contract, or a key whose exposure is read on Base and Ethereum. */
async function addressOwnerRow(label: string, owner: string, account: string): Promise<Row> {
  if (owner.toLowerCase() === account.toLowerCase()) return row(label, "the wallet itself (an internal owner)");
  const kind = await accountKind(owner).catch(() => null);
  if (kind?.kind === "contract") return row(label, `${short(owner)}, a contract: its own controls are not read here`, { href: explorer.address(owner) });
  const r = keyRow(label, await sentFrom(owner, ["Base", "Ethereum"]));
  return { ...r, value: `${short(owner)}: ${r.value}`, href: explorer.address(owner), next: `keycheck ${owner}` };
}

const PASSKEY = "passkey (P-256): its public key is stored in this wallet on chain, and P-256 is an elliptic curve too";

async function ownerRows(control: Control, account: string): Promise<Row[]> {
  if (control.kind === "safe") return Promise.all(control.owners.slice(0, MAX_OWNERS).map((o, i) => addressOwnerRow(`Owner ${i + 1}`, o, account)));
  if (control.kind !== "smart-wallet") return [];
  return Promise.all(
    control.owners.map((o, i) => {
      const label = `Owner ${i + 1}`;
      if (o.kind === "address") return addressOwnerRow(label, o.address, account);
      if (o.kind === "passkey") return Promise.resolve(row(label, PASSKEY, { tone: "warn" }));
      return Promise.resolve(row(label, `${o.bytes} bytes this check does not recognise: not checked`, { tone: "warn" }));
    }),
  );
}

export function whatRow(control: Control): Row {
  switch (control.kind) {
    case "wallet":
      return row("What it is", "a wallet (EOA): one private key controls it");
    case "delegated":
      return row("What it is", `a wallet with an EIP-7702 delegation to ${short(control.to)}: the original key still signs, and can re-delegate`, { tone: "warn" });
    case "safe":
      return row("What it is", `a Safe, ${String(control.threshold)} of ${control.owners.length} owners: as exposed as the keys of its owners`);
    case "smart-wallet":
      return row("What it is", `a Coinbase Smart Wallet, ${control.owners.length} owner${control.owners.length === 1 ? "" : "s"}${control.more ? ` (first ${MAX_OWNERS} read)` : ""}: as exposed as its owners`);
    case "contract":
      return row("What it is", "a contract this check does not recognise: who controls it is not checked", { tone: "warn" });
  }
}

/**
 * Base endpoints that answer for OLD blocks. MEASURED 2026-12-03: mainnet.base.org and base.drpc.org
 * return `eth_getTransactionCount` at any block (and send CORS headers); base.publicnode.com refuses
 * ("Archive requests require a personal token") and 1rpc.io says "pruned".
 */
export const HISTORY_RPC: readonly string[] = ["https://mainnet.base.org", "https://base.drpc.org"];
/** Ethereum's past state, MEASURED 2026-12-03: both answer archive nonce reads with CORS; publicnode and ankr want a token. */
export const ETH_HISTORY_RPC: readonly string[] = ["https://eth.drpc.org", "https://1rpc.io/eth"];

/** A chain whose history can be searched for a first signature. */
export type HistoryChain = { readonly name: string; readonly id: number; readonly rpcs: readonly string[] };
export const HISTORY_CHAINS: readonly HistoryChain[] = [
  { name: "Base", id: 8453, rpcs: HISTORY_RPC },
  { name: "Ethereum", id: 1, rpcs: ETH_HISTORY_RPC },
];

/** The first time the key signed something Base recorded: the block, its time, and which transaction. */
export type FirstSign = {
  readonly block: number;
  /** ms since the epoch */
  readonly time: number;
  readonly tx: string | null;
  /** "sent": its own first transaction; "authorized": an EIP-7702 authorization another account submitted */
  readonly how: "sent" | "authorized" | "unknown";
  /** where: "Base" unless said */
  readonly chain?: string;
};
const hex = (n: number) => `0x${n.toString(16)}`;

/**
 * Which transaction in a block carries the address's signature: one it SENT, else the EIP-7702
 * authorization it signed. An authorization is matched by what it did, not by recovering the signature:
 * the account's code in this block delegates to `delegate`, and exactly one type-4 transaction in the block
 * authorizes that delegate on Base. (Recovering it would pull secp256k1 key code into the MCP bundle that
 * tests/mcp.test.ts keeps free of any private-key handling, hard rule 5.) Two candidates name no transaction.
 */
export function signerIn(txs: readonly unknown[], address: string, delegate: string | null, chainId = 8453): { tx: string | null; how: FirstSign["how"] } {
  const me = address.toLowerCase();
  const own = txs.find((t) => isObj(t) && strOf(t.from)?.toLowerCase() === me);
  if (isObj(own)) return { tx: strOf(own.hash), how: "sent" };
  if (delegate === null) return { tx: null, how: "unknown" };
  const d = delegate.toLowerCase();
  const hits = txs.filter((t) =>
    listOf(isObj(t) ? t.authorizationList : null).some((a) => isObj(a) && strOf(a.address)?.toLowerCase() === d && Number(a.chainId) === chainId),
  );
  return { tx: hits.length === 1 ? strOf((hits[0] as { hash?: unknown }).hash) : null, how: "authorized" };
}

/**
 * The block where this address's nonce first left 0 on Base, found by halving: about 27 reads of the
 * nonce at a past block, then the block itself. MEASURED 2026-12-03: the launch wallet 0x9473…Fd8d
 * lands on block 65,132,378 and its first transaction 0x490e4940…311d, the one this repo's config
 * records; the treasury 0xD5C1…3FAB lands on 46,843,172, where it SENT nothing: its first signature
 * is the EIP-7702 authorization inside 0xa82b29e0…1a91, submitted by another account.
 */
export async function firstSigned(address: string, chain: HistoryChain = HISTORY_CHAINS[0]!): Promise<FirstSign> {
  const hist = (method: string, params: readonly unknown[]) => rpcOn(chain.name, chain.rpcs, method, params);
  const latest = Number(quantity(await hist("eth_blockNumber", []), "the block number"));
  let lo = 0;
  let hi = latest;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (nonce(await hist("eth_getTransactionCount", [address, hex(mid)])) >= 1n) hi = mid;
    else lo = mid + 1;
  }
  const read = await hist("eth_getBlockByNumber", [hex(lo), true]);
  const block = isObj(read) ? read : {};
  const time = Number(quantity(block.timestamp, "the block time")) * 1000;
  const txs = listOf(block.transactions);
  const sent = txs.some((t) => isObj(t) && strOf(t.from)?.toLowerCase() === address.toLowerCase());
  const code = sent ? null : kindOfCode(hexData(await hist("eth_getCode", [address, hex(lo)]), "the account's code"));
  return { block: lo, time, chain: chain.name, ...signerIn(txs, address, code?.kind === "delegated" ? code.to : null, chain.id) };
}

/** "8 days", "6 months", "2 years 3 months": how long a key has been public, from `since` to `now`. */
export function ageText(since: number, now: number): string {
  const days = Math.max(0, Math.floor((now - since) / 86_400_000));
  if (days === 0) return "under a day";
  if (days < 60) return `${days} day${days === 1 ? "" : "s"}`;
  // calendar months, so 3 Jun to 3 Dec reads "6 months" whatever the hour
  const a = new Date(since);
  const b = new Date(now);
  const months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth() - (b.getUTCDate() < a.getUTCDate() ? 1 : 0);
  if (months < 24) return `${months} months`;
  const y = Math.floor(months / 12);
  const m = months % 12;
  return `${y} years${m ? ` ${m} month${m === 1 ? "" : "s"}` : ""}`;
}

export const dayText = (ms: number): string => new Date(ms).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

/** The first signature on any of `HISTORY_CHAINS` where it sent something: the earliest one read. */
export async function earliestSigned(address: string, sent: readonly Sent[]): Promise<FirstSign | null> {
  const chains = HISTORY_CHAINS.filter((c) => (sent.find((s) => s.chain === c.name)?.count ?? 0n) > 0n);
  const found = await Promise.all(chains.map((c) => firstSigned(address, c).catch(() => null)));
  return found.reduce<FirstSign | null>((a, b) => (b !== null && (a === null || b.time < a.time) ? b : a), null);
}

/** The row that dates the exposure: the earliest chain read. */
export function sinceRow(first: FirstSign | null, now: number): Row {
  if (first === null) return row("Public since", "not checked: the chains' history could not be read", { tone: "warn" });
  const chain = first.chain ?? "Base";
  const what =
    first.how === "sent" ? "its first transaction" : first.how === "authorized" ? "an EIP-7702 authorization it signed, sent by another account" : "its first signature";
  return row("Public since", `${dayText(first.time)} on ${chain} (${ageText(first.time, now)}): ${what}, block ${first.block.toLocaleString("en-US")}`, {
    tone: "warn",
    ...(first.tx ? { href: chain === "Base" ? explorer.tx(first.tx) : `https://etherscan.io/tx/${first.tx}` } : {}),
  });
}

/** How many priced tokens the value row names before it says "+N more". */
export const TOP_TOKENS = 3;

/**
 * What sits at this address on Base, in dollars: ETH plus every PRICED ERC-20 (unpriced ones are
 * mostly unsolicited airdrops, see `priced`). Anything it could not read is said, and turns the row amber.
 */
export function heldRow(eth: bigint | null, ethPrice: number | null, tokens: readonly TokenBalance[] | null): Row {
  const parts: string[] = [];
  let total = 0;
  if (eth === null) parts.push("ETH not checked");
  else {
    const n = Number(eth) / 1e18;
    if (ethPrice !== null) total += n * ethPrice;
    parts.push(`${tokenAmount(eth, 18)} ETH${ethPrice !== null && eth > 0n ? ` (${usd(n * ethPrice)})` : ""}`);
  }
  if (tokens === null) parts.push("tokens not checked");
  else {
    const list = priced(tokens);
    for (const p of list) total += p.value;
    parts.push(...list.slice(0, TOP_TOKENS).map((p) => `${p.token.symbol} ${usd(p.value)}`));
    if (list.length > TOP_TOKENS) parts.push(`+${list.length - TOP_TOKENS} more priced`);
  }
  const unread = eth === null || tokens === null || ethPrice === null;
  return row("Held on Base", `${unread ? "at least " : ""}${usd(total)}: ${parts.join(", ")}`, unread ? { tone: "warn" } : {});
}

export function upgradeNote(control: Control): string {
  if (control.kind === "wallet" || control.kind === "delegated") {
    return "For long-term holdings, a fresh address that has never signed anything keeps its public key behind a hash. Wallets made from a recovery phrase have more options in Ethereum's proposed emergency plans than a bare private key.";
  }
  if (control.kind === "contract") return "Read the contract's own code to see who can move what it holds.";
  return "A smart wallet can swap its owners without moving its funds: the likely upgrade path once post-quantum signers ship through account abstraction.";
}

export async function keyCheck(text: string): Promise<Report> {
  const target = await resolveTarget(text, "Address");
  const address = target.address;
  const [kind, sent, balance, ethPrice, tokens] = await Promise.all([
    accountKind(address).catch(() => null),
    sentFrom(address),
    rpc("eth_getBalance", [address, "latest"]).then((v) => quantity(v, "the ETH balance")).catch(() => null),
    ethUsd(),
    tokenBalances(address).catch(() => null),
  ]);

  const body: Row[] = [];
  if (target.via) body.push(row("Name", `${target.via} resolves to this address`));
  let control: Control | null = null;
  if (kind === null) {
    body.push(row("What it is", "not checked: the account's code could not be read", { tone: "warn" }));
  } else {
    control = await controlOf(address, kind);
    body.push(whatRow(control));
    if (control.kind === "wallet" || control.kind === "delegated") {
      body.push(keyRow("Public key", sent));
      if (sent.some((s) => HISTORY_CHAINS.some((c) => c.name === s.chain) && (s.count ?? 0n) > 0n)) body.push(sinceRow(await earliestSigned(address, sent), Date.now()));
    }
    body.push(...(await ownerRows(control, address)));
  }
  body.push(heldRow(balance, ethPrice, tokens));

  const exposed = body.some((r) => r.tone === "warn");
  const verdict = exposed
    ? row("Key exposure", "exposed or not fully checked: see the amber lines. Nothing is confirmed broken.", { tone: "warn" })
    : row("Key exposure", "no exposure found on the chains checked. That is not a guarantee.", { tone: "ok" });

  return {
    title: `Key Check — ${address}`,
    rows: [verdict, row("Address", address, { href: explorer.address(address) }), ...body],
    notes: [
      "Nothing here means a key can be broken today. It shows which keys are already public, the ones first in line if elliptic-curve signatures ever fall, to a quantum computer or anything else.",
      "Not seen is not never: a key is also revealed by any off-chain signature (sign-in, permits, marketplace orders) and by transactions on chains not read here.",
      control ? upgradeNote(control) : "Try again when Base answers.",
      "Read only: no wallet connection, nothing signed. Anyone asking for your recovery phrase to make you quantum-safe is a scammer.",
    ],
    sources: ["Base (account code, owners, transaction count, ETH balance, past blocks via mainnet.base.org and drpc)", "Blockscout (token balances and prices)", "DexScreener (ETH price)", `${OTHER_CHAINS.map((c) => c.name).join(", ")} (transaction count, via publicnode)`],
    next: [{ label: "Its profile", command: `profile ${address}` }],
  };
}

/** Public wallets everyone knows, by the name each one goes by: the examples, and the card's name when no name resolves. */
export const KNOWN: Readonly<Record<string, string>> = {
  "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045": "vitalik.eth",
  "0x2211d1D0020DAEA8039E46Cf1367962070d77DA9": "jesse.base.eth",
  "0x000000000000000000000000000000000000dEaD": "the burn address",
};

export const keyCheckSkill: Skill = {
  id: "keycheck",
  title: "Key Check",
  summary: "Is this wallet's public key already on chain? Reads Base, Ethereum, OP and Arbitrum, and the owners behind a Safe or Coinbase Smart Wallet.",
  args: [{ name: "address", hint: "0x… or name.base.eth" }],
  // well-known public wallets (2026-12-03): checking someone else's wallet, with no connect, is what people share
  examples: Object.entries(KNOWN).map(([address, label]) => ({ label, args: [address] })),
  run: ([address = ""]) => keyCheck(address),
};
