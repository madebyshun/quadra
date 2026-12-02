/**
 * `quadra` in a terminal: type a line, scan a QR with your phone wallet, approve each call there.
 *
 *   quadra launch BlueCat $BCAT with eth     quadra's launch wallet signs it for you: no qr, no signature
 *         [--fees 0x...]                     where the 80% creator fee goes (else the treasury)
 *         [--own-wallet]                     launch from your own wallet instead (qr, you are the creator)
 *   quadra <command>                         build, simulate, sign in your wallet, follow to the receipt
 *   quadra connect | whoami | disconnect     the WalletConnect session (kept in ~/.quadra)
 *   quadra mcp                               the same, as a local MCP server for Claude Code or Codex
 *
 * Bundled to tools/quadra-cli/quadra.mjs by `npm run build:cli`. No key lives here: the phone signs.
 */
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import QRCode from "qrcode";
import { BASE_ID, build, launchForMe, eth, type Io, refuse, rowsOf, short, signAll, simulate, SITE, type Step, stepLine, type Tx } from "./core";
import { type Wallet, openWallet, STORE_DIR, STORE_FILE } from "./wallet";

export const VERSION = "1.0.0";

// ── the terminal ──────────────────────────────────────────────────────────────────

const tty = process.stdout.isTTY;
const paint = (code: string) => (s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const cobalt = paint("38;5;27;1");
const dim = paint("2");
const ok = paint("32");
const bad = paint("31");
const warn = paint("33");
const out = (s = "") => process.stdout.write(`${s}\n`);

function head(path: string): void {
  out();
  out(cobalt(`  /quadra/${path}`));
  out(dim(`  ${"-".repeat(46)}`));
}

function table(rows: [string, string][]): void {
  const w = Math.max(0, ...rows.map(([k]) => k.length));
  for (const [k, v] of rows) out(`  ${dim(k.padEnd(w))}  ${v}`);
}

/**
 * MEASURED 2026-12-02 by the owner: a half-block QR of a WalletConnect uri did not scan from a terminal. The uri is
 * long, so the code is dense, and a terminal's line spacing opens gaps between half-block rows. So: the lowest error
 * correction (fewest modules), a full quiet zone, and the same code as a real PNG opened in its own window.
 */
async function qr(uri: string, mode: "terminal" | "utf8"): Promise<string> {
  return QRCode.toString(uri, mode === "terminal" ? { type: "terminal", small: true, margin: 2, errorCorrectionLevel: "L" } : { type: "utf8", margin: 2, errorCorrectionLevel: "L" });
}

/** The QR as a PNG in ~/.quadra, opened in the system's image viewer; null when nothing could show it. */
async function qrWindow(uri: string): Promise<string | null> {
  const file = join(STORE_DIR, "walletconnect-qr.png");
  try {
    mkdirSync(STORE_DIR, { recursive: true, mode: 0o700 });
    await QRCode.toFile(file, uri, { errorCorrectionLevel: "L", margin: 4, width: 640, color: { dark: "#000000", light: "#ffffff" } });
    const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
    spawn(opener, [file], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
    return file;
  } catch {
    return null;
  }
}

const io = (wallet: Wallet): Io => ({ fetch, wallet: wallet.request, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: Date.now });

function ask(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (a) => (rl.close(), resolve(/^y(es)?$/i.test(a.trim())))));
}

/** A wallet that is connected, pairing by QR in the terminal when it is not. */
async function connected(wallet: Wallet): Promise<string> {
  const known = wallet.account();
  if (known) return known;
  head("connect");
  out("  scan with any walletconnect wallet: metamask, rabby, rainbow, trust, coinbase wallet");
  const { uri, approved } = await wallet.pair();
  out(await qr(uri, "terminal"));
  const png = await qrWindow(uri);
  if (png) out(ok(`  the same qr is open in its own window, easier to scan: ${png}`));
  out(dim(`  or paste this into your wallet: ${uri}`));
  out(dim("  waiting for your wallet..."));
  const account = await approved;
  out(ok(`  connected ${account} (${wallet.peer() ?? "wallet"}) on base`));
  return account;
}

