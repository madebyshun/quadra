// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import { asSent, cdpFrom, indexerRpc, routes } from "@/server/vercel";

/** The production server's wiring: the CDP key from the function's environment, both halves or none. */
describe("the production routes", () => {
  it("takes the CDP key only when both halves are set", () => {
    expect(cdpFrom({})).toBeNull();
    expect(cdpFrom({ CDP_API_KEY_ID: "id" })).toBeNull();
    expect(cdpFrom({ CDP_API_KEY_SECRET: "s" })).toBeNull();
    expect(cdpFrom({ CDP_API_KEY_ID: "id", CDP_API_KEY_SECRET: "s" })).toEqual({ keyId: "id", secret: "s" });
  });

  it("serves stocks, charts and the paid API — the paid one a named 503 without a key", async () => {
    const never = (() => Promise.reject(new Error("must not be called"))) as unknown as typeof fetch;
    const r = routes({}, never);
    expect((await r.stocks(new Request("https://x/api/stocks/base"))).status).toBe(403);
    expect((await r.charts(new Request("https://x/api/charts/ohlcv"))).status).toBe(403);
    expect((await r.logo(new Request("https://x/api/logo/0x6F18277E5566090Ad8Ab35e401ce9155739BFb07"))).status).toBe(403);
    expect((await r.explain(new Request("https://x/api/explain", { method: "POST", headers: { "x-quadra": "1" } }))).status).toBe(503);
    expect((await r.bot(new Request("https://x/api/bot"))).status).toBe(200);
    expect((await r.keycard(new Request("https://x/k/not-an-address"))).status).toBe(404);
    expect((await r.mcp(new Request("https://x/api/mcp", { method: "OPTIONS" }))).status).toBe(204);
    // launch for you waits on the launch wallet's key, and says so before reading anything
    const launch = await r.launch(new Request("https://x/api/launch", { method: "POST", body: JSON.stringify({ command: "launch x", feeWallet: "nope" }) }));
    expect(launch.status).toBe(503);
    expect(await launch.text()).toMatch(/LAUNCHER_PRIVATE_KEY/);
    const keyedLaunch = routes({ LAUNCHER_PRIVATE_KEY: "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80", BASE_RPC_URL: "https://rpc.test", BLOB_STORE_ID: "s" }, never, { head: async () => Promise.reject(new Error("x")), get: async () => null, put: async () => {} });
    expect((await keyedLaunch.launch(new Request("https://x/api/launch", { method: "POST", body: JSON.stringify({ command: "launch x", feeWallet: "nope" }) }))).status).toBe(400);
    // flow keeps its trades in the Blob store: without one it says so; with one that cannot be read, that
    expect((await r.flow(new Request("https://x/api/flow/trades"))).status).toBe(503);
    expect((await keyedLaunch.flow(new Request("https://x/api/flow/trades"))).status).toBe(502);
    const paid = await r.skills(new Request("https://x/api/skills/verdict?arg=0x1"));
    expect(paid.status).toBe(503);
    expect(await paid.text()).toMatch(/CDP_API_KEY_ID/);
    // with a key, the paid API answers 402 (asks to be paid), never 503
    const keyed = routes({ CDP_API_KEY_ID: "id", CDP_API_KEY_SECRET: "s" }, never);
    expect((await keyed.skills(new Request("https://x/api/skills/verdict?arg=0xb200000000000000000000d096efba9896ab0816"))).status).toBe(402);
  });
});

