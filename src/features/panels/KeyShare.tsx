import { useRef, useState } from "react";
import { BRAND } from "@/brand";
import { messageOf } from "@/lib/errors";
import { short } from "@/skills/format";
import type { Report, Row, Tone } from "@/skills/types";
import { CARD_H, CARD_W, drawCard } from "@/features/panels/BaseCard";
import { checkedAt, qrCells, words } from "@/features/panels/VerdictShare";
import { DotsPattern, Footer, HalftoneSky, KIT, MONO, Qr, SANS, Selected, Win } from "@/features/panels/cardKit";
import { usePulse } from "@/ui/usePulse";
import { KNOWN } from "@/skills/keycheck";
import { Gel } from "@/ui/Gel";

/**
 * A Key Check as one picture to post (2026-12-03, the week of the joint post-quantum statement).
 *
 * v2, the same day, after reading what makes a result card travel (Spotify Wrapped above all): a card is
 * shared for the identity it gives the person, not for the product, and it is read at phone size in a feed
 * in about a second. So it leads with ONE giant figure only this wallet has (how long its key has been
 * public), names a type of wallet the person can wear ("the delegator", "the ghost"), backs both with three
 * plain facts, and keeps the way back small: a QR on a phone cannot be scanned by the same phone.
 *
 * Every word still comes from the report's rows, so the card can never claim more than the check read, and
 * it never says "safe" (rule 12): the best it says is "hidden". What the wallet holds stays OFF the picture
 * unless the person ticks it, because a card is posted where anyone can read it.
 */

export type KeyFact = { readonly value: string; readonly label: string };

export type KeyCard = {
  readonly address: string;
  readonly name: string | null;
  readonly tone: Tone;
  readonly headline: string;
  /** the type of wallet, lowercase: "the delegator" */
  readonly persona: string;
  /** why it is that type, in one short line */
  readonly why: string;
  /** the giant figure: "6 months", "2 passkeys", "hidden" */
  readonly hero: string;
  readonly heroSub: string;
  readonly facts: readonly KeyFact[];
  readonly held: string | null;
};

/** Every type a card can name, in the order it is decided: "type 3 of 9" on the card. */
export const PERSONAS = ["the passkey", "the council", "the delegator", "the og", "the regular", "the newcomer", "the signer", "the ghost", "the unknown"] as const;

const INK: Record<Tone, string> = { bad: KIT.red, warn: KIT.amber, ok: KIT.green };
const ON_CHAIN = "public key on chain: ";

const isKey = (r: Row) => r.label === "Public key" || r.label.startsWith("Owner ");
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "sent 184 tx on Base, 4 tx on Ethereum" as facts: the count, and where. */
export function chainFacts(value: string): KeyFact[] {
  return [...value.matchAll(/(\d[\d,]*) tx on ([A-Za-z ]+?)(?:,|$)/g)].map((m) => ({ value: m[1]!, label: `tx signed on ${m[2]!.toLowerCase()}` }));
}

