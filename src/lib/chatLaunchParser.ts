import { BRAND } from "@/brand";
import { LAUNCH_FEES, metadataProblem, type LaunchFee, type Metadata, type Pair } from "@/adapters/http/launchpad";
import { CONTRACTS, USDC } from "@/config/chain";
import { LAUNCHPAD_EXPECTS } from "@/config/launchpad";
import { CBBTC, TRADE_CRYPTO } from "@/config/markets";
import { MAX_LEGS, PRESETS } from "@/lib/basket";
import { toChecksumAddress } from "@/lib/address";
import { parseAmount } from "@/lib/amount";
import { ETH, ETH_GAS_RESERVE, readToken, type Asset } from "@/lib/erc20";
import { tokenAmount } from "@/skills/format";
import { parseIndex } from "@/adapters/http/indexer";
import { baseStocks } from "@/adapters/http/markets";
import { INDEXER_PATH } from "@/server/indexerPath";

/** The ticker without its "$", from the one brand file. */
const TK = BRAND.ticker.slice(1);

export const ETH_QUOTE_ADDRESS = "0x0000000000000000000000000000000000000000";
export const ETH_FALLBACK_PAIR: Pair = {
  address: ETH_QUOTE_ADDRESS,
  symbol: "ETH",
  name: "Ether",
  decimals: 18,
  startTick: LAUNCHPAD_EXPECTS.startTick,
};
export const USDC_ASSET: Asset = { kind: "erc20", address: USDC.address, symbol: "USDC", decimals: USDC.decimals };
export const BRAND_ASSET: Asset | null = CONTRACTS.token
  ? { kind: "erc20", address: CONTRACTS.token, symbol: TK, decimals: 18 }
  : null;
/** What `balance` always lists: ETH, USDC and, once it is set, the brand token. */
export const BALANCE_ASSETS: readonly Asset[] = [ETH, USDC_ASSET, ...(BRAND_ASSET ? [BRAND_ASSET] : [])];

export type ParsedChatLaunch = {
  readonly kind: "launch";
  readonly raw: string;
  readonly name: string;
  readonly symbol: string;
  readonly quoteQuery: string;
  readonly pair: Pair | null;
  readonly fee: LaunchFee;
  readonly firstBuyText: string;
  readonly referrer: string;
  readonly website: string;
  readonly description: string;
  readonly problem: string | null;
};
export type ParsedChatSwap = {
  readonly kind: "swap";
  readonly raw: string;
  readonly verb: "swap" | "buy" | "sell";
  readonly amountText: string;
  readonly sellToken: string;
  readonly buyToken: string;
  readonly slippageBps: number;
  readonly problem: string | null;
};
export type ParsedChatSend = {
  readonly kind: "send";
  readonly raw: string;
  readonly amountText: string;
  readonly token: string;
  readonly to: string;
  readonly problem: string | null;
};
export type ParsedChatBasket = {
  readonly kind: "basket";
  readonly raw: string;
  readonly amountText: string;
  readonly presetId: string | null;
  readonly symbols: readonly string[];
  readonly slippageBps: number;
  readonly problem: string | null;
};
export type ParsedChatBalance = { readonly kind: "balance"; readonly raw: string; readonly token: string | null; readonly problem: null };
export type ParsedChatCollect = { readonly kind: "collect"; readonly raw: string; readonly token: string; readonly problem: string | null };
export type ParsedChatCheck = { readonly kind: "check"; readonly raw: string; readonly token: string; readonly problem: string | null };
export type ParsedChatPrice = { readonly kind: "price"; readonly raw: string; readonly token: string; readonly problem: string | null };
export type ParsedChatFees = { readonly kind: "fees"; readonly raw: string; readonly problem: null };

export type ParsedChatCommand =
  | ParsedChatLaunch
  | ParsedChatSwap
  | ParsedChatSend
  | ParsedChatBalance
  | ParsedChatCollect
  | ParsedChatCheck
  | ParsedChatBasket
  | ParsedChatPrice
  | ParsedChatFees;

