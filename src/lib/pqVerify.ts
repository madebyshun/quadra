import { keccak256 as viemKeccak } from "viem";
import { toHex, utf8 } from "@/lib/keccak";

const keccak256 = (bytes: Uint8Array): Uint8Array => viemKeccak(bytes, "bytes");

/**
 * Post-quantum hash-based signature verification (Mini-XMSS over WOTS+, w=16, height=4).
 *
 * Verification-only module: zero key generation, zero signing, zero network calls.
 * Safe to import from the browser, Token Verdict, and MCP tools without touching private keys.
 *
 * Security rests solely on keccak256 one-wayness and collision resistance (no elliptic curves).
 * Each tree holds 16 one-time WOTS+ leaves (64 message nibbles + 3 checksum nibbles = 67 chains).
 */

export const PQ_VERSION = 1 as const;
export const PQ_SCHEME = "xmss-wots16-keccak256" as const;
export const PQ_HEIGHT = 4 as const;
export const PQ_LEAVES = 16 as const;
export const WOTS_MAX = 15 as const;
export const WOTS_MSG_LEN = 64 as const;
export const WOTS_CSUM_LEN = 3 as const;
export const WOTS_CHAINS = 67 as const;
export const PQ_BASE_CHAIN_ID = 8453 as const;
export const PQ_MAX_BODY_CHARS = 500 as const;

// Frozen cryptographic domain tags: never template from BRAND.slug (see tests/brand.test.ts).
export const PQ_DOMAIN_WOTS = "quadra.pq.wots.v1";
export const PQ_DOMAIN_LEAF = "quadra.pq.leaf.v1";
export const PQ_DOMAIN_NODE = "quadra.pq.merkle.v1";
export const PQ_DOMAIN_MSG = "quadra.pq.msg.v1";

const WOTS_TAG = utf8(PQ_DOMAIN_WOTS);
const LEAF_TAG = utf8(PQ_DOMAIN_LEAF);
const NODE_TAG = utf8(PQ_DOMAIN_NODE);
const HEX32_RE = /^0x[0-9a-f]{64}$/i;
const ADDR_RE = /^0x[0-9a-f]{40}$/i;

export type PqStatementKind = "launch" | "announcement" | "migration";

export type PqCommitment = {
  readonly v: typeof PQ_VERSION;
  readonly scheme: typeof PQ_SCHEME;
  readonly height: typeof PQ_HEIGHT;
  readonly root: `0x${string}`;
};

export type XmssProof = {
  readonly leafIndex: number;
  readonly sig: readonly string[];
  readonly authPath: readonly string[];
};

export type PqStatementBody = {
  readonly v: typeof PQ_VERSION;
  readonly scheme: typeof PQ_SCHEME;
  readonly chainId: number;
  readonly token: string;
  readonly root: string;
  readonly leafIndex: number;
  readonly issuedAt: number;
  readonly kind: PqStatementKind;
  readonly body: string;
};

export type PqStatement = PqStatementBody & {
  readonly sig: readonly string[];
  readonly authPath: readonly string[];
};

export type PqVerifyResult =
  | { readonly ok: true; readonly leafIndex: number; readonly root: `0x${string}` }
  | { readonly ok: false; readonly reason: string };

export function concatBytes(...parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

export function fromHex32(hex: string): Uint8Array | null {
  if (!HEX32_RE.test(hex)) return null;
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = parseInt(hex.slice(2 + i * 2, 4 + i * 2), 16);
  }
  return out;
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] as number) ^ (b[i] as number);
  return diff === 0;
}

/**
 * Split a 32-byte digest into 64 base-16 digits plus 3 big-endian checksum digits.
 * Max checksum = 64 * 15 = 960 < 4096 = 16^3, so 3 nibbles always suffice.
 */
export function wotsDigits(msgHash: Uint8Array): number[] {
  if (msgHash.length !== 32) throw new Error("Message hash must be 32 bytes.");
  const digits: number[] = [];
  let csum = 0;
  for (let i = 0; i < 32; i++) {
    const byte = msgHash[i] as number;
    const hi = byte >> 4;
    const lo = byte & 0x0f;
    digits.push(hi, lo);
    csum += (WOTS_MAX - hi) + (WOTS_MAX - lo);
  }
  digits.push((csum >> 8) & 0x0f, (csum >> 4) & 0x0f, csum & 0x0f);
  return digits;
}

/** Advance one WOTS+ hash chain `steps` times starting at `startStep`. */
export function wotsChain(
  start: Uint8Array,
  leafIndex: number,
  chainIndex: number,
  startStep: number,
  steps: number,
): Uint8Array {
  let cur = start;
  const meta = new Uint8Array(3);
  meta[0] = leafIndex;
  meta[1] = chainIndex;
  for (let s = 0; s < steps; s++) {
    meta[2] = startStep + s;
    cur = keccak256(concatBytes(WOTS_TAG, meta, cur));
  }
  return cur;
}

/** Compress 67 WOTS+ chain endpoints into one 32-byte Merkle leaf. */
export function leafHashFromTips(leafIndex: number, tips: readonly Uint8Array[]): Uint8Array {
  return keccak256(concatBytes(LEAF_TAG, new Uint8Array([leafIndex]), ...tips));
}

/** Hash two 32-byte child nodes into their Merkle parent. */
export function merkleParent(left: Uint8Array, right: Uint8Array): Uint8Array {
  return keccak256(concatBytes(NODE_TAG, left, right));
}

