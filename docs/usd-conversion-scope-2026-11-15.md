# USD in, USD out — scope (2026-11-15)

Design only. No code, DB, or env was changed to write this. Nothing here is built.

**Founder decision being scoped (2026-11-15, `docs/market-readiness-2026-11-15.md:276`):** scope the minimal version first, then build. Ledger USD converts to the native the trade spends (ETH on Robinhood, SOL on Solana); withdraw converts back to USD. USD primary with the native amount beside it. No raw native-only flows for the user. Staleness rule: slippage-only backstop, no max age (`:236`).

**Recommendation in one paragraph.** Build "convert at the edges" first. One user-signed conversion moves ledger USD into native in the user's own wallet ("Add funds"), trades spend that native exactly as they do today, and one user-signed conversion moves native back to ledger USD ("Cash out"). Per-trade conversion is not buildable on Robinhood today: the repo records no on-chain ETH/stablecoin venue on chain 4663, so every conversion there is a cross-chain bridge order with a fee and a fill delay. The edge version satisfies "no raw native-only flows" in the interface (the user never has to acquire, send or type ETH or SOL) but not economically: between funding and cashing out the user holds ETH or SOL and their dollar balance moves with it. That gap is the main decision for the founder (Q1).

Legend: **[V]** verified by reading the code at the cited line. **[R]** stated by the repo's own comments or docs, not re-verified against a chain or API. **[?]** the repo does not say.

---

## 1. Current state

### 1.1 What "ledger USD" is

| Question | Answer | Where |
|---|---|---|
| Unit | Micro-USD integer, one currency `"USD"` | `src/lib/ledger/assets.ts:199-200`, `accounts.ts:78` [V] |
| Backing asset | A per-chain stablecoin: USDC on Solana, Base, Ethereum; Binance-Peg USDC (18 dp) on BNB; **USDG (Paxos) on Robinhood**; unconfirmed USDC on HyperEVM | `assets.ts:63-130` [V] |
| Who custodies | **The user's own Privy embedded wallet.** Sigma holds no pooled funds and no key. The ledger is a mirror plus a lock book over stablecoins sitting in user wallets | `src/app/api/withdrawals/route.ts:41-54`; custody is read as `balanceOf` over user addresses, `custodyReader.ts:86-131` [V] |
| Deposit → credit | Sidecar `scripts/usdc-deposit-watcher.ts` (launchd `ops/launchd/com.sigma.deposits.plist.template`) sees an inbound stablecoin transfer on a `depositsWatched` chain, credits `USER_PENDING` (chain-scoped), promotes to `USER_AVAILABLE` at finality | `deposits.ts:14-23,102-104`; watcher header `:17-21,33-42`; `chains.ts:306-308` [V] |
| Spendable number | `USER_AVAILABLE`, chain-agnostic | `accounts.ts:207-221` [V] |
| Withdrawal → debit | `POST /api/withdrawals` builds a stablecoin transfer on the chain the value sits on and locks the amount; the user signs; the intent watcher confirms on chain and moves `USER_LOCKED → EXTERNAL_WORLD`. Backend never signs | `withdrawals/route.ts:39-54,526-531`; `useWithdraw.ts:5-16` [V] |
| Native coins | **Not ledger assets.** SOL is sent straight from the wallet, outside the ledger. ETH has no door at all | `WithdrawModal.tsx:201,405-412` [V] |
| Testnet | Robinhood testnet (46630) is not a money chain: `moneyEnabled:false`, `depositsWatched:false`. `STABLE_ASSETS.robinhood` is the mainnet USDG address only | `chains.ts:105-108,128-135`; `assets.ts:115-129` [V] |

Two facts that constrain everything below:

- **The Solana app trades on devnet; the ledger is mainnet.** `.env` pins `SOLANA_RPC_URL` to devnet for the launchpad and DEX (`src/lib/solana/mainnetRpc.ts:4-6`), the wallet's SOL balance in the UI "is a devnet read" (`WithdrawModal.tsx:432-433`), and sigma-dex is "deployed to DEVNET ONLY" (`src/lib/execution/solana/nativeFirst.ts:21-24`) [R]. Devnet SOL has no value, so a USD↔SOL conversion cannot be exercised end to end until the Solana programs are on mainnet.
- **Nothing is deployed on Robinhood mainnet** (`docs/market-readiness-2026-11-15.md:27`, R1) and beta points the `robinhood` slug at testnet (`chains.ts:93-95`) [R]. Testnet has no stablecoin, DEX or bridge in the repo, so a USD↔ETH conversion cannot be exercised on beta either.

