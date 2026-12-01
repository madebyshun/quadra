// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import { forgetCatalog } from "@/adapters/http/markets";
import { resolveChatAsset } from "@/lib/chatLaunchParser";

/** With no page behind a relative URL (the bot's function, the MCP server), the lists are asked of their real hosts. */
describe("resolving a ticker on the server", () => {
  it("asks Coinbase directly and the public site's launchpad index", async () => {
    forgetCatalog();
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (u: string) => {
      asked.push(String(u));
      return new Response("{}", { status: 404 });
    });
    await expect(resolveChatAsset("nothingx", [])).rejects.toThrow(/Unknown token/);
    expect(asked).toEqual(["https://api.coinbase.com/v1/tokenized-stocks", "https://quadracomputer.xyz/api/launchpad/coins"]);
    vi.unstubAllGlobals();
  });
});
