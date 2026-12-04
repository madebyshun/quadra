import { BRAND } from "@/brand";
import { short } from "@/skills/format";
import { CARD_H, CARD_W } from "@/features/panels/BaseCard";
import { words } from "@/features/panels/VerdictShare";
import type { ReactNode } from "react";
import { DotsPattern, Footer, KIT, MONO, PixelMark, SANS, Selected, Win } from "@/features/panels/cardKit";
import type { Wrapped } from "@/server/wrapped";
import { WRAPPED_PERSONAS, YEAR } from "@/server/wrapped";
import { KINDS, MIN_X_COST, PADS, powerOf, type Kind, type Pad } from "@/server/trades";
import { WRAP_HOME } from "@/server/wrapPath";

/**
 * Base Wrapped's slides (2026-12-03; the owner: "the card is ugly", then "make it more viral"). A story of
 * four slides and a summary, each one idea in huge type on a flat colour, because a wrapped is read on a
 * phone in a second and shared for the identity it gives: a persona to wear and a RANK against everyone
 * else (`topShare`, measured, rounded up so it never flatters). The summary is what a bare link previews.
 * Every word is a field of `Wrapped`; a count cut at the page cap says "+" (a floor, never the whole).
 */

export const SLIDES = 10;
/** the last slide: everything on one card, and the picture a bare `/w/<address>` link previews */
export const SUMMARY = SLIDES - 1;

const n = (v: number) => v.toLocaleString("en-US");

/** The giant figure: transactions signed, else transfers sent, else what came in. */
export function heroOf(w: Wrapped): { hero: string; sub: string } {
  const plus = w.capped ? "+" : "";
  if (w.signed !== null && w.signed > 0) return { hero: `${n(w.signed)}`, sub: `transactions signed on base in ${YEAR}` };
  if (w.sent > 0) return { hero: `${n(w.sent)}${plus}`, sub: `transfers sent on base in ${YEAR}` };
  if (w.received > 0) return { hero: `${n(w.received)}${plus}`, sub: `transfers received in ${YEAR}, none sent` };
  return { hero: "0", sub: `nothing moved on base in ${YEAR}` };
}

/** "top 3%" or null. */
// `== null`: a facts file cached before ranks existed has no `top` at all (MEASURED: "top undefined%")
export const rankOf = (w: Wrapped): string | null => (w.top == null ? null : `top ${w.top}%`);

/** A ticker as people write it: "$ZORA". */
export const ticker = (symbol: string | null): string => (symbol ? `$${symbol}` : "none");

const short1 = (v: number) => (v >= 1000 ? `${(Math.floor(v / 100) / 10).toLocaleString("en-US")}k` : v >= 10 ? Math.floor(v).toLocaleString("en-US") : (Math.floor(v * 100) / 100).toString());

/** What moved, in the units it moved in: "12.4 eth + $3.2k usdc". Never converted at a guessed price. */
export function volumeOf(w: Wrapped): string {
  const parts = [...((w.ethMoved ?? 0) >= 0.01 ? [`${short1(w.ethMoved)} eth`] : []), ...((w.usdcMoved ?? 0) > 0 ? [`$${short1(w.usdcMoved)} usdc`] : [])];
  return parts.length > 0 ? parts.join(" + ") : "none";
}

/** The hour it sends most, as a label people repeat. */
export function hourOf(h: number | null | undefined): { when: string; tag: string } {
  if (h === null || h === undefined) return { when: "none", tag: "never sent" };
  const when = `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "am" : "pm"} utc`;
  const tag = h < 6 ? "night owl" : h < 12 ? "early bird" : h < 18 ? "day trader" : "after hours";
  return { when, tag };
}

/** A line's size so it fits `width` px at Inter 800 (about 0.52 em a character). */
const lineSize = (text: string, width: number, max: number) => Math.min(max, Math.floor(width / (Math.max(text.length, 1) * 0.52)));

/** The key's line. */
export function keyLine(w: Wrapped): { stamp: string; line: string } {
  if (w.key === "on chain") return { stamp: "key on chain", line: w.keyAge ? `public for ${w.keyAge}` : "its public key is on chain" };
  if (w.key === "hidden") return { stamp: "key hidden", line: "never signed, key not on chain" };
  return { stamp: "key not read", line: "the key check did not finish" };
}

/** The link every share uses: Base Wrapped itself, naming no wallet (the owner 2026-12-04). */
export const wrapHome = (origin: string = window.location.origin): string => `${origin}${WRAP_HOME}`;

export function wrapPost(w: Wrapped, origin?: string): string {
  const who = w.name ?? short(w.address);
  const rank = rankOf(w);
  const { hero, sub } = heroOf(w);
  const lines = [
    `${who}'s ${YEAR} on base: power level ${n(powerOf(w.trades, w.streak ?? 0).score)}, ${powerOf(w.trades, w.streak ?? 0).label ?? w.persona}${rank ? `, ${rank} of active base wallets` : ""}`,
    `"${powerOf(w.trades, w.streak ?? 0).line}"`,
    "",
    `- ${hero} ${sub.replace(` on base in ${YEAR}`, "").replace(` in ${YEAR}`, "")}`,
    ...(w.busiestMonth ? [`- busiest in ${w.busiestMonth}`] : []),
    ...(w.trades && w.trades.swaps > 0 ? [`- ${n(w.trades.swaps)}${w.trades.through ? "+" : ""} trades${w.trades.pnl != null ? `, ${usd(w.trades.pnl)} realized` : ""}`] : []),
    ...(w.trades?.bestX ? [`- best x: ${xOf(w.trades.bestX.x)} on ${ticker(w.trades.bestX.symbol)}`] : []),
    ...(w.lures > 0 ? [`- ${n(w.lures)} fake tokens sent to it`] : []),
    "",
    // the shared link names no wallet: the post carries the picture (attached), the link brings people to wrap their own
    `what were you? ${wrapHome(origin)}`,
  ];
  return `https://x.com/intent/post?text=${encodeURIComponent(lines.join("\n"))}`;
}

/** Weighted em-width of a string in Inter 900: wide capitals (M, W) and uppercase A-Z are wider than digits. */
function glyphUnits(text: string): number {
  let u = 0;
  for (const ch of text) {
    if (ch === "M" || ch === "W") u += 0.98;
    else if (ch >= "A" && ch <= "Z") u += 0.8;
    else if (ch === "m" || ch === "w") u += 0.86;
    else if ("ilI1.,:;|!' ".includes(ch)) u += 0.36;
    else u += 0.64;
  }
  return Math.max(u, 1);
}

/** A display string as large as fits `width` px at Inter 900 (accounting for wide uppercase glyphs). */
export function fit(text: string, width: number, max: number): number {
  if (!text) return max;
  return Math.min(max, Math.floor(width / glyphUnits(text)));
}

/** Mac OS 8's menu bar, this app's own: the pixel mark, the menus, and the year at the right. */
function MenuBar({ w }: { w: number }) {
  return (
    <g>
      <rect width={w} height="56" fill={KIT.paper} />
      <rect y="54" width={w} height="2" fill={KIT.ink} />
      <PixelMark x={16} y={6} size={44} />
      <text x="74" y="37" fontFamily={MONO} fontWeight="700" fontSize="24" fill={KIT.ink}>
        quadra
      </text>
      <text x="190" y="37" fontFamily={MONO} fontSize="24" fill={KIT.ink}>
        file  edit  view  special
      </text>
      <text x={w - 20} y="37" textAnchor="end" fontFamily={MONO} fontWeight="700" fontSize="24" fill={KIT.blue}>
        base wrapped {YEAR}
      </text>
    </g>
  );
}

