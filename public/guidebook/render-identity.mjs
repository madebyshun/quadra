import { writeFileSync } from 'node:fs';

const save = (path, svg) => writeFileSync(new URL('assets/' + path, import.meta.url), svg + '\n');

// ---------------------------------------------------------------------------
// 1. CANONICAL QUADRA LOGOMARK (from public/brand/icon.svg) + VECTOR LOGOTYPE
// ---------------------------------------------------------------------------
const pixelDark = 'M6 5h20v1h-20zM5 6h1v1h-1zM26 6h1v1h-1zM5 7h1v1h-1zM7 7h18v1h-18zM26 7h1v1h-1zM5 8h1v1h-1zM7 8h1v1h-1zM24 8h1v1h-1zM26 8h1v1h-1zM5 9h1v1h-1zM7 9h1v1h-1zM24 9h1v1h-1zM26 9h1v1h-1zM5 10h1v1h-1zM7 10h1v1h-1zM24 10h1v1h-1zM26 10h1v1h-1zM5 11h1v1h-1zM7 11h1v1h-1zM24 11h1v1h-1zM26 11h1v1h-1zM5 12h1v1h-1zM7 12h1v1h-1zM24 12h1v1h-1zM26 12h1v1h-1zM5 13h1v1h-1zM7 13h1v1h-1zM24 13h1v1h-1zM26 13h1v1h-1zM5 14h1v1h-1zM7 14h1v1h-1zM24 14h1v1h-1zM26 14h1v1h-1zM5 15h1v1h-1zM7 15h1v1h-1zM24 15h1v1h-1zM26 15h1v1h-1zM5 16h1v1h-1zM7 16h1v1h-1zM24 16h1v1h-1zM26 16h1v1h-1zM5 17h1v1h-1zM7 17h1v1h-1zM24 17h1v1h-1zM26 17h1v1h-1zM5 18h1v1h-1zM7 18h1v1h-1zM24 18h1v1h-1zM26 18h1v1h-1zM5 19h1v1h-1zM7 19h18v1h-18zM26 19h1v1h-1zM5 20h1v1h-1zM26 20h1v1h-1zM5 21h1v1h-1zM26 21h1v1h-1zM5 22h1v1h-1zM17 22h6v1h-6zM26 22h1v1h-1zM5 23h1v1h-1zM26 23h1v1h-1zM5 24h1v1h-1zM26 24h1v1h-1zM5 25h1v1h-1zM26 25h1v1h-1zM6 26h20v1h-20zM7 27h1v1h-1zM24 27h1v1h-1zM7 28h18v1h-18z';
const pixelBody = 'M6 6h20v1h-20zM6 7h1v1h-1zM25 7h1v1h-1zM6 8h1v1h-1zM25 8h1v1h-1zM6 9h1v1h-1zM25 9h1v1h-1zM6 10h1v1h-1zM25 10h1v1h-1zM6 11h1v1h-1zM25 11h1v1h-1zM6 12h1v1h-1zM25 12h1v1h-1zM6 13h1v1h-1zM25 13h1v1h-1zM6 14h1v1h-1zM25 14h1v1h-1zM6 15h1v1h-1zM25 15h1v1h-1zM6 16h1v1h-1zM25 16h1v1h-1zM6 17h1v1h-1zM25 17h1v1h-1zM6 18h1v1h-1zM25 18h1v1h-1zM6 19h1v1h-1zM25 19h1v1h-1zM6 20h20v1h-20zM6 21h20v1h-20zM6 22h2v1h-2zM10 22h7v1h-7zM23 22h3v1h-3zM6 23h20v1h-20zM6 24h20v1h-20z';
const pixelScreen = 'M8 8h16v1h-16zM8 9h5v1h-5zM19 9h5v1h-5zM8 10h4v1h-4zM14 10h4v1h-4zM20 10h4v1h-4zM8 11h3v1h-3zM13 11h6v1h-6zM21 11h3v1h-3zM8 12h3v1h-3zM13 12h6v1h-6zM21 12h3v1h-3zM8 13h3v1h-3zM13 13h6v1h-6zM21 13h3v1h-3zM8 14h3v1h-3zM13 14h3v1h-3zM18 14h1v1h-1zM21 14h3v1h-3zM8 15h3v1h-3zM13 15h4v1h-4zM20 15h4v1h-4zM8 16h4v1h-4zM14 16h4v1h-4zM20 16h4v1h-4zM8 17h5v1h-5zM19 17h1v1h-1zM22 17h2v1h-2zM8 18h16v1h-16zM8 22h2v1h-2z';
const pixelQ = 'M13 9h6v1h-6zM12 10h2v1h-2zM18 10h2v1h-2zM11 11h2v1h-2zM19 11h2v1h-2zM11 12h2v1h-2zM19 12h2v1h-2zM11 13h2v1h-2zM19 13h2v1h-2zM11 14h2v1h-2zM16 14h2v1h-2zM19 14h2v1h-2zM11 15h2v1h-2zM17 15h3v1h-3zM12 16h2v1h-2zM18 16h2v1h-2zM13 17h6v1h-6zM20 17h2v1h-2z';
const pixelBase = 'M6 25h20v1h-20zM8 27h16v1h-16z';

