import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { candles, tokenPools, type BaseStock } from "@/adapters/http/markets";
import { StockReadout } from "@/features/panels/StockReadout";

vi.mock("@/adapters/http/markets", () => ({
  candles: vi.fn(),
  tokenPools: vi.fn(),
}));

const stock: BaseStock = {
    ticker: "AAPL", symbol: "AAPLc", name: "Apple Inc.",
    address: "0xb200000000000000000000c2e324d24d7eecd1fb",
  decimals: 8, multiplier: 1, paused: [], nav: 145, navAt: null, icon: null,
};

beforeEach(() => vi.resetAllMocks());

it("scrubs historical closes by keyboard while preserving the market price and NAV", async () => {
  vi.mocked(tokenPools).mockRejectedValue(new Error("Pool directory unavailable"));
  vi.mocked(candles).mockResolvedValue({
    candles: [
      { t: 1_700_000_000_000, o: 140, h: 141, l: 139, c: 140 },
      { t: 1_700_003_600_000, o: 140, h: 143, l: 140, c: 142 },
    ],
    staleSeconds: null,
  });
  render(<StockReadout stock={stock} spot={{
    price: 144, change: 1, depth: 10, pool: stock.address, symbol: stock.symbol, name: stock.name,
  }} />);
  const chart = await screen.findByRole("slider", { name: "AAPLc 7D price history" });
  expect(chart).toHaveAttribute("aria-valuetext", "$142.00, latest close");
  expect(tokenPools).not.toHaveBeenCalled();
  chart.focus();
  await userEvent.keyboard("{ArrowLeft}");
  expect(chart).toHaveAttribute("aria-valuenow", "0");
  expect(chart.getAttribute("aria-valuetext")).toMatch(/^\$140\.00 at /);
  expect(screen.getByText("$144.00")).toBeInTheDocument();
  expect(screen.getByText("Issuer NAV $145.00")).toBeInTheDocument();
});


it("uses daily trades inside the selected week when the hourly source fails", async () => {
  const now = Date.now();
  const day = 86_400_000;
  vi.mocked(tokenPools).mockResolvedValue([{
    address: stock.address, name: "AAPLc / USDC", dex: "uniswap",
    liquidityUsd: 10, volume24hUsd: 1, priceUsd: 144, change24hPct: null, isBase: false,
  }]);
  vi.mocked(candles).mockImplementation(async (_venue, _pool, _token, range) => {
    if (range === "7D") throw new Error("Hourly chart unavailable");
    return {
      candles: [10, 2, 1].map((offset) => ({ t: now - offset * day, o: 140, h: 142, l: 139, c: 141 })),
      staleSeconds: null,
    };
  });

  render(<StockReadout stock={stock} spot={null} />);
  expect(await screen.findByRole("slider", { name: "AAPLc 7D price history" })).toHaveAttribute("aria-valuemax", "1");
  expect(screen.getByText("price history / daily")).toBeInTheDocument();
});

it("reports an empty range without inventing a chart from NAV", async () => {
  vi.mocked(tokenPools).mockResolvedValue([]);
  render(<StockReadout stock={stock} spot={null} />);
  expect(await screen.findByText("No recorded trades in this range.")).toBeInTheDocument();
  expect(screen.queryByRole("slider")).not.toBeInTheDocument();
  expect(candles).not.toHaveBeenCalled();
});

it("stops requesting alternate pools when the chart provider rate-limits the request", async () => {
  vi.mocked(candles).mockRejectedValue(Object.assign(new Error("Too many requests"), { status: 429 }));
  render(<StockReadout stock={stock} spot={{
    price: 144, change: 1, depth: 10, pool: stock.address, symbol: stock.symbol, name: stock.name,
  }} />);

  expect(await screen.findByText("Chart provider is busy. Try again shortly.")).toBeInTheDocument();
  expect(tokenPools).not.toHaveBeenCalled();
  expect(candles).toHaveBeenCalledTimes(1);
});