describe("the launchpad index and its cron, in production", () => {
  const never = (() => Promise.reject(new Error("must not be called"))) as unknown as typeof fetch;
  const absent = async () => { throw Object.assign(new Error("not found"), { name: "BlobNotFoundError" }); };
  const blob = { head: absent, get: async () => null, put: async () => undefined };

  it("is a named 503 without a Blob store", async () => {
    const res = await routes({}, never, blob).launchpad(new Request("https://x/api/launchpad/coins", { headers: { "x-quadra": "1" } }));
    expect(res.status).toBe(503);
    expect(await res.text()).toMatch(/BLOB_READ_WRITE_TOKEN/);
    expect((await routes({ BLOB_READ_WRITE_TOKEN: "t" }, never, null).launchpad(new Request("https://x/api/launchpad/coins"))).status).toBe(503);
  });

  it("takes a store connected through Vercel's OIDC (a store id, no token), and passes no token then", async () => {
    const seen: unknown[] = [];
    const watching = { head: async (_: string, o: unknown) => (seen.push(o), absent()), get: async () => null, put: async () => undefined };
    const rpc = async () => Promise.reject(new Error("node down"));
    const res = await routes({ BLOB_STORE_ID: "store_1" }, never, watching, { rpc }).launchpad(new Request("https://x/api/launchpad/coins", { headers: { "x-quadra": "1" } }));
    expect(res.status).toBe(502);
    expect(seen).toEqual([{}]);
  });

  it("reads the stored index with the store's token, public when the owner says so", async () => {
    const seen: unknown[] = [];
    const watching = {
      head: async (_: string, o: unknown) => (seen.push(o), { url: "https://pub.blob.example/launchpad/index.json", etag: "e" }),
      get: async (_: string, o: unknown) => (seen.push(o), null),
      put: async () => undefined,
    };
    const rpc = async () => Promise.reject(new Error("node down"));
    const r = routes({ BLOB_READ_WRITE_TOKEN: "tok", BLOB_ACCESS: "public" }, never, watching, { rpc });
    const res = await r.launchpad(new Request("https://x/api/launchpad/coins", { headers: { "x-quadra": "1" } }));
    expect(res.status).toBe(502);
    expect(seen).toEqual([{ token: "tok" }, { access: "public", useCache: false, token: "tok" }]);
  });

  it("runs the cron's step only for Vercel Cron when a secret is set, and as the index's own request", async () => {
    const rpc = async () => Promise.reject(new Error("node down"));
    const r = routes({ BLOB_READ_WRITE_TOKEN: "tok", CRON_SECRET: "s" }, never, blob, { rpc });
    expect((await r.cron(new Request("https://x/api/cron/index"))).status).toBe(401);
    expect((await r.cron(new Request("https://x/api/cron/index", { headers: { authorization: "Bearer s" } }))).status).toBe(502);
    // without a secret set, the cron route runs for anyone (Vercel sends it only when CRON_SECRET exists)
    expect((await routes({}, never, blob).cron(new Request("https://x/api/cron/index"))).status).toBe(503);
  });
});

describe("the indexer's own RPC", () => {
  it("is used only for an https BASE_RPC_URL, and is asked before the public endpoints", async () => {
    expect(indexerRpc({})).toBeUndefined();
    expect(indexerRpc({ BASE_RPC_URL: "http://plain" })).toBeUndefined();
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => (asked.push(url), new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x10" }), { headers: { "content-type": "application/json" } })));
    try {
      expect(await indexerRpc({ BASE_RPC_URL: "https://base.example/key" })!("eth_blockNumber", [])).toBe("0x10");
      expect(asked).toEqual(["https://base.example/key"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("takes the owner's RPC into the stored index", async () => {
    const blob = { head: async () => { throw Object.assign(new Error("not found"), { name: "BlobNotFoundError" }); }, get: async () => null, put: async () => undefined };
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => (asked.push(url), new Response("down", { status: 503 })));
    try {
      const r = routes({ BLOB_STORE_ID: "s", BASE_RPC_URL: "https://base.example/key" }, fetch, blob);
      expect((await r.cron(new Request("https://x/api/cron/index"))).status).toBe(502);
      expect(asked[0]).toBe("https://base.example/key");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("the request as the visitor sent it", () => {
  it("drops Vercel's own catch-all parameter, and keeps everything else — the 402's resource with it", async () => {
    const plain = new Request("https://x/api/skills/verdict?arg=1");
    expect(asSent(plain)).toBe(plain);
    expect(asSent(new Request("https://x/api/skills/verdict?arg=1&...path=verdict")).url).toBe("https://x/api/skills/verdict?arg=1");
    const never = (() => Promise.reject(new Error("must not be called"))) as unknown as typeof fetch;
    const keyed = routes({ CDP_API_KEY_ID: "id", CDP_API_KEY_SECRET: "s" }, never);
    const res = await keyed.skills(new Request("https://x/api/skills/verdict?arg=0xb200000000000000000000d096efba9896ab0816&...path=verdict"));
    expect(res.status).toBe(402);
    expect(JSON.stringify(await res.json())).not.toContain("...path");
  });

  it("wraps a wallet's year through Alchemy only with its key, and says what it waits on without one", async () => {
    const A = "0x2211d1D0020DAEA8039E46Cf1367962070d77DA9";
    const off = await routes({}, (() => Promise.reject(new Error("x"))) as unknown as typeof fetch).wrapped(new Request(`https://x/w/${A}.json`));
    expect(off.status).toBe(503);
    const asked: string[] = [];
    const down = (async (url: string) => (asked.push(new URL(url).host), new Response("{}", { status: 500 }))) as unknown as typeof fetch;
    const res = await routes({ ALCHEMY_API_KEY: "k" }, down).wrapped(new Request(`https://x/w/${A}.json`));
    expect(res.status).toBe(502);
    expect(asked).toContain("base-mainnet.g.alchemy.com");
  });
});
