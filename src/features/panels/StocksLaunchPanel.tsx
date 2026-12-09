import { FLAGS } from "@/config/chain";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { baseStocks, spots, type BaseStock, type Spot } from "@/adapters/http/markets";
import { launchFactory, launchPairs, type Pair } from "@/adapters/http/launchpad";
import { messageOf } from "@/lib/errors";
import { compact, usd } from "@/skills/format";
import { useOpenWindow } from "@/features/openWindow";
import { tokenWindowId } from "@/features/registry";
import { StockReadout } from "./StockReadout";
import { Gel } from "@/ui/Gel";
import { RESTRICTED_TEXT, useStocksClosed } from "@/lib/region";

type CategoryId =
  | "all"
  | "big-tech"
  | "ai-chips"
  | "crypto"
  | "space-defense"
  | "finance"
  | "consumer"
  | "media"
  | "energy"
  | "cloud"
  | "health"
  | "mobility"
  | "industrials";

type CategoryDef = {
  readonly id: Exclude<CategoryId, "all">;
  readonly label: string;
  readonly tickers: readonly string[];
};

const CATEGORIES: readonly CategoryDef[] = [
  { id: "big-tech", label: "Big tech", tickers: ["AAPL", "MSFT", "GOOGL", "GOOG", "AMZN", "META", "NVDA", "TSLA"] },
  { id: "ai-chips", label: "AI & chips", tickers: ["NVDA", "AMD", "AVGO", "INTC", "MU", "TSM", "ARM", "ASML", "QCOM", "SMCI", "PLTR", "AI", "SNDK", "MRVL", "KLAC", "LRCX", "AMAT", "TXN", "ON", "ANET", "ANT"] },
  { id: "crypto", label: "Crypto economy", tickers: ["COIN", "MSTR", "HOOD", "CRCL", "MARA", "RIOT", "CLSK", "IREN", "CORZ", "HUT", "BITF", "WULF", "GLXY", "SQ", "XYZ", "PYPL"] },
  { id: "space-defense", label: "Space & defense", tickers: ["SPCX", "RKLB", "ASTS", "PLTR", "LMT", "RTX", "NOC", "GD", "BA", "LUNR", "KTOS", "AVAV", "AXON"] },
  { id: "cloud", label: "Cloud & software", tickers: ["MSFT", "ORCL", "CRM", "NOW", "SNOW", "DDOG", "NET", "CRWD", "PANW", "ZS", "FTNT", "SHOP", "ADBE", "INTU", "WDAY", "MDB", "TEAM", "APP", "U", "FIG"] },
  { id: "finance", label: "Finance & fintech", tickers: ["JPM", "BAC", "GS", "MS", "V", "MA", "AXP", "BLK", "SCHW", "SOFI", "NU", "AFRM", "UPST", "IBKR", "C", "WFC", "BRK", "SPGI", "ICE", "CME"] },
  { id: "consumer", label: "Consumer & retail", tickers: ["AMZN", "WMT", "COST", "TGT", "HD", "LOW", "NKE", "MCD", "SBUX", "KO", "PEP", "PG", "CMG", "CAVA", "LULU", "DECK", "ONON", "CELH", "ELF", "UBER", "ABNB", "DASH"] },
  { id: "media", label: "Media & gaming", tickers: ["NFLX", "DIS", "SPOT", "TTWO", "EA", "RBLX", "DKNG", "RDDT", "PINS", "SNAP", "SONY", "WBD", "ROKU", "TKO", "LYV"] },
  { id: "energy", label: "Energy & power", tickers: ["XOM", "CVX", "COP", "OXY", "SLB", "VST", "CEG", "NEE", "GEV", "OKLO", "SMR", "CCJ", "UEC", "FSLR", "ENPH", "ET", "KMI"] },
  { id: "mobility", label: "Future mobility", tickers: ["TSLA", "UBER", "LYFT", "RIVN", "LCID", "F", "GM", "TM", "JOBY", "ACHR", "AUR", "QS", "XPEV", "NIO", "LI", "BYD"] },
  { id: "health", label: "Health & biotech", tickers: ["LLY", "NVO", "UNH", "JNJ", "ABBV", "MRK", "PFE", "TMO", "ABT", "ISRG", "AMGN", "GILD", "VRTX", "REGN", "HIMS", "CRSP", "TEM", "DXCM", "PODD", "OSCR"] },
  { id: "industrials", label: "Industrials", tickers: ["CAT", "DE", "GE", "HON", "UNP", "UPS", "FDX", "ETN", "PH", "EMR", "PWR", "VRT", "WM", "RSG", "MMM", "URI"] },
];