So the conversion legs are mainnet-only features. On devnet/testnet only the display work can be shown.

### 1.2 What each trade path spends

| | Robinhood | Solana |
|---|---|---|
| Asset the user funds with today | Nothing in-app. Embedded `0x` address is shown nowhere; `FundWalletModal` is Solana-only (`FundWalletModal.tsx:140-153,176`). User must send ETH to an address they cannot see [V] | SOL or USDC sent to the Solana address, or Privy card on-ramp (`FundWalletModal.tsx:140-153`) [V] |
| Asset the trade spends | Native ETH from the embedded EVM wallet as `msg.value` (`evmTradeCore.ts:580-588,605-613`; balance read `useEvmTrade.ts:126-129,192`; funds check `evmTradeCore.ts:957-964`) [V] | Native SOL from the embedded Solana wallet; dollars → SOL at `TradeViewV2.tsx:3013`, → lamports at `useTokenTrade.ts:95` [V] |
| What a sell returns | Native ETH to the same wallet (`buildSell`/`buildPoolSell`, `evmTradeCore.ts:592-627`) [V] | Native SOL |
| Who converts USD ↔ native | Nobody | Nobody. The ticket only sizes dollars into SOL with an oracle; no asset is converted |
| What exists that could convert | Intents layer: Solana USDC → an EVM token via Relay or deBridge, user-signed, ledger-locked (`intents/quote/route.ts:29-56`, `router.ts:48`). Sell side is hardcoded to Solana (`quote/route.ts:431`). Gated off (`crossChainGate.ts:17-19`) and no shipped screen calls it [V] | In-house aggregator that **prices** PumpSwap/Raydium pools (`execution/solana/venues.ts:262,307`); I found no swap-instruction builder in it. The quote route refuses Solana targets with `USE_EXISTING_DEX` (`quote/route.ts:172`) [V] |
| What is missing | Any ETH deposit door, any USD→ETH leg, any ETH→USD leg, any ETH withdrawal. `sameChainSwap.ts:82` has no Robinhood entry; `positions/sell` returns `NO_DEX_ON_CHAIN` | Any USDC↔SOL swap. Mainnet deployment of the programs the trade calls |
| Withdraw today | USDG via the ledger's per-chain picker; no ETH (`WithdrawModal.tsx:86`) [V] | "SOL" (raw wallet transfer) or "USDC" (ledger) [V] |
| Portfolio / top bar | ETH not counted. `SigmaTopBar.tsx:327-331` and `PortfolioPanel.tsx:225-230` sum ledger USD + SOL×price only; `portfolio/owners.ts:47-50` and `api/portfolio/holdings/route.ts:82-100` read Solana only [V] | Counted |

Other verified defects that sit on this path:

- `PrivySdkHost.tsx:98,427` calls `fundWallet(addr)` with a bare string. The installed SDK (`@privy-io/react-auth` 3.25.0) declares `fundWallet({ address, options })` (`dist/dts/solana.d.ts:309`). The card on-ramp is therefore called with the wrong shape [V].
- `PrivySdkHost.tsx:235-237` warns not to call `fundWallet` for Robinhood until Privy confirms on-ramp support for 4663 [R].
- EVM sponsorship is a flag that is off, and Privy rejects `sponsor:true` when it is not configured (`gas/policy.ts:78-101`; `useEvmTrade.ts:394-396`) [V]. The note that sponsored sends drop the caller's gas limit and need TEE wallets is in the project memory file, not in code I could find in this worktree.

---

## 2. Design

### 2.1 Options for the conversion leg

