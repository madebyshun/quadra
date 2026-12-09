# Trade: the big update (plan, 2026-12-09)

Owner, 2026-12-09: take bopzop's product shape to Quadra on Base, upgrade trading of stocks and crypto, and lead less with the launchpad.

## What bopzop is (read 2026-12-09 from bopzop.trade)

A social trading terminal for Solana memecoins.

- Trenches, in Pro mode: live columns for new pairs, final stretch and migrated. Each card shows market cap, age, transactions, holder percentages and the caller.
- Home, in Easy mode: big, clear screens. One account and one wallet serve both modes.
- Social layer:
  - follow a trader and see their buys and sells in a feed the moment they land
  - calls with receipts: the price when the call was posted and the price now
  - a room per token
  - alerts on traders and on tokens
  - a leaderboard ranked from on-chain trades, plus a contest cup
  - stories along the top
- Copy trading: choose a trader, an amount per copy and a budget, and stop it with one tap.
- Wallet: self-custody through Privy, or the wallet the user already has.
- Fee: 0.95% flat, shown before signing.
  - 10% of it comes back to the trader as cashback, paid in SOL.
  - 30% of what invited friends pay goes to whoever invited them.
- Share card: a closed trade becomes a card to post on X.
- Perps announced the same day: crypto, stocks, indices and gold, up to 40x. The engine behind it was not visible in the bundle, so it is not verified.

## What Quadra already has that this builds on

- Trade, Swap and the basket, routed through Relay or Aero (d3623e0), whichever pays more. Every quote is checked and every transaction simulated before signing.
- `server/trades.ts`: a wallet's swaps with realized pnl, first in first out. This is the base for a leaderboard and for "traders who win".
- Live feed of launchpad trades (uncommitted).
- Share cards (cardKit), Basenames that are verified forward and back, and the builder code on every transaction.
- Measured facts about the market:
  - addresses that make 30 or more swaps in 6 hours do 83-92% of stock volume, so they are bots
  - small traders' median trade is $47-105
  - 83% of stock volume trades while the US market is closed

## Hard limits

These are rules, not preferences.

- Quadra never holds a key (hard rule 5), so bopzop's copy trading cannot run unattended.
  - Option A: a copy arrives as a ready trade the user signs with one click. No custody.
  - Option B: Coinbase Smart Wallet spend permissions. The user grants a capped allowance for a set time and can revoke it at any time. Still non-custodial, but it is a custody-adjacent decision, so it is the owner's call.
- A leaderboard must leave bots out, or it ranks arbitrage machines. Use the swap-count filter already measured.
- No promised payouts. Cashback and referral are real money, so the fee level and the split are the owner's decision.

## Phases

Each phase is shipped and measured before the next one starts.

### Phase 1: the trade terminal (stocks + crypto)

- A Trade window rebuilt in two modes:
  - Easy: pick, amount, one button
  - Pro: chart, depth, recent trades, positions
- Live columns, Base versions of trenches:
  - stocks moving now
  - new tokens on Base, from Radar
  - this app's launches, from the live feed
- Each row shows the verdict badge, so the safety check stays a first-class feature.
- Positions and pnl for the connected wallet, from `trades.ts`.
- Measure: trades through Quadra per day, and how they split between Aero and Relay.

### Phase 2: the social layer

- Leaderboard of Base traders by realized pnl over 7 and 30 days, with bots excluded. Stocks and crypto get separate boards.
- Follow a wallet or a Basename, and get a feed of their trades. The feed is read from the chain, with no account needed.
- Calls: a post that names a token and the price at the moment of the call, then shows the price now. Storing calls needs a store (the Vercel Blob that is already used).
- A share card for a closed trade.
- Measure: follows, calls, and trades that started from the feed.

### Phase 3: copy, and money back

- Copy uses option A first: a prefilled trade sized to the user's own setting.
- Cashback and referral need a fee decision first.
- Measure: copies per day, and fees.

### Later: perps

- Only for one market first (NVDA).
- The route depends on what is live and measured at that point:
  - tape on Base mainnet, or
  - Avantis on Base: equities not measured yet, or
  - Hyperliquid builder code: this moves USDC off Base, so it is the owner's call.

## Launchpad, led less

- The desktop and the Welcome screen lead with Trade.
- Launch stays one door, with Launch for you kept as it is.
- The coins page becomes one of the live columns in Trade, not the front page.

## Decisions for the owner

1. Fee for trading: keep 0.1%, or move toward bopzop's model (higher, with cashback and referral).
2. Copy trading: option A only, or also option B (spend permissions).
3. Calls and follows need stored data in the Blob. Is that accepted?
