import { BRAND } from "@/brand";
import {
  checkFactory, collectTx, launchFactory, launchPairs, launchTx, newSalt, predictToken, quoteOf,
  type Metadata, type Pair,
} from "@/adapters/http/launchpad";
import { quoteBest, venueOf } from "@/lib/bestQuote";
import { BASE, CONTRACTS, USDC } from "@/config/chain";
import { feePercent } from "@/config/launchpad";
import { sameAddress, toChecksumAddress } from "@/lib/address";
import { parseAmount } from "@/lib/amount";
import { PRESETS } from "@/lib/basket";
import { buyData, deadlineFrom, routerLeg, totalOf } from "@/lib/basketRouter";
import {
  ETH_FALLBACK_PAIR, ETH_QUOTE_ADDRESS, formatPendingFeeText, parseChatCommand, BALANCE_ASSETS,
  resolveAmountFromBalance, resolveChatAsset, splitBasketAmounts, USDC_ASSET,
} from "@/lib/chatLaunchParser";
import { allowance, approveData, balanceOf, transferData, type Asset } from "@/lib/erc20";
import { messageOf } from "@/lib/errors";
import { short, tokenAmount, usd } from "@/skills/format";
import { launchesBy, launchOf, pendingFees } from "@/skills/launchpad";
import { resolveTarget } from "@/skills/target";
import { verdictSkill } from "@/skills/verdict";
import { parseIndex } from "@/adapters/http/indexer";
import { withBuilderCode } from "@/lib/transact";
import { readPrice, SITE } from "@/lib/chatPrice";
import { INDEXER_PATH } from "@/server/indexerPath";

/** The ticker without its "$", from the one brand file. */
const TK = BRAND.ticker.slice(1);

export type UnsignedTx = {
  readonly chainId: 8453;
  readonly to: string;
  readonly data?: string | undefined;
  readonly value: string;
  readonly description: string;
};

export type BotRequest = {
  readonly command: string;
  readonly account?: string | undefined;
  readonly referrer?: string | undefined;
};

export type BotResult = {
  readonly ok: boolean;
  readonly kind: "help" | "price" | "check" | "balance" | "fees" | "launch" | "swap" | "basket" | "send" | "collect" | "error";
  readonly chainId: 8453;
  readonly summary: string;
  readonly data?: Record<string, unknown>;
  readonly transactions?: readonly UnsignedTx[];
  readonly error?: string;
  readonly compliance: string;
};

const COMPLIANCE =
  "Non-custodial: quadra.bot never holds keys. Contracts verified on Sourcify, unaudited. Coinbase stock tokens are for eligible persons outside the U.S.";

