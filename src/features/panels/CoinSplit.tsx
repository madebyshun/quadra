import { useEffect, useState } from "react";
import { messageOf } from "@/lib/errors";
import { createSplitterData, distributeData, MAX_PAYEES, parsePayees, pendingOf, predictSplitter, splitterFactory, type Splitter } from "@/lib/feeSplitter";
import { hasCode, setRecipientData } from "@/lib/revenueShare";
import { short, tokenAmount } from "@/skills/format";
import type { LaunchRecord } from "@/skills/launchpad";
import { Gel } from "@/ui/Gel";
import { useWalletSession } from "@/ui/WalletProvider";
import { TxStepList, useTxSteps } from "@/features/panels/TxSteps";
import "./CoinSplit.css";

/**
 * A coin's creator share split between several wallets (2026-12-10), on its page: the form for the
 * current recipient, and — once the recipient IS a splitter — who gets what and a Distribute anyone may
 * press. One signature to make the splitter, one to hand the 80% to it.
 */

type Currency = { readonly symbol: string; readonly decimals: number };
type Provider = () => ReturnType<ReturnType<typeof useWalletSession>["signingProvider"]>;

const pct = (bps: number) => `${bps / 100}%`;

function randomSalt(): `0x${string}` {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return `0x${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}`;
}

export function SplitForm({ token, record, me, provider, onDone }: { token: string; record: LaunchRecord; me: string; provider: Provider; onDone: () => void }) {
  const [rows, setRows] = useState([
    { address: "", percent: "" },
    { address: "", percent: "" },
  ]);
  const [sure, setSure] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const steps = useTxSteps();
  const at = splitterFactory();

  const edit = (i: number, key: "address" | "percent", value: string) => setRows((r) => r.map((row, j) => (j === i ? { ...row, [key]: value } : row)));

  const split = async () => {
    setProblem(null);
    let payees;
    let predicted: string;
    const salt = randomSalt();
    try {
      payees = parsePayees(rows);
      predicted = await predictSplitter(at!, me, payees, salt);
      if (await hasCode(predicted)) throw new Error("A splitter already sits at that address. Try again.");
    } catch (e) {
      return setProblem(messageOf(e));
    }
    const done = await steps.run(provider(), me, [
      { label: "create the fee splitter", build: () => ({ to: at!, data: createSplitterData(payees, salt) }) },
      { label: `hand the 80% to it, for good (${short(predicted)})`, build: () => ({ to: record.factory, data: setRecipientData(token, predicted) }) },
    ]);
    if (done !== null) onDone();
  };

  return (
    <div className="stack">
      <p>
        <strong>Split it between wallets.</strong> Up to {MAX_PAYEES} wallets, each a fixed share. The coin&apos;s pool and fee stay as they are; only where the 80% lands changes. This is for good: the
        splitter has no owner and nothing can change its shares.
      </p>
      {at === null ? (
        <p className="dim">Not available yet: the splitter factory is not deployed. It waits on the owner deploying and verifying it.</p>
      ) : (
        <>
          {rows.map((row, i) => (
            <div className="group__row split__row" key={i}>
              <input className="field mono" aria-label={`Split wallet ${i + 1}`} placeholder="0x…" value={row.address} onChange={(e) => edit(i, "address", e.target.value)} />
              <input className="field" inputMode="decimal" aria-label={`Split share ${i + 1} in percent`} placeholder="%" value={row.percent} onChange={(e) => edit(i, "percent", e.target.value)} />
            </div>
          ))}
          <Gel quiet disabled={rows.length >= MAX_PAYEES} onClick={() => setRows((r) => [...r, { address: "", percent: "" }])}>
            Add a wallet
          </Gel>
          <label className="row">
            <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> I understand this cannot be undone.
          </label>
          <Gel quiet disabled={steps.running || !sure} onClick={() => void split()}>
            Split the 80%
          </Gel>
        </>
      )}
      {problem ? <p className="tx__warn">{problem}</p> : null}
      <TxStepList states={steps.states} label="Fee split progress" />
    </div>
  );
}

export function SplitView({ symbol, splitter, currencies, keys, onDone }: { symbol: string; splitter: Splitter; currencies: readonly [Currency, Currency]; keys: readonly [string, string]; onDone: () => void }) {
  const { wallet, signingProvider } = useWalletSession();
  const me = wallet?.kind === "ready" ? wallet.account : null;
  const [pending, setPending] = useState<readonly [bigint, bigint] | "reading" | { readonly problem: string }>("reading");
  const steps = useTxSteps();

  const [k0, k1] = keys;
  useEffect(() => {
    let live = true;
    Promise.all([pendingOf(splitter.address, k0), pendingOf(splitter.address, k1)]).then(
      (p) => live && setPending([p[0]!, p[1]!]),
      (e: unknown) => live && setPending({ problem: messageOf(e) }),
    );
    return () => {
      live = false;
    };
  }, [splitter.address, k0, k1]);

  const distribute = async (i: 0 | 1) => {
    const done = await steps.run(signingProvider(), me!, [{ label: `distribute the ${currencies[i].symbol}`, build: () => ({ to: splitter.address, data: distributeData(keys[i]) }) }]);
    if (done !== null) onDone();
  };

  return (
    <fieldset className="group">
      <legend>Where the 80% goes</legend>
      <p>
        {symbol}&apos;s creator share goes to a fee splitter, <span className="mono">{short(splitter.address)}</span>, fixed for good:
      </p>
      <ul className="notes">
        {splitter.payees.map((p) => (
          <li key={p.address}>
            <span className="mono">{short(p.address)}</span> {pct(p.bps)}
            {me !== null && me.toLowerCase() === p.address.toLowerCase() ? " (you)" : ""}
          </li>
        ))}
      </ul>
      {pending === "reading" ? (
        <p className="dim">Reading what waits to be split…</p>
      ) : "problem" in pending ? (
        <p className="tx__warn">What waits to be split was not checked: {pending.problem}</p>
      ) : (
        ([0, 1] as const).map((i) => (
          <div className="group__row" key={i}>
            <span>
              waiting: {tokenAmount(pending[i], currencies[i].decimals)} {currencies[i].symbol}
            </span>
            {pending[i] > 0n ? (
              <Gel quiet disabled={steps.running || me === null} onClick={() => void distribute(i)}>
                {me === null ? "Connect a wallet first" : `Distribute ${currencies[i].symbol}`}
              </Gel>
            ) : null}
          </div>
        ))
      )}
      <p className="dim">Fees reach the splitter when anyone collects the coin. Anyone may distribute; each wallet gets its share directly.</p>
      <TxStepList states={steps.states} label="Fee split progress" />
    </fieldset>
  );
}
