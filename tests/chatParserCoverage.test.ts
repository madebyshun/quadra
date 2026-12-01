import { describe, expect, it } from "vitest";
import {
  BRAND_ASSET, ETH_FALLBACK_PAIR, ETH_QUOTE_ADDRESS, formatPendingFeeText, matchPair, parseChatCommand, parseChatLaunchCommand,
  resolveAmountFromBalance, resolveChatAsset, splitBasketAmounts, USDC_ASSET,
} from "@/lib/chatLaunchParser";
import { ETH_GAS_RESERVE } from "@/lib/erc20";
import { USDC } from "@/config/chain";
import type { Pair } from "@/adapters/http/launchpad";
import { PRESETS } from "@/lib/basket";
import { TRADE_CRYPTO } from "@/config/markets";
import { parseAbi } from "viem";
import { contractAt, ethCalls, net, useNet } from "./net";

useNet();

const NVDA: Pair = { address: "0xB200000000000000000000000000000000000001", symbol: "NVDAc", name: "NVIDIA", decimals: 8, startTick: 1 };
const PAIRS: readonly Pair[] = [ETH_FALLBACK_PAIR, NVDA];
const ADDR = "0x92c0000000000000000000000000000000000000";

describe("resolveAmountFromBalance", () => {
  const eth = { kind: "native", symbol: "ETH", decimals: 18 } as const;
  const tok = { kind: "erc20", address: ADDR, symbol: "T", decimals: 6 } as const;
  it("keeps the gas reserve back on ETH and reads all, max, 100% and half", () => {
    const bal = ETH_GAS_RESERVE + 1_000n;
    expect(resolveAmountFromBalance("all", eth, bal)).toBe(1_000n);
    expect(resolveAmountFromBalance("MAX", eth, bal)).toBe(1_000n);
    expect(resolveAmountFromBalance("100%", eth, bal)).toBe(1_000n);
    expect(resolveAmountFromBalance("half", eth, bal)).toBe(500n);
    expect(resolveAmountFromBalance("all", eth, 1n)).toBe(0n);
  });
  it("takes a percentage of a token's balance, refuses a bad one, and parses a plain amount", () => {
    expect(resolveAmountFromBalance("25%", tok, 1_000_000n)).toBe(250_000n);
    expect(() => resolveAmountFromBalance("0%", tok, 1n)).toThrow(/Invalid percentage/);
    expect(() => resolveAmountFromBalance("101%", tok, 1n)).toThrow(/Invalid percentage/);
    expect(() => resolveAmountFromBalance("x%", tok, 1n)).toThrow(/Invalid percentage/);
    expect(resolveAmountFromBalance("1.5", tok, 0n)).toBe(1_500_000n);
  });
});

describe("splitBasketAmounts", () => {
  it("loses no dust and gives every leg something", () => {
    const parts = splitBasketAmounts(1_000_001n, [34, 33, 33]);
    expect(parts.reduce((a, b) => a + b, 0n)).toBe(1_000_001n);
    expect(splitBasketAmounts(100n, [10, 90])).toEqual([10n, 90n]);
    const tiny = splitBasketAmounts(5n, [98, 1, 1]);
    expect(tiny.reduce((a, b) => a + b, 0n)).toBe(5n);
    expect(tiny.filter((x) => x > 0n).length).toBeGreaterThan(1);
  });
  it("refuses weights that are not positive integers summing to 100, and a total too small", () => {
    expect(() => splitBasketAmounts(10n, [])).toThrow(/weights/);
    expect(() => splitBasketAmounts(10n, [50, 40])).toThrow(/weights/);
    expect(() => splitBasketAmounts(10n, [100.5 - 0.5 + 0.5, -0.5])).toThrow(/weights/);
    expect(() => splitBasketAmounts(1n, [50, 50])).toThrow(/too small/);
  });
});

