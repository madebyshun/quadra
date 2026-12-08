import { describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { decodeFunctionData, decodeFunctionResult } from "viem";
import { CONTRACTS, UNISWAP_V4_POOL_MANAGER } from "@/config/chain";
import { BRAND } from "@/brand";
import { LAUNCHPAD_ABI } from "@/config/launchpad";
import type { Market } from "@/skills/dexscreener";
import { poolIdOf, type Launch, type PoolValue } from "@/skills/launchpad";
import { row } from "@/skills/types";
import { OpenWindowProvider } from "@/features/openWindow";
import { ago, assetsOf, CoinsPanel, coinReport, filterCoins, fromIndexedCoin, searchCoins, SHOWN_COINS, sortCoins, statsOf, versionOf, type Listed } from "@/features/panels/CoinsPanel";
import { WalletProvider } from "@/ui/WalletProvider";
import { ADDR, copy, FX } from "./fixtures/base";
import { BLOCKSCOUT } from "@/skills/blockscout";
import { LAUNCHPAD, LX, NO_LOGS } from "./fixtures/launchpad";
import { DOWN, net, useNet } from "./net";
import { served } from "./indexerPage";
import { chainRoutes, getRoutes, HASH, marketsOf, ME, T, V1_LOGS, wallet } from "./launchpadChain";
import { withoutV3 } from "./v2only";

// Its fixtures are real v2/v1 captures, so it runs as the app did before v3 was set.
withoutV3();

useNet();

/**
 * Coins — this app's launchpad as one window. The list and the coin page are read against the REAL
 * first launch: v1's captured log page, its captured launch record, its pool's captured slot0, and the
 * captured WETH market for the ETH price. v2 is the real deployed address with an empty index.
 */

const verdictMock = vi.hoisted(() => ({ fn: null as null | ((t: string) => Promise<unknown>) }));
vi.mock("@/skills/verdict", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/skills/verdict")>();
  return { ...real, tokenVerdict: (t: string, now: number) => (verdictMock.fn ? verdictMock.fn(t) : real.tokenVerdict(t, now)) };
});
vi.mock("@/lib/v4swap", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/v4swap")>();
  return {
    ...real,
    quoteV4: vi.fn(async (_key, zeroForOne) => {
      if (!zeroForOne) throw new Error("Uniswap's quoter could not fill this swap from the pool");
      return { amountOut: 100n * 10n ** 18n, gasEstimate: 0n };
    }),
  };
});
vi.mock("@/lib/connectors", () => ({ walletConnectProvider: vi.fn(), coinbaseProvider: vi.fn() }));

/** Where the window has put the URL — the coin page's link. */
function Where() {
  const l = useLocation();
  return <output aria-label="url">{l.search}</output>;
}

function mount(path = "/?do=coins", open: ((id: string) => void) | null = vi.fn()) {
  const panel = (
    <WalletProvider>
      <CoinsPanel />
      <Where />
    </WalletProvider>
  );
  return render(<MemoryRouter initialEntries={[path]}>{open ? <OpenWindowProvider open={open}>{panel}</OpenWindowProvider> : panel}</MemoryRouter>);
}

// ── the pure parts ────────────────────────────────────────────────────────────

const launch = (token: string, minutesAgo: number): Launch => ({
  factory: LAUNCHPAD.factory,
  token,
  creator: ME,
  block: 1,
  at: new Date(Date.parse("2026-10-02T08:00:00Z") - minutesAgo * 60_000),
  tx: "",
});
const market = (volume24h: number | null, buys: number | null, liquidityUsd: number | null): Market =>
  ({ volume24h, buys24h: buys, sells24h: buys === null ? null : 0, change: { m5: null, h1: null, h6: null, h24: null }, liquidityUsd }) as Market;
const value = (quoteSymbol: string, quoteUsd: number | null = 100, supplyInQuote = 10): PoolValue => ({ quote: T, quoteSymbol, quoteDecimals: 8, supplyInQuote, quoteUsd });

const A: Listed = { ...launch("0xa", 10), value: value("ETH", 2000, 5), market: { ...market(50, 3, 900), change: { m5: null, h1: null, h6: null, h24: 6 } }, facts: { name: "Alpha", symbol: "A" } };
const B: Listed = { ...launch("0xb", 5), value: value("AAPLc", 330, 40), market: { ...market(10, 9, null), change: { m5: null, h1: null, h6: null, h24: -4 } }, facts: { name: "Apple", symbol: "AAPLc" } };
const C: Listed = { ...launch("0xc", 1), value: null, market: null };
const D: Listed = { ...launch("0xd", 20), value: value("NVDAc", null), market: undefined };

