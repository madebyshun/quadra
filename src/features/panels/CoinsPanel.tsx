import { BRAND } from "@/brand";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { collectTx } from "@/adapters/http/launchpad";
import { launchpadCoinsThen, type IndexedCoin, type LaunchpadIndex } from "@/adapters/http/indexer";
import { BASE, CONTRACTS } from "@/config/chain";
import { TRADE_CRYPTO } from "@/config/markets";
import { checkAddress, toChecksumAddress } from "@/lib/address";
import { messageOf } from "@/lib/errors";
import { chainToken } from "@/skills/chaintoken";
import { compact, explorer, quoteAmountText, short, usd } from "@/skills/format";
import { deepest, marketsOf, type Market } from "@/skills/dexscreener";
import { useOpenWindow } from "@/features/openWindow";
import { tokenWindowId } from "@/features/registry";
import {
  isHooked,
  isV3,
  isV4,
  launchesBy,
  launchOf,
  pendingFees,
  poolValue,
  sharedQuoteUsd,
  v3FeeOf,
  type CoinFee,
  type Launch,
  type LaunchRecord,
  type PoolValue,
} from "@/skills/launchpad";
import { tokenVerdict, poolValueRows } from "@/skills/verdict";
import { recentCoinSwaps, type LiveCoinSwaps } from "@/skills/liveSwaps";
import { row, type Report } from "@/skills/types";
import { Gel } from "@/ui/Gel";
import { PlatinumSelect, type SelectGroup } from "@/ui/Select";
import { useWalletSession } from "@/ui/WalletProvider";
import { ReportView } from "@/features/panels/ReportView";
import { PoolTrade } from "@/features/panels/PoolTrade";
import { CoinRewards } from "@/features/panels/CoinRewards";
import { CoinRoutes } from "@/features/panels/CoinRoutes";
import { VerdictBadge } from "@/features/panels/VerdictBadge";
import { CoinShare } from "@/features/panels/CoinShare";
import { TxStepList, useTxSteps } from "@/features/panels/TxSteps";
import { PairExposure } from "@/features/panels/PairExposure";
import { Disclosures, FeeLedger, CoinMoves, CreatorLaunches, NewLaunches, TokenChart, TokenGuarantees, TokenInfo, TokenPosition, TokenStats, TokenTabs, TokenWarning, useCoinFee, useCoinPage, useCoinReferrer } from "@/features/panels/TokenPage";
import { feePercent } from "@/config/launchpad";
import { tokenInfo } from "@/skills/blockscout";
import { feesText, valueText } from "@/features/panels/BaseLaunch";
import { ContractAddress, CopyCa } from "@/features/panels/ContractAddress";
import { LiveFeed } from "@/features/panels/LiveFeed";

/**
 * Coins — this app's launchpad as one window, laid out like a launchpad site (owner, 2026-10-02:
 * "a page like launch.o1.exchange", kept as a desktop window in this app's own style): a head with
 * "Launch a token", the launchpad's numbers, the coins filtered (All / Crypto / Stocks, by pair) and
 * sorted (Trending / Vol 24h / New / Liquidity), and a page for each coin: what it is, what it is worth on its own pool, who launched it, the fees waiting, a buy
 * or sell through the same Swap engine, and a full Token Verdict on demand. `?do=coins&t=0x…` opens
 * one coin's page directly, so a coin has a link that can be shared.
 *
 * Everything is read from the chain (the factories' records, the pools' slot0) and Blockscout's log
 * index; DexScreener supplies only the quote's USD price. Nothing here holds or asks for a key: a buy,
 * a sell or a collection is signed in the user's own wallet, exactly as in Swap and Launch.
 */

/** The newest this many launches are listed — each costs a few reads. */
export const SHOWN_COINS = 20;
/** Enrich all visible coins in one parallel wave instead of sequential chunks. */
const AT_ONCE = SHOWN_COINS;

/** Map an indexed launchpad coin into a Listed row with pre-populated name, symbol, pair/mcap, and fee when known. */
export function fromIndexedCoin(c: IndexedCoin): Listed {
  const v3 = isHooked(c.factory);
  const hasValue = c.quote !== null && c.quoteSymbol !== null && c.quoteDecimals !== null && c.mcapInQuote !== null;
  return {
    factory: c.factory,
    token: c.token,
    creator: c.creator,
    block: c.launchBlock,
    at: new Date(c.launchedAt * 1000),
    tx: c.launchTx,
    ...(c.name && c.symbol ? { facts: { name: c.name, symbol: c.symbol } } : {}),
    ...(hasValue
      ? {
          value: {
            quote: c.quote!,
            quoteSymbol: c.quoteSymbol!,
            quoteDecimals: c.quoteDecimals!,
            supplyInQuote: c.mcapInQuote!,
            quoteUsd: null,
          },
        }
      : {}),
    ...(v3
      ? c.feeBps !== null
        ? {
            fee: {
              fee: c.feeBps * 100,
              opening: c.opening ? { startFee: c.opening.fromBps * 100, window: c.opening.seconds, openedAt: c.launchedAt } : null,
            },
          }
        : {}
      : { fee: null }),
    ...(c.routes ? { routes: c.routes } : {}),
  };
}

/**
 * Union-merge indexed coins and raw Blockscout launch logs by lowercase token address.
 * Prevents a truncated Blockscout log page (e.g. 21 items) from overwriting a fuller index (e.g. 29 items)
 * while preserving pre-populated index metadata and keeping newest launches first.
 */
