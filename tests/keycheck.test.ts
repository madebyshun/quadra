import { describe, expect, it } from "vitest";
import { encodeAbiParameters } from "viem";
import { parseTokenBalances } from "@/skills/blockscout";
import { findSkill, reportText } from "@/skills/index";
import {
  controlOf,
  keyCheck,
  keyCheckSkill,
  keyRow,
  ageText,
  dayText,
  firstSigned,
  heldRow,
  HISTORY_RPC,
  ETH_HISTORY_RPC,
  MAX_OWNERS,
  signerIn,
  sinceRow,
  ownerOf,
  readSafe,
  readSmartWallet,
  SELECTOR,
  sentFrom,
  upgradeNote,
  whatRow,
  type Control,
} from "@/skills/keycheck";
import { ADDR } from "./fixtures/base";
import { basenames, DOWN, net, RpcError, useNet, type Answer } from "./net";

useNet();

/**
 * Key Check against shapes MEASURED on Base 2026-12-03: the Safe 0x84d3…320f (getOwners → one owner,
 * threshold 1), the Coinbase Smart Wallet 0x61bd…2263 (owner 0 a 64-byte passkey, 1 an address, 2 a
 * contract), and the owner's own treasury (an EIP-7702 wallet that has sent transactions).
 */

const ME = "0x61Bd93F66bb69b419729D62f1eaB7d43A6772263";
const KEY = "0x215Fb80F4CfCDD10B7a15Ea372541927B40D474E";
const CON = "0xf85210B21cC50302F477BA56686d2019dC9b67Ad";
const DELEGATE = "0x63c0c19a282a1B52b07dD5a65b58948A07DAE32B";
const PASSKEY = `0x${"ab".repeat(64)}` as const;

const addrBytes = (a: string) => encodeAbiParameters([{ type: "address" }], [a as `0x${string}`]);
const bytesOut = (b: `0x${string}`) => encodeAbiParameters([{ type: "bytes" }], [b]);
const uintOut = (n: bigint) => encodeAbiParameters([{ type: "uint256" }], [n]);
const ownersOut = (o: string[]) => encodeAbiParameters([{ type: "address[]" }], [o as `0x${string}`[]]);

type Acct = {
  code?: string | typeof DOWN;
  nonce?: Record<string, string | typeof DOWN>;
  safe?: { owners: string[]; threshold: bigint };
  wallet?: { next: bigint; owners: `0x${string}`[] };
};

/** A small world of accounts. Any chain not named in `nonce` answers 0x0. */
/** Where every fake address's nonce first leaves 0 in the fake history. */
const FIRST_BLOCK = 42;

/**
 * The treasury's first signature on Base, MEASURED 2026-12-03 in block 46,843,172: an EIP-7702
 * authorization (to MetaMask's delegator, nonce 0) inside 0xa82b29e0…1a91, a transaction another
 * account sent. Recovering it gives the treasury: the real vector, not a made-up one.
 */
const TREASURY = "0xD5C1dFc036F9911348EA8065F73c8123f4013FAB";
const AUTH_TX = {
  type: "0x4",
  hash: "0xa82b29e028c6b0e69e9df823ea816208c8126ef76d16b13a75e72a19d6241a91",
  from: "0xb01caea8c6c47bbf4f4b4c5080ca642043359c2e",
  authorizationList: [
    {
      chainId: "0x2105",
      address: "0x63c0c19a282a1b52b07dd5a65b58948a07dae32b",
      nonce: "0x0",
      yParity: "0x0",
      r: "0x4e0bc4f203f668a6d8eaf48ceff6c2883ef2b8de461947019428f956905c0c3e",
      s: "0xd96a2560351ed2c32206aa7d79ac9dc7b488bb7e67977178c5a8126298cf5af",
    },
  ],
};

const WETH_MARKETS = "https://api.dexscreener.com/tokens/v1/base/0x4200000000000000000000000000000000000006";

/** A Blockscout token-balances entry, in the shape `parseTokenBalances` reads. */
const bal = (symbol: string, value: string, price: string | null, decimals = "6") => ({
  value,
  token: { type: "ERC-20", address_hash: `0x${symbol.padEnd(40, "0").slice(0, 40).replace(/[^0-9a-f]/gi, "a")}`, symbol, name: symbol, decimals, exchange_rate: price },
});

