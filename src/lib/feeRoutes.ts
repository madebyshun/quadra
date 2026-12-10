/**
 * A v4 coin's fee builder as the chain has it: its routes, what waits to be burnt, and the burn itself.
 * Read from the factory (`routesOf`, `burnable`, `protocolRecipient`), never from the launch window's
 * memory — the window is gone by the time anybody reads a coin's page.
 */
import { decodeFunctionResult, encodeFunctionData } from "viem";
import { LAUNCHPAD_V4_ABI } from "@/config/launchpad";
import { toChecksumAddress } from "@/lib/address";
import type { TxRequest } from "@/lib/transact";
import type { Routes } from "@/lib/feeBuilder";
import { ethCall } from "@/skills/http";

const ZERO = "0x0000000000000000000000000000000000000000";

export type CoinRoutes = {
  readonly routes: Routes;
  /** quote-side fees routed to the burn, in the quote's raw units, waiting for `burn` */
  readonly burnable: bigint;
  readonly protocol: string;
};

async function call<F extends "routesOf" | "burnable" | "protocolRecipient">(factory: string, functionName: F, args: readonly unknown[]) {
  const data = encodeFunctionData({ abi: LAUNCHPAD_V4_ABI, functionName, args } as never);
  return decodeFunctionResult({ abi: LAUNCHPAD_V4_ABI, functionName, data: await ethCall(factory, data) } as never) as unknown;
}

export async function routesOf(factory: string, token: string): Promise<CoinRoutes> {
  const [r, burnable, protocol] = await Promise.all([call(factory, "routesOf", [token]), call(factory, "burnable", [token]), call(factory, "protocolRecipient", [])]);
  const raw = r as { burnBps: number; rewardsBps: number; walletBps: number; rewards: string; wallet: string };
  const addr = (a: string) => (a.toLowerCase() === ZERO ? null : toChecksumAddress(a));
  return {
    routes: { burnBps: raw.burnBps, rewardsBps: raw.rewardsBps, walletBps: raw.walletBps, rewards: addr(raw.rewards), wallet: addr(raw.wallet) },
    burnable: burnable as bigint,
    protocol: toChecksumAddress(protocol as string),
  };
}

/** Who may call `burn`: the protocol recipient only — the contract's own rule (review V2, owner 2026-12-10). */
export function mayBurn(account: string, protocol: string): boolean {
  return account.toLowerCase() === protocol.toLowerCase();
}

/** 1% under the Quoter's figure: the least a burn accepts, so a sandwich around it reverts it instead. */
export const BURN_SLIPPAGE_BPS = 100n;

export function burnMinOut(quoted: bigint): bigint {
  return (quoted * (10_000n - BURN_SLIPPAGE_BPS)) / 10_000n;
}

export function burnTx(factory: string, token: string, quoteIn: bigint, minOut: bigint): TxRequest {
  return { to: factory, data: encodeFunctionData({ abi: LAUNCHPAD_V4_ABI, functionName: "burn", args: [token as `0x${string}`, quoteIn, minOut] }) };
}
