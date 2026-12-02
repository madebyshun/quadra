/**
 * quadra.bot's signing card: an MCP App view (SEP-1865, protocol 2026-01-26) that Claude renders in a
 * sandboxed iframe under a `quadra_bot` result. It shows what the bot prepared, connects ANY WalletConnect
 * wallet by QR (or a phone wallet by deep link), simulates every call on Base, then asks the wallet to sign
 * them one at a time and follows each to its receipt. It holds no key: every signature is the wallet's.
 *
 * Built into ONE html string by `npm run build:app` (scripts/build-app.mjs) and served as the resource
 * `ui://quadra/sign` by src/server/mcpRemote.ts. Written against the host protocol by hand (postMessage
 * JSON-RPC 2.0: ui/initialize, ui/notifications/tool-input, ui/notifications/tool-result, tools/call,
 * ui/open-link, ui/notifications/size-changed) — the SDK needs zod 4, which conflicts with this repo.
 */
// first: an opaque-origin sandbox gets storage before WalletConnect looks for it
import { memoryKeyValue } from "./storage";
import SignClient from "@walletconnect/sign-client";
import QRCode from "qrcode";

type Tx = { readonly chainId: number; readonly to: string; readonly data?: string; readonly value: string; readonly description: string };
type BotResult = {
  readonly ok: boolean;
  readonly kind: string;
  readonly summary: string;
  readonly data?: Record<string, unknown>;
  readonly transactions?: readonly Tx[];
  readonly error?: string;
  readonly compliance?: string;
  readonly needsWallet?: boolean;
};
type Client = Awaited<ReturnType<typeof SignClient.init>>;
/** One WalletConnect session on Base: the client, its topic, and the account the wallet approved. */
type Provider = { readonly client: Client; readonly topic: string };

const PROJECT_ID = "__WC_PROJECT_ID__";
const SITE = "https://quadracomputer.xyz";
const RPCS = ["https://mainnet.base.org", "https://base.publicnode.com"];
const BASE_HEX = "0x2105";
const PROTOCOL = "2026-01-26";

// ── the host, over postMessage JSON-RPC ─────────────────────────────────────────

let nextId = 1;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

function hostRequest(method: string, params: unknown): Promise<unknown> {
  const id = nextId++;
  window.parent.postMessage({ jsonrpc: "2.0", id, method, params }, "*");
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    setTimeout(() => {
      if (pending.delete(id)) reject(new Error(`${method}: the host did not answer`));
    }, 60_000);
  });
}
function hostNotify(method: string, params: unknown = {}): void {
  window.parent.postMessage({ jsonrpc: "2.0", method, params }, "*");
}
const openLink = (url: string) => hostRequest("ui/open-link", { url }).catch(() => window.open(url, "_blank", "noopener"));

// ── state ───────────────────────────────────────────────────────────────────────

type Step = { label: string; status: "queued" | "wallet" | "pending" | "confirmed" | "failed"; hash?: string; block?: number; why?: string };
type Sim = { kind: "ok" } | { kind: "reverted"; why: string } | { kind: "unchecked"; why: string };

const S: {
  command: string | null;
  accountArg: string | null;
  result: BotResult | null;
  provider: Provider | null;
  uri: string | null;
  qr: string | null;
  account: string | null;
  onBase: boolean;
  phase: "waiting" | "ready" | "pairing" | "connected" | "rebuilding" | "signing" | "done" | "error";
  sim: Sim | null;
  steps: Step[];
  message: string | null;
  copied: boolean;
} = {
  command: null,
  accountArg: null,
  result: null,
  provider: null,
  uri: null,
  qr: null,
  account: null,
  onBase: true,
  phase: "waiting",
  sim: null,
  steps: [],
  message: null,
  copied: false,
};

// ── helpers ─────────────────────────────────────────────────────────────────────

const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const short = (a: string) => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);
const eth = (hex: string) => {
  const wei = BigInt(hex || "0x0");
  if (wei === 0n) return "0 ETH";
  const whole = wei / 10n ** 18n;
  const frac = (wei % 10n ** 18n).toString().padStart(18, "0").slice(0, 6).replace(/0+$/, "");
  return `${whole}${frac ? `.${frac}` : ""} ETH`;
};
const isMobile = () => /android|iphone|ipad|ipod/i.test(navigator.userAgent);

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  let last: unknown = null;
  for (const url of RPCS) {
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { result?: T; error?: { message?: string } };
      if (body.error) throw Object.assign(new Error(body.error.message ?? "refused"), { refusal: true });
      return body.result as T;
    } catch (e) {
      if ((e as { refusal?: boolean }).refusal) throw e;
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error("Base could not be reached");
}

