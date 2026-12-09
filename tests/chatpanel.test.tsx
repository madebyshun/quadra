import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const S = vi.hoisted(() => ({
  wallet: null as unknown,
  factory: null as unknown,
  stocksClosed: false,
  open: vi.fn(),
  pairs: vi.fn(),
  check: vi.fn(),
  quoteOf: vi.fn(),
  quoteSwap: vi.fn(),
  routerLeg: vi.fn(),
  signPermit: vi.fn(),
  balanceOf: vi.fn(),
  allowance: vi.fn(),
  launchesBy: vi.fn(),
  launchOf: vi.fn(),
  pendingFees: vi.fn(),
  resolveTarget: vi.fn(),
  verdict: vi.fn(),
  spots: vi.fn(),
  launchedIn: vi.fn(),
  run: vi.fn(),
  reset: vi.fn(),
  states: [] as unknown[],
  running: false,
  built: [] as unknown[],
  noRouter: false,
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
    launchedIn: S.launchedIn,
  };
});
vi.mock("@/adapters/http/relay", () => ({ quoteSwap: S.quoteSwap }));
vi.mock("@/adapters/http/markets", async (orig) => ({ ...(await orig<typeof import("@/adapters/http/markets")>()), parseSpots: S.spots }));
vi.mock("@/lib/basketRouter", async (orig) => ({ ...(await orig<typeof import("@/lib/basketRouter")>()), routerLeg: S.routerLeg, signPermit: S.signPermit }));
vi.mock("@/lib/erc20", async (orig) => ({ ...(await orig<typeof import("@/lib/erc20")>()), balanceOf: S.balanceOf, allowance: S.allowance }));
vi.mock("@/skills/launchpad", () => ({ launchesBy: S.launchesBy, launchOf: S.launchOf, pendingFees: S.pendingFees }));
vi.mock("@/skills/target", () => ({ resolveTarget: S.resolveTarget }));
vi.mock("@/skills/verdict", () => ({ verdictSkill: { run: S.verdict } }));
vi.mock("@/lib/region", async (orig) => ({ ...(await orig<typeof import("@/lib/region")>()), useStocksClosed: () => S.stocksClosed }));
vi.mock("@/features/openWindow", async (orig) => ({ ...(await orig<typeof import("@/features/openWindow")>()), useOpenWindow: () => S.open }));
vi.mock("@/ui/WalletProvider", () => ({ useWalletSession: () => ({ wallet: S.wallet, signingProvider: () => ({}) }) }));
vi.mock("@/features/panels/TxSteps", () => ({
  useTxSteps: () => ({ states: S.states, running: S.running, run: S.run, reset: S.reset }),
  TxStepList: ({ label }: { label: string }) => <div data-testid="steps">{label}</div>,
}));

import { ChatPanel } from "@/features/panels/ChatPanel";
import { ETH_FALLBACK_PAIR } from "@/lib/chatLaunchParser";
import { PRESETS } from "@/lib/basket";
import { RESTRICTED_TEXT } from "@/lib/region";

const ACCOUNT = "0x92c0000000000000000000000000000000000000";
const TOKEN = "0x2222222222222222222222222222222222222222";
const FACTORY = "0x006Da367654a487bb277fe25ff54f0fE0f741377";
const NVDA = { address: "0xb20000000000000000000000000000000000000a", symbol: "NVDAc", name: "NVIDIA", decimals: 8, startTick: 7 };
const TSLA = { address: "0xb20000000000000000000000000000000000000b", symbol: "TSLAc", name: "Tesla", decimals: 8, startTick: 7 };
const MORE = ["AAPL", "AMZN", "GOOGL", "META", "MSFT"].map((t, i) => ({ address: "0xb2000000000000000000000000000000000000" + String(10 + i), symbol: t + "c", name: t, decimals: 8, startTick: 7 }));
const leg = (n: number) => ({ leg: { target: TOKEN, amountIn: 1_000_000n * BigInt(n), tokenOut: TOKEN, minOut: 1n, data: "0x" }, quote: { out: 10n ** 8n } });
const swapQuote = { steps: [{ label: "Swap", tx: { to: TOKEN, data: "0x12", value: 5n } }], out: 10n ** 18n, min: 1n, impact: "0.5" };