function world(
  accts: Record<string, Acct>,
  extra: { balance?: Answer; tokens?: Answer; ethPrice?: Answer; history?: Answer; block?: Answer; ethBlock?: Answer; names?: Record<string, (d: `0x${string}`) => `0x${string}`> } = {},
) {
  const book = new Map(Object.entries(accts).map(([a, v]) => [a.toLowerCase(), v]));
  const chainOf = (endpoint: string) =>
    endpoint.includes("ethereum") ? "Ethereum" : endpoint.includes("optimism") ? "OP Mainnet" : endpoint.includes("arbitrum") ? "Arbitrum One" : "Base";
  return net({
    get: (url) =>
      url === WETH_MARKETS ? (extra.ethPrice ?? [{ priceUsd: "2000", liquidity: { usd: 9 } }]) : url.endsWith("/token-balances") ? (extra.tokens ?? []) : undefined,
    rpc: (method, params, endpoint) => {
      if (method === "eth_getBalance") return extra.balance ?? "0xde0b6b3a7640000";
      if (method === "eth_blockNumber") return extra.history === DOWN ? DOWN : "0x64";
      if (method === "eth_getBlockByNumber" && "ethBlock" in extra && ETH_HISTORY_RPC.includes(endpoint)) return extra.ethBlock;
      if (method === "eth_getBlockByNumber") return "block" in extra ? extra.block : { timestamp: "0x6a000000", transactions: [] };
      if (method === "eth_getTransactionCount" && params[1] !== "latest") {
        // a past block: the nonce leaves 0 at FIRST_BLOCK
        return Number(params[1]) >= FIRST_BLOCK ? "0x1" : "0x0";
      }
      if (method === "eth_getTransactionCount") {
        const a = book.get(String(params[0]).toLowerCase());
        return a?.nonce?.[chainOf(endpoint)] ?? "0x0";
      }
      if (method === "eth_getCode") return book.get(String(params[0]).toLowerCase())?.code ?? "0x";
      if (method === "eth_call") {
        const { to, data } = params[0] as { to: string; data: string };
        const named = extra.names?.[to.toLowerCase()] ?? extra.names?.[to];
        if (named) return named(data as `0x${string}`);
        const a = book.get(to.toLowerCase());
        if (a?.safe && data === SELECTOR.getOwners) return ownersOut(a.safe.owners);
        if (a?.safe && data === SELECTOR.getThreshold) return uintOut(a.safe.threshold);
        if (a?.wallet && data === SELECTOR.nextOwnerIndex) return uintOut(a.wallet.next);
        if (a?.wallet && data.startsWith(SELECTOR.ownerAtIndex)) return bytesOut(a.wallet.owners[Number(BigInt(`0x${data.slice(10)}`))]!);
        return new RpcError("execution reverted");
      }
      return undefined;
    },
  });
}

describe("ownerOf", () => {
  it("reads 32 bytes as an address, 64 as a passkey, anything else as unknown", () => {
    expect(ownerOf(addrBytes(KEY))).toEqual({ kind: "address", address: KEY });
    expect(ownerOf(PASSKEY)).toEqual({ kind: "passkey" });
    expect(ownerOf("0xabcd")).toEqual({ kind: "unknown", bytes: 2 });
  });
});

describe("sentFrom", () => {
  it("reads Base and the other chains, and a chain that fails is null, not zero", async () => {
    world({ [KEY]: { nonce: { Base: "0x3", Ethereum: DOWN } } });
    expect(await sentFrom(KEY)).toEqual([
      { chain: "Base", count: 3n },
      { chain: "Ethereum", count: null },
      { chain: "OP Mainnet", count: 0n },
      { chain: "Arbitrum One", count: 0n },
    ]);
  });
});

