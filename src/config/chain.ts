/**
 * Base 8453 only. Every address here is either verified on Basescan or `null`.
 *
 * `null` is deliberate and load-bearing: nothing in this repo may invent an
 * address that looks real. A caller that needs an unset address gets a thrown
 * error naming the constant, never a plausible-looking zero address.
 */

/**
 * The first RPC: `VITE_BASE_RPC_URL` when a build sets it, else the public endpoint. 🔴 A VITE_ value
 * ships IN the browser bundle (hard rule 14): only a keyless URL may go there, never a provider key.
 * `env` is absent where nothing defines `import.meta.env` (the generated API bundles).
 */
export function baseRpc(env: { readonly VITE_BASE_RPC_URL?: string | undefined } | undefined): string {
  return env?.VITE_BASE_RPC_URL?.trim() || "https://base.publicnode.com";
}

export const BASE = {
  id: 8453,
  idHex: "0x2105",
  name: "Base",
  /**
   * Uses `VITE_BASE_RPC_URL` (browser/Vercel build) or `BASE_RPC_URL` (serverless API) when set,
   * falling back to public Base RPC endpoints.
   */
  rpc: baseRpc((import.meta as { env?: { VITE_BASE_RPC_URL?: string } }).env),
  rpcFallback: "https://mainnet.base.org",
  explorer: "https://basescan.org",
} as const;

/** Circle-issued USDC on Base. Verified: basescan.org/token/0x8335...913 */
export const USDC = {
  address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  decimals: 6,
  symbol: "USDC",
  /** EIP-712 domain for TransferWithAuthorization (EIP-3009) */
  eip712: { name: "USD Coin", version: "2" },
} as const;

/** Wrapped ETH on Base. Verified: basescan.org/token/0x4200...0006 */
export const WETH = {
  address: "0x4200000000000000000000000000000000000006",
  decimals: 18,
  symbol: "WETH",
} as const;

/**
 * Basenames, Base's own name service (ENS-compatible).
 *
 * MEASURED ON CHAIN 2026-09-30 (`cast`, mainnet.base.org): the registry at this address has
 * code; `resolver(namehash("jesse.base.eth"))` answers the L2 resolver
 * `0xC6d566A56A1aFf6508b41f6c90ff131615583BCD`, whose `addr(node)` is
 * `0x2211d1D0020DAEA8039E46Cf1367962070d77DA9`; and the REVERSE record lives at
 * `namehash("<address without 0x, lowercase>.80002105.reverse")` — the ENSIP-19 namespace
 * for Base's coin type — where `name(node)` answers `"jesse.base.eth"` again.
 *
 * Only the registry is pinned. The resolver is read from it per name, because a name's
 * owner can point it at a different resolver and a hard-coded one would answer for the
 * wrong contract.
 */
export const BASENAMES = {
  registry: "0xb94704422c2a1e396835a571837aa5ae53285a95",
  /** the reverse namespace for Base, coin type 0x80002105 */
  reverseSuffix: "80002105.reverse",
} as const;

/**
 * Uniswap v4's PoolManager on Base — the ONE contract that holds every v4 pool's tokens.
 * VERIFIED on Blockscout 2026-10-01 (`smart-contracts/<address>`: name "PoolManager",
 * `is_verified: true`). Pinned so a holder list can tell liquidity from a whale: a v4 token's
 * largest "holder" is usually this contract, and it is nobody's wallet.
 */
export const UNISWAP_V4_POOL_MANAGER = "0x498581fF718922c3f8e6A244956aF099B2652b2b";

/**
 * Contracts this product will own. All unset until deployed and verified on
 * Basescan — see the module note above for why these are `null` and not zeros.
 */
