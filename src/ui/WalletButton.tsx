import { useEffect, useState } from "react";
import { WalletPanel } from "@/features/panels/WalletPanel";
import { short } from "@/skills/format";
import { useWalletSession } from "@/ui/WalletProvider";

/**
 * Full multi-wallet picker button + Platinum modal for standalone pages (`/launchpad`, `/chat`).
 *
 * Renders the exact same `WalletPanel` (`WalletActions`: EIP-6963 MetaMask/Rabby/Phantom/etc.,
 * WalletConnect, Coinbase Smart Wallet, chain switch, account switch, disconnect) that the
 * desktop app uses — never hardcoding `connectInjected()` so users with multiple extensions
 * can pick any wallet instead of being forced into whichever extension claimed `window.ethereum`.
 */
export function WalletButton({
  open: controlledOpen,
  onOpenChange,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
} = {}) {
  const { wallet, busy, connectedWith } = useWalletSession();
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = onOpenChange ?? setInternalOpen;

  const ready = wallet?.kind === "ready" ? wallet : null;
  const wrongChain = wallet?.kind === "wrongChain";

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  return (
    <>
      <div className="lp__wallet">
        {ready ? (
          <button
            type="button"
            className="lp__wallet-btn lp__wallet-btn--quiet"
            onClick={() => setOpen(true)}
            title={`Connected with ${connectedWith.name}`}
          >
            {connectedWith.icon ? (
              <img className="wallet-icon" src={connectedWith.icon} alt="" style={{ width: 14, height: 14, verticalAlign: "-2px", marginRight: 6 }} />
            ) : null}
            {short(ready.account)}
          </button>
        ) : (
          <button
            type="button"
            className="lp__wallet-btn"
            disabled={busy}
            onClick={() => setOpen(true)}
          >
            {busy ? "Connecting…" : wrongChain ? "Switch to Base" : "Connect wallet"}
          </button>
        )}
      </div>

      {open ? (
        <div
          className="lp__wallet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Connect wallet"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="folio lp__wallet-modal">
            <div className="folio__bar lp__folio-bar">
              <span className="lp__folio-title">
                <span aria-hidden="true">▣</span>
                <span>Connect wallet</span>
              </span>
              <button
                type="button"
                className="lp__wallet-btn lp__wallet-btn--quiet"
                onClick={() => setOpen(false)}
              >
                Close
              </button>
            </div>
            <div className="folio__body lp__wallet-modal-body">
              <WalletPanel />
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