| | A. Convert at the edges | B. Just-in-time per trade | C. Sigma float (Sigma sells native at oracle price) |
|---|---|---|---|
| Flow | Add funds: USD → native once, into the user's own wallet. Trades spend native as today. Cash out: native → USD once | Every buy: USD → native, then buy. Every sell: sell, then native → USD | Sigma hot wallet holds ETH/SOL inventory. Buy: ledger USD debited, Sigma sends native (or pays the curve). Sell: reverse |
| Custody / trust | Unchanged. User signs everything; backend only builds and broadcasts. Bridge taker risk during the conversion only | Same as A, on every trade | **New.** Sigma holds inventory and a hot key, becomes the user's counterparty at a price Sigma sets, and must receive the user's stablecoin. Changes the "backend never signs" posture and likely the regulatory one |
| Extra latency per trade | None | Robinhood: a bridge fill before every buy and after every sell (seconds to minutes; the repo records no fill times for 4663). Solana: none if swap and buy share one transaction | None |
| Cost, who bears | One bridge/swap fee per fund and per cash-out, folded into the USD figure, user bears. deBridge charges a flat native protocol fee per order (`sameChainSwap.ts:10-12`: $2.37 Base, $3.35 BNB; Robinhood figure not recorded) | That fee on **every trade**, both sides. A flat ~$2-3 fee on a $25 quick buy is 10% | Sigma bears oracle error, inventory drift and rebalancing; can charge a spread |
| Failure modes | Conversion stuck or refunded on the source side (existing intent states handle Solana-source); partial fill not applicable (DLN is all-or-nothing per order); price moves between fund and trade are the user's native exposure; dust stays as native | All of A's, per trade, plus: price moves between the conversion and the buy (two non-atomic steps on Robinhood), a filled conversion followed by a failed buy leaves the user holding native anyway, sells have no return route at all (§4) | Oracle is one unauthenticated CoinGecko call cached 60 s (`solUsdOracle.ts:54-62,147`); with "no max age" a stale rate is a free option against Sigma's inventory. Hot-key theft. Inventory exhaustion halts trading |
| Reuses | Intents quote/submit/settlement, router, Relay/deBridge adapters, ledger lock, deposit watcher (credits the cash-out when USDC lands), `FundWalletModal`, `WithdrawModal` | Same, plus a new atomic composition on Solana and a two-step state machine on Robinhood | Ledger only. New: inventory wallet, pricing, rebalancer, settlement of the user's stablecoin to Sigma, limits, monitoring |
| Build size | Small-medium: ~5 PRs (§7) | Large on Robinhood, and blocked on a sell-side route | Largest, plus an operations burden that never ends |

A fourth idea, a Sigma-owned ETH/USDG pool on Robinhood (the company already owns its pools), would give Robinhood a same-chain venue and make B possible later. It needs seed capital, a wrapped-ETH decision and contract work; `SigmaPool` today is created per token at graduation. Out of scope here; listed as a follow-on (Q8).

### 2.2 Recommended minimal version: A, convert at the edges

**Robinhood (mainnet 4663 only)**

| Step | What happens | Signed by | Existing code | New |
|---|---|---|---|---|
| Deposit | User sends USDC to their Solana address or uses the card on-ramp. Watcher credits ledger USD | user / on-ramp | all of §1.1 | fix `fundWallet` argument shape |
| Add funds to Robinhood | User types "$100". Server quotes Solana USDC → **native ETH on 4663 delivered to the user's own embedded `0x` address**, locks `USER_AVAILABLE → USER_LOCKED`, returns a Solana transaction. Fill confirmed by the intent watcher, lock settles to `EXTERNAL_WORLD` | user (Solana wallet) | `routeIntent`, `lockForIntent`, `/api/intents/[id]/submit`, `scripts/intent-watcher.ts`, `useSignAndSubmit.ts` | a funding route with its own switch (§5), buy token = native, a "funding" marker on the intent, UI in `FundWalletModal` |
| Buy / sell | Unchanged: spends and returns native ETH | user (EVM wallet) | `evmTradeCore.ts` | display only (§3) |
| Cash out | User types "$80" or Max. Server quotes native ETH on 4663 → Solana USDC delivered to the user's **own Solana address**, returns an EVM transaction. When the USDC lands, the deposit watcher credits ledger USD like any deposit | user (EVM wallet) | deposit watcher, `sendEvmEoaTransaction` | EVM-source route build (sell side is Solana-only today, `quote/route.ts:431`), status tracking |
| Withdraw | Unchanged: ledger USD out as a stablecoin | user | `WithdrawModal` USDC path | remove the raw-native choice (Q5) |

Why Solana USDC as the source rather than Robinhood USDG: the intents layer only sells from Solana today, and the repo records no venue on 4663 that turns USDG into ETH (§4). A user whose ledger USD is backed by USDG on Robinhood cannot fund from it in this version; they would withdraw it or wait for a same-chain venue.

