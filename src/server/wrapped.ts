import { blockAt } from "@/skills/blocktime";
import { USDC, WETH } from "@/config/chain";
import { lureOf } from "@/skills/profile";
import { nameOf } from "@/skills/names";
import { KNOWN, keyCheck } from "@/skills/keycheck";
import type { Report } from "@/skills/types";
import { keyCard } from "@/features/panels/KeyShare";
import { ethDaily, kindFrom, padFrom, tradesOf, type EthDaily, type Origin, type Trades } from "@/server/trades";
import { TOKEN_KINDS } from "@/config/tokenKinds.generated";
import { CLANKER_ABI, CLANKER_FACTORY, COIN_TEMPLATES, DOPPLER_ABI, DOPPLER_AIRLOCK, ZORA_ABI, ZORA_FACTORY } from "@/config/launchpads";
import { decodeFunctionResult, encodeFunctionData } from "viem";
import { MULTICALL3, MULTICALL3_ABI } from "@/adapters/http/launchpad";
import { baseStocks } from "@/adapters/http/markets";

/**
 * Base Wrapped 2026 (the owner, 2026-12-03): one wallet's year on Base, as facts read from the chain.
 *
 * Built only after measuring (the owner's rule: research before building). No official Base or Coinbase
 * wrapped exists; the generic ones count transactions on six chains. This one reads Base alone and adds
 * what only this app reads: the fake tokens sent to the wallet (address poisoning, `lureOf`), and whether
 * its public key is on chain (Key Check).
 *
 * The year's transfers come from Alchemy's `alchemy_getAssetTransfers` (ALCHEMY_API_KEY, server-only,
 * hard rule 14), because Blockscout answered a Cloudflare challenge to this machine and a 403 to Vercel.
 * MEASURED 2026-12-03 with the key: vitalik.eth's 4,055 transfers of 2026 took 5 requests and 3.0 s; a
 * system address passed 61,000 and was cut at the page cap, so a cut count is said as a floor, never as
 * the whole. Every fact that could not be read is `null` and is drawn as "not read" (rule 12).
 */

/** The first block of 2026, and of 2027: arithmetic on Base's two block times. 40,218,127 MEASURED by bisection. */
export const YEAR = 2026;
export const YEAR_START = blockAt(Date.UTC(YEAR, 0, 1) / 1000);
export const YEAR_END = blockAt(Date.UTC(YEAR + 1, 0, 1) / 1000) - 1;
/**
 * pages of 1,000 per direction. MEASURED 2026-12-04: a page costs about 0.5 s, so a heavy trader's whole year
 * (0xF703…A5D4: 24,031 out, 22,105 in) reads in 11 s and 15 s, far cheaper than one receipt per trade
 */
export const PAGE_CAP = 40;
/**
 * pages of incoming transfers: fewer, because airdrops fill this side (MEASURED 2026-12-03: jesse.base.eth's 20
 * pages ended on 16 january and took most of a minute), and a trade's arrivals are read another way when it is cut
 */
export const IN_PAGE_CAP = 40;
/** incoming pages always read before judging whether the rest of the year is worth paging through */
export const IN_PAGE_PROBE = 6;

/**
 * Whether to read another incoming page: always for the first few; after that only while the pages read so far
 * say the whole year fits in `IN_PAGE_CAP`. MEASURED 2026-12-04: a heavy trader's 22 pages cover its year (15 s), an
 * airdropped wallet's 6 pages reach 16 january and would need over 100, so it goes to receipts at once instead.
 */
