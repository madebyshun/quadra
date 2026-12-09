import { BRAND } from "@/brand";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  checkFactory, collectTx, launchedIn, launchFactory, launchPairs, launchTx, newSalt, predictToken, quoteOf,
  type LaunchFee, type Launched, type Metadata, type Pair,
} from "@/adapters/http/launchpad";
import type { SwapQuote } from "@/adapters/http/relay";
import { quoteBest, venueOf } from "@/lib/bestQuote";
import { BASE, CONTRACTS, USDC } from "@/config/chain";
import { feePercent } from "@/config/launchpad";
import { useInbox, useOpenWindow } from "@/features/openWindow";
import { TxStepList, useTxSteps, type Step } from "@/features/panels/TxSteps";
import { tokenWindowId } from "@/features/registry";
import { sameAddress, toChecksumAddress } from "@/lib/address";
import { formatAmount, parseAmount } from "@/lib/amount";
import { PRESETS } from "@/lib/basket";
import { buyData, buyWithPermitData, deadlineFrom, routerLeg, signPermit, totalOf, type RouterLeg } from "@/lib/basketRouter";
import {
  ETH_FALLBACK_PAIR, ETH_QUOTE_ADDRESS, formatPendingFeeText, parseChatCommand, BALANCE_ASSETS,
  resolveAmountFromBalance, resolveChatAsset, splitBasketAmounts, USDC_ASSET,
} from "@/lib/chatLaunchParser";
import { allowance, approveData, balanceOf, ETH, ETH_GAS_RESERVE, transferData, type Asset } from "@/lib/erc20";
import { readPrice } from "@/lib/chatPrice";
import { messageOf } from "@/lib/errors";
import { RESTRICTED_TEXT, useStocksClosed } from "@/lib/region";
import type { TxRequest } from "@/lib/transact";
import { explorer, short, tokenAmount, usd } from "@/skills/format";
import { launchesBy, launchOf, pendingFees } from "@/skills/launchpad";
import { resolveTarget } from "@/skills/target";
import { verdictSkill } from "@/skills/verdict";
import { useWalletSession } from "@/ui/WalletProvider";

/** The ticker without its "$", from the one brand file. */
const TK = BRAND.ticker.slice(1);
import "@/pages/ChatLaunch.css";

const QUICK_PROMPTS: readonly string[] = [
  "launch NVIDIA Cat $NVCAT with NVDAc 1%",
  "swap 0.01 ETH to " + TK + "",
  "buy $10 NVDAc",
  "buy $20 NVDAc + TSLAc + AAPLc",
  "balance",
  "check " + TK + "",
  "help",
];

type BotAction =
  | { readonly kind: "launch"; readonly factory: string; readonly salt: `0x${string}`; readonly pair: Pair; readonly fee: LaunchFee; readonly firstBuy: bigint; readonly meta: Metadata; readonly referrer: string }
  | { readonly kind: "swap"; readonly sell: Asset; readonly buy: Asset; readonly amountIn: bigint; readonly quote: SwapQuote }
  | { readonly kind: "send"; readonly asset: Asset; readonly amount: bigint; readonly toLabel: string; readonly tx: TxRequest }
  | { readonly kind: "collect"; readonly token: string; readonly factory: string }
  | { readonly kind: "basket"; readonly router: string; readonly label: string; readonly totalUsdc: bigint; readonly legs: readonly RouterLeg[]; readonly symbols: readonly string[] };

type ChatMessage = {
  readonly id: number;
  readonly role: "bot" | "user";
  readonly time: string;
  readonly text: string;
  readonly tone?: "default" | "err" | "ok";
  readonly chips?: readonly string[];
  readonly kvs?: readonly { readonly k: string; readonly v: string }[];
  readonly action?: BotAction;
  readonly needsWallet?: boolean;
  readonly checkAddr?: string;
  readonly launched?: Launched;
  readonly txBlock?: { readonly block: bigint; readonly account: string };
  readonly executed?: boolean;
};

