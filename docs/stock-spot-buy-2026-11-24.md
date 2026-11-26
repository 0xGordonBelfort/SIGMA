# Tokenized stocks: spot buy from Sigma (2026-11-24)

Founder brief: every tokenized stock shown on the Trenches Stocks board and anywhere else on the main DEX or feed must be spot-buyable from Sigma, through Sigma's existing swap infrastructure, into the user's own wallet, and visible in the portfolio right after the fill. No perps, no leverage, no Hyperliquid.

**Revised 2026-11-25 (founder):** the row-level Buy chip is the wrong pattern. Rows in Memes, Stocks and NFTs on the For You feed and Trenches tabs stay exactly as they are. A row is meant to open the docking station, and the buy lives inside the docking station, not on the row. Today only Memes rows open it; see below. The chip was reverted. The server-side spot-buy routing, the `relay.ts` program-id fix, the portfolio stock leg and the hardened signing guard stay.

## What this change keeps, and what it removed

**No row-level Buy.** The first version put a two-tap Buy chip on every Trenches › Stocks row and on the DEX board's stock rows, and it made the DEX Stocks tab list the Base and Robinhood stock tokens. All of that is gone:

- `TokensPanel.tsx`, `WorkspacePanel.tsx`, `DexScreener.tsx` and `dexScreenerData.ts` are byte-identical to `main`.
- The chip (`src/components/stocks/StockBuyChip.tsx`) and its client engine (`src/lib/stocks/useStockBuy.ts`) are deleted. Both can still be read at `3fbfec03`.

**What the app does today (production behaviour, unchanged by this PR).**

- A Trenches › Stocks row opens nothing on click. On `main` this is deliberate: `WorkspacePanel.tsx` says an equity is not tradeable through the dock ticket.
- A Memes row opens the docking station. An NFTs row opens its collection page.
- The docking station's Buy (`TradePanel` in the $ drawer, and the bolt) trades on Sigma's own curve or AMM, so it cannot fill a stock.

So until the docking station is wired (decision 6), no in-app surface buys a stock. Everything below is the server side it will call.

**What the removed chip did that the docking station's stock buy should keep:**

- Quote first with a dry run, which locks nothing, and state the all-in figure before the user confirms, because Sigma's fee is charged on top.
- Refuse by name: no route, too thin, the wallet can't cover it, or no SOL for the token account.
- After a declined or failed signature, read the order before saying anything, so a buy that went out is never reported as "nothing was sent".
- Never offer a buy beside demo sample prices.
- Wait for the fill, then call `notifyPortfolioChanged()`.

**Rail.** The existing intent rail: `POST /api/intents/quote`, then the user signs, then `/submit`, then the intent watcher settles.

- **Solana stocks** (exact-mint registry, `src/lib/stocks/spotEquities.ts`) are a same-chain swap: Solana USDC from the USD balance in, the stock out, one transaction. The watcher settles it from that transaction's own token-balance change, so the books don't wait on Relay indexing a transaction Sigma broadcast.
- **Base and Robinhood stock tokens** are ordinary cross-chain buys.
- **Sigma-launched Solana tokens** still go to Sigma's own DEX. The exception is by exact mint only.

**Fee.** A same-chain stock buy pays `nonplatform_solana`, 0.70%. That is the fee model's own tier for routing someone else's pair. The model's gate (`verify-fee-invariants.ts`) calls quoting a swap from the bridge schedule "charging bridge economics for a swap". Stock tokens on other chains are bridged, so they keep the cross-chain bands.

**Portfolio.** `/api/portfolio/holdings` gains a stock leg:

- It reads registry stocks from mainnet Solana and Base. The old read only covered the app's devnet cluster and Sigma launches.
- Each stock is valued at its venue price (DexScreener). The value is the raw amount times the per-token price, because Token-2022's scaled-UI multiplier (SNDK ×8) is already applied to the RPC's share count.
- If the leg fails, the response marks `stocksUnavailable`, and the headline says so.
- An `?owner=` the account does not own is refused (403), even for an account with no Solana wallet. Otherwise the Base stock leg, which reads the account's EVM wallets, would answer for it, and the docking station's creator audit would list the viewer's own stock tokens as the creator's. `verify:stock-spot-buy` §8 pins this.

- Every read in the leg is time-boxed: a slow chain marks the leg partial instead of holding up the page.
- Stock rows arrive sorted, largest first.