/**
 * The shapes a slide can be saved in. The card is DRAWN as a story (9:16, the owner 2026-12-03: "default 9:16,
 * the other shapes only in the download"); the other shapes place the same window on a desk of their size.
 */
export const FORMATS = {
  story: { w: 1080, h: 1920, label: "story 9:16" },
  portrait: { w: 1080, h: 1350, label: "post 4:5" },
  square: { w: 1080, h: 1080, label: "square 1:1" },
  wide: { w: 1440, h: 1080, label: "wide 4:3" },
} as const;
export type Format = keyof typeof FORMATS;
export const isFormat = (f: string | null): f is Format => f !== null && Object.hasOwn(FORMATS, f);
/** the story's size: the card as drawn */
export const V_W = FORMATS.story.w;
export const V_H = FORMATS.story.h;

/**
 * The look (2026-12-03, after git-wrapped.com and the owner's Base Mode): Base blue desk built from squares,
 * one Platinum window that fills the phone, and inside it a bento of flat tiles with hard black shadows and
 * huge numbers, each with a small chart drawn from the same facts. Gold is for money only (Base Mode's rule).
 */
const C = {
  desk: "#0052ff",
  cobalt: KIT.blue,
  sky: "#9ec5ff",
  yellow: "#ffe14d",
  pink: "#ff7ab8",
  gold: "#ffd54a",
  red: "#e8453c",
  green: "#1d6e1d",
  paper: "#fffdf5",
  ink: KIT.ink,
} as const;

/** the window's frame and the column inside it */
const WX = 40;
const WY = 96;
const WW = 1000;
const WH = 1700;
const X0 = 84;
const CW = 912;
const TOP = 336;

/** A tile: flat colour, a 3px black edge, a hard shadow, and its label in mono at the top left. */
function Tile({ x, y, w, h, fill, label, ink = C.ink, children }: { x: number; y: number; w: number; h: number; fill: string; label?: string; ink?: string; children?: ReactNode }) {
  return (
    <g>
      <rect x={x + 8} y={y + 8} width={w} height={h} fill={C.ink} />
      <rect x={x} y={y} width={w} height={h} fill={fill} stroke={C.ink} strokeWidth="3" />
      {label ? (
        <g>
          <rect x={x + 26} y={y + 27} width="12" height="12" fill={ink} />
          <text x={x + 48} y={y + 40} fontFamily={MONO} fontWeight="700" fontSize="22" fill={ink} letterSpacing="1">
            {label}
          </text>
        </g>
      ) : null}
      {children}
    </g>
  );
}

/** A display number or word. */
function Big({ x, y, text, size, fill = C.ink, anchor = "start" }: { x: number; y: number; text: string; size: number; fill?: string; anchor?: "start" | "end" | "middle" }) {
  // an empty value is a quiet "not yet" at half size, never the loudest thing on the tile
  if (text === "none" || text === "too few sells")
    return (
      <text x={x} y={y} textAnchor={anchor} fontFamily={SANS} fontWeight="900" fontSize={Math.min(size * 0.5, 56)} fill={fill} opacity={0.4} letterSpacing={-1}>
        {text === "none" ? "not yet" : text}
      </text>
    );
  return (
    <text x={x} y={y} textAnchor={anchor} fontFamily={SANS} fontWeight="900" fontSize={size} fill={fill} letterSpacing={-size * 0.04}>
      {text}
    </text>
  );
}

/** "42%", and "<1%" for a share that rounds to nothing but is not nothing */
export const pct = (part: number, total: number): string => (part > 0 && (part / total) * 100 < 0.5 ? "<1%" : `${Math.round((part / Math.max(total, 1)) * 100)}%`);

/** "1 sell", "7 sells" */
export const plural = (k: number, word: string): string => `${n(k)} ${word}${k === 1 ? "" : "s"}`;

/** A line of mono. */
function Mono({ x, y, text, size = 24, fill = C.ink, anchor = "start", bold = false }: { x: number; y: number; text: string; size?: number; fill?: string; anchor?: "start" | "end" | "middle"; bold?: boolean }) {
  return (
    <text x={x} y={y} textAnchor={anchor} fontFamily={MONO} fontWeight={bold ? "700" : "400"} fontSize={size} fill={fill}>
      {text}
    </text>
  );
}

/** Bars, one per value, the largest marked. */
/** The index of the last day of the year that was read, or null when all of it was. */
export function readTo(through: string | null | undefined): number | null {
  if (!through) return null;
  const k = Math.round((Date.parse(`${through}T00:00:00Z`) - Date.UTC(YEAR, 0, 1)) / 86_400_000);
  return Number.isFinite(k) ? k : null;
}

/**
 * Months as columns of squares, the deck's own atom: a busier month is a TALLER column, with MORE squares, in a
 * DARKER blue. Every slot is drawn, faintly, so the chart is always a full grid; months past what was read are
 * left out rather than drawn as zero.
 */
function Bars({ x, y, w, h, values, labels, labelFill = C.ink, unread = null, shades = DOTS, peak = C.ink }: { x: number; y: number; w: number; h: number; values: readonly number[]; fill?: string; mark?: string; labels?: readonly string[]; labelFill?: string; unread?: number | null; shades?: readonly string[]; peak?: string }) {
  const max = Math.max(1, ...values);
  // the busiest month stands apart, in the tile's contrast colour, its top middle square in pink
  const top = values.some((v) => v > 0) ? values.indexOf(Math.max(...values)) : -1;
  // one column a month, stacked bricks: a bar chart made of the deck's squares, unlike the day grid below it
  const across = 1;
  const gap = 5;
  const step = w / values.length;
  const width = step - 14;
  const rows = 8;
  const size = (h - gap * (rows - 1)) / rows;
  const slots = rows;
  return (
    <g shapeRendering="crispEdges">
      {values.map((v, j) => {
        const off = unread !== null && j > unread;
        const lit = off || v === 0 ? 0 : Math.max(1, Math.round((v / max) * slots));
        const tone = j === top ? peak : (shades[Math.min(shades.length - 1, Math.ceil((v / max) * shades.length) - 1)] ?? shades[0]!);
        return Array.from({ length: slots }, (_, k) => {
          const row = Math.floor(k / across);
          const col = k % across;
          const on = k < lit;
          return (
            <rect key={`${j}-${k}`} x={x + j * step + 7 + col * 0} y={y + h - (row + 1) * (size + gap) + gap} width={width} height={size} fill={on ? (j === top && k === lit - 1 ? C.pink : tone) : labelFill} opacity={on ? 1 : off ? 0.04 : 0.1} />
          );
        });
      })}
      {labels?.map((l, j) => (
        <text key={l} x={x + j * step + step / 2} y={y + h + 30} textAnchor="middle" fontFamily={MONO} fontSize="19" fill={labelFill} opacity={unread !== null && j > unread ? 0.35 : 1}>
          {l}
        </text>
      ))}
    </g>
  );
}

/** four blues, light to dark: how busy a month or a day was, against the wallet's own busiest */
const DOTS = ["#bfd0ff", "#7fa0ff", "#3f6dff", "#0a3dff"] as const;
/** the same four steps on a blue or black tile, where blue would vanish */
const WARM = ["#fff3b0", "#ffe680", "#ffd84d", "#ffc800"] as const;

const MONTHS_LONG = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"] as const;

