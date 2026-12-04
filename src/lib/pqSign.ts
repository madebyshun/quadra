import { keccak256 as viemKeccak } from "viem";
import { toHex, utf8 } from "@/lib/keccak";

const keccak256 = (bytes: Uint8Array): Uint8Array => viemKeccak(bytes, "bytes");
import {
  bytesEqual,
  concatBytes,
  fromHex32,
  leafHashFromTips,
  merkleParent,
  PQ_BASE_CHAIN_ID,
  PQ_HEIGHT,
  PQ_LEAVES,
  PQ_MAX_BODY_CHARS,
  PQ_SCHEME,
  PQ_VERSION,
  statementHash,
  wotsChain,
  wotsDigits,
  WOTS_CHAINS,
  WOTS_MAX,
  type PqCommitment,
  type PqStatement,
  type PqStatementBody,
  type PqStatementKind,
} from "@/lib/pqVerify";

/**
 * Browser-only Mini-XMSS key generation, backup serialization, and stateful WOTS+ signing.
 *
 * Hard rule 5: secrets never leave the browser. Zero `fetch`, zero server calls, and never
 * imported by MCP tools. Each leaf (0..15) may sign AT MOST ONE statement; reusing a leaf
 * leaks intermediate WOTS+ chain values and is refused by `signStatement`.
 */

// Frozen identifiers: never template from BRAND.slug (see tests/brand.test.ts).
export const PQ_BACKUP_FORMAT = "quadra.pq.backup.v1" as const;
export const PQ_DOMAIN_SEED = "quadra.pq.seed.v1";

const SEED_TAG = utf8(PQ_DOMAIN_SEED);
const ADDR_RE = /^0x[0-9a-f]{40}$/i;

export type PqTree = {
  readonly root: `0x${string}`;
  readonly height: typeof PQ_HEIGHT;
  readonly scheme: typeof PQ_SCHEME;
  readonly layers: readonly (readonly Uint8Array[])[];
};

export type PqBackup = {
  readonly format: typeof PQ_BACKUP_FORMAT;
  readonly v: typeof PQ_VERSION;
  readonly scheme: typeof PQ_SCHEME;
  readonly height: typeof PQ_HEIGHT;
  readonly root: `0x${string}`;
  readonly seed: `0x${string}`;
  readonly usedLeaves: readonly number[];
  readonly label?: string;
};

export type SignStatementInput = {
  readonly token: string;
  readonly kind: PqStatementKind;
  readonly body: string;
  readonly issuedAt: number;
  readonly leafIndex?: number;
};

/** Generate a fresh 32-byte random seed in the browser. */
export function generatePqSeed(fill: (buf: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b)): Uint8Array {
  const buf = new Uint8Array(32);
  fill(buf);
  return buf;
}

/** Deterministically derive the 67 WOTS+ chain secrets for one leaf. */
export function deriveLeafSecrets(seed: Uint8Array, leafIndex: number): Uint8Array[] {
  if (seed.length !== 32) throw new Error("Seed must be 32 bytes.");
  if (!Number.isInteger(leafIndex) || leafIndex < 0 || leafIndex >= PQ_LEAVES) {
    throw new Error(`Leaf index must be an integer in 0..${PQ_LEAVES - 1}.`);
  }
  const secrets: Uint8Array[] = [];
  const meta = new Uint8Array(2);
  meta[0] = leafIndex;
  for (let i = 0; i < WOTS_CHAINS; i++) {
    meta[1] = i;
    secrets.push(keccak256(concatBytes(SEED_TAG, seed, meta)));
  }
  return secrets;
}

/** Build the full 16-leaf Mini-XMSS Merkle tree from a 32-byte seed. */
export function buildPqTree(seed: Uint8Array): PqTree {
  const leaves: Uint8Array[] = [];
  for (let leaf = 0; leaf < PQ_LEAVES; leaf++) {
    const secrets = deriveLeafSecrets(seed, leaf);
    const tips = secrets.map((secret, i) => wotsChain(secret, leaf, i, 0, WOTS_MAX));
    leaves.push(leafHashFromTips(leaf, tips));
  }
  const layers: Uint8Array[][] = [leaves];
  let level = leaves;
  for (let h = 0; h < PQ_HEIGHT; h++) {
    const next: Uint8Array[] = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(merkleParent(level[i] as Uint8Array, level[i + 1] as Uint8Array));
    }
    layers.push(next);
    level = next;
  }
  const root = toHex(level[0] as Uint8Array) as `0x${string}`;
  return { root, height: PQ_HEIGHT, scheme: PQ_SCHEME, layers };
}

/** Create a plaintext JSON-serializable backup holding the seed and derived root. */
export function createPqBackup(seed: Uint8Array, label?: string): PqBackup {
  const tree = buildPqTree(seed);
  return {
    format: PQ_BACKUP_FORMAT,
    v: PQ_VERSION,
    scheme: PQ_SCHEME,
    height: PQ_HEIGHT,
    root: tree.root,
    seed: toHex(seed) as `0x${string}`,
    usedLeaves: [],
    ...(label ? { label } : {}),
  };
}

