import { BOT_SCHEMA, executeBotCommand } from "@/lib/botEngine";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};

/** Every command reads Relay, DexScreener and Blockscout, so a spammer could get the app rate-limited off them. */
export const BOT_RATE_LIMIT = { max: 30, windowMs: 60_000 } as const;

function clientIp(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || request.headers.get("x-real-ip")?.trim() || "unknown";
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...CORS },
  });
}

/**
 * Universal agent HTTP endpoint for `quadra.bot` (`GET` & `POST /api/bot`).
 *
 * - `GET  /api/bot` -> self-describing JSON schema and command catalog for any AI agent.
 * - `POST /api/bot` -> `{ command, account?, referrer? }` -> live Base 8453 read data or
 *   ready-to-sign unsigned EVM calldata (`transactions[]`). Never holds keys.
 */
export function botHandler(now: () => number = Date.now) {
  const hits = new Map<string, number[]>();
  return async (request: Request): Promise<Response> => {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (request.method === "GET") return json(200, BOT_SCHEMA);
    if (request.method !== "POST") return json(405, { ok: false, error: "Use GET for schema or POST with { command, account?, referrer? }." });

    const t = now();
    const ip = clientIp(request);
    const recent = (hits.get(ip) ?? []).filter((at) => t - at < BOT_RATE_LIMIT.windowMs);
    if (recent.length >= BOT_RATE_LIMIT.max) return json(429, { ok: false, error: "Too many commands. Try again in a minute." });
    recent.push(t);
    hits.set(ip, recent);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json(400, { ok: false, error: "Request body must be valid JSON: { command: string, account?: string, referrer?: string }." });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json(400, { ok: false, error: "Request body must be a JSON object with a `command` string." });
    }
    const rec = body as Record<string, unknown>;
    const command = typeof rec.command === "string" ? rec.command : "";
    const account = typeof rec.account === "string" ? rec.account : undefined;
    const referrer = typeof rec.referrer === "string" ? rec.referrer : undefined;

    const result = await executeBotCommand({ command, account, referrer });
    return json(result.ok ? 200 : 400, withSendCalls(result));
  };
}

/**
 * Coinbase Wallet MCP's `send_calls` takes `{ chain, calls: [{ to, value, data }] }` and refuses any other
 * field in a call (2026-12-04, its live schema). An answer with transactions carries that input as
 * `sendCalls`, so an agent passes it on unchanged (docs/plugins/coinbase-wallet-mcp/quadra.md).
 */
export function withSendCalls<T extends { readonly transactions?: readonly { readonly to: string; readonly data?: string | undefined; readonly value?: string | undefined }[] | undefined; readonly [k: string]: unknown }>(result: T): T & { sendCalls?: { chain: "base"; calls: { to: string; value: string; data?: string }[] } } {
  if (!result.transactions || result.transactions.length === 0) return result;
  return { ...result, sendCalls: { chain: "base", calls: result.transactions.map((t) => ({ to: t.to, value: t.value ?? "0x0", ...(t.data ? { data: t.data } : {}) })) } };
}
