import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { decodeFunctionData } from "viem";
import { CONTRACTS } from "@/config/chain";
import {
  createSplitterData,
  distributeData,
  parsePayees,
  pendingOf,
  percentToBps,
  predictSplitter,
  SPLITTER_ABI,
  SPLITTER_FACTORY_ABI,
  splitterFactory,
  splitterOf,
} from "@/lib/feeSplitter";
import { SplitForm, SplitView } from "@/features/panels/CoinSplit";
import { contractAt, DOWN, ethCalls, net, useNet } from "./net";
import { toChecksumAddress } from "@/lib/address";
import { settle } from "./helpers";

/**
 * A v3 coin's creator share split between wallets (contracts/src/FeeSplitter.sol). The library is tested
 * against a fake chain; the panels with the signing path mocked at its module boundary.
 */
useNet();

const FACTORY = "0x5157000000000000000000000000000000000dEF";
const SPLIT = "0x5157000000000000000000000000000000000Abc";
const LAUNCHPAD = "0x006Da367654a487bb277fe25ff54f0fE0f741377";
const A = "0x884FBdd5cF193E7F87CBA76419e526D8F4dF7A9B";
const B = "0xD5C1000000000000000000000000000000003FAB".toLowerCase();
const COIN = "0xb200000000000000000000694E3F5A4AB150b283";
const ETH = "0x0000000000000000000000000000000000000000";

const sendTransaction = vi.fn();
const waitForReceipt = vi.fn();
vi.mock("@/lib/transact", () => ({ sendTransaction: (...a: unknown[]) => sendTransaction(...a), waitForReceipt: (...a: unknown[]) => waitForReceipt(...a) }));
const provider = { request: vi.fn() };
let session: { wallet: unknown; signingProvider: () => unknown };
vi.mock("@/ui/WalletProvider", () => ({ useWalletSession: () => session }));
const conf = vi.hoisted(() => ({ factory: null as string | null }));
vi.mock("@/config/chain", async (orig) => {
  const real = await orig<typeof import("@/config/chain")>();
  return { ...real, CONTRACTS: new Proxy(real.CONTRACTS, { get: (t, k) => (k === "feeSplitterFactory" ? conf.factory : t[k as keyof typeof t]) }) };
});

beforeEach(() => {
  vi.clearAllMocks();
  conf.factory = FACTORY;
  session = { wallet: { kind: "ready", account: A }, signingProvider: () => provider };
  sendTransaction.mockResolvedValue("0xaa");
  waitForReceipt.mockResolvedValue({ status: "success", block: 9n, logs: [] });
});

const factoryAt = (made: boolean) => contractAt(SPLITTER_FACTORY_ABI, { made, predict: SPLIT });
const splitAt = contractAt(SPLITTER_ABI, { payees: [[A, B], [6_000, 4_000]], pending: 5n * 10n ** 15n });

describe("the payees as typed", () => {
  it("reads a percentage to basis points and refuses anything else", () => {
    expect([percentToBps("25"), percentToBps(" 12.5 "), percentToBps("0.01"), percentToBps("100")]).toEqual([2_500, 1_250, 1, 10_000]);
    for (const bad of ["", "1.234", "-5", "abc", "1000"]) expect(() => percentToBps(bad)).toThrow(/not a percentage/);
  });

  it("accepts what the contract accepts, and names what it would refuse", () => {
    const row = (address: string, percent: string) => ({ address, percent });
    expect(parsePayees([row(A, "60"), row(B, "40"), row("", "")])).toEqual([
      { address: A, bps: 6_000 },
      { address: toChecksumAddress(B), bps: 4_000 },
    ]);
    expect(() => parsePayees([row("", "")])).toThrow("Name at least one wallet.");
    expect(() => parsePayees(Array.from({ length: 9 }, (_, i) => row(`0x${String(i + 1).padStart(40, "0")}`, "1")))).toThrow("At most 8 wallets.");
    expect(() => parsePayees([row("0x123", "100")])).toThrow(/^Wallet 1:/);
    expect(() => parsePayees([row(A, "50"), row(A.toLowerCase(), "50")])).toThrow("Wallet 2 is listed twice.");
    expect(() => parsePayees([row(A, "0"), row(B, "100")])).toThrow("Wallet 1 has a 0% share.");
    expect(() => parsePayees([row(A, "50"), row(B, "40")])).toThrow("The shares add up to 90%, not 100%.");
  });

  it("encodes create and distribute for the contract", () => {
    const payees = [
      { address: A, bps: 6_000 },
      { address: SPLIT, bps: 4_000 },
    ];
    const salt = `0x${"11".repeat(32)}` as const;
    expect(decodeFunctionData({ abi: SPLITTER_FACTORY_ABI, data: createSplitterData(payees, salt) }).args).toEqual([[A, SPLIT], [6_000, 4_000], salt]);
    expect(decodeFunctionData({ abi: SPLITTER_ABI, data: distributeData(ETH) }).args).toEqual([ETH]);
  });
});

