import { describe, expect, it, vi } from "vitest";

vi.mock("@/config/chain", async (orig) => {
  const real = await orig<typeof import("@/config/chain")>();
  return { ...real, CONTRACTS: { ...real.CONTRACTS, token: null } };
});

import { BALANCE_ASSETS, BRAND_ASSET, parseChatCommand, resolveChatAsset } from "@/lib/chatLaunchParser";

describe("with no brand token set", () => {
  it("has no brand asset, and the name is just another unknown token", async () => {
    expect(BRAND_ASSET).toBeNull();
    expect(BALANCE_ASSETS.map((a) => a.symbol)).toEqual(["ETH", "USDC"]);
    await expect(resolveChatAsset("quadra", [])).rejects.toThrow(/Unknown token/);
  });
  it("collect does not substitute an address for the name", () => {
    expect(parseChatCommand("collect quadra", [])).toMatchObject({ kind: "collect", token: "quadra" });
  });
});