async function run(wallet: Wallet, command: string, yes: boolean): Promise<number> {
  const account = await connected(wallet);
  const r = await build(io(wallet), command, account);
  head(r.kind);
  if (!r.ok) {
    out(bad(`  ${r.error ?? r.summary}`));
    return 1;
  }
  out(`  ${r.summary}`);
  const rows = rowsOf(r);
  if (rows.length) {
    out();
    table(rows);
  }
  const txs: readonly Tx[] = r.transactions ?? [];
  if (txs.length === 0) return 0;
  const refusal = refuse(txs);
  if (refusal) {
    out(bad(`  ${refusal}`));
    return 1;
  }
  out();
  out(dim(`  ${txs.length} transaction${txs.length === 1 ? "" : "s"} to sign, from ${short(account)}`));
  txs.forEach((t, i) => out(`  ${i + 1}. ${t.description} ${dim(`to ${short(t.to)}, ${eth(t.value)}`)}`));
  const sim = await simulate(io(wallet), account, txs);
  out(sim.kind === "ok" ? ok("  simulated on base: every call succeeds") : sim.kind === "reverted" ? bad(`  ${sim.why}`) : warn(`  ${sim.why}`));
  if (sim.kind === "reverted") return 1;
  if (!yes && !(await ask(`  send to ${wallet.peer() ?? "your wallet"} to sign? [y/N] `))) {
    out(dim("  nothing was sent."));
    return 0;
  }
  let printed = "";
  const steps = await signAll(io(wallet), account, txs, (s) => {
    const line = s.map(stepLine).join("\n");
    if (line !== printed) {
      const changed = s.find((x, i) => stepLine(x, i) !== printed.split("\n")[i]);
      if (changed) {
        const i = s.indexOf(changed);
        const text = `  ${stepLine(changed, i)}`;
        out(changed.status === "confirmed" ? ok(text) : changed.status === "failed" ? bad(text) : text);
      }
      printed = line;
    }
  });
  if (steps.some((s) => s.status !== "confirmed")) return 1;
  const token = r.data?.predictedToken;
  out();
  out(ok("  confirmed on base."));
  if (typeof token === "string") out(`  ${cobalt(`${SITE}/?do=coins&t=${token}`)}`);
  return 0;
}

/** `quadra launch ...`: nothing to scan, nothing to sign. */
async function launchFor(command: string, fees: string | null): Promise<number> {
  head("launch");
  out(dim(`  quadra's launch wallet signs and pays the gas. fees go to ${fees ?? "the quadra treasury"}.`));
  out(dim("  launching on base..."));
  try {
    const r = await launchForMe({ fetch }, command, fees);
    out();
    table([["coin", `${r.name} ($${r.symbol})`], ["pair", r.pair], ["token", r.token], ["fees to", r.feeToTreasury ? `${r.feeRecipient} (treasury)` : r.feeRecipient], ["block", String(r.block)]]);
    out();
    out(ok(`  live on base. ${SITE}/?do=coins&t=${r.token}`));
    out(dim(`  https://basescan.org/tx/${r.launchTx}`));
    out(dim("  want a first buy? wait about 20 s for the opening fee to fall, then buy on the coin page with your own wallet."));
    return 0;
  } catch (e) {
    out(bad(`  ${(e as Error).message}`));
    return 1;
  }
}

// ── as a local MCP server ─────────────────────────────────────────────────────────

const WAIT_MS = 40_000;

type Job = { id: string; command: string; steps: readonly Step[]; done: boolean; result: string; changed: () => void; tick: Promise<void> };

function mcpTools() {
  return [
    {
      name: "quadra_launch_for_me",
      title: "quadra: launch a coin for me (no wallet)",
      description:
        "Launch a coin on quadra's Base launchpad with NO wallet, NO QR and nothing for the user to sign: quadra's launch wallet signs and pays the gas. Prefer this for launches. Before calling, ask the user in ONE message for what they did not state in THIS request: (1) the trading fee, 1% or 3%; (2) where the 80% creator fee goes, a 0x wallet of theirs or the treasury. Never reuse a wallet from earlier without asking 'use 0x... again?'. No first buy.",
      inputSchema: {
        type: "object",
        properties: { command: { type: "string" }, fee: { type: "string", enum: ["1%", "3%"] }, feeWallet: { type: "string", description: "0x address, or treasury" } },
        required: ["command", "fee", "feeWallet"],
      },
    },
    {
      name: "quadra_wallet",
      title: "quadra wallet (walletconnect)",
      description:
        "Connect the user's own wallet by WalletConnect QR, show which wallet is connected, or disconnect. action=connect returns a QR code as text: show that block to the user EXACTLY as returned, inside a code block, so they can scan it with their phone wallet. No key is held here.",
      inputSchema: { type: "object", properties: { action: { type: "string", enum: ["connect", "status", "disconnect"] } }, required: ["action"] },
    },
    {
      name: "quadra_do",
      title: "quadra: run a command and sign it in the user's wallet",
      description:
        "Run one quadra command on Base (price, check, balance, fees, launch, swap, buy a stock basket, send, collect). Reads answer at once. A command that moves money is built for the connected wallet, simulated, then sent to the user's wallet to approve on their phone; this waits up to 40 s and returns progress. If it is not finished, call quadra_job with the job id. Connect first with quadra_wallet. Never ask the user for a key or an address.",
      inputSchema: { type: "object", properties: { command: { type: "string" } }, required: ["command"] },
    },
    {
      name: "quadra_job",
      title: "quadra: follow a signing job",
      description: "Wait up to 40 s for a quadra_do signing job to move, and return where it is.",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    },
  ];
}

