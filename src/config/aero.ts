/**
 * Aero's concentrated-liquidity deployment on Base (Dromos Labs, the Aerodrome + Velodrome merger) —
 * where Coinbase's tokenized stocks trade. MEASURED 2026-12-09: 99.3% of the stocks' 24h DEX volume
 * ($161.6M of $162.8M) was on pools from this factory, almost all against USDC.
 *
 * Every address is from Dromos's own deployment file
 * (github.com/Dromos-Labs/metadex-slipstream-public, `deployment-addresses/cl-base.json`) and was read
 * back on chain the same day: the router's `factory()` is this factory and its `WETH9()` is Base's
 * WETH; router and quoter are exact matches on Sourcify (SwapRouter, Metaquoter); the factory is
 * verified on Basescan as "Dromos: CL Factory" and is the `factory()` of the NVDAc/USDC pool.
 * Assertions, never destinations chosen at runtime (hard rule 16).
 */
export const AERO = {
  factory: "0x9CB220581b91b0C83223012FE69688b92aD07a76",
  router: "0x9Ee35Bf1bd69a03c6F0393582030fCe8Bb93D418",
  quoter: "0x1dDfeC5058180C207F55BB77D95AcDd0d8227868",
} as const;

/** The factory's own `tickSpacings()`, read 2026-12-09. A stock's USDC pools sit at 1, 10 and 50. */
export const AERO_SPACINGS = [1, 10, 50, 100, 150, 200, 250] as const;
