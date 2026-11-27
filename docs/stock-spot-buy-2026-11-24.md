# Tokenized stocks: spot buy from Sigma (2026-11-24)

Founder brief: every tokenized stock shown on the Trenches Stocks board and anywhere else on the main DEX or feed must be spot-buyable from Sigma, through Sigma's existing swap infrastructure, into the user's own wallet, and visible in the portfolio right after the fill. No perps, no leverage, no Hyperliquid.

**Revised 2026-11-25 (founder), twice.** First: the row-level Buy chip is the wrong pattern, and it was reverted. Then the direction for what replaces it:

> Stocks is its own category like Memes and NFTs — same card layout, same styling, just its own tab. Don't make stock rows look different. Every row click opens the semi-expanded trading modal — the docking station — and that dock should reuse the existing template for external crypto tokens that didn't launch on Sigma, as closely as possible. Buy lives inside the dock. Server-side from PR 106 stays untouched.

The server side below is unchanged by either revision.

## Where a stock is bought: the docking station

**Rows: the Memes card.**
- Trenches › Stocks rows render with `TokenRow`, the Memes row: the same `<button>`, art tile, ticker over name, figure column and green ring while docked.
- The one difference is the headline. A stock prints its price (`figure="price"`) where a meme prints its market cap, because no stock has a market-cap source. Printing "— MC" on every row, or a price labelled MC, would be false.
- No star and no Buy on the row. A stock is starred from the docking station's ★, which writes the same `solana:<mint>` key the Stocks Watchlist chip reads.
- Demo off: "—"/"—" under "Equity prices coming soon." Demo on: the sample price under the amber "Sample prices" banner.
- `StockRow`, its star and its cap notice are gone.

**Click: the docking station, on the external-token template.**
- A Stocks row opens through the same opener as a Memes row (`useCenterDockOpen`). It gets the right-hand dock, or the modal below 1200 px, after the same live-room hand-off.
- Its key is not a `sample:` key, so it opens in the aggregated layout: the same template an external (non-Sigma) token opens in.
- A sample price never reaches the dock (`dockTokenFor`).
- Below 1200 px, the modal now passes `favoriteKey` and `aggregated` the way the dock branch always did. That also fixes external Memes rows there: the star wrote the bare mint, the bell armed a dead alert, and repost could only fail.

**Buy: inside the dock, on the rail.** The dock detects a registry stock by exact address (`stockTokenFor`), never from "external". It covers:
- a Trenches stock;
- a DEX-board stock row;
- a Base "c" stock token opened from the Memes board.

There are two triggers, and both run on one engine (`src/lib/stocks/useStockBuy.ts`, restored from `3fbfec03`). That engine allows one real order per stock at a time.

- **$ drawer.** It is the same `TradePanel`. It takes one dock-only, registry-gated `stock` prop, the way the Robinhood branch was added; its Solana and Robinhood paths are unchanged, and the V2 page's own mount passes no stock.
  - Balance is the USD balance.
  - MAX is the largest order whose amount plus Sigma's fee fits.
  - Tap 1 is a dry run, which locks nothing. The CTA becomes "Confirm $50.35", and the fee (plus a thin-route warning above 300 bps) arrives as a toast. There is no caption under the button.
  - Tap 2 places the order, the user signs, and the ticket waits for the chain.
  - The Solana ticket's "Add Solana" gate, wallet connect and curve whitelist never run for a stock.
- **Bolt.** Its stock branch runs before the SOL oracle gate and the trade-guard ladder; the ladder is unchanged for everything else.
  - Tap 1 prices the order and says the all-in figure. The control's accessible name carries that total.
  - Tap 2 buys.
  - There are no diamonds, because diamonds come only from indexed Sigma trades.
- **Both triggers:**
  - Sell is refused by name: "Selling NVDAX isn't available from Sigma yet. Nothing was charged."
  - With the demo switch on, a buy is refused by name.
  - A declined signature reads the order before saying it wasn't sent.
  - A slow fill keeps being watched and is reported by name.
  - A fill tells every open portfolio to re-read.

