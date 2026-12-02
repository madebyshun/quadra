import { privateKeyToAccount } from "viem/accounts";
import { executeBotCommand } from "@/lib/botEngine";
import { setRecipientData } from "@/lib/revenueShare";
import { withBuilderCode } from "@/lib/transact";
import { checkAddress } from "@/lib/address";
import { messageOf } from "@/lib/errors";
import { CONTRACTS } from "@/config/chain";
import { BRAND } from "@/brand";
import type { Store } from "@/server/indexStore";

/**
 * Launch for you (owner, 2026-12-02): "scanning a QR scares people". The app's own LAUNCH wallet signs the
 * launch on the server, then hands the coin's 80% creator fee to the wallet the person names with
 * `setCreatorRecipient`, or to the treasury when they name none. The person signs nothing and pays nothing.
 *
 * 🔴 This is the ONE place this repo holds a key (the owner's call, 2026-12-02). The key is a Vercel
 * environment variable (`LAUNCHER_PRIVATE_KEY`, hard rule 14), of a wallet made only for this and kept
 * nearly empty. It signs exactly two calls: the factory's `launch`, with no first buy, and
 * `setCreatorRecipient` for the coin it just launched. Nothing a request says can make it sign anything
 * else: the transactions are built here, from the bot's launch parser, and checked before signing.
 *
 * Limits, all before anything is signed: `SPONSOR_LIMITS.perKey` launches a day per fee wallet (or per IP
 * when none is named), `perDay` in all, and nothing below `minBalanceWei` in the launch wallet (MEASURED 2026-12-02: a launch cost 0.000004 ETH, so 0.0003 is a floor, not a budget).
 */

export const SPONSOR_LIMITS = { perKey: 3, perDay: 50, minBalanceWei: 300_000_000_000_000n } as const;
export const LEDGER_PATH = "sponsor/ledger.json";

type Hex = `0x${string}`;
export type Rpc = (method: string, params: unknown[]) => Promise<unknown>;
type Receipt = { readonly status: string; readonly blockNumber: string; readonly logs: readonly { readonly address: string }[] };

export type SponsorResult =
  | {
      readonly ok: true;
      readonly token: string;
      readonly name: string;
      readonly symbol: string;
      readonly pair: string;
      readonly feeRecipient: string;
      readonly feeToTreasury: boolean;
      readonly launchTx: string;
      readonly recipientTx: string;
      readonly block: number;
      readonly summary: string;
    }
  | { readonly ok: false; readonly status: number; readonly error: string };

/** One day's count, keyed by a hash so no IP is written down. */
type Ledger = { day: string; total: number; keys: Record<string, number> };

const day = (t: number) => new Date(t).toISOString().slice(0, 10);