const TICKER_TO_CATS = (() => {
  const map = new Map<string, Set<Exclude<CategoryId, "all">>>();
  for (const cat of CATEGORIES) {
    for (const t of cat.tickers) {
      const set = map.get(t) ?? new Set<Exclude<CategoryId, "all">>();
      set.add(cat.id);
      map.set(t, set);
    }
  }
  return map;
})();

export function categoriesOf(stock: BaseStock): readonly Exclude<CategoryId, "all">[] {
  const exact = TICKER_TO_CATS.get(stock.ticker.toUpperCase());
  if (exact) return [...exact];
  const n = stock.name.toLowerCase();
  const out: Exclude<CategoryId, "all">[] = [];
  if (/\b(semiconductor|chip|ai |artificial|nvidia|micro|memory)\b/.test(n)) out.push("ai-chips");
  if (/\b(crypto|bitcoin|blockchain|mining)\b/.test(n)) out.push("crypto");
  if (/\b(aerospace|defense|space|rocket|satellite)\b/.test(n)) out.push("space-defense");
  if (/\b(cloud|software|cyber|data|systems|technologies)\b/.test(n)) out.push("cloud");
  if (/\b(bank|financial|capital|insurance|payments|holdings)\b/.test(n)) out.push("finance");
  if (/\b(energy|oil|gas|power|nuclear|solar|electric|utilities)\b/.test(n)) out.push("energy");
  if (/\b(pharma|bio|health|medical|therapeutics|sciences|care)\b/.test(n)) out.push("health");
  if (/\b(auto|motor|vehicle|aviation|airlines|mobility)\b/.test(n)) out.push("mobility");
  if (/\b(media|entertainment|gaming|music|streaming|communications)\b/.test(n)) out.push("media");
  if (/\b(industrial|manufacturing|machinery|logistics|rail|construction)\b/.test(n)) out.push("industrials");
  if (out.length === 0) out.push("consumer");
  return out;
}

type FilterMode = "all" | "launch-ready" | "liq-5k";
type SortMode = "liquidity" | "volume" | "price" | "az";
type ViewMode = "grid" | "list";