**Money-path rules, from an independent review (2026-11-25):**
- **No total that can't be stated.** deBridge adds its operating cost to what the order spends, and the dry run doesn't return that figure. So a stock routed through deBridge is refused by name before anything is armed. Today that is Robinhood's CRCL/BB, which only deBridge quotes, and a Base stock token whenever Relay can't route it. Allowing them needs the dry run to return the bridge's real input: a server change, and your call.
- **The real order must match what was confirmed.** Before signing, the real quote is checked. A replay of an order placed moments ago, a deBridge route, or a total above the confirmed figure is never signed. It is cancelled unsigned, and its hold frees itself within about a minute.
- **"Not sent" only when it's true.** If a signature existed and then no answer came back, the user is told the order couldn't be confirmed and to check the portfolio before buying again. The order keeps being watched, and its outcome is reported when it comes. "Wasn't sent, so nothing was charged" is said only when nothing was ever signed.
- **MAX by chain.**
  - A Solana stock pays 0.70% on top.
  - A Base or Robinhood stock token pays the cross-chain bands: $0.10 flat under $5, 2% to $47.50, $0.95 flat to $190, then 0.5%.
  - Examples: on $100, MAX is $99.30 for a Solana stock and $99.05 for a Base one.
- **Balance stays current.** The ticket re-reads the USD balance after any stock order, including one placed from the bolt.

**Found in the browser check: a Solana stock buy spends USDC that is on Solana.**
- The ticket's Balance (and MAX) is the unified USD balance.
- The order itself can only spend the USDC actually in the user's Solana wallet. The server refuses the rest by name: "…that wallet holds $7.63 of the $10.65 it needs. Your balance is fine — the money is just on another chain. Nothing was charged."
- Moving money across chains before the buy (the display-fiction promise) is server-side and not part of this PR.

**Display fixes on the same template.** An unpriced token now shows "—", where it used to show Price "0" and 24h "+0.0%" in green. The creator panel shows "—" instead of "Total holdings $0.00" for a token with no creator wallet. These change only unknown values, so external memes get the same fix.

**Template gaps a stock inherits, unchanged and flagged.** All of these are your calls, and all of them also affect every external token today:
- the band's green bonding bar reads 0%;
- the σ seat names a "creator";
- Holders says it couldn't be read, and Audit says "No trades in the last 24h.";
- ⤢ dead-ends;
- with the demo switch on, the template invents holders, trades and a chart for any mint.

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

An open `/portfolio` listens for the `sigma:portfolio-changed` window event in its own tab and for the `sigma:portfolio` BroadcastChannel from other tabs. It then re-reads every leg, like its Refresh button, but without re-reading the wallet's SOL balance. The docking station's stock buy fires both (`notifyPortfolioChanged()`) once the chain confirms the fill.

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
6. **Buying a stock in the docking station: decided and built (2026-11-25).** It lives in the dock's existing `TradePanel`, through one dock-only `stock` prop, and in the bolt. See "Where a stock is bought" above.
   - The code's old "untouchable" notes now say that `TradePanel` takes this one registry-gated prop, and that its Solana and Robinhood paths are unchanged.
   - Still open: what an **NFT row** opens. The docking station's NFT view shows one piece; there is no collection-level view. Only minted pieces are visible to anyone but the creator. So an NFT row could open piece #1 of a collection that has minted something, or keep opening the collection page, or wait for a collection-level view, which would be new UI under the locked design. NFT rows open the collection page until you choose.
   - Go-live: settlement needs `scripts/intent-watcher.ts` running PR 106's code against the beta database (decision 2). Your first live buy should be a small NVDAX order on beta.
7. **Display.** The registry spells Apple `APPLX`, while the chain and the issuer say `AAPLx`. Berkshire is `BRKX` in the registry and `BRK.Bx` on chain.
