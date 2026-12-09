import { quoteSwap, type SwapQuote, type SwapRequest } from "@/adapters/http/relay";
import { AERO } from "@/config/aero";
import { RELAY_PAIRS } from "@/config/routes";
import { aeroToken, quoteAero } from "@/lib/aeroswap";

/** Where a quote's swap is signed to — Aero's own router, or Relay. */
export type Venue = "Aero" | "Relay";

export const venueOf = (q: SwapQuote): Venue => (q.steps[q.steps.length - 1]!.tx.to.toLowerCase() === AERO.router.toLowerCase() ? "Aero" : "Relay");

/**
 * The better of Aero's own pool and Relay for a USDC ↔ token swap — the larger amount out wins
 * (MEASURED 2026-12-09: Aero by 10–16 bps on the five most-held stocks); any other pair goes to Relay
 * alone. One venue failing leaves the other; both failing throws Relay's error, which names the route.
 */
export async function quoteBest(req: SwapRequest, deps = { aero: quoteAero, relay: quoteSwap }): Promise<SwapQuote> {
  if (aeroToken(req) === null) return deps.relay(req);
  const [aero, relay] = await Promise.allSettled([deps.aero(req), deps.relay(req)]);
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