export const BOT_SCHEMA = {
  name: "quadra.bot",
  version: "1.0.0",
  chain: { id: BASE.id, name: BASE.name },
  custody: "non-custodial (returns unsigned EVM calldata; agent signs with its own wallet)",
  endpoint: "/api/bot",
  method: "POST",
  launchForYou: {
    read: "TO LAUNCH A COIN, USE THIS FIRST. Do not ask the user for a wallet to sign with.",
    endpoint: `${SITE}/api/launch`,
    method: "POST",
    body: { command: "launch Blue Cat $BCAT with ETH 1%", feeWallet: "optional 0x wallet for the 80% creator fee; leave out for the treasury" },
    note: `Nothing to sign and no gas for the user: ${BRAND.name}'s launch wallet launches the coin and hands the creator fee to feeWallet. Ask the user only for the name, ticker, pair, fee (1% or 3%) and where the creator fee goes. No first buy. 3 a day per fee wallet.`,
  },
  requestSchema: {
    type: "object",
    required: ["command"],
    properties: {
      command: { type: "string", description: "One-line command in English or Vietnamese." },
      account: { type: "string", description: "0x Base wallet address (required for balance, fees, launch, swap, basket, and %-based send)." },
      referrer: { type: "string", description: "Optional approved partner 0x address for the 5% LaunchFactoryV3 partner fee split." },
    },
  },
  commands: [
    { example: "price " + TK + "", requiresAccount: false, description: "Live Base price, 24h change, liquidity, and volume via DexScreener." },
    { example: "check " + TK + "", requiresAccount: false, description: "Live Token Verdict on Base 8453 (simulation, tax, holders, contract checks)." },
    { example: "balance NVDAc", requiresAccount: true, description: "Live Base balances for ETH, USDC, " + TK + ", plus optional token." },
    { example: "my coins", requiresAccount: true, description: "Your " + BRAND.name + " launches and waiting LP fees (80% creator share)." },
    { example: "collect 0xTokenAddress", requiresAccount: false, description: "Unsigned tx to collect accrued LP fees for a " + BRAND.name + " launch." },
    { example: "launch NVIDIA Cat $NVCAT with NVDAc 1%", requiresAccount: true, description: "Unsigned tx for the user's OWN wallet to sign, only when they ask to launch from it. Otherwise use launchForYou (POST /api/launch): no wallet, no signature." },
    { example: "swap 0.01 ETH to " + TK + "", requiresAccount: true, description: "Unsigned swap tx (plus ERC-20 approve tx if needed): USDC and a stock straight through Aero's pool when it pays more than Relay, else Relay." },
    { example: "buy $20 NVDAc + TSLAc + AAPLc", requiresAccount: true, description: "Unsigned 1-tx BasketRouter buy (0% basket fee; presets: mag7, mag7-btc, ai)." },
    { example: "send 0.01 ETH to jesse.base.eth", requiresAccount: false, description: "Unsigned ETH or ERC-20 transfer tx (supports Basenames & ENS)." },
  ],
  docs: {
    chatUi: `${SITE}/?do=chat`,
    llmsTxt: `${SITE}/llms.txt`,
    skillsApi: `${SITE}/api/skills`,
  },
  compliance: COMPLIANCE,
} as const;

let cachedPairs: { readonly at: number; readonly list: readonly Pair[] } | null = null;
const PAIRS_TTL_MS = 60_000;

async function loadPairs(): Promise<readonly Pair[]> {
  if (cachedPairs && Date.now() - cachedPairs.at < PAIRS_TTL_MS) return cachedPairs.list;
  const pinned = launchFactory();
  if ("waiting" in pinned) return [ETH_FALLBACK_PAIR];
  try {
    const res = await launchPairs(pinned.address);
    const list = res.pairs.length > 0 ? res.pairs : [ETH_FALLBACK_PAIR];
    cachedPairs = { at: Date.now(), list };
    return list;
  } catch {
    return cachedPairs?.list ?? [ETH_FALLBACK_PAIR];
  }
}

function requireAccount(raw?: string): string {
  const clean = raw?.trim() ?? "";
  if (!/^0x[a-fA-F0-9]{40}$/.test(clean)) {
    throw new Error("Pass a valid 0x Base wallet address in `account` for this command.");
  }
  return toChecksumAddress(clean);
}

/**
 * A wallet's launches. Blockscout's log index first; when it refuses (MEASURED 2026-12-02: it answers
 * Vercel's functions with 403), the launchpad's own index, filtered to the creator. Only when both
 * fail is it an error — never an empty list built from a failed read.
 */
async function launchesOf(account: string): Promise<readonly { readonly token: string; readonly factory: string }[]> {
  try {
    return (await launchesBy(account)).launches;
  } catch (err) {
    const indexed = await fetch(`${SITE}${INDEXER_PATH}/coins`, { headers: { "x-quadra": "1" } })
      .then(async (res) => (res.ok ? parseIndex(await res.json()) : null))
      .catch(() => null);
    if (indexed === null) throw err;
    return indexed.coins.filter((c) => sameAddress(c.creator, account));
  }
}

const toHexWei = (v?: bigint): string => `0x${(v ?? 0n).toString(16)}`;

/**
 * Execute any `quadra.bot` 1-line command and return structured data or unsigned Base 8453 tx calldata.
 * Every transaction that carries calldata ends in the app's ERC-8021 builder code, as the app's own
 * signing path does (`lib/transact.ts`). A plain ETH send is left without calldata: an agent does not
 * simulate first, and a recipient contract with `receive()` but no `fallback()` would revert on it.
 */