describe("formatPendingFeeText", () => {
  it("says zero when nothing is waiting, and names the quote it is in", () => {
    expect(formatPendingFeeText(null, PAIRS).combined).toBe("0 ETH + 0 tokens");
    expect(formatPendingFeeText({ quote: ETH_QUOTE_ADDRESS, inQuote: 10n ** 18n, inToken: 0n }, PAIRS).quoteText).toBe("1 ETH");
    expect(formatPendingFeeText({ quote: NVDA.address, inQuote: 100_000_000n, inToken: 5n * 10n ** 18n }, PAIRS).combined).toBe("1 NVDAc + 5 tokens");
    expect(formatPendingFeeText({ quote: "0x1111111111111111111111111111111111111111", inQuote: 0n, inToken: 0n }, PAIRS).quoteText).toBe("0 ETH");
  });
});

describe("matchPair", () => {
  it("matches ETH, a symbol, an address, a symbol missing its c, and nothing", () => {
    expect(matchPair("", PAIRS)).toBe(PAIRS[0]);
    expect(matchPair("", [])).toBe(ETH_FALLBACK_PAIR);
    expect(matchPair("ETH", PAIRS)?.symbol).toBe("ETH");
    expect(matchPair("ether", [])).toBe(ETH_FALLBACK_PAIR);
    expect(matchPair(ETH_QUOTE_ADDRESS, PAIRS)?.symbol).toBe("ETH");
    expect(matchPair("nvdac", PAIRS)).toBe(NVDA);
    expect(matchPair(NVDA.address.toLowerCase(), PAIRS)).toBe(NVDA);
    expect(matchPair("NVDA", PAIRS)).toBe(NVDA);
    expect(matchPair("nope", PAIRS)).toBeNull();
  });
});

describe("resolveChatAsset", () => {
  it("knows ETH, USDC, the brand token, cbBTC, a pair, a listed token", async () => {
    expect((await resolveChatAsset("$eth", PAIRS)).kind).toBe("native");
    expect(await resolveChatAsset("ether", PAIRS)).toMatchObject({ kind: "native" });
    expect(await resolveChatAsset("usdc", PAIRS)).toBe(USDC_ASSET);
    if (BRAND_ASSET) expect(await resolveChatAsset("quadra", PAIRS)).toBe(BRAND_ASSET);
    expect((await resolveChatAsset("btc", PAIRS)).symbol).toBe("cbBTC");
    expect((await resolveChatAsset("cbbtc", PAIRS)).kind).toBe("erc20");
    expect(await resolveChatAsset("nvdac", PAIRS)).toMatchObject({ symbol: "NVDAc", decimals: 8 });
    expect(await resolveChatAsset(ETH_QUOTE_ADDRESS, PAIRS)).toMatchObject({ kind: "native" });
    const c = TRADE_CRYPTO.find((t) => !PAIRS.some((p) => p.symbol.toLowerCase() === t.symbol.toLowerCase() || `${p.symbol.toLowerCase()}` === `${t.symbol.toLowerCase()}c`) && t.symbol.toLowerCase() !== "usdc" && t.symbol.toLowerCase() !== "cbbtc" && t.symbol.toLowerCase() !== "eth")!;
    expect((await resolveChatAsset(c.symbol, PAIRS)).kind).toBe("erc20");
  });
  it("reads an unknown address from the chain, refuses a blank and a stranger", async () => {
    const addr = "0x4444444444444444444444444444444444444444";
    const calls = ethCalls({ [addr]: contractAt(parseAbi(["function symbol() view returns (string)", "function decimals() view returns (uint8)"]), { symbol: "ZZZ", decimals: 6 }) });
    net({ rpc: (m, p) => calls(m, p), get: (u) => (u.startsWith("/api/") ? new Response("{}", { status: 404 }) : undefined) });
    expect(await resolveChatAsset(addr, PAIRS)).toMatchObject({ symbol: "ZZZ", decimals: 6 });
    await expect(resolveChatAsset("  ", PAIRS)).rejects.toThrow(/Enter a token/);
    await expect(resolveChatAsset("zzzzzz", PAIRS)).rejects.toThrow(/Unknown token/);
  });
});