function resultOf(params: { structuredContent?: unknown; content?: { type: string; text?: string }[] }): BotResult | null {
  const sc = params.structuredContent as BotResult | undefined;
  if (sc && typeof sc === "object" && "summary" in sc) return sc;
  const text = params.content?.find((c) => c.type === "text")?.text;
  if (!text) return null;
  try {
    const j = JSON.parse(text.slice(text.indexOf("{"))) as BotResult;
    return "summary" in j ? j : null;
  } catch {
    return null;
  }
}

// ── the chain: simulate, send, follow ───────────────────────────────────────────

async function simulate(account: string, txs: readonly Tx[]): Promise<Sim> {
  try {
    const calls = txs.map((t) => ({ from: account, to: t.to, data: t.data ?? "0x", value: t.value }));
    const out = await rpc<{ calls: { status: string; error?: { message?: string } }[] }[]>("eth_simulateV1", [{ blockStateCalls: [{ calls }], validation: false }, "latest"]);
    const bad = out[0]?.calls.findIndex((c) => c.status !== "0x1") ?? -1;
    if (bad >= 0) return { kind: "reverted", why: `call ${bad + 1} (${txs[bad]!.description}) would revert${out[0]!.calls[bad]!.error?.message ? `: ${out[0]!.calls[bad]!.error!.message}` : ""}` };
    return { kind: "ok" };
  } catch (e) {
    if ((e as { refusal?: boolean }).refusal) return { kind: "reverted", why: (e as Error).message };
    return { kind: "unchecked", why: "base could not be asked to simulate; your wallet will still show each call" };
  }
}

async function receipt(hash: string): Promise<{ status: string; blockNumber: string }> {
  const until = Date.now() + 180_000;
  while (Date.now() < until) {
    const r = await rpc<{ status: string; blockNumber: string } | null>("eth_getTransactionReceipt", [hash]).catch(() => null);
    if (r) return r;
    await new Promise((res) => setTimeout(res, 1500));
  }
  throw Object.assign(new Error("still pending after 3 minutes, not failed: check basescan"), { slow: true });
}

// ── wallet ──────────────────────────────────────────────────────────────────────

let clientPromise: Promise<Client> | null = null;
const clientOf = () =>
  (clientPromise ??= SignClient.init({
    projectId: PROJECT_ID,
    storage: memoryKeyValue as never,
    metadata: { name: "quadra.bot", description: "sign what quadra.bot prepared, in your own wallet", url: SITE, icons: [`${SITE}/brand/icon-512.png`] },
  }));

async function connect(): Promise<void> {
  S.phase = "pairing";
  S.message = null;
  render();
  try {
    const client = await clientOf();
    const { uri, approval } = await client.connect({
      optionalNamespaces: { eip155: { methods: ["eth_sendTransaction", "wallet_switchEthereumChain"], chains: ["eip155:8453"], events: ["accountsChanged", "chainChanged"] } },
    });
    if (uri) {
      S.uri = uri;
      S.qr = await QRCode.toDataURL(uri, { margin: 1, width: 224, color: { dark: "#24221e", light: "#fffdf6" } });
      render();
    }
    const session = await approval();
    const base = session.namespaces.eip155?.accounts.find((a) => a.startsWith("eip155:8453:")) ?? session.namespaces.eip155?.accounts[0];
    if (!base) throw new Error("the wallet approved no account");
    S.provider = { client, topic: session.topic };
    S.account = base.split(":")[2] ?? null;
    S.onBase = base.startsWith("eip155:8453:");
    S.uri = null;
    S.qr = null;
    await afterConnect();
  } catch (e) {
    S.phase = "error";
    S.message = `the wallet did not connect: ${(e as Error).message}`;
    render();
  }
}

const walletRequest = (p: Provider, method: string, params: unknown[]) =>
  p.client.request({ topic: p.topic, chainId: "eip155:8453", request: { method, params } });

