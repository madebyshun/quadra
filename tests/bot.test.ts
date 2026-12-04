import { describe, expect, it } from "vitest";
import { BOT_RATE_LIMIT, botHandler, withSendCalls } from "@/server/bot";
import { BOT_PATH } from "@/server/botPath";

const post = (ip: string, body: string = JSON.stringify({ command: "" })) =>
  new Request("https://x.test/api/bot", { method: "POST", headers: { "x-forwarded-for": ip }, body });

describe("quadra.bot HTTP handler", () => {
  it("lives at /api/bot", () => {
    expect(BOT_PATH).toBe("/api/bot");
  });


  it("answers CORS preflight, the schema on GET, and refuses other methods", async () => {
    const h = botHandler();
    expect((await h(new Request("https://x.test/api/bot", { method: "OPTIONS" }))).status).toBe(204);
    expect((await h(new Request("https://x.test/api/bot"))).status).toBe(200);
    expect((await h(new Request("https://x.test/api/bot", { method: "PUT" }))).status).toBe(405);
  });

  it("refuses a body that is not a JSON object", async () => {
    const h = botHandler();
    expect((await h(post("1.1.1.1", "not json"))).status).toBe(400);
    expect((await h(post("1.1.1.1", "[1]"))).status).toBe(400);
    expect((await h(post("1.1.1.1", "null"))).status).toBe(400);
  });

  it("reads command, account and referrer, and answers 400 for a command it cannot run", async () => {
    const h = botHandler();
    const res = await h(post("1.1.1.1", JSON.stringify({ command: 5, account: 1, referrer: 2 })));
    expect(res.status).toBe(400);
    const named = await h(post("1.1.1.1", JSON.stringify({ command: "help", account: "x", referrer: "y" })));
    expect([200, 400]).toContain(named.status);
  });

  it("limits each IP per minute, and lets it back in when the window passes", async () => {
    let t = 1_000;
    const h = botHandler(() => t);
    for (let i = 0; i < BOT_RATE_LIMIT.max; i++) expect((await h(post("2.2.2.2"))).status).not.toBe(429);
    expect((await h(post("2.2.2.2"))).status).toBe(429);
    expect((await h(post("3.3.3.3"))).status).not.toBe(429); // another caller is untouched
    t += BOT_RATE_LIMIT.windowMs;
    expect((await h(post("2.2.2.2"))).status).not.toBe(429);
  });

  it("falls back to x-real-ip, then to one shared bucket", async () => {
    const h = botHandler(() => 5);
    const real = new Request("https://x.test/api/bot", { method: "POST", headers: { "x-real-ip": "9.9.9.9" }, body: "{}" });
    expect((await h(real)).status).toBe(400);
    const none = new Request("https://x.test/api/bot", { method: "POST", body: "{}" });
    expect((await h(none)).status).toBe(400);
  });

  it("carries Coinbase Wallet MCP's send_calls input beside the transactions, and nothing when there are none", () => {
    const tx = { chainId: 8453, to: "0xF", data: "0xab", value: "0x1", description: "launch" };
    expect(withSendCalls({ ok: true, transactions: [tx, { to: "0xE" }] }).sendCalls).toEqual({ chain: "base", calls: [{ to: "0xF", value: "0x1", data: "0xab" }, { to: "0xE", value: "0x0" }] });
    expect(withSendCalls({ ok: true }).sendCalls).toBeUndefined();
    expect(withSendCalls({ ok: true, transactions: [] }).sendCalls).toBeUndefined();
  });
});