const ACTION_LABEL: Record<BotAction["kind"], string> = {
  launch: "Launch in 1 tx",
  swap: "Confirm swap",
  send: "Confirm send",
  collect: "Collect fees",
  basket: "Buy basket (1 tx)",
};

const nowLabel = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const makeWelcome = (): ChatMessage => ({
  id: 1,
  role: "bot",
  time: nowLabel(),
  text: "ready on Base 8453. tell me what to launch, swap, buy a stock basket, send, or check — one line is enough.",
  chips: QUICK_PROMPTS,
});

async function assertFunds(account: string, asset: Asset, needed: bigint): Promise<void> {
  const [bal, ethBal] = await Promise.all([
    balanceOf(asset, account),
    asset.kind === "native" ? Promise.resolve(0n) : balanceOf(ETH, account),
  ]);
  if (asset.kind === "native") {
    if (needed + ETH_GAS_RESERVE > bal) throw new Error(`Not enough ETH: wallet holds ${formatAmount(bal, 18)} ETH on ${BASE.name}.`);
    return;
  }
  if (needed > bal) throw new Error(`Not enough ${asset.symbol}: need ${tokenAmount(needed, asset.decimals, 6)}, wallet holds ${tokenAmount(bal, asset.decimals, 6)}.`);
  if (ETH_GAS_RESERVE > ethBal) throw new Error(`Not enough ETH for gas: wallet holds ${formatAmount(ethBal, 18)} ETH.`);
}