const AMT = "(all|max|half|\\d+(?:\\.\\d+)?%?)";
const TOK = "(\\$?[A-Za-z0-9_.-]+|0x[a-fA-F0-9]{40})";
const cleanTok = (s: string) => s.trim().replace(/^\$/, "");

/** Pure: compute exact spendable amount from balance (`all`, `max`, `half`, `N%`, or decimal). */
export function resolveAmountFromBalance(amountText: string, asset: Asset, balance: bigint): bigint {
  const clean = amountText.trim().toLowerCase();
  const spendable = asset.kind === "native" ? (balance > ETH_GAS_RESERVE ? balance - ETH_GAS_RESERVE : 0n) : balance;
  if (clean === "all" || clean === "max" || clean === "100%") return spendable;
  if (clean === "half") return spendable / 2n;
  if (clean.endsWith("%")) {
    const pct = Number(clean.slice(0, -1));
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) throw new Error(`Invalid percentage "${amountText}".`);
    return (spendable * BigInt(Math.round(pct * 100))) / 10_000n;
  }
  return parseAmount(clean, asset.decimals);
}

/**
 * Pure: split `total` across positive integer `weights` (summing to 100) with zero dust loss.
 * Invariant: `sum(result) === total` and `result.every(x => x > 0n)` whenever `total >= BigInt(weights.length)`.
 */
export function splitBasketAmounts(total: bigint, weights: readonly number[]): readonly bigint[] {
  if (weights.length === 0 || weights.reduce((a, b) => a + b, 0) !== 100 || weights.some((w) => !Number.isInteger(w) || w <= 0)) {
    throw new Error("Basket weights must be positive integers summing to 100.");
  }
  if (total < BigInt(weights.length)) {
    throw new Error(`Amount too small to split across ${weights.length} legs.`);
  }
  const parts = weights.map((w) => (total * BigInt(w)) / 100n);
  let rem = total - parts.reduce((a, b) => a + b, 0n);
  // Guarantee every leg gets at least 1 base unit if flooring zeroed a small leg
  for (let i = 0; i < parts.length && rem > 0n; i++) {
    if (parts[i] === 0n) {
      parts[i] = 1n;
      rem -= 1n;
    }
  }
  let maxIdx = 0;
  for (let i = 1; i < weights.length; i++) if (weights[i]! > weights[maxIdx]!) maxIdx = i;
  parts[maxIdx] = parts[maxIdx]! + rem;
  return parts;
}

/** Pure: format pending LP fees with exact quote symbol, always showing 0 when empty. */
export function formatPendingFeeText(
  fees: { readonly quote: string; readonly inQuote: bigint; readonly inToken: bigint } | null,
  pairs: readonly Pair[],
): { readonly quoteText: string; readonly tokenText: string; readonly combined: string } {
  const qPair = fees
    ? fees.quote === ETH_QUOTE_ADDRESS
      ? ETH_FALLBACK_PAIR
      : pairs.find((p) => p.address.toLowerCase() === fees.quote.toLowerCase())
    : null;
  const qSym = qPair?.symbol ?? "ETH";
  const qDec = qPair?.decimals ?? 18;
  const quoteText = fees ? `${tokenAmount(fees.inQuote, qDec, 6)} ${qSym}` : `0 ${qSym}`;
  const tokenText = fees ? `${tokenAmount(fees.inToken, 18, 2)} tokens` : "0 tokens";
  return { quoteText, tokenText, combined: `${quoteText} + ${tokenText}` };
}

/** Match a quote token symbol or address against live enabled pairs ("NVDA" -> "NVDAc"). */
export function matchPair(query: string, pairs: readonly Pair[]): Pair | null {
  const clean = query.trim();
  if (!clean) return pairs[0] ?? ETH_FALLBACK_PAIR;
  const lower = clean.toLowerCase();
  if (lower === "eth" || lower === "ether" || lower === ETH_QUOTE_ADDRESS) {
    return pairs.find((p) => p.address === ETH_QUOTE_ADDRESS) ?? ETH_FALLBACK_PAIR;
  }
  return (
    pairs.find((p) => p.symbol.toLowerCase() === lower || p.address.toLowerCase() === lower) ??
    pairs.find((p) => p.symbol.toLowerCase() === `${lower}c`) ??
    null
  );
}

