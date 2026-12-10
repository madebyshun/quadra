# uniswap hook allowlist / quadra launchpad v3

SUBMITTED by the owner 2026-12-10 through the form (pool: $QUADRA/ETH 0x171f3d70…0393, source: Sourcify). Uniswap emails when review begins. The hooklist issue below is not opened yet.

- form: https://developers.uniswap.org/hook-allowlist
- hooklist issue: https://github.com/Uniswap/hooklist

## facts (read back 2026-12-10)

- chain: Base (8453)
- hook: `0x0D9DdcC907658E3C61318d0F979F978e600AA880` (LaunchHook)
- factory: `0x006Da367654a487bb277fe25ff54f0fE0f741377` (LaunchFactoryV3), deployed 2026-10-22, block 52,929,530
- flags in the address: beforeInitialize, beforeAddLiquidity, beforeSwap; pools use the dynamic-fee flag
- source: Sourcify exact match (creation and runtime); Basescan shows it verified (read by the owner 2026-12-10)
- no proxy, no owner on the hook, no upgrade path
- no return-delta flags: the hook never takes or moves swapper funds

## form answers

Why the hook needs beforeSwap + dynamic fee:

    An anti-snipe opening fee. Each pool is opened by our launch factory in the same
    transaction as the coin. For the first 15 seconds the LP fee falls linearly from 50%
    to the coin's fee (1% or 3%, chosen at launch, fixed for good). After that the fee is
    a constant 1% or 3% for the pool's life. beforeSwap only returns the current LP fee;
    it never returns a delta, never reads or needs hookData, and does not touch the
    protocol fee.

What the other flags do:

    beforeInitialize refuses pools the factory did not open, so nobody can attach this
    hook to an unrelated pool. beforeAddLiquidity lets only the factory add liquidity
    during the 15-second window.

Swapper and LP impact:

    Fees are ordinary LP fees, earned by the single position the factory owns (the whole
    supply, with no code path to remove it). Standard exact-in and exact-out swaps with
    empty hookData work through the Universal Router; we simulate and execute them that
    way in production.

## hooklist issue

    title: quadra launchpad v3 hook (base)

    name: quadra launchpad
    chain: base 8453
    address: 0x0D9DdcC907658E3C61318d0F979F978e600AA880
    description: coins launched on quadra. a fixed 1% or 3% lp fee, with an opening
    fee that falls from 50% to it over the first 15 seconds against snipers. no proxy,
    no admin, no return deltas.
    flags: beforeInitialize, beforeAddLiquidity, beforeSwap, dynamic fee
    source: sourcify exact match
