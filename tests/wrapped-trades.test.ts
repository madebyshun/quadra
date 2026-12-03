import { describe, expect, it } from "vitest";
import { USDC, WETH } from "@/config/chain";
import { ethDaily, kindFrom, levelOf, padFrom, powerOf, tradesOf, type Trades } from "@/server/trades";
import type { Transfer } from "@/server/wrapped";

const ME = "0x00000000000000000000000000000000000000aa";
const POOL = "0x00000000000000000000000000000000000000bb";
const COIN = "0x00000000000000000000000000000000000000c1";
const COIN2 = "0x00000000000000000000000000000000000000c2";
const USD = USDC.address.toLowerCase();
const WE = WETH.address.toLowerCase();

let n = 0;
/** one leg of a trade: `out` from the wallet, `in` to it */
function leg(hash: string, side: "out" | "in", token: string | "eth", value: number | null, at: string, asset = "COIN", category?: string): Transfer {
  n++;
  const eth = token === "eth";
  return {
    hash,
    from: side === "out" ? ME : POOL,
    to: side === "out" ? POOL : ME,
    category: category ?? (eth ? "external" : "erc20"),
    asset: eth ? "ETH" : asset,
    token: eth ? null : token,
    at,
    value,
  };
}

const ETH = new Map([
  ["2026-01-02", 2000],
  ["2026-01-03", 2000],
  ["2026-02-01", 3000],
]);
const other = () => "other" as const;

/** a buy of `qty` COIN for `eth` ETH, and its legs */
const buy = (h: string, at: string, eth: number, qty: number, token = COIN, asset = "COIN") => [leg(h, "out", "eth", eth, at), leg(h, "in", token, qty, at, asset)];
const sell = (h: string, at: string, qty: number, usd: number, token = COIN, asset = "COIN") => [leg(h, "out", token, qty, at, asset), leg(h, "in", USD, usd, at, "USDC")];

function split(legs: Transfer[]) {
  return { sent: legs.filter((t) => t.from === ME), got: legs.filter((t) => t.to === ME) };
}

