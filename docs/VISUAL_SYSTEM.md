# quadra / visual system

For anyone (or any model: Gemini, ChatGPT, Midjourney) making images for Quadra. Every image should look
like it came out of the same machine. Written 2026-11-25 from the app's own tokens
(src/styles/workspace.css, theme.css) and the owner's mood board: blue halftone photos, dithered skies,
a blueprint "instrument panel" poster, a blue print magazine, a CRT with a blue screen, stacked
warning dialogs over a film photo.

## 1 / the idea

webcore, printed. The look of early personal computing (Mac OS 8 windows, CRTs, dialog boxes, 1-bit
dither) put through one ink: cobalt on warm paper. A risograph or a newspaper halftone, not a neon
vaporwave screen. Calm, technical, a little funny. The data is real; the picture is quiet.

- one ink. Cobalt carries the whole image. Everything else is paper, ink black or grey.
- a screen made of dots. Photos are halftoned or dithered, never shown as full-color glossy pictures.
- windows as frames. A dialog, a window or a CRT bezel holds the message.
- a grid underneath. Fine graph-paper lines, tick marks, small labels: an instrument, not a poster.

## 2 / color

| token | hex | use |
|---|---|---|
| cobalt | `#0a3dff` | THE ink: halftone dots, big type, fills |
| indigo | `#2422cf` | selections, title bars, the second blue (shadows of cobalt) |
| deep | `#171b29` | night backgrounds (the CRT scene), dark text on paper |
| paper | `#fffdf6` | the default ground, warm white |
| paper-2 | `#f4f0e6` | panels, cards, the grey of a window face |
| line | `#d4cfc3` | graph-paper grid, hairlines |
| ink | `#24221e` / `#292a31` | warm black outlines, hard `4px 4px 0` shadows, small text |
| sky | `#3d7bd9` | only inside a dithered sky photo, as the light end of cobalt |
| signal red | `#d6342b` | ONLY for a real warning: red verdict, close box. Never decoration |
| amber | `#e0a100` | ONLY "not checked" / caution. Never decoration |

Ratio: about 70% paper, 25% cobalt, 5% ink. A night variant inverts it: deep ground (`#171b29`), cobalt
screen or 1-bit dither (`#0a3dff`), paper text (`#fffdf6`). No gradients except the CRT's subtle glow.
No purple, no pink, no cyan, no neon, no green.

## 3 / type

- **Inter** (OFL): everything. Headlines in Inter 700-800, tight tracking (-3%), lowercase, very large,
  left aligned, allowed to crop off the edge (the "designed to evolve" poster).
- **JetBrains Mono** (OFL): labels, addresses, numbers, tick marks, coordinates. Small, uppercase allowed
  here only ("STATE: IDLE", "49 HZ", "BLOCK 56,054,550").
- Window titles: Inter 600, small, inside a title bar.
- No pixel fonts, no Apple fonts or artwork, no script faces. Serif (Newsreader) only on editorial surfaces, see 6b.
- Copy follows the brand voice: lowercase, short lines, plain ASCII, `/` for folder-like headings,
  `-` for entries, no emoji, no arrows, no hype.

## 4 / texture library

Use one per image, never three at once.

1. **halftone dots**: round dots on a square grid, size = tone (the mountain, the sky). Dot pitch
   coarse enough to see at phone size.
2. **ordered dither**: 1-bit Bayer pattern, square pixels (the cloud, the butterfly, the buildings).
3. **film grain + duotone**: a real photo mapped to cobalt/paper with fine noise (the Cusco street).
4. **blueprint grid**: paper ground, fine cobalt-tinted graph lines, filled and empty rectangles,
   radial dot rings, mono labels (the instrument poster). Good for data and flywheel diagrams.

## 5 / objects

