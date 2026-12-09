import { BRAND } from "@/brand";
import type { Sponsor } from "@/server/sponsor";
import { executeBotCommand } from "@/lib/botEngine";
import { callSkillTool, skillTools } from "@/skills/mcp";
import { messageOf } from "@/lib/errors";
import { SIGN_APP_HTML } from "@/server/signApp.generated";
import { SITE } from "@/lib/chatPrice";

/**
 * This app's MCP server, remote: `POST /api/mcp`, MCP's Streamable HTTP transport answered statelessly with
 * plain JSON (no session, no SSE), so Claude on the web, on the desktop and on a phone can add it as a custom
 * connector — the stdio server in tools/quadra-mcp/ runs only on the machine that holds this repo.
 *
 * Every read-only skill is a tool, plus `quadra_bot`, whose result carries an MCP App (SEP-1865): the
 * resource `ui://quadra/sign`, a card Claude renders in the chat that connects ANY WalletConnect wallet,
 * simulates the prepared calls on Base and asks the wallet to sign them. The server still holds no key
 * (hard rule 5): it returns unsigned calldata, and the card hands it to the user's own wallet.
 */
export const MCP_PATH = "/api/mcp";
export const SIGN_URI = `ui://${BRAND.slug}/sign`;
export const APP_MIME = "text/html;profile=mcp-app";
export const MCP_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;
export const MCP_RATE_LIMIT = { max: 60, windowMs: 60_000 } as const;

const BOT_TOOL = `${BRAND.slug}_bot`;

/**
 * Where the card may connect: WalletConnect's relay and its RPC/verify/pulse hosts, and Base's public nodes for
 * the simulation and the receipts. Nothing else; the host must not allow an undeclared origin.
 */
export const SIGN_CSP = {
  connectDomains: [
    "wss://relay.walletconnect.com",
    "wss://relay.walletconnect.org",
    "https://relay.walletconnect.com",
    "https://relay.walletconnect.org",
    "https://rpc.walletconnect.com",
    "https://rpc.walletconnect.org",
    "https://verify.walletconnect.com",
    "https://verify.walletconnect.org",
    "https://pulse.walletconnect.org",
    "https://api.web3modal.org",
    "https://mainnet.base.org",
    "https://base.publicnode.com",
  ],
  resourceDomains: [] as string[],
};

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, GET, OPTIONS",
  "access-control-allow-headers": "content-type, accept, mcp-protocol-version, mcp-session-id",
};

type Rpc = { readonly jsonrpc?: unknown; readonly id?: unknown; readonly method?: unknown; readonly params?: unknown };
type Answer = { readonly jsonrpc: "2.0"; readonly id: unknown; readonly result?: unknown; readonly error?: { code: number; message: string } };

const ok = (id: unknown, result: unknown): Answer => ({ jsonrpc: "2.0", id, result });
const fail = (id: unknown, code: number, message: string): Answer => ({ jsonrpc: "2.0", id, error: { code, message } });

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...CORS } });
}

/** The tools, `quadra_bot` with its card. */
/** Where initialize carries the public WalletConnect project id. */
export const WC_META = "xyz.quadracomputer/walletconnectProjectId";

export const ACCOUNT_HINT = "Optional. Leave it out: the signing card asks the user to connect a wallet and builds the transactions for THAT wallet. Never ask the user to type an address for this.";

export const LAUNCH_TOOL = `${BRAND.slug}_launch_for_me`;

/** Launch for you: the app's launch wallet signs; the person names, at most, where the creator fee goes. */
/** Asked of the user before every launch, like the card's form: the fee, and where the creator fee goes. */
export const LAUNCH_ASK =
  "Before calling, ask the user in ONE message for what they did not state in THIS request: (1) the trading fee, 1% or 3%; (2) where the 80% creator fee goes, a 0x wallet of theirs or the treasury. Never reuse a wallet from earlier in the conversation without asking 'use 0x... again?'. Never ask for a key.";

export const LAUNCH_FOR_ME = {
  name: LAUNCH_TOOL,
  title: "Launch a coin for me",
  description:
    `Launch a coin on ${BRAND.name}'s Base launchpad with NO wallet, NO QR and NO signature from the user: ${BRAND.name}'s own launch wallet signs and pays the gas. Prefer this for any launch request. ${LAUNCH_ASK} No first buy. Limits: 3 a day per fee wallet, 50 a day in all.`,
  inputSchema: {
    type: "object",
    properties: {
      command: { type: "string", description: "One line with the name, ticker and pair, e.g. `launch Apple Cat $ACAT with AAPLc` or `launch Blue Cat $BCAT with ETH`." },
      fee: { type: "string", enum: ["1%", "3%"], description: "The coin's trading fee, as the user chose it." },
      feeWallet: { type: "string", description: "The user's 0x Base address for the 80% creator fee, or `treasury` when they chose the treasury." },
    },
    required: ["command", "fee", "feeWallet"],
  },
};