An open `/portfolio` listens for the `sigma:portfolio-changed` window event in its own tab and for the `sigma:portfolio` BroadcastChannel from other tabs. It then re-reads every leg, like its Refresh button, but without re-reading the wallet's SOL balance. Nothing fires either signal today. The docking station's stock buy must fire it (`notifyPortfolioChanged()`) once the fill confirms.

`/api/positions` skips exactly the tokens the stock leg reads, so nothing counts twice. Robinhood stock tokens stay in `/api/positions`, so nothing is dropped either.

## Bug fixed on the way (affects every Solana-source buy)

`src/lib/execution/relay.ts` had hand-typed Token-2022 and Associated Token program ids that do not exist on mainnet (since `da4ef431`, 2026-11-13). Every Relay build from Solana derived a non-existent USDC account, read $0, and was refused as `INSUFFICIENT_CUSTODY_ON_CHAIN`. That covered all cross-chain buys, not only stocks. The ids now come from `@solana/spl-token`.

## The signing guard

Fixing those ids brings Relay builds from Solana back to life, so the guard on what users sign was hardened for every Solana-source Relay build, same-chain and cross-chain. Each check was proven by simulating real mainnet routes, read-only:

- **The order size comes from the order.** A response claiming more input than the order is refused. The response used to size both the spend bound and the ledger lock.
- **Every one of the user's accounts the transaction touches is checked:**
  - the USDC account may fall by at most the order;
  - every other token account may not fall or be closed;
  - no account may change owner, delegate or close authority, which is how a CPI Approve would later drain it;
  - the wallet's SOL may fall only by fees plus new-account rent (0.01 SOL cap).
- **Same-chain swaps meet two further checks:**
  - **Measured instruction shape.** Only the shape Relay was measured to build is accepted.
  - **The stock must arrive.** The user's account of the bought token must rise by at least the order's floor.
- **Jupiter `route` arguments are read where Anchor reads them.** The guard walks the route plan using Jupiter's own on-chain IDL and refuses any trailing bytes. It also refuses a platform-fee account, a platform fee, a wider slippage than the order's, and a quoted output below the floor.
- **Live results.** Seven attack variants, injected into live Relay responses, are all refused. Seven real routes all build:
  - NVDAX, direct;
  - AMC, a 6-decimal Backpack stock;
  - MSTRX, via SOL;
  - BRKX via GLDx and MU via SKHY, each via another xStock;
  - QQQX, a $100 route via SPYX;
  - AAPLc, cross-chain to Base.

  The route walker also parses all 194 Relay routes from the probe exactly: 129 quotes at $5 and $100, plus 65 funded-wallet $5 builds. `npm run verify:stock-spot-buy` pins all of this.

The independent review that found these issues is summarised in the PR.

## Routing, verified per token (read-only, mainnet, 2026-11-25 00:30Z, after the US close)

Relay same-chain quotes were taken at $5 and $100 for all 65 Solana registry stocks. Every $5 transaction Relay built was simulated for a funded public wallet, and all 65 simulated cleanly. The app's own `routeIntent` and `RelayProvider.build()` were also run read-only for NVDAX, AMC and MSTRX, plus a cross-chain AAPLc on Base: all built and simulated.

**55 ok · 9 thin · 1 no route.** "Thin" means at least one of three things holds:
- the top pool is under $25k;
- a route costs over 300 bps;
- the $100 fill lands more than 300 bps from DexScreener's mid. BULL is thin on this test alone, at 431 bps. The quote route returns each route's cost, so a buy surface can warn above 3% before the user confirms.

