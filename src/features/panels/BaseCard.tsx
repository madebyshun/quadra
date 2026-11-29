import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { BRAND } from "@/brand";
import { messageOf } from "@/lib/errors";
import { portraitOf, PIXELS } from "@/lib/cardArt";
import { cardWords, clip, compact, fragments, ships, type CardWords } from "@/lib/cardWords";
import { dataUrl, lookupWords, parseHandle, pictureData, xProfile, type XUser } from "@/skills/xprofile";
import { useInbox } from "@/features/openWindow";
import { MONO, SANS, SERIF } from "@/features/panels/cardKit";
import "./BaseCard.css";

/**
 * "Make my Base card" (owner, 2026-10-21, after Solana 95's card: "the Base card is made from an X
 * handle, not a wallet"): a wizard asks for an X handle, the profile is read through FxTwitter
 * (`skills/xprofile.ts`), and the card is shown in this app's own Paint program. The picture is the
 * profile's own, else a pixel portrait drawn from the handle. The title and the quote are random but
 * only ever riff on what the profile says (`lib/cardWords.ts`).
 *
 * Redesigned to the Direction A Folio editorial layout (docs/VISUAL_SYSTEM.md, section 6b): warm
 * dot-grid paper (#ece8df), one Platinum window (#fffdf6) with a hard offset shadow and grey
 * (#d6d6d6) title bar, a left PORTRAIT.PICT frame (real X avatar or 12×12 cobalt portrait with a
 * subtle cobalt halftone overlay), a large editorial serif title (`SERIF`), a solid indigo (#2422cf)
 * three-column slab built strictly from read profile facts, a sage (#dce7d9) machine-note quote card,
 * and a clean footer caveat. Every shape is this app's own; no maker's artwork, logo or font.
 *
 * The card is ONE SVG, 1600×900, so Download renders exactly what is shown. The handle goes to
 * api.fxtwitter.com and the picture comes from pbs.twimg.com; nothing is stored. Download and Copy
 * stay on this computer, Post on X opens a post the user writes and attaches the picture to, and a
 * picture picked with "Change picture…" is read in the page and never uploaded.
 */

export const CARD_W = 1600;
export const CARD_H = 900;