/** A launch, swap or basket is built for ONE account: rebuild it for the wallet that will sign. */
async function afterConnect(): Promise<void> {
  const r = S.result;
  const built = typeof r?.data?.account === "string" ? (r.data.account as string) : S.accountArg;
  // built for nobody yet (asked without an address), or for another wallet: build it for the one that signs
  if (S.account && S.command && (r?.needsWallet || (built && built.toLowerCase() !== S.account.toLowerCase()))) {
    S.phase = "rebuilding";
    render();
    try {
      const out = (await hostRequest("tools/call", { name: "quadra_bot", arguments: { command: S.command, account: S.account } })) as {
        structuredContent?: unknown;
        content?: { type: string; text?: string }[];
      };
      const next = resultOf(out);
      if (!next || !next.ok) throw new Error(next?.error ?? "the bot did not rebuild it");
      S.result = next;
    } catch (e) {
      S.phase = "error";
      S.message = `rebuilt for your wallet failed: ${(e as Error).message}`;
      render();
      return;
    }
  }
  S.phase = "connected";
  S.sim = null;
  render();
  if (S.account && S.result?.transactions?.length) {
    S.sim = await simulate(S.account, S.result.transactions);
    render();
  }
}

async function signAll(): Promise<void> {
  const p = S.provider;
  const txs = S.result?.transactions ?? [];
  if (!p || !S.account || txs.length === 0) return;
  S.phase = "signing";
  S.steps = txs.map((t) => ({ label: t.description, status: "queued" }));
  render();
  try {
    if (!S.onBase) await walletRequest(p, "wallet_switchEthereumChain", [{ chainId: BASE_HEX }]);
    for (const [i, t] of txs.entries()) {
      S.steps[i]!.status = "wallet";
      render();
      const hash = (await walletRequest(p, "eth_sendTransaction", [{ from: S.account, to: t.to, data: t.data ?? "0x", value: t.value }])) as string;
      S.steps[i] = { ...S.steps[i]!, status: "pending", hash };
      render();
      const r = await receipt(hash);
      if (r.status !== "0x1") {
        S.steps[i] = { ...S.steps[i]!, status: "failed", why: "reverted on base" };
        throw new Error(`${t.description} reverted on base. nothing after it was sent.`);
      }
      S.steps[i] = { ...S.steps[i]!, status: "confirmed", block: Number(r.blockNumber) };
      render();
    }
    S.phase = "done";
    hostRequest("ui/update-model-context", {
      content: [{ type: "text", text: `The user signed and confirmed on Base: ${S.steps.map((s) => `${s.label} (tx ${s.hash})`).join("; ")}.` }],
    }).catch(() => {});
  } catch (e) {
    const i = S.steps.findIndex((s) => s.status === "wallet" || s.status === "pending");
    if (i >= 0) S.steps[i] = { ...S.steps[i]!, status: "failed", why: (e as Error).message };
    S.phase = "error";
    S.message = (e as { slow?: boolean }).slow ? (e as Error).message : `stopped: ${(e as Error).message}`;
  }
  render();
}

// ── view ────────────────────────────────────────────────────────────────────────

const LABELS: Record<string, string> = {
  name: "coin", symbol: "ticker", pair: "pair", fee: "fee", predictedToken: "token (predicted)", priceUsd: "price",
  change24hPct: "24h", liquidityUsd: "liquidity", sell: "you pay", buy: "you get", asset: "asset", to: "to",
  amountFormatted: "amount", router: "router", factory: "factory", token: "token", quoteWaiting: "fees waiting",
};

function rowsOf(r: BotResult): string {
  const d = r.data ?? {};
  const rows = Object.entries(LABELS)
    .filter(([k]) => d[k] !== undefined && d[k] !== null && typeof d[k] !== "object")
    .slice(0, 7)
    .map(([k, label]) => {
      const v = String(d[k]);
      const shown = /^0x[0-9a-fA-F]{40}$/.test(v) ? `<span class="mono">${esc(short(v))}</span>` : esc(v);
      return `<div class="row"><span class="k">${esc(label)}</span><span class="v">${shown}</span></div>`;
    });
  return rows.length ? `<div class="rows">${rows.join("")}</div>` : "";
}

