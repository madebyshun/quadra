import { describe, expect, it } from "vitest";
import {
  ETH_FALLBACK_PAIR,
  formatPendingFeeText,
  matchPair,
  parseChatCommand,
  parseChatLaunchCommand,
  resolveAmountFromBalance,
  splitBasketAmounts,
  USDC_ASSET,
} from "@/lib/chatLaunchParser";
import { ETH, ETH_GAS_RESERVE } from "@/lib/erc20";
import type { Pair } from "@/adapters/http/launchpad";

const MOCK_PAIRS: readonly Pair[] = [
  ETH_FALLBACK_PAIR,
  { address: "0x1111111111111111111111111111111111111111", symbol: "NVDAc", name: "NVIDIA", decimals: 18, startTick: 100000 },
  { address: "0x2222222222222222222222222222222222222222", symbol: "TSLAc", name: "Tesla", decimals: 18, startTick: 100000 },
  { address: "0x3333333333333333333333333333333333333333", symbol: "AAPLc", name: "Apple", decimals: 18, startTick: 100000 },
  { address: "0x4444444444444444444444444444444444444444", symbol: "COINc", name: "Coinbase", decimals: 18, startTick: 100000 },
  { address: "0x5555555555555555555555555555555555555555", symbol: "PLTRc", name: "Palantir", decimals: 18, startTick: 100000 },
];

/** Deterministic PRNG (Mulberry32) so every property test run is 100% reproducible. */
function makeRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length)]!;
}

/** Generate `n` positive integer weights summing strictly to 100. */
function randomWeights(rng: () => number, n: number): number[] {
  const cuts = new Set<number>();
  while (cuts.size < n - 1) cuts.add(1 + Math.floor(rng() * 99));
  const sorted = [0, ...[...cuts].sort((a, b) => a - b), 100];
  return sorted.slice(1).map((v, i) => v - sorted[i]!);
}

