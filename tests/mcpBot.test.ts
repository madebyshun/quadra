import { describe, expect, it, vi } from "vitest";

const exec = vi.hoisted(() => vi.fn());
vi.mock("@/lib/botEngine", async (orig) => ({ ...(await orig<typeof import("@/lib/botEngine")>()), executeBotCommand: exec }));

import { callSkillTool } from "@/skills/mcp";

describe("the quadra_bot tool", () => {
  it("passes the command, account and referrer through and answers with the JSON", async () => {
    exec.mockResolvedValue({ ok: true, summary: "s" });
    const out = await callSkillTool("quadra_bot", { command: "help", account: "0xa", referrer: "0xb" });
    expect(JSON.parse(out!)).toEqual({ ok: true, summary: "s" });
    expect(exec).toHaveBeenCalledWith({ command: "help", account: "0xa", referrer: "0xb" });
  });
  it("sends an empty command and no account when the input is not text", async () => {
    exec.mockResolvedValue({ ok: true, summary: "s" });
    await callSkillTool("quadra_bot", { command: 5, account: 1, referrer: 2 });
    expect(exec).toHaveBeenLastCalledWith({ command: "", account: undefined, referrer: undefined });
  });
  it("throws the bot's own sentence when it refuses, its summary when it gave no error", async () => {
    exec.mockResolvedValue({ ok: false, error: "bad command", summary: "x" });
    await expect(callSkillTool("quadra_bot", { command: "x" })).rejects.toThrow("bad command");
    exec.mockResolvedValue({ ok: false, summary: "only a summary" });
    await expect(callSkillTool("quadra_bot", { command: "x" })).rejects.toThrow("only a summary");
  });
});