/** Days of the year read so far: the whole year once it is over. */
function dayOfYear(w: Wrapped): number {
  const end = Math.min(Date.now(), Date.UTC(YEAR + 1, 0, 1));
  void w;
  return Math.max(1, Math.round((end - Date.UTC(YEAR, 0, 1)) / 86_400_000));
}

/** "2026-01-21" as "21 jan" */
export const dayOf = (iso: string): string => `${Number(iso.slice(8, 10))} ${MONTH_SHORT[Number(iso.slice(5, 7)) - 1] ?? ""}`;

/** Trades per month, from the year's days. */
export function monthsOf(days: readonly number[]): number[] {
  const out = new Array<number>(12).fill(0);
  const start = Date.UTC(YEAR, 0, 1);
  days.forEach((v, k) => {
    out[new Date(start + k * 86_400_000).getUTCMonth()]! += v;
  });
  return out;
}

/** Days it traded, its longest run of trading days, and its busiest single day. */
export function rhythmOf(days: readonly number[]): { active: number; run: number; peak: { day: string; count: number } | null } {
  let run = 0;
  let cur = 0;
  let peak: { day: string; count: number } | null = null;
  days.forEach((v, k) => {
    cur = v > 0 ? cur + 1 : 0;
    run = Math.max(run, cur);
    if (v > 0 && (peak === null || v > peak.count)) {
      const d = new Date(Date.UTC(YEAR, 0, 1) + k * 86_400_000);
      peak = { day: `${d.getUTCDate()} ${MONTH_SHORT[d.getUTCMonth()]}`, count: v };
    }
  });
  return { active: days.filter((v) => v > 0).length, run, peak };
}

/** The rank as a pill: "top 2%". */
function Pill({ x, y, text, fill = C.yellow }: { x: number; y: number; text: string; fill?: string }) {
  const w = text.length * 16 + 36;
  return (
    <g>
      <rect x={x + 4} y={y + 4} width={w} height="46" fill={C.ink} />
      <rect x={x} y={y} width={w} height="46" fill={fill} stroke={C.ink} strokeWidth="3" />
      <Mono x={x + 18} y={y + 32} text={text} size={26} bold />
    </g>
  );
}

/**
 * The wallet's default picture (the owner 2026-12-03: "no face, a square head and a body", then "simpler"):
 * one silhouette for everyone, its colour pair from the address's first hex digit.
 */
export function avatarOf(address: string): { bg: string; fg: string } {
  const nib = parseInt(address.toLowerCase().replace(/^0x/, "")[0] ?? "0", 16) || 0;
  const PAIRS = [["#0052ff", "#fffdf5"], ["#ffe14d", "#141414"], ["#ff7ab8", "#141414"], ["#9ec5ff", "#0a3dff"], ["#141414", "#ffe14d"], ["#1d6e1d", "#fffdf5"], ["#e8453c", "#fffdf5"], ["#fffdf5", "#0052ff"]] as const;
  const [bg, fg] = PAIRS[nib % PAIRS.length]!;
  return { bg, fg };
}

/** A plain default picture: a square head and a body, in the wallet's own colour pair. */
function Avatar({ x, y, size, address }: { x: number; y: number; size: number; address: string }) {
  const a = avatarOf(address);
  const u = size / 12;
  return (
    <g shapeRendering="crispEdges" aria-label="default picture">
      <rect x={x} y={y} width={size} height={size} fill={a.bg} />
      <rect x={x + 4 * u} y={y + 2 * u} width={4 * u} height={4 * u} fill={a.fg} />
      <rect x={x + 2 * u} y={y + 7 * u} width={8 * u} height={5 * u} fill={a.fg} />
    </g>
  );
}

/** The story: the desk of squares, the menu bar, one window with the header, the slide, the footer, the progress. */
function Story({ w, i, children }: { w: Wrapped; i: number; children: ReactNode }) {
  const who = w.name ? words(w.name, 26) : short(w.address);
  const rank = rankOf(w);
  return (
    <g>
      <rect width={V_W} height={V_H} fill={C.desk} />
      <rect width={V_W} height={V_H} fill="url(#wrap-squares)" />
      <MenuBar w={V_W} />
      <Win x={WX} y={WY} w={WW} h={WH} title={`${words(who, 24)} - ${YEAR}.wrap`} dotted>
        <rect x={X0} y={170} width="124" height="124" fill={C.paper} stroke={C.ink} strokeWidth="3" />
        <Avatar x={X0 + 2} y={172} size={120} address={w.address} />
        <Big x={X0 + 152} y={232} text={`my ${YEAR} on base`} size={68} />
        <Mono x={X0 + 154} y={282} text={who} size={30} bold fill={C.cobalt} />
        {rank ? <Pill x={X0 + 166 + who.length * 18.2} y={250} text={rank} /> : null}
        {children}
        <rect x={X0} y={1712} width={CW} height="3" fill={C.ink} />
        <rect x={X0} y={1736} width="18" height="18" fill={C.desk} />
        <Mono x={X0 + 32} y={1754} text={`${BRAND.domain}${WRAP_HOME}`} size={24} bold />
        <Mono x={X0 + CW} y={1754} text={`${i + 1} / ${SLIDES}`} size={24} bold anchor="end" />
      </Win>
      {Array.from({ length: SLIDES }, (_, k) => (
        <rect key={k} x={WX + k * ((WW + 8) / SLIDES)} y={1840} width={(WW + 8) / SLIDES - 12} height="28" fill={k <= i ? C.paper : C.desk} stroke={C.paper} strokeWidth="3" />
      ))}
    </g>
  );
}

/** One slide, as a story, else placed on a desk of the chosen shape. */
export function WrappedSlide({ w, i, format = "story" }: { w: Wrapped; i: number; format?: Format }) {
  const { w: W, h: H, label } = FORMATS[format];
  // the window and its progress bar, scaled into a desk of another shape; a wide desk keeps a title column
  const k = Math.min((H - 90) / (1880 - WY), (W - 80) / (WW + 16));
  const side = format === "story" ? 0 : W - (WW + 16) * k > 420 ? W - (WW + 16) * k - 60 : 0;
  const x = side > 0 ? side + 30 : (W - (WW + 8) * k) / 2;
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`Base Wrapped ${YEAR}, slide ${i + 1} of ${SLIDES}, ${label}`}>
      <defs>
        <DotsPattern />
        <pattern id="wrap-squares" width="36" height="36" patternUnits="userSpaceOnUse">
          <rect x="15" y="15" width="6" height="6" fill="#ffffff" opacity="0.16" />
        </pattern>
      </defs>
      {format === "story" ? (
        <Story w={w} i={i}>{body(w, i)}</Story>
      ) : (
        <g>
          <rect width={W} height={H} fill={C.desk} />
          <rect width={W} height={H} fill="url(#wrap-squares)" />
          <MenuBar w={W} />
          {side > 0 ? (
            <g>
              <Big x={60} y={250} text="base" size={110} fill={C.paper} />
              <Big x={60} y={360} text="wrapped" size={110} fill={C.paper} />
              <Big x={60} y={500} text={String(YEAR)} size={150} fill={C.yellow} />
              <Mono x={64} y={H - 70} text={`wrap yours - ${BRAND.domain}`} size={26} bold fill={C.paper} />
            </g>
          ) : null}
          <g transform={`translate(${x - WX * k} ${74 - WY * k}) scale(${k})`}>
            <StoryWindow w={w} i={i} />
          </g>
        </g>
      )}
    </svg>
  );
}

