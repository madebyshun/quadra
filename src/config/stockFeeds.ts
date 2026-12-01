/**
 * Chainlink's "Coinbase <TICKER>" equity feeds on Base — a reference value per share, NOT a trade price.
 *
 * Source: Chainlink's own feed directory for Base (reference-data-directory, `feeds-ethereum-mainnet-base-1.json`,
 * read 2026-12-02: 13 Coinbase equity feeds, plus three "24/7" variants and "ANT / USD" left out). Every proxy
 * was then read back on mainnet.base.org the same day: `decimals()` = 8 and `latestRoundData()` answering a
 * plausible price (AAPL 350.84, NVDA 156.96, TSLA 423.84) updated within the last day.
 *
 * MEASURED 2026-12-02: Coinbase lists 435 tokenized stocks on Base and its API no longer sends a NAV; only
 * 68 have any DexScreener pool and 47 have $1k of liquidity or more. So for most of the list there is no
 * price on chain at all, and the app says so rather than invent one. Keys are the ticker without Coinbase's
 * trailing "c".
 */
export const STOCK_FEED_DECIMALS = 8;

export const STOCK_FEEDS: Readonly<Record<string, string>> = {
  AAPL: "0x787f13dEa48Db0897CbCDD985de77809D837F988",
  AMZN: "0x06A8E4b3aBB3B7543d8396FB2B763d22820cB295",
  COIN: "0x408e44f504A7371a345F03a73dDC96A4b48e8aa7",
  CRCL: "0x0231cF2635D1E17bB5c2462cc7504Ba1fBd61f33",
  GOOGL: "0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2",
  INTC: "0xAB657C39bac0D5886250D70849e2E3E008F2EECB",
  META: "0x6526aE6797A76123638b863AeE4dD27Ba4E4b27D",
  MSFT: "0xeB10A6c9aa7E537aEd766C08c35Dae35B321b18c",
  MSTR: "0xB3cE282CD188b35DA0E38D8Bc7d58e33173D202a",
  NVDA: "0x04689a41629776563E6822F76f2e57D148d28513",
  SNDK: "0x388b0dC46C0Fb05A74BeE0994fa5b02c6Fcca2eA",
  SPCX: "0x6A634B235903C4ad6376892180d6fF8612e3Fa68",
  TSLA: "0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4",
};
