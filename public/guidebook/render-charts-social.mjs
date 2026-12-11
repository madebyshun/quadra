import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';

const chartsDir = new URL('assets/charts/', import.meta.url);
const socialDir = new URL('assets/social/', import.meta.url);
mkdirSync(chartsDir, { recursive: true });
mkdirSync(socialDir, { recursive: true });

for (const dir of [chartsDir, socialDir]) {
  for (const f of readdirSync(dir)) {
    if (f.endsWith('.svg')) rmSync(new URL(f, dir));
  }
}

const saveChart = (name, title, body) => writeFileSync(
  new URL(name + '.svg', chartsDir),
  `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240" viewBox="0 0 320 240" role="img">\n<title>${title}</title>\n${body}\n</svg>\n`
);
const saveSocial = (name, title, body) => writeFileSync(
  new URL(name + '.svg', socialDir),
  `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240" viewBox="0 0 320 240" role="img">\n<title>${title}</title>\n${body}\n</svg>\n`
);

const DEFS = `<defs>
  <pattern id="ht" width="4.5" height="4.5" patternUnits="userSpaceOnUse"><circle cx="2.25" cy="2.25" r="0.95" fill="#0a3dff" opacity=".72"/></pattern>
  <pattern id="ht-soft" width="5" height="5" patternUnits="userSpaceOnUse"><circle cx="2.5" cy="2.5" r="0.85" fill="#0a3dff" opacity=".35"/></pattern>
</defs>`;

// ---------------------------------------------------------------------------
// 08 / CHART & DATA ELEMENTS (12 flagship 320x240 reusable SVG building blocks)
// ---------------------------------------------------------------------------

// 1. Horizontal Split Proportion Bar
saveChart('el-proportion-bar', 'Element · Split Proportion Bar', `${DEFS}
<g stroke="#24221e" stroke-width="1.5" stroke-linejoin="round">
  <rect x="30" y="182" width="260" height="10" fill="url(#ht-soft)" stroke="none"/>
  <!-- Top 80/20 bar -->
  <rect x="34" y="54" width="256" height="44" fill="#24221e"/>
  <rect x="30" y="50" width="256" height="44" fill="#fdf3c6"/>
  <rect x="30" y="50" width="194" height="44" fill="#0a3dff"/>
  <path d="M40 60h34M40 68h18" stroke="#fffdf6" stroke-width="1.6" stroke-linecap="round"/>
  <path d="M234 60h22" stroke="#24221e" stroke-width="1.6" stroke-linecap="round"/>
  <!-- Bottom 17/83 bar -->
  <rect x="34" y="118" width="256" height="32" fill="#24221e"/>
  <rect x="30" y="114" width="256" height="32" fill="#f4f0e6"/>
  <rect x="30" y="114" width="58" height="32" fill="#0a3dff"/>
  <rect x="88" y="114" width="198" height="32" fill="url(#ht-soft)" stroke="none"/>
  <rect x="30" y="114" width="256" height="32" fill="none"/>
  <!-- Precision Ruler -->
  <path d="M30 174H286M30 168v10M94 170v8M158 168v10M222 170v8M286 168v10" fill="none" stroke="#565049" stroke-width="1.2"/>
</g>`);