export function mergeDiscoverLaunches(indexed: readonly Listed[], logs: readonly Launch[]): Listed[] {
  const keyOf = (l: Launch) => `${l.token.toLowerCase()}:${l.tx.toLowerCase()}`;
  const byKey = new Map<string, Listed>();
  for (const l of logs) byKey.set(keyOf(l), l);
  for (const c of indexed) {
    const key = keyOf(c);
    const prev = byKey.get(key);
    byKey.set(key, prev ? { ...prev, ...c } : c);
  }
  return [...byKey.values()].sort((a, b) => (b.block ?? 0) - (a.block ?? 0) || (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0));
}

type Facts = { readonly name: string; readonly symbol: string } | null;
/**
 * One listed coin. `undefined` is "not read yet"; `null` is "could not be read". `market` is the coin's
 * deepest market on DexScreener — which lists a stock-paired pool only after its first trade (MEASURED).
 */
export type Listed = Launch & {
  readonly facts?: Facts | undefined;
  readonly value?: PoolValue | null | undefined;
  readonly market?: Market | null | undefined;
  /** a v3 coin's chosen fee, read from its hook; `undefined` once read means unreadable; v1/v2 coins carry `null` */
  readonly fee?: CoinFee | null | undefined;
  /** a v4 coin's routes for the creator's 80%, from the index — absent on v1..v3 and while unread */
  readonly routes?: { readonly burnBps: number; readonly rewardsBps: number; readonly walletBps: number } | undefined;
};

/** A v4 coin's routes as short pills ("burn 24%"), each a share of the WHOLE fee. */
export function routePills(c: Listed): string[] {
  const r = c.routes;
  if (!r) return [];
  const whole = (bps: number) => `${Math.round((bps * 80) / 1000) / 10}%`;
  return [r.burnBps > 0 ? `burn ${whole(r.burnBps)}` : null, r.rewardsBps > 0 ? `rewards ${whole(r.rewardsBps)}` : null].filter(
    (x): x is string => x !== null,
  );
}

/** A v3 coin's fee in its list row — v1/v2 coins say nothing, the hero already says 1%; nothing while unread. */
export function listFee(c: Listed): string {
  if (!isHooked(c.factory) || !("fee" in c)) return "";
  return c.fee ? ` · ${feePercent(c.fee.fee)} fee, anti-sniper opening` : " · fee not checked";
}

export type Tab = "all" | "crypto" | "stocks";
export type Sort = "trending" | "volume" | "new" | "liquidity" | "marketCap" | "gainers";
export const SORTS: readonly { readonly id: Sort; readonly label: string }[] = [
  { id: "trending", label: "trending" },
  { id: "volume", label: "volume / 24h" },
  { id: "new", label: "newest" },
  { id: "liquidity", label: "liquidity" },
  { id: "marketCap", label: "market cap" },
  { id: "gainers", label: "gainers" },
];

const trades = (c: Listed) => (c.market ? (c.market.buys24h ?? 0) + (c.market.sells24h ?? 0) : null);
const time = (c: Listed) => c.at?.getTime() ?? 0;
/** Highest first; a figure nobody could read sorts after every real one, never as a zero among them. */
const desc = (a: number | null, b: number | null) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : b - a);

/** Trending is the most trades in 24 hours; ties, and coins with none, fall back to the newest. */
export function sortCoins(coins: readonly Listed[], by: Sort): Listed[] {
  const key: Record<Sort, (c: Listed) => number | null> = {
    trending: trades,
    volume: (c) => c.market?.volume24h ?? null,
    new: time,
    liquidity: (c) => c.market?.liquidityUsd ?? null,
    marketCap: (c) => c.value && c.value.quoteUsd !== null ? c.value.supplyInQuote * c.value.quoteUsd : null,
    gainers: (c) => c.market?.change.h24 ?? null,
  };
  return [...coins].sort((a, b) => desc(key[by](a), key[by](b)) || time(b) - time(a));
}

const CRYPTO_QUOTES = new Set(["ETH", ...TRADE_CRYPTO.map((c) => c.symbol.toUpperCase())]);

/** Crypto is ETH or a Base crypto pair, Stocks a stock pair; `asset` narrows to one quote. A pair not read yet shows only under All. */
export function filterCoins(coins: readonly Listed[], tab: Tab, asset: string | null): Listed[] {
  return coins.filter((c) => {
    const quote = c.value ? c.value.quoteSymbol : null;
    const isCrypto = quote !== null && CRYPTO_QUOTES.has(quote.toUpperCase());
    if (tab === "crypto" && !isCrypto) return false;
    if (tab === "stocks" && (quote === null || isCrypto)) return false;
    return asset === null || quote === asset;
  });
}

