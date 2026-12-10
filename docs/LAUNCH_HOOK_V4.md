# LaunchHookV4 - a fee builder, frozen at launch

Status (2026-12-10): BUILT and tested, NOT deployed, NOT audited. `contracts/src/LaunchFactoryV4.sol` +
`LaunchHookV4.sol`, 39 Foundry tests at 100%, simulated on Base mainnet state
(`scripts/simulate-launchpad-v4.ts`), internal review in `contracts/REVIEW-2026-12-10-v4.md`. The app
offers it the moment `CONTRACTS.launchFactoryV4` is set: a fee builder in Launch, the routes and the
buyback on a coin's page, every other launcher (chat, bot, launch for you, the `launch` skill) sending
v4 with v3's terms. Section 6 says what the build changed from the proposal below.

## 1. What based.bid ships (measured 2026-12-10)

Read from based.bid/hook, its gitbook (llms-full.txt) and the chain.

- Fee Builder: one trading fee, 1-10% on EVM, charged on buys, sells or both, split into routes:
  creator, treasury wallet, buybacks and burns, liquidity, custom wallets (unlimited),
  basket rewards (holders paid in tokens, tokenized stocks, ETFs; a minimum holding to qualify).
- Presets: Creator (2% creator), Rewards (1% creator + 2.8% basket), Balanced (1/1/1),
  Mixed (1% creator, 1% burn, 0.5% liquidity).
- Distribution trigger: fees "sent out once the wallet has collected over" 0.01-0.25 ETH.
  Routes, recipients and the basket can be changed after launch without redeploying.
- Protection: opening fee decaying to the set fee over 3/6/12/30/60 s (the in-launch buy exempt);
  launch limits (max buy per wallet 0.1/1/5% for 1-60 min, optional whitelist); cooldown
  surcharge (their own docs: "best left off", scanners warn); tiered fees (buys >0.5%/>1% pay
  -25%/-50%, sells pay +100%/+200%) OR dynamic fees (+25..100% on volatility, per swap or per
  block, decaying over 1/5/10 min). Tiered and dynamic are exclusive.
- Their cut on EVM: 20% of the DEX fee plus a fixed 0.5% on the Fee Builder fee.
- Basket assets in their UI are xStocks (NVDAx, TSLAx, AAPLx, MSFTx, GOOGLx, MCDx).

On chain (Base):
- Pool `0xb008dd07…5c38` (TRADER/ETH, 2%, 2026-07-06, tx 0xb965f9a1…a5cf): `hooks = 0x0`.
  A static-fee pool; the fee logic is NOT in a hook there.
- It was created through `0x0F2C…0286`: 275 bytes of runtime code (a proxy), not on Sourcify.
  Upgradeable, source unpublished.
- Activity: 0 trades in 24h, $4.5k reserve; Quadra Verdict "High risk 35/100" (0.01 ETH cannot fill).
  Their traction is on Robinhood Chain and Solana, not Base.

Takeaway: the product surface (presets, routes, basket, protection) is excellent; the trust model
(a collecting wallet, editable routes, an upgradeable unverified contract) is the weak point.
That is the gap Quadra fills.

## 1b. The custom-pairs market (read 2026-12-10)

- Ansem, 2026-10-12 (247k views): "custom pairs are going to become a lot more popular over the
  next few months". The top reply reads it as "Baton coded": BATON is a Solana meme paired
  against $PUMP, named after pump.fun's parent; there is no Baton launchpad.
- pump.fun Custom Pairs, 2026-09-09 (952k views): coins paired with tokenized stocks, majors and
  metals on Solana; 93 quote assets (xStocks + 20 new from Sunrise). Same fees as a normal launch;
  50% of the revenue to $PUMP buyback and burn. Creator fees can be shared with up to 10
  recipients, locked once set. The pairing is final. No transfer tax. Early liquidity was thin
  (under $3.1M across the new pairs, most of it the wETH pool).
- pairs.family (open source): a launchpad on top of pump.fun custom pairs. One transaction,
  the coin's creator set to a keyless burner program with exactly one instruction, `burn`;
  a keeper sweeps fees every 5 minutes; every burn listed with its transaction. The same
  "no admin, anyone can call" shape this spec proposes.
- Bitquery, 2026-08-11..09-10: $5.97B traded in coins priced in a stock token across five
  launchpads: Pons 23,845 coins, Flap 3,172, Raydium LaunchLab 2,836, pump.fun 853,
  Four.meme 234. 951k buyer wallets lost $287M net (9.6%); 26.7% ended ahead. Robinhood Chain's
  v4 hook charged 1.14% a swap. BASE IS NOT IN THE LIST. Coinbase stocks on Base are the gap.

## 2. Quadra's position