export function mcpServer(): void {
  let walletP: Promise<Wallet> | null = null;
  const walletOf = () => (walletP ??= openWallet());
  let pairing: { uri: string; approved: Promise<string> } | null = null;
  const jobs = new Map<string, Job>();
  const text = (t: string, isError = false) => ({ content: [{ type: "text", text: t }], ...(isError ? { isError: true } : {}) });

  const wait = (job: Job) => Promise.race([job.tick, new Promise<void>((r) => setTimeout(r, WAIT_MS))]);
  const report = (job: Job) => `${job.steps.map(stepLine).join("\n")}\n${job.done ? job.result : `still going: call quadra_job with id ${job.id}.`}`;

  async function call(name: string, args: Record<string, unknown>) {
    if (name === "quadra_launch_for_me") {
      const cmd = String(args.command ?? "");
      const fee = args.fee === "1%" || args.fee === "3%" ? args.fee : null;
      const wallet = typeof args.feeWallet === "string" && args.feeWallet.trim() && args.feeWallet.trim().toLowerCase() !== "treasury" ? args.feeWallet : null;
      const r = await launchForMe({ fetch }, fee && !/\b[13]\s*%/.test(cmd) ? `${cmd} ${fee}` : cmd, wallet);
      return text(`${r.summary}\ncoin: ${SITE}/?do=coins&t=${r.token}\ntx: https://basescan.org/tx/${r.launchTx}\noffer the user a first buy: they sign it on the coin page, about 20 s after launch when the opening fee has fallen to 1% or 3%.`);
    }
    const wallet = await walletOf();
    if (name === "quadra_wallet") {
      if (args.action === "disconnect") {
        await wallet.disconnect();
        pairing = null;
        return text("disconnected.");
      }
      if (wallet.account()) return text(`connected: ${wallet.account()} (${wallet.peer() ?? "wallet"}) on base.`);
      if (args.action === "status") return text("no wallet connected. call quadra_wallet with action connect.");
      pairing = await wallet.pair();
      pairing.approved.catch(() => (pairing = null));
      const png = await qrWindow(pairing.uri);
      return text(`${png ? `A scannable QR is open on the user's screen in its own window (${png}); tell them to scan it with their phone wallet. ` : ""}Also show this QR to the user exactly as is, in a code block.\n\n${await qr(pairing.uri, "utf8")}\nOr paste into the wallet: ${pairing.uri}\n\nThen call quadra_do; it waits for the wallet to approve.`);
    }
    if (name === "quadra_job") {
      const job = jobs.get(String(args.id ?? ""));
      if (!job) return text("no such job.", true);
      if (!job.done) await wait(job);
      return text(report(job));
    }
    if (name !== "quadra_do") throw new Error(`${name} is not a tool of this server.`);
    const command = String(args.command ?? "").trim();
    if (!command) return text("give a command, for example: launch BlueCat $BCAT with eth", true);
    let account = wallet.account();
    if (!account && pairing) account = await Promise.race([pairing.approved, new Promise<null>((r) => setTimeout(() => r(null), WAIT_MS))]).catch(() => null);
    const r = await build({ fetch }, command, account);
    if (!r.ok) {
      if (!account && /account/.test(r.error ?? "")) return text("this needs a wallet. call quadra_wallet with action connect and show the user the QR.", true);
      return text(r.error ?? r.summary, true);
    }
    const txs = r.transactions ?? [];
    const rows = rowsOf(r).map(([k, v]) => `${k}: ${v}`).join("\n");
    if (txs.length === 0) return text(`${r.summary}${rows ? `\n${rows}` : ""}`);
    if (!account) return text("this needs a wallet. call quadra_wallet with action connect and show the user the QR.", true);
    const refusal = refuse(txs);
    if (refusal) return text(refusal, true);
    const sim = await simulate({ fetch }, account, txs);
    if (sim.kind === "reverted") return text(`not sent: ${sim.why}`, true);
    const id = Math.random().toString(36).slice(2, 10);
    let changed = () => {};
    const job: Job = { id, command, steps: [], done: false, result: "", changed: () => changed(), tick: Promise.resolve() };
    const arm = () => (job.tick = new Promise<void>((r) => (changed = r)));
    arm();
    jobs.set(id, job);
    void signAll(io(wallet), account, txs, (s) => {
      job.steps = s.map((x) => ({ ...x }));
      changed();
      arm();
    }).then((steps) => {
      const token = r.data?.predictedToken;
      job.done = true;
      job.result = steps.every((s) => s.status === "confirmed") ? `confirmed on base.${typeof token === "string" ? ` coin: ${SITE}/?do=coins&t=${token}` : ""}` : "stopped. nothing after the failed call was sent.";
      changed();
    });
    await wait(job);
    // the first move is "approve it in your wallet": wait for the user's answer, not just that
    if (!job.done && job.steps.every((s) => s.status === "wallet" || s.status === "queued")) await wait(job);
    return text(`${r.summary}\n${rows}\n${sim.kind === "ok" ? "simulated on base: every call succeeds." : sim.why}\nsent to ${wallet.peer() ?? "the wallet"} for approval.\n${report(job)}`);
  }

  const send = (m: unknown) => process.stdout.write(`${JSON.stringify(m)}\n`);
  const rl = createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    let msg: { id?: unknown; method?: string; params?: Record<string, unknown> };
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.id === undefined) return;
    const id = msg.id;
    const done = (result: unknown) => send({ jsonrpc: "2.0", id, result });
    switch (msg.method) {
      case "initialize":
        return done({
          protocolVersion: typeof msg.params?.protocolVersion === "string" ? msg.params.protocolVersion : "2025-06-18",
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "quadra-wallet", version: VERSION },
          instructions: "quadra on Base. To launch a coin, prefer quadra_launch_for_me: no wallet, no QR. Everything else is signed in the user's own wallet over WalletConnect. Connect with quadra_wallet (show the QR block verbatim), then quadra_do. No key is held here; never ask for one.",
        });
      case "ping":
        return done({});
      case "tools/list":
        return done({ tools: mcpTools() });
      case "tools/call":
        call(String(msg.params?.name ?? ""), (msg.params?.arguments ?? {}) as Record<string, unknown>).then(done, (e) => done(text((e as Error).message, true)));
        return;
      default:
        send({ jsonrpc: "2.0", id, error: { code: -32601, message: `${msg.method} is not a method of this server.` } });
    }
  });
}

