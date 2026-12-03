import { readdirSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { Resvg } from "@resvg/resvg-js";
import { keyCheck } from "@/skills/keycheck";
import type { Report } from "@/skills/types";
import { keyCard, KeySvg } from "@/features/panels/KeyShare";
import { checkedAt } from "@/features/panels/VerdictShare";
import { CARD_W } from "@/features/panels/BaseCard";

/**
 * A Key Check link that previews itself (2026-12-03, the owner approved resvg, fonts and this route).
 * X, Telegram and Discord read a link's HTML only, so a card the browser drew never reached them: a post
 * showed a bare link. Now:
 *
 *   GET /k/<address>      a small page whose og/twitter tags name the card below, and that sends a person
 *                         straight on to the check in the app
 *   GET /k/<address>.png  the card itself: the check run here, `KeySvg` drawn by resvg with the fonts in
 *                         src/server/fonts (Inter, JetBrains Mono, Libre Baskerville Italic, all OFL)
 *
 * The exception to og.ts's rule that cards are static files: this one names a live finding, so it is
 * drawn on request and cached at the edge for a day, like any figure a platform would cache anyway.
 * Only a bare 0x address is taken (no name lookups), so a link cannot be made to say anything the
 * chain does not.
 */

const ADDRESS = /\/k\/(0x[0-9a-fA-F]{40})(\.png)?\/?$/;
/** the platforms cache a card for days; the edge keeps ours a day, the browser an hour */
const CACHE = "public, max-age=3600, s-maxage=86400";

export type KeyCardDeps = {
  readonly check?: (address: string) => Promise<Report>;
  /** font files for resvg */
  readonly fonts?: readonly string[];
  readonly now?: () => number;
};

/** Every font file in a folder. */
export function fontFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((f) => /\.(ttf|otf)$/.test(f))
    .map((f) => join(dir, f));
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** The page a link opens: tags for the platforms' bots, and a hop into the app for people. */
export function keyPage(address: string, origin: string): string {
  const app = `${origin}/?do=safety&run-safety=${encodeURIComponent(`keycheck ${address}`)}`;
  const title = "is this wallet's key on chain? - quadra key check";
  const description = "what type of wallet is it, and how long has its public key been on chain? check any wallet free, no wallet connect.";
  const image = `${origin}/k/${address}.png`;
  const tags = [
    ["og:title", title],
    ["og:description", description],
    ["og:image", image],
    ["og:image:width", "1600"],
    ["og:image:height", "900"],
    ["og:url", `${origin}/k/${address}`],
    ["og:type", "website"],
  ]
    .map(([p, c]) => `<meta property="${p}" content="${escape(c!)}">`)
    .join("");
  const twitter = [
    ["twitter:card", "summary_large_image"],
    ["twitter:title", title],
    ["twitter:description", description],
    ["twitter:image", image],
  ]
    .map(([n, c]) => `<meta name="${n}" content="${escape(c!)}">`)
    .join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escape(title)}</title>${tags}${twitter}<meta http-equiv="refresh" content="0;url=${escape(app)}"></head><body><a href="${escape(app)}">open the key check</a></body></html>`;
}

/** The card as SVG markup, for a finished check. */
export function keySvgMarkup(report: Report, origin: string, now: number): string | null {
  const c = keyCard(report);
  return c ? renderToStaticMarkup(<KeySvg c={c} when={checkedAt(now)} origin={origin} />) : null;
}

/** The handler: the page, or the card as a PNG. */
export function keyCardHandler(deps: KeyCardDeps = {}) {
  const check = deps.check ?? keyCheck;
  const now = deps.now ?? Date.now;
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? url.host;
    const proto = request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
    const origin = `${proto}://${host}`;
    const m = ADDRESS.exec(url.pathname);
    if (!m) return new Response("Not a wallet address: /k/0x… (40 hex digits)", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
    const address = m[1]!;
    if (!m[2]) return new Response(keyPage(address, origin), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": CACHE } });
    let svg: string | null = null;
    try {
      svg = keySvgMarkup(await check(address), origin, now());
    } catch {
      svg = null;
    }
    // a check that could not finish shows the window's static card rather than a half-drawn one
    if (svg === null) return new Response(null, { status: 302, headers: { location: `${origin}/og/safety.png`, "cache-control": "no-store" } });
    const png = new Resvg(svg, {
      fitTo: { mode: "width", value: CARD_W },
      font: { loadSystemFonts: false, fontFiles: [...(deps.fonts ?? fontFiles(join(process.cwd(), "src", "server", "fonts")))], defaultFontFamily: "Inter", sansSerifFamily: "Inter", serifFamily: "Libre Baskerville", monospaceFamily: "JetBrains Mono" },
    })
      .render()
      .asPng();
    return new Response(new Uint8Array(png), { headers: { "content-type": "image/png", "cache-control": CACHE } });
  };
}
