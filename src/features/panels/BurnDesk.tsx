import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { BRAND } from "@/brand";
import { CONTRACTS } from "@/config/chain";
import { LAUNCHPAD_DECIMALS } from "@/config/launchpad";
import { parseAmount } from "@/lib/amount";
import { readBackstop, type Backstop } from "@/lib/backstop";
import { messageOf } from "@/lib/errors";
import { buyAndBurnData, furnaceOf, type Furnace } from "@/lib/furnace";
import { minOutFor, poolKeyOf, quoteV4, zeroForOneFor } from "@/lib/v4swap";
import { launchOf } from "@/skills/launchpad";
import { explorer, short, tokenAmount } from "@/skills/format";
import { Gel } from "@/ui/Gel";
import { useWalletSession } from "@/ui/WalletProvider";
import { TxStepList, useTxSteps } from "@/features/panels/TxSteps";

/**
 * The token's burns, in two places (owner, 2026-12-04: "build 1 2 3", after a holder read 13 sells to 3 buys
 * and no burn on the chart):
 * - `CoinBurns`: the coin page shows what the furnace and the Backstop have burnt, read from the chain.
 * - `TreasuryDesk`: in the Wallet window, for the treasury wallet only, the furnace's buyback (`buyAndBurn`,
 *   the one burn that prints a BUY on the chart) and a top-up of the Backstop's bid with the treasury's own
 *   ETH (all of it bids; sent to the furnace, half would come back). Each signed in the treasury's wallet; no
 *   key is held anywhere (hard rule 5), and each leaves a post naming its transaction.
 */

export const SUPPLY = 10n ** 27n;
/** The most a buyback may fall short of the Quoter's figure, in basis points (the policy on /about: 2%). */
export const BUYBACK_SLIP_BPS = 200;

/** Total burnt, in whole coins, and its share of the supply with two decimals ("2.21%"). */
export function burntLine(total: bigint): string {
  const bps = (total * 10_000n) / SUPPLY;
  return `${tokenAmount(total, LAUNCHPAD_DECIMALS, 0)} ${BRAND.ticker} . ${(Number(bps) / 100).toFixed(2)}% of supply`;
}

/** The post after a buyback or a top-up, in the brand's voice: lowercase, ASCII, the transaction linked. */
export function burnPost(kind: "buyback" | "topup", eth: bigint, hash: string): string {
  const amount = tokenAmount(eth, 18, 6);
  const line = kind === "buyback" ? `furnace / bought back ${BRAND.ticker.toLowerCase()} with ${amount} eth, every coin burned` : `backstop / ${amount} eth added to the bid under ${BRAND.ticker.toLowerCase()}, what it buys is burned`;
  return `https://x.com/intent/post?text=${encodeURIComponent(`${line}\n\n${explorer.tx(hash)}`)}`;
}

type Read<T> = "reading" | { readonly problem: string } | { readonly ok: T };

function useChain<T>(read: () => Promise<T>, fresh: number): Read<T> {
  const [state, setState] = useState<Read<T>>("reading");
  useEffect(() => {
    let live = true;
    setState("reading");
    read().then(
      (ok) => live && setState({ ok }),
      (e) => live && setState({ problem: messageOf(e) }),
    );
    return () => {
      live = false;
    };
  }, [read, fresh]);
  return state;
}

const readOwnBackstop = () => (CONTRACTS.backstop ? readBackstop(CONTRACTS.backstop) : Promise.resolve(null));

/** The coin page's burn block for a coin whose fees go to a furnace; the Backstop only for the app's own token. */
export function CoinBurns({ token, symbol, furnace }: { token: string; symbol: string; furnace: Furnace }) {
  const own = CONTRACTS.token !== null && token.toLowerCase() === CONTRACTS.token.toLowerCase();
  const backstop = useChain(useCallback(() => (own ? readOwnBackstop() : Promise.resolve(null)), [own]), 0);
  const b: Backstop | null = typeof backstop === "object" && "ok" in backstop ? backstop.ok : null;
  const bShown = backstop === "reading" ? "…" : "problem" in backstop ? "not read" : null;
  const total = furnace.burnedFromFees + furnace.burnedFromBuybacks + (b?.burned ?? 0n);
  return (
    <fieldset className="group">
      <legend>{symbol} burned</legend>
      <ul className="notes">
        <li className="notes__row"><span>burned from fees, at once</span> <strong>{tokenAmount(furnace.burnedFromFees, LAUNCHPAD_DECIMALS, 0)}</strong></li>
        <li className="notes__row"><span>burned by buybacks</span> <strong>{tokenAmount(furnace.burnedFromBuybacks, LAUNCHPAD_DECIMALS, 0)} for {tokenAmount(furnace.quoteSpent, 18, 6)} ETH</strong></li>
        {own ? <li className="notes__row"><span>burned by the backstop</span> <strong>{b ? tokenAmount(b.burned, LAUNCHPAD_DECIMALS, 0) : bShown}</strong></li> : null}
        <li className="notes__row"><span>in all</span> <strong>{own && bShown !== null ? "not read" : burntLine(total)}</strong></li>
        <li className="notes__row"><span>ETH waiting for the next buyback</span> <strong>{tokenAmount(furnace.toBuy, 18, 6)} ETH</strong></li>
      </ul>
      <p className="dim">
        Burns from fees never show on a chart: the coins go straight to the dead address. A buyback is a real buy in the pool; a fill of the backstop&apos;s bid is a seller&apos;s sell.{" "}
        <a href={explorer.address(furnace.address)}>{short(furnace.address)}</a>
        {own ? <> . <Link to="/about">how it works</Link></> : null}
      </p>
    </fieldset>
  );
}

