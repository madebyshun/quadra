import { afterEach, describe, expect, it } from "vitest";
import { CONTRACTS } from "@/config/chain";
import { clientIp, feeWalletOf, LEDGER_PATH, type Rpc, sponsor, SPONSOR_LIMITS, sponsorHandler, sponsorRpc } from "@/server/sponsor";
import type { Store } from "@/server/indexStore";
import type { executeBotCommand } from "@/lib/botEngine";

// a test-only key (Foundry's first default account): nothing real is ever held by it
const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const FACTORY = "0x006Da367654a487bb277fe25ff54f0fE0f741377";
const TOKEN = "0xB2000000000000000000000d3D214ee5843C56Bb";
const FEE = "0x00000000000000000000000000000000000000aa";
const TREASURY = CONTRACTS.treasury;

type Built = Awaited<ReturnType<typeof executeBotCommand>>;
const launchResult = (over: Partial<Built> = {}, data: Record<string, unknown> = {}): Built =>
  ({
    ok: true,
    kind: "launch",
    chainId: 8453,
    summary: "ready",
    data: { predictedToken: TOKEN, name: "Blue Cat", symbol: "BCAT", pair: "ETH", firstBuyRaw: "0", ...data },
    transactions: [{ chainId: 8453, to: FACTORY, data: "0x1234", value: "0x0", description: "Launch" }],
    ...over,
  }) as Built;

type Answers = Partial<Record<string, unknown[]>>;
/** A fake chain answering by method, in order; the last answer of a method repeats. */
function chain(answers: Answers = {}): Rpc & { asked: string[] } {
  const base: Answers = {
    eth_getBalance: ["0xde0b6b3a7640000"],
    eth_getTransactionCount: ["0x5"],
    eth_estimateGas: ["0x30000"],
    eth_gasPrice: ["0x3b9aca00"],
    eth_maxPriorityFeePerGas: ["0x1000"],
    eth_sendRawTransaction: ["0xaaa", "0xbbb"],
    eth_getTransactionReceipt: [
      { status: "0x1", blockNumber: "0x10", logs: [{ address: TOKEN.toLowerCase() }] },
      { status: "0x1", blockNumber: "0x11", logs: [{ address: TOKEN }] },
    ],
    ...answers,
  };
  const asked: string[] = [];
  const fn = (async (method: string) => {
    asked.push(method);
    const list = base[method] ?? [null];
    const next = list.length > 1 ? list.shift() : list[0];
    if (next instanceof Error) throw next;
    return next;
  }) as unknown as Rpc & { asked: string[] };
  fn.asked = asked;
  return fn;
}

function memory(text: string | null = null): Store & { saved: string[] } {
  const saved: string[] = [];
  return { saved, load: async () => text, save: async (t) => void saved.push(t) };
}

const make = (rpc: Rpc, build: () => Promise<Built> = async () => launchResult(), ledger: Store | null = null, key: string | null = KEY) =>
  sponsor({ key: key ?? undefined, rpc, ledger, build: build as never, now: () => Date.parse("2026-12-02T10:00:00Z"), sleep: async () => {} });

afterEach(() => {
  (CONTRACTS as { treasury: string | null }).treasury = TREASURY;
});

describe("the fee wallet", () => {
  it("is an address, the checksum checked when it carries one; empty means none", () => {
    expect(feeWalletOf(undefined)).toEqual({ address: null });
    expect(feeWalletOf("  ")).toEqual({ address: null });
    expect(feeWalletOf("nope")).toMatchObject({ error: expect.stringMatching(/not usable/) });
    expect(feeWalletOf("0x00000000000000000000000000000000000000AA".replace("AA", "Aa"))).toMatchObject({ error: expect.stringMatching(/not usable/) });
    expect(feeWalletOf(`0x${"0".repeat(40)}`)).toEqual({ error: "The fee wallet cannot be the zero address." });
    expect(feeWalletOf(FEE)).toEqual({ address: FEE });
    expect(feeWalletOf(TOKEN)).toMatchObject({ address: expect.stringMatching(/^0x/i) });
  });
});