describe("Property Tests — Every Previously Fixed Bug", () => {
  it("P1 (Bug: 1%/3% leaking into launch name): fee token never leaks into name", () => {
    const rng = makeRng(101);
    const words = ["Base", "Cat", "Quantum", "GPU", "Moon", "Nova", "Pixel", "Folio"];
    const quotes = ["ETH", "NVDAc", "NVDA", "TSLAc", "AAPLc", "COINc"];
    for (let i = 0; i < 100; i++) {
      const name = `${pick(rng, words)} ${pick(rng, words)}`;
      const sym = `T${i}X`;
      const q = pick(rng, quotes);
      const feePct = rng() < 0.5 ? 1 : 3;
      const buyAmt = rng() < 0.5 ? ` ${(rng() * 0.5 + 0.01).toFixed(3)}` : "";
      const cmd = `launch ${name} $${sym} with ${q} ${feePct}%${buyAmt}`;
      const res = parseChatLaunchCommand(cmd, MOCK_PAIRS);
      expect(res.problem).toBeNull();
      expect(res.name).toBe(name);
      expect(res.name).not.toMatch(/[13]%/);
      expect(res.symbol).toBe(sym);
      expect(res.fee).toBe(feePct === 3 ? 30_000 : 10_000);
      expect(res.pair).not.toBeNull();
    }
  });

  it("P2 (Bug: slippage X% breaking swap/buy/sell/basket): always parsed cleanly for 0 < p <= 20", () => {
    const rng = makeRng(202);
    for (let i = 0; i < 100; i++) {
      const pct = Number((0.1 + rng() * 19.9).toFixed(1));
      const res = parseChatCommand(`swap 10 USDC to NVDAc slippage ${pct}%`, MOCK_PAIRS);
      expect(res.kind).toBe("swap");
      if (res.kind === "swap") {
        expect(res.problem).toBeNull();
        expect(res.slippageBps).toBe(Math.round(pct * 100));
      }
    }
  });

  it("P3 (Bug: 'send all my nvdac to eth' misclassified as wallet send): token targets always route to swap", () => {
    const rng = makeRng(303);
    const amts = ["all", "max", "half", "50%", "0.25", "10"];
    const stocks = ["nvdac", "nvda", "tslac", "aaplc", "coinc", "quadra"];
    const targets = ["eth", "usdc", "nvdac", "quadra"];
    for (let i = 0; i < 80; i++) {
      const amt = pick(rng, amts);
      const s = pick(rng, stocks);
      const t = pick(rng, targets);
      const res = parseChatCommand(`send ${amt} my ${s} to ${t}`, MOCK_PAIRS);
      expect(res.kind).toBe("swap");
      if (res.kind === "swap") {
        expect(res.problem).toBeNull();
        expect(res.amountText).toBe(amt);
      }
    }
    // Real wallet targets still parse as send
    const realSend = parseChatCommand("send all my ETH to jesse.base.eth", MOCK_PAIRS);
    expect(realSend.kind).toBe("send");
  });

  it("P4 (Bug: 'buy me ...', 'please ...', Vietnamese fillers): filler invariance holds", () => {
    const fillers = ["", "please ", "can you ", "hey quadra ", "quadra.bot please "];
    const baseCmd = "buy $20 NVDAc + TSLAc + AAPLc";
    const expected = parseChatCommand(baseCmd, MOCK_PAIRS);
    for (const f of fillers) {
      const a = parseChatCommand(`${f}${baseCmd}`, MOCK_PAIRS);
      const b = parseChatCommand(`${f}buy me $20 NVDAc + TSLAc + AAPLc`, MOCK_PAIRS);
      expect(a.kind).toBe(expected.kind);
      expect(b.kind).toBe(expected.kind);
      if (a.kind === "basket" && b.kind === "basket" && expected.kind === "basket") {
        expect(a.amountText).toBe(expected.amountText);
        expect(b.amountText).toBe(expected.amountText);
        expect(a.symbols).toEqual(expected.symbols);
        expect(b.symbols).toEqual(expected.symbols);
      }
    }
    // Vietnamese equivalents
    const viBasket = parseChatCommand("mua $20 NVDAc + TSLAc + AAPLc", MOCK_PAIRS);
    expect(viBasket.kind).toBe("basket");
    const viSell = parseChatCommand("bán hết NVDAc sang ETH", MOCK_PAIRS);
    expect(viSell.kind).toBe("swap");
    if (viSell.kind === "swap") expect(viSell.amountText).toBe("all");
  });

  it("P5 (Bug: $X single buy vs multi-token basket + token-first buy): exact routing", () => {
    const single = parseChatCommand("buy $10 NVDAc", MOCK_PAIRS);
    expect(single.kind).toBe("swap");
    if (single.kind === "swap") {
      expect(single.sellToken).toBe("USDC");
      expect(single.buyToken).toBe("NVDAc");
      expect(single.amountText).toBe("10");
    }

    const tokFirst = parseChatCommand("buy QUADRA with 0.01 ETH", MOCK_PAIRS);
    expect(tokFirst.kind).toBe("swap");
    if (tokFirst.kind === "swap") {
      expect(tokFirst.sellToken).toBe("ETH");
      expect(tokFirst.buyToken).toBe("QUADRA");
      expect(tokFirst.amountText).toBe("0.01");
    }

    const dupBasket = parseChatCommand("buy $20 NVDAc + NVDAc + TSLAc", MOCK_PAIRS);
    expect(dupBasket.kind).toBe("basket");
    expect(dupBasket.problem).toContain("duplicate");
  });

  it("P6 (Bug: Vietnamese diacritics broken by JS \\b): all Vietnamese commands normalize reliably", () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["số dư", "balance"],
      ["số dư NVDAc", "balance"],
      ["ví", "balance"],
      ["giá NVDAc", "price"],
      ["giá của QUADRA", "price"],
      ["phí", "fees"],
      ["kiểm tra QUADRA", "check"],
      ["bán hết NVDAc sang ETH", "swap"],
      ["đổi tất cả NVDAc về ETH", "swap"],
      ["gửi 0.01 ETH đến jesse.base.eth", "send"],
      ["mua rổ $20 NVDAc + TSLAc", "basket"],
      ["mua cho mình $10 NVDAc", "swap"],
    ];
    for (const [cmd, expectedKind] of cases) {
      const res = parseChatCommand(cmd, MOCK_PAIRS);
      expect(res.kind, `cmd="${cmd}"`).toBe(expectedKind);
      expect(res.problem, `cmd="${cmd}"`).toBeNull();
    }
  });

  it("P7 (Bug: typo 'ell my NVDAc to ETH' falling back to launch): unknown verbs never prepare a launch", () => {
    const typos = [
      "ell my NVDAc to ETH",
      "swp 0.01 ETH to QUADRA",
      "by $10 NVDAc",
      "bllance",
      "hello quadra",
      "what is the weather",
      "snd 0.1 ETH to jesse.base.eth",
    ];
    for (const t of typos) {
      const res = parseChatCommand(t, MOCK_PAIRS);
      expect(res.problem, `typo="${t}"`).not.toBeNull();
      expect(res.problem).toContain("Unknown command");
    }
    // Explicit $SYMBOL shorthand launch still works
    const shorthand = parseChatCommand("NVIDIA Cat $NVCAT with NVDAc 1%", MOCK_PAIRS);
    expect(shorthand.kind).toBe("launch");
    expect(shorthand.problem).toBeNull();
  });
});

