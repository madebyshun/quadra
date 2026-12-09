import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flowCalls, flowLeaders, flowTrader, flowTrades, postCall, type FlowMeta } from "@/adapters/http/flow";
import { callMove, callTypedData, NOTE_MAX, type Active, type Call, type FlowSide, type FlowTrade, type Holding, type Leader } from "@/lib/flow";
import { loadFollows, toggleFollow } from "@/lib/follows";
import { messageOf } from "@/lib/errors";
import { explorer, price, short, usd } from "@/skills/format";
import { useOpenWindow } from "@/features/openWindow";
import { tokenWindowId } from "@/features/registry";
import { useWalletSession } from "@/ui/WalletProvider";
import { Gel } from "@/ui/Gel";
import { PlatinumSelect } from "@/ui/Select";
import { feedAge } from "@/features/panels/LiveFeed";
import "./TradersPanel.css";

/**
 * Traders (2026-12-09, after bopzop): who is trading Coinbase's stocks on Base right now, read from the
 * pools' own trades. Live is every human trade as it lands; Leaders ranks humans by realized profit;
 * Following is the wallets this browser follows; Calls are signed public views with the price then
 * and now. Bots (20+ trades inside 6 hours) are left out everywhere: on Base's stock pools they move
 * most of the dollars (MEASURED) and would bury every person.
 *
 * Nothing here moves money. "trade" opens the stock's own window, as Stocks and Markets do; "copy" opens
 * Swap with the same stock and side and the size this browser chose (option A of docs/TRADE_PLAN.md: a copy
 * is a trade the user signs, never one made for them). The signature stays in the wallet.
 */

export type Tab = "live" | "leaders" | "positions" | "following" | "calls";
export const COPY_KEY = "quadra.copysize.v1";
export const COPY_DEFAULT = 25;

/** The dollar size of one copy, kept on this device; unreadable or out of range = the default. */
export function loadCopySize(): number {
  const v = Number(localStorage.getItem(COPY_KEY));
  return Number.isFinite(v) && v >= 1 && v <= 100_000 ? v : COPY_DEFAULT;
}

/** The post for a closed trade: what was realized, on which stock, with a link back. Lowercase brand voice. */
export function closedPost(h: Pick<Holding, "symbol" | "realized" | "sold">, origin: string): string {
  return [`closed ${h.symbol} on base`, `- realized ${pnl(h.realized)} on ${usd(h.sold)} sold`, `- read from the pool, first in first out`, `${origin}/?do=traders`].join("\n");
}
/** The server reads each pool about every two minutes; asking every 15 s shows a new trade soon after it is read. */
export const POLL_MS = 15_000;

type Load<T> = { readonly data: T; readonly meta: FlowMeta } | "reading" | { readonly problem: string };

/** Signed dollars: "+$12.40", "-$3.00", "$0.00". */
export function pnl(v: number): string {
  if (Math.abs(v) < 0.005) return "$0.00";
  return `${v > 0 ? "+" : "-"}${usd(Math.abs(v))}`;
}

/** A move as a signed percentage, or "not read". */
export function pct(v: number | null): string {
  return v === null ? "not read" : `${v >= 0 ? "+" : ""}${(v * 100).toFixed(2)}%`;
}

/** What the server's collection covers, in words, so an empty board never reads as "nobody trades". */
export function coverage(meta: FlowMeta, nowS: number): string {
  if (meta.error && meta.stepAt === 0) return `not read yet: ${meta.error}`;
  const since = meta.since === null ? "no trades seen yet" : `trades seen since ${feedAge(meta.since, nowS)} ago`;
  return `${meta.pools} stock pools on aero / ${since}${meta.error ? ` / last read failed: ${meta.error}` : ""}`;
}

/**
 * Read now and every POLL_MS. A new key (another window, another stock) keeps the last answer on screen,
 * marked busy, until its own lands: the list never blanks under the pointer. A late answer for an old key
 * is dropped.
 */