// 2. Candlestick & Moving Average Tape
saveChart('el-candlesticks', 'Element · Candlestick Series', `${DEFS}
<g stroke="#24221e" stroke-width="1.45" stroke-linejoin="round" stroke-linecap="round">
  <rect x="38" y="42" width="248" height="156" fill="#24221e"/>
  <rect x="34" y="38" width="248" height="156" fill="#fffdf6"/>
  <path d="M34 156H282M34 122H282M34 88H282" fill="none" stroke="#e5dfd2" stroke-width="1"/>
  <!-- Price level callout line -->
  <path d="M34 74H242" fill="none" stroke="#0a3dff" stroke-width="1" stroke-dasharray="3 3"/>
  <rect x="242" y="66" width="34" height="16" fill="#0a3dff" stroke="#24221e" stroke-width="1.2"/>
  <path d="M250 74h18" stroke="#fffdf6" stroke-width="1.5"/>
  <!-- Candles -->
  <path d="M68 124v48M108 102v54M148 112v44M188 76v64M228 58v54" fill="none"/>
  <rect x="60" y="134" width="16" height="24" fill="#fdf3c6"/>
  <rect x="100" y="114" width="16" height="30" fill="#0a3dff"/>
  <rect x="140" y="122" width="16" height="20" fill="#d6342b"/>
  <rect x="180" y="90" width="16" height="36" fill="#0a3dff"/>
  <rect x="220" y="70" width="16" height="28" fill="#0a3dff"/>
  <!-- Trend curve -->
  <path d="M68 148 108 126 148 130 188 102 228 80" fill="none" stroke="#0a3dff" stroke-width="2"/>
  <circle cx="228" cy="80" r="3.5" fill="#fffdf6" stroke="#0a3dff" stroke-width="2"/>
</g>`);

// 3. Orderbook Depth Ladder
saveChart('el-depth-ladder', 'Element · Orderbook Depth Ladder', `${DEFS}
<g stroke="#24221e" stroke-width="1.45" stroke-linejoin="round">
  <rect x="38" y="42" width="248" height="156" fill="#24221e"/>
  <rect x="34" y="38" width="248" height="156" fill="#fbf9f3"/>
  <line x1="158" y1="48" x2="158" y2="184" stroke="#24221e" stroke-width="1.4" stroke-dasharray="3 3"/>
  <!-- Bids (Left) -->
  <rect x="116" y="56" width="42" height="22" fill="#0a3dff"/>
  <rect x="90" y="86" width="68" height="22" fill="#0a3dff"/>
  <rect x="66" y="116" width="92" height="22" fill="url(#ht)"/>
  <rect x="48" y="146" width="110" height="22" fill="#fdf3c6"/>
  <!-- Asks (Right) -->
  <rect x="158" y="56" width="36" height="22" fill="#f4f0e6"/>
  <rect x="158" y="86" width="62" height="22" fill="#f4f0e6"/>
  <rect x="158" y="116" width="86" height="22" fill="#f4f0e6"/>
  <rect x="158" y="146" width="110" height="22" fill="#d6342b"/>
  <!-- Center spread pill -->
  <rect x="142" y="174" width="32" height="12" rx="2" fill="#24221e"/>
  <path d="M150 180h16" stroke="#fffdf6" stroke-width="1.4"/>
</g>`);

// 4. 80/20 Allocation Ring
saveChart('el-allocation-ring', 'Element · Allocation Ring', `${DEFS}
<g stroke="#24221e" stroke-width="1.5" stroke-linejoin="round">
  <ellipse cx="164" cy="196" rx="68" ry="9" fill="url(#ht-soft)" stroke="none"/>
  <circle cx="164" cy="118" r="66" fill="#24221e" stroke="none"/>
  <circle cx="160" cy="114" r="66" fill="#fdf3c6"/>
  <path d="M160 114 L160 48 A66 66 0 1 1 97.2 134.4 Z" fill="#0a3dff"/>
  <circle cx="160" cy="114" r="32" fill="#fffdf6"/>
  <circle cx="160" cy="114" r="14" fill="url(#ht)" stroke="none"/>
  <!-- Callout brackets -->
  <path d="M222 86l18-12h28" fill="none" stroke="#24221e" stroke-width="1.3"/>
  <rect x="268" y="68" width="16" height="12" fill="#0a3dff"/>
  <path d="M102 156l-18 12H56" fill="none" stroke="#24221e" stroke-width="1.3"/>
  <rect x="40" y="162" width="16" height="12" fill="#fdf3c6"/>
</g>`);

