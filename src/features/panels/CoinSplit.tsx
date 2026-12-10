import { useEffect, useState, type ReactNode } from "react";
import { messageOf } from "@/lib/errors";
import { createSplitterData, distributeData, MAX_PAYEES, parsePayees, pendingOf, predictSplitter, splitterFactory, type Splitter } from "@/lib/feeSplitter";
import { hasCode, setRecipientData } from "@/lib/revenueShare";
import { collectTx } from "@/adapters/http/launchpad";
import { pendingFees } from "@/skills/launchpad";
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

export function SplitView({
  token,
  factory,
  symbol,
  splitter,
  currencies,
  keys,
  onDone,
}: {
  token: string;
  factory: string;
  symbol: string;
  splitter: Splitter;
  currencies: readonly [Currency, Currency];
  keys: readonly [string, string];
  onDone: () => void;
}) {
  const { wallet, signingProvider } = useWalletSession();
  const me = wallet?.kind === "ready" ? wallet.account : null;
  type Read = { readonly here: readonly [bigint, bigint]; readonly pool: readonly [bigint, bigint] | null };
  const [read, setRead] = useState<Read | "reading" | { readonly problem: string }>("reading");
  const steps = useTxSteps();

  const [k0, k1] = keys;
  useEffect(() => {
    let live = true;
    (async (): Promise<Read> => {
      const here = await Promise.all([pendingOf(splitter.address, k0), pendingOf(splitter.address, k1)]);
      // what a collect would pay out now, read as an eth_call; a pool that cannot be read is not a zero
      const pool = await pendingFees(factory, token).then(
        (f) => [k0, k1].map((k) => (k.toLowerCase() === token.toLowerCase() ? f.inToken : f.inQuote)) as unknown as readonly [bigint, bigint],
        () => null,
      );
      return { here: [here[0]!, here[1]!], pool };
    })().then(
      (r) => live && setRead(r),
      (e: unknown) => live && setRead({ problem: messageOf(e) }),
    );
    return () => {
      live = false;
    };
  }, [splitter.address, factory, token, k0, k1]);

  const run = async (collect: boolean, which: readonly (0 | 1)[]) => {
    const done = await steps.run(signingProvider(), me!, [
      ...(collect ? [{ label: `collect ${symbol}'s fees from its pool`, build: () => collectTx(factory, token) }] : []),
      ...which.map((i) => ({ label: `distribute the ${currencies[i].symbol}`, build: () => ({ to: splitter.address, data: distributeData(keys[i]) }) })),
    ]);
    if (done !== null) onDone();
  };

  const amount = (n: bigint, i: 0 | 1) => `${tokenAmount(n, currencies[i].decimals)} ${currencies[i].symbol}`;

  let body: ReactNode;
  if (read === "reading") body = <p className="dim">Reading what waits to be split…</p>;
  else if ("problem" in read) body = <p className="tx__warn">What waits to be split was not checked: {read.problem}</p>;
  else {
    const { here, pool } = read;
    const inPool = pool !== null && (pool[0] > 0n || pool[1] > 0n);
    // after a collect, a currency is distributed when anything of it waits here or arrives from the pool
    const after = ([0, 1] as const).filter((i) => here[i] > 0n || (pool !== null && pool[i] > 0n));
    const blocked = steps.running || me === null;
    const label = (text: string) => (me === null ? "Connect a wallet first" : text);
    body = (
      <>
        <dl className="split__waits">
          <dt>in the pool</dt>
          <dd>{pool === null ? <span className="tx__warn">not checked</span> : `${amount(pool[0], 0)} · ${amount(pool[1], 1)}`}</dd>
          <dt>in the splitter</dt>
          <dd>
            {amount(here[0], 0)} · {amount(here[1], 1)}
          </dd>
        </dl>
        {inPool ? (
          <Gel disabled={blocked} onClick={() => void run(true, after)}>
            {label("Collect & distribute")}
          </Gel>
        ) : after.length > 0 ? (
          <Gel disabled={blocked} onClick={() => void run(false, after)}>
            {label("Distribute")}
          </Gel>
        ) : (
          <p className="dim">Nothing waits to be split yet: fees arrive with trades.</p>
        )}
      </>
    );
  }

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
      {body}
      <p className="dim">The pool&apos;s figure is before the protocol&apos;s 20%. Anyone may collect and distribute; each wallet gets its share directly.</p>
      <TxStepList states={steps.states} label="Fee split progress" />
    </fieldset>
  );
}