| Stock | Issuer | Verdict | $5 route cost | $100 route cost | Top pool liquidity |
|---|---|---|---|---|---|
| SNDK | Backpack | no-route | 8758 bps | refused (impact) | $48k |
| BRKX | xStocks | thin | 9 bps | 33 bps | $21k |
| BULL | Backpack | thin | 35 bps | 227 bps | $51k |
| DFDVX | xStocks | thin | 71 bps | 129 bps | $24k |
| GRND | Backpack | thin | 7 bps | 44 bps | $15k |
| HOOD | Backpack | thin | 45 bps | 43 bps | $11k |
| INTC | Backpack | thin | 29 bps | 15 bps | $15k |
| LLY | Backpack | thin | 42 bps | 51 bps | $7k |
| RIVN | Backpack | thin | 79 bps | 118 bps | $3k |
| VIDAX | xStocks | thin | 116 bps | 265 bps | $22k |
| AMC | Backpack | ok | 30 bps | 31 bps | $57k |
| AMZNX | xStocks | ok | 22 bps | 27 bps | $390k |
| APPLX | xStocks | ok | 23 bps | 25 bps | $297k |
| AVGOX | xStocks | ok | 16 bps | 17 bps | $325k |
| BA | Backpack | ok | 35 bps | 61 bps | $56k |
| BABA | Backpack | ok | 2 bps | 5 bps | $116k |
| BOT | Backpack | ok | 40 bps | 41 bps | $76k |
| COINX | xStocks | ok | 23 bps | 27 bps | $843k |
| COST | Backpack | ok | 37 bps | 41 bps | $78k |
| CRCLX | xStocks | ok | 24 bps | 22 bps | $2.38M |
| DELL | Backpack | ok | 55 bps | 86 bps | $47k |
| DJT | Backpack | ok | 26 bps | 32 bps | $56k |
| DKNG | Backpack | ok | 38 bps | 74 bps | $52k |
| DNUT | Backpack | ok | 202 bps | 238 bps | $35k |
| DRAM | Backpack | ok | 40 bps | 20 bps | $130k |
| GMEX | xStocks | ok | -10 bps | -5 bps | $415k |
| GOOGLX | xStocks | ok | 14 bps | 14 bps | $1.24M |
| GPRO | Backpack | ok | 95 bps | 100 bps | $41k |
| HIMS | Backpack | ok | 22 bps | 28 bps | $66k |
| HOODX | xStocks | ok | -25 bps | -30 bps | $845k |
| HTZ | Backpack | ok | 95 bps | 100 bps | $46k |
| IBM | Backpack | ok | -6 bps | 56 bps | $66k |
| INTCX | xStocks | ok | 40 bps | 44 bps | $93k |
| JNJ | Backpack | ok | 33 bps | 119 bps | $54k |
| KOX | xStocks | ok | 63 bps | 66 bps | $72k |
| LMT | Backpack | ok | 40 bps | 44 bps | $74k |
| LULU | Backpack | ok | 27 bps | 32 bps | $66k |
| MCDX | xStocks | ok | 4 bps | 5 bps | $308k |
| METAX | xStocks | ok | 12 bps | 12 bps | $863k |
| MGM | Backpack | ok | 115 bps | 118 bps | $55k |
| MRNA | Backpack | ok | 39 bps | 48 bps | $62k |
| MRVL | Backpack | ok | 95 bps | 96 bps | $68k |
| MSFTX | xStocks | ok | 19 bps | 19 bps | $359k |
| MSTRX | xStocks | ok | 40 bps | 41 bps | $482k |
| MU | Backpack | ok | 9 bps | 42 bps | $82k |
| NBIS | Backpack | ok | -48 bps | -21 bps | $62k |
| NKE | Backpack | ok | 36 bps | 39 bps | $65k |
| NVDAX | xStocks | ok | 12 bps | 11 bps | $2.41M |
| PFE | Backpack | ok | 40 bps | 49 bps | $60k |
| PLTRX | xStocks | ok | -7 bps | -7 bps | $91k |
| QQQX | xStocks | ok | 23 bps | 23 bps | $2.21M |
| QUBT | Backpack | ok | 18 bps | 128 bps | $62k |
| RBLX | Backpack | ok | 45 bps | 47 bps | $97k |
| RDDT | Backpack | ok | 31 bps | 41 bps | $75k |
| SHOP | Backpack | ok | 40 bps | 45 bps | $62k |
| SKHY | Backpack | ok | -39 bps | -14 bps | $1.91M |
| SNAP | Backpack | ok | 95 bps | 100 bps | $49k |
| SPCX | Backpack | ok | 14 bps | 15 bps | $2.56M |
| SPHR | Backpack | ok | 112 bps | 118 bps | $54k |
| SPYX | xStocks | ok | 18 bps | 19 bps | $1.94M |
| STRCX | xStocks | ok | 23 bps | 25 bps | $238k |
| TSLAX | xStocks | ok | 24 bps | 25 bps | $2.30M |
| TTWO | Backpack | ok | 11 bps | 11 bps | $370k |
| UPS | Backpack | ok | 27 bps | 44 bps | $62k |
| WEN | Backpack | ok | 24 bps | 93 bps | $70k |