/** The page's own origin — where "make yours" points. */
const origin = () => window.location.origin;
const host = () => origin().replace(/^https?:\/\//, "");

/** The paint program's name — this app's own, never a maker's. */
export const PAINT = `${BRAND.name}Paint`;

/** The line under the name: the handle, and the followers when they were read — never a zero for an unread count. */
export function factLine(u: XUser): string {
  return u.followers === null ? `@${u.handle}` : `@${u.handle} · ${compact(u.followers)} ${u.followers === 1 ? "follower" : "followers"}`;
}

/** Words into at most `rows` lines of at most `max` characters, broken at spaces; what does not fit ends in "…". */
export function wrap(text: string, max: number, rows = Infinity): string[] {
  const lines: string[] = [];
  for (const word of text.split(/\s+/)) {
    const last = lines.at(-1);
    if (last !== undefined && `${last} ${word}`.length <= max) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  if (lines.length <= rows) return lines;
  const kept = lines.slice(0, rows);
  kept[rows - 1] = `${kept[rows - 1]!.replace(/[\s,.:;…”—-]+$/, "")}…`;
  return kept;
}

/** A title on one line, or two broken at the space nearest its middle. */
export function titleLines(title: string): string[] {
  if (title.length <= 13 || !title.includes(" ")) return [title];
  const spaces = [...title].flatMap((c, i) => (c === " " ? [i] : []));
  const cut = spaces.reduce((a, b) => (Math.abs(b - title.length / 2) < Math.abs(a - title.length / 2) ? b : a));
  return [title.slice(0, cut), title.slice(cut + 1)];
}

/** Squeeze a line into `max` pixels when its estimated width would run past it — nothing on the card is clipped. */
const fit = (text: string, size: number, max: number, em = 0.56) => (text.length * size * em > max ? { textLength: max, lengthAdjust: "spacingAndGlyphs" } : {});

/**
 * A 5×7 bitmap alphabet, drawn by hand for this card: each letter is seven rows of five, `#` lit.
 * The title is drawn from it as squares, so it is crisp at any size and needs no font at all.
 * Anything it has no letter for is drawn as "?" — a title is never silently shortened.
 */
export const PIXEL_FONT: Readonly<Record<string, string>> = {
  A: ".###.#...##...#######...##...##...#",
  B: "####.#...##...#####.#...##...#####.",
  C: ".###.#...##....#....#....#...#.###.",
  D: "####.#...##...##...##...##...#####.",
  E: "######....#....####.#....#....#####",
  F: "######....#....####.#....#....#....",
  G: ".###.#...##....#.####...##...#.####",
  H: "#...##...##...#######...##...##...#",
  I: "#####..#....#....#....#....#..#####",
  J: "..###...#....#....#.#..#.#..#..##..",
  K: "#...##..#.#.#..##...#.#..#..#.#...#",
  L: "#....#....#....#....#....#....#####",
  M: "#...###.###.#.##.#.##...##...##...#",
  N: "#...###..##.#.##..###...##...##...#",
  O: ".###.#...##...##...##...##...#.###.",
  P: "####.#...##...#####.#....#....#....",
  Q: ".###.#...##...##...##.#.##..#..##.#",
  R: "####.#...##...#####.#.#..#..#.#...#",
  S: ".#####....#.....###.....#....#####.",
  T: "#####..#....#....#....#....#....#..",
  U: "#...##...##...##...##...##...#.###.",
  V: "#...##...##...##...##...#.#.#...#..",
  W: "#...##...##...##.#.##.#.###.###...#",
  X: "#...##...#.#.#...#...#.#.#...##...#",
  Y: "#...##...#.#.#...#....#....#....#..",
  Z: "#####....#...#...#...#...#....#####",
  "0": ".###.#...##..###.#.###..##...#.###.",
  "1": "..#...##....#....#....#....#..#####",
  "2": ".###.#...#....#...#...#...#...#####",
  "3": "####.....#....#.###.....#....#####.",
  "4": "#...##...##...######....#....#....#",
  "5": "######....####.....#....#....#####.",
  "6": ".###.#....#....####.#...##...#.###.",
  "7": "#####....#...#...#...#....#....#...",
  "8": ".###.#...##...#.###.#...##...#.###.",
  "9": ".###.#...##...#.####....#....#.###.",
  "!": "..#....#....#....#....#.......#....",
  "?": ".###.#...#....#...#...#.......#....",
  ".": "..............................#....",
  ",": "......................##....#...#..",
  "-": "................###................",
  "'": "..#....#...........................",
  " ": "...................................",
};

/** One lit square of a bitmap line: column and row in letter cells. */
export type Pixel = { readonly x: number; readonly y: number; readonly letter: number };

/** A line's lit squares, letters 6 cells apart (5 wide and one gap), upper-cased, unknowns as "?". */
export function pixelsOf(line: string): Pixel[] {
  return [...line.toUpperCase()].flatMap((ch, letter) => {
    const rows = PIXEL_FONT[ch] ?? PIXEL_FONT["?"]!;
    return [...rows].flatMap((c, i) => (c === "#" ? [{ x: letter * 6 + (i % 5), y: Math.floor(i / 5), letter }] : []));
  });
}

/** The size of one bitmap square so the longest line fits `width` — never larger than `most`. */
export function cellFor(lines: readonly string[], width: number, most: number): number {
  const longest = Math.max(...lines.map((l) => l.length * 6 - 1));
  return Math.min(most, Math.floor(width / longest));
}

const FOLIO = {
  paper: "#ece8df",
  card: "#fffdf6",
  bar: "#d6d6d6",
  ink: "#24221e",
  deep: "#171b29",
  cobalt: "#0a3dff",
  slab: "#2422cf",
  slabInk: "#fff9e9",
  sage: "#dce7d9",
  muted: "#5d584e",
  hair: "#817c72",
  portraitBg: "#e6e2d8",
} as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

function joinedText(joined: Date | null): string | null {
  return joined === null ? null : `${MONTHS[joined.getUTCMonth()]!} ${joined.getUTCFullYear()}`;
}

/** Platinum window and two-column Folio geometry on the 1600×900 canvas. */
const WIN_X = 68;
const WIN_Y = 54;
const WIN_W = 1464;
const WIN_H = 792;
const BAR_H = 48;

const LEFT_X = 116;
const LEFT_W = 412;
const PX = 138;
const PY = 198;
const PS = 368;

const RIGHT_X = 576;
const RIGHT_W = 908;

function Picture({ handle, picture }: { handle: string; picture: string | null }) {
  if (picture) {
    return (
      <g clipPath="url(#card-photo)">
        <image href={picture} x={PX} y={PY} width={PS} height={PS} preserveAspectRatio="xMidYMid slice" />
        <rect x={PX} y={PY} width={PS} height={PS} fill={FOLIO.cobalt} opacity="0.09" />
        <rect x={PX} y={PY} width={PS} height={PS} fill="url(#card-cobalt-halftone)" />
      </g>
    );
  }
  const p = portraitOf(handle);
  const cell = PS / PIXELS;
  return (
    <g aria-label="pixel portrait" shapeRendering="crispEdges" clipPath="url(#card-photo)">
      <rect x={PX} y={PY} width={PS} height={PS} fill={FOLIO.portraitBg} />
      <rect x={PX} y={PY} width={PS} height={PS} fill="url(#card-folio-dots)" />
      {p.cells.map((c, i) =>
        c === 0 ? null : (
          <rect
            key={i}
            x={PX + (i % PIXELS) * cell}
            y={PY + Math.floor(i / PIXELS) * cell}
            width={cell + 0.5}
            height={cell + 0.5}
            fill={c === 1 ? FOLIO.deep : c === 2 ? FOLIO.cobalt : FOLIO.card}
          />
        ),
      )}
      <rect x={PX} y={PY} width={PS} height={PS} fill="url(#card-cobalt-halftone)" opacity="0.45" />
    </g>
  );
}

export function CardSvg({ user, words, picture }: { user: XUser; words: CardWords; picture: string | null }) {
  const lines = titleLines(words.title);
  const single = lines.length === 1;
  const quote = wrap(words.quote, 56, 3);
  const quoteH = 82 + quote.length * 36;
  const joined = joinedText(user.joined);
  const followersTag = user.followers === null ? null : `${compact(user.followers)} ${user.followers === 1 ? "FOLLOWER" : "FOLLOWERS"}`;
  const snippet = fragments(user.bio)[0];
  const subline = [user.name, `@${user.handle}`, snippet ? clip(snippet, 56) : null].filter(Boolean).join(" · ");
  const factCol =
    user.followers !== null
      ? { label: "FOLLOWERS", value: compact(user.followers) }
      : joined !== null
        ? { label: "JOINED", value: joined }
        : { label: "SOURCE", value: "X Handle" };
  const cols = [
    { label: "NETWORK", value: "Base 8453" },
    factCol,
    { label: "STATUS", value: ships(user.bio) ? "Shipping" : "On X" },
  ] as const;

  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${CARD_W} ${CARD_H}`} width={CARD_W} height={CARD_H} role="img" aria-label={`Base card for ${user.name}`}>
      <defs>
        <clipPath id="card-photo">
          <rect x={PX} y={PY} width={PS} height={PS} />
        </clipPath>
        <pattern id="card-folio-dots" width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="8" cy="8" r="1.35" fill={FOLIO.ink} opacity="0.16" />
        </pattern>
        <pattern id="card-cobalt-halftone" width="8" height="8" patternUnits="userSpaceOnUse">
          <circle cx="4" cy="4" r="1.4" fill={FOLIO.cobalt} opacity="0.22" />
        </pattern>
      </defs>

      {/* Warm dot-grid paper ground */}
      <rect width={CARD_W} height={CARD_H} fill={FOLIO.paper} />
      <rect width={CARD_W} height={CARD_H} fill="url(#card-folio-dots)" />

      {/* Single Platinum editorial window with hard offset shadow and grey title bar */}
      <rect x={WIN_X + 10} y={WIN_Y + 10} width={WIN_W} height={WIN_H} fill={FOLIO.ink} />
      <rect x={WIN_X} y={WIN_Y} width={WIN_W} height={WIN_H} fill={FOLIO.card} stroke={FOLIO.ink} strokeWidth="2.5" />
      <rect x={WIN_X} y={WIN_Y} width={WIN_W} height={BAR_H} fill={FOLIO.bar} stroke={FOLIO.ink} strokeWidth="2.5" />
      <rect x={WIN_X + 22} y={WIN_Y + 15} width={18} height={18} fill={FOLIO.card} stroke={FOLIO.ink} strokeWidth="2" />
      <text x={WIN_X + 54} y={WIN_Y + 31} fontFamily={SANS} fontWeight="600" fontSize="18" fill={FOLIO.ink}>
        profile / base card
      </text>
      <text x={WIN_X + WIN_W - 22} y={WIN_Y + 30} textAnchor="end" fontFamily={MONO} fontWeight="600" fontSize="15" fill={FOLIO.ink}>
        {`${BRAND.name.toUpperCase()} Q-001 · BASE 8453`}
      </text>

      {/* Left portrait frame (PORTRAIT.PICT) */}
      <rect x={LEFT_X + 6} y={148 + 6} width={LEFT_W} height={502} fill={FOLIO.ink} />
      <rect x={LEFT_X} y={148} width={LEFT_W} height={502} fill={FOLIO.card} stroke={FOLIO.ink} strokeWidth="2.5" />
      <text x={PX} y={180} fontFamily={MONO} fontWeight="600" fontSize="14" fill={FOLIO.muted}>
        PORTRAIT.PICT
      </text>
      <text x={PX + PS} y={180} textAnchor="end" fontFamily={MONO} fontWeight="600" fontSize="13" fill={FOLIO.muted}>
        {picture ? "X AVATAR · COBALT" : "12×12 COBALT"}
      </text>
      <Picture handle={user.handle} picture={picture} />
      <rect x={PX} y={PY} width={PS} height={PS} fill="none" stroke={FOLIO.ink} strokeWidth="2.5" />
      <text x={PX} y={618} fontFamily={MONO} fontWeight="700" fontSize="23" fill={FOLIO.ink} {...fit(`@${user.handle}`, 23, followersTag ? 220 : PS, 0.62)}>
        {`@${user.handle}`}
      </text>
      {followersTag ? (
        <text x={PX + PS} y={618} textAnchor="end" fontFamily={MONO} fontWeight="700" fontSize="14" fill={FOLIO.cobalt}>
          {followersTag}
        </text>
      ) : null}

      {/* Bottom-left handle-only / join date strip */}
      <rect x={LEFT_X} y={720} width={LEFT_W} height={68} fill={FOLIO.card} stroke={FOLIO.ink} strokeWidth="2" />
      <text x={PX} y={759} fontFamily={MONO} fontWeight="600" fontSize="14" fill={FOLIO.ink}>
        {joined ? `JOINED ${joined.toUpperCase()}` : "X-HANDLE ONLY"}
      </text>
      <text x={PX + PS} y={759} textAnchor="end" fontFamily={MONO} fontWeight="600" fontSize="14" fill={FOLIO.muted}>
        NO WALLET CONNECT
      </text>

      {/* Right column: path label, editorial serif title, identity & bio */}
      <text x={RIGHT_X} y={single ? 174 : 162} fontFamily={MONO} fontWeight="700" fontSize="15" letterSpacing="1.2" fill={FOLIO.cobalt}>
        01 / BASE CARD · GENERATED FROM X HANDLE
      </text>
      <g aria-label={words.title}>
        {single ? (
          <text x={RIGHT_X} y={266} fontFamily={SERIF} fontWeight="700" fontSize="76" letterSpacing="-2" fill={FOLIO.ink} {...fit(lines[0]!, 76, RIGHT_W, 0.68)}>
            {lines[0]}
          </text>
        ) : (
          <>
            <text x={RIGHT_X} y={238} fontFamily={SERIF} fontWeight="700" fontSize="70" letterSpacing="-2" fill={FOLIO.ink} {...fit(lines[0]!, 70, RIGHT_W, 0.68)}>
              {lines[0]}
            </text>
            <text x={RIGHT_X} y={312} fontFamily={SERIF} fontWeight="700" fontStyle="italic" fontSize="70" letterSpacing="-2" fill={FOLIO.cobalt} {...fit(lines[1]!, 70, RIGHT_W, 0.68)}>
              {lines[1]}
            </text>
          </>
        )}
      </g>
      <text x={RIGHT_X} y={single ? 346 : 358} fontFamily={SANS} fontSize="19" fill={FOLIO.muted} {...fit(subline, 19, RIGHT_W, 0.56)}>
        {subline}
      </text>

      {/* Solid indigo 3-column slab built strictly from read profile facts */}
      <rect x={RIGHT_X + 6} y={396 + 6} width={RIGHT_W} height={112} fill={FOLIO.ink} />
      <rect x={RIGHT_X} y={396} width={RIGHT_W} height={112} fill={FOLIO.slab} stroke={FOLIO.ink} strokeWidth="2" />
      {cols.map((col, i) => {
        const cx = RIGHT_X + i * 303;
        return (
          <g key={col.label}>
            {i > 0 ? <line x1={cx} y1={418} x2={cx} y2={486} stroke={FOLIO.slabInk} strokeOpacity="0.28" strokeWidth="1.5" /> : null}
            <text x={cx + 28} y={435} fontFamily={MONO} fontWeight="600" fontSize="13" letterSpacing="1.2" fill={FOLIO.slabInk} opacity="0.8">
              {col.label}
            </text>
            <text x={cx + 28} y={480} fontFamily={SERIF} fontWeight="700" fontSize="32" fill={FOLIO.card} {...fit(col.value, 32, 246, 0.6)}>
              {col.value}
            </text>
          </g>
        );
      })}

      {/* Sage machine-note quote card */}
      <rect x={RIGHT_X + 6} y={542 + 6} width={RIGHT_W} height={quoteH} fill={FOLIO.ink} />
      <rect x={RIGHT_X} y={542} width={RIGHT_W} height={quoteH} fill={FOLIO.sage} stroke={FOLIO.ink} strokeWidth="2.5" />
      <text x={RIGHT_X + 28} y={578} fontFamily={MONO} fontWeight="600" fontSize="13" letterSpacing="1.2" fill={FOLIO.muted}>
        02 / MACHINE NOTE
      </text>
      {quote.map((line, i) => (
        <text key={i} x={RIGHT_X + 28} y={622 + i * 36} fontFamily={SERIF} fontStyle="italic" fontSize="27" fill={FOLIO.ink} {...fit(line, 27, RIGHT_W - 56, 0.54)}>
          {line}
        </text>
      ))}

      {/* Clean footer caveat */}
      <line x1={RIGHT_X} y1={754} x2={RIGHT_X + RIGHT_W} y2={754} stroke={FOLIO.hair} strokeWidth="1.5" strokeDasharray="4 4" />
      <text x={RIGHT_X} y={785} fontFamily={MONO} fontSize="14" fill={FOLIO.muted}>
        {`${BRAND.slug} / printed on base 8453 / nothing stored`}
      </text>
      <text x={RIGHT_X + RIGHT_W} y={785} textAnchor="end" fontFamily={MONO} fontSize="14" fill={FOLIO.muted}>
        {"make yours: "}
        <tspan fill={FOLIO.cobalt} fontWeight="700">{`${host()}/?do=card`}</tspan>
      </text>
    </svg>
  );
}

/** The card's SVG drawn onto a 1600×900 canvas — what Download saves and Copy copies. */
export function drawCard(svg: SVGSVGElement): Promise<HTMLCanvasElement> {
  return new Promise((done, fail) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = CARD_W;
      canvas.height = CARD_H;
      const ctx = canvas.getContext("2d");
      if (!ctx) return fail(new Error("This browser cannot draw the picture — take a screenshot instead."));
      ctx.drawImage(img, 0, 0, CARD_W, CARD_H);
      done(canvas);
    };
    img.onerror = () => fail(new Error("The picture could not be drawn — take a screenshot instead."));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
  });
}

/** The post for X: the words; the picture is the user's to attach. */
export function shareUrl(handle: string, words: CardWords): string {
  const text = `My Base card, @${handle}: ${words.title}. Painted in ${PAINT} by ${BRAND.name} — make yours at ${origin()}/?do=card`;
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}`;
}

/** The tool palette: 16×16 one-bit glyphs of this app's own drawing. */
const TOOLS: readonly { readonly name: string; readonly d: ReactNode }[] = [
  { name: "Selection", d: <rect x="2.5" y="3.5" width="11" height="9" fill="none" stroke="#000" strokeDasharray="2 1" /> },
  { name: "Lasso", d: <path d="M8 3c4 0 6 2 6 4s-3 3-6 3-6-1-6-3 2-4 6-4ZM5 10l-1 4" fill="none" stroke="#000" /> },
  { name: "Hand", d: <path d="M5 14V6h1v4V3h2v7V2h2v8V4h2v6l1-2h1l-2 6Z" fill="#fff" stroke="#000" /> },
  { name: "Text", d: <path d="M3 13l4-10h2l4 10h-2l-1-3H6l-1 3ZM6.5 8.5h3L8 4.5Z" fill="#000" /> },
  { name: "Paint bucket", d: <path d="M3 8l5-5 5 5-5 5ZM13 8v5h1V8" fill="#fff" stroke="#000" /> },
  { name: "Spray can", d: <path d="M8 6h4v8H8ZM9 4h2v2H9ZM3 3h1v1H3ZM5 2h1v1H5ZM3 6h1v1H3ZM5 5h1v1H5ZM2 4.5h1v1H2Z" fill="#000" /> },
  { name: "Brush", d: <path d="M12 2l2 2-6 6-2-2ZM6 9c-2 0-3 1-3 4 2 0 4-1 4-3Z" fill="#000" /> },
  { name: "Pencil", d: <path d="M11 2l3 3-8 8H3v-3ZM3 13l1-3 2 2Z" fill="#fff" stroke="#000" /> },
  { name: "Line", d: <path d="M2 14L14 2" stroke="#000" strokeWidth="1.5" /> },
  { name: "Eraser", d: <path d="M2.5 9.5l6-6 5 5-6 6h-2l-3-3Z" fill="#fff" stroke="#000" /> },
  { name: "Rectangle", d: <rect x="2.5" y="3.5" width="11" height="9" fill="none" stroke="#000" /> },
  { name: "Filled rectangle", d: <rect x="2.5" y="3.5" width="11" height="9" fill="#888" stroke="#000" /> },
  { name: "Rounded rectangle", d: <rect x="2.5" y="3.5" width="11" height="9" rx="3" fill="none" stroke="#000" /> },
  { name: "Filled rounded rectangle", d: <rect x="2.5" y="3.5" width="11" height="9" rx="3" fill="#888" stroke="#000" /> },
  { name: "Oval", d: <ellipse cx="8" cy="8" rx="6" ry="4.5" fill="none" stroke="#000" /> },
  { name: "Polygon", d: <path d="M3 12l2-8 5 2 3-3v9Z" fill="none" stroke="#000" /> },
];

/** The pattern palette: a few one-bit patterns, then the era's colours. */
const PATTERNS: readonly string[] = [
  "#000",
  "#fff",
  "repeating-conic-gradient(#000 0 25%, #fff 0 50%) 0 0/4px 4px",
  "repeating-linear-gradient(45deg, #000 0 1px, #fff 1px 4px)",
  "repeating-linear-gradient(0deg, #000 0 1px, #fff 1px 4px)",
  "repeating-linear-gradient(90deg, #000 0 1px, #fff 1px 4px)",
  "radial-gradient(#000 1px, #fff 1px) 0 0/4px 4px",
  "repeating-conic-gradient(#6b74c9 0 25%, #8f97e0 0 50%) 0 0/4px 4px",
  "#ff3b30",
  "#ff9500",
  "#ffd60a",
  "#2ab24a",
  "#00a2c7",
  "#0052ff",
  "#4b2ec2",
  "#c03cff",
  "#ff2a8a",
  "#8a5a2b",
  "#888",
  "#ccc",
];

function Paint({ title, toolbar, children }: { title: string; toolbar: ReactNode; children: ReactNode }) {
  return (
    <div className="qpaint" aria-label={title}>
      <div className="qpaint__title">
        <i className="qpaint__box" aria-hidden="true" />
        <span>{title}</span>
        <i className="qpaint__box qpaint__box--zoom" aria-hidden="true" />
      </div>
      <div className="qpaint__menu" aria-hidden="true">
        {["File", "Edit", "Goodies", "Font", "FontSize", "Style"].map((m) => (
          <span key={m}>{m}</span>
        ))}
      </div>
      {toolbar}
      <div className="qpaint__main">
        <div className="qpaint__tools" aria-hidden="true">
          {TOOLS.map((t, i) => (
            <i key={t.name} title={t.name} className={i === 7 ? "is-on" : undefined}>
              <svg viewBox="0 0 16 16" width="16" height="16" shapeRendering="crispEdges">
                {t.d}
              </svg>
            </i>
          ))}
        </div>
        <div className="qpaint__canvas">{children}</div>
      </div>
      <div className="qpaint__foot">
        <span className="qpaint__widths" aria-hidden="true">
          {[1, 2, 3, 5].map((w) => (
            <i key={w} style={{ height: w }} />
          ))}
        </span>
        <span className="qpaint__current" aria-hidden="true" style={{ background: PATTERNS[2] }} />
        <span className="qpaint__patterns" aria-hidden="true">
          {PATTERNS.map((p) => (
            <i key={p} style={{ background: p }} />
          ))}
        </span>
        <span className="qpaint__status">
          Make yours at {host()}
          <br />
          Read from X through FxTwitter; nothing is stored.
        </span>
      </div>
    </div>
  );
}

/** A push button of the era: rounded, one black line; the default one wears a thick ring. */
function Push({ children, primary, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  const button = (
    <button type="button" className={["qbtn", className ?? ""].filter(Boolean).join(" ")} {...rest}>
      {children}
    </button>
  );
  return primary ? <span className="qbtn__ring">{button}</span> : button;
}

type Stage =
  | { readonly kind: "wizard" }
  | { readonly kind: "reading"; readonly who: string }
  | { readonly kind: "card"; readonly user: XUser };

/** The viewer: the paint program around the card, its push buttons above the canvas. */
export function CardViewer({ user, onBack }: { user: XUser; onBack?: (() => void) | undefined }) {
  const box = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [roll, setRoll] = useState(0);
  const [picture, setPicture] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const words = cardWords(user, roll);

  // the profile's own picture, as a data: URL so the canvas stays untainted for Download
  useEffect(() => {
    let live = true;
    setPicture(null);
    void pictureData(user.avatar).then((p) => live && setPicture(p));
    return () => {
      live = false;
    };
  }, [user.avatar]);

  const canvas = () => drawCard(box.current!.querySelector("svg")!);
  const download = () =>
    canvas().then(
      (c) => {
        const a = document.createElement("a");
        a.href = c.toDataURL("image/png");
        a.download = `${user.handle}_base_card.png`;
        a.click();
        setNote("Saved to your computer.");
      },
      (e: unknown) => setNote(messageOf(e)),
    );
  const copy = async () => {
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return setNote("This browser cannot copy pictures — use Download PNG instead.");
    try {
      const blob = await new Promise<Blob>((done, fail) => canvas().then((c) => c.toBlob((b) => (b ? done(b) : fail(new Error("The picture could not be made.")))), fail));
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setNote("Copied — paste it anywhere.");
    } catch (e) {
      setNote(`Could not copy: ${messageOf(e)} Use Download PNG instead.`);
    }
  };
  const choose = async (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith("image/")) return setNote("That file is not a picture.");
    setPicture(await dataUrl(f));
    setNote("Picture changed — it stays on this computer.");
  };

  const toolbar = (
    <div className="qpaint__bar" role="toolbar" aria-label={PAINT}>
      <Push primary onClick={() => void download()}>
        Download PNG
      </Push>
      <Push onClick={() => void copy()}>Copy image</Push>
      <a className="qbtn" href={shareUrl(user.handle, words)} target="_blank" rel="noreferrer">
        Post on X
      </a>
      <Push onClick={() => (setRoll((r) => r + 1), setNote(null))}>Reroll</Push>
      <a className="qbtn" href={`https://x.com/${user.handle}`} target="_blank" rel="noreferrer">
        @{user.handle} on X
      </a>
      <Push onClick={() => file.current!.click()}>Change picture…</Push>
      <input ref={file} type="file" accept="image/*" hidden aria-label="Picture file" onChange={(e) => void choose(e.target.files?.[0])} />
      {onBack ? <Push onClick={onBack}>Back to wizard</Push> : null}
    </div>
  );

  return (
    <div className="qcard">
      <Paint title={`${user.handle} — Paint`} toolbar={toolbar}>
        <div ref={box} className="qpaint__card">
          <CardSvg user={user} words={words} picture={picture} />
        </div>
      </Paint>
      {note ? (
        <p role="status" className="qcard__note">
          {note}
        </p>
      ) : null}
    </div>
  );
}

/** The program: the Card Wizard, then the viewer. */
export function CardPanel() {
  const [text, setText] = useState("");
  const [stage, setStage] = useState<Stage>({ kind: "wizard" });
  const [last, setLast] = useState<XUser | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const create = async (typed: string) => {
    setProblem(null);
    let handle: string;
    try {
      handle = parseHandle(typed);
    } catch (e) {
      return setProblem(messageOf(e));
    }
    setStage({ kind: "reading", who: handle });
    const found = await xProfile(handle);
    if (found.kind === "found") {
      setLast(found.user);
      setStage({ kind: "card", user: found.user });
    } else {
      setProblem(lookupWords(found));
      setStage({ kind: "wizard" });
    }
  };
  useInbox("c", (v) => (setText(v), void create(v)));

  if (stage.kind === "card") return <CardViewer user={stage.user} onBack={() => setStage({ kind: "wizard" })} />;
  if (stage.kind === "reading") return <p className="dim">Reading @{stage.who} from X…</p>;
  return (
    <form
      className="qdialog"
      aria-label="Card Wizard"
      onSubmit={(e) => {
        e.preventDefault();
        void create(text);
      }}
    >
      <div className="qdialog__head-block">
        <span className="mk__eyebrow">BASE IDENTITY CARD · {PAINT.toUpperCase()}</span>
        <p className="qdialog__head">Create my Base card</p>
        <p className="qdialog__sub">
          Type your X handle. {BRAND.name} reads your profile picture and bio, then paints a shareable 1600×900 Base card in {PAINT}.
        </p>
      </div>
      <div className="qdialog__body">
        <label className="handle qdialog__handle">
          <span className="qdialog__at" aria-hidden="true">@</span>
          <input className="field" aria-label="X handle" placeholder="yourhandle" autoComplete="off" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        {problem ? <p className="tx__warn">{problem}</p> : null}
        <div className="qdialog__buttons">
          <button
            type="button"
            className="gel gel--quiet"
            onClick={() => {
              setProblem(null);
              if (last) setStage({ kind: "card", user: last });
              else setText("");
            }}
          >
            Cancel
          </button>
          <button type="submit" className="gel" disabled={text.trim() === ""}>
            Create card
          </button>
        </div>
        <p className="dim">Read live from X via FxTwitter; nothing is stored on any server.</p>
      </div>
    </form>
  );
}