/** A clock that ticks every second, for "updated 12s ago". */
function useNow(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function usePolled<T>(read: () => Promise<{ data: T; meta: FlowMeta }>, key: string): [Load<T>, () => void, boolean] {
  const [state, setState] = useState<Load<T>>("reading");
  const [busy, setBusy] = useState(true);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setBusy(true);
    const go = () =>
      read().then(
        (r) => {
          if (!alive) return;
          setState(r);
          setBusy(false);
        },
        (e: unknown) => {
          if (!alive) return;
          setState({ problem: messageOf(e) });
          setBusy(false);
        },
      );
    void go();
    const id = setInterval(go, POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);
  return [state, () => setTick((t) => t + 1), busy];
}

function Status<T>({ load, empty, none = "Nothing yet.", children }: { load: Load<T>; empty: (data: T) => boolean; none?: string; children: (data: T, meta: FlowMeta) => React.ReactNode }) {
  if (load === "reading") return <p className="dim">Reading trades on Base…</p>;
  if ("problem" in load) return <p className="tx__warn">Could not be read: {load.problem}</p>;
  if (empty(load.data))
    return (
      <p className="dim tr__empty">
        {none} <span className="mono">{coverage(load.meta, Math.floor(Date.now() / 1000))}</span>
      </p>
    );
  return <>{children(load.data, load.meta)}</>;
}

function Who({ address, follows, onFollow }: { address: string; follows: readonly string[]; onFollow: (a: string) => void }) {
  const open = useOpenWindow();
  const on = follows.includes(address);
  return (
    <span className="tr__who">
      {open ? (
        <button type="button" className="coins__name-btn mono" onClick={() => open("profile", { a: address })}>
          {short(address)}
        </button>
      ) : (
        <a href={explorer.address(address)} target="_blank" rel="noopener noreferrer">
          {short(address)}
        </a>
      )}
      <button type="button" className={`chip tr__follow${on ? " chip--on" : ""}`} aria-pressed={on} onClick={() => onFollow(address)}>
        {on ? "following" : "follow"}
      </button>
    </span>
  );
}

/** The stock's own window, the same door Stocks and Markets open: chart, depth, the trade, its flow. */
function StockName({ stock, symbol }: { stock: string; symbol: string }) {
  const open = useOpenWindow();
  if (!open) return <b className="mono">{symbol}</b>;
  return (
    <button type="button" className="coins__name-btn" aria-label={`Trade ${symbol}`} onClick={() => open(tokenWindowId(stock, symbol))}>
      {symbol}
    </button>
  );
}

/** Rows that were not in the previous answer, so a new trade is seen arriving; nothing is new on the first. */
function useArrivals(keys: readonly string[]): ReadonlySet<string> {
  const seen = useRef<Set<string> | null>(null);
  const fresh = useMemo(() => (seen.current === null ? new Set<string>() : new Set(keys.filter((k) => !seen.current!.has(k)))), [keys.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    seen.current = new Set(keys);
  }, [keys.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  return fresh;
}

const keyOf = (t: FlowTrade) => `${t.tx}:${t.pool}:${t.side}:${t.shares}`;

/** One trade as a card: who, what, at what price, where it is now, and the two ways to act on it. */
function TradeCard({ t, follows, onFollow, nowS, now, fresh }: { t: FlowTrade; follows: readonly string[]; onFollow: (a: string) => void; nowS: number; now: number; fresh: boolean }) {
  const open = useOpenWindow();
  const since = t.price > 0 ? now / t.price - 1 : null;
  return (
    <article className={`tr__card${fresh ? " tr__row--new" : ""}`} aria-label={`${short(t.trader)} ${t.side === "buy" ? "bought" : "sold"} ${t.symbol}`}>
      <header className="tr__card-head">
        <Who address={t.trader} follows={follows} onFollow={onFollow} />
        <span className="mono dim">{feedAge(t.at, nowS)}</span>
        <span className={`tr__side tr__side--${t.side}`}>{t.side === "buy" ? "bought" : "sold"}</span>
      </header>
      <p className="tr__card-line">
        {t.side === "buy" ? "Bought" : "Sold"} <b>{usd(t.usd)}</b> of <StockName stock={t.stock} symbol={t.symbol} /> at {price(t.price)}
        <span className="tr__since">
          <span className="dim">now {price(now)}</span> <span className={since === null ? "dim" : since >= 0 ? "up" : "down"}>{pct(since)}</span>
        </span>
      </p>
      {open ? (
        <div className="tr__card-acts">
          <Gel onClick={() => open("swap", { buy: t.stock, usd: String(loadCopySize()) })}>
            Buy ${loadCopySize()} {t.symbol}
          </Gel>
          <Gel quiet onClick={() => open(tokenWindowId(t.stock, t.symbol))}>
            Open {t.symbol}
          </Gel>
          <a className="chip" href={explorer.tx(t.tx)} target="_blank" rel="noopener noreferrer">
            tx
          </a>
        </div>
      ) : (
        <div className="tr__card-acts">
          <a className="chip" href={explorer.tx(t.tx)} target="_blank" rel="noopener noreferrer">
            tx
          </a>
        </div>
      )}
    </article>
  );
}

export function TradeFeed({ trades, follows, onFollow, nowS }: { trades: readonly FlowTrade[]; follows: readonly string[]; onFollow: (a: string) => void; nowS: number }) {
  const fresh = useArrivals(trades.map(keyOf));
  const latest = useMemo(() => {
    const m = new Map<string, { at: number; price: number }>();
    for (const t of trades) if (!m.has(t.stock) || m.get(t.stock)!.at < t.at) m.set(t.stock, { at: t.at, price: t.price });
    return m;
  }, [trades]);
  return (
    <div className="tr__feed" role="feed" aria-label="Trades">
      {trades.map((t) => (
        <TradeCard key={keyOf(t)} t={t} follows={follows} onFollow={onFollow} nowS={nowS} now={latest.get(t.stock)!.price} fresh={fresh.has(keyOf(t))} />
      ))}
    </div>
  );
}

/** A ticker or the start of an address, as typed into the toolbar's search. */
export function matches(t: Pick<FlowTrade, "symbol" | "trader">, q: string): boolean {
  const s = q.trim().toLowerCase();
  return s === "" || t.symbol.toLowerCase().includes(s) || t.trader.toLowerCase().startsWith(s);
}

function Filtered({ trades, query, clear, children }: { trades: readonly FlowTrade[]; query: string; clear: () => void; children: (t: readonly FlowTrade[]) => React.ReactNode }) {
  const shown = trades.filter((t) => matches(t, query));
  if (shown.length === 0)
    return (
      <p className="dim">
        No trade here matches “{query.trim()}”.{" "}
        <button type="button" className="chip" onClick={clear}>
          Clear search
        </button>
      </p>
    );
  return <>{children(shown)}</>;
}

type LiveData = { readonly trades: readonly FlowTrade[]; readonly hour: { trades: number; traders: number; usd: number }; readonly active: readonly Active[] };

function useLive(stock?: string): [Load<LiveData>, boolean] {
  const [load, , busy] = usePolled(async () => {
    const r = await flowTrades({ ...(stock ? { stock } : {}), limit: 60 });
    return { data: { trades: r.trades, hour: r.hour, active: r.active }, meta: r };
  }, `live:${stock ?? ""}`);
  return [load, busy];
}

function Live({ hidden = false, load, busy, follows, onFollow, query = "", clear }: { hidden?: boolean; load: Load<LiveData>; busy: boolean; follows: readonly string[]; onFollow: (a: string) => void; query?: string; clear?: () => void }) {
  const nowS = Math.floor(Date.now() / 1000);
  return (
    <div aria-busy={busy} hidden={hidden}>
      <Status load={load} empty={(d) => d.trades.length === 0}>
        {(d) => (clear ? <Filtered trades={d.trades} query={query} clear={clear}>{(s) => <TradeFeed trades={s} follows={follows} onFollow={onFollow} nowS={nowS} />}</Filtered> : <TradeFeed trades={d.trades} follows={follows} onFollow={onFollow} nowS={nowS} />)}
      </Status>
    </div>
  );
}

/** Today's best traders beside the feed, each one click from following. */
function TopTraders({ follows, onFollow, onSeeAll }: { follows: readonly string[]; onFollow: (a: string) => void; onSeeAll: () => void }) {
  const [load] = usePolled(async () => {
    const r = await flowLeaders(1);
    return { data: r.leaders.slice(0, 6), meta: r };
  }, "top");
  return (
    <aside className="tr__aside" aria-label="Top traders today">
      <div className="stocks__section-head">
        <h4>Top traders / 24h</h4>
        <button type="button" className="chip" onClick={onSeeAll}>
          See all
        </button>
      </div>
      <Status load={load} empty={(d) => d.length === 0}>
        {(d: readonly Leader[]) => (
          <ol className="tr__top">
            {d.map((l) => (
              <li key={l.trader}>
                <Who address={l.trader} follows={follows} onFollow={onFollow} />
                <span className={`mono ${l.realized >= 0 ? "up" : "down"}`}>{pnl(l.realized)}</span>
                <span className="dim mono">
                  {l.top} / {compactUsd(l.volume)} traded / {pct(l.volume > 0 ? l.realized / l.volume : null)}
                </span>
              </li>
            ))}
          </ol>
        )}
      </Status>
    </aside>
  );
}

export function DaysSeg({ days, setDays }: { days: 1 | 7; setDays: (d: 1 | 7) => void }) {
  return (
    <div className="coins__seg" role="group" aria-label="Window">
      {([1, 7] as const).map((d) => (
        <button key={d} type="button" className="coins__seg-btn" aria-pressed={days === d} onClick={() => setDays(d)}>
          {d === 1 ? "24h" : "7d"}
        </button>
      ))}
    </div>
  );
}

function Leaders({ follows, onFollow, stock, days: shown }: { follows: readonly string[]; onFollow: (a: string) => void; stock?: string; days?: 1 | 7 }) {
  const [own, setDays] = useState<1 | 7>(1);
  const days = shown ?? own;
  const [load, , busy] = usePolled(async () => {
    const r = await flowLeaders(days, stock);
    return { data: r.leaders, meta: r };
  }, `leaders:${days}:${stock ?? ""}`);
  return (
    <div className="stack" aria-busy={busy}>
      {shown === undefined ? <DaysSeg days={days} setDays={setDays} /> : null}
      <Status load={load} empty={(d) => d.length === 0}>
        {(d: readonly Leader[], meta) => (
          <>
            <div className="mk__table-wrap tr__wrap">
              <table className="mk__table tr__table" aria-label="Leaders">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Trader</th>
                    <th className="num">Realized</th>
                    <th className="num">Open</th>
                    <th className="num">Volume</th>
                    <th className="num">Trades</th>
                    <th>Most in</th>
                  </tr>
                </thead>
                <tbody>
                  {d.map((l, i) => (
                    <tr key={l.trader}>
                      <td className="mono dim">#{i + 1}</td>
                      <td>
                        <Who address={l.trader} follows={follows} onFollow={onFollow} />
                      </td>
                      <td className={`num ${l.realized >= 0 ? "up" : "down"}`}>{pnl(l.realized)}</td>
                      <td className={`num ${l.open >= 0 ? "up" : "down"}`}>{pnl(l.open)}</td>
                      <td className="num">{usd(l.volume)}</td>
                      <td className="num">{l.trades}</td>
                      <td className="mono">{l.top}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="dim tr__note">Profit is realized, first in first out, over the trades this app has seen; a sale of shares bought before that has no known cost and counts as volume only. Bots are left out. {coverage(meta, Math.floor(Date.now() / 1000))}</p>
          </>
        )}
      </Status>
    </div>
  );
}

function Book({ address }: { address: string }) {
  const origin = location.origin;
  const [load] = usePolled(async () => {
    const r = await flowTrader(address);
    return { data: r.holdings, meta: r };
  }, `book:${address}`);
  return (
    <Status load={load} empty={(d) => d.length === 0} none="No stock trade from this wallet in what has been read so far.">
      {(d: readonly Holding[]) => (
        <div className="mk__table-wrap tr__wrap">
          <table className="mk__table tr__table" aria-label="Positions">
            <thead>
              <tr>
                <th>Stock</th>
                <th className="num">Held</th>
                <th className="num">Open</th>
                <th className="num">Realized</th>
                <th className="num">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {d.map((h) => {
                const open = h.shares * h.last - h.cost;
                return (
                  <tr key={h.stock}>
                    <td>
                      <StockName stock={h.stock} symbol={h.symbol} />
                    </td>
                    <td className="num">{h.shares.toFixed(4)}</td>
                    <td className={`num ${open >= 0 ? "up" : "down"}`}>open {pnl(open)}</td>
                    <td className={`num ${h.realized >= 0 ? "up" : "down"}`}>realized {pnl(h.realized)}</td>
                    <td className="num tr__acts">
                      {h.sold > 0 ? (
                        <a className="chip" href={`https://x.com/intent/tweet?text=${encodeURIComponent(closedPost(h, origin))}`} target="_blank" rel="noopener noreferrer">
                          post on x
                        </a>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Status>
  );
}

/** The connected wallet's stocks as this app has seen them trade: held, open, realized, and a way back in. */
function Positions() {
  const session = useWalletSession();
  const me = session.wallet?.kind === "ready" ? session.wallet.account.toLowerCase() : null;
  if (!me) return <p className="dim">Connect a wallet to see your positions. Read from the pools; nothing is signed.</p>;
  return (
    <div className="stack">
      <Book address={me} />
      <p className="dim tr__note">Counted from the trades this app has seen since it began reading; shares bought before that have no known cost. A closed trade can be posted on x.</p>
    </div>
  );
}

function CopySize() {
  const [size, setSize] = useState(() => String(loadCopySize()));
  return (
    <label className="tr__copysize">
      quick buy, usdc{" "}
      <input
        className="field"
        inputMode="decimal"
        aria-label="Quick buy size in USDC"
        value={size}
        onChange={(e) => {
          setSize(e.target.value);
          localStorage.setItem(COPY_KEY, e.target.value);
        }}
      />
    </label>
  );
}

function Following({ follows, onFollow, query, clear, onFind }: { follows: readonly string[]; onFollow: (a: string) => void; query: string; clear: () => void; onFind: () => void }) {
  const [load] = usePolled(async () => {
    if (follows.length === 0) return { data: [] as FlowTrade[], meta: { stepAt: 0, since: null, pools: 0, error: null } };
    const r = await flowTrades({ traders: follows, limit: 60 });
    return { data: r.trades, meta: r };
  }, `following:${follows.join(",")}`);
  const nowS = Math.floor(Date.now() / 1000);
  if (follows.length === 0)
    return (
      <div className="tr__empty tr__empty--box">
        <b>Nobody you follow yet</b>
        <p className="dim">Follow a trader and every trade they make lands here, one click from copying it. Kept on this device; no account.</p>
        <Gel onClick={onFind}>Find traders</Gel>
      </div>
    );
  return (
    <div className="stack">
      <Status load={load} empty={(d) => d.length === 0}>
        {(d) => <Filtered trades={d} query={query} clear={clear}>{(s) => <TradeFeed trades={s} follows={follows} onFollow={onFollow} nowS={nowS} />}</Filtered>}
      </Status>
      <p className="dim tr__note">Buy opens Swap with that stock and your quick-buy size. You review the quote and sign; nothing is bought for you.</p>
    </div>
  );
}

function CallForm({ onPosted, stocks }: { onPosted: () => void; stocks: readonly { stock: string; symbol: string }[] }) {
  const session = useWalletSession();
  const [picked, setStock] = useState("");
  // the list arrives after the form first draws: until a pick, the first stock listed
  const stock = picked || (stocks[0]?.stock ?? "");
  const [side, setSide] = useState<FlowSide>("buy");
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "signing" | { readonly said: string }>("idle");
  const account = session.wallet?.kind === "ready" ? session.wallet.account : null;
  const post = useCallback(async () => {
    if (!account) return;
    setState("signing");
    try {
      const at = Math.floor(Date.now() / 1000);
      const typed = callTypedData({ author: account, stock, side, note, at });
      const signature = await session.signingProvider().request({
        method: "eth_signTypedData_v4",
        params: [account, JSON.stringify({ ...typed, message: { ...typed.message, at: String(at) }, types: { EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }], ...typed.types } })],
      });
      if (typeof signature !== "string") throw new Error("The wallet did not answer with a signature.");
      await postCall({ author: account, stock, side, note, at, signature });
      setNote("");
      setState({ said: "Posted. Your call shows the price now and how it moves from here." });
      onPosted();
    } catch (e) {
      setState({ said: `Not posted: ${messageOf(e)}` });
    }
  }, [account, stock, side, note, session, onPosted]);
  if (stocks.length === 0) return null;
  return (
    <fieldset className="coin__panel tr__callbox">
      <legend>Post a call</legend>
      <form
        className="tr__form"
        onSubmit={(e) => {
          e.preventDefault();
          void post();
        }}
      >
        <PlatinumSelect ariaLabel="Stock" className="tr__pick" value={stock} onChange={setStock} options={stocks.map((s) => ({ value: s.stock, label: s.symbol }))} />
        <div className="coins__seg" role="group" aria-label="Side">
          {(["buy", "sell"] as const).map((v) => (
            <button key={v} type="button" className="coins__seg-btn" aria-pressed={side === v} onClick={() => setSide(v)}>
              {v}
            </button>
          ))}
        </div>
        <input className="field tr__note-input" aria-label="Note" value={note} maxLength={NOTE_MAX} placeholder="why, in a line" onChange={(e) => setNote(e.target.value)} />
        <Gel type="submit" disabled={!account || state === "signing"}>
          {!account ? "Connect a wallet to call" : state === "signing" ? "Sign in your wallet…" : "Post call"}
        </Gel>
      </form>
      {typeof state === "object" ? <p className="dim" role="status">{state.said}</p> : null}
      <p className="dim tr__note">A call is a signed message, not a transaction: no gas, nothing moves. It is public with your address.</p>
    </fieldset>
  );
}

function Calls({ follows, onFollow, stock }: { follows: readonly string[]; onFollow: (a: string) => void; stock?: string }) {
  const [load, again] = usePolled(async () => {
    const r = await flowCalls(stock);
    return { data: { calls: r.calls, prices: r.prices, symbols: r.symbols }, meta: r };
  }, `calls:${stock ?? ""}`);
  const nowS = Math.floor(Date.now() / 1000);
  const stocks = typeof load === "object" && "data" in load ? [...load.data.prices.keys()].map((s) => ({ stock: s, symbol: load.data.symbols.get(s) ?? short(s) })).sort((a, b) => a.symbol.localeCompare(b.symbol)) : [];
  return (
    <div className="stack">
      <CallForm onPosted={again} stocks={stock ? stocks.filter((s) => s.stock === stock) : stocks} />
      <Status load={load} empty={(d) => d.calls.length === 0}>
        {(d) => (
          <div className="mk__table-wrap tr__wrap">
            <table className="mk__table tr__table" aria-label="Calls">
              <thead>
                <tr>
                  <th>Age</th>
                  <th>Caller</th>
                  <th>Call</th>
                  <th className="num">Then</th>
                  <th className="num">Since</th>
                  <th>Why</th>
                </tr>
              </thead>
              <tbody>
                {d.calls.map((c: Call) => {
                  const move = callMove(c, d.prices.get(c.stock));
                  return (
                    <tr key={c.signature}>
                      <td className="mono dim">{feedAge(c.at, nowS)}</td>
                      <td>
                        <Who address={c.author} follows={follows} onFollow={onFollow} />
                      </td>
                      <td>
                        <span className={c.side === "buy" ? "up" : "down"}>{c.side}</span> <StockName stock={c.stock} symbol={c.symbol} />
                      </td>
                      <td className="num">{price(c.price)}</td>
                      <td className={`num ${move === null ? "dim" : move >= 0 ? "up" : "down"}`}>{pct(move)}</td>
                      <td className="tr__why">{c.note ? <q>{c.note}</q> : <span className="dim">no note</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Status>
    </div>
  );
}

function StockLive({ stock, follows, onFollow }: { stock: string; follows: readonly string[]; onFollow: (a: string) => void }) {
  const [load, busy] = useLive(stock);
  return <Live load={load} busy={busy} follows={follows} onFollow={onFollow} />;
}

/** The flow of one stock, for its own trading window: its live trades, its best traders, its calls. */
export function StockFlow({ stock }: { stock: string }) {
  const [follows, setFollows] = useState<string[]>(() => loadFollows());
  const onFollow = (a: string) => setFollows(toggleFollow(a));
  const [tab, setTab] = useState<"live" | "leaders" | "calls">("live");
  return (
    <section className="tr tr--embedded" aria-label="Who is trading it">
      <div className="coins__seg" role="tablist">
        {(["live", "leaders", "calls"] as const).map((t) => (
          <button key={t} role="tab" type="button" className="coins__seg-btn" aria-selected={tab === t} aria-pressed={tab === t} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>
      {tab === "live" ? <StockLive stock={stock} follows={follows} onFollow={onFollow} /> : tab === "leaders" ? <Leaders stock={stock} follows={follows} onFollow={onFollow} /> : <Calls stock={stock} follows={follows} onFollow={onFollow} />}
    </section>
  );
}

/** A stock's flow folded away until asked for, so a trading window reads nothing it was not asked to. */
export function FlowFold({ stock }: { stock: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="trade__more" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>Who is trading it: live, leaders, calls</summary>
      {open ? <StockFlow stock={stock} /> : null}
    </details>
  );
}

const TABS: readonly Tab[] = ["live", "leaders", "positions", "following", "calls"];

/** New trades pushed up in the corner as they land, each one click from buying. */
export function TradeToasts({ trades }: { trades: readonly FlowTrade[] }) {
  const open = useOpenWindow();
  const fresh = useArrivals(trades.map(keyOf));
  const [shown, setShown] = useState<FlowTrade[]>([]);
  useEffect(() => {
    if (fresh.size === 0) return;
    const add = trades.filter((t) => fresh.has(keyOf(t))).slice(0, 3);
    setShown((s) => [...add, ...s].slice(0, 3));
    const id = setTimeout(() => setShown((s) => s.filter((t) => !add.includes(t))), 8000);
    return () => clearTimeout(id);
  }, [fresh]); // eslint-disable-line react-hooks/exhaustive-deps
  if (shown.length === 0) return null;
  return (
    <div className="tr__toasts" role="log" aria-label="New trades">
      {shown.map((t) => (
        <div key={keyOf(t)} className={`tr__toast tr__toast--${t.side}`}>
          <span>
            <b>{short(t.trader)}</b> {t.side === "buy" ? "bought" : "sold"} <b>{usd(t.usd)}</b> of <b>{t.symbol}</b>
          </span>
          {open ? (
            <button type="button" className="chip" onClick={() => open("swap", { buy: t.stock, usd: String(loadCopySize()) })}>
              buy ${loadCopySize()}
            </button>
          ) : null}
          <button type="button" className="chip" aria-label="Dismiss" onClick={() => setShown((s) => s.filter((x) => x !== t))}>
            x
          </button>
        </div>
      ))}
    </div>
  );
}

/** "$391.7k": a board figure, short enough for a tile. */
export function compactUsd(v: number): string {
  return v >= 1e6 ? `$${(v / 1e6).toFixed(1)}m` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}k` : `$${Math.round(v)}`;
}

export const BOARD_FIRST = 8;

/** The stocks traded in the last hour as tiles, busiest first, the bar each one's share of the busiest. */
function ActiveBoard({ active, pick, onPick }: { active: readonly Active[]; pick: Active | null; onPick: (a: Active | null) => void }) {
  const [more, setMore] = useState(false);
  const top = active[0]!.usd;
  const shown = more ? active : active.slice(0, BOARD_FIRST);
  return (
    <section className="tr__board" aria-label="Most traded in the last hour">
      <div className="stocks__section-head">
        <h4>Active / last hour</h4>
        <span className="dim">{active.length} stocks traded</span>
        <button type="button" className="chip" aria-pressed={pick === null} onClick={() => onPick(null)}>
          all stocks
        </button>
      </div>
      <div className="tr__tiles">
        {shown.map((a) => (
          <button key={a.stock} type="button" className="tr__tile" aria-pressed={pick?.stock === a.stock} onClick={() => onPick(pick?.stock === a.stock ? null : a)}>
            <span className="tr__tile-top">
              <b>{a.symbol}</b>
              <span className="mono">{price(a.last)}</span>
            </span>
            <span className="tr__tile-bar" aria-hidden="true">
              <span style={{ width: `${Math.max(4, (a.usd / top) * 100)}%` }} />
            </span>
            <span className="tr__tile-sub mono dim">
              {compactUsd(a.usd)} / {a.trades} {a.trades === 1 ? "trade" : "trades"}
            </span>
          </button>
        ))}
      </div>
      {active.length > BOARD_FIRST ? (
        <button type="button" className="chip tr__more" onClick={() => setMore(!more)}>
          {more ? "show fewer" : `show all ${active.length}`}
        </button>
      ) : null}
    </section>
  );
}

export function TradersPanel({ initial = "live" }: { initial?: Tab }) {
  const [tab, setTab] = useState<Tab>(initial);
  const [query, setQuery] = useState("");
  const [follows, setFollows] = useState<string[]>(() => loadFollows());
  const onFollow = (a: string) => setFollows(toggleFollow(a));
  const clear = () => setQuery("");
  const searchable = tab === "live" || tab === "following";
  const [days, setDays] = useState<1 | 7>(1);
  const [pick, setPick] = useState<Active | null>(null);
  const [all, busy] = useLive();
  const now = useNow();
  const read = typeof all === "object" && "data" in all ? all.data : null;
  const hour = read?.hour ?? { trades: 0, traders: 0, usd: 0 };
  const active = read?.active ?? [];
  const stepAt = typeof all === "object" && "meta" in all ? all.meta.stepAt : 0;
  return (
    <section className="tr stack" aria-label="Traders">
      <header className="mk__hero tr__hero">
        <div>
          <p className="mk__eyebrow">BASE 8453 / TRADERS</p>
          <h3 className="mk__title">Traders</h3>
          <p className="mk__sub">Every person trading Coinbase stocks on Base, as it happens. Bots left out. Buy what they buy in one click; your wallet signs.</p>
        </div>
        <dl className="mk__kpis">
          <div className="mk__kpi">
            <dt>Trades / 1h</dt>
            <dd>{hour.trades}</dd>
          </div>
          <div className="mk__kpi">
            <dt>Traders / 1h</dt>
            <dd>{hour.traders}</dd>
          </div>
          <div className="mk__kpi">
            <dt>Volume / 1h</dt>
            <dd>{usd(hour.usd)}</dd>
          </div>
          <div className="mk__kpi">
            <dt>Live</dt>
            <dd className="tr__live" role="status">
              <span className={`tr__dot${typeof all === "object" && "problem" in all ? " tr__dot--off" : ""}`} aria-hidden="true" />
              {stepAt === 0 ? "reading" : feedAge(stepAt, now) === "now" ? "updated just now" : `updated ${feedAge(stepAt, now)} ago`}
            </dd>
          </div>
        </dl>
      </header>
      {active.length > 0 ? (
        <ActiveBoard
          active={active}
          pick={pick}
          onPick={(a) => {
            setTab("live");
            setPick(a);
          }}
        />
      ) : null}
      <div className="mk__toolbar tr__toolbar">
        <div className="coins__seg" role="tablist" aria-label="Traders view">
          {TABS.map((t) => (
            <button key={t} role="tab" type="button" className="coins__seg-btn" aria-selected={tab === t} aria-pressed={tab === t} onClick={() => setTab(t)}>
              {t === "following" ? `following (${follows.length})` : t}
            </button>
          ))}
        </div>
        {tab === "leaders" ? <DaysSeg days={days} setDays={setDays} /> : null}
        <CopySize />
        {searchable ? (
          <input className="field mk__search" type="search" aria-label="Search trades" placeholder="Search ticker or 0x…" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Escape" && clear()} />
        ) : null}
      </div>
      {tab === "live" ? (
        <div className="tr__layout">
          <div className="stack">
            {pick ? (
              <p className="tr__picked">
                Showing <b>{pick.symbol}</b> only.{" "}
                <button type="button" className="chip" onClick={() => setPick(null)}>
                  back to all stocks
                </button>
              </p>
            ) : null}
            {pick ? <StockLive key={pick.stock} stock={pick.stock} follows={follows} onFollow={onFollow} /> : null}
            <Live hidden={pick !== null} load={all} busy={busy} follows={follows} onFollow={onFollow} query={query} clear={clear} />
          </div>
          <TopTraders follows={follows} onFollow={onFollow} onSeeAll={() => setTab("leaders")} />
        </div>
      ) : tab === "leaders" ? (
        <Leaders follows={follows} onFollow={onFollow} days={days} />
      ) : tab === "positions" ? (
        <Positions />
      ) : tab === "following" ? (
        <Following follows={follows} onFollow={onFollow} query={query} clear={clear} onFind={() => setTab("leaders")} />
      ) : (
        <Calls follows={follows} onFollow={onFollow} />
      )}
      {read ? <TradeToasts trades={read.trades} /> : null}
    </section>
  );
}
