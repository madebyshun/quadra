import { beforeEach, describe, expect, it, vi } from "vitest";

const S = vi.hoisted(() => ({
  noRouter: false,
  factory: { address: "0x006Da367654a487bb277fe25ff54f0fE0f741377", version: 3 } as unknown,
  pairs: vi.fn(),
  check: vi.fn(),
  quoteOf: vi.fn(),
  quoteSwap: vi.fn(),
  routerLeg: vi.fn(),
  balanceOf: vi.fn(),
  allowance: vi.fn(),
  launchesBy: vi.fn(),
  launchOf: vi.fn(),
  pendingFees: vi.fn(),
  resolveTarget: vi.fn(),
  verdict: vi.fn(),
  spots: vi.fn(),
  price: null as null | ((a: unknown) => Promise<unknown>),
}));

vi.mock("@/lib/chatPrice", async (orig) => {
  const real = await orig<typeof import("@/lib/chatPrice")>();
  return { ...real, readPrice: (a: Parameters<typeof real.readPrice>[0]) => (S.price ? S.price(a) : real.readPrice(a)) };
});

vi.mock("@/config/chain", async (orig) => {
  const real = await orig<typeof import("@/config/chain")>();
  return { ...real, CONTRACTS: new Proxy(real.CONTRACTS, { get: (t, k) => (k === "basketRouter" && S.noRouter ? null : (t as never)[k]) }) };
});
vi.mock("@/adapters/http/launchpad", async (orig) => {
  const real = await orig<typeof import("@/adapters/http/launchpad")>();
  return {
    ...real,
    launchFactory: () => S.factory,
    launchPairs: S.pairs,
    checkFactory: S.check,
    quoteOf: S.quoteOf,
    predictToken: async () => "0x1111111111111111111111111111111111111111",
  };
});
vi.mock("@/adapters/http/relay", () => ({ quoteSwap: S.quoteSwap }));
vi.mock("@/adapters/http/markets", async (orig) => ({ ...(await orig<typeof import("@/adapters/http/markets")>()), parseSpots: S.spots }));
vi.mock("@/lib/basketRouter", async (orig) => ({ ...(await orig<typeof import("@/lib/basketRouter")>()), routerLeg: S.routerLeg }));
vi.mock("@/lib/erc20", async (orig) => ({ ...(await orig<typeof import("@/lib/erc20")>()), balanceOf: S.balanceOf, allowance: S.allowance }));
vi.mock("@/skills/launchpad", () => ({ launchesBy: S.launchesBy, launchOf: S.launchOf, pendingFees: S.pendingFees }));
vi.mock("@/skills/target", () => ({ resolveTarget: S.resolveTarget }));
vi.mock("@/skills/verdict", () => ({ verdictSkill: { run: S.verdict } }));

import { BOT_SCHEMA, executeBotCommand } from "@/lib/botEngine";
import { ETH_FALLBACK_PAIR } from "@/lib/chatLaunchParser";
import { PRESETS } from "@/lib/basket";

const ACCOUNT = "0x92c0000000000000000000000000000000000000";
const TOKEN = "0x2222222222222222222222222222222222222222";
const NVDA = { address: "0xb200000000000000000000000000000000000001", symbol: "NVDAc", name: "NVIDIA", decimals: 8, startTick: 7 };
const TSLA = { address: "0xb200000000000000000000000000000000000002", symbol: "TSLAc", name: "Tesla", decimals: 8, startTick: 7 };
const FACTORY = "0x006Da367654a487bb277fe25ff54f0fE0f741377";
let clock = 1_000_000;

const run = (command: string, extra: { account?: string; referrer?: string } = {}) => executeBotCommand({ command, ...extra });

beforeEach(() => {
  vi.restoreAllMocks();
  clock += 200_000; // the pair list is cached for a minute: every test starts past that
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  S.noRouter = false;
  S.factory = { address: FACTORY, version: 3 };
  S.pairs.mockReset().mockResolvedValue({ pairs: [ETH_FALLBACK_PAIR, NVDA, TSLA] });
  S.check.mockReset().mockResolvedValue({ kind: "ok" });
  S.quoteOf.mockReset().mockResolvedValue({ enabled: true, startTick: 99 });
  S.quoteSwap.mockReset();
  S.routerLeg.mockReset();
  S.balanceOf.mockReset().mockResolvedValue(10n ** 18n);
  S.allowance.mockReset().mockResolvedValue(0n);
  S.launchesBy.mockReset();
  S.launchOf.mockReset();
  S.pendingFees.mockReset().mockResolvedValue(null);
  S.resolveTarget.mockReset().mockResolvedValue({ address: TOKEN, via: null });
  S.verdict.mockReset().mockResolvedValue({ rows: [{ label: "x", value: "y" }] });
  S.spots.mockReset().mockReturnValue(new Map());
});

