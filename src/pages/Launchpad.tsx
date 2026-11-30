import { useCallback, type ReactNode } from "react";
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { BASE } from "@/config/chain";
import { OpenWindowProvider } from "@/features/openWindow";
import { BaseLaunch } from "@/features/panels/BaseLaunch";
import { CoinsPanel } from "@/features/panels/CoinsPanel";
import { StocksLaunchPanel } from "@/features/panels/StocksLaunchPanel";
import { TokenWindow } from "@/features/panels/TokenWindow";
import { isTokenWindow, tokenAddressOf, type WindowId } from "@/features/registry";
import { desktopWindowUrl, keepSurface, launchpadPath, normalizeTokenParam } from "@/lib/surface";
import { SiteFooter, SiteHeader } from "@/pages/SiteChrome";
import { short } from "@/skills/format";
import { TxToast } from "@/ui/TxToast";
import { useWalletSession } from "@/ui/WalletProvider";
import "@/styles/folio.css";
import "./About.css";
import "./Launchpad.css";

function LaunchpadFolioControls({
  launchesTo,
  stocksTo,
  createTo,
  walletControl,
}: {
  launchesTo: string;
  stocksTo: string;
  createTo: string;
  walletControl: ReactNode;
}) {
  const cls = ({ isActive }: { isActive: boolean }) =>
    `lp__subtab${isActive ? " lp__subtab--active" : ""}`;
  return (
    <div className="lp__folio-right">
      <div className="lp__subtabs" role="navigation" aria-label="Launchpad views">
        <NavLink to={launchesTo} end className={cls}>
          Launches
        </NavLink>
        <NavLink to={stocksTo} className={cls}>
          Stocks
        </NavLink>
        <NavLink to={createTo} className={cls}>
          Create
        </NavLink>
      </div>
      {walletControl}
    </div>
  );
}

function LaunchTokenRoute({
  basePath,
  isSubdomain,
  walletControl,
}: {
  basePath: string;
  isSubdomain: boolean;
  walletControl: ReactNode;
}) {
  const { address } = useParams();
  const { search } = useLocation();
  const valid = normalizeTokenParam(address);
  const backTo = keepSurface(launchpadPath(basePath), search);

  if (!valid) {
    return (
      <main className="lp__wrap">
        <figure className="folio lp__folio">
          <div className="folio__bar">
            <span aria-hidden="true">▣</span>
            <span>Launchpad / Token</span>
            <span>{BASE.name}</span>
          </div>
          <div className="folio__body lp__folio-body lp__invalid">
            <h1>Token address not recognized</h1>
            <p className="dim">The link does not carry a valid {BASE.name} contract address.</p>
            <Link className="about__button about__button--small lp__button--primary" to={backTo}>
              Back to launches
            </Link>
          </div>
        </figure>
      </main>
    );
  }

  const safetyHref = desktopWindowUrl("safety", { a: valid });
  const desktopHref = desktopWindowUrl("token", { t: valid });

  return (
    <main className="lp__wrap">
      <Link className="lp__back" to={backTo}>
        &lt; Back to launches
      </Link>
      <figure className="folio lp__folio" aria-label={`Token ${valid}`}>
        <div className="folio__bar lp__folio-bar">
          <span className="lp__folio-title">
            <span aria-hidden="true">▣</span>
            <span>Launchpad / {short(valid)}</span>
          </span>
          <div className="lp__folio-right">{walletControl}</div>
        </div>
        <div className="folio__body lp__folio-body">
          <TokenWindow address={valid} />
          <div className="lp__token-links">
            <span className="dim">Need the full toolkit for this token?</span>
            <div className="lp__token-links-group">
              {isSubdomain ? (
                <>
                  <a href={safetyHref}>Check Token Verdict</a>
                  <a href={desktopHref}>Open in Desktop</a>
                </>
              ) : (
                <>
                  <Link to={`/?do=safety&a=${valid}`}>Check Token Verdict</Link>
                  <Link to={`/?do=token&t=${valid}`}>Open in Desktop</Link>
                </>
              )}
            </div>
          </div>
        </div>
      </figure>
    </main>
  );
}