describe("readSafe and readSmartWallet", () => {
  it("reads a Safe's owners and threshold", async () => {
    world({ [ME]: { safe: { owners: [KEY], threshold: 1n } } });
    expect(await readSafe(ME)).toEqual({ owners: [KEY], threshold: 1n });
  });
  it("a Safe with no owners, or a contract that reverts, is not a Safe", async () => {
    world({ [ME]: { safe: { owners: [], threshold: 1n } }, [CON]: {} });
    expect(await readSafe(ME)).toBeNull();
    expect(await readSafe(CON)).toBeNull();
  });
  it("reads a smart wallet's live owners and skips removed ones", async () => {
    world({ [ME]: { wallet: { next: 3n, owners: [PASSKEY, "0x", addrBytes(KEY)] } } });
    expect(await readSmartWallet(ME)).toEqual({ owners: [{ kind: "passkey" }, { kind: "address", address: KEY }], more: false });
  });
  it("reads at most MAX_OWNERS and says there are more", async () => {
    world({ [ME]: { wallet: { next: BigInt(MAX_OWNERS + 2), owners: Array.from({ length: MAX_OWNERS }, () => PASSKEY) } } });
    const sw = await readSmartWallet(ME);
    expect(sw?.owners).toHaveLength(MAX_OWNERS);
    expect(sw?.more).toBe(true);
  });
  it("every owner removed, or a revert, is not a smart wallet", async () => {
    world({ [ME]: { wallet: { next: 1n, owners: ["0x"] } }, [CON]: {} });
    expect(await readSmartWallet(ME)).toBeNull();
    expect(await readSmartWallet(CON)).toBeNull();
  });
});

describe("controlOf", () => {
  it("passes a wallet through, and tells a Safe, a smart wallet and an unknown contract apart", async () => {
    world({ [ME]: { safe: { owners: [KEY], threshold: 1n } }, [KEY]: { wallet: { next: 1n, owners: [PASSKEY] } }, [CON]: {} });
    expect(await controlOf(ME, { kind: "wallet" })).toEqual({ kind: "wallet" });
    expect(await controlOf(ME, { kind: "contract" })).toEqual({ kind: "safe", owners: [KEY], threshold: 1n });
    expect(await controlOf(KEY, { kind: "contract" })).toEqual({ kind: "smart-wallet", owners: [{ kind: "passkey" }], more: false });
    expect(await controlOf(CON, { kind: "contract" })).toEqual({ kind: "contract" });
  });
});

describe("keyRow", () => {
  it("names every chain a key was sent from", () => {
    const r = keyRow("Public key", [{ chain: "Base", count: 184n }, { chain: "Ethereum", count: 4n }, { chain: "OP Mainnet", count: 0n }]);
    expect(r.tone).toBe("warn");
    expect(r.value).toBe("public key on chain: sent 184 tx on Base, 4 tx on Ethereum");
  });
  it("is ok only when every chain was read and none was sent from", () => {
    expect(keyRow("k", [{ chain: "Base", count: 0n }]).tone).toBe("ok");
  });
  it("a chain it could not read is a warning, never a clean bill", () => {
    expect(keyRow("k", [{ chain: "Base", count: 0n }, { chain: "Ethereum", count: null }]).value).toBe("nothing sent on Base; not checked on Ethereum");
    expect(keyRow("k", [{ chain: "Base", count: null }]).value).toBe("nothing sent on any chain read; not checked on Base");
  });
});

