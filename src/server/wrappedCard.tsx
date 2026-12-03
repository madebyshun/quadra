import { WRAP_HOME } from "@/server/wrapPath";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { Resvg } from "@resvg/resvg-js";
import { CARD_W } from "@/features/panels/BaseCard";
import { FORMATS, SUMMARY, WrappedFramed, WrappedOg, isFormat } from "@/features/panels/WrappedCard";
import { fontFiles } from "@/server/keyCard";
import { YEAR, type Wrapped } from "@/server/wrapped";

/**
 * Base Wrapped's links (2026-12-03), shaped like Key Check's `/k/`:
 *
 *   GET /w/<address>       a page whose og/twitter tags name the card, and that sends a person on to the window
 *   GET /w/<address>.png   the card, drawn by resvg with the fonts in src/server/fonts
 *   GET /w/<address>.json  the facts, for the window (the Alchemy key stays here, hard rule 14)
 *
 * Only a bare 0x address is taken, so a link cannot be made to say anything the chain does not. Without
 * ALCHEMY_API_KEY the facts answer a named 503 and the card falls back to the window's static picture.
 */

const ADDRESS = /\/w\/(0x[0-9a-fA-F]{40})(?:-([1-9]|10))?(\.png|\.json)?\/?$/;
const CACHE = "public, max-age=3600, s-maxage=86400";

export type WrappedCardDeps = {
  /** the year's facts, or null when no data key is set */
  readonly wrap: ((address: string) => Promise<Wrapped>) | null;
  readonly fonts?: readonly string[];
};

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export function wrapPage(address: string | null, origin: string, slide: number = SUMMARY): string {
  // the shared link names no wallet (the owner 2026-12-04): its picture is Base Wrapped's own, the window opens empty
  const app = address ? `${origin}/?do=wrapped&a=${address}` : `${origin}/?do=wrapped`;
  const title = `base wrapped ${YEAR} - quadra`;
  const description = `one wallet's ${YEAR} on base: what kind of wallet it was, its busiest month, and the fake tokens sent to it. wrap any wallet free, no wallet connect.`;
  const image = address ? `${origin}/w/${address}${slide === SUMMARY ? "" : `-${slide + 1}`}.png` : `${origin}/og/wrapped.png`;
  const og = [["og:title", title], ["og:description", description], ["og:image", image], ["og:image:width", "1600"], ["og:image:height", "900"], ["og:url", address ? `${origin}/w/${address}` : `${origin}${WRAP_HOME}`], ["og:type", "website"]]
    .map(([p, c]) => `<meta property="${p}" content="${escape(c!)}">`)
    .join("");
  const tw = [["twitter:card", "summary_large_image"], ["twitter:title", title], ["twitter:description", description], ["twitter:image", image]]
    .map(([p, c]) => `<meta name="${p}" content="${escape(c!)}">`)
    .join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escape(title)}</title>${og}${tw}<meta http-equiv="refresh" content="0;url=${escape(app)}"></head><body><a href="${escape(app)}">open base wrapped</a></body></html>`;
}

const json = (status: number, body: unknown, cache = "no-store") =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": cache } });

/** how long a read year is kept in this instance: the window's facts and every slide's picture share one read */
export const MEMO_MS = 15 * 60_000;

/** one per server instance (the dev server builds a handler per request) */
const MEMO = new Map<string, { at: number; year: Promise<Wrapped> }>();

export function wrappedCardHandler(deps: WrappedCardDeps, now: () => number = Date.now, memo: Map<string, { at: number; year: Promise<Wrapped> }> = MEMO) {
  const wrap = deps.wrap
    ? (address: string): Promise<Wrapped> => {
        const key = address.toLowerCase();
        const hit = memo.get(key);
        if (hit && now() - hit.at < MEMO_MS) return hit.year;
        const year = deps.wrap!(address);
        memo.set(key, { at: now(), year });
        // a failed read is not kept: the next request asks again
        year.catch(() => memo.delete(key));
        return year;
      }
    : null;
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? url.host;
    const proto = request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
    const origin = `${proto}://${host}`;
    if (url.pathname.replace(/\/$/, "") === WRAP_HOME) return new Response(wrapPage(null, origin), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": CACHE } });
    const m = ADDRESS.exec(url.pathname);
    if (!m) return new Response("Not a wallet address: /w/0x… (40 hex digits)", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
    const address = m[1]!;
    const slide = m[2] ? Number(m[2]) - 1 : SUMMARY;
    const kind = m[3];
    if (!kind) return new Response(wrapPage(address, origin, slide), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": CACHE } });
    const fallback = () => new Response(null, { status: 302, headers: { location: `${origin}/og/wrapped.png`, "cache-control": "no-store" } });
    if (!wrap) return kind === ".json" ? json(503, { error: "Base Wrapped waits on ALCHEMY_API_KEY in this deploy's environment." }) : fallback();
    let w: Wrapped;
    try {
      w = await wrap(address);
    } catch (e) {
      return kind === ".json" ? json(502, { error: `The year could not be read: ${e instanceof Error ? e.message : String(e)}` }) : fallback();
    }
    if (kind === ".json") return json(200, w, CACHE);
    // a bare link is the landscape preview; a numbered slide is the story picture (9:16) or the shape asked for
    const bare = !m[2];
    const f = url.searchParams.get("f");
    const format = isFormat(f) ? f : "story";
    const svg = renderToStaticMarkup(bare ? <WrappedOg w={w} /> : <WrappedFramed w={w} i={slide} format={format} />);
    const png = new Resvg(svg, {
      fitTo: { mode: "width", value: bare ? CARD_W : FORMATS[format].w },
      font: { loadSystemFonts: false, fontFiles: [...(deps.fonts ?? fontFiles(join(process.cwd(), "src", "server", "fonts")))], defaultFontFamily: "Inter", sansSerifFamily: "Inter", serifFamily: "Libre Baskerville", monospaceFamily: "JetBrains Mono" },
    })
      .render()
      .asPng();
    return new Response(new Uint8Array(png), { headers: { "content-type": "image/png", "cache-control": CACHE } });
  };
}