describe("parseChatCommand: reads and small commands", () => {
  it("fees, price, balance, collect, check", () => {
    expect(parseChatCommand("my coins", PAIRS).kind).toBe("fees");
    expect(parseChatCommand("phí", PAIRS).kind).toBe("fees");
    expect(parseChatCommand("/price of $NVDAc", PAIRS)).toMatchObject({ kind: "price", token: "NVDAc", problem: null });
    expect(parseChatCommand("price", PAIRS).problem).toMatch(/Usage/);
    expect(parseChatCommand("giá ETH", PAIRS)).toMatchObject({ kind: "price", token: "ETH" });
    expect(parseChatCommand("balance", PAIRS)).toMatchObject({ kind: "balance", token: null });
    expect(parseChatCommand("số dư nvdac", PAIRS)).toMatchObject({ kind: "balance", token: "nvdac" });
    expect(parseChatCommand("collect", PAIRS).problem).toMatch(/Usage/);
    expect(parseChatCommand("collect 0x12", PAIRS).problem).toMatch(/valid/);
    expect(parseChatCommand(`claim ${ADDR}`, PAIRS)).toMatchObject({ kind: "collect", problem: null });
    const q = parseChatCommand("collect quadra", PAIRS);
    expect(q.kind).toBe("collect");
    expect(parseChatCommand("check", PAIRS).problem).toMatch(/Usage/);
    expect(parseChatCommand("kiểm tra 0xabc", PAIRS)).toMatchObject({ kind: "check", token: "0xabc" });
  });

  it("send, and a send whose target is a token becomes a sell", () => {
    expect(parseChatCommand("send nothing", PAIRS).problem).toMatch(/Usage/);
    expect(parseChatCommand(`send 0.1 ETH to ${ADDR}`, PAIRS)).toMatchObject({ kind: "send", amountText: "0.1", token: "ETH", to: ADDR });
    expect(parseChatCommand("gửi 5 usdc to jesse.base.eth", PAIRS)).toMatchObject({ kind: "send", to: "jesse.base.eth" });
    expect(parseChatCommand("send all ETH to usdc", PAIRS)).toMatchObject({ kind: "swap", verb: "sell", sellToken: "ETH", buyToken: "usdc" });
    expect(parseChatCommand("send 1 usdc to nvda", PAIRS).kind).toBe("swap");
  });

  it("an empty line and an unknown word are problems, never throws", () => {
    expect(parseChatCommand("", PAIRS).problem).toMatch(/Type a command/);
    expect(parseChatCommand("blah blah", PAIRS).problem).toMatch(/Unknown command "blah"/);
  });
});

describe("parseChatCommand: swap, buy, sell", () => {
  const trade = (s: string) => parseChatCommand(s, PAIRS) as Extract<ReturnType<typeof parseChatCommand>, { kind: "swap" }>;
  it("swap, with slippage and natural words", () => {
    expect(trade("swap 0.01 ETH to USDC")).toMatchObject({ verb: "swap", amountText: "0.01", sellToken: "ETH", buyToken: "USDC", slippageBps: 100 });
    expect(trade("trade all my nvdac for eth slippage 2")).toMatchObject({ amountText: "all", slippageBps: 200 });
    expect(trade("đổi hết ETH sang USDC slip 50%")).toMatchObject({ amountText: "all", slippageBps: 100 });
    expect(trade("swap 1 ETH to USDC slippage 3%").slippageBps).toBe(300);
    expect(trade("swap 5").problem).toMatch(/Usage: swap/);
  });
  it("buy, in each of its shapes", () => {
    expect(trade("buy $10 nvdac")).toMatchObject({ sellToken: "USDC", buyToken: "nvdac", amountText: "10" });
    expect(trade("buy $10 of worth of nvdac").problem).toBeTruthy();
    expect(trade("buy nvdac with $10")).toMatchObject({ sellToken: "USDC", amountText: "10" });
    expect(trade("buy quadra with 0.01 ETH")).toMatchObject({ sellToken: "ETH", buyToken: "quadra", amountText: "0.01" });
    expect(trade("buy 1 ETH into nvdac")).toMatchObject({ amountText: "1" });
    expect(trade("buy 0.5 nvdac")).toMatchObject({ sellToken: "ETH", buyToken: "nvdac" });
    expect(trade("buy 0.5 nvdac with usdc")).toMatchObject({ sellToken: "usdc" });
    expect(trade("mua $5 nvdac").amountText).toBe("5");
    expect(trade("buy")).toMatchObject({ problem: expect.stringMatching(/Usage: buy/) });
  });
  it("sell, in each of its shapes", () => {
    expect(trade("sell my nvdac")).toMatchObject({ amountText: "all", sellToken: "nvdac", buyToken: "ETH" });
    expect(trade("sell my nvdac to usdc").buyToken).toBe("usdc");
    expect(trade("sell 50% of my nvdac")).toMatchObject({ amountText: "50%", buyToken: "ETH" });
    expect(trade("bán 3 nvdac for usdc").buyToken).toBe("usdc");
    expect(trade("sell").problem).toMatch(/Usage: sell/);
  });
});