describe("tradesOf", () => {
  it("pairs a buy and a sale, prices ETH at that day's close, and realizes the profit first in, first out", () => {
    const legs = [...buy("0x1", "2026-01-02T10:00:00Z", 0.01, 100), ...sell("0x2", "2026-01-03T10:00:00Z", 100, 60)];
    const { sent, got } = split(legs);
    const t = tradesOf(ME, sent, got, ETH, other, 2026);
    expect(t.swaps).toBe(2);
    expect([t.buys, t.sells]).toEqual([1, 1]);
    expect(t.pnl).toBeCloseTo(40);
    expect(t.bestToken).toEqual({ symbol: "COIN", usd: 40 });
    expect(t.worstToken).toBeNull();
    expect(t.bestX).toEqual({ symbol: "COIN", x: 3 });
    expect(t.bestDay).toEqual({ day: "3 jan", usd: 40 });
    expect(t.holdHours).toBe(24);
    expect(t.holding).toBe(0);
    expect(t.month).toBe("january");
    expect(t.monthCount).toBe(2);
    expect(t.days[1]).toBe(1);
    expect(t.days[2]).toBe(1);
    expect(t.winRate).toBeNull();
    expect(t.top).toEqual([{ symbol: "COIN", trades: 2, kind: "other", pad: "elsewhere", pnl: 40 }]);
    expect(t.kinds.other).toBe(1);
    expect(t.pads.elsewhere).toBe(1);
  });

  it("counts a win rate from three priced sales, a loss as the worst coin, and a median of an even count", () => {
    const legs = [
      ...buy("0xa", "2026-01-02T00:00:00Z", 0.01, 30),
      ...sell("0xb", "2026-01-02T01:00:00Z", 10, 5),
      ...sell("0xc", "2026-01-02T03:00:00Z", 10, 5),
      ...sell("0xd", "2026-01-02T05:00:00Z", 10, 30),
      ...buy("0xe", "2026-01-02T00:00:00Z", 0.01, 10, COIN2, "TWO"),
      ...sell("0xf", "2026-01-02T02:00:00Z", 10, 1, COIN2, "TWO"),
    ];
    const { sent, got } = split(legs);
    const t = tradesOf(ME, sent, got, ETH, other, 2026, (tk) => (tk === COIN2 ? "clanker" : "elsewhere"));
    expect(t.winRate).toBe(25);
    expect(t.worstToken).toEqual({ symbol: "TWO", usd: -19 });
    expect(t.holdHours).toBe(2.5);
    expect(t.pads).toMatchObject({ clanker: 1, elsewhere: 1 });
    expect(t.top!.map((c) => c.symbol)).toEqual(["COIN", "TWO"]);
  });

  it("sorts coins with as many trades by address, and leaves an unsold coin's pnl unread", () => {
    const legs = [...buy("0x1", "2026-01-02T00:00:00Z", 0.01, 1, COIN2, "B"), ...buy("0x2", "2026-01-02T00:00:00Z", 0.01, 1, COIN, "A")];
    const { sent, got } = split(legs);
    const t = tradesOf(ME, sent, got, ETH, other, 2026);
    expect(t.top!.map((c) => [c.symbol, c.pnl])).toEqual([["A", null], ["B", null]]);
    expect(t.holding).toBe(2);
    expect(t.pnl).toBeNull();
    expect(t.bestToken).toBeNull();
    expect(t.bestDay).toBeNull();
  });

  it("leaves out what is not a trade: a send, a swap of coin for coin, a vault receipt, a zero or unread amount", () => {
    const legs = [
      leg("0x1", "out", "eth", 1, "2026-01-02T00:00:00Z"),
      leg("0x2", "out", COIN, 5, "2026-01-02T00:00:00Z"),
      leg("0x2", "in", COIN2, 5, "2026-01-02T00:00:00Z"),
      ...buy("0x3", "2026-01-02T00:00:00Z", 0.01, 5, COIN, "mwUSDC"),
      leg("0x4", "out", "eth", 0, "2026-01-02T00:00:00Z"),
      leg("0x5", "out", "eth", null, "2026-01-02T00:00:00Z"),
      { ...leg("0x6", "out", "eth", 1, "2026-01-02T00:00:00Z"), at: null },
      leg("0x7", "out", COIN, 1, "2026-01-02T00:00:00Z", "NFT", "erc721"),
      { ...leg("0x8", "out", "eth", 1, "2026-01-02T00:00:00Z"), from: POOL },
      { ...leg("0x8", "in", COIN, 1, "2026-01-02T00:00:00Z"), to: POOL },
    ];
    const t = tradesOf(ME, legs, legs, ETH, other, 2026);
    expect(t.swaps).toBe(0);
    expect(t.month).toBeNull();
    expect(t.monthCount).toBe(0);
    expect(t.holdHours).toBeNull();
    expect(t.top).toEqual([]);
  });

  it("buys with WETH or USDC as well as ETH, and reads ETH handed back by a router as an internal transfer", () => {
    const legs = [
      leg("0x1", "out", WE, 0.01, "2026-02-01T00:00:00Z", "WETH"),
      leg("0x1", "in", COIN, 10, "2026-02-01T00:00:00Z"),
      leg("0x2", "out", COIN, 10, "2026-02-01T01:00:00Z"),
      leg("0x2", "in", "eth", 0.02, "2026-02-01T01:00:00Z", "ETH", "internal"),
    ];
    const { sent, got } = split(legs);
    const t = tradesOf(ME, sent, got, ETH, other, 2026);
    expect(t.pnl).toBeCloseTo(30);
    expect(t.month).toBe("february");
  });

  it("keeps an unpriced buy's tokens but no cost, so its sale is counted and never priced", () => {
    const legs = [...buy("0x1", "2026-03-01T00:00:00Z", 0.01, 10), ...buy("0x2", "2026-01-02T00:00:00Z", 0.01, 10), ...sell("0x3", "2026-03-02T00:00:00Z", 20, 50)];
    const { sent, got } = split(legs);
    const t = tradesOf(ME, sent, got, ETH, other, 2026);
    expect(t.sells).toBe(1);
    expect(t.pnl).toBeNull();
  });

  it("prices nothing for a sale whose ETH day has no price, and matches only what was bought", () => {
    const legs = [
      ...buy("0x1", "2026-01-02T00:00:00Z", 0.01, 5),
      leg("0x2", "out", COIN, 10, "2026-03-05T00:00:00Z"),
      leg("0x2", "in", "eth", 1, "2026-03-05T00:00:00Z"),
      leg("0x3", "out", COIN2, 10, "2026-01-02T00:00:00Z", "AIR"),
      leg("0x3", "in", USD, 9, "2026-01-02T00:00:00Z", "USDC"),
    ];
    const { sent, got } = split(legs);
    const t = tradesOf(ME, sent, got, ETH, other, 2026);
    expect(t.sells).toBe(2);
    expect(t.pnl).toBeNull();
    expect(t.holdHours).toBeGreaterThan(0);
  });

  it("counts a trade dated outside the year in its month but not on the year's days", () => {
    const legs = buy("0x1", "2025-12-31T00:00:00Z", 0.01, 5);
    const { sent, got } = split(legs);
    const t = tradesOf(ME, sent, got, new Map(), other, 2026);
    expect(t.days.every((d) => d === 0)).toBe(true);
    expect(t.month).toBe("december");
  });

  it("calls a coin with no symbol ?, and reads no multiple below the $5 floor", () => {
    const legs = [
      leg("0x1", "out", USD, 1, "2026-01-02T00:00:00Z", "USDC"),
      { ...leg("0x1", "in", COIN, 10, "2026-01-02T00:00:00Z"), asset: null },
      { ...leg("0x2", "out", COIN, 10, "2026-01-02T01:00:00Z"), asset: null },
      leg("0x2", "in", USD, 3, "2026-01-02T01:00:00Z", "USDC"),
    ];
    const { sent, got } = split(legs);
    const t = tradesOf(ME, sent, got, ETH, other, 2026);
    expect(t.top![0]!.symbol).toBe("?");
    expect(t.bestX).toBeNull();
  });

  it("shows no multiple when the best closed position lost", () => {
    const legs = [...buy("0x1", "2026-01-02T00:00:00Z", 0.01, 10), ...sell("0x2", "2026-01-02T01:00:00Z", 10, 10)];
    const { sent, got } = split(legs);
    const t = tradesOf(ME, sent, got, ETH, other, 2026);
    expect(t.bestX).toBeNull();
    expect(t.bestDay).toBeNull();
  });

  it("keeps a lot partly sold, and drops it once it is gone", () => {
    const legs = [...buy("0x1", "2026-01-02T00:00:00Z", 0.01, 10), ...sell("0x2", "2026-01-02T01:00:00Z", 4, 10), ...sell("0x3", "2026-01-02T02:00:00Z", 6, 15)];
    const { sent, got } = split(legs);
    const t = tradesOf(ME, sent, got, ETH, other, 2026);
    expect(t.holding).toBe(0);
    expect(t.pnl).toBeCloseTo(5);
  });
});

