import { parseAbi } from "viem";

/**
 * The launchpads on Base whose OWN on-chain record can prove a token was launched through them.
 *
 * Every address here was verified on 2026-10-14 (hard rule 1), each the same three ways:
 * - its source is verified on Sourcify (`sourcify.dev/server/v2/contract/8453/<address>`), which
 *   names the contract — base.blockscout.com answered this machine with a Cloudflare challenge
 *   that day (HTTP 403, curl and Node alike), so Sourcify was the source-verification read;
 * - the record function below is in that verified source, and is written ONLY by the call that
 *   creates a token (each source read for the write site, noted per entry);
 * - the record was called on the live chain for a token of that launchpad (a real answer) and for
 *   DEGEN (all zero: not one of theirs). The answers are in tests/fixtures/launchpads/.
 *
 * A launchpad that could not be verified this way is simply not here. Why a record and not the
 * launch transaction: the transaction's `to` is NOT the launchpad whenever the launcher's wallet is
 * an EIP-7702 smart account (MetaMask's DelegationManager) or an ERC-4337 bundle (MEASURED
 * 2026-10-14: 45 of an hour's 154 v4 pools arrived through EntryPoint `handleOps`), and a contract's
 * own storage cannot be faked by whoever sent the transaction.
 */

/**
 * basepad.si — `LaunchFactory` (Sourcify exact match; a fork of openlaunch's factory). `infoOf(token)`
 * is a public mapping written only at the end of `launch()`; `tokenId` is the locker position, never 0
 * for a real launch. MEASURED: infoOf(0xaeAd…106d) = launch #3106859 by 0x9F9B…B09f, ETH quote,
 * lpFee 10000; `locker()` reads back as the locker below; PLATFORM_BPS 500, CREATOR_BPS 9500;
 * launchCount 588. basepad's own /llms.txt names the same two addresses.
 */
export const BASEPAD = {
  factory: "0xad60Fe9e5601500449c7d0a87908636a0920307F",
  /** `LaunchLocker` (Sourcify exact match): no function moves, burns or decreases a position; `collect` removes zero liquidity */
  locker: "0x93c137BC5b5449D6202D8BdCf1CA398F3E2781c5",
  /** basepad's share of every collect, and the launcher's recipients' share — constants in the verified source, read back on chain */
  platformBps: 500,
  creatorBps: 9_500,
} as const;

export const BASEPAD_ABI = parseAbi([
  "function infoOf(address token) view returns (uint256 tokenId, address launcher, address quote, int24 startTick, uint24 lpFee)",
  /** every basepad `LaunchToken` names the factory that made it — an impostor can claim the same */
  "function factory() view returns (address)",
  "event Launched(address indexed token, uint256 indexed tokenId, address indexed launcher, address quote, bytes32 poolId, int24 startTick, uint24 lpFee, uint256 supply, string metadataURI)",
]);

/**
 * Doppler's `Airlock` on Base (Sourcify match). `getAssetData(asset)` is written only in `create()`
 * and never deleted (the verified source), and it records the INTEGRATOR passed to `create()` — so one
 * call is the Airlock's `Create` event and the integrator in the calldata at once, which is Feel.cash's
 * own three-part proof (docs.feel.cash, Contracts) without needing the transaction, and it still holds
 * when the launch came through a smart account rather than as a call to the Airlock.
 */
export const DOPPLER_AIRLOCK = "0x660eAaEdEBc968f8f3694354FA8EC0b4c5Ba8D12";
/** Doppler's `NoOpMigrator` (Sourcify match) — the record's migrator when liquidity never migrates. MEASURED on Feel.cash's launches */
export const DOPPLER_NOOP_MIGRATOR = "0x6ddfED58D238Ca3195E49d8ac3d4cEa6386E5C33";

export const DOPPLER_ABI = parseAbi([
  "function getAssetData(address asset) view returns (address numeraire, address timelock, address governance, address liquidityMigrator, address poolInitializer, address pool, address migrationPool, uint256 numTokensToSell, uint256 totalSupply, address integrator)",
  "event Create(address asset, address indexed numeraire, address initializer, address poolOrHook)",
]);

/**
 * Feel.cash's integrator, as Feel.cash publishes it (docs.feel.cash, Contracts and protocol) and as
 * its API returns it on every Base launch. MEASURED: getAssetData of two Feel.cash launches
 * (0x0cDB…FeE1, 0xc5A5…FeE1) records exactly this integrator; an older Doppler token records another.
 * Feel.cash mines its token addresses to END in `fee1` — and says itself that the ending is NOT proof.
 */
export const FEEL_INTEGRATOR = "0x3879B1Ee8389FfeFb7afd51b1bafb9fAF23d6699";
export const FEEL_SUFFIX = "fee1";