export const CONTRACTS = {
  /**
   * Where this product's fees land: the swap and bridge integrator fee (`FEE_BPS` in
   * `config/routes.ts`). `null` means every fee is OFF, never sent to a placeholder.
   *
   * PROVIDED BY THE OWNER 2026-09-30, and MEASURED before it was written here: a valid EIP-55
   * checksum; on Base AND on Robinhood Chain its code is exactly `0xef0100 ‖ 0x63c0…e32b` — an
   * ordinary wallet (EOA) with an EIP-7702 delegation to MetaMask's `EIP7702StatelessDeleGator`
   * (verified on Blockscout). One private key controls it on every chain, which matters: Across
   * pays its app fee on the DESTINATION chain (Robinhood Chain), and Relay accrues its app fee
   * as a balance the address claims from Relay. (`shieldedPool` and `verifier` lived here until
   * the privacy model was archived on 2026-09-30.)
   */
  treasury: "0xD5C1dFc036F9911348EA8065F73c8123f4013FAB" as string | null,
  /**
   * Launch for you's wallet (src/server/sponsor.ts), made by the owner 2026-12-02 for this alone; its key is
   * a Vercel env var. MEASURED: its first launch, $TCAT 0xB200…e72aea (tx 0x490e4940…311d), recorded this
   * address as creator and handed creatorRecipient to the wallet the person named. Verdict reads a coin it
   * launched as this app's own, not as a serial launcher's.
   */
  launcher: "0x94732856B53C4692A5F66Ce888FA634DFdb2Fd8d" as string | null,
  /**
   * The product's own token (see BRAND.ticker for its name), RE-LAUNCHED by the owner 2026-11-25 on
   * launchpad v3 paired with ETH, 1%, no referrer, from quadra-deployer 0x00FD…746F: tx 0xbdd142a1…c13a,
   * block 61,972,675, read back from the factory's `Launched` event (symbol read from the token). Its
   * creator share goes for good to its furnace 0x5194…5102 (contracts/src, the furnace contract) (deployed tx 0xe1697dab…0a89, block
   * 61,973,176, Sourcify-verified; read back: this token, treasury, burnBps 5000; `setCreatorRecipient`
   * tx 0x5c8b8ee4…6c9a, `launches(token).creatorRecipient` read back). No admin, fixed supply.
   * The AAPLc-paired 0xb200…0816 of 2026-10-29 (never traded; the only holder is the treasury) and its
   * furnace 0x7838…a44c are ABANDONED — nothing in the app points at them.
   */
  token: "0xB200000000000000000000bdb78b7B145fB15d7F" as string | null,
  /**
   * The launchpad, version 2 (`contracts/src/LaunchFactory.sol`: ETH OR stock pairs), DEPLOYED BY THE
   * OWNER 2026-10-02 with their own key: tx 0xd05554c5…42f2a293, block 52,068,913, from 0x00FD29B7…
   * 48Ce746F (its quote admin). CHECKED before it was written here: Blockscout "LaunchFactory", fully
   * verified, solc 0.8.26, optimizer 200, cancun; runtime bytecode byte-identical to this repo's build
   * with the 19 immutable slots masked; TOTAL_SUPPLY 1e27, LP_FEE 10000, CREATOR_SHARE_BPS 8000,
   * quotes(ETH) = enabled at 191200, protocolRecipient = `treasury`, poolManager = Uniswap v4's.
   * New launches go here. Set it back to `null` to stop offering launches; v1 stays read either way.
   */
  launchFactory: "0xef1F427bB57e0ECd7BB8051cE8bC7AAb709a0c03" as string | null,
  /**
   * The launchpad, version 3 (`contracts/src/LaunchFactoryV3.sol` + `LaunchHook.sol`: a 1% or 3% fee
   * chosen per coin, and the anti-sniper opening — the fee falls from the hook's `startFee` to the
   * chosen one over its `window` seconds) and approved referrers (80 / 5 / 15). DEPLOYED by the owner
   * 2026-10-22 (tx 0x151126f0…c205, block 52,929,530; hook 0x0D9DdcC907658E3C61318d0F979F978e600AA880),
   * both verified on Sourcify with an EXACT match to this repo's source, and every expectation read
   * back from the chain: supply 1e27, FEE_LOW/HIGH 10000/30000, share 8000, referrer share 500,
   * spacing 200, hook.factory() = this, startFee 500000, window 15, protocolRecipient = treasury,
   * quotes(ETH) = (true, 191200), and 8 stocks enabled by the quote admin. NEW launches go here; v2
   * and v1 are read and collected from. NOT audited. Set back to `null` to send launches to v2.
   */
  launchFactoryV3: "0x006Da367654a487bb277fe25ff54f0fE0f741377" as string | null,
  /**
   * The launchpad, version 4 — the fee builder (`contracts/src/LaunchFactoryV4.sol` + `LaunchHookV4.sol`).
   * NOT deployed: `null` until the owner runs script/DeployLaunchFactoryV4.s.sol and it is verified and
   * read back. While `null` the Launch window offers v3 only. NOT audited.
   */
  launchFactoryV4: null as string | null,
  /**
   * Stage C (docs/BACKSTOP.md), DEPLOYED by the owner 2026-11-26 from quadra-deployer (block 62,181,865), both
   * Sourcify exact matches, NOT audited. The FeeRouter is v3's protocol recipient since the treasury proposed it
   * and it accepted (tx 0x7e807735…2c31; read back: protocolRecipient() = feeRouter): half of the protocol's ETH
   * to the Backstop, the rest and every token to `treasury`. Read back: router.backstop = backstop,
   * router.treasury = treasury, router.launchpad = v3; backstop.token = `token`, its first band anchored at tick 191400.
   */
  feeRouter: "0xFad19ece5eB90cC4442589541fa3Be9d0853169c" as string | null,
  backstop: "0xc5b6CA155E17a4Ff45ffC056Ff39468d48940409" as string | null,
  /**
   * `RevenueShareDeployer` (contracts/src/RevenueShare.sol) for launchpad v3 — DEPLOYED by the owner
   * 2026-10-29 (tx 0xaad62e6e…f42b, block 53,235,674, from the deployer 0x00FD…746F). CHECKED before it
   * was written here: Sourcify EXACT match (creation and runtime), `launchpad()` = `launchFactoryV3`,
   * 9,041 bytes of code. A coin page offers "share with stakers" through it; a coin whose recipient
   * already is a RevenueShare is recognised either way (src/lib/revenueShare.ts). NOT audited — an
   * internal review only (contracts/REVIEW-2026-10-29.md). Set back to `null` to stop offering it.
   */
  revenueShareDeployer: "0x774CD3CD89337cF7e57aF6a04256733F1dd74139" as string | null,
  /**
   * `FeeSplitterFactory` (contracts/src/FeeSplitter.sol, 2026-12-10): splits a v3 coin's creator share
   * between up to 8 wallets, with no new hook. DEPLOYED by the owner 2026-12-10 (tx 0xc0cf42b5…ebce,
   * block 68,489,012, from the deployer 0x00FD…746F). CHECKED before it was written here: Sourcify EXACT
   * match (creation and runtime), runtime identical to this repo's build, `made` false for itself.
   * NOT audited. Set back to `null` to stop offering the split.
   */
  feeSplitterFactory: "0xddA6Bc37fC9E89Fdd95Dd2581F5e91dA399A73f1" as string | null,
  /**
   * `BasketRouter` (contracts/src/BasketRouter.sol): Treasury Basket in ONE transaction for any wallet —
   * the buyer's USDC pulled once (an allowance, or one EIP-2612 signature), each leg a Relay swap
   * delivered straight to the buyer, checked against its minimum, the rest refunded. DEPLOYED by the owner
   * 2026-11-25 from quadra-deployer, Sourcify EXACT match. CHECKED before it was written here: usdc() =
   * USDC, relayProxyA/B = Relay's two pinned approval proxies, MAX_LEGS 10; and MEASURED against this very
   * address (ROUTER=… scripts/simulate-basket-router.ts, one eth_simulateV1 block): NVDAc + AAPLc delivered
   * to within a unit of their quotes, 0 USDC left in it. NOT audited. Set back to `null` to stop offering it.
   */
  basketRouter: "0x6986E0B8Ab5132Bbe676DC2C72fbff6Fe3D05430" as string | null,
  /**
   * The launchpad, version 1 (`contracts/deployed/LaunchFactory.v1.sol`: ETH pairs only), DEPLOYED BY
   * THE OWNER 2026-10-02: tx 0xc51a517c…4a972764d, block 52,066,273. CHECKED before it was written
   * here: Blockscout "LaunchFactory", fully verified; runtime bytecode byte-identical to the v1 source
   * with the immutables masked; TOTAL_SUPPLY 1e27, LP_FEE 10000, CREATOR_SHARE_BPS 8000, startTick
   * 191200, protocolRecipient = `treasury`. Its first real launch and fee collection worked. No new
   * launches go to it; it is READ — the verdict, the radar, "your launches" — and collected from.
   */
  launchFactoryV1: "0xcDb2eC1c487fbcB6B4AF25cCD86aFf8120FaB8a5" as string | null,
} as const;