/** The story without its desk and menu bar: what another shape places. */
function StoryWindow({ w, i }: { w: Wrapped; i: number }) {
  return (
    <g>
      <clipPath id="wrap-win">
        <rect x={WX - 4} y={WY - 4} width={WW + 20} height={1880 - WY} />
      </clipPath>
      <g clipPath="url(#wrap-win)">
        <Story w={w} i={i}>{body(w, i)}</Story>
      </g>
    </g>
  );
}

/** Trades per weekday, monday first, from the year's days. */
export function weekdaysOf(days: readonly number[]): number[] {
  const out = new Array<number>(7).fill(0);
  const start = Date.UTC(YEAR, 0, 1);
  days.forEach((v, k) => {
    out[(new Date(start + k * 86_400_000).getUTCDay() + 6) % 7]! += v;
  });
  return out;
}

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;

/**
 * The slide's two beats (git-wrapped's rhythm, in this app's chrome): a mono KICKER that sets it up, then the
 * reveal. In the window the reveal (`wrap-reveal`) arrives a beat later; a picture shows both at once.
 */
function Kicker({ y, label, line, ink = C.ink }: { y: number; label: string; line: string; ink?: string }) {
  return (
    <g>
      <rect x={X0} y={y - 20} width="14" height="14" fill={ink} />
      <Mono x={X0 + 26} y={y - 6} text={label} size={24} bold fill={ink} />
      <Big x={X0} y={y + 70} text={line} size={lineSize(line, CW, 64)} fill={ink} />
    </g>
  );
}

/** A slide's flat colour: the window's whole body, edge to edge, under the header. */
function Field({ fill }: { fill: string }) {
  return <rect x={WX + 6} y={TOP - 20} width={WW - 12} height={1712 - TOP} fill={fill} />;
}