/** The card for a finished Key Check, or `null` for any other report. */
export function keyCard(report: Report): KeyCard | null {
  const address = /^Key Check — (0x[0-9a-fA-F]{40})$/.exec(report.title)?.[1];
  const head = report.rows[0];
  if (!address || head?.label !== "Key exposure") return null;
  const keys = report.rows.filter(isKey);
  const own = keys.find((r) => r.value.startsWith(ON_CHAIN));
  const passkeys = keys.filter((r) => r.value.includes("passkey")).length;
  const ownersOnChain = keys.filter((r) => r.label.startsWith("Owner ") && r.value.includes(ON_CHAIN)).length;
  const owners = keys.filter((r) => r.label.startsWith("Owner ")).length;
  const exposed = own !== undefined || passkeys > 0 || ownersOnChain > 0;
  // hidden: every key row was read and is clean. A token balance it could not read says nothing about keys.
  const hidden = !exposed && keys.length > 0 && keys.every((r) => r.tone === "ok" || !r.tone);
  const headline = exposed ? "KEY ON CHAIN" : hidden ? "KEY HIDDEN" : "NOT FULLY CHECKED";
  const sinceRow = report.rows.find((r) => r.label === "Public since")?.value ?? "";
  // "3 Jun 2026 on Base (6 months): …"
  const since = /^(.+?) on ([A-Za-z ]+?) \((.+?)\)/.exec(sinceRow);
  const authorized = sinceRow.includes("EIP-7702 authorization");
  const what = report.rows.find((r) => r.label === "What it is")?.value ?? "";
  const name = report.rows.find((r) => r.label === "Name")?.value.split(" ")[0] ?? KNOWN[address] ?? null;
  const age = since?.[3] ?? "";

  let persona: string;
  let why: string;
  if (passkeys > 0) [persona, why] = ["the passkey", "face id, on chain. p-256 is a curve too."];
  else if (what.startsWith("a Safe")) [persona, why] = ["the council", "a multisig: only as hidden as its owners."];
  else if (authorized) [persona, why] = ["the delegator", "one 7702 signature was all it took."];
  else if (/year/.test(age)) [persona, why] = ["the og", "its key has been out there for years."];
  else if (/([6-9]|1\d|2[0-3]) months/.test(age)) [persona, why] = ["the regular", "signs often. no secrets left."];
  else if (since) [persona, why] = ["the newcomer", "went public recently. welcome."];
  else if (exposed) [persona, why] = ["the signer", "every transaction shows the key."];
  else if (hidden) [persona, why] = ["the ghost", "never signed. never seen."];
  else [persona, why] = ["the unknown", "not everything could be read."];

  let hero: string;
  let heroSub: string;
  if (since) [hero, heroSub] = [age, `public key on ${since[2]!.toLowerCase()} since ${since[1]!.toLowerCase()}`];
  else if (passkeys > 0) [hero, heroSub] = [plural(passkeys, "passkey"), "public keys stored in the wallet itself"];
  else if (own) [hero, heroSub] = ["public", own.value.slice(ON_CHAIN.length).toLowerCase()];
  else if (ownersOnChain > 0) [hero, heroSub] = [plural(ownersOnChain, "owner key"), "public, from the owners' transactions"];
  else if (hidden) [hero, heroSub] = ["hidden", "no signature seen on the chains read"];
  else [hero, heroSub] = ["unread", "not fully checked: see the report"];

  const facts: KeyFact[] = owners > 0
    ? [
        { value: String(owners), label: owners === 1 ? "owner" : "owners" },
        ...(passkeys > 0 ? [{ value: String(passkeys), label: "passkeys on chain" }] : []),
        { value: String(ownersOnChain), label: "owner keys on chain" },
      ]
    : [
        ...(own ? chainFacts(own.value).slice(0, 2) : []),
        ...(authorized ? [{ value: "7702", label: "authorization came first" }] : []),
        ...(hidden ? [{ value: "0", label: "tx signed" }] : []),
      ];

  return {
    address,
    name,
    tone: exposed ? "warn" : hidden ? "ok" : "warn",
    headline,
    persona,
    why,
    hero,
    heroSub,
    facts: facts.slice(0, 3),
    held: report.rows.find((r) => r.label === "Held on Base")?.value ?? null,
  };
}

/** The same check, for whoever opens the post or scans the code. */
export const keyLink = (address: string, origin: string = window.location.origin): string => `${origin}/k/${address}`;

