import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { toHex } from "@/lib/keccak";
import {
  buildPqTree,
  createPqBackup,
  deriveLeafSecrets,
  encodePqContractUri,
  generatePqSeed,
  nextUnusedLeaf,
  parsePqBackup,
  PQ_BACKUP_FORMAT,
  signStatement,
  type PqBackup,
} from "@/lib/pqSign";
import {
  bytesEqual,
  fromHex32,
  parseContractUriPq,
  PQ_BASE_CHAIN_ID,
  PQ_HEIGHT,
  PQ_LEAVES,
  PQ_MAX_BODY_CHARS,
  PQ_SCHEME,
  PQ_VERSION,
  statementHash,
  verifyStatement,
  verifyXmss,
  wotsDigits,
  WOTS_CHAINS,
  type PqStatement,
} from "@/lib/pqVerify";

const TOKEN = "0xB200000000000000000000bdb78b7B145fB15d7F";
const OTHER_TOKEN = "0x11eaab3DD001b61c8d35079E1AdC270de60F5F79";

function fixedSeed(byte = 0x42): Uint8Array {
  const s = new Uint8Array(32);
  for (let i = 0; i < 32; i++) s[i] = (byte + i) & 0xff;
  return s;
}

function flipLastHexChar(hex: string): string {
  const last = hex.slice(-1).toLowerCase();
  return hex.slice(0, -1) + (last === "0" ? "1" : "0");
}

