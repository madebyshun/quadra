// @vitest-environment node

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { build, eth, type Io, refuse, rowsOf, short, signAll, simulate, type Step, stepLine, type Tx } from "../tools/quadra-cli/core";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const A = "0x00000000000000000000000000000000000000aa";
const TX: Tx = { chainId: 8453, to: "0x006Da367654a487bb277fe25ff54f0fE0f741377", data: "0x12", value: "0", description: "Launch BlueCat" };

/** A fake chain: answers by JSON-RPC method, in order. */
function chain(answers: Record<string, unknown[]>): Pick<Io, "fetch"> & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    fetch: (async (_url: string, init: RequestInit) => {
      const { method } = JSON.parse(String(init.body)) as { method: string };
      asked.push(method);
      const next = answers[method]?.shift();
      if (next instanceof Error) throw next;
      return new Response(JSON.stringify(next ?? { result: null }), { status: 200 });
    }) as typeof fetch,
  };
}

describe("the terminal signer's core", () => {
  it("asks quadra.bot to build for the wallet that signs, and refuses an answer it cannot read", async () => {
    let body = "";
    const f = (async (_u: string, init: RequestInit) => ((body = String(init.body)), new Response(JSON.stringify({ ok: true, kind: "launch", summary: "ready" })))) as typeof fetch;
    expect((await build({ fetch: f }, "launch x", A)).summary).toBe("ready");
    expect(JSON.parse(body)).toEqual({ command: "launch x", account: A });
    await build({ fetch: f }, "price x", null);
    expect(JSON.parse(body)).toEqual({ command: "price x" });
    const broken = (async () => new Response("nope", { status: 502 })) as unknown as typeof fetch;
    await expect(build({ fetch: broken }, "x", null)).rejects.toThrow(/HTTP 502/);
  });

  it("simulates every call: ok, the chain's revert by call, the chain's refusal, and an outage that is not a refusal", async () => {
    expect(await simulate(chain({ eth_simulateV1: [{ result: [{ calls: [{ status: "0x1" }] }] }] }), A, [TX])).toEqual({ kind: "ok" });
    expect(await simulate(chain({ eth_simulateV1: [{ result: [{ calls: [{ status: "0x0", error: { message: "paused" } }] }] }] }), A, [TX])).toEqual({ kind: "reverted", why: "call 1 (Launch BlueCat) would revert: paused" });
    expect(await simulate(chain({ eth_simulateV1: [{ error: { message: "bad block" } }] }), A, [TX])).toEqual({ kind: "reverted", why: "bad block" });
    const down = chain({ eth_simulateV1: [new Error("down"), new Error("down")] });
    expect((await simulate(down, A, [TX])).kind).toBe("unchecked");
    expect(down.asked).toEqual(["eth_simulateV1", "eth_simulateV1"]);
  });

  it("refuses a call that is not for Base or has no destination, before the wallet is asked", () => {
    expect(refuse([TX])).toBeNull();
    expect(refuse([{ ...TX, chainId: 1 }])).toMatch(/chain 1, not Base/);
    expect(refuse([{ ...TX, to: "0x1" }])).toMatch(/no valid destination/);
  });

  it("signs one call at a time, follows each to its receipt, and stops at a revert", async () => {
    const sent: unknown[] = [];
    let t = 0;
    const io = (receipts: unknown[]): Io => ({
      ...chain({ eth_getTransactionReceipt: receipts }),
      wallet: async (_m, p) => (sent.push(p), `0xhash${sent.length}`),
      sleep: async (ms) => void (t += ms),
      now: () => t,
    });
    const seen: string[] = [];
    const steps = await signAll(io([{ result: null }, { result: { status: "0x1", blockNumber: "0x10" } }, { result: { status: "0x0", blockNumber: "0x11" } }]), A, [TX, { ...TX, description: "second" }, { ...TX, description: "third" }], (s) => seen.push(s.map((x) => x.status).join()));
    expect(steps.map((s) => s.status)).toEqual(["confirmed", "failed", "queued"]);
    expect(steps[0]!.block).toBe(16);
    expect(steps[1]!.why).toMatch(/reverted on base/);
    expect(sent).toHaveLength(2);
    expect(seen[0]).toBe("queued,queued,queued");
    expect(seen).toContain("wallet,queued,queued");
  });

  it("calls a wait that runs out 'still pending', never failed on chain, and a wallet refusal stops it", async () => {
    let t = 0;
    const slow: Io = { ...chain({}), wallet: async () => "0xh", sleep: async (ms) => void (t += ms * 100), now: () => t };
    const [s] = await signAll(slow, A, [TX], () => {});
    expect(s!.why).toMatch(/still pending after 3 minutes, not failed/);
    const no: Io = { ...chain({}), wallet: async () => Promise.reject(new Error("User rejected")), sleep: async () => {}, now: () => 0 };
    expect((await signAll(no, A, [TX], () => {}))[0]).toMatchObject({ status: "failed", why: "User rejected" });
  });

  it("words what a person reads", () => {
    expect(rowsOf({ ok: true, kind: "launch", summary: "", data: { name: "BlueCat", symbol: "BCAT", fee: "1%", nested: {}, gone: null } })).toEqual([["coin", "BlueCat"], ["ticker", "BCAT"], ["fee", "1%"]]);
    expect(rowsOf({ ok: true, kind: "x", summary: "" })).toEqual([]);
    expect(eth("1500000000000000000")).toBe("1.5 ETH");
    expect(eth("0")).toBe("0 ETH");
    expect(short(A)).toBe("0x0000…00aa");
    expect(short("0x12")).toBe("0x12");
    const s = (status: Step["status"], more: Partial<Step> = {}): Step => ({ label: "Launch", status, ...more });
    expect(stepLine(s("queued"), 0)).toBe("1. Launch - queued");
    expect(stepLine(s("wallet"), 0)).toMatch(/approve it in your wallet/);
    expect(stepLine(s("pending", { hash: "0xabcdef1234567890" }), 0)).toMatch(/sent 0xabcd…7890, waiting for base/);
    expect(stepLine(s("confirmed", { hash: "0xh", block: 9 }), 1)).toBe("2. Launch - confirmed in block 9 https://basescan.org/tx/0xh");
    expect(stepLine(s("failed"), 0)).toBe("1. Launch - failed: ?");
  });
});