Allowed, drawn in our own style, never copied from a real product: the Quadra Q-001 compact CRT
(`src/assets/quadra-q001.svg`, section 9), a Platinum-style window (grey face, close box left), a dialog
with one icon and one button, folders, files, a floppy disk, a menu bar, the q mark
(`public/brand/icon.svg`), and the 6 isometric one-ink editorial icons (section 10).
Not allowed: real OS logos (Apple, Windows), real app screenshots, coin cartoons, rockets, moons,
lambos, faces of real people, invented terminal commands.

## 6 / layouts

- **poster** (4:5, 1080x1350): huge lowercase headline top-left, one halftone subject bleeding off an
  edge, two or three small mono labels, `quadra` wordmark bottom-left.
- **window card** (16:9, 1600x900): a halftone or dithered photo as the wallpaper, one to three stacked
  windows or dialogs carrying the message (the "warning" image), menu bar optional.
- **crt** (4:5): deep background, the CRT centered, its screen cobalt with a grid of words or numbers,
  tiny mono caption under it, a barcode-like block at the bottom.
- **instrument** (4:5 or 1:1): blueprint grid, data as rectangles, rows of cells and dot rings,
  real numbers in mono.
- Margins: 6% of the short side. Everything aligns to a 12-column grid.

## 6b / the folio (the fee-flow diagram, src/pages/Flywheel.tsx + .css)

The owner's favourite surface (2026-11-25). It is the quiet, editorial twin of the halftone images:
the same paper and cobalt, but drawn as a printed system manual. Measured from Flywheel.css:

- **frame**: one Platinum window. 1px `#24221e` outline, hard offset shadow `4px 4px 0 #24221e` (no
  blur, ever), grey title bar `#d6d6d6` with a small square glyph, "system / fee flow" left and a status
  ("read only") right.
- **ground**: paper `#ece8df` with a dot grid, `radial-gradient(#24221e24 .7px, transparent .7px)` at 8px.
- **sections**: numbered path label in cobalt, 11px, tracked (`01 / launchpad`), then a two-line serif
  headline whose second line is italic ("a trade comes in. / the fee branches out."), then one sentence
  of 12px sans.
- **the source block**: a solid indigo `#2422cf` slab, paper text, the figure in large serif
  ("1% or 3%", the "or" small italic).
- **folders**: cards `#f4f0e6` with a tab on top (the `::before` tab, 48% wide), 1px outline,
  `2px 2px 0` shadow, label "creator /", the figure in cobalt serif, a 10px explanation.
- **planned row**: dashed hairlines above and below, a mono uppercase status ("not connected"), a dashed
  pill ("planned"). Dashed = not live. Solid = live. Never mix them up.
- **result panel**: sage `#dce7d9` (the only non-blue tint, reserved for "where it ends": burn, payout),
  split into columns by `#24221e55` hairlines, big serif figures.
