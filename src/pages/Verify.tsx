import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BRAND } from "@/brand";
import { BASE } from "@/config/chain";
import { messageOf } from "@/lib/errors";
import { nextUnusedLeaf, parsePqBackup, signStatement, type PqBackup } from "@/lib/pqSign";
import {
  fromHex32,
  PQ_LEAVES,
  verifyStatement,
  type PqCommitment,
  type PqStatement,
  type PqStatementKind,
  type PqVerifyResult,
} from "@/lib/pqVerify";
import { describe, recognize, type Recognized } from "@/lib/verify";
import { PqShare } from "@/features/panels/PqShare";
import { Page } from "@/pages/Page";
import { readContractUriPq } from "@/skills/pq";
import { Crt } from "@/ui/Crt";
import { Gel } from "@/ui/Gel";

const ADDR_RE = /^0x[0-9a-f]{40}$/i;
type VerifyTab = "link" | "pq-verify" | "pq-sign";

function triggerJsonDownload(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** The page body alone — see `DocsBody` for why this is split out. */
export function VerifyBody() {
  const [params] = useSearchParams();
  const initialToken = params.get("token") ?? "";
  const [tab, setTab] = useState<VerifyTab>(() => (ADDR_RE.test(initialToken.trim()) ? "pq-verify" : "link"));

  // Tab 1: Link / tx / address check
  const [link, setLink] = useState("");
  const [result, setResult] = useState<Recognized | null>(null);

  // Tab 2: Post-quantum proof verification
  const [pqToken, setPqToken] = useState(initialToken);
  const [pqRootInput, setPqRootInput] = useState("");
  const [pqChainCommit, setPqChainCommit] = useState<PqCommitment | "none" | "reading" | { readonly error: string } | null>(null);
  const [pqStmtText, setPqStmtText] = useState("");
  const [pqVerifyOut, setPqVerifyOut] = useState<PqVerifyResult | null>(null);

  // Tab 3: Post-quantum creator statement signing (browser-only, zero upload)
  const [backupText, setBackupText] = useState("");
  const [backup, setBackup] = useState<PqBackup | null>(null);
  const [backupErr, setBackupErr] = useState<string | null>(null);
  const [signToken, setSignToken] = useState(initialToken);
  const [signKind, setSignKind] = useState<PqStatementKind>("announcement");
  const [signBody, setSignBody] = useState("");
  const [signedStmt, setSignedStmt] = useState<PqStatement | null>(null);
  const [copiedStmt, setCopiedStmt] = useState(false);
  const [signErr, setSignErr] = useState<string | null>(null);

  const loadOnChainRoot = async (addr: string) => {
    const clean = addr.trim();
    if (!ADDR_RE.test(clean)) {
      setPqChainCommit({ error: "Enter a 20-byte Base token address (0x…)." });
      return;
    }
    setPqChainCommit("reading");
    try {
      const found = await readContractUriPq(clean);
      if (found) {
        setPqChainCommit(found);
        setPqRootInput(found.root);
      } else {
        setPqChainCommit("none");
      }
    } catch (e) {
      setPqChainCommit({ error: messageOf(e) });
    }
  };

  useEffect(() => {
    if (ADDR_RE.test(initialToken.trim())) {
      setTab("pq-verify");
      void loadOnChainRoot(initialToken.trim());
    }
  }, [initialToken]);

  const onVerifyPq = () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(pqStmtText);
    } catch {
      setPqVerifyOut({ ok: false, reason: "Statement is not valid JSON." });
      return;
    }
    if (parsed && typeof parsed === "object" && ("seed" in parsed || (parsed as { format?: unknown }).format === "quadra.pq.backup.v1")) {
      setPqVerifyOut({
        ok: false,
        reason: "You pasted your private PQ backup file (it contains your seed). Never share it — switch to the 'Sign PQ statement' tab to sign first.",
      });
      return;
    }
    const root = pqRootInput.trim();
    if (fromHex32(root) === null) {
      setPqVerifyOut({ ok: false, reason: "Read an on-chain root or paste a 32-byte hex root first." });
      return;
    }
    const token = ADDR_RE.test(pqToken.trim()) ? pqToken.trim() : undefined;
    setPqVerifyOut(verifyStatement(parsed as PqStatement, root, token));
  };

  const loadBackupRaw = (raw: string) => {
    setBackupText(raw);
    setSignedStmt(null);
    setCopiedStmt(false);
    setSignErr(null);
    if (!raw.trim()) {
      setBackup(null);
      setBackupErr(null);
      return;
    }
    try {
      setBackup(parsePqBackup(raw));
      setBackupErr(null);
    } catch (e) {
      setBackup(null);
      setBackupErr(messageOf(e));
    }
  };

  const onBackupFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => loadBackupRaw(String(reader.result ?? ""));
    reader.onerror = () => setBackupErr("Could not read the selected file.");
    reader.readAsText(file);
  };

  const onSignPq = () => {
    if (!backup) return;
    setSignErr(null);
    setCopiedStmt(false);
    try {
      const { statement, nextBackup } = signStatement(backup, {
        token: signToken.trim(),
        kind: signKind,
        body: signBody.trim(),
        issuedAt: Math.floor(Date.now() / 1000),
      });
      const json = JSON.stringify(statement, null, 2);
      setBackup(nextBackup);
      setBackupText(JSON.stringify(nextBackup, null, 2));
      setSignedStmt(statement);
      setPqStmtText(json);
      setPqRootInput(statement.root);
      setPqToken(statement.token);
      setPqVerifyOut(verifyStatement(statement, statement.root, statement.token));
    } catch (e) {
      setSignErr(messageOf(e));
    }
  };

  const copySignedStmt = async () => {
    if (!signedStmt) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(signedStmt, null, 2));
      setCopiedStmt(true);
    } catch {
      setCopiedStmt(false);
    }
  };

  const unused = backup ? nextUnusedLeaf(backup) : null;
  const remaining = backup ? PQ_LEAVES - backup.usedLeaves.length : 0;

  return (
    <div className="stack">
      <p className="panel__lede">
        Check a transaction, an address, or a post-quantum signature directly in your browser. If it does not match, it did not happen.
      </p>

      <div className="row" role="tablist" aria-label="Verification tools">
        <button type="button" role="tab" aria-selected={tab === "link"} className="chip chip--mode" aria-pressed={tab === "link"} onClick={() => setTab("link")}>
          Link / Tx
        </button>
        <button type="button" role="tab" aria-selected={tab === "pq-verify"} className="chip chip--mode" aria-pressed={tab === "pq-verify"} onClick={() => setTab("pq-verify")}>
          Verify PQ proof
        </button>
        <button type="button" role="tab" aria-selected={tab === "pq-sign"} className="chip chip--mode" aria-pressed={tab === "pq-sign"} onClick={() => setTab("pq-sign")}>
          Sign PQ statement
        </button>
      </div>

      {tab === "link" ? (
        <>
          <fieldset className="group">
            <legend>Check a link</legend>
            <label className="label" htmlFor="verify-link">
              Transaction hash or address
            </label>
            <input
              id="verify-link"
              className="field"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="0x…"
              spellCheck={false}
            />
            <div className="row" style={{ marginTop: 10 }}>
              <Gel onClick={() => setResult(recognize(link))} disabled={!link.trim()}>
                Check it
              </Gel>
              <Gel
                quiet
                onClick={() => {
                  setLink("");
                  setResult(null);
                }}
                disabled={!link && result === null}
              >
                Clear
              </Gel>
            </div>
          </fieldset>

          <Crt label="Result">
            {result === null ? (
              <span className="crt__dim">{"// nothing checked yet"}</span>
            ) : (
              <>
                <span>{describe(result)}</span>
                {result.kind === "txHash" ? (
                  <>
                    {"\n\n"}
                    <a
                      href={`${BASE.explorer}/tx/${result.value}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open it on Basescan
                    </a>
                    {"\n"}
                    <span className="crt__dim">
                      {"// read it there yourself — this page is not the authority."}
                      {"\n// or type `tx <hash>` in the Terminal to have it explained."}
                    </span>
                  </>
                ) : null}
              </>
            )}
          </Crt>
        </>
      ) : null}

      {tab === "pq-verify" ? (
        <>
          <fieldset className="group stack">
            <legend>Verify a post-quantum proof (XMSS / WOTS+)</legend>
            <div>
              <label className="label" htmlFor="pq-token">
                Base token address
              </label>
              <div className="row" style={{ marginTop: 4 }}>
                <input
                  id="pq-token"
                  className="field"
                  style={{ flex: 1 }}
                  value={pqToken}
                  onChange={(e) => setPqToken(e.target.value)}
                  placeholder="0x… token with contractURI().pq"
                  spellCheck={false}
                />
                <Gel quiet onClick={() => void loadOnChainRoot(pqToken)} disabled={!pqToken.trim() || pqChainCommit === "reading"}>
                  {pqChainCommit === "reading" ? "Reading…" : "Read on-chain root"}
                </Gel>
              </div>
              {pqChainCommit === "none" ? (
                <p className="dim" style={{ marginTop: 6 }}>No post-quantum root found in this token&apos;s on-chain contractURI.</p>
              ) : pqChainCommit && typeof pqChainCommit === "object" && "error" in pqChainCommit ? (
                <p className="tx__warn" style={{ marginTop: 6 }}>{pqChainCommit.error}</p>
              ) : pqChainCommit && typeof pqChainCommit === "object" ? (
                <p className="tx__ok" style={{ marginTop: 6, wordBreak: "break-all" }}>
                  On-chain root ({pqChainCommit.scheme}, {PQ_LEAVES} leaves): <code className="mono">{pqChainCommit.root}</code>
                </p>
              ) : null}
            </div>

            <div>
              <label className="label" htmlFor="pq-root">
                Expected root (32-byte hex)
              </label>
              <input
                id="pq-root"
                className="field"
                style={{ marginTop: 4 }}
                value={pqRootInput}
                onChange={(e) => setPqRootInput(e.target.value)}
                placeholder="0x…"
                spellCheck={false}
              />
            </div>

            <div>
              <label className="label" htmlFor="pq-stmt">
                Public signed statement JSON (not your private backup file)
              </label>
              <textarea
                id="pq-stmt"
                className="field"
                style={{ marginTop: 4 }}
                rows={6}
                value={pqStmtText}
                onChange={(e) => {
                  setPqStmtText(e.target.value);
                  setPqVerifyOut(null);
                }}
                placeholder='{"v":1,"scheme":"xmss-wots16-keccak256","chainId":8453,...}'
                spellCheck={false}
              />
            </div>

            <div className="row">
              <Gel onClick={onVerifyPq} disabled={!pqStmtText.trim() || !pqRootInput.trim()}>
                Verify proof
              </Gel>
              <Gel
                quiet
                onClick={() => {
                  setPqStmtText("");
                  setPqVerifyOut(null);
                }}
                disabled={!pqStmtText && pqVerifyOut === null}
              >
                Clear proof
              </Gel>
            </div>
          </fieldset>

          <Crt label="Post-quantum verification">
            {pqVerifyOut === null ? (
              <span className="crt__dim">{"// runs locally in your browser using pure keccak256 (67 WOTS+ chains + 4-step Merkle path)"}</span>
            ) : pqVerifyOut.ok ? (
              <span className="crt__ok">
                {`VALID — hash-based signature matches root ${pqVerifyOut.root} (leaf #${pqVerifyOut.leafIndex} of ${PQ_LEAVES}).`}
              </span>
            ) : (
              <span className="crt__amber">{`INVALID — ${pqVerifyOut.reason}`}</span>
            )}
          </Crt>
          {ADDR_RE.test(pqToken.trim()) && ((pqVerifyOut && pqVerifyOut.ok) || (pqChainCommit && typeof pqChainCommit === "object" && "root" in pqChainCommit)) ? (
            <PqShare
              c={{
                token: pqToken.trim(),
                root: pqVerifyOut && pqVerifyOut.ok ? pqVerifyOut.root : (pqChainCommit as PqCommitment).root,
                ...(pqVerifyOut && pqVerifyOut.ok ? { verifiedLeaf: pqVerifyOut.leafIndex } : {}),
              }}
            />
          ) : null}
        </>
      ) : null}

      {tab === "pq-sign" ? (
        <fieldset className="group stack">
          <legend>Sign a post-quantum statement (browser only)</legend>
          <p className="dim">
            Load your private PQ backup file (.json) to sign an official launch, announcement, or migration statement. Secrets never leave your browser; each leaf signs once.
          </p>

          <div>
            <label className="label" htmlFor="pq-backup-file">
              Load private PQ backup (.json)
            </label>
            <div style={{ marginTop: 4 }}>
              <input
                id="pq-backup-file"
                type="file"
                accept="application/json,.json"
                onChange={(e) => onBackupFile(e.target.files?.[0])}
              />
            </div>
          </div>

          <div>
            <label className="label" htmlFor="pq-backup-json">
              Or paste backup JSON
            </label>
            <textarea
              id="pq-backup-json"
              className="field"
              style={{ marginTop: 4 }}
              rows={3}
              value={backupText}
              onChange={(e) => loadBackupRaw(e.target.value)}
              placeholder='{"format":"quadra.pq.backup.v1",...}'
              spellCheck={false}
            />
          </div>

          {backupErr ? <p className="tx__warn">{backupErr}</p> : null}

          {backup ? (
            <>
              <p className="tx__ok" style={{ wordBreak: "break-all" }}>
                Loaded root <code className="mono">{backup.root}</code> · {remaining}/{PQ_LEAVES} leaves remaining
                {unused !== null ? ` (next: leaf #${unused})` : " (exhausted)"}
              </p>

              <div>
                <label className="label" htmlFor="pq-sign-token">
                  Token address on Base
                </label>
                <input
                  id="pq-sign-token"
                  className="field"
                  style={{ marginTop: 4 }}
                  value={signToken}
                  onChange={(e) => setSignToken(e.target.value)}
                  placeholder="0x…"
                  spellCheck={false}
                />
              </div>

              <div>
                <label className="label" htmlFor="pq-sign-kind">
                  Statement kind
                </label>
                <select
                  id="pq-sign-kind"
                  className="field"
                  style={{ marginTop: 4 }}
                  value={signKind}
                  onChange={(e) => setSignKind(e.target.value as PqStatementKind)}
                >
                  <option value="launch">launch</option>
                  <option value="announcement">announcement</option>
                  <option value="migration">migration</option>
                </select>
              </div>

              <div>
                <label className="label" htmlFor="pq-sign-body">
                  Statement text (1–500 characters)
                </label>
                <textarea
                  id="pq-sign-body"
                  className="field"
                  style={{ marginTop: 4 }}
                  rows={3}
                  value={signBody}
                  onChange={(e) => setSignBody(e.target.value)}
                  placeholder="Official notice bound to this token's on-chain PQ root…"
                />
              </div>

              <div className="row">
                <Gel onClick={onSignPq} disabled={unused === null || !signToken.trim() || !signBody.trim()}>
                  {unused !== null ? `Sign with leaf #${unused}` : "No leaves left"}
                </Gel>
                {signedStmt ? (
                  <>
                    <Gel quiet onClick={() => void copySignedStmt()}>
                      {copiedStmt ? "Copied signed JSON" : "Copy signed JSON"}
                    </Gel>
                    <Gel quiet onClick={() => setTab("pq-verify")}>
                      View verification →
                    </Gel>
                    <Gel quiet onClick={() => triggerJsonDownload(`${BRAND.slug}-pq-backup-updated.json`, backup)}>
                      Download updated backup (.json)
                    </Gel>
                  </>
                ) : null}
              </div>

              {signErr ? <p className="tx__warn">{signErr}</p> : null}
              {signedStmt ? (
                <p className="tx__ok">
                  Signed with leaf #{signedStmt.leafIndex} and verified against root. Download the updated backup so leaf #{signedStmt.leafIndex} is never reused.
                </p>
              ) : null}
            </>
          ) : null}
        </fieldset>
      ) : null}
    </div>
  );
}

export function Verify() {
  return (
    <Page title="Verify">
      <VerifyBody />
    </Page>
  );
}