export async function executeBotCommand(req: BotRequest): Promise<BotResult> {
  const result = await runBotCommand(req);
  if (!result.transactions) return result;
  return { ...result, transactions: result.transactions.map((t) => (t.data ? { ...t, data: withBuilderCode(t.data as `0x${string}`) } : t)) };
}

async function runBotCommand(req: BotRequest): Promise<BotResult> {
  const text = (req.command ?? "").trim();
  if (!text) {
    return { ok: false, kind: "error", chainId: 8453, summary: "Empty command.", error: "Pass a non-empty `command` string.", compliance: COMPLIANCE };
  }
  if (/^\/?(help|hi|hello)$/i.test(text)) {
    return {
      ok: true,
      kind: "help",
      chainId: 8453,
      summary: "quadra.bot ready on Base 8453. Send one-line commands to launch, swap, buy stock baskets, send, check Token Verdict, or collect LP fees.",
      data: { commands: BOT_SCHEMA.commands },
      compliance: COMPLIANCE,
    };
  }

  try {
    const pairs = await loadPairs();
    const parsed = parseChatCommand(text, pairs);
    if (parsed.problem) {
      return { ok: false, kind: "error", chainId: 8453, summary: parsed.problem, error: parsed.problem, compliance: COMPLIANCE };
    }

    if (parsed.kind === "price") {
      const asset = await resolveChatAsset(parsed.token, pairs);
      const read = await readPrice(asset);
      if (read.kind === "none") throw new Error(read.why);
      if (read.kind === "reference") {
        const perToken = read.perShare * read.multiplier;
        return {
          ok: true,
          kind: "price",
          chainId: 8453,
          summary: `${read.symbol}: no pool on Base trades it. Chainlink's reference for ${read.ticker} is ${usd(read.perShare)} a share (${new Date(read.updatedAt * 1000).toISOString()}); one token is ${read.multiplier} shares, about ${usd(perToken)}. A reference, not a trade price.`,
          data: { symbol: read.symbol, address: read.address, source: "chainlink-reference", referencePerShareUsd: read.perShare, sharesPerToken: read.multiplier, referencePerTokenUsd: perToken, updatedAt: read.updatedAt },
          compliance: COMPLIANCE,
        };
      }
      const spot = read.spot;
      const priceText = spot.price < 0.01 ? `$${spot.price.toFixed(7).replace(/0+$/, "")}` : usd(spot.price);
      return {
        ok: true,
        kind: "price",
        chainId: 8453,
        summary: `${read.symbol} on Base: ${priceText} (${spot.change !== null ? `${spot.change >= 0 ? "+" : ""}${spot.change.toFixed(2)}% 24h` : "no 24h change"}).`,
        data: { symbol: read.symbol, address: read.address, source: "dexscreener", priceUsd: spot.price, change24hPct: spot.change, liquidityUsd: spot.depth, volume24hUsd: spot.volume24h },
        compliance: COMPLIANCE,
      };
    }

    if (parsed.kind === "check") {
      const asset = await resolveChatAsset(parsed.token, pairs);
      if (asset.kind === "native") throw new Error("Token Verdict inspects ERC-20 contracts, not native ETH.");
      const report = await verdictSkill.run([asset.address]);
      return {
        ok: true,
        kind: "check",
        chainId: 8453,
        summary: `Token Verdict for ${asset.symbol} (${short(asset.address)}) on Base 8453.`,
        data: { symbol: asset.symbol, address: asset.address, rows: report.rows, notes: report.notes ?? [] },
        compliance: COMPLIANCE,
      };
    }

    if (parsed.kind === "balance") {
      const account = requireAccount(req.account);
      const assets: Asset[] = [...BALANCE_ASSETS];
      if (parsed.token) {
        const extra = await resolveChatAsset(parsed.token, pairs);
        if (!assets.some((a) => a.symbol.toLowerCase() === extra.symbol.toLowerCase())) assets.push(extra);
      }
      const balances = await Promise.all(
        assets.map(async (a) => {
          const raw = await balanceOf(a, account);
          return { symbol: a.symbol, address: a.kind === "native" ? ETH_QUOTE_ADDRESS : a.address, decimals: a.decimals, raw: raw.toString(), formatted: tokenAmount(raw, a.decimals, 6) };
        }),
      );
      return {
        ok: true,
        kind: "balance",
        chainId: 8453,
        summary: `Live Base balances for ${short(account)}: ${balances.map((b) => `${b.formatted} ${b.symbol}`).join(", ")}.`,
        data: { account, balances },
        compliance: COMPLIANCE,
      };
    }

    if (parsed.kind === "fees") {
      const account = requireAccount(req.account);
      const launches = await launchesOf(account);
      const rows = await Promise.all(
        launches.slice(0, 10).map(async (l) => {
          const fee = await pendingFees(l.factory, l.token).catch(() => null);
          const formatted = formatPendingFeeText(fee, pairs);
          return { token: l.token, factory: l.factory, quoteWaiting: formatted.quoteText, tokenWaiting: formatted.tokenText, combined: formatted.combined };
        }),
      );
      return {
        ok: true,
        kind: "fees",
        chainId: 8453,
        summary: launches.length === 0 ? `No ${BRAND.name} launches found for ${short(account)}.` : `Found ${launches.length} ${BRAND.name} launches for ${short(account)} (80% creator LP fee share).`,
        data: { account, totalLaunches: launches.length, launches: rows },
        compliance: COMPLIANCE,
      };
    }

    if (parsed.kind === "collect") {
      const token = toChecksumAddress(parsed.token);
      const info = await launchOf(token);
      if (!info) throw new Error(`${short(token)} was not launched on ${BRAND.name}'s launchpad.`);
      const feeDisplay = formatPendingFeeText(await pendingFees(info.factory, token).catch(() => null), pairs);
      const tx = collectTx(info.factory, token);
      return {
        ok: true,
        kind: "collect",
        chainId: 8453,
        summary: `Unsigned collect tx ready for ${short(token)} (${feeDisplay.combined} waiting).`,
        data: { token, factory: info.factory, quoteWaiting: feeDisplay.quoteText, tokenWaiting: feeDisplay.tokenText },
        transactions: [{ chainId: 8453, to: tx.to, data: tx.data, value: toHexWei(tx.value), description: `Collect LP fees for ${short(token)}` }],
        compliance: COMPLIANCE,
      };
    }

    if (parsed.kind === "send") {
      const [asset, target] = await Promise.all([resolveChatAsset(parsed.token, pairs), resolveTarget(parsed.to, "Recipient")]);
      const needsBal = /^(all|max|half|\d+(?:\.\d+)?%)$/i.test(parsed.amountText);
      const amount = needsBal
        ? resolveAmountFromBalance(parsed.amountText, asset, await balanceOf(asset, requireAccount(req.account)))
        : parseAmount(parsed.amountText, asset.decimals);
      if (amount <= 0n) throw new Error(`Amount must be greater than 0 ${asset.symbol}.`);
      const tx: UnsignedTx = asset.kind === "native"
        ? { chainId: 8453, to: target.address, value: toHexWei(amount), description: `Send ${tokenAmount(amount, asset.decimals, 6)} ETH to ${target.address}` }
        : { chainId: 8453, to: asset.address, data: transferData(target.address, amount), value: "0x0", description: `Send ${tokenAmount(amount, asset.decimals, 6)} ${asset.symbol} to ${target.address}` };
      return {
        ok: true,
        kind: "send",
        chainId: 8453,
        summary: `Unsigned transfer of ${tokenAmount(amount, asset.decimals, 6)} ${asset.symbol} to ${target.via ? `${target.via} (${short(target.address)})` : short(target.address)}.`,
        data: { asset: asset.symbol, amountRaw: amount.toString(), amountFormatted: tokenAmount(amount, asset.decimals, 6), to: target.address, resolvedVia: target.via ?? null },
        transactions: [tx],
        compliance: COMPLIANCE,
      };
    }

    if (parsed.kind === "swap") {
      const account = requireAccount(req.account);
      const [sell, buy] = await Promise.all([resolveChatAsset(parsed.sellToken, pairs), resolveChatAsset(parsed.buyToken, pairs)]);
      if ((sell.kind === "native" && buy.kind === "native") || (sell.kind === "erc20" && buy.kind === "erc20" && sameAddress(sell.address, buy.address))) {
        throw new Error("Pick two different tokens to swap.");
      }
      const needsBal = /^(all|max|half|\d+(?:\.\d+)?%)$/i.test(parsed.amountText);
      const amountIn = needsBal
        ? resolveAmountFromBalance(parsed.amountText, sell, await balanceOf(sell, account))
        : parseAmount(parsed.amountText, sell.decimals);
      if (amountIn <= 0n) throw new Error(`Amount must be greater than 0 ${sell.symbol}.`);
      const quote = await quoteBest({ user: account, sell, buy, amount: amountIn, slippageBps: parsed.slippageBps });
      const txs: UnsignedTx[] = quote.steps.map((s) => ({
        chainId: 8453,
        to: s.tx.to,
        data: s.tx.data,
        value: toHexWei(s.tx.value),
        description: s.label,
      }));
      return {
        ok: true,
        kind: "swap",
        chainId: 8453,
        summary: `Unsigned ${venueOf(quote) === "Aero" ? "Aero pool" : "Relay"} swap ready: ${tokenAmount(amountIn, sell.decimals, 6)} ${sell.symbol} to ~${tokenAmount(quote.out, buy.decimals, 6)} ${buy.symbol}.`,
        data: {
          account,
          sell: sell.symbol,
          buy: buy.symbol,
          amountInRaw: amountIn.toString(),
          estimatedOutRaw: quote.out.toString(),
          minOutRaw: quote.min.toString(),
          slippageBps: parsed.slippageBps,
          impactPct: quote.impact ?? "0",
        },
        transactions: txs,
        compliance: COMPLIANCE,
      };
    }

    if (parsed.kind === "basket") {
      const account = requireAccount(req.account);
      const router = CONTRACTS.basketRouter;
      if (!router) throw new Error("BasketRouter is not deployed in this build.");
      const needsBal = /^(all|max|half|\d+(?:\.\d+)?%)$/i.test(parsed.amountText);
      const totalUsdc = needsBal
        ? resolveAmountFromBalance(parsed.amountText, USDC_ASSET, await balanceOf(USDC_ASSET, account))
        : parseAmount(parsed.amountText, USDC_ASSET.decimals);
      if (totalUsdc <= 0n) throw new Error("USDC amount must be greater than 0.");
      const preset = parsed.presetId ? PRESETS.find((p) => p.id === parsed.presetId) : null;
      const picks: readonly (readonly [string, number])[] = preset
        ? preset.picks
        : parsed.symbols.map((s, i) => [s, Math.floor(100 / parsed.symbols.length) + (i === 0 ? 100 % parsed.symbols.length : 0)] as const);
      const resolved = await Promise.all(picks.map(async ([sym, weight]) => ({ asset: await resolveChatAsset(sym, pairs), weight })));
      const addrs = new Set(resolved.map((r) => (r.asset.kind === "native" ? "eth" : r.asset.address.toLowerCase())));
      if (addrs.size !== resolved.length) throw new Error("Remove duplicate tokens from the basket.");
      const parts = splitBasketAmounts(totalUsdc, resolved.map((r) => r.weight));
      const quoted = await Promise.all(
        resolved.map(async (r, i) => ({ ...r, amount: parts[i]!, ...(await routerLeg(router, account, r.asset, parts[i]!, parsed.slippageBps)) })),
      );
      const total = totalOf(quoted.map((q) => q.leg));
      const txs: UnsignedTx[] = [];
      const current = await allowance(USDC.address, account, router);
      if (current < total) {
        txs.push({ chainId: 8453, to: USDC.address, data: approveData(router, total), value: "0x0", description: `Approve ${tokenAmount(total, USDC.decimals, 2)} USDC for BasketRouter` });
      }
      txs.push({
        chainId: 8453,
        to: router,
        data: buyData(quoted.map((q) => q.leg), deadlineFrom(Date.now())),
        value: "0x0",
        description: `Buy ${quoted.length}-asset basket in 1 tx (0% basket fee)`,
      });
      return {
        ok: true,
        kind: "basket",
        chainId: 8453,
        summary: `Unsigned BasketRouter buy ready (${quoted.map((q) => q.asset.symbol).join(" + ")}, ${tokenAmount(total, USDC.decimals, 2)} USDC, 0% basket fee).`,
        data: {
          account,
          router,
          totalUsdcRaw: total.toString(),
          basketFeeBps: 0,
          legs: quoted.map((q) => ({ symbol: q.asset.symbol, weightPct: q.weight, usdcIn: tokenAmount(q.amount, USDC.decimals, 2), estimatedOut: tokenAmount(q.quote.out, q.asset.decimals, 6) })),
        },
        transactions: txs,
        compliance: COMPLIANCE,
      };
    }

    // Launch flow
    const account = requireAccount(req.account);
    const pinned = launchFactory();
    if ("waiting" in pinned) throw new Error(pinned.waiting);
    // the parser already refused a quote that is not enabled (its `problem`), so a launch here has its pair
    const chosen = parsed.pair!;
    const firstBuy = parsed.firstBuyText ? parseAmount(parsed.firstBuyText, chosen.decimals) : 0n;
    const [check, liveQuote] = await Promise.all([checkFactory(pinned.address, pinned.version), quoteOf(pinned.address, chosen.address)]);
    if (check.kind === "refused") throw new Error(check.why);
    if (!liveQuote.enabled) throw new Error(`${chosen.symbol} is no longer enabled on LaunchFactoryV3.`);
    const salt = newSalt();
    const predicted = await predictToken(pinned.address, account, salt);
    const meta: Metadata = { name: parsed.name, symbol: parsed.symbol, description: parsed.description, image: "", website: parsed.website };
    const pair: Pair = { ...chosen, startTick: liveQuote.startTick };
    const referrer = req.referrer && /^0x[a-fA-F0-9]{40}$/.test(req.referrer) ? toChecksumAddress(req.referrer) : parsed.referrer;
    const tx = launchTx(pinned.address, meta, salt, pair, firstBuy, pinned.version === 3 ? parsed.fee : undefined, referrer);
    const txs: UnsignedTx[] = [];
    if (pair.address !== ETH_QUOTE_ADDRESS && firstBuy > 0n) {
      const current = await allowance(pair.address, account, pinned.address);
      if (current < firstBuy) {
        txs.push({ chainId: 8453, to: pair.address, data: approveData(pinned.address, firstBuy), value: "0x0", description: `Approve ${pair.symbol} for first buy` });
      }
    }
    txs.push({ chainId: 8453, to: tx.to, data: tx.data, value: toHexWei(tx.value), description: `Launch ${meta.name} ($${meta.symbol}) paired with ${pair.symbol}` });
    return {
      ok: true,
      kind: "launch",
      chainId: 8453,
      summary: `Unsigned LaunchFactoryV3 tx ready for ${meta.name} ($${meta.symbol}) paired with ${pair.symbol}. Predicted B20: ${predicted}.`,
      data: {
        account,
        factory: pinned.address,
        predictedToken: predicted,
        salt,
        name: meta.name,
        symbol: meta.symbol,
        pair: pair.symbol,
        pairAddress: pair.address,
        fee: feePercent(parsed.fee),
        firstBuyRaw: firstBuy.toString(),
        referrer,
      },
      transactions: txs,
      compliance: COMPLIANCE,
    };
  } catch (err) {
    const msg = messageOf(err);
    return { ok: false, kind: "error", chainId: 8453, summary: msg, error: msg, compliance: COMPLIANCE };
  }
}