/** The slide inside the window: ten, one idea each. */
function body(w: Wrapped, i: number): ReactNode {
  const t = w.trades;
  const { hero, sub } = heroOf(w);
  const months = t ? monthsOf(t.days) : null;
  const half = (CW - 32) / 2;
  const R = "wrap-reveal";
  if (i === 0) {
    const rank = rankOf(w);
    return (
      <g>
        <Field fill={C.yellow} />
        <Mono x={X0} y={TOP + 60} text={`base wrapped . ${w.name ?? short(w.address)}`} size={28} bold />
        <Big x={X0 - 10} y={TOP + 520} text={String(YEAR).slice(0, 2)} size={470} />
        <Big x={X0 - 10} y={TOP + 920} text={String(YEAR).slice(2)} size={470} fill={C.cobalt} />
        {Array.from({ length: 12 }, (_, k) => (
          <rect key={k} x={X0 + 560 + (k % 6) * 58} y={TOP + 940 + Math.floor(k / 6) * 58} width="46" height="46" fill={[C.paper, C.sky, C.cobalt, C.ink][(parseInt(w.address.slice(2 + k, 3 + k), 16) || 0) % 4]} stroke={C.ink} strokeWidth="2" />
        ))}
        <Big x={X0} y={TOP + 1140} text="your year on base" size={72} />
        <Big x={X0} y={TOP + 1225} text="is ready." size={72} />
        {rank ? <Pill x={X0} y={TOP + 1290} text={`${rank} of active wallets`} /> : null}
      </g>
    );
  }
  if (i === 1) {
    const perDay = w.signed ? Math.round((w.signed / Math.max(1, dayOfYear(w))) * 10) / 10 : null;
    return (
      <g>
        <Field fill={C.cobalt} />
        <Kicker y={TOP + 80} label="your year in one number" line="you've been busy..." ink={C.paper} />
        <g className={R}>
          <Big x={X0 - 6} y={TOP + 560} text={hero} size={fit(hero, CW, 360)} fill={C.paper} />
          <Big x={X0} y={TOP + 660} text={words(sub.split(" on base")[0]!, 40)} size={56} fill={C.paper} />
          <Mono x={X0} y={TOP + 740} text={perDay && perDay >= 1 ? `that's ${perDay} a day. every day.` : "read straight from base, no wallet connected"} size={30} bold fill={C.yellow} />
          {months ? (
            <g>
              <Mono x={X0} y={TOP + 900} text="trades by month" size={24} bold fill={C.sky} />
              <Bars x={X0} y={TOP + 930} w={CW} h={300} values={months} shades={WARM} labelFill={C.paper} peak={C.paper} labels={MONTH_SHORT} unread={t?.through ? new Date(`${t.through}T00:00:00Z`).getUTCMonth() : null} />
            </g>
          ) : null}
        </g>
      </g>
    );
  }
  if (i === 2) {
    const m = months ?? new Array<number>(12).fill(0);
    const peak = m.some((v) => v > 0) ? m.indexOf(Math.max(...m)) : -1;
    const name = peak >= 0 ? MONTHS_LONG[peak]! : w.busiestMonth ?? "none";
    const count = peak >= 0 ? `${plural(m[peak]!, "trade")} in one month` : w.busiestMonth ? `${n(w.busiestCount)} moves in one month` : "nothing moved";
    return (
      <g>
        <Field fill={C.paper} />
        <Kicker y={TOP + 80} label="most active month" line="every wallet has a moment. yours was" />
        <g className={R}>
          <Big x={X0 - 6} y={TOP + 440} text={name} size={fit(name, CW, 230)} fill={C.cobalt} />
          <Mono x={X0} y={TOP + 520} text={count} size={32} bold />
          <Bars x={X0} y={TOP + 640} w={CW} h={560} values={m} labels={MONTH_SHORT} unread={t?.through ? new Date(`${t.through}T00:00:00Z`).getUTCMonth() : null} />
        </g>
      </g>
    );
  }
  if (i === 3) {
    const wd = t ? weekdaysOf(t.days) : new Array<number>(7).fill(0);
    const top = wd.some((v) => v > 0) ? wd.indexOf(Math.max(...wd)) : -1;
    return (
      <g>
        <Field fill={C.sky} />
        <Kicker y={TOP + 80} label="peak day" line={top >= 0 ? "one day stood out above the rest." : "no trading days yet."} />
        <g className={R}>
          {WEEKDAYS.map((d, j) => (
            <text key={d} x={X0 - 4} y={TOP + 330 + j * 150} fontFamily={SANS} fontWeight="900" fontSize="150" letterSpacing="-6" fill={j === top ? C.ink : "none"} stroke={C.ink} strokeWidth={j === top ? 0 : 3} opacity={j === top || top < 0 ? 1 : 0.55}>
              {d}
            </text>
          ))}
          {top >= 0 ? <Mono x={X0} y={TOP + 1300} text={`${plural(wd[top]!, "trade")} on ${WEEKDAYS[top]}s. the busiest day of its week`} size={28} bold /> : null}
        </g>
      </g>
    );
  }
  if (i === 4) {
    const k = WRAPPED_PERSONAS.indexOf(w.persona as (typeof WRAPPED_PERSONAS)[number]);
    const cw = (CW - 3 * 24) / 4;
    return (
      <g>
        <Field fill={C.yellow} />
        <Kicker y={TOP + 80} label={`in ${YEAR} this wallet was`} line="we read every move. you are" />
        <g className={R}>
          <Selected x={X0} y={TOP + 400} text={w.persona} size={fit(w.persona, 1500, 130)} />
          <Big x={X0} y={TOP + 560} text={w.why} size={lineSize(w.why, CW, 50)} />
          {WRAPPED_PERSONAS.map((p, j) => {
            const x = X0 + (j % 4) * (cw + 24);
            const y = TOP + 700 + Math.floor(j / 4) * 230;
            const me = j === k;
            return (
              <Tile key={p} x={x} y={y} w={cw} h={200} fill={me ? C.cobalt : C.paper}>
                <Mono x={x + 20} y={y + 44} text={`0${j + 1}`} size={22} bold fill={me ? C.paper : KIT.dim} />
                <Big x={x + 20} y={y + 130} text={p.replace("the ", "")} size={fit(p.replace("the ", ""), cw - 40, 44)} fill={me ? C.paper : KIT.dim} />
                {me ? <Mono x={x + 20} y={y + 176} text="you" size={22} bold fill={C.yellow} /> : null}
              </Tile>
            );
          })}
          <Mono x={X0} y={TOP + 1250} text={`type ${k + 1} of ${WRAPPED_PERSONAS.length}. read from base, no wallet connected.`} size={24} bold />
        </g>
      </g>
    );
  }
  if (i === 5) {
    const trades = t ? `${n(t.swaps)}${t.through ? "+" : ""}` : "not read";
    const r = t ? rhythmOf(t.days) : null;
    const total = t ? Math.max(1, t.buys + t.sells) : 1;
    const third = (CW - 64) / 3;
    return (
      <g>
        <Field fill={C.ink} />
        <Kicker y={TOP + 80} label={`trades in ${YEAR}`} line="buy, sell, repeat." ink={C.paper} />
        <g className={R}>
          <Big x={X0 - 6} y={TOP + 440} text={trades} size={fit(trades, CW, 280)} fill={C.paper} />
          {t ? (
            <g>
              <rect x={X0} y={TOP + 490} width={(CW * t.buys) / total} height="40" fill={C.sky} stroke={C.paper} strokeWidth="2" />
              <rect x={X0 + (CW * t.buys) / total} y={TOP + 490} width={(CW * t.sells) / total} height="40" fill={C.pink} stroke={C.paper} strokeWidth="2" />
              <Mono x={X0} y={TOP + 580} text={plural(t.buys, "buy")} size={30} bold fill={C.sky} />
              <Mono x={X0 + CW} y={TOP + 580} text={plural(t.sells, "sell")} size={30} bold fill={C.pink} anchor="end" />
            </g>
          ) : null}
          <Tile x={X0} y={TOP + 650} w={CW} h={290} fill={C.paper} label={`every day of ${YEAR}`}>
            <Heat x={X0 + 26} y={TOP + 700} w={CW - 52} days={t?.days ?? []} unread={readTo(t?.through)} />
          </Tile>
          {[
            ["days traded", r ? n(r.active) : "none", C.yellow],
            ["longest run", r ? `${n(r.run)}d` : "none", C.sky],
            ["busiest day", r?.peak ? r.peak.day : "none", C.pink],
          ].map(([label, value, fill]) => [label!, value!, fill!] as const).map(([label, value, fill], j) => (
            <Tile key={label} x={X0 + j * (third + 32)} y={TOP + 990} w={third} h={220} fill={fill} label={label}>
              <Big x={X0 + j * (third + 32) + 22} y={TOP + 990 + 160} text={value} size={fit(value, third - 44, 84)} />
            </Tile>
          ))}
        </g>
      </g>
    );
  }
  if (i === 6) {
    const kinds = t ? t.kinds : {};
    const of = (k: Kind) => (kinds as Partial<Record<Kind, number>>)[k] ?? 0;
    const total = KINDS.reduce((a, k) => a + of(k), 0);
    const top = (t?.top ?? []).filter((c) => c.trades > 0);
    const lead = top[0];
    const pads = t ? padsLine(t.pads) : null;
    const tag = (c: NonNullable<typeof lead>) => [KIND_TAG[c.kind], c.pad === "elsewhere" ? null : `on ${c.pad}`].filter(Boolean).join(" . ");
    const rows = top.slice(1);
    return (
      <g>
        <Field fill={C.paper} />
        <Kicker y={TOP + 80} label="your top coins" line={lead ? "these coins spoke to you." : "no coins traded yet."} />
        <g className={R}>
          {lead ? (() => {
            const leadSym = words(ticker(lead.symbol), 16);
            return (
              <Tile x={X0} y={TOP + 220} w={CW} h={300} fill={C.ink} ink={C.paper}>
                <Big x={X0 + 30} y={TOP + 440} text="1" size={200} fill={C.yellow} />
                <Big x={X0 + 190} y={TOP + 400} text={leadSym} size={fit(leadSym, CW - 230, 120)} fill={C.paper} />
                <Mono x={X0 + 194} y={TOP + 470} text={`${plural(lead.trades, "trade")}${tag(lead) ? ` . ${tag(lead)}` : ""}`} size={26} bold fill={C.yellow} />
              </Tile>
            );
          })() : null}
          {rows.map((c, j) => {
            const rowSym = words(ticker(c.symbol), 14);
            return (
              <g key={`${c.symbol}-${j}`}>
                <Big x={X0 + 10} y={TOP + 680 + j * 120} text={String(j + 2)} size={84} />
                <rect x={X0 + 100} y={TOP + 616 + j * 120} width="50" height="50" fill={KIND_COLOR[c.kind]} stroke={C.ink} strokeWidth="3" />
                <Big x={X0 + 172} y={TOP + 664 + j * 120} text={rowSym} size={fit(rowSym, CW - 390, 60)} />
                <Mono x={X0 + CW} y={TOP + 656 + j * 120} text={plural(c.trades, "trade")} size={28} bold anchor="end" />
                <rect x={X0} y={TOP + 696 + j * 120} width={CW} height="3" fill={C.ink} />
              </g>
            );
          })}
          {total > 0 ? (
            <g>
              <Mono x={X0} y={TOP + 1170} text={`all ${n(total)} coins, by kind`} size={24} bold fill={KIT.dim} />
              <Kinds x={X0} y={TOP + 1190} w={CW} kinds={kinds} />
            </g>
          ) : null}
          {pads ? <Mono x={X0} y={TOP + 1355} text={pads} size={Math.min(24, Math.floor(CW / (pads.length * 0.6)))} bold fill={C.cobalt} /> : null}
        </g>
      </g>
    );
  }
  if (i === 7) {
    const pnl = t?.pnl == null ? "no sales" : usd(t.pnl);
    const bx = t?.bestX ? xOf(t.bestX.x) : "none";
    const hold = t?.holdHours == null ? "none" : holdOf(t.holdHours);
    const up = t?.pnl == null || t.pnl >= 0;
    return (
      <g>
        <Field fill={up ? C.gold : C.pink} />
        <Kicker y={TOP + 80} label="realized pnl" line={t?.pnl == null ? "nothing sold, nothing counted." : up ? "the scoreboard says" : "every year has its lessons."} />
        <g className={R}>
          <Big x={X0 - 6} y={TOP + 460} text={pnl} size={fit(pnl, CW, 300)} fill={up ? C.ink : C.red} />
          <Mono x={X0} y={TOP + 540} text={t?.sells ? `from ${plural(t.sells, "sell")}. sold minus cost, eth at that day's price` : "sold minus cost, counted when sold"} size={24} bold />
          <Tile x={X0} y={TOP + 620} w={half} h={300} fill={C.cobalt} label="best x" ink={C.paper}>
            <Big x={X0 + 26} y={TOP + 620 + 180} text={bx} size={fit(bx, half - 52, 130)} fill={C.paper} />
            <Mono x={X0 + 28} y={TOP + 620 + 250} text={t?.bestX ? words(ticker(t.bestX.symbol), 16) : `no $${MIN_X_COST}+ position closed`} size={24} bold fill={C.yellow} />
          </Tile>
          <Tile x={X0 + half + 32} y={TOP + 620} w={half} h={300} fill={C.paper} label="win rate">
            <Big x={X0 + half + 58} y={TOP + 620 + 180} text={t?.winRate != null ? `${t.winRate}%` : "too few sells"} size={fit(t?.winRate != null ? `${t.winRate}%` : "too few sells", half - 52, 130)} />
            <Mono x={X0 + half + 60} y={TOP + 620 + 250} text={`median hold ${hold === "none" ? "not yet" : hold}`} size={24} bold />
          </Tile>
          <Tile x={X0} y={TOP + 960} w={CW} h={250} fill={C.paper}>
            {[
              ["best coin", t?.bestToken ? `${ticker(t.bestToken.symbol)} ${usd(t.bestToken.usd)}` : "none", C.green],
              ["worst coin", t?.worstToken ? `${ticker(t.worstToken.symbol)} ${usd(t.worstToken.usd)}` : "none", C.red],
            ].map(([label, value, color], r) => (
              <g key={label}>
                {r > 0 ? <rect x={X0 + 26} y={TOP + 960 + 125} width={CW - 52} height="3" fill={C.ink} /> : null}
                <Mono x={X0 + 30} y={TOP + 960 + r * 125 + 75} text={label!} size={26} bold fill={KIT.dim} />
                <Big x={X0 + CW - 30} y={TOP + 960 + r * 125 + 85} text={words(value!, 22)} size={fit(value!, 560, 60)} fill={value === "none" ? KIT.dim : color!} anchor="end" />
              </g>
            ))}
          </Tile>
        </g>
      </g>
    );
  }
  if (i === 8) {
    const key = keyLine(w);
    const fakes = `${n(w.lures)}${w.capped ? "+" : ""}`;
    const bad = w.lures > 0;
    return (
      <g>
        <Field fill={bad ? C.red : C.green} />
        <Kicker y={TOP + 80} label="sent to this wallet" line={bad ? "someone hoped you'd copy them." : "no one tried to trick it."} ink={C.paper} />
        <g className={R}>
          <Big x={X0 - 6} y={TOP + 560} text={fakes} size={fit(fakes, CW, 380)} fill={C.paper} />
          <Big x={X0} y={TOP + 670} text={w.lures === 1 ? "fake token" : "fake tokens"} size={80} fill={C.paper} />
          <Tile x={X0} y={TOP + 760} w={CW} h={250} fill={C.paper} label="how it works">
            <Big x={X0 + 30} y={TOP + 760 + 120} text="a look-alike address sends a fake" size={44} />
            <Big x={X0 + 30} y={TOP + 760 + 185} text="token, so it sits in your history" size={44} fill={C.red} />
          </Tile>
          <Tile x={X0} y={TOP + 1050} w={CW} h={170} fill={C.ink} label={key.stamp} ink={w.key === "hidden" ? "#7be07b" : C.yellow}>
            <Big x={X0 + 30} y={TOP + 1050 + 100} text="never copy an address" size={48} fill={C.paper} />
            <Mono x={X0 + CW - 30} y={TOP + 1050 + 40} text={words(key.line, 40)} size={22} fill={C.sky} anchor="end" />
          </Tile>
        </g>
      </g>
    );
  }
  const power = powerOf(t, w.streak ?? 0);
  const cell = (CW - 64) / 3;
  const score = power.score >= 9000 ? "9000+" : n(power.score);
  return (
    <g>
      <Tile x={X0} y={TOP} w={CW} h={470} fill={C.yellow} label="power level">
        <Big x={X0 + 24} y={TOP + 230} text={score} size={fit(score, 560, 190)} />
        <g transform={`rotate(-6 ${X0 + CW - 170} ${TOP + 150})`}>
          <rect x={X0 + CW - 330 + 6} y={TOP + 96 + 6} width="300" height="96" fill={C.ink} />
          <rect x={X0 + CW - 330} y={TOP + 96} width="300" height="96" fill={C.cobalt} stroke={C.ink} strokeWidth="3" />
          <text x={X0 + CW - 180} y={TOP + 158} textAnchor="middle" fontFamily={SANS} fontWeight="900" fontSize={fit(power.tier, 270, 48)} fill={C.paper}>
            {power.tier}
          </text>
        </g>
        <Selected x={X0 + 30} y={TOP + 345} text={power.label ?? w.persona} size={fit(power.label ?? w.persona, 1500, 72)} />
        <Mono x={X0 + 30} y={TOP + 425} text={words(power.line, 58)} size={Math.max(20, fit(power.line, CW - 60, 26))} bold />
      </Tile>
      <Tile x={X0} y={TOP + 510} w={560} h={300} fill={C.ink} label="trades" ink={C.paper}>
        <Big x={X0 + 26} y={TOP + 510 + 160} text={t ? `${n(t.swaps)}${t.through ? "+" : ""}` : hero} size={fit(t ? n(t.swaps) : hero, 500, 130)} fill={C.paper} />
        {months ? <Bars x={X0 + 26} y={TOP + 510 + 190} w={508} h={80} values={months} shades={WARM} labelFill={C.paper} peak={C.paper} unread={t?.through ? new Date(`${t.through}T00:00:00Z`).getUTCMonth() : null} /> : null}
      </Tile>
      <Tile x={X0 + 592} y={TOP + 510} w={CW - 592} h={300} fill={C.gold} label="pnl">
        <Big x={X0 + 616} y={TOP + 510 + 170} text={t?.pnl == null ? "none" : usd(t.pnl)} size={fit(t?.pnl == null ? "none" : usd(t.pnl), CW - 640, 110)} fill={t?.pnl != null && t.pnl < 0 ? C.red : C.ink} />
        <Mono x={X0 + 618} y={TOP + 510 + 240} text="realized" size={24} bold />
      </Tile>
      {[
        ["best x", t?.bestX ? xOf(t.bestX.x) : "none", C.cobalt, C.paper],
        ["win rate", t?.winRate == null ? "none" : `${t.winRate}%`, C.pink, C.ink],
        ["median hold", t?.holdHours == null ? "none" : holdOf(t.holdHours), C.sky, C.ink],
      ].map(([label, value, fill, ink]) => [label!, value!, fill!, ink!] as const).map(([label, value, fill, ink], j) => (
        <Tile key={label} x={X0 + j * (cell + 32)} y={TOP + 850} w={cell} h={200} fill={fill} label={label} ink={ink}>
          <Big x={X0 + j * (cell + 32) + 22} y={TOP + 850 + 145} text={value} size={fit(value, cell - 44, 84)} fill={ink} />
        </Tile>
      ))}
      <Tile x={X0} y={TOP + 1090} w={CW} h={270} fill={C.paper} label={t?.month ? `busiest month . ${t.month}` : "what it traded"}>
        {t ? <Kinds x={X0 + 26} y={TOP + 1090 + 70} w={CW - 52} kinds={t.kinds} /> : <Big x={X0 + 30} y={TOP + 1090 + 170} text={sub} size={lineSize(sub, CW - 60, 44)} />}
      </Tile>
    </g>
  );
}