describe("launch for you", () => {
  it("waits on a key, and a malformed one is no key", async () => {
    for (const key of [null, "0x12"]) {
      const s = make(chain(), undefined, null, key);
      expect(s.address).toBeNull();
      expect(await s.launch("launch x", undefined, "1.1.1.1")).toMatchObject({ ok: false, status: 503 });
    }
    expect(make(chain()).address).toBe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
  });

  it("launches, then hands the creator fee to the wallet named", async () => {
    const rpc = chain();
    const ledger = memory();
    const r = await make(rpc, undefined, ledger).launch("launch Blue Cat $BCAT with ETH", FEE, "1.1.1.1");
    expect(r).toMatchObject({ ok: true, token: TOKEN, feeRecipient: FEE, feeToTreasury: false, launchTx: "0xaaa", recipientTx: "0xbbb", block: 16 });
    expect(r.ok && r.summary).toMatch(/goes to 0x0000/);
    expect(rpc.asked.filter((m) => m === "eth_sendRawTransaction")).toHaveLength(2);
    expect(JSON.parse(ledger.saved[0]!)).toMatchObject({ day: "2026-12-02", total: 1 });
  });

  it("sends the fee to the treasury when no wallet is named, and refuses when there is no treasury", async () => {
    const r = await make(chain()).launch("launch x", undefined, "1.1.1.1");
    expect(r).toMatchObject({ ok: true, feeRecipient: TREASURY, feeToTreasury: true });
    expect(r.ok && r.summary).toMatch(/treasury/);
    (CONTRACTS as { treasury: string | null }).treasury = null;
    expect(await make(chain()).launch("launch x", undefined, "1.1.1.1")).toMatchObject({ ok: false, status: 503 });
  });

  it("refuses a bad fee wallet, a command that is not a plain launch, and a first buy", async () => {
    expect(await make(chain()).launch("launch x", "nope", "ip")).toMatchObject({ ok: false, status: 400 });
    expect(await make(chain(), async () => ({ ok: false, summary: "s", error: "bad" }) as Built).launch("x", FEE, "ip")).toEqual({ ok: false, status: 400, error: "bad" });
    expect(await make(chain(), async () => ({ ok: false, summary: "only summary" }) as Built).launch("x", FEE, "ip")).toEqual({ ok: false, status: 400, error: "only summary" });
    expect(await make(chain(), async () => launchResult({ kind: "swap" })).launch("x", FEE, "ip")).toMatchObject({ status: 400, error: expect.stringMatching(/only launches/) });
    expect(await make(chain(), async () => ({ ok: true, kind: "launch", summary: "" }) as Built).launch("x", FEE, "ip")).toMatchObject({ status: 400, error: expect.stringMatching(/only launches/) });
    expect(await make(chain(), async () => launchResult({}, { firstBuyRaw: "5" })).launch("x", FEE, "ip")).toMatchObject({ status: 400, error: expect.stringMatching(/first buy/) });
    const valued = launchResult();
    expect(await make(chain(), async () => ({ ...valued, transactions: [{ ...valued.transactions![0]!, value: "0x1" }] })).launch("x", FEE, "ip")).toMatchObject({ status: 400 });
  });

  it("counts a day's launches per fee wallet, per connection and in all, and starts a new day afresh", async () => {
    const run = async (ledgerText: string | null, fee?: string) => make(chain(), undefined, memory(ledgerText)).launch("launch x", fee, "ip");
    const full = JSON.stringify({ day: "2026-12-02", total: SPONSOR_LIMITS.perDay, keys: {} });
    expect(await run(full, FEE)).toMatchObject({ status: 429, error: expect.stringMatching(/50 launches today/) });
    // fill one key by running the limit through one ledger
    const ledger = memory();
    let text: string | null = null;
    const counting: Store = { load: async () => text, save: async (t) => void (text = t, ledger.saved.push(t)) };
    for (let i = 0; i < SPONSOR_LIMITS.perKey; i++) expect((await make(chain(), undefined, counting).launch("launch x", FEE, "ip")).ok).toBe(true);
    expect(await make(chain(), undefined, counting).launch("launch x", FEE, "ip")).toMatchObject({ status: 429, error: expect.stringMatching(/per fee wallet/) });
    for (let i = 0; i < SPONSOR_LIMITS.perKey; i++) await make(chain(), undefined, counting).launch("launch x", undefined, "ip");
    expect(await make(chain(), undefined, counting).launch("launch x", undefined, "ip")).toMatchObject({ status: 429, error: expect.stringMatching(/per connection/) });
    // yesterday's ledger and an unreadable one are a new day
    expect((await run(JSON.stringify({ day: "2026-12-01", total: 999, keys: {} }), FEE)).ok).toBe(true);
    expect((await run("{not json", FEE)).ok).toBe(true);
    expect((await run(JSON.stringify(null), FEE)).ok).toBe(true);
    expect(JSON.stringify(ledger.saved)).not.toContain("ip");
    expect(LEDGER_PATH).toBe("sponsor/ledger.json");
  });

  it("stops before signing when the launch wallet is low on gas", async () => {
    const rpc = chain({ eth_getBalance: ["0x1"] });
    expect(await make(rpc).launch("launch x", FEE, "ip")).toMatchObject({ status: 503, error: expect.stringMatching(/out of gas/) });
    expect(rpc.asked).not.toContain("eth_sendRawTransaction");
  });

  it("stops at a revert, at a launch that made no coin, and says where the fees are when the hand-over fails", async () => {
    const reverted = chain({ eth_getTransactionReceipt: [{ status: "0x0", blockNumber: "0x1", logs: [] }] });
    expect(await make(reverted).launch("launch x", FEE, "ip")).toMatchObject({ status: 502, error: expect.stringMatching(/reverted on Base/) });
    expect(reverted.asked.filter((m) => m === "eth_sendRawTransaction")).toHaveLength(1);
    const noCoin = chain({ eth_getTransactionReceipt: [{ status: "0x1", blockNumber: "0x1", logs: [{ address: FEE }] }] });
    expect(await make(noCoin).launch("launch x", FEE, "ip")).toMatchObject({ status: 502, error: expect.stringMatching(/did not create/) });
    const handOver = chain({ eth_getTransactionReceipt: [{ status: "0x1", blockNumber: "0x1", logs: [{ address: TOKEN }] }, { status: "0x0", blockNumber: "0x2", logs: [] }] });
    expect(await make(handOver).launch("launch x", FEE, "ip")).toMatchObject({ status: 502, error: expect.stringMatching(/stay with the launch wallet/) });
  });

  it("calls a receipt that never comes 'still pending', reads through a failed receipt read, and turns a refusal into words", async () => {
    const slow = chain({ eth_getTransactionReceipt: [new Error("down"), null] });
    expect(await make(slow).launch("launch x", FEE, "ip")).toMatchObject({ status: 502, error: expect.stringMatching(/still pending after a minute, not failed/) });
    const refused = chain({ eth_estimateGas: [new Error("execution reverted")] });
    expect(await make(refused).launch("launch x", FEE, "ip")).toMatchObject({ status: 502, error: expect.stringMatching(/execution reverted/) });
  });

  it("runs one launch at a time, so two never race for a nonce", async () => {
    const s = make(chain({ eth_sendRawTransaction: ["0x1", "0x2", "0x3", "0x4"], eth_getTransactionReceipt: [{ status: "0x1", blockNumber: "0x1", logs: [{ address: TOKEN }] }] }));
    const [a, b] = await Promise.all([s.launch("launch x", FEE, "ip"), s.launch("launch y", FEE, "ip")]);
    expect([a, b].map((r) => r.ok && r.launchTx)).toEqual(["0x1", "0x3"]);
  });
});

