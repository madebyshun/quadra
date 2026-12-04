import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { candles, tokenPools, type BaseStock } from "@/adapters/http/markets";
import { StockReadout } from "@/features/panels/StockReadout";

vi.mock("@/adapters/http/markets", () => ({
  candles: vi.fn(),
  tokenPools: vi.fn(),
}));

it("scrubs historical closes by keyboard while preserving the market price and NAV", async () => {
  const stock: BaseStock = {
    ticker: "AAPL", symbol: "AAPLc", name: "Apple Inc.",
    address: "0xb200000000000000000000c2e324d24d7eecd1fb",
    decimals: 8, multiplier: 1, paused: [], nav: 145, navAt: null, icon: null,
  };
  vi.mocked(tokenPools).mockResolvedValue([]);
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
  chart.focus();
  await userEvent.keyboard("{ArrowLeft}");
  expect(chart).toHaveAttribute("aria-valuenow", "0");
  expect(chart.getAttribute("aria-valuetext")).toMatch(/^\$140\.00 at /);
  expect(screen.getByText("$144.00")).toBeInTheDocument();
  expect(screen.getByText("Issuer NAV $145.00")).toBeInTheDocument();
});
