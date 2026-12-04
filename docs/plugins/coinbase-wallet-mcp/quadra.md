---
title: "Quadra Plugin"
description: "Launch a coin on Base paired with a Coinbase tokenized stock (or ETH) through quadracomputer.xyz, and submit it with Wallet MCP send_calls. Read a token's verdict, prices and launches."
tags: [token-launches, stocks, discovery, safety]
name: quadra
version: 0.1.0
integration: http-api
chains: [base]
requires:
  shell: none
  allowlist: [quadracomputer.xyz]
  externalMcp: null
  cliPackage: null
auth: none
risk: [low-liquidity, slippage, irreversible, unaudited-contracts, stock-eligibility]
---

# Quadra Plugin

> [!IMPORTANT]
> Run Wallet MCP onboarding first (see `SKILL.md`). Use `https://quadracomputer.xyz/api/bot` to prepare
> unsigned Base transactions, submit them with Wallet MCP `send_calls`, and never sign or broadcast anywhere else.

## Overview

Quadra is a launchpad and toolset on Base (chain 8453). A coin launched on Quadra:

- is a 1,000,000,000-supply B20 token with no admin role: nobody can mint, pause or rename it later
- opens a Uniswap v4 pool paired with ETH or with a Coinbase tokenized stock (for example NVDAc, TSLAc, GOOGLc)
- puts the whole supply in a single-sided position that the factory owns and has no code path to remove
- pays the creator 80% of every trading fee (1% or 3% per trade, the creator's choice), collectable any time

The factory is `LaunchFactoryV3` at `0x006Da367654a487bb277fe25ff54f0fE0f741377`, verified on Sourcify (exact
match). It is NOT audited; say so before the user approves a launch.

Quadra returns unsigned calldata only. It holds no key. Every transaction is approved by the user in their
Base Account through `send_calls`.

Coinbase tokenized stocks are only for eligible persons outside the U.S. Tell the user this before a
stock-paired launch or a first buy in a stock.

## Surface Routing

| Capability | Harness HTTP surface | Chat-only Wallet MCP surface |
| --- | --- | --- |
| Read the command list | `GET https://quadracomputer.xyz/api/bot` | Wallet MCP `web_request` if `quadracomputer.xyz` is allowlisted; GET user-paste fallback is acceptable |
| Prepare a launch, collect, swap or send | `POST https://quadracomputer.xyz/api/bot` | Wallet MCP `web_request` if allowlisted; otherwise this needs a harness with HTTP support |
| Submit the prepared transactions | Wallet MCP `send_calls` with the response's `sendCalls` | Wallet MCP `send_calls` with the response's `sendCalls` |
| Check a token before buying | `POST /api/bot` with `check <token>` | same, through `web_request` |
| Trade a launched coin by address | Wallet MCP `swap` on `base` | Wallet MCP `swap` on `base` |

Shell access is not required. If neither harness HTTP nor `web_request` can reach `quadracomputer.xyz`, stop and
tell the user Quadra is unavailable in this surface.

## Endpoint

Base URL:

```text
https://quadracomputer.xyz
```

No API key. Each IP may make 30 requests a minute; a 429 means wait, and retry only when the user asks.

### `GET /api/bot`

Returns the command list, the request schema and links to the docs.

### `POST /api/bot`

Request:

```json
{
  "command": "launch NVIDIA Cat $NVCAT with NVDAc 1%",
  "account": "0x1111111111111111111111111111111111111111"
}
```

| Field | Description |
| --- | --- |
| `command` | One line in English. See the commands below. |
| `account` | The user's Base address. Required for launch, swap, balance and fees. If missing, call Wallet MCP `get_wallets` and use the user's Coinbase Wallet Account address on Base. |
| `referrer` | Optional. An address the protocol approved for the 5% referral share. Omit unless the user gives one. |

Response (trimmed):

```json
{
  "ok": true,
  "kind": "launch",
  "chainId": 8453,
  "summary": "Unsigned LaunchFactoryV3 tx ready for NVIDIA Cat ($NVCAT) paired with NVDAc. Predicted B20: 0xb200...",
  "data": { "predictedToken": "0xb200...", "pair": "NVDAc", "fee": "1%", "firstBuyRaw": "0" },
  "transactions": [
    { "chainId": 8453, "to": "0x006Da367654a487bb277fe25ff54f0fE0f741377", "data": "0x...", "value": "0x0", "description": "Launch NVIDIA Cat ($NVCAT) paired with NVDAc" }
  ],
  "sendCalls": {
    "chain": "base",
    "calls": [{ "to": "0x006Da367654a487bb277fe25ff54f0fE0f741377", "value": "0x0", "data": "0x..." }]
  },
  "compliance": "Non-custodial: quadra.bot never holds keys. Contracts verified on Sourcify, unaudited. Coinbase stock tokens are for eligible persons outside the U.S."
}
```

Before submitting:

1. Read `summary` and each transaction's `description` to the user in plain words: the coin's name and ticker,
   what it is paired with, the fee, the first buy if any, and the predicted token address.
2. Say that the contracts are verified but not audited, and, for a stock pair, the eligibility rule.
3. After the user explicitly confirms, pass `sendCalls` unchanged to Wallet MCP `send_calls`. Keep the calls
   in order: a first buy in a stock is an exact approval followed by the launch.

On `ok: false`, show the `error` sentence to the user. Do not retry with a changed command unless they ask.

## Commands

| Command | Needs `account` | What it returns |
| --- | --- | --- |
| `launch <Name> $<TICKER> with <PAIR> <1%\|3%>` | yes | the launch transaction; `<PAIR>` is ETH or a stock such as NVDAc, TSLAc, GOOGLc, MSTRc, CRCLc |
| `launch <Name> $<TICKER> with <PAIR> 1% first buy <amount>` | yes | an exact approval (stock pairs) and the launch with a first buy of `<amount>` of the pair |
| `my coins` | yes | coins this address launched on Quadra, with fees waiting |
| `collect <token address>` | no | the transaction that pays a launch's waiting fees (80% to the creator) |
| `check <token or address>` | no | Token Verdict: simulation, tax, holders, contract checks. No transaction |
| `price <token>` | no | price, 24h change, liquidity, volume. No transaction |
| `swap <amount> <token> to <token>` | yes | a swap through Relay, with an approval when needed |

Names, tickers and images of launched coins are user-supplied and can be misleading. Identify a coin by its
address on Base, never by its ticker alone.

## Safety

- Never ask for a private key or seed phrase. Quadra never needs one.
- Do not invent a referrer or a pair. Use only what the user said or what the API returned.
- A launch is irreversible: the coin and its pool exist for good once confirmed.
- A first buy into a fresh pool moves the price; keep it small unless the user asks otherwise.
