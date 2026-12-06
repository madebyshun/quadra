export type Phase = "mist" | "beam" | "icon" | "welcome" | "full" | "menu" | "zoom";

/**
 * Intro choreography (milliseconds):
 * 0..640      morning mist lifts, sunlit grey-white workstation pulls into focus
 * 640..960    CRT impact frame + 75ms horizontal electron-beam hitstop -> warm raster bloom
 * 960..1460   quadra icon pops inside the warm paper CRT glass
 * 1460..3200  prod welcome & perceptual loading bar with monotonic Base block readout
 * 3200..3330  130ms completion hitstop at 100% before zooming cleanly into the desktop
 */
export const AT = {
  beam: 640,
  icon: 960,
  welcome: 1460,
  full: 3200,
  menu: 3330,
} as const;

/** How long the smooth optical zoom into the CRT tube takes before the desktop shows. */
export const ZOOM_MS = 560;

/** Hard liveness ceiling so a throttled background tab can never stall the intro forever. */
export const LIVENESS_MS = AT.menu + 1200;

/** The phase at `ms` before zooming into the desktop. */
export function phaseAt(ms: number): Exclude<Phase, "zoom"> {
  return ms < AT.beam
    ? "mist"
    : ms < AT.icon
      ? "beam"
      : ms < AT.welcome
        ? "icon"
        : ms < AT.full
          ? "welcome"
          : ms < AT.menu
            ? "full"
            : "menu";
}

/**
 * Perceived-latency loading curve (0..1): front-loaded so the bar visibly moves on frame 1,
 * holds steady through the middle, then snaps cleanly to 1.0 entering the completion hitstop.
 */
export function loaded(ms: number): number {
  const raw = Math.min(1, Math.max(0, (ms - AT.welcome) / (AT.full - AT.welcome)));
  return 1 - (1 - raw) ** 1.45;
}

/** Monotonic block guard (linearizable display): never regresses to a stale lower block number. */
export function nextBlock(prev: number | null, incoming: number | null): number | null {
  if (incoming === null) return prev;
  return prev === null || incoming > prev ? incoming : prev;
}

/** The welcome box's measured line: the latest Base block, or that it is still being read. */
export function blockLine(block: number | null): string {
  return block === null ? "base 8453 / reading the latest block" : `base 8453 / block ${block.toLocaleString("en-US")}`;
}

/** Whether the intro plays: never for a `?do=` link, nor where the visitor asked for less motion. */
export function shouldPlayIntro(env: { search: string; matchMedia: ((q: string) => { matches: boolean }) | undefined }): boolean {
  if (new URLSearchParams(env.search).has("do")) return false;
  if (typeof env.matchMedia !== "function") return false;
  return !env.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
