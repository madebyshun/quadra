/**
 * The fee builder for launchpad v4 — what a launcher chooses, checked here the CONTRACT's way
 * (`LaunchHookV4.check`, `LaunchFactoryV4.checkRoutes`) so the window refuses exactly what the chain
 * would, and says why in words before a wallet is asked. Pure: no reads, no network.
 *
 * Everything here is frozen at launch: v4 has no function that changes a coin's terms or routes.
 */
import { LAUNCHPAD_V4_LIMITS as L } from "@/config/launchpad";

export interface Terms {
  /** hundredths of a basis point: 10000 = 1% */
  readonly fee: number;
  readonly openingFee: number;
  /** seconds */
  readonly window: number;
  readonly tieredSells: boolean;
  /** bps of the supply per buy; 0 = no limit */
  readonly limitBps: number;
  readonly limitSecs: number;
}

export interface Routes {
  /** bps of the CREATOR SIDE (80% of every fee); the creator gets what is left */
  readonly burnBps: number;
  readonly rewardsBps: number;
  readonly walletBps: number;
  readonly rewards: string | null;
  readonly wallet: string | null;
}

export const NO_ROUTES: Routes = { burnBps: 0, rewardsBps: 0, walletBps: 0, rewards: null, wallet: null };

export type PresetId = "creator" | "burn" | "rewards" | "mixed";

export interface Preset {
  readonly id: PresetId;
  readonly label: string;
  readonly blurb: string;
  readonly terms: Terms;
  readonly routes: Routes;
}

const OPENING: Pick<Terms, "openingFee" | "window"> = { openingFee: 500_000, window: 15 };

export const PRESETS: readonly Preset[] = [
  {
    id: "creator",
    label: "creator",
    blurb: "1% fee, all of the creator side to you. v3's terms.",
    terms: { fee: 10_000, ...OPENING, tieredSells: false, limitBps: 0, limitSecs: 0 },
    routes: NO_ROUTES,
  },
  {
    id: "burn",
    label: "burn",
    blurb: "2% fee, half of the creator side buys the coin back and burns it.",
    terms: { fee: 20_000, ...OPENING, tieredSells: true, limitBps: 0, limitSecs: 0 },
    routes: { ...NO_ROUTES, burnBps: 5_000 },
  },
  {
    id: "rewards",
    label: "rewards",
    blurb: "2% fee, half of the creator side to a rewards address you name.",
    terms: { fee: 20_000, ...OPENING, tieredSells: false, limitBps: 0, limitSecs: 0 },
    routes: { ...NO_ROUTES, rewardsBps: 5_000 },
  },
  {
    id: "mixed",
    label: "mixed",
    blurb: "3% fee, tiered sells, a 1% buy limit for 5 minutes; burn, rewards and you.",
    terms: { fee: 30_000, openingFee: 500_000, window: 30, tieredSells: true, limitBps: 100, limitSecs: 300 },
    routes: { ...NO_ROUTES, burnBps: 3_000, rewardsBps: 3_000 },
  },
];

export function presetOf(id: PresetId): Preset {
  return PRESETS.find((p) => p.id === id)!;
}

/** Every fee `check` accepts: 0.5% .. 5% in 0.25% steps. */
export const FEE_CHOICES: readonly number[] = Array.from({ length: (L.feeMax - L.feeMin) / L.feeStep + 1 }, (_, i) => L.feeMin + i * L.feeStep);

/** Why `LaunchHookV4.check` would refuse these terms, or null. Same order of tests as the contract. */
export function termsProblem(t: Terms): string | null {
  if (!Number.isInteger(t.fee) || t.fee < L.feeMin || t.fee > L.feeMax || t.fee % L.feeStep !== 0) return "the fee must be 0.5% to 5% in 0.25% steps";
  if (t.openingFee < t.fee || t.openingFee > L.openingMax) return "the opening fee must be between the fee and 50%";
  if ((t.openingFee === t.fee) !== (t.window === 0)) return "an opening fee needs a window, and a window needs an opening fee";
  if (t.window > L.windowMax) return "the opening lasts at most 120 seconds";
  if (t.limitBps === 0) {
    if (t.limitSecs !== 0) return "a limit time needs a limit";
  } else {
    if (t.limitBps < L.limitMinBps || t.limitBps > L.limitMaxBps) return "the buy limit must be 0.1% to 5% of the supply";
    if (t.limitSecs === 0 || t.limitSecs > L.limitMaxSecs) return "the buy limit lasts 1 second to 1 hour";
  }
  return null;
}