/**
 * Clanker v4's factory, `Clanker` (Sourcify match; the same address Blockscout named "Clanker" in the
 * BOAR capture of 2026-10-01). `deploymentInfoForToken(token)` is a public mapping written in the
 * deploy path. MEASURED: it answers BOAR and a token launched 2026-10-14 through an ERC-4337 bundle
 * with hook ClankerHookStaticFeeV2 and the same locker, 0xffA3…0762 — whose source is NOT verified
 * on Sourcify, so no lock is claimed for it.
 */
export const CLANKER_FACTORY = "0xE85A59c628F7d27878ACeB4bf3b35733630083a9";

/**
 * Clanker v5 (`clanker_tax_base`) factory on Base (8453), verified from
 * `https://www.clanker.world/api/metadata/factories`.
 */
export const CLANKER_V5_FACTORY = "0x572e88D3cD7f23E4241EB6ceDD96667271bF09A0";
export const CLANKER_V5_LAUNCHED_TOPIC = "0x207384e895174175cc774fe7f7457b37c382f27ebf53d37d5257b862f80eaf9c";

/** All official Clanker factory addresses on Base (v0 through v5), keyed lowercase -> version label. */
export const CLANKER_FACTORIES: Readonly<Record<string, string>> = {
  "0x250c9fb2b411b48273f69879007803790a6aea47": "Clanker v0",
  "0x9b84fce5dcd9a38d2d01d5d72373f6b6b067c3e1": "Clanker v1",
  "0x732560fa1d1a76350b1a500155ba978031b53833": "Clanker v2",
  "0x375c15db32d28cecdcab5c03ab889bf15cbd2c5e": "Clanker v3",
  "0x71cdc0bdf30f5601fb0ac80cf1d20b771342c035": "Clanker v3",
  "0x2a787b2362021cc3eea3c24c4748a6cd5b687382": "Clanker v3.1",
  [CLANKER_FACTORY.toLowerCase()]: "Clanker v4",
  [CLANKER_V5_FACTORY.toLowerCase()]: "Clanker v5",
};

export const CLANKER_ABI = parseAbi(["function deploymentInfoForToken(address token) view returns (address token, address hook, address locker)"]);

/**
 * Zora's coin factory, `ZoraFactory` (Sourcify exact match) — an EIP-1967 PROXY with an owner, whose
 * implementation was `ZoraFactoryImpl` (exact match) when read. `getVersionForDeployedCoin(coin)` is set
 * when the factory clones a coin and is 0 for anything it did not make. MEASURED: version 4 for a coin
 * launched 2026-10-14 (the emitter of its `CoinCreatedV4` log), 0 for DEGEN.
 */
export const ZORA_FACTORY = "0x777777751622c0d3258f214F9DF38E35BF45baF3";

export const ZORA_ABI = parseAbi(["function getVersionForDeployedCoin(address coin) view returns (uint8)"]);

/**
 * Flaunch (`flayerlabs/flaunchgg-contracts`) on Base (8453).
 * Each `Flaunch` / `AnyFlaunch` ERC-721 contract exposes `tokenId(address memecoin)` which returns
 * a non-zero `uint256` when the token was launched through it, and `0` (or reverts) otherwise.
 */
export const FLAUNCH_CONTRACTS: Readonly<Record<string, string>> = {
  "0x6a53f8b799be11a2a3264ef0bff183dcb12d9571": "Flaunch v1.0",
  "0xb4512bf57d50fbcb64a3adf8b17a79b2a204c18c": "Flaunch v1.1",
  "0x0cf6bdf0a85a9d6763361037985b76c8893553af": "Flaunch v1.2",
  "0x516af52d0c629b5e378da4dc64ecb0744ce10109": "Flaunch v1.3",
  "0xc5b2e8f197407263f4b62a35c71bfc394ecf95d5": "Flaunch (AnyFlaunch)",
};

export const FLAUNCH_HOOKS: Readonly<Record<string, string>> = {
  "0xb903b0ab7bcee8f5e4d8c9b10a71aac7135d6fdc": "Flaunch v1.2",
  "0x23321f11a6d44fd1ab790044fdfde5758c902fdc": "Flaunch v1.3",
  "0x8dc3b85e1dc1c846ebf3971179a751896842e5dc": "Flaunch (AnyPositionManager)",
  "0xe753a351fb498051a09dc130fcc29aebc76525dc": "Flaunch (vested)",
};

export const FLAUNCH_ABI = parseAbi(["function tokenId(address memecoin) view returns (uint256)"]);

/**
 * Virtuals Protocol `Bonding` proxies on Base (8453).
 * `tokenInfo(address)` returns a dynamic `Token` struct whose first words are
 * `(offset 0x20, address creator, address token, address pair, address agentToken, ...)`.
 */