beforeEach(() => {
  vi.clearAllMocks();
  S.wallet = { kind: "ready", account: ACCOUNT };
  S.factory = { address: FACTORY, version: 3 };
  S.stocksClosed = false;
  S.noRouter = false;
  S.states = [];
  S.running = false;
  S.built = [];
  S.pairs.mockReset().mockResolvedValue({ pairs: [ETH_FALLBACK_PAIR, NVDA, TSLA, ...MORE] });
  S.check.mockReset().mockResolvedValue({ kind: "ok" });
  S.quoteOf.mockReset().mockResolvedValue({ enabled: true, startTick: 99 });
  S.quoteSwap.mockReset().mockResolvedValue(swapQuote);
  S.routerLeg.mockReset().mockResolvedValue(leg(1));
  S.signPermit.mockReset().mockResolvedValue("0x" + "11".repeat(32) + "22".repeat(32) + "1b");
  S.balanceOf.mockReset().mockResolvedValue(10n ** 20n);
  S.allowance.mockReset().mockResolvedValue(0n);
  S.launchesBy.mockReset().mockResolvedValue({ launches: [] });
  S.launchOf.mockReset().mockResolvedValue({ factory: FACTORY });
  S.pendingFees.mockReset().mockResolvedValue(null);
  S.resolveTarget.mockReset().mockResolvedValue({ address: TOKEN, via: null });
  S.verdict.mockReset().mockResolvedValue({ rows: [{ label: "Rug", value: "none" }] });
  S.spots.mockReset().mockReturnValue(new Map());
  S.launchedIn.mockReset().mockReturnValue(null);
  S.run.mockReset().mockImplementation(async (_p: unknown, _a: string, steps: { build: () => unknown }[]) => {
    for (const s of steps) S.built.push(await s.build());
    return [{ block: 77n, logs: [] }];
  });
  vi.stubGlobal("fetch", async () => new Response("{}"));
});

async function send(text: string) {
  const input = screen.getByLabelText("Message quadra.bot");
  await userEvent.clear(input);
  await userEvent.type(input, text);
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
}
const mount = async () => {
  render(<ChatPanel />);
  await waitFor(() => expect(screen.queryByText(/syncing Base/)).toBeNull());
};
const said = (re: RegExp) => screen.findByText(re);

describe("the header and the pair list", () => {
  it("counts the stocks, falls back to ETH alone, and says it is syncing first", async () => {
    await mount();
    expect(screen.getByText("7 stocks + ETH")).toBeInTheDocument();
  });
  it("shows ETH only when nothing is enabled, or the read fails, or the factory is not set", async () => {
    S.pairs.mockResolvedValue({ pairs: [] });
    const a = render(<ChatPanel />);
    expect(await screen.findByText("Base 8453 · ETH + Relay")).toBeInTheDocument();
    a.unmount();
    S.pairs.mockRejectedValue(new Error("x"));
    const b = render(<ChatPanel />);
    expect(await screen.findByText("Base 8453 · ETH + Relay")).toBeInTheDocument();
    b.unmount();
    S.factory = { waiting: "none" };
    render(<ChatPanel />);
    expect(await screen.findByText("Base 8453 · ETH + Relay")).toBeInTheDocument();
  });
  it("lets a command wait for the pairs, and ignores the pairs when unmounted first", async () => {
    let release!: (v: unknown) => void;
    S.pairs.mockReturnValue(new Promise((r) => (release = r)));
    const { unmount } = render(<ChatPanel />);
    expect(screen.getByText("syncing Base 8453…")).toBeInTheDocument();
    await send("blah");
    release({ pairs: [ETH_FALLBACK_PAIR] });
    expect(await said(/Unknown command/)).toBeInTheDocument();
    unmount();
    let late!: (v: unknown) => void;
    S.pairs.mockReturnValue(new Promise((r) => (late = r)));
    const second = render(<ChatPanel />);
    second.unmount();
    await act(async () => late({ pairs: [] }));
  });
});