/** Why `LaunchFactoryV4.checkRoutes` would refuse these routes, or null. */
export function routesProblem(r: Routes): string | null {
  const parts = [r.burnBps, r.rewardsBps, r.walletBps];
  if (parts.some((b) => !Number.isInteger(b) || b < 0)) return "each share is a whole number of basis points";
  if (parts.reduce((a, b) => a + b, 0) > 10_000) return "the shares add up to more than 100%";
  if ((r.rewardsBps > 0) !== (r.rewards !== null)) return r.rewardsBps > 0 ? "name the rewards address" : "a rewards address needs a share";
  if ((r.walletBps > 0) !== (r.wallet !== null)) return r.walletBps > 0 ? "name the wallet" : "a wallet needs a share";
  return null;
}

/** The creator's own share of the creator side, in bps. */
export function creatorBps(r: Routes): number {
  return 10_000 - r.burnBps - r.rewardsBps - r.walletBps;
}

/** A route's share of the WHOLE fee, as a person reads it: 5000 bps of the creator side → "40%". */
export function ofWholeFee(bps: number): string {
  return `${((bps * 80) / 10_000).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
}

/** The terms and routes as lines a review shows; lowercase brand voice, numbers exact. */
export function describe(t: Terms, r: Routes): readonly string[] {
  const pct = (fee: number) => `${(fee / 10_000).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
  const lines = [`fee ${pct(t.fee)} on every swap, for good`];
  lines.push(t.window === 0 ? "no opening fee" : `opening fee ${pct(t.openingFee)}, falling to ${pct(t.fee)} over ${t.window} s`);
  lines.push(t.tieredSells ? `tiered sells: ${pct(t.fee * 2)} above 0.5% of supply, ${pct(t.fee * 3)} above 1%` : "no sell tiers");
  lines.push(t.limitBps === 0 ? "no buy limit" : `buy limit ${t.limitBps / 100}% of supply per buy for ${t.limitSecs} s (per transaction, not per wallet)`);
  lines.push(`protocol 20% of every fee`);
  if (r.burnBps) lines.push(`burn ${ofWholeFee(r.burnBps)} of every fee`);
  if (r.rewardsBps) lines.push(`rewards ${ofWholeFee(r.rewardsBps)} to ${r.rewards}`);
  if (r.walletBps) lines.push(`wallet ${ofWholeFee(r.walletBps)} to ${r.wallet}`);
  lines.push(`creator ${ofWholeFee(creatorBps(r))} of every fee`);
  return lines;
}

/** What the window holds while a launcher is choosing: whole percents of the creator side, typed addresses. */
export interface Draft {
  readonly preset: PresetId | "custom";
  readonly terms: Terms;
  /** whole percents of the creator side, 0..100 */
  readonly burnPct: number;
  readonly rewardsPct: number;
  readonly walletPct: number;
  readonly rewardsText: string;
  readonly walletText: string;
}

export function draftOf(id: PresetId): Draft {
  const p = presetOf(id);
  return {
    preset: id,
    terms: p.terms,
    burnPct: p.routes.burnBps / 100,
    rewardsPct: p.routes.rewardsBps / 100,
    walletPct: p.routes.walletBps / 100,
    rewardsText: "",
    walletText: "",
  };
}

export type Choice = { readonly terms: Terms; readonly routes: Routes } | { readonly problem: string };

/**
 * The draft as the contract will take it, or the first thing wrong with it in words. `address` is the
 * app's EIP-55 door (passed in, so this file stays free of it): it returns a checksummed address or throws.
 */
export function choiceOf(d: Draft, address: (text: string, what: string) => string): Choice {
  const termsBad = termsProblem(d.terms);
  if (termsBad) return { problem: termsBad };
  const pick = (pct: number, text: string, what: string): string | null | { problem: string } => {
    if (pct === 0) return null;
    if (text.trim() === "") return { problem: `name the ${what} address` };
    try {
      return address(text.trim(), what);
    } catch (e) {
      return { problem: e instanceof Error ? e.message : String(e) };
    }
  };
  const rewards = pick(d.rewardsPct, d.rewardsText, "rewards");
  if (rewards !== null && typeof rewards === "object") return rewards;
  const wallet = pick(d.walletPct, d.walletText, "wallet");
  if (wallet !== null && typeof wallet === "object") return wallet;
  const routes: Routes = { burnBps: Math.round(d.burnPct * 100), rewardsBps: Math.round(d.rewardsPct * 100), walletBps: Math.round(d.walletPct * 100), rewards, wallet };
  const routesBad = routesProblem(routes);
  return routesBad ? { problem: routesBad } : { terms: d.terms, routes };
}