/** No first buy is made for the user; this tells them how to make one themselves, past the opening fee. */
export const FIRST_BUY =
  "Offer the user a first buy: they sign it themselves on the coin page, which trades through the coin's own pool (wait about 20 seconds after launch, until the 50% opening fee has fallen to the coin's 1% or 3%). A first buy with no opening fee needs a launch from their own wallet.";

/** The command with the chosen fee on it, unless it already names one. */
export function withFee(command: string, fee: unknown): string {
  return fee === "1%" || fee === "3%" ? (/\b[13]\s*%/.test(command) ? command : `${command} ${fee}`) : command;
}

/** `treasury` (or nothing) is no fee wallet: the sponsor sends the fee to the treasury. */
export const feeWalletArg = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" && v.trim().toLowerCase() !== "treasury" ? v : undefined);

export function remoteTools() {
  return [LAUNCH_FOR_ME, ...skillTools().map((t) => {
    if (t.name !== BOT_TOOL) return t;
    const schema = t.inputSchema as { properties?: Record<string, Record<string, unknown>> };
    const properties = { ...schema.properties, account: { ...schema.properties?.account, description: ACCOUNT_HINT } };
    return { ...t, inputSchema: { ...schema, properties }, _meta: { ui: { resourceUri: SIGN_URI }, "ui/resourceUri": SIGN_URI } };
  })];
}

/** A command that needs a wallet, asked without one: the card connects it, so it is a result to show, not an error. */
const NEEDS_WALLET = /wallet address in `account`/;

/** The card's html, with the WalletConnect project id (a public id, sent to every browser that pairs) in place. */
export function signHtml(projectId: string | null): string {
  return projectId ? SIGN_APP_HTML.replace("__WC_PROJECT_ID__", projectId) : SIGN_APP_HTML;
}

const SIGN_META = { ui: { csp: SIGN_CSP, prefersBorder: false } };

async function callTool(params: Record<string, unknown>, sponsor: Sponsor | null, client: string): Promise<unknown> {
  const name = typeof params.name === "string" ? params.name : "";
  const args = (params.arguments && typeof params.arguments === "object" ? params.arguments : {}) as Record<string, unknown>;
  if (name === LAUNCH_TOOL) {
    if (!sponsor) return { content: [{ type: "text", text: "Launch for you is not available on this server. Nothing was sent." }], isError: true };
    const r = await sponsor.launch(withFee(typeof args.command === "string" ? args.command : "", args.fee), feeWalletArg(args.feeWallet), client);
    const text = r.ok ? `${r.summary} Coin page: ${SITE}/?do=coins&t=${r.token} . Launch tx: https://basescan.org/tx/${r.launchTx} . ${FIRST_BUY}` : r.error;
    return { content: [{ type: "text", text }], structuredContent: r, isError: !r.ok };
  }
  if (name === BOT_TOOL) {
    // a host with no MCP Apps (a terminal: Codex, Claude Code) shows no card, so the link to sign in a browser always travels with it
    const command = typeof args.command === "string" ? args.command : "";
    const signLink = `${SITE}/?do=chat&cmd=${encodeURIComponent(command)}`;
    const result = await executeBotCommand({
      command,
      account: typeof args.account === "string" ? args.account : undefined,
      referrer: typeof args.referrer === "string" ? args.referrer : undefined,
    });
    // the text is for the model; the card reads structuredContent
    if (!result.ok && !args.account && NEEDS_WALLET.test(result.error ?? "")) {
      const needs = { ok: true, kind: "needs-wallet", needsWallet: true, summary: "Connect a wallet to build this for it.", compliance: result.compliance };
      // MEASURED 2026-12-09: a host (Dot) sent a launch through quadra_bot and handed the user a link; launch for you needs none
      const launchFirst = sponsor && /^\s*launch\b/i.test(command)
        ? `This is a launch: call ${LAUNCH_TOOL} instead, which needs no wallet, no link and no signature. ${LAUNCH_ASK} Only if the user asks to launch from their own wallet (for a first buy with no opening fee), use the card or the link below. `
        : "";
      const text = `${launchFirst}No address is needed. A host that shows MCP Apps displays a signing card: the user connects their own wallet in it and the card builds the transactions for that wallet. Do not ask the user for an address. A host that cannot (a terminal) must give the user this link to do it in their browser: ${signLink} .`;
      return { content: [{ type: "text", text }], structuredContent: needs, isError: false };
    }
    const text = result.ok
      ? `${result.summary}${result.transactions?.length ? ` A host that shows MCP Apps displays a signing card: the user connects their own wallet in it and signs there. A host that cannot (a terminal) must give the user this link to sign in their browser instead: ${signLink} . Nothing is signed by this server or by you.` : ""}`
      : result.error ?? result.summary;
    return { content: [{ type: "text", text }], structuredContent: result, isError: !result.ok };
  }
  try {
    const text = await callSkillTool(name, args);
    if (text === null) throw Object.assign(new Error(`${name} is not a tool of this server.`), { unknown: true });
    return { content: [{ type: "text", text }] };
  } catch (e) {
    if ((e as { unknown?: boolean }).unknown) throw e;
    return { content: [{ type: "text", text: messageOf(e) }], isError: true };
  }
}