/** Canonical digest of a statement body (fixed key order, lowercase hex addresses). */
export function statementHash(payload: PqStatementBody): Uint8Array {
  const canonical = JSON.stringify({
    v: payload.v,
    scheme: payload.scheme,
    chainId: payload.chainId,
    token: payload.token.toLowerCase(),
    root: payload.root.toLowerCase(),
    leafIndex: payload.leafIndex,
    issuedAt: payload.issuedAt,
    kind: payload.kind,
    body: payload.body,
  });
  return keccak256(utf8(`${PQ_DOMAIN_MSG}\n${canonical}`));
}

/** Verify a Mini-XMSS proof over a 32-byte digest against `expectedRoot`. */
export function verifyXmss(msgHash: Uint8Array, proof: XmssProof, expectedRoot: string): boolean {
  if (msgHash.length !== 32) return false;
  const rootBytes = fromHex32(expectedRoot);
  if (rootBytes === null) return false;
  const { leafIndex, sig, authPath } = proof;
  if (!Number.isInteger(leafIndex) || leafIndex < 0 || leafIndex >= PQ_LEAVES) return false;
  if (sig.length !== WOTS_CHAINS || authPath.length !== PQ_HEIGHT) return false;

  const digits = wotsDigits(msgHash);
  const tips: Uint8Array[] = [];
  for (let i = 0; i < WOTS_CHAINS; i++) {
    const chunk = fromHex32(sig[i] as string);
    if (chunk === null) return false;
    const d = digits[i] as number;
    tips.push(wotsChain(chunk, leafIndex, i, d, WOTS_MAX - d));
  }

  let node = leafHashFromTips(leafIndex, tips);
  let idx = leafIndex;
  for (let h = 0; h < PQ_HEIGHT; h++) {
    const sibling = fromHex32(authPath[h] as string);
    if (sibling === null) return false;
    node = (idx & 1) === 0 ? merkleParent(node, sibling) : merkleParent(sibling, node);
    idx >>= 1;
  }
  return bytesEqual(node, rootBytes);
}

const VALID_KINDS = new Set<string>(["launch", "announcement", "migration"]);

/** Verify a full signed statement against an on-chain root (and optionally an expected token address). */
export function verifyStatement(
  statement: PqStatement,
  expectedRoot: string,
  expectedToken?: string,
): PqVerifyResult {
  if (statement.v !== PQ_VERSION) return { ok: false, reason: "Unsupported statement version." };
  if (statement.scheme !== PQ_SCHEME) return { ok: false, reason: "Unsupported signature scheme." };
  if (statement.chainId !== PQ_BASE_CHAIN_ID) return { ok: false, reason: "Statement is not bound to Base (8453)." };
  if (!ADDR_RE.test(statement.token)) return { ok: false, reason: "Invalid token address in statement." };
  if (expectedToken && statement.token.toLowerCase() !== expectedToken.toLowerCase()) {
    return { ok: false, reason: "Statement token does not match the inspected token." };
  }
  if (!VALID_KINDS.has(statement.kind)) return { ok: false, reason: "Invalid statement kind." };
  if (!Number.isInteger(statement.issuedAt) || statement.issuedAt <= 0) {
    return { ok: false, reason: "Invalid issuedAt timestamp." };
  }
  if (statement.body.length === 0 || statement.body.length > PQ_MAX_BODY_CHARS) {
    return { ok: false, reason: `Statement body must be 1..${PQ_MAX_BODY_CHARS} characters.` };
  }
  const normalizedExpected = fromHex32(expectedRoot);
  const normalizedStmt = fromHex32(statement.root);
  if (normalizedExpected === null || normalizedStmt === null || !bytesEqual(normalizedExpected, normalizedStmt)) {
    return { ok: false, reason: "Statement root does not match the on-chain root." };
  }
  const digest = statementHash(statement);
  const valid = verifyXmss(digest, { leafIndex: statement.leafIndex, sig: statement.sig, authPath: statement.authPath }, expectedRoot);
  if (!valid) return { ok: false, reason: "Hash-based signature verification failed." };
  return { ok: true, leafIndex: statement.leafIndex, root: toHex(normalizedExpected) as `0x${string}` };
}

function decodeBase64Utf8(b64: string): string {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** Extract and validate a `pq` commitment from an ERC-7572 `contractURI()` string. */
export function parseContractUriPq(uri: string): PqCommitment | null {
  const trimmed = uri.trim();
  let jsonText: string;
  const prefix = "data:application/json;base64,";
  if (trimmed.startsWith(prefix)) {
    try {
      jsonText = decodeBase64Utf8(trimmed.slice(prefix.length));
    } catch {
      return null;
    }
  } else if (trimmed.startsWith("{")) {
    jsonText = trimmed;
  } else {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const pq = (parsed as { pq?: unknown }).pq;
  if (typeof pq !== "object" || pq === null) return null;
  const rec = pq as Record<string, unknown>;
  if (rec.v !== PQ_VERSION || rec.scheme !== PQ_SCHEME || rec.height !== PQ_HEIGHT) return null;
  if (typeof rec.root !== "string" || fromHex32(rec.root) === null) return null;
  return {
    v: PQ_VERSION,
    scheme: PQ_SCHEME,
    height: PQ_HEIGHT,
    root: rec.root.toLowerCase() as `0x${string}`,
  };
}