describe("the coins, sorted and filtered", () => {
  it("sorts by trades, volume, age or liquidity — an unread figure last, never as a zero", () => {
    expect(sortCoins([A, B, C, D], "trending").map((c) => c.token)).toEqual(["0xb", "0xa", "0xc", "0xd"]);
    expect(sortCoins([A, B, C, D], "volume").map((c) => c.token)).toEqual(["0xa", "0xb", "0xc", "0xd"]);
    expect(sortCoins([A, B, C, D], "new").map((c) => c.token)).toEqual(["0xc", "0xb", "0xa", "0xd"]);
    expect(sortCoins([A, B, C, D], "liquidity").map((c) => c.token)).toEqual(["0xa", "0xc", "0xb", "0xd"]);
    // a coin whose launch time was not read sorts as the oldest
    expect(sortCoins([{ ...C, at: null }, B], "new").map((c) => c.token)).toEqual(["0xb", "0xc"]);
    // a market with no trade counts reads as zero trades, not as unread
    expect(sortCoins([{ ...A, market: market(1, null, 1) }, C], "trending").map((c) => c.token)).toEqual(["0xa", "0xc"]);
    // either order in, the same order out — both unread, or one read and one not
    for (const pair of [[C, D], [D, C]]) expect(sortCoins(pair, "volume").map((c) => c.token)).toEqual(["0xc", "0xd"]);
    for (const pair of [[A, C], [C, A]]) expect(sortCoins(pair, "volume").map((c) => c.token)).toEqual(["0xa", "0xc"]);
  });

  it("sorts by market cap and 24h gainers, leaving unread values last", () => {
    expect(sortCoins([B, A, C], "marketCap").map((c) => c.token)).toEqual(["0xb", "0xa", "0xc"]);
    expect(sortCoins([A, B, C], "gainers").map((c) => c.token)).toEqual(["0xa", "0xb", "0xc"]);
    expect(sortCoins([A, C], "gainers").map((c) => c.token)).toEqual(["0xa", "0xc"]);
  });

  it("searches name, ticker, address and multiple terms without case sensitivity", () => {
    expect(searchCoins([A, B, C], "alpha").map((c) => c.token)).toEqual(["0xa"]);
    expect(searchCoins([A, B, C], "AAPLc").map((c) => c.token)).toEqual(["0xb"]);
    expect(searchCoins([A, B, C], "0xA").map((c) => c.token)).toEqual(["0xa"]);
    expect(searchCoins([A, B, C], "ALPHA A").map((c) => c.token)).toEqual(["0xa"]);
    expect(searchCoins([A, B, C], "   ")).toHaveLength(3);
    expect(searchCoins([A, B, C], "missing")).toEqual([]);
  });

  it("splits Crypto (ETH) from Stocks, narrows to one asset, and keeps an unread pair under All only", () => {
    expect(filterCoins([A, B, C, D], "all", null)).toHaveLength(4);
    expect(filterCoins([A, B, C, D], "crypto", null).map((c) => c.token)).toEqual(["0xa"]);
    expect(filterCoins([A, B, C, D], "stocks", null).map((c) => c.token)).toEqual(["0xb", "0xd"]);
    expect(filterCoins([A, B, C, D], "stocks", "NVDAc").map((c) => c.token)).toEqual(["0xd"]);
    expect(assetsOf([B, D, A, C, B])).toEqual(["ETH", "AAPLc", "NVDAc"]);
    expect(assetsOf([B, D])).toEqual(["AAPLc", "NVDAc"]);
    expect(assetsOf([A, B])).toEqual(["ETH", "AAPLc"]);
    expect(assetsOf([B, A])).toEqual(["ETH", "AAPLc"]);
  });

  it("totals what was read, and says — rather than $0 — when nothing was", () => {
    expect(statsOf([A, B, C, D], 4, true)).toEqual({ launched: "4", volume: "$60.00", trades: "12", top: "$13,200.00 · AAPLc" });
    expect(statsOf([A], 25, false)).toEqual({ launched: "25+", volume: "$50.00", trades: "3", top: "$10,000.00 · A" });
    expect(statsOf([C, D], 2, true)).toEqual({ launched: "2", volume: "—", trades: "—", top: "—" });
    expect(statsOf([{ ...A, market: market(null, 1, null) }], 1, true).volume).toBe("$0.00");
    // the top coin's name could not be read: its value alone, never a guessed name
    expect(statsOf([{ ...A, facts: null }], 1, true).top).toBe("$10,000.00");
  });

  it("names the launchpad version and the time since a launch", () => {
    expect(versionOf(LAUNCHPAD.factory)).toBe("version 1");
    expect(versionOf(LAUNCHPAD.factoryV2)).toBe("version 2");
    const at = Date.parse("2026-10-02T08:00:00Z");
    expect(ago(null, at)).toBe("time not read");
    expect(ago(new Date(at - 5 * 60_000), at)).toBe("5 min ago");
    expect(ago(new Date(at + 60_000), at)).toBe("0 min ago");
    expect(ago(new Date(at - 3 * 3_600_000), at)).toBe("3 h ago");
    expect(ago(new Date(at - 72 * 3_600_000), at)).toBe("3 days ago");
  });

  it("writes a coin's page: an unread pool and fees are amber rows, a stock pair links the stock and says who may hold it", () => {
    const record = { factory: LAUNCHPAD.factoryV2, creator: ME, creatorRecipient: ME };
    const r = coinReport(T, null, record, null, null, null);
    expect(r.title).toBe(`Coin ${T}`);
    const by = (rep: typeof r, label: string) => rep.rows.find((x) => x.label === label);
    expect(by(r, "Paired with")).toEqual(row("Paired with", "not read — its pool could not be read", { tone: "warn" }));
    expect(by(r, "Fees waiting")).toEqual(row("Fees waiting", "fees could not be read", { tone: "warn" }));
    expect(by(r, "Launched")?.value).toBe("time not read");
    expect(by(r, "Launchpad")?.value).toMatch(/^version 2/);
    const stock = coinReport(T, { name: "test", symbol: "test" }, record, value("AAPLc"), { quote: T, inQuote: 10n ** 6n, inToken: 0n }, { ...launch(T, 1), tx: HASH });
    expect(by(stock, "Paired with")).toEqual(row("Paired with", "AAPLc — a Coinbase stock token on Base", { href: `https://basescan.org/token/${T}` }));
    expect(by(stock, "Fees waiting")?.value).toBe("0.01 AAPLc + 0 tokens waiting — 80% of it to you");
    expect(by(stock, "Launched")?.href).toBe(`https://basescan.org/tx/${HASH}`);
    expect(stock.notes.join(" ")).toContain("eligible persons outside the U.S.");
    expect(coinReport(T, null, record, value("ETH"), null, null).notes.join(" ")).not.toContain("eligible");
  });
});