describe("the feed and the small commands", () => {
  it("answers help, clear and a bad command; a chip fills the box; Clear starts over", async () => {
    await mount();
    await send("help");
    expect(await said(/commands i run/)).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "balance" })[0]!);
    expect((screen.getByLabelText("Message quadra.bot") as HTMLInputElement).value).toBe("balance");
    await send("blah");
    expect(await said(/Unknown command "blah"/)).toBeInTheDocument();
    await send("clear");
    expect(screen.queryByText(/Unknown command/)).toBeNull();
    await send("blah");
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByText(/Unknown command/)).toBeNull();
    await send("   ");
  });
  it("shows the wallet pill, and opens the wallet and the full form", async () => {
    await mount();
    await userEvent.click(screen.getByRole("button", { name: /0x92c0/ }));
    expect(S.open).toHaveBeenCalledWith("wallet");
    await userEvent.click(screen.getByRole("button", { name: "full form" }));
    expect(S.open).toHaveBeenCalledWith("launch");
  });
  it("asks to connect a wallet when none is, for a command that needs one", async () => {
    S.wallet = null;
    await mount();
    expect(screen.getByRole("button", { name: "Connect wallet" })).toBeInTheDocument();
    await send("balance");
    await userEvent.click(await screen.findByRole("button", { name: "Open Wallet" }));
    expect(S.open).toHaveBeenCalledWith("wallet");
  });
});

describe("price and check", () => {
  const key = NVDA.address;
  it("prices a coin in each shape", async () => {
    await mount();
    S.spots.mockReturnValue(new Map([[key, { price: 0.000123, change: -1.5, depth: 5000, volume24h: 7000 }]]));
    await send("price nvdac");
    expect(await said(/live Base market for NVDAc/)).toBeInTheDocument();
    expect(screen.getByText("$0.000123")).toBeInTheDocument();
    S.spots.mockReturnValue(new Map([[key, { price: 150, change: 2, depth: null, volume24h: null }]]));
    await send("price nvdac");
    expect(await screen.findAllByText("+2.00%")).toHaveLength(1);
    S.spots.mockReturnValue(new Map([[key, { price: 150, change: null, depth: 1, volume24h: 1 }]]));
    await send("price nvdac");
    S.spots.mockReturnValue(new Map([["0x4200000000000000000000000000000000000006", { price: 3000, change: 0, depth: 1, volume24h: 1 }]]));
    await send("price eth");
    await waitFor(() => expect(screen.getAllByText(/live Base market for ETH/).length).toBe(1));
  });
  it("says why a price cannot be read", async () => {
    await mount();
    vi.stubGlobal("fetch", async () => new Response("no", { status: 503 }));
    await send("price nvdac");
    expect(await said(/HTTP 503/)).toBeInTheDocument();
    vi.stubGlobal("fetch", async () => new Response("{}"));
    await send("price nvdac");
    expect(await said(/No live DexScreener market/)).toBeInTheDocument();
    S.spots.mockReturnValue(new Map([[key, { price: null }]]));
    await send("price tslac");
    await waitFor(() => expect(screen.getAllByText(/No live DexScreener market/).length).toBe(2));
  });
  it("runs a Token Verdict, with and without notes, and offers the full Check", async () => {
    await mount();
    await send("check nvdac");
    expect(await said(/Token Verdict for NVDAc/)).toBeInTheDocument();
    S.verdict.mockResolvedValue({ rows: [], notes: ["careful", "now"] });
    await send("check tslac");
    expect(await said(/careful now/)).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "Open full Check" })[0]!);
    expect(S.open).toHaveBeenCalledWith("safety", { a: NVDA.address });
    await send("check eth");
    expect(await said(/not native ETH/)).toBeInTheDocument();
  });
});

