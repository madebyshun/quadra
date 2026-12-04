import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { settle } from "./helpers";

/**
 * $QUADRA's burns: the coin page's block (furnace + backstop) and the treasury's desk in the Wallet window
 * (buy back and burn, top up the backstop). Reads and signing are mocked at the module boundary; the
 * signing path itself is tested in transact and TxSteps.
 */
const TOKEN = "0xB200000000000000000000bdb78b7B145fB15d7F";
const FURNACE = "0x519498577958fc2f3d0212a7BF3C8743D67d5102";
const BACKSTOP = "0xc5b6CA155E17a4Ff45ffC056Ff39468d48940409";
const TREASURY = "0xD5C1dFc036F9911348EA8065F73c8123f4013FAB";
const FACTORY = "0x006Da367654a487bb277fe25ff54f0fE0f741377";

const contracts = vi.hoisted(() => ({ token: "0xB200000000000000000000bdb78b7B145fB15d7F" as string | null, backstop: "0xc5b6CA155E17a4Ff45ffC056Ff39468d48940409" as string | null, treasury: "0xD5C1dFc036F9911348EA8065F73c8123f4013FAB" as string | null }));
vi.mock("@/config/chain", async (orig) => {
  const real = await orig<typeof import("@/config/chain")>();
  return { ...real, CONTRACTS: new Proxy(real.CONTRACTS, { get: (t, k) => (k in contracts ? contracts[k as keyof typeof contracts] : t[k as keyof typeof t]) }) };
});
const launchOf = vi.fn();
vi.mock("@/skills/launchpad", async (orig) => ({ ...(await orig<typeof import("@/skills/launchpad")>()), launchOf: (t: string) => launchOf(t) }));
const furnaceOf = vi.fn();
vi.mock("@/lib/furnace", async (orig) => ({ ...(await orig<typeof import("@/lib/furnace")>()), furnaceOf: (...a: unknown[]) => furnaceOf(...a) }));
const readBackstop = vi.fn();
vi.mock("@/lib/backstop", () => ({ readBackstop: (a: string) => readBackstop(a) }));
const poolKeyOf = vi.fn();
const quoteV4 = vi.fn();
vi.mock("@/lib/v4swap", async (orig) => ({ ...(await orig<typeof import("@/lib/v4swap")>()), poolKeyOf: (t: string) => poolKeyOf(t), quoteV4: (...a: unknown[]) => quoteV4(...a) }));
const sendTransaction = vi.fn();
const waitForReceipt = vi.fn();
vi.mock("@/lib/transact", () => ({ sendTransaction: (...a: unknown[]) => sendTransaction(...a), waitForReceipt: (...a: unknown[]) => waitForReceipt(...a) }));
const provider = { request: vi.fn() };
vi.mock("@/ui/WalletProvider", () => ({ useWalletSession: () => ({ signingProvider: () => provider }) }));

import { CoinBurns, TreasuryDesk, burnPost, burntLine, isTreasury } from "@/features/panels/BurnDesk";
import { buyAndBurnData } from "@/lib/furnace";

const E18 = 10n ** 18n;
const furnace = { address: FURNACE, treasury: TREASURY, burnBps: 5_000, toBuy: 2_670_000_000_000_000n, burnedFromFees: 8_080_000n * E18, burnedFromBuybacks: 14_000_000n * E18, quoteSpent: 122_900_000_000_000_000n };
const backstop = { address: BACKSTOP, placed: true, waiting: 0n, burned: 1_000_000n * E18, lastPoke: 1 };
const pool = { factory: FACTORY, token: TOKEN, quote: "0x0000000000000000000000000000000000000000", tokenIs0: false, key: { currency0: "0x0000000000000000000000000000000000000000", currency1: TOKEN, fee: 0x800000, tickSpacing: 200, hooks: FACTORY } };
const button = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(contracts, { token: TOKEN, backstop: BACKSTOP, treasury: TREASURY });
  launchOf.mockResolvedValue({ factory: FACTORY, creator: TREASURY, creatorRecipient: FURNACE });
  furnaceOf.mockResolvedValue(furnace);
  readBackstop.mockResolvedValue(backstop);
  poolKeyOf.mockResolvedValue(pool);
  quoteV4.mockResolvedValue({ amountOut: 1_000_000n * E18, gasEstimate: 1n });
  sendTransaction.mockResolvedValue(`0x${"ab".repeat(32)}`);
  waitForReceipt.mockResolvedValue({ status: "success", block: 9n, logs: [] });
});

describe("the words", () => {
  it("writes the total with its share of the supply, and a post naming the transaction", () => {
    expect(burntLine(22_080_000n * E18)).toBe("22,080,000 $QUADRA . 2.20% of supply");
    expect(decodeURIComponent(burnPost("buyback", 3n * 10n ** 15n, "0xabc"))).toContain("furnace / bought back $quadra with 0.003 eth, every coin burned\n\nhttps://basescan.org/tx/0xabc");
    expect(decodeURIComponent(burnPost("topup", E18, "0xabc"))).toContain("backstop / 1 eth added to the bid under $quadra");
    expect(isTreasury(TREASURY.toLowerCase())).toBe(true);
    expect(isTreasury(FURNACE)).toBe(false);
    contracts.treasury = null;
    expect(isTreasury(TREASURY)).toBe(false);
  });
});

