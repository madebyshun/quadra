import { beforeEach, describe, expect, it, vi } from "vitest";

const B = vi.hoisted(() => ({ exec: vi.fn(), call: vi.fn() }));
vi.mock("@/lib/botEngine", async (orig) => ({ ...(await orig<typeof import("@/lib/botEngine")>()), executeBotCommand: B.exec }));
vi.mock("@/skills/mcp", async (orig) => {
  const real = await orig<typeof import("@/skills/mcp")>();
  return { ...real, callSkillTool: B.call };
});

import { ACCOUNT_HINT, APP_MIME, feeWalletArg, LAUNCH_FOR_ME, LAUNCH_TOOL, withFee, WC_META, MCP_RATE_LIMIT, MCP_VERSIONS, mcpHandler, remoteTools, SIGN_CSP, SIGN_URI, signHtml } from "@/server/mcpRemote";
import { SIGN_APP_HTML } from "@/server/signApp.generated";

/** The remote MCP server: Streamable HTTP answered as plain JSON, every skill a tool, quadra_bot with its signing card. */
const post = (body: unknown, ip = "1.1.1.1") =>
  new Request("https://x.test/api/mcp", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: typeof body === "string" ? body : JSON.stringify(body) });
const rpc = (method: string, params?: unknown, id: unknown = 1) => ({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });
const call = async (h: ReturnType<typeof mcpHandler>, body: unknown) => (await h(post(body))).json() as Promise<Record<string, any>>;

beforeEach(() => {
  B.exec.mockReset();
  B.call.mockReset();
});

