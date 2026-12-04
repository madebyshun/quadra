import { useEffect, useState } from "react";
import { candles, tokenPools, type BaseStock, type Chart, type Spot } from "@/adapters/http/markets";
import { points } from "@/features/markets/Chart";
import { compact, usd } from "@/skills/format";

export function StockReadout({ stock, spot }: { stock: BaseStock; spot: Spot | null }) {
  const [history, setHistory] = useState<Chart | "loading" | "unavailable" | null>("loading");
  const [range, setRange] = useState<"1D" | "7D">("7D");
  const [pools, setPools] = useState<readonly string[] | "unavailable" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [cursor, setCursor] = useState<number | null>(null);
  const spotPool = spot?.pool;
  const address = stock.address;

  useEffect(() => {
    let live = true;
    tokenPools("base", address).then(
      (matches) => live && setPools(matches.slice(0, 3).map((pool) => pool.address)),
      () => live && setPools("unavailable"),
    );
    return () => { live = false; };
  }, [address, attempt]);

  useEffect(() => {
    if (pools === null) return;
    const candidates = [...new Set([
      ...(pools === "unavailable" ? [] : pools),
      ...(spotPool ? [spotPool.toLowerCase()] : []),
    ])];
    let live = true;
    setCursor(null);
    setHistory("loading");
    void (async () => {
      let result: Chart | "unavailable" | null = pools === "unavailable" || candidates.length > 0 ? "unavailable" : null;
      for (const pool of candidates) {
        if (!live) return;
        try {
          const chart = await candles("base", pool, address, range);
          result = chart;
          if (chart.candles.length >= 2) break;
        } catch {
          // Try another pool that lists this same token.
        }
      }
      if (live) setHistory(result);
    })();
    return () => { live = false; };
  }, [address, pools, range, spotPool]);

  const marketPrice = spot?.price;
  const price = marketPrice ?? stock.nav;
  const change = spot?.change;
  const series = history && typeof history !== "string" ? history.candles : [];
  const selected = cursor === null ? null : series[cursor];
  const pointString = points(series, 520, 104, 6);
  const [markerX, markerY] = cursor === null ? [] : pointString.split(" ")[cursor]?.split(",") ?? [];
  const stamp = selected ? new Date(selected.t).toLocaleString([], {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  }) : "";
  return (
    <div className="stock-readout__instrument">
      <div className="stock-readout__readout">
        <span className="mono">{marketPrice != null ? "DEX market price / USD" : "Issuer NAV / USD"}</span>
        <strong>{price == null ? "—" : usd(price)}</strong>
        {marketPrice != null && change != null ? <span className="mono">{change > 0 ? "+" : ""}{change.toFixed(2)}% / 24h</span> : null}
        {stock.nav != null ? (
          <span className="mono">
            {marketPrice == null ? "Market price unavailable" : `Issuer NAV ${usd(stock.nav)}`}
          </span>
        ) : null}
      </div>
      <figure className="stock-readout__chart">
        <figcaption className="mono stock-readout__chart-head">
          <span>price history{history && typeof history !== "string" && history.staleSeconds != null ? " / cached" : ""}</span>
          <span className="coins__seg" role="group" aria-label="Price history range">
            {(["1D", "7D"] as const).map((period) => (
              <button key={period} type="button" className="coins__seg-btn" aria-pressed={range === period} onClick={() => {
                if (period !== range) {
                  setCursor(null);
                  setHistory("loading");
                  setRange(period);
                }
              }}>{period}</button>
            ))}
          </span>
        </figcaption>
        {series.length >= 2 ? (
          <div
            className="stock-readout__scrub"
            tabIndex={0}
            role="slider"
            aria-label={`${stock.symbol} ${range} price history`}
            aria-valuemin={0}
            aria-valuemax={series.length - 1}
            aria-valuenow={selected && cursor !== null ? cursor : series.length - 1}
            aria-valuetext={selected ? `${usd(selected.c)} at ${stamp}` : `${usd(series[series.length - 1]!.c)}, latest close`}
            onPointerMove={(event) => {
              const bounds = event.currentTarget.getBoundingClientRect();
              if (bounds.width <= 0) return;
              const x = (event.clientX - bounds.left) * 520 / bounds.width;
              const index = Math.round((x - 6) / 508 * (series.length - 1));
              setCursor(Math.max(0, Math.min(series.length - 1, index)));
            }}
            onPointerLeave={() => setCursor(null)}
            onBlur={() => setCursor(null)}
            onKeyDown={(event) => {
              const index = cursor ?? series.length - 1;
              const next = event.key === "ArrowLeft" ? index - 1 :
                event.key === "ArrowRight" ? index + 1 :
                event.key === "Home" ? 0 : event.key === "End" ? series.length - 1 : null;
              if (next === null) return;
              event.preventDefault();
              setCursor(Math.max(0, Math.min(series.length - 1, next)));
            }}
          >
            <svg viewBox="0 0 520 104" preserveAspectRatio="none" aria-hidden="true">
              <polyline points={pointString} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
              {markerX && markerY ? (
                <>
                  <line x1={markerX} x2={markerX} y1="0" y2="104" stroke="currentColor" strokeDasharray="3 3" opacity=".5" />
                  <circle cx={markerX} cy={markerY} r="4" fill="currentColor" />
                </>
              ) : null}
            </svg>
            <div className="stock-readout__point mono" aria-hidden="true">
              {selected ? `${usd(selected.c)} · ${stamp}` : `Latest close ${usd(series[series.length - 1]!.c)}`}
            </div>
          </div>
        ) : (
          <p role="status">
            {history === "loading" ? "Reading price history…" : history === "unavailable" ? "Could not load price history." : "No price history in this range."}
            {history === "unavailable" ? (
              <button type="button" className="chip" onClick={() => {
                setCursor(null);
                setHistory("loading");
                setPools(null);
                setAttempt((n) => n + 1);
              }}>Retry</button>
            ) : null}
          </p>
        )}
      </figure>
      <dl className="stock-readout__facts mono">
        <div><dt>liquidity</dt><dd>{spot?.depth == null ? "—" : `$${compact(spot.depth)}`}</dd></div>
        <div><dt>volume / 24h</dt><dd>{spot?.volume24h == null ? "—" : `$${compact(spot.volume24h)}`}</dd></div>
      </dl>
    </div>
  );
}
