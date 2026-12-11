import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';

const dir = new URL('assets/desktop/', import.meta.url);
mkdirSync(dir, { recursive: true });
for (const f of readdirSync(dir)) {
  if (f.endsWith('.svg')) rmSync(new URL(f, dir));
}

const wrap = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">\n${body}\n</svg>\n`;

const save = (name, body) => writeFileSync(new URL(name + '.svg', dir), wrap(body));

const B = 'stroke="#1c1b18" stroke-width="1.35" stroke-linecap="square" stroke-linejoin="miter"';
const L = 'fill="none" stroke="#1c1b18" stroke-width="1.45" stroke-linecap="square" stroke-linejoin="miter"';
const L2 = (w) => `fill="none" stroke="#1c1b18" stroke-width="${w}" stroke-linecap="square" stroke-linejoin="miter"`;
const I = 'fill="#1c1b18" stroke="none"';

// 18 exact prod Mac OS 8 colour desktop icons from src/ui/icons.tsx (crisp 1.35px stroke + flat pastel fills)
save('markets', `  <rect x="3" y="4" width="18" height="16" rx="1" fill="#ccffcc" ${B}/>
  <path d="M5.5 16.5 9.5 12l3 2.5 6-7" ${L}/>
  <rect x="15.2" y="13" width="2" height="4.5" ${I}/>
  <rect x="11.2" y="15.5" width="2" height="2" ${I}/>`);

save('traders', `  <path d="M5 20v-2.5a3 3 0 0 1 6 0V20ZM13 20v-2.5a3 3 0 0 1 6 0V20Z" fill="#fffdf6" ${B}/>
  <path d="M8 12.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM16 12.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" ${I}/>
  <path d="M3.5 7 8 4.5l4 2 7.5-3" ${L2(1.25)}/>`);

save('swap', `  <path d="M3.5 6.5h10v-3l7 4.5-7 4.5v-3h-10Z" fill="#99ee99" ${B}/>
  <path d="M20.5 17.5h-10v3l-7-4.5 7-4.5v3h10Z" fill="#99ee99" ${B}/>`);

save('send', `  <path d="M2.5 11.8 21.5 3.5l-7.4 17-3-6.4-8.6-2.3Z" ${I}/>
  <path d="m11.1 14.1 9-10.2" fill="none" stroke="#fffdf6" stroke-width="1.45" stroke-linecap="round"/>`);

save('stocks', `  <rect x="2.8" y="4" width="18.4" height="16" rx="1.2" fill="#dfe8ff" ${B}/>
  <rect x="5.6" y="13.5" width="2.4" height="4" ${I}/>
  <rect x="10.8" y="10.5" width="2.4" height="7" ${I}/>
  <rect x="16" y="7.5" width="2.4" height="10" ${I}/>`);

save('safety', `  <path d="M12 2.6 19 5.4v6.3c0 4.3-2.9 7.4-7 9.1-4.1-1.7-7-4.8-7-9.1V5.4Z" fill="#ffcc33" ${B}/>
  <rect x="11" y="7" width="2" height="6" rx="1" ${I}/>
  <circle cx="12" cy="15.8" r="1.2" ${I}/>`);

save('weekend', `  <path d="M4 5.5h16v14.5H4Z" fill="#fffdf6" ${B}/>
  <path d="M4 5.5h16v3.2H4Z" ${I}/>
  <path d="M6.5 17 10 13.5l2.6 2 4.9-5" ${L2(1.25)}/>`);

save('chat', `  <path d="M3.5 5.2h17a1.5 1.5 0 0 1 1.5 1.5v9.2a1.5 1.5 0 0 1-1.5 1.5H10l-4.2 3.3v-3.3H3.5A1.5 1.5 0 0 1 2 15.9V6.7a1.5 1.5 0 0 1 1.5-1.5Z" fill="#99ccff" ${B}/>
  <path d="M7 9.8h10M7 13.1h6.5" ${L}/>`);

save('profile', `  <rect x="2.5" y="4.5" width="19" height="15" rx="2" fill="#ffffcc" ${B}/>
  <circle cx="9" cy="10.5" r="2.4" ${I}/>
  <path d="M5 17c.4-2.6 2-3.9 4-3.9s3.6 1.3 4 3.9Z" ${I}/>
  <path d="M15 10h3.5M15 13h3.5" ${L}/>`);