describe("the coin page's burns", () => {
  const page = () => render(<MemoryRouter><CoinBurns token={TOKEN} symbol="QUADRA" furnace={furnace} /></MemoryRouter>);

  it("adds the backstop for the app's own token", async () => {
    page();
    expect(screen.getAllByText("…").length).toBeGreaterThan(0);
    await settle();
    expect(screen.getByText("23,080,000 $QUADRA . 2.30% of supply")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "how it works" })).toHaveAttribute("href", "/about");
  });

  it("says not read, never a smaller total, when the backstop could not be read", async () => {
    readBackstop.mockRejectedValue(new Error("node down"));
    page();
    await settle();
    expect(screen.getAllByText("not read")).toHaveLength(2);
  });

  it("leaves the backstop out with no backstop or no token set", async () => {
    contracts.backstop = null;
    page();
    await settle();
    expect(screen.getByText("22,080,000 $QUADRA . 2.20% of supply")).toBeInTheDocument();
    contracts.token = null;
    page();
    await settle();
    expect(screen.queryAllByText("burned by the backstop")).toHaveLength(1);
  });
});

describe("the treasury's desk", () => {
  const desk = () => render(<TreasuryDesk account={TREASURY} />);

  it("buys back and burns what the furnace holds, at most 2% under the quote, and offers the post", async () => {
    desk();
    expect(screen.getByText("Reading the furnace and the backstop…")).toBeInTheDocument();
    await settle();
    expect(screen.getByText("1,000,000 $QUADRA, at least 980,000")).toBeInTheDocument();
    fireEvent.click(button("Buy back & burn"));
    await settle();
    expect(sendTransaction).toHaveBeenCalledWith(provider, TREASURY, { to: FURNACE, data: buyAndBurnData(furnace.toBuy, 980_000n * E18) });
    expect(screen.getByRole("link", { name: "Post it on X" }).getAttribute("href")).toContain("bought%20back");
    expect(readBackstop).toHaveBeenCalledTimes(2);
  });

  it("adds the treasury's own ETH to the bid with no calldata, and refuses an amount that is not one", async () => {
    desk();
    await settle();
    const box = screen.getByLabelText("ETH for the backstop");
    expect(button("Add to the bid")).toBeDisabled();
    fireEvent.change(box, { target: { value: "abc" } });
    expect(screen.getByRole("button", { name: /abc/ })).toBeDisabled();
    fireEvent.change(box, { target: { value: "0" } });
    expect(button("More than zero, please.")).toBeDisabled();
    fireEvent.change(box, { target: { value: "0.05" } });
    fireEvent.click(button("Add to the bid"));
    await settle();
    expect(sendTransaction).toHaveBeenCalledWith(provider, TREASURY, { to: BACKSTOP, value: 5n * 10n ** 16n, plain: true });
    expect(screen.getByRole("link", { name: "Post it on X" }).getAttribute("href")).toContain("added%20to%20the%20bid");
    expect(box).toHaveValue("");
  });

  it("offers no post when the wallet refuses", async () => {
    sendTransaction.mockRejectedValue(new Error("You rejected it in your wallet. Nothing was sent."));
    desk();
    await settle();
    fireEvent.click(button("Buy back & burn"));
    await settle();
    fireEvent.change(screen.getByLabelText("ETH for the backstop"), { target: { value: "1" } });
    fireEvent.click(button("Add to the bid"));
    await settle();
    expect(screen.queryByRole("link", { name: "Post it on X" })).toBeNull();
  });

  it("has nothing to buy with an empty furnace, and says what the quoter refused", async () => {
    furnaceOf.mockResolvedValue({ ...furnace, toBuy: 0n });
    readBackstop.mockResolvedValue({ ...backstop, placed: false });
    const a = desk();
    await settle();
    expect(screen.getByText("nothing waiting")).toBeInTheDocument();
    expect(screen.getByText(/no bid/)).toBeInTheDocument();
    expect(button("Nothing to buy back")).toBeDisabled();
    a.unmount();
    furnaceOf.mockResolvedValue(furnace);
    quoteV4.mockRejectedValue(new Error("the quoter could not fill this swap"));
    desk();
    await settle();
    expect(screen.getByText("the quoter could not fill this swap")).toBeInTheDocument();
  });

  it("hides the top-up with no backstop set", async () => {
    contracts.backstop = null;
    desk();
    await settle();
    expect(screen.getByText("not set")).toBeInTheDocument();
    expect(screen.queryByLabelText("ETH for the backstop")).toBeNull();
  });

  it("says why the furnace was not read", async () => {
    for (const [setup, said] of [
      [() => launchOf.mockResolvedValue(null), "the launchpad has no record"],
      [() => furnaceOf.mockResolvedValue(null), "does not answer as $QUADRA's furnace"],
      [() => poolKeyOf.mockResolvedValue(null), "no pool recorded"],
    ] as const) {
      setup();
      const a = desk();
      await settle();
      expect(screen.getByText(new RegExp(said.replace("$", "\\$")))).toBeInTheDocument();
      a.unmount();
      launchOf.mockResolvedValue({ factory: FACTORY, creator: TREASURY, creatorRecipient: FURNACE });
      furnaceOf.mockResolvedValue(furnace);
    }
  });
});