type Desk = { readonly furnace: Furnace; readonly quote: bigint | null; readonly quoteProblem: string | null; readonly backstop: Backstop | null };

async function readDesk(): Promise<Desk> {
  const token = CONTRACTS.token as string;
  const record = await launchOf(token);
  if (record === null) throw new Error(`the launchpad has no record of ${short(token)}.`);
  const furnace = await furnaceOf(record, token);
  if (furnace === null) throw new Error(`${short(record.creatorRecipient)} does not answer as ${BRAND.ticker}'s furnace.`);
  const backstop = await readOwnBackstop();
  if (furnace.toBuy === 0n) return { furnace, quote: null, quoteProblem: null, backstop };
  const pool = await poolKeyOf(token);
  if (pool === null) throw new Error(`no pool recorded for ${short(token)}.`);
  try {
    const q = await quoteV4(pool.key, zeroForOneFor(pool, "buy"), furnace.toBuy);
    return { furnace, quote: q.amountOut, quoteProblem: null, backstop };
  } catch (e) {
    return { furnace, quote: null, quoteProblem: messageOf(e), backstop };
  }
}

/** True when `account` is the treasury the furnace and the Backstop answer to. */
export const isTreasury = (account: string) => CONTRACTS.treasury !== null && account.toLowerCase() === CONTRACTS.treasury.toLowerCase();

/** The Wallet window's desk for the treasury: buy back and burn, and top up the Backstop. */
export function TreasuryDesk({ account }: { account: string }) {
  const { signingProvider } = useWalletSession();
  const [fresh, setFresh] = useState(0);
  const desk = useChain(readDesk, fresh);
  const steps = useTxSteps();
  const [topUp, setTopUp] = useState("");
  const [done, setDone] = useState<{ kind: "buyback" | "topup"; eth: bigint; hash: string } | null>(null);

  if (desk === "reading") return <p className="dim">Reading the furnace and the backstop…</p>;
  if ("problem" in desk) return <p className="tx__warn">The furnace was not read: {desk.problem}</p>;
  const { furnace, quote, quoteProblem, backstop } = desk.ok;
  const minOut = quote === null ? null : minOutFor(quote, BUYBACK_SLIP_BPS);

  let wei: bigint | null = null;
  let topUpProblem: string | null = null;
  if (topUp.trim() !== "") {
    try {
      wei = parseAmount(topUp, 18);
      if (wei === 0n) topUpProblem = "More than zero, please.";
    } catch (e) {
      topUpProblem = messageOf(e);
    }
  }

  const buyback = async () => {
    const amount = furnace.toBuy;
    const receipts = await steps.run(signingProvider(), account, [
      { label: `Buy back and burn ${BRAND.ticker} with ${tokenAmount(amount, 18, 6)} ETH`, build: () => ({ to: furnace.address, data: buyAndBurnData(amount, minOut as bigint) }) },
    ]);
    if (receipts !== null) {
      setDone({ kind: "buyback", eth: amount, hash: steps.hashes()[0]! });
      setFresh((n) => n + 1);
    }
  };
  const addToBid = async () => {
    const amount = wei as bigint;
    const receipts = await steps.run(signingProvider(), account, [{ label: `Add ${tokenAmount(amount, 18, 6)} ETH to the backstop's bid`, build: () => ({ to: CONTRACTS.backstop as string, value: amount, plain: true }) }]);
    if (receipts !== null) {
      setDone({ kind: "topup", eth: amount, hash: steps.hashes()[0]! });
      setTopUp("");
      setFresh((n) => n + 1);
    }
  };

  return (
    <div className="stack">
      <p className="dim">Only the treasury sees this. Nothing here runs by itself: each action is one signature in this wallet, simulated first.</p>
      <ul className="notes">
        <li className="notes__row"><span>ETH waiting in the furnace</span> <strong>{tokenAmount(furnace.toBuy, 18, 6)} ETH</strong></li>
        <li className="notes__row"><span>it buys now</span> <strong>{quote !== null ? `${tokenAmount(quote, LAUNCHPAD_DECIMALS, 0)} ${BRAND.ticker}, at least ${tokenAmount(minOut as bigint, LAUNCHPAD_DECIMALS, 0)}` : quoteProblem ?? "nothing waiting"}</strong></li>
        <li className="notes__row"><span>backstop</span> <strong>{backstop ? `${backstop.placed ? "bid placed" : "no bid"} . ${tokenAmount(backstop.waiting, 18, 6)} ETH waiting for a poke . ${tokenAmount(backstop.burned, LAUNCHPAD_DECIMALS, 0)} burned` : "not set"}</strong></li>
      </ul>
      <div className="row">
        <Gel onClick={buyback} disabled={steps.running || quote === null}>
          {quote === null ? "Nothing to buy back" : "Buy back & burn"}
        </Gel>
      </div>
      {backstop ? (
        <div className="row">
          <label>
            ETH for the backstop{" "}
            <input className="field field--short" inputMode="decimal" value={topUp} onChange={(e) => setTopUp(e.target.value)} aria-label="ETH for the backstop" />
          </label>
          <Gel quiet onClick={addToBid} disabled={steps.running || wei === null || topUpProblem !== null}>
            {topUpProblem ?? "Add to the bid"}
          </Gel>
        </div>
      ) : null}
      <p className="dim">The backstop places what it holds at its next poke (every 6 hours, or anyone&apos;s).</p>
      <TxStepList states={steps.states} label="Treasury steps" />
      {done ? (
        <p>
          Confirmed. <a href={burnPost(done.kind, done.eth, done.hash)} target="_blank" rel="noopener noreferrer">Post it on X</a>
        </p>
      ) : null}
    </div>
  );
}