/** Resolve any symbol or 0x address to a typed Base `Asset`. */
export async function resolveChatAsset(query: string, pairs: readonly Pair[]): Promise<Asset> {
  const clean = cleanTok(query);
  const lower = clean.toLowerCase();
  if (!clean) throw new Error("Enter a token symbol or address.");
  if (lower === "eth" || lower === "ether") return ETH;
  if (lower === "usdc") return USDC_ASSET;
  if (lower === "quadra" && BRAND_ASSET) return BRAND_ASSET;
  if (lower === "cbbtc" || lower === "btc") return { kind: "erc20", address: CBBTC.address, symbol: CBBTC.symbol, decimals: CBBTC.decimals };
  const pair = matchPair(clean, pairs);
  if (pair) return pair.address === ETH_QUOTE_ADDRESS ? ETH : { kind: "erc20", address: pair.address, symbol: pair.symbol, decimals: pair.decimals };
  const crypto = TRADE_CRYPTO.find((c) => c.symbol.toLowerCase() === lower || c.address.toLowerCase() === lower);
  if (crypto) return { kind: "erc20", address: crypto.address, symbol: crypto.symbol, decimals: crypto.decimals };
  if (/^0x[a-fA-F0-9]{40}$/.test(clean)) return readToken(toChecksumAddress(clean));
  const stock = await coinbaseStock(lower);
  if (stock) return stock;
  const launched = await launchedCoin(lower);
  if (launched) return launched;
  throw new Error(`Unknown token "${clean}". Use ETH, USDC, ${TK}, a stock ticker (NVDAc), or a 0x address.`);
}

/**
 * Any of Coinbase's tokenized stocks by ticker, with or without its trailing "c" — the whole list (435 on
 * 2026-12-02), not only the ones enabled as launch pairs. The address comes from Coinbase's own list, so a
 * ticker here names the issuer's token, never a look-alike. An unreachable list is simply not a match.
 */
async function coinbaseStock(lower: string): Promise<Asset | null> {
  const list = await baseStocks().catch(() => null);
  if (!list) return null;
  const stripped = lower.endsWith("c") ? lower.slice(0, -1) : lower;
  const all = [...list.values()];
  // the exact ticker first ("spc" is SPC, not SP with a "c"), then the symbol, then the ticker without its "c"
  const s = all.find((x) => x.ticker.toLowerCase() === lower) ?? all.find((x) => x.symbol.toLowerCase() === lower) ?? all.find((x) => x.ticker.toLowerCase() === stripped);
  return s ? { kind: "erc20", address: s.address, symbol: s.symbol, decimals: s.decimals } : null;
}

/**
 * A coin launched on this app's launchpad, by its ticker — read from the launchpad's own index. A ticker
 * is not an identity (hard rule 2): when two launches share one, the answer is to name both and ask for the
 * address, never to pick one.
 */
async function launchedCoin(lower: string): Promise<Asset | null> {
  const base = typeof document === "undefined" ? `https://${BRAND.domain}` : "";
  let index: ReturnType<typeof parseIndex> | null = null;
  try {
    const res = await fetch(`${base}${INDEXER_PATH}/coins`, { headers: { "x-quadra": "1" } });
    if (res.ok) index = parseIndex(await res.json());
  } catch {
    // an unreachable index is simply not a match
  }
  if (!index) return null;
  const hits = index.coins.filter((c) => c.symbol?.toLowerCase() === lower);
  if (hits.length > 1) {
    throw new Error(`${hits.length} coins launched here use the ticker ${hits[0]!.symbol}: ${hits.map((c) => c.token).join(", ")}. Use the address.`);
  }
  const c = hits[0];
  return c ? { kind: "erc20", address: c.token, symbol: c.symbol!, decimals: 18 } : null;
}