// 5. Segmented Cobalt Burn Meter
saveChart('el-burn-meter', 'Element · Segmented Burn Meter', `
<g stroke="#24221e" stroke-width="1.5" stroke-linejoin="round">
  <rect x="34" y="72" width="258" height="96" fill="#24221e"/>
  <rect x="28" y="66" width="258" height="96" fill="#fbf9f3"/>
  <rect x="28" y="66" width="258" height="24" fill="#e4e0d5"/>
  <circle cx="42" cy="78" r="4" fill="#0a3dff"/>
  <path d="M54 78h88" stroke="#24221e" stroke-width="1.6"/>
  <rect x="234" y="72" width="42" height="12" fill="#0a3dff"/>
  <!-- 12 Beveled Progress Blocks -->
  ${Array.from({ length: 12 }, (_, i) => {
    const x = 40 + i * 19.8;
    const fill = i < 9 ? '#0a3dff' : i === 9 ? '#fdf3c6' : '#ede8dd';
    return `<rect x="${x.toFixed(1)}" y="108" width="14.5" height="36" fill="${fill}"/>`;
  }).join('')}
</g>`);

// 6. Positive vs Negative Delta Bars
saveChart('el-delta-bars', 'Element · Delta Comparison Bars', `${DEFS}
<g stroke="#24221e" stroke-width="1.5" stroke-linejoin="round">
  <rect x="36" y="42" width="252" height="156" fill="#24221e"/>
  <rect x="32" y="38" width="252" height="156" fill="#fffdf6"/>
  <rect x="32" y="120" width="252" height="74" fill="url(#ht-soft)" stroke="none"/>
  <line x1="32" y1="120" x2="284" y2="120" stroke="#24221e" stroke-width="1.8"/>
  <rect x="64" y="62" width="44" height="58" fill="#0a3dff"/>
  <rect x="136" y="120" width="44" height="58" fill="#d6342b"/>
  <rect x="208" y="84" width="44" height="36" fill="#fdf3c6"/>
  <path d="M86 52v-6M158 184v6M230 74v-6" stroke="#24221e" stroke-width="1.5"/>
</g>`);

// 7. 3-Node On-Chain Routing Flow
saveChart('el-routing-flow', 'Element · On-Chain Routing Flow', `${DEFS}
<g stroke="#24221e" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round">
  <ellipse cx="160" cy="182" rx="118" ry="10" fill="url(#ht-soft)" stroke="none"/>
  <path d="M96 118H128M192 118H224" fill="none" stroke="#0a3dff" stroke-width="2.2"/>
  <path d="M122 112l6 6-6 6M218 112l6 6-6 6" fill="none" stroke="#0a3dff" stroke-width="2.2"/>
  <!-- Node 1: Scan -->
  <rect x="34" y="88" width="64" height="64" fill="#24221e"/>
  <rect x="30" y="84" width="64" height="64" fill="#fffdf6"/>
  <circle cx="59" cy="113" r="11" fill="#fdf3c6"/>
  <path d="M67 121l9 9" stroke="#24221e" stroke-width="2.4"/>
  <!-- Node 2: Sign -->
  <rect x="132" y="88" width="64" height="64" fill="#24221e"/>
  <rect x="128" y="84" width="64" height="64" fill="#0a3dff"/>
  <rect x="144" y="102" width="32" height="24" rx="2" fill="#fffdf6"/>
  <rect x="164" y="110" width="12" height="8" rx="1" fill="#0a3dff"/>
  <!-- Node 3: Settle -->
  <rect x="230" y="88" width="64" height="64" fill="#24221e"/>
  <rect x="226" y="84" width="64" height="64" fill="#f4f0e6"/>
  <circle cx="258" cy="116" r="14" fill="#fdf3c6"/>
  <path d="M251 116l5 5 10-10" fill="none" stroke="#0a3dff" stroke-width="2.4"/>
</g>`);