export function keyPost(c: KeyCard): string {
  const who = c.name ?? short(c.address);
  const text =
    c.headline === "KEY ON CHAIN"
      ? `${who} is "${c.persona}": ${c.hero}, ${c.heroSub}. nothing is confirmed broken, but public keys are first in line if elliptic curves ever fall. what type is yours? check any wallet, no connect: ${keyLink(c.address)}`
      : `${who} is "${c.persona}": ${c.heroSub}. not a guarantee. what type is yours? check any wallet, no connect: ${keyLink(c.address)}`;
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}`;
}

/** The hero figure's size: as large as fits the main window (about 900px), never past 200. */
export function heroSize(text: string): number {
  return Math.min(170, Math.floor(900 / (text.length * 0.6)));
}

/**
 * Laid out like the Token Verdict card (2026-12-03, the owner: "build it in quadra's style"): one dotted
 * window for the finding, and a column of small windows on the right for the stamp, the block and the way back.
 */
export function KeySvg({ c, when, block = null, showHeld = false, origin }: { c: KeyCard; when: string; block?: number | null; showHeld?: boolean; origin?: string }) {
  const ink = INK[c.tone];
  const qr = qrCells(origin ? keyLink(c.address, origin) : keyLink(c.address));
  const facts = showHeld && c.held ? [...c.facts.slice(0, 2), { value: c.held.split(":")[0]!.replace("at least ", "").replace(/\.\d+$/, ""), label: "held on base" }] : c.facts;
  const who = c.name ? words(c.name, 24) : short(c.address);
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${CARD_W} ${CARD_H}`} width={CARD_W} height={CARD_H} role="img" aria-label={`Key Check card for ${c.address}`}>
      <defs>
        <DotsPattern />
      </defs>
      <HalftoneSky w={CARD_W} h={CARD_H} />

      <Win x={90} y={70} w={1060} h={720} title={`key check - ${who}`} dotted>
        {/* the type of wallet: the thing people share */}
        <text x="150" y="158" fontFamily={MONO} fontWeight="700" fontSize="30" fill={KIT.ink}>
          {who} is
        </text>
        <Selected x={150} y={306} text={c.persona} size={104} />
        <text x="150" y="380" fontFamily={SANS} fontWeight="700" fontSize="32" fill={KIT.ink}>
          {c.why}
        </text>

        {/* the one figure read in a second */}
        <text x="146" y="548" fontFamily={SANS} fontWeight="800" fontSize={heroSize(c.hero)} fill={ink} letterSpacing="-1">
          {c.hero}
        </text>
        <text x="150" y="596" fontFamily={MONO} fontSize="24" fill={KIT.dim}>
          {words(c.heroSub, 60)}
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

      <Win x={1190} y={70} w={330} h={330} title="Key">
        <g transform="rotate(-5 1355 190)">
          <rect x="1214" y="138" width="282" height="96" fill="none" stroke={ink} strokeWidth="8" rx="10" />
          <text x="1355" y="202" textAnchor="middle" fontFamily={SANS} fontWeight="900" fontSize={c.headline.length > 12 ? 24 : 32} fill={ink}>
            {c.headline}
          </text>
        </g>
        <text x="1355" y="300" textAnchor="middle" fontFamily={MONO} fontWeight="700" fontSize="22" fill={KIT.blue}>
          type {PERSONAS.indexOf(c.persona as (typeof PERSONAS)[number]) + 1} of {PERSONAS.length}
        </text>
        <text x="1355" y="356" textAnchor="middle" fontFamily={MONO} fontWeight="700" fontSize="18" fill={KIT.ink}>
          nothing is confirmed broken
        </text>
      </Win>
      <Win x={1190} y={430} w={330} h={360} title="Scan to check">
        <Qr x={1265} y={484} size={180} qr={qr} />
        <text x="1355" y="704" textAnchor="middle" fontFamily={SANS} fontWeight="700" fontSize="18" fill={KIT.ink}>
          opens this report only
        </text>
        <text x="1355" y="730" textAnchor="middle" fontFamily={SANS} fontWeight="700" fontSize="18" fill={KIT.red}>
          no wallet, nothing to sign
        </text>
        <text x="1355" y="764" textAnchor="middle" fontFamily={MONO} fontSize="15" fill={KIT.dim}>
          {block !== null ? `base block ${block.toLocaleString("en-US")}` : when}
        </text>
      </Win>

      <Footer x={90} y={CARD_H - 34} text={`check any wallet free - ${BRAND.domain}`} />
    </svg>
  );
}

export function KeyShare({ c }: { c: KeyCard }) {
  const box = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState<string | null>(null);
  const [showHeld, setShowHeld] = useState(false);
  const [made] = useState(() => Date.now());
  const pulse = usePulse();
  const block = pulse.kind === "live" ? pulse.pulse.block : null;
  const download = () =>
    drawCard(box.current!.querySelector("svg")!).then(
      (canvas) => {
        const a = document.createElement("a");
        a.href = canvas.toDataURL("image/png");
        a.download = `${c.address.slice(0, 10)}_keycheck_${BRAND.name}.png`;
        a.click();
        setNote("Saved to your computer — attach it to your post.");
      },
      (e: unknown) => setNote(messageOf(e)),
    );
  return (
    <fieldset className="group">
      <legend>Share this key check</legend>
      <div ref={box} className="coin__card">
        <KeySvg
          c={c}
          when={checkedAt(made)}
          block={block}
          showHeld={showHeld}
        />
      </div>
      {c.held ? (
        <label className="row">
          <input
            type="checkbox"
            checked={showHeld}
            onChange={(e) => setShowHeld(e.target.checked)}
          />{" "}
          show what it holds on the picture
        </label>
      ) : null}
      <div className="row">
        <a
          className="gel gel--quiet"
          href={keyPost(c)}
          // the link's card is drawn on first request: ask for it now, so it is cached before X's bot comes
          onClick={() => void fetch(`${keyLink(c.address)}.png`).catch(() => null)}
          target="_blank"
          rel="noopener noreferrer"
        >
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