**Solana (mainnet only, after the programs are there)**

| Step | What happens | New |
|---|---|---|
| Deposit | As today. A SOL deposit already arrives as native and needs no conversion | none |
| Add funds | USDC → SOL in the user's own wallet, same chain, one transaction. Ledger debit by the same lock/settle pattern | a swap builder. None exists: the in-house aggregator only prices. Venue is a founder decision (Q3) |
| Buy / sell | Unchanged | display only |
| Cash out | SOL → USDC in the user's own wallet; the deposit watcher credits it | same swap builder, reversed |

Solana is the smaller gap in product terms (users can already deposit SOL and see it in dollars) and the less buildable one today (devnet). Recommend Robinhood first, Solana when mainnet is in sight.

**What this version deliberately leaves out**

- Per-trade conversion. Sell proceeds stay native until the user cashes out.
- Protection from ETH/SOL price moves while funds sit in the trading balance. The "USD balance" for that portion is native × oracle and will move.
- Funding Robinhood from stablecoins on Base, BNB, Ethereum or Robinhood USDG.
- Any Sigma-held float, hot key or pooled custody.
- Anything on Robinhood testnet or Solana devnet beyond display.
- Auto top-up at the ticket ("you have $12, add $38 and buy"). It is a natural second step once funding works; it is two signatures and a bridge wait in front of a buy.

**What it means for "no raw native-only flows"**

Met: the user never sees a native-only deposit instruction, never types an ETH or SOL amount, and every figure is USD first. Not met: the user still holds native between the two conversions. If the founder reads the rule as "the user's balance must not move with ETH", only B or C delivers that, and on Robinhood neither is buildable until an on-chain venue exists (§4).

---

## 3. Display

Rule: USD primary, native beside it in smaller type, e.g. `$100.00 · 0.0427 ETH`. One shared formatter so the two never disagree.

| Surface | File | Today | Change | Price source |
|---|---|---|---|---|
| Ticket amount | `TradeViewV2.tsx:3408-3447` | USD only (SOL toggle removed, `:2929`) | add the native amount the order will spend (`amountSol` `:3013`, `usdToWei` `:2882-2886`) | `useSolUsd` / `useNativeUsd("robinhood")` |
| Ticket balance | `TradeViewV2.tsx:3338-3352` | USD of wallet native | add native beside it | same |
| Quote preview, EVM | `TradeViewV2.tsx:3579-3597` | buy: tokens; sell: "X ETH ($Y)", native first (`:3074-3081`) | flip sell to USD first; add ETH spent on buy | same + on-chain quote |
| Quote preview, Solana | none exists | — | add a matching block | `useSolUsd` |
| Top bar | `SigmaTopBar.tsx:327-331` | ledger USD + SOL | add Robinhood ETH; break down as "Cash $X · Trading $Y" | both hooks + `/api/ledger/balance` |
| Portfolio | `PortfolioPanel.tsx:225-230`, `portfolio/owners.ts:47-50`, `api/portfolio/holdings/route.ts:82-100` | Solana only | add Robinhood native and token holdings | hooks; EVM token values need a source (`priceEvmToken` returns `NO_DEX` on Robinhood, `priceEvmToken.ts:244-252`; the curve/pool spot in `evmTradeCore.ts` is the available one) |
| Wallet card | `PrimaryWalletCard.tsx:173-190` | "USD Balance" + "SOL" tiles | add ETH tile, native beside USD | hooks |
| Add funds review | new, in `FundWalletModal.tsx` | — | "$100.00 → about 0.0427 ETH, at least 0.0423" using the **route's own quote and minimum**, not the oracle | bridge quote (`buyMinRaw`) |
| Cash out / withdraw review | `WithdrawModal.tsx:818-821` | "$X in SOL" with no native quantity | "0.0300 ETH → about $69.80, at least $69.10" | bridge quote |
| Fast Buy / presets | `tradePresets.ts:22,50-52`, `quickbuy.ts:27-66`, `LaunchpadPageLayout.tsx:779-783` | USD presets, converted at click with no age check | native beside the dollar figure where space allows | `readSolUsdSync` |

Price source facts [V]: one oracle, public CoinGecko, 60 s server cache, 60 s client poll, last good price kept indefinitely on a failed refresh (`solUsdOracle.ts:147,185-194`; `useSolUsd.ts:28,68-72`). The only max-age gate, `readFreshNativeUsdSync` (120 s), is used on the two create paths only.