export type ContractName = keyof typeof CONTRACTS;

/** Read a contract address, or throw naming the constant that is unset. */
export function requireContract(name: ContractName): string {
  return assertDeployed(name, CONTRACTS[name]);
}

/**
 * Split out from `requireContract` so the deployed path can be tested while
 * every address is still null. `requireContract` closes over the real CONTRACTS,
 * so mocking the module's exports cannot reach its success branch — which would
 * leave the one line that hands an address to a payment untested until the day
 * it first runs in production.
 */
export function assertDeployed(name: string, addr: string | null): string {
  if (!addr) {
    throw new Error(
      `CONTRACTS.${name} is not deployed yet. Deploy it, verify it on ${BASE.explorer}, then set the address in src/config/chain.ts.`,
    );
  }
  return addr;
}

/**
 * Which capabilities are switched on. Mirrors a real feature flag table.
 *
 * 2026-09-30: the product became an "on-chain supercomputer" (see CLAUDE.md), which
 * added `terminal`, `research` and `safety`, dropped `router` (it was the private-balance
 * agent payer, archived with the privacy model) and switched `inference` off — it is a
 * stub with no enclave behind it. `audit` and `hooks` stay off as they were; both still
 * build and keep their tests, so turning either on is one line.
 */
export const FLAGS = {
  wallet: true,
  terminal: true,
  research: true,
  safety: true,
  markets: true,
  trade: true,
  send: true,
  swap: true,
  bridge: true,
  launch: true,
  coins: true,
  profile: true,
  /**
   * The machine's own programs (2026-10-14, the owner: "make it more fun", keeping the "on-chain
   * supercomputer"): Task Manager (Base as this computer's CPU), the Recycle Bin (pools emptied
   * today), the Coming Soon folder, Rugsweeper, Achievements and the Leaderboard.
   */
  taskmgr: true,
  trash: true,
  soon: true,
  rugsweeper: true,
  achievements: true,
  leaderboard: true,
  /** "Make my Base card" — a 1995 Paint card of a wallet, drawn from the chain (2026-10-21) */
  card: true,
  /** Blue Agent's weekend scorecard and diary, shown and credited (2026-11-12) — reads blueagent.dev through /api/weekend */
  weekend: true,
  /** Traders: the stocks' live trades on Base, the human board, follows and signed calls (2026-12-09) */
  traders: true,
  /** Base Wrapped 2026: any wallet's year, read from the chain (2026-12-03) */
  wrapped: true,
  /** Treasury Basket — a basket of stocks and crypto bought into the user's own wallet (2026-11-13) */
  basket: true,
  /**
   * Robinhood Chain (4663), HIDDEN on the owner's call of 2026-10-02: "build on Base first, Robinhood
   * Chain after". Off hides every surface that needs it — the Bridge window and the Robinhood Chain
   * half of Markets — without deleting a line of it; a watchlist's Robinhood entries are kept, only
   * not shown or fetched. Turning it back on is this one line.
   */
  robinhood: false,
  /**
   * The x402 window's two ways to pay OTHERS — BlueAgent's directory and any x402 URL (Coinbase's
   * Bazaar) — HIDDEN on the owner's call of 2026-10-02: the window sells this app's own tools only.
   * Both halves are kept and tested; this one line brings them back.
   */
  x402Others: false,
  /**
   * Offering a creator to hand the 80% to a RevenueShare for stakers, HIDDEN on the owner's call of
   * 2026-11-25: deployed 2026-10-29, never used by any coin (read back from every v3 coin's recipient), and
   * easy to confuse with the app token's furnace. A coin whose recipient already IS a RevenueShare is still
   * recognised and can be staked; this one line brings the offer back.
   */
  revenueShare: false,
  x402: true,
  mcp: true,
  inference: false,
  audit: false,
  hooks: false,
  webhooks: false,
} as const;

export type FlagName = keyof typeof FLAGS;