export function inPages(now: number): (pages: number, read: readonly Transfer[]) => boolean {
  const start = Date.UTC(YEAR, 0, 1);
  const span = Math.min(now, Date.UTC(YEAR + 1, 0, 1)) - start;
  return (pages, read) => {
    if (pages < IN_PAGE_PROBE) return true;
    if (pages >= IN_PAGE_CAP) return false;
    const last = Date.parse(lastAt(read));
    const covered = Number.isFinite(last) ? (last - start) / span : 0;
    // a trader's early pages run ahead of its year (MEASURED: 6 pages reached 20 feb, projecting 42 for 22 real); an
    // airdropped wallet's do not move at all (6 reached 5 january, projecting 400), so the bar is twice the cap
    return covered > 0 && pages / covered <= 2 * IN_PAGE_CAP;
  };
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

export type Transfer = {
  readonly hash: string;
  readonly from: string;
  readonly to: string | null;
  readonly category: string;
  readonly asset: string | null;
  readonly token: string | null;
  /** ISO time of its block */
  readonly at: string | null;
  /** the amount in whole units, as Alchemy reports it; null for an NFT or an unread amount */
  readonly value: number | null;
};

export type Wrapped = {
  readonly address: string;
  /** a Basename that resolves back to this address, else null */
  readonly name: string | null;
  /** transactions the wallet signed this year (its nonce moved), or null for a contract wallet or an unread nonce */
  readonly signed: number | null;
  /** transfers out (ETH, tokens, NFTs) */
  readonly sent: number;
  /** transfers in, lures excluded */
  readonly received: number;
  /** a page cap was reached: the counts are floors */
  readonly capped: boolean;
  /** fake tokens sent to it: look-alike names, or ETH/USDC/WETH at the wrong contract */
  readonly lures: number;
  readonly busiestMonth: string | null;
  readonly busiestCount: number;
  /** the first day it moved anything this year: "12 jan" */
  readonly firstMove: string | null;
  /** the token it moved most, lures excluded */
  readonly topToken: string | null;
  /** distinct addresses it sent to */
  readonly counterparties: number;
  /** NFTs it sent: received ones are not counted, anyone can airdrop one */
  readonly nfts: number;
  /** ETH it sent and received (native transfers), in ETH */
  readonly ethMoved: number;
  /** USDC it sent and received (Circle's contract only), in dollars */
  readonly usdcMoved: number;
  /** distinct tokens it moved (lures excluded): "aped into 37 tokens" */
  readonly tokens: number;
  /** the UTC hour it sent most from, 0..23, or null */
  readonly peakHour: number | null;
  /** the most consecutive UTC days it sent something */
  readonly streak: number;
  /** coins it launched through this app's launchpad, all time; null when the index could not be read */
  readonly launched: number | null;
  /** its public key: on chain, hidden, or not read */
  readonly key: "on chain" | "hidden" | null;
  /** "6 months" when the key is on chain and its age was read */
  readonly keyAge: string | null;
  /** "top N%" of wallets that sent anything on Base this year, by transactions signed; null when not ranked */
  readonly top: number | null;
  /** its swaps: realized profit, hold time, best multiple; null when ETH's price could not be read */
  readonly trades: (Trades & { readonly through: string | null }) | null;
  readonly persona: string;
  readonly why: string;
};

export type Call = (method: string, params: readonly unknown[]) => Promise<unknown>;
/** Many contracts' code in one request (a JSON-RPC batch); a code that was not read is absent. */
export type Codes = (addresses: readonly string[]) => Promise<ReadonlyMap<string, string>>;

export type WrappedDeps = {
  /** Alchemy's Base JSON-RPC: transfers and the nonce at a past block */
  readonly call: Call;
  readonly name?: (address: string) => Promise<string | null>;
  readonly key?: (address: string) => Promise<Report>;
  /** coins this address launched here (the launchpad index) */
  readonly launched?: (address: string) => Promise<number | null>;
  /** the block the year is read up to: `latest` before the year ends */
  readonly latest?: () => Promise<number>;
  /** ETH's daily price for the year */
  readonly eth?: () => Promise<EthDaily>;
  /** contract code in batches, for which template a coin was cloned from */
  readonly codes?: Codes;
  /** many reads of one method at once (receipts, token metadata); without it they are asked one by one */
  readonly batch?: Batch;
  /** Coinbase's tokenized stocks on Base, lowercase addresses */
  readonly stocks?: () => Promise<ReadonlySet<string>>;
};

/**
 * How a wallet's 2026 compares: the share of wallets that SENT at least one transaction on Base in 2026 and
 * signed FEWER than `x`. MEASURED 2026-12-03 through Alchemy: 2,014 senders drawn from 1,500 random blocks of
 * 2026 (blocks 40,218,127 to 65,514,455), each one's nonce at the year's start and at the head; a draw by
 * transaction favours busy wallets, so each is weighted 1/its count. A smaller run (258) agreed within a few
 * points. Only plain wallets (EOA, EIP-7702) have a nonce that counts their own signatures, so only they rank.
 */
export const PERCENTILES: readonly (readonly [number, number])[] = [
  [1, 0], [2, 63.9], [5, 87.4], [10, 92], [20, 95.6], [50, 97.5], [100, 98.6], [200, 99.1], [500, 99.6], [1000, 99.8], [5000, 99.9],
];

/** "top N%" for a count signed this year, rounded UP (never flattering); null when it is not in the top half. */
export function topShare(signed: number | null): number | null {
  if (signed === null || signed < 1) return null;
  let fewer = PERCENTILES[PERCENTILES.length - 1]![1];
  for (let k = 1; k < PERCENTILES.length; k++) {
    const [x1, p1] = PERCENTILES[k]!;
    if (signed < x1) {
      const [x0, p0] = PERCENTILES[k - 1]!;
      fewer = p0 + ((p1 - p0) * Math.log(signed / x0)) / Math.log(x1 / x0);
      break;
    }
  }
  const top = Math.max(0.1, 100 - fewer);
  if (top > 50) return null;
  return top < 1 ? Math.ceil(top * 10) / 10 : Math.ceil(top);
}

/** Every persona the card can name, in the order it is decided. */
export const WRAPPED_PERSONAS = ["the launcher", "the machine", "the collector", "the connector", "the regular", "the visitor", "the vault", "the ghost"] as const;

/** Alchemy's JSON-RPC as a `Call`, for a key. Errors carry the method, never the URL (it holds the key). */
export function alchemy(key: string, fetchImpl: typeof fetch = fetch): Call {
  const url = `https://base-mainnet.g.alchemy.com/v2/${key}`;
  return async (method, params) => {
    const ask = () => fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    let r = await ask();
    // a burst is answered 429 (MEASURED 2026-12-03, receipts read in parallel): wait and ask twice more
    // a heavy wallet's pages share the second with its receipts: up to six waits, about 13 s in all
    for (let n = 1; r.status === 429 && n <= 6; n++) {
      await new Promise((done) => setTimeout(done, n * 600));
      r = await ask();
    }
    if (!r.ok) throw new Error(`Alchemy answered ${r.status} to ${method}`);
    const j = (await r.json()) as { result?: unknown; error?: { message?: string } };
    if (j.error) throw new Error(`Alchemy refused ${method}: ${j.error.message ?? "no reason given"}`);
    return j.result;
  };
}

/** One method asked many times: answers in order, `undefined` where no answer came. */
export type Batch = (method: string, params: readonly (readonly unknown[])[]) => Promise<unknown[]>;

/**
 * JSON-RPC batches of `size`, `lanes` at a time; an item the node refused for rate (it answers 429 per ITEM inside
 * a batch, MEASURED 2026-12-04: about half of 3,000 receipts) is asked again, up to four more rounds.
 */
export function alchemyBatch(key: string, fetchImpl: typeof fetch = fetch, size = 50, lanes = 3): Batch {
  const url = `https://base-mainnet.g.alchemy.com/v2/${key}`;
  return async (method, params) => {
    const out: unknown[] = new Array(params.length).fill(undefined);
    let todo = params.map((_, k) => k);
    for (let round = 0; round < 5 && todo.length > 0; round++) {
      if (round > 0) await new Promise((done) => setTimeout(done, round * 700));
      const parts: number[][] = [];
      for (let i = 0; i < todo.length; i += size) parts.push(todo.slice(i, i + size));
      const missed: number[] = [];
      for (let i = 0; i < parts.length; i += lanes) {
        await Promise.all(parts.slice(i, i + lanes).map(async (part) => {
          const body = JSON.stringify(part.map((k) => ({ jsonrpc: "2.0", id: k, method, params: params[k] })));
          const r = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" }, body }).catch(() => null);
          const answers = r?.ok ? ((await r.json().catch(() => null)) as { id?: unknown; result?: unknown; error?: { code?: unknown } }[] | null) : null;
          const got = new Set<number>();
          for (const a of Array.isArray(answers) ? answers : []) {
            if (typeof a.id !== "number") continue;
            if (a.error) {
              if (a.error.code !== 429) got.add(a.id);
              continue;
            }
            out[a.id] = a.result;
            got.add(a.id);
          }
          for (const k of part) if (!got.has(k)) missed.push(k);
        }));
      }
      todo = missed;
    }
    return out;
  };
}

/** `eth_getCode` for many addresses through one `Batch`. */
export function codesFrom(batch: Batch): Codes {
  return async (addresses) => {
    const answers = await batch("eth_getCode", addresses.map((a) => [a, "latest"]));
    const out = new Map<string, string>();
    answers.forEach((a, k) => {
      if (typeof a === "string") out.set(addresses[k]!.toLowerCase(), a);
    });
    return out;
  };
}


/** The launchpad a coin's code shows: an EIP-1167 clone of a known template, or a B20 (Base's precompile, code 0xef). */
export function originOfCode(code: string): Origin | null {
  const c = code.toLowerCase();
  if (c === "0xef") return { pad: "b20", kind: null };
  const m = /^0x363d3d373d3d3d363d73([0-9a-f]{40})5af4/.exec(c);
  const t = m ? COIN_TEMPLATES[`0x${m[1]}`] : undefined;
  return t ? { pad: t.pad, kind: t.kind } : null;
}

const hex = (n: number) => `0x${n.toString(16)}`;

/** One page of Alchemy's answer, as transfers; anything malformed is dropped by field, never invented. */
export function parseTransfers(result: unknown): { transfers: Transfer[]; pageKey: string | null } {
  const r = (result ?? {}) as { transfers?: unknown; pageKey?: unknown };
  const list = Array.isArray(r.transfers) ? r.transfers : [];
  const transfers = list.flatMap((t): Transfer[] => {
    const x = t as Record<string, unknown>;
    if (typeof x.hash !== "string" || typeof x.from !== "string") return [];
    const raw = x.rawContract as Record<string, unknown> | undefined;
    const meta = x.metadata as Record<string, unknown> | undefined;
    return [{
      hash: x.hash,
      from: x.from.toLowerCase(),
      to: typeof x.to === "string" ? x.to.toLowerCase() : null,
      category: typeof x.category === "string" ? x.category : "",
      asset: typeof x.asset === "string" ? x.asset : null,
      token: typeof raw?.address === "string" ? raw.address.toLowerCase() : null,
      at: typeof meta?.blockTimestamp === "string" ? meta.blockTimestamp : null,
      value: typeof x.value === "number" && Number.isFinite(x.value) ? x.value : null,
    }];
  });
  return { transfers, pageKey: typeof r.pageKey === "string" ? r.pageKey : null };
}

/** Every transfer of the year in one direction, up to the page cap. */
export async function transfersOf(
  call: Call,
  address: string,
  dir: "fromAddress" | "toAddress",
  toBlock: number,
  only: Record<string, unknown> = { category: ["external", "internal", "erc20", "erc721", "erc1155"] },
  cap: number | ((pages: number, read: readonly Transfer[]) => boolean) = PAGE_CAP,
): Promise<{ transfers: Transfer[]; capped: boolean }> {
  const out: Transfer[] = [];
  let pageKey: string | null = null;
  const more = typeof cap === "number" ? (pages: number) => pages < cap : cap;
  for (let page = 0; more(page, out); page++) {
    const res = parseTransfers(
      await call("alchemy_getAssetTransfers", [{
        fromBlock: hex(YEAR_START),
        toBlock: hex(toBlock),
        [dir]: address,
        ...only,
        withMetadata: true,
        excludeZeroValue: false,
        maxCount: "0x3e8",
        ...(pageKey ? { pageKey } : {}),
      }]),
    );
    out.push(...res.transfers);
    pageKey = res.pageKey;
    if (!pageKey) return { transfers: out, capped: false };
  }
  return { transfers: out, capped: true };
}

/** The wallet's nonce at a block, or null when it could not be read. */
async function nonceAt(call: Call, address: string, block: number): Promise<number | null> {
  try {
    return Number(BigInt(String(await call("eth_getTransactionCount", [address, hex(block)]))));
  } catch {
    return null;
  }
}

/** Transactions signed this year: the nonce's move. Null for a contract (its code makes the nonce a different count). */
async function signedIn(call: Call, address: string, toBlock: number): Promise<number | null> {
  let code: unknown;
  try {
    code = await call("eth_getCode", [address, hex(toBlock)]);
  } catch {
    return null;
  }
  // an EIP-7702 wallet is still a wallet: 0xef0100 + its delegate
  if (typeof code !== "string" || (code !== "0x" && !code.startsWith("0xef0100"))) return null;
  const [a, b] = await Promise.all([nonceAt(call, address, YEAR_START - 1), nonceAt(call, address, toBlock)]);
  return a === null || b === null ? null : b - a;
}

const lured = (t: Transfer) => t.category === "erc20" && lureOf(t.asset ?? "", t.token ?? "") !== null;

/**
 * The persona: the first rule the year's facts satisfy. The thresholds follow `PERCENTILES`: 64% of wallets
 * that sent anything signed ONE transaction all year, so 20 is already the top 5% ("the regular").
 */
export function personaOf(f: { signed: number | null; sent: number; received: number; nfts: number; counterparties: number; launched: number | null }): { persona: string; why: string } {
  const moves = Math.max(f.signed ?? 0, f.sent);
  if ((f.launched ?? 0) > 0) return { persona: "the launcher", why: "made a coin. most people only buy them." };
  if (moves >= 1000) return { persona: "the machine", why: "more transactions than days. touch grass." };
  if (f.nfts >= 20) return { persona: "the collector", why: "jpegs in, jpegs out, all year." };
  if (f.counterparties >= 100) return { persona: "the connector", why: "a hundred addresses got paid." };
  if (moves >= 20) return { persona: "the regular", why: "showed up. kept showing up." };
  if (moves >= 1) return { persona: "the visitor", why: "came by. clicked a few things." };
  if (f.received > 0) return { persona: "the vault", why: "lets money in. never lets it out." };
  return { persona: "the ghost", why: "not one move all year. respect." };
}

/** The year's facts, from the transfers both ways. Pure, so it is tested on captures. */
export function summarize(address: string, sent: readonly Transfer[], got: readonly Transfer[]) {
  const me = address.toLowerCase();
  const lures = got.filter(lured);
  const real = got.filter((t) => !lured(t));
  const months = new Map<number, number>();
  for (const t of sent.length > 0 ? sent : real) {
    const m = t.at ? new Date(t.at).getUTCMonth() : NaN;
    if (!Number.isNaN(m)) months.set(m, (months.get(m) ?? 0) + 1);
  }
  const busiest = [...months.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  const first = sent.map((t) => t.at).filter((a): a is string => a !== null).sort()[0];
  const tokens = new Map<string, number>();
  for (const t of [...sent, ...real]) {
    if (t.category !== "erc20" || !t.asset || /[^\x20-\x7e]/.test(t.asset)) continue;
    tokens.set(t.asset, (tokens.get(t.asset) ?? 0) + 1);
  }
  const top = [...tokens.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  const both = [...sent, ...real];
  const sum = (ts: readonly Transfer[]) => ts.reduce((a, t) => a + (t.value ?? 0), 0);
  const hours = new Map<number, number>();
  const days = new Set<number>();
  for (const t of sent) {
    if (!t.at) continue;
    const d = new Date(t.at);
    hours.set(d.getUTCHours(), (hours.get(d.getUTCHours()) ?? 0) + 1);
    days.add(Math.floor(d.getTime() / 86_400_000));
  }
  const peak = [...hours.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  let streak = 0;
  for (const d of days) {
    if (days.has(d - 1)) continue;
    let run = 1;
    while (days.has(d + run)) run++;
    streak = Math.max(streak, run);
  }
  return {
    sent: new Set(sent.map((t) => t.hash)).size,
    received: new Set(real.map((t) => t.hash)).size,
    lures: new Set(lures.map((t) => t.token ?? t.hash)).size,
    busiestMonth: busiest ? MONTHS[busiest[0]]! : null,
    busiestCount: busiest ? busiest[1] : 0,
    firstMove: first ? new Date(first).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).toLowerCase() : null,
    topToken: top ? top[0] : null,
    counterparties: new Set(sent.map((t) => t.to).filter((t): t is string => t !== null && t !== me)).size,
    // NFTs it moved itself: anyone can airdrop one to a wallet, and most received ones are spam (MEASURED: 470 on vitalik.eth)
    nfts: sent.filter((t) => t.category === "erc721" || t.category === "erc1155").length,
    ethMoved: sum(both.filter((t) => t.category === "external" && t.asset === "ETH")),
    usdcMoved: sum(both.filter((t) => t.category === "erc20" && t.token === USDC.address.toLowerCase())),
    tokens: tokens.size,
    peakHour: peak ? peak[0] : null,
    streak,
  };
}

/** The key's state from a Key Check, or nulls when the check could not finish. */
export function keyOf(report: Report | null): { key: Wrapped["key"]; keyAge: string | null } {
  const c = report ? keyCard(report) : null;
  if (!c || c.headline === "NOT FULLY CHECKED") return { key: null, keyAge: null };
  if (c.headline === "KEY HIDDEN") return { key: "hidden", keyAge: null };
  return { key: "on chain", keyAge: /\d/.test(c.hero) && !/passkey|owner/.test(c.hero) ? c.hero : null };
}

const settle = <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

/** One wallet's 2026 on Base. The transfers must be read; everything else may come back unread. */
export async function wrappedOf(address: string, deps: WrappedDeps): Promise<Wrapped> {
  // a future block is refused by the node, so the year is read up to the chain's head until it ends
  const head = deps.latest ? await deps.latest() : Number(BigInt(String(await deps.call("eth_blockNumber", []))));
  const toBlock = Math.min(YEAR_END, head);
  const [out, inn, signed, name, report, launched, eth, stocks] = await Promise.all([
    transfersOf(deps.call, address, "fromAddress", toBlock),
    transfersOf(deps.call, address, "toAddress", toBlock, undefined, inPages(Date.now())),
    signedIn(deps.call, address, toBlock),
    settle((deps.name ?? defaultName)(address)),
    settle((deps.key ?? keyCheck)(address)),
    settle(deps.launched ? deps.launched(address) : Promise.resolve(null)),
    settle((deps.eth ?? (() => ethDaily(YEAR)))()),
    settle((deps.stocks ?? defaultStocks)()),
  ]);
  // a capped direction stops at a different day than the other, which would pair a sale with no buy (or a buy
  // with no sale); so a capped year's trades are read only up to the earlier of the two last days, and say so
  // the incoming pages that WERE read stand; receipts are read only for payments after the last of them
  const tail = inn.capped ? await tradeArrivals(deps.call, address, toBlock, out.transfers, lastAt(inn.transfers), deps.batch) : null;
  const got = tail ? { transfers: [...inn.transfers, ...tail.transfers], capped: tail.capped } : { transfers: inn.transfers, capped: false };
  const capped = out.capped || got.capped;
  const through = capped ? [lastAt(out.transfers), lastAt(got.transfers)].sort()[0]! : null;
  const upTo = (ts: readonly Transfer[]) => (through === null ? ts : ts.filter((t) => t.at !== null && t.at <= through));
  const pads = await launchpadOf(deps.call, [...out.transfers, ...got.transfers], stocks ?? new Set(), deps.codes);
  const trades = eth ? { ...tradesOf(address, upTo(out.transfers), upTo(got.transfers), eth, kindFrom(stocks ?? new Set(), TOKEN_KINDS, pads), YEAR, padFrom(pads)), through: through ? through.slice(0, 10) : null } : null;
  const s = summarize(address, out.transfers, inn.transfers);
  const facts = { signed, ...s, launched };
  return { address, name: name ?? KNOWN[address] ?? null, top: topShare(signed), capped: out.capped || inn.capped, ...facts, ...keyOf(report), trades, ...personaOf(facts) };
}

const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
/** receipts read for a wallet whose incoming transfers ran past the cap */
export const RECEIPT_CAP = 600;

/**
 * What a trade brought in, for a wallet whose incoming transfers ran past the page cap. MEASURED 2026-12-03 on
 * jesse.base.eth: airdropped coins filled all 20 pages by 16 january, so the year's trades stopped there. A trade's
 * arrivals are found another way: the base side (ETH, WETH, USDC) asked for by itself, which no airdrop fills,
 * and the coin a payment bought read from that payment's own receipt.
 */
export async function tradeArrivals(call: Call, address: string, toBlock: number, sent: readonly Transfer[], after: string | null = null, batch?: Batch): Promise<{ transfers: Transfer[]; capped: boolean }> {
  const many: Batch = batch ?? (async (method, params) => {
    const out: unknown[] = [];
    for (let i = 0; i < params.length; i += 15) out.push(...(await Promise.all(params.slice(i, i + 15).map((p) => call(method, p).catch(() => undefined)))));
    return out;
  });
  const me = address.toLowerCase();
  const [eth, erc] = await Promise.all([
    transfersOf(call, address, "toAddress", toBlock, { category: ["external", "internal"] }),
    transfersOf(call, address, "toAddress", toBlock, { category: ["erc20"], contractAddresses: [USDC.address, WETH.address] }),
  ]);
  const paid = new Map<string, string>();
  for (const t of sent) {
    const base = t.category === "external" || t.category === "internal" || t.token === USDC.address.toLowerCase() || t.token === WETH.address.toLowerCase();
    if (base && t.at && (after === null || t.at > after) && !paid.has(t.hash)) paid.set(t.hash, t.at);
  }
  const hashes = [...paid.keys()].slice(0, RECEIPT_CAP);
  const pad = `0x${me.slice(2).padStart(64, "0")}`;
  const receipts = await many("eth_getTransactionReceipt", hashes.map((h) => [h]));
  const found: { hash: string; from: string; token: string; data: string }[] = [];
  receipts.forEach((receipt, k) => {
    const logs = ((receipt ?? {}) as { logs?: unknown }).logs;
    for (const l of Array.isArray(logs) ? logs : []) {
      const log = l as { address?: unknown; topics?: unknown; data?: unknown };
      const topics = Array.isArray(log.topics) ? log.topics.map((x) => String(x).toLowerCase()) : [];
      if (topics.length !== 3 || topics[0] !== TRANSFER_TOPIC || topics[2] !== pad || typeof log.address !== "string" || typeof log.data !== "string") continue;
      const token = log.address.toLowerCase();
      if (token === USDC.address.toLowerCase() || token === WETH.address.toLowerCase()) continue;
      found.push({ hash: hashes[k]!, from: `0x${topics[1]!.slice(26)}`, token, data: log.data });
    }
  });
  // each coin's symbol and decimals asked once, all together
  const tokens = [...new Set(found.map((f) => f.token))];
  const metas = await many("alchemy_getTokenMetadata", tokens.map((t) => [t]));
  const meta = new Map(tokens.map((t, k) => {
    const r = (metas[k] ?? {}) as { symbol?: unknown; decimals?: unknown };
    return [t, { symbol: typeof r.symbol === "string" ? r.symbol : null, decimals: typeof r.decimals === "number" ? r.decimals : null }] as const;
  }));
  const coins: Transfer[] = [];
  for (const f of found) {
    const { symbol, decimals } = meta.get(f.token)!;
    if (decimals === null) continue;
    let raw: bigint;
    try {
      raw = BigInt(f.data === "0x" ? "0x0" : f.data);
    } catch {
      continue;
    }
    coins.push({ hash: f.hash, from: f.from, to: me, category: "erc20", asset: symbol, token: f.token, at: paid.get(f.hash)!, value: Number(raw) / 10 ** decimals });
  }
  // past the receipt cap, the base side is cut at the last payment read, so a sale is never left without its buy
  const stop = paid.size > RECEIPT_CAP ? paid.get(hashes[hashes.length - 1]!)! : null;
  const base = [...eth.transfers, ...erc.transfers].filter((t) => t.at !== null && (after === null || t.at > after) && (stop === null || t.at <= stop));
  return { transfers: [...base, ...coins], capped: eth.capped || erc.capped || stop !== null };
}

/** tokens asked about their launchpad, the most traded first */
export const LAUNCHPAD_CAP = 200;

/**
 * A coin's launchpad never changes, so what was read stays for every later wrap on this instance: popular coins
 * are shared by many wallets, and each one read costs a code read and three factory calls.
 */
const ORIGINS = new Map<string, Origin | null>();

/**
 * Which coins came from Zora or Clanker, asked of each launchpad's own record (config/launchpads.ts). MEASURED
 * 2026-12-03 on jesse.base.eth: 56 of the first 60 coins in "other" were EIP-1167 clones of Zora's
 * `ContentCoin` (Sourcify), one coin per post. A read that fails leaves the coin in "other", never guessed.
 */
export async function launchpadOf(call: Call, transfers: readonly Transfer[], stocks: ReadonlySet<string>, codes?: Codes): Promise<Map<string, Origin>> {
  const seen = new Map<string, number>();
  for (const t of transfers) if (t.category === "erc20" && t.token && !TOKEN_KINDS.has(t.token) && !stocks.has(t.token)) seen.set(t.token, (seen.get(t.token) ?? 0) + 1);
  const all = [...seen.entries()].sort((a, b) => b[1] - a[1]).slice(0, LAUNCHPAD_CAP).map(([t]) => t as `0x${string}`);
  const out = new Map<string, Origin>();
  for (const t of all) {
    const o = ORIGINS.get(t);
    if (o) out.set(t, o);
  }
  const tokens = all.filter((t) => !ORIGINS.has(t));
  const asked = new Set<string>();
  // the template first: one batch of code reads says Zora creator coins, Virtuals agents and B20s outright
  const code = codes ? await codes(tokens).catch(() => new Map<string, string>()) : new Map<string, string>();
  for (const t of tokens) {
    const o = code.has(t) ? originOfCode(code.get(t)!) : null;
    if (o) out.set(t, o);
  }
  // one Multicall3 call per 100 coins, both launchpads asked in it: one call each blew Alchemy's rate (MEASURED
  // 2026-12-03, 429s and a 90 s read for jesse.base.eth)
  // the parts asked side by side: one at a time, MEASURED 2026-12-04, they took 12 s of a 32 s wrap
  const rest = tokens.filter((t) => !out.has(t));
  const parts: `0x${string}`[][] = [];
  for (let i = 0; i < rest.length; i += 100) parts.push(rest.slice(i, i + 100) as `0x${string}`[]);
  await Promise.all(parts.map(async (part) => {
    const calls = part.flatMap((token) => [
      { target: ZORA_FACTORY as `0x${string}`, allowFailure: true, callData: encodeFunctionData({ abi: ZORA_ABI, functionName: "getVersionForDeployedCoin", args: [token] }) },
      { target: CLANKER_FACTORY as `0x${string}`, allowFailure: true, callData: encodeFunctionData({ abi: CLANKER_ABI, functionName: "deploymentInfoForToken", args: [token] }) },
      { target: DOPPLER_AIRLOCK as `0x${string}`, allowFailure: true, callData: encodeFunctionData({ abi: DOPPLER_ABI, functionName: "getAssetData", args: [token] }) },
    ]);
    let raw: string;
    try {
      raw = String(await call("eth_call", [{ to: MULTICALL3, data: encodeFunctionData({ abi: MULTICALL3_ABI, functionName: "aggregate3", args: [calls] }) }, "latest"]));
    } catch {
      return;
    }
    const results = decodeFunctionResult({ abi: MULTICALL3_ABI, functionName: "aggregate3", data: raw as `0x${string}` }) as readonly { success: boolean; returnData: `0x${string}` }[];
    for (const t of part) asked.add(t);
    part.forEach((token, j) => {
      const z = results[3 * j];
      const c = results[3 * j + 1];
      const d = results[3 * j + 2];
      if (z?.success && z.returnData.length >= 66 && BigInt(z.returnData.slice(0, 66)) > 0n) return void out.set(token, { pad: "zora", kind: "creator" });
      if (c?.success && c.returnData.length >= 2 + 64 * 3) {
        const [found] = decodeFunctionResult({ abi: CLANKER_ABI, functionName: "deploymentInfoForToken", data: c.returnData });
        if (found.toLowerCase() === token) return void out.set(token, { pad: "clanker", kind: null });
      }
      // the Airlock writes an asset's record only when it creates it: a set total supply is a Doppler launch
      if (d?.success && d.returnData.length >= 2 + 64 * 10) {
        const data = decodeFunctionResult({ abi: DOPPLER_ABI, functionName: "getAssetData", data: d.returnData }) as readonly unknown[];
        if (typeof data[8] === "bigint" && data[8] > 0n) out.set(token, { pad: "doppler", kind: null });
      }
    });
  }));
  // kept only what was fully read: a coin whose code or factories went unanswered is asked again next time
  for (const t of tokens) if (out.has(t) || (code.has(t) && asked.has(t))) ORIGINS.set(t, out.get(t) ?? null);
  return out;
}

const lastAt = (ts: readonly Transfer[]) => ts.reduce((a, t) => (t.at !== null && t.at > a ? t.at : a), "");

async function defaultStocks(): Promise<ReadonlySet<string>> {
  return new Set([...(await baseStocks()).values()].map((s) => s.address.toLowerCase()));
}

async function defaultName(address: string): Promise<string | null> {
  const n = await nameOf(address);
  return n.kind === "verified" ? n.name : null;
}

/** Coins an address launched here, from the launchpad index's own handler (no network hop). */
export function launchedFrom(index: (request: Request) => Promise<Response>, path: string): (address: string) => Promise<number | null> {
  return async (address) => {
    const r = await index(new Request(`https://index.local${path}/coins`, { headers: { "x-quadra": "1" } }));
    if (!r.ok) return null;
    const body = (await r.json()) as { coins?: { creator?: string }[] };
    if (!Array.isArray(body.coins)) return null;
    return body.coins.filter((c) => c.creator?.toLowerCase() === address.toLowerCase()).length;
  };
}