describe("POST /api/launch", () => {
  const handler = sponsorHandler(make(chain()));
  const post = (body: string, headers: Record<string, string> = {}) => handler(new Request("https://x/api/launch", { method: "POST", body, headers }));

  it("answers a launch, a refusal with its status, and a bad request", async () => {
    expect((await handler(new Request("https://x/api/launch", { method: "OPTIONS" }))).status).toBe(204);
    expect((await handler(new Request("https://x/api/launch"))).status).toBe(405);
    expect((await post("{bad")).status).toBe(400);
    expect((await post(JSON.stringify({ nope: 1 }))).status).toBe(400);
    const ok = await post(JSON.stringify({ command: "launch x", feeWallet: FEE }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ ok: true, token: TOKEN });
    expect((await post(JSON.stringify({ command: "launch x", feeWallet: "nope" }))).status).toBe(400);
    expect((await post(JSON.stringify({ command: "launch x", feeWallet: 7 }))).status).toBe(200);
  });

  it("reads the client from the forwarding headers", () => {
    expect(clientIp(new Request("https://x", { headers: { "x-forwarded-for": "9.9.9.9, 1.1.1.1" } }))).toBe("9.9.9.9");
    expect(clientIp(new Request("https://x", { headers: { "x-real-ip": "8.8.8.8" } }))).toBe("8.8.8.8");
    expect(clientIp(new Request("https://x"))).toBe("unknown");
  });
});