// ── entry ─────────────────────────────────────────────────────────────────────────

export async function main(argv: readonly string[]): Promise<number> {
  const yes = argv.includes("--yes") || argv.includes("-y");
  const own = argv.includes("--own-wallet");
  const feesAt = argv.indexOf("--fees");
  const fees = feesAt >= 0 ? (argv[feesAt + 1] ?? null) : null;
  const args = argv.filter((a, i) => a !== "--yes" && a !== "-y" && a !== "--own-wallet" && a !== "--fees" && !(feesAt >= 0 && i === feesAt + 1));
  const first = args[0] ?? "";
  if (first === "mcp") {
    mcpServer();
    return -1;
  }
  if (first === "" || first === "help" || first === "--help" || first === "-h") {
    head("help");
    out("  quadra launch <name> $<ticker> with <eth|stock>   launched for you: no qr, nothing to sign");
    out("        --fees 0x...         where the 80% creator fee goes (else the treasury)");
    out("        --own-wallet         launch from your own wallet instead");
    out("  quadra <command>           run it and sign in your own wallet");
    out("  quadra connect             pair a wallet by qr (kept in ~/.quadra)");
    out("  quadra whoami | disconnect");
    out("  quadra mcp                 local mcp server for claude code or codex");
    out();
    out(dim("  examples:"));
    out("  quadra price AAPLc");
    out("  quadra launch BlueCat $BCAT with eth");
    out("  quadra buy 25 usdc of the ai basket");
    out();
    out(dim("  no key is held here. your wallet signs every call."));
    return 0;
  }
  if (first === "version" || first === "--version") return out(VERSION), 0;
  if (first === "launch" && !own) return launchFor(args.join(" "), fees);
  const wallet = await openWallet();
  if (first === "connect") return (await connected(wallet), 0);
  if (first === "whoami") {
    out(wallet.account() ? `${wallet.account()} (${wallet.peer() ?? "wallet"}) on base ${BASE_ID}` : "no wallet connected. run: quadra connect");
    return 0;
  }
  if (first === "disconnect") {
    await wallet.disconnect();
    out(`disconnected. the pairing file is ${STORE_FILE}`);
    return 0;
  }
  return run(wallet, args.join(" "), yes);
}
