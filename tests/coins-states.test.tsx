import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * CoinsPanel's states that the captured-network tests in coins.test.tsx do not reach: the grid and list
 * cells for every kind of value, the index arriving empty, and a coin's page while its fee or its index
 * page is still being read. The data sources are replaced, so each state is set directly.
 */
const S = vi.hoisted(() => ({
  index: vi.fn(),
  logs: vi.fn(),
  launchOf: vi.fn(),
  pendingFees: vi.fn(),
  poolValue: vi.fn(),
  usd: vi.fn(),
  v3Fee: vi.fn(),
  markets: vi.fn(),
  chainToken: vi.fn(),
  page: "reading" as unknown,
  fee: { fee: 10_000, opening: null } as unknown,
  v3: "0x3333333333333333333333333333333333333333",
  v4: "0x4444444444444444444444444444444444444444",
  routes: vi.fn(),
  tabs: vi.fn((_: { feesTab: unknown }) => null),
  stub: () => null,
}));

vi.mock("@/adapters/http/indexer", async (orig) => ({ ...(await orig<typeof import("@/adapters/http/indexer")>()), launchpadCoins: S.index, launchpadCoinsThen: () => S.index() }));
vi.mock("@/skills/launchpad", async (orig) => ({
  ...(await orig<typeof import("@/skills/launchpad")>()),
  isV3: (f: string) => f.toLowerCase() === S.v3,
  isHooked: (f: string) => f.toLowerCase() === S.v3,
  isV4: (f: string) => f.toLowerCase() === S.v4,
  launchesBy: S.logs,
  launchOf: S.launchOf,
  pendingFees: S.pendingFees,
  poolValue: S.poolValue,
  sharedQuoteUsd: () => S.usd,
  v3FeeOf: S.v3Fee,
}));
vi.mock("@/skills/dexscreener", async (orig) => ({ ...(await orig<typeof import("@/skills/dexscreener")>()), marketsOf: S.markets }));
vi.mock("@/skills/chaintoken", () => ({ chainToken: S.chainToken }));
vi.mock("@/skills/blockscout", async (orig) => ({ ...(await orig<typeof import("@/skills/blockscout")>()), tokenInfo: async () => null }));
vi.mock("@/skills/liveSwaps", () => ({ recentCoinSwaps: async () => null }));
vi.mock("@/ui/WalletProvider", () => ({ useWalletSession: () => ({ wallet: null, signingProvider: () => ({}), connectInjected: vi.fn(), busy: false }) }));
vi.mock("@/features/openWindow", () => ({ useOpenWindow: () => null }));
vi.mock("@/features/panels/TokenPage", async (orig) => ({
  ...(await orig<typeof import("@/features/panels/TokenPage")>()),
  useCoinPage: () => S.page,
  useCoinFee: () => S.fee,
  useCoinReferrer: () => ({ referrer: null }),
  NewLaunches: S.stub,
  TokenChart: S.stub,
  TokenTabs: (p: { feesTab: unknown }) => S.tabs(p),
  TokenStats: S.stub,
  TokenInfo: S.stub,
  TokenPosition: S.stub,
  CoinMoves: S.stub,
  CreatorLaunches: S.stub,
  FeeLedger: S.stub,
  Disclosures: S.stub,
  TokenGuarantees: S.stub,
  TokenWarning: S.stub,
}));
vi.mock("@/features/panels/PoolTrade", () => ({ PoolTrade: S.stub }));
vi.mock("@/features/panels/CoinRewards", () => ({ CoinRewards: S.stub }));
vi.mock("@/features/panels/CoinRoutes", () => ({ CoinRoutes: S.routes }));
vi.mock("@/features/panels/CoinShare", () => ({ CoinShare: S.stub }));
vi.mock("@/features/panels/VerdictBadge", () => ({ VerdictBadge: S.stub }));
vi.mock("@/features/panels/PairExposure", () => ({ PairExposure: S.stub }));

import { CoinsPanel, mergeDiscoverLaunches, seededValueOf, type Listed } from "@/features/panels/CoinsPanel";
import type { IndexedCoin } from "@/adapters/http/indexer";

const FACTORY = "0x1111111111111111111111111111111111111111";
const ME = "0x92c0000000000000000000000000000000000000";
const tok = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;

function coin(n: number, over: Partial<IndexedCoin> = {}): IndexedCoin {
  return {
    token: tok(n), factory: FACTORY, creator: ME, poolId: `0x${"11".repeat(32)}`, launchBlock: 100 + n, launchedAt: 1_750_000_000 + n,
    launchTx: `0x${n.toString(16).padStart(64, "0")}`, name: `coin${n}`, symbol: `C${n}`, quote: null, quoteSymbol: null, quoteDecimals: null,
    feeBps: null, opening: null, referrer: null, routes: null, price: null, mcapInQuote: null, trades: 0, buys: 0, sells: 0, volume: 0, trades24h: 0,
    buys24h: 0, sells24h: 0, volume24h: 0, traders24h: 0, tradersPending24h: 0, firstTradeAt: null, lastTradeAt: null, ...over,
  } as IndexedCoin;
}
const market = (token: string, volume24h: number | null, buys: number) => ({
  base: token, volume24h, buys24h: buys, sells24h: 0, liquidityUsd: 1, change: { m5: null, h1: null, h6: null, h24: null },
});