describe("the launch wallet's chain", () => {
  it("moves on for an outage, never for the chain's own refusal", async () => {
    const calls: string[] = [];
    const f = (answers: (Response | Error)[]) =>
      (async (url: string) => {
        calls.push(url);
        const a = answers.shift()!;
        if (a instanceof Error) throw a;
        return a;
      }) as unknown as typeof fetch;
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    expect(await sponsorRpc(["a", "b"], f([json({}, 429), json({ result: "0x1" })]))("eth_chainId", [])).toBe("0x1");
    expect(calls).toEqual(["a", "b"]);
    await expect(sponsorRpc(["a", "b"], f([json({ error: { message: "nonce too low" } })]))("x", [])).rejects.toThrow("nonce too low");
    await expect(sponsorRpc(["a"], f([json({ error: {} })]))("x", [])).rejects.toThrow("refused");
    await expect(sponsorRpc(["a", "b"], f([new Error("down"), new Error("gone")]))("x", [])).rejects.toThrow("gone");
    await expect(sponsorRpc([], f([]))("x", [])).rejects.toThrow("Base could not be reached.");
    expect(typeof sponsorRpc(["a"])).toBe("function");
  });
});

describe("the real clock", () => {
  it("waits a second between receipt reads when no sleep is given", async () => {
    const rpc = chain({ eth_getTransactionReceipt: [null, { status: "0x1", blockNumber: "0x1", logs: [{ address: TOKEN }] }] });
    const s = sponsor({ key: KEY, rpc, ledger: null, build: (async () => launchResult()) as never });
    expect((await s.launch("launch x", FEE, "ip")).ok).toBe(true);
  }, 5000);
});

describe("a missing blob", () => {
  it("is read by the SDK's class name or its message, not only by `name`", async () => {
    const { isNotFound } = await import("@/server/indexStore");
    const BlobNotFoundError = class extends Error {};
    expect(isNotFound(new BlobNotFoundError("x"))).toBe(true);
    expect(isNotFound(new Error("The requested blob does not exist"))).toBe(true);
    expect(isNotFound(Object.assign(new Error("x"), { name: "BlobNotFoundError" }))).toBe(true);
    expect(isNotFound(new Error("network down"))).toBe(false);
    expect(isNotFound(null)).toBe(false);
  });
});
