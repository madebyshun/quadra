import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Call, FlowTrade, Holding, Leader } from "@/lib/flow";

const S = vi.hoisted(() => ({
  trades: vi.fn(),
  leaders: vi.fn(),
  trader: vi.fn(),
  calls: vi.fn(),
  post: vi.fn(),
  open: vi.fn() as ((id: string, p?: Record<string, string>) => void) | null,
  wallet: null as unknown,
  sign: vi.fn(),
}));
vi.mock("@/adapters/http/flow", () => ({ flowTrades: S.trades, flowLeaders: S.leaders, flowTrader: S.trader, flowCalls: S.calls, postCall: S.post }));
vi.mock("@/features/openWindow", () => ({ useOpenWindow: () => S.open }));
vi.mock("@/ui/WalletProvider", () => ({ useWalletSession: () => ({ wallet: S.wallet, signingProvider: () => ({ request: S.sign }) }) }));

import { closedPost, COPY_DEFAULT, COPY_KEY, coverage, FlowFold, loadCopySize, matches, pct, pnl, POLL_MS, StockFlow, TradersPanel } from "@/features/panels/TradersPanel";
import { FOLLOWS_KEY } from "@/lib/follows";
import { FeaturePanel } from "@/features/FeaturePanel";
import { resolveFeature } from "@/features/registry";

const A = "0x" + "a".repeat(40);
const B = "0x" + "b".repeat(40);
const STOCK = "0x" + "1".repeat(40);
const nowS = Math.floor(Date.now() / 1000);
const META = { stepAt: nowS, since: nowS - 3600, pools: 12, error: null };
const trade = (over: Partial<FlowTrade> = {}): FlowTrade => ({ tx: "0xt1", at: nowS - 30, pool: "0xp", stock: STOCK, symbol: "TSLAc", side: "buy", shares: 1, usd: 400, price: 400, trader: A, ...over });
const leader = (over: Partial<Leader> = {}): Leader => ({ trader: A, realized: 12.4, open: -3, volume: 800, trades: 3, top: "TSLAc", ...over });
const holding: Holding = { stock: STOCK, symbol: "TSLAc", shares: 2, cost: 700, realized: -5, last: 400, bought: 700, sold: 0 };
const call = (over: Partial<Call> = {}): Call => ({ author: B, stock: STOCK, symbol: "TSLAc", side: "buy", note: "deliveries", at: nowS - 60, price: 400, signature: "0xs1", ...over });

beforeEach(() => {
  localStorage.clear();
  S.open = vi.fn();
  S.wallet = null;
  S.trades.mockResolvedValue({ ...META, trades: [trade(), trade({ tx: "0xt2", side: "sell", trader: B })] });
  S.leaders.mockResolvedValue({ ...META, leaders: [leader(), leader({ trader: B, realized: -2, open: 4 }), leader({ trader: "0x" + "c".repeat(40), volume: 0, realized: 1 })] });
  S.trader.mockResolvedValue({ ...META, trades: [], holdings: [holding] });
  S.calls.mockResolvedValue({ ...META, calls: [call(), call({ side: "sell", signature: "0xs2", note: "" }), call({ stock: "0x" + "2".repeat(40), signature: "0xs3" })], prices: new Map([[STOCK, 440]]), symbols: new Map([[STOCK, "TSLAc"]]) });
  S.post.mockResolvedValue(call());
  S.sign.mockResolvedValue("0xsig");
});
afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("words", () => {
  it("signs dollars and moves, and says what the collection covers", () => {
    expect([pnl(12.4), pnl(-3), pnl(0.001)]).toEqual(["+$12.40", "-$3.00", "$0.00"]);
    expect([pct(0.1), pct(-0.05), pct(null)]).toEqual(["+10.00%", "-5.00%", "not read"]);
    expect(coverage({ stepAt: 0, since: null, pools: 0, error: "429" }, 100)).toBe("not read yet: 429");
    expect(coverage({ stepAt: 50, since: null, pools: 3, error: null }, 100)).toBe("3 stock pools on aero / no trades seen yet");
    expect(coverage({ stepAt: 50, since: 40, pools: 3, error: "429" }, 100)).toBe("3 stock pools on aero / trades seen since 1m ago / last read failed: 429");
  });
});

