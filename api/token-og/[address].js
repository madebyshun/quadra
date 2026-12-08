import { Resvg } from "@resvg/resvg-js";
import { join } from "node:path";
import { decodeFunctionResult, parseAbi } from "viem";

const ADDRESS = /^0x[0-9a-f]{40}$/i;
const hosts = ["quadracomputer.xyz", "www.quadracomputer.xyz", "launch.quadracomputer.xyz", process.env.VERCEL_URL];
const abi = parseAbi(["function symbol() view returns (string)", "function name() view returns (string)"]);
const escape = (value) => value.replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);

async function tokenIdentity(address) {
  const short = `${address.slice(0, 8)}…${address.slice(-6)}`;
  try {
    const response = await fetch(process.env.BASE_RPC_URL?.trim() || "https://base.publicnode.com", {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(2500),
      body: JSON.stringify(["0x95d89b41", "0x06fdde03"].map((data, id) => ({
        jsonrpc: "2.0", id, method: "eth_call", params: [{ to: address, data }, "latest"],
      }))),
    });
    const results = await response.json();
    const read = (id, functionName, limit) => {
      const data = results.find((entry) => entry.id === id)?.result;
      if (!data || data === "0x") return "";
      return Array.from(decodeFunctionResult({ abi, functionName, data }).replace(/[\u0000-\u001f\u007f]/g, "").trim()).slice(0, limit).join("");
    };
    return { symbol: read(0, "symbol", 18), name: read(1, "name", 56), short };
  } catch {
    return { symbol: "", name: "", short };
  }
}

const compactUsd = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2,
});
const priceUsd = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", maximumSignificantDigits: 4,
});
const positive = (raw) => {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
};

