/**
 * A token's logo for the share cards (2026-11-04; on-chain `contractURI` fallback 2026-12-01).
 * DexScreener names a logo (`info.imageUrl`) for listed tokens, while launchpad coins (including
 * the app's own token) store their ERC-7572 metadata (`contractURI()`) directly on Base. Its CDN or image
 * hosts rarely send CORS headers, and a cross-origin picture taints the canvas a share card saves
 * through — so the browser asks here and gets safe bytes back from this origin.
 *
 *   GET /api/logo/<token address>
 *
 * Same `x-quadra: 1` guard as `stocks.ts`. Imports nothing from the app — Vite's config pass loads it.
 */

export const LOGO_PATH = "/api/logo";
const ADDRESS = /^\/(0x[0-9a-fA-F]{40})$/;
const CDN = "https://cdn.dexscreener.com/";
const BASE_RPC = "https://base.publicnode.com";
/** `keccak256("contractURI()")[0..4]` — verified with viem `toFunctionSelector`. */
const CONTRACT_URI_DATA = "0xe8a3d485";
const DATA_JSON_B64 = "data:application/json;base64,";
const DATA_IMAGE = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i;
/** the largest picture sent on: a logo, not a poster */
export const MAX_LOGO_BYTES = 512 * 1024;

function problem(status: number, detail: string): Response {
  return new Response(JSON.stringify({ status, detail, origin: "quadra-server" }), { status, headers: { "content-type": "application/problem+json" } });
}

/** DexScreener's image for the token, from the first pair that names one, at 256 px; `null` when none does. */
export function imageOf(body: unknown): string | null {
  const pairs = typeof body === "object" && body !== null && Array.isArray((body as { pairs?: unknown }).pairs) ? (body as { pairs: unknown[] }).pairs : [];
  for (const p of pairs) {
    const url = typeof p === "object" && p !== null ? (p as { info?: { imageUrl?: unknown } }).info?.imageUrl : undefined;
    if (typeof url === "string" && url.startsWith(CDN)) return `${url.split("?")[0]}?width=256&height=256&format=png`;
  }
  return null;
}

/** Decode a Solidity ABI-encoded `string` returned by `eth_call`, or `null` when empty/malformed. */
export function decodeAbiString(hex: string): string | null {
  if (!/^0x[0-9a-fA-F]+$/.test(hex) || hex.length < 130) return null;
  const offset = parseInt(hex.slice(2, 66), 16) * 2 + 2;
  if (offset + 64 > hex.length) return null;
  const byteLen = parseInt(hex.slice(offset, offset + 64), 16);
  const start = offset + 64;
  const end = start + byteLen * 2;
  if (byteLen <= 0 || byteLen > MAX_LOGO_BYTES * 2 || end > hex.length) return null;
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) bytes[i] = parseInt(hex.slice(start + i * 2, start + i * 2 + 2), 16);
  return new TextDecoder().decode(bytes);
}

/** Extract `image` from an ERC-7572 base64 JSON `contractURI`, or `null`. */
export function metadataImageOf(uri: string): string | null {
  if (!uri.startsWith(DATA_JSON_B64)) return null;
  try {
    const raw = atob(uri.slice(DATA_JSON_B64.length));
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const json: unknown = JSON.parse(new TextDecoder().decode(bytes));
    const image = typeof json === "object" && json !== null ? (json as { image?: unknown }).image : undefined;
    return typeof image === "string" && image.trim() ? image.trim() : null;
  } catch {
    return null;
  }
}

/** Decode an inline `data:image/...;base64,...` logo, bounded by `MAX_LOGO_BYTES`. */
export function decodeDataImage(uri: string): { readonly bytes: ArrayBuffer; readonly type: string } | null {
  const m = uri.match(DATA_IMAGE);
  if (!m) return null;
  try {
    const raw = atob(m[2]!);
    if (raw.length === 0 || raw.length > MAX_LOGO_BYTES) return null;
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return { bytes: bytes.buffer, type: m[1]!.toLowerCase() };
  } catch {
    return null;
  }
}

/** Refuse private/local/IP/credentialed URLs before fetching an external `contractURI` image. */
export function isPublicImageUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
    const host = u.hostname.toLowerCase();
    if (!host.includes(".") || host.includes(":") || /^(\d+\.){3}\d+$/.test(host)) return false;
    return !host.endsWith(".local") && !host.endsWith(".internal") && !host.endsWith(".localhost");
  } catch {
    return false;
  }
}

async function fetchImage(url: string, fetchImpl: typeof fetch): Promise<{ readonly bytes: ArrayBuffer; readonly type: string } | null> {
  const picture = await fetchImpl(url, { redirect: "manual" });
  const type = picture.headers.get("content-type") ?? "";
  const bytes = await picture.arrayBuffer();
  if (!picture.ok || !type.startsWith("image/") || bytes.byteLength === 0 || bytes.byteLength > MAX_LOGO_BYTES) return null;
  return { bytes, type };
}

/** Fallback for launchpad tokens: read `contractURI()` on Base and return its image bytes if present. */
export async function contractLogoOf(token: string, fetchImpl: typeof fetch, rpcUrl: string): Promise<{ readonly bytes: ArrayBuffer; readonly type: string } | null> {
  try {
    const res = await fetchImpl(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: token, data: CONTRACT_URI_DATA }, "latest"] }),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { result?: unknown };
    const uri = typeof body.result === "string" ? decodeAbiString(body.result) : null;
    const img = uri ? metadataImageOf(uri) : null;
    if (!img) return null;
    if (img.startsWith("data:")) return decodeDataImage(img);
    if (!isPublicImageUrl(img)) return null;
    return await fetchImage(img, fetchImpl);
  } catch {
    return null;
  }
}

function okPicture(pic: { readonly bytes: ArrayBuffer; readonly type: string }): Response {
  return new Response(pic.bytes, { status: 200, headers: { "content-type": pic.type, "cache-control": "max-age=86400" } });
}

export function logoHandler(fetchImpl: typeof fetch = fetch, rpcUrl?: string) {
  const rpc = rpcUrl && /^https:\/\//.test(rpcUrl) ? rpcUrl : BASE_RPC;
  return async (request: Request): Promise<Response> => {
    if (request.headers.get("x-quadra") !== "1") return problem(403, "Requests to this server need the x-quadra: 1 header.");
    if (request.method !== "GET") return problem(405, "The logo takes GET.");
    const token = new URL(request.url).pathname.slice(LOGO_PATH.length).match(ADDRESS)?.[1];
    if (!token) return problem(404, "Ask for /api/logo/<token address>.");
    let dexFailed = false;
    try {
      const pairs = await fetchImpl(`https://api.dexscreener.com/latest/dex/tokens/${token}`, { headers: { accept: "application/json" }, redirect: "manual" });
      const image = pairs.ok ? imageOf(await pairs.json()) : null;
      if (image !== null) {
        const pic = await fetchImage(image, fetchImpl);
        if (pic) return okPicture(pic);
        dexFailed = true;
      }
    } catch {
      dexFailed = true;
    }
    const onChain = await contractLogoOf(token, fetchImpl, rpc);
    if (onChain) return okPicture(onChain);
    return dexFailed ? problem(502, "Logo could not be read.") : problem(404, "No logo found for this token.");
  };
}