describe("the bundle", () => {
  it("is exactly what `npm run build:cli` builds from today's source", async () => {
    const { cliText, OUT } = (await import(resolve(ROOT, "scripts/build-cli.mjs"))) as { cliText: () => Promise<string>; OUT: string };
    expect(readFileSync(OUT, "utf8") === (await cliText()), "tools/quadra-cli/quadra.mjs is stale: run `npm run build:cli`").toBe(true);
  }, 60_000);

  it("holds no key and asks the wallet only to send and to switch to Base", () => {
    const own = ["core.ts", "wallet.ts", "main.ts", "bin.ts"].map((f) => readFileSync(resolve(ROOT, "tools/quadra-cli", f), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "")).join("\n");
    for (const banned of ["privateKey", "mnemonic", "personal_sign", "signTypedData", "eth_sign\"", "seed"]) expect(own).not.toContain(banned);
    const methods = new Set([...own.matchAll(/"(eth_[A-Za-z]+|wallet_[A-Za-z]+)"/g)].map((m) => m[1]).filter((m) => !["eth_simulateV1", "eth_getTransactionReceipt"].includes(m!)));
    expect(methods).toEqual(new Set(["eth_sendTransaction", "wallet_switchEthereumChain"]));
  });

  it("answers as a local MCP server: initialize and its four tools, with no network", async () => {
    const child = spawn(process.execPath, [resolve(ROOT, "tools/quadra-cli/quadra.mjs"), "mcp"], { stdio: ["pipe", "pipe", "pipe"] });
    const lines: string[] = [];
    child.stdout.on("data", (b: Buffer) => lines.push(...b.toString().split("\n").filter(Boolean)));
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "prompts/list" })}\n`);
    const until = Date.now() + 10_000;
    while (lines.length < 3 && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    child.kill();
    const [init, list, none] = lines.map((l) => JSON.parse(l) as Record<string, any>);
    expect(init!.result.serverInfo.name).toBe("quadra-wallet");
    expect(init!.result.instructions).toMatch(/No key is held here/);
    expect(list!.result.tools.map((t: { name: string }) => t.name)).toEqual(["quadra_launch_for_me", "quadra_wallet", "quadra_do", "quadra_job"]);
    expect(none!.error.code).toBe(-32601);
  }, 20_000);
});

describe("launch for me, from a terminal", () => {
  it("posts the command and the fee wallet, and reads the server's refusal as an error", async () => {
    const { launchForMe } = await import("../tools/quadra-cli/core");
    let body = "";
    const reply = (b: unknown, status = 200) => (async (_u: string, init: RequestInit) => ((body = String(init.body)), new Response(typeof b === "string" ? b : JSON.stringify(b), { status }))) as unknown as typeof fetch;
    expect((await launchForMe({ fetch: reply({ ok: true, token: "0xt" }) }, "launch x", "0xaa")).token).toBe("0xt");
    expect(JSON.parse(body)).toEqual({ command: "launch x", feeWallet: "0xaa" });
    await launchForMe({ fetch: reply({ ok: true }) }, "launch x", null);
    expect(JSON.parse(body)).toEqual({ command: "launch x" });
    await expect(launchForMe({ fetch: reply({ ok: false, error: "too many" }, 429) }, "x", null)).rejects.toThrow("too many");
    await expect(launchForMe({ fetch: reply({ ok: false }, 503) }, "x", null)).rejects.toThrow("HTTP 503");
    await expect(launchForMe({ fetch: reply("nope", 502) }, "x", null)).rejects.toThrow(/HTTP 502 with nothing readable/);
  });
});