async function tokenMarket(address) {
  try {
    const response = await fetch(`https://api.dexscreener.com/token-pairs/v1/base/${address}`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return null;
    const pairs = await response.json();
    if (!Array.isArray(pairs)) return null;
    return pairs
      .filter((pair) => pair?.baseToken?.address?.toLowerCase() === address)
      .sort((a, b) => (positive(b.liquidity?.usd) ?? 0) - (positive(a.liquidity?.usd) ?? 0))[0] ?? null;
  } catch {
    return null;
  }
}

export async function GET(request) {
  const url = new URL(request.url);
  const segment = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
  const token = (url.searchParams.get("address") ?? url.searchParams.get("t") ?? segment).replace(/\.png$/i, "");
  if (!ADDRESS.test(token)) return new Response("Invalid token address", { status: 400 });
  const address = token.toLowerCase();
  const origin = hosts.includes(url.hostname) ? `https://${url.hostname}` : "https://quadracomputer.xyz";
  const identity = tokenIdentity(address);

  if (segment.endsWith(".png") || url.searchParams.get("format") === "png") {
    const logo = fetch(`${origin}/api/logo/${address}`, {
      headers: { "x-quadra": "1" },
      signal: AbortSignal.timeout(4500),
    }).then(async (response) => {
      const type = response.headers.get("content-type")?.split(";")[0];
      if (!response.ok || (type !== "image/png" && type !== "image/jpeg")) return null;
      const bytes = Buffer.from(await response.arrayBuffer());
      return bytes.length > 0 && bytes.length <= 512 * 1024 ? `data:${type};base64,${bytes.toString("base64")}` : null;
    }).catch(() => null);
    const [{ symbol, name, short }, pfp, market] = await Promise.all([identity, logo, tokenMarket(address)]);
    const cap = positive(market?.marketCap);
    const fdv = positive(market?.fdv);
    const price = positive(market?.priceUsd);
    const liquidity = positive(market?.liquidity?.usd);
    const quote = market?.quoteToken?.symbol;
    const stats = [
      [cap || !fdv ? "MARKET CAP" : "FDV", cap || fdv ? compactUsd.format(cap ?? fdv) : "—"],
      ["PRICE", price ? priceUsd.format(price) : "—"],
      ["LIQUIDITY", liquidity ? compactUsd.format(liquidity) : "—"],
    ];
    const label = symbol ? `$${symbol}` : short;
    const headingSize = Math.min(102, Math.floor(610 / Math.max(1, label.length) / 0.65));
    const title = name || "Token on Base";
    const titleLines = title.match(/.{1,32}(?:\s|$)|.{1,32}/gu) ?? [title];
    const svg = `<svg width="1200" height="630" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
      <defs><pattern id="dots" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#c6c9e8"/></pattern>
      <pattern id="stripes" width="1" height="4" patternUnits="userSpaceOnUse"><path d="M0 .5h1" stroke="#9e9a90"/></pattern>
      <clipPath id="portrait"><rect x="810" y="177" width="252" height="252"/></clipPath></defs>
      <rect width="1200" height="630" fill="#f3efe5"/><rect width="1200" height="630" fill="url(#dots)"/>
      <rect x="71" y="67" width="1076" height="501" fill="#24221e"/>
      <rect x="62" y="58" width="1076" height="501" fill="#fffdf6" stroke="#24221e" stroke-width="3"/>
      <rect x="62" y="58" width="1076" height="54" fill="#d7d5d0" stroke="#24221e" stroke-width="3"/>
      <rect x="84" y="76" width="17" height="17" fill="#f3efe5" stroke="#24221e" stroke-width="2"/>
      <rect x="350" y="78" width="581" height="14" fill="url(#stripes)"/>
      <g font-family="JetBrains Mono" font-weight="bold" fill="#24221e">
        <text x="119" y="92" font-size="20">quadra / launchpad</text>
        <text x="1113" y="92" text-anchor="end" font-size="19">BASE / 8453</text>
        <text x="101" y="178" font-size="18" letter-spacing="2" fill="#55534d">TOKEN ON BASE</text>
        <text x="96" y="270" font-family="Libre Baskerville" font-size="${headingSize}" font-style="italic" font-weight="normal" fill="#2422d8">${escape(label)}</text>
        ${titleLines.map((line, i) => `<text x="101" y="${316 + i * 32}" font-size="27">${escape(line.trim())}</text>`).join("")}
        ${stats.map(([label, value], i) => {
          const x = 101 + i * 222;
          return `<rect x="${x}" y="375" width="208" height="76" fill="#f3efe5" stroke="#b9b3a6"/>
            <text x="${x + 13}" y="399" font-size="16" fill="#55534d">${label}</text>
            <text x="${x + 13}" y="433" font-size="${value.length > 12 ? 19 : 26}" fill="#2422d8">${escape(value)}</text>`;
        }).join("")}
        <path d="M101 483h996" stroke="#b9b3a6" stroke-dasharray="4 4"/>
        <text x="101" y="523" font-size="19" fill="#55534d">${address}</text>
        ${typeof quote === "string" && quote ? `<text x="1097" y="523" text-anchor="end" font-size="16" fill="#55534d">PAIR / ${escape(quote.slice(0, 18))}</text>` : ""}
        <rect x="801" y="168" width="280" height="280" fill="#24221e"/>
        <rect x="794" y="161" width="280" height="280" fill="#d7d5d0" stroke="#24221e" stroke-width="2"/>
        <rect x="809" y="176" width="254" height="254" fill="#2422d8" stroke="#24221e" stroke-width="2"/>
        ${pfp ? `<image x="810" y="177" width="252" height="252" clip-path="url(#portrait)" preserveAspectRatio="xMidYMid slice" xlink:href="${pfp}"/>`
          : `<text x="936" y="323" text-anchor="middle" font-size="58" fill="#fffdf6">${escape(symbol ? symbol.slice(0, 5) : "Q")}</text>`}
      </g>
    </svg>`;
    const png = new Resvg(svg, { font: {
      loadSystemFonts: false,
      fontFiles: ["JetBrainsMono-Bold.ttf", "LibreBaskerville-Italic.ttf"].map((font) => join(process.cwd(), "src/server/fonts", font)),
      defaultFontFamily: "JetBrains Mono",
    } }).render().asPng();
    return new Response(png, { headers: {
      "content-type": "image/png",
      "cache-control": symbol && pfp && market ? "public, max-age=60, s-maxage=300" : "public, max-age=60",
    } });
  }

  const [page, { symbol, name, short }] = await Promise.all([
    fetch(`${origin}/index.html`, { signal: AbortSignal.timeout(3500) }).catch(() => null),
    identity,
  ]);
  if (!page?.ok) return new Response("Token page temporarily unavailable", { status: 503 });
  const title = name && symbol && name.toLowerCase() !== symbol.toLowerCase()
    ? `${name} ($${symbol}) | Quadra`
    : `${symbol ? `$${symbol}` : name || short} | Quadra`;
  const canonical = url.pathname.startsWith("/api/")
    ? `${origin}${url.searchParams.get("view") === "launch" ? "" : "/launchpad"}/t/${address}`
    : `${origin}${url.pathname}${url.search}`;
  const image = `${origin}/api/token-og/${address}.png?v=market1`;
  const description = `View ${name || symbol || short} on Base with Quadra.`;
  const tags = {
    description,
    "og:title": title, "og:description": description, "og:url": canonical, "og:image": image,
    "og:image:width": "1200", "og:image:height": "630", "og:image:alt": `${title} token card`,
    "twitter:card": "summary_large_image", "twitter:title": title,
    "twitter:description": description, "twitter:image": image,
  };
  let html = (await page.text()).replace(/<title>[^<]*<\/title>/, () => `<title>${escape(title)}</title>`);
  for (const [key, value] of Object.entries(tags)) {
    const tag = `<meta ${key.startsWith("og:") ? "property" : "name"}="${key}" content="${escape(value)}" />`;
    const existing = new RegExp(`<meta\\s+(?:name|property)="${key}"[^>]*>`);
    html = existing.test(html) ? html.replace(existing, () => tag) : html.replace("</head>", () => `    ${tag}\n  </head>`);
  }
  return new Response(html, { headers: {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "public, max-age=0, s-maxage=120",
  } });
}