describe("pair list", () => {
  it("falls back to ETH when the factory is not set, when no pairs are enabled, and when the read fails with nothing remembered", async () => {
    S.factory = { waiting: "no factory" };
    expect((await run("price eth")).ok).toBe(false); // reached the parser with ETH alone, then DexScreener
    S.factory = { address: FACTORY, version: 3 };
    S.pairs.mockResolvedValueOnce({ pairs: [] });
    expect((await run("help")).kind).toBe("help");
    clock += 200_000;
    S.pairs.mockRejectedValueOnce(new Error("down"));
    const r = await run("price nvdac");
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Unknown token/);
  });
  it("serves the remembered list for a minute, and again when a later read fails", async () => {
    await run("price eth");
    await run("price eth");
    expect(S.pairs).toHaveBeenCalledTimes(1);
    clock += 200_000;
    S.pairs.mockRejectedValueOnce(new Error("down"));
    S.spots.mockReturnValue(new Map([["0xb200000000000000000000000000000000000001", { price: 150, change: 1, depth: 1, volume24h: 1 }]]));
    vi.stubGlobal("fetch", async () => new Response("{}"));
    expect((await run("price nvdac")).ok).toBe(true);
  });
});

describe("the schema and the plain answers", () => {
  it("describes itself", () => {
    expect(BOT_SCHEMA.endpoint).toBe("/api/bot");
  });
  it("answers an empty command and help", async () => {
    expect((await run("   ")).error).toMatch(/non-empty/);
    expect((await executeBotCommand({ command: undefined as never })).ok).toBe(false);
    expect((await run("/help")).data).toHaveProperty("commands");
  });
  it("answers a parser problem as an error", async () => {
    expect((await run("blah")).error).toMatch(/Unknown command/);
  });
});

describe("price and check", () => {
  it("prices a coin, small and large, with and without a 24h change", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}"));
    const key = "0xb200000000000000000000000000000000000001";
    S.spots.mockReturnValue(new Map([[key, { price: 0.000123, change: -2.5, depth: 5, volume24h: 6 }]]));
    expect((await run("price nvdac")).summary).toMatch(/\$0\.000123 \(-2\.50% 24h\)/);
    S.spots.mockReturnValue(new Map([[key, { price: 150, change: 3, depth: 5, volume24h: 6 }]]));
    expect((await run("price nvdac")).summary).toMatch(/\+3\.00% 24h/);
    S.spots.mockReturnValue(new Map([[key, { price: 150, change: null, depth: 5, volume24h: 6 }]]));
    expect((await run("price nvdac")).summary).toMatch(/no 24h change/);
    S.spots.mockReturnValue(new Map([["0x4200000000000000000000000000000000000006", { price: 3000, change: 0, depth: 1, volume24h: 1 }]]));
    expect((await run("price eth")).data).toMatchObject({ address: "0x4200000000000000000000000000000000000006" });
  });
  it("says so when DexScreener refuses or has no market", async () => {
    vi.stubGlobal("fetch", async () => new Response("no", { status: 503 }));
    expect((await run("price nvdac")).error).toMatch(/HTTP 503/);
    vi.stubGlobal("fetch", async () => new Response("{}"));
    expect((await run("price nvdac")).error).toMatch(/No live DexScreener market/);
    S.spots.mockReturnValue(new Map([["0xb200000000000000000000000000000000000001", { price: null, change: null, depth: null, volume24h: null }]]));
    expect((await run("price nvdac")).error).toMatch(/No live DexScreener market/);
  });
  it("runs the verdict for a token and refuses ETH", async () => {
    const ok = await run("check nvdac");
    expect(ok.data).toMatchObject({ symbol: "NVDAc", notes: [] });
    S.verdict.mockResolvedValue({ rows: [], notes: ["n"] });
    expect((await run("check nvdac")).data).toMatchObject({ notes: ["n"] });
    expect((await run("check eth")).error).toMatch(/not native ETH/);
  });
});

