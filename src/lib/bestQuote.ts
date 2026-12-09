import { quoteSwap, type SwapQuote, type SwapRequest } from "@/adapters/http/relay";
import { AERO } from "@/config/aero";
import { RELAY_PAIRS } from "@/config/routes";
import { aeroEthToken, aeroToken, quoteAero, quoteAeroEth } from "@/lib/aeroswap";

/** Where a quote's swap is signed to — Aero's own router, or Relay. */
export type Venue = "Aero" | "Relay";

export const venueOf = (q: SwapQuote): Venue => (q.steps[q.steps.length - 1]!.tx.to.toLowerCase() === AERO.router.toLowerCase() ? "Aero" : "Relay");

/**
 * MEASURED 2026-12-09: Relay answered "Final transaction simulation failed." to about a third of ETH → stock
 * quotes, a different third each run, from a funded wallet too; asked again it quoted. One more ask, a moment later.
 */
export const RELAY_RETRY_MS = 800;
export const isRelayFlake = (e: unknown): boolean => /final transaction simulation failed/i.test(e instanceof Error ? e.message : String(e));

/**
 * The better of Aero's own pool and Relay for a USDC ↔ token swap — the larger amount out wins
 * (MEASURED 2026-12-09: Aero by 10–16 bps on the five most-held stocks), and the same for ETH ↔ a token
 * through USDC on Aero; any other pair goes to Relay
 * alone. One venue failing leaves the other; both failing throws Relay's error, which names the route.
 */
export async function quoteBest(req: SwapRequest, deps = { aero: (r: SwapRequest) => (aeroToken(r) === null ? quoteAeroEth(r) : quoteAero(r)), relay: quoteSwap }, wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))): Promise<SwapQuote> {
  const relay1 = async (r: SwapRequest) => {
    try {
      return await deps.relay(r);
    } catch (e) {
      if (!isRelayFlake(e)) throw e;
      await wait(RELAY_RETRY_MS);
      return deps.relay(r);
    }
  };
  if (aeroToken(req) === null && aeroEthToken(req) === null) return relay1(req);
  const [aero, relay] = await Promise.allSettled([deps.aero(req), relay1(req)]);
  if (aero.status === "fulfilled" && relay.status === "fulfilled") return aero.value.out >= relay.value.out ? aero.value : relay.value;
  if (aero.status === "fulfilled") return aero.value;
  if (relay.status === "fulfilled") return relay.value;
  throw relay.reason;
}

/**
 * Who a quote's sell token must be approved to: Aero's router for an Aero quote, else the pinned Relay
 * pair whose contract the swap is sent to (`checkSwap` already held it to one; a miss throws).
 */
export function spenderOf(q: SwapQuote): string {
  const to = q.steps[q.steps.length - 1]!.tx.to;
  if (venueOf(q) === "Aero") return AERO.router;
  const pair = RELAY_PAIRS.find((x) => x.approvalProxy.toLowerCase() === to.toLowerCase());
  if (!pair) throw new Error(`This build will not approve ${to}: it is not a pinned Relay contract. Nothing was sent.`);
  return pair.approvalProxy;
}
