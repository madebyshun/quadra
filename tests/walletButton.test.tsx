import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const W = vi.hoisted(() => ({ session: {} as Record<string, unknown> }));
vi.mock("@/ui/WalletProvider", () => ({ useWalletSession: () => W.session }));
vi.mock("@/features/panels/WalletPanel", () => ({ WalletPanel: () => <div data-testid="picker" /> }));

import { WalletButton } from "@/ui/WalletButton";

const ACCOUNT = "0x92c0000000000000000000000000000000000000";

beforeEach(() => {
  W.session = { wallet: null, busy: false, connectedWith: { name: "Rabby", icon: null } };
});

describe("the standalone pages' wallet button", () => {
  it("opens and closes its own picker when nobody controls it", () => {
    render(<WalletButton />);
    fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
    expect(screen.getByTestId("picker")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Enter" });
    expect(screen.getByTestId("picker")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("picker")).toBeNull();
  });

  it("asks to switch to Base on the wrong chain, and says when it is connecting", () => {
    W.session = { ...W.session, wallet: { kind: "wrongChain" } };
    const { rerender } = render(<WalletButton />);
    expect(screen.getByRole("button", { name: "Switch to Base" })).toBeInTheDocument();
    W.session = { ...W.session, wallet: null, busy: true };
    rerender(<WalletButton />);
    expect(screen.getByRole("button", { name: "Connecting…" })).toBeDisabled();
  });

  it("shows the connected account, with the wallet's icon when it has one", () => {
    W.session = { ...W.session, wallet: { kind: "ready", account: ACCOUNT } };
    const { rerender, container } = render(<WalletButton />);
    expect(screen.getByRole("button", { name: /0x92c0/ })).toHaveAttribute("title", "Connected with Rabby");
    expect(container.querySelector("img")).toBeNull();
    W.session = { ...W.session, connectedWith: { name: "Rabby", icon: "data:image/png;base64,AA==" } };
    rerender(<WalletButton />);
    expect(container.querySelector("img")).toHaveAttribute("src", "data:image/png;base64,AA==");
    fireEvent.click(screen.getByRole("button", { name: /0x92c0/ }));
    fireEvent.click(screen.getByTestId("picker")); // a click inside the picker keeps it open
    expect(screen.getByTestId("picker")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("dialog", { name: "Connect wallet" })); // the backdrop closes it
    expect(screen.queryByTestId("picker")).toBeNull();
  });

  it("follows a parent that controls it", () => {
    const onOpenChange = vi.fn();
    render(<WalletButton open onOpenChange={onOpenChange} />);
    expect(screen.getByTestId("picker")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
