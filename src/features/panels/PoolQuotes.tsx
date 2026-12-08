import { useEffect, useState } from "react";
import { formatUnits, parseUnits } from "viem";
import { feePercent, LAUNCHPAD_DECIMALS } from "@/config/launchpad";
import { poolKeyOf, quoteV4, zeroForOneFor, type LaunchPool } from "@/lib/v4swap";
import { marketsOf, type Market } from "@/skills/dexscreener";
import { short, tokenAmount, usd } from "@/skills/format";
import { poolIdOf, type CoinFee } from "@/skills/launchpad";
import { useCopyState } from "./ContractAddress";

const SIZES = [10, 50, 100] as const;
const SIDES = ["buy", "sell"] as const;
type QuoteCell = { out: bigint; impact: number; input: bigint } | "No route" | "Unavailable";
type PoolDetails = { pool: LaunchPool; id: string; market: Market | null; observedAt: Date };
type Props = {
  token: string;
  symbol: string;
  quoteSymbol: string;
  quoteDecimals: number;
  quoteUsd: number | null;
  spotInQuote: number | null;
  fee: CoinFee | null;
  refreshPrice: () => void;
};

export function PoolQuotes({ token, symbol, quoteSymbol, quoteDecimals, quoteUsd, spotInQuote, fee, refreshPrice }: Props) {
  const [details, setDetails] = useState<PoolDetails | "unavailable" | null>(null);
  const [rows, setRows] = useState<QuoteCell[][] | null>(null);
  const [refresh, setRefresh] = useState(0);
  const poolCopy = useCopyState();
  const dataCopy = useCopyState();

  useEffect(() => {
    let active = true;
    const marketTask = marketsOf([token]).catch(() => []);
    void poolKeyOf(token).then(async (pool) => {
      if (!pool) return "unavailable" as const;
      const id = poolIdOf(pool.key);
      const market = (await marketTask).find((entry) => entry.pair?.toLowerCase() === id.toLowerCase()) ?? null;
      return { pool, id, market, observedAt: new Date() };
    }).then(
      (result) => { if (active) setDetails(result); },
      () => { if (active) setDetails("unavailable"); },
    );
    return () => { active = false; };
  }, [token, refresh]);

  const pool = typeof details === "object" ? details?.pool : undefined;
  const canQuote = Boolean(pool && quoteUsd && quoteUsd > 0 && spotInQuote && spotInQuote > 0);
  useEffect(() => {
    if (!pool || !quoteUsd || quoteUsd <= 0 || !spotInQuote || spotInQuote <= 0) return;
    let active = true;
    setRows(null);
    void Promise.all(SIZES.map((size) => Promise.all(SIDES.map(async (side): Promise<QuoteCell> => {
      const buy = side === "buy";
      const inputDecimals = buy ? quoteDecimals : LAUNCHPAD_DECIMALS;
      const outDecimals = buy ? LAUNCHPAD_DECIMALS : quoteDecimals;
      const amount = size / (buy ? quoteUsd : quoteUsd * spotInQuote);
      try {
        const input = parseUnits(amount.toFixed(Math.min(inputDecimals, 15)), inputDecimals);
        if (input <= 0n) return "Unavailable";
        const { amountOut } = await quoteV4(pool.key, zeroForOneFor(pool, side), input);
        if (amountOut <= 0n) return "No route";
        const inputUnits = Number(formatUnits(input, inputDecimals));
        const expected = buy ? inputUnits / spotInQuote : inputUnits * spotInQuote;
        const impact = (1 - Number(formatUnits(amountOut, outDecimals)) / expected) * 100;
        return { out: amountOut, impact, input };
      } catch (error) {
        return error instanceof Error && error.message.startsWith("Uniswap's quoter could not fill")
          ? "No route" : "Unavailable";
      }
    })))).then((result) => { if (active) setRows(result); });
    return () => { active = false; };
  }, [pool, quoteUsd, spotInQuote, quoteDecimals]);

  const data = typeof details === "object" ? details : null;

  const opening = fee?.opening;
  const stableFee = fee && (!opening || Date.now() >= (opening.openedAt + opening.window) * 1000) ? fee.fee : null;
  const renderCell = (cell: QuoteCell | undefined, side: "buy" | "sell") => {
    if (!cell) return canQuote ? "Quoting…" : "Unavailable";
    if (typeof cell === "string") return cell;
    const buy = side === "buy";
    const feeIn = stableFee === null ? null : cell.input * BigInt(stableFee) / 1_000_000n;
    return <>
      <strong>{tokenAmount(cell.out, buy ? LAUNCHPAD_DECIMALS : quoteDecimals, 8)} {buy ? symbol : quoteSymbol}</strong>
      <br /><small>{tokenAmount(cell.input, buy ? quoteDecimals : LAUNCHPAD_DECIMALS, 8)} {buy ? quoteSymbol : symbol} in · {cell.impact.toFixed(2)}% impact</small>
      {feeIn !== null && <><br /><small>Est. LP fee {tokenAmount(feeIn, buy ? quoteDecimals : LAUNCHPAD_DECIMALS, 8)} {buy ? quoteSymbol : symbol}</small></>}
    </>;
  };

  return (
    <section className="group stack" aria-label="Pool TVL and trade quotes">
      <div className="row">
        <strong>Pool TVL {data?.market?.liquidityUsd != null ? usd(data.market.liquidityUsd) : "—"}</strong>
        {data && <a className="chip" href={`https://dexscreener.com/base/${data.id}`} target="_blank" rel="noreferrer">DexScreener ↗</a>}
        <button className="chip" type="button" onClick={() => { setRows(null); setRefresh((current) => current + 1); refreshPrice(); }}>Refresh quotes</button>
      </div>
      <p className="dim">TVL values both sides of the launch pool. Quotes below estimate what a trade can receive.</p>
      <div className="coin__quotes-scroll">
        <table className="coin__quotes-table">
          <thead><tr><th scope="col">Order size</th><th scope="col">Buy gets {symbol}</th><th scope="col">Sell gets {quoteSymbol}</th></tr></thead>
          <tbody>{SIZES.map((size, index) => (
            <tr key={size}><th scope="row">${size}</th><td>{renderCell(rows?.[index]?.[0], "buy")}</td><td>{renderCell(rows?.[index]?.[1], "sell")}</td></tr>
          ))}</tbody>
        </table>
      </div>
      <p className="dim">Route: Uniswap v4 Quoter, direct to this pool. Impact vs. the pool's spot price includes the LP fee. {fee === null ? "LP fee not read." : `Base LP fee ${feePercent(fee.fee)}.${stableFee === null ? " The opening fee varies during launch." : ""}`} Network gas excluded.</p>
      {data && <details>
        <summary>Pool details</summary>
        <dl className="token__info">
          <dt>Pool ID</dt><dd><code title={data.id}>{short(data.id)}</code> <button type="button" className="chip" onClick={() => void poolCopy.copy(data.id)}>{poolCopy.state === "copied" ? "Copied" : "Copy Pool ID"}</button></dd>
          <dt>Chain / Pair</dt><dd>Base 8453 · {symbol} / {quoteSymbol}</dd>
          <dt>Hook</dt><dd><code>{data.pool.key.hooks}</code></dd>
          <dt>Read at</dt><dd>{data.observedAt.toISOString()}</dd>
        </dl>
        <div className="row">
          <button type="button" className="chip" onClick={() => void dataCopy.copy(JSON.stringify({
            chainId: 8453, poolId: data.id, token, quote: data.pool.quote, pair: `${symbol}/${quoteSymbol}`,
            ...data.pool.key, baseLpFee: fee === null ? null : feePercent(fee.fee),
            poolTvlUsd: data.market?.liquidityUsd ?? null, tvlSource: "DexScreener",
            quoteSource: "Uniswap v4 Quoter", observedAt: data.observedAt.toISOString(),
          }, null, 2))}>{dataCopy.state === "copied" ? "Copied" : "Copy pool data"}</button>
          <a className="chip" href={`https://app.uniswap.org/explore/pools/base/${data.id}`} target="_blank" rel="noreferrer">Open pool to add liquidity ↗</a>
        </div>
        <p className="dim">Match the Pool ID before adding liquidity. Any new LP position belongs to the wallet that supplies it.</p>
      </details>}
    </section>
  );
}