Staleness, per the founder's rule (slippage only, no max age):

- For a **conversion**, the binding protection is the route's minimum-out, which the user signs. The oracle is display only and never sizes a conversion. This is consistent with the rule.
- For a **trade**, a stale rate changes how much native a "$100" order spends, not the price it fills at. Slippage does not bound that. With native shown beside USD the user can at least see the size before signing. Recorded as accepted under the founder's rule, not reopened.

---

## 4. On-chain liquidity for ETH ↔ stablecoin on Robinhood Chain, per the repo

| Claim | Source | Status |
|---|---|---|
| No Uniswap deployment on Robinhood; bytecode at the canonical factory/router/quoter addresses was read and is empty | `sameChainSwap.ts:27-29,82,104` | [R]; the addresses checked, the date, and whether testnet was checked are not recorded |
| No DEX, router, quoter or wrapped-ETH address for 4663 or 46630 anywhere in config, contracts or `.env.example` | repo-wide search | [V] by absence |
| Robinhood ETH is valued at Ethereum mainnet's price, because 4663 "has no WRAPPED_NATIVE entry and no configured exchange" | `gas/usdQuote.ts:134-141` | [V] |
| The stablecoin on 4663 is USDG; "Robinhood Chain has no USDC contract" | `assets.ts:115-121` | [R] |
| deBridge DLN supports 4663; quoted live Solana USDC 100 → Robinhood USDG 99.920016 and the reverse | `assets.ts:146-151`, `debridge.ts:14-21` | [R], no date on the quote |
| deBridge quoted Solana USDC 100 → "RH WETH 0.0426880 (~$99.50)" | `debridge.ts:246` | [R]; this is a wrapped token whose address is not recorded, not proven native ETH |
| Relay lists chain 4663 | `relay.ts:170` | [V] that the id is listed; no Robinhood quote is recorded |
| Taker depth on Robinhood "is unproven and may be thin for large orders"; fallback exit is the 7-day canonical bridge | `assets.ts:156-160` | [R] |
| Testnet 46630: no stablecoin, DEX or bridge | `chains.ts:105-108` and absence | [V] by absence |
| Both bridge adapters hardcode 4663 regardless of `NEXT_PUBLIC_ROBINHOOD_NETWORK` | `relay.ts:170`, `debridge.ts:105` | [V] |

To verify before any build (none of these is assumed):

1. Does Relay or deBridge deliver **native ETH** (not a wrapped token) on 4663 from Solana USDC? At $5, $50, $500: output, total fee, fill time.
2. Does either accept **native ETH on 4663 as the source** and deliver Solana USDC? Same sizes. What is deBridge's flat protocol fee on 4663?
3. Is there any same-chain venue on 4663 for USDG ↔ ETH (any AMM, any aggregator)? What is the "RH WETH" contract and can it be unwrapped?
4. Minimum order sizes and observed fill rates on 4663.
5. Does Privy's card on-ramp support 4663?
6. Does Robinhood Chain's gas token behave as plain ETH for a bridge delivery to an EOA (no wrapped default)?

Step 1 of the build order is a read-only script that answers 1, 2 and 4 against the live APIs and writes the numbers into this doc. If 1 fails, the fallback is deliver wrapped ETH and unwrap (one more user transaction), or Option C limited to the funding edge. If 2 fails, cash-out has no route and the founder decision cannot be met on Robinhood without a float or a Sigma-owned pool.

---

## 5. DB and env impact

### SQL (proposed, not run; additive only)

Recommended version needs one statement:

```sql
ALTER TABLE "CrossChainIntent"
  ADD COLUMN "purpose" TEXT NOT NULL DEFAULT 'TRADE';
```

Values: `TRADE` (existing rows and behaviour), `FUND` (USD → native into the user's own wallet), `CASHOUT` (native → USD into the user's own wallet). It lets history, the watcher and support tell a funding order from a token buy. Everything else a funding or cash-out order needs is already on the row: sell/buy chain and token, raw amounts, `notionalMicroUsd`, `buyMinRaw`, `buyFilledRaw`, `sourceTxId`, `destTxId`, `lockTransferId` (nullable, so a cash-out with no ledger lock fits), `quote` JSON for the displayed rate (`prisma/schema.prisma:4889` onward). The Prisma model gains the matching field; no `prisma db push`.

