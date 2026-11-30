import { describe, expect, it } from "vitest";
import { checkAddress, toChecksumAddress } from "@/lib/address";
import { split, topUp, weightsNow } from "@/lib/basket";
import { assetGroupsOf, filterCoins, mergeDiscoverLaunches, sortCoins, type Listed, type Sort } from "@/features/panels/CoinsPanel";
import { autoFrame, bucket, mergeLiveCandles } from "@/features/panels/TokenPage";
import { BUYBACK, gauge } from "@/pages/About";
import type { Market } from "@/skills/dexscreener";

/**
 * Deterministic PRNG (Mulberry32) so property tests run identically on every machine and CI run
 * without external dependencies or flaky seeds.
 */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomWeights(next: () => number, count: number): number[] {
  const cuts = Array.from({ length: count - 1 }, () => 1 + Math.floor(next() * 99)).sort((a, b) => a - b);
  const unique = [...new Set(cuts)];
  const raw: number[] = [];
  let prev = 0;
  for (const c of unique) {
    raw.push(c - prev);
    prev = c;
  }
  raw.push(100 - prev);
  return raw.filter((w) => w > 0);
}

describe("property & invariant tests for core Quadra engines", () => {
  it("Treasury Basket split() and topUp() conserve exact total wei with zero negative legs across 100 random inputs", () => {
    const next = rng(0x51a0d7a);
    for (let trial = 0; trial < 100; trial++) {
      const legs = 1 + Math.floor(next() * 8);
      const weights = randomWeights(next, legs);
      const total = BigInt(Math.floor(next() * 50_000_000_000));
      const parts = split(total, weights);
      expect(parts).toHaveLength(weights.length);
      expect(parts.every((p) => p >= 0n)).toBe(true);
      expect(parts.reduce((a, b) => a + b, 0n)).toBe(total);

      const values = weights.map(() => BigInt(Math.floor(next() * 20_000_000_000)));
      const minLeg = trial % 2 === 0 ? 50_000n : 0n;
      const topped = topUp(total, weights, values, minLeg);
      expect(topped).toHaveLength(weights.length);
      expect(topped.every((p) => p >= 0n)).toBe(true);
      expect(topped.reduce((a, b) => a + b, 0n)).toBe(total);

      const pcts = weightsNow(values);
      expect(pcts).toHaveLength(weights.length);
      expect(pcts.every((p) => p >= 0 && p <= 100)).toBe(true);
    }
  });

  it("bucket() and mergeLiveCandles() preserve OHLC ordering (l <= o,c <= h) and monotonic timestamps", () => {
    const next = rng(0x12345678);
    for (let trial = 0; trial < 60; trial++) {
      const count = 2 + Math.floor(next() * 30);
      let t = 1_760_000_000;
      const points = Array.from({ length: count }, () => {
        t += 1 + Math.floor(next() * 900);
        return { at: t, price: 0.000001 + next() * 10 };
      });
      for (const sec of [0, 300, 3600, 86_400]) {
        const bars = bucket(points, sec);
        expect(bars.length).toBeGreaterThan(0);
        expect(bars.length).toBeLessThanOrEqual(points.length);
        for (let i = 0; i < bars.length; i++) {
          const b = bars[i]!;
          expect(b.l).toBeLessThanOrEqual(b.o);
          expect(b.l).toBeLessThanOrEqual(b.c);
          expect(b.h).toBeGreaterThanOrEqual(b.o);
          expect(b.h).toBeGreaterThanOrEqual(b.c);
          if (i > 0) expect(b.t).toBeGreaterThanOrEqual(bars[i - 1]!.t);
        }
      }
      expect(["trades", "5m", "1h"]).toContain(autoFrame(points));

      const base = bucket(points.slice(0, Math.max(2, Math.floor(count / 2))), 300);
      const livePts = points.slice(Math.floor(count / 2));
      const merged = mergeLiveCandles(base, livePts, 2000, 300_000);
      expect(merged.length).toBeGreaterThanOrEqual(base.length);
      for (let i = 0; i < merged.length; i++) {
        const c = merged[i]!;
        expect(Number.isFinite(c.o) && Number.isFinite(c.h) && Number.isFinite(c.l) && Number.isFinite(c.c)).toBe(true);
        expect(c.l).toBeLessThanOrEqual(c.o);
        expect(c.l).toBeLessThanOrEqual(c.c);
        expect(c.h).toBeGreaterThanOrEqual(c.o);
        expect(c.h).toBeGreaterThanOrEqual(c.c);
        if (i > 0) expect(c.t).toBeGreaterThan(merged[i - 1]!.t);
      }
    }
  });

  it("sortCoins() never ranks an unread (null/undefined) metric above a read value, and crypto/stocks tabs are disjoint", () => {
    const next = rng(0xc01a5);
    const quotes = ["ETH", "USDC", "NVDAc", "AAPLc", "TSLAc", null] as const;
    const sorts: readonly Sort[] = ["trending", "volume", "liquidity", "marketCap", "gainers"];

    for (let trial = 0; trial < 40; trial++) {
      const coins: Listed[] = Array.from({ length: 12 }, (_, i) => {
        const q = quotes[Math.floor(next() * quotes.length)]!;
        const hasMarket = next() > 0.35;
        const mkt: Market | null = hasMarket
          ? ({
              volume24h: next() > 0.2 ? next() * 50_000 : null,
              buys24h: next() > 0.2 ? Math.floor(next() * 100) : null,
              sells24h: next() > 0.2 ? Math.floor(next() * 100) : null,
              liquidityUsd: next() > 0.2 ? next() * 100_000 : null,
              change: { m5: null, h1: null, h6: null, h24: next() > 0.2 ? (next() - 0.5) * 200 : null },
            } as Market)
          : null;
        return {
          factory: "0x006Da367654a487bb277fe25ff54f0fE0f741377",
          token: `0x${(i + 1).toString(16).padStart(40, "0")}`,
          creator: "0xD5C1dFc036F9911348EA8065F73c8123f4013FAB",
          block: 60_000_000 + i,
          at: new Date(1_760_000_000_000 + i * 60_000),
          tx: `0x${i.toString(16).padStart(64, "0")}`,
          value: q ? { quote: `0x${"1".repeat(40)}`, quoteSymbol: q, quoteDecimals: 18, supplyInQuote: next() * 100, quoteUsd: next() > 0.2 ? 2000 : null } : null,
          market: mkt,
        };
      });

      const all = filterCoins(coins, "all", null);
      const crypto = filterCoins(coins, "crypto", null);
      const stocks = filterCoins(coins, "stocks", null);
      const cryptoSet = new Set(crypto.map((c) => c.token));
      expect(stocks.every((c) => !cryptoSet.has(c.token))).toBe(true);
      expect(crypto.length + stocks.length).toBeLessThanOrEqual(all.length);

      for (const s of sorts) {
        const sorted = sortCoins(coins, s);
        expect(sorted).toHaveLength(coins.length);
        const metric = (c: Listed): number | null => {
          if (s === "trending") return c.market ? (c.market.buys24h ?? 0) + (c.market.sells24h ?? 0) : null;
          if (s === "volume") return c.market?.volume24h ?? null;
          if (s === "liquidity") return c.market?.liquidityUsd ?? null;
          if (s === "marketCap") return c.value && c.value.quoteUsd !== null ? c.value.supplyInQuote * c.value.quoteUsd : null;
          return c.market?.change.h24 ?? null;
        };
        let seenNull = false;
        for (const c of sorted) {
          const v = metric(c);
          if (v === null) seenNull = true;
          else expect(seenNull).toBe(false);
        }
      }
    }
  });

  it("EIP-55 checkAddress() never promotes lowercase/uppercase to checksummed and never returns a suggestion on mismatch", () => {
    const next = rng(0xe1a55);
    const hexChars = "0123456789abcdef";
    for (let trial = 0; trial < 50; trial++) {
      let body = "";
      for (let i = 0; i < 40; i++) body += hexChars[Math.floor(next() * 16)]!;
      const lower = `0x${body}`;
      const upper = `0x${body.toUpperCase()}`;
      expect(checkAddress(lower).kind).toBe("unchecked");
      expect(checkAddress(upper).kind).toBe("unchecked");

      const checksummed = toChecksumAddress(lower);
      const res = checkAddress(checksummed);
      const hasMixed = checksummed.slice(2) !== body && checksummed.slice(2) !== body.toUpperCase();
      expect(res.kind).toBe(hasMixed ? "checksummed" : "unchecked");

      if (hasMixed) {
        // Flip the case of the first ASCII letter in the address to guarantee a checksum mismatch
        const chars = checksummed.split("");
        const idx = chars.findIndex((ch, i) => i >= 2 && /[a-fA-F]/.test(ch));
        chars[idx] = chars[idx] === chars[idx]!.toLowerCase() ? chars[idx]!.toUpperCase() : chars[idx]!.toLowerCase();
        const bad = chars.join("");
        if (bad.slice(2) !== body && bad.slice(2) !== body.toUpperCase()) {
          const m = checkAddress(bad);
          expect(m.kind).toBe("mismatch");
          expect(Object.keys(m).sort()).toEqual(["kind", "why"]);
        }
      }
    }
  });

  it("Furnace buyback gauge() stays within [0, 100], is monotonic, and saturates exactly at BUYBACK.minWei", () => {
    const samples = [0n, 1n, BUYBACK.minWei / 10n, BUYBACK.minWei / 2n, BUYBACK.minWei - 1n, BUYBACK.minWei, BUYBACK.minWei * 2n, BUYBACK.minWei * 100n];
    let prev = -1;
    for (const wei of samples) {
      const g = gauge(wei);
      expect(g).toBeGreaterThanOrEqual(0);
      expect(g).toBeLessThanOrEqual(100);
      expect(g).toBeGreaterThanOrEqual(prev);
      prev = g;
    }
    expect(gauge(0n)).toBe(0);
    expect(gauge(BUYBACK.minWei)).toBe(100);
    expect(gauge(BUYBACK.minWei * 5n)).toBe(100);
  });

  it("mergeDiscoverLaunches() never shrinks coin count below either source, deduplicates case-insensitively, and sorts newest first", () => {
    const next = rng(0x21a29);
    for (let trial = 0; trial < 40; trial++) {
      const indexedCount = 15 + Math.floor(next() * 20);
      const logsCount = 5 + Math.floor(next() * 18);
      const mk = (id: number, upper: boolean, withFacts: boolean): Listed => ({
        factory: "0x006Da367654a487bb277fe25ff54f0fE0f741377",
        token: `0x${(upper ? id.toString(16).toUpperCase() : id.toString(16)).padStart(40, "0")}`,
        creator: "0xD5C1dFc036F9911348EA8065F73c8123f4013FAB",
        block: 60_000_000 + id * 10,
        at: new Date(1_760_000_000_000 + id * 60_000),
        tx: `0x${id.toString(16).padStart(64, "0")}`,
        ...(withFacts ? { facts: { name: `Coin ${id}`, symbol: `C${id}` } } : {}),
      });
      const indexed = Array.from({ length: indexedCount }, (_, i) => mk(i + 1, false, true));
      const logs = Array.from({ length: logsCount }, (_, i) => mk(indexedCount - 5 + i, true, false));
      const merged = mergeDiscoverLaunches(indexed, logs);
      expect(merged.length).toBeGreaterThanOrEqual(indexed.length);
      expect(merged.length).toBeGreaterThanOrEqual(logs.length);
      const keys = new Set(merged.map((c) => c.token.toLowerCase()));
      expect(keys.size).toBe(merged.length);
      for (let i = 1; i < merged.length; i++) {
        expect(merged[i - 1]!.block).toBeGreaterThanOrEqual(merged[i]!.block);
      }
      for (const c of indexed) {
        const hit = merged.find((m) => m.token.toLowerCase() === c.token.toLowerCase());
        expect(hit?.facts).toEqual(c.facts);
      }
    }
  });

  it("assetGroupsOf() partitions discovered quote pairs disjointly into Native, Crypto, and Stocks", () => {
    const mk = (quoteSymbol: string): Listed => ({
      factory: "0x006Da367654a487bb277fe25ff54f0fE0f741377",
      token: "0xB200000000000000000000bdb78b7B145fB15d7F",
      creator: "0xD5C1dFc036F9911348EA8065F73c8123f4013FAB",
      block: 60_000_000,
      at: new Date(1_760_000_000_000),
      tx: `0x${"1".repeat(64)}`,
      value: { quote: "0x0000000000000000000000000000000000000000", quoteSymbol, quoteDecimals: 18, supplyInQuote: 1, quoteUsd: 1 },
    });
    const groups = assetGroupsOf([mk("AAPLc"), mk("ETH"), mk("USDC"), mk("NVDAc"), mk("ETH")]);
    expect(groups.map((g) => g.label)).toEqual(["Native", "Crypto", "Stocks"]);
    const flat = groups.flatMap((g) => g.options.map((o) => o.value));
    expect(new Set(flat).size).toBe(flat.length);
    expect(flat).toEqual(["ETH", "USDC", "AAPLc", "NVDAc"]);
  });
});