async function hashOf(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`quadra-sponsor:${text}`)));
  return [...bytes.slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function readLedger(text: string | null, today: string): Ledger {
  try {
    const l = JSON.parse(text ?? "") as Ledger;
    if (l && l.day === today && typeof l.total === "number" && l.keys && typeof l.keys === "object") return l;
  } catch {
    /* absent or unreadable: a new day */
  }
  return { day: today, total: 0, keys: {} };
}

/** The fee wallet a person named: an address, the checksum checked when it carries one. */
export function feeWalletOf(value: string | undefined): { readonly address: string | null } | { readonly error: string } {
  const v = value?.trim() ?? "";
  if (v === "") return { address: null };
  const c = checkAddress(v);
  if (c.kind === "malformed" || c.kind === "mismatch") return { error: `The fee wallet ${v} is not usable: ${c.why}` };
  if (/^0x0{40}$/i.test(c.address)) return { error: "The fee wallet cannot be the zero address." };
  return { address: c.address };
}

export type SponsorDeps = {
  readonly key: string | undefined;
  readonly rpc: Rpc;
  readonly ledger: Store | null;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  /** the bot's launch builder; a test passes its own */
  readonly build?: typeof executeBotCommand;
};

const RECEIPT_TRIES = 60;

export function sponsor(deps: SponsorDeps) {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const build = deps.build ?? executeBotCommand;
  const hex = deps.key?.trim().replace(/^0x/, "") ?? "";
  const account = /^[0-9a-fA-F]{64}$/.test(hex) ? privateKeyToAccount(`0x${hex}`) : null;
  // one launch at a time per instance, so two never race for the same nonce
  let queue: Promise<unknown> = Promise.resolve();

  async function send(to: string, data: Hex, nonce: number): Promise<string> {
    const call = { from: account!.address, to, data, value: "0x0" };
    // the chain's own "no" stops it here, before a signature exists
    const gas = BigInt(String(await deps.rpc("eth_estimateGas", [call])));
    const [price, tip] = await Promise.all([deps.rpc("eth_gasPrice", []), deps.rpc("eth_maxPriorityFeePerGas", [])]);
    const signed = await account!.signTransaction({
      chainId: 8453,
      type: "eip1559",
      to: to as Hex,
      data,
      value: 0n,
      nonce,
      gas: (gas * 12n) / 10n,
      maxFeePerGas: BigInt(String(price)) * 2n,
      maxPriorityFeePerGas: BigInt(String(tip)),
    });
    return String(await deps.rpc("eth_sendRawTransaction", [signed]));
  }

  async function receipt(hash: string): Promise<Receipt> {
    for (let i = 0; i < RECEIPT_TRIES; i++) {
      const r = (await deps.rpc("eth_getTransactionReceipt", [hash]).catch(() => null)) as Receipt | null;
      if (r) return r;
      await sleep(1000);
    }
    throw new Error(`${hash} is still pending after a minute, not failed: check basescan.`);
  }

  async function launch(command: string, feeWallet: string | undefined, client: string): Promise<SponsorResult> {
    if (!account) return { ok: false, status: 503, error: "Launch for you waits on the launch wallet's key (LAUNCHER_PRIVATE_KEY on the server). Nothing was sent." };
    const fee = feeWalletOf(feeWallet);
    if ("error" in fee) return { ok: false, status: 400, error: fee.error };
    const treasury = CONTRACTS.treasury;
    if (!fee.address && !treasury) return { ok: false, status: 503, error: "No treasury is set, so a launch with no fee wallet has nowhere to send its fees. Nothing was sent." };
    const recipient = fee.address ?? treasury!;

    const built = await build({ command, account: account.address });
    if (!built.ok) return { ok: false, status: 400, error: built.error ?? built.summary };
    const data = (built.data ?? {}) as Record<string, unknown>;
    const txs = built.transactions ?? [];
    if (built.kind !== "launch" || txs.length !== 1) return { ok: false, status: 400, error: "Launch for you only launches a coin: say `launch <name> $<TICKER> with ETH` or `with <stock>c`." };
    if (data.firstBuyRaw !== "0" || BigInt(txs[0]!.value) !== 0n) return { ok: false, status: 400, error: "Launch for you cannot make a first buy: it launches with nothing bought. Buy on the coin's page once it is live." };
    const token = String(data.predictedToken);

    // limits, written before signing so a burst cannot slip past them
    const today = day(now());
    const ledger = readLedger(deps.ledger ? await deps.ledger.load() : null, today);
    const who = await hashOf(fee.address ? `fee:${fee.address}` : `ip:${client}`);
    if (ledger.total >= SPONSOR_LIMITS.perDay) return { ok: false, status: 429, error: `Launch for you has made its ${SPONSOR_LIMITS.perDay} launches today. Try tomorrow, or launch from your own wallet on the site.` };
    if ((ledger.keys[who] ?? 0) >= SPONSOR_LIMITS.perKey) return { ok: false, status: 429, error: `${SPONSOR_LIMITS.perKey} launches a day per ${fee.address ? "fee wallet" : "connection"}. Try tomorrow, or launch from your own wallet.` };
    const balance = BigInt(String(await deps.rpc("eth_getBalance", [account.address, "latest"])));
    if (balance < SPONSOR_LIMITS.minBalanceWei) return { ok: false, status: 503, error: "The launch wallet is out of gas money. Launch from your own wallet on the site for now. Nothing was sent." };
    ledger.total += 1;
    ledger.keys[who] = (ledger.keys[who] ?? 0) + 1;
    if (deps.ledger) await deps.ledger.save(JSON.stringify(ledger));

    const nonce = Number(BigInt(String(await deps.rpc("eth_getTransactionCount", [account.address, "pending"]))));
    const launchTx = await send(txs[0]!.to, txs[0]!.data as Hex, nonce);
    const r1 = await receipt(launchTx);
    if (r1.status !== "0x1") return { ok: false, status: 502, error: `The launch reverted on Base (${launchTx}). Nothing else was sent.` };
    if (!r1.logs.some((l) => l.address.toLowerCase() === token.toLowerCase())) return { ok: false, status: 502, error: `The launch confirmed (${launchTx}) but did not create ${token}. The fees were not moved.` };
    const recipientTx = await send(txs[0]!.to, withBuilderCode(setRecipientData(token, recipient) as Hex), nonce + 1);
    const r2 = await receipt(recipientTx);
    if (r2.status !== "0x1") return { ok: false, status: 502, error: `${token} is live, but handing its fees to ${recipient} reverted (${recipientTx}). They stay with the launch wallet until the owner moves them.` };
    const name = String(data.name);
    const symbol = String(data.symbol);
    const pair = String(data.pair);
    return {
      ok: true,
      token,
      name,
      symbol,
      pair,
      feeRecipient: recipient,
      feeToTreasury: !fee.address,
      launchTx,
      recipientTx,
      block: Number(r1.blockNumber),
      summary: `${name} ($${symbol}) is live on Base, paired with ${pair}: ${token}. ${fee.address ? `Its 80% creator fee goes to ${recipient}.` : `No fee wallet was named, so its creator fee goes to the ${BRAND.slug} treasury.`} Launched by ${BRAND.slug}'s launch wallet; you signed nothing.`,
    };
  }

  return {
    address: account?.address ?? null,
    launch: (command: string, feeWallet: string | undefined, client: string): Promise<SponsorResult> => {
      const run = queue.then(() => launch(command, feeWallet, client)).catch((e: unknown): SponsorResult => ({ ok: false, status: 502, error: `${messageOf(e)} Check basescan before trying again.` }));
      queue = run;
      return run;
    },
  };
}

export type Sponsor = ReturnType<typeof sponsor>;

const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type" };

export function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip")?.trim() || "unknown";
}

