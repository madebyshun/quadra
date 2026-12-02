/**
 * One WalletConnect session on Base, from a terminal. The pairing is kept in ~/.quadra/walletconnect.json
 * (mode 0600) so a wallet scanned once stays connected across runs. That file holds the session's relay
 * keys, never a wallet key: anything sent through it still has to be approved in the wallet itself.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import SignClient from "@walletconnect/sign-client";
import { BASE_ID, SITE } from "./core";

type Client = Awaited<ReturnType<typeof SignClient.init>>;

export const STORE_DIR = join(homedir(), ".quadra");
export const STORE_FILE = join(STORE_DIR, "walletconnect.json");

/** WalletConnect's IKeyValueStorage, backed by one JSON file. */
function fileStorage(file: string) {
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {
    data = {};
  }
  const save = () => {
    mkdirSync(STORE_DIR, { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify(data), { mode: 0o600 });
    chmodSync(file, 0o600);
  };
  return {
    getKeys: async () => Object.keys(data),
    getEntries: async <T = unknown>() => Object.entries(data) as [string, T][],
    getItem: async <T = unknown>(key: string) => data[key] as T | undefined,
    setItem: async <T = unknown>(key: string, value: T) => {
      data[key] = value;
      save();
    },
    removeItem: async (key: string) => {
      delete data[key];
      save();
    },
  };
}

/** The public WalletConnect id: from the environment, else from quadra's remote MCP server. */
export async function projectId(): Promise<string> {
  const env = process.env.WALLETCONNECT_PROJECT_ID?.trim();
  if (env) return env;
  const res = await fetch(`${SITE}/api/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }),
  });
  const body = (await res.json()) as { result?: { _meta?: Record<string, unknown> } };
  const id = body.result?._meta?.["xyz.quadracomputer/walletconnectProjectId"];
  if (typeof id !== "string" || !id) throw new Error("quadra's server has no WalletConnect id configured");
  return id;
}

export type Wallet = {
  readonly account: () => string | null;
  readonly peer: () => string | null;
  /** starts a pairing: the uri to show as a QR, and a promise for the approved account */
  readonly pair: () => Promise<{ uri: string; approved: Promise<string> }>;
  readonly request: (method: string, params: unknown[]) => Promise<unknown>;
  readonly disconnect: () => Promise<void>;
};

export async function openWallet(): Promise<Wallet> {
  // WalletConnect logs through pino at "info" unless told otherwise; a terminal UI wants silence
  const client: Client = await SignClient.init({
    projectId: await projectId(),
    storage: fileStorage(STORE_FILE) as never,
    logger: process.env.QUADRA_DEBUG ? "debug" : "silent",
    metadata: { name: "quadra", description: "sign what quadra prepared, in your own wallet", url: SITE, icons: [`${SITE}/brand/icon-512.png`] },
  });
  let topic: string | null = null;
  let account: string | null = null;
  let peer: string | null = null;

  const adopt = (session: { topic: string; namespaces: Record<string, { accounts: string[] }>; peer: { metadata: { name: string } } }) => {
    const accounts = session.namespaces.eip155?.accounts ?? [];
    const base = accounts.find((a) => a.startsWith(`eip155:${BASE_ID}:`)) ?? accounts[0];
    if (!base) throw new Error("the wallet approved no account");
    topic = session.topic;
    account = base.split(":")[2] ?? null;
    peer = session.peer.metadata.name;
    return account!;
  };

  // a wallet scanned on an earlier run
  const live = client.session.getAll().filter((s) => s.expiry * 1000 > Date.now());
  if (live.length) adopt(live[live.length - 1] as never);
  client.on("session_delete", () => {
    topic = null;
    account = null;
    peer = null;
  });

  return {
    account: () => account,
    peer: () => peer,
    pair: async () => {
      const { uri, approval } = await client.connect({
        optionalNamespaces: { eip155: { methods: ["eth_sendTransaction", "wallet_switchEthereumChain"], chains: [`eip155:${BASE_ID}`], events: ["accountsChanged", "chainChanged"] } },
      });
      if (!uri) throw new Error("WalletConnect gave no pairing uri");
      return { uri, approved: approval().then((s) => adopt(s as never)) };
    },
    request: (method, params) => {
      if (!topic) return Promise.reject(new Error("no wallet is connected"));
      return client.request({ topic, chainId: `eip155:${BASE_ID}`, request: { method, params } });
    },
    disconnect: async () => {
      if (topic) await client.disconnect({ topic, reason: { code: 6000, message: "disconnected from quadra" } }).catch(() => {});
      topic = null;
      account = null;
      peer = null;
    },
  };
}

export const hasStore = () => existsSync(STORE_FILE);