save('wrapped', `  <path d="M4.5 10.5h15v9.5h-15Z" fill="#ff6b5a" ${B}/>
  <path d="M3.5 7.5h17v3h-17Z" fill="#ffcc33" ${B}/>
  <path d="M12 7.5V20M12 7.5c-1.5-3-5-3.5-5-1.5S10 7.5 12 7.5c1.5-3 5-3.5 5-1.5S14 7.5 12 7.5" ${L2(1.25)}/>`);

save('wallet', `  <rect x="2.5" y="5.5" width="19" height="13" rx="1.4" fill="#cc9966" ${B}/>
  <path d="M14 9.5h7.5v5H14a2.5 2.5 0 0 1 0-5Z" fill="#cc9966" ${B}/>
  <circle cx="16.4" cy="12" r="1.4" ${I}/>`);

save('coins', `  <g fill="#ffcc33" ${B}>
    <ellipse cx="9" cy="17" rx="6" ry="2.4"/>
    <path d="M3 17v-3.2c0 1.3 2.7 2.4 6 2.4s6-1.1 6-2.4V17"/>
    <ellipse cx="9" cy="13.8" rx="6" ry="2.4"/>
    <path d="M3 13.8v-3.2c0 1.3 2.7 2.4 6 2.4s6-1.1 6-2.4v3.2"/>
    <ellipse cx="9" cy="10.6" rx="6" ry="2.4"/>
    <circle cx="16.5" cy="8.5" r="5"/>
  </g>
  <circle cx="16.5" cy="8.5" r="1.8" ${I}/>`);

save('launch', `  <path d="M8.5 15.5 6 18.5M15.5 15.5l2.5 3M10 19.5 9 21.5M14 19.5l1 2" ${L}/>
  <path d="M12 2.5c3.2 2.3 4.8 5.9 4.2 10.5L12 16.8l-4.2-3.8C7.2 8.4 8.8 4.8 12 2.5Z" fill="#ff9988" ${B}/>
  <circle cx="12" cy="9.5" r="1.7" ${I}/>`);

save('folder-agents', `  <path d="M2.5 20V5.2h6.6l1.6 2H21.5V20Z" fill="#c4c4ff" ${B}/>
  <path d="M3.4 9.1h17.2" fill="none" stroke="#6a6ab0" stroke-width="1"/>
  <rect x="8.4" y="10.4" width="7.2" height="6.4" rx="1" fill="#fffdf6" ${B}/>
  <circle cx="10.6" cy="13.2" r="0.85" ${I}/>
  <circle cx="13.4" cy="13.2" r="0.85" ${I}/>
  <path d="M12 10.4V8.8" ${L}/>`);

save('computer', `  <g fill="#dddddd" ${B}>
    <rect x="14.5" y="4" width="7" height="17"/>
    <rect x="1.8" y="4.5" width="12" height="10.5"/>
    <path d="M5 15h5.6l.8 2.4H4.2Z"/>
  </g>
  <rect x="3.6" y="6.2" width="8.4" height="6.6" fill="#0a3dff" ${B}/>
  <rect x="6.4" y="8" width="2.6" height="2.6" fill="#fffdf6"/>
  <rect x="16" y="6.4" width="4" height="1.2" ${I}/>
  <rect x="16" y="9" width="4" height="1.2" ${I}/>
  <rect x="16.4" y="17.6" width="1.4" height="1.4" fill="#1d7a2e"/>`);

save('media', `  <rect x="2.5" y="4.5" width="19" height="15" fill="#dedbf3" ${B}/>
  <rect x="5" y="7" width="14" height="9" fill="#2422cf"/>
  <path d="M10 8.5v6l5-3z" fill="#fffdf6"/>
  <path d="M6 17.8h12" ${L2(1.2)}/>`);

save('basket', `  <g fill="#ffcc33" ${B}>
    <circle cx="8.5" cy="9.5" r="2.6"/>
    <circle cx="12" cy="8.2" r="2.6"/>
    <circle cx="15.5" cy="9.5" r="2.6"/>
  </g>
  <path d="M3.5 11h17l-2 8.5H5.5Z" fill="#c98a4a" ${B}/>
  <path d="M7.5 11v8.5M12 11v8.5M16.5 11v8.5M4.4 15h15.2" ${L2(1.1)}/>`);

save('terminal', `  <rect x="2.5" y="4" width="19" height="15" rx="1.4" fill="#ccffcc" ${B}/>
  <path d="m6.5 9 3 2.8-3 2.8M11.5 15h5" ${L}/>`);

console.log('Generated 18 prod-faithful Mac OS 8 colour desktop icons in assets/desktop/');