function extractSlippage(text: string, fallbackBps: number): { readonly text: string; readonly slippageBps: number } {
  const m = text.match(/(?:^|\s)(?:slippage|slip)\s+(\d+(?:\.\d+)?)%?(?=\s|$)/i);
  if (!m) return { text, slippageBps: fallbackBps };
  const pct = Number(m[1]);
  const slippageBps = Number.isFinite(pct) && pct > 0 && pct <= 20 ? Math.round(pct * 100) : fallbackBps;
  return { text: text.replace(m[0], " ").trim(), slippageBps };
}

function normalizeNaturalInput(raw: string): string {
  return raw
    .trim()
    .replace(/^\//, "")
    .replace(/^(?:hey\s+|hi\s+|ơi\s+)?(?:quadra(?:\.bot)?\s+)?(?:please\s+|can\s+you\s+|could\s+you\s+|giúp\s+(?:mình|tôi)\s+)?/i, "")
    .replace(/^(?:mua\s+rổ|mua\s+ro)(?=\s|$)/i, "buy basket")
    .replace(/^mua(?=\s|$)/i, "buy")
    .replace(/^(?:bán|ban)(?=\s|$)/i, "sell")
    .replace(/^(?:đổi|doi)(?=\s|$)/i, "swap")
    .replace(/^(?:gửi|gui|chuyển|chuyen)(?=\s|$)/i, "send")
    .replace(/^(?:số\s*dư|so\s*du|ví|vi)(?=\s|$)/i, "balance")
    .replace(/^(?:kiểm\s*tra|kiem\s*tra)(?=\s|$)/i, "check")
    .replace(/^(?:giá|gia)(?=\s|$)/i, "price")
    .replace(/^(?:phí|phi)(?=\s|$)/i, "fees")
    .replace(/^(buy|swap|sell|launch|create|deploy|check|price)\s+(?:me|giúp|cho\s+(?:mình|tôi))\s+/i, "$1 ")
    .replace(/(?:^|\s)(?:hết|het|tất\s*cả|tat\s*ca|toàn\s*bộ|toan\s*bo)(?=\s|$)/gi, " all")
    .replace(/(?:^|\s)(?:sang|ra|cho|đến|den|về|ve)(?=\s|$)/gi, " to")
    .replace(/(?:^|\s)(?:bằng|bang|với|voi)(?=\s|$)/gi, " with")
    .trim();
}

export function parseChatLaunchCommand(input: string, pairs: readonly Pair[]): ParsedChatLaunch {
  const raw = input.trim();
  let work = raw;
  const pull = (re: RegExp) => {
    const m = work.match(re);
    if (m) work = work.replace(m[0], " ");
    return m;
  };
  const website = pull(/https:\/\/[^\s]+/i)?.[0] ?? "";
  const refM = pull(/\b(?:ref|referrer)\s+(0x[a-fA-F0-9]{40})\b/i);
  let referrer = ETH_QUOTE_ADDRESS;
  if (refM) referrer = toChecksumAddress(refM[1]!);
  const description = pull(/(?:\bdesc\s+)?"([^"]{1,280})"/i)?.[1]?.trim() ?? "";
  const feeM = pull(/(?:^|\s)(?:fee\s+)?(1|3)%(?=\s|$)/i);
  const fee: LaunchFee = feeM?.[1] === "3" ? LAUNCH_FEES[1] : LAUNCH_FEES[0];
  let symbol = pull(/\$([A-Za-z0-9_.-]{1,11})\b/)?.[1]?.toUpperCase() ?? "";
  let quoteQuery = pull(/\b(?:paired\s+with|pair(?:ed)?|with)\s+([A-Za-z0-9]{2,12}|0x[a-fA-F0-9]{40})\b/i)?.[1] ?? "";
  // "on X" names a pair only when X is one: "stocks on base" is a name (MEASURED 2026-12-09, an agent's launch was refused)
  const onM = quoteQuery ? null : work.match(/\bon\s+([A-Za-z0-9]{2,12}|0x[a-fA-F0-9]{40})\b/i);
  if (onM && matchPair(onM[1]!, pairs) !== null) {
    quoteQuery = onM[1]!;
    work = work.replace(onM[0], " ");
  }
  const buyM = pull(/\b(?:buy|first\s*buy|dev\s*buy|in)\s+(\d+(?:\.\d+)?)\b/i);
  let firstBuyText = buyM?.[1] ?? "";
  if (!firstBuyText) {
    const numTrailing = work.match(/(?:^|\s)(\d+(?:\.\d+)?)(?=\s*$)/);
    if (numTrailing) {
      firstBuyText = numTrailing[1]!;
      work = work.slice(0, work.length - numTrailing[0].length);
    }
  }
  const tokens = work.replace(/^\s*(?:\/)?(?:launch|create|deploy|new|mint)\b\s*/i, "").trim().split(/\s+/).filter(Boolean);
  if (!quoteQuery && tokens.length >= 2 && matchPair(tokens.at(-1)!, pairs) !== null) quoteQuery = tokens.pop()!;
  if (!symbol && tokens.length >= 2 && /^[A-Z0-9]{2,11}$/.test(tokens.at(-1)!)) symbol = tokens.pop()!;
  const name = tokens.join(" ").trim();
  if (!symbol && name) symbol = name.replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase();
  const pair = quoteQuery ? matchPair(quoteQuery, pairs) : (pairs[0] ?? ETH_FALLBACK_PAIR);
  const meta: Metadata = { name, symbol, description, image: "", website };
  const pairErr = quoteQuery && pair === null ? `Quote "${quoteQuery}" is not enabled on LaunchFactoryV3. Try ETH, NVDAc, TSLAc, AAPLc, or COINc.` : null;
  return {
    kind: "launch", raw, name, symbol, quoteQuery: quoteQuery || pair!.symbol, pair, fee, firstBuyText, referrer, website, description,
    problem: raw === "" ? "Type a command: launch, swap, buy, sell, send, balance, price, fees, collect, or check." : (metadataProblem(meta) ?? pairErr),
  };
}

