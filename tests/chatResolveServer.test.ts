// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetCatalog } from "@/adapters/http/markets";
import { resolveChatAsset } from "@/lib/chatLaunchParser";

/**
 * With no page behind a relative URL (the bot's function, the MCP server), the lists are asked of their real
 * hosts: Coinbase directly with a plain `accept` header, then — MEASURED 2026-12-02, the direct read failed on
 * Vercel — the public site's own stock route; the launchpad index from the public site.
 */
const COINBASE = "https://api.coinbase.com/v1/tokenized-stocks";
const SITE_STOCKS = "https://quadracomputer.xyz/api/stocks/base";
const RKT = "0xb200000000000000000000000d3176ee4af1102d";
const page = { tokens: [{ contract_address: RKT, symbol: "RKTc", name: "Rocket Companies, Inc.", decimals: 8, multiplier: 1 }] };

afterEach(() => vi.unstubAllGlobals());

describe("resolving a ticker on the server", () => {
  it("asks Coinbase with no header of this app's, and finds the stock there", async () => {
    forgetCatalog();
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (u: string, init?: RequestInit) => {
      asked.push(`${u} ${JSON.stringify(init?.headers)}`);
      return new Response(JSON.stringify(page));
    });
    expect((await resolveChatAsset("rkt", [])).symbol).toBe("RKTc");
    expect(asked).toEqual([`${COINBASE} {"accept":"application/json"}`]);
  });

  it("falls back to the site's own route when Coinbase refuses, then to the launchpad index", async () => {
    forgetCatalog();
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (u: string) => {
      asked.push(String(u));
      return new Response("{}", { status: u === SITE_STOCKS ? 200 : 403 });
    });
    await expect(resolveChatAsset("nothingx", [])).rejects.toThrow(/Unknown token/);
    expect(asked).toEqual([COINBASE, SITE_STOCKS, "https://quadracomputer.xyz/api/launchpad/coins"]);
  });
});