const canonicalLogomark = (scale = 1, tx = 0, ty = 0, monochromeWhite = false) => monochromeWhite
  ? `<g transform="translate(${tx} ${ty}) scale(${scale})" shape-rendering="crispEdges">
      <path fill="#fffdf6" d="${pixelDark}"/>
      <path fill="#0a3dff" d="${pixelBody}${pixelScreen}${pixelBase}"/>
      <path fill="#fffdf6" d="${pixelQ}"/>
    </g>`
  : `<g transform="translate(${tx} ${ty}) scale(${scale})" shape-rendering="crispEdges">
      <path fill="#24221e" d="${pixelDark}"/>
      <path fill="#f4f0e6" d="${pixelBody}"/>
      <path fill="#0a3dff" d="${pixelScreen}"/>
      <path fill="#fffdf6" d="${pixelQ}"/>
      <path fill="#b8b2a4" d="${pixelBase}"/>
    </g>`;

// Standalone canonical logomarks
save('brand/icon.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><title>Quadra logomark</title>${canonicalLogomark(1, 0, 0, false)}</svg>`);
save('brand/icon-white.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><title>Quadra logomark white</title>${canonicalLogomark(1, 0, 0, true)}</svg>`);

// Custom vector lowercase 'quadra' logotype (tight Swiss grotesk, zero system font fallback)
// Letters positioned from x=0..186, baseline y=34, ascender y=2, descender y=42
const logotypeGlyphs = [
  // q (0..26)
  'M12.5 11C5.3 11 0 16.3 0 23.2C0 30.1 5.3 35.4 12.2 35.4C15.6 35.4 18.3 34.1 20 32V43H25.6V11.6H20V14.4C18.3 12.3 15.7 11 12.5 11ZM13 15.8C17.1 15.8 20 18.9 20 23.2C20 27.5 17.1 30.6 13 30.6C8.8 30.6 5.8 27.5 5.8 23.2C5.8 18.9 8.8 15.8 13 15.8Z',
  // u (32..56)
  'M32.5 11.6V25.5C32.5 31.8 36.4 35.4 42.4 35.4C45.9 35.4 48.6 34 50.3 31.7V34.8H55.9V11.6H50.3V24.6C50.3 28.4 47.9 30.6 44.2 30.6C40.5 30.6 38.1 28.5 38.1 24.5V11.6H32.5Z',
  // a (61..87)
  'M73.5 11C66.3 11 61 16.3 61 23.2C61 30.1 66.3 35.4 73.2 35.4C76.6 35.4 79.3 34.1 81 32V34.8H86.6V11.6H81V14.4C79.3 12.3 76.7 11 73.5 11ZM74 15.8C78.1 15.8 81 18.9 81 23.2C81 27.5 78.1 30.6 74 30.6C69.8 30.6 66.8 27.5 66.8 23.2C66.8 18.9 69.8 15.8 74 15.8Z',
  // d (93..119)
  'M105.5 11C98.3 11 93 16.3 93 23.2C93 30.1 98.3 35.4 105.2 35.4C108.6 35.4 111.3 34.1 113 32V34.8H118.6V2H113V14.4C111.3 12.3 108.7 11 105.5 11ZM106 15.8C110.1 15.8 113 18.9 113 23.2C113 27.5 110.1 30.6 106 30.6C101.8 30.6 98.8 27.5 98.8 23.2C98.8 18.9 101.8 15.8 106 15.8Z',
  // r (125..141)
  'M125.6 11.6V34.8H131.2V22.4C131.2 18.3 133.7 16.1 137.6 16.1C138.6 16.1 139.5 16.2 140.2 16.4V11.1C139.4 11 138.7 11 138 11C134.6 11 132.4 12.4 131.1 15.1V11.6H125.6Z',
  // a (143..169)
  'M155.5 11C148.3 11 143 16.3 143 23.2C143 30.1 148.3 35.4 155.2 35.4C158.6 35.4 161.3 34.1 163 32V34.8H168.6V11.6H163V14.4C161.3 12.3 158.7 11 155.5 11ZM156 15.8C160.1 15.8 163 18.9 163 23.2C163 27.5 160.1 30.6 156 30.6C151.8 30.6 148.8 27.5 148.8 23.2C148.8 18.9 151.8 15.8 156 15.8Z',
].join(' ');

// Standalone logotype only
save('brand/logotype.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 182 46">
<title>Quadra logotype</title>
<path fill="#24221e" fill-rule="evenodd" d="${logotypeGlyphs}"/>
<rect x="174" y="29" width="6" height="6" rx="1" fill="#0a3dff"/>
</svg>`);

// Full lockup on warm paper: Canonical pixel CRT logomark + vector 'quadra.' logotype
save('brand/wordmark.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 242 46">
<title>Quadra logo lockup (paper)</title>
${canonicalLogomark(1.45, -4, -1, false)}
<g transform="translate(52 1)">
  <path fill="#24221e" fill-rule="evenodd" d="${logotypeGlyphs}"/>
  <rect x="174" y="29" width="6" height="6" rx="1" fill="#0a3dff"/>
</g>
</svg>`);

// Full lockup on cobalt: White/paper pixel CRT logomark + white/paper 'quadra.' logotype
save('brand/logo-on-blue.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 242 46">
<title>Quadra logo lockup (cobalt)</title>
${canonicalLogomark(1.45, -4, -1, true)}
<g transform="translate(52 1)">
  <path fill="#fffdf6" fill-rule="evenodd" d="${logotypeGlyphs}"/>
  <rect x="174" y="29" width="6" height="6" rx="1" fill="#fffdf6"/>
</g>
</svg>`);

// ---------------------------------------------------------------------------
// 2. Q-001 ORTHOGRAPHIC VIEWS — TRUE MACINTOSH PLUS PROPORTIONS
//    Real Mac Plus ratio: Width 244mm : Depth 277mm : Height 345mm (D > W!)
//    With slight 3.5deg backward-leaning front bezel, sloped top, rear chamfer
// ---------------------------------------------------------------------------
const views = [
  ['front', 0, 0],
  ['front-left', -28, 9],
  ['front-right', 28, 9],
  ['right-profile', 90, 0],
  ['high-angle', 30, 28],
  ['rear', 148, 9],
];

const halfW = 47;          // 94 wide (244mm)
const frontBottomZ = 54;   // 108 deep (277mm) -> deeper than wide!
const frontTopZ = 48;      // subtle 3.5deg backward lean of the Mac Plus front face
const chamferZ = -34;      // top slope meets rear chamfer
const rearZ = -54;         // flat rear panel
const baseBottom = 0;
const bodyBottom = 14;
const frontTop = 136;      // 136 tall (345mm)
const rearTop = 127;       // gentle downward roof slope
const rearShoulder = 104;  // rear chamfer shoulder

for (const [name, degrees, tilt] of views) {
  const yaw = degrees * Math.PI / 180;
  const pitch = tilt * Math.PI / 180;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);

  const project = (x, y, z) => [
    150 + x * cosY - z * sinY,
    203 - y * cosP + (x * sinY + z * cosY) * sinP,
  ];

  // Camera is at (+sinY*cosP, +sinP, +cosY*cosP) looking at origin
  const isFacing = (nx, ny, nz) => {
    const vx = sinY * cosP;
    const vy = sinP;
    const vz = cosY * cosP;
    return nx * vx + ny * vy + nz * vz > 0.015;
  };

  // Rounded industrial fillet polygon helper (matches prod src/assets/quadra-q001.svg soft corners)
  const roundedPoly = (pts, radius = 4.6, fill, extra = '') => {
    const p2 = pts.map(p => project(...p));
    const n = p2.length;
    let d = '';
    for (let i = 0; i < n; i++) {
      const prev = p2[(i - 1 + n) % n];
      const curr = p2[i];
      const next = p2[(i + 1) % n];
      const v1x = prev[0] - curr[0], v1y = prev[1] - curr[1];
      const v2x = next[0] - curr[0], v2y = next[1] - curr[1];
      const len1 = Math.hypot(v1x, v1y) || 1;
      const len2 = Math.hypot(v2x, v2y) || 1;
      const r = Math.min(radius, len1 * 0.36, len2 * 0.36);
      const ax = curr[0] + (v1x / len1) * r;
      const ay = curr[1] + (v1y / len1) * r;
      const bx = curr[0] + (v2x / len2) * r;
      const by = curr[1] + (v2y / len2) * r;
      d += (i === 0 ? `M${ax.toFixed(1)},${ay.toFixed(1)}` : `L${ax.toFixed(1)},${ay.toFixed(1)}`)
        + `Q${curr[0].toFixed(1)},${curr[1].toFixed(1)} ${bx.toFixed(1)},${by.toFixed(1)}`;
    }
    return `<path d="${d}Z" fill="${fill}"${extra}/>`;
  };
  const poly = (pts, fill, extra = '', r = 4.6) => roundedPoly(pts, r, fill, extra);

  const group = (plane, content) => {
    const o = project(...plane(0, 0));
    const u = project(...plane(1, 0)).map((v, i) => v - o[i]);
    const v = project(...plane(0, 1)).map((w, i) => w - o[i]);
    return `<g transform="matrix(${[...u, ...v, ...o].map(n => n.toFixed(3)).join(' ')})">${content}</g>`;
  };

  const faces = [];

  // A. Recessed pedestal base (tucked 6px inside chassis)
  const bx = halfW - 6;
  const bfz = frontBottomZ - 7;
  const brz = rearZ + 6;
  if (isFacing(-1, 0, 0)) faces.push(poly([[-bx, baseBottom, brz], [-bx, baseBottom, bfz], [-bx, bodyBottom, bfz], [-bx, bodyBottom, brz]], '#cbc4b6'));
  if (isFacing(1, 0, 0))  faces.push(poly([[bx, baseBottom, bfz], [bx, baseBottom, brz], [bx, bodyBottom, brz], [bx, bodyBottom, bfz]], '#cbc4b6'));
  if (isFacing(0, 0, 1))  faces.push(poly([[-bx, baseBottom, bfz], [bx, baseBottom, bfz], [bx, bodyBottom, bfz], [-bx, bodyBottom, bfz]], '#dad3c5'));
  if (isFacing(0, 0, -1)) faces.push(poly([[bx, baseBottom, brz], [-bx, baseBottom, brz], [-bx, bodyBottom, brz], [bx, bodyBottom, brz]], '#c7c0b2'));

  // B. Main Macintosh Plus / Q-001 chassis (5-vertex true side profile with tilted front & rear chamfer)
  const sideProfile = (sx) => [
    [sx, bodyBottom, frontBottomZ],
    [sx, bodyBottom, rearZ],
    [sx, rearShoulder, rearZ],
    [sx, rearTop, chamferZ],
    [sx, frontTop, frontTopZ],
  ];
  const rearShadeBand = (sx) => [
    [sx, bodyBottom, -16],
    [sx, bodyBottom, rearZ],
    [sx, rearShoulder, rearZ],
    [sx, rearTop, chamferZ],
    [sx, rearTop + 2.2, -16],
  ];

  if (isFacing(-1, 0, 0)) {
    faces.push(poly(sideProfile(-halfW), 'url(#dots-fine)'));
    faces.push(poly(rearShadeBand(-halfW), 'url(#dots-dense)', ' stroke="none"'));
    faces.push(poly(sideProfile(-halfW), 'none'));
  }
  if (isFacing(1, 0, 0)) {
    faces.push(poly(sideProfile(halfW), 'url(#dots-fine)'));
    faces.push(poly(rearShadeBand(halfW), 'url(#dots-dense)', ' stroke="none"'));
    faces.push(poly(sideProfile(halfW), 'none'));
  }

  // Rear face (y = bodyBottom..rearShoulder)
  if (isFacing(0, 0, -1)) {
    faces.push(poly([
      [halfW, bodyBottom, rearZ],
      [-halfW, bodyBottom, rearZ],
      [-halfW, rearShoulder, rearZ],
      [halfW, rearShoulder, rearZ],
    ], '#f1ece1'));
  }

  // Rear-top angled chamfer face
  if (isFacing(0, 0.66, -0.75)) {
    faces.push(poly([
      [halfW, rearShoulder, rearZ],
      [-halfW, rearShoulder, rearZ],
      [-halfW, rearTop, chamferZ],
      [halfW, rearTop, chamferZ],
    ], '#e8e2d5'));
  }

  // Sloped top roof face
  if (isFacing(0, 0.994, -0.11)) {
    faces.push(poly([
      [-halfW, rearTop, chamferZ],
      [halfW, rearTop, chamferZ],
      [halfW, frontTop, frontTopZ],
      [-halfW, frontTop, frontTopZ],
    ], '#f5f1e7'));
  }

  // Tilted front face (leans back 6px from frontBottomZ=54 to frontTopZ=48)
  if (isFacing(0, 0.049, 0.998)) {
    faces.push(poly([
      [-halfW, bodyBottom, frontBottomZ],
      [halfW, bodyBottom, frontBottomZ],
      [halfW, frontTop, frontTopZ],
      [-halfW, frontTop, frontTopZ],
    ], '#faf7ef'));
  }

  // C. Surface details
  const details = [];

  if (isFacing(-1, 0, 0)) {
    details.push(group((u, v) => [-halfW, v, rearZ + u], '<path d="M12 22H52M12 27H52M12 32H52" fill="none" stroke-width="1.55"/>'));
  }
  if (isFacing(1, 0, 0)) {
    details.push(group((u, v) => [halfW, v, rearZ + u], '<path d="M12 22H52M12 27H52M12 32H52" fill="none" stroke-width="1.55"/>'));
  }

  if (isFacing(0, 0.049, 0.998)) {
    // Map (u, v) cleanly onto the tilted front plane: u in [0..94], v in [0..122] top-to-bottom
    const dz = (frontBottomZ - frontTopZ) / (frontTop - bodyBottom);
    details.push(group((u, v) => [-halfW + u, frontTop - v, frontTopZ + v * dz], `
      <rect x="9" y="10" width="76" height="68" rx="8" fill="#e5dfd2" stroke="none"/>
      <path d="M10 17C10 12.5 13 10 17 10H77C81 10 84 12.5 84 17V21H10Z" fill="#cfc8ba" stroke="none"/>
      <rect x="14" y="15" width="66" height="57" rx="6.5" fill="url(#crt-blue)" stroke="#24221e" stroke-width="1.5"/>
      <path d="M18 22h58M18 27h58M18 32h58M18 37h58M18 42h58M18 47h58M18 52h58M18 57h58M18 62h58" stroke="#1824b5" stroke-width="0.7" opacity=".42"/>
      <path d="M20 26l19-7m-19 12 31-12" stroke="#fffdf6" stroke-width="1.15" opacity=".42"/>
      <path d="M0 93H94" stroke="#565049" stroke-width="1.05"/>
      <rect x="46" y="91.5" width="36" height="3.2" rx="1" fill="#24221e" stroke="none"/>
      <circle cx="85.5" cy="93.1" r="0.9" fill="#24221e" stroke="none"/>
      <rect x="11" y="83" width="7.5" height="7.5" rx="1.2" fill="#0a3dff" stroke="none"/>
      <circle cx="14.7" cy="86.4" r="1.65" fill="none" stroke="#fffdf6" stroke-width="1"/>
      <path d="M16.35 86.4v2.7" stroke="#fffdf6" stroke-width="1"/>
    `));
  }

  if (isFacing(0, 0, -1)) {
    details.push(group((u, v) => [halfW - u, rearShoulder - v, rearZ], `
      <rect x="27" y="4" width="40" height="7" rx="2" fill="#d8d1c3" stroke-width="1.1"/>
      <path d="M0 60H94" stroke="#8a8377" stroke-width="1"/>
      <path d="M14 68H48M14 72.5H48M14 77H48" fill="none" stroke-width="1.35"/>
      <rect x="58" y="66" width="24" height="12" rx="2" fill="#24221e" stroke="none"/>
      <path d="M64 70v4m6-4v4m6-4v4" stroke="#fffdf6" stroke-width="1.3"/>
      <rect x="14" y="44" width="14" height="9" rx="1.5" fill="#e5dfd2" stroke-width="1"/>
    `));
  }

  save('q001/q001-' + name + '.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 240">
<title>Q-001 · ${name.replaceAll('-', ' ')}</title>
<defs>
  <pattern id="dots-fine" width="3.2" height="3.2" patternUnits="userSpaceOnUse">
    <rect width="3.2" height="3.2" fill="#ede8dd"/>
    <circle cx="1.6" cy="1.6" r=".72" fill="#0a3dff" opacity=".82"/>
  </pattern>
  <pattern id="dots-dense" width="3.2" height="3.2" patternUnits="userSpaceOnUse">
    <circle cx="1.6" cy="1.6" r="1.05" fill="#0a3dff" opacity=".55"/>
  </pattern>
  <pattern id="shadow-dots" width="3.6" height="3.6" patternUnits="userSpaceOnUse">
    <circle cx="1.8" cy="1.8" r=".88" fill="#0a3dff" opacity=".52"/>
  </pattern>
  <radialGradient id="crt-blue" cx="46%" cy="48%" r="62%">
    <stop offset="0%" stop-color="#194bff"/>
    <stop offset="68%" stop-color="#0a3dff"/>
    <stop offset="100%" stop-color="#1621a8"/>
  </radialGradient>
</defs>
<ellipse cx="154" cy="205" rx="76" ry="11" fill="url(#shadow-dots)"/>
<g stroke="#24221e" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round">${faces.join('')}${details.join('')}</g>
</svg>`);
}
