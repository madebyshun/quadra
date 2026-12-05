import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { Taskbar } from "@/ui/Taskbar";
import { WalletProvider } from "@/ui/WalletProvider";
import { BRAND } from "@/brand";
import { CONTRACTS } from "@/config/chain";
import { short } from "@/skills/format";
import type { WindowId } from "@/features/registry";

/**
 * `Taskbar` through `tests/app.test.tsx` only ever sees it with `onOpenFeature`
 * set (the Home page) or wired to a real navigate-home `onStart` (the standalone
 * pages) — and on those pages a Start click navigates away before the menu can be
 * observed, so the `onOpenFeature`-absent branch (a plain `Link` per item) is only
 * reachable by rendering the component directly, with an `onStart` that does not
 * unmount it out from under the click.
 */
function renderTaskbar(onOpenFeature?: (id: WindowId) => void) {
  const onStart = vi.fn();
  const onToggle = vi.fn();
  render(
    <MemoryRouter>
      {/* the tray reads the page's one wallet session — see `ui/WalletProvider.tsx` */}
      <WalletProvider>
        <Taskbar windows={[]} onToggle={onToggle} onStart={onStart} {...(onOpenFeature ? { onOpenFeature } : {})} />
      </WalletProvider>
    </MemoryRouter>,
  );
  return { onStart, onToggle };
}

describe("the menu bar's app menu, without a window manager to open into", () => {
  it("renders every feature as a link to /?do=<id> rather than a button", async () => {
    const user = userEvent.setup();
    renderTaskbar();
    await user.click(screen.getByRole("button", { name: BRAND.name }));
    const item = within(screen.getByRole("menu", { name: `${BRAND.name} menu` })).getByRole("menuitem", {
      name: /^Coins/,
    });
    expect(item.tagName).toBe("A");
    expect(item).toHaveAttribute("href", "/?do=coins");
  });

  it("closes the menu when a link item is clicked", async () => {
    const user = userEvent.setup();
    renderTaskbar();
    await user.click(screen.getByRole("button", { name: BRAND.name }));
    await user.click(
      within(screen.getByRole("menu", { name: `${BRAND.name} menu` })).getByRole("menuitem", { name: /^Coins/ }),
    );
    expect(screen.queryByRole("menu", { name: `${BRAND.name} menu` })).not.toBeInTheDocument();
  });

  it("closes the menu when a doc-page link item is clicked", async () => {
    const user = userEvent.setup();
    renderTaskbar();
    await user.click(screen.getByRole("button", { name: BRAND.name }));
    await user.click(
      within(screen.getByRole("menu", { name: `${BRAND.name} menu` })).getByRole("menuitem", { name: "Docs" }),
    );
    expect(screen.queryByRole("menu", { name: `${BRAND.name} menu` })).not.toBeInTheDocument();
  });

  it("calls onStart from the Windows menu's Show Desktop, and closes the menu", async () => {
    const user = userEvent.setup();
    const { onStart } = renderTaskbar();
    await user.click(screen.getByRole("button", { name: "Windows" }));
    await user.click(screen.getByRole("menuitem", { name: "Show Desktop" }));
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("links a folder's own menu back to the desktop too", async () => {
    const user = userEvent.setup();
    renderTaskbar();
    await user.click(screen.getByRole("button", { name: "Agents folder" }));
    expect(screen.getByRole("menuitem", { name: /^MCP/ })).toHaveAttribute("href", "/?do=mcp");
  });
});

describe("Home", () => {
  it("goes home on a standalone page, where there is no front door to open", async () => {
    const user = userEvent.setup();
    const { onStart } = renderTaskbar();
    await user.click(screen.getByRole("button", { name: "Home" }));
    expect(onStart).toHaveBeenCalledOnce();
  });
});

describe("the Windows menu", () => {
  it("lists every open window, checks the one in front, dims a hidden one, and toggles the picked one", async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    render(
      <MemoryRouter>
        <WalletProvider>
          <Taskbar
            windows={[
              { id: "send", title: "Send", minimized: false, focused: true },
              { id: "swap", title: "Swap", minimized: true, focused: false },
            ]}
            onToggle={onToggle}
            onStart={() => {}}
          />
        </WalletProvider>
      </MemoryRouter>,
    );
    await user.click(screen.getByRole("button", { name: "Windows" }));
    const send = screen.getByRole("menuitemcheckbox", { name: "Send" });
    const swap = screen.getByRole("menuitemcheckbox", { name: "Swap" });
    expect(send).toHaveAttribute("aria-checked", "true");
    expect(swap).toHaveAttribute("aria-checked", "false");
    expect(swap).toHaveAccessibleDescription("Minimized");
    expect(swap).toHaveClass("menu__item--hidden");
    await user.click(swap);
    expect(onToggle).toHaveBeenCalledWith("swap");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("opens the wallet window when the connected address in the tray is clicked", async () => {
    const user = userEvent.setup();
    const { BASE } = await import("@/config/chain");
    const ACCOUNT = "0xabcdef0123456789abcdef0123456789abcdef01";
    vi.stubGlobal("ethereum", {
      request: ({ method }: { method: string }) =>
        method === "eth_accounts" ? Promise.resolve([ACCOUNT]) : method === "eth_chainId" ? Promise.resolve(BASE.idHex) : Promise.resolve(null),
    });
    const onOpenFeature = vi.fn();
    renderTaskbar(onOpenFeature);
    const btn = await screen.findByRole("button", { name: /^0x[0-9a-fA-F]{4}…[0-9a-fA-F]{4}$/ });
    await user.click(btn);
    expect(onOpenFeature).toHaveBeenCalledWith("wallet");
    vi.unstubAllGlobals();
  });

  it("shows the official token CA in the menu bar and hides it cleanly when unset", () => {
    const token = CONTRACTS.token!;
    const a = render(
      <MemoryRouter>
        <WalletProvider>
          <Taskbar windows={[]} onToggle={() => {}} onStart={() => {}} />
        </WalletProvider>
      </MemoryRouter>,
    );
    const bar = within(screen.getByLabelText("Menu bar"));
    const group = bar.getByRole("group", { name: `Official ${BRAND.ticker} contract` });
    expect(group).toHaveTextContent(short(token));
    expect(within(group).getByRole("link", { name: "basescan" })).toHaveAttribute("href", `https://basescan.org/token/${token}`);
    a.unmount();

    (CONTRACTS as { token: string | null }).token = null;
    try {
      render(
        <MemoryRouter>
          <WalletProvider>
            <Taskbar windows={[]} onToggle={() => {}} onStart={() => {}} />
          </WalletProvider>
        </MemoryRouter>,
      );
      expect(screen.queryByRole("group", { name: `Official ${BRAND.ticker} contract` })).toBeNull();
    } finally {
      (CONTRACTS as { token: string | null }).token = token;
    }
  });
});
