import { decodeAbiParameters } from "viem";
import { parseContractUriPq, type PqCommitment } from "@/lib/pqVerify";
import { short } from "@/skills/format";
import type { Scan } from "@/skills/goplus";
import { ethCall } from "@/skills/http";
import type { LaunchRecord } from "@/skills/launchpad";
import { row, type Row } from "@/skills/types";

/** `keccak256("contractURI()")[0..4]` — ERC-7572 contract-level metadata selector. */
export const CONTRACT_URI_SELECTOR = "0xe8a3d485";

/** Read `contractURI()` from a Base token contract and extract its validated `pq` root commitment, if any. */
export async function readContractUriPq(token: string): Promise<PqCommitment | null> {
  try {
    const raw = await ethCall(token, CONTRACT_URI_SELECTOR);
    if (!raw || raw === "0x") return null;
    const [uri] = decodeAbiParameters([{ type: "string" }], raw as `0x${string}`);
    return parseContractUriPq(uri);
  } catch {
    return null;
  }
}

const ADMIN_POWER_KEYS = [
  "proxy",
  "mintable",
  "transferPausable",
  "blacklist",
  "ownerCanChangeBalance",
  "takeBackOwnership",
] as const satisfies readonly (keyof Scan)[];

/**
 * Quantum posture rows for Token Verdict:
 * - Launchpad tokens: immutable contract, no admin key, LP locked forever (always `ok`).
 * - External tokens: reports whether GoPlus detected active admin powers whose ECDSA key would be in scope.
 * - Any token with a valid ERC-7572 `pq` root in `contractURI()`: surfaces the on-chain XMSS root (`ok`).
 */
export function quantumRows(
  token: string,
  launchpad: LaunchRecord | null | undefined,
  security: Scan | null | undefined,
  pq: PqCommitment | null,
): Row[] {
  const rows: Row[] = [];
  if (launchpad) {
    rows.push(
      row(
        "Quantum posture",
        "no admin key, no mint, LP locked forever — breaking ECDSA cannot alter supply, hook, or liquidity",
        { tone: "ok" },
      ),
    );
  } else if (security) {
    const active = ADMIN_POWER_KEYS.some((k) => security[k] === "yes");
    const allClear = ADMIN_POWER_KEYS.every((k) => security[k] === "no");
    if (active) {
      rows.push(
        row(
          "Quantum posture",
          "contract has active admin powers — if its admin key is exposed on chain, those powers are exposed too",
        ),
      );
    } else if (allClear) {
      rows.push(row("Quantum posture", "no active admin powers reported by GoPlus", { tone: "ok" }));
    }
  }
  if (pq) {
    rows.push(
      row(
        "Post-quantum root",
        `${short(pq.root)} (16-leaf XMSS commitment in contractURI)`,
        { tone: "ok", href: `/verify?token=${token}` },
      ),
    );
  }
  return rows;
}
