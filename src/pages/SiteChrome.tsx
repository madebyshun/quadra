import { Link } from "react-router-dom";
import { BRAND } from "@/brand";
import { BASE } from "@/config/chain";
import { LAUNCHPAD_PATH, mainUrl } from "@/lib/surface";
import { Icon } from "@/ui/icons";

export type SitePage = "launchpad" | "stocks" | "about" | "docs" | "developers" | "builders";

const SITE_LINKS: readonly { readonly id: SitePage; readonly label: string; readonly path: string }[] = [
  { id: "launchpad", label: "Launchpad", path: LAUNCHPAD_PATH },
  { id: "about", label: "About", path: "/about" },
  { id: "stocks", label: "Stocks", path: `${LAUNCHPAD_PATH}/stocks` },
  { id: "docs", label: "Docs", path: "/docs" },
  { id: "developers", label: "Developers", path: "/developers" },
  { id: "builders", label: "Builders", path: "/builders" },
];

/**
 * Shared editorial header bar across `/launchpad`, `/about`, `/docs`, and `/developers`.
 * Keeps brand mark, link order, active state, and right CTA identical on every standalone page.
 */
export function SiteHeader({
  current,
  id,
  navLabel,
  desktopLabel = "Open the computer",
  isSubdomain = false,
  brandTo,
  launchpadTo = LAUNCHPAD_PATH,
  stocksTo = `${LAUNCHPAD_PATH}/stocks`,
}: {
  current: SitePage;
  id?: string;
  navLabel: string;
  desktopLabel?: string;
  isSubdomain?: boolean;
  brandTo?: string;
  launchpadTo?: string;
  stocksTo?: string;
}) {
  const logoTarget = brandTo ?? launchpadTo;
  const activeClass = (page: SitePage) => (current === page ? "site__nav-active" : undefined);

  return (
    <header className="about__bar" id={id}>
      <Link to={logoTarget} className="about__brand">
        <img src="/brand/icon.svg" width="30" height="30" alt="" />
        <span>{BRAND.name.toLowerCase()}</span>
      </Link>
      <nav aria-label={navLabel}>
        {SITE_LINKS.map((item) => {
          const isActive = current === item.id;
          if (item.id === "launchpad" || item.id === "stocks") {
            return (
              <Link
                key={item.id}
                to={item.id === "stocks" ? stocksTo : launchpadTo}
                className={activeClass(item.id)}
                aria-current={isActive ? "page" : undefined}
              >
                {item.id === "stocks" ? <span className="site__nav-icon" aria-hidden="true"><Icon id="stocks" /></span> : null}
                {item.label}
              </Link>
            );
          }
          if (isSubdomain) {
            return (
              <a key={item.id} href={mainUrl(item.path)}>
                {item.label}
              </a>
            );
          }
          return (
            <Link
              key={item.id}
              to={item.path}
              className={activeClass(item.id)}
              aria-current={isActive ? "page" : undefined}
            >
              {item.label}
            </Link>
          );
        })}
        {isSubdomain ? (
          <a href={mainUrl("/")} className="about__button about__button--small">
            {desktopLabel}
          </a>
        ) : (
          <Link to="/" state={{ fromPage: true }} className="about__button about__button--small">
            {desktopLabel}
          </Link>
        )}
      </nav>
    </header>
  );
}

/**
 * Shared compact cobalt colophon footer for `/launchpad`, `/docs`, and `/developers`.
 */
export function SiteFooter({
  navLabel,
  topId,
  isSubdomain = false,
  launchpadTo = LAUNCHPAD_PATH,
}: {
  navLabel: string;
  topId?: string;
  isSubdomain?: boolean;
  launchpadTo?: string;
}) {
  return (
    <footer className="about__foot">
      <div className="about__foot-inner site__foot-inner">
        <div className="about__colophon">
          <span>
            {BRAND.name} · built on {BASE.name}
          </span>
          <nav aria-label={navLabel}>
            <Link to={launchpadTo}>Launchpad</Link>
            {isSubdomain ? (
              <>
                <a href={mainUrl("/about")}>About</a>
                <a href={mainUrl("/docs")}>Docs</a>
                <a href={mainUrl("/developers")}>Developers</a>
                <a href={mainUrl("/llms.txt")}>llms.txt</a>
                <a href={mainUrl("/")}>Open the computer</a>
              </>
            ) : (
              <>
                <Link to="/about">About</Link>
                <Link to="/docs">Docs</Link>
                <Link to="/developers">Developers</Link>
                <Link to="/" state={{ fromPage: true }}>
                  Open the computer
                </Link>
              </>
            )}
            {topId ? <a href={`#${topId}`}>Back to top ↑</a> : null}
            <a href={`https://x.com/${BRAND.x.slice(1)}`} target="_blank" rel="noopener noreferrer">
              X <span aria-hidden="true">↗</span>
            </a>
          </nav>
        </div>
      </div>
    </footer>
  );
}
