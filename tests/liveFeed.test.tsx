import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IndexedActivity } from "@/adapters/http/indexer";

const S = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@/adapters/http/indexer", async (orig) => ({ ...(await orig<typeof import("@/adapters/http/indexer")>()), launchpadActivity: S.read }));

import { feedAge, feedLine, FEED_POLL_MS, LiveFeed } from "@/features/panels/LiveFeed";
import { launchpadActivity } from "@/adapters/http/indexer";
import { json, net, useNet } from "./net";

const TOKEN = "0xB200000000000000000000e3FBe4b93F7f84A916";
const WHO = "0xE71A69F434A719Cd5AFa411568B69716aaB3B84a";
const NOW = 1_800_000_000_000;
const at = NOW / 1000 - 120;
const row = (over: Partial<IndexedActivity>): IndexedActivity => ({ kind: "buy", at, tx: "0xabc", token: TOKEN, symbol: "BCAT", quoteSymbol: "ETH", quote: 0.01, who: WHO, ...over });

afterEach(() => {
  S.read.mockReset();
  vi.useRealTimers();
});

describe("feedAge and feedLine", () => {
  it("words an age and a line from what was read, never inventing a figure", () => {
    expect([feedAge(100, 100), feedAge(0, 300), feedAge(0, 7200), feedAge(0, 200_000), feedAge(500, 100)]).toEqual(["now", "5m", "2h", "2d", "now"]);
    expect(feedLine(row({ kind: "launch", quote: null }))).toBe("launched $BCAT / ETH");
    expect(feedLine(row({ kind: "launch", quoteSymbol: null, symbol: null }))).toBe("launched 0xB200…A916");
    expect(feedLine(row({}))).toBe("bought $BCAT · 0.01 ETH");
    expect(feedLine(row({ kind: "sell", quote: null }))).toBe("sold $BCAT");
  });
});

describe("LiveFeed", () => {
  it("lists the newest lines, opens a coin, and links each transaction", async () => {
    S.read.mockResolvedValue([row({}), row({ kind: "sell", tx: "0xdef", who: null })]);
    const onOpen = vi.fn();
    render(<LiveFeed onOpen={onOpen} now={() => NOW} />);
    expect(screen.getByText(/Reading the launchpad/)).toBeTruthy();
    await userEvent.click(await screen.findByRole("button", { name: "bought $BCAT · 0.01 ETH" }));
    expect(onOpen).toHaveBeenCalledWith(TOKEN, "BCAT");
    expect(screen.getByText("sender not read")).toBeTruthy();
    expect(screen.getByLabelText("Transaction 0xdef").getAttribute("href")).toContain("/tx/0xdef");
    expect(screen.getAllByText("2m")).toHaveLength(2);
  });

  it("without a way to open a coin the line is text; a symbol-less coin opens by address", async () => {
    S.read.mockResolvedValue([row({ symbol: null })]);
    render(<LiveFeed />);
    expect(await screen.findByText("bought 0xB200…A916 · 0.01 ETH")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("opens a symbol-less coin by its address alone", async () => {
    S.read.mockResolvedValue([row({ symbol: null })]);
    const onOpen = vi.fn();
    render(<LiveFeed onOpen={onOpen} />);
    await userEvent.click(await screen.findByRole("button", { name: "bought 0xB200…A916 · 0.01 ETH" }));
    expect(onOpen).toHaveBeenCalledWith(TOKEN, undefined);
  });

  it("says nothing happened yet when the feed is empty, and names a failed read", async () => {
    S.read.mockResolvedValueOnce([]);
    const { unmount } = render(<LiveFeed />);
    expect(await screen.findByText("No launch or trade yet.")).toBeTruthy();
    unmount();
    S.read.mockRejectedValueOnce(new Error("index down"));
    render(<LiveFeed />);
    expect(await screen.findByText(/could not be read: index down/)).toBeTruthy();
  });

  it("polls again, keeps the last good lines through a failed read, and stops when closed", async () => {
    vi.useFakeTimers();
    S.read.mockResolvedValueOnce([row({})]).mockRejectedValueOnce(new Error("blip")).mockResolvedValue([]);
    const { unmount } = render(<LiveFeed now={() => NOW} />);
    await act(async () => {});
    expect(screen.getByText("bought $BCAT · 0.01 ETH")).toBeTruthy();
    await act(async () => vi.advanceTimersByTime(FEED_POLL_MS));
    expect(screen.getByText("bought $BCAT · 0.01 ETH")).toBeTruthy();
    unmount();
    await act(async () => vi.advanceTimersByTime(FEED_POLL_MS));
    expect(S.read).toHaveBeenCalledTimes(2);
  });
});

describe("launchpadActivity", () => {
  useNet();
  it("reads the feed from /creators", async () => {
    const real = (await vi.importActual<typeof import("@/adapters/http/indexer")>("@/adapters/http/indexer")).launchpadActivity;
    expect(real).not.toBe(launchpadActivity);
    net({ get: (url: string) => (url.includes("/api/launchpad/creators") ? json({ activity: [row({})] }) : undefined) } as never);
    expect(await real()).toEqual([row({})]);
  });
});