/**
 * Primary Launchpad surface (`/launchpad/*` on the main domain, or root on `launch.<domain>`).
 *
 * Uses the exact same `SiteHeader` (`Open the computer`) and `SiteFooter` as `/about`, `/docs`,
 * and `/developers`, with the wallet control integrated cleanly inside the `.folio` workspace bar.
 */
export function LaunchpadApp({
  basePath = "",
  onExternalNavigate,
}: {
  basePath?: string;
  onExternalNavigate?: (url: string) => void;
} = {}) {
  const navigate = useNavigate();
  const location = useLocation();
  const { wallet, busy, connectInjected, disconnect } = useWalletSession();
  const ready = wallet?.kind === "ready" ? wallet : null;
  const isSubdomain = basePath === "";

  const visitExternal = useCallback(
    (url: string) => {
      if (onExternalNavigate) onExternalNavigate(url);
      else window.location.assign(url);
    },
    [onExternalNavigate],
  );

  const openWindow = useCallback(
    (id: WindowId, extra: Readonly<Record<string, string>> = {}) => {
      if (id === "coins") {
        navigate(keepSurface(launchpadPath(basePath), location.search));
        return;
      }
      if (id === "stocks") {
        navigate(keepSurface(launchpadPath(basePath, "stocks"), location.search));
        return;
      }
      if (id === "launch") {
        const pair = extra.pair ? `?pair=${encodeURIComponent(extra.pair)}` : "";
        navigate(keepSurface(`${launchpadPath(basePath, "create")}${pair}`, location.search));
        return;
      }
      if (isTokenWindow(id)) {
        navigate(keepSurface(launchpadPath(basePath, `t/${tokenAddressOf(id)}`), location.search));
        return;
      }
      if (id === "wallet") {
        void connectInjected();
        return;
      }
      if (!isSubdomain) {
        const params = new URLSearchParams({ do: id, ...extra });
        navigate(`/?${params.toString()}`);
        return;
      }
      visitExternal(desktopWindowUrl(id, extra));
    },
    [navigate, basePath, location.search, connectInjected, isSubdomain, visitExternal],
  );

  const launchesTo = keepSurface(launchpadPath(basePath), location.search);
  const createTo = keepSurface(launchpadPath(basePath, "create"), location.search);
  const stocksTo = keepSurface(launchpadPath(basePath, "stocks"), location.search);
  const normPath = location.pathname.replace(/\/+$/, "") || "/";
  const baseNorm = basePath.replace(/\/+$/, "") || "/";
  const isLaunchesView = normPath === baseNorm || normPath === launchpadPath(basePath, "coins");

  const walletControl = (
    <div className="lp__wallet">
      {ready ? (
        <>
          <span className="lp__wallet-addr">{short(ready.account)}</span>
          <button
            type="button"
            className="lp__wallet-btn lp__wallet-btn--quiet"
            onClick={() => disconnect()}
          >
            Disconnect
          </button>
        </>
      ) : (
        <button
          type="button"
          className="lp__wallet-btn"
          disabled={busy}
          onClick={() => void connectInjected()}
        >
          {busy ? "Connecting…" : "Connect wallet"}
        </button>
      )}
    </div>
  );

  return (
    <OpenWindowProvider open={openWindow}>
      <div className="about lp">
        <SiteHeader
          current="launchpad"
          id="launchpad-top"
          navLabel="Launchpad navigation"
          isSubdomain={isSubdomain}
          brandTo={launchesTo}
          launchpadTo={launchesTo}
        />

        {/* Keep CoinsPanel mounted across Launchpad tab switches so returning to Launches is 0ms instant. */}
        <main className="lp__wrap" hidden={!isLaunchesView}>
          <section className="lp__intro" aria-labelledby="lp-launches-title">
            <div className="lp__intro-copy">
              <h1 id="lp-launches-title">
                Launch on <em>{BASE.name}.</em>
              </h1>
              <p>
                Give a coin a market paired with ETH, Base crypto, or 47 tokenized US stocks. Fixed supply, zero admin, and permanently locked Uniswap v4 liquidity.
              </p>
            </div>
            <div className="lp__intro-actions">
              <Link className="about__button lp__button--primary" to={createTo}>
                Launch a token
              </Link>
              <Link className="about__text-link" to={stocksTo}>
                Browse US stocks
              </Link>
            </div>
          </section>

          <figure className="folio lp__folio" aria-label="Launches">
            <div className="folio__bar lp__folio-bar">
              <span className="lp__folio-title">
                <span aria-hidden="true">▣</span>
                <span>System / Launchpad on {BASE.name}</span>
              </span>
              <LaunchpadFolioControls
                launchesTo={launchesTo}
                stocksTo={stocksTo}
                createTo={createTo}
                walletControl={walletControl}
              />
            </div>
            <div className="folio__body lp__folio-body">
              <CoinsPanel />
            </div>
          </figure>
        </main>

        <Routes>
          <Route index element={null} />
          <Route path="coins" element={<Navigate to={launchesTo} replace />} />
          <Route
            path="create"
            element={
              <main className="lp__wrap">
                <section className="lp__intro" aria-labelledby="lp-create-title">
                  <div className="lp__intro-copy">
                    <h1 id="lp-create-title">
                      Create a <em>token.</em>
                    </h1>
                    <p>
                      Pick a quote pair, choose a 1% or 3% ongoing fee, and review the opening parameters before signing in your own wallet.
                    </p>
                  </div>
                </section>

                <figure className="folio lp__folio" aria-label="Create a token">
                  <div className="folio__bar lp__folio-bar">
                    <span className="lp__folio-title">
                      <span aria-hidden="true">▣</span>
                      <span>LaunchFactoryV3 / Uniswap v4</span>
                    </span>
                    <LaunchpadFolioControls
                      launchesTo={launchesTo}
                      stocksTo={stocksTo}
                      createTo={createTo}
                      walletControl={walletControl}
                    />
                  </div>
                  <div className="folio__body lp__folio-body">
                    <BaseLaunch />
                  </div>
                </figure>
              </main>
            }
          />
          <Route path="launch" element={<Navigate to={createTo} replace />} />
          <Route
            path="stocks"
            element={
              <main className="lp__wrap">
                <section className="lp__intro" aria-labelledby="lp-stocks-title">
                  <div className="lp__intro-copy">
                    <h1 id="lp-stocks-title">
                      US stocks on <em>{BASE.name}.</em>
                    </h1>
                    <p>
                      Trade Coinbase tokenized stocks directly or launch a coin paired with any enabled stock quote.
                    </p>
                  </div>
                  <div className="lp__intro-actions">
                    <Link className="about__button lp__button--primary" to={createTo}>
                      Launch a token
                    </Link>
                  </div>
                </section>

                <figure className="folio lp__folio" aria-label="Stocks">
                  <div className="folio__bar lp__folio-bar">
                    <span className="lp__folio-title">
                      <span aria-hidden="true">▣</span>
                      <span>Launchpad / Tokenized Stocks</span>
                    </span>
                    <LaunchpadFolioControls
                      launchesTo={launchesTo}
                      stocksTo={stocksTo}
                      createTo={createTo}
                      walletControl={walletControl}
                    />
                  </div>
                  <div className="folio__body lp__folio-body">
                    <StocksLaunchPanel />
                  </div>
                </figure>
              </main>
            }
          />
          <Route
            path="t/:address"
            element={<LaunchTokenRoute basePath={basePath} isSubdomain={isSubdomain} walletControl={walletControl} />}
          />
          <Route
            path="token/:address"
            element={<LaunchTokenRoute basePath={basePath} isSubdomain={isSubdomain} walletControl={walletControl} />}
          />
          <Route path="*" element={<Navigate to={launchesTo} replace />} />
        </Routes>

        <SiteFooter navLabel="Launchpad footer" topId="launchpad-top" isSubdomain={isSubdomain} launchpadTo={launchesTo} />
        <TxToast />
      </div>
    </OpenWindowProvider>
  );
}