/** "+$1.2k" or "-$340": dollars with their sign, truncated. */
export function usd(v: number): string {
  const a = Math.abs(v);
  const s = a >= 1_000_000 ? `${Math.floor(a / 100_000) / 10}m` : a >= 1000 ? `${Math.floor(a / 100) / 10}k` : a >= 10 ? `${Math.floor(a)}` : `${Math.floor(a * 100) / 100}`;
  if (a < 0.01) return `${v < 0 ? "-" : "+"}<$0.01`;
  return `${v < 0 ? "-" : "+"}$${s}`;
}

/** "12.4x". */
export const xOf = (x: number): string => `${x >= 100 ? Math.floor(x) : Math.floor(x * 10) / 10}x`;

/** "14 min", "6 hours", "3 days". */
export function holdOf(h: number): string {
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  if (h < 48) return `${Math.round(h)} ${Math.round(h) === 1 ? "hour" : "hours"}`;
  return `${Math.round(h / 24)} days`;
}

/** The year as GitHub draws contributions: a column a week, sunday on top, a square a day. */
function Heat({ x, y, w, days, unread = null }: { x: number; y: number; w: number; days: readonly number[]; unread?: number | null }) {
  // shades by the wallet's own busy days (thirds of the days it traded), so one huge day does not wash out the rest
  const busy = days.filter((v) => v > 0).sort((p, q) => p - q);
  const cut = (q: number) => busy[Math.floor(busy.length * q)] ?? 1;
  const [lo, hi] = [cut(1 / 3), cut(2 / 3)];
  const shades = ["#e9e4d6", DOTS[0], DOTS[2], DOTS[3]];
  const shade = (v: number) => shades[v === 0 ? 0 : v >= hi ? 3 : v >= lo ? 2 : 1]!;
  const start = Date.UTC(YEAR, 0, 1);
  const offset = new Date(start).getUTCDay();
  const length = Math.round((Date.UTC(YEAR + 1, 0, 1) - start) / 86_400_000);
  const gx = x + 52;
  const cell = (w - 52) / 53;
  const top = y + 30;
  const foot = top + 7 * cell + 36;
  return (
    <g>
      {MONTH_SHORT.map((m, j) => (
        <text key={m} x={gx + Math.floor((Math.round((Date.UTC(YEAR, j, 1) - start) / 86_400_000) + offset) / 7) * cell} y={y + 16} fontFamily={MONO} fontWeight="700" fontSize="18" fill={KIT.dim}>
          {m}
        </text>
      ))}
      {(["mon", "wed", "fri"] as const).map((label, j) => (
        <text key={label} x={x} y={top + (1 + 2 * j) * cell + 12} fontFamily={MONO} fontSize="18" fill={KIT.dim}>
          {label}
        </text>
      ))}
      {Array.from({ length }, (_, k) => {
        const at = k + offset;
        return <rect key={k} x={gx + Math.floor(at / 7) * cell} y={top + (at % 7) * cell} width={cell - 3} height={cell - 3} fill={shade(days[k] ?? 0)} opacity={unread !== null && k > unread ? 0.35 : 1} />;
      })}
      <text x={x + w - 160} y={foot} fontFamily={MONO} fontSize="20" fill={KIT.dim} textAnchor="end">
        less
      </text>
      {shades.map((c, j) => (
        <rect key={c} x={x + w - 150 + j * 24} y={foot - 17} width="18" height="18" fill={c} stroke={KIT.ink} strokeWidth="1" />
      ))}
      <text x={x + w - 50} y={foot} fontFamily={MONO} fontSize="20" fill={KIT.dim}>
        more
      </text>
    </g>
  );
}