describe("whatRow and upgradeNote", () => {
  const cases: [Control, RegExp][] = [
    [{ kind: "wallet" }, /a wallet \(EOA\)/],
    [{ kind: "delegated", to: DELEGATE }, /EIP-7702 delegation to 0x63c0…E32B: the original key still signs/],
    [{ kind: "safe", owners: [KEY, CON], threshold: 2n }, /a Safe, 2 of 2 owners/],
    [{ kind: "smart-wallet", owners: [{ kind: "passkey" }], more: false }, /Smart Wallet, 1 owner: as exposed/],
    [{ kind: "smart-wallet", owners: [{ kind: "passkey" }, { kind: "passkey" }], more: true }, /2 owners \(first 8 read\)/],
    [{ kind: "contract" }, /does not recognise/],
  ];
  it.each(cases)("%o", (c, re) => expect(whatRow(c).value).toMatch(re));
  it("gives each kind its own way forward", () => {
    expect(upgradeNote({ kind: "wallet" })).toMatch(/fresh address/);
    expect(upgradeNote({ kind: "delegated", to: DELEGATE })).toMatch(/fresh address/);
    expect(upgradeNote({ kind: "contract" })).toMatch(/contract's own code/);
    expect(upgradeNote({ kind: "safe", owners: [KEY], threshold: 1n })).toMatch(/swap its owners/);
  });
});

describe("heldRow", () => {
  const ETH = 10n ** 18n;
  it("adds ETH and every priced token, names the top three and counts the rest", () => {
    const tokens = [bal("USDC", "1000000000", "1"), bal("cbBTC", "1000000", "100000"), bal("AAPLc", "2000000", "200"), bal("DEGEN", "5000000", "0.1"), bal("JUNK", "9", null)];
    const r = heldRow(ETH, 2000, parseTokenBalances(tokens));
    expect(r).toEqual({ label: "Held on Base", value: "$103,400.50: 1 ETH ($2,000.00), cbBTC $100,000.00, USDC $1,000.00, AAPLc $400.00, +1 more priced" });
  });
  it("an empty wallet shows no dollar figure for its ETH", () => {
    expect(heldRow(0n, 2000, []).value).toBe("$0.00: 0 ETH");
  });
  it("without an ETH price it says at least, and turns amber", () => {
    expect(heldRow(ETH, null, [])).toMatchObject({ value: "at least $0.00: 1 ETH", tone: "warn" });
  });
});

describe("the first signature", () => {
  const META = AUTH_TX.authorizationList[0]!.address;
  it("finds a transaction the address sent", () => {
    expect(signerIn([AUTH_TX, { from: KEY.toLowerCase(), hash: "0xfeed" }], KEY, META)).toEqual({ tx: "0xfeed", how: "sent" });
  });
  it("finds the one EIP-7702 authorization to the delegate its code now names (the treasury's, measured)", () => {
    expect(signerIn([{ from: KEY }, AUTH_TX], TREASURY, DELEGATE)).toEqual({ tx: AUTH_TX.hash, how: "authorized" });
  });
  it("names no transaction when two could be it, or the authorization is for another chain", () => {
    expect(signerIn([AUTH_TX, { ...AUTH_TX, hash: "0x2" }], TREASURY, DELEGATE)).toEqual({ tx: null, how: "authorized" });
    const elsewhere = { ...AUTH_TX, authorizationList: [{ ...AUTH_TX.authorizationList[0], chainId: "0x1" }, null] };
    expect(signerIn([elsewhere, null], TREASURY, DELEGATE)).toEqual({ tx: null, how: "authorized" });
  });
  it("without a send or a delegation, it does not guess", () => {
    expect(signerIn([AUTH_TX], TREASURY, null)).toEqual({ tx: null, how: "unknown" });
  });
  it("reads the account's code in that block to tell an authorization apart", async () => {
    world({ [TREASURY]: { code: `0xef0100${DELEGATE.slice(2)}` } }, { block: { timestamp: "0x1", transactions: [AUTH_TX] } });
    expect(await firstSigned(TREASURY)).toEqual({ block: FIRST_BLOCK, time: 1000, tx: AUTH_TX.hash, how: "authorized", chain: "Base" });
    world({ [KEY]: {} }, { block: { timestamp: "0x1", transactions: [AUTH_TX] } });
    expect(await firstSigned(KEY)).toMatchObject({ tx: null, how: "unknown" });
  });
  it("halves its way to the block where the nonce first left 0", async () => {
    const calls = world({ [KEY]: {} }, { block: { timestamp: "0x6a000000", transactions: [{ from: KEY, hash: "0xfeed" }] } });
    expect(await firstSigned(KEY)).toEqual({ block: FIRST_BLOCK, time: 0x6a000000 * 1000, tx: "0xfeed", how: "sent", chain: "Base" });
    expect(calls.filter((c) => c.rpc === "eth_getTransactionCount").length).toBeLessThanOrEqual(8);
    expect(new Set(calls.map((c) => c.url))).toEqual(new Set(HISTORY_RPC.slice(0, 1)));
  });
  it("a block it cannot read is a thrown sentence, not a guess", async () => {
    world({ [KEY]: {} }, { block: null });
    await expect(firstSigned(KEY)).rejects.toThrow(/block time/);
  });
  it("says how long, in words", () => {
    const day = 86_400_000;
    expect(ageText(10 * day, 10 * day + 5)).toBe("under a day");
    expect(ageText(0, day)).toBe("1 day");
    expect(ageText(0, 59 * day)).toBe("59 days");
    expect(ageText(0, 182 * day)).toBe("6 months");
    expect(ageText(0, 731 * day)).toBe("2 years");
    expect(ageText(0, 800 * day)).toBe("2 years 2 months");
    expect(ageText(0, 761 * day)).toBe("2 years 1 month");
    expect(ageText(day, 0)).toBe("under a day");
    // 3 Jun 08:34 to 3 Dec 06:58, the treasury's real dates: six calendar months, not 182.9 / 30.44
    expect(ageText(Date.UTC(2026, 5, 3, 8, 34), Date.UTC(2026, 11, 3, 6, 58))).toBe("6 months");
    expect(ageText(Date.UTC(2026, 5, 20), Date.UTC(2026, 11, 3))).toBe("5 months");
  });
  it("dates the row, links the transaction, and says what it could not read", () => {
    const t = Date.UTC(2026, 5, 3);
    const now = Date.UTC(2026, 11, 3);
    expect(sinceRow({ block: 46_843_172, time: t, tx: AUTH_TX.hash, how: "authorized" }, now)).toEqual({
      label: "Public since",
      value: "3 Jun 2026 on Base (6 months): an EIP-7702 authorization it signed, sent by another account, block 46,843,172",
      tone: "warn",
      href: `https://basescan.org/tx/${AUTH_TX.hash}`,
    });
    expect(sinceRow({ block: 1, time: t, tx: "0xfeed", how: "sent" }, now).value).toMatch(/: its first transaction, block 1$/);
    expect(sinceRow({ block: 1, time: t, tx: null, how: "unknown" }, now)).toEqual({ label: "Public since", value: "3 Jun 2026 on Base (6 months): its first signature, block 1", tone: "warn" });
    expect(sinceRow(null, now)).toMatchObject({ value: "not checked: the chains' history could not be read", tone: "warn" });
    expect(sinceRow({ block: 1, time: t, tx: "0xfeed", how: "sent", chain: "Ethereum" }, now)).toMatchObject({ value: expect.stringMatching(/^3 Jun 2026 on Ethereum/), href: "https://etherscan.io/tx/0xfeed" });
    expect(dayText(t)).toBe("3 Jun 2026");
  });
});

describe("keyCheck", () => {
  it("a 7702 wallet that has sent transactions: exposed, and nothing is confirmed broken", async () => {
    world({ [KEY]: { code: `0xef0100${DELEGATE.slice(2)}`, nonce: { Base: "0xb8", Ethereum: "0x4" } } });
    const r = await keyCheck(KEY);
    const text = reportText(r);
    expect(r.rows[0]).toMatchObject({ label: "Key exposure", tone: "warn" });
    expect(text).toContain("sent 184 tx on Base, 4 tx on Ethereum");
    expect(text).toMatch(/Public since +\d+ \w+ 2026 on Base \(.+\): an EIP-7702 authorization it signed, sent by another account, block 42/);
    expect(text).toMatch(/Held on Base +\$2,000\.00: 1 ETH \(\$2,000\.00\)/);
    expect(text).toMatch(/Nothing is confirmed broken/);
    expect(r.notes.join(" ")).toMatch(/fresh address/);
  });

  it("when Base's history cannot be read, the date is a row that says so", async () => {
    world({ [KEY]: { nonce: { Base: "0x1" } } }, { history: DOWN });
    expect(reportText(await keyCheck(KEY))).toMatch(/Public since +not checked/);
  });

  it("dates the key from the earliest chain it signed on: Ethereum, when that came first", async () => {
    world({ [KEY]: { nonce: { Base: "0x1", Ethereum: "0x1" } } }, { ethBlock: { timestamp: "0x55000000", transactions: [{ from: KEY, hash: "0xe1" }] } });
    expect(reportText(await keyCheck(KEY))).toMatch(/Public since +\d+ \w+ 2015 on Ethereum/);
    // only on Ethereum
    world({ [KEY]: { nonce: { Base: DOWN, Ethereum: "0x1" } } }, { ethBlock: { timestamp: "0x55000000", transactions: [] } });
    expect(reportText(await keyCheck(KEY))).toMatch(/on Ethereum/);
    // only on OP: no history read there, no date
    world({ [KEY]: { nonce: { Base: "0x0", "OP Mainnet": "0x1" } } });
    expect(reportText(await keyCheck(KEY))).not.toContain("Public since");
  });

  it("a wallet that never sent anything: no exposure found, which is not a guarantee", async () => {
    world({ [KEY]: {} });
    const r = await keyCheck(KEY);
    expect(r.rows[0]).toMatchObject({ tone: "ok", value: expect.stringMatching(/not a guarantee/) });
    expect(r.rows.map((x) => x.value).join(" ")).not.toMatch(/\bsafe\b/i);
  });

  it("a Coinbase Smart Wallet reached by Basename: the passkey, a clean key, an exposed key, a contract, itself and unknown bytes", async () => {
    const EXPOSED = "0x0fD0489d5ccf0Acc0cCbE8a1F1E638E6F5b5bf76";
    world(
      {
        [ME]: { code: "0x6080", wallet: { next: 6n, owners: [PASSKEY, addrBytes(KEY), addrBytes(EXPOSED), addrBytes(CON), addrBytes(ME), "0xabcd"] } },
        [EXPOSED]: { nonce: { Ethereum: "0x2" } },
        [CON]: { code: "0x6080" },
      },
      { names: basenames({ resolver: ADDR.l2Resolver, forward: { "jesse.base.eth": ME } }) },
    );
    const r = await keyCheck("jesse");
    const text = reportText(r);
    expect(text).toContain("jesse.base.eth resolves to this address");
    expect(text).toContain("Owner 1        passkey (P-256)");
    expect(text).toMatch(/Owner 2 +0x215F…474E: no public key seen: nothing sent on Base, Ethereum/);
    expect(text).toMatch(/Owner 3 +0x0fD0…bf76: public key on chain: sent 2 tx on Ethereum/);
    expect(text).toMatch(/Owner 4 +0xf852…67Ad, a contract/);
    expect(text).toMatch(/Owner 5 +the wallet itself/);
    expect(text).toMatch(/Owner 6 +2 bytes this check does not recognise/);
    expect(r.rows.find((x) => x.label === "Owner 2")?.next).toBe(`keycheck ${KEY}`);
    expect(r.notes.join(" ")).toMatch(/swap its owners/);
  });

  it("a Safe's owners, and an owner whose code cannot be read is still read as a key", async () => {
    world({ [ME]: { code: "0x6080", safe: { owners: [KEY], threshold: 1n } }, [KEY]: { code: DOWN } });
    const text = reportText(await keyCheck(ME));
    expect(text).toContain("a Safe, 1 of 1 owners");
    expect(text).toMatch(/Owner 1 +0x215F…474E: no public key seen/);
  });

  it("an unknown contract, and nothing it could not read is left out", async () => {
    world({ [ME]: { code: "0x6080" } }, { balance: DOWN, tokens: DOWN });
    const r = await keyCheck(ME);
    expect(r.rows[0]?.tone).toBe("warn");
    expect(reportText(r)).toMatch(/Held on Base +at least \$0\.00: ETH not checked, tokens not checked/);
    expect(r.notes.join(" ")).toMatch(/contract's own code/);
  });

  it("when Base cannot give the account's code, says so and stops guessing", async () => {
    world({ [ME]: { code: DOWN } });
    const r = await keyCheck(ME);
    expect(reportText(r)).toMatch(/What it is +not checked/);
    expect(r.notes).toContain("Try again when Base answers.");
  });
});

describe("the skill", () => {
  it("is reached by its id and its aliases, and an empty line asks for an address", async () => {
    expect(findSkill("keycheck")).toBe(keyCheckSkill);
    expect(findSkill("quantum")).toBe(keyCheckSkill);
    expect(findSkill("pubkey")).toBe(keyCheckSkill);
    expect(findSkill("exposure")).toBe(keyCheckSkill);
    await expect(keyCheckSkill.run([])).rejects.toThrow(/type an address/);
  });
});
