# Quadra Interface Guidebook

![Five original Quadra illustrations lifting in sequence](assets/quadra-icons.gif)

Open [index.html](index.html) locally in a browser for the interactive gallery and table example. It runs without a build step. The asset library documents Quadra as a case study. The GIF renders five original Quadra illustrations.

## How the repositories fit together

**Interaction Craft** is the reusable guide. It owns the examples, interaction checks, and showcase exports. **Quadra** owns the product code and its visual system. The copied artwork in this guidebook is a snapshot for the case study. Product changes and canonical asset edits belong in [Quadra](https://github.com/madebyshun/quadra).

The showcase starts with the playable table example, then explains the element rules, and ends with the Quadra case study. This gives a reader a way to try a pattern before looking at the product assets.

## Visual library

| Set | Contents |
| --- | --- |
| [Elements](assets/elements/) | 12 original Quadra SVG illustrations, including the Treasury Basket allocation graphic, Markets, Wallet Signature, and Fee Flow. |
| [Desktop icons](assets/desktop/) | 18 prod-faithful Mac OS 8 colour glyphs from `src/ui/icons.tsx` (crisp `1.35px` ink outlines + flat pastel fills). |
| [Q-001](assets/q001/) | Canonical prod SVG (`q001-canonical-prod.svg`, synced from `src/assets/quadra-q001.svg`) plus 6 rounded-corner Macintosh Plus proportioned views (`W:D:H = 94:108:122`). |
| [Chart elements](assets/charts/) | 12 reusable `320×240` modular chart & data-viz SVG elements (`el-proportion-bar`, `el-candlesticks`, `el-depth-ladder`, `el-allocation-ring`, `el-burn-meter`, `el-delta-bars`, `el-routing-flow`, `el-bayer-heatmap`, `el-bonding-curve`, `el-liquidity-pool`, `el-sparkline-pill`, `el-radial-gauge`). |
| [Social & hardware elements](assets/social/) | 12 reusable `320×240` modular graphic & hardware primitives (`el-platinum-frame`, `el-crop-marks`, `el-agent-bus`, `el-receipt-tape`, `el-floppy-35`, `el-key-shield`, `el-halftone-band`, `el-pointer-marquee`, `el-mac-keyboard`, `el-crt-mouse`, `el-hardware-wallet`, `el-stamp-verified`). |
| [Brand](assets/brand/) | Canonical pixel CRT logomark (`icon.svg`, `icon-white.svg`), custom vector lowercase `quadra.` logotype (`logotype.svg`), and full lockups (`wordmark.svg`, `logo-on-blue.svg`). |

## Q-001 in 3D

Three pages share one procedural model, [`q001-model.js`](q001-model.js). It loads no meshes, textures or images. Open any of the pages straight from disk.

| Page | What it is |
| --- | --- |
| [q001-3d.html](q001-3d.html) | Studio: turntable, five cameras, four shader looks, exploded view, floppy eject. The CRT shows NVDAc / AAPLc / TSLAc prices and 24h volume read 2026-12-10 from dexscreener. Re-read them before reusing. |
| [q001-scene-glitter.html](q001-scene-glitter.html) | Close-up beauty pass: metal flakes dusted around the screen catch three orbiting lights. 14 s seamless loop. |
| [q001-scene-diorama.html](q001-scene-diorama.html) | Isometric dusk diorama: the machine on a cracked slab, grass over a rail line, a terminal typing that it holds no keys. 16 s seamless loop. |

Each scene loops exactly, so one recorded cycle loops cleanly. Press `h` to hide the UI, `space` to pause and `r` to restart.

## Visual system

| Element | Recipe |
| --- | --- |
| Desktop | Cobalt wallpaper behind a warm-paper interface. Add texture to the wallpaper and keep interactive surfaces quiet. |
| Window | Thin dark border (`#24221e`), hard `4px 4px 0` offset shadow, gray title bar (`#d6d6d6`), warm paper body (`#fffdf6`). Use a lighter title bar for inactive windows. |
| Icon | Isometric 3/4 silhouette with consistent `2px` warm-ink outlines, coarse round cobalt (`#0a3dff`) halftone dots on side planes and cast floor shadows. Zero purple, pink, cyan, neon, or green. |
| Dark / ASCII mode | Deep navy-black (`#171b29`) ground + cobalt (`#0a3dff`) + warm paper (`#fffdf6`) 1-bit ordered Bayer dither. Use the vertical `< >` split-wipe to transition between ASCII dither and printed ink. |
| Data and labels | Use Inter (700–800 lowercase) for headlines and actions, JetBrains Mono for tickers, amounts and coordinates, and Newsreader italic for editorial figures. Keep button labels short. |
| Interaction colors | Warm gray `#ddd4c3` for hover, lavender `#e9e6ff` with a cobalt leading rule for selected, and a distinct cobalt outline for keyboard focus. |
| Honest data states | Always distinguish `loading`, `failed read` (with retry and preserved input), `no matches`, and `confirmed zero`. |

### Before creating an element

Read [Quadra’s visual system](https://github.com/madebyshun/quadra/blob/main/docs/VISUAL_SYSTEM.md) (including Section 10: Icon & Motion System and Section 11: Interaction & Interface Craft). Reuse an existing shape when it already represents the action. Check new work at its intended output size for consistent line weight, clipping, readable silhouette, and recognizable interaction states.

## Rebuild the behavior

| Surface | Behavior | Try it |
| --- | --- | --- |
| Finder-style folder | Icons and List present the same items. Select an item, show an Open action, and support Enter or double-click. | Select an item, switch views, and open the same item with a keyboard. |
| Window manager | Keep identity, geometry, stacking order, and minimized state per window. Bring a restored window to the front. | Minimize a filled window, open another, then restore the first and check its position and input. |
| Stocks table | Click any cell to open the row's detail. Keep a named button in the row for keyboard access. Render selected, hover and focus states separately. | Hover one ticker while another is selected, then open a ticker using Enter. |
| Price history | Tie each response to its ticker and range, label cached data, and distinguish an empty series from an upstream failure. | Change tickers during a slow request. Check that a late response cannot replace the current ticker. |
| Treasury Basket | Edit allocation in place, preserve the total when redistributing, and make quote loading and failure visible. | Change a weight by keyboard and confirm the sum. |
| Media Player | Keep the screen, transport and status in consistent positions. Enable controls only when the source supports them. | Open two files in two windows. Pause one and check the other keeps its position. |

## Regenerate the Q-001 views, logotype, desktop icons, and 1-bit ASCII maps

From this folder, run:

```sh
node render-identity.mjs
node render-desktop-icons.mjs
node render-ascii.mjs
node render-charts-social.mjs
```

`render-identity.mjs` preserves the canonical pixel CRT logomark, generates the vector `quadra.` logotype + lockups, and renders the 6 Macintosh Plus proportioned Q-001 views. `render-desktop-icons.mjs` writes 16 one-ink 24×24 desktop glyphs. `render-ascii.mjs` generates the 5 zero-CORS 1-bit Bayer ASCII SVGs. `render-charts-social.mjs` generates the 4 data charts and 4 social visual templates.

## Regenerate the GIF

Install Node.js and FFmpeg. From this folder, run:

```sh
npm install
node render.mjs /tmp/quadra-guidebook-frames
ffmpeg -framerate 16 -i /tmp/quadra-guidebook-frames/frame-%02d.png \
  -vf 'split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=none' \
  -loop 0 assets/quadra-icons.gif
```

The renderer reads the original element SVGs and adds motion in the frame composition. The SVG downloads remain unchanged.
