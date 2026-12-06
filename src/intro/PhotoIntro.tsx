import { useCallback, useEffect, useRef, useState } from "react";
import { AT, blockLine, LIVENESS_MS, loaded, nextBlock, phaseAt, ZOOM_MS, type Phase } from "@/intro/photo";
import { usePulse } from "@/ui/usePulse";
import meadowCrt from "@/assets/quadra-meadow-crt.webp";
import "./PhotoIntro.css";

/**
 * The intro (src/intro/photo.ts): a classic grey-white 1984 workstation resting straight on in a
 * sunlit daisy meadow. Morning mist lifts, an electron-beam impact frame + hitstop wakes the CRT,
 * and the prod icon + welcome loading box lock at 100% (completion hitstop) before zooming into
 * the desktop.
 */

const now = () => performance.now();
const pct = (x: number) => `${(x * 100).toFixed(3)}%`;

/** Measured CRT glass opening inside `quadra-meadow-crt.webp` (1376x768). */
const CRT_APERTURE = { left: 0.3985, top: 0.224, width: 0.203, height: 0.288 } as const;

export function PhotoIntro({ onDone, clock = now }: { onDone(open: string | null): void; clock?: () => number }) {
  const [ms, setMs] = useState(0);
  const [zoom, setZoom] = useState(false);
  const done = useRef(onDone);
  done.current = onDone;
  const start = useRef(clock());
  const exitTimer = useRef<number | null>(null);
  const pulse = usePulse();
  const rawBlock = pulse.kind === "live" ? pulse.pulse.block : null;
  const highBlock = useRef<number | null>(null);
  highBlock.current = nextBlock(highBlock.current, rawBlock);
  const block = highBlock.current;

  // Idempotent, deadlock-free handover: first trigger wins and schedules a single exit.
  const choose = useCallback((open: string | null) => {
    if (exitTimer.current !== null) return;
    setZoom(true);
    exitTimer.current = window.setTimeout(() => done.current(open), ZOOM_MS);
  }, []);

  useEffect(
    () => () => {
      if (exitTimer.current !== null) window.clearTimeout(exitTimer.current);
    },
    [],
  );

  // Liveness guarantee: even if RAF is throttled by a background tab, the intro always finishes.
  useEffect(() => {
    if (zoom) return;
    const deadline = window.setTimeout(() => choose(null), LIVENESS_MS);
    let raf = 0;
    const tick = () => {
      const t = clock() - start.current;
      setMs(t);
      if (t >= AT.menu) {
        choose(null);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      window.clearTimeout(deadline);
      cancelAnimationFrame(raf);
    };
  }, [choose, clock, zoom]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter" || e.key === " ") choose(null);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [choose]);

  const phase: Phase = zoom ? "zoom" : phaseAt(ms);
  const s = CRT_APERTURE;
  const showDialog = phase === "welcome" || phase === "full" || phase === "menu" || phase === "zoom";
  const progress = loaded(ms);

  return (
    <div
      className={`pintro pintro--${phase}`}
      role="dialog"
      aria-label="quadra is starting"
      onClick={() => choose(null)}
    >
      <div
        className="pintro__frame"
        style={{ transformOrigin: `${pct(s.left + s.width / 2)} ${pct(s.top + s.height / 2)}` }}
      >
        <img
          className="pintro__photo"
          src={meadowCrt}
          alt="a light grey vintage personal computer resting straight on in a sunlit daisy meadow"
          decoding="sync"
          onError={() => done.current(null)}
        />
        <div
          className="pintro__screen"
          style={{ left: pct(s.left), top: pct(s.top), width: pct(s.width), height: pct(s.height) }}
        >
          {phase === "beam" && <div className="pintro__beam" aria-hidden="true" />}
          {phase === "icon" && <img className="pintro__icon" src="/brand/icon.svg" alt="" aria-hidden="true" />}
          {showDialog && (
            <div className="pintro__dialog">
              <p className="pintro__welcome">welcome to quadra</p>
              <p className="pintro__line">a personal computer for base</p>
              <div
                className="pintro__bar"
                role="progressbar"
                aria-valuenow={Math.round(progress * 100)}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <span style={{ width: pct(progress) }} />
              </div>
              <p className="pintro__block">{blockLine(block)}</p>
            </div>
          )}
        </div>
      </div>
      <div className="pintro__mist" aria-hidden="true" />
      <button
        type="button"
        className="pintro__skip"
        onClick={(e) => {
          e.stopPropagation();
          choose(null);
        }}
      >
        skip
      </button>
    </div>
  );
}