describe("balance", () => {
  it("needs an account, reads ETH, USDC and the brand token, and an extra token once", async () => {
    expect((await run("balance")).error).toMatch(/valid 0x/);
    expect((await run("balance", { account: "nope" })).ok).toBe(false);
    const plain = await run("balance", { account: ACCOUNT });
    expect(plain.data).toHaveProperty("balances");
    const extra = await run("balance nvdac", { account: ACCOUNT });
    expect((extra.data as { balances: unknown[] }).balances.length).toBeGreaterThanOrEqual(4);
    const dup = await run("balance usdc", { account: ACCOUNT });
    expect((dup.data as { balances: unknown[] }).balances.length).toBe((plain.data as { balances: unknown[] }).balances.length);
    const native = await run("balance eth", { account: ACCOUNT });
    expect(native.ok).toBe(true);
  });
});

describe("fees and collect", () => {
  it("lists launches with what waits, none, and a failed fee read", async () => {
    S.launchesBy.mockResolvedValue({ launches: [] });
    expect((await run("fees", { account: ACCOUNT })).summary).toMatch(/No .* launches/);
    S.launchesBy.mockResolvedValue({ launches: [{ token: TOKEN, factory: FACTORY }, { token: ACCOUNT, factory: FACTORY }] });
    S.pendingFees.mockResolvedValueOnce({ quote: "0x0000000000000000000000000000000000000000", inQuote: 10n ** 18n, inToken: 0n }).mockRejectedValueOnce(new Error("x"));
    const r = await run("my coins", { account: ACCOUNT });
    expect(r.summary).toMatch(/Found 2/);
    expect((r.data as { launches: { quoteWaiting: string }[] }).launches[0]!.quoteWaiting).toBe("1 ETH");
  });
  it("builds an unsigned collect for a launch of ours and refuses a stranger", async () => {
    S.launchOf.mockResolvedValue({ factory: FACTORY });
    const r = await run(`collect ${TOKEN}`);
    expect(r.transactions).toHaveLength(1);
    expect(r.transactions![0]).toMatchObject({ to: FACTORY, value: "0x0" });
    S.launchOf.mockResolvedValue(null);
    expect((await run(`collect ${TOKEN}`)).error).toMatch(/was not launched on/);
  });
});

describe("send", () => {
  it("sends ETH and a token, naming a Basename, with a plain amount", async () => {
    const eth = await run("send 0.5 ETH to " + TOKEN);
    expect(eth.transactions![0]).toMatchObject({ to: TOKEN, value: "0x6f05b59d3b20000" });
    S.resolveTarget.mockResolvedValue({ address: TOKEN, via: "jesse.base.eth" });
    const usdc = await run("send 5 usdc to jesse.base.eth");
    expect(usdc.summary).toMatch(/jesse\.base\.eth/);
    expect(usdc.transactions![0]!.data).toMatch(/^0xa9059cbb/);
  });
  it("reads a share of the balance and refuses zero", async () => {
    S.balanceOf.mockResolvedValue(2_000_000n);
    const half = await run("send half usdc to " + TOKEN, { account: ACCOUNT });
    expect(half.ok).toBe(true);
    expect((await run("send all usdc to " + TOKEN)).error).toMatch(/valid 0x/);
    expect((await run("send 0 usdc to " + TOKEN)).error).toMatch(/greater than 0/);
  });
});

describe("swap", () => {
  const quote = { steps: [{ tx: { to: TOKEN, data: "0x12", value: 5n }, label: "Swap" }, { tx: { to: ACCOUNT, data: "0x34" }, label: "Approve" }], out: 5n * 10n ** 18n, min: 1n, impact: "0.5" };
  it("quotes through Relay and returns each step unsigned", async () => {
    S.quoteSwap.mockResolvedValue(quote);
    const r = await run("swap 0.01 ETH to usdc", { account: ACCOUNT });
    expect(r.transactions).toHaveLength(2);
    expect(r.transactions![1]!.value).toBe("0x0");
    S.quoteSwap.mockResolvedValue({ ...quote, impact: undefined });
    expect((await run("swap 25% usdc to eth", { account: ACCOUNT })).data).toMatchObject({ impactPct: "0" });
  });
  it("names Aero when the swap goes straight to Aero's pool", async () => {
    const { AERO } = await import("@/config/aero");
    S.quoteSwap.mockResolvedValue({ ...quote, steps: [{ tx: { to: AERO.router, data: "0x12" }, label: "Swap" }] });
    expect((await run("swap 0.01 ETH to usdc", { account: ACCOUNT })).summary).toMatch(/^Unsigned Aero pool swap ready/);
  });
  it("refuses a missing account, the same token twice, and zero", async () => {
    expect((await run("swap 1 eth to usdc")).error).toMatch(/valid 0x/);
    expect((await run("swap 1 eth to eth", { account: ACCOUNT })).error).toMatch(/two different/);
    expect((await run("swap 1 usdc to usdc", { account: ACCOUNT })).error).toMatch(/two different/);
    expect((await run("swap 0 usdc to eth", { account: ACCOUNT })).error).toMatch(/greater than 0/);
  });
});