describe("Traders", () => {
  it("shows the live tape, follows a trader, opens their profile and a trade", async () => {
    render(<TradersPanel />);
    expect(screen.getAllByText(/Reading trades/).length).toBeGreaterThan(0);
    expect(await screen.findByText("bought")).toBeTruthy();
    expect(screen.getByText("sold")).toBeTruthy();
    await userEvent.click(screen.getAllByRole("button", { name: "follow" })[0]!);
    expect(JSON.parse(localStorage.getItem(FOLLOWS_KEY)!)).toEqual([A]);
    expect(screen.getByRole("tab", { name: "following (1)" })).toBeTruthy();
    await userEvent.click(screen.getAllByRole("button", { name: "following" })[0]!);
    expect(JSON.parse(localStorage.getItem(FOLLOWS_KEY)!)).toEqual([]);
    await userEvent.click(screen.getAllByRole("button", { name: /0xaaaa/ })[0]!);
    expect(S.open).toHaveBeenCalledWith("profile", { a: A });
    await userEvent.click(screen.getAllByRole("button", { name: "Trade TSLAc" })[0]!);
    expect(S.open).toHaveBeenCalledWith(`token:${STOCK}`);
    expect(screen.getAllByRole("link", { name: "tx" })[0]!.getAttribute("href")).toContain("/tx/0xt1");
    await userEvent.click(screen.getAllByRole("button", { name: "Buy $25 TSLAc" })[0]!);
    expect(S.open).toHaveBeenCalledWith("swap", { buy: STOCK, usd: "25" });
    await userEvent.click(screen.getAllByRole("button", { name: "Open TSLAc" })[0]!);
    expect(S.open).toHaveBeenLastCalledWith(`token:${STOCK}`);
  });

  it("heads the window with the last hour, the busiest stocks and how fresh the read is", async () => {
    S.trades.mockResolvedValue({ ...META, stepAt: nowS - 5, trades: [trade()], hour: { trades: 2002, traders: 617, usd: 1_511_344.87 }, active: [{ stock: STOCK, symbol: "TSLAc", usd: 9000, trades: 3, last: 401 }] });
    render(<TradersPanel />);
    expect(await screen.findByText("2002")).toBeTruthy();
    expect(screen.getByText("617")).toBeTruthy();
    expect(screen.getByText("$1,511,344.87")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/updated (just now|\d+s ago)/);
    const pill = screen.getByRole("button", { name: /TSLAc \$401/ });
    await userEvent.click(pill);
    expect(S.trades).toHaveBeenCalledWith({ stock: STOCK, limit: 60 });
    expect(screen.getByText(/only\./).textContent).toContain("TSLAc");
    await userEvent.click(screen.getByRole("button", { name: "back to all stocks" }));
    expect(screen.queryByText(/only\./)).toBeNull();
    await userEvent.click(pill);
    await userEvent.click(pill);
    expect(screen.getByRole("button", { name: "all stocks" }).getAttribute("aria-pressed")).toBe("true");
    await userEvent.click(pill);
    await userEvent.click(screen.getByRole("button", { name: "all stocks" }));
    expect(screen.queryByText(/only\./)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "See all" }));
    expect(screen.getByRole("tab", { name: "leaders" }).getAttribute("aria-selected")).toBe("true");
  });

  it("says a move cannot be read from a trade with no price", async () => {
    S.trades.mockResolvedValueOnce({ ...META, trades: [trade({ tx: "0xn", price: 390, at: nowS - 5 }), trade({ price: 0, tx: "0xz" }), trade({ tx: "0xo", price: 400, at: nowS - 60 })] });
    render(<TradersPanel />);
    expect(await screen.findByText("not read")).toBeTruthy();
    expect(screen.getByText("-2.50%").className).toBe("down");
  });

  it("says the read is waiting, and marks it off when it failed", async () => {
    S.trades.mockReturnValueOnce(new Promise(() => {}));
    const one = render(<TradersPanel />);
    expect(screen.getByRole("status").textContent).toBe("reading");
    one.unmount();
    S.trades.mockResolvedValueOnce({ ...META, stepAt: nowS - 120, trades: [trade()] });
    const two = render(<TradersPanel />);
    expect(await screen.findByText("updated 2m ago")).toBeTruthy();
    two.unmount();
    S.trades.mockRejectedValueOnce(new Error("down"));
    render(<TradersPanel />);
    await screen.findByText(/Could not be read: down/);
    expect(document.querySelector(".tr__dot--off")).not.toBeNull();
  });

  it("links the explorer and offers no trade button outside the desktop", async () => {
    S.open = null;
    render(<TradersPanel />);
    expect((await screen.findAllByRole("link", { name: /0xaaaa/ }))[0]!.getAttribute("href")).toContain(`/address/${A}`);
    expect(screen.queryByRole("button", { name: "Trade TSLAc" })).toBeNull();
  });

  it("says when nothing is there yet and when the read failed", async () => {
    S.trades.mockResolvedValueOnce({ ...META, trades: [] });
    const { unmount } = render(<TradersPanel />);
    expect(await screen.findByText(/Nothing yet\./)).toBeTruthy();
    expect(screen.getByText(/^12 stock pools/)).toBeTruthy();
    unmount();
    S.trades.mockRejectedValueOnce(new Error("Flow is not running here"));
    render(<TradersPanel />);
    expect(await screen.findByText(/Could not be read: Flow is not running here/)).toBeTruthy();
  });

  it("asks again on its own every half minute, and stops when closed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { unmount } = render(<TradersPanel />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    expect(S.trades).toHaveBeenCalledTimes(2);
    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    expect(S.trades).toHaveBeenCalledTimes(2);
  });

  it("pushes a new trade up in the corner, with a buy, then lets it go", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    S.trades.mockResolvedValueOnce({ ...META, trades: [trade()] });
    S.trades.mockResolvedValue({ ...META, trades: [trade({ tx: "0xnew", usd: 777 }), trade()] });
    render(<TradersPanel />);
    await screen.findByText("bought");
    expect(screen.queryByRole("log")).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    const log = screen.getByRole("log", { name: "New trades" });
    expect(log.textContent).toContain("$777.00");
    await userEvent.click(screen.getByRole("button", { name: "buy $25" }));
    expect(S.open).toHaveBeenCalledWith("swap", { buy: STOCK, usd: "25" });
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("log")).toBeNull();
    S.trades.mockResolvedValue({ ...META, trades: [trade({ tx: "0xnext" }), trade({ tx: "0xnew", usd: 777 }), trade()] });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    expect(screen.getByRole("log")).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8000);
    });
    expect(screen.queryByRole("log")).toBeNull();
  });

  it("pushes no buy outside the desktop", async () => {
    S.open = null;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    S.trades.mockResolvedValueOnce({ ...META, trades: [trade()] });
    S.trades.mockResolvedValue({ ...META, trades: [trade({ tx: "0xnew", side: "sell" }), trade()] });
    render(<TradersPanel />);
    await screen.findByText("bought");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    expect(screen.getByRole("log")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^buy \$/ })).toBeNull();
  });

  it("drops an answer that lands after the window closed", async () => {
    let late: (v: unknown) => void = () => {};
    let fail: (e: unknown) => void = () => {};
    S.trades.mockReturnValueOnce(new Promise((r) => (late = r)));
    const one = render(<TradersPanel />);
    one.unmount();
    late({ ...META, trades: [] });
    S.trades.mockReturnValueOnce(new Promise((_r, j) => (fail = j)));
    const two = render(<TradersPanel />);
    two.unmount();
    fail(new Error("x"));
    await act(async () => {});
  });

  it("ranks the board over a day or a week", async () => {
    render(<TradersPanel initial="leaders" />);
    const table = await screen.findByRole("table");
    expect(within(table).getByText("+$12.40")).toBeTruthy();
    expect(within(table).getByText("-$2.00")).toBeTruthy();
    expect(screen.getByText(/Bots are left out/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "7d" }));
    expect(S.leaders).toHaveBeenLastCalledWith(7, undefined);
    S.leaders.mockResolvedValueOnce({ ...META, leaders: [] });
    await userEvent.click(screen.getByRole("button", { name: "24h" }));
    expect(await screen.findByText(/Nothing yet/)).toBeTruthy();
  });

  it("shows the followed wallets' trades with a quick buy, and your positions in their own tab", async () => {
    const first = render(<TradersPanel initial="following" />);
    expect(screen.getByText("Nobody you follow yet")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Find traders" }));
    expect(screen.getByRole("tab", { name: "leaders" }).getAttribute("aria-selected")).toBe("true");
    expect(S.trades).not.toHaveBeenCalledWith(expect.objectContaining({ traders: expect.anything() }));
    first.unmount();
    localStorage.setItem(FOLLOWS_KEY, JSON.stringify([B]));
    S.wallet = { kind: "ready", account: A.toUpperCase().replace("0X", "0x") };
    const second = render(<TradersPanel initial="following" />);
    expect(S.trades).toHaveBeenCalledWith({ traders: [B], limit: 60 });
    await userEvent.clear(screen.getByLabelText("Quick buy size in USDC"));
    await userEvent.type(screen.getByLabelText("Quick buy size in USDC"), "40");
    expect(loadCopySize()).toBe(40);
    await userEvent.click((await screen.findAllByRole("button", { name: "Buy $40 TSLAc" }))[0]!);
    expect(S.open).toHaveBeenCalledWith("swap", { buy: STOCK, usd: "40" });
    second.unmount();
    render(<TradersPanel initial="positions" />);
    expect(await screen.findByText("realized -$5.00")).toBeTruthy();
    expect(screen.getByText("open +$100.00")).toBeTruthy();
    expect(S.trader).toHaveBeenCalledWith(A);
    expect(screen.queryByRole("link", { name: "post on x" })).toBeNull();
  });

  it("says an empty book is empty", async () => {
    S.wallet = { kind: "ready", account: A };
    S.trader.mockResolvedValueOnce({ ...META, trades: [], holdings: [] });
    render(<TradersPanel initial="positions" />);
    expect(await screen.findByText(/No stock trade from this wallet/)).toBeTruthy();
  });

  it("moves between its tabs, and marks a book in profit", async () => {
    S.wallet = { kind: "ready", account: A };
    S.trader.mockResolvedValue({ ...META, trades: [], holdings: [{ ...holding, realized: 3, last: 100 }] });
    render(<TradersPanel />);
    await userEvent.click(screen.getByRole("tab", { name: "leaders" }));
    expect(screen.getByRole("tab", { name: "leaders" }).getAttribute("aria-selected")).toBe("true");
    await userEvent.click(screen.getByRole("tab", { name: "positions" }));
    expect((await screen.findByText("realized +$3.00")).className).toBe("num up");
  });

  it("lists calls with the move since, and asks for a wallet before posting one", async () => {
    render(<TradersPanel initial="calls" />);
    expect(await screen.findByText("+10.00%")).toBeTruthy();
    expect(screen.getByText("-10.00%")).toBeTruthy();
    expect(screen.getByText("not read")).toBeTruthy();
    expect(screen.getAllByText("deliveries", { selector: "q" })).toHaveLength(2);
    expect((screen.getByRole("button", { name: "Connect a wallet to call" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(screen.getByRole("button", { name: "Connect a wallet to call" }).closest("form")!);
    expect(S.post).not.toHaveBeenCalled();
  });

  it("signs a call in the wallet and posts it", async () => {
    S.wallet = { kind: "ready", account: A };
    render(<TradersPanel initial="calls" />);
    await screen.findByText("+10.00%");
    await userEvent.click(within(screen.getByRole("group", { name: "Side" })).getByRole("button", { name: "sell" }));
    await userEvent.selectOptions(screen.getByLabelText("Stock"), STOCK);
    await userEvent.type(screen.getByLabelText("Note"), "earnings miss");
    await userEvent.click(screen.getByRole("button", { name: "Post call" }));
    expect(await screen.findByText(/Posted\./)).toBeTruthy();
    const [req] = S.sign.mock.calls[0]!;
    expect(req.method).toBe("eth_signTypedData_v4");
    const data = JSON.parse(req.params[1]);
    expect(data.message).toMatchObject({ author: A, stock: STOCK, side: "sell", note: "earnings miss" });
    expect(data.types.EIP712Domain).toHaveLength(3);
    expect(S.post).toHaveBeenCalledWith(expect.objectContaining({ author: A, side: "sell", signature: "0xsig" }));
    expect(S.calls).toHaveBeenCalledTimes(2);
  });

  it("says why a call was not posted", async () => {
    S.wallet = { kind: "ready", account: A };
    S.sign.mockResolvedValueOnce({ not: "a string" });
    render(<TradersPanel initial="calls" />);
    await screen.findByText("+10.00%");
    await userEvent.click(screen.getByRole("button", { name: "Post call" }));
    expect(await screen.findByText(/Not posted: The wallet did not answer/)).toBeTruthy();
    S.post.mockRejectedValueOnce(new Error("At most 10 calls a day"));
    await userEvent.click(screen.getByRole("button", { name: "Post call" }));
    expect(await screen.findByText(/Not posted: At most 10 calls/)).toBeTruthy();
  });

  it("offers no form when no stock has been seen, and says when there are no calls", async () => {
    S.calls.mockResolvedValueOnce({ ...META, calls: [], prices: new Map(), symbols: new Map() });
    render(<TradersPanel initial="calls" />);
    expect(await screen.findByText(/Nothing yet/)).toBeTruthy();
    expect(screen.queryByLabelText("Note")).toBeNull();
  });
});

describe("positions, search, copy size and arrivals", () => {
  it("asks for a wallet, and offers a closed trade as a post", async () => {
    const one = render(<TradersPanel initial="positions" />);
    expect(screen.getByText(/Connect a wallet to see your positions/)).toBeTruthy();
    one.unmount();
    S.wallet = { kind: "ready", account: A };
    S.trader.mockResolvedValue({ ...META, trades: [], holdings: [{ ...holding, sold: 300, realized: 12 }] });
    render(<TradersPanel initial="positions" />);
    const link = await screen.findByRole("link", { name: "post on x" });
    expect(decodeURIComponent(link.getAttribute("href")!)).toContain("closed TSLAc on base");
    await userEvent.click(screen.getByRole("button", { name: "Trade TSLAc" }));
    expect(S.open).toHaveBeenCalledWith(`token:${STOCK}`);
  });

  it("writes the closed-trade post in the brand voice", () => {
    expect(closedPost({ symbol: "NVDAc", realized: 27.07, sold: 1200 }, "https://x.test")).toBe("closed NVDAc on base\n- realized +$27.07 on $1,200.00 sold\n- read from the pool, first in first out\nhttps://x.test/?do=traders");
  });

  it("filters by ticker or address, says when nothing matches, and clears", async () => {
    expect([matches(trade(), ""), matches(trade(), "tsl"), matches(trade(), "0xaaa"), matches(trade(), "nvda")]).toEqual([true, true, true, false]);
    render(<TradersPanel />);
    await screen.findByText("bought");
    await userEvent.type(screen.getByLabelText("Search trades"), "0xbbb");
    expect(screen.queryByText("bought")).toBeNull();
    expect(screen.getByText("sold")).toBeTruthy();
    await userEvent.clear(screen.getByLabelText("Search trades"));
    await userEvent.type(screen.getByLabelText("Search trades"), "nvda");
    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByText("bought")).toBeTruthy();
    await userEvent.type(screen.getByLabelText("Search trades"), "x{Escape}");
    expect((screen.getByLabelText("Search trades") as HTMLInputElement).value).toBe("");
    await userEvent.type(screen.getByLabelText("Search trades"), "y{Enter}");
    await userEvent.click(screen.getByRole("tab", { name: "leaders" }));
    expect(screen.queryByLabelText("Search trades")).toBeNull();
  });

  it("reads a copy size it cannot use as the default", () => {
    for (const v of ["", "abc", "0", "1000000"]) {
      localStorage.setItem(COPY_KEY, v);
      expect(loadCopySize()).toBe(COPY_DEFAULT);
    }
  });

  it("marks a trade that arrived since the last read, and none on the first", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<TradersPanel />);
    await screen.findByText("bought");
    expect(document.querySelectorAll(".tr__row--new")).toHaveLength(0);
    S.trades.mockResolvedValue({ ...META, trades: [trade({ tx: "0xt9" }), trade(), trade({ tx: "0xt2", side: "sell", trader: B })] });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    expect(document.querySelectorAll(".tr__row--new")).toHaveLength(1);
  });

  it("follows from Following too, and filters it", async () => {
    localStorage.setItem(FOLLOWS_KEY, JSON.stringify([A]));
    render(<TradersPanel initial="following" />);
    await screen.findAllByText("bought");
    await userEvent.type(screen.getByLabelText("Search trades"), "zzz");
    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    await userEvent.click(screen.getAllByRole("button", { name: "following" })[0]!);
    expect(screen.getByRole("tab", { name: "following (0)" })).toBeTruthy();
  });

  it("offers no copy outside the desktop", async () => {
    S.open = null;
    localStorage.setItem(FOLLOWS_KEY, JSON.stringify([A]));
    render(<TradersPanel initial="following" />);
    await screen.findAllByText("bought");
    expect(screen.queryByRole("button", { name: /Copy/ })).toBeNull();
  });
});

