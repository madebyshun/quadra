import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { BRAND } from "@/brand";
import { toChecksumAddress } from "@/lib/address";
import {
  LAUNCHPAD_PATH,
  LAUNCH_HOST,
  LAUNCH_ORIGIN,
  MAIN_ORIGIN,
  desktopWindowUrl,
  isLaunchHost,
  isLaunchSurface,
  keepSurface,
  launchUrl,
  launchpadPath,
  mainUrl,
  normalizeTokenParam,
  tokenShareUrl,
} from "@/lib/surface";
import { LaunchpadApp } from "@/pages/Launchpad";
import { App } from "@/App";
import { useOpenWindow } from "@/features/openWindow";
import { tokenWindowId } from "@/features/registry";
import type { WalletSession } from "@/ui/WalletProvider";

const SAMPLE_LOWER = "0xb200000000000000000000bdb78b7b145fb15d7f";
const SAMPLE_CHECKSUM = toChecksumAddress(SAMPLE_LOWER);

const mockWallet: { current: WalletSession } = {
  current: {
    wallet: null,
    busy: false,
    connectedWith: { name: "Test wallet", icon: null },
    connectInjected: vi.fn(async () => {}),
    connectWalletConnect: vi.fn(async () => {}),
    disconnect: vi.fn(),
    signingProvider: vi.fn(() => {
      throw new Error("no provider");
    }),
  } as unknown as WalletSession,
};

vi.mock("@/ui/WalletProvider", () => ({
  WalletProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useWalletSession: () => mockWallet.current,
  useOptionalWalletSession: () => mockWallet.current,
}));

vi.mock("@/features/panels/CoinsPanel", () => ({
  CoinsPanel: () => {
    const open = useOpenWindow();
    return (
      <div data-testid="mock-coins">
        <button type="button" onClick={() => open?.("launch")}>
          trigger-launch
        </button>
        <button type="button" onClick={() => open?.("launch", { pair: SAMPLE_CHECKSUM })}>
          trigger-launch-pair
        </button>
        <button type="button" onClick={() => open?.(tokenWindowId(SAMPLE_CHECKSUM))}>
          trigger-token
        </button>
        <button type="button" onClick={() => open?.("wallet")}>
          trigger-wallet
        </button>
        <button type="button" onClick={() => open?.("stocks")}>
          trigger-stocks
        </button>
        <button type="button" onClick={() => open?.("profile", { a: SAMPLE_CHECKSUM })}>
          trigger-profile
        </button>
        <button type="button" onClick={() => open?.("coins")}>
          trigger-coins
        </button>
      </div>
    );
  },
}));

vi.mock("@/features/panels/WalletPanel", () => ({
  WalletPanel: () => <div data-testid="mock-wallet-panel">Wallet picker</div>,
}));

vi.mock("@/features/panels/BaseLaunch", () => ({
  BaseLaunch: () => <div data-testid="mock-create">Create form</div>,
}));

vi.mock("@/features/panels/StocksLaunchPanel", () => ({
  StocksLaunchPanel: () => <div data-testid="mock-stocks">Stocks directory</div>,
}));

vi.mock("@/features/panels/TokenWindow", () => ({
  TokenWindow: ({ address }: { address: string }) => <div data-testid="mock-token">{address}</div>,
}));

vi.mock("@/ui/TxToast", () => ({
  TxToast: () => null,
}));

