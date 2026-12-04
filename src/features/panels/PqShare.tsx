import { useRef, useState } from "react";
import { BRAND } from "@/brand";
import { messageOf } from "@/lib/errors";
import { PQ_LEAVES } from "@/lib/pqVerify";
import { short } from "@/skills/format";
import { CARD_H, CARD_W, drawCard } from "@/features/panels/BaseCard";
import { checkedAt, qrCells, words } from "@/features/panels/VerdictShare";
import { DotsPattern, Footer, HalftoneSky, KIT, MONO, Qr, SANS, Selected, Win } from "@/features/panels/cardKit";
import { usePulse } from "@/ui/usePulse";
import { Gel } from "@/ui/Gel";

export type PqCard = {
  readonly token: string;
  readonly root: `0x${string}`;
  readonly label?: string;
  readonly verifiedLeaf?: number;
};

export const pqVerifyLink = (token: string, origin: string = window.location.origin): string =>
  `${origin}/verify?token=${token}`;

export function pqPost(c: PqCard): string {
  const who = c.label ?? short(c.token);
  const text =
    c.verifiedLeaf !== undefined
      ? `${who} passed post-quantum verification on Base (16-leaf XMSS / WOTS+ leaf #${c.verifiedLeaf}, pure keccak256, no admin key, LP locked forever). Verify in your browser, no wallet needed: ${pqVerifyLink(c.token)}`
      : `${who} has a 16-leaf XMSS post-quantum root (${short(c.root)}) committed on chain in contractURI on Base. Verify in your browser, no wallet needed: ${pqVerifyLink(c.token)}`;
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}`;
}

export function PqSvg({
  c,
  when,
  block = null,
  origin,
}: {
  c: PqCard;
  when: string;
  block?: number | null;
  origin?: string;
}) {
  const verified = c.verifiedLeaf !== undefined;
  const ink = KIT.green;
  const link = origin ? pqVerifyLink(c.token, origin) : pqVerifyLink(c.token);
  const qr = qrCells(link);
  const who = c.label ? words(c.label, 24) : short(c.token);
  const stamp = verified ? "PQ VERIFIED" : "PQ ROOT LIVE";
  const persona = verified ? "quantum verified" : "quantum ready";
  const hero = verified ? `leaf #${c.verifiedLeaf}` : `${PQ_LEAVES} leaves`;
  const heroSub = verified
    ? `signature matches on-chain root ${short(c.root)} on base`
    : `xmss root ${short(c.root)} committed in contractURI on base`;

  const facts = [
    { value: "0", label: "admin keys" },
    { value: verified ? "67" : String(PQ_LEAVES), label: verified ? "wots+ chains checked" : "one-time xmss leaves" },
    { value: "keccak", label: "hash-based (no ecdsa)" },
  ];

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${CARD_W} ${CARD_H}`}
      width={CARD_W}
      height={CARD_H}
      role="img"
      aria-label={`Post-quantum card for ${c.token}`}
    >
      <defs>
        <DotsPattern />
      </defs>
      <HalftoneSky w={CARD_W} h={CARD_H} />

      <Win x={90} y={70} w={1060} h={720} title={`post-quantum - ${who}`} dotted>
        <text x="150" y="158" fontFamily={MONO} fontWeight="700" fontSize="30" fill={KIT.ink}>
          {who} is
        </text>
        <Selected x={150} y={306} text={persona} size={96} />
        <text x="150" y="380" fontFamily={SANS} fontWeight="700" fontSize="32" fill={KIT.ink}>
          pure keccak256 xmss. no elliptic curves.
        </text>

        <text x="146" y="548" fontFamily={SANS} fontWeight="800" fontSize="140" fill={ink} letterSpacing="-1">
          {hero}
        </text>
        <text x="150" y="596" fontFamily={MONO} fontSize="24" fill={KIT.dim}>
          {words(heroSub, 60)}
        </text>

        {facts.map((f, i) => (
          <g key={f.label}>
            <rect x={150 + i * 316} y="622" width="296" height="128" fill={KIT.chrome} stroke={KIT.ink} strokeWidth="2" />
            <text x={172 + i * 316} y="688" fontFamily={SANS} fontWeight="800" fontSize="48" fill={KIT.ink}>
              {words(f.value, 9)}
            </text>
            <text x={172 + i * 316} y="728" fontFamily={MONO} fontSize="17" fill={KIT.dim}>
              {words(f.label, 24)}
            </text>
          </g>
        ))}
      </Win>

      <Win x={1190} y={70} w={330} h={330} title="Proof">
        <g transform="rotate(-5 1355 190)">
          <rect x="1214" y="138" width="282" height="96" fill="none" stroke={ink} strokeWidth="8" rx="10" />
          <text x="1355" y="202" textAnchor="middle" fontFamily={SANS} fontWeight="900" fontSize="30" fill={ink}>
            {stamp}
          </text>
        </g>
        <text x="1355" y="300" textAnchor="middle" fontFamily={MONO} fontWeight="700" fontSize="22" fill={KIT.blue}>
          xmss · wots+
        </text>
        <text x="1355" y="356" textAnchor="middle" fontFamily={MONO} fontWeight="700" fontSize="18" fill={KIT.ink}>
          no admin · locked lp
        </text>
      </Win>

      <Win x={1190} y={430} w={330} h={360} title="Scan to verify">
        <Qr x={1265} y={484} size={180} qr={qr} />
        <text x="1355" y="704" textAnchor="middle" fontFamily={SANS} fontWeight="700" fontSize="18" fill={KIT.ink}>
          verify in your browser
        </text>
        <text x="1355" y="730" textAnchor="middle" fontFamily={SANS} fontWeight="700" fontSize="18" fill={KIT.red}>
          no wallet, nothing to sign
        </text>
        <text x="1355" y="764" textAnchor="middle" fontFamily={MONO} fontSize="15" fill={KIT.dim}>
          {block !== null ? `base block ${block.toLocaleString("en-US")}` : when}
        </text>
      </Win>

      <Footer x={90} y={CARD_H - 34} text={`first post-quantum launchpad - ${BRAND.domain}`} />
    </svg>
  );
}

export function PqShare({ c }: { c: PqCard }) {
  const box = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState<string | null>(null);
  const [made] = useState(() => Date.now());
  const pulse = usePulse();
  const block = pulse.kind === "live" ? pulse.pulse.block : null;

  const download = () =>
    drawCard(box.current!.querySelector("svg")!).then(
      (canvas) => {
        const a = document.createElement("a");
        a.href = canvas.toDataURL("image/png");
        a.download = `${c.token.slice(0, 10)}_pq_${BRAND.name}.png`;
        a.click();
        setNote("Saved to your computer — attach it to your post.");
      },
      (e: unknown) => setNote(messageOf(e)),
    );

  return (
    <fieldset className="group">
      <legend>Share this post-quantum card</legend>
      <div ref={box} className="coin__card">
        <PqSvg c={c} when={checkedAt(made)} block={block} />
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <a className="gel gel--quiet" href={pqPost(c)} target="_blank" rel="noopener noreferrer">
          Post on X
        </a>
        <Gel quiet onClick={() => void download()}>
          Download picture
        </Gel>
      </div>
      {note ? <p role="status">{note}</p> : null}
    </fieldset>
  );
}