function parseBasket(raw: string, stripped: string): ParsedChatBasket {
  const { text: work, slippageBps } = extractSlippage(stripped.replace(/^(?:buy\s+)?(?:basket\b\s*)?/i, "").trim(), 150);
  const m = work.match(new RegExp(`^\\$?${AMT}(?:\\s+usdc)?(?:\\s+(?:of|into|for))?\\s+(.+)$`, "i"));
  if (!m) {
    return { kind: "basket", raw, amountText: "", presetId: null, symbols: [], slippageBps, problem: "Usage: buy $20 NVDAc + TSLAc + AAPLc  |  buy $20 MAG7" };
  }
  const amountText = m[1]!.toLowerCase();
  const rest = m[2]!.trim();
  const norm = rest.toLowerCase().replace(/\s+/g, "-");
  const preset = PRESETS.find((p) => p.id === norm || p.id === rest.toLowerCase());
  if (preset) return { kind: "basket", raw, amountText, presetId: preset.id, symbols: preset.picks.map(([s]) => s), slippageBps, problem: null };
  const symbols = rest.split(/[\s,+]+/).map(cleanTok).filter(Boolean);
  const uniqueLower = new Set(symbols.map((s) => s.toLowerCase()));
  const problem =
    symbols.length < 2
      ? "List 2–10 tokens (e.g. buy $20 NVDAc + TSLAc + AAPLc) or a preset (mag7, mag7-btc, ai)."
      : symbols.length > MAX_LEGS
        ? `A basket takes at most ${MAX_LEGS} tokens.`
        : uniqueLower.size !== symbols.length
          ? "Remove duplicate tokens from the basket."
          : null;
  return { kind: "basket", raw, amountText, presetId: null, symbols, slippageBps, problem };
}