describe("surface URL & host invariants", () => {
  it("recognizes only the exact launchpad subdomain and launch.localhost, rejecting lookalikes", () => {
    expect(isLaunchHost(LAUNCH_HOST)).toBe(true);
    expect(isLaunchHost(`  ${LAUNCH_HOST.toUpperCase()}  `)).toBe(true);
    expect(isLaunchHost("launch.localhost")).toBe(true);
    expect(isLaunchHost(BRAND.domain)).toBe(false);
    expect(isLaunchHost("localhost")).toBe(false);
    expect(isLaunchHost(`evil-${LAUNCH_HOST}`)).toBe(false);
    expect(isLaunchHost(`${LAUNCH_HOST}.evil.com`)).toBe(false);
    expect(isLaunchHost("")).toBe(false);
  });

  it("activates launch surface on launch host or ?surface=launch preview", () => {
    expect(isLaunchSurface({ hostname: LAUNCH_HOST, search: "" })).toBe(true);
    expect(isLaunchSurface({ hostname: "localhost", search: "?surface=launch" })).toBe(true);
    expect(isLaunchSurface({ hostname: BRAND.domain, search: "?foo=1&surface=launch" })).toBe(true);
    expect(isLaunchSurface({ hostname: BRAND.domain, search: "" })).toBe(false);
    expect(isLaunchSurface({ hostname: "localhost", search: "?surface=desktop" })).toBe(false);
  });

  it("canonicalizes launchpadPath, launchUrl, mainUrl, and desktopWindowUrl", () => {
    expect(launchpadPath("", "")).toBe("/");
    expect(launchpadPath("", "/create")).toBe("/create");
    expect(launchpadPath("/launchpad/", "")).toBe("/launchpad");
    expect(launchpadPath("/launchpad", "/t/0x123")).toBe("/launchpad/t/0x123");

    expect(launchUrl()).toBe(`${LAUNCH_ORIGIN}/coins`);
    expect(launchUrl("///create")).toBe(`${LAUNCH_ORIGIN}/create`);
    expect(mainUrl()).toBe(`${MAIN_ORIGIN}/`);
    expect(mainUrl("///about")).toBe(`${MAIN_ORIGIN}/about`);

    expect(desktopWindowUrl("stocks")).toBe(`${MAIN_ORIGIN}/?do=stocks`);
    expect(desktopWindowUrl("token", { z: "2", a: "1" })).toBe(`${MAIN_ORIGIN}/?do=token&a=1&z=2`);
  });

  it("produces clean share URLs on launch host, /launchpad path, and main desktop", () => {
    expect(tokenShareUrl(SAMPLE_CHECKSUM, { hostname: LAUNCH_HOST, origin: LAUNCH_ORIGIN })).toBe(
      `${LAUNCH_ORIGIN}/t/${SAMPLE_CHECKSUM}`,
    );
    expect(
      tokenShareUrl(SAMPLE_CHECKSUM, {
        hostname: BRAND.domain,
        origin: MAIN_ORIGIN,
        pathname: `${LAUNCHPAD_PATH}/t/${SAMPLE_CHECKSUM}`,
      }),
    ).toBe(`${MAIN_ORIGIN}${LAUNCHPAD_PATH}/t/${SAMPLE_CHECKSUM}`);
    expect(tokenShareUrl(SAMPLE_CHECKSUM, { hostname: BRAND.domain, origin: MAIN_ORIGIN, pathname: "/" })).toBe(
      `${MAIN_ORIGIN}${LAUNCHPAD_PATH}/t/${SAMPLE_CHECKSUM}`,
    );
  });

  it("preserves ?surface=launch only when previewing on non-launch host", () => {
    expect(keepSurface("/coins", "")).toBe("/coins");
    expect(keepSurface("/coins", "?surface=launch")).toBe("/coins?surface=launch");
    expect(keepSurface(`/create?pair=${SAMPLE_CHECKSUM}`, "?surface=launch")).toBe(
      `/create?pair=${SAMPLE_CHECKSUM}&surface=launch`,
    );
  });

  it("normalizes valid addresses to EIP-55 checksum and rejects malformed or mismatched addresses", () => {
    expect(normalizeTokenParam(undefined)).toBeNull();
    expect(normalizeTokenParam("")).toBeNull();
    expect(normalizeTokenParam("not-an-address")).toBeNull();
    expect(normalizeTokenParam(SAMPLE_LOWER)).toBe(SAMPLE_CHECKSUM);
    expect(normalizeTokenParam(SAMPLE_CHECKSUM)).toBe(SAMPLE_CHECKSUM);

    const bad = SAMPLE_CHECKSUM.replace("B", "b");
    expect(normalizeTokenParam(bad)).toBeNull();
  });
});