// 8. 1-Bit Bayer Dot-Matrix Heatmap
const heatCells = [];
for (let r = 0; r < 5; r++) {
  for (let c = 0; c < 10; c++) {
    const x = 44 + c * 23.2;
    const y = 54 + r * 23.2;
    const v = (r * 7 + c * 3 + 2) % 11;
    const fill = v > 7 ? '#0a3dff' : v > 5 ? '#7c96ff' : v > 2 ? '#fdf3c6' : '#f4f0e6';
    heatCells.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="18" height="18" fill="${fill}"/>`);
  }
}
saveChart('el-bayer-heatmap', 'Element · Activity Matrix Heatmap', `
<g stroke="#24221e" stroke-width="1.3">
  <rect x="36" y="46" width="252" height="154" fill="#24221e"/>
  <rect x="32" y="42" width="252" height="154" fill="#fffdf6"/>
  ${heatCells.join('')}
  <!-- Legend strip -->
  <rect x="194" y="176" width="12" height="10" fill="#f4f0e6"/>
  <rect x="212" y="176" width="12" height="10" fill="#fdf3c6"/>
  <rect x="230" y="176" width="12" height="10" fill="#7c96ff"/>
  <rect x="248" y="176" width="12" height="10" fill="#0a3dff"/>
</g>`);

// 9. Fair Launch Bonding Curve (NEW)
saveChart('el-bonding-curve', 'Element · Bonding Curve', `${DEFS}
<g stroke="#24221e" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round">
  <rect x="38" y="42" width="248" height="156" fill="#24221e"/>
  <rect x="34" y="38" width="248" height="156" fill="#fffdf6"/>
  <!-- Halftone fill under curve -->
  <path d="M52 174 C122 174 174 148 242 62 L242 174 Z" fill="url(#ht)" stroke="none"/>
  <!-- Axes -->
  <path d="M52 54V174H264" fill="none" stroke="#24221e" stroke-width="1.6"/>
  <!-- Graduation threshold -->
  <line x1="208" y1="54" x2="208" y2="174" stroke="#d6342b" stroke-width="1.3" stroke-dasharray="4 3"/>
  <!-- Curve -->
  <path d="M52 174 C122 174 174 148 242 62" fill="none" stroke="#0a3dff" stroke-width="3"/>
  <circle cx="208" cy="100" r="6" fill="#fdf3c6" stroke="#24221e" stroke-width="1.6"/>
  <circle cx="242" cy="62" r="5" fill="#0a3dff" stroke="#24221e" stroke-width="1.5"/>
</g>`);

// 10. Concentrated Liquidity Tick Range (NEW)
const lpHeights = [14, 22, 34, 52, 78, 98, 108, 92, 68, 44, 26, 16];
saveChart('el-liquidity-pool', 'Element · Concentrated Liquidity Range', `${DEFS}
<g stroke="#24221e" stroke-width="1.4" stroke-linejoin="round">
  <rect x="38" y="42" width="248" height="156" fill="#24221e"/>
  <rect x="34" y="38" width="248" height="156" fill="#fbf9f3"/>
  ${lpHeights.map((h, i) => {
    const x = 50 + i * 18;
    const active = i >= 3 && i <= 8;
    const fill = i === 6 ? '#fdf3c6' : active ? '#0a3dff' : '#e5dfd2';
    return `<rect x="${x}" y="${174 - h}" width="14" height="${h}" fill="${fill}"/>`;
  }).join('')}
  <line x1="165" y1="50" x2="165" y2="174" stroke="#24221e" stroke-width="1.6" stroke-dasharray="3 3"/>
  <circle cx="165" cy="54" r="4.5" fill="#0a3dff"/>
  <line x1="44" y1="174" x2="272" y2="174" stroke="#24221e" stroke-width="1.6"/>
</g>`);

// 11. Live Ticker Sparkline Pill (NEW)
saveChart('el-sparkline-pill', 'Element · Ticker Sparkline Strip', `${DEFS}
<g stroke="#24221e" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round">
  <rect x="34" y="80" width="258" height="82" fill="#24221e"/>
  <rect x="28" y="74" width="258" height="82" fill="#fffdf6"/>
  <rect x="42" y="88" width="44" height="54" fill="#fdf3c6"/>
  <rect x="50" y="98" width="28" height="8" fill="#24221e" stroke="none"/>
  <rect x="50" y="114" width="20" height="6" fill="#0a3dff" stroke="none"/>
  <!-- Sparkline area -->
  <path d="M100 132 L120 124 L140 128 L160 110 L180 116 L204 94 L220 98 L220 140 L100 140 Z" fill="url(#ht-soft)" stroke="none"/>
  <path d="M100 132 L120 124 L140 128 L160 110 L180 116 L204 94 L220 98" fill="none" stroke="#0a3dff" stroke-width="2.4"/>
  <circle cx="220" cy="98" r="3.5" fill="#0a3dff"/>
  <!-- Delta pill -->
  <rect x="234" y="102" width="40" height="24" rx="2" fill="#0a3dff"/>
  <path d="M244 114h20M254 108v12" stroke="#fffdf6" stroke-width="1.8"/>
</g>`);

// 12. Trap-Score Analog Risk Gauge (NEW)
saveChart('el-radial-gauge', 'Element · Pre-Sign Risk Gauge', `${DEFS}
<g stroke="#24221e" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">
  <ellipse cx="160" cy="186" rx="92" ry="10" fill="url(#ht-soft)" stroke="none"/>
  <!-- Gauge body -->
  <path d="M72 168 A88 88 0 0 1 248 168 Z" fill="#fffdf6"/>
  <!-- 3 Colored risk zones -->
  <path d="M84 168 A76 76 0 0 1 132 97 L144 126 A44 44 0 0 0 116 168 Z" fill="#0a3dff"/>
  <path d="M132 97 A76 76 0 0 1 188 97 L176 126 A44 44 0 0 0 144 126 Z" fill="#fdf3c6"/>
  <path d="M188 97 A76 76 0 0 1 236 168 L204 168 A44 44 0 0 0 176 126 Z" fill="#d6342b"/>
  <!-- Needle pointing to safe cobalt -->
  <path d="M160 168 L114 114" stroke="#24221e" stroke-width="3.2"/>
  <circle cx="160" cy="168" r="10" fill="#24221e"/>
  <circle cx="160" cy="168" r="4" fill="#fffdf6" stroke="none"/>
</g>`);

// ---------------------------------------------------------------------------
// 09 / HARDWARE, UI & SOCIAL ELEMENTS (12 flagship 320x240 modular elements)
// ---------------------------------------------------------------------------

// 1. Blank Classic Mac Platinum Window Frame
saveSocial('el-platinum-frame', 'Element · Platinum Window Frame', `
<g stroke="#24221e" stroke-width="1.6" stroke-linejoin="round">
  <rect x="44" y="42" width="238" height="162" fill="#24221e"/>
  <rect x="38" y="36" width="238" height="162" fill="#fbf9f3"/>
  <rect x="38" y="36" width="238" height="26" fill="#e4e0d5"/>
  <rect x="48" y="44" width="10" height="10" fill="none" stroke-width="1.4"/>
  <rect x="63" y="44" width="10" height="10" fill="none" stroke-width="1.4"/>
  <path d="M84 45H210M84 49H210M84 53H210" fill="none" stroke="#9e988c" stroke-width="1.2"/>
  <rect x="220" y="42" width="48" height="14" fill="#0a3dff" stroke-width="1.2"/>
  <!-- Right scrollbar track -->
  <rect x="260" y="62" width="16" height="136" fill="#f4f0e6"/>
  <rect x="263" y="72" width="10" height="44" fill="#d4cfc3"/>
</g>`);

// 2. Editorial Registration & Crop Frame
saveSocial('el-crop-marks', 'Element · Editorial Crop Frame', `${DEFS}
<g stroke="#24221e" stroke-width="1.7" fill="none" stroke-linecap="square">
  <rect x="52" y="42" width="216" height="156" fill="#fbf9f3" stroke="#d4cfc3" stroke-width="1"/>
  <rect x="52" y="42" width="216" height="156" fill="url(#ht-soft)" stroke="none"/>
  <path d="M40 54V30H64M280 54V30H256M40 186V210H64M280 186V210H256"/>
  <path d="M150 120H170M160 110V130" stroke="#0a3dff" stroke-width="1.8"/>
  <circle cx="160" cy="120" r="14" stroke="#0a3dff" stroke-width="1.2" stroke-dasharray="3 3"/>
</g>`);

// 3. Autonomous Agent Bus Connector
saveSocial('el-agent-bus', 'Element · Agent Execution Bus', `
<g stroke="#24221e" stroke-width="1.5" stroke-linejoin="round">
  <rect x="54" y="40" width="220" height="58" fill="#24221e"/>
  <rect x="50" y="36" width="220" height="58" fill="#171b29"/>
  <circle cx="66" cy="52" r="3.5" fill="#0a3dff" stroke="none"/>
  <path d="M78 52H166M66 68H236M66 80H194" fill="none" stroke="#fffdf6" stroke-width="1.6"/>
  <rect x="200" y="75" width="7" height="10" fill="#0a3dff" stroke="none"/>
  <path d="M160 94V120M72 120H248M72 120V142M130 120V142M190 120V142M248 120V142" fill="none" stroke="#0a3dff" stroke-width="2"/>
  <rect x="48" y="142" width="48" height="54" fill="#fbf9f3"/>
  <rect x="106" y="142" width="48" height="54" fill="#fbf9f3"/>
  <rect x="166" y="142" width="48" height="54" fill="#fdf3c6"/>
  <rect x="224" y="142" width="48" height="54" fill="#fbf9f3"/>
  <path d="M56 156h32M114 156h32M174 156h32M232 156h32" stroke="#0a3dff" stroke-width="2"/>
</g>`);

// 4. Perforated On-Chain Receipt Slip
saveSocial('el-receipt-tape', 'Element · On-Chain Receipt Slip', `${DEFS}
<g stroke="#24221e" stroke-width="1.5" stroke-linejoin="round">
  <path d="M98 38H228V198l-10-8-11 8-11-8-11 8-11-8-11 8-11-8-11 8-11-8-11 8-11-8-10 8Z" fill="#24221e"/>
  <path d="M94 34H224V194l-10-8-11 8-11-8-11 8-11-8-11 8-11-8-11 8-11-8-11 8-11-8-10 8Z" fill="#fffdf6"/>
  <rect x="110" y="50" width="98" height="28" fill="#0a3dff"/>
  <path d="M122 64h74" stroke="#fffdf6" stroke-width="2"/>
  <path d="M110 98H208M110 114H184M110 130H208M110 146H160" fill="none" stroke="#24221e" stroke-width="1.5"/>
  <circle cx="192" cy="156" r="15" fill="#fdf3c6"/>
  <path d="M185 156l5 5 9-9" fill="none" stroke="#0a3dff" stroke-width="2.2"/>
</g>`);

// 5. Classic 3.5" Quadra Floppy Disk
saveSocial('el-floppy-35', 'Element · 3.5-inch Floppy Disk', `${DEFS}
<g stroke="#24221e" stroke-width="1.6" stroke-linejoin="round">
  <ellipse cx="164" cy="204" rx="84" ry="9" fill="url(#ht-soft)" stroke="none"/>
  <path d="M94 40H212L232 60V196H94Z" fill="#24221e"/>
  <path d="M90 36H208L228 56V192H90Z" fill="#0a3dff"/>
  <rect x="118" y="36" width="76" height="52" fill="#e4e0d5"/>
  <rect x="166" y="46" width="16" height="32" fill="#24221e"/>
  <rect x="98" y="176" width="8" height="8" fill="#171b29"/>
  <rect x="110" y="108" width="98" height="84" fill="#fffdf6"/>
  <rect x="110" y="108" width="98" height="20" fill="#fdf3c6"/>
  <path d="M122 146H196M122 162H196M122 178H172" fill="none" stroke="#24221e" stroke-width="1.4"/>
</g>`);

// 6. Zero-Custody Hardware Key & Shield
saveSocial('el-key-shield', 'Element · Zero-Custody Key Shield', `${DEFS}
<g stroke="#24221e" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">
  <ellipse cx="160" cy="204" rx="64" ry="9" fill="url(#ht-soft)" stroke="none"/>
  <path d="M164 40 L222 62 V118 C222 156 196 182 164 198 C132 182 106 156 106 118 V62 Z" fill="#24221e"/>
  <path d="M160 36 L218 58 V114 C218 152 192 178 160 194 C128 178 102 152 102 114 V58 Z" fill="#fdf3c6"/>
  <path d="M160 52 L204 69 V112 C204 142 184 163 160 176 C136 163 116 142 116 112 V69 Z" fill="#0a3dff"/>
  <circle cx="160" cy="100" r="14" fill="#fffdf6"/>
  <circle cx="160" cy="100" r="5" fill="#0a3dff" stroke="none"/>
  <path d="M160 114V146M160 132H172M160 142H169" fill="none" stroke="#fffdf6" stroke-width="3"/>
</g>`);

// 7. Cobalt Halftone Gradient Ribbon
saveSocial('el-halftone-band', 'Element · Cobalt Halftone Ribbon', `
<defs>
  <pattern id="ht1" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="2.2" fill="#0a3dff"/></pattern>
  <pattern id="ht2" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="1.5" fill="#0a3dff"/></pattern>
  <pattern id="ht3" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="0.95" fill="#0a3dff"/></pattern>
  <pattern id="ht4" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="0.5" fill="#0a3dff"/></pattern>
</defs>
<g stroke="#24221e" stroke-width="1.6">
  <rect x="34" y="80" width="258" height="84" fill="#24221e"/>
  <rect x="30" y="76" width="258" height="84" fill="#fbf9f3"/>
  <rect x="30" y="76" width="65" height="84" fill="url(#ht1)" stroke="none"/>
  <rect x="95" y="76" width="65" height="84" fill="url(#ht2)" stroke="none"/>
  <rect x="160" y="76" width="64" height="84" fill="url(#ht3)" stroke="none"/>
  <rect x="224" y="76" width="64" height="84" fill="url(#ht4)" stroke="none"/>
  <rect x="30" y="76" width="258" height="84" fill="none"/>
</g>`);

// 8. Pixel Cursor & Selection Marquee
saveSocial('el-pointer-marquee', 'Element · Selection Marquee &amp; Cursor', `
<g stroke="#24221e" stroke-width="1.6" stroke-linejoin="round">
  <rect x="50" y="44" width="174" height="108" fill="#e9e6ff" stroke="#0a3dff" stroke-width="1.8" stroke-dasharray="6 4"/>
  <rect x="46" y="40" width="8" height="8" fill="#0a3dff"/>
  <rect x="220" y="40" width="8" height="8" fill="#0a3dff"/>
  <rect x="46" y="148" width="8" height="8" fill="#0a3dff"/>
  <rect x="220" y="148" width="8" height="8" fill="#0a3dff"/>
  <path d="M214 114 L214 182 L231 166 L244 191 L257 184 L244 160 L266 160 Z" fill="#fffdf6" stroke="#24221e" stroke-width="2.2"/>
</g>`);

// 9. Q-001 Vintage Mechanical Keyboard (NEW)
saveSocial('el-mac-keyboard', 'Element · Q-001 Mechanical Keyboard', `${DEFS}
<g stroke="#24221e" stroke-width="1.5" stroke-linejoin="round">
  <ellipse cx="164" cy="184" rx="126" ry="12" fill="url(#ht-soft)" stroke="none"/>
  <!-- Chassis -->
  <path d="M46 86H274L286 164H34Z" fill="#e8e2d5"/>
  <rect x="34" y="164" width="252" height="14" rx="2" fill="#cfc8ba"/>
  <!-- Key rows -->
  ${Array.from({ length: 10 }, (_, i) => `<rect x="${56 + i * 21}" y="96" width="16" height="14" rx="1.5" fill="${i === 0 ? '#0a3dff' : '#fffdf6'}"/>`).join('')}
  ${Array.from({ length: 9 }, (_, i) => `<rect x="${60 + i * 21}" y="116" width="16" height="14" rx="1.5" fill="${i === 8 ? '#fdf3c6' : '#fffdf6'}"/>`).join('')}
  <rect x="249" y="116" width="22" height="14" rx="1.5" fill="#0a3dff"/>
  <!-- Spacebar row -->
  <rect x="52" y="138" width="32" height="15" rx="1.5" fill="#e4e0d5"/>
  <rect x="90" y="138" width="136" height="15" rx="1.5" fill="#fffdf6"/>
  <rect x="232" y="138" width="38" height="15" rx="1.5" fill="#0a3dff"/>
</g>`);

// 10. Single-Button Vintage CRT Mouse (NEW)
saveSocial('el-crt-mouse', 'Element · Vintage CRT Mouse', `${DEFS}
<g stroke="#24221e" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">
  <ellipse cx="164" cy="194" rx="58" ry="10" fill="url(#ht-soft)" stroke="none"/>
  <!-- Cord -->
  <path d="M160 62 C160 36 202 32 218 48 C230 60 252 56 264 38" fill="none" stroke="#24221e" stroke-width="2.2"/>
  <!-- Mouse Body -->
  <rect x="116" y="66" width="96" height="120" rx="12" fill="#24221e"/>
  <rect x="112" y="62" width="96" height="120" rx="12" fill="#faf7ef"/>
  <!-- Single Cobalt Click Button -->
  <rect x="124" y="74" width="72" height="44" rx="6" fill="#0a3dff"/>
  <path d="M112 128H208" stroke="#cfc8ba" stroke-width="1.4"/>
  <!-- Subtle q mark -->
  <rect x="154" y="152" width="12" height="12" rx="2" fill="#fdf3c6"/>
</g>`);

// 11. Hardware Signer Dongle (NEW)
saveSocial('el-hardware-wallet', 'Element · Hardware Signer Dongle', `${DEFS}
<g stroke="#24221e" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">
  <ellipse cx="164" cy="176" rx="108" ry="11" fill="url(#ht-soft)" stroke="none"/>
  <!-- USB Plug -->
  <rect x="44" y="102" width="38" height="36" fill="#e4e0d5"/>
  <rect x="54" y="110" width="12" height="7" fill="#24221e"/>
  <rect x="54" y="123" width="12" height="7" fill="#24221e"/>
  <!-- Dongle Body -->
  <rect x="86" y="88" width="194" height="72" rx="10" fill="#24221e"/>
  <rect x="82" y="84" width="194" height="72" rx="10" fill="#fbf9f3"/>
  <!-- Cobalt OLED Screen -->
  <rect x="102" y="98" width="108" height="44" rx="4" fill="#171b29"/>
  <path d="M118 120l10 10 22-22" fill="none" stroke="#0a3dff" stroke-width="3.2"/>
  <path d="M164 114h32M164 126h22" fill="none" stroke="#fffdf6" stroke-width="2"/>
  <!-- Tactile Confirm Button -->
  <circle cx="244" cy="120" r="14" fill="#fdf3c6"/>
  <circle cx="244" cy="120" r="6" fill="#0a3dff" stroke="none"/>
</g>`);

// 12. Circular Editorial Verification Seal (NEW)
saveSocial('el-stamp-verified', 'Element · Editorial Verification Seal', `${DEFS}
<g stroke="#0a3dff" stroke-width="1.8" fill="none">
  <ellipse cx="160" cy="202" rx="62" ry="9" fill="url(#ht-soft)" stroke="none"/>
  <circle cx="160" cy="114" r="70" fill="#fffdf6"/>
  <circle cx="160" cy="114" r="62" stroke-dasharray="4 4"/>
  <circle cx="160" cy="114" r="48" fill="#fdf3c6" stroke="#24221e" stroke-width="1.6"/>
  <circle cx="160" cy="114" r="33" fill="#0a3dff" stroke="#24221e" stroke-width="1.6"/>
  <path d="M146 114l9 9 20-20" stroke="#fffdf6" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
  <!-- 4 cardinal stars/dots -->
  <circle cx="160" cy="56" r="2.5" fill="#0a3dff" stroke="none"/>
  <circle cx="160" cy="172" r="2.5" fill="#0a3dff" stroke="none"/>
  <circle cx="102" cy="114" r="2.5" fill="#0a3dff" stroke="none"/>
  <circle cx="218" cy="114" r="2.5" fill="#0a3dff" stroke="none"/>
</g>`);

console.log('Generated 12 Flagship Chart Elements + 12 Flagship Social/Hardware Elements');