No new tables. No change to the ledger tables: a FUND debits through the existing lock/settle legs, a CASHOUT credits through the existing deposit watcher.

If gas for these orders is recovered in the USD figure (§6), `GasLedger` already has the columns (`schema.prisma:4242`); its `surface` text takes new values `fund` / `cashout` with no schema change.

### Env

| Var | New? | Side | Purpose |
|---|---|---|---|
| `USD_FUNDING_ENABLED` | new | server | Switch for the funding and cash-out routes, default off. Separate from `CROSS_CHAIN_TRADING_ENABLED` so token-buy intents stay off |
| `NEXT_PUBLIC_USD_FUNDING` | new | client | Shows Add funds / Cash out. Off on testnet regardless (`ROBINHOOD_IS_TESTNET`) |
| `USD_FUNDING_MAX_MICRO_USD` | new | server | Per-order ceiling while taker depth on 4663 is unproven |
| `DEBRIDGE_REFERRAL_CODE`, `DEBRIDGE_MAX_COST_BPS` | existing (`.env.example:662-666`) | server | unchanged |
| `ETH_USD_ORACLE_URL`, `SOL_USD_ORACLE_URL` | existing | server | display rate |
| `NEXT_PUBLIC_SOLANA_SPONSOR`, `NEXT_PUBLIC_EVM_SPONSOR`, `GAS_BUFFER_BPS` | existing | both | §6 |
| `SOLANA_MAINNET_RPC_URL`, `ROBINHOOD_RPC_URL` | existing | server | must be set and mainnet for these routes |

### Server keys

None new in the recommended version. The user signs every conversion; the backend builds and broadcasts. Option C would add one inventory hot key per chain that can spend Sigma's ETH/SOL float; that is the main reason it is not recommended.

---

## 6. Gas when the user holds only USD

Constraint: gas coverage is margin-driven and never in a contract. Everything below is app configuration or an env flag.

| Moment | Who needs gas | Minimal answer |
|---|---|---|
| Add funds (Solana-signed) | the user's Solana wallet needs SOL for the fee; a USD-only user has none, and the quote route refuses for insufficient SOL (`intents/quote/route.ts:529-544`) | Solana sponsorship flag `NEXT_PUBLIC_SOLANA_SPONSOR` (`gas/policy.ts:73-75`) for this transaction, cost recovered inside the USD figure via `quoteGasMicroUsd` / `foldGasIntoTotal` (`gas/usdQuote.ts:240,317`). Without it, a USD-only user cannot take the first step |
| Robinhood trades | the EVM wallet | A **native reserve**: Add funds delivers the order amount plus a small gas allowance, and the ticket already holds back gas (`gasReserveWei`, `evmTradeCore.ts:675-679`; 0.001 ETH kept from MAX, `TradeViewV2.tsx:2891`). No sponsorship needed. If `NEXT_PUBLIC_EVM_SPONSOR` is later turned on, the reserve drops to zero by the existing branch |
| Cash out (EVM-signed) | the EVM wallet, plus deBridge's flat native fee as `msg.value` if that rail is used | paid from the native being cashed out; Max leaves exactly the fee |
| Withdraw | as today | unchanged |

The reserve size, the buffer (`GAS_BUFFER_BPS`, default 2500, `usdQuote.ts:60`) and whether Sigma absorbs the Solana-side fee are all env or client constants and can be repriced without a deploy. `GasLedger.marginImpact` (`gas/ledger.ts:50-77`) records whether the buffer held. `PLATFORM_GAS` in the ledger has never been posted to (`accounts.ts:143-156`); this scope does not start.

---

## 7. Build order