describe("Pons-inspired LaunchpadApp surface", () => {
  it("routes /, /coins, /launch, /create, /stocks, /t/:addr, /token/:addr, invalid tokens, and fallback *", () => {
    mockWallet.current = { ...mockWallet.current, wallet: null, busy: false };

    const { unmount } = render(
      <MemoryRouter initialEntries={["/"]}>
        <LaunchpadApp basePath="" />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("mock-coins")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "About" })[0]).toHaveAttribute("href", `${MAIN_ORIGIN}/about`);
    expect(screen.getAllByRole("link", { name: "Docs" })[0]).toHaveAttribute("href", `${MAIN_ORIGIN}/docs`);
    expect(screen.getAllByRole("link", { name: "Open the computer" })[0]).toHaveAttribute("href", `${MAIN_ORIGIN}/`);
    unmount();

    const rLaunch = render(
      <MemoryRouter initialEntries={["/launch"]}>
        <LaunchpadApp basePath="" />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("mock-create")).toBeInTheDocument();
    rLaunch.unmount();

    const rStocks = render(
      <MemoryRouter initialEntries={["/stocks"]}>
        <LaunchpadApp basePath="" />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("mock-stocks")).toBeInTheDocument();
    rStocks.unmount();

    const rToken = render(
      <MemoryRouter initialEntries={[`/token/${SAMPLE_LOWER}`]}>
        <LaunchpadApp basePath="" />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("mock-token")).toHaveTextContent(SAMPLE_CHECKSUM);
    expect(screen.getByRole("link", { name: "Check Token Verdict" })).toHaveAttribute(
      "href",
      `${MAIN_ORIGIN}/?do=safety&a=${SAMPLE_CHECKSUM}`,
    );
    expect(screen.getByRole("link", { name: "Open in Desktop" })).toHaveAttribute(
      "href",
      `${MAIN_ORIGIN}/?do=token&t=${SAMPLE_CHECKSUM}`,
    );
    rToken.unmount();

    const rInvalid = render(
      <MemoryRouter initialEntries={["/t/0xinvalid"]}>
        <LaunchpadApp basePath="" />
      </MemoryRouter>,
    );
    expect(screen.getByText("Token address not recognized")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to launches" })).toHaveAttribute("href", "/");
    rInvalid.unmount();

    const rUnknown = render(
      <MemoryRouter initialEntries={["/unknown-path"]}>
        <LaunchpadApp basePath="" />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("mock-coins")).toBeInTheDocument();
    rUnknown.unmount();
  });

  it("works directly under /launchpad/* on the main domain with in-app navigation", () => {
    const r = render(
      <MemoryRouter initialEntries={["/launchpad"]}>
        <App />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("mock-coins")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "About" })[0]).toHaveAttribute("href", "/about");
    expect(screen.getAllByRole("link", { name: "Docs" })[0]).toHaveAttribute("href", "/docs");

    fireEvent.click(screen.getByText("trigger-stocks"));
    expect(screen.getByTestId("mock-stocks")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("link", { name: "Launches" })[0]!);
    fireEvent.click(screen.getByText("trigger-token"));
    expect(screen.getByTestId("mock-token")).toHaveTextContent(SAMPLE_CHECKSUM);
    expect(screen.getByRole("link", { name: "Check Token Verdict" })).toHaveAttribute(
      "href",
      `/?do=safety&a=${SAMPLE_CHECKSUM}`,
    );

    fireEvent.click(screen.getAllByRole("link", { name: "Launchpad" })[0]!);
    fireEvent.click(screen.getByText("trigger-profile"));
    r.unmount();
  });

  it("maps OpenWindowProvider calls onto router navigation, wallet connect, and external desktop links", () => {
    const connectInjected = vi.fn(async () => {});
    const disconnect = vi.fn();
    mockWallet.current = {
      ...mockWallet.current,
      wallet: null,
      busy: false,
      connectInjected,
      disconnect,
    };
    const external = vi.fn();

    const { rerender } = render(
      <MemoryRouter initialEntries={["/?surface=launch"]}>
        <LaunchpadApp basePath="" onExternalNavigate={external} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByText("trigger-coins"));
    expect(screen.getByTestId("mock-coins")).toBeInTheDocument();

    // a wallet window opens the full picker (every installed wallet), never one hard-wired extension
    fireEvent.click(screen.getByText("trigger-wallet"));
    expect(screen.getByRole("dialog", { name: "Connect wallet" })).toBeInTheDocument();
    expect(screen.getByTestId("mock-wallet-panel")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Connect wallet" })).toBeNull();
    expect(connectInjected).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("trigger-profile"));
    expect(external).toHaveBeenCalledWith(`${MAIN_ORIGIN}/?do=profile&a=${SAMPLE_CHECKSUM}`);

    fireEvent.click(screen.getByText("trigger-launch"));
    expect(screen.getByTestId("mock-create")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("link", { name: "Launches" })[0]!);
    fireEvent.click(screen.getByText("trigger-launch-pair"));
    expect(screen.getByTestId("mock-create")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
    const dialog = screen.getByRole("dialog", { name: "Connect wallet" });
    fireEvent.click(dialog); // a click on the backdrop closes it
    expect(screen.queryByRole("dialog", { name: "Connect wallet" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Connect wallet" })).toBeNull();

    mockWallet.current = { ...mockWallet.current, busy: true };
    rerender(
      <MemoryRouter initialEntries={["/"]}>
        <LaunchpadApp basePath="" onExternalNavigate={external} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("button", { name: "Connecting…" })).toBeDisabled();

    mockWallet.current = {
      ...mockWallet.current,
      busy: false,
      wallet: { kind: "ready", account: SAMPLE_CHECKSUM },
    };
    rerender(
      <MemoryRouter initialEntries={["/"]}>
        <LaunchpadApp basePath="" onExternalNavigate={external} />
      </MemoryRouter>,
    );
    // a connected wallet shows its address; it opens the same picker, where Disconnect lives
    fireEvent.click(screen.getByRole("button", { name: /0x/ }));
    expect(screen.getByRole("dialog", { name: "Connect wallet" })).toBeInTheDocument();
    expect(disconnect).not.toHaveBeenCalled();
  });

  it("falls back to window.location.assign on subdomain external links and renders LaunchpadApp on ?surface=launch", () => {
    const assign = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, assign },
    });
    try {
      const { unmount } = render(
        <MemoryRouter initialEntries={["/"]}>
          <Routes>
            <Route path="*" element={<LaunchpadApp basePath="" />} />
          </Routes>
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByText("trigger-profile"));
      expect(assign).toHaveBeenCalledWith(`${MAIN_ORIGIN}/?do=profile&a=${SAMPLE_CHECKSUM}`);
      unmount();

      const appRender = render(
        <MemoryRouter initialEntries={["/?surface=launch"]}>
          <App />
        </MemoryRouter>,
      );
      expect(screen.getByTestId("mock-coins")).toBeInTheDocument();
      appRender.unmount();
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
    }
  });
});