describe("parseChatCommand: baskets", () => {
  const basket = (s: string) => parseChatCommand(s, PAIRS) as Extract<ReturnType<typeof parseChatCommand>, { kind: "basket" }>;
  it("a list of tokens, a preset, and each refusal", () => {
    expect(basket("buy $20 nvdac + tsla + aapl")).toMatchObject({ kind: "basket", amountText: "20", presetId: null, symbols: ["nvdac", "tsla", "aapl"], problem: null, slippageBps: 150 });
    const id = PRESETS[0]!.id;
    expect(basket(`buy $20 ${id}`)).toMatchObject({ presetId: id, problem: null });
    expect(basket(`mua rổ 20 ${id} slippage 4`)).toMatchObject({ presetId: id, slippageBps: 400 });
    expect(basket("basket 20 a + b").symbols).toEqual(["a", "b"]);
    expect(basket("buy basket").problem).toMatch(/Usage/);
    expect(basket("basket 20 only").problem).toMatch(/2–10/);
    expect(basket("basket 20 a + a").problem).toMatch(/duplicate/);
    expect(basket(`basket 20 ${"a+b+c+d+e+f+g+h+i+j+k".split("+").join(" + ")}`).problem).toMatch(/at most/);
  });
});

describe("parseChatLaunchCommand", () => {
  it("reads name, symbol, quote, fee, first buy, referrer, website and description", () => {
    const p = parseChatLaunchCommand(`launch NVIDIA Cat $NVCAT with NVDAc 3% buy 5 ref ${ADDR} https://nv.cat "a cat that holds shares"`, PAIRS);
    expect(p).toMatchObject({ name: "NVIDIA Cat", symbol: "NVCAT", firstBuyText: "5", website: "https://nv.cat", description: "a cat that holds shares", problem: null });
    expect(p.pair).toBe(NVDA);
    expect(p.fee).toBe(30_000);
    expect(p.referrer.toLowerCase()).toBe(ADDR);
  });
  it("falls back: a trailing number is the first buy, a trailing quote is the pair, a trailing ticker the symbol", () => {
    const p = parseChatLaunchCommand("launch Space Dog SPDG NVDAc 2", PAIRS);
    expect(p).toMatchObject({ name: "Space Dog", symbol: "SPDG", firstBuyText: "2" });
    expect(p.pair).toBe(NVDA);
    const q = parseChatLaunchCommand("create Moon Rock", PAIRS);
    expect(q.symbol).toBe("MOONROCK".slice(0, 8));
    expect(q.pair).toBe(PAIRS[0]);
    expect(parseChatLaunchCommand("launch Moon Rock", []).pair).toBe(ETH_FALLBACK_PAIR);
  });
  it("a bad referrer is none; an unknown quote and an empty line are problems", () => {
    const bad = parseChatLaunchCommand("launch Foo $FOO ref 0x" + "g".repeat(40), PAIRS);
    expect(bad.referrer).toBe(ETH_QUOTE_ADDRESS);
    expect(parseChatLaunchCommand("launch Foo $FOO with zzzz", PAIRS).problem).toMatch(/not enabled/);
    expect(parseChatLaunchCommand("", PAIRS).problem).toMatch(/Type a command/);
    expect(parseChatLaunchCommand("launch", PAIRS).problem).toBeTruthy();
    expect(parseChatCommand("$FOO coin", PAIRS).kind).toBe("launch");
  });
});

describe("constants", () => {
  it("USDC is the pinned token", () => {
    expect((USDC_ASSET as { address: string }).address).toBe(USDC.address);
  });
});