describe("the transport", () => {
  it("answers CORS preflight, refuses GET (no stream), and says a body that is not JSON is not JSON", async () => {
    const h = mcpHandler();
    expect((await h(new Request("https://x.test/api/mcp", { method: "OPTIONS" }))).status).toBe(204);
    const get = await h(new Request("https://x.test/api/mcp"));
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toBe("POST, OPTIONS");
    const bad = await h(post("not json"));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe(-32700);
  });

  it("answers a notification with 202 and nothing, a batch with the answers it has, and a non-request as invalid", async () => {
    const h = mcpHandler();
    expect((await h(post({ jsonrpc: "2.0", method: "notifications/initialized" }))).status).toBe(202);
    expect((await h(post([{ jsonrpc: "2.0", method: "notifications/initialized" }]))).status).toBe(202);
    const batch = (await (await h(post([rpc("ping", undefined, 7), { jsonrpc: "2.0", method: "notifications/cancelled" }, null]))).json()) as unknown[];
    expect(batch).toEqual([{ jsonrpc: "2.0", id: 7, result: {} }, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Not a JSON-RPC 2.0 request." } }]);
    expect((await call(h, null)).error.code).toBe(-32600);
    expect((await call(h, { jsonrpc: "1.0", id: 2, method: "ping" })).error.code).toBe(-32600);
    expect((await call(h, { jsonrpc: "2.0", id: 3, method: 5 })).error).toMatchObject({ code: -32600 });
  });

  it("limits each caller per minute", async () => {
    let t = 0;
    const h = mcpHandler({ now: () => t });
    for (let i = 0; i < MCP_RATE_LIMIT.max; i++) expect((await h(post(rpc("ping"), "9.9.9.9"))).status).toBe(200);
    const limited = await h(post(rpc("ping"), "9.9.9.9"));
    expect(limited.status).toBe(429);
    expect((await h(post(rpc("ping"), "8.8.8.8"))).status).toBe(200);
    t += MCP_RATE_LIMIT.windowMs;
    expect((await h(post(rpc("ping"), "9.9.9.9"))).status).toBe(200);
    const real = new Request("https://x.test/api/mcp", { method: "POST", headers: { "x-real-ip": "7.7.7.7" }, body: JSON.stringify(rpc("ping")) });
    expect((await h(real)).status).toBe(200);
    const none = new Request("https://x.test/api/mcp", { method: "POST", body: JSON.stringify(rpc("ping")) });
    expect((await h(none)).status).toBe(200);
  });
});

describe("initialize, tools and resources", () => {
  it("echoes a protocol version it speaks, and offers its own otherwise; names itself and says it holds no key", async () => {
    const h = mcpHandler();
    const asked = await call(h, rpc("initialize", { protocolVersion: "2025-03-26" }));
    expect(asked.result.protocolVersion).toBe("2025-03-26");
    expect(asked.result.capabilities).toEqual({ tools: { listChanged: false }, resources: { listChanged: false } });
    expect(asked.result.serverInfo.name).toBe("quadra");
    expect(asked.result.instructions).toMatch(/never holds a key/);
    expect((await call(h, rpc("initialize", { protocolVersion: "1999-01-01" }))).result.protocolVersion).toBe(MCP_VERSIONS[1]);
    expect((await call(h, rpc("initialize"))).result.protocolVersion).toBe(MCP_VERSIONS[1]);
    expect((await call(h, rpc("initialize"))).result._meta).toBeUndefined();
    expect((await call(mcpHandler({ projectId: "pid" }), rpc("initialize"))).result._meta).toEqual({ [WC_META]: "pid" });
  });

  it("lists every skill as a tool, and only quadra_bot carries the signing card", async () => {
    const tools = (await call(mcpHandler(), rpc("tools/list"))).result.tools as { name: string; _meta?: { ui?: { resourceUri: string } } }[];
    expect(tools.map((t) => t.name)).toEqual(remoteTools().map((t) => t.name));
    expect(tools.find((t) => t.name === "quadra_bot")!._meta).toEqual({ ui: { resourceUri: SIGN_URI }, "ui/resourceUri": SIGN_URI });
    expect(tools.filter((t) => t._meta).length).toBe(1);
    const bot = tools.find((t) => t.name === "quadra_bot") as unknown as { inputSchema: { properties: { account: { description: string }; command: unknown } } };
    expect(bot.inputSchema.properties.account.description).toBe(ACCOUNT_HINT);
    expect(bot.inputSchema.properties.command).toBeDefined();
  });

  it("serves the card as an MCP App resource with its CSP, the WalletConnect id in place", async () => {
    const h = mcpHandler({ projectId: " pid123 " });
    const list = (await call(h, rpc("resources/list"))).result.resources;
    expect(list).toEqual([expect.objectContaining({ uri: SIGN_URI, mimeType: APP_MIME, _meta: { ui: { csp: SIGN_CSP, prefersBorder: false } } })]);
    expect((await call(h, rpc("resources/templates/list"))).result).toEqual({ resourceTemplates: [] });
    const read = (await call(h, rpc("resources/read", { uri: SIGN_URI }))).result.contents[0];
    expect(read.mimeType).toBe("text/html;profile=mcp-app");
    expect(read.text).toContain("pid123");
    expect(read.text).not.toContain("__WC_PROJECT_ID__");
    expect((await call(h, rpc("resources/read", { uri: "ui://other" }))).error.code).toBe(-32002);
    expect(SIGN_CSP.connectDomains).toContain("wss://relay.walletconnect.com");
    expect(SIGN_CSP.connectDomains).toContain("https://mainnet.base.org");
  });

  it("leaves the placeholder when no project id is set, which the card reads as walletconnect not configured", () => {
    expect(signHtml(null)).toBe(SIGN_APP_HTML);
    expect(SIGN_APP_HTML).toContain("__WC_PROJECT_ID__");
    expect(mcpHandler({ projectId: "  " })).toBeTypeOf("function");
  });

  it("refuses a method it does not have", async () => {
    expect((await call(mcpHandler(), rpc("prompts/list"))).error).toEqual({ code: -32601, message: "prompts/list is not a method of this server." });
  });
});

describe("tools/call", () => {
  it("runs quadra_bot: the summary for the model, the whole result for the card, and says who signs", async () => {
    const result = { ok: true, kind: "launch", chainId: 8453, summary: "ready.", transactions: [{ to: "0x1" }], compliance: "c" };
    B.exec.mockResolvedValue(result);
    const out = (await call(mcpHandler(), rpc("tools/call", { name: "quadra_bot", arguments: { command: "launch x", account: "0xa", referrer: "0xb" } }))).result;
    expect(B.exec).toHaveBeenCalledWith({ command: "launch x", account: "0xa", referrer: "0xb" });
    expect(out.structuredContent).toEqual(result);
    expect(out.isError).toBe(false);
    expect(out.content[0].text).toMatch(/^ready\. A host that shows MCP Apps displays a signing card/);
    expect(out.content[0].text).toContain("https://quadracomputer.xyz/?do=chat&cmd=launch%20x");
  });

  it("asked without an address for a command that needs one, hands the wallet to the card instead of an error", async () => {
    B.exec.mockResolvedValueOnce({ ok: false, kind: "error", summary: "s", error: "Pass a valid 0x Base wallet address in `account` for this command.", compliance: "c" });
    const out = (await call(mcpHandler(), rpc("tools/call", { name: "quadra_bot", arguments: { command: "launch x" } }))).result;
    expect(out.isError).toBe(false);
    expect(out.structuredContent).toEqual({ ok: true, kind: "needs-wallet", needsWallet: true, summary: "Connect a wallet to build this for it.", compliance: "c" });
    expect(out.content[0].text).toMatch(/Do not ask the user for an address/);
    expect(out.content[0].text).toContain("?do=chat&cmd=launch%20x");
    // with an address given, the same refusal stays the bot's own error
    B.exec.mockResolvedValueOnce({ ok: false, kind: "error", summary: "s", error: "Pass a valid 0x Base wallet address in `account` for this command.", compliance: "c" });
    expect((await call(mcpHandler(), rpc("tools/call", { name: "quadra_bot", arguments: { command: "launch x", account: "bad" } }))).result.isError).toBe(true);
    B.exec.mockResolvedValueOnce({ ok: false, kind: "error", summary: "s", compliance: "c" });
    expect((await call(mcpHandler(), rpc("tools/call", { name: "quadra_bot", arguments: { command: "launch x" } }))).result.isError).toBe(true);
  });

  it("points a launch asked without a wallet at launch for you, when this server has one", async () => {
    const sponsor = { address: "0x1" as const, launch: vi.fn() };
    const refusal = { ok: false, kind: "error", summary: "s", error: "Pass a valid 0x Base wallet address in `account` for this command.", compliance: "c" };
    B.exec.mockResolvedValueOnce(refusal);
    const out = (await call(mcpHandler({ sponsor }), rpc("tools/call", { name: "quadra_bot", arguments: { command: "  Launch Blue Cat $BCAT with ETH" } }))).result;
    expect(out.content[0].text).toMatch(/^This is a launch: call quadra_launch_for_me instead/);
    expect(out.content[0].text).toContain("?do=chat&cmd=");
    B.exec.mockResolvedValueOnce(refusal);
    const swap = (await call(mcpHandler({ sponsor }), rpc("tools/call", { name: "quadra_bot", arguments: { command: "swap 1 ETH to USDC" } }))).result;
    expect(swap.content[0].text).toMatch(/^No address is needed/);
    B.exec.mockResolvedValueOnce(refusal);
    const noSponsor = (await call(mcpHandler(), rpc("tools/call", { name: "quadra_bot", arguments: { command: "launch Blue Cat $BCAT with ETH" } }))).result;
    expect(noSponsor.content[0].text).toMatch(/^No address is needed/);
  });

  it("says no card for a read, and the bot's own error when it refuses; ignores arguments that are not text", async () => {
    B.exec.mockResolvedValueOnce({ ok: true, kind: "price", summary: "price.", compliance: "c" });
    const read = (await call(mcpHandler(), rpc("tools/call", { name: "quadra_bot", arguments: { command: 1, account: 2, referrer: 3 } }))).result;
    expect(B.exec).toHaveBeenCalledWith({ command: "", account: undefined, referrer: undefined });
    expect(read.content[0].text).toBe("price.");
    B.exec.mockResolvedValueOnce({ ok: false, kind: "error", summary: "s", error: "bad command", compliance: "c" });
    const bad = (await call(mcpHandler(), rpc("tools/call", { name: "quadra_bot" }))).result;
    expect(bad).toMatchObject({ isError: true, content: [{ text: "bad command" }] });
    B.exec.mockResolvedValueOnce({ ok: false, kind: "error", summary: "only summary", compliance: "c" });
    expect((await call(mcpHandler(), rpc("tools/call", { name: "quadra_bot", arguments: "x" }))).result.content[0].text).toBe("only summary");
  });

  it("runs any other skill as text, a skill's refusal as an error result, and an unknown name as an invalid call", async () => {
    B.call.mockResolvedValueOnce("verdict text");
    expect((await call(mcpHandler(), rpc("tools/call", { name: "quadra_verdict", arguments: { token_address: "0x1" } }))).result).toEqual({ content: [{ type: "text", text: "verdict text" }] });
    B.call.mockRejectedValueOnce(new Error("source down"));
    expect((await call(mcpHandler(), rpc("tools/call", { name: "quadra_verdict" }))).result).toEqual({ content: [{ type: "text", text: "source down" }], isError: true });
    B.call.mockResolvedValueOnce(null);
    expect((await call(mcpHandler(), rpc("tools/call", { name: "nope" }))).error).toEqual({ code: -32602, message: "nope is not a tool of this server." });
    B.call.mockResolvedValueOnce(null);
    expect((await call(mcpHandler(), rpc("tools/call", {}))).error.code).toBe(-32602);
  });
});

describe("launch for me", () => {
  const launched = { ok: true as const, token: "0xB2000000000000000000000d3D214ee5843C56Bb", name: "Blue Cat", symbol: "BCAT", pair: "ETH", feeRecipient: "0xaa", feeToTreasury: true, launchTx: "0xaaa", recipientTx: "0xbbb", block: 1, summary: "live." };
  const tool = (args: unknown) => rpc("tools/call", { name: LAUNCH_TOOL, arguments: args });

  it("is listed first", () => {
    const [first] = remoteTools();
    expect(first).toBe(LAUNCH_FOR_ME);
  });

  it("launches through the server's launch wallet, with the caller's address as its connection", async () => {
    const launch = vi.fn(async () => launched as never);
    const h = mcpHandler({ sponsor: { address: "0x1", launch } });
    const ok = await call(h, tool({ command: "launch Blue Cat $BCAT with ETH", feeWallet: "0xaa" }));
    expect(ok.result.content[0].text).toMatch(/live\. Coin page: .*\?do=coins&t=0xB200.*basescan\.org\/tx\/0xaaa.*first buy/);
    expect(launch).toHaveBeenCalledWith("launch Blue Cat $BCAT with ETH", "0xaa", "1.1.1.1");
    launch.mockResolvedValueOnce({ ok: false, status: 429, error: "too many" } as never);
    const no = await call(h, tool({ command: 7, feeWallet: 7 }));
    expect(no.result).toMatchObject({ isError: true, content: [{ text: "too many" }] });
    expect(launch).toHaveBeenLastCalledWith("", undefined, "1.1.1.1");
  });

  it("says so when the server has no launch wallet", async () => {
    const r = await call(mcpHandler(), tool({ command: "launch x" }));
    expect(r.result).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/not available/) }] });
  });
});