| # | PR | Makes true | Depends on |
|---|---|---|---|
| 1 | `scripts/verify-usd-conversion-routes.ts` (read-only, live bridge APIs) + results written into §4 | We know whether native ETH on 4663 is deliverable from Solana USDC and returnable, at what cost and delay. Go/no-go for 3 and 4 | nothing |
| 2 | Display pass: shared `usd · native` formatter; native beside USD on ticket, balance, previews, wallet card; Robinhood ETH in top bar and portfolio; embedded `0x` address shown; `fundWallet` argument fix | Decision's display half is done on every chain, testnet included. No money moves | nothing |
| 3 | Robinhood Add funds: funding route behind `USD_FUNDING_ENABLED`, `purpose` column (SQL shown first), Robinhood tab in `FundWalletModal`, intent-watcher handling for `FUND` | A user with ledger USD can get ETH into their Robinhood wallet without leaving the app | 1 green; Robinhood mainnet contracts deployed (R1) to be useful |
| 4 | Robinhood Cash out: EVM-source build, status tracking, deposit-watcher credit confirmed for bridge deliveries, `WithdrawModal` "Robinhood trading balance" source | ETH returns to ledger USD; the full loop closes on Robinhood | 1 green for the return route |
| 5 | Gas for the first step: sponsorship on the Add funds transaction with cost folded into the USD figure, `GasLedger` rows | A user holding only USD and zero SOL can fund | Privy Solana sponsorship configured (founder dashboard step) |
| 6 | Remove raw native doors: retire the plain "SOL" withdraw choice or move it behind an advanced toggle; Deposit copy leads with USD | "No raw native-only flows" holds in the UI | Q5 |
| 7 | Solana USDC ↔ SOL fund and cash out | Same loop on Solana | Q3; Solana programs on mainnet |

Each of 3, 4 and 7 ships dark behind its switch and is turned on by the founder.

### Open questions for the founder

| # | Decision | Recommendation |
|---|---|---|
| Q1 | Is convert-at-the-edges acceptable as the minimal version, knowing the trading balance is held in ETH/SOL and its dollar value moves between funding and cashing out? | Yes. It is the only version buildable on Robinhood today, and it matches how the Solana balance already behaves |
| Q2 | Robinhood first, Solana second? | Yes. Robinhood has no door at all; Solana users can already fund with SOL, and Solana conversion cannot be tested until mainnet |
| Q3 | For Solana USDC ↔ SOL, may a third-party swap (Jupiter or Relay) sit in the path, given the 2026-08-28 rule that Solana routing is Sigma's own? | Allow it for the funding edge only; token trades stay on Sigma's routing. Building an in-house swap builder for one pair is not minimal |
| Q4 | Fund Robinhood from Solana USDC only in v1 (not from Base/BNB/Ethereum stablecoins or Robinhood USDG)? | Yes. It is the only source the intents layer implements |
| Q5 | Remove the raw "SOL" withdrawal, or keep it behind an advanced toggle? | Keep behind an advanced toggle. Users who deposited SOL should be able to take SOL out without paying a conversion |
| Q6 | Who bears the conversion fee (bridge fee plus any flat protocol fee): the user inside the USD figure, or Sigma? | The user, shown as one all-in dollar figure, with a minimum order size so a flat fee is never a large share |
| Q7 | Does Sigma absorb the Solana network fee on the Add funds transaction (sponsorship on), or recover it in the figure? | Sponsor it and recover it in the figure; a USD-only user cannot otherwise start |
| Q8 | After the minimal version, pursue per-trade conversion on Robinhood via a Sigma-owned ETH/USDG pool, a Sigma float, or neither? | Decide after PR 1's numbers. A Sigma-owned pool fits "we own the liquidity" better than a float and needs no hot key |
| Q9 | Per-order ceiling for funding while Robinhood taker depth is unproven? | Start at $500 and raise on observed fills |
| Q10 | On testnet/beta, show Robinhood ETH in dollars at the mainnet ETH price with a "test ETH" label, or hide the dollar figure? | Show with the label, so the display work is reviewable on beta |

---

## What I verified and what I could not

Verified in code at the cited lines: ledger unit, assets and custody model; deposit and withdrawal lifecycles; what each trade path spends; the intents route's Solana-only sell side and its gate; chain and network config; gas flags; the `fundWallet` signature mismatch against the installed SDK; the display surfaces and the oracle's caching behaviour; the absence of any Robinhood DEX configuration.

Not determined: every external fact in §4's list (native ETH deliverability on 4663, return route, fees, fill times, on-ramp support); whether the deposit watcher credits a bridge-taker delivery identically to a plain transfer (expected, to be confirmed in PR 4); Privy's sponsorship behaviour for Robinhood (the gas-limit and TEE notes are in the project memory file, not in this worktree's code); exact JSX lines for some `WithdrawModal` controls. `platform-audit-report/ROBINHOOD-TRADING-SCOPE.md` is not present in this worktree and was not read.