/** POST /api/launch `{ command, feeWallet? }`. */
export function sponsorHandler(s: Sponsor) {
  return async (request: Request): Promise<Response> => {
    const reply = (status: number, body: unknown) => new Response(JSON.stringify(body, null, 2), { status, headers: { "content-type": "application/json; charset=utf-8", ...CORS } });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (request.method !== "POST") return reply(405, { ok: false, error: "POST { command, feeWallet? }." });
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body.command !== "string") return reply(400, { ok: false, error: "POST { command, feeWallet? }." });
    const r = await s.launch(body.command, typeof body.feeWallet === "string" ? body.feeWallet : undefined, clientIp(request));
    return reply(r.ok ? 200 : r.status, r);
  };
}

/** The chain the launch wallet signs on: the owner's RPC first, then the public one. */
export function sponsorRpc(urls: readonly string[], fetchImpl: typeof fetch = fetch): Rpc {
  return async (method, params) => {
    let last: unknown = new Error("Base could not be reached.");
    for (const url of urls) {
      try {
        const res = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as { result?: unknown; error?: { message?: string } };
        if (body.error) throw Object.assign(new Error(body.error.message ?? "refused"), { refusal: true });
        return body.result;
      } catch (e) {
        if ((e as { refusal?: boolean }).refusal) throw e;
        last = e;
      }
    }
    throw last;
  };
}