export function StocksLaunchPanel({ desktop = false }: { readonly desktop?: boolean }) {
  const [params, setParams] = useSearchParams();
  const openWindow = useOpenWindow();
  const closed = useStocksClosed();
  const pinned = launchFactory();
  const factoryAt = "address" in pinned ? pinned.address : null;

  const [stocks, setStocks] = useState<readonly BaseStock[] | "reading" | { readonly problem: string }>("reading");
  const [spotMap, setSpotMap] = useState<Map<string, Spot>>(new Map());
  const [marketState, setMarketState] = useState<"loading" | "ready" | "unavailable">("loading");
  const [pairState, setPairState] = useState<"loading" | "ready" | "unavailable">(factoryAt ? "loading" : "unavailable");
  const [attempt, setAttempt] = useState(0);
  const [launchReady, setLaunchReady] = useState<ReadonlyMap<string, Pair>>(new Map());

  const [category, setCategory] = useState<CategoryId>("all");
  const [filter, setFilter] = useState<FilterMode>("all");
  const [sort, setSort] = useState<SortMode>("liquidity");
  const [view, setView] = useState<ViewMode>("list");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(48);

  const detailRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const detailTrigger = useRef<HTMLButtonElement | null>(null);
  const detailSymbol = params.get("stock")?.trim().toUpperCase();
  const selectedTicker = params.get("s")?.trim().toUpperCase() || null;

  useEffect(() => {
    let live = true;
    setStocks("reading");
    setMarketState("loading");
    baseStocks().then(
      async (catalog) => {
        const list = [...catalog.values()];
        if (!live) return;
        setStocks(list);
        spots("base", list.map((s) => s.address))
          .then((m) => {
            if (!live) return;
            setSpotMap(m);
            setMarketState(m.size ? "ready" : "unavailable");
          })
          .catch(() => live && setMarketState("unavailable"));
      },
      (e: unknown) => live && setStocks({ problem: messageOf(e) }),
    );
    return () => {
      live = false;
    };
  }, [attempt]);

  useEffect(() => {
    if (!factoryAt) return;
    let live = true;
    setPairState("loading");
    launchPairs(factoryAt)
      .then(({ pairs, problem }) => {
        if (!live) return;
        const m = new Map<string, Pair>();
        for (const p of pairs) m.set(p.address.toLowerCase(), p);
        setLaunchReady(m);
        setPairState(problem ? "unavailable" : "ready");
      })
      .catch(() => live && setPairState("unavailable"));
    return () => {
      live = false;
    };
  }, [factoryAt, attempt]);

  const enriched = useMemo(() => {
    if (!Array.isArray(stocks)) return [];
    return stocks.map((s) => {
      const sp = spotMap.get(s.address.toLowerCase()) ?? null;
      const priceVal = sp?.price ?? s.nav ?? null;
      const liquidity = sp?.depth ?? 0;
      const volume24h = sp?.volume24h ?? 0;
      const ready = launchReady.has(s.address.toLowerCase());
      const cats = categoriesOf(s);
      return { stock: s, spot: sp, price: priceVal, liquidity, volume24h, change: sp?.change ?? null, ready, cats };
    });
  }, [stocks, spotMap, launchReady]);

  // If opened with a saved `?do=stocks&s=NVDA` link, open that stock's independent Token window and clear `s`.
  useEffect(() => {
    if (!selectedTicker || !openWindow || enriched.length === 0) return;
    const hit = enriched.find((x) => x.stock.ticker.toUpperCase() === selectedTicker || x.stock.symbol.toUpperCase() === selectedTicker);
    if (!hit) return;
    const next = new URLSearchParams(params);
    next.delete("s");
    setParams(next, { replace: true });
    openWindow(tokenWindowId(hit.stock.address, hit.stock.ticker));
  }, [selectedTicker, openWindow, enriched, params, setParams]);

  const openStockToken = (stock: BaseStock) => {
    openWindow?.(tokenWindowId(stock.address, stock.ticker));
  };

  const categoryCounts = useMemo(() => {
    const counts = new Map<Exclude<CategoryId, "all">, number>();
    for (const item of enriched) {
      for (const c of item.cats) counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    return counts;
  }, [enriched]);

  const totalLiquidity = useMemo(() => enriched.reduce((sum, x) => sum + x.liquidity, 0), [enriched]);
  const launchReadyCount = useMemo(() => enriched.filter((x) => x.ready).length, [enriched]);
  const liq5kCount = useMemo(() => enriched.filter((x) => x.liquidity >= 5_000).length, [enriched]);
  const maxLiq = useMemo(() => Math.max(1, ...enriched.map((x) => x.liquidity)), [enriched]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out = enriched.filter((x) => {
      if (category !== "all" && !x.cats.includes(category)) return false;
      if (filter === "launch-ready" && !x.ready) return false;
      if (filter === "liq-5k" && x.liquidity < 5_000) return false;
      if (q) {
        const hay = `${x.stock.ticker} ${x.stock.symbol} ${x.stock.name} ${x.stock.address}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return out.sort((a, b) => {
      if (sort === "liquidity") return b.liquidity - a.liquidity || Number(b.ready) - Number(a.ready) || a.stock.ticker.localeCompare(b.stock.ticker);
      if (sort === "volume") return b.volume24h - a.volume24h || b.liquidity - a.liquidity || a.stock.ticker.localeCompare(b.stock.ticker);
      if (sort === "price") return (b.price ?? -1) - (a.price ?? -1);
      return a.stock.ticker.localeCompare(b.stock.ticker);
    });
  }, [enriched, category, filter, sort, query]);

  const visible = filtered.slice(0, limit);
  const detail = detailSymbol ? enriched.find(({ stock }) => stock.symbol.toUpperCase() === detailSymbol) : undefined;
  const setDetail = (symbol?: string, trigger?: HTMLButtonElement) => {
    if (symbol) detailTrigger.current = trigger ?? null;
    else if (desktop) (detailTrigger.current?.isConnected ? detailTrigger.current : searchRef.current)?.focus({ preventScroll: true });
    const next = new URLSearchParams(params);
    if (symbol) next.set("stock", symbol);
    else next.delete("stock");
    setParams(next, { preventScrollReset: true });
  };

  useEffect(() => {
    if (!detail) return;
    detailRef.current?.scrollIntoView?.({ block: "nearest" });
    if (desktop && detailTrigger.current) detailRef.current?.focus({ preventScroll: true });
  }, [desktop, detail?.stock.address]);

  return (
    <div className={desktop ? "stack stocks-dir stocks-dir--desktop" : "stack stocks-dir"}>
      {!desktop ? <header className="stocks__hero">
        <div className="stocks__hero-copy">
          <span className="mk__eyebrow">BASE TOKENIZED STOCKS · LAUNCHPAD V3</span>
          <h3 className="stocks__hero-title">{desktop ? "Stocks on Base" : "Stocks, minted as coins."}</h3>
          <p className="stocks__hero-sub">
            Pick any tokenized stock on Base to trade in its own window, or launch a coin paired with it.
          </p>
        </div>
        <dl className="stocks__kpis" aria-label="Stocks launchpad summary">
          <div className="stocks__kpi">
            <dt>Listed stocks</dt>
            <dd>{Array.isArray(stocks) ? stocks.length.toLocaleString("en-US") : "…"}</dd>
          </div>
          <div className="stocks__kpi">
            <dt>On-chain liquidity</dt>
            <dd>{totalLiquidity > 0 ? `$${compact(totalLiquidity)}` : "…"}</dd>
          </div>
          <div className="stocks__kpi">
            <dt>Launch ready</dt>
            <dd>{launchReadyCount > 0 ? launchReadyCount : "…"}</dd>
          </div>
          <div className="stocks__kpi">
            <dt>Liquidity ≥ $5K</dt>
            <dd>{liq5kCount > 0 ? liq5kCount : "…"}</dd>
          </div>
        </dl>
      </header> : null}

      {closed ? <p className="crt__amber">{RESTRICTED_TEXT}</p> : null}

      <div className="stocks__workspace" onKeyDown={(e) => {
        if (e.key === "Escape" && detail && !e.defaultPrevented) {
          e.stopPropagation();
          setDetail();
        }
      }}>
        <section className="stack" aria-label="All stocks">
          <div className="stocks__section-head">
            <h3>{desktop ? "Stocks on Base" : "All stocks"}</h3>
            <span className="dim mono">
              {Array.isArray(stocks) ? `${filtered.length} shown` : null}
              {desktop && openWindow && FLAGS.traders ? (
                <>
                  {" "}
                  <button type="button" className="chip" onClick={() => openWindow("traders")}>
                    who is trading
                  </button>
                </>
              ) : null}
            </span>
          </div>

          <div className="mk__toolbar stocks__toolbar">
            <input
              ref={searchRef}
              className="field mk__search"
              type="search"
              aria-label="Search stocks"
              placeholder="Search ticker, company, or 0x…"
              value={query}
              onKeyDown={(event) => {
                if (!desktop || event.key !== "Enter" || visible.length !== 1) return;
                event.preventDefault();
                setDetail(visible[0]!.stock.symbol);
              }}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(48);
              }}
            />

            <select
              className="field"
              aria-label="Sector"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value as CategoryId);
                setLimit(48);
              }}
            >
              <option value="all">All sectors</option>
              {CATEGORIES.map(({ id, label }) => (
                <option key={id} value={id}>{label}{Array.isArray(stocks) ? ` (${categoryCounts.get(id) ?? 0})` : ""}</option>
              ))}
            </select>

            <div className="coins__seg" role="group" aria-label="Filter stocks">
              {(
                [
                  ["all", Array.isArray(stocks) ? `All ${enriched.length}` : "All"],
                  ["launch-ready", pairState === "ready" || launchReadyCount > 0 ? `Launch ready ${launchReadyCount}` : "Launch ready"],
                  ["liq-5k", marketState === "ready" ? `Liquidity ≥ $5K ${liq5kCount}` : "Liquidity ≥ $5K"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className="coins__seg-btn"
                  aria-pressed={filter === id}
                  disabled={(id === "launch-ready" && pairState !== "ready" && launchReadyCount === 0) || (id === "liq-5k" && marketState !== "ready")}
                  onClick={() => {
                    setFilter(id);
                    setLimit(48);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="coins__seg" role="group" aria-label="Sort stocks">
              {(
                [
                  ["liquidity", "Liquidity"],
                  ["volume", "Vol 24h"],
                  ["price", "Price"],
                  ["az", "A–Z"],
                ] as const
              ).map(([id, label]) => (
                <button key={id} type="button" className="coins__seg-btn" aria-pressed={sort === id} onClick={() => setSort(id)}>
                  {label}
                </button>
              ))}
            </div>

            <div className="coins__seg" role="group" aria-label="View mode">
              {(
                [
                  ["grid", "Grid"],
                  ["list", "List"],
                ] as const
              ).map(([id, label]) => (
                <button key={id} type="button" className="coins__seg-btn" aria-pressed={view === id} onClick={() => setView(id)}>
                  {label}
                </button>
              ))}
            </div>
          </div>

        {detail ? (
          <section id="stocks-detail" tabIndex={-1} ref={detailRef} className="stocks__detail stack" aria-label={`${detail.stock.symbol} details`}>
            <div className="stocks__section-head">
              <div><h3 className="stocks__detail-symbol mono">{detail.stock.symbol}</h3><p className="dim">{detail.stock.name}</p></div>
              <button type="button" className="chip" onClick={() => setDetail()} aria-label="Close stock details">Back to list</button>
            </div>
            <StockReadout key={detail.stock.address} stock={detail.stock} spot={detail.spot} />
            <p className="stocks__pair-status" role="status">{detail.ready ? "Launch pair available" : pairState === "loading" ? "Checking launch pair…" : pairState === "unavailable" ? "Launch eligibility unavailable" : "Launch pair unavailable"}</p>
            <div className="stocks__detail-actions">
              <Gel onClick={() => openStockToken(detail.stock)}>Trade {detail.stock.symbol}</Gel>
              {detail.ready && openWindow ? (
                <Gel className="gel--quiet" disabled={closed} onClick={() => openWindow("launch", { pair: detail.stock.address })}>
                  Launch with {detail.stock.symbol}
                </Gel>
              ) : null}
              {desktop && openWindow ? <Gel quiet disabled={closed || detail.stock.paused.includes(0)} onClick={() => openWindow("basket", { basketAsset: detail.stock.address })}>Add to basket</Gel> : null}
            </div>
          </section>
        ) : null}
          {Array.isArray(stocks) && (marketState !== "ready" || pairState !== "ready") ? (
            <p className="stocks__data-state dim" role="status">
              {marketState === "loading" ? "Loading market data. " : marketState === "unavailable" ? "Market data unavailable. " : ""}
              {pairState === "loading" ? "Checking launch pairs…" : pairState === "unavailable" ? "Launch eligibility may be incomplete. " : ""}
              {marketState === "unavailable" || pairState === "unavailable" ? (
                <button type="button" className="chip" onClick={() => setAttempt((n) => n + 1)}>Retry</button>
              ) : null}
            </p>
          ) : null}
          {stocks === "reading" ? (
            <p className="dim">Reading Coinbase&apos;s tokenized stocks on Base…</p>
          ) : "problem" in stocks ? (
            <p className="tx__warn">Could not read the stocks directory. <button type="button" className="chip" onClick={() => setAttempt((n) => n + 1)}>Retry</button></p>
          ) : visible.length === 0 ? (
            <p className="dim">No stock matches that filter.{" "}
              <button type="button" className="chip" onClick={() => {
                setQuery("");
                setCategory("all");
                setFilter("all");
                setLimit(48);
                searchRef.current?.focus();
              }}>Clear filters</button>
            </p>
          ) : view === "grid" ? (
            <div className="stocks__grid" role="list" aria-label="Stocks grid">
              {visible.map((item, idx) => {
                const liqPct = item.liquidity > 0 ? Math.max(4, Math.min(100, Math.round((Math.log10(item.liquidity + 1) / Math.log10(maxLiq + 1)) * 100))) : 0;
                return (
                  <article key={item.stock.address} className="stocks__card" role="listitem">
                    <div className="stocks__card-top">
                      <div className="stocks__card-id">
                        <button type="button" className="coins__name-btn" onClick={(event) => setDetail(item.stock.symbol, event.currentTarget)}>
                          {item.stock.symbol}
                        </button>
                        <span className="dim">{item.stock.name}</span>
                      </div>
                      <span className="dim mono">#{idx + 1}</span>
                    </div>
                    <div className="stocks__card-nums">
                      <div>
                        <strong className="mono stocks__price">{item.price !== null ? usd(item.price) : "—"}</strong>
                        {item.change !== null ? (
                          <span className={`mono ${item.change >= 0 ? "up" : "down"}`}>
                            {" "}
                            {item.change >= 0 ? `+${item.change.toFixed(2)}%` : `${item.change.toFixed(2)}%`}
                          </span>
                        ) : null}
                      </div>
                      <div className="stocks__liq">
                        <span className="dim">Liq · Vol 24h</span>
                        <strong className="mono">
                          {item.liquidity > 0 ? `$${compact(item.liquidity)}` : "—"}
                          {item.volume24h > 0 ? ` · $${compact(item.volume24h)}` : ""}
                        </strong>
                      </div>
                    </div>
                    <div className="stocks__bar" aria-hidden="true">
                      <span style={{ width: `${liqPct}%` }} />
                    </div>
                    <div className="stocks__card-foot">
                      <button type="button" className="chip" onClick={() => openStockToken(item.stock)}>
                        Trade {item.stock.ticker}
                      </button>
                      {item.ready && openWindow ? (
                        <Gel disabled={closed} onClick={() => openWindow("launch", { pair: item.stock.address })}>
                          Launch with {item.stock.ticker}
                        </Gel>
                      ) : (
                        <span className="mono dim">{item.stock.symbol}</span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="mk__table-wrap">
              <table className="mk__table" aria-label="Stocks table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Stock</th>
                    <th className="num">Price</th>
                    <th className="num">24h</th>
                    <th className="num">Vol 24h</th>
                    <th className="num">Liquidity</th>
                    <th className="num">Launch pair</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((item, idx) => (
                    <tr
                      key={item.stock.address}
                      data-active={detail?.stock.address === item.stock.address || undefined}
                      onClick={(event) => {
                        const trigger = event.currentTarget.querySelector("button");
                        if (trigger && !trigger.contains(event.target as Node)) trigger.click();
                      }}
                    >
                      <td className="mono dim">#{idx + 1}</td>
                      <td>
                        <button
                          type="button"
                          className="coins__name-btn"
                          aria-expanded={detail?.stock.address === item.stock.address}
                          aria-controls={detail ? "stocks-detail" : undefined}
                          onClick={(event) => {
                            if (desktop) setDetail(item.stock.symbol, event.currentTarget);
                            else openStockToken(item.stock);
                          }}
                        >
                          {item.stock.symbol}
                        </button>{" "}
                        <span className="dim">{item.stock.name}</span>
                      </td>
                      <td className="num">{item.price !== null ? usd(item.price) : "—"}</td>
                      <td className={`num ${item.change === null ? "dim" : item.change >= 0 ? "up" : "down"}`}>
                        {item.change === null ? "—" : `${item.change >= 0 ? "+" : ""}${item.change.toFixed(2)}%`}
                      </td>
                      <td className="num">{item.volume24h > 0 ? `$${compact(item.volume24h)}` : "—"}</td>
                      <td className="num">{item.liquidity > 0 ? `$${compact(item.liquidity)}` : "—"}</td>
                      <td className="num">
                        {item.ready ? <span className="stocks__ready">Ready</span> : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {filtered.length > visible.length ? (
            <div className="mk__more">
              <Gel className="gel--quiet" onClick={() => setLimit((n) => n + 48)}>
                Show more ({filtered.length - visible.length} remaining)
              </Gel>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