function txList(txs: readonly Tx[]): string {
  return `<ol class="txs">${txs
    .map((t, i) => {
      const s = S.steps[i];
      const mark = !s ? `${i + 1}` : s.status === "confirmed" ? "ok" : s.status === "failed" ? "x" : s.status === "queued" ? `${i + 1}` : "…";
      const state = !s ? "" : s.status === "wallet" ? "confirm in your wallet" : s.status === "pending" ? "waiting for base" : s.status === "confirmed" ? `block ${s.block}` : s.status === "failed" ? esc(s.why ?? "failed") : "queued";
      const link = s?.hash ? `<button class="link" data-open="https://basescan.org/tx/${esc(s.hash)}">basescan</button>` : "";
      return `<li class="tx tx--${s?.status ?? "idle"}"><span class="n">${mark}</span><span class="d">${esc(t.description)}<small>to <span class="mono">${esc(short(t.to))}</span> · ${esc(eth(t.value))}${state ? ` · ${state}` : ""} ${link}</small></span></li>`;
    })
    .join("")}</ol>`;
}

function actions(): string {
  const txs = S.result?.transactions ?? [];
  const appLink = S.command ? `<button class="quiet" data-open="${esc(`${SITE}/?do=chat&cmd=${encodeURIComponent(S.command)}`)}">sign in the app instead</button>` : "";
  if (!S.result?.ok || (txs.length === 0 && !S.result.needsWallet)) return appLink && !S.result?.ok ? `<div class="bar">${appLink}</div>` : "";
  const noWc = PROJECT_ID.startsWith("__");
  switch (S.phase) {
    case "ready":
      return `<div class="bar"><button class="primary" data-act="connect" ${noWc ? "disabled" : ""}>connect a wallet</button>${appLink}</div>${noWc ? `<p class="note">walletconnect is not configured on this server.</p>` : ""}`;
    case "pairing":
      return S.qr
        ? `<div class="pair"><img class="qr" src="${S.qr}" alt="walletconnect qr code"/><div><b>scan with any wallet</b><p class="note">metamask, rabby, rainbow, trust, coinbase wallet, uniswap wallet: anything that speaks walletconnect.</p><div class="bar">${isMobile() ? `<button class="primary" data-open="${esc(S.uri!)}">open my wallet</button>` : ""}<button class="quiet" data-act="copy">${S.copied ? "copied" : "copy link"}</button><button class="quiet" data-act="cancel">cancel</button></div></div></div>`
        : `<p class="note">opening a walletconnect session…</p>`;
    case "rebuilding":
      return `<p class="note">rebuilding it for ${esc(short(S.account ?? ""))}, the wallet that will sign…</p>`;
    case "connected": {
      const sim = S.sim;
      const simLine = !sim ? `<p class="note">simulating on base…</p>` : sim.kind === "ok" ? `<p class="note ok">simulated on base: every call succeeds.</p>` : sim.kind === "reverted" ? `<p class="note bad">${esc(sim.why)}</p>` : `<p class="note warn">${esc(sim.why)}</p>`;
      return `<div class="who"><span class="dot"></span><span class="mono">${esc(short(S.account ?? ""))}</span> on base <button class="link" data-act="disconnect">disconnect</button></div>${simLine}<div class="bar"><button class="primary" data-act="sign" ${sim?.kind === "reverted" || !sim ? "disabled" : ""}>sign ${txs.length === 1 ? "it" : `${txs.length} transactions`}</button>${appLink}</div>`;
    }
    case "signing":
      return `<p class="note">your wallet asks for each call in turn. nothing is sent until you approve it there.</p>`;
    case "done": {
      const token = S.result?.data?.predictedToken;
      return `<p class="note ok">confirmed on base.</p><div class="bar">${typeof token === "string" ? `<button class="primary" data-open="${esc(`${SITE}/?do=coins&t=${token}`)}">open the coin</button>` : ""}<button class="quiet" data-open="https://basescan.org/tx/${esc(S.steps.at(-1)?.hash ?? "")}">basescan</button></div>`;
    }
    case "error":
      return `<p class="note bad">${esc(S.message ?? "something stopped")}</p><div class="bar"><button class="primary" data-act="retry">try again</button>${appLink}</div>`;
    default:
      return "";
  }
}

