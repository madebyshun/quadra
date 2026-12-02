/**
 * The local signer's core: ask quadra.bot to build, simulate on Base, then hand each call to the user's own
 * wallet over WalletConnect and follow it to its receipt. No key is ever here: the wallet on the phone signs,
 * and this process only carries the WalletConnect session (a relay channel, not a wallet key).
 *
 * Everything that touches the network or the wallet is passed in (`Io`), so tests/quadraCli.test.ts runs
 * the whole flow with fakes.
 */

export const SITE = "https://quadracomputer.xyz";
export const BASE_ID = 8453;
export const RPCS = ["https://mainnet.base.org", "https://base.publicnode.com"] as const;

export type Tx = { readonly chainId: number; readonly to: string; readonly data?: string; readonly value: string; readonly description: string };
export type BotResult = {
  readonly ok: boolean;
  readonly kind: string;
  readonly summary: string;
  readonly data?: Record<string, unknown>;
  readonly transactions?: readonly Tx[];
  readonly error?: string;
  readonly compliance?: string;
};
export type Sim = { readonly kind: "ok" } | { readonly kind: "reverted"; readonly why: string } | { readonly kind: "unchecked"; readonly why: string };
export type Step = { readonly label: string; status: "queued" | "wallet" | "pending" | "confirmed" | "failed"; hash?: string; block?: number; why?: string };

export type Io = {
  readonly fetch: typeof fetch;
  /** asks the connected wallet; resolves with its answer (a tx hash for eth_sendTransaction) */
  readonly wallet: (method: string, params: unknown[]) => Promise<unknown>;
  readonly sleep: (ms: number) => Promise<void>;
  readonly now: () => number;
};

export async function rpc<T>(io: Pick<Io, "fetch">, method: string, params: unknown[]): Promise<T> {
  let last: unknown = null;
  for (const url of RPCS) {
    try {
      const res = await io.fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { result?: T; error?: { message?: string } };
      // the chain's own "no" is an answer, not an outage: asking another node gets the same one
      if (body.error) throw Object.assign(new Error(body.error.message ?? "refused"), { refusal: true });
      return body.result as T;
    } catch (e) {
      if ((e as { refusal?: boolean }).refusal) throw e;
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error("Base could not be reached");
}

/** quadra.bot builds it for the wallet that will sign. */
export async function build(io: Pick<Io, "fetch">, command: string, account: string | null): Promise<BotResult> {
  const res = await io.fetch(`${SITE}/api/bot`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ command, ...(account ? { account } : {}) }),
  });
  const body = (await res.json().catch(() => null)) as BotResult | null;
  if (!body || typeof body.summary !== "string") throw new Error(`quadra.bot answered HTTP ${res.status} with nothing readable`);
  return body;
}

export type Launched = { readonly ok: true; readonly token: string; readonly name: string; readonly symbol: string; readonly pair: string; readonly feeRecipient: string; readonly feeToTreasury: boolean; readonly launchTx: string; readonly recipientTx: string; readonly block: number; readonly summary: string };

/** Launch for you: quadra's launch wallet signs on the server; the fee goes to `feeWallet`, or the treasury. */
export async function launchForMe(io: Pick<Io, "fetch">, command: string, feeWallet: string | null): Promise<Launched> {
  const res = await io.fetch(`${SITE}/api/launch`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ command, ...(feeWallet ? { feeWallet } : {}) }),
  });
  const body = (await res.json().catch(() => null)) as (Launched | { ok: false; error?: string }) | null;
  if (!body) throw new Error(`quadra answered HTTP ${res.status} with nothing readable`);
  if (!body.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body;
}

/** Every call is simulated in one block before the wallet sees any of them. */
export async function simulate(io: Pick<Io, "fetch">, account: string, txs: readonly Tx[]): Promise<Sim> {
  try {
    const calls = txs.map((t) => ({ from: account, to: t.to, data: t.data ?? "0x", value: t.value }));
    const out = await rpc<{ calls: { status: string; error?: { message?: string } }[] }[]>(io, "eth_simulateV1", [{ blockStateCalls: [{ calls }], validation: false }, "latest"]);
    const results = out[0]?.calls ?? [];
    const bad = results.findIndex((c) => c.status !== "0x1");
    if (bad >= 0) return { kind: "reverted", why: `call ${bad + 1} (${txs[bad]?.description ?? "?"}) would revert${results[bad]?.error?.message ? `: ${results[bad]!.error!.message}` : ""}` };
    return { kind: "ok" };
  } catch (e) {
    if ((e as { refusal?: boolean }).refusal) return { kind: "reverted", why: (e as Error).message };
    return { kind: "unchecked", why: "base could not be asked to simulate; your wallet will still show each call" };
  }
}

