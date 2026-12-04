import { BRAND } from "@/brand";
import type { OgPage } from "@/server/og";

export const OG_W = 1200;
export const OG_H = 630;
export const X_POST_W = 1600;
export const X_POST_H = 900;
export const MACHINE = "/brand/banners/q001-dot-matrix.svg";

const PAPER = "#f4f0e6";
const BLUE = "#2422cf";
const INK = "#24221e";
const SERIF = "Georgia, 'Times New Roman', serif";
const MONO = "'JetBrains Mono', Menlo, monospace";

export function splitAt(text: string): [string, string] {
  const mid = text.length / 2;
  let at = -1;
  for (let i = 0; i < text.length; i++) if (text[i] === " " && (at < 0 || Math.abs(i - mid) < Math.abs(at - mid))) at = i;
  return at < 0 ? [text, ""] : [text.slice(0, at), text.slice(at + 1)];
}

export function OgCard({ page, artwork = MACHINE }: { page: OgPage; artwork?: string }) {
  const home = page.id === "home";
  const about = page.id === "about";
  const headline = home ? "your own on-chain computer." : `${page.path.split(" / ").at(-1)!}.`;
  const heads = about ? ["an on-chain", "supercomputer", "for Base."] : headline.length > 18 ? splitAt(headline) : [headline];
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" width={OG_W} height={OG_H} role="img" aria-label={`share card: ${page.path}`}>
      <rect width={OG_W} height={OG_H} fill={PAPER} />
      <text x="58" y="86" fontFamily={SERIF} fontSize="52" letterSpacing="-2" fill={BLUE}>quadra</text>
      <text x="1142" y="82" textAnchor="end" fontFamily={MONO} fontSize="15" fill={INK}>{page.path}</text>
      <image href={artwork} x="652" y="65" width="487" height="499" preserveAspectRatio="xMidYMid meet" />
      {heads.map((head, i) => {
        const accent = i === heads.length - 1;
        return <text key={head} x={about ? 56 : 58} y={about ? 243 + i * 81 : 201 + i * 71} fontFamily={SERIF} fontSize={about ? 81 : head.length > 17 ? 63 : 73} letterSpacing="-3" fill={accent ? BLUE : INK} fontStyle={accent ? "italic" : undefined}>{head}</text>;
      })}
      {about ? <text x="62" y="477" fontFamily="Arial, sans-serif" fontSize="22" fill={INK}>Research. Trade. Launch.</text> : page.lines.map((line, i) => (
        <text key={line} x="62" y={248 + heads.length * 65 + i * 34} fontFamily="Arial, sans-serif" fontSize="22" fill={INK}>- {line}</text>
      ))}
      <text x="58" y="594" fontFamily={MONO} fontSize="16" fill={BLUE}>{about ? "quadracomputer.xyz" : "look first. sign when ready."}</text>
      <text x="1142" y="594" textAnchor="end" fontFamily={MONO} fontSize="16" fill={INK}>{about ? "fig. 1 / q-001" : "base / 8453"}</text>
    </svg>
  );
}

export function XHeader({ artwork }: { artwork: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="1500" height="500" viewBox="0 0 1500 500" role="img" aria-label={`${BRAND.name} profile banner`}>
      <rect width="1500" height="500" fill={PAPER} />
      <g fontFamily={SERIF} letterSpacing="-3">
        <text x="268" y="108" fontSize="52" fill={BLUE}>{BRAND.slug}</text>
        <text x="264" y="209" fontSize="76" fill={INK}>an on-chain</text>
        <text x="264" y="288" fontSize="76" fill={INK}>supercomputer</text>
        <text x="264" y="367" fontSize="76" fontStyle="italic" fill={BLUE}>for Base.</text>
      </g>
      <image href={artwork} x="864" y="14.8" width="448.04" height="459.08" />
      <text x="1296" y="470" textAnchor="end" fontFamily={MONO} fontSize="15" fill={INK}>{BRAND.domain}</text>
    </svg>
  );
}

