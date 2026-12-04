import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const contracts = vi.hoisted(() => ({ launchFactoryV3: "0x006Da367654a487bb277fe25ff54f0fE0f741377" as string | null }));
vi.mock("@/config/chain", async (orig) => {
  const real = await orig<typeof import("@/config/chain")>();
  return { ...real, CONTRACTS: new Proxy(real.CONTRACTS, { get: (t, k) => (k in contracts ? contracts[k as keyof typeof contracts] : t[k as keyof typeof t]) }) };
});

import { Builders } from "@/pages/Builders";

/** /builders: how a project launches here, from the app, an agent or no wallet, and what it earns. */
describe("the builders page", () => {
  const page = () => render(<MemoryRouter><Builders /></MemoryRouter>);

  it("says what a launch earns, how an agent prepares one, and what to know first", () => {
    page();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Launch your coin on Quadra.");
    expect(screen.getByText(/80% of every trading fee goes to you/)).toBeInTheDocument();
    expect(screen.getByLabelText("Prepare a launch")).toHaveTextContent(`${location.origin}/api/bot`);
    expect(screen.getByLabelText("Prepare a launch")).toHaveTextContent("with NVDAc 1%");
    expect(screen.getByRole("link", { name: "Open Launch" })).toHaveAttribute("href", "/?do=launch");
    expect(screen.getByRole("link", { name: "0x006D…1377" })).toHaveAttribute("href", "https://basescan.org/address/0x006Da367654a487bb277fe25ff54f0fE0f741377");
    expect(screen.getByText(/only for eligible persons outside the U.S./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Builders" })).toHaveAttribute("aria-current", "page");
  });

  it("names no factory when none is set", () => {
    contracts.launchFactoryV3 = null;
    page();
    expect(screen.queryByText(/Factory:/)).toBeNull();
  });
});