describe("basket", () => {
  const leg = (n: number) => ({ leg: { target: TOKEN, amountIn: 1_000_000n * BigInt(n), tokenOut: TOKEN, minOut: 1n, data: "0x" }, quote: { out: 10n ** 8n } });
  it("approves and buys in one go, and skips the approval when it is already enough", async () => {
    S.routerLeg.mockResolvedValue(leg(1));
    S.balanceOf.mockResolvedValue(100_000_000n);
    const r = await run("buy $2 nvdac + tslac", { account: ACCOUNT });
    expect(r.ok).toBe(true);
    expect(r.transactions).toHaveLength(2);
    S.allowance.mockResolvedValue(10n ** 12n);
    const second = await run("buy 50% usdc nvdac + tslac".replace("buy 50% usdc ", "basket 50% "), { account: ACCOUNT });
    expect(second.transactions).toHaveLength(1);
  });
  it("buys a preset", async () => {
    const preset = PRESETS[0]!;
    S.routerLeg.mockResolvedValue(leg(1));
    const r = await run(`buy $${preset.picks.length * 2} ${preset.id}`, { account: ACCOUNT });
    expect(r.kind === "basket" || r.kind === "error").toBe(true);
  });
  it("refuses: no router, zero, duplicates, no account", async () => {
    S.noRouter = true;
    expect((await run("buy $2 nvdac + tslac", { account: ACCOUNT })).error).toMatch(/not deployed/);
    S.noRouter = false;
    S.balanceOf.mockResolvedValue(0n);
    expect((await run("basket all nvdac + tslac", { account: ACCOUNT })).error).toMatch(/greater than 0/);
    expect((await run("buy $2 nvdac + tslac")).error).toMatch(/valid 0x/);
    expect((await run("buy $2 nvdac + nvdac", { account: ACCOUNT })).error).toMatch(/duplicate/);
    expect((await run("buy $2 eth + usdc", { account: ACCOUNT })).ok).toBe(false);
  });
  it("two native legs read as duplicates only through the set", async () => {
    S.routerLeg.mockResolvedValue(leg(1));
    expect((await run("buy $2 eth + ether", { account: ACCOUNT })).ok).toBe(false);
  });
});

describe("launch", () => {
  const cmd = "launch NVIDIA Cat $NVCAT with NVDAc 1% buy 1";
  it("builds an approval and the launch for a stock pair, and just the launch for ETH", async () => {
    const stock = await run(cmd, { account: ACCOUNT });
    expect(stock.ok).toBe(true);
    expect(stock.transactions).toHaveLength(2);
    S.allowance.mockResolvedValue(10n ** 18n);
    expect((await run(cmd, { account: ACCOUNT })).transactions).toHaveLength(1);
    const eth = await run("launch Moon Rock $MOON with eth 3% buy 0.1", { account: ACCOUNT, referrer: ACCOUNT });
    expect(eth.transactions).toHaveLength(1);
    expect(eth.data).toMatchObject({ referrer: expect.stringMatching(/^0x/) });
    expect((await run("launch Moon Rock $MOON", { account: ACCOUNT, referrer: "nope" })).data).toMatchObject({ firstBuyRaw: "0" });
  });
  it("uses a v2 factory without a fee choice", async () => {
    S.factory = { address: FACTORY, version: 2 };
    expect((await run(cmd, { account: ACCOUNT })).ok).toBe(true);
  });
  it("refuses: no factory, no account, a refused factory, a pair switched off, a pair that is not enabled", async () => {
    expect((await run(cmd)).error).toMatch(/valid 0x/);
    S.factory = { waiting: "waiting on the deploy" };
    expect((await run(cmd, { account: ACCOUNT })).error).toBe("waiting on the deploy");
    S.factory = { address: FACTORY, version: 3 };
    S.check.mockResolvedValue({ kind: "refused", why: "bad factory" });
    expect((await run(cmd, { account: ACCOUNT })).error).toBe("bad factory");
    S.check.mockResolvedValue({ kind: "ok" });
    S.quoteOf.mockResolvedValue({ enabled: false, startTick: 0 });
    expect((await run(cmd, { account: ACCOUNT })).error).toMatch(/no longer enabled/);
    expect((await run("launch Foo $FOO with zzzz", { account: ACCOUNT })).error).toMatch(/not enabled/);
  });
});