export const VIRTUALS_BONDING = "0xF66DeA7b3e897cD44A5a231c61B6B4423d613259";
export const VIRTUALS_BONDING_V2 = "0x3Ae599aF771bAAE833b040C6f1389FFE134D014A";
export const VIRTUALS_CONTRACTS: Readonly<Record<string, string>> = {
  [VIRTUALS_BONDING.toLowerCase()]: "Virtuals Protocol",
  [VIRTUALS_BONDING_V2.toLowerCase()]: "Virtuals Protocol (BondingV2)",
};
export const VIRTUALS_ABI = parseAbi(["function tokenInfo(address token) view returns (address)"]);

/**
 * Mint Club V2 `MCV2_Bond` on Base (8453).
 * `tokenBond(address)` returns a tuple whose first word is `address creator`.
 */
export const MINT_CLUB_BOND = "0xc5a076cad94176c2996B32d8466Be1cE757FAa27";
export const MINT_CLUB_ABI = parseAbi(["function tokenBond(address token) view returns (address)"]);

/** Ape.Store deployer/router contract on Base (8453). */
export const APESTORE_CONTRACT = "0x0bf8edd756ff6caf3f583d67a9fd8b237e40f58a";

/** Unified map of known Base launchpad contracts (factories, proxies, hooks) keyed lowercase. */
export const KNOWN_LAUNCHPADS: Readonly<Record<string, { readonly id: string; readonly name: string }>> = {
  [BASEPAD.factory.toLowerCase()]: { id: "basepad", name: "basepad.si" },
  [DOPPLER_AIRLOCK.toLowerCase()]: { id: "doppler", name: "Doppler" },
  [ZORA_FACTORY.toLowerCase()]: { id: "zora", name: "Zora" },
  [VIRTUALS_BONDING.toLowerCase()]: { id: "virtuals", name: "Virtuals Protocol" },
  [VIRTUALS_BONDING_V2.toLowerCase()]: { id: "virtuals", name: "Virtuals Protocol" },
  [MINT_CLUB_BOND.toLowerCase()]: { id: "mintclub", name: "Mint Club V2" },
  [APESTORE_CONTRACT.toLowerCase()]: { id: "apestore", name: "Ape.Store" },
  ...Object.fromEntries(Object.entries(CLANKER_FACTORIES).map(([addr, name]) => [addr.toLowerCase(), { id: "clanker", name }])),
  ...Object.fromEntries(Object.entries(FLAUNCH_CONTRACTS).map(([addr, name]) => [addr.toLowerCase(), { id: "flaunch", name }])),
  ...Object.fromEntries(Object.entries(FLAUNCH_HOOKS).map(([addr, name]) => [addr.toLowerCase(), { id: "flaunch", name }])),
};

/**
 * Coin TEMPLATES: the implementation an EIP-1167 clone points at (`0x363d3d373d3d3d363d73 <impl> 5af4…`), each
 * named by its verified source on Sourcify (2026-12-03, `sourcify.dev/server/v2/contract/8453/<impl>`), found
 * while measuring what Base Wrapped's "other" held for two real wallets. The template says what a coin IS
 * (`kind`) and which launchpad made it (`pad`); a coin that is no clone, or a clone of anything else, is neither.
 */
export const COIN_TEMPLATES: Readonly<Record<string, { readonly kind: "creator" | "ai" | null; readonly pad: "zora" | "virtuals"; readonly source: string }>> = {
  "0x36853f9f48faee51bd3db15db21eb4b9038bb795": { kind: "creator", pad: "zora", source: "CreatorCoin" },
  "0x88cc4e08c7608723f3e44e17ac669fb43b6a8313": { kind: "creator", pad: "zora", source: "CreatorCoin" },
  "0x7cad62748ddf516cf85bc2c05c14786d84cf861c": { kind: "creator", pad: "zora", source: "ContentCoin" },
  "0xbecae78d441fba11017bb7a8798d018b0977f76d": { kind: "creator", pad: "zora", source: "Coin" },
  "0xca72309aaf706d290e08608b1af47943902f69b2": { kind: "creator", pad: "zora", source: "CoinV4" },
  "0x7145f8aeef1f6510e92164038e1b6f8cb2c42cbb": { kind: null, pad: "zora", source: "Wow" },
  "0x766e0671bbbf59370c35a8882366a2085b46eb7b": { kind: "ai", pad: "virtuals", source: "AgentToken" },
  "0x7bab5d2e3ebde7293888b3f4c022aaaad88ae2db": { kind: "ai", pad: "virtuals", source: "AgentTokenV2" },
  "0x950ff75579560e8f391406274790fcb8bf749aa8": { kind: "ai", pad: "virtuals", source: "AgentTokenV4" },
};