const mount = (path: string) => render(<MemoryRouter initialEntries={[path]}><CoinsPanel /></MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  S.page = "reading";
  S.fee = { fee: 10_000, opening: null };
  S.index.mockResolvedValue({ coins: [], behind: 0 });
  S.logs.mockResolvedValue({ launches: [], complete: true });
  S.launchOf.mockResolvedValue({ factory: FACTORY, creator: ME, creatorRecipient: ME });
  S.pendingFees.mockResolvedValue(null);
  S.poolValue.mockRejectedValue(new Error("no pool"));
  S.usd.mockResolvedValue(2000);
  S.v3Fee.mockResolvedValue(null);
  S.markets.mockResolvedValue([]);
  S.chainToken.mockRejectedValue(new Error("no token"));
});

describe("pure helpers", () => {
  it("merges index and logs newest first, by block then by time, an unread one last", () => {
    const at = (s: number) => new Date(s * 1000);
    const a = { factory: FACTORY, token: tok(1), creator: ME, block: 5, at: at(10), tx: "0x1" } as Listed;
    const b = { ...a, token: tok(2), tx: "0x2", at: at(20) } as Listed;
    const c = { ...a, token: tok(3), tx: "0x3", block: undefined, at: undefined } as unknown as Listed;
    const d = { ...a, token: tok(4), tx: "0x4", at: undefined } as unknown as Listed;
    const e = { ...c, token: tok(5), tx: "0x5", at: at(1) } as unknown as Listed;
    const merged = mergeDiscoverLaunches([a, c], [b, d, e]).map((l) => l.token);
    expect(merged.slice(0, 3)).toEqual([tok(2), tok(1), tok(4)]);
    expect(merged.slice(3)).toEqual([tok(5), tok(3)]);
    expect(mergeDiscoverLaunches([c], [e]).map((l) => l.token)).toEqual([tok(5), tok(3)]);
  });
  it("seeds a pool value only from an index row that has all of it", () => {
    expect(seededValueOf(coin(1, { quote: tok(9), quoteSymbol: "ETH", quoteDecimals: 18, mcapInQuote: 3 }))).toEqual({ quote: tok(9), quoteSymbol: "ETH", quoteDecimals: 18, supplyInQuote: 3, quoteUsd: null });
    expect(seededValueOf(coin(1, { quote: tok(9), quoteSymbol: "ETH", quoteDecimals: 18, mcapInQuote: null }))).toBeNull();
    expect(seededValueOf(coin(1))).toBeNull();
  });
});

describe("the list's cells", () => {
  it("shows a big cap in the quote and in dollars, a v3 fee, an unread pool as a dash, and keeps a value whose dollar read failed", async () => {
    S.index.mockResolvedValue({
      behind: 0,
      coins: [
        coin(1, { quote: tok(9), quoteSymbol: "ETH", quoteDecimals: 18, mcapInQuote: 50_000, factory: S.v3, feeBps: 300 }),
        coin(2),
        coin(3, { quote: tok(8), quoteSymbol: "NVDAc", quoteDecimals: 8, mcapInQuote: 12 }),
      ],
    });
    S.usd.mockImplementation(async (q: string) => (q === tok(9) ? 2000 : Promise.reject(new Error("no price"))));
    mount("/?do=coins");
    const list = await screen.findByLabelText("Coins", { selector: "ul" });
    await waitFor(() => expect(list).toHaveTextContent(/\$100,000,000\.00/));
    expect(list).toHaveTextContent("50,000 ETH");
    expect(within(list).getByTitle(/Trading fee/)).toHaveTextContent("3%");
    const row = (n: number) => within(list).getByRole("button", { name: `Open ${tok(n)}` }).closest("li")!;
    await waitFor(() => expect(row(2)).toHaveTextContent("?"));
    expect(row(2)).toHaveTextContent("—");
    expect(row(3)).toHaveTextContent("12 NVDAc");
  });

  it("draws the grid's cards for a read value, an unread pool, a market with no volume and one trade", async () => {
    S.index.mockResolvedValue({ behind: 0, coins: [coin(1, { quote: tok(9), quoteSymbol: "ETH", quoteDecimals: 18, mcapInQuote: 2 }), coin(2)] });
    S.markets.mockResolvedValue([market(tok(1), null, 1)]);
    mount("/?do=coins&view=grid");
    const grid = await screen.findByLabelText("Coins", { selector: "ul" });
    await waitFor(() => expect(grid).toHaveTextContent("vol $0.00 · 1 trade"));
    await waitFor(() => expect(within(grid).getAllByRole("listitem")[1]).toHaveTextContent("?"));
    expect(grid.querySelector(".coins__card--official")).toBeNull();
  });

  it("shows the logs alone when the index answers with no coins, and a still-unread pair as dots", async () => {
    let release!: () => void;
    S.poolValue.mockReturnValue(new Promise((r) => (release = () => r(null))));
    S.logs.mockResolvedValue({ launches: [{ factory: FACTORY, token: tok(5), creator: ME, block: 1, at: new Date(), tx: "0x5" }], complete: false });
    mount("/?do=coins&view=grid");
    const grid = await screen.findByLabelText("Coins", { selector: "ul" });
    expect(grid).toHaveTextContent("…");
    await act(async () => release());
  });
});

