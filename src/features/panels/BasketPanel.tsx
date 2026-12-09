import { useBasketRecovery } from "@/features/panels/useBasketRecovery";
import { RebalancePreview } from "@/features/panels/RebalancePreview";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { baseStocks, spots, type BaseStock } from "@/adapters/http/markets";
import { quoteSwap, type SwapQuote } from "@/adapters/http/relay";
import { quoteBest, spenderOf, venueOf } from "@/lib/bestQuote";
import { BASE, CONTRACTS, USDC } from "@/config/chain";
import { TRADE_CRYPTO } from "@/config/markets";
import { sameAddress } from "@/lib/address";
import { formatAmount, parseAmount } from "@/lib/amount";
import { basketProblem, MAX_LEGS, MIN_TOP_UP_LEG, PRESETS, split, topUp, weightsNow, type BasketAsset, type Leg } from "@/lib/basket";
import { allowance, approveData, balanceOf, type Asset } from "@/lib/erc20";
import { buyData, buyWithPermitData, deadlineFrom, routerLeg, signPermit, totalOf, type RouterLeg } from "@/lib/basketRouter";
import { messageOf } from "@/lib/errors";
import { RESTRICTED_TEXT, useStocksClosed } from "@/lib/region";
import { tokenReceived, type TxRequest } from "@/lib/transact";
import { QUOTE_ACCOUNT } from "@/skills/depth";
import { tokenAmount, usd } from "@/skills/format";
import { Crt } from "@/ui/Crt";
import { Gel } from "@/ui/Gel";
import { useWalletSession } from "@/ui/WalletProvider";
import { TxStepList, useTxSteps, type Step } from "@/features/panels/TxSteps";
import { transfersPaused } from "@/features/panels/TradePanel";
import { useBasketBatch } from "@/features/panels/useBasketBatch";
import { BasketRecipes } from "@/features/panels/BasketRecipes";
import { parseRecipe, recipeLink } from "@/lib/basketRecipes";
import { measureStrength, type Strength } from "@/lib/basketStrength";
import { BasketShare } from "@/features/panels/BasketShare";
import { useOpenWindow } from "@/features/openWindow";

/**
 * Treasury Basket (2026-11-13): buy a basket of Coinbase stocks and verified crypto on Base with
 * USDC, each asset landing in YOUR wallet — no index token, no manager, no basket fee. One Relay swap
 * per asset, the same engine as Swap (`quoteSwap` → `checkSwap`, exact approvals, simulation before
 * the wallet sees anything, the delivered amount read from each receipt).
 *
 * Review quotes every leg, one at a time (Relay rate-limits a burst — MEASURED), and refuses to go on
 * if any leg would move its market more than `LOUD`% — a basket is only as liquid as its thinnest
 * asset. Signing takes a FRESH quote for each leg at its own moment: seven legs take longer than a
 * quote lives. A U.S. visitor is offered no stock (lib/region.ts), and a stock whose transfers are
 * paused is never quoted.
 */

/** Impact above this blocks the basket. */
export const LOUD = 2;
const SLIPPAGE_BPS = 100;
const USDC_ASSET: Asset = { kind: "erc20", address: USDC.address, symbol: "USDC", decimals: USDC.decimals };

/**
 * Relay's pace. MEASURED 2026-11-13: three quotes in a row went through and the fourth was refused
 * "Could not process request. Please try again later." — so quotes are spaced, and a refusal with
 * those words is asked again after a pause, twice. The pauses are here, not inline, so tests run
 * them at zero.
 */
export const PACE = { gapMs: 1200, retryMs: [2500, 6000] as readonly number[] };
const BUSY = /could not process request|try again later/i;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A Relay request, asked again while Relay says it is busy. */
async function retrying<T>(ask: () => Promise<T>): Promise<T> {
  const tries = [0, ...PACE.retryMs];
  let last: unknown;
  for (const [i, wait] of tries.entries()) {
    if (i > 0) await sleep(wait);
    try {
      return await ask();
    } catch (e) {
      if (!BUSY.test(messageOf(e))) throw e;
      last = e;
    }
  }
  throw last;
}

/** One leg's quote, asked again while Relay says it is busy. */
/**
 * One leg's quote. With `aero`, the better of Aero's own pool and Relay (`quoteBest`); without, Relay
 * alone — for the BasketRouter path, whose deployed contract calls Relay's pinned contracts only, so
 * the review never shows a price that path could not sign.
 */
export async function quoteLeg(user: string, asset: BasketAsset, amount: bigint, aero = true): Promise<SwapQuote> {
  const req = { user, sell: USDC_ASSET, buy: asAsset(asset), amount, slippageBps: SLIPPAGE_BPS };
  return retrying(() => (aero ? quoteBest(req) : quoteSwap(req)));
}

type Row = { readonly symbol: string; readonly weight: string };
type Priced = { readonly leg: Leg; readonly amount: bigint; readonly quote: SwapQuote | null; readonly problem: string | null };

/** What a leg delivered, summed from its receipt's Transfer logs to the buyer (`tokenReceived`). */
const arrived = (amount: bigint, a: BasketAsset) => `arrived: ${tokenAmount(amount, a.decimals, 4)} ${a.symbol}`;
const asAsset = (a: BasketAsset): Asset => ({ kind: "erc20", address: a.address, symbol: a.symbol, decimals: a.decimals });
const impactOf = (q: SwapQuote) => (q.impact === null ? null : Math.abs(Number(q.impact)));

/** Every asset a basket may hold, by symbol (upper-cased): Coinbase's stocks by ticker and symbol, and the verified crypto (crypto wins bare ticker collisions like VVV vs Valvoline VVVc). */
export function catalog(stocks: ReadonlyMap<string, BaseStock>): Map<string, BasketAsset & { readonly paused: boolean; readonly name?: string }> {
  const out = new Map<string, BasketAsset & { readonly paused: boolean; readonly name?: string }>();
  for (const [ticker, s] of stocks) {
    const a = { symbol: s.symbol, address: s.address, decimals: s.decimals, kind: "stock" as const, name: s.name, paused: transfersPaused(s) };
    out.set(ticker.toUpperCase(), a);
    out.set(s.symbol.toUpperCase(), a);
  }
  for (const c of TRADE_CRYPTO) if (!sameAddress(c.address, USDC.address)) out.set(c.symbol.toUpperCase(), { symbol: c.symbol, address: c.address, decimals: c.decimals, kind: "crypto", paused: false });
  return out;
}