export function ChatPanel() {
  const { wallet, signingProvider } = useWalletSession();
  const ready = wallet?.kind === "ready" ? wallet : null;
  const openWindow = useOpenWindow();
  const stocksClosed = useStocksClosed();
  const pinned = launchFactory();
  const factoryAt = "waiting" in pinned ? null : pinned.address;
  const version = "waiting" in pinned ? null : pinned.version;

  const [pairs, setPairs] = useState<readonly Pair[]>([ETH_FALLBACK_PAIR]);
  const [pairsLoading, setPairsLoading] = useState(true);
  const [messages, setMessages] = useState<readonly ChatMessage[]>(() => [makeWelcome()]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [activeActionId, setActiveActionId] = useState<number | null>(null);

  const nextId = useRef(2);
  const feedRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pairsPromiseRef = useRef<Promise<readonly Pair[]> | null>(null);
  const steps = useTxSteps();
  // `?do=chat&cmd=…` (the signing card's "sign in the app instead"): the line is typed for the user, never run
  useInbox("cmd", (line) => setInput(line.slice(0, 280)));

  useEffect(() => {
    if (!factoryAt) return setPairsLoading(false);
    let live = true;
    const p = launchPairs(factoryAt).then(
      (res) => (res.pairs.length > 0 ? res.pairs : [ETH_FALLBACK_PAIR]),
      () => [ETH_FALLBACK_PAIR] as readonly Pair[],
    );
    pairsPromiseRef.current = p;
    p.then((list) => {
      if (live) {
        setPairs(list);
        setPairsLoading(false);
      }
    });
    return () => { live = false; };
  }, [factoryAt]);

  useEffect(() => {
    if (feedRef.current) feedRef.current.scrollTop = feedRef.current.scrollHeight;
  }, [messages, steps.states.length]);

  const pushMsg = (msg: Omit<ChatMessage, "id" | "time">) => {
    setMessages((prev) => [...prev, { ...msg, id: nextId.current++, time: nowLabel() }]);
  };

  const handleCommand = async (rawText: string) => {
    const text = rawText.trim();
    if (!text) return;
    pushMsg({ role: "user", text });
    setInput("");
    steps.reset();
    setActiveActionId(null);

    const lower = text.toLowerCase();
    if (lower === "clear" || lower === "/clear") return setMessages([makeWelcome()]);
    if (/^\/?(help|hi|hello)$/.test(lower)) {
      return pushMsg({
        role: "bot",
        text: "commands i run on Base 8453 (EN / VI):\n- launch <Name> $<TICKER> with <ETH|NVDAc|TSLAc> [1%|3%] [firstBuy]\n- swap <amt|all> <from> to <to>  |  buy $10 NVDAc  |  buy " + TK + " with 0.01 ETH  |  sell my NVDAc\n- buy $<usdc> NVDAc + TSLAc + AAPLc  (1-tx basket, 0% basket fee; presets: mag7, mag7-btc, ai)\n- send <amt|all> <ETH|USDC|token> to <0x... or name.base.eth>\n- price <" + TK + "|NVDAc|ETH|0x...>  |  check <" + TK + "|0x...>\n- balance [token]  |  fees (my launches)  |  collect <0xTokenAddress>",
        chips: QUICK_PROMPTS.slice(0, 6),
      });
    }

    let activePairs = pairs;
    if (pairsLoading && pairsPromiseRef.current) {
      setBusy(true);
      activePairs = await pairsPromiseRef.current;
      setBusy(false);
    }

    const parsed = parseChatCommand(text, activePairs);
    if (parsed.problem) return pushMsg({ role: "bot", text: parsed.problem, tone: "err" });

    // Read-only commands (no wallet required)
    if (parsed.kind === "price" || parsed.kind === "check") {
      setBusy(true);
      try {
        const asset = await resolveChatAsset(parsed.token, activePairs);
        if (parsed.kind === "price") {
          const read = await readPrice(asset);
          if (read.kind === "none") throw new Error(read.why);
          if (read.kind === "reference") {
            pushMsg({
              role: "bot",
              text: `no pool on Base trades ${read.symbol}. Chainlink's reference value, not a trade price:`,
              kvs: [
                { k: `${read.ticker} a share`, v: usd(read.perShare) },
                { k: "Shares per token", v: String(read.multiplier) },
                { k: "About a token", v: usd(read.perShare * read.multiplier) },
                { k: "Published", v: new Date(read.updatedAt * 1000).toUTCString() },
              ],
              checkAddr: read.address,
            });
          } else {
            const spot = read.spot;
            const priceStr = spot.price < 0.01 ? `$${spot.price.toFixed(7).replace(/0+$/, "")}` : usd(spot.price);
            pushMsg({
              role: "bot",
              text: `live Base market for ${read.symbol} (via DexScreener):`,
              kvs: [
                { k: "Price", v: priceStr },
                { k: "24h change", v: spot.change !== null ? `${spot.change >= 0 ? "+" : ""}${spot.change.toFixed(2)}%` : "—" },
                { k: "Liquidity", v: spot.depth !== null ? usd(spot.depth) : "—" },
                { k: "24h volume", v: spot.volume24h != null ? usd(spot.volume24h) : "—" },
              ],
              chips: [`buy $10 ${read.symbol}`, `check ${read.symbol}`],
            });
          }
        } else {
          if (asset.kind === "native") throw new Error("Token Verdict inspects ERC-20 contracts, not native ETH.");
          const report = await verdictSkill.run([asset.address]);
          const notes = report.notes?.length ? `\n${report.notes.slice(0, 2).join(" ")}` : "";
          pushMsg({
            role: "bot",
            text: `Token Verdict for ${asset.symbol} (${short(asset.address)}) on Base 8453:${notes}`,
            kvs: report.rows.slice(0, 8).map((r) => ({ k: r.label, v: r.value })),
            checkAddr: asset.address,
          });
        }
      } catch (err) {
        pushMsg({ role: "bot", text: messageOf(err), tone: "err" });
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!ready) {
      return pushMsg({ role: "bot", text: "connect a wallet first so i can read balances, quote trades, or prepare a tx on Base 8453.", needsWallet: true });
    }

    setBusy(true);
    try {
      if (parsed.kind === "balance") {
        const assets: Asset[] = [...BALANCE_ASSETS];
        if (parsed.token) {
          const extra = await resolveChatAsset(parsed.token, activePairs);
          if (!assets.some((a) => a.symbol.toLowerCase() === extra.symbol.toLowerCase())) assets.push(extra);
        }
        const kvs = await Promise.all(assets.map(async (a) => ({ k: a.symbol, v: tokenAmount(await balanceOf(a, ready.account), a.decimals, 6) })));
        pushMsg({ role: "bot", text: `live balances for ${short(ready.account)} on ${BASE.name}:`, kvs });
        return;
      }

      if (parsed.kind === "fees") {
        const { launches } = await launchesBy(ready.account);
        if (launches.length === 0) return pushMsg({ role: "bot", text: `no ${BRAND.name} launches found for ${short(ready.account)}.`, chips: [QUICK_PROMPTS[0]!] });
        const top = launches.slice(0, 6);
        const rows = await Promise.all(top.map(async (l) => ({
          k: short(l.token),
          v: formatPendingFeeText(await pendingFees(l.factory, l.token).catch(() => null), activePairs).combined,
          token: l.token,
        })));
        pushMsg({
          role: "bot",
          text: `your recent ${BRAND.name} launches (${launches.length} total) and waiting LP fees (80% to creator):`,
          kvs: rows.map(({ k, v }) => ({ k, v })),
          chips: rows.slice(0, 3).map((r) => `collect ${r.token}`),
        });
        return;
      }

      if (parsed.kind === "swap") {
        const [sell, buy] = await Promise.all([resolveChatAsset(parsed.sellToken, activePairs), resolveChatAsset(parsed.buyToken, activePairs)]);
        if ((sell.kind === "native" && buy.kind === "native") || (sell.kind === "erc20" && buy.kind === "erc20" && sameAddress(sell.address, buy.address))) {
          throw new Error("Pick two different tokens to swap.");
        }
        const amountIn = resolveAmountFromBalance(parsed.amountText, sell, await balanceOf(sell, ready.account));
        if (amountIn <= 0n) throw new Error(`Your wallet holds 0 ${sell.symbol} to trade on ${BASE.name}.`);
        await assertFunds(ready.account, sell, amountIn);
        const quote = await quoteBest({ user: ready.account, sell, buy, amount: amountIn, slippageBps: parsed.slippageBps });
        pushMsg({
          role: "bot",
          text: `${venueOf(quote) === "Aero" ? "Aero pool quote, better than Relay here," : "Relay quote"} ready on Base 8453. review and click Confirm swap to sign.`,
          kvs: [
            { k: "You pay", v: `${tokenAmount(amountIn, sell.decimals, 6)} ${sell.symbol}` },
            { k: "Est. receive", v: `${tokenAmount(quote.out, buy.decimals, 6)} ${buy.symbol}` },
            { k: "Min receive", v: `${tokenAmount(quote.min, buy.decimals, 6)} ${buy.symbol}` },
            { k: "Impact / Slip", v: `${quote.impact ?? "0"}% / ${(parsed.slippageBps / 100).toFixed(1)}%` },
          ],
          action: { kind: "swap", sell, buy, amountIn, quote },
        });
        return;
      }

      if (parsed.kind === "basket") {
        const router = CONTRACTS.basketRouter;
        if (!router) throw new Error("BasketRouter is not deployed in this build.");
        const totalUsdc = resolveAmountFromBalance(parsed.amountText, USDC_ASSET, await balanceOf(USDC_ASSET, ready.account));
        if (totalUsdc <= 0n) throw new Error("Your wallet holds 0 USDC to buy a basket on Base.");
        await assertFunds(ready.account, USDC_ASSET, totalUsdc);

        const preset = parsed.presetId ? PRESETS.find((p) => p.id === parsed.presetId) : null;
        const picks: readonly (readonly [string, number])[] = preset
          ? preset.picks
          : parsed.symbols.map((s, i) => [s, Math.floor(100 / parsed.symbols.length) + (i === 0 ? 100 % parsed.symbols.length : 0)] as const);
        const resolved = await Promise.all(picks.map(async ([sym, weight]) => ({ asset: await resolveChatAsset(sym, activePairs), weight })));
        const addrs = new Set(resolved.map((r) => (r.asset.kind === "native" ? "eth" : r.asset.address.toLowerCase())));
        if (addrs.size !== resolved.length) throw new Error("Remove duplicate tokens from the basket.");

        const parts = splitBasketAmounts(totalUsdc, resolved.map((r) => r.weight));
        const quoted = await Promise.all(
          resolved.map(async (r, i) => ({ ...r, amount: parts[i]!, ...(await routerLeg(router, ready.account, r.asset, parts[i]!, parsed.slippageBps)) })),
        );
        const label = preset ? preset.name : resolved.map((r) => r.asset.symbol).join(" + ");
        const total = totalOf(quoted.map((q) => q.leg));
        pushMsg({
          role: "bot",
          text: `BasketRouter quote ready (${label}, ${quoted.length} assets in 1 tx). Assets go straight to your wallet — no wrapper token.`,
          kvs: [
            ...quoted.map((q) => ({ k: `${q.asset.symbol} (${q.weight}%)`, v: `${tokenAmount(q.amount, USDC.decimals, 2)} USDC -> ${tokenAmount(q.quote.out, q.asset.decimals, 5)} ${q.asset.symbol}` })),
            { k: "Total / Fee", v: `${tokenAmount(total, USDC.decimals, 2)} USDC · 0% basket fee` },
          ],
          action: { kind: "basket", router, label, totalUsdc: total, legs: quoted.map((q) => q.leg), symbols: quoted.map((q) => q.asset.symbol) },
        });
        return;
      }

      if (parsed.kind === "send") {
        const [asset, target] = await Promise.all([resolveChatAsset(parsed.token, activePairs), resolveTarget(parsed.to, "Recipient")]);
        const amount = resolveAmountFromBalance(parsed.amountText, asset, await balanceOf(asset, ready.account));
        if (amount <= 0n) throw new Error(`Your wallet holds 0 ${asset.symbol} to send.`);
        await assertFunds(ready.account, asset, amount);
        const tx: TxRequest = asset.kind === "native" ? { to: target.address, value: amount } : { to: asset.address, data: transferData(target.address, amount) };
        const toLabel = target.via ? `${target.via} (${short(target.address)})` : short(target.address);
        pushMsg({
          role: "bot",
          text: `transfer prepared on ${BASE.name}. nothing moves until you sign.`,
          kvs: [{ k: "Amount", v: `${tokenAmount(amount, asset.decimals, 6)} ${asset.symbol}` }, { k: "To", v: toLabel }],
          action: { kind: "send", asset, amount, toLabel, tx },
        });
        return;
      }

      if (parsed.kind === "collect") {
        const token = toChecksumAddress(parsed.token);
        const info = await launchOf(token);
        if (!info) throw new Error(`${short(token)} was not launched on ${BRAND.name}'s launchpad.`);
        const feeDisplay = formatPendingFeeText(await pendingFees(info.factory, token).catch(() => null), activePairs);
        pushMsg({
          role: "bot",
          text: "ready to collect accrued LP fees (80% creator / 5% partner / 15% protocol).",
          kvs: [
            { k: "Token", v: short(token) },
            { k: "Factory", v: short(info.factory) },
            { k: "Quote fees waiting", v: feeDisplay.quoteText },
            { k: "Token fees waiting", v: feeDisplay.tokenText },
          ],
          action: { kind: "collect", token, factory: info.factory },
        });
        return;
      }

      // Launch flow
      if (!factoryAt || !version) throw new Error("LaunchFactoryV3 is not configured.");
      // the parser already refused a quote that is not enabled (its `problem`), so a launch here has its pair
      const chosen = parsed.pair!;
      if (stocksClosed && chosen.address !== ETH_QUOTE_ADDRESS) throw new Error(RESTRICTED_TEXT);
      const firstBuy = parsed.firstBuyText ? parseAmount(parsed.firstBuyText, chosen.decimals) : 0n;
      const [check, liveQuote] = await Promise.all([checkFactory(factoryAt, version), quoteOf(factoryAt, chosen.address)]);
      if (check.kind === "refused") throw new Error(check.why);
      if (!liveQuote.enabled) throw new Error(`${chosen.symbol} is no longer enabled on LaunchFactoryV3.`);
      const quoteAsset: Asset = chosen.address === ETH_QUOTE_ADDRESS ? ETH : { kind: "erc20", address: chosen.address, symbol: chosen.symbol, decimals: chosen.decimals };
      await assertFunds(ready.account, quoteAsset, firstBuy);
      const salt = newSalt();
      const predicted = await predictToken(factoryAt, ready.account, salt);
      const meta: Metadata = { name: parsed.name, symbol: parsed.symbol, description: parsed.description, image: "", website: parsed.website };
      const pair = { ...chosen, startTick: liveQuote.startTick };
      pushMsg({
        role: "bot",
        text: `LaunchFactoryV3 checked on-chain. 1B Base B20, locked Uniswap v4 pool, 15s anti-sniper (${check.opening ? `${feePercent(check.opening.startFee)} to ${feePercent(parsed.fee)}` : feePercent(parsed.fee)}).`,
        kvs: [
          { k: "Coin", v: `${meta.name} ($${meta.symbol})` },
          { k: "Pair", v: pair.symbol },
          { k: "Predicted B20", v: short(predicted) },
          { k: "First buy", v: firstBuy > 0n ? `${parsed.firstBuyText} ${pair.symbol}` : "0 (pure launch)" },
        ],
        action: { kind: "launch", factory: factoryAt, salt, pair, fee: parsed.fee, firstBuy, meta, referrer: parsed.referrer },
      });
    } catch (err) {
      pushMsg({ role: "bot", text: messageOf(err), tone: "err" });
    } finally {
      setBusy(false);
    }
  };

  const executeAction = async (msgId: number, action: BotAction) => {
    if (!ready || steps.running) return;
    setActiveActionId(msgId);
    const markDone = () => setMessages((prev) => prev.map((m) => (m.id === msgId ? { ...m, executed: true } : m)));

    let txSteps: Step[] = [];
    if (action.kind === "launch") {
      if (action.pair.address !== ETH_QUOTE_ADDRESS && action.firstBuy > 0n) {
        txSteps.push({ label: `Approve ${tokenAmount(action.firstBuy, action.pair.decimals, 8)} ${action.pair.symbol}`, build: () => ({ to: action.pair.address, data: approveData(action.factory, action.firstBuy) }) });
      }
      txSteps.push({ label: `Launch ${action.meta.symbol} paired with ${action.pair.symbol}`, build: () => launchTx(action.factory, action.meta, action.salt, action.pair, action.firstBuy, version === 3 ? action.fee : undefined, action.referrer) });
    } else if (action.kind === "swap") {
      txSteps = action.quote.steps.map((s) => ({ label: s.label, build: () => s.tx }));
    } else if (action.kind === "send") {
      txSteps = [{ label: `Send ${tokenAmount(action.amount, action.asset.decimals, 6)} ${action.asset.symbol} to ${action.toLabel}`, build: () => action.tx }];
    } else if (action.kind === "collect") {
      txSteps = [{ label: `Collect fees for ${short(action.token)}`, build: () => collectTx(action.factory, action.token) }];
    } else if (action.kind === "basket") {
      const deadline = deadlineFrom(Date.now());
      const curAllow = await allowance(USDC.address, ready.account, action.router);
      const data = curAllow >= action.totalUsdc
        ? buyData(action.legs, deadline)
        : buyWithPermitData(action.legs, deadline, await signPermit(signingProvider(), ready.account, action.router, action.totalUsdc, deadline));
      txSteps = [{ label: `Buy ${action.label} (${tokenAmount(action.totalUsdc, USDC.decimals, 2)} USDC) in 1 tx`, build: () => ({ to: action.router, data }) }];
    }

    const receipts = await steps.run(signingProvider(), ready.account, txSteps);
    if (receipts === null) return;
    markDone();
    const last = receipts.at(-1)!;
    if (action.kind === "launch") {
      const launched = launchedIn(last, action.factory);
      if (launched) pushMsg({ role: "bot", tone: "ok", text: `launched ${action.meta.name} ($${action.meta.symbol}) at ${short(launched.token)} paired with ${action.pair.symbol}.`, launched });
    } else {
      const summary =
        action.kind === "swap" ? `swapped ${tokenAmount(action.amountIn, action.sell.decimals, 6)} ${action.sell.symbol} for ${action.buy.symbol}.`
        : action.kind === "send" ? `sent ${tokenAmount(action.amount, action.asset.decimals, 6)} ${action.asset.symbol} to ${action.toLabel}.`
        : action.kind === "basket" ? `bought basket ${action.label} (${action.symbols.join(", ")}) for ${tokenAmount(action.totalUsdc, USDC.decimals, 2)} USDC in 1 tx.`
        : `collected accrued fees for ${short(action.token)}.`;
      pushMsg({ role: "bot", tone: "ok", text: summary, txBlock: { block: last.block, account: ready.account } });
    }
  };

  const stockCount = Math.max(0, pairs.length - 1);

  return (
    <div className="qchat">
      <div className="qchat__head">
        <div className="qchat__id">
          <span className="qchat__dot" aria-hidden="true" />
          <span className="qchat__botname">quadra.bot</span>
          <span className="qchat__sub">{pairsLoading ? "syncing Base 8453…" : stockCount > 0 ? `${stockCount} stocks + ETH` : "Base 8453 · ETH + Relay"}</span>
        </div>
        <div className="qchat__head-right">
          <button type="button" className={`qchat__pill${ready ? "" : " qchat__pill--cobalt"}`} onClick={() => openWindow?.("wallet")}>
            {ready ? short(ready.account) : "Connect wallet"}
          </button>
          <button type="button" className="qchat__pill" onClick={() => { setMessages([makeWelcome()]); steps.reset(); setActiveActionId(null); }}>
            Clear
          </button>
        </div>
      </div>

      <div className="qchat__feed" ref={feedRef} aria-live="polite">
        {messages.map((m) => (
          <div key={m.id} className={`qchat__row qchat__row--${m.role}`}>
            {m.role === "bot" && <div className="qchat__avatar" aria-hidden="true">Q</div>}
            <div className="qchat__bubble-wrap">
              <div className="qchat__meta">{m.role === "bot" ? "quadra.bot" : "you"} · {m.time}</div>
              <div className={`qchat__bubble qchat__bubble--${m.role}${m.tone === "err" ? " qchat__bubble--err" : m.tone === "ok" ? " qchat__bubble--ok" : ""}`}>
                <div style={{ whiteSpace: "pre-line" }}>{m.text}</div>
                {m.chips && (
                  <div className="qchat__chips">
                    {m.chips.map((chip) => (
                      <button key={chip} type="button" className="qchat__chip" disabled={busy} onClick={() => { setInput(chip); inputRef.current?.focus(); }}>
                        {chip}
                      </button>
                    ))}
                  </div>
                )}
                {m.kvs && (
                  <div className="qchat__card">
                    <div className="qchat__kv-grid">
                      {m.kvs.map((kv) => (
                        <div key={kv.k} className="qchat__kv">
                          <span className="qchat__k">{kv.k}</span>
                          <span className="qchat__v">{kv.v}</span>
                        </div>
                      ))}
                    </div>
                    {m.action && (
                      <div className="qchat__actions">
                        <button type="button" className="qchat__btn" disabled={steps.running || m.executed} onClick={() => void executeAction(m.id, m.action!)}>
                          {m.executed ? "Confirmed" : activeActionId === m.id && steps.running ? "Signing…" : ACTION_LABEL[m.action.kind]}
                        </button>
                      </div>
                    )}
                    {activeActionId === m.id && steps.states.length > 0 && <TxStepList states={steps.states} label="Transaction steps" />}
                  </div>
                )}
                {m.needsWallet && (
                  <div className="qchat__actions" style={{ marginTop: 8 }}>
                    <button type="button" className="qchat__btn" onClick={() => openWindow?.("wallet")}>Open Wallet</button>
                  </div>
                )}
                {m.checkAddr && (
                  <div className="qchat__actions" style={{ marginTop: 8 }}>
                    <button type="button" className="qchat__btn qchat__btn--quiet" onClick={() => openWindow?.("safety", { a: m.checkAddr! })}>Open full Check</button>
                    <a className="qchat__link" href={explorer.token(m.checkAddr)} target="_blank" rel="noreferrer" style={{ alignSelf: "center" }}>Basescan</a>
                  </div>
                )}
                {m.launched && (
                  <div className="qchat__actions" style={{ marginTop: 8 }}>
                    <button type="button" className="qchat__btn" onClick={() => openWindow?.(tokenWindowId(m.launched!.token))}>Open token window</button>
                    <a className="qchat__link" href={explorer.address(m.launched.token)} target="_blank" rel="noreferrer" style={{ alignSelf: "center" }}>Basescan</a>
                  </div>
                )}
                {m.txBlock && (
                  <div className="qchat__actions" style={{ marginTop: 6 }}>
                    <a className="qchat__link" href={explorer.address(m.txBlock.account)} target="_blank" rel="noreferrer">Block #{m.txBlock.block.toString()} · Basescan</a>
                  </div>
                )}
              </div>
            </div>
          </div>
        ))}
        {busy && (
          <div className="qchat__row qchat__row--bot">
            <div className="qchat__avatar qchat__avatar--busy" aria-hidden="true">Q</div>
            <div className="qchat__bubble-wrap">
              <div className="qchat__meta">quadra.bot · syncing</div>
              <div className="qchat__thinking">
                <span className="qchat__matrix" aria-hidden="true"><span /><span /><span /></span>
                <span>reading Base 8453<span className="qchat__cursor" aria-hidden="true" /></span>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="qchat__composer">
        <form className="qchat__form" onSubmit={(e: FormEvent) => { e.preventDefault(); void handleCommand(input); }}>
          <div className="qchat__input-wrap">
            <span className="qchat__prompt" aria-hidden="true">&gt;</span>
            <input ref={inputRef} className="qchat__input" type="text" value={input} onChange={(e) => setInput(e.target.value)} placeholder="message quadra.bot… (swap, launch, buy $20 NVDAc + TSLAc, balance)" aria-label="Message quadra.bot" spellCheck={false} disabled={busy} />
          </div>
          <button type="submit" className="qchat__send" disabled={busy || input.trim() === ""}>Send</button>
        </form>
        <div className="qchat__foot">
          <span>verified on Sourcify, unaudited · Coinbase stocks outside U.S.</span>
          <span>
            <button type="button" className="qchat__link" onClick={() => openWindow?.("launch")}>full form</button> · <a href="/llms.txt">/llms.txt</a>
          </span>
        </div>
      </div>
    </div>
  );
}