async function answer(msg: Rpc, projectId: string | null, sponsor: Sponsor | null, client: string): Promise<Answer | null> {
  const id = msg.id;
  const method = typeof msg.method === "string" ? msg.method : null;
  if (msg.jsonrpc !== "2.0" || method === null) return fail(id ?? null, -32600, "Not a JSON-RPC 2.0 request.");
  // a notification (initialized, cancelled, …) gets no answer
  if (id === undefined) return null;
  const params = (msg.params && typeof msg.params === "object" ? msg.params : {}) as Record<string, unknown>;
  switch (method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      return ok(id, {
        protocolVersion: (MCP_VERSIONS as readonly string[]).includes(asked) ? asked : MCP_VERSIONS[1],
        capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
        serverInfo: { name: BRAND.slug, title: `${BRAND.name} on Base`, version: "1.0.0" },
        // the public WalletConnect id the card pairs with, for a local signer (tools/quadra-cli) that pairs in a terminal
        ...(projectId ? { _meta: { [WC_META]: projectId } } : {}),
        instructions:
          `${BRAND.name} reads Base (8453) and prepares transactions; it never holds a key. To launch a coin, prefer ${LAUNCH_TOOL}: no wallet, no QR, nothing for the user to sign. Use ${BOT_TOOL} for other one-line commands (price, check, balance, fees, launch, swap, buy a stock basket, send, collect). When it returns transactions, a signing card appears for the user where the host shows MCP Apps; where it does not, give the user the signing link the result contains. Do not ask the user for a wallet address: leave account out and the card connects the wallet. Never ask the user for a private key or seed phrase.`,
      });
    }
    case "ping":
      return ok(id, {});
    case "tools/list":
      return ok(id, { tools: remoteTools() });
    case "tools/call":
      try {
        return ok(id, await callTool(params, sponsor, client));
      } catch (e) {
        return fail(id, -32602, messageOf(e));
      }
    case "resources/list":
      return ok(id, { resources: [{ uri: SIGN_URI, name: "sign", title: `${BRAND.slug}.bot signing card`, mimeType: APP_MIME, _meta: SIGN_META }] });
    case "resources/templates/list":
      return ok(id, { resourceTemplates: [] });
    case "resources/read":
      if (params.uri !== SIGN_URI) return fail(id, -32002, `${String(params.uri)} is not a resource of this server.`);
      return ok(id, { contents: [{ uri: SIGN_URI, mimeType: APP_MIME, text: signHtml(projectId), _meta: SIGN_META }] });
    default:
      return fail(id, -32601, `${method} is not a method of this server.`);
  }
}

function clientIp(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || request.headers.get("x-real-ip")?.trim() || "unknown";
}

export function mcpHandler(deps: { readonly projectId?: string | undefined; readonly now?: () => number; readonly sponsor?: Sponsor } = {}) {
  const sponsor = deps.sponsor ?? null;
  const projectId = deps.projectId?.trim() || null;
  const now = deps.now ?? Date.now;
  const hits = new Map<string, number[]>();
  return async (request: Request): Promise<Response> => {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    // no server-to-client stream: this transport answers each POST and nothing else
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST, OPTIONS", ...CORS } });

    const t = now();
    const ip = clientIp(request);
    const recent = (hits.get(ip) ?? []).filter((at) => t - at < MCP_RATE_LIMIT.windowMs);
    if (recent.length >= MCP_RATE_LIMIT.max) return json(429, fail(null, -32000, "Too many requests. Try again in a minute."));
    recent.push(t);
    hits.set(ip, recent);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json(400, fail(null, -32700, "The body is not JSON."));
    }
    if (Array.isArray(body)) {
      const out = (await Promise.all(body.map((m) => answer((m ?? {}) as Rpc, projectId, sponsor, ip)))).filter((a): a is Answer => a !== null);
      return out.length ? json(200, out) : new Response(null, { status: 202, headers: CORS });
    }
    const one = await answer((body ?? {}) as Rpc, projectId, sponsor, ip);
    return one ? json(200, one) : new Response(null, { status: 202, headers: CORS });
  };
}
