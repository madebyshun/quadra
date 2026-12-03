import { useEffect, useState, type CSSProperties } from "react";
import { useSearchParams } from "react-router-dom";
import { BRAND } from "@/brand";
import { messageOf } from "@/lib/errors";
import { resolveTarget } from "@/skills/target";
import { short } from "@/skills/format";
import { Gel } from "@/ui/Gel";
import { useWalletSession } from "@/ui/WalletProvider";
import { FORMATS, SLIDES, WrappedFramed, wrapLink, wrapPost, type Format } from "@/features/panels/WrappedCard";
import { WRAP_PATH } from "@/server/wrapPath";
import { YEAR, type Wrapped } from "@/server/wrapped";

/**
 * Base Wrapped's window (2026-12-03, the owner: "only a link on the desktop", no Terminal line, no MCP
 * tool). Any address or Basename, or the connected wallet; the facts come from this app's own `/w/` route,
 * because the data key is server-only (hard rule 14). Nothing here asks for a signature.
 */

/** Bump when `Wrapped` gains a field. */
export const FACTS_VERSION = 11;

type State = { readonly kind: "idle" } | { readonly kind: "reading"; readonly address: string } | { readonly kind: "done"; readonly w: Wrapped } | { readonly kind: "failed"; readonly why: string };

/** The facts for an address, from `/w/<address>.json`; the server's own sentence on a refusal. */
export async function fetchWrapped(address: string, fetchImpl: typeof fetch = fetch): Promise<Wrapped> {
  // `?v=` moves past an edge copy cached before a field was added
  const r = await fetchImpl(`${WRAP_PATH}/${address}.json?v=${FACTS_VERSION}`);
  const body = (await r.json().catch(() => ({}))) as Wrapped & { error?: string };
  if (!r.ok) throw new Error(body.error ?? `Base Wrapped answered ${r.status}.`);
  return body;
}

export function WrappedPanel() {
  const [params, setParams] = useSearchParams();
  const { wallet } = useWalletSession();
  const me = wallet?.kind === "ready" ? wallet.account : null;
  const asked = params.get("a");
  const [typed, setTyped] = useState(asked ?? "");
  const [state, setState] = useState<State>({ kind: "idle" });
  const [note, setNote] = useState<string | null>(null);
  const [slide, setSlide] = useState(0);
  const [format, setFormat] = useState<Format>("story");
  const [saving, setSaving] = useState(false);

  const target = asked ?? me;
  useEffect(() => {
    if (!target) return void setState({ kind: "idle" });
    let live = true;
    setNote(null);
    setSlide(0);
    setState({ kind: "reading", address: target });
    resolveTarget(target, "Base Wrapped")
      .then((t) => fetchWrapped(t.address))
      .then(
        (w) => live && setState({ kind: "done", w }),
        (e: unknown) => live && setState({ kind: "failed", why: messageOf(e) }),
      );
    return () => {
      live = false;
    };
  }, [target]);

  const look = (text: string) => {
    const next = new URLSearchParams(params);
    next.set("a", text.trim());
    setParams(next, { replace: true });
  };

  // the server's own PNG: the same fonts as the card a link previews, in the shape chosen in the save box
  const download = (w: Wrapped) => {
    const a = document.createElement("a");
    a.href = `${WRAP_PATH}/${w.address}-${slide + 1}.png${format === "story" ? "" : `?f=${format}`}`;
    a.download = `${w.address.slice(0, 10)}_wrapped_${YEAR}_${slide + 1}_${format}_${BRAND.name}.png`;
    a.click();
    setSaving(false);
    setNote("Saving the picture - attach it to your post.");
  };

  const copy = (w: Wrapped) => {
    void navigator.clipboard?.writeText(wrapLink(w.address, undefined, slide)).catch(() => {});
    setNote("Link copied.");
  };

  return (
    <div className="stack">
      <form
        className="group__row group__row--actions"
        onSubmit={(e) => {
          e.preventDefault();
          look(typed);
        }}
      >
        <input className="field" aria-label="Wallet" placeholder="any address or Basename" value={typed} onChange={(e) => setTyped(e.target.value)} />
        <Gel type="submit" disabled={typed.trim() === ""}>
          Wrap
        </Gel>
      </form>

      {state.kind === "idle" ? (
        <p className="dim">Your {YEAR} on Base, as one card: the kind of wallet it was, its busiest month, and the fake tokens sent to it. Type any address or Basename, or connect a wallet. Nothing here needs a signature.</p>
      ) : state.kind === "reading" ? (
        <p role="status">Reading {short(state.address)}'s {YEAR} on Base. A busy wallet takes a few seconds.</p>
      ) : state.kind === "failed" ? (
        <p role="alert" className="bad">{state.why}</p>
      ) : (
        <fieldset className="group">
          <legend>{state.w.name ?? short(state.w.address)} - base wrapped {YEAR}</legend>
          <div className="coin__card wrap__card" style={{ "--ratio": FORMATS.story.w / FORMATS.story.h } as CSSProperties}>
            <WrappedFramed key={slide} w={state.w} i={slide} format="story" />
          </div>
          <div className="row" role="group" aria-label="Slides">
            <Gel quiet disabled={slide === 0} onClick={() => setSlide(slide - 1)}>
              Back
            </Gel>
            <span className="dim">
              {slide + 1} of {SLIDES}
            </span>
            <Gel quiet disabled={slide === SLIDES - 1} onClick={() => setSlide(slide + 1)}>
              Next
            </Gel>
          </div>
          <div className="row">
            <a className="gel gel--quiet" href={wrapPost(state.w, slide)} onClick={() => void fetch(`${wrapLink(state.w.address, undefined, slide)}.png`).catch(() => null)} target="_blank" rel="noopener noreferrer">
              Post on X
            </a>
            <Gel quiet aria-expanded={saving} onClick={() => setSaving(!saving)}>
              Download
            </Gel>
            <Gel quiet onClick={() => copy(state.w)}>
              Copy link
            </Gel>
          </div>
          {saving ? (
            <div className="wrap__save" role="dialog" aria-label="Save the picture">
              <p className="dim">Pick a shape for this slide.</p>
              <div className="row" role="radiogroup" aria-label="Shape">
                {(Object.keys(FORMATS) as Format[]).map((f) => (
                  <Gel key={f} quiet={f !== format} role="radio" aria-checked={f === format} onClick={() => setFormat(f)}>
                    {FORMATS[f].label}
                  </Gel>
                ))}
              </div>
              <p className="dim">
                {FORMATS[format].w} x {FORMATS[format].h} px
              </p>
              <div className="row">
                <Gel onClick={() => download(state.w)}>Save picture</Gel>
                <Gel quiet onClick={() => setSaving(false)}>
                  Cancel
                </Gel>
              </div>
            </div>
          ) : null}
          {note ? <p role="status">{note}</p> : null}
        </fieldset>
      )}
    </div>
  );
}