const MONTH_SHORT = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"] as const;

const KIND_COLOR: Readonly<Record<Kind, string>> = { ai: "#0A3DFF", meme: "#ff7ab8", creator: "#141414", stock: "#1d6e1d", other: "#c9c3b3" };
/** a coin's kind as a tag beside its name; an unlisted coin carries none */
const KIND_TAG: Readonly<Record<Kind, string | null>> = { ai: "ai", meme: "meme", creator: "creator coin", stock: "stock", other: null };

/** "launched on zora 75% . clanker 2% . elsewhere 23%": where its coins came from, beside what they were. */
export function padsLine(pads: Readonly<Partial<Record<Pad, number>>> | undefined): string | null {
  const total = PADS.reduce((a, p) => a + (pads?.[p] ?? 0), 0);
  if (!pads || total === 0) return null;
  return `launched on ${PADS.filter((p) => (pads[p] ?? 0) > 0).map((p) => `${p} ${pct(pads[p]!, total)}`).join(" . ")}`;
}

/** What it traded, as one bar (GitHub's language bar) and a legend of squares, three to a row. */
function Kinds({ x, y, w, kinds }: { x: number; y: number; w: number; kinds: Readonly<Partial<Record<Kind, number>>> }) {
  const of = (k: Kind) => kinds[k] ?? 0;
  const total = KINDS.reduce((a, k) => a + of(k), 0);
  if (total === 0) return <text x={x} y={y + 60} fontFamily={SANS} fontWeight="900" fontSize="48" fill={KIT.dim}>no trades</text>;
  let at = x;
  const h = 44;
  const top = y;
  return (
    <g>
      {KINDS.map((k) => {
        const wd = (of(k) / total) * w;
        const r = <rect key={k} x={at} y={top} width={wd} height={h} fill={KIND_COLOR[k]} stroke={KIT.ink} strokeWidth={wd > 0 ? 3 : 0} />;
        at += wd;
        return r;
      })}
      {KINDS.filter((k) => of(k) > 0).map((k, j) => (
        <g key={`t${k}`}>
          <rect x={x + (j % 3) * (w / 3)} y={top + h + 22 + Math.floor(j / 3) * 40} width="22" height="22" fill={KIND_COLOR[k]} stroke={KIT.ink} strokeWidth="2" />
          <text x={x + (j % 3) * (w / 3) + 32} y={top + h + 41 + Math.floor(j / 3) * 40} fontFamily={MONO} fontWeight="700" fontSize={21} fill={KIT.ink}>
            {k === "other" ? "unlisted" : k} {pct(of(k), total)}
          </text>
        </g>
      ))}
    </g>
  );
}

/**
 * The link preview (2026-12-04, the owner: "redo the og card"): landscape, because X and Telegram crop a portrait
 * picture in a link card, drawn as the slides are drawn: one window on the desk of squares, a bento of flat
 * tiles. The power level leads (it is what gets reposted), the year's trades by month beside it, then pnl, best x
 * and the fake tokens. Every figure is a field of `Wrapped`; an unread one says "not yet".
 */