- **footer**: a hairline, then facts joined by " / " in 10px ("base / fixed supply / no admin /
  contracts not audited"). The caveat is part of the design, not small print to hide.

Type in the folio: **serif for figures and headlines** (Newsreader, OFL, via `--font-serif`; Georgia is only its fallback), sans for prose, mono for status.
That is a change from section 3: the serif is allowed in editorial surfaces (About, the folio, share cards,
posters), never in app chrome (menus, windows' controls, forms).

Code: tokens and classes in `src/styles/folio.css` (`.folio`, `__bar`, `__body`, `__path`, `__title`, `__slab`, `__figure`, `__card--tab`, `__end`, `__pending`, `__status`, `__pill`, `__caveat`). App windows stay Platinum; the folio is for About, landing, banners and share cards.

Colors in the folio: ink `#24221e` (warm black), paper `#ece8df` / `#f4f0e6`, indigo `#2422cf`, sage
`#dce7d9`, muted `#5d584e` / `#817c72`, hairline `#aaa398`.

Rules:
- one indigo slab per folio, at the source of whatever flows.
- figures are real and from the contract (80 / 5 / 15-20, 50 / 50), never rounded into a promise.
- "/" separates, never arrows (fixed 2026-11-26): write
  "to treasury" / "to furnace".
- every folio ends with its caveat line.

## 7 / rules for data in images

Numbers in an image must be real and measured (block, burnt supply, fees), with their date. A ticker is
never the only name of a token: show the address short form (`0xB200...5d7F`). Never write "safe",
"guaranteed" or a price promise. A warning in red only when it is a real warning.

## 8 / prompt template (paste into Gemini / ChatGPT)

```
Style: "quadra" webcore print. One ink: cobalt blue #0A3DFF on warm off-white paper #FFFDF6,
accents #2422CF, dark #171B29. [TEXTURE: coarse round halftone dots | 1-bit ordered dither with square
pixels | duotone photo with fine film grain | blueprint graph-paper grid]. Retro personal-computer
objects drawn generically (beige CRT without logo, grey Mac OS 8 style window with close box on the left,
simple dialog box). Typography: Inter bold, lowercase, very large, tight tracking, left aligned; small
labels in JetBrains Mono. Flat, printed, matte, no gradients, no glow except a CRT screen, no neon,
no purple, no 3D render shine, no real brand logos, no emoji. Generous paper margins.
Subject: [SUBJECT]. Text on image, exactly: "[TEXT]". Format: [4:5 | 16:9 | 1:1].
```

Examples of SUBJECT / TEXT:
- a dithered mountain range with a rising price line made of dots / "steeper than the alps"
- three stacked dialog windows over a duotone photo of a city street / "check before you sign"
- a CRT whose screen is a grid of token addresses / "every coin, read from the chain"
- instrument poster of the furnace: burnt supply as filled cells / "burnt / 2.92% of supply"

Checklist before posting: one ink, paper ground, one texture, lowercase headline, real numbers,
no logos, no emoji. If it looks like vaporwave, it is wrong; if it looks like a printed manual from a
computer company in 1991 that happens to be about Base, it is right.

## 9 / the Q-001 computer asset

Use `src/assets/quadra-q001.svg` when composing banners or share cards in code.
The SVG is a transparent illustration with a `620 × 680` viewBox and no external
fonts or images. Embed the SVG as an image to keep the blank cobalt screen.

```tsx
import quadraMachine from "@/assets/quadra-q001.svg";

<img src={quadraMachine} alt="Quadra Q-001 compact CRT" width="620" height="680" />
```

For screen content, inline the SVG and insert SVG elements in
`<g id="screen-content"/>`. Start with x=170–330 and y=170–335, then check the
composition at the final output size. The screen group clips content to the
curved glass. Keep the upright casing, recessed bezel, narrow disk slot,
stepped foot and low side vents. For previews with multiple inline instances,
prefix the IDs and matching references in each instance.

Handoff for Claude or Gemini: attach the SVG and this section if the model
cannot read the repo. Ask it to reuse the vector paths, place the machine in the
right column of a paper folio, and change only `screen-content` as needed.

## Rebuilding the interactive desktop

Use the visual rules above for the look, then build the window behavior independently from your app's data. Start Quadra with `npm install` and `npm run dev` to try the reference flows. A new implementation can start with sample data and a single tool window.

| Layer | Quadra reference | What to recreate |
| --- | --- | --- |
| Desktop | `src/features/Desktop.tsx`, `src/features/DesktopWallpaper.tsx`, `src/ui/icons.tsx` | A blue halftone wallpaper, a fixed menu bar, and original icons with short text labels. Keep the wallpaper behind the interaction layer and honor reduced motion. |
| Theme | `src/styles/theme.css`, `src/styles/workspace.css` | Warm paper for reading, cobalt for primary actions and focus, and thin borders with hard-offset shadows. In a data table, use warm gray for hover and a tinted row with a leading bar for selection. |
| Windows | `src/ui/Window.tsx`, `src/ui/Taskbar.tsx`, `src/lib/windowManager.ts` | Give each open window an identity, bounds, stacking order, and minimized state. Restoring brings it to the front and preserves its state and position. Multiple media windows each have their own state. |
| Inputs | `src/ui/Gel.tsx`, `src/ui/Select.tsx`, `src/features/panels/BasketPanel.tsx` | Keep the primary action visible, use real keyboard-operable controls, and let users adjust values in place. Show when input is incomplete and preserve it if a quote fails. |
| Live data | `src/features/panels/StockReadout.tsx`, `src/adapters/http/markets.ts` | Identify the data source, give loading and retry feedback in the panel, and distinguish cached data from a fresh result. With one observation, report the point. With no trades, show the empty state. |
| Media | `src/features/panels/MediaPlayerPanel.tsx` | Keep the screen, transport, and status in the same positions. Enable controls based on the selected source's capabilities. |

### Showcase walkthrough

1. Open My Computer, switch Icons to List, open an item by keyboard, then minimize and restore it from the Windows menu.
2. In Stocks, hover another row while one is selected. Click the price cell to open it, scrub the chart by keyboard, and use Add to basket.
3. In Treasury Basket, adjust a weight with the arrow keys and show the resulting total. Use the quote and review screens for a demo that does not send a transaction.
4. In Media Player, open a local file, pause and seek, then open a second window. Show that the first player's state is preserved.

To test your own implementation, repeat the walkthrough at a narrow viewport and with reduced motion on. Try a failed data request, a slow response followed by a quick selection change, and restoring a minimized window after opening another one.

## 10 / the icon & motion system

Added 2026-12-10 to unify Quadra's editorial visual language across X showcases, onboarding, docs, share cards, data infographics, and Remotion videos while keeping strict one-ink discipline (`#0a3dff` cobalt on `#fffdf6` paper).

### 10a / isometric editorial icons (light / print mode)

Every feature icon and spot illustration follows the exact construction of `src/assets/quadra-q001.svg`:

- **angle & stroke**: 3/4 isometric projection, consistent `2px` warm ink (`#24221e`) outline, crisp corners, zero blur.
- **shading & shadow**: warm paper (`#fffdf6` / `#f4f0e6`) body, coarse round cobalt (`#0a3dff`) halftone dots for side planes and cast floor shadows. Never use muddy gray gradients, neon, purple, cyan, or green.
- **desktop vs editorial**: keep `src/ui/icons.tsx` (24x24 Mac OS 8 color glyphs) for in-app desktop chrome; use this isometric one-ink system for all external visuals, Launch-Kit cards, onboarding, docs, and X posts.

| id | subject | cobalt `#0a3dff` accent |
|---|---|---|
| `01 / q-001` | vintage compact CRT computer | curved screen + side halftone + floor shadow |
| `02 / swap` | two stacked isometric exchange cards | curved directional arrows + floor shadow |
| `03 / human flow` | retro oscilloscope / signal monitor | blue screen wave + side halftone |
| `04 / no custody` | physical hardware key + closed vault door | lock indicator dot + cast key/vault halftone shadow |
| `05 / launchpad` | 3.5-inch floppy disk + padlock seal | lower shutter bar + padlock badge |
| `06 / x402 / mcp` | isometric microchip + terminal port | side pins + port accent + floor shadow |

### 10b / ascii & 1-bit bayer matrix mode (dark / motion mode)

For dark surfaces, CRT screen fills, and motion transitions (Remotion videos, Devault ASCII pipeline, or interactive web split-wipes):

- **palette lock**: `deep` (`#171b29`) ground + `cobalt` (`#0a3dff`) + `paper` (`#fffdf6`) only — zero cyan, zero teal, zero purple, zero neon glow.
- **dither pattern**: 1-bit ordered Bayer matrix or coarse ASCII/Braille dot-matrix, legible at phone width.
- **signature split-wipe transition**: a vertical `2px` divider with a centered `< >` handle transitioning seamlessly between `mode / ascii dither (#171b29)` on the left and `mode / printed ink (#fffdf6)` on the right, preserving exact silhouette alignment across both halves.

### 10c / x showcase & data infographic formats (16:9 / 1:1)

- **industrial specimen poster (16:9)**: `#fffdf6` paper + `#d4cfc3` graph grid + registration crop marks; huge lowercase Inter bold headline left with one cobalt accent word (`a personal computer for base.`); hairline technical spec rows bottom-left (`model / q-001`, `chain / base 8453`, `custody / zero`); isometric Q-001 right with leader-line callouts.
- **data infographic (16:9 or 1:1)**: Platinum window frame (`#d6d6d6` bar, `4px 4px 0 #24221e` hard shadow), proportional split bars and halftone donut charts built strictly from real measured numbers — never add decorative or fabricated time/value axes.
- **brand system folio (16:9)**: 3-column Platinum window showing `01 / one ink` swatches + 70/25/5 ratio bar, `02 / typography` (Inter / Newsreader italic / JetBrains Mono), and `03 / textures & form` (halftone dot / 1-bit bayer / blueprint grid / Q-001 mini mark).
- **copy & QA lock**: 100% lowercase labels, `/` separators (no arrows), `%` for percentages, no em-dashes, no emojis, no `"profit"`, no unverified numbers.

### 10d / prompt snippet for new isometric icons

```
Isometric 3/4 editorial icon in Quadra's printed one-ink style: warm off-white paper (#FFFDF6)
with fine #D4CFC3 graph-paper grid, crisp 2px warm ink (#24221E) outlines, ONE ink color only —
cobalt blue (#0A3DFF) with coarse round cobalt halftone dot shading on side planes and cast
cobalt halftone floor shadow. Flat matte risograph print, zero gradients, zero neon, zero cyan,
zero purple, zero green, zero emojis. Subject: [OBJECT]. Label in lowercase JetBrains Mono: "[ID / NAME]".
```

## 11 / interaction & interface craft

Synthesized from `.claude/skills/interaction-craft/SKILL.md` and `.claude/skills/quadra-interface-craft/SKILL.md` so visual polish and interactive feel follow one unified standard.

### 11a / soul & desktop continuity

Treat Quadra as a personal computer for Base. Favor familiarity, direct manipulation, legible monospace figures, and quiet character in how controls respond. Preserve cream panels (`#fffdf6` / `#f4f0e6`), cobalt selection (`#0a3dff`), square Platinum window chrome, and clean keyboard-first flows.

- **primary task visible**: place search right next to the list it filters, group secondary controls, and reveal asset-specific commands only when the user selects an asset (progressive disclosure). Remove copy that merely restates a label.
- **preserve orientation**: keep the selected row clearly highlighted, retain search and filters when opening detail panels, and always provide an obvious dismissal path back to the prior context.
- **information scent**: make every label tell the user what comes next (e.g., pair every stock ticker with its issuer name and verified address).

### 11b / speed, honest states & resilience

- **perceived latency**: acknowledge user input immediately in local UI; measure time to meaningful feedback separately from on-chain confirmation.
- **optimistic ui**: preview mutations before confirmation only when rollback/recovery is explicit, and label pending irreversible wallet actions clearly.
- **graceful degradation**: when an RPC, indexer, or quote endpoint fails, keep the user's input intact, state what is unavailable, and offer a direct retry.
- **four honest data states**: never blur `loading`, `failed read`, `completed search with no matches`, and `confirmed zero`. Show only enabled launch pairs as ready.
- **motion with a job**: use motion solely to clarify selection, expansion, or return (including the `10b` split-wipe). Always honor `prefers-reduced-motion` and full keyboard navigation.

### 11c / concurrency guarantees & verification checklist

- **liveness & linearizability**: verify success, failure, cancellation, retry, fast repeated clicks, and stale/out-of-order responses so late quotes never overwrite newer user selections.
- **no vacuous checks**: verify tests and UI assertions run against real data or labeled fixtures rather than passing trivially on empty lists.
- **4-step pre-ship audit**: walk the real flow with keyboard and pointer at both normal and narrow viewports, trigger partial/stale failures, verify reduced motion, and check financial actions all the way to the review / wallet handoff without holding user keys.


