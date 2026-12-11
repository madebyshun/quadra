import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";

const frames = process.argv[2];
if (!frames) throw new Error("Usage: node render.mjs <frame-directory>");
mkdirSync(frames, { recursive: true });
const assets = fileURLToPath(new URL("./assets/elements/", import.meta.url));

const panels = [
  ["stock-watchlist", "Watchlist", "#f1e8f6"],
  ["stock-tokens", "Stock Tokens", "#d8f3e8"],
  ["treasury-basket", "Treasury Basket", "#fbe4ec"],
  ["markets", "Markets", "#fdf0d8"],
  ["token-verdict", "Token Verdict", "#e8e7ef"],
].map(([id, label, background]) => {
  const svg = readFileSync(join(assets, `quadra-${id}.svg`), "utf8");
  const raster = new Resvg(svg, { fitTo: { mode: "width", value: 384 } }).render();
  return { label, background, image: raster.asPng().toString("base64") };
});

for (let frame = 0; frame < 48; frame += 1) {
  const cards = panels.map(({ label, background, image }, index) => {
    const phase = (frame - index * 6 + 48) % 48;
    const lift = phase < 20 ? Math.round(9 * Math.sin(Math.PI * phase / 20)) : 0;
    return `<g transform="translate(${index * 224} 0)">
      <rect width="224" height="280" fill="${background}"/>
      <image x="12" y="${40 - lift}" width="200" height="150" href="data:image/png;base64,${image}"/>
      <text x="112" y="228" text-anchor="middle" fill="#24221e" font-family="Menlo, monospace" font-size="14">${label}</text>
    </g>`;
  }).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1120" height="280">${cards}</svg>`;
  const png = new Resvg(svg).render().asPng();
  writeFileSync(join(frames, `frame-${String(frame).padStart(2, "0")}.png`), png);
}