export const X_POSTS = [
  {
    id: "launch",
    label: "/launch",
    first: "launch a coin.",
    second: "paired with a stock.",
    specs: ["1B supply / locked Uniswap v4", "50% to 1% or 3% / 80% creator"],
    note: ["Pair with 47 enabled Base stocks", "or ETH on LaunchFactoryV3."],
  },
  {
    id: "stocks",
    label: "/stocks",
    first: "435 Base stocks.",
    second: "in one Finder.",
    specs: ["live DEX price / 24h volume", "liquidity / Chainlink NAV"],
    note: ["Open any stock window, swap with", "exact approvals, or launch paired."],
  },
  {
    id: "basket",
    label: "/basket",
    first: "one basket.",
    second: "one transaction.",
    specs: ["up to 10 assets / 0% basket fee", "no wrapper / self-custody"],
    note: ["MAG7, AI compute, or MAG7 + Bitcoin", "straight into your own wallet."],
  },
  {
    id: "check",
    label: "/check",
    first: "check any token.",
    second: "ask Venice.",
    specs: ["buy / transfer / sell simulated", "code, tax, holders, launcher"],
    note: ["No red flags is never called safe.", "Unread sources marked not checked."],
  },
  {
    id: "quadra",
    label: `/${BRAND.slug}/pool`,
    first: "its own pool.",
    second: "its own fee flow.",
    specs: [`80% fee / ${BRAND.name}Furnace`, "50% protocol ETH / Backstop"],
    note: [`${BRAND.ticker} / ETH live on Base.`, "Fixed 1B supply, locked LP, no admin."],
  },
  {
    id: "desktop",
    label: "/desktop",
    first: "open the",
    second: "computer.",
    specs: ["multi-window desktop on Base", "MCP read-only / x402 / zero keys"],
    note: ["Every tool in its own window.", "Every tx simulated before you sign."],
  },
] as const;