describe("Formal Invariant Verification & Fuzzing", () => {
  it("Invariant A (Conservation of Value): sum(splitBasketAmounts(total, w)) === total and every leg > 0n", () => {
    const rng = makeRng(404);
    for (let i = 0; i < 200; i++) {
      const n = 2 + Math.floor(rng() * 9); // 2..10 legs
      const weights = randomWeights(rng, n);
      const total = BigInt(n) + BigInt(Math.floor(rng() * 1_000_000_000));
      const parts = splitBasketAmounts(total, weights);
      expect(parts.length).toBe(n);
      expect(parts.reduce((a, b) => a + b, 0n)).toBe(total);
      for (const p of parts) expect(p > 0n).toBe(true);
    }
    // Boundary counterexamples must throw cleanly
    expect(() => splitBasketAmounts(2n, [34, 33, 33])).toThrow();
    expect(() => splitBasketAmounts(1000n, [50, 40])).toThrow();
    expect(() => splitBasketAmounts(1000n, [100, 0])).toThrow();
  });

  it("Invariant B (ETH Gas Reserve & Bounds): resolveAmountFromBalance never exceeds spendable balance", () => {
    const rng = makeRng(505);
    const specs = ["all", "max", "half", "1%", "25%", "50%", "99%", "100%"];
    for (let i = 0; i < 200; i++) {
      const bal = BigInt(Math.floor(rng() * 1e15));
      const spec = pick(rng, specs);

      const ethOut = resolveAmountFromBalance(spec, ETH, bal);
      expect(ethOut >= 0n).toBe(true);
      if (ethOut > 0n) expect(ethOut + ETH_GAS_RESERVE <= bal).toBe(true);
      if (bal <= ETH_GAS_RESERVE) expect(ethOut).toBe(0n);

      const usdcOut = resolveAmountFromBalance(spec, USDC_ASSET, bal);
      expect(usdcOut >= 0n && usdcOut <= bal).toBe(true);
    }
    expect(() => resolveAmountFromBalance("0%", ETH, 10n ** 18n)).toThrow();
    expect(() => resolveAmountFromBalance("101%", ETH, 10n ** 18n)).toThrow();
    expect(() => resolveAmountFromBalance("-5%", USDC_ASSET, 10n ** 6n)).toThrow();
  });

  it("Invariant C (Parser Totality): never throws on 300 adversarial random strings", () => {
    const rng = makeRng(606);
    const alphabet = "abcXYZ0123456789 $%+.,/\\()[]{}*?-_\"'àáạảãđêôơư\n\t";
    for (let i = 0; i < 300; i++) {
      const len = Math.floor(rng() * 120);
      let s = "";
      for (let j = 0; j < len; j++) s += alphabet[Math.floor(rng() * alphabet.length)];
      expect(() => parseChatCommand(s, MOCK_PAIRS)).not.toThrow();
    }
    expect(() => parseChatCommand("", MOCK_PAIRS)).not.toThrow();
    expect(() => parseChatCommand("a".repeat(2000), MOCK_PAIRS)).not.toThrow();
  });

  it("Invariant D (Ticker c-Suffix Idempotence): matchPair(X) === matchPair(Xc) case-insensitively", () => {
    for (const sym of ["NVDA", "TSLA", "AAPL", "COIN", "PLTR"]) {
      const a = matchPair(sym.toLowerCase(), MOCK_PAIRS);
      const b = matchPair(`${sym}c`, MOCK_PAIRS);
      const c = matchPair(`${sym.toLowerCase()}c`, MOCK_PAIRS);
      expect(a).not.toBeNull();
      expect(a?.address).toBe(b?.address);
      expect(b?.address).toBe(c?.address);
    }
  });

  it("Invariant E (Zero-Fee Transparency): formatPendingFeeText always renders explicit 0 values", () => {
    const empty = formatPendingFeeText(null, MOCK_PAIRS);
    expect(empty.quoteText).toBe("0 ETH");
    expect(empty.tokenText).toBe("0 tokens");
    expect(empty.combined).toBe("0 ETH + 0 tokens");

    const zeroStock = formatPendingFeeText(
      { quote: MOCK_PAIRS[1]!.address, inQuote: 0n, inToken: 0n },
      MOCK_PAIRS,
    );
    expect(zeroStock.quoteText).toBe("0 NVDAc");
    expect(zeroStock.tokenText).toBe("0 tokens");
  });
});

describe("launch: 'on' names a pair only when it is one", () => {
  it("keeps 'stocks on base' in the name, and still reads 'on NVDAc' as the pair", () => {
    const named = parseChatLaunchCommand("launch stocks on base $SOB with ETH 1%", MOCK_PAIRS);
    expect(named).toMatchObject({ name: "stocks on base", symbol: "SOB", pair: { symbol: "ETH" } });
    const onPair = parseChatLaunchCommand("launch Green Cat $GCAT on NVDAc", MOCK_PAIRS);
    expect(onPair).toMatchObject({ name: "Green Cat", symbol: "GCAT", pair: { symbol: "NVDAc" } });
    const noPair = parseChatLaunchCommand("launch stocks on base $SOB", MOCK_PAIRS);
    expect(noPair).toMatchObject({ name: "stocks on base", pair: { symbol: "ETH" } });
  });
});
