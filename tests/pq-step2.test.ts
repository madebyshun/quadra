import { encodeAbiParameters } from "viem";
import { describe, expect, it } from "vitest";
import { contractUri, metadataProblem } from "@/adapters/http/launchpad";
import { createPqBackup } from "@/lib/pqSign";
import { parseContractUriPq, PQ_HEIGHT, PQ_SCHEME, PQ_VERSION } from "@/lib/pqVerify";
import { CONTRACT_URI_SELECTOR, quantumRows, readContractUriPq } from "@/skills/pq";
import { parseScan } from "@/skills/goplus";
import { ADDR, FX } from "./fixtures/base";
import { net, useNet } from "./net";

useNet();

const TOKEN = "0xB200000000000000000000bdb78b7B145fB15d7F";
const FACTORY = "0x006Da367654a487bb277fe25ff54f0fE0f741377";

function seed32(v = 0x77): Uint8Array {
  return new Uint8Array(32).fill(v);
}

describe("Bước 2: contractUri PQ commitment, readContractUriPq, and quantumRows", () => {
  it("embeds validated pq commitment into launchpad contractUri and rejects invalid pqRoot", () => {
    const backup = createPqBackup(seed32());
    const base = { name: "Quantum Coin", symbol: "QCOIN", description: "test", image: "", website: "" };
    expect(metadataProblem({ ...base, pqRoot: backup.root })).toBeNull();
    expect(metadataProblem({ ...base, pqRoot: "0x1234" })).toBe("Post-quantum root must be 32-byte hex");

    const uri = contractUri({ ...base, pqRoot: backup.root });
    expect(parseContractUriPq(uri)).toEqual({
      v: PQ_VERSION,
      scheme: PQ_SCHEME,
      height: PQ_HEIGHT,
      root: backup.root,
    });

    const plainUri = contractUri(base);
    expect(parseContractUriPq(plainUri)).toBeNull();
  });

  it("reads contractURI() from Base RPC and extracts pq root when present", async () => {
    const backup = createPqBackup(seed32(0x88));
    const uri = contractUri({ name: "Q", symbol: "Q", description: "", image: "", website: "", pqRoot: backup.root });
    const encoded = encodeAbiParameters([{ type: "string" }], [uri]);

    net({
      rpc: (method, params) => {
        if (method !== "eth_call") return undefined;
        const call = params[0] as { to: string; data: string };
        if (call.to.toLowerCase() === TOKEN.toLowerCase() && call.data === CONTRACT_URI_SELECTOR) return encoded;
        return "0x";
      },
    });

    expect(await readContractUriPq(TOKEN)).toEqual({
      v: PQ_VERSION,
      scheme: PQ_SCHEME,
      height: PQ_HEIGHT,
      root: backup.root,
    });
    expect(await readContractUriPq("0x1111111111111111111111111111111111111111")).toBeNull();
  });

  it("returns null gracefully when RPC fails on contractURI()", async () => {
    net({ rpc: () => new Response("", { status: 500 }) });
    expect(await readContractUriPq(TOKEN)).toBeNull();
  });

  it("builds quantumRows for launchpad coins, external admin coins, clean coins, and PQ roots", () => {
    const backup = createPqBackup(seed32(0x99));
    const pq = { v: PQ_VERSION, scheme: PQ_SCHEME, height: PQ_HEIGHT, root: backup.root };
    const record = { factory: FACTORY, token: TOKEN, creator: "0xD5C1dFc036F9911348EA8065F73c8123f4013FAB", creatorRecipient: "0xD5C1dFc036F9911348EA8065F73c8123f4013FAB", at: null };

    const lpRows = quantumRows(TOKEN, record, null, pq);
    expect(lpRows.map((r) => [r.label, r.tone])).toEqual([
      ["Quantum posture", "ok"],
      ["Post-quantum root", "ok"],
    ]);
    expect(lpRows[1]?.href).toBe(`/verify?token=${TOKEN}`);

    const degen = parseScan(FX.goplusDegen, ADDR.degen)!;
    // DEGEN is mintable -> informational row (no warn tone so existing verdict score stays unchanged)
    const adminRows = quantumRows(ADDR.degen, null, degen, null);
    expect(adminRows).toHaveLength(1);
    expect(adminRows[0]?.label).toBe("Quantum posture");
    expect(adminRows[0]?.tone).toBeUndefined();

    // Clean external token -> ok posture
    const clean = { ...degen, mintable: "no" as const };
    const cleanRows = quantumRows(ADDR.degen, null, clean, null);
    expect(cleanRows[0]).toMatchObject({ label: "Quantum posture", tone: "ok" });

    // Unknown security & no launchpad & no pq -> empty
    expect(quantumRows(ADDR.degen, null, null, null)).toEqual([]);
  });
});