describe("pqVerify & pqSign (Mini-XMSS / WOTS+ over keccak256)", () => {
  it("computes exact WOTS+ base-16 digits and checksum at extremes (0x00 and 0xff)", () => {
    const zeros = wotsDigits(new Uint8Array(32).fill(0x00));
    expect(zeros).toHaveLength(WOTS_CHAINS);
    // 64 * 15 = 960 = 0x3c0
    expect(zeros.slice(0, 64).every((d) => d === 0)).toBe(true);
    expect(zeros.slice(64)).toEqual([3, 12, 0]);

    const ones = wotsDigits(new Uint8Array(32).fill(0xff));
    expect(ones.slice(0, 64).every((d) => d === 15)).toBe(true);
    expect(ones.slice(64)).toEqual([0, 0, 0]);

    expect(() => wotsDigits(new Uint8Array(31))).toThrow(/32 bytes/);
  });

  it("checks bytesEqual across equal, different, and mismatched lengths", () => {
    expect(bytesEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
    expect(bytesEqual(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
    expect(bytesEqual(new Uint8Array([1, 2]), new Uint8Array([1]))).toBe(false);
  });

  it("generates 32-byte seeds via default and custom RNG", () => {
    const def = generatePqSeed();
    expect(def).toHaveLength(32);
    const custom = generatePqSeed((buf) => buf.fill(7));
    expect(custom.every((b) => b === 7)).toBe(true);
  });

  it("rejects invalid seed or leafIndex in deriveLeafSecrets", () => {
    expect(() => deriveLeafSecrets(new Uint8Array(16), 0)).toThrow(/32 bytes/);
    expect(() => deriveLeafSecrets(fixedSeed(), -1)).toThrow(/0..15/);
    expect(() => deriveLeafSecrets(fixedSeed(), 16)).toThrow(/0..15/);
    expect(() => deriveLeafSecrets(fixedSeed(), 1.5)).toThrow(/0..15/);
  });

  it("signs and verifies every leaf 0..15 end-to-end and tracks usedLeaves", () => {
    const seed = fixedSeed(0x11);
    const tree = buildPqTree(seed);
    let backup = createPqBackup(seed, "launch key");
    expect(backup.label).toBe("launch key");
    expect(backup.usedLeaves).toEqual([]);

    for (let leaf = 0; leaf < PQ_LEAVES; leaf++) {
      expect(nextUnusedLeaf(backup)).toBe(leaf);
      const { statement, nextBackup } = signStatement(
        backup,
        {
          token: TOKEN,
          kind: leaf === 0 ? "launch" : "announcement",
          body: `signed message #${leaf}`,
          issuedAt: 1_764_800_000 + leaf,
        },
        leaf === 0 ? undefined : tree,
      );
      expect(statement.leafIndex).toBe(leaf);
      expect(statement.sig).toHaveLength(WOTS_CHAINS);
      expect(statement.authPath).toHaveLength(PQ_HEIGHT);

      const res = verifyStatement(statement, backup.root, TOKEN.toLowerCase());
      expect(res).toEqual({ ok: true, leafIndex: leaf, root: backup.root });
      backup = nextBackup;
    }

    expect(nextUnusedLeaf(backup)).toBeNull();
    expect(backup.usedLeaves).toEqual(Array.from({ length: PQ_LEAVES }, (_, i) => i));
    expect(() =>
      signStatement(backup, {
        token: TOKEN,
        kind: "announcement",
        body: "one too many",
        issuedAt: 1_764_800_999,
      }),
    ).toThrow(/No unused/);
  });

  it("refuses to reuse an already spent WOTS+ leaf and validates signStatement inputs", () => {
    const initial = createPqBackup(fixedSeed(0x22));
    expect(initial.label).toBeUndefined();
    const { nextBackup } = signStatement(initial, {
      token: TOKEN,
      kind: "launch",
      body: "genesis",
      issuedAt: 1_764_800_000,
      leafIndex: 3,
    });
    expect(nextBackup.usedLeaves).toEqual([3]);
    expect(nextUnusedLeaf(nextBackup)).toBe(0);

    expect(() =>
      signStatement(nextBackup, {
        token: TOKEN,
        kind: "announcement",
        body: "reuse attempt",
        issuedAt: 1_764_800_001,
        leafIndex: 3,
      }),
    ).toThrow(/already been used/);

    expect(() =>
      signStatement(initial, { token: "not-an-address", kind: "launch", body: "hi", issuedAt: 1 }),
    ).toThrow(/Invalid token/);
    expect(() =>
      signStatement(initial, { token: TOKEN, kind: "launch", body: "", issuedAt: 1 }),
    ).toThrow(/1\.\.500/);
    expect(() =>
      signStatement(initial, { token: TOKEN, kind: "launch", body: "x".repeat(PQ_MAX_BODY_CHARS + 1), issuedAt: 1 }),
    ).toThrow(/1\.\.500/);
    expect(() =>
      signStatement(initial, { token: TOKEN, kind: "launch", body: "ok", issuedAt: 0 }),
    ).toThrow(/issuedAt/);
    expect(() =>
      signStatement(initial, { token: TOKEN, kind: "launch", body: "ok", issuedAt: 1, leafIndex: 16 }),
    ).toThrow(/No unused/);

    const badSeedBackup: PqBackup = { ...initial, seed: "0xbad" as `0x${string}` };
    expect(() =>
      signStatement(badSeedBackup, { token: TOKEN, kind: "launch", body: "ok", issuedAt: 1 }),
    ).toThrow(/seed is invalid/);

    const badRootBackup: PqBackup = { ...initial, root: flipLastHexChar(initial.root) as `0x${string}` };
    expect(() =>
      signStatement(badRootBackup, { token: TOKEN, kind: "launch", body: "ok", issuedAt: 1 }),
    ).toThrow(/root does not match/);
  });

  it("rejects every single-bit tamper in statement fields, signature, and authPath", () => {
    const backup = createPqBackup(fixedSeed(0x33));
    const { statement } = signStatement(backup, {
      token: TOKEN,
      kind: "migration",
      body: "official migration notice",
      issuedAt: 1_764_800_123,
    });
    expect(verifyStatement(statement, backup.root).ok).toBe(true);

    // Tamper body, issuedAt, leafIndex, sig[0], sig[66], authPath[0], authPath[3]
    expect(verifyStatement({ ...statement, body: "official migration notice!" }, backup.root).ok).toBe(false);
    expect(verifyStatement({ ...statement, issuedAt: statement.issuedAt + 1 }, backup.root).ok).toBe(false);
    expect(verifyStatement({ ...statement, leafIndex: 1 }, backup.root).ok).toBe(false);

    const badSig0 = [...statement.sig];
    badSig0[0] = flipLastHexChar(badSig0[0]!);
    expect(verifyStatement({ ...statement, sig: badSig0 }, backup.root).ok).toBe(false);

    const badSigLast = [...statement.sig];
    badSigLast[WOTS_CHAINS - 1] = flipLastHexChar(badSigLast[WOTS_CHAINS - 1]!);
    expect(verifyStatement({ ...statement, sig: badSigLast }, backup.root).ok).toBe(false);

    const badAuth0 = [...statement.authPath];
    badAuth0[0] = flipLastHexChar(badAuth0[0]!);
    expect(verifyStatement({ ...statement, authPath: badAuth0 }, backup.root).ok).toBe(false);

    const badAuth3 = [...statement.authPath];
    badAuth3[PQ_HEIGHT - 1] = flipLastHexChar(badAuth3[PQ_HEIGHT - 1]!);
    expect(verifyStatement({ ...statement, authPath: badAuth3 }, backup.root).ok).toBe(false);

    // Structural rejections in verifyStatement
    expect(verifyStatement({ ...statement, v: 2 as unknown as 1 }, backup.root).ok).toBe(false);
    expect(verifyStatement({ ...statement, scheme: "other" as unknown as typeof PQ_SCHEME }, backup.root).ok).toBe(false);
    expect(verifyStatement({ ...statement, chainId: 1 }, backup.root).ok).toBe(false);
    expect(verifyStatement({ ...statement, token: "0x1234" }, backup.root).ok).toBe(false);
    expect(verifyStatement(statement, backup.root, OTHER_TOKEN).ok).toBe(false);
    expect(verifyStatement({ ...statement, kind: "bogus" as unknown as "launch" }, backup.root).ok).toBe(false);
    expect(verifyStatement({ ...statement, issuedAt: -1 }, backup.root).ok).toBe(false);
    expect(verifyStatement({ ...statement, body: "" }, backup.root).ok).toBe(false);
    expect(verifyStatement(statement, flipLastHexChar(backup.root)).ok).toBe(false);
    expect(verifyStatement(statement, "not-hex").ok).toBe(false);
  });

  it("rejects malformed inputs in verifyXmss directly", () => {
    const backup = createPqBackup(fixedSeed(0x44));
    const { statement } = signStatement(backup, {
      token: TOKEN,
      kind: "launch",
      body: "hello",
      issuedAt: 1_764_800_000,
    });
    const digest = statementHash(statement);
    const proof = { leafIndex: statement.leafIndex, sig: statement.sig, authPath: statement.authPath };

    expect(verifyXmss(digest, proof, backup.root)).toBe(true);
    expect(verifyXmss(new Uint8Array(16), proof, backup.root)).toBe(false);
    expect(verifyXmss(digest, proof, "0x1234")).toBe(false);
    expect(verifyXmss(digest, { ...proof, leafIndex: -1 }, backup.root)).toBe(false);
    expect(verifyXmss(digest, { ...proof, leafIndex: 16 }, backup.root)).toBe(false);
    expect(verifyXmss(digest, { ...proof, sig: proof.sig.slice(0, 10) }, backup.root)).toBe(false);
    expect(verifyXmss(digest, { ...proof, authPath: proof.authPath.slice(0, 2) }, backup.root)).toBe(false);
    expect(verifyXmss(digest, { ...proof, sig: ["0xbad", ...proof.sig.slice(1)] }, backup.root)).toBe(false);
    expect(verifyXmss(digest, { ...proof, authPath: ["0xbad", ...proof.authPath.slice(1)] }, backup.root)).toBe(false);
  });

  it("round-trips and strictly validates PQ backup JSON files", () => {
    const backup = createPqBackup(fixedSeed(0x55), "treasury");
    const { nextBackup } = signStatement(backup, {
      token: TOKEN,
      kind: "launch",
      body: "hi",
      issuedAt: 1_764_800_000,
      leafIndex: 5,
    });
    const parsed = parsePqBackup(JSON.stringify(nextBackup));
    expect(parsed).toEqual(nextBackup);

    const noLabel = parsePqBackup(JSON.stringify(createPqBackup(fixedSeed(0x56))));
    expect(noLabel.label).toBeUndefined();

    expect(() => parsePqBackup("{not json")).toThrow(/valid JSON/);
    expect(() => parsePqBackup("null")).toThrow(/JSON object/);
    expect(() => parsePqBackup(JSON.stringify({ ...nextBackup, format: "wrong" }))).toThrow(/Not a post-quantum/);
    expect(() => parsePqBackup(JSON.stringify({ ...nextBackup, height: 8 }))).toThrow(/Unsupported/);
    expect(() => parsePqBackup(JSON.stringify({ ...nextBackup, seed: 123 }))).toThrow(/missing seed/);
    expect(() => parsePqBackup(JSON.stringify({ ...nextBackup, seed: "0x12" }))).toThrow(/32-byte hex/);
    expect(() => parsePqBackup(JSON.stringify({ ...nextBackup, usedLeaves: "nope" }))).toThrow(/array/);
    expect(() => parsePqBackup(JSON.stringify({ ...nextBackup, usedLeaves: [1, 1] }))).toThrow(/duplicate/);
    expect(() => parsePqBackup(JSON.stringify({ ...nextBackup, usedLeaves: [99] }))).toThrow(/invalid/);
    expect(() =>
      parsePqBackup(JSON.stringify({ ...nextBackup, root: flipLastHexChar(nextBackup.root) })),
    ).toThrow(/modified or corrupted/);
  }, 30_000);

  it("encodes and parses ERC-7572 contractURI pq commitments", () => {
    const tree = buildPqTree(fixedSeed(0x66));
    const uri = encodePqContractUri({ name: "Test Coin — Base", symbol: "TST" }, tree.root);
    expect(uri.startsWith("data:application/json;base64,")).toBe(true);
    expect(parseContractUriPq(uri)).toEqual({
      v: PQ_VERSION,
      scheme: PQ_SCHEME,
      height: PQ_HEIGHT,
      root: tree.root,
    });

    // Raw JSON form also accepted
    const raw = JSON.stringify({ pq: { v: 1, scheme: PQ_SCHEME, height: 4, root: tree.root.toUpperCase().replace("0X", "0x") } });
    expect(parseContractUriPq(raw)?.root).toBe(tree.root);

    // Invalid forms return null
    expect(parseContractUriPq("https://example.com/meta.json")).toBeNull();
    expect(parseContractUriPq("data:application/json;base64,!!!invalid!!!")).toBeNull();
    expect(parseContractUriPq("{bad json")).toBeNull();
    expect(parseContractUriPq("null")).toBeNull();
    expect(parseContractUriPq(JSON.stringify({ name: "no pq" }))).toBeNull();
    expect(parseContractUriPq(JSON.stringify({ pq: { v: 2, scheme: PQ_SCHEME, height: 4, root: tree.root } }))).toBeNull();
    expect(parseContractUriPq(JSON.stringify({ pq: { v: 1, scheme: PQ_SCHEME, height: 4, root: "0x123" } }))).toBeNull();

    expect(() => encodePqContractUri({ name: "x" }, "0x123")).toThrow(/32-byte hex/);
    expect(fromHex32(tree.root)).toHaveLength(32);
    expect(toHex(fromHex32(tree.root)!)).toBe(tree.root);
    expect(PQ_BASE_CHAIN_ID).toBe(8453);
    expect(PQ_BACKUP_FORMAT).toBe("quadra.pq.backup.v1");
  });

  it("preserves Hard Rule 5: zero fetch in pq modules and zero keygen in pqVerify", () => {
    const verifySrc = readFileSync(resolve(process.cwd(), "src/lib/pqVerify.ts"), "utf8");
    const signSrc = readFileSync(resolve(process.cwd(), "src/lib/pqSign.ts"), "utf8");
    expect(verifySrc).not.toMatch(/\bfetch\s*\(/);
    expect(signSrc).not.toMatch(/\bfetch\s*\(/);
    expect(verifySrc).not.toMatch(/getRandomValues|generatePqSeed/);
    const dummy: PqStatement | null = null;
    expect(dummy).toBeNull();
  });
});
