import { useEffect, useState } from "react";
import { candles, tokenPools, type BaseStock, type Chart, type Spot } from "@/adapters/http/markets";
import { points } from "@/features/markets/Chart";
import { compact, usd } from "@/skills/format";

function isRateLimit(error: unknown): boolean {
  return error instanceof Error && "status" in error && error.status === 429;
}

function hasHistory(chart: Chart | "unavailable" | null): boolean {
  return Boolean(chart && chart !== "unavailable" && chart.candles.length >= 2);
}

export function StockReadout({ stock, spot }: { stock: BaseStock; spot: Spot | null }) {
  const [history, setHistory] = useState<(Chart & { daily?: boolean }) | "loading" | "unavailable" | null>("loading");
  const [range, setRange] = useState<"1D" | "7D">("7D");
  const [attempt, setAttempt] = useState(0);
  const [rateLimited, setRateLimited] = useState(false);
  const [cursor, setCursor] = useState<number | null>(null);
  const spotPool = spot?.pool.toLowerCase();
  const address = stock.address;

  useEffect(() => {
    let live = true;
    setCursor(null);
    setHistory("loading");
    setRateLimited(false);

    void (async () => {
      let result: (Chart & { daily?: boolean }) | "unavailable" | null = null;
      const now = Date.now();
      const attempted = new Set<string>();
      let limited = false;
      const read = async (pool: string) => {
        if (!live || limited || attempted.has(pool)) return false;
        attempted.add(pool);
        try {
          const chart = await candles("base", pool, address, range, now, { observedOnly: true });
          if (!result || result === "unavailable" || chart.candles.length > result.candles.length) {
            result = chart;
          }
          return chart.candles.length >= 2;
        } catch (error) {
          limited ||= isRateLimit(error);
          result ??= "unavailable";
          return false;
        }
      };

      if ((!spotPool || !(await read(spotPool))) && !limited) {
        if (!live) return;
        try {
          const pools = await tokenPools("base", address);
          for (const pool of pools.slice(0, 3)) {
            if (await read(pool.address.toLowerCase())) break;
          }
        } catch (error) {
          limited ||= isRateLimit(error);
          result ??= "unavailable";
        }
      }
      if (live && !limited && range === "7D" && !hasHistory(result)) {
        for (const pool of attempted) {
          if (!live) return;
          try {
            const chart = await candles("base", pool, address, "30D", now, { observedOnly: true });
            const recent = chart.candles.filter(({ t }) => t >= now - 7 * 86_400_000);
            if (recent.length >= 2) {
              result = { ...chart, candles: recent, daily: true };
              break;
            }
          } catch (error) {
            limited ||= isRateLimit(error);
            if (limited) break;
          }
        }
      }
      if (live) {
        setRateLimited(limited);
        setHistory(result);
      }
    })();
    return () => { live = false; };
  }, [address, attempt, range, spotPool]);

  const marketPrice = spot?.price;
  const price = marketPrice ?? stock.nav;
  const change = spot?.change;
  const series = history && typeof history !== "string" ? history.candles : [];
  const selected = cursor === null ? null : series[cursor];
  const start = series[0]?.t ?? 0;
  const elapsed = (series[series.length - 1]?.t ?? start) - start;
  const ratios = series.map(({ t }, i) => elapsed > 0 ? (t - start) / elapsed : i / Math.max(1, series.length - 1));
  const pointString = points(series, 520, 104, 6).split(" ").map((point, i) =>
    ratios[i] === undefined ? point : `${(6 + 508 * ratios[i]).toFixed(1)},${point.split(",")[1]}`,
  ).join(" ");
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
          <span>price history{history && typeof history !== "string" && history.staleSeconds != null ? " / cached" : ""}{history && typeof history !== "string" && history.daily ? " / daily" : ""}</span>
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
              const ratio = (x - 6) / 508;
              setCursor(ratios.reduce((best, value, index) =>
                Math.abs(value - ratio) < Math.abs(ratios[best]! - ratio) ? index : best, 0));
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
            {history === "loading" ? "Reading price history…" : history === "unavailable" ? (rateLimited ? "Chart provider is busy. Try again shortly." : "Could not load price history.") : series.length === 1 ? `Only one price point in this range: ${usd(series[0]!.c)}.` : "No recorded trades in this range."}
            {history === "unavailable" ? (
              <button type="button" className="chip" onClick={() => {
                setCursor(null);
                setHistory("loading");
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