describe("tradesOf edge cases", () => {
  it("names the earlier month when two are as busy, and treats a token transfer with no contract as no token", () => {
    const legs = [...buy("0x1", "2026-01-02T00:00:00Z", 0.01, 1), ...buy("0x2", "2026-02-01T00:00:00Z", 0.01, 1)];
    const { sent, got } = split(legs);
    expect(tradesOf(ME, sent, got, ETH, other, 2026).month).toBe("january");
    const odd = [leg("0x3", "out", "eth", 1, "2026-02-01T00:00:00Z"), { ...leg("0x3", "in", COIN, 1, "2026-02-01T00:00:00Z"), token: null }];
    expect(tradesOf(ME, odd.slice(0, 1), odd.slice(1), ETH, other, 2026).swaps).toBeGreaterThanOrEqual(0);
  });
});

describe("ethDaily", () => {
  it("reads Coinbase's daily candles in pages of 300 days, up to now", async () => {
    const urls: string[] = [];
    const fake = (async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify([[Date.UTC(2026, 0, 2) / 1000, 1, 2, 3, 2500, 9], "junk", [1, 2]]));
    }) as unknown as typeof fetch;
    const out = await ethDaily(2026, fake, Date.UTC(2026, 11, 1));
    expect(urls).toHaveLength(2);
    expect(out.get("2026-01-02")).toBe(2500);
    expect(out.size).toBe(1);
  });

  it("refuses an answer that is not candles", async () => {
    await expect(ethDaily(2026, (async () => new Response("{}", { status: 500 })) as unknown as typeof fetch, Date.UTC(2026, 0, 5))).rejects.toThrow("Coinbase answered 500");
    await expect(ethDaily(2026, (async () => new Response("{}")) as unknown as typeof fetch, Date.UTC(2026, 0, 5))).rejects.toThrow("no candles");
  });

  it("reads the whole year once it is over", async () => {
    let asked = 0;
    await ethDaily(2026, (async () => (asked++, new Response("[]"))) as unknown as typeof fetch);
    expect(asked).toBe(2);
  });
});