// ── the window ────────────────────────────────────────────────────────────────

describe("the Coins window", () => {
  it("lists the launchpad's coins with their numbers, and opens Launch", async () => {
    wallet(null);
    net({ rpc: chainRoutes(), get: getRoutes() });
    const open = vi.fn();
    mount("/?do=coins", open);
    const list = await screen.findByLabelText("Coins", { selector: "ul" });
    await waitFor(() => expect(list).toHaveTextContent("test (test)"));
    // MEASURED: ≈ 4.974 ETH for the supply × the captured WETH price, $2,670.91
    expect(list).toHaveTextContent(/ETH.*\$13,28\d\.\d\d.*by 0xD5C1…3FAB/);
    expect(list).not.toHaveTextContent("market data unavailable");
    const stats = screen.getByLabelText("Launchpad numbers");
    expect(within(stats).getByText("Coins launched").nextSibling).toHaveTextContent("1");
    expect(within(stats).getByText("Volume 24h").nextSibling).toHaveTextContent("—");
    expect(within(stats).getByText("Highest market cap").nextSibling).toHaveTextContent(/^\$13,28\d\.\d\d · test$/);
    expect(screen.getByText(/^The newest 1\. Market caps are read/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Launch a token" }));
    expect(open).toHaveBeenCalledWith("launch");
  });

  it("searches by coin text and address, then reports an empty query result", async () => {
    wallet(null);
    net({ rpc: chainRoutes(), get: getRoutes() });
    mount("/?do=coins", null);
    const list = await screen.findByLabelText("Coins", { selector: "ul" });
    await userEvent.type(screen.getByRole("searchbox", { name: "Search coins" }), "test");
    expect(list).toHaveTextContent("test (test)");
    await userEvent.clear(screen.getByRole("searchbox", { name: "Search coins" }));
    await userEvent.type(screen.getByRole("searchbox", { name: "Search coins" }), T.slice(0, 10));
    expect(list).toHaveTextContent("test (test)");
    await userEvent.clear(screen.getByRole("searchbox", { name: "Search coins" }));
    await userEvent.type(screen.getByRole("searchbox", { name: "Search coins" }), "no such coin");
    expect(screen.getByText("No coin matches — try All.")).toBeInTheDocument();
  });

  it("filters by tab and asset, sorts, and says when nothing matches", async () => {
    wallet(null);
    net({ rpc: chainRoutes(), get: getRoutes() });
    mount("/?do=coins", null);
    // outside the desktop there is no window to open, so no button pretends to
    await screen.findByLabelText("Coins", { selector: "ul" });
    expect(screen.queryByRole("button", { name: "Launch a token" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("option", { name: "ETH" })).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "stock-paired" }));
    expect(screen.getByText("No coin matches — try All.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "crypto-paired" }));
    await userEvent.selectOptions(screen.getByLabelText("Paired with"), "ETH");
    expect(screen.getByLabelText("Coins", { selector: "ul" })).toHaveTextContent("test (test)");
    await userEvent.selectOptions(screen.getByLabelText("Paired with"), "");
    for (const value of ["volume", "new", "liquidity", "marketCap", "gainers", "trending"]) {
      await userEvent.selectOptions(screen.getByLabelText("Sort coins"), value);
      expect(screen.getByLabelText("Sort coins")).toHaveValue(value);
    }
    await userEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByLabelText("Coins", { selector: "ul" })).toBeInTheDocument();
  });

  it("shows a listed coin's volume and trades, a pool it could not read, and DexScreener down as nothing", async () => {
    wallet(null);
    // the captured WETH pair, re-pointed at the coin — a variant, built here
    const traded = copy(marketsOf("WETH")) as unknown as { baseToken: { address: string }; txns?: unknown }[];
    traded[0]!.baseToken.address = T;
    traded[0]!.txns = { h24: { buys: 1, sells: 0 } };
    net({ rpc: chainRoutes({ pool: `0x${"0".repeat(64)}` }), get: getRoutes({ coinMarkets: traded }) });
    const a = mount();
    const list = await screen.findByLabelText("Coins", { selector: "ul" });
    await waitFor(() => expect(list).toHaveTextContent(/\?/));
    expect(list).toHaveTextContent(/\$[\d,.]+.*1/);
    a.unmount();

    // two trades and no volume figure: said as trades, the volume as $0.00 rather than left out
    traded[0]!.txns = { h24: { buys: 2, sells: 0 } };
    (traded[0] as { volume?: unknown }).volume = {};
    net({ rpc: chainRoutes(), get: getRoutes({ coinMarkets: traded }) });
    const b = mount();
    const two = await screen.findByLabelText("Coins", { selector: "ul" });
    await waitFor(() => expect(two).toHaveTextContent(/\$0\.002/));
    b.unmount();

    net({ rpc: chainRoutes(), get: getRoutes({ coinMarkets: DOWN }) });
    mount();
    const again = await screen.findByLabelText("Coins", { selector: "ul" });
    await waitFor(() => expect(again).toHaveTextContent(/\$[\d,.]+.*\d+ (min|h|days) ago/));
    expect(again).not.toHaveTextContent("market data unavailable");
  });

  it("marks the app's own token row and shows each coin's 24h move up or down", async () => {
    const own = CONTRACTS.token;
    (CONTRACTS as { token: string | null }).token = T;
    try {
      wallet(null);
      const traded = copy(marketsOf("WETH")) as unknown as { baseToken: { address: string }; priceChange?: { h24?: number } }[];
      traded[0]!.baseToken.address = T;
      for (const h24 of [3.5, -2.25]) {
        traded[0]!.priceChange = { h24 };
        net({ rpc: chainRoutes(), get: getRoutes({ coinMarkets: traded }) });
        const view = mount();
        const list = await screen.findByLabelText("Coins", { selector: "ul" });
        await waitFor(() => expect(list).toHaveTextContent(h24 > 0 ? "+3.50%" : "-2.25%"));
        expect(list.querySelector(".coins__item--official")).not.toBeNull();
        expect(screen.queryByText(/Official .* token/)).toBeNull();
        view.unmount();
      }
      (CONTRACTS as { token: string | null }).token = null;
      net({ rpc: chainRoutes(), get: getRoutes() });
      mount();
      await screen.findByLabelText("Coins", { selector: "ul" });
      expect(screen.queryByRole("button", { name: `Open ${BRAND.ticker}` })).toBeNull();
    } finally {
      (CONTRACTS as { token: string | null }).token = own;
    }
  });

  it("switches to the grid and back, and each card and row opens its coin", async () => {
    const own = CONTRACTS.token;
    (CONTRACTS as { token: string | null }).token = T;
    try {
      wallet(null);
      const traded = copy(marketsOf("WETH")) as unknown as { baseToken: { address: string }; priceChange?: { h24?: number } }[];
      traded[0]!.baseToken.address = T;
      for (const h24 of [3.5, -2.25]) {
        traded[0]!.priceChange = { h24 };
        net({ rpc: chainRoutes(), get: getRoutes({ coinMarkets: traded }) });
        const open = vi.fn();
        const view = mount("/?do=coins&view=grid", open);
        const grid = await screen.findByLabelText("Coins", { selector: "ul" });
        expect(grid).toHaveClass("coins__grid");
        await waitFor(() => expect(grid).toHaveTextContent(h24 > 0 ? "+3.50%" : "-2.25%"));
        expect(grid.querySelector(".coins__card--official")).not.toBeNull();
        expect(grid).toHaveTextContent(/vol \$/);
        await userEvent.click(within(grid).getByRole("button", { name: `Open ${T}` }));
        view.unmount();
      }
      // with no market read, a card says how old the coin is and who launched it
      net({ rpc: chainRoutes(), get: getRoutes() });
      const plain = mount("/?do=coins&view=grid");
      const grid = await screen.findByLabelText("Coins", { selector: "ul" });
      await waitFor(() => expect(grid).toHaveTextContent(/· by 0xD5C1/));
      await userEvent.click(screen.getByRole("button", { name: "List" }));
      const list = await screen.findByLabelText("Coins", { selector: "ul" });
      expect(list).toHaveClass("coins__results");
      await userEvent.click(within(list).getByRole("button", { name: "Trade" }));
      await userEvent.click(screen.getByRole("button", { name: "Grid" }));
      expect(await screen.findByLabelText("Coins", { selector: "ul" })).toHaveClass("coins__grid");
      plain.unmount();
    } finally {
      (CONTRACTS as { token: string | null }).token = own;
    }
  });

  it("says when there are none, when the index ran out of pages, and when it could not be read", async () => {
    wallet(null);
    net({ rpc: chainRoutes(), get: getRoutes({ v1: NO_LOGS }) });
    const a = mount();
    expect(await screen.findByText("No coin has been launched here yet.")).toBeInTheDocument();
    a.unmount();

    const endless = { ...copy(LX.blockscoutFactoryLogs), next_page_params: { block_number: 1, index: 1 } };
    net({ rpc: chainRoutes(), get: (u) => (u.startsWith(V1_LOGS) ? endless : getRoutes()(u)) });
    const b = mount();
    expect(await screen.findByText(/from the launchpad's newest logs/)).toBeInTheDocument();
    expect(screen.getByLabelText("Launchpad numbers")).toHaveTextContent(/Coins launched\d+\+/);
    b.unmount();

    net({ rpc: chainRoutes(), get: getRoutes({ v1: DOWN }) });
    mount();
    expect(await screen.findByText(/^The launches could not be read:/)).toBeInTheDocument();
  });

  it("waits for the index before showing Blockscout's failure, and shows it only when the index has nothing", async () => {
    wallet(null);
    const empty = { syncedTo: 1, head: 1, behind: 0, error: null, coins: [], creators: [], totals: { coins: 0, creators: 0, trades: 0, trades24h: 0 } };
    const gated = (answer: "fail" | "empty") => {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      net({ rpc: chainRoutes(), get: getRoutes({ v1: DOWN, index: (u) => (answer === "empty" && u === "/api/launchpad/coins" ? empty : undefined) }) });
      const base = globalThis.fetch;
      vi.stubGlobal("fetch", (u: string, i?: RequestInit) => (String(u) === "/api/launchpad/coins" ? gate.then(() => (answer === "fail" ? Promise.reject(new Error("down")) : base(u, i))) : base(u, i)));
      return () => release();
    };
    try {
      for (const answer of ["fail", "empty"] as const) {
        const release = gated(answer);
        const m = mount("/?do=coins");
        await act(async () => {});
        await act(async () => {});
        expect(screen.queryByText(/^The launches could not be read:/)).toBeNull();
        release();
        expect(await screen.findByText(/^The launches could not be read:/)).toBeInTheDocument();
        m.unmount();
        vi.unstubAllGlobals();
        // unmounted before the index answers: nothing is set
        const late = gated(answer);
        const n = mount("/?do=coins");
        await act(async () => {});
        n.unmount();
        late();
        await act(async () => {});
        vi.unstubAllGlobals();
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows at most the newest few", async () => {
    wallet(null);
    const many = copy(LX.blockscoutFactoryLogs) as { items: { topics: string[] }[] };
    many.items = Array.from({ length: SHOWN_COINS + 3 }, (_, i) => ({ ...copy(LX.blockscoutFactoryLogs.items[0]!), transaction_hash: `0x${i.toString(16).padStart(64, "0")}` }));
    // every row is the same coin, so only the count matters; the list is cut, not the total
    net({ rpc: chainRoutes(), get: (u) => (u === V1_LOGS ? many : getRoutes()(u)) });
    mount();
    await screen.findByLabelText("Coins", { selector: "ul" });
    expect(screen.getByLabelText("Launchpad numbers")).toHaveTextContent(`Coins launched${SHOWN_COINS + 3}`);
    expect(screen.getByText(new RegExp(`^The newest ${SHOWN_COINS}\\.`))).toBeInTheDocument();
  });

  it("opens a coin's page by its link, trades it, and goes back to the list", async () => {
    wallet(null);
    net({ rpc: chainRoutes(), get: getRoutes() });
    const open = vi.fn();
    const listView = mount("/?do=coins", open);
    await userEvent.click(await screen.findByRole("button", { name: `Open ${T}` }));
    expect(open).toHaveBeenCalledWith(`token:${T.toLowerCase()}`);
    listView.unmount();

    mount(`/?do=coins&t=${T}`, open);
    expect(screen.getByLabelText("url")).toHaveTextContent(`t=${T}`);
    await waitFor(() => expect(screen.getByText(/· vs ETH · market cap ≈/)).toBeInTheDocument());
    expect(screen.getByText("test (test)", { selector: "strong" })).toBeInTheDocument();
    // ONE route (2026-10-29): the coin's own pool — Relay does not route a v3 hook pool
    expect(await screen.findByLabelText("Amount of ETH")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /· Relay$/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Sell test" }));
    expect(await screen.findByLabelText("Amount of test")).toBeInTheDocument();
    // the launcher, one click away: their profile
    await userEvent.click(screen.getByRole("button", { name: `Profile of ${ME}` }));
    expect(open).toHaveBeenCalledWith("profile", { a: ME });
    // Share button in top bar opens and closes the share drawer cleanly
    await userEvent.click(screen.getByRole("button", { name: "Share" }));
    expect(screen.getByRole("button", { name: "Close share" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Close share" }));
    expect(screen.getByRole("button", { name: "Share" })).toHaveAttribute("aria-pressed", "false");
    // topbar Connect wallet opens the wallet window when desktop openWindow is present
    await userEvent.click(screen.getAllByRole("button", { name: "Connect wallet" })[0]!);
    expect(open).toHaveBeenCalledWith("wallet");
    // the full page, with its sources, inside the Pool tab
    await userEvent.click(screen.getByRole("tab", { name: "Pool" }));
    expect(screen.getByText("Everything about test, with sources")).toBeInTheDocument();
    expect(screen.getByLabelText("test (test)")).toHaveTextContent(/Fees waiting.* ETH \+ 0 tokens waiting/);
    // not the creator's wallet: no collect
    expect(screen.queryByRole("group", { name: "Your fees" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "← All coins" }));
    expect(screen.getByLabelText("url")).not.toHaveTextContent("t=");
    expect(await screen.findByLabelText("Coins", { selector: "ul" })).toBeInTheDocument();
  });

  it("names the launcher without a link outside the desktop", async () => {
    wallet(null);
    net({ rpc: chainRoutes(), get: getRoutes() });
    mount(`/?do=coins&t=${T}`, null);
    await waitFor(() => expect(screen.getByText(/· by 0xD5C1…3FAB$/)).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: `Profile of ${ME}` })).not.toBeInTheDocument();
    // outside desktop, topbar Connect wallet falls back to connectInjected
    await userEvent.click(screen.getAllByRole("button", { name: "Connect wallet" })[0]!);
  });

  it("lets the creator collect from the coin's page, and runs a verdict on demand", async () => {
    const sent = wallet(ME);
    net({ rpc: chainRoutes({ holding: 1000n * 10n ** 18n }), get: getRoutes() });
    mount(`/?do=coins&t=${T}`);
    // TokenPosition's Sell shortcut switches the Trade panel to Sell
    const pos = await screen.findByLabelText("Your position");
    await userEvent.click(within(pos).getByRole("button", { name: "Sell test" }));
    expect(await screen.findByLabelText("Amount of test")).toBeInTheDocument();
    const collect = await screen.findByRole("button", { name: "Collect" });
    await waitFor(() => expect(collect).toBeEnabled());
    await userEvent.click(collect);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.to!.toLowerCase()).toBe(LAUNCHPAD.factory.toLowerCase());
    expect(decodeFunctionData({ abi: LAUNCHPAD_ABI, data: sent[0]!.data as `0x${string}` }).args).toEqual([T]);

    verdictMock.fn = () => Promise.resolve({ title: "test — Token Verdict", rows: [row("Verdict", "Caution — 70/100")], notes: [], sources: [] });
    await userEvent.click(screen.getByRole("button", { name: "Run a full verdict on test" }));
    expect(await screen.findByLabelText("test — Token Verdict")).toHaveTextContent("Caution — 70/100");
    verdictMock.fn = null;
  });

  it("says when the verdict could not run, and offers nothing to collect when nothing is waiting", async () => {
    wallet(ME);
    const zero = `0x${"0".repeat(128)}`;
    const routes = chainRoutes();
    net({ rpc: (m, p) => ((p[0] as { data?: string } | undefined)?.data?.startsWith("0x06ec16f8") ? zero : routes(m, p)), get: getRoutes() });
    let fail!: (e: Error) => void;
    verdictMock.fn = () => new Promise((_, reject) => (fail = reject));
    mount(`/?do=coins&t=${T}`);
    const none = await screen.findByRole("button", { name: "No fees waiting" });
    expect(none).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Run a full verdict on test" }));
    expect(screen.getByText(/^Simulating a buy and a sell/)).toBeInTheDocument();
    await act(async () => fail(new Error("Relay could not be reached.")));
    expect(screen.getByText("The verdict could not run: Relay could not be reached.")).toBeInTheDocument();
    verdictMock.fn = null;
  });

  it("refuses a token the launchpad did not launch, shows the list for a link that is not an address, and says when the launchpad is unreachable", async () => {
    wallet(null);
    const OTHER = ADDR.degen;
    // the page asks Blockscout for the token's holders before the launchpad answers: DEGEN's real record
    net({ rpc: chainRoutes(), get: (u) => (u === `${BLOCKSCOUT}/tokens/${OTHER}` ? FX.tokenDegen : getRoutes()(u)) });
    const a = mount(`/?do=coins&t=${OTHER}`);
    expect(await screen.findByText(`${OTHER} was not launched on this app's launchpad. Token Verdict (Safety) can check any token.`)).toBeInTheDocument();
    a.unmount();

    // a mistyped checksum is not a coin's link: the list opens instead
    const b = mount(`/?do=coins&t=${OTHER.replace("4ed4E8", "4ED4E8")}`);
    expect(await screen.findByLabelText("Coins", { selector: "ul" })).toBeInTheDocument();
    b.unmount();

    net({ rpc: (m) => (m === "eth_call" ? DOWN : undefined), get: getRoutes() });
    mount(`/?do=coins&t=${T}`);
    expect(screen.getByText(/^Reading 0xB200…0dF9 from the launchpad/)).toBeInTheDocument();
    expect(await screen.findByText(/^The launchpad could not be read:/)).toBeInTheDocument();
  });

  it("lets go of the list and a coin's page when the window closes mid-read", async () => {
    wallet(null);
    net({ rpc: chainRoutes(), get: getRoutes() });
    // closed before the launches arrive, then before the coins' details do
    mount().unmount();
    await act(async () => {});
    const b = mount();
    await screen.findByLabelText("Coins", { selector: "ul" });
    b.unmount();
    await act(async () => {});
    // a coin's page closed before its record arrives, then before its details do
    mount(`/?do=coins&t=${T}`).unmount();
    await act(async () => {});
    const d = mount(`/?do=coins&t=${T}`);
    await screen.findByText("← All coins");
    await waitFor(() => expect(screen.queryByText(/^Reading 0xB200/)).not.toBeInTheDocument());
    d.unmount();
    await act(async () => {});
  });

  it("still opens a coin's page when its name, pool and fees cannot be read", async () => {
    wallet(null);
    const routes = chainRoutes();
    net({
      rpc: (m, p) => {
        const to = (p[0] as { to?: string } | undefined)?.to?.toLowerCase();
        return to === T.toLowerCase() || to === UNISWAP_V4_POOL_MANAGER.toLowerCase() || (p[0] as { data?: string } | undefined)?.data?.startsWith("0x06ec16f8") ? DOWN : routes(m, p);
      },
      get: getRoutes(),
    });
    mount(`/?do=coins&t=${T}`);
    await waitFor(() => expect(screen.getByText(/vs \? · value not read/)).toBeInTheDocument());
    expect(screen.getByText("0xB200…0dF9", { selector: "strong" })).toBeInTheDocument();
  });

  it("reads the coin's page from the index when it runs, and its holder count from Blockscout", async () => {
    wallet(null);
    // the index's answer is built from its real captures; Blockscout's token record is DEGEN's real one
    // (no capture of this coin's exists), reused only for its holder count
    net({ rpc: chainRoutes(), get: getRoutes({ index: (u) => (u === `/api/launchpad/coin?token=${T}` ? served() : undefined), blockscout: (u) => (u === `${BLOCKSCOUT}/tokens/${T}` ? FX.tokenDegen : undefined) }) });
    mount(`/?do=coins&t=${T}`);
    await waitFor(() => expect(screen.getByLabelText("Numbers")).toHaveTextContent("Holders1,225,549"));
    await userEvent.click(screen.getByRole("tab", { name: "Fees" }));
    expect(screen.getByLabelText("Info")).toHaveTextContent("CreatedOct 2, 2026");
  });

  it("an unknown token on Blockscout is holders not read", async () => {
    wallet(null);
    net({ rpc: chainRoutes(), get: getRoutes({ blockscout: (u) => (u === `${BLOCKSCOUT}/tokens/${T}` ? new Response("{}", { status: 404 }) : undefined) }) });
    mount(`/?do=coins&t=${T}`);
    await screen.findByLabelText("Numbers");
    await act(async () => {});
    expect(screen.getByLabelText("Numbers")).toHaveTextContent("Holdersnot read");
  });

  it("opens a listed coin whose launch time was not read, and the newest-launches strip opens a coin", async () => {
    wallet(null);
    // the captured log page with its timestamps removed — a variant, visibly
    const untimed = copy(LX.blockscoutFactoryLogs) as { items: Record<string, unknown>[] };
    for (const i of untimed.items) delete i.block_timestamp;
    const row = (served() as { coin: unknown }).coin;
    net({ rpc: chainRoutes(), get: (u) => (u === V1_LOGS ? untimed : getRoutes({ index: (x) => (x === "/api/launchpad/coins" ? { coins: [row] } : undefined) })(u)) });
    const open = vi.fn();
    mount(`/?do=coins&t=${T}`, open);
    await userEvent.click(await screen.findByRole("tab", { name: "Fees" }));
    expect(await screen.findByLabelText("Info")).toHaveTextContent("Creatednot read");
    const strip = await screen.findByRole("group", { name: "Newest launches" });
    await userEvent.click(within(strip).getByRole("button"));
    expect(open).toHaveBeenCalledWith(`token:${T.toLowerCase()}`);
  });

  it("opens Stocks from the header button and opens a coin inline when outside desktop", async () => {
    wallet(null);
    net({ rpc: chainRoutes(), get: getRoutes() });
    const open = vi.fn();
    const v1 = mount("/?do=coins", open);
    await screen.findByLabelText("Coins", { selector: "ul" });
    await userEvent.click(screen.getByRole("button", { name: "Stocks" }));
    expect(open).toHaveBeenCalledWith("stocks");
    v1.unmount();

    mount("/?do=coins", null);
    await userEvent.click(await screen.findByRole("button", { name: `Open ${T}` }));
    expect(screen.getByLabelText("url")).toHaveTextContent(`t=${T}`);
  });

  it("shows exact launch-pool TVL, buy proceeds and unavailable sell routes", async () => {
    wallet(null);
    const base = getRoutes();
    const { key } = decodeFunctionResult({ abi: LAUNCHPAD_ABI, functionName: "launches", data: LX.launchesTest as `0x${string}` });
    net({
      rpc: chainRoutes(),
      get: (u) =>
        u.startsWith("https://api.dexscreener.com/tokens/v1/base/") && u.toLowerCase().includes(T.toLowerCase())
          ? [{ baseToken: { address: T, symbol: "test", name: "test" }, pairAddress: poolIdOf(key), priceUsd: "0.01", liquidity: { usd: 12345 }, volume: { h24: 6789 } }]
          : base(u),
    });
    mount(`/?do=coins&t=${T}`);
    await userEvent.click(await screen.findByRole("tab", { name: "Pool" }));
    const quotes = within(await screen.findByRole("region", { name: "Pool TVL and trade quotes" }));
    expect(await quotes.findByText("Pool TVL $12,345.00")).toBeInTheDocument();
    expect(await quotes.findAllByText("No route")).toHaveLength(3);
    expect(quotes.getAllByText("100 test")).toHaveLength(3);
    expect(screen.getAllByText("$6,789.00").length).toBeGreaterThan(0);
  });

  it("stays on the discover list when a standalone TokenWindow is active (?do=token&t=...)", async () => {
    wallet(null);
    net({ rpc: chainRoutes(), get: getRoutes() });
    mount(`/?do=token&t=${T}`);
    const list = await screen.findByLabelText("Coins", { selector: "ul" });
    await waitFor(() => expect(list).toHaveTextContent("test (test)"));
    expect(screen.queryByRole("button", { name: "← All coins" })).not.toBeInTheDocument();
  });

  it("maps indexed coins into Listed rows across v1/v2 and v3 variants", () => {
    const base = {
      token: T,
      factory: LAUNCHPAD.factory,
      creator: ME,
      poolId: `0x${"11".repeat(32)}`,
      launchBlock: 100,
      launchedAt: 1_750_000_000,
      launchTx: HASH,
      name: "Test",
      symbol: "TEST",
      quote: null,
      quoteSymbol: null,
      quoteDecimals: null,
      feeBps: 100,
      opening: null,
      referrer: null,
      price: null,
      mcapInQuote: null,
      trades: 0,
      buys: 0,
      sells: 0,
      volume: 0,
      trades24h: 0,
      buys24h: 0,
      sells24h: 0,
      volume24h: 0,
      traders24h: 0,
      tradersPending24h: 0,
      firstTradeAt: null,
      lastTradeAt: null,
    };
    expect(fromIndexedCoin(base)).toMatchObject({ facts: { name: "Test", symbol: "TEST" }, fee: null });
    expect(fromIndexedCoin({ ...base, name: null, symbol: null }).facts).toBeUndefined();
    // a pool value the index already read is carried over, its dollar price left for the page to read
    expect(fromIndexedCoin({ ...base, quote: T, quoteSymbol: "ETH", quoteDecimals: 18, mcapInQuote: 4.5 }).value).toEqual({
      quote: T,
      quoteSymbol: "ETH",
      quoteDecimals: 18,
      supplyInQuote: 4.5,
      quoteUsd: null,
    });
    expect("value" in fromIndexedCoin(base)).toBe(false);

    const prevV3 = CONTRACTS.launchFactoryV3;
    const v3Addr = "0x3333333333333333333333333333333333333333";
    (CONTRACTS as { launchFactoryV3: string | null }).launchFactoryV3 = v3Addr;
    try {
      expect(fromIndexedCoin({ ...base, factory: v3Addr, feeBps: 300, opening: { fromBps: 5000, seconds: 15 } }).fee).toEqual({
        fee: 30_000,
        opening: { startFee: 500_000, window: 15, openedAt: 1_750_000_000 },
      });
      expect(fromIndexedCoin({ ...base, factory: v3Addr, feeBps: 100, opening: null }).fee).toEqual({ fee: 10_000, opening: null });
      expect("fee" in fromIndexedCoin({ ...base, factory: v3Addr, feeBps: null })).toBe(false);
    } finally {
      (CONTRACTS as { launchFactoryV3: string | null }).launchFactoryV3 = prevV3;
    }
  });

  it("seeds Coins discover immediately from the fast launchpad index and preserves enriched fields when Blockscout lands", async () => {
    wallet(null);
    let releaseLogs!: () => void;
    const logsGate = new Promise<void>((r) => (releaseLogs = r));
    const indexedPayload = {
      syncedTo: 52_071_446,
      head: 52_071_446,
      behind: 0,
      error: null,
      coins: [
        {
          token: T,
          factory: LAUNCHPAD.factory,
          creator: ME,
          poolId: `0x${"11".repeat(32)}`,
          launchBlock: 52_066_747,
          launchedAt: 1_750_000_000,
          launchTx: HASH,
          name: "test",
          symbol: "test",
          quote: null,
          quoteSymbol: "ETH",
          quoteDecimals: 18,
          feeBps: 100,
          opening: null,
          referrer: null,
          trades: 1,
          trades24h: 1,
          volume: 1,
          volume24h: 1,
          price: 1e-6,
          marketCap: 1000,
          lastAt: 1_750_000_010,
        },
      ],
      creators: [],
    };
    const base = getRoutes({ index: (u) => (u === "/api/launchpad/coins" ? indexedPayload : undefined) });
    net({ rpc: chainRoutes(), get: base });
    const baseFetch = globalThis.fetch;
    vi.stubGlobal("fetch", (u: string, i?: RequestInit) => {
      if (String(u) === V1_LOGS) return logsGate.then(() => baseFetch(u, i));
      return baseFetch(u, i);
    });
    try {
      const m1 = mount("/?do=coins");
      const list = await screen.findByLabelText("Coins", { selector: "ul" });
      await waitFor(() => expect(list).toHaveTextContent(/ETH/));
      // Release Blockscout logs after index seed + enrichment so `known` reuse runs for facts/value/market/fee
      releaseLogs();
      await waitFor(() => expect(list).toHaveTextContent("test (test)"));
      m1.unmount();

      // Index seeds coins while Blockscout returns empty or fails -> keeps seeded coins
      vi.unstubAllGlobals();
      net({
        rpc: chainRoutes(),
        get: getRoutes({ v1: NO_LOGS, index: (u) => (u === "/api/launchpad/coins" ? indexedPayload : undefined) }),
      });
      const m2 = mount("/?do=coins");
      await waitFor(() => expect(screen.getByLabelText("Coins", { selector: "ul" })).toHaveTextContent("test (test)"));
      m2.unmount();

      net({
        rpc: chainRoutes(),
        get: getRoutes({ v1: DOWN, index: (u) => (u === "/api/launchpad/coins" ? indexedPayload : undefined) }),
      });
      const m3 = mount("/?do=coins");
      await waitFor(() => expect(screen.getByLabelText("Coins", { selector: "ul" })).toHaveTextContent("test (test)"));
      m3.unmount();

      // Unmount while Blockscout is failing -> ignores late rejection
      let releaseFail!: () => void;
      const failGate = new Promise<void>((r) => (releaseFail = r));
      net({ rpc: chainRoutes(), get: getRoutes({ v1: DOWN }) });
      const baseFetch2 = globalThis.fetch;
      vi.stubGlobal("fetch", (u: string, i?: RequestInit) => {
        if (String(u) === V1_LOGS) return failGate.then(() => baseFetch2(u, i));
        return baseFetch2(u, i);
      });
      const m4 = mount("/?do=coins");
      m4.unmount();
      releaseFail();
      await act(async () => {});

      // Late launchpadCoins response arriving after Blockscout already resolved is ignored (logsResolved = true)
      vi.unstubAllGlobals();
      let releaseIdx!: () => void;
      const idxGate = new Promise<void>((r) => (releaseIdx = r));
      net({ rpc: chainRoutes(), get: getRoutes({ index: (u) => (u === "/api/launchpad/coins" ? indexedPayload : undefined) }) });
      const baseFetch3 = globalThis.fetch;
      vi.stubGlobal("fetch", (u: string, i?: RequestInit) => {
        if (String(u) === "/api/launchpad/coins") return idxGate.then(() => baseFetch3(u, i));
        return baseFetch3(u, i);
      });
      const m5 = mount("/?do=coins");
      await waitFor(() => expect(screen.getByLabelText("Coins", { selector: "ul" })).toHaveTextContent("test (test)"));
      releaseIdx();
      await act(async () => {});
      m5.unmount();

      // Unmount while marketsOf & RPC enrichment are still pending -> guards in enrich return early
      vi.unstubAllGlobals();
      let releaseSlow!: () => void;
      const slowGate = new Promise<void>((r) => (releaseSlow = r));
      net({ rpc: chainRoutes(), get: getRoutes() });
      const baseFetch4 = globalThis.fetch;
      vi.stubGlobal("fetch", (u: string, i?: RequestInit) => {
        if (String(u).startsWith("https://api.dexscreener.com/") || (typeof i?.body === "string" && i.body.includes("eth_call"))) {
          return slowGate.then(() => baseFetch4(u, i));
        }
        return baseFetch4(u, i);
      });
      const m6 = mount("/?do=coins");
      await screen.findByLabelText("Coins", { selector: "ul" });
      m6.unmount();
      releaseSlow();
      await act(async () => {});
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