describe("reading a splitter from the chain", () => {
  it("is the configured factory, or none", () => {
    expect(splitterFactory()).toBe(FACTORY);
    conf.factory = null;
    expect(splitterFactory()).toBeNull();
    expect(CONTRACTS.feeSplitterFactory).toBeNull();
  });

  it("predicts the address and reads what waits", async () => {
    net({ rpc: ethCalls({ [FACTORY]: factoryAt(true), [SPLIT]: splitAt }) });
    expect(await predictSplitter(FACTORY, A, [{ address: A, bps: 10_000 }], `0x${"00".repeat(32)}`)).toBe(SPLIT);
    expect(await pendingOf(SPLIT, ETH)).toBe(5n * 10n ** 15n);
  });

  it("recognises only a splitter the factory made", async () => {
    const chain = (made: boolean, code: string) => (m: string, p: readonly unknown[]) => (m === "eth_getCode" ? code : ethCalls({ [FACTORY]: factoryAt(made), [SPLIT]: splitAt })(m, p));
    net({ rpc: chain(true, "0x6080") });
    expect(await splitterOf(SPLIT)).toEqual({
      address: SPLIT,
      payees: [
        { address: A, bps: 6_000 },
        { address: toChecksumAddress(B), bps: 4_000 },
      ],
    });
    net({ rpc: chain(false, "0x6080") });
    expect(await splitterOf(SPLIT)).toBeNull();
    net({ rpc: chain(true, "0x") });
    expect(await splitterOf(SPLIT)).toBeNull();
    net({ rpc: chain(true, "0xef0100aa") });
    expect(await splitterOf(SPLIT)).toBeNull();
    conf.factory = null;
    expect(await splitterOf(SPLIT)).toBeNull();
  });
});