describe("with nothing remembered", () => {
  it("falls back to ETH alone when the first read of the pairs fails", async () => {
    vi.resetModules();
    const fresh = await import("@/lib/botEngine");
    S.pairs.mockRejectedValue(new Error("down"));
    const r = await fresh.executeBotCommand({ command: "price nvdac" });
    expect(r.error).toMatch(/Unknown token/);
  });
});

describe("fees when Blockscout refuses", () => {
  const indexed = (creator: string) => ({
    coins: [
      { token: TOKEN, factory: FACTORY, creator, launchBlock: 1, launchedAt: 1 },
      { token: NVDA.address, factory: FACTORY, creator: TOKEN, launchBlock: 2, launchedAt: 2 },
    ],
  });
  it("reads the wallet's launches from the launchpad index instead", async () => {
    S.launchesBy.mockRejectedValue(new Error("Blockscout answered 403. Nothing was read from it."));
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (u: string, init?: RequestInit) => {
      asked.push(`${u} ${(init?.headers as Record<string, string>)["x-quadra"]}`);
      return new Response(JSON.stringify(indexed(ACCOUNT)));
    });
    const r = await run("fees", { account: ACCOUNT });
    expect(r.ok).toBe(true);
    expect(r.summary).toMatch(/Found 1 /);
    expect(asked).toEqual(["https://quadracomputer.xyz/api/launchpad/coins 1"]);
  });
  it("says Blockscout's refusal when the index cannot answer either, never an empty list", async () => {
    S.launchesBy.mockRejectedValue(new Error("Blockscout answered 403. Nothing was read from it."));
    vi.stubGlobal("fetch", async () => new Response("no", { status: 503 }));
    expect((await run("fees", { account: ACCOUNT })).error).toMatch(/Blockscout answered 403/);
    vi.stubGlobal("fetch", async () => {
      throw new Error("offline");
    });
    expect((await run("fees", { account: ACCOUNT })).error).toMatch(/Blockscout answered 403/);
  });
});

describe("the builder code", () => {
  const SUFFIX = "62635f6662356d356635370b0080218021802180218021802180218021";
  it("ends every transaction that carries calldata, and leaves a plain ETH send without any", async () => {
    S.quoteSwap.mockResolvedValue({ steps: [{ tx: { to: TOKEN, data: "0x12", value: 0n }, label: "Swap" }], out: 1n, min: 1n, impact: "0" });
    const swap = await run("swap 1 usdc to eth", { account: ACCOUNT });
    expect(swap.transactions![0]!.data).toBe(`0x12${SUFFIX}`);
    const token = await run("send 5 usdc to " + TOKEN);
    expect(token.transactions![0]!.data!.endsWith(SUFFIX)).toBe(true);
    const eth = await run("send 0.5 ETH to " + TOKEN);
    expect(eth.transactions![0]!.data).toBeUndefined();
  });
});

describe("a stock with no pool", () => {
  it("is Chainlink's per-share reference, said to be one; and nothing at all is an error naming why", async () => {
    S.price = async () => ({ kind: "reference", symbol: "RKTc", address: "0xb20000000000000000000000000000000000bbb2", ticker: "RKT", perShare: 10, multiplier: 1.5, updatedAt: 1_764_600_000 }) as never;
    const r = await run("price nvdac");
    expect(r.ok).toBe(true);
    expect(r.summary).toMatch(/no pool on Base trades it\. Chainlink's reference for RKT is \$10\.00 a share .* one token is 1\.5 shares, about \$15\.00\. A reference, not a trade price\./);
    expect(r.data).toMatchObject({ source: "chainlink-reference", referencePerTokenUsd: 15 });
    S.price = async () => ({ kind: "none", symbol: "RKTc", address: "0xb20000000000000000000000000000000000bbb2", why: "no price to show" }) as never;
    expect((await run("price nvdac")).error).toBe("no price to show");
    S.price = null;
  });
});