function render(): void {
  const root = document.getElementById("app")!;
  const r = S.result;
  if (!r) {
    root.innerHTML = `<div class="win"><div class="title"><span class="stripes"></span><span>quadra.bot</span><span class="stripes"></span></div><div class="body"><p class="note">waiting for quadra.bot…</p></div></div>`;
    return;
  }
  const txs = r.transactions ?? [];
  const head = r.ok ? esc(r.summary) : esc(r.error ?? r.summary);
  root.innerHTML = `<div class="win">
    <div class="title"><span class="stripes"></span><span>quadra.bot / ${esc(r.kind)}</span><span class="stripes"></span></div>
    <div class="body">
      <p class="lead ${r.ok ? "" : "bad"}">${head}</p>
      ${r.ok ? rowsOf(r) : ""}
      ${txs.length ? `<div class="label">${txs.length === 1 ? "1 transaction to sign" : `${txs.length} transactions to sign, in order`}</div>${txList(txs)}` : ""}
      ${actions()}
    </div>
    <div class="foot">no key is held here. you sign in your own wallet${r.compliance ? `. ${esc(r.compliance.replace(/^Non-custodial: quadra\.bot never holds keys\. /, "").toLowerCase())}` : ""}</div>
  </div>`;
}

document.addEventListener("click", (e) => {
  const el = (e.target as HTMLElement).closest("[data-act],[data-open]") as HTMLElement | null;
  if (!el || (el as HTMLButtonElement).disabled) return;
  const open = el.dataset.open;
  if (open) return void openLink(open);
  const act = el.dataset.act;
  if (act === "connect" || act === "retry") {
    if (act === "retry" && S.provider && S.account) {
      S.phase = "connected";
      S.steps = [];
      void afterConnect();
    } else void connect();
  } else if (act === "sign") void signAll();
  else if (act === "copy" && S.uri) {
    void navigator.clipboard?.writeText(S.uri).then(() => {
      S.copied = true;
      render();
    });
  } else if (act === "cancel") {
    S.phase = "ready";
    S.qr = null;
    S.uri = null;
    render();
  } else if (act === "disconnect") {
    if (S.provider) void S.provider.client.disconnect({ topic: S.provider.topic, reason: { code: 6000, message: "user disconnected" } }).catch(() => {});
    S.provider = null;
    S.account = null;
    S.phase = "ready";
    render();
  }
});

// ── wiring ──────────────────────────────────────────────────────────────────────

window.addEventListener("message", (e) => {
  if (e.source !== window.parent) return;
  const m = e.data as { jsonrpc?: string; id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message?: string } };
  if (!m || m.jsonrpc !== "2.0") return;
  if (m.id !== undefined && !m.method) {
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    return m.error ? p.reject(new Error(m.error.message ?? "refused")) : p.resolve(m.result);
  }
  if (m.method === "ui/notifications/tool-input") {
    const args = (m.params?.arguments ?? {}) as { command?: unknown; account?: unknown };
    S.command = typeof args.command === "string" ? args.command : null;
    S.accountArg = typeof args.account === "string" ? args.account : null;
  } else if (m.method === "ui/notifications/tool-result") {
    S.result = resultOf(m.params as never);
    S.phase = "ready";
    render();
  } else if (m.method === "ui/notifications/tool-cancelled") {
    S.result = { ok: false, kind: "cancelled", summary: "cancelled", error: "the tool call was cancelled." };
    render();
  } else if (m.id !== undefined && m.method) {
    // a request from the host (ui/resource-teardown): answer it
    if (m.method === "ui/resource-teardown" && S.provider) void S.provider.client.disconnect({ topic: S.provider.topic, reason: { code: 6000, message: "closed" } }).catch(() => {});
    window.parent.postMessage({ jsonrpc: "2.0", id: m.id, result: {} }, "*");
  }
});

// the content's own height: documentElement.scrollHeight never drops below the frame, so the card could grow but never shrink
let lastHeight = 0;
new ResizeObserver(() => {
  const height = Math.ceil(document.body.getBoundingClientRect().height);
  if (height !== lastHeight) hostNotify("ui/notifications/size-changed", { height: (lastHeight = height) });
}).observe(document.body);

render();
hostRequest("ui/initialize", { appInfo: { name: "quadra-sign", version: "1.0.0" }, appCapabilities: {}, protocolVersion: PROTOCOL })
  .then(() => hostNotify("ui/notifications/initialized"))
  .catch(() => {});