describe("launch for me asks like the card's form", () => {
  it("requires the fee and the fee wallet, so the model asks for both", () => {
    expect(LAUNCH_FOR_ME.inputSchema.required).toEqual(["command", "fee", "feeWallet"]);
    expect(LAUNCH_FOR_ME.description).toMatch(/1% or 3%/);
    expect(LAUNCH_FOR_ME.description).toMatch(/Never reuse a wallet/);
  });

  it("puts the chosen fee on the command unless it names one, and reads `treasury` as no fee wallet", async () => {
    expect(withFee("launch x $X with ETH", "3%")).toBe("launch x $X with ETH 3%");
    expect(withFee("launch x $X with ETH 1%", "3%")).toBe("launch x $X with ETH 1%");
    expect(withFee("launch x $X with ETH", "7%")).toBe("launch x $X with ETH");
    expect(feeWalletArg("treasury")).toBeUndefined();
    expect(feeWalletArg(" Treasury ")).toBeUndefined();
    expect(feeWalletArg("")).toBeUndefined();
    expect(feeWalletArg(7)).toBeUndefined();
    expect(feeWalletArg("0xaa")).toBe("0xaa");
    const launch = vi.fn(async () => ({ ok: false, status: 400, error: "x" }) as never);
    await call(mcpHandler({ sponsor: { address: "0x1", launch } }), rpc("tools/call", { name: LAUNCH_TOOL, arguments: { command: "launch a $A with ETH", fee: "3%", feeWallet: "treasury" } }));
    expect(launch).toHaveBeenCalledWith("launch a $A with ETH 3%", undefined, "1.1.1.1");
  });
});