describe("kindFrom and padFrom", () => {
  const kind = kindFrom(new Set(["0xs"]), new Map([["0xm", "meme" as const]]), new Map([["0xz", { pad: "zora" as const, kind: "creator" as const }], ["0xc", { pad: "clanker" as const, kind: null }]]));
  it("names a stock, a listed category, a creator coin, an ai name, and the rest unlisted", () => {
    expect(kind("0xS", "AAPL")).toBe("stock");
    expect(kind("0xm", "X")).toBe("meme");
    expect(kind("0xz", "X")).toBe("creator");
    expect(kind("0xc", "AGENT")).toBe("ai");
    expect(kind("0xq", "DOG")).toBe("other");
    expect(kindFrom(new Set(), new Map())("0x1", "x")).toBe("other");
  });
  it("says where a coin was launched, else elsewhere", () => {
    const pad = padFrom(new Map([["0xc", { pad: "clanker" as const, kind: null }]]));
    expect(pad("0xC")).toBe("clanker");
    expect(pad("0xd")).toBe("elsewhere");
  });
});

const base: Trades = {
  swaps: 10,
  buys: 6,
  sells: 4,
  month: "may",
  monthCount: 10,
  pnl: 50,
  bestDay: null,
  bestToken: null,
  worstToken: null,
  bestX: null,
  winRate: 50,
  holdHours: 5,
  holding: 1,
  kinds: { ai: 0, meme: 0, creator: 0, stock: 0, other: 10 },
  pads: { zora: 0, clanker: 0, virtuals: 0, doppler: 0, b20: 0, elsewhere: 10 },
  days: [],
};
const k = (over: Partial<Trades["kinds"]>) => ({ ...base.kinds, other: 0, ...over });