"Programmable fees, frozen at launch." Same menu, but every route is fixed in the pool's own
contracts the moment the coin launches, readable by anyone, with no wallet in the middle and no
admin who can redirect it. Hard rule 5 (no custody) and the 2026-12-05 Programmable shutdown
("buyback sent to team wallet" read as a rug) both point here.

## 3. Design

### 3.1 Where the money comes from
v3 already earns the pool's LP fee on the factory's single position, in BOTH currencies, and
`collect` splits it. V4 keeps that and adds an optional HOOK FEE taken in the quote (ETH or the
stock) on every swap via `afterSwapReturnDelta`, so creator revenue never arrives as the coin
itself (based.bid's "nothing sold into your chart").

Caveat measured in our own Radar: an unverified hook with a returns-delta bit is red. Ours is
verified on Sourcify, its fee is capped in code and readable per pool (`feeOf(poolId)`), so
Radar/Verdict must name it "quadra launchpad, fee N%" rather than flag it.

### 3.2 Routes (chosen once, in `launch`, immutable)
`Split { creator, burn, liquidity, basket }` in bps of the creator's share, summing to 10_000.
Protocol share stays as v3 (80% creator side / 20% protocol, referrer 5% when approved).
- creator: pushed to the creator recipient (v3 `owed` fallback kept).
- burn: quote side swaps into the coin in its OWN pool and sends it to 0xdead; coin-side fees
  are burnt directly (based.bid's "DEX tier: Burn").
- liquidity: added to the factory's position (which still has no removal path).
- basket: forwarded to a per-coin `BasketRewards` (3.4).
Routing runs in `distribute(poolId)`, callable by ANYONE once the accrued quote exceeds a
threshold fixed at launch. No collecting wallet: the hook/factory is the only holder between
swap and route.

Price safety: burn and liquidity legs use the coin's own pool (no oracle). Each `distribute`
caps the size swapped per call (e.g. <=1% of pool depth) and a caller-supplied `minOut` with a
TWAP-free bound: the swap is done inside the same pool the fee came from, after the user swap,
so a sandwich on `distribute` costs the attacker the pool fee each way. Measure with a mainnet
simulation before choosing the cap.

### 3.3 Protection (all optional, all fixed at launch)
- Opening fee decay: v3's 50% -> set fee over 15 s, made configurable 3-60 s (cap 99%, as theirs).
- Launch limits: max buy per tx as % of supply for N minutes (<=60). Per-wallet tracking is
  defeated by new wallets; per-tx is honest about what it does. No whitelist.
- Tiered sell fee: sells above 0.5% / 1% of supply pay x2 / x3 the set fee, buys above pay
  less. Computed in `beforeSwap` from `amountSpecified` (exact-in) - exact-out sizes are
  estimated from the quote, document the gap.
- No cooldown (scanners flag it; based.bid says so too). No dynamic fee in the first cut.

### 3.4 Basket rewards (the stocks angle)
`BasketRewards` per coin: holders STAKE the coin (RevenueShare's model, already written and
deployed) and accrue a pro-rata share of each basket asset. Fixed at launch: up to 6 assets and
weights. The quote that arrives is swapped into the assets by `fill(asset, amountIn, minOut)`,
anyone may call, through BasketRouter (already deployed, Aerodrome/Relay paths).
Why staking and not "every holder": a B20 coin with no roles cannot be told about transfers,
so a hook cannot know holders; snapshotting off chain reintroduces a trusted distributor.

OWNER DECISION: Coinbase stock tokens are for eligible persons outside the U.S., with transfer
policies. Paying them to anyone who stakes may be a distribution Coinbase's terms do not allow,
and a paused stock would block `claim`. Options: (a) basket of crypto only (ETH, cbBTC, USDC,
AERO...); (b) stocks allowed, claim per asset so one paused stock never blocks the rest, and
the review says who may hold them. Needs a decision before code.

## 4. Build plan
1. Spec sign-off (this file) and the stocks decision in 3.4.
2. `LaunchFactoryV4.sol` + `LaunchHookV4.sol` + `BasketRewards.sol` under contracts/src,
   reusing v3's opening, referrers and `owed`. gate:contracts 100%, invariants: splits sum,
   no path removes liquidity, routes never change, fee <= cap.
3. `scripts/simulate-launchpad-v4.ts`: every preset end to end on mainnet state, sniper at +1 s,
   tiered sell, distribute with a sandwich attempt.
4. App: a Fee Builder step in Launch (presets Creator / Rewards / Balanced / Mixed, Platinum
   chrome), the coin page shows the routes and what each route has paid, Verdict reads the hook.
5. Internal review doc, Sourcify, owner deploys. NOT audited until audited.

## 5. Open questions for the owner
- Hook fee cap: 10% like based.bid, or 5%?
- Protocol cut on the hook fee: keep 20% of everything, or a flat bps?
- Stocks in the basket (3.4).
- v3 stays live beside v4, or v4 replaces it for new launches?

## 6. As built (2026-12-10) - what changed from the proposal

- NO hook fee and NO return-delta permission. Every fee is the pool's LP fee, earned by the factory's
  own position and split by `collect`, as v3. The hook only sets each swap's fee and refuses an
  oversized buy during the limit. It moves no money, so Radar's "returns-delta hook" red line never
  applies to it.
- Routes are `burn / rewards / wallet / creator` in bps of the creator's 80%. Liquidity and the stock
  basket are deferred (3.4's decision is still open); a rewards address can be a RevenueShare-style
  staking contract.
- Burn: the coin side of the burn share goes to 0x...dEaD at every collect; the quote side waits in
  `burnable` and `burn(token, quoteIn, minOut)` buys the coin in its own pool. Only the protocol
  recipient (the treasury) may call it: the owner's decision on review V2, 2026-12-10.
- Protection: opening fee up to 50% over up to 120 s (cut from 80% on 2026-12-10, so the hook reads as anti-snipe to Uniswap's allowlist review); tiered sells 2x/3x on exact input (no buy
  discount); a buy limit per TRANSACTION, 0.1..5% of supply for up to an hour. No cooldown, no
  dynamic fee.
- Fee 0.5%..5% in 0.25% steps. Protocol 20% of everything, referrer 5% of it, as v3. v3 stays live;
  v4 takes new launches once set.
- ETH payouts carry 100,000 gas; a refusal waits in `owed` (review V1).

## 7. Next routes, researched (2026-12-10) - liquidity and the stock basket

Owner, 2026-12-10: keep the defaults (fee cap 5%, protocol 20%, v3 alongside); research the liquidity
route and the stock basket so they can be built. Neither is in the v4 contracts yet; both would be a
new route kind, so they need a v4.1 factory (routes are frozen per coin, the factory is not upgradeable).

### 7.1 Liquidity route

The obvious version, "add the fee to the position", does not work: the factory's position is one range
on one side of the price, so ETH added to it must sit in a range the price is ABOVE (a bid), not in the
existing one. What it can be is a bid band: the quote side of the route placed as single-sided liquidity
just under the price, owned by the factory and never removable. That is the Backstop's design
(contracts/src/Backstop.sol, deployed, 168-test invariant suite), which already solved the hard parts:
where to place the band, how fast it may follow the price (B1/B2 in REVIEW-2026-11-26.md), and what
happens to the coins it buys (burnt). Plan:

- route `liquidityBps`; its quote side accrues like `burnable` (call it `bid`); a `poke(token)` anyone
  may call places or moves the band, capped at one tick spacing per day upward (Backstop's anti-pump drag);
- coins the band buys are burnt, so the route is a slower, price-supporting burn instead of a market buy;
- no `minOut` problem (review V2): nobody chooses a price, the band sits at a tick the contract computes.
  This also answers V2: a coin that wants a burn with no trust can pick `liquidity` instead of `burn`.
- to measure before code: on mainnet state, a band of 0.1 / 1 ETH under a launched coin, and how much a
  dump of 1% / 5% of supply it absorbs; reuse scripts/simulate-launchpad-v4.ts.

### 7.2 Stock basket rewards

What is known (CLAUDE.md, Markets, Launch): Coinbase stock tokens are for eligible persons outside the
U.S.; each is a B20 with a transfer policy, and a stock's transfers can be paused (MEASURED on DKNGc). A
contract that pays stocks to anyone who stakes would (a) be distributing a restricted security to
holders it cannot check, and (b) have its `claim` stopped by one paused stock.

The design that avoids both: the contract never holds or pays a stock.

- route `rewardsBps` already exists: point it at a per-coin staking contract (RevenueShare's model,
  written and tested in contracts/src/RevenueShare.sol) that pays ETH (or the pair's quote) pro rata;
- the stock basket is a CLAIM OPTION in the app: "claim as a basket" turns the ETH a staker claims into
  NVDAc / TSLAc / ... through Treasury Basket's own path (lib/basket.ts, BasketRouter 0x6986...5430),
  signed by the staker, into the staker's own wallet, with the U.S. block (server/region.ts) and the
  eligibility line the Trade window already shows. The purchase is the user's own, like any Trade;
- the creator picks the default basket at launch as DISPLAY only (stored in the coin's metadata), so the
  coin can say "rewards in AAPL, NVDA, TSLA" without the contract promising a stock.

Open for the owner: whether "rewards in stocks" may be said in the UI when the contract pays ETH and the
conversion is the staker's own (the wording needs to be exact), and whether RevenueShare gets a v2 for
v4 (it reads `launchpad()` = v3 today).
