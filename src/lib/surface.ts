import { BRAND } from "@/brand";
import { checkAddress, toChecksumAddress } from "@/lib/address";

/** Dedicated launchpad subdomain & in-app path derived from BRAND so a rename updates every URL at once. */
export const LAUNCH_HOST = `launch.${BRAND.domain}`;
export const LAUNCH_ORIGIN = `https://${LAUNCH_HOST}`;
export const MAIN_ORIGIN = `https://${BRAND.domain}`;
export const LAUNCHPAD_PATH = "/launchpad";

/** True when served on the dedicated launchpad subdomain (or `launch.localhost` during local dev). */
export function isLaunchHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  return normalized === LAUNCH_HOST || normalized === "launch.localhost";
}

/** True when the current browser location should render the standalone launchpad surface at root. */
export function isLaunchSurface(loc: { readonly hostname: string; readonly search: string }): boolean {
  return isLaunchHost(loc.hostname) || new URLSearchParams(loc.search).get("surface") === "launch";
}

/** Join a launchpad base path (`""` or `"/launchpad"`) with a sub-path without duplicate slashes. */
export function launchpadPath(basePath: string, subPath = ""): string {
  const base = basePath.replace(/\/+$/, "");
  const cleanSub = subPath.replace(/^\/+/, "");
  if (!cleanSub) return base || "/";
  return `${base}/${cleanSub}`;
}

/** Absolute URL on the dedicated launchpad subdomain. */
export function launchUrl(path = "/coins"): string {
  const clean = `/${path.replace(/^\/+/, "")}`;
  return `${LAUNCH_ORIGIN}${clean}`;
}

/** Absolute URL on the main desktop/marketing origin. */
export function mainUrl(path = "/"): string {
  const clean = `/${path.replace(/^\/+/, "")}`;
  return `${MAIN_ORIGIN}${clean}`;
}

/** Deep-link URL opening a specific window inside the main desktop origin. */
export function desktopWindowUrl(id: string, extra: Readonly<Record<string, string>> = {}): string {
  const params = new URLSearchParams();
  params.set("do", id);
  for (const key of Object.keys(extra).sort()) {
    params.set(key, extra[key]!);
  }
  return `${MAIN_ORIGIN}/?${params.toString()}`;
}

/** Shareable URL for a coin: `/t/<addr>` on launch host, `/launchpad/t/<addr>` under `/launchpad`, else `/?do=coins&t=<addr>`. */
export function tokenShareUrl(
  token: string,
  loc: { readonly hostname: string; readonly origin: string; readonly pathname?: string },
): string {
  if (isLaunchHost(loc.hostname)) return `${loc.origin}/t/${token}`;
  if (loc.pathname?.startsWith(LAUNCHPAD_PATH)) return `${loc.origin}${LAUNCHPAD_PATH}/t/${token}`;
  return `${loc.origin}/?do=coins&t=${token}`;
}

/** Preserve `?surface=launch` across internal navigation when previewing the launchpad on localhost/main host. */
export function keepSurface(path: string, currentSearch: string): string {
  if (new URLSearchParams(currentSearch).get("surface") !== "launch") return path;
  const [pathname, existingQuery = ""] = path.split("?");
  const params = new URLSearchParams(existingQuery);
  params.set("surface", "launch");
  return `${pathname}?${params.toString()}`;
}

/** Validate a route token address through EIP-55; rejects malformed or checksum-mismatched inputs. */
export function normalizeTokenParam(raw: string | undefined): string | null {
  if (!raw) return null;
  const check = checkAddress(raw);
  return check.kind === "malformed" || check.kind === "mismatch" ? null : toChecksumAddress(raw);
}