function parseTrade(raw: string, stripped: string, verb: "swap" | "buy" | "sell"): ParsedChatSwap {
  const { text: work, slippageBps } = extractSlippage(stripped, 100);
  const ok = (amountText: string, sellToken: string, buyToken: string): ParsedChatSwap => ({
    kind: "swap", raw, verb, amountText: amountText.toLowerCase(), sellToken: cleanTok(sellToken), buyToken: cleanTok(buyToken), slippageBps, problem: null,
  });
  const fail = (problem: string): ParsedChatSwap => ({ kind: "swap", raw, verb, amountText: "", sellToken: "", buyToken: "", slippageBps, problem });

  if (verb === "buy") {
    let m = work.match(new RegExp(`^buy\\s+\\$(\\d+(?:\\.\\d+)?)\\s+(?:of\\s+|worth\\s+of\\s+)?${TOK}$`, "i"));
    if (m) return ok(m[1]!, "USDC", m[2]!);
    m = work.match(new RegExp(`^buy\\s+${TOK}\\s+(?:with|for)\\s+\\$(\\d+(?:\\.\\d+)?)$`, "i"));
    if (m) return ok(m[2]!, "USDC", m[1]!);
    m = work.match(new RegExp(`^buy\\s+${TOK}\\s+(?:with|for)\\s+${AMT}\\s+${TOK}$`, "i"));
    if (m) return ok(m[2]!, m[3]!, m[1]!);
    m = work.match(new RegExp(`^buy\\s+${AMT}\\s+(?:of\\s+)?(?:my\\s+)?${TOK}\\s+(?:of|for|to|into)\\s+${TOK}$`, "i"));
    if (m) return ok(m[1]!, m[2]!, m[3]!);
    m = work.match(new RegExp(`^buy\\s+${AMT}\\s+(?:of\\s+)?${TOK}(?:\\s+with\\s+${TOK})?$`, "i"));
    if (m) return ok(m[1]!, m[3] ?? "ETH", m[2]!);
    return fail("Usage: buy $10 NVDAc  |  buy 0.01 " + TK + "  |  buy " + TK + " with 0.01 ETH");
  }
  if (verb === "sell") {
    let m = work.match(new RegExp(`^sell\\s+my\\s+${TOK}(?:\\s+(?:for|to|into)\\s+${TOK})?$`, "i"));
    if (m) return ok("all", m[1]!, m[2] ?? "ETH");
    m = work.match(new RegExp(`^sell\\s+${AMT}\\s+(?:of\\s+)?(?:my\\s+)?${TOK}(?:\\s+(?:for|to|into)\\s+${TOK})?$`, "i"));
    if (m) return ok(m[1]!, m[2]!, m[3] ?? "ETH");
    return fail("Usage: sell all my NVDAc to ETH  |  sell 1000 " + TK + " for USDC");
  }
  const m = work.match(new RegExp(`^(?:swap|trade)\\s+${AMT}\\s+(?:of\\s+)?(?:my\\s+)?${TOK}\\s+(?:to|for|into|->)?\\s*${TOK}$`, "i"));
  return m ? ok(m[1]!, m[2]!, m[3]!) : fail("Usage: swap 0.01 ETH to " + TK + "  |  swap all NVDAc to ETH");
}

