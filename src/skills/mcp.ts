import { BRAND } from "@/brand";
import { executeBotCommand } from "@/lib/botEngine";
import { reportText, SKILLS } from "@/skills/index";
import type { Skill } from "@/skills/types";

/** The ticker without its "$", from the one brand file. */
const TK = BRAND.ticker.slice(1);

/**
 * Every skill as an MCP tool — the owner's decision of 2026-09-30: the MCP server offers all
 * the read-only skills, free, running on the user's own machine and reading the chain itself.
 *
 * This module is the ONE definition of those tools. `npm run build:mcp` bundles it (with the
 * skills it imports) into `tools/quadra-mcp/skills.mjs`, which the stdio server loads — so the
 * server runs under bare `node` with no build step on the user's machine, and an agent gets the
 * exact report a person sees in the Research window or the Terminal. `tests/mcp.test.ts` fails
 * when the checked-in bundle and this source disagree.
 *
 * Read-only by construction: a skill reads, and nothing here signs (hard rule 5).
 */

export type McpTool = {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: {
    readonly type: "object";
    readonly properties: Record<string, { readonly type: "string"; readonly description: string }>;
    readonly required: readonly string[];
    readonly additionalProperties: false;
  };
};

/** "address or name" → "address_or_name": an argument's name as a JSON property. */
export function argKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

const toolName = (s: Skill) => `${BRAND.slug}_${s.id}`;
const BOT_TOOL_NAME = `${BRAND.slug}_bot`;

const BOT_TOOL: McpTool = {
  name: BOT_TOOL_NAME,
  description:
    `Run any one-line quadra.bot command on Base (8453): launch a B20 coin paired with NVDAc/TSLAc/ETH, buy a 1-tx stock basket (0% basket fee), swap, send, check price/balance/Token Verdict, or collect 80% creator LP fees. Non-custodial: returns live JSON data or ready-to-sign unsigned EVM calldata (never holds keys).`,
  inputSchema: {
    type: "object",
    properties: {
      command: { type: "string", description: 'One-line command (e.g. "launch NVIDIA Cat $NVCAT with NVDAc 1%", "buy $20 NVDAc + TSLAc + AAPLc", "price ' + TK + '", "check ' + TK + '").' },
      account: { type: "string", description: "Optional 0x Base wallet address (required for balance, fees, launch, swap, basket, and %-based send)." },
      referrer: { type: "string", description: "Optional approved partner 0x address for the 5% LaunchFactoryV3 partner fee split." },
    },
    required: ["command"],
    additionalProperties: false,
  },
};

export function skillTools(skills: readonly Skill[] = SKILLS): McpTool[] {
  return [
    ...skills.map((s): McpTool => ({
      name: toolName(s),
      description: `${s.title}: ${s.summary} Read live from Base (8453). Returns the same report ${BRAND.name}'s Research window and Terminal show, with every source named; a value that could not be read is said so, never omitted.`,
      inputSchema: {
        type: "object",
        properties: Object.fromEntries(s.args.map((a) => [argKey(a.name), { type: "string", description: `${a.name} — ${a.hint}` }])),
        required: s.args.filter((a) => !a.optional).map((a) => argKey(a.name)),
        additionalProperties: false,
      },
    })),
    BOT_TOOL,
  ];
}

/**
 * Run the skill a tool names, with its arguments in the skill's own order. `null` when the name
 * is not a skill tool (the server's other tools answer it); a thrown sentence when the skill
 * refuses its input or a source is down — the server turns that into an MCP error result.
 */
export async function callSkillTool(name: string, input: Record<string, unknown>, skills: readonly Skill[] = SKILLS): Promise<string | null> {
  if (name === BOT_TOOL_NAME) {
    const command = typeof input.command === "string" ? input.command : "";
    const account = typeof input.account === "string" ? input.account : undefined;
    const referrer = typeof input.referrer === "string" ? input.referrer : undefined;
    const result = await executeBotCommand({ command, account, referrer });
    if (!result.ok) throw new Error(result.error ?? result.summary);
    return JSON.stringify(result, null, 2);
  }
  const skill = skills.find((s) => toolName(s) === name);
  if (!skill) return null;
  const args = skill.args.map((a) => {
    const v = input[argKey(a.name)];
    return typeof v === "string" ? v : v === undefined || v === null ? "" : String(v);
  });
  while (args.length > 0 && args.at(-1) === "") args.pop();
  return reportText(await skill.run(args));
}
