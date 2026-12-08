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

export async function GET(request) {
  const url = new URL(request.url);
  const segment = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
  const token = (url.searchParams.get("address") ?? url.searchParams.get("t") ?? segment).replace(/\.png$/i, "");
  if (!ADDRESS.test(token)) return new Response("Invalid token address", { status: 400 });
  const address = token.toLowerCase();
  const origin = hosts.includes(url.hostname) ? `https://${url.hostname}` : "https://quadracomputer.xyz";
  const identity = tokenIdentity(address);

  if (segment.endsWith(".png") || url.searchParams.get("format") === "png") {
    const { symbol, name, short } = await identity;
    const label = symbol ? `$${symbol}` : short;
    const svg = `<svg width="1200" height="630" xmlns="http://www.w3.org/2000/svg">
      <defs><pattern id="dots" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#c6c9e8"/></pattern></defs>
      <rect width="1200" height="630" fill="#f3efe5"/><rect width="1200" height="630" fill="url(#dots)"/>
      <rect x="76" y="74" width="1060" height="500" fill="#24221e"/>
      <rect x="64" y="62" width="1060" height="500" fill="#fffdf6" stroke="#24221e" stroke-width="3"/>
      <rect x="64" y="62" width="1060" height="60" fill="#d7d5d0" stroke="#24221e" stroke-width="3"/>
      <g font-family="JetBrains Mono" font-weight="bold" fill="#24221e">
        <text x="94" y="100" font-size="23">quadra / token on base</text>
        <text x="1094" y="100" text-anchor="end" font-size="21">BASE / 8453</text>
        <rect x="94" y="149" width="1000" height="290" fill="#2422d8"/>
        <text x="123" y="277" fill="#fffdf6" font-size="${label.length > 13 ? 67 : 96}">${escape(label)}</text>
        <text x="126" y="355" fill="#fffdf6" font-size="24">${escape(name || "token details")}</text>
        <text x="96" y="504" font-size="21">${address}</text>
      </g>
    </svg>`;
    const png = new Resvg(svg, { font: {
      loadSystemFonts: false,
      fontFiles: [join(process.cwd(), "src/server/fonts/JetBrainsMono-Bold.ttf")],
      defaultFontFamily: "JetBrains Mono",
    } }).render().asPng();
    return new Response(png, { headers: {
      "content-type": "image/png",
      "cache-control": symbol ? "public, max-age=300, s-maxage=3600" : "public, max-age=60",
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
    ? `${origin}${url.searchParams.get("view") === "desktop" ? `/?do=coins&t=${address}` : `${url.searchParams.get("view") === "launchpad" ? "/launchpad" : ""}/t/${address}`}`
    : `${origin}${url.pathname}${url.search}`;
  const image = `${origin}/api/token-og/${address}.png`;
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