describe("a stock's own flow", () => {
  it("is folded until opened, then reads that stock's tape, board and calls", async () => {
    render(<FlowFold stock={STOCK} />);
    expect(S.trades).not.toHaveBeenCalled();
    const details = screen.getByText(/Who is trading it/).closest("details")!;
    details.open = true;
    fireEvent(details, new Event("toggle"));
    expect(await screen.findByText("bought")).toBeTruthy();
    expect(S.trades).toHaveBeenCalledWith({ stock: STOCK, limit: 60 });
    await userEvent.click(screen.getByRole("tab", { name: "leaders" }));
    expect(S.leaders).toHaveBeenCalledWith(1, STOCK);
    await userEvent.click(screen.getByRole("tab", { name: "calls" }));
    expect(S.calls).toHaveBeenCalledWith(STOCK);
    expect(await screen.findAllByRole("option", { hidden: true })).toHaveLength(1);
    await userEvent.click(screen.getAllByRole("button", { name: "follow" })[0]!);
    details.open = false;
    fireEvent(details, new Event("toggle"));
    expect(screen.queryByRole("tab", { name: "live" })).toBeNull();
  });

  it("names a stock it has no call for by its address", async () => {
    S.calls.mockResolvedValueOnce({ ...META, calls: [], prices: new Map([[STOCK, 1]]), symbols: new Map() });
    render(<StockFlow stock={STOCK} />);
    await userEvent.click(screen.getByRole("tab", { name: "calls" }));
    expect(await screen.findByRole("option", { name: "0x1111…1111", hidden: true })).toBeTruthy();
  });
});

it("is the Traders window", async () => {
  render(<FeaturePanel feature={resolveFeature("traders")!} />);
  expect(await screen.findByRole("heading", { name: "Traders" , level: 3 })).toBeTruthy();
});

describe("the active board", () => {
  it("shows eight tiles, the rest on asking, and writes figures short", async () => {
    const { compactUsd } = await import("@/features/panels/TradersPanel");
    expect([compactUsd(2_500_000), compactUsd(391_668), compactUsd(42.4)]).toEqual(["$2.5m", "$391.7k", "$42"]);
    const active = Array.from({ length: 10 }, (_, i) => ({ stock: `0x${String(i).padStart(40, "0")}`, symbol: `S${i}c`, usd: 1000 - i, trades: i === 0 ? 1 : 2, last: 10 }));
    S.trades.mockResolvedValue({ ...META, trades: [], active });
    render(<TradersPanel />);
    expect(await screen.findByText("10 stocks traded")).toBeTruthy();
    expect(screen.getByText("$1.0k / 1 trade")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /S9c/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "show all 10" }));
    expect(screen.getByRole("button", { name: /S9c/ })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "show fewer" }));
    expect(screen.queryByRole("button", { name: /S9c/ })).toBeNull();
  });
});