function BasketAssetInput({ index, value, options, disabled, onChange, onNext }: {
  index: number;
  value: string;
  options: readonly (BasketAsset & { name?: string })[];
  disabled: boolean;
  onChange: (symbol: string) => void;
  onNext: () => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const query = value.trim().toUpperCase();
  const matches = useMemo(() => options
    .filter((asset) => asset.symbol.toUpperCase().includes(query) || asset.name?.toUpperCase().includes(query))
    .sort((a, b) => Number(b.symbol.toUpperCase().startsWith(query)) - Number(a.symbol.toUpperCase().startsWith(query)))
    .slice(0, 6), [options, query]);
  const expanded = open && !disabled;
  const select = (symbol: string) => {
    onChange(symbol);
    setOpen(false);
    onNext();
  };

  return (
    <div className="bk__asset-picker">
      <input
        className="field bk__sym-input"
        aria-label={`Asset ${index + 1}`}
        data-asset-index={index}
        role="combobox"
        aria-autocomplete="list"
        aria-controls={id}
        aria-expanded={expanded}
        aria-activedescendant={expanded && matches[active] ? `${id}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        value={value}
        placeholder="Ticker"
        onFocus={() => { setOpen(true); setActive(-1); }}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(event) => {
          onChange(event.currentTarget.value);
          setActive(-1);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && expanded) {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
          } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
            if (matches.length) setActive((previous) => event.key === "ArrowDown"
              ? (previous + 1) % matches.length
              : (previous <= 0 ? matches.length - 1 : previous - 1));
          } else if (event.key === "Enter") {
            event.preventDefault();
            const pick = expanded ? matches[active] : undefined;
            if (pick) select(pick.symbol);
            else {
              setOpen(false);
              onNext();
            }
          }
        }}
      />
      {expanded ? (
        <div className="bk__asset-menu">
          <ul id={id} role="listbox" aria-label="Matching assets">
            {matches.map((asset, position) => (
              <li
                id={`${id}-${position}`}
                key={asset.address}
                role="option"
                aria-selected={active === position}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => select(asset.symbol)}
              >
                <span className="mono">{asset.symbol}</span>
                <span>{asset.name ?? "Base crypto"}</span>
              </li>
            ))}
          </ul>
          {!matches.length ? <p role="status">{options.length ? "No matching assets." : "No assets available yet."}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

export function BasketPanel({ requestedAsset, onAssetHandled }: {
  requestedAsset?: string | null;
  onAssetHandled?: () => void;
} = {}) {
  const { wallet, signingProvider, connectInjected } = useWalletSession();
  const openWindow = useOpenWindow();
  const closed = useStocksClosed();
  const [list, setList] = useState<ReturnType<typeof catalog> | { readonly problem: string } | null>(null);
  const [rows, setRows] = useState<readonly Row[]>(PRESETS[0]!.picks.map(([s, w]) => ({ symbol: s, weight: String(w) })));
  const [name, setName] = useState("My basket");
  const [strength, setStrength] = useState<Strength | null>(null);
  const [strengthProgress, setStrengthProgress] = useState<string | null>(null);
  const [strengthAt, setStrengthAt] = useState<number | null>(null);
  const [heldRefresh, setHeldRefresh] = useState(0);
  const [heldProblem, setHeldProblem] = useState(false);
  const [amount, setAmount] = useState("");
  const [activeAllocationRow, setActiveAllocationRow] = useState<number | null>(null);
  const [top, setTop] = useState(false);
  const [held, setHeld] = useState<readonly bigint[] | null>(null);
  const [review, setReview] = useState<{ readonly priced: readonly Priced[]; readonly balance: bigint; readonly at: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** what each buyable leg delivered — `null` for one not bought yet, or whose receipt could not be read */
  const [got, setGot] = useState<readonly (bigint | null)[] | null>(null);
  /** how many legs at the FRONT of the plan have confirmed — a failed leg is retried from here */
  const [bought, setBought] = useState(0);
  const steps = useTxSteps({}, true);
  const ready = wallet?.kind === "ready" ? wallet : null;
  const recovery = useBasketRecovery(ready?.account ?? null);
  const activeAccount = useRef(ready?.account);
  activeAccount.current = ready?.account;
  const batch = useBasketBatch(ready?.account ?? null, signingProvider);
  const canBatch = batch.capability === "supported" || batch.capability === "ready";
  /** Aero's better prices are shown only when the way this wallet will buy can sign them: a batch, or step by step. */
  const aeroSignable = canBatch || !CONTRACTS.basketRouter;
  const [routerBusy, setRouterBusy] = useState(false);
  const purchaseLocked = routerBusy || recovery.locked || strengthProgress !== null || busy || steps.running || batch.working || batch.pending !== null;

  useEffect(() => {
    setReview(null);
    setBought(0);
    setGot(null);
    steps.reset();
  }, [ready?.account]);

  useEffect(() => {
    let live = true;
    baseStocks().then(
      (m) => live && setList(catalog(m)),
      (e: unknown) => live && setList({ problem: messageOf(e) }),
    );
    return () => {
      live = false;
    };
  }, []);

  // the basket as typed, resolved against the catalog — an unknown symbol is a problem, never a guess
  const assetOptions = useMemo(() => {
    if (!list || "problem" in list) return [];
    return [...new Map([...list.values()]
      .filter((asset) => !asset.paused && (!closed || asset.kind === "crypto"))
      .map((asset) => [asset.address.toLowerCase(), asset])).values()];
  }, [list, closed]);

  const resolved = useMemo((): { readonly legs: readonly Leg[]; readonly problem: string | null } => {
    if (list === null) return { legs: [], problem: "Reading Coinbase's list of stocks…" };
    if ("problem" in list) return { legs: [], problem: `Coinbase's list of stocks could not be read: ${list.problem}` };
    const legs: Leg[] = [];
    for (const r of rows) {
      if (!r.symbol.trim()) return { legs: [], problem: "Enter an asset for each row." };
      const a = list.get(r.symbol.trim().toUpperCase());
      if (!a) return { legs: [], problem: `${r.symbol.trim() || "An empty row"} is not a Coinbase stock or a listed token on ${BASE.name}.` };
      if (a.paused) return { legs: [], problem: `${a.symbol}'s transfers are paused by its issuer — it cannot be bought now.` };
      if (closed && a.kind === "stock") return { legs: [], problem: RESTRICTED_TEXT };
      legs.push({ asset: a, weight: Number(r.weight) });
    }
    return { legs, problem: basketProblem(legs) };
  }, [list, rows, closed]);

  const edit = () => {
    setReview(null);
    setStrength(null);
    setStrengthAt(null);
    setError(null);
    setGot(null);
    setBought(0);
    batch.reset();
    steps.reset();
  };

  // what the wallet already holds of each asset, valued at Base's DEX price — for the top-up and "your basket"
  const key = resolved.legs.map((l) => l.asset.address).join();
  useEffect(() => {
    setHeld(null);
    setHeldProblem(false);
    if (!ready || resolved.legs.length === 0) return;
    let live = true;
    const legs = resolved.legs;
    Promise.all([Promise.all(legs.map((l) => balanceOf(asAsset(l.asset), ready.account))), spots("base", legs.map((l) => l.asset.address))]).then(
      ([balances, prices]) => {
        const unknown = legs.some((l, i) => balances[i]! > 0n && prices.get(l.asset.address.toLowerCase())?.price == null);
        if (unknown) { if (live) setHeldProblem(true); return; }
        const value = legs.map((l, i) => {
          const p = prices.get(l.asset.address.toLowerCase())?.price ?? null;
          return p === null ? 0n : BigInt(Math.floor((Number(balances[i]!) / 10 ** l.asset.decimals) * p * 1e6));
        });
        if (live) setHeld(value);
      },
      () => { if (live) setHeldProblem(true); },
    );
    return () => {
      live = false;
    };
  }, [key, ready, bought, batch.complete, heldRefresh]);

  const amounts = (total: bigint): bigint[] => {
    const w = resolved.legs.map((l) => l.weight);
    return top && held ? topUp(total, w, held, MIN_TOP_UP_LEG) : split(total, w);
  };

  const blocker = resolved.problem ?? (!ready ? "Connect a wallet first" : amount.trim() === "" ? "Enter how much USDC to put in" : null);

  const onReview = async () => {
    setBusy(true);
    setError(null);
    try {
      const total = parseAmount(amount, USDC.decimals);
      if (total === 0n) throw new Error("Enter an amount above 0 USDC.");
      const balance = await balanceOf(USDC_ASSET, ready!.account);
      const parts = amounts(total);
      const priced = await priceAll(resolved.legs.map((leg, i) => ({ leg, amount: parts[i]!, quote: null, problem: "not quoted yet" })));
      setReview({ priced, balance, at: Date.now() });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  /** Quote every leg that has none yet, one at a time and spaced — the legs already quoted are kept. */
  const priceAll = async (legs: readonly Priced[]): Promise<Priced[]> => {
    const out: Priced[] = [];
    let asked = 0;
    for (const p of legs) {
      if (p.amount === 0n) {
        out.push({ ...p, quote: null, problem: null });
        continue;
      }
      if (p.quote !== null) {
        out.push(p);
        continue;
      }
      if (asked++ > 0) await sleep(PACE.gapMs);
      try {
        const quote = await quoteLeg(ready!.account, p.leg.asset, p.amount, aeroSignable);
        const impact = impactOf(quote);
        out.push({ ...p, quote, problem: impact !== null && impact > LOUD ? `moves its market ${impact.toFixed(2)}% — too thin for this size` : null });
      } catch (e) {
        out.push({ ...p, quote: null, problem: messageOf(e) });
      }
    }
    return out;
  };

  const onRetry = async () => {
    setBusy(true);
    const priced = await priceAll(review!.priced);
    setReview({ ...review!, priced, at: Date.now() });
    setBusy(false);
  };

  /** Each leg is approve + buy, both built from ONE fresh quote taken when that leg's turn comes. */
  const onBuy = async (from = 0) => {
    const r = review!;
    const account = ready!.account;
    const legs = r.priced.filter((p) => p.quote !== null);
    const fresh = new Map<number, SwapQuote>();
    const plan: Step[] = legs.slice(from).flatMap((p, k): Step[] => {
      const i = from + k;
      return [
        {
          label: `Approve exactly ${formatAmount(p.amount, USDC.decimals)} USDC for ${p.leg.asset.symbol}`,
          build: async (): Promise<TxRequest> => {
            const q = await quoteLeg(account, p.leg.asset, p.amount, aeroSignable);
            const impact = impactOf(q);
            if (impact !== null && impact > LOUD) throw new Error(`${p.leg.asset.symbol} now moves its market ${impact.toFixed(2)}% — review the basket again.`);
            fresh.set(i, q);
            const approve = q.steps.find((s) => s.label.startsWith("Approve"));
            if (approve) return approve.tx;
            // an allowance was already in place; set it to exactly this leg anyway, for the contract this quote uses
            return { to: USDC.address, data: approveData(spenderOf(q), p.amount) };
          },
        },
        { label: `Buy ${p.leg.asset.symbol}`, build: () => fresh.get(i)!.steps.at(-1)!.tx },
      ];
    });
    const done = await steps.run(signingProvider(), account, plan);
    if (activeAccount.current !== account) return;
    setReview({ ...r, at: Date.now(), priced: r.priced.map((p) => ({ ...p, quote: fresh.get(legs.indexOf(p)) ?? p.quote })) });
    if (done !== null) {
      // `done` holds the receipts of the legs attempted, in order; each pair is approve then buy, and
      // every one of those buys confirmed — so every one of them is measured, never `null`
      const measured = [...(got ?? buyable.map(() => null as bigint | null))];
      legs.slice(from).forEach((p, k) => {
        measured[buyable.indexOf(p)] = tokenReceived(done[k * 2 + 1]!, p.leg.asset.address, account);
      });
      setGot(measured);
      setBought(buyable.length);
      return;
    }
    // a leg failed or the wallet refused (MEASURED 2026-11-15: a buy reverted while its approval
    // confirmed, and before this the whole button was dead afterwards): the legs before it DID
    // confirm, so the next attempt must start there rather than at the top
    const confirmed = steps.confirmed();
    if (confirmed > 0) setBought(from + Math.floor(confirmed / 2));
  };

  const onBatchBuy = () => batch.buy(async () => {
    const remaining = buyable.slice(bought);
    const router = CONTRACTS.basketRouter;
    // a leg Aero prices better cannot go through the deployed BasketRouter (Relay's contracts only), so
    // such a basket is signed as raw legs in the same atomic batch instead
    const anyAero = review!.priced.some((p) => p.quote !== null && venueOf(p.quote) === "Aero");
    if (router && !anyAero) {
      // One confirmation for a wallet that can batch: an exact USDC approval to the router and its `buy`
      // in the same atomic batch — the router checks every leg's minimum and refunds what is unused.
      const legs: RouterLeg[] = [];
      for (const p of remaining) {
        if (legs.length > 0) await sleep(PACE.gapMs);
        const { leg, quote } = await retrying(() => routerLeg(router, ready!.account, asAsset(p.leg.asset), p.amount, SLIPPAGE_BPS));
        const impact = impactOf(quote);
        if (impact !== null && impact > LOUD) throw new Error(`${p.leg.asset.symbol} now moves its market ${impact.toFixed(2)}% — review the basket again.`);
        legs.push(leg);
      }
      return [
        { to: USDC.address, data: approveData(router, totalOf(legs)) },
        { to: router, data: buyData(legs, deadlineFrom(Date.now())) },
      ];
    }
    // The batch always signs the Relay quotes the review showed. The Aerodrome/Uniswap multicall
    // quotes different pools (stocks' deep pools sit on CL factory 0x9CB2…7a76, which those
    // published quoters do not serve), so it is never swapped in here behind the review's back.

    const priced: Priced[] = [];
    const rawLegs: { readonly proxy: string; readonly amount: bigint; readonly swap: TxRequest }[] = [];
    const started = Date.now();
    for (const p of remaining) {
      if (rawLegs.length > 0) await sleep(PACE.gapMs);
      const q = await quoteLeg(ready!.account, p.leg.asset, p.amount);
      const impact = impactOf(q);
      if (impact !== null && impact > LOUD) throw new Error(`${p.leg.asset.symbol} now moves its market ${impact.toFixed(2)}% — review the basket again.`);
      if (q.steps.filter((step) => !step.label.startsWith("Approve")).length !== 1) throw new Error("A basket leg needs one same-chain swap. Nothing was sent.");
      rawLegs.push({ proxy: spenderOf(q), amount: p.amount, swap: q.steps.at(-1)!.tx });
      priced.push({ ...p, quote: q });
    }
    // Conservative preparation budget, not a claim about Relay's quote expiry. The wallet
    // simulates the final atomic execution too; on-chain slippage/deadline checks still apply.
    if (Date.now() - started > 30_000) throw new Error("Refreshing the basket took too long. Nothing was sent — try again for fresh quotes.");
    setReview({ ...review!, at: Date.now(), priced: review!.priced.map((p) => priced.find((fresh) => fresh.leg === p.leg) ?? p) });

    // When >5 legs fall back to Relay, merge approvals per proxy (1 approve + N swaps) to stay within the 10-call wallet limit.
    if (rawLegs.length > 5) {
      const totals = new Map<string, { readonly proxy: string; amount: bigint }>();
      for (const leg of rawLegs) {
        const k = leg.proxy.toLowerCase();
        const prev = totals.get(k);
        if (prev) prev.amount += leg.amount;
        else totals.set(k, { proxy: leg.proxy, amount: leg.amount });
      }
      return [
        ...[...totals.values()].map(({ proxy, amount }) => ({ to: USDC.address, data: approveData(proxy, amount) })),
        ...rawLegs.map((l) => l.swap),
      ];
    }
    // For <=5 legs, keep fresh exact interleaved approvals per leg (<=10 calls total).
    return rawLegs.flatMap((l) => [{ to: USDC.address, data: approveData(l.proxy, l.amount) }, l.swap]);
  }, buyable.slice(bought).reduce((s, p) => s + p.amount, 0n));

  /**
   * One transaction through BasketRouter, for a wallet that cannot batch: fresh legs quoted with the
   * router as sender and this wallet as recipient, then `buy` (an allowance already covers the total)
   * or one USDC permit signature and `buyWithPermit`. Simulated before the wallet sees it (TxSteps).
   */
  const onRouterBuy = async (router: string) => {
    const account = ready!.account;
    setError(null);
    setRouterBusy(true);
    try {
      const remaining = buyable.slice(bought);
      const legs: RouterLeg[] = [];
      for (const p of remaining) {
        if (legs.length > 0) await sleep(PACE.gapMs);
        const { leg, quote } = await retrying(() => routerLeg(router, account, asAsset(p.leg.asset), p.amount, SLIPPAGE_BPS));
        const impact = impactOf(quote);
        if (impact !== null && impact > LOUD) throw new Error(`${p.leg.asset.symbol} now moves its market ${impact.toFixed(2)}% — review the basket again.`);
        legs.push(leg);
      }
      const total = totalOf(legs);
      const deadline = deadlineFrom(Date.now());
      const data = (await allowance(USDC.address, account, router)) >= total ? buyData(legs, deadline) : buyWithPermitData(legs, deadline, await signPermit(signingProvider(), account, router, total, deadline));
      // the step runner re-reads the wallet at the click and refuses if the account moved
      setRouterBusy(false);
      const done = await steps.run(signingProvider(), account, [{ label: `Buy the basket (${legs.length} legs) in one transaction`, build: () => ({ to: router, data }) }]);
      if (activeAccount.current !== account || done === null) return;
      const measured = [...(got ?? buyable.map(() => null as bigint | null))];
      remaining.forEach((p, i) => {
        measured[bought + i] = tokenReceived(done[0]!, p.leg.asset.address, account);
      });
      setGot(measured);
      setBought(buyable.length);
    } catch (e) {
      if (activeAccount.current === account) setError(messageOf(e));
    } finally {
      if (activeAccount.current === account) setRouterBusy(false);
    }
  };

  useEffect(() => {
    if (batch.receipts === null || review === null) return;
    const receipts = batch.receipts;
    const measured = [...(got ?? buyable.map(() => null as bigint | null))];
    buyable.slice(bought).forEach((p, i) => {
      measured[bought + i] = receipts.reduce((sum, r) => sum + tokenReceived(r, p.leg.asset.address, ready!.account), 0n);
    });
    setGot(measured);
    setBought(buyable.length);
  }, [batch.receipts]);

  const priced = review?.priced ?? [];
  const total = priced.reduce((s, p) => s + p.amount, 0n);
  const stop = review === null ? null : priced.find((p) => p.problem !== null) ? "A leg cannot be bought — see it above" : review.balance < total ? "Not enough USDC" : null;
  const now = held ? weightsNow(held) : null;
  const buyable = priced.filter((p) => p.quote !== null);

  const recipe = parseRecipe({ name, picks: rows.map((r) => [r.symbol.trim(), Number(r.weight)]) });
  const checkStrength = async () => {
    setStrength(null);
    let asked = 0;
    const result = await measureStrength(resolved.legs, async (leg, amount) => {
      if (asked++ > 0) await sleep(PACE.gapMs);
      return quoteLeg(ready?.account ?? QUOTE_ACCOUNT, leg.asset, amount);
    }, (total, symbol) => setStrengthProgress(`Checking ${usd(total)} · ${symbol}…`));
    setStrength(result);
    setStrengthAt(Date.now());
    setStrengthProgress(null);
  };

  const compositionRef = useRef<HTMLElement>(null);
  const [assetNotice, setAssetNotice] = useState("");
  const handledAsset = useRef<string | null>(null);
  const pendingWeightFocus = useRef<number | null>(null);
  useEffect(() => {
    if (!requestedAsset) {
      handledAsset.current = null;
      return;
    }
    if (!list || purchaseLocked || handledAsset.current === requestedAsset) return;
    handledAsset.current = requestedAsset;
    const asset = assetOptions.find((option) => option.address.toLowerCase() === requestedAsset.toLowerCase());
    if (!asset || "problem" in list) {
      setAssetNotice("This asset is unavailable in Treasury Basket.");
    } else {
      const existing = rows.findIndex((row) => list.get(row.symbol.trim().toUpperCase())?.address.toLowerCase() === asset.address.toLowerCase());
      const empty = rows.findIndex((row) => !row.symbol.trim() && !row.weight.trim());
      if (existing >= 0) {
        compositionRef.current?.querySelector<HTMLInputElement>(`[data-weight-index="${existing}"]`)?.focus();
        setAssetNotice(`${asset.symbol} is already in this basket.`);
      } else if (rows.length >= MAX_LEGS && empty < 0) {
        setAssetNotice(`This basket holds up to ${MAX_LEGS} assets. Remove one to add ${asset.symbol}.`);
      } else {
        edit();
        pendingWeightFocus.current = empty >= 0 ? empty : rows.length;
        const added = { symbol: asset.symbol, weight: "" };
        setRows((current) => empty >= 0
          ? current.map((row, index) => index === empty ? added : row)
          : [...current, added]);
        setAssetNotice(`${asset.symbol} added. Enter its weight.`);
      }
    }
    onAssetHandled?.();
  }, [requestedAsset, list, purchaseLocked, assetOptions, rows, onAssetHandled]);

  useLayoutEffect(() => {
    if (pendingWeightFocus.current === null) return;
    compositionRef.current?.querySelector<HTMLInputElement>(`[data-weight-index="${pendingWeightFocus.current}"]`)?.focus();
    pendingWeightFocus.current = null;
  }, [rows]);
  const pendingAssetFocus = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (pendingAssetFocus.current === null) return;
    compositionRef.current?.querySelector<HTMLInputElement>(`[data-asset-index="${pendingAssetFocus.current}"]`)?.focus();
    pendingAssetFocus.current = null;
  }, [rows.length]);
  const allocationMeterRef = useRef<HTMLDivElement>(null);
  const allocationDrag = useRef<{ x: number; weight: number; width: number; changed: boolean; lastWeight: number; pairTotal: number } | null>(null);
  const [draggingAllocation, setDraggingAllocation] = useState(false);
  const [focusedBoundary, setFocusedBoundary] = useState<number | null>(null);
  const [hoveredBoundary, setHoveredBoundary] = useState<number | null>(null);
  const weightEdit = useRef<{ index: number; weights: readonly number[] } | null>(null);
  const updateWeight = (index: number, input: string) => {
    const baseline = weightEdit.current?.index === index ? weightEdit.current.weights : null;
    const requested = Number(input);
    edit();
    setRows((current) => {
      if (!baseline || current.length !== baseline.length || !Number.isInteger(requested) || requested < 1 || requested > 100) {
        return current.map((row, i) => i === index ? { ...row, weight: input } : row);
      }
      const selected = Math.min(requested, 101 - current.length);
      const remaining = 101 - current.length - selected;
      const previousRemaining = baseline.reduce((sum, weight, i) => sum + (i === index ? 0 : weight - 1), 0);
      let cumulative = 0;
      return current.map((row, i) => {
        if (i === index) return { ...row, weight: String(selected) };
        const before = Math.round(remaining * cumulative / previousRemaining);
        cumulative += baseline[i]! - 1;
        return { ...row, weight: String(1 + Math.round(remaining * cumulative / previousRemaining) - before) };
      });
    });
  };
  const totalWeight = rows.reduce((s, r) => s + (Number.isFinite(Number(r.weight)) ? Number(r.weight) : 0), 0);
  const weightRounded = Math.round(totalWeight * 100) / 100;
  const amountNum = Number(amount);
  const hasValidAmount = amount.trim() !== "" && Number.isFinite(amountNum) && amountNum > 0;
  const allocation = rows.map((row, index) => {
    const weight = Number(row.weight);
    return { index, symbol: row.symbol.trim(), weight: Number.isFinite(weight) && weight > 0 ? weight : 0 };
  }).filter(({ symbol, weight }) => symbol && weight > 0);
  const allocatedWeight = allocation.reduce((sum, item) => sum + item.weight, 0);
  const allocationScale = 100;
  const overAllocated = totalWeight > 100;
  const showAllocationAmounts = hasValidAmount && !overAllocated;
  const unallocated = Math.max(0, 100 - allocatedWeight);
  const allWeightsPositive = allocation.length === rows.length && allocation.length > 0;
  let cumulativeWeight = 0;
  const scaledWeights = allWeightsPositive ? allocation.map(({ weight }) => {
    const previous = Math.round(100 * cumulativeWeight / allocatedWeight);
    cumulativeWeight += weight;
    return Math.round(100 * cumulativeWeight / allocatedWeight) - previous;
  }) : [];
  const canFitWeights = !purchaseLocked && weightRounded !== 100 && scaledWeights.length > 0 && scaledWeights.every((weight) => weight > 0);
  const resizeAllocation = (leftIndex: number, rightIndex: number, pairTotal: number, next: number) => {
    const leftWeight = Math.max(1, Math.min(pairTotal - 1, Math.round(next)));
    if (leftWeight === (allocationDrag.current?.lastWeight ?? Number(rows[leftIndex]?.weight))) return;
    if (allocationDrag.current) allocationDrag.current.lastWeight = leftWeight;
    if (!allocationDrag.current?.changed) {
      edit();
      if (allocationDrag.current) allocationDrag.current.changed = true;
    }
    setRows((current) => current.map((row, index) => {
      if (index === leftIndex) return { ...row, weight: String(leftWeight) };
      if (index === rightIndex) return { ...row, weight: String(pairTotal - leftWeight) };
      return row;
    }));
  };
  let boundaryWeight = 0;
  const allocationHandles = allocation.slice(0, -1).map((left, index) => {
    boundaryWeight += left.weight;
    return { left, right: allocation[index + 1]!, position: boundaryWeight / allocationScale * 100 };
  });
  const currentBoundary = allocationHandles.find(({ left }) => left.index === (draggingAllocation ? focusedBoundary : hoveredBoundary ?? focusedBoundary));
  const canDragAllocation = !purchaseLocked && !overAllocated && allWeightsPositive && allocation.every(({ weight }) => Number.isInteger(weight));
  const activeCount = rows.filter((r) => r.symbol.trim() !== "").length;
  const execMode = canBatch ? "1 SIGN" : CONTRACTS.basketRouter ? "1 TX" : "STEP";

  // with no rows there is nothing to map, so nothing changes
  const equalSplit = () => {
    edit();
    const base = Math.floor(100 / rows.length);
    const rem = 100 - base * rows.length;
    setRows(rows.map((r, i) => ({ ...r, weight: String(base + (i < rem ? 1 : 0)) })));
  };

  const QUICK_AMOUNTS = ["10", "25", "50", "100", "1000", "10000"] as const;

  return (
    <div className="stack basket">
      <header className="mk__hero">
        <div>
          <p className="mk__eyebrow">BASE 8453 / TREASURY BASKET</p>
          <h3 className="mk__title">Treasury Basket</h3>
          <p className="mk__sub">Build a basket of tokenized stocks on Base. Each asset lands directly in your wallet.</p>
        </div>
        <dl className="mk__kpis">
          <div className="mk__kpi">
            <dt>Assets</dt>
            <dd>{activeCount}</dd>
          </div>
          <div className="mk__kpi">
            <dt>Weight</dt>
            <dd>{weightRounded}%</dd>
          </div>
          <div className="mk__kpi">
            <dt>Mode</dt>
            <dd>{execMode}</dd>
          </div>
        </dl>
      </header>

      <div className="mk__strip" role="group" aria-label="Stock basket presets">
        <span className="mk__strip-tag">STOCK PRESETS</span>
        {PRESETS.map((p) => (
          <button
            key={p.name}
            type="button"
            className="mk__pill"
            aria-label={p.name}
            disabled={purchaseLocked}
            aria-pressed={name === p.name}
            onClick={() => {
              edit();
              setRows(p.picks.map(([symbol, weight]) => ({ symbol, weight: String(weight) })));
              setName(p.name);
            }}
          >
            <strong>{p.name}</strong>
            <span className="dim" aria-hidden="true">{p.picks.length}</span>
          </button>
        ))}
      </div>

      {closed ? <p className="crt__amber">{RESTRICTED_TEXT} A basket of crypto only still works.</p> : null}

      {recovery.locked || recovery.note ? (
        <section className="group" aria-label="Basket recovery">
          <h3>basket / recovery</h3>
          <p role="status">{recovery.problem ?? recovery.note ?? "A previous basket transaction is unresolved. Do not buy again."}</p>
          {recovery.pending ? (
            <>
              <p>{recovery.pending.label}</p>
              {recovery.pending.hash ? (
                <a href={`${BASE.explorer}/tx/${recovery.pending.hash}`} target="_blank" rel="noreferrer">
                  check transaction on Base
                </a>
              ) : (
                <p>The wallet did not return a hash. Check wallet activity; nothing will be resubmitted automatically.</p>
              )}
              <Gel quiet onClick={() => void recovery.refresh()}>
                Check previous transaction
              </Gel>
            </>
          ) : null}
        </section>
      ) : null}

      <div className="bk__grid">
        <section ref={compositionRef} className="stack" aria-label="Basket composition">
          <div className="mk__dir-head">
            <h3>{name.trim() || "My basket"}</h3>
            <div className="mk__actions">
              <span className={weightRounded === 100 ? "badge badge--ok" : "badge badge--warn"}>
                {weightRounded}% / 100%
              </span>
              <button type="button" className="chip" disabled={purchaseLocked || rows.length === 0} onClick={equalSplit}>
                Equal split
              </button>
              <button
                type="button"
                className="chip chip--mode"
                aria-label="Add an asset"
                title={rows.length >= MAX_LEGS ? `A basket holds up to ${MAX_LEGS} assets` : undefined}
                disabled={purchaseLocked || rows.length >= MAX_LEGS}
                onClick={() => {
                  edit();
                  pendingAssetFocus.current = rows.length;
                  setRows((current) => [...current, { symbol: "", weight: "" }]);
                }}
              >
                + Add asset
              </button>
            </div>
          </div>

          {assetNotice ? <p className="bk__allocation-note dim" role="status">{assetNotice}</p> : null}
          {rows.length > 0 && weightRounded !== 100 ? (
            <div className="bk__allocation-correction">
              <p className="bk__allocation-note mono" role="status">
                {weightRounded > 100 ? "Reduce" : "Add"} {Math.abs(100 - weightRounded).toFixed(2).replace(/\.?0+$/, "")} percentage points to reach 100%.
              </p>
              {canFitWeights ? (
                <button type="button" className="chip" title="Scale all weights proportionally, rounded to whole percentages" onClick={() => {
                  edit();
                  setRows(rows.map((row, index) => ({ ...row, weight: String(scaledWeights[index]) })));
                }}>Fit to 100%</button>
              ) : null}
            </div>
          ) : null}

          <div className="mk__table-wrap">
            <table className="mk__table">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th className="num">Weight</th>
                  <th className="num">USDC</th>
                  <th className="num" scope="col"><span className="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody role="list" aria-label="Assets and weights">
                {rows.map((r, i) => {
                  const sym = r.symbol.trim().toUpperCase();
                  const meta = list && !("problem" in list) ? list.get(sym) : undefined;
                  const w = Number(r.weight);
                  const pct = Number.isFinite(w) && w > 0 ? w : 0;
                  const shareUsd = showAllocationAmounts ? (amountNum * pct) / 100 : null;
                  return (
                    <tr
                      key={i}
                      role="listitem"
                      data-allocation-active={(activeAllocationRow === i || currentBoundary?.left.index === i || currentBoundary?.right.index === i) || undefined}
                      onMouseEnter={() => setActiveAllocationRow(i)}
                      onMouseLeave={(event) => {
                        if (!event.currentTarget.contains(document.activeElement)) setActiveAllocationRow(null);
                      }}
                    >
                      <td>
                        <div className="bk__asset-cell">
                          <BasketAssetInput
                            index={i}
                            value={r.symbol}
                            options={assetOptions}
                            disabled={purchaseLocked}
                            onChange={(symbol) => {
                              edit();
                              setRows((current) => current.map((row, index) => index === i ? { ...row, symbol } : row));
                            }}
                            onNext={() => compositionRef.current?.querySelector<HTMLInputElement>(`[data-weight-index="${i}"]`)?.focus()}
                          />
                          {meta ? <span className="mk__tag">{meta.kind === "stock" ? "STOCK" : "CRYPTO"}</span> : null}
                        </div>
                      </td>
                      <td className="num">
                        <div className="bk__weight-cell">
                          <input
                            className="field bk__wt-input"
                            aria-label={`Weight ${i + 1}`}
                            data-weight-index={i}
                            onFocus={() => {
                              setActiveAllocationRow(i);
                              weightEdit.current = rows.length > 1 && totalWeight === 100 &&
                                rows.every((row, index) => (index === i || row.symbol.trim()) && Number.isInteger(Number(row.weight)) && Number(row.weight) >= (index === i ? 0 : 1))
                                ? { index: i, weights: rows.map((row) => Number(row.weight)) }
                                : null;
                            }}
                            onBlur={() => {
                              setActiveAllocationRow(null);
                              weightEdit.current = null;
                            }}
                            disabled={purchaseLocked}
                            inputMode="numeric"
                            placeholder="0"
                            value={r.weight}
                            aria-invalid={r.weight !== "" && (!Number.isInteger(w) || w < 1 || w > 100)}
                            title="Up or Down adjusts by 1%. Hold Shift for 5%. A balanced basket redistributes the other weights."
                            onKeyDown={(event) => {
                              if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                              event.preventDefault();
                              const step = (event.shiftKey ? 5 : 1) * (event.key === "ArrowUp" ? 1 : -1);
                              const weight = String(Math.max(1, Math.min(100, (Number.isFinite(w) ? Math.round(w) : 0) + step)));
                              if (weight !== r.weight) updateWeight(i, weight);
                            }}
                            onChange={(e) => updateWeight(i, e.currentTarget.value)}
                          />
                          <span className="dim">%</span>
                        </div>
                      </td>
                      <td className="num mono">
                        {shareUsd !== null ? usd(shareUsd) : <span className="dim">—</span>}
                        {now && resolved.legs[i] ? <div className="bk__now dim">now {now[i]}%</div> : null}
                      </td>
                      <td className="num">
                        <button
                          type="button"
                          className="chip"
                          disabled={purchaseLocked}
                          aria-label={`Remove asset ${i + 1}`}
                          onClick={() => {
                            edit();
                            setRows(rows.filter((_, j) => j !== i));
                          }}
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {showAllocationAmounts ? <p className="bk__allocation-note dim">Estimated USDC per asset, before quotes.</p> : null}
        </section>

        <aside className="mk__trade-box" aria-label="Buy basket">
          <h4 className="mk__trade-title">
            {(() => {
              const label = name.trim() || "basket";
              return `Buy ${label.toLowerCase().endsWith(` on ${BASE.name.toLowerCase()}`) ? label : `${label} on ${BASE.name}`}`;
            })()}
          </h4>

          <label className="group__row">
            <span>Put in</span>
            <input
              className="field"
              aria-label="USDC to put in"
              disabled={purchaseLocked}
              inputMode="decimal"
              placeholder="0.00"
              value={amount}
              onChange={(e) => {
                edit();
                setAmount(e.target.value);
              }}
            />
            <span className="unit">USDC</span>
          </label>

          <div className="basket__quick" role="group" aria-label="Quick USDC amounts">
            {QUICK_AMOUNTS.map((preset) => (
              <button
                key={preset}
                type="button"
                className="chip chip--mode"
                disabled={purchaseLocked}
                aria-pressed={amount.trim() === preset}
                onClick={() => {
                  edit();
                  setAmount(preset);
                }}
              >
                ${Number(preset).toLocaleString("en-US")}
              </button>
            ))}
          </div>

          <section className="bk__allocation" aria-label="Target allocation">
            <div className="bk__allocation-head">
              <h5>Target allocation</h5>
              <span className="mono">{allocation.length} {allocation.length === 1 ? "asset" : "assets"}{unallocated > 0 && allocation.length > 0 ? ` / ${Number(unallocated.toFixed(2))}% unallocated` : ""}</span>
            </div>
            <div className="bk__allocation-chart" data-dragging={draggingAllocation || undefined} data-overallocated={overAllocated || undefined}>
              <div className="bk__allocation-track">
                <div ref={allocationMeterRef} className="bk__allocation-meter" aria-hidden="true">
                  {allocation.map(({ index, weight }) => (
                    <div
                      key={index}
                      className="bk__allocation-segment"
                      data-active={activeAllocationRow === index || undefined}
                      style={{ flexBasis: `${weight / allocationScale * 100}%` }}
                    />
                  ))}
                </div>
                {canDragAllocation ? allocationHandles.map(({ left, right, position }) => {
                  const pairTotal = left.weight + right.weight;
                  if (pairTotal <= 2) return null;
                  const setWeight = (weight: number) => resizeAllocation(left.index, right.index, pairTotal, weight);
                  return (
                    <button
                      key={left.index}
                      type="button"
                      role="slider"
                      className="bk__allocation-handle"
                      style={{ left: `${position}%`, width: `min(24px, ${Math.min(left.weight, right.weight) / allocationScale * 100}%)` }}
                      onFocus={() => setFocusedBoundary(left.index)}
                      onBlur={() => setFocusedBoundary(null)}
                      onPointerEnter={() => setHoveredBoundary(left.index)}
                      onPointerLeave={() => setHoveredBoundary(null)}
                      aria-label={`Adjust ${left.symbol} and ${right.symbol} allocation`}
                      aria-valuemin={1}
                      aria-valuemax={pairTotal - 1}
                      aria-valuenow={left.weight}
                      aria-valuetext={`${left.symbol} ${left.weight}%, ${right.symbol} ${right.weight}%`}
                      title={`${left.symbol} ${left.weight}% / ${right.symbol} ${right.weight}%`}
                      onPointerDown={(event) => {
                        const width = allocationMeterRef.current?.getBoundingClientRect().width;
                        if (event.button !== 0 || !width) return;
                        event.currentTarget.focus({ preventScroll: true });
                        event.currentTarget.setPointerCapture(event.pointerId);
                        allocationDrag.current = { x: event.clientX, weight: left.weight, width, changed: false, lastWeight: left.weight, pairTotal };
                        setDraggingAllocation(true);
                      }}
                      onPointerMove={(event) => {
                        const drag = allocationDrag.current;
                        if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
                        resizeAllocation(left.index, right.index, drag.pairTotal, drag.weight + (event.clientX - drag.x) / drag.width * allocationScale);
                      }}
                      onLostPointerCapture={() => {
                        allocationDrag.current = null;
                        setDraggingAllocation(false);
                      }}
                      onKeyDown={(event) => {
                        const step = event.shiftKey ? 5 : 1;
                        const keys: Record<string, number> = {
                          ArrowLeft: left.weight - step, ArrowDown: left.weight - step,
                          ArrowRight: left.weight + step, ArrowUp: left.weight + step,
                          Home: 1, End: pairTotal - 1,
                        };
                        if (keys[event.key] === undefined) return;
                        event.preventDefault();
                        setWeight(keys[event.key]!);
                      }}
                    />
                  );
                }) : null}
              </div>
              <div className="bk__allocation-axis mono">
                {[0, 0.25, 0.5, 0.75, 1].map((position) => (
                  <span key={position}>{Number((allocationScale * position).toFixed(2))}%</span>
                ))}
              </div>
            </div>
            {canDragAllocation && allocationHandles.some(({ left, right }) => left.weight + right.weight > 2) ? (
              <div className="bk__allocation-readout mono" aria-hidden="true">
                {currentBoundary ? (
                  <span className="bk__allocation-pair" style={{ "--bk-boundary": `${currentBoundary.position}%` } as CSSProperties}>
                    {currentBoundary.left.symbol} {currentBoundary.left.weight}% / {currentBoundary.right.symbol} {currentBoundary.right.weight}%
                  </span>
                ) : <span>Drag a divider to adjust adjacent weights.</span>}
              </div>
            ) : null}
            {overAllocated ? (
              <p className="bk__allocation-note mono" role="status">Over 100%. Adjust weights to preview USDC amounts.</p>
            ) : allocation.length === 0 ? <p className="dim">Set an asset weight to see its allocation.</p> : null}
          </section>

          {held && held.some((v) => v > 0n) ? (
            <label className="check">
              <input
                type="checkbox"
                disabled={purchaseLocked}
                checked={top}
                onChange={(e) => {
                  edit();
                  setTop(e.target.checked);
                }}
              />
              <span>Top up toward weights ({usd(Number(held.reduce((s, v) => s + v, 0n)) / 1e6)} held)</span>
            </label>
          ) : null}

          {error ? (
            <Crt label="Basket">
              <span className="crt__amber">{error}</span>
            </Crt>
          ) : null}

          {batch.message ? <p role="status" className="tx__warn">{batch.message}</p> : null}
          {batch.pending ? (
            <div className="stack">
              <p className="dim">
                Batch ID: <code style={{ overflowWrap: "anywhere" }}>{batch.pending.id}</code>
              </p>
              <div className="row">
                <Gel quiet disabled={batch.working} onClick={() => void batch.refresh()}>
                  Check basket status
                </Gel>
                <button type="button" className="chip" disabled={batch.working} onClick={() => batch.clear()}>
                  Clear stuck batch
                </button>
              </div>
            </div>
          ) : null}

          {review === null && !ready && !resolved.problem ? (
            <Gel className="mf__cta" disabled={purchaseLocked} onClick={() => (openWindow ? openWindow("wallet") : void connectInjected())}>
              Connect wallet
            </Gel>
          ) : review === null ? (
            <Gel className="mf__cta" onClick={() => void onReview()} disabled={blocker !== null || purchaseLocked}>
              {busy ? "Quoting each asset…" : (blocker ?? "Quote the basket")}
            </Gel>
          ) : (
            <div className="stack">
              <div className="mk__table-wrap">
                <table className="mk__table" aria-label="The basket, quoted">
                  <thead>
                    <tr>
                      <th>Asset</th>
                      <th className="num">USDC</th>
                      <th className="num">Est. out</th>
                      {got ? <th className="num">Received</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {priced.map((p) => {
                      const impact = p.quote ? impactOf(p.quote) : null;
                      return (
                        <tr key={p.leg.asset.address} className={p.problem ? "tone-bad" : undefined}>
                          <th scope="row">{p.leg.asset.symbol}</th>
                          <td className="num mono">{formatAmount(p.amount, USDC.decimals)} USDC</td>
                          <td className="num mono">
                            {p.problem ? (
                              p.problem
                            ) : p.quote ? (
                              <>
                                <div>≈ {tokenAmount(p.quote.out, p.leg.asset.decimals, 4)} {p.leg.asset.symbol}</div>
                                <div className="bk__now dim">{impact === null ? "impact not given" : `${impact.toFixed(2)}% impact`}</div>
                              </>
                            ) : (
                              "nothing to add in this allocation"
                            )}
                          </td>
                          {got && p.quote ? <td className="num mono">{got[buyable.indexOf(p)] === null ? "not measured" : arrived(got[buyable.indexOf(p)]!, p.leg.asset)}</td> : null}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <p className="dim mono">Balance: {formatAmount(review.balance, USDC.decimals)} USDC</p>

              {canBatch ? (
                <>
                  <Gel
                    className="mf__cta"
                    disabled={stop !== null || purchaseLocked || batch.complete || steps.states.some((s) => s.status === "slow") || bought >= buyable.length}
                    onClick={() => void onBatchBuy()}
                  >
                    {batch.working ? "Preparing basket…" : "Buy basket · 1 confirmation"}
                  </Gel>
                  <p className="dim">
                    Atomic batch: all assets succeed together or revert together.{batch.capability === "ready" ? " Your wallet may first ask you to enable batching." : ""}
                  </p>
                </>
              ) : batch.capability === "checking" ? (
                <p className="dim">Checking whether your wallet can confirm the basket at once…</p>
              ) : CONTRACTS.basketRouter ? (
                <>
                  <Gel
                    className="mf__cta"
                    disabled={stop !== null || purchaseLocked || steps.states.some((s) => s.status === "slow") || bought >= buyable.length}
                    onClick={() => void onRouterBuy(CONTRACTS.basketRouter!)}
                  >
                    {routerBusy ? "Preparing basket…" : "Buy basket · 1 transaction"}
                  </Gel>
                  <p className="dim">One transaction via BasketRouter: every asset or none. Your wallet may first ask for one USDC signature for exactly this amount — no standing approval.</p>
                </>
              ) : (
                <p className="dim">This wallet does not report atomic batching on Base. Buy step by step, or connect a compatible wallet.</p>
              )}

              {priced.some((p) => p.quote === null && p.problem !== null) ? (
                <Gel quiet onClick={() => void onRetry()} disabled={purchaseLocked}>
                  {busy ? "Quoting…" : "Quote the failed ones again"}
                </Gel>
              ) : null}

              <details className="basket__advanced">
                <summary>Step-by-step Relay fallback ({priced.filter((p) => p.quote).length * 2} signatures)</summary>
                <div className="stack">
                  <Gel
                    quiet
                    className="basket__sequential"
                    onClick={() => void onBuy(bought)}
                    disabled={stop !== null || purchaseLocked || batch.complete || steps.states.some((s) => s.status === "slow") || bought >= buyable.length}
                  >
                    {stop ?? (bought > 0 ? `Buy the rest — ${formatAmount(buyable.slice(bought).reduce((s, p) => s + p.amount, 0n), USDC.decimals)} USDC` : `Buy the basket — ${formatAmount(total, USDC.decimals)} USDC`)}
                  </Gel>
                </div>
              </details>

              {bought > 0 && bought < buyable.length && !steps.running ? (
                <p className="tx__warn">
                  {bought} of {buyable.length} bought. Next attempt resumes from the remaining assets.
                </p>
              ) : null}

              <TxStepList states={steps.states} label="Buying the basket" />

              <BasketShare
                c={{
                  lines: priced.map((p) => ({ symbol: p.leg.asset.symbol, weight: p.leg.weight, impact: p.quote ? impactOf(p.quote) : null, skipped: p.amount === 0n })),
                  total: formatAmount(total, USDC.decimals),
                  name,
                  link: recipe ? recipeLink(recipe) : undefined,
                  state: batch.complete || (buyable.length > 0 && bought === buyable.length) ? "bought" : bought > 0 ? "partial" : "quoted",
                  topUp: top,
                  at: review.at,
                }}
              />
            </div>
          )}
        </aside>
      </div>

      <details className="group basket__drawer">
        <summary>Saved baskets &amp; share link</summary>
        <BasketRecipes
          rows={rows}
          name={name}
          setName={setName}
          disabled={purchaseLocked}
          onLoad={(r) => {
            edit();
            setName(r.name);
            setRows(r.picks.map(([symbol, weight]) => ({ symbol, weight: String(weight) })));
            setAmount("");
            setTop(false);
          }}
        />
      </details>

      {ready && resolved.problem === null ? (
        <details className="group basket__drawer">
          <summary>
            Your holdings &amp; rebalance{held ? ` (${usd(Number(held.reduce((sum, v) => sum + v, 0n)) / 1e6)})` : ""}
          </summary>
          <section className="stack" aria-label="Your basket holdings">
            <Gel quiet disabled={purchaseLocked} onClick={() => setHeldRefresh((n) => n + 1)}>
              Refresh holdings
            </Gel>
            {held === null ? (
              <p className="dim">
                {heldProblem ? "Holdings value unavailable — a balance or market price could not be read. Top-up is unavailable." : "Reading balances and market prices…"}
              </p>
            ) : (
              <>
                <div className="mk__table-wrap">
                  <table className="mk__table" aria-label="Basket target and current holdings">
                    <thead>
                      <tr>
                        <th>Asset</th>
                        <th className="num">Target</th>
                        <th className="num">Now</th>
                        <th className="num">Value</th>
                        {openWindow ? <th className="num">Action</th> : null}
                      </tr>
                    </thead>
                    <tbody>
                      {resolved.legs.map((l, i) => (
                        <tr key={l.asset.address}>
                          <th scope="row">{l.asset.symbol}</th>
                          <td className="num mono">{l.weight}%</td>
                          <td className="num mono">{now![i]}%</td>
                          <td className="num mono">{usd(Number(held[i]!) / 1e6)}</td>
                          {openWindow ? (
                            <td className="num">
                              <button
                                type="button"
                                className="chip chip--mode"
                                disabled={held[i]! === 0n}
                                onClick={() => openWindow("swap", { sell: l.asset.address })}
                              >
                                Sell
                              </button>
                            </td>
                          ) : null}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <RebalancePreview held={held} weights={resolved.legs.map((l) => l.weight)} symbols={resolved.legs.map((l) => l.asset.symbol)} />
                <p className="dim">Total {usd(Number(held.reduce((sum, v) => sum + v, 0n)) / 1e6)} · wallet holdings at current DEX prices.</p>
              </>
            )}
          </section>
        </details>
      ) : null}

      <details className="group basket__drawer">
        <summary>Liquidity strength test ($100 – $100K)</summary>
        <section className="stack" aria-label="Basket Strength">
          <p className="dim">Test a buy of $100, $1K, $10K and $100K at your target weights. Each leg must have at most 2% quoted impact. Nothing is signed.</p>
          <Gel quiet disabled={purchaseLocked || resolved.problem !== null} onClick={() => void checkStrength()}>
            Measure basket Strength
          </Gel>
          {strengthProgress ? <p role="status">{strengthProgress}</p> : null}
          {strength ? (
            <div className="dim">
              <p>
                {strength.passed > 0 ? `Measured buy depth ≥ ${usd(strength.passed)}` : "No tested size passed"}
                {strength.limiting && !strength.problem ? ` · ${strength.limiting} exceeded 2% at a ${usd(strength.tested)} basket buy.` : ""}
              </p>
              {strength.problem ? <p>{strength.limiting} at {usd(strength.tested)}: not measured — {strength.problem}.</p> : null}
              <p>Sampled quotes, not an exact maximum or a guarantee of execution. {new Date(strengthAt!).toLocaleTimeString()} · Relay.</p>
            </div>
          ) : null}
        </section>
      </details>
    </div>
  );
}