/** A refusal before anything is asked of the wallet: only Base, only what was built. */
export function refuse(txs: readonly Tx[]): string | null {
  for (const t of txs) {
    if (t.chainId !== BASE_ID) return `${t.description} is for chain ${t.chainId}, not Base. nothing was sent.`;
    if (!/^0x[0-9a-fA-F]{40}$/.test(t.to)) return `${t.description} has no valid destination. nothing was sent.`;
  }
  return null;
}

export const RECEIPT_MS = 180_000;

async function receipt(io: Io, hash: string): Promise<{ status: string; blockNumber: string }> {
  const until = io.now() + RECEIPT_MS;
  while (io.now() < until) {
    const r = await rpc<{ status: string; blockNumber: string } | null>(io, "eth_getTransactionReceipt", [hash]).catch(() => null);
    if (r) return r;
    await io.sleep(1500);
  }
  throw Object.assign(new Error("still pending after 3 minutes, not failed: check basescan"), { slow: true });
}

/**
 * Sends each call in turn and follows it to its receipt; a later call is never asked for while an earlier
 * one is unconfirmed, and a revert stops the rest. `onStep` reports every change.
 */
export async function signAll(io: Io, account: string, txs: readonly Tx[], onStep: (steps: readonly Step[]) => void): Promise<readonly Step[]> {
  const steps: Step[] = txs.map((t) => ({ label: t.description, status: "queued" }));
  onStep(steps);
  for (const [i, t] of txs.entries()) {
    const step = steps[i]!;
    step.status = "wallet";
    onStep(steps);
    try {
      const hash = String(await io.wallet("eth_sendTransaction", [{ from: account, to: t.to, data: t.data ?? "0x", value: t.value }]));
      step.status = "pending";
      step.hash = hash;
      onStep(steps);
      const r = await receipt(io, hash);
      if (r.status !== "0x1") throw new Error("reverted on base. nothing after it was sent.");
      step.status = "confirmed";
      step.block = Number(r.blockNumber);
      onStep(steps);
    } catch (e) {
      step.status = "failed";
      step.why = (e as Error).message;
      onStep(steps);
      return steps;
    }
  }
  return steps;
}

// ── what a person reads ───────────────────────────────────────────────────────────

const LABELS: Record<string, string> = {
  name: "coin", symbol: "ticker", pair: "pair", fee: "fee", predictedToken: "token", priceUsd: "price",
  change24hPct: "24h", liquidityUsd: "liquidity", sell: "you pay", buy: "you get", asset: "asset", to: "to", amount: "amount",
};

export function rowsOf(r: BotResult): [string, string][] {
  const d = r.data ?? {};
  return Object.entries(LABELS)
    .filter(([k]) => d[k] !== undefined && d[k] !== null && typeof d[k] !== "object")
    .map(([k, label]) => [label, String(d[k])]);
}

export function eth(value: string): string {
  const wei = BigInt(value || "0");
  const whole = wei / 10n ** 18n;
  const frac = (wei % 10n ** 18n).toString().padStart(18, "0").slice(0, 6).replace(/0+$/, "");
  return `${whole}${frac ? `.${frac}` : ""} ETH`;
}

export const short = (a: string) => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

export function stepLine(s: Step, i: number): string {
  const state =
    s.status === "queued" ? "queued"
    : s.status === "wallet" ? "approve it in your wallet"
    : s.status === "pending" ? `sent ${short(s.hash ?? "")}, waiting for base`
    : s.status === "confirmed" ? `confirmed in block ${s.block} https://basescan.org/tx/${s.hash}`
    : `failed: ${s.why ?? "?"}`;
  return `${i + 1}. ${s.label} - ${state}`;
}