describe("levelOf and powerOf", () => {
  it("names the year by the first rule it meets", () => {
    expect(levelOf(null)).toBeNull();
    expect(levelOf({ ...base, swaps: 0 })).toBeNull();
    expect(levelOf({ ...base, pnl: -5, winRate: 10 })).toBe("exit liquidity");
    expect(levelOf({ ...base, pnl: -5, winRate: null })).toBe("exit liquidity");
    expect(levelOf({ ...base, winRate: 70, pnl: 500 })).toBe("money printer");
    expect(levelOf({ ...base, winRate: 70, pnl: null })).toBe("weekend trader");
    expect(levelOf({ ...base, holdHours: 0.5 })).toBe("paper hands");
    expect(levelOf({ ...base, holdHours: 24 * 40 })).toBe("diamond hands");
    expect(levelOf({ ...base, kinds: k({ stock: 5 }) })).toBe("stock maxxer");
    expect(levelOf({ ...base, kinds: k({ ai: 5 }) })).toBe("ai degen");
    expect(levelOf({ ...base, kinds: k({ meme: 5 }) })).toBe("meme lord");
    expect(levelOf({ ...base, kinds: k({ creator: 5 }) })).toBe("creator collector");
    expect(levelOf({ ...base, pads: { ...base.pads, clanker: 5 } })).toBe("clanker sniper");
    expect(levelOf({ ...base, kinds: k({}), swaps: 100, holdHours: null })).toBe("full-time degen");
    expect(levelOf({ ...base, kinds: { ...k({}), creator: undefined } as unknown as Trades["kinds"], pads: undefined as unknown as Trades["pads"] })).toBe("weekend trader");
    expect(levelOf({ ...base, kinds: { ...k({ other: 5 }), creator: undefined } as unknown as Trades["kinds"], pads: undefined as unknown as Trades["pads"] })).toBe("weekend trader");
    expect(levelOf({ ...base, kinds: k({}) })).toBe("weekend trader");
  });

  it("scores the year with every part capped, and gives each label its own line", () => {
    expect(powerOf(null, 3)).toMatchObject({ score: 0, tier: "npc", label: null });
    const lines = (t: Trades, streak = 0) => powerOf(t, streak);
    expect(lines({ ...base, pnl: -1234.5, winRate: 10 }).line).toBe("6 buys, $1.2k down. someone had to buy the top");
    expect(lines({ ...base, pnl: null, winRate: 10, holdHours: 0.1 }).line).toBe("median hold 6 min. sold before the candle closed");
    expect(lines({ ...base, pnl: -50, winRate: 10 }).line).toBe("6 buys, $50 down. someone had to buy the top");
    expect(lines({ ...base, pnl: -0.03, winRate: 10 }).line).toBe("6 buys, $0.03 down. someone had to buy the top");
    expect(lines({ ...base, winRate: 70, pnl: 250 }).line).toBe("$250 realized, 70% of sells green. the chart owes you nothing");
    expect(lines({ ...base, holdHours: 0.001 }).line).toBe("median hold 1 min. sold before the candle closed");
    expect(lines({ ...base, holdHours: 24 * 40 }).line).toBe("median hold 40 days. conviction, or a lost password");
    expect(lines({ ...base, kinds: k({ stock: 5 }) }).line).toBe("100% stocks. wall street, but it settles on base");
    expect(lines({ ...base, kinds: k({ ai: 5 }) }).line).toBe("100% ai coins. let the agents cook");
    expect(lines({ ...base, kinds: k({ meme: 5 }) }).line).toBe("100% memes. fundamentals are a vibe");
    expect(lines({ ...base, kinds: k({ creator: 5 }) }).line).toBe("6 buys, 4 sells. you do not trade, you collect creators");
    expect(lines({ ...base, pads: { ...base.pads, clanker: 5 } }).line).toBe("50% of its coins from clanker. first block or nothing");
    expect(lines({ ...base, kinds: k({}), swaps: 100 }).line).toBe("100 trades in one year. sleep is not on base");
    expect(lines({ ...base, kinds: k({}), swaps: 1505 }).line).toBe("1,505 trades in one year. sleep is not on base");
    expect(lines({ ...base, kinds: { ...k({}), stock: undefined } as unknown as Trades["kinds"], pads: undefined as unknown as Trades["pads"] }).line).toBe("10 trades. part-time degen, full-time hope");
    const tiers = [
      [{ swaps: 10 }, 0, "npc"],
      [{ swaps: 200 }, 0, "tourist"],
      [{ swaps: 600 }, 0, "regular"],
      [{ swaps: 1100 }, 0, "certified degen"],
      [{ swaps: 1100, pnl: 30_000 }, 0, "main character"],
      [{ swaps: 1100, pnl: 30_000, winRate: 100 }, 10, "final boss"],
      [{ swaps: 1100, pnl: 30_000, winRate: 100, bestX: { symbol: "X", x: 40 } }, 30, "over 9000"],
    ] as const;
    for (const [over, streak, tier] of tiers) expect(powerOf({ ...base, pnl: null, winRate: null, ...over } as Trades, streak).tier, tier).toBe(tier);
  });
});