Costs are Relay's own valuation of the route, so a negative figure means the fill beat Relay's reference price.

**SNDK is not a liquidity problem.** Its pool fills within 33 bps of mid. SNDK carries a ×8 scaled-UI multiplier, and Relay prices it per share against the unscaled amount, so the quote looks 87% lossy. The router then refuses it at the 25% cost ceiling at $5, and Relay itself refuses $100 with "Swap impact is too high". The quote route refuses it with that reason, by name. Making SNDK buyable needs a route that values the unscaled amount correctly; it is not a Sigma-side liquidity fix.

**Other chains** (Relay from Solana USDC, $5 / $100):

| Token | Chain | Result |
|---|---|---|
| NVDAc | Base | 66 / 13 bps |
| SNDKc | Base | 84 / 23 bps |
| GOOGLc | Base | 106 / 35 bps |
| METAc | Base | 82 / 20 bps |
| AAPLc | Base | 77 / 22 bps |
| TTWOc | Base | 86 / 25 bps |
| CRCL | Robinhood | Relay: "Unsupported currency"; deBridge quoted it (20 USDC → 0.4168 CRCL) |
| BB | Robinhood | Relay: "Unsupported currency" |

Where the app's Robinhood chain is mainnet, CRCL can route through deBridge. That rail's fixed fee makes small orders expensive, which the 25% cost ceiling bounds. Where it is the testnet, as in this local environment, buying there is switched off and the quote route refuses it by name.

## Decisions this leaves with the founder

1. **Same-chain routing is Jupiter behind Relay.** Every Relay same-chain Solana route was a single Jupiter v6 instruction, with Relay taking 15 bps. The 2026-08-28 rule in `src/lib/execution/solana/venues.ts` says Solana should not delegate routing to someone else's aggregator. The in-house engine there is quote-only, and it refuses the CLMM, Whirlpool and DLMM pools these stocks trade in. So Relay was the only existing path that could fill. Keeping Relay, or building the in-house execution half, is your call.
2. **Settlement needs the intent watcher.** For a Solana stock, the buyer's confirmation does not wait on the watcher, because the status route reads the chain. A bridged stock's status advances only with the watcher. The USD ledger only moves the reserved dollars from locked to spent when `scripts/intent-watcher.ts` runs against the beta database. It was not running on this machine. The watcher also releases the reservation of an order the user declined to sign. Without the watcher, that reservation stays locked.
3. **SOL for the token account.** The user signs and pays the network fee plus the new token account's rent (~0.0016 SOL; up to ~0.005 SOL when the route passes through wSOL or another stock). The quote route refuses a wallet holding under 0.005 SOL (0.021 SOL when deBridge wins), whatever the gas switch says. Gas sponsorship does not pay rent, so nothing covers it today. Covering it means sponsoring the rent and relaxing that check: a margin decision for you, made in app code, never in a contract.
4. **Slippage default.** The ⚡ default is 20%, which Jupiter enforces as the on-chain floor. That is wide for equities. It is the one founder-locked platform default (`src/lib/trading/slippage.ts`), so it was not changed.
5. **Referral leg.** `nonplatform_solana` includes a 20 bps referral share. Rail settlement books the whole fee to the platform, as the bridge fee does, so there is no referrer payout on rail buys yet.
6. **Buying a stock in the docking station (open).** Making "the buy lives in the docking station" true for stocks takes two changes:
   - A Trenches › Stocks row opens the docking station. This is a click on the existing row, with no visual change. It maps the row to the same token entry a Memes row hands to `useCenterDockOpen`.
   - The dock's ticket gets a stock branch. It quotes and buys through `POST /api/intents/quote`, with the behaviours listed under "What this change keeps, and what it removed", and refuses sell by name, because the rail has no stock sell.

   The ticket's Buy is `TradePanel`, which is marked untouchable, so how to add that branch is your call. One option is a branch inside `TradePanel`. The other is for the dock's $ drawer to mount a stock ticket in its place for registry stocks.
7. **Display.** The registry spells Apple `APPLX`, while the chain and the issuer say `AAPLx`. Berkshire is `BRKX` in the registry and `BRK.Bx` on chain.