/** Every search term may match the coin name, ticker, or contract address. */
export function searchCoins(coins: readonly Listed[], query: string): Listed[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [...coins];
  return coins.filter((c) => {
    const text = `${c.facts?.name ?? ""} ${c.facts?.symbol ?? ""} ${c.token}`.toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

/** The quotes the listed coins are paired with, ETH first. */
export function assetsOf(coins: readonly Listed[]): string[] {
  const seen = [...new Set(coins.flatMap((c) => (c.value ? [c.value.quoteSymbol] : [])))];
  return seen.sort((a, b) => (a === "ETH" ? -1 : b === "ETH" ? 1 : a.localeCompare(b)));
}

/** Group available quote pairs into Native, Crypto, and Stocks (Pons-style pair picker). */
export function assetGroupsOf(coins: readonly Listed[]): SelectGroup[] {
  const all = assetsOf(coins);
  const native = all.filter((a) => a.toUpperCase() === "ETH");
  const crypto = all.filter((a) => a.toUpperCase() !== "ETH" && CRYPTO_QUOTES.has(a.toUpperCase()));
  const stocks = all.filter((a) => !CRYPTO_QUOTES.has(a.toUpperCase()));
  const groups: SelectGroup[] = [];
  if (native.length) groups.push({ label: "Native", options: native.map((a) => ({ value: a, label: a })) });
  if (crypto.length) groups.push({ label: "Crypto", options: crypto.map((a) => ({ value: a, label: a })) });
  if (stocks.length) groups.push({ label: "Stocks", options: stocks.map((a) => ({ value: a, label: a })) });
  return groups;
}

export type Stats = {
  readonly launched: string;
  readonly volume: string;
  readonly trades: string;
  readonly top: string;
};

/** The launchpad's numbers, from what was read — a total over nothing readable says so, never "$0". */
export function statsOf(coins: readonly Listed[], total: number, complete: boolean): Stats {
  const listed = coins.filter((c) => c.market);
  const caps = coins.flatMap((c) => (c.value && c.value.quoteUsd !== null ? [{ c, cap: c.value.supplyInQuote * c.value.quoteUsd }] : []));
  const best = caps.reduce<(typeof caps)[number] | null>((m, x) => (m === null || x.cap > m.cap ? x : m), null);
  return {
    launched: `${total}${complete ? "" : "+"}`,
    volume: listed.length ? usd(listed.reduce((s, c) => s + (c.market!.volume24h ?? 0), 0)) : "—",
    trades: listed.length ? listed.reduce((s, c) => s + trades(c)!, 0).toLocaleString("en-US") : "—",
    top: best ? `${usd(best.cap)}${best.c.facts ? ` · ${best.c.facts.symbol}` : ""}` : "—",
  };
}

/** Which launchpad a factory address is, in words. */
export function versionOf(factory: string): string {
  return isV4(factory) ? "version 4" : isV3(factory) ? "version 3" : factory.toLowerCase() === CONTRACTS.launchFactoryV1?.toLowerCase() ? "version 1" : "version 2";
}

/** How long ago, in one word-pair. */
export function ago(at: Date | null, now: number): string {
  if (at === null) return "time not read";
  const minutes = Math.max(0, Math.round((now - at.getTime()) / 60_000));
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

/** A coin's page as a report — everything except the trade and the verdict, which are their own sections. */
export function coinReport(
  token: string,
  facts: Facts,
  record: LaunchRecord,
  value: PoolValue | null | undefined,
  fees: Awaited<ReturnType<typeof pendingFees>> | null,
  launch: Launch | null,
): Report {
  const pair = value ? value.quoteSymbol : "not read";
  return {
    title: facts ? `${facts.name} (${facts.symbol})` : `Coin ${token}`,
    rows: [
      row("Token", token, { href: explorer.token(token) }),
      row("Paired with", value ? (value.quoteSymbol === "ETH" ? "ETH" : `${value.quoteSymbol} — a Coinbase stock token on ${BASE.name}`) : "not read — its pool could not be read", {
        ...(value && value.quoteSymbol !== "ETH" ? { href: explorer.token(value.quote) } : {}),
        ...(value ? {} : { tone: "warn" as const }),
      }),
      ...poolValueRows(value),
      row("Launched by", short(record.creator), { href: explorer.address(record.creator), next: `profile ${record.creator}` }),
      row("Launched", launch?.at ? launch.at.toLocaleString() : "time not read", launch?.tx ? { href: explorer.tx(launch.tx) } : {}),
      row("Launchpad", `${versionOf(record.factory)} — fixed supply, no admin, liquidity locked forever`, { href: explorer.address(record.factory), tone: "ok" }),
      row("Fees waiting", feesText(fees, value ? [{ address: value.quote, symbol: value.quoteSymbol, name: value.quoteSymbol, decimals: value.quoteDecimals, startTick: 0 }] : []), fees === null ? { tone: "warn" } : {}),
      row("Chart", `DexScreener — it lists a pool once it has traded (pair: ${pair})`, { href: `https://dexscreener.com/base/${token}` }),
    ],
    notes: [
      "Read from the chain: the launchpad's record of this coin and its pool's current price. The USD figure multiplies that by the quote's price on its deepest market.",
      ...(value && value.quoteSymbol !== "ETH"
        ? ["Coinbase's stock tokens are only for eligible persons outside the U.S.; buying a coin paired with one routes through the stock."]
        : []),
    ],
    sources: [`${BASE.name} (the launchpad and its pool, read directly)`, "DexScreener (the quote's USD price)"],
  };
}

export function seededValueOf(c: IndexedCoin): PoolValue | null {
  if (c.quote === null || c.quoteSymbol === null || c.quoteDecimals === null || c.mcapInQuote === null) return null;
  return {
    quote: c.quote,
    quoteSymbol: c.quoteSymbol,
    quoteDecimals: c.quoteDecimals,
    supplyInQuote: c.mcapInQuote,
    quoteUsd: null,
  };
}

export function CoinPage({
  token,
  listed = null,
  initialRecord = null,
  onBack,
}: {
  token: string;
  listed?: Listed | null | undefined;
  initialRecord?: LaunchRecord | null | undefined;
  onBack: () => void;
}) {
  const { wallet, signingProvider, connectInjected, busy } = useWalletSession();
  const openWindow = useOpenWindow();
  const ready = wallet?.kind === "ready" ? wallet : null;
  const [record, setRecord] = useState<LaunchRecord | null | "reading" | { readonly problem: string }>(() =>
    initialRecord
      ? initialRecord
      : listed
          ? { factory: listed.factory, creator: listed.creator, creatorRecipient: listed.creator }
          : "reading",
  );
  const [facts, setFacts] = useState<Facts>(() =>
    listed?.facts ?? null,
  );
  const [value, setValue] = useState<PoolValue | null>(() => listed?.value ?? null);
  const [fees, setFees] = useState<Awaited<ReturnType<typeof pendingFees>> | null>(null);
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [shareOpen, setShareOpen] = useState(false);
  const [verdict, setVerdict] = useState<Report | "running" | { readonly problem: string } | null>(null);
  const [fresh, setFresh] = useState(0);
  const collecting = useTxSteps();
  const page = useCoinPage(token, fresh);
  const factoryAddr = record !== null && typeof record === "object" && "factory" in record ? record.factory : null;
  const fee = useCoinFee(factoryAddr ?? "", token);
  const referrer = useCoinReferrer(factoryAddr ?? "", token);
  const [holders, setHolders] = useState<number | null>(null);
  const [market, setMarket] = useState<Market | null>(listed?.market ?? null);
  const [liveSwaps, setLiveSwaps] = useState<LiveCoinSwaps | null>(null);
  const [now] = useState(() => Math.floor(Date.now() / 1000));
  const pageBehind = page === "reading" ? false : "problem" in page ? true : page.behind !== 0;
  const pageSyncedTo = page !== "reading" && !("problem" in page) ? page.syncedTo : null;

  // Hydrate immediately when the fast index lands before slower RPC calls finish.
  useEffect(() => {
    if (page === "reading" || "problem" in page) return;
    const c = page.coin;
    setRecord((prev) =>
      prev === "reading" ? { factory: c.factory, creator: c.creator, creatorRecipient: c.creator } : prev,
    );
    setFacts((prev) => prev ?? (c.name && c.symbol ? { name: c.name, symbol: c.symbol } : null));
    setValue((prev) => prev ?? seededValueOf(c));
  }, [page]);

  useEffect(() => {
    if (!factoryAddr || !pageBehind) {
      setLiveSwaps(null);
      return;
    }
    let active = true;
    recentCoinSwaps(factoryAddr, token, { afterBlock: pageSyncedTo }).then(
      (s) => active && setLiveSwaps(s),
      () => active && setLiveSwaps(null),
    );
    return () => {
      active = false;
    };
  }, [factoryAddr, token, pageBehind, pageSyncedTo, fresh]);
  useEffect(() => {
    tokenInfo(token).then(
      (i) => setHolders(i?.holders ?? null),
      () => setHolders(null),
    );
  }, [token]);

  useEffect(() => {
    let live = true;
    const seeded = Boolean(initialRecord || listed);
    if (!seeded && fresh === 0) setRecord("reading");
    const recordTask = initialRecord && fresh === 0 ? Promise.resolve(initialRecord) : launchOf(token);
    recordTask.then(
      async (r) => {
        if (!live) return;
        if (r === null) {
          setRecord(null);
          return;
        }
        setRecord(r);
        const [f, val, pf, mkt] = await Promise.all([
          chainToken(token).then((t) => ({ name: t.name, symbol: t.symbol }), () => null),
          poolValue(r.factory, token).catch(() => null),
          pendingFees(r.factory, token).catch(() => null),
          marketsOf([token]).then((all) => deepest(all.filter((m) => m.base?.toLowerCase() === token.toLowerCase())), () => null),
        ]);
        if (!live) return;
        if (f) setFacts(f);
        if (val) setValue(val);
        setFees(pf);
        setMarket(mkt);
      },
      (e: unknown) => live && setRecord((prev) => (prev === "reading" ? { problem: messageOf(e) } : prev)),
    );
    return () => {
      live = false;
    };
  }, [token, fresh, initialRecord, listed]);

  const back = (
    <div className="coin__topbar-back">
      <button type="button" className="chip" onClick={onBack}>
        ← All coins
      </button>
    </div>
  );
  if (record === "reading") {
    return (
      <div className="stack">
        {back}
        <p className="dim">Reading {short(token)} from the launchpad…</p>
      </div>
    );
  }
  if (record === null) {
    return (
      <div className="stack">
        {back}
        <p className="tx__warn">{token} was not launched on this app&apos;s launchpad. Token Verdict (Safety) can check any token.</p>
      </div>
    );
  }
  if ("problem" in record) {
    return (
      <div className="stack">
        {back}
        <p className="tx__warn">The launchpad could not be read: {record.problem}</p>
      </div>
    );
  }

  const symbol = facts?.symbol ?? short(token);
  const onVerdict = () => {
    setVerdict("running");
    tokenVerdict(token, Date.now()).then(setVerdict, (e: unknown) => setVerdict({ problem: messageOf(e) }));
  };
  const onCollect = async () => {
    if ((await collecting.run(signingProvider(), ready!.account, [{ label: `Collect the fees of ${symbol}`, build: () => collectTx(record.factory, token) }])) !== null) {
      setFresh((n) => n + 1);
    }
  };
  const nothingWaiting = fees === null || (fees.inQuote === 0n && fees.inToken === 0n);

  const launchedAt = typeof page === "object" && !("problem" in page) ? page.coin.launchedAt : listed?.at ? Math.floor(listed.at.getTime() / 1000) : null;
  const createdLabel = launchedAt === null ? "—" : new Date(launchedAt * 1000).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
  const feeTag = fee === "reading" ? "…" : "problem" in fee ? "—" : feePercent(fee.fee);

  return (
    <div className="stack coin-page">
      <div className="coin__topbar">
        {back}
        <div className="coin__topbar-actions">
          <ContractAddress address={token} />
          {facts && value ? (
            <button
              type="button"
              className="chip chip--mode"
              aria-pressed={shareOpen}
              onClick={() => setShareOpen((v) => !v)}
            >
              {shareOpen ? "Close share" : "Share"}
            </button>
          ) : null}
          {!ready ? (
            <div className="coin__topbar-wallet">
              <Gel
                className="gel--quiet"
                disabled={busy}
                onClick={() => (openWindow ? openWindow("wallet") : void connectInjected())}
              >
                Connect wallet
              </Gel>
            </div>
          ) : null}
        </div>
      </div>
      {shareOpen && facts && value ? (
        <div className="coin__share-drawer">
          <CoinShare c={{ token, name: facts.name, symbol: facts.symbol, pair: value.quoteSymbol, cap: valueText(value).replace(/^market cap ≈ /, "") }} />
        </div>
      ) : null}
      <NewLaunches onOpen={(t) => openWindow?.(tokenWindowId(t))} />

      <header className="coin__header">
        <div className="coin__header-left">
          <p className="coin__head">
            <strong className="coin__hero-name">{facts ? `${facts.name} (${facts.symbol})` : short(token)}</strong>
            <span className="coin__hero-meta">
              {" · "}
              {`vs ${value === null ? "?" : value.quoteSymbol} · ${valueText(value)} · by `}
              {openWindow ? (
                <button
                  type="button"
                  className="chip coin__creator-btn"
                  aria-label={`Profile of ${record.creator}`}
                  onClick={() => openWindow("profile", { a: record.creator })}
                >
                  {short(record.creator)}
                </button>
              ) : (
                short(record.creator)
              )}
            </span>
          </p>
          <TokenGuarantees factory={record.factory} fee={fee} launchedAt={launchedAt} now={now} />
        </div>
      </header>

      <TokenStats page={page} value={value} holders={holders} market={market} live={liveSwaps} />

      <div className="coin__layout">
        <div className="coin__main stack">
          <div className="coin__section">
            <TokenChart page={page} token={token} symbol={symbol} value={value} quoteUsd={value?.quoteUsd ?? null} live={liveSwaps} />
          </div>
          <dl className="coin__info-strip" aria-label="Token summary">
            <div>
              <dt>Creator</dt>
              <dd className="mono">
                <a href={explorer.address(record.creator)} target="_blank" rel="noreferrer">
                  {short(record.creator)}
                </a>
              </dd>
            </div>
            <div>
              <dt>Created</dt>
              <dd>{createdLabel}</dd>
            </div>
            <div>
              <dt>Trading fee</dt>
              <dd className="mono">{feeTag}</dd>
            </div>
            <div>
              <dt>Launchpad</dt>
              <dd>{versionOf(record.factory)}</dd>
            </div>
          </dl>
          <div className="coin__section">
            <TokenTabs
              token={token}
              page={page}
              now={now}
              symbol={symbol}
              quoteUsd={value?.quoteUsd ?? null}
              live={liveSwaps}
              feesTab={
                <div className="stack">
                  {isV4(record.factory) ? <CoinRoutes token={token} symbol={symbol} record={record} /> : null}
                  <CoinRewards token={token} symbol={symbol} record={record} />
                  <FeeLedger page={page} fee={fee} referrer={referrer} />
                  <TokenInfo page={page} creator={record.creator} launchedAt={launchedAt} quoteUsd={value?.quoteUsd ?? null} fee={fee} referrer={referrer} />
                  <CreatorLaunches creator={record.creator} current={token} />
                </div>
              }
              poolTab={
                <dl className="token__info" aria-label="Pool details">
                  <dt>DEX / Pool</dt>
                  <dd>Uniswap v4 ({symbol} / {value?.quoteSymbol ?? "ETH"}) — liquidity locked permanently</dd>
                  <dt>Factory</dt>
                  <dd>
                    <a href={explorer.address(record.factory)} target="_blank" rel="noreferrer" className="mono">
                      {short(record.factory)}
                    </a>{" "}
                    ({versionOf(record.factory)})
                  </dd>
                  <dt>Liquidity (USD)</dt>
                  <dd>{market?.liquidityUsd != null ? usd(market.liquidityUsd) : valueText(value)}</dd>
                  <dt>24h Volume</dt>
                  <dd>{market?.volume24h != null ? usd(market.volume24h) : "not read"}</dd>
                  <dt>Links</dt>
                  <dd className="row">
                    <a className="chip" href={explorer.token(token)} target="_blank" rel="noreferrer">Basescan ↗</a>
                    <a className="chip" href={`https://dexscreener.com/base/${token}`} target="_blank" rel="noreferrer">DexScreener ↗</a>
                  </dd>
                </dl>
              }
              disclosuresTab={
                <div className="stack">
                  <Disclosures factory={record.factory} fee={fee} referrer={referrer} />
                  <details className="trade__more">
                    <summary>Everything about {symbol}, with sources</summary>
                    <ReportView report={coinReport(token, facts, record, value, fees, listed)} />
                  </details>
                </div>
              }
            />
          </div>
          <PairExposure page={page !== "reading" && !("problem" in page) ? page : null} value={value} now={now} livePoints={liveSwaps?.points ?? null} />
          <CoinMoves token={token} />
        </div>

        <div className="coin__side stack">
          <fieldset className="group coin__panel">
            <legend className="mk__trade-title">Trade {symbol}</legend>
            <div className="coins__seg" role="group" aria-label="Side">
              {(["buy", "sell"] as const).map((s) => (
                <button key={s} type="button" className="coins__seg-btn" aria-pressed={side === s} onClick={() => setSide(s)}>
                  {s === "buy" ? `Buy ${symbol}` : `Sell ${symbol}`}
                </button>
              ))}
            </div>
            {/* ONE route (2026-10-29, the owner: "no overlapping features"): the coin's own pool. Relay does not
                route a v3 hook pool at all (MEASURED: "no routes found" on the first referred launch), and this
                pool is the one place a coin launched here is sure to trade. Swap and Trade keep Relay for the rest. */}
            <PoolTrade key={`${token}:${side}`} token={token} symbol={symbol} side={side} />
          </fieldset>

          {ready ? (
            <TokenPosition
              token={token}
              symbol={symbol}
              account={ready.account}
              page={page}
              value={value}
              fresh={fresh}
              onSell={() => setSide("sell")}
            />
          ) : null}

          {ready && ready.account.toLowerCase() === record.creatorRecipient.toLowerCase() ? (
            <fieldset className="group coin__panel">
              <legend className="mk__trade-title">Your fees</legend>
              <Gel className="gel--quiet" onClick={() => void onCollect()} disabled={collecting.running || nothingWaiting}>
                {nothingWaiting ? "No fees waiting" : "Collect"}
              </Gel>
              <p className="dim">80% to you, 20% to this app — the launchpad&apos;s split, in both currencies of the pool.</p>
              <TxStepList states={collecting.states} label="Collect progress" />
            </fieldset>
          ) : null}

          <fieldset className="group coin__panel">
            <legend className="mk__trade-title">Token Verdict</legend>
            {verdict === null ? (
              <Gel className="gel--quiet" onClick={onVerdict}>
                Run a full verdict on {symbol}
              </Gel>
            ) : verdict === "running" ? (
              <p className="dim">Simulating a buy and a sell, reading the holders and the launcher…</p>
            ) : "problem" in verdict ? (
              <p className="tx__warn">The verdict could not run: {verdict.problem}</p>
            ) : (
              <ReportView report={verdict} />
            )}
          </fieldset>

          <TokenWarning />
        </div>
      </div>
    </div>
  );
}

export function CoinsPanel() {
  const [params, setParams] = useSearchParams();
  const openWindow = useOpenWindow();
  // When a standalone TokenWindow is active (?do=token&t=0x…), CoinsPanel stays on the discover list.
  const raw = params.get("do") === "token" ? null : params.get("t");
  // a link's token goes through the EIP-55 door; a malformed or mistyped one opens the list instead
  const kind = raw ? checkAddress(raw).kind : "malformed";
  const linked = raw && kind !== "malformed" && kind !== "mismatch" ? toChecksumAddress(raw) : null;
  const [list, setList] = useState<{ readonly coins: readonly Listed[]; readonly total: number; readonly complete: boolean } | "reading" | { readonly problem: string }>("reading");
  const tabParam = params.get("tab");
  const tab: Tab = tabParam === "crypto" || tabParam === "stocks" ? tabParam : "all";
  const asset = params.get("pair") || null;
  const query = params.get("q") ?? "";
  const sortParam = params.get("sort");
  const sort: Sort = SORTS.some((s) => s.id === sortParam) ? (sortParam as Sort) : "trending";
  const view: "list" | "grid" = params.get("view") === "grid" ? "grid" : "list";
  const [now] = useState(() => Date.now());

  const setFilter = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  };

  // Load the discover list from the fast launchpad index first, union-merged with Blockscout refresh in parallel.
  useEffect(() => {
    if (linked) return;
    let alive = true;
    let activeRun = 0;
    let indexedCoins: Listed[] = [];
    let indexedComplete = false;
    let logLaunches: Launch[] = [];
    let logComplete = false;
    // "pending" until the index answers; a Blockscout failure is shown only once the index has failed too
    let indexState: "pending" | "ok" | "failed" = "pending";
    let logProblem: string | null = null;
    const known = new Map<string, Listed>();
    const usdOf = sharedQuoteUsd();

    const enrich = async (initial: Listed[], total: number, complete: boolean, runId: number) => {
      let coins: Listed[] = initial.map((c) => {
        const prev = known.get(c.token.toLowerCase());
        return prev ? { ...prev, ...c } : c;
      });
      setList({ coins, total, complete });

      // Start DexScreener live market lookup in parallel so 24h volume, trades and % move land immediately.
      const marketsDone = marketsOf(coins.map((c) => c.token))
        .then((markets) => {
          if (!alive || runId !== activeRun) return;
          const marketOf = (token: string) => deepest(markets.filter((m) => m.base?.toLowerCase() === token.toLowerCase()));
          coins = coins.map((c) => {
            const next = { ...c, market: marketOf(c.token) };
            known.set(c.token.toLowerCase(), next);
            return next;
          });
          setList({ coins, total, complete });
        })
        .catch(() => {
          // Leave unread markets as `undefined` when DexScreener fails.
        });

      for (let i = 0; i < coins.length; i += AT_ONCE) {
        const chunk = await Promise.all(
          coins.slice(i, i + AT_ONCE).map(async (c) => {
            const resolveValue = (): Promise<PoolValue | null> => {
              if (c.value === undefined) return poolValue(c.factory, c.token, usdOf).catch(() => null);
              if (c.value === null || c.value.quoteUsd !== null) return Promise.resolve(c.value);
              return usdOf(c.value.quote).then((quoteUsd) => ({ ...c.value!, quoteUsd }), () => c.value!);
            };
            const [facts, value, fee] = await Promise.all([
              c.facts !== undefined ? Promise.resolve(c.facts) : chainToken(c.token).then((t) => ({ name: t.name, symbol: t.symbol }), () => null),
              resolveValue(),
              "fee" in c ? Promise.resolve(c.fee) : v3FeeOf(c, c.token),
            ]);
            return { token: c.token, facts, value, fee };
          }),
        );
        if (!alive || runId !== activeRun) return;
        const next = coins.slice();
        for (let j = 0; j < chunk.length; j++) {
          const updated: Listed = { ...next[i + j]!, ...chunk[j]! };
          next[i + j] = updated;
          known.set(updated.token.toLowerCase(), updated);
        }
        coins = next;
        setList({ coins, total, complete });
      }
      await marketsDone;
    };

    const refreshMerged = () => {
      const merged = mergeDiscoverLaunches(indexedCoins, logLaunches);
      const complete = indexedComplete || logComplete || (indexedCoins.length > 0 && logLaunches.length > 0);
      void enrich(merged.slice(0, SHOWN_COINS), merged.length, complete, ++activeRun);
    };

    const fromIndex = (idx: LaunchpadIndex) => {
      if (!alive || idx.coins.length === 0) return;
      indexedCoins = idx.coins.map(fromIndexedCoin);
      indexedComplete = idx.behind === 0;
      refreshMerged();
    };
    // the index shows at once; a coin launched since it was stored joins when Blockscout answers
    launchpadCoinsThen(fromIndex)
      .then((idx) => {
        indexState = "ok";
        fromIndex(idx);
        if (alive && idx.coins.length === 0 && logProblem !== null) setList({ problem: logProblem });
      })
      .catch(() => {
        // Index server absent or unavailable; launchesBy below handles full discovery.
        indexState = "failed";
        if (alive && logProblem !== null) setList({ problem: logProblem });
      });

    launchesBy(null).then(
      ({ launches, complete }) => {
        if (!alive) return;
        logLaunches = launches;
        logComplete = complete;
        if (launches.length === 0 && indexedCoins.length > 0) return;
        refreshMerged();
      },
      (e: unknown) => {
        if (!alive) return;
        logProblem = messageOf(e);
        if (indexedCoins.length === 0 && indexState !== "pending") setList({ problem: logProblem });
      },
    );

    return () => {
      alive = false;
    };
  }, [linked]);

  const open = (token: string | null, symbol?: string) => {
    if (token && openWindow) {
      openWindow(tokenWindowId(token, symbol));
      return;
    }
    const next = new URLSearchParams(params);
    if (token) next.set("t", token);
    else next.delete("t");
    setParams(next, { replace: true });
  };

  if (linked) {
    const listed = typeof list === "object" && "coins" in list ? list.coins.find((c) => c.token.toLowerCase() === linked.toLowerCase()) : null;
    return <CoinPage key={linked} token={linked} listed={listed} onBack={() => open(null)} />;
  }

  const ready = typeof list === "object" && "coins" in list ? list : null;
  const stats = ready ? statsOf(ready.coins, ready.total, ready.complete) : null;
  const shown = ready ? sortCoins(searchCoins(filterCoins(ready.coins, tab, asset), query), sort) : [];
  const quadraToken = CONTRACTS.token;

  return (
    <div className="stack coins-discover">
      <header className="coins__mast">
        <div className="coins__mast-copy">
          <h3 className="coins__mast-title">coins / discover</h3>
          <p className="coins__mast-sub">Explore coins launched on {BRAND.name}. Stock-paired coins are not the stocks themselves.</p>
        </div>
        {openWindow ? (
          <div className="row">
            <Gel className="gel--quiet" onClick={() => openWindow("stocks")}>
              Stocks
            </Gel>
            <Gel onClick={() => openWindow("launch")}>
              Launch a token
            </Gel>
          </div>
        ) : null}
      </header>

      <dl className="coins__kpi-bar" aria-label="Launchpad numbers">
        {(
          [
            ["Coins launched", stats?.launched],
            ["Volume 24h", stats?.volume],
            ["Trades 24h", stats?.trades],
            ["Highest market cap", stats?.top],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="coins__kpi-cell">
            <dt>{label}</dt>
            <dd>{value ?? "…"}</dd>
          </div>
        ))}
      </dl>

      <LiveFeed onOpen={open} />

      {ready && !ready.complete ? <p role="status" className="index-notice">index / partial history. Counts and recent activity may be incomplete; missing trades are not zero activity.</p> : null}

      <div className="mk__toolbar coins__toolbar">
        <div className="coins__seg" role="group" aria-label="Coins shown">
          {(["all", "crypto", "stocks"] as const).map((t) => (
            <button key={t} type="button" className="coins__seg-btn" aria-pressed={tab === t} onClick={() => setFilter({ tab: t === "all" ? null : t, pair: null })}>
              {t === "all" ? "All" : t === "crypto" ? "crypto-paired" : "stock-paired"}
            </button>
          ))}
        </div>
        <div className="coins__select-wrap">
          <PlatinumSelect
            className="coins__asset"
            ariaLabel="Paired with"
            value={asset ?? ""}
            onChange={(v) => setFilter({ pair: v || null })}
            groups={[
              { label: "All", options: [{ value: "", label: "Any pair" }] },
              ...(ready ? assetGroupsOf(filterCoins(ready.coins, tab, null)) : []),
            ]}
          />
        </div>
        <div className="coins__select-wrap">
          <PlatinumSelect
            ariaLabel="Sort coins"
            value={sort}
            onChange={(v) => setFilter({ sort: v === "trending" ? null : v })}
            options={SORTS.map((item) => ({ value: item.id, label: item.label }))}
          />
        </div>
        <input
          className="field mk__search"
          type="search"
          aria-label="Search coins"
          placeholder="Name, ticker, or 0x…"
          value={query}
          onChange={(e) => setFilter({ q: e.target.value || null })}
        />
        <div className="coins__seg" role="group" aria-label="View mode">
          {(
            [
              ["list", "List"],
              ["grid", "Grid"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className="coins__seg-btn"
              aria-pressed={view === id}
              onClick={() => setFilter({ view: id === "list" ? null : id })}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {list === "reading" ? (
        <p className="dim">Reading the launchpad&apos;s launches…</p>
      ) : "problem" in list ? (
        <p className="tx__warn">The launches could not be read: {list.problem}</p>
      ) : list.coins.length === 0 ? (
        <p className="dim">No coin has been launched here yet.</p>
      ) : shown.length === 0 ? (
        <p className="dim">No coin matches — try All.</p>
      ) : view === "grid" ? (
        <ul className="coins__grid" aria-label="Coins">
          {shown.map((c) => {
            const chg = c.market?.change.h24 ?? null;
            const isOfficial = Boolean(quadraToken && c.token.toLowerCase() === quadraToken.toLowerCase());
            return (
              <li key={`${c.token}:${c.tx}`} className={`coins__card${isOfficial ? " coins__card--official" : ""}`}>
                <div className="coins__card-top">
                  <button type="button" className="coins__name-btn" aria-label={`Open ${c.token}`} onClick={() => open(c.token, c.facts?.symbol)}>
                    {c.facts ? `${c.facts.name} (${c.facts.symbol})` : short(c.token)}
                  </button>
                  <span className="coins__card-pair">
                    {c.value === undefined ? "…" : c.value === null ? "?" : c.value.quoteSymbol}
                  </span>
                </div>
                <div className="coins__card-nums">
                  <div>
                    <span className="dim">Market cap</span>
                    <strong className="mono">{c.value === undefined ? "reading…" : valueText(c.value).replace(/^market cap ≈ /, "")}</strong>
                  </div>
                  {chg === null ? null : (
                    <span className={`mono ${chg >= 0 ? "up" : "down"}`}>
                      {chg >= 0 ? `+${chg.toFixed(2)}%` : `${chg.toFixed(2)}%`}
                    </span>
                  )}
                </div>
                <div className="coins__card-meta dim">
                  {c.market ? (
                    <span className="mono">vol {usd(c.market.volume24h ?? 0)} · {trades(c)} {trades(c) === 1 ? "trade" : "trades"}</span>
                  ) : (
                    <span>{ago(c.at, now)} · by {short(c.creator)}</span>
                  )}
                </div>
                <div className="coins__card-foot">
                  <div className="coins__sub-actions">
                    <CopyCa address={c.token} />
                    <VerdictBadge token={c.token} />
                  </div>
                  <span className="mono dim">{ago(c.at, now)}</span>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="mk__table-wrap coins__table-wrap">
          <div className="coins__thead" aria-hidden="true">
            <span>Coin</span>
            <span className="num">Market cap</span>
            <span className="num">Age</span>
            <span className="num">Vol 24h</span>
            <span className="num">Trades</span>
            <span className="num">24h %</span>
            <span className="num">Trade</span>
          </div>
          <ul className="coins__results" aria-label="Coins">
            {shown.map((c) => {
              const chg = c.market?.change.h24 ?? null;
              const tradeCount = trades(c);
              const isOfficial = Boolean(quadraToken && c.token.toLowerCase() === quadraToken.toLowerCase());
              const mcapUsd = c.value && c.value.quoteUsd !== null ? usd(c.value.supplyInQuote * c.value.quoteUsd) : null;
              const mcapQuote = c.value
                ? c.value.supplyInQuote >= 10_000
                  ? `${compact(c.value.supplyInQuote)} ${c.value.quoteSymbol}`
                  : quoteAmountText(c.value.supplyInQuote, c.value.quoteSymbol)
                : null;
              const v3FeeBadge = isHooked(c.factory) && c.fee ? feePercent(c.fee.fee) : null;
              return (
                <li key={`${c.token}:${c.tx}`} className={`coins__item${isOfficial ? " coins__item--official" : ""}`}>
                  <div className="coins__cell-main">
                    <div className="coins__name-row">
                      <button type="button" className="coins__name-btn" aria-label={`Open ${c.token}`} onClick={() => open(c.token, c.facts?.symbol)}>
                        {c.facts ? `${c.facts.name} (${c.facts.symbol})` : short(c.token)}
                      </button>
                      <span className="coins__pair-pill">
                        {c.value === undefined ? "…" : c.value === null ? "?" : c.value.quoteSymbol}
                      </span>
                      {v3FeeBadge ? <span className="coins__fee-pill" title="Trading fee with anti-sniper opening">{v3FeeBadge}</span> : null}
                      {routePills(c).map((p) => (
                        <span key={p} className="coins__fee-pill" title="Share of every fee, fixed at launch">
                          {p}
                        </span>
                      ))}
                    </div>
                    <div className="coins__sub-actions">
                      <CopyCa address={c.token} />
                      <VerdictBadge token={c.token} />
                    </div>
                  </div>
                  <div className="coins__cell-num">
                    <span className="mono coins__mcap-main">
                      {c.value === undefined ? "reading…" : c.value === null ? "—" : mcapUsd ?? mcapQuote}
                    </span>
                    {mcapUsd && mcapQuote ? <span className="bk__now dim mono">{mcapQuote}</span> : null}
                    <span className="sr-only"> · </span>
                  </div>
                  <div className="coins__cell-num">
                    <span className="mono">{ago(c.at, now)}</span>
                    <span className="sr-only"> · </span>
                    <span className="bk__now dim">by {short(c.creator)}</span>
                  </div>
                  <div className="coins__cell-num">
                    {c.market ? (
                      <span className="mono">{usd(c.market.volume24h ?? 0)}</span>
                    ) : (
                      <span className="dim mono">—</span>
                    )}
                  </div>
                  <div className="coins__cell-num">
                    {tradeCount !== null ? (
                      <span className="mono">{tradeCount.toLocaleString("en-US")}</span>
                    ) : (
                      <span className="dim mono">—</span>
                    )}
                  </div>
                  <div className="coins__cell-num">
                    {chg === null ? (
                      <span className="dim mono">—</span>
                    ) : (
                      <span className={`mono ${chg >= 0 ? "up" : "down"}`}>
                        {chg >= 0 ? `+${chg.toFixed(2)}%` : `${chg.toFixed(2)}%`}
                      </span>
                    )}
                  </div>
                  <div className="coins__cell-act">
                    <button
                      type="button"
                      className="coins__trade-btn"
                      onClick={() => open(c.token, c.facts?.symbol)}
                    >
                      Trade
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {ready && ready.coins.length > 0 ? (
        <p className="dim">
          The newest {ready.coins.length}
          {ready.complete ? "" : " from the launchpad's newest logs"}. Market caps are read from each coin&apos;s own pool; volume and trades
          from DexScreener, which lists a coin once it has traded. Trending = most trades in 24h.
        </p>
      ) : null}
    </div>
  );
}