/** Unified 1-line command parser for `quadra.bot` (EN + VI, total/never throws). */
export function parseChatCommand(input: string, pairs: readonly Pair[]): ParsedChatCommand {
  const raw = input.trim();
  const stripped = normalizeNaturalInput(raw);
  const first = stripped.split(/\s+/)[0]!.toLowerCase();

  if (first === "fees" || /^(?:my\s+(?:coins?|launches|fees|tokens?)|pending\s+fees)\b/i.test(stripped)) {
    return { kind: "fees", raw, problem: null };
  }
  if (first === "price" || first === "p" || first === "chart") {
    const token = cleanTok(stripped.slice(first.length).trim().replace(/^(?:of|của|cua)\s+/i, "").split(/\s+/)[0]!);
    return { kind: "price", raw, token, problem: token ? null : "Usage: price " + TK + "  |  price NVDAc" };
  }
  if (first === "balance" || first === "bal" || first === "wallet") {
    const tok = stripped.slice(first.length).trim().split(/\s+/)[0];
    return { kind: "balance", raw, token: tok ? cleanTok(tok) : null, problem: null };
  }
  if (first === "collect" || first === "claim") {
    const tok = stripped.slice(first.length).trim().split(/\s+/)[0]!;
    const resolved = tok.toLowerCase() === "quadra" && CONTRACTS.token ? CONTRACTS.token : tok;
    const valid = /^0x[a-fA-F0-9]{40}$/.test(resolved);
    return { kind: "collect", raw, token: resolved, problem: !tok ? "Usage: collect 0x<tokenAddress>" : valid ? null : "Enter a valid 0x token address." };
  }
  if (first === "check" || first === "verdict" || first === "audit") {
    const token = cleanTok(stripped.slice(first.length).trim().split(/\s+/)[0]!);
    return { kind: "check", raw, token, problem: token ? null : "Usage: check " + TK + "  |  check 0x..." };
  }
  if (first === "send" || first === "transfer") {
    const m = stripped.match(new RegExp(`^(?:send|transfer)\\s+${AMT}\\s+(?:of\\s+)?(?:my\\s+)?${TOK}\\s+(?:to\\s+)?(\\S+)$`, "i"));
    if (!m) return { kind: "send", raw, amountText: "", token: "", to: "", problem: "Usage: send <amount|all> <ETH|USDC|token> to <0x... or name.base.eth>" };
    const [amt, tok, target] = [m[1]!.toLowerCase(), cleanTok(m[2]!), cleanTok(m[3]!)];
    const isWallet = /^0x[a-fA-F0-9]{40}$/.test(target) || target.includes(".");
    const isToken = ["eth", "usdc", "quadra"].includes(target.toLowerCase()) || matchPair(target, pairs) !== null;
    if (!isWallet && isToken) return { kind: "swap", raw, verb: "sell", amountText: amt, sellToken: tok, buyToken: target, slippageBps: 100, problem: null };
    return { kind: "send", raw, amountText: amt, token: tok, to: target, problem: null };
  }
  const natBasket = first === "buy" ? stripped.match(new RegExp(`^buy\\s+\\$?${AMT}(?:\\s+usdc)?(?:\\s+(?:of|into|for))?\\s+(.+)$`, "i")) : null;
  const natRest = natBasket?.[2]?.trim() ?? "";
  const isBasket =
    first === "basket" ||
    /^buy\s+basket\b/i.test(stripped) ||
    (natBasket !== null && (PRESETS.some((p) => p.id === natRest.toLowerCase().replace(/\s+/g, "-")) || (/[+,]/.test(natRest) && !/\bwith\b/i.test(natRest))));
  if (isBasket) return parseBasket(raw, stripped);
  if (first === "swap" || first === "trade" || first === "buy" || first === "sell") {
    return parseTrade(raw, stripped, first === "trade" ? "swap" : first);
  }
  const isExplicitLaunch =
    /^(?:launch|create|deploy|new|mint)$/.test(first) ||
    /(?:^|\s)\$[A-Za-z][A-Za-z0-9_.-]{0,10}(?=\s|$)/.test(stripped);
  if (isExplicitLaunch || !stripped) return parseChatLaunchCommand(stripped, pairs);
  return {
    kind: "launch", raw, name: "", symbol: "", quoteQuery: "", pair: null, fee: LAUNCH_FEES[0], firstBuyText: "",
    referrer: ETH_QUOTE_ADDRESS, website: "", description: "",
    problem: `Unknown command "${first}". Try: launch, swap, buy, sell, send, price, balance, fees, collect, check, or help.`,
  };
}