/** Parse and strictly verify a PQ backup file, re-deriving its root from the seed. */
export function parsePqBackup(raw: string): PqBackup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Backup file is not valid JSON.");
  }
  if (typeof parsed !== "object" || parsed === null) throw new Error("Backup file must be a JSON object.");
  const r = parsed as Record<string, unknown>;
  if (r.format !== PQ_BACKUP_FORMAT) throw new Error("Not a post-quantum key backup file.");
  if (r.v !== PQ_VERSION || r.scheme !== PQ_SCHEME || r.height !== PQ_HEIGHT) {
    throw new Error("Unsupported post-quantum backup parameters.");
  }
  if (typeof r.seed !== "string" || typeof r.root !== "string") {
    throw new Error("Backup is missing seed or root.");
  }
  const seedBytes = fromHex32(r.seed);
  const rootBytes = fromHex32(r.root);
  if (seedBytes === null || rootBytes === null) throw new Error("Backup seed or root is not 32-byte hex.");
  if (!Array.isArray(r.usedLeaves)) throw new Error("Backup usedLeaves must be an array.");
  const seen = new Set<number>();
  for (const item of r.usedLeaves) {
    if (typeof item !== "number" || !Number.isInteger(item) || item < 0 || item >= PQ_LEAVES || seen.has(item)) {
      throw new Error("Backup usedLeaves contains an invalid or duplicate leaf index.");
    }
    seen.add(item);
  }
  const derived = buildPqTree(seedBytes);
  const derivedBytes = fromHex32(derived.root) as Uint8Array;
  if (!bytesEqual(derivedBytes, rootBytes)) {
    throw new Error("Backup root does not match its seed — the file was modified or corrupted.");
  }
  const label = typeof r.label === "string" && r.label.length > 0 ? r.label : undefined;
  return {
    format: PQ_BACKUP_FORMAT,
    v: PQ_VERSION,
    scheme: PQ_SCHEME,
    height: PQ_HEIGHT,
    root: derived.root,
    seed: toHex(seedBytes) as `0x${string}`,
    usedLeaves: [...seen].sort((a, b) => a - b),
    ...(label ? { label } : {}),
  };
}

/** Return the first unused leaf index in 0..15, or null when all 16 leaves are spent. */
export function nextUnusedLeaf(backup: PqBackup): number | null {
  const used = new Set(backup.usedLeaves);
  for (let i = 0; i < PQ_LEAVES; i++) {
    if (!used.has(i)) return i;
  }
  return null;
}

/** Sign a statement with an unused WOTS+ leaf and return both the statement and updated backup. */
export function signStatement(
  backup: PqBackup,
  input: SignStatementInput,
  precomputedTree?: PqTree,
): { readonly statement: PqStatement; readonly nextBackup: PqBackup } {
  if (!ADDR_RE.test(input.token)) throw new Error("Invalid token address.");
  if (input.body.length === 0 || input.body.length > PQ_MAX_BODY_CHARS) {
    throw new Error(`Statement body must be 1..${PQ_MAX_BODY_CHARS} characters.`);
  }
  if (!Number.isInteger(input.issuedAt) || input.issuedAt <= 0) {
    throw new Error("Invalid issuedAt timestamp.");
  }
  const leafIndex = input.leafIndex ?? nextUnusedLeaf(backup);
  if (leafIndex === null || !Number.isInteger(leafIndex) || leafIndex < 0 || leafIndex >= PQ_LEAVES) {
    throw new Error("No unused post-quantum leaves remain in this key backup.");
  }
  if (backup.usedLeaves.includes(leafIndex)) {
    throw new Error(`Leaf ${leafIndex} has already been used. Never reuse a one-time WOTS+ leaf.`);
  }

  const seedBytes = fromHex32(backup.seed);
  if (seedBytes === null) throw new Error("Backup seed is invalid.");
  const tree = precomputedTree ?? buildPqTree(seedBytes);
  if (tree.root !== backup.root.toLowerCase()) throw new Error("Backup root does not match seed.");

  const body: PqStatementBody = {
    v: PQ_VERSION,
    scheme: PQ_SCHEME,
    chainId: PQ_BASE_CHAIN_ID,
    token: input.token,
    root: tree.root,
    leafIndex,
    issuedAt: input.issuedAt,
    kind: input.kind,
    body: input.body,
  };
  const digest = statementHash(body);
  const digits = wotsDigits(digest);
  const secrets = deriveLeafSecrets(seedBytes, leafIndex);
  const sig = secrets.map((secret, i) => toHex(wotsChain(secret, leafIndex, i, 0, digits[i] as number)));

  const authPath: string[] = [];
  let idx = leafIndex;
  for (let h = 0; h < PQ_HEIGHT; h++) {
    const layer = tree.layers[h] as readonly Uint8Array[];
    authPath.push(toHex(layer[idx ^ 1] as Uint8Array));
    idx >>= 1;
  }

  const nextBackup: PqBackup = {
    ...backup,
    usedLeaves: [...backup.usedLeaves, leafIndex].sort((a, b) => a - b),
  };
  return {
    statement: { ...body, sig, authPath },
    nextBackup,
  };
}

/** Build an ERC-7572 base64 `contractURI` embedding the compact `pq` root commitment. */
export function encodePqContractUri(base: Record<string, unknown>, root: string): string {
  const parsedRoot = fromHex32(root);
  if (parsedRoot === null) throw new Error("PQ root must be 32-byte hex.");
  const commitment: PqCommitment = {
    v: PQ_VERSION,
    scheme: PQ_SCHEME,
    height: PQ_HEIGHT,
    root: toHex(parsedRoot) as `0x${string}`,
  };
  const json = JSON.stringify({ ...base, pq: commitment });
  const bytes = utf8(json);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i] as number);
  return `data:application/json;base64,${btoa(binary)}`;
}
