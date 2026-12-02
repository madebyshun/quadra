// @vitest-environment node

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SIGN_APP_HTML } from "@/server/signApp.generated";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * quadra.bot's signing card (tools/quadra-app/) is checked in as ONE html string the remote MCP server serves.
 * This rebuilds it and fails while the checked-in copy is stale, as tests/mcpBundle.test.ts does for skills.mjs.
 */
describe("the signing card", () => {
  it("is exactly what `npm run build:app` builds from today's source", async () => {
    const { moduleText, OUT } = (await import(resolve(ROOT, "scripts/build-app.mjs"))) as { moduleText: () => Promise<string>; OUT: string };
    expect(readFileSync(OUT, "utf8")).toBe(await moduleText());
  }, 60_000);

  it("is one self-contained document", () => {
    expect(SIGN_APP_HTML.startsWith("<!doctype html>")).toBe(true);
    expect(SIGN_APP_HTML).not.toMatch(/<script[^>]+src=/i);
    expect(SIGN_APP_HTML).not.toMatch(/<link[^>]+stylesheet/i);
    expect(SIGN_APP_HTML).toContain("eth_simulateV1");
  });

  it("holds no key and asks the wallet for nothing but to send and to switch to Base", () => {
    // the bundle carries WalletConnect's own relay crypto (ephemeral session keys), so the check reads OUR source
    const own = ["sign.ts", "storage.ts"].map((f) => readFileSync(resolve(ROOT, "tools/quadra-app", f), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "")).join("\n");
    for (const banned of ["privateKey", "mnemonic", "personal_sign", "signTypedData", "eth_sign\"", "seed"]) expect(own).not.toContain(banned);
    const methods = [...own.matchAll(/"(eth_[A-Za-z]+|wallet_[A-Za-z]+)"/g)].map((m) => m[1]);
    expect(new Set(methods.filter((m) => !["eth_simulateV1", "eth_getTransactionReceipt"].includes(m!)))).toEqual(new Set(["eth_sendTransaction", "wallet_switchEthereumChain"]));
  });

  it("speaks the MCP Apps protocol by its own method names", () => {
    for (const m of ["ui/initialize", "ui/notifications/initialized", "ui/notifications/tool-result", "ui/notifications/tool-input", "ui/notifications/size-changed", "ui/open-link", "tools/call"]) {
      expect(SIGN_APP_HTML).toContain(m);
    }
  });
});