describe("an index that is behind", () => {
  it("lists the index's coins with the logs' when neither says it is complete", async () => {
    S.index.mockResolvedValue({ behind: 5, coins: [coin(1)] });
    S.logs.mockResolvedValue({ launches: [{ factory: FACTORY, token: tok(6), creator: ME, block: 300, at: new Date(), tx: "0x6" }], complete: false });
    mount("/?do=coins");
    const list = await screen.findByLabelText("Coins", { selector: "ul" });
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(2));
  });
});

describe("a coin's page", () => {
  it("has no name from an index page that has none, and none from the chain either", async () => {
    S.launchOf.mockReturnValue(new Promise(() => {}));
    const view = mount(`/?do=coins&t=${tok(1)}`);
    expect(await screen.findByText(/^Reading /)).toBeInTheDocument();
    S.page = { coin: coin(1, { name: null, symbol: null }), behind: 0, syncedTo: 1 };
    view.rerender(<MemoryRouter initialEntries={[`/?do=coins&t=${tok(1)}`]}><CoinsPanel /></MemoryRouter>);
    await waitFor(() => expect(screen.queryByText(/^Reading /)).toBeNull());
    expect(screen.queryByText(/coin1/)).toBeNull();
  });

  it("says the fee is being read, then that it could not be", async () => {
    S.fee = "reading";
    const a = mount(`/?do=coins&t=${tok(1)}`);
    expect(await screen.findByText("…")).toBeInTheDocument();
    a.unmount();
    S.fee = { problem: "x" };
    mount(`/?do=coins&t=${tok(1)}`);
    await waitFor(() => expect(screen.queryByText(/^Reading /)).toBeNull());
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });

  it("hands a v4 coin's page its fee builder, and gives an older coin none", async () => {
    const routesIn = () => {
      const tab = S.tabs.mock.calls.at(-1)?.[0].feesTab as { props: { children: readonly { type?: unknown } [] } } | undefined;
      return tab?.props.children.some((c) => c?.type === S.routes) ?? false;
    };
    S.launchOf.mockResolvedValue({ factory: S.v4, creator: ME, creatorRecipient: ME });
    const a = mount(`/?do=coins&t=${tok(1)}`);
    await waitFor(() => expect(routesIn()).toBe(true));
    a.unmount();
    S.launchOf.mockResolvedValue({ factory: FACTORY, creator: ME, creatorRecipient: ME });
    mount(`/?do=coins&t=${tok(1)}`);
    await waitFor(() => expect(S.tabs).toHaveBeenCalled());
    await act(async () => {});
    expect(routesIn()).toBe(false);
  });

  it("fills its record, name and value from the index page when it lands first", async () => {
    S.launchOf.mockReturnValue(new Promise(() => {}));
    const view = mount(`/?do=coins&t=${tok(1)}`);
    expect(await screen.findByText(/^Reading /)).toBeInTheDocument();
    S.page = { coin: coin(1, { quote: tok(9), quoteSymbol: "ETH", quoteDecimals: 18, mcapInQuote: 2 }), behind: 0, syncedTo: 1 };
    view.rerender(<MemoryRouter initialEntries={[`/?do=coins&t=${tok(1)}`]}><CoinsPanel /></MemoryRouter>);
    expect((await screen.findAllByText(/coin1/)).length).toBeGreaterThan(0);
  });

  it("keeps what it has when the index page has no name, and when a later record read fails", async () => {
    S.launchOf.mockRejectedValue(new Error("rpc down"));
    S.index.mockResolvedValue({ behind: 0, coins: [coin(1)] });
    S.page = { coin: coin(1, { name: null, symbol: null }), behind: 0, syncedTo: 1 };
    mount("/?do=coins");
    const list = await screen.findByLabelText("Coins", { selector: "ul" });
    await userEvent.click(within(list).getByRole("button", { name: `Open ${tok(1)}` }));
    expect(await screen.findByText(/coin1/)).toBeInTheDocument();
    expect(screen.queryByText(/could not be read: rpc down/)).toBeNull();
  });
});
