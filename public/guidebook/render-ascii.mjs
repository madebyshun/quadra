import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Resvg } = require('/Users/shun/projects/quadra/node_modules/@resvg/resvg-js');

const outDir = new URL('assets/ascii/', import.meta.url);
mkdirSync(outDir, { recursive: true });

const subjects = [
  ['q001-prod', 'assets/q001/q001-canonical-prod.svg'],
  ['swap', 'assets/elements/quadra-swap.svg'],
  ['bonding-curve', 'assets/charts/el-bonding-curve.svg'],
  ['hardware-wallet', 'assets/social/el-hardware-wallet.svg'],
  ['launchpad', 'assets/elements/quadra-launchpad.svg'],
  ['verdict', 'assets/elements/quadra-token-verdict.svg'],
];

// 4x4 Bayer ordered dither matrix (normalized 0..15)
const BAYER4 = [
  [ 0,  8,  2, 10],
  [12,  4, 14,  6],
  [ 3, 11,  1,  9],
  [15,  7, 13,  5],
];

// Exact 1:1 aspect-ratio-preserving render inside a 320x320 square with ZERO extra padding,
// matching CSS `width: 280px; height: 280px; object-fit: contain;` pixel-for-pixel.
const SIZE = 320;
const CELL = 2; // 160x160 fine 1-bit Bayer matrix

for (const [slug, relPath] of subjects) {
  const svgRaw = readFileSync(new URL(relPath, import.meta.url), 'utf8');

  // First probe natural aspect ratio via viewBox or width render
  const probe = new Resvg(svgRaw, {
    fitTo: { mode: 'width', value: SIZE },
    background: 'rgba(0,0,0,0)',
  }).render();

  const fitMode = probe.height > probe.width
    ? { mode: 'height', value: SIZE }
    : { mode: 'width', value: SIZE };

  const rendered = new Resvg(svgRaw, {
    fitTo: fitMode,
    background: 'rgba(0,0,0,0)',
  }).render();

  const rw = rendered.width;
  const rh = rendered.height;
  const pixels = rendered.pixels;

  // Exact center with ZERO extra margin so silhouette aligns 1:1 with object-fit:contain
  const offX = Math.floor((SIZE - rw) / 2);
  const offY = Math.floor((SIZE - rh) / 2);

  const cobaltRects = [];
  const paperRects = [];
  const indigoRects = [];

  for (let y = 0; y < SIZE; y += CELL) {
    for (let x = 0; x < SIZE; x += CELL) {
      const sx = x - offX;
      const sy = y - offY;
      if (sx < 0 || sy < 0 || sx >= rw || sy >= rh) continue;

      // Sample 2x2 block average for crisp antialias-free thresholding
      let rSum = 0, gSum = 0, bSum = 0, aSum = 0, cnt = 0;
      for (let dy = 0; dy < CELL; dy++) {
        for (let dx = 0; dx < CELL; dx++) {
          const px = Math.min(rw - 1, sx + dx);
          const py = Math.min(rh - 1, sy + dy);
          const idx = (py * rw + px) * 4;
          const a = pixels[idx + 3];
          if (a > 24) {
            rSum += pixels[idx];
            gSum += pixels[idx + 1];
            bSum += pixels[idx + 2];
            aSum += a;
            cnt++;
          }
        }
      }
      if (cnt === 0) continue;

      const r = rSum / cnt;
      const g = gSum / cnt;
      const b = bSum / cnt;
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const t = (BAYER4[(y / CELL) & 3][(x / CELL) & 3] + 0.5) / 16;

      const isCobalt = b > r + 32 && b > g + 16;
      const isInk = lum < 0.25 && !isCobalt;

      if (isInk) {
        // Sharp warm-ink contours become bright cobalt wireframe pixels
        cobaltRects.push(`M${x} ${y}h2v2h-2z`);
      } else if (isCobalt) {
        // Cobalt fills & halftone planes become rich 1-bit cobalt/indigo dither
        if (lum > t * 0.62) {
          cobaltRects.push(`M${x} ${y}h2v2h-2z`);
        } else {
          indigoRects.push(`M${x} ${y}h2v2h-2z`);
        }
      } else if (lum > 0.86) {
        // Bright warm paper planes -> ordered 1-bit Bayer paper dots (dense & legible)
        if (lum > t * 0.96) {
          paperRects.push(`M${x} ${y}h2v2h-2z`);
        }
      } else if (lum > 0.55) {
        // Mid-warm paper / butter-yellow shading -> alternating paper + cobalt dither
        if (lum > t * 1.05) {
          paperRects.push(`M${x} ${y}h1v1h-1z`);
        } else if (lum > t * 0.55) {
          cobaltRects.push(`M${x} ${y}h1v1h-1z`);
        }
      } else if (lum > t * 0.5) {
        // Darker shaded sides -> indigo Bayer matrix
        indigoRects.push(`M${x} ${y}h2v2h-2z`);
      }
    }
  }

  const outSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}" shape-rendering="crispEdges">
<title>Quadra 1-bit Bayer ASCII · ${slug}</title>
<rect width="${SIZE}" height="${SIZE}" fill="#171b29"/>
<path fill="#2422cf" d="${indigoRects.join('')}"/>
<path fill="#0a3dff" d="${cobaltRects.join('')}"/>
<path fill="#fffdf6" d="${paperRects.join('')}"/>
</svg>\n`;

  writeFileSync(new URL(slug + '.svg', outDir), outSvg);
}
console.log(`Generated ${subjects.length} precision 1-bit Bayer ASCII SVGs (320x320, 1:1 aligned) in assets/ascii/`);