export function XPost({ post, artwork = MACHINE }: { post: (typeof X_POSTS)[number]; artwork?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={X_POST_W} height={X_POST_H} viewBox={`0 0 ${X_POST_W} ${X_POST_H}`} role="img" aria-label={post.label}>
      <defs>
        <pattern id="post-dots" width="11" height="11" patternUnits="userSpaceOnUse">
          <circle cx="5.5" cy="5.5" r="2.4" fill={BLUE} />
        </pattern>
      </defs>
      <rect width={X_POST_W} height={X_POST_H} fill={PAPER} />
      <text x="72" y="96" fill={BLUE} fontFamily={SERIF} fontSize="54" letterSpacing="-2.5">{BRAND.slug}</text>
      <text x="1528" y="88" fill={INK} fontFamily={MONO} fontSize="22" textAnchor="end">{post.label}</text>

      <text x="72" y="286" fontFamily={SERIF} fontSize="80" letterSpacing="-3" fill={INK}>{post.first}</text>
      <text x="72" y="376" fontFamily={SERIF} fontSize="80" letterSpacing="-3" fontStyle="italic" fill={BLUE}>{post.second}</text>
      <rect x="72" y="418" width="120" height="4" fill={BLUE} />
      {post.specs.map((line, i) => (
        <text key={line} x="72" y={478 + i * 36} fill={BLUE} fontFamily={MONO} fontSize="21">{line}</text>
      ))}
      {post.note.map((line, i) => (
        <text key={line} x="72" y={596 + i * 38} fill={INK} fontFamily="Arial, sans-serif" fontSize="26">{line}</text>
      ))}

      <g transform="translate(740 168)" stroke={BLUE} strokeWidth="5" fill="url(#post-dots)" strokeLinejoin="round">
        {post.id === "launch" && <>
          <rect x="0" y="20" width="788" height="480" fill={PAPER} stroke={INK} strokeWidth="3" />
          <rect x="0" y="20" width="788" height="48" fill="#e4dfd4" stroke={INK} strokeWidth="3" />
          <rect x="20" y="34" width="20" height="20" fill={PAPER} stroke={INK} strokeWidth="2.5" />
          <text x="58" y="51" fontFamily={MONO} fontSize="19" fill={INK} stroke="none">LaunchFactoryV3 / Uniswap v4</text>
          <text x="766" y="51" textAnchor="end" fontFamily={MONO} fontSize="18" fill={BLUE} stroke="none">80% CREATOR</text>
          {["YOUR COIN", "NVDAc"].map((label, i) => (
            <g key={label} transform={`translate(${i ? 506 : 282} 148) rotate(${i ? -4 : 4})`}>
              <ellipse cy="14" rx="116" ry="56" />
              <ellipse rx="116" ry="56" fill={PAPER} />
              <ellipse rx="100" ry="44" fill="none" strokeWidth="2.5" />
              <text y="10" textAnchor="middle" fontFamily={MONO} fontSize={i ? 32 : 24} fontWeight="700" fill={BLUE} stroke="none">{label}</text>
            </g>
          ))}
          <text x="36" y="250" fontFamily={MONO} fontSize="16" fontWeight="700" fill={INK} stroke="none">47 BASE STOCK PAIRS</text>
          {([
            ["NVDAc", 36, 98, true],
            ["GOOGLc", 144, 108, false],
            ["AAPLc", 262, 98, false],
            ["PLTRc", 370, 98, false],
            ["TSLAc", 478, 98, false],
            ["ORCLc", 586, 98, false],
            ["+41", 694, 58, false],
          ] as const).map(([sym, x, w, active]) => (
            <g key={sym}>
              <rect x={x} y="262" width={w} height="40" fill={active ? BLUE : PAPER} stroke={BLUE} strokeWidth="2.5" />
              <text x={x + w / 2} y="289" textAnchor="middle" fontFamily={MONO} fontSize="19" fontWeight="700" fill={active ? PAPER : BLUE} stroke="none">{sym}</text>
            </g>
          ))}
          <text x="36" y="336" fontFamily={MONO} fontSize="16" fontWeight="700" fill={INK} stroke="none">ETH + BASE ECOSYSTEM</text>
          {([
            ["ETH", 36, 114],
            ["AERO", 162, 126],
            ["VVV", 300, 114],
            ["VIRTUAL", 426, 154],
            ["CLANKER", 592, 160],
          ] as const).map(([sym, x, w]) => (
            <g key={sym}>
              <rect x={x} y="348" width={w} height="38" fill="#ece8df" stroke={INK} strokeWidth="2" />
              <text x={x + w / 2} y="374" textAnchor="middle" fontFamily={MONO} fontSize="18" fontWeight="700" fill={INK} stroke="none">{sym}</text>
            </g>
          ))}
          <text x="36" y="426" fontFamily={MONO} fontSize="17" fill={INK} stroke="none">OPENING FEE 15S: 50% TO 1% OR 3%</text>
          <rect x="36" y="442" width="716" height="28" fill={PAPER} stroke={BLUE} strokeWidth="3" />
          <rect x="36" y="442" width="548" height="28" stroke="none" />
        </>}
        {post.id === "stocks" && <>
          <rect x="0" y="20" width="788" height="480" fill={PAPER} stroke={INK} strokeWidth="3" />
          <rect x="0" y="20" width="788" height="48" fill="#e4dfd4" stroke={INK} strokeWidth="3" />
          <rect x="20" y="34" width="20" height="20" fill={PAPER} stroke={INK} strokeWidth="2.5" />
          <text x="58" y="51" fontFamily={MONO} fontSize="19" fill={INK} stroke="none">Stocks / 435 Coinbase B20 on Base</text>
          <text x="766" y="51" textAnchor="end" fontFamily={MONO} fontSize="18" fill={BLUE} stroke="none">DEX + NAV</text>
          {([
            ["NVDAc", "NVIDIA", 230],
            ["GOOGLc", "Alphabet", 196],
            ["AAPLc", "Apple", 174],
            ["PLTRc", "Palantir", 150],
            ["TSLAc", "Tesla", 132],
          ] as const).map(([sym, name, bar], i) => {
            const y = 128 + i * 74;
            return (
              <g key={sym} stroke="none">
                <line x1="36" y1={y + 28} x2="752" y2={y + 28} stroke="#d4cfc3" strokeWidth="2" />
                <text x="44" y={y + 6} fontFamily={MONO} fontSize="28" fontWeight="700" fill={BLUE}>{sym}</text>
                <text x="202" y={y + 4} fontFamily="Arial, sans-serif" fontSize="23" fill={INK}>{name}</text>
                <rect x="382" y={y - 17} width={bar} height="24" fill="url(#post-dots)" stroke={BLUE} strokeWidth="2.5" />
                <text x="748" y={y + 4} textAnchor="end" fontFamily={MONO} fontSize="18" fill={INK}>PAIR LIVE</text>
              </g>
            );
          })}
        </>}
        {post.id === "basket" && <>
          <rect x="0" y="20" width="788" height="480" fill={PAPER} stroke={INK} strokeWidth="3" />
          <rect x="0" y="20" width="788" height="48" fill="#e4dfd4" stroke={INK} strokeWidth="3" />
          <rect x="20" y="34" width="20" height="20" fill={PAPER} stroke={INK} strokeWidth="2.5" />
          <text x="58" y="51" fontFamily={MONO} fontSize="19" fill={INK} stroke="none">BasketRouter / 1-tx batch</text>
          <text x="766" y="51" textAnchor="end" fontFamily={MONO} fontSize="18" fill={BLUE} stroke="none">0% FEE</text>
          <path d="M46 116h212l38 36h446v294H46z" fill={PAPER} />
          <path d="M46 116h212l38 36h446v62H46z" fill="#ece8df" />
          <rect x="46" y="394" width="696" height="52" stroke="none" />
          <path d="M46 116h212l38 36h446v294H46z" fill="none" />
          <text x="78" y="192" fontFamily={MONO} fontSize="22" fill={INK} stroke="none">AI COMPUTE / MAG7 / MAG7 + BTC</text>
          <rect x="78" y="242" width="252" height="52" fill={BLUE} stroke="none" />
          <rect x="342" y="242" width="124" height="52" fill={PAPER} stroke={BLUE} strokeWidth="3" />
          <rect x="478" y="242" width="114" height="52" fill={PAPER} stroke={BLUE} strokeWidth="3" />
          <rect x="604" y="242" width="108" height="52" fill={PAPER} stroke={BLUE} strokeWidth="3" />
          <text x="94" y="276" fontFamily={MONO} fontSize="21" fill={PAPER} stroke="none">NVDAc 40%</text>
          <text x="356" y="275" fontFamily={MONO} fontSize="18" fill={BLUE} stroke="none">MSFTc</text>
          <text x="488" y="275" fontFamily={MONO} fontSize="18" fill={BLUE} stroke="none">GOOGLc</text>
          <text x="618" y="275" fontFamily={MONO} fontSize="18" fill={BLUE} stroke="none">METAc</text>
          <text x="78" y="352" fontFamily={MONO} fontSize="20" fill={INK} stroke="none">EVERY ASSET LANDS IN YOUR OWN WALLET</text>
        </>}
        {post.id === "check" && <>
          <rect x="0" y="20" width="788" height="480" fill={PAPER} stroke={INK} strokeWidth="3" />
          <rect x="0" y="20" width="788" height="48" fill="#e4dfd4" stroke={INK} strokeWidth="3" />
          <rect x="20" y="34" width="20" height="20" fill={PAPER} stroke={INK} strokeWidth="2.5" />
          <text x="58" y="51" fontFamily={MONO} fontSize="19" fill={INK} stroke="none">Token Verdict / Base 8453</text>
          <text x="766" y="51" textAnchor="end" fontFamily={MONO} fontSize="18" fill={BLUE} stroke="none">SIMULATED</text>
          {([
            ["BUY + SELL", "LIVE TX", 42],
            ["CODE + TAX", "ON-CHAIN", 286],
            ["HOLDERS", "LAUNCHER", 530],
          ] as const).map(([title, sub, x]) => (
            <g key={title}>
              <rect x={x} y="114" width="216" height="204" fill={PAPER} stroke={BLUE} strokeWidth="3.5" />
              <rect x={x} y="242" width="216" height="76" stroke="none" />
              <text x={x + 20} y="164" fontFamily={MONO} fontSize="23" fontWeight="700" fill={INK} stroke="none">{title}</text>
              <text x={x + 20} y="204" fontFamily={MONO} fontSize="19" fill={BLUE} stroke="none">{sub}</text>
            </g>
          ))}
          <rect x="42" y="356" width="704" height="102" fill={BLUE} stroke="none" />
          <text x="76" y="420" fontFamily={SERIF} fontSize="46" fontStyle="italic" fill={PAPER} stroke="none">ask Venice.</text>
          <text x="712" y="416" textAnchor="end" fontFamily={MONO} fontSize="20" fill={PAPER} stroke="none">FROM THIS REPORT ONLY</text>
        </>}
        {post.id === "quadra" && <>
          <path d="M394 114v92M194 276v-70h400v70" fill="none" strokeWidth="5" />
          <rect x="198" y="32" width="392" height="84" fill={BLUE} stroke="none" />
          <text x="394" y="86" textAnchor="middle" fill={PAPER} stroke="none" fontFamily={MONO} fontSize="36">{BRAND.ticker} / ETH</text>
          <path d="M22 276h130l28 26h184v170H22z" fill={PAPER} />
          <rect x="22" y="412" width="342" height="60" stroke="none" />
          <path d="M22 276h130l28 26h184v170H22z" fill="none" />
          <text x="50" y="346" fontFamily={MONO} fontSize="26" fontWeight="700" fill={BLUE} stroke="none">Furnace</text>
          <text x="50" y="384" fontFamily={MONO} fontSize="19" fill={INK} stroke="none">HALF BURN + BUYBACK</text>
          <path d="M424 276h130l28 26h184v170H424z" fill={PAPER} />
          <rect x="424" y="412" width="342" height="60" stroke="none" />
          <path d="M424 276h130l28 26h184v170H424z" fill="none" />
          <text x="452" y="346" fontFamily={MONO} fontSize="26" fontWeight="700" fill={BLUE} stroke="none">Backstop</text>
          <text x="452" y="384" fontFamily={MONO} fontSize="19" fill={INK} stroke="none">BIDS + BURNS</text>
        </>}
        {post.id === "desktop" && (
          <image href={artwork} x="116" y="-22" width="556" height="570" preserveAspectRatio="xMidYMid meet" />
        )}
      </g>

      <text x="72" y="838" fill={BLUE} fontFamily={MONO} fontSize="20">{BRAND.domain}</text>
      <text x="1528" y="838" textAnchor="end" fill={INK} fontFamily={MONO} fontSize="20">base / 8453</text>
    </svg>
  );
}