describe("the split form", () => {
  const record = { factory: LAUNCHPAD, creator: A, creatorRecipient: A };
  const form = () => render(<SplitForm token={COIN} record={record} me={A} provider={() => provider as never} onDone={onDone} />);
  const onDone = vi.fn();

  it("waits on the factory while it is not deployed", () => {
    conf.factory = null;
    form();
    expect(screen.getByText(/the splitter factory is not deployed/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Split the 80%" })).toBeNull();
  });

  it("makes the splitter, then hands the 80% to it — two signatures", async () => {
    net({ rpc: (m, p) => (m === "eth_getCode" ? "0x" : ethCalls({ [FACTORY]: factoryAt(true) })(m, p)) });
    form();
    fireEvent.click(screen.getByRole("button", { name: "Add a wallet" }));
    expect(screen.getByLabelText("Split wallet 3")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Split wallet 1"), { target: { value: A } });
    fireEvent.change(screen.getByLabelText("Split share 1 in percent"), { target: { value: "70" } });
    fireEvent.change(screen.getByLabelText("Split wallet 2"), { target: { value: SPLIT.replace("Abc", "abd") } });
    fireEvent.change(screen.getByLabelText("Split share 2 in percent"), { target: { value: "30" } });
    expect(screen.getByRole("button", { name: "Split the 80%" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Split the 80%" }));
    await settle();
    expect(sendTransaction).toHaveBeenCalledTimes(2);
    const [create, hand] = sendTransaction.mock.calls.map((c) => c[2] as { to: string; data: `0x${string}` });
    expect(create!.to).toBe(FACTORY);
    expect(decodeFunctionData({ abi: SPLITTER_FACTORY_ABI, data: create!.data }).args.slice(0, 2)).toEqual([
      [A, expect.any(String)],
      [7_000, 3_000],
    ]);
    expect(hand!.to).toBe(LAUNCHPAD);
    expect(hand!.data.toLowerCase()).toContain(SPLIT.slice(2).toLowerCase());
    expect(onDone).toHaveBeenCalled();
  });

  it("refuses shares that do not add up, and an address already taken; a refused signature calls nothing back", async () => {
    net({ rpc: (m, p) => (m === "eth_getCode" ? "0x6080" : ethCalls({ [FACTORY]: factoryAt(true) })(m, p)) });
    form();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.change(screen.getByLabelText("Split wallet 1"), { target: { value: A } });
    fireEvent.change(screen.getByLabelText("Split share 1 in percent"), { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: "Split the 80%" }));
    await settle();
    expect(document.querySelector(".tx__warn")).toHaveTextContent("The shares add up to 50%, not 100%.");
    fireEvent.change(screen.getByLabelText("Split share 1 in percent"), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Split the 80%" }));
    await settle();
    expect(document.querySelector(".tx__warn")).toHaveTextContent("A splitter already sits at that address.");
    expect(sendTransaction).not.toHaveBeenCalled();
    net({ rpc: (m, p) => (m === "eth_getCode" ? "0x" : ethCalls({ [FACTORY]: factoryAt(true) })(m, p)) });
    sendTransaction.mockRejectedValue(new Error("User rejected"));
    fireEvent.click(screen.getByRole("button", { name: "Split the 80%" }));
    await settle();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("stops adding wallets at eight", () => {
    form();
    for (let i = 0; i < 6; i++) fireEvent.click(screen.getByRole("button", { name: "Add a wallet" }));
    expect(screen.getByRole("button", { name: "Add a wallet" })).toBeDisabled();
  });
});

describe("a coin whose 80% goes to a splitter", () => {
  const splitter = {
    address: SPLIT,
    payees: [
      { address: A, bps: 6_000 },
      { address: SPLIT.replace("Abc", "abd"), bps: 4_000 },
    ],
  };
  const currencies = [
    { symbol: "ETH", decimals: 18 },
    { symbol: "TEST", decimals: 18 },
  ] as const;
  const view = (onDone = vi.fn()) => render(<SplitView symbol="TEST" splitter={splitter} currencies={currencies} keys={[ETH, COIN]} onDone={onDone} />);

  it("shows who gets what, what waits, and lets anyone distribute it", async () => {
    net({ rpc: ethCalls({ [SPLIT]: (d) => (decodeFunctionData({ abi: SPLITTER_ABI, data: d }).args[0] === ETH ? splitAt(d) : contractAt(SPLITTER_ABI, { pending: 0n })(d)) }) });
    const onDone = vi.fn();
    view(onDone);
    expect(screen.getByText("Reading what waits to be split…")).toBeInTheDocument();
    await settle();
    expect(screen.getByText(/60%/)).toHaveTextContent("(you)");
    expect(screen.getByText(/40%/)).not.toHaveTextContent("(you)");
    expect(screen.getByText(/waiting: 0.005 ETH/)).toBeInTheDocument();
    expect(screen.getByText(/waiting: 0 TEST/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Distribute TEST" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Distribute ETH" }));
    await settle();
    expect(sendTransaction).toHaveBeenCalledWith(provider, A, expect.objectContaining({ to: SPLIT, data: distributeData(ETH) }));
    expect(onDone).toHaveBeenCalled();
    sendTransaction.mockRejectedValue(new Error("User rejected"));
    onDone.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Distribute ETH" }));
    await settle();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("asks a visitor with no wallet to connect, and says when the read failed", async () => {
    session = { wallet: null, signingProvider: () => provider };
    net({ rpc: ethCalls({ [SPLIT]: splitAt }) });
    const first = view();
    await settle();
    expect(screen.getAllByRole("button", { name: "Connect a wallet first" })[0]).toBeDisabled();
    first.unmount();
    net({ rpc: () => DOWN });
    const second = view();
    await settle();
    expect(screen.getByText(/What waits to be split was not checked:/)).toBeInTheDocument();
    second.unmount();
  });
});