export function WrappedOg({ w }: { w: Wrapped }) {
  const who = w.name ? words(w.name, 28) : short(w.address);
  const { hero, sub } = heroOf(w);
  const rank = rankOf(w);
  const t = w.trades;
  const months = t ? monthsOf(t.days) : null;
  const power = powerOf(t, w.streak ?? 0);
  const score = power.score >= 9000 ? "9000+" : n(power.score);
  const trades = t ? `${n(t.swaps)}${t.through ? "+" : ""}` : hero;
  const fakes = `${n(w.lures)}${w.capped && w.lures > 0 ? "+" : ""}`;
  const RX = 812;
  const RW = 708;
  const third = (RW - 64) / 3;
  const unread = t?.through ? new Date(`${t.through}T00:00:00Z`).getUTCMonth() : null;
  const small: (readonly [string, string, string, string])[] = [
    ["pnl", t?.pnl == null ? "none" : usd(t.pnl), C.gold, t?.pnl != null && t.pnl < 0 ? C.red : C.ink],
    ["best x", t?.bestX ? xOf(t.bestX.x) : "none", C.cobalt, C.paper],
    ["fake tokens", fakes, w.lures > 0 ? C.red : C.green, C.paper],
  ];
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${CARD_W} ${CARD_H}`} width={CARD_W} height={CARD_H} role="img" aria-label={`Base Wrapped ${YEAR} for ${w.address}`}>
      <defs>
        <DotsPattern />
        <pattern id="wrap-squares" width="36" height="36" patternUnits="userSpaceOnUse">
          <rect x="15" y="15" width="6" height="6" fill="#ffffff" opacity="0.16" />
        </pattern>
      </defs>
      <rect width={CARD_W} height={CARD_H} fill={C.desk} />
      <rect width={CARD_W} height={CARD_H} fill="url(#wrap-squares)" />
      <MenuBar w={CARD_W} />
      <Win x={40} y={76} w={1520} h={728} title={`${words(who, 24)} - ${YEAR}.wrap`} dotted>
        <rect x={80} y={132} width="96" height="96" fill={C.paper} stroke={C.ink} strokeWidth="3" />
        <Avatar x={82} y={134} size={92} address={w.address} />
        <Big x={200} y={184} text={`my ${YEAR} on base`} size={56} />
        <Mono x={202} y={222} text={who} size={28} bold fill={C.cobalt} />
        {rank ? <Pill x={1520 - (rank.length * 16 + 36)} y={150} text={rank} /> : null}
        <Tile x={80} y={250} w={700} h={520} fill={C.yellow} label="power level">
          <Big x={104} y={440} text={score} size={fit(score, 380, 160)} />
          <g transform="rotate(-6 640 330) translate(10 -24)">
            <rect x={506} y={296} width="250" height="80" fill={C.ink} />
            <rect x={500} y={290} width="250" height="80" fill={C.cobalt} stroke={C.ink} strokeWidth="3" />
            <text x={625} y={343} textAnchor="middle" fontFamily={SANS} fontWeight="900" fontSize={fit(power.tier, 220, 40)} fill={C.paper}>
              {power.tier}
            </text>
          </g>
          <Selected x={110} y={570} text={power.label ?? w.persona} size={fit(power.label ?? w.persona, 1100, 64)} />
          <Mono x={110} y={690} text={words(power.line, 70)} size={Math.max(16, Math.min(24, Math.floor(640 / (Math.min(power.line.length, 70) * 0.6))))} bold />
          <Mono x={110} y={736} text={power.label ? w.persona : w.why} size={22} fill={KIT.dim} bold />
        </Tile>
        <Tile x={RX} y={250} w={RW} h={250} fill={C.ink} label={t ? `trades in ${YEAR}` : words(sub, 40)} ink={C.paper}>
          <Big x={RX + 24} y={250 + 128} text={trades} size={fit(trades, 300, 100)} fill={C.paper} />
          {t ? <Mono x={RX + RW - 24} y={250 + 120} text={`${plural(t.buys, "buy")} . ${plural(t.sells, "sell")}`} size={24} bold fill={C.sky} anchor="end" /> : null}
          {months ? <Bars x={RX + 20} y={250 + 146} w={RW - 40} h={88} values={months} shades={WARM} labelFill={C.paper} peak={C.paper} unread={unread} /> : null}
        </Tile>
        {small.map(([label, value, fill, ink], j) => (
          <Tile key={label} x={RX + j * (third + 32)} y={532} w={third} h={238} fill={fill} label={label} ink={ink === C.red ? C.ink : ink}>
            <Big x={RX + j * (third + 32) + 22} y={532 + 160} text={value} size={fit(value, third - 44, 80)} fill={ink} />
          </Tile>
        ))}
      </Win>
      <Footer x={40} y={CARD_H - 26} text={`wrap yours - ${BRAND.domain}${WRAP_HOME}`} />
    </svg>
  );
}

/**
 * Base Wrapped's own share picture when no wallet is named (`?do=wrapped`, and the fallback of `/w/`): the
 * preview's layout with a "?" where a wallet's figures go, never a sample number dressed as somebody's year.
 */
export function WrappedTeaser({ width = CARD_W, height = CARD_H }: { width?: number; height?: number }) {
  const RX = 812;
  const RW = 708;
  const third = (RW - 64) / 3;
  const months = [2, 3, 5, 4, 6, 8, 7, 5, 6, 8, 9, 7];
  // another shape widens the desk around the same window, never crops it
  const vw = Math.max(CARD_W, (CARD_H * width) / height);
  const x0 = (CARD_W - vw) / 2;
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`${x0} 0 ${vw} ${CARD_H}`} width={width} height={height} role="img" aria-label={`Base Wrapped ${YEAR}`}>
      <defs>
        <DotsPattern />
        <pattern id="wrap-squares" width="36" height="36" patternUnits="userSpaceOnUse">
          <rect x="15" y="15" width="6" height="6" fill="#ffffff" opacity="0.16" />
        </pattern>
      </defs>
      <rect x={x0} width={vw} height={CARD_H} fill={C.desk} />
      <rect x={x0} width={vw} height={CARD_H} fill="url(#wrap-squares)" />
      <g transform={`translate(${x0} 0)`}>
        <MenuBar w={vw} />
      </g>
      <Win x={40} y={76} w={1520} h={728} title={`your wallet - ${YEAR}.wrap`} dotted>
        <rect x={80} y={132} width="96" height="96" fill={C.paper} stroke={C.ink} strokeWidth="3" />
        <Avatar x={82} y={134} size={92} address="0x0" />
        <Big x={200} y={184} text={`your ${YEAR} on base`} size={56} />
        <Mono x={202} y={222} text="any address or basename" size={28} bold fill={C.cobalt} />
        <Pill x={1520 - (13 * 16 + 36)} y={150} text="top ?% . free" />
        <Tile x={80} y={250} w={700} h={520} fill={C.yellow} label="power level">
          <Big x={104} y={440} text="????" size={160} />
          <g transform="rotate(-6 640 330) translate(10 -24)">
            <rect x={506} y={296} width="250" height="80" fill={C.ink} />
            <rect x={500} y={290} width="250" height="80" fill={C.cobalt} stroke={C.ink} strokeWidth="3" />
            <text x={625} y={343} textAnchor="middle" fontFamily={SANS} fontWeight="900" fontSize={40} fill={C.paper}>
              npc or boss
            </text>
          </g>
          <Selected x={110} y={570} text="what were you?" size={64} />
          <Mono x={110} y={690} text="ten slides, read straight from base" size={24} bold />
          <Mono x={110} y={736} text="no wallet connect, nothing to sign" size={22} fill={KIT.dim} bold />
        </Tile>
        <Tile x={RX} y={250} w={RW} h={250} fill={C.ink} label={`trades in ${YEAR}`} ink={C.paper}>
          <Big x={RX + 24} y={250 + 128} text="?" size={100} fill={C.paper} />
          <Mono x={RX + RW - 24} y={250 + 120} text="busiest month . peak day" size={24} bold fill={C.sky} anchor="end" />
          <Bars x={RX + 20} y={250 + 146} w={RW - 40} h={88} values={months} shades={WARM} labelFill={C.paper} peak={C.paper} />
        </Tile>
        {([["pnl", C.gold, C.ink], ["best x", C.cobalt, C.paper], ["fake tokens", C.red, C.paper]] as const).map(([label, fill, ink], j) => (
          <Tile key={label} x={RX + j * (third + 32)} y={532} w={third} h={238} fill={fill} label={label} ink={ink}>
            <Big x={RX + j * (third + 32) + 22} y={532 + 160} text="?" size={80} fill={ink} />
          </Tile>
        ))}
      </Win>
      <Footer x={40} y={CARD_H - 26} text={`wrap yours - ${BRAND.domain}${WRAP_HOME}`} />
    </svg>
  );
}

/** A slide in any of the shapes. */
export function WrappedFramed({ w, i, format }: { w: Wrapped; i: number; format: Format }) {
  return <WrappedSlide w={w} i={i} format={format} />;
}