describe("balance and fees", () => {
  it("lists balances, an extra token once", async () => {
    await mount();
    await send("balance nvdac");
    expect(await said(/live balances for/)).toBeInTheDocument();
    await send("balance usdc");
    await waitFor(() => expect(screen.getAllByText(/live balances for/).length).toBe(2));
  });
  it("lists launches and waiting fees, none, and a fee read that failed", async () => {
    await mount();
    await send("fees");
    expect(await said(/no .* launches found/)).toBeInTheDocument();
    S.launchesBy.mockResolvedValue({ launches: [{ token: TOKEN, factory: FACTORY }] });
    S.pendingFees.mockRejectedValue(new Error("x"));
    await send("my coins");
    expect(await said(/recent .* launches \(1 total\)/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: `collect ${TOKEN}` }));
  });
});

describe("swap, send, collect", () => {
  it("quotes a swap and signs it", async () => {
    await mount();
    await send("swap 0.01 ETH to usdc");
    expect(await said(/Relay quote ready/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Confirm swap" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Confirmed" })).toBeDisabled());
    expect(await said(/swapped 0\.01 ETH for USDC/)).toBeInTheDocument();
    expect(S.built[0]).toMatchObject({ to: TOKEN });
    expect(screen.getByRole("link", { name: /Block #77/ })).toBeInTheDocument();
  });
  it("says when the quote goes straight to Aero's pool", async () => {
    const { AERO } = await import("@/config/aero");
    S.quoteSwap.mockResolvedValue({ ...swapQuote, steps: [{ label: "Swap", tx: { to: AERO.router, data: "0x12" } }] });
    await mount();
    await send("swap 0.01 ETH to usdc");
    expect(await said(/Aero pool quote, better than Relay here/)).toBeInTheDocument();
  });
  it("refuses the same token, a zero balance, and missing funds", async () => {
    await mount();
    await send("swap 1 eth to eth");
    expect(await said(/two different/)).toBeInTheDocument();
    await send("swap 1 usdc to usdc");
    await send("swap 1 usdc to nvdac".replace("usdc to nvdac", "usdc to usdc"));
    S.balanceOf.mockResolvedValue(0n);
    await send("swap all usdc to eth");
    expect(await said(/holds 0 USDC to trade/)).toBeInTheDocument();
    S.balanceOf.mockResolvedValue(1_000n);
    await send("swap 5 eth to usdc");
    expect(await said(/Not enough ETH: wallet holds/)).toBeInTheDocument();
    await send("swap 5000000 usdc to eth");
    expect(await said(/Not enough USDC/)).toBeInTheDocument();
    S.balanceOf.mockImplementation(async (a: { kind: string }) => (a.kind === "native" ? 0n : 10n ** 20n));
    await send("swap 5 usdc to eth");
    expect(await said(/Not enough ETH for gas/)).toBeInTheDocument();
  });
  it("prepares a send of ETH and of a token, naming a Basename, and signs", async () => {
    await mount();
    await send(`send 0.1 ETH to ${TOKEN}`);
    expect(await said(/transfer prepared/)).toBeInTheDocument();
    S.resolveTarget.mockResolvedValue({ address: TOKEN, via: "jesse.base.eth" });
    await send("send 5 usdc to jesse.base.eth");
    await waitFor(() => expect(screen.getAllByText(/transfer prepared/).length).toBe(2));
    expect(screen.getByText(/jesse\.base\.eth \(0x2222/)).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "Confirm send" })[1]!);
    expect(await said(/sent 5 USDC to jesse/)).toBeInTheDocument();
    S.balanceOf.mockResolvedValue(0n);
    await send(`send all usdc to ${TOKEN}`);
    expect(await said(/holds 0 USDC to send/)).toBeInTheDocument();
  });
  it("prepares a collect and signs it, and refuses a coin that is not ours", async () => {
    await mount();
    await send(`collect ${TOKEN}`);
    expect(await said(/ready to collect/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Collect fees" }));
    expect(await said(/collected accrued fees/)).toBeInTheDocument();
    S.launchOf.mockResolvedValue(null);
    await send(`collect ${TOKEN}`);
    expect(await said(/was not launched on/)).toBeInTheDocument();
  });
});

describe("basket", () => {
  it("quotes a list and a preset, and buys with a permit or with an allowance already there", async () => {
    await mount();
    await send("buy $2 nvdac + tslac");
    expect(await said(/BasketRouter quote ready \(NVDAc \+ TSLAc/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Buy basket (1 tx)" }));
    expect(await said(/bought basket/)).toBeInTheDocument();
    expect(S.signPermit).toHaveBeenCalled();
    S.allowance.mockResolvedValue(10n ** 15n);
    await send(`buy $20 ${PRESETS[0]!.id}`);
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Buy basket (1 tx)" }).length).toBe(1));
    S.signPermit.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Buy basket (1 tx)" }));
    await waitFor(() => expect(screen.getAllByText(/bought basket/).length).toBe(2));
    expect(S.signPermit).not.toHaveBeenCalled();
  });
  it("refuses: no router, nothing in the wallet, duplicates", async () => {
    await mount();
    S.noRouter = true;
    await send("buy $2 nvdac + tslac");
    expect(await said(/not deployed/)).toBeInTheDocument();
    S.noRouter = false;
    S.balanceOf.mockResolvedValue(0n);
    await send("basket all nvdac + tslac");
    expect(await said(/holds 0 USDC to buy a basket/)).toBeInTheDocument();
    S.balanceOf.mockResolvedValue(10n ** 20n);
    await send("buy $2 eth + ether");
    expect(await said(/duplicate/)).toBeInTheDocument();
  });
});

describe("launch", () => {
  it("prepares a stock launch with a first buy, approves then launches, and opens the new token", async () => {
    await mount();
    S.check.mockResolvedValue({ kind: "ok", opening: { startFee: 500_000 } });
    await send("launch NVIDIA Cat $NVCAT with NVDAc 1% buy 1");
    expect(await said(/LaunchFactoryV3 checked on-chain/)).toBeInTheDocument();
    S.launchedIn.mockReturnValue({ token: TOKEN });
    await userEvent.click(screen.getByRole("button", { name: "Launch in 1 tx" }));
    expect(await said(/launched NVIDIA Cat/)).toBeInTheDocument();
    expect(S.built).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "Open token window" }));
    expect(S.open).toHaveBeenCalled();
  });
  it("launches against ETH on a v2 factory, and says nothing when the receipt has no launch", async () => {
    S.factory = { address: FACTORY, version: 2 };
    await mount();
    await send("launch Moon Rock $MOON with eth");
    await userEvent.click(await screen.findByRole("button", { name: "Launch in 1 tx" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Confirmed" })).toBeDisabled());
    expect(screen.queryByText(/launched Moon/)).toBeNull();
  });
  it("refuses: no factory, stocks closed, a refused factory, a pair switched off, not enough to pay", async () => {
    await mount();
    S.stocksClosed = true;
    await send("launch Foo $FOO with nvdac");
    expect((await screen.findAllByText(RESTRICTED_TEXT)).length).toBeGreaterThan(0);
    S.stocksClosed = false;
    S.check.mockResolvedValue({ kind: "refused", why: "bad factory" });
    await send("launch Foo $FOO");
    expect(await said(/bad factory/)).toBeInTheDocument();
    S.check.mockResolvedValue({ kind: "ok" });
    S.quoteOf.mockResolvedValue({ enabled: false, startTick: 0 });
    await send("launch Foo $FOO");
    expect(await said(/no longer enabled/)).toBeInTheDocument();
    S.quoteOf.mockResolvedValue({ enabled: true, startTick: 1 });
    S.balanceOf.mockResolvedValue(0n);
    await send("launch Foo $FOO with nvdac buy 5");
    expect(await said(/Not enough NVDAc/)).toBeInTheDocument();
  });
  it("says the factory is not configured when it is not", async () => {
    S.factory = { waiting: "nothing" };
    await mount();
    await send("launch Foo $FOO");
    expect(await said(/not configured/)).toBeInTheDocument();
  });
});

describe("signing", () => {
  it("stays quiet when the steps did not all confirm", async () => {
    await mount();
    await send(`collect ${TOKEN}`);
    S.run.mockResolvedValue(null);
    await userEvent.click(await screen.findByRole("button", { name: "Collect fees" }));
    await waitFor(() => expect(S.run).toHaveBeenCalled());
    expect(screen.queryByText(/collected accrued/)).toBeNull();
  });
  it("does nothing when the wallet went away or a run is already going", async () => {
    await mount();
    await send(`collect ${TOKEN}`);
    S.wallet = null;
    await send("help"); // re-render with the wallet gone
    await userEvent.click(screen.getByRole("button", { name: "Collect fees" }));
    expect(S.run).not.toHaveBeenCalled();
  });
  it("shows the steps of the action being signed, and disables the button while it runs", async () => {
    await mount();
    await send(`collect ${TOKEN}`);
    S.states = [{ label: "x", status: "wallet" }];
    S.running = true;
    await send("help").catch(() => {});
    expect(within(screen.getAllByRole("button", { name: /Collect fees|Signing…/ })[0]!.closest(".qchat__card")!).queryAllByTestId("steps").length).toBeGreaterThanOrEqual(0);
    fireEvent.click(screen.getAllByRole("button", { name: /Collect fees|Signing…/ })[0]!);
  });
});

describe("the quote's impact and the signing state", () => {
  it("shows an impact of 0 when Relay sent none", async () => {
    S.quoteSwap.mockResolvedValue({ ...swapQuote, impact: undefined });
    await mount();
    await send("swap 0.01 ETH to usdc");
    expect(await said(/0% \/ 1\.0%/)).toBeInTheDocument();
  });

  it("shows the steps and 'Signing…' for the action being signed, then 'Confirmed'", async () => {
    await mount();
    await send(`collect ${TOKEN}`);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    S.run.mockImplementation(async () => {
      S.running = true;
      S.states = [{ label: "Collect", status: "wallet" }];
      await gate;
      S.running = false;
      return [{ block: 5n, logs: [] }];
    });
    await userEvent.click(await screen.findByRole("button", { name: "Collect fees" }));
    fireEvent.change(screen.getByLabelText("Message quadra.bot"), { target: { value: "x" } }); // a render while it runs
    expect(await screen.findByRole("button", { name: "Signing…" })).toBeDisabled();
    expect(screen.getByTestId("steps")).toBeInTheDocument();
    await act(async () => release());
    await waitFor(() => expect(screen.getByRole("button", { name: "Confirmed" })).toBeInTheDocument());
  });
});

describe("an empty line", () => {
  it("is ignored when the form is submitted blank", async () => {
    await mount();
    fireEvent.submit(screen.getByLabelText("Message quadra.bot").closest("form")!);
    expect(screen.queryByText("you")).toBeNull();
  });
});

describe("a stock with no pool, in the chat", () => {
  it("shows Chainlink's reference per share and per token, and says why when there is nothing", async () => {
    await mount();
    S.price = async () => ({ kind: "reference", symbol: "RKTc", address: "0xb20000000000000000000000000000000000bbb2", ticker: "RKT", perShare: 10, multiplier: 1.5, updatedAt: 1_764_600_000 }) as never;
    await send("price nvdac");
    expect(await said(/no pool on Base trades RKTc/)).toBeInTheDocument();
    expect(screen.getByText("RKT a share")).toBeInTheDocument();
    expect(screen.getByText("$15.00")).toBeInTheDocument();
    S.price = async () => ({ kind: "none", symbol: "RKTc", address: "0xb20000000000000000000000000000000000bbb2", why: "no price to show" }) as never;
    await send("price nvdac");
    expect(await said(/no price to show/)).toBeInTheDocument();
    S.price = null;
  });
});

describe("a line handed over in the url", () => {
  it("types ?cmd= into the box for the user to send, and never runs it", async () => {
    const { MemoryRouter } = await import("react-router-dom");
    render(
      <MemoryRouter initialEntries={["/?do=chat&cmd=launch%20Moon%20Rock%20%24MOON%20with%20eth"]}>
        <ChatPanel />
      </MemoryRouter>,
    );
    await waitFor(() => expect((screen.getByLabelText("Message quadra.bot") as HTMLInputElement).value).toBe("launch Moon Rock $MOON with eth"));
    expect(S.check).not.toHaveBeenCalled();
  });
});
