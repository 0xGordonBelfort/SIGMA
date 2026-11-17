# Custom pairs: a launch chooses its quote asset

**Status: D2, the release shape, the issuer-pause carve-out and the quote asset
decided 2026-09-20 (§5.5–§5.8). Everything else open. Nothing built.**
Unlike `docs/dual-chain-curve.md`, which records a decision, this began as a
register of **open questions** that refuses to answer them, because every one has
a default that gets chosen silently by whoever writes the first line of code. One
has now been answered by the founder; the other fourteen have not.

> ⚠️ **2026-10-17:** "Nothing built" above is no longer true of Solana — the
> program half of the quote asset is built and on devnet. See §2.1's note.

> ⚠️ **CODE-STATE ADDENDUM, 2026-09-21.** §2 below records what the code did on
> 2026-09-20, and three of its premises have since changed. The DECISIONS are
> untouched; only the terrain they were surveyed on moved.
>
> * **The fork crate is gone.** Phase C merged `sigma-launchpad-bigred` into
>   `sigma-launchpad` and deleted it, so every `programs/sigma-launchpad-bigred/…`
>   path below is dangling — the same lines now live in `programs/sigma-launchpad/`.
>   `verify-fork-parity.mjs` was retired with it.
> * **`sigma-dex-testonly` is gone too**, deleted for the same reason: it was a
>   byte-identical copy of `sigma-dex` whose only difference was a
>   `LAUNCHPAD_PROGRAM_ID` pointing at the fork. `tests/big-red.ts` now exercises
>   the real DEX.
> * **The Squads strip is DONE** (Phase A) — all 29 occurrences across 12 files,
>   both shipped IDL JSONs included. The ⚠️ note in §3 that sizes the strip is
>   now a record of what was done, not work outstanding.
>
> Unchanged and still the point: the authority guarantee is **procedural, not
> structural**, because the key that holds the authority role is also the BPF
> upgrade authority. Deleting a crate did not change that.

The feature: a creator picks what their token is priced and traded against —
native coin, a stablecoin, or an approved tokenized stock/ETF — instead of the
one asset the curve is deployed with. pump.fun calls this **Custom Pairs**
(shipped 2026-09-09, ~93 quote assets, quote mint is a field on the
bonding-curve account, `Pubkey::default()` = SOL, pairing permanent once set).
Pons V2 on Robinhood Chain does the same with an **owner-mutable allowlist**,
each asset carrying its own graduation threshold and decimals, specifically so a
creator cannot fake a price by pairing against a token they control.

§2 is what the code does today, verified. §3 is a defect that must be fixed
whether or not this feature ships. **§5 is the one commitment in this file** —
the gating decision, now signed. §6 is the register of everything still open, and
nothing in it is a commitment.

---

## 1. Why this needs saying

The repository already contains a **"Pair with USDC" toggle in the create
flow**, a `TokenLaunch.pairUsdc` column, and four render surfaces that draw a
"USDC pair" badge. None of it reaches a contract. Read cold, that looks like a
feature that is half-built and needs finishing.

It is not half-built. It is a label with no mechanism behind it, and one of its
render paths **invents the value from a hash of the mint address** — so the
badge appears on real markets whose creator never asked for it. Building a
quote-asset selector next to that, without removing it, produces two sources of
truth for the same claim, one of which is fiction.

There is a second reason. The curve's arithmetic is **already denomination
-agnostic and there is a shipped gate that proves it**
([verify-curve-parity.mjs:254-272](scripts/evm/verify-curve-parity.mjs:254) §2,
"QUOTE-SCALE INVARIANCE"). That makes this feature look like a small change. The
math genuinely is a small change. Everything around the math — transport,
decimals, valuation, pricing, fee custody, graduation, the USD-first law — is
not, and the proof that the math is fine is exactly what will be cited to argue
that the rest is fine too.

---

## 2. What the code does today

Verified against source on 2026-09-20. Every citation below was opened.

### 2.1 Neither chain has any concept of a quote asset

> ⚠️ **CORRECTED 2026-10-17 — Solana now has one; EVM still does not.** The
> table below is the code of 2026-09-20 and stays as that record. Since the
> Phase I round (on devnet since 2026-10-16 in the `f294aa37` launchpad and DEX
> builds), `sigma-launchpad` carries `QuoteConfig` `["quote", mint]` with an SPL
> quote vault beside the lamport path, `buy_v2` / `sell_v2`, and a quote branch
> of `migrate` into sigma-dex's `init_pool_quote` / `PoolQuote`; Big Red accrues
> into and fires from `["bigred_vault", mint]` on a quote market. The two
> `SigmaBondingCurve` / `SigmaPool` / `SigmaBigRed` rows are unchanged — the EVM
> side still takes `msg.value` only.
>
> Nothing beyond SOL is selectable yet, for reasons that are now about the
> client and the program's admission rules rather than a missing vault: the web
> client has no pair-market path (no `init_quote_config` / `buy_v2` / `sell_v2`
> builders, and the DEX hook passes no quote leg — F216) and trade accounting is
> SOL-only (F217);
> the launchpad admits only 9-decimal pair assets and refuses transfer-fee /
> transfer-hook mints. Current state: `docs/quote-vault-phase-i.md`'s note and
> `TRANSPORT_SUPPORT` / `PAIR_REASON` in `src/lib/launchpad/quoteAssets.ts`.

| | Quote side | Where it lives |
| --- | --- | --- |
| `sigma-launchpad` (Solana) | **Lamports** | The `Market` PDA **is** the vault — SOL is native lamports on the program-owned account ([lib.rs:5-9](programs/sigma-launchpad/src/lib.rs:5)) |
| `sigma-dex` (Solana) | **Lamports** | Pool PDA's own lamports above rent-exempt minimum ([state.rs:18-19](programs/sigma-dex/src/state.rs:18)) |
| `SigmaBondingCurve` (EVM) | **Native wei** | `msg.value` on a `payable` buy ([:534](contracts/evm/SigmaBondingCurve.sol:534), [:541](contracts/evm/SigmaBondingCurve.sol:541)) |
| `SigmaPool` (EVM) | **Native wei** | One `payable` swap entrypoint ([:414-419](contracts/evm/SigmaPool.sol:414)), `payable` `addLiquidity` |
| `SigmaBigRed` (EVM) | **Native wei** | Two value-bearing calls into the pool ([:370](contracts/evm/SigmaBigRed.sol:370), [:470](contracts/evm/SigmaBigRed.sol:470)) |

**There are THREE launch instructions, not two.** `sigma_launchpad::create_launch`,
`sigma_launchpad_bigred::create_launch` (a separately deployed fork with its own
`declare_id!`, [lib.rs:181-185](programs/sigma-launchpad-bigred/src/lib.rs:181)),
and `SigmaBondingCurve.createLaunch`. A plan that says "both launchpads"
under-scopes the work by one deployed program.

**There is no router or aggregator on either chain.** Not in `contracts/`, not
in `programs/`. The pool is called directly. So "does the router need changes?"
has no subject — the change lands in the pool and in every direct caller.

### 2.2 The EVM curve's quote scale is price-calibrated, not merely decimals-scaled

`initVirtualQuote`, `graduationQuote` and `minBuyQuote` are `immutable`
([:229](contracts/evm/SigmaBondingCurve.sol:229),
[:231](contracts/evm/SigmaBondingCurve.sol:231),
[:234](contracts/evm/SigmaBondingCurve.sol:234)), with `graduationQuote` derived
from `initVirtualQuote` by the 85/30 constant
([:397](contracts/evm/SigmaBondingCurve.sol:397)). There is no setter.

⚠️ **The tempting simplification is wrong.** "An 18-decimal ERC-20 needs no
change to these" is false. The deploy script back-solves `initVirtualQuote` from
a **4.2 ETH** graduation target
([deploy-launchpad.ts:117-118](scripts/evm/deploy-launchpad.ts:117)) and derives
`minBuyQuote` by dividing a **USD** floor by an operator-supplied `--eth-usd`
rate ([:123](scripts/evm/deploy-launchpad.ts:123)). Reusing those values against
an 18-decimal stablecoin graduates a market at ~4.2 dollars.

There are **two independent axes**, and the second one hides behind the first:

- **Decimals** — a 6-decimal quote needs raw values 1e12 apart.
- **Valuation** — any asset whose unit price differs from ETH's needs new values
  *even at matching decimals*.

§2 of `verify-curve-parity` already proves the decimals axis is safe. Nothing
proves anything about the valuation axis, and nothing checks it.

### 2.3 The curve math itself needs no change

`feeCut`, `buyTokensOut`, `quoteInForTokens`, `grossUp`, `sellQuoteOut` are
`public pure`, take every operand as an argument, and contain no scale constant
— `grep -n 'e18|ether|1e9|1e6'` over the whole file hits only the three
token-side constants ([:184-186](contracts/evm/SigmaBondingCurve.sol:184)). This
is the one part of the feature that is genuinely free.

### 2.4 Fee custody is single-asset on both chains

`claimable` is a flat `mapping(address => uint256)` of wei
([:334](contracts/evm/SigmaBondingCurve.sol:334)) with five credit sites and a
one-argument `claim()` that drains the whole balance
([:852-857](contracts/evm/SigmaBondingCurve.sol:852)). On Solana the creator leg
is paid **in real time on every buy and every sell**, by two different
mechanisms, and **all SOL leaving the Market PDA moves by direct lamport
arithmetic, never by CPI**.

### 2.5 The denomination assumption is in the database schema

Not only in code. `TokenTrade.solLamports`
([schema.prisma:3179-3181](prisma/schema.prisma:3179)),
`DexSwap.solLamports` ([:3265](prisma/schema.prisma:3265)) and its fee split
`referralLamports / creatorLamports / houseLamports / lpLamports` under the
comment *"(lamports, SOL-denominated)"* ([:3270-3274](prisma/schema.prisma:3270)),
plus `TokenLaunch.virtualSolLamports` ([:2806](prisma/schema.prisma:2806)) and
`raisedLamports` ([:2817](prisma/schema.prisma:2817)).

**This repo has already adjudicated this exact problem once.**
`Collection.mintPrice` carries a ⚠️ saying a native-denominated price column
*"stopped being coherent the moment a collection could live on Ethereum or
Robinhood: lamports mean nothing there"*, and the remedy chosen was an
**additive micro-USD column that WINS over the legacy pair**, old rows left
alone ([schema.prisma:3705-3722](prisma/schema.prisma:3705)). The same paragraph
states the product rule this whole document has to obey: *every figure a user
sees is USD and the chain is a backend detail*.

### 2.6 Two pricing engines, both single-rate, both native-only

- [indexMarkets.ts](src/lib/evm/indexMarkets.ts) — Robinhood, prices everything
  through an ETH/USD rate.
- [aggregateSweep.ts](src/lib/launchpad/aggregateSweep.ts) — the larger Solana
  twin. Hardcodes `LAMPORTS_PER_SOL` ([:44](src/lib/launchpad/aggregateSweep.ts:44))
  and `TOKEN_DECIMALS = 6` ([:45](src/lib/launchpad/aggregateSweep.ts:45)),
  fetches **one** rate before the loop ([:63](src/lib/launchpad/aggregateSweep.ts:63)),
  and is the sole writer of `lastPriceUsd` / `marketCapUsd` / `volume24hUsd` /
  `change24hPct` for every Solana launch.

The oracle knows **exactly two assets, keyed by chain on purpose**:
`Record<FeeChain, AssetSpec>` with SOL and ETH, each carrying hand-set
plausibility bounds ([solUsdOracle.ts:152-158](src/lib/launchpad/solUsdOracle.ts:152)).
The comment says the keying exists *"so a caller that already has a FeeChain in
hand cannot pick the wrong rate by picking the wrong name."* A per-market quote
asset destroys that guarantee by construction, and there is no way to write
plausibility bounds for an asset a creator supplies at launch time.

On chain 4663 there is **no Uniswap deployment to quote against** — `robinhood`
is deliberately absent from both `UNISWAP` and `WRAPPED_NATIVE`
([sameChainSwap.ts:81](src/lib/execution/sameChainSwap.ts:81),
[:103](src/lib/execution/sameChainSwap.ts:103)).

### 2.7 There is no EVM trading path in the app at all

Every EVM write goes through `sendEvmEoaTransaction` — five call expressions in
four files: `createLaunch`, withdrawal broadcasts, same-chain position sells
(approve + swap, which can never resolve to 4663), and a dev-only Base recovery
harness. [tradeChainGuard.ts](src/lib/launchpad/tradeChainGuard.ts) exists
specifically to make Solana trade surfaces refuse EVM mints politely.

**Custom pairs on EVM cannot ship as a user-visible feature until the EVM trade
leg exists**, because native-quote EVM markets cannot be bought or sold today
either.

### 2.8 Nothing is deployed where it would hold money

- Every **Sigma-owned** Solana program is devnet-only; no `*_MAINNET` program-id
  var is set anywhere, so `pickProgramId()` returns null on mainnet
  ([programIds.ts:22-25](src/lib/solana/programIds.ts:22)).
- `NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM` is absent from `.env`, `.env.local`,
  `.env.example` and all three Vercel pulls — the EVM launchpad is not deployed
  in any environment, and is not currently deployable.

⚠️ **Do not write "greenfield" without qualifying it.** Two things are true at
once: no Sigma launchpad or DEX market holds real funds, **and** the app runs
live mainnet money rails today (Relay + deBridge cross-chain quoting USDC;
mainnet PumpSwap/Raydium pricing the entire Live Tokens board). It is also not
greenfield with respect to account layout: devnet market state exists under
`MARKET_LAYOUT_VERSION` 1 and `verify-fork-parity` pins the 190-byte `Market`.

---

## 3. ⚠️ The badge that is already lying — fix or kill, independent of this feature

**This is not a decision. It is a live defect, and it ships in the same create
flow a quote-asset selector would touch.** It must be closed in the same pass or
the new selector inherits a broken sibling.

### 3.1 What the user is told

The create flow shows an **enabled** toggle
([LaunchCreateInline.tsx:1079-1089](src/components/launchpad/LaunchCreateInline.tsx:1079)):

> **Pair with USDC** — Create your coin with USDC liquidity.
> *(hover)* Launches your coin paired against USDC instead of SOL, so its price
> is quoted in dollars and isn't affected by SOL's volatility.

Its sibling cards are live controls (since the fee-split pivot of 2026-10-11
the creator leg is divided team / dev / holders by three sliders summing to
the leg — `docs/fee-split-pivot-2026-10-11.md` §6; on a pair market the
holders slider is 0 and disabled, O6, because the holders vault is
SOL-denominated until Gold admits the pair asset). This one is not.

### 3.2 It is wrong in four independent ways

1. **No program implements it.** All three launch instructions are fixed at
   deploy time; the flag's entire life is a DB boolean and a JSON field.
2. **On Robinhood Chain there is no USDC at all.** The stable there is **USDG**,
   Paxos-issued, 6 decimals, `canonical: false` with its own depeg risk note
   ([assets.ts:116-128](src/lib/ledger/assets.ts:116)). The file's header says it
   outright: *"Robinhood USDG 6 PAXOS — not USDC at all."*
3. **The toggle is not chain-gated.** `pairUsdc` is missing from the
   `unsupported` refusal array
   ([:677-695](src/components/launchpad/LaunchCreateInline.tsx:677)) that its
   siblings are on, and `submitRobinhood`'s POST body
   ([:601-617](src/components/launchpad/LaunchCreateInline.tsx:601)) drops it
   silently — the exact failure the refusal block was written to prevent.
4. **The DexScreener pair badge is unconditional.** Unlike the perk badge above
   it, it has no `&&` guard, so its false branch renders a **◎** glyph with the
   tooltip **"Pairs with SOL — figures shown in USD"** on every Base / BNB /
   Ethereum / HyperEVM / Robinhood row
   ([DexScreener.tsx:880-906](src/components/launchpad/DexScreener.tsx:880)).
   ⚠️ `verify-usd-surfaces` §2 bans exactly that glyph — but its `USER_FACING`
   scope is an **eight-file enumerated list**
   ([:411-428](scripts/verify-usd-surfaces.mjs:411)) that does not include
   `DexScreener.tsx`. The gate that exists for this is not looking at it.

### 3.3 The root cause is worse than the column

⚠️ **Renaming or migrating the Prisma column does not fix the badge.**

[`serializeForCard`](src/lib/launchpad/serialize.ts:92) carries `chain` but
carries **no feature flags at all**. So every surface that rebuilds features
from a serialized launch falls through to
`terminalEntryFromLaunch` → `buildEntry` →

```ts
pairUsdc: unit(mint, 251) > 0.8     // terminalData.ts:327
```

— **the flag is fabricated from a hash of the mint address.** Roughly 20% of
real, persisted launches display a "USDC pair" glyph nobody opted into, and
[adapters.ts:83](src/components/cuecards/adapters.ts:83) copies that invented
value into cue cards so it "agrees everywhere". Agreeing everywhere about a
fabricated value is not a virtue.

Two live paths reach a persisted Robinhood row this way
([TerminalQCardGrid.tsx:53](src/components/cuecards/TerminalQCardGrid.tsx:53),
[LaunchpadPageLayout.tsx:500](src/components/launchpad/LaunchpadPageLayout.tsx:500)),
because the fair-launch query has no chain predicate — correctly, since
Robinhood rows are written with the same `kind` and `status`.

### 3.4 The close-out list

**KILL — fabrication sites. These assert something untrue about a real market.**

| Site | What it does |
| --- | --- |
| [terminalData.ts:327](src/components/launchpad/terminalData.ts:327) | Derives the flag from a mint hash. The worst one — it is the source `adapters.ts` copies. |
| [dexScreenerData.ts:453](src/components/launchpad/dexScreenerData.ts:453) | `hash(t + ":usdc") % 4 === 0` — fabricates for ~25% of fixture rows. |
| [dexScreenerData.ts:204](src/components/launchpad/dexScreenerData.ts:204) | Hardcodes `pairUsdc: false` for every real `/api/market-tokens` row — this single line is what makes the screener tell every trader "Paired with SOL". |
| [TrenchesPreviewClient.tsx:95-110](src/app/trenches-preview/TrenchesPreviewClient.tsx:95) | 14 demo rows, 6 with `pairUsdc: true`. Pure demo props. |

**FIX FIRST — the hole that makes the fabrication reachable:**
[`serializeForCard`](src/lib/launchpad/serialize.ts:92) must carry the feature
flags, or every downstream adapter keeps inventing them.

**MIGRATE — writers, readers, types, render sites** (each becomes a quote-asset
reference, not a boolean; a boolean cannot carry "USDG"):

- Column [schema.prisma:2860](prisma/schema.prisma:2860) *(the applied migration
  stays — history is immutable; this lands as a new one)*
- Pipeline [launchPipeline.ts:112](src/lib/solana/launchPipeline.ts:112), `:529`, `:566`
- Writers [metadata/route.ts:641](src/app/api/launchpad/metadata/route.ts:641), `:684` —
  and add the per-chain validation this line has never had
- The Robinhood writer [evm/record/route.ts:172-211](src/app/api/launchpad/evm/record/route.ts:172),
  which never touches the flag at all
- Readers `metadata/route.ts:852`, [newest/route.ts:147](src/app/api/launchpad/newest/route.ts:147),
  [terminal/board/route.ts:172](src/app/api/terminal/board/route.ts:172),
  [[mint]/route.ts:82](src/app/api/launchpad/[mint]/route.ts:82) — four, not three
- Render sites [TerminalTokenRow.tsx:1276](src/components/launchpad/TerminalTokenRow.tsx:1276)
  (+ hover copy `:2125`), [TokenTradingView.tsx:658](src/components/launchpad/TokenTradingView.tsx:658),
  [CreatorTokenCueCard.tsx:173](src/components/cuecards/CreatorTokenCueCard.tsx:173),
  [DexScreener.tsx:880-906](src/components/launchpad/DexScreener.tsx:880) — **both branches**
- Types `terminalData.ts:93`, `dexScreenerData.ts:252`, `cuecards/types.ts:58`,
  `CreatorTokenTimelineList.tsx:209`, `terminal/source.ts:173`
- The repo's own provenance index [fieldMap.ts:123](src/lib/terminal/fieldMap.ts:123)

**If the selector is not built in this pass**, the toggle must be disabled at the
control with honest copy — not left enabled.

ℹ️ Out of scope, and deliberately: the Liquidity section's "USDC pairs" filter
chip sits over a pool list that is **empty outside DEMO_MODE**
([liquidityMock.ts:144-146](src/components/launchpad/liquidityMock.ts:144)). It
is a demo fixture implementing an approved spec's Phase 1, not a live lie.

---

## 4. What would have to change

### 4.1 EVM

| Area | Change |
| --- | --- |
| Transport | `msg.value` → pull/push helpers. Buys become amount-argument; `address(0)` = native, mirroring pump.fun's `Pubkey::default()`. |
| Scale | `initVirtualQuote` / `graduationQuote` / `minBuyQuote` move from `immutable` to per-market, snapshotted at creation and immutable thereafter — the same discipline `Market.bigRed` already has. |
| Accounting | `claimable[asset][who]`; `claim()` gains an asset argument. |
| Market struct | `quoteAsset` **appended after `pool` (`:327`)** — the getter is decoded positionally by at least three off-chain readers. |
| Pool | Same transport treatment; `seed()`'s floor and `skim()`'s surplus read `balanceOf`. |
| Big Red | ERC-20 path approves the pool and calls a non-payable swap. |
| Size | The curve was 10.86 KB *before* Big Red's bytecode was factored out into a factory. EIP-170's 24 KB is a live constraint — measure at every step; split the ERC-20 path into its own deployment rather than deleting comments to fit. |

### 4.2 Solana

The structural problem is that **the `Market` PDA is the vault**. An SPL quote
needs a separate quote token account under the vault PDA, `migrate`'s direct
lamport arithmetic becomes a `token::transfer`, and the DEX's "lamports above
rent" reserve convention needs a second vault.

**The repo has already decided how to add per-market state here**, and the
answer is *not* to grow `Market`.
[docs/market-layout-migration.md](docs/market-layout-migration.md) records
**Option A — a sibling PDA keyed by mint**, created unconditionally by
`create_launch` so the account can be **required** with a seed constraint.
The rationale transfers exactly:

> If it were optional, a caller could omit it, and the program would read the
> absence as "Big Red disabled".

A quote asset read as "absent ⇒ native" by an omitted account is the same defect
with the entire raise behind it.

### 4.3 App layer

`bondingProgress` keyed by market not chain; both pricing engines per-asset;
the schema's `*Lamports` columns; the creation UI; and the **EVM trade leg that
does not exist yet**.

### 4.4 Gates that go red

| Gate | What breaks |
| --- | --- |
| [verify-curve-parity §5b](scripts/evm/verify-curve-parity.mjs:533) | Pins `buy()`/`sell()` parameter lists **by regex** and asserts `refund = msg.value - executedGross;` inside `buy()`. All three die if `msg.value` becomes an argument. |
| [verify-curve-parity §6b](scripts/evm/verify-curve-parity.mjs:571) | Bans **any** USD quantity from the scale's derivation, under any name — and pins the exact deploy expression. |
| [verify-curve-parity §2](scripts/evm/verify-curve-parity.mjs:254) | Where a 6-decimal fourth scale would be added. All three current scales are 18-decimal ETH. |
| `verify-fork-parity` | Pins `Market` at 190 bytes across both programs. |
| [verify-usd-surfaces §2](scripts/verify-usd-surfaces.mjs:471) | **Enumerated twice over, and both enumerations are already short.** Its ban list is six symbols and two glyphs, so it would happily pass "1,200 USDG" — the gate stops enforcing its own rule the moment the asset set becomes open. And its `USER_FACING` scope is eight named files ([:411-428](scripts/verify-usd-surfaces.mjs:411)), which is why the live ◎ in §3.2(4) has never tripped it. Both lists need a different shape, not more entries. |
| `harness-fee-split`, `FeeSplit.t.sol` | Single-asset fee assertions. |

---

## 5. D2 is a gate, not a register entry

Everything in §6 can be answered in sequence. This one cannot: it decides
whether the other fourteen are being answered for one product or two, and it is
a **founder decision**, because overriding `docs/dual-chain-curve.md` is a
founder act rather than an engineering one.

### 5.1 The decision that blocks is not the one the doc appears to make

⚠️ `docs/dual-chain-curve.md` makes **two separable claims under one word**, and
they have opposite build statuses. Reading them as one claim is what makes this
look either trivial or impossible, depending on which half you happen to read.

| | The claim | Status |
| --- | --- | --- |
| **Build-time** | *"A divergence between the two curves' arithmetic is a mirroring bug"* ([:26-28](docs/dual-chain-curve.md:26)) | **BUILT AND GREEN.** [verify-curve-parity.mjs](scripts/evm/verify-curve-parity.mjs) — 956 lines, in `verify:all`, mutation-tested, opening line *"Prove the Solidity curve is a faithful mirror of the Rust curve"* ([:2](scripts/evm/verify-curve-parity.mjs:2)), with cross-chain identity assertions including §7's *"Same FRACTION of supply on both chains"* ([:832](scripts/evm/verify-curve-parity.mjs:832)). |
| **Runtime** | One canonical curve on Solana; Robinhood *reads* its state; one relay seam; "Solana wins" | **UNBUILT — and UNREPRESENTABLE.** `"the relay is the single seam"` appears once in the repo, in that doc. `TokenLaunch.mint` is `@unique` and is *"the row's identity across chains"* ([schema.prisma:2731](prisma/schema.prisma:2731)); `TokenLaunch_contract_chain_ck` pins chain to identifier ([launch-chain.sql:38-43](prisma/sql/2026-09-06-launch-chain.sql:38)); there is no linking column. **A mirrored launch cannot be expressed in this schema.** |

And the runtime architecture that *is* shipped is the opposite one, with a gate
holding it in place: `verify-indexer` §1, *"One writer per column, partitioned by
chain"* ([:45](scripts/verify-indexer.mjs:45)), fails the build unless the Solana
sweep and the EVM indexer each carry their own chain filter *"so the partition
has no overlap."*

**So the earlier framing — "the mirror is unbuilt, so the carve-out is free" —
is half wrong.** The runtime half is free. The build-time half is a running
proof, and it is the half D2 collides with.

### 5.2 Why a doc-only carve-out is the worst outcome

A carve-out written into `dual-chain-curve.md` alone turns **nothing red**.
`verify-curve-parity` keeps passing, still asserting a mirror relationship over a
class of market the doc has just exempted from mirroring.

> A passing gate whose stated purpose no longer matches the doctrine is worse
> than a missing one, because the next reader takes it as evidence.

Compounding it, **"mirror" already means two different things in two green
gates**: the DB row in `verify-indexer` §2b, *"Graduation is read from the CHAIN,
not the mirror"* ([:126](scripts/verify-indexer.mjs:126)) — where the chain wins —
and the EVM curve in `dual-chain-curve.md:23-24`, where 4663's own state does
*not* win. One word, opposite authority claims, both shipped. An implementer
reads the gate, not the doc.

### 5.3 The option space, narrowed

**A-WIDE IS FORBIDDEN.** Not undecided — ruled out, and it must be named in the
amendment so it cannot be rediscovered. "The creator picks a *class* (native /
stable / equity) and each chain resolves its own entry" fails three ways at once:

1. A class word maps to **Circle USDC on Solana and Paxos USDG on Robinhood** —
   different issuer, `canonical: false`, independent depeg risk
   ([assets.ts:115-128](src/lib/ledger/assets.ts:115)). That is §3's `pairUsdc`
   lie promoted from a defect to a feature.
2. A class↔asset equivalence table both chains must agree on is **a second
   cross-chain seam**, added for convenience, in the name of protecting the
   single-seam rule ([dual-chain-curve.md:56-59](docs/dual-chain-curve.md:56)).
3. It re-opens D8 immediately: if the stable entry differs per chain, choosing a
   graduation point in that class *is* choosing a dollar figure, which §6b bans
   by shape ([:571-590](scripts/evm/verify-curve-parity.mjs:571)).

That leaves three live options:

| | What it is | What it costs |
| --- | --- | --- |
| **A-narrow** | One quote asset per chain, chain-derived. The creator picks the chain, which they already do. | **Does not ship Custom Pairs.** It ships an honest description of what exists, plus a deletion. §3's close-out shrinks to a KILL list. Forecloses tokenized equities — chain 4663's differentiating asset class — permanently, and records a *strategic* concession as a *technical* constraint. |
| **B-exempt** | Mirroring applies to native-quoted launches only; a non-native-quoted market is single-chain by construction. | Manufactures a permanent, trader-visible class whose cross-chain behaviour the UI must explain on boards that interleave chains. Needs a backfill decision for what an absent quote field means. |
| **C-reopen** | Two independent per-chain launchpads. | The most accurate description of today's runtime, and **the only irreversible option.** `TokenLaunch.ticker` has no uniqueness constraint anywhere ([schema.prisma:2745](prisma/schema.prisma:2745)), so C makes "launch twice" the expected workflow with no defence against a cross-chain ticker squat. It must never be reached *by default*. |

⚠️ **B's premise as first written here was wrong.** §6's D2 originally said
*"there may be no common quantity to mirror."* That is **disproven by this
repo's own green gate**: §2 proves token amounts are bit-identical under any
quote scale, and §7 states outright *"the denominations differ, the shape must
not."* The mirrorable quantity is token-side and denomination-free.

B survives only when restated on **existence**:

> A market whose quote asset exists on only one chain has no counterpart on the
> other chain to mirror.

Tokenized TSLA on 4663 has no Solana side; USDG settles only on 4663. That claim
is unarguable, and §2 does not touch it.

### 5.4 The artifact that must exist before the first line of code

Both judging lenses reached **the same artifact despite picking different
options** — so this list is required under A, B *and* C. It is **one
founder-signed commit**, and it is not a paragraph:

1. **Amend [docs/dual-chain-curve.md](docs/dual-chain-curve.md) to split its
   single mirroring claim into the two separately-statused claims of §5.1** —
   BUILT (token-side: the 85/30 shape, the exhaustion invariant, the 20.69%
   reserved fraction) versus UNBUILT-AND-UNREPRESENTABLE (relay, reader, "Solana
   wins"). State that **quote-side quantities are per-chain by design and are not
   mirroring bugs**, in the "What stays true regardless" list beside the 85 SOL /
   4.2 ETH entry and "Two fee schedules, never blended" — which already legislate
   divergence of exactly this species. Forbid **A-wide** by name.
2. **Re-scope [verify-curve-parity.mjs](scripts/evm/verify-curve-parity.mjs) in
   the same commit.** Rewrite its line-2 thesis and §7 to name *which* properties
   mirror and which explicitly do not (quote denomination, graduation point, and
   now quote asset). ⚠️ Draft this against §6c ([:757-819](scripts/evm/verify-curve-parity.mjs:757)),
   which pins `fees.ts`'s vocabulary prose **by regex** — the file a carve-out
   most naturally touches is one a green check is holding still.
3. **Break the "mirror" vocabulary collision** of §5.2, in the same pass.
   Renaming the DB-row sense in `verify-indexer` is the cheaper edit.

Also settle **"one canonical price history"**
([dual-chain-curve.md:15](docs/dual-chain-curve.md:15)) while the file is open:
it is already contradicted by
[chart/route.ts](src/app/api/launchpad/[mint]/chart/route.ts), which returns an
explicit no-index verdict for EVM mints and emits a quote-denominated series with
`priceUsd` null. Say whether it means one series in token-count terms, or one USD
series with the mirror a derived view and a named writer. It cannot mean both.

### 5.5 DECIDED 2026-09-20 — B-exempt, with class-based selection

**Founder decision. D2 is answered.**

> A creator picks a quote-asset **class** (native / stable / equity). The class
> resolves to that chain's entry — Solana → USDC, Robinhood → USDG — and a market
> whose quote is **not** the chain's native asset is **single-chain by
> construction** and never mirrors.

**The A-wide ban stands, and is not being overridden.** A-wide's fatal objection
was that a class↔asset equivalence table is a *second cross-chain seam*
([dual-chain-curve.md:56-59](docs/dual-chain-curve.md:56)). Under this decision
that table **never exists**: the class resolves exactly once, on the market's own
chain, because the market exists on only one chain. The seam rule is preserved
structurally rather than by promise — the banned artifact is unbuildable, not
merely forbidden.

⚠️ **The decision was initially recorded as "A-narrow", which is a different
option** — one asset per chain, creator picks only the chain, feature not built.
The mechanism described alongside it ("creator picks a class, each chain resolves
its own entry") is A-wide's. Neither label survived; the reconciliation above is
what was meant and what is signed. Recorded because a future reader will
otherwise find "A-narrow" in a commit message and build the wrong product.

**What this commits to, and what it costs:**

- Two classes of market exist, permanently, and the UI must say which chains a
  market lives on. That copy is a deliverable, not a detail.
- B's own killshot still applies and is not dissolved by the decision: **the
  carve-out is unfalsifiable today**, because there is no relay to be exempt
  from. The §5.4 gate is what makes it falsifiable later; without it this is a
  sentence.
- §9's EVM-first ordering is the mechanism by which B decays into C. It must be
  reversed or instrumented — see the ⚠️ at the end of §9.
- D3 (one pool per token vs per (token, quote)) is now answerable in the
  restrictive direction without loss, since a market has exactly one quote on
  exactly one chain.

**Also decided:** the [§5.4](#54-the-artifact-that-must-exist-before-the-first-line-of-code)
commit is **step one, before any code** — see
[docs/custom-pairs-plan.md](docs/custom-pairs-plan.md) Phase 0.

### 5.6 DECIDED 2026-09-20 — the release shape

Two further founder decisions, recorded here because this file is the register
and a reader of §5.5 alone would otherwise build the wrong product:

> **Both chains ship in one release, with asymmetric v1 class tables.** EVM v1:
> native + stable (USDG). Solana v1: native + stable (USDC) + equity (Ondo
> STRCon). STRC reaches EVM only when a bridgeable wrapper exists on 4663.

⚠️ **AMENDED — the equity asset is now Backed `STRCx`, not Ondo `STRCon`** (§5.8 of the register). The quote above is the decision as originally signed and is left unedited; STRCon was rejected on float (~350 tokens, ~$34.5k notional).

> **Contract changes never land in the same commit window.** Every cross-chain
> gate here is a *two-reference* gate — it holds one chain still and measures the
> other. Move both at once and each check becomes a co-mutation that cannot fail.

⚠️ **This inverts the critical path.** §9's EVM-first reasoning rested on EVM
being the smaller change. That is still true and now irrelevant: **Solana** v1
carries the equity class, the halt gate, the Big Red fork merge and the keeper
rewrite, while EVM v1 carries neither an equity class nor an oracle on the
curve's hot path. Solana gates the release date.

⚠️ **And it removes one of the two B→C mitigations.** §5.5 said the EVM-first
ordering "must be reversed or instrumented". **Reversal is off the table**, so
instrumentation is the only defence left — which is why §5.4's gate work is not
optional. The full ordering, its five Solana blockers and its one named exception
live in [docs/custom-pairs-plan.md](docs/custom-pairs-plan.md).

### 5.7 DECIDED 2026-09-20 — the issuer-pause carve-out for equity pairs

**Founder decision, and it is the most consequential one in this file because it
is the only one that removes a protection from users rather than adding a
constraint on us.**

> The exit guarantee **does not apply to equity-paired markets.** If the issuer
> pauses, freezes, converts or delists the quote asset, the curve and pool may
> freeze or convert. Holders accept the issuer's terms at purchase.
> **No middle path: either the carve-out is stated, or the equity class stays out
> of v1.**

**Why it is defensible:** it is *true*. Both candidate wrappers carry Token-2022
`pausableConfig`; an issuer pause makes every transfer revert — sells included —
**from outside SIGMA's code, where no design choice can reach it.** Stating that
plainly is strictly better than a standing rule the chain cannot honour.
This is the explicit carve-out §7's "every bucket needs an exit" required.

⚠️ **But the wording as signed has an enumeration gap, and enumeration is exactly
how this repo's gaps happen** (see the register's §4.4 on `verify-usd-surfaces`'
six-symbol ban list). The verbs are *pauses, freezes, converts, delists*.
**STRCx's `permanentDelegate` lets the issuer MOVE OR BURN tokens out of a pool
vault with no PDA signature** — that is **confiscation**, which is none of the
four verbs. It must be covered by **mechanism class**, not by a verb list:

> …any action by the quote asset's issuer or its delegated authorities that
> renders the asset non-transferable, seizes or destroys it, or alters its
> redemption terms — **including actions taken against the pool's own vault.**

### 5.7a ⚠️ VERIFIED 2026-09-20 — the premise is half false, and the decision cannot be executed as written

**"Mimic pump.fun and Pons" names two peers who hold opposite positions.**

- **pump.fun HAS it.** Terms of Use **§30A.6(a)**: on a "Pair Asset Event" a
  bonding curve or pool "may be frozen, paused, or rendered inoperable… and you
  may be unable to buy, sell, or withdraw any Digital Asset in that bonding curve
  or pool for an indefinite period or at all." The premise holds for pump.fun.
- ⚠️ **Pons has NONE.** Its 26-section Terms never mention a pair asset, quote
  asset, issuer, freeze, delisting or non-transferability. **Its docs make the
  opposite affirmative promise** — *"you can always sell back to the curve"* — and
  disclose only **price and liquidity** risk from the pairing asset, never issuer
  action. **The two peers cannot both be mimicked. SIGMA must pick one.**

**Three further corrections, all verified against the peer's own text:**

1. ⚠️ **"Equity" is the wrong scope word.** pump.fun's carve-out is **not
   equity-only** — §30A.8(c) puts fiat-backed stablecoins under the identical
   consequence. **Solana USDC is legacy SPL with a LIVE freeze authority that
   Circle has exercised.** An equity-only carve-out leaves the stable class
   inside the exit guarantee while carrying the same class of hazard, making this
   **narrower than the peer it claims to match.** The correct scope is **every
   quote asset other than the chain's native asset.**
2. ⚠️ **"No middle path" is a false dichotomy contradicted by the cited peer.**
   §30A.6(b) reserves an affirmative discretion to "freez[e], paus[e], migrat[e],
   convert[], unwind[], or clos[e]" an affected market and to convert balances
   into another pair asset at a platform-determined rate. That **is** a middle
   path, and §30A.6(c) discloses its price risk.
3. ⚠️ **THE DEADLINE IN THIS ITEM IS INVERTED — corrected in §5.7d below.**
   There is **no Solana instruction-set deadline** (programs are upgradeable and
   three upgrades are already scheduled); the absolute deadline is **EVM's factory
   deploy in Phase G**, and **Phase E freezes nothing.** Original text retained
   because the register is the record:

   ⚠️ **The decision copies limb (a) and omits limb (b) — and on Solana that
   omission is PERMANENT.** SIGMA would disclose the hazard while reserving **no
   power to unwind or convert** a stranded market. An unwind instruction not
   present in the deployed instruction set **cannot be added to a market already
   trading.** This must be answered before Phase E freezes the instruction set.

### 5.7b ⚠️ BLOCKER — SIGMA has no contract to put the carve-out in

Verified: [`src/app/(app)/terms/page.tsx`](src/app/(app)/terms/page.tsx) is a
**103-line placeholder** rendering four plain-English bullets and stating that
*"The full legal document will be linked here once it has been reviewed."* It is
reachable only from Settings → Additional Resources. A repo-wide search for
`acceptTerms` / `termsAccepted` / `agreedToTerms` / `consentedAt` returns
**nothing**: there is no clickwrap, no signup acceptance, and no acceptance
record anywhere in the product.

**pump.fun's carve-out works because it is §30A of a real Terms of Use behind a
site-wide clickwrap. SIGMA can copy the sentence but not the mechanism.**

⚠️ **This removes the choice rather than posing it.** Because there is no
contract and no acceptance event, the only place *"holders accept the issuer's
terms at purchase"* can be made **true** is **in-product, at the point of
purchase**. So SIGMA must **exceed** both peers on UI — not as a product
preference but because the contractual route does not exist. Note the peer
standard is weaker here, not stronger: §30A.4 says pump.fun "may, but are not
obligated to, require you to acknowledge the Pair Asset Terms."

⚠️ **And the terms holders are said to accept may not be readable.** Backed's
full legal documentation is **geo-gated behind a US-person restriction**, and the
public xStocks ToS contains **no** freeze, seizure, delegate or termination
provisions at all.

⚠️ **There is no acknowledgement primitive in this repo to build on.** Every
`type="checkbox"` in `src/components` is a settings toggle or a composer option.
The deliverable is **building the pattern** — including where acceptance is
stored and what it is keyed on — and it must live in the **shared trade hook**,
not a component: twelve files call `useSigma()` and at least five independent
surfaces reach a buy, so a modal added to one is absent from the other eleven and
from the next one written.

**Disclosure is the deliverable, not the sentence.** "Holders accept the issuer's
terms at purchase" is only true if holders are *told* before buying. That makes
the copy a **named Phase K deliverable with a compliance owner**, not a badge.
⚠️ **The floor is lower than this section originally claimed.** Verified:
`riskNote` is rendered to **no user anywhere** — its only consumer outside
`assets.ts` is `scripts/verify-chain-money-readiness.ts`, an ops script. Only
`canonical` reaches a user, as one passive amber sentence in the withdraw modal,
with **no acknowledgement, no gate and no record**. So the gap between what
exists and what is needed **is the entire deliverable**, and those describe a
*depeg* where this describes **funds becoming permanently inaccessible**.

### 5.7c DECIDED 2026-09-20 — pump.fun's carve-out, all three limbs, every non-native quote

**Founder decision, resolving §5.7a's fork:**

> **pump.fun's position, not Pons's.** Pons's *"you can always sell back to the
> curve"* is a promise that breaks the moment an issuer pauses — a liability, not
> a standard. Scope is **every non-native quote asset**, not equity-only, because
> Solana USDC is legacy SPL with a live freeze authority Circle has exercised.
> **All three limbs**: (a) the disclosure, (b) reserved discretion to freeze,
> pause, migrate, convert, unwind or close and to convert balances at a
> platform-determined rate, (c) that conversion's price risk disclosed.

> **Disclosure is fine-print, not friction.** No checkbox, no trade-time
> interrupt. It lives in the terms page and the token page's risk section, linked
> from the create flow. The placeholder becomes a real document.

### 5.7d RESOLVED — the collision's axis is the RECIPIENT, not the unwind

⚠️ **The collision as I first recorded it was mis-stated, and the correct framing
dissolves most of it.** The lock says *no party holds a redeemable claim on the
seed*. A payout **to a token holder, pro rata, against tokens they destroy**
creates no such claim for creator, authority or protocol — all three remain
unable to withdraw. **What collides with the lock is "platform-determined
recipient", not "unwind".** Remove the recipient argument and limb (b)'s
executable core and the lock stand together, unamended in substance.

**The shape is already written in this repo, twice, with the reasoning stated:**
`migrateStalled` takes **no address by design** ("a permissionless migrate that
accepts a pool address is strictly worse than no fallback"), and
`sweepStalledReserve` is permissionless and time-boxed. Copy it — **gated on an
on-chain fact, pull-not-push, destination not expressible by the caller.** An
unwind that accepts a recipient is strictly worse than no unwind, by the repo's
own argument.

**What ships, and what does not:**

| Verb | Disposition |
| --- | --- |
| freeze / pause | ✅ **already shipped** and exercisable everywhere except the EVM pool |
| close | ✅ a latch |
| unwind | ✅ **terminal redemption** — ledger-determined rate, caller-only destination |
| migrate · convert to another asset · platform-determined rate | ⚠️ **dropped from the code**, reserved only as **labelled document text** |

⚠️ **Conversion is not merely inert — it is UNBUILDABLE under a second
founder-locked invariant.** "Convert balances into another pair asset" requires
an **inbound funding path**, which §7's **no external seed** rule forbids in the
same absolute terms as the lock, on both chains, in every trigger class.

⚠️ **Build ONE trigger class: Group 2 only.** The six verbs split by trigger, and
the precondition is **provable exactly where the payout fails and unprovable
exactly where it would work.** Under *pause / freeze / non-transferable /
permanentDelegate seizure*, every payout leg reverts exactly as `sell` does, so
only latch-shaped verbs execute. Under *delisting / depeg / terms change* the
payout works — **but so do the ordinary exits, so an unwind adds nothing.** A
Group 1 trigger would necessarily fall back to an operator assertion, the shape
this repo's own sweep comment forbids.

⚠️ **Three more corrections to what I recorded:**

- **The deadline is INVERTED.** I wrote that Solana cannot add an instruction to
  a live market and EVM has no proxy. Verified: **Solana programs are upgradeable**
  (`sigma-dex` binds ProgramData with a live `upgrade_authority_address`) and
  three upgrades are already scheduled — so there is **no Solana instruction-set
  deadline**. **EVM is where the deadline is absolute**: `SigmaPoolFactory` does a
  plain `new SigmaPool(...)` with **no proxy machinery anywhere**, so the binding
  moment is the **factory deploy in Phase G**. What binds in Phase 0 is the
  governance commitment, not a mechanical impossibility.
- **The guarantee limb (b) breaks FIRST is not the pool one.**
  [state.rs:20-21](programs/sigma-launchpad/src/state.rs:20) — the authority *"can
  only tune params; it can **NEVER move user/curve funds**"* — is broader, covers
  the **entire pre-graduation raise**, and has no gate behind it.
- **On Solana, limb (b) adds no new trust boundary today.** `Config.authority`
  and the BPF upgrade authority are **one keypair with no seed phrase**, so
  "unwind key compromised" and "attacker deploys arbitrary instructions" are
  currently the same event. A terms sentence reserving an unwind **understates**
  what is already true of the upgrade key.

⚠️ **Original framing, retained because the register is the record:** limb (b)
collides head-on with a founder-locked invariant, and they cannot both stand as
written. `SigmaPool` states the lock as *"a fact about the ledger
rather than as an argument about which call paths are reachable — the launch's own
liquidity cannot be pulled by anyone, **including the authority**, including the
creator"* ([:29-32](contracts/evm/SigmaPool.sol:29)), repeats it at
[:399](contracts/evm/SigmaPool.sol:399), and `sigma-dex` burns the seed LP the
same way ([:545](programs/sigma-dex/src/lib.rs:545)). §7 lists *"LP burned,
liquidity locked permanently"* under **What stays true regardless**.
**Limb (b) reserves exactly the power those guarantees deny.** Adding it converts
a *structural* guarantee into a *trusted* one — which is the specific thing the
comment says it was written to avoid. Resolution is being designed; see §1.4 of
the plan.

⚠️ **Decisions 3 and 4 leave one question open, and it is not an engineering
one.** Decision 3 says the placeholder "gets a real document"; decision 4 says
"the contractual route doesn't exist". **A real Terms of Use with no acceptance
event is a different posture from pump.fun's**, whose §30A works *because* it
sits behind a site-wide clickwrap. SIGMA would have the text without the
agreement. That is a founder-and-counsel question, recorded here rather than
resolved.

ℹ️ **Backed's issuer terms are geo-gated behind a US-person restriction** — noted
as a disclosed fact, not something SIGMA solves.

### 5.7e ⚠️ VERIFIED FALSE — the Squads multisig does not exist

**Checked because the "moot on Solana" framing depended on it. It is worse than
moot, and this finding is independent of custom pairs entirely.**

**Four source files assert it as a standing fact:**
[sigma-launchpad/state.rs:20](programs/sigma-launchpad/src/state.rs:20) and
[sigma-launchpad-bigred/state.rs:20](programs/sigma-launchpad-bigred/src/state.rs:20)
(*"Authority is a Squads multisig and can only tune params; it can NEVER move
user/curve funds"*), [sigma-dex/state.rs:3](programs/sigma-dex/src/state.rs:3),
and [sigma-dex/lib.rs:574](programs/sigma-dex/src/lib.rs:574), which says the
tier-flip control *"MUST be the Squads multisig"*.

**The decisive test — `getAccountInfo` on the recorded authority
`2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp`, devnet, 2026-09-20:**

```
owner: 11111111111111111111111111111111   (System Program)
executable: false | dataLen: 0
```

**System-Program-owned with zero data is a plain keypair wallet.** A Squads
multisig is a PDA owned by the Squads program and carries account data. **It is
not a multisig.**

⚠️ **And `docs/KEY-MIGRATION.md` says what it actually is, in its own table:**
Origin *"Recovered by the operator from a **Phantom wallet**, 2026-09-13"*; Role
*"Deploy signer, fee payer, and **upgrade authority for all six live
programs**"*; File `~/.config/solana/id.json`. §4 adds that **no seed phrase
exists** and the local JSON files are the only copies. It is also
`Config.authority` (§ "Verified on-chain after init").

**So one recovered hot wallet is simultaneously: deploy signer, fee payer,
`Config.authority` on every program, and BPF upgrade authority on all six** —
with no seed phrase, no multisig, and **no gate anywhere that checks otherwise**
(zero hits for "Squads" across `scripts/`, including the mainnet deploy path).

### 5.7f DECIDED 2026-09-20 — multisig deferred; strip the claims

> **Not needed now.** Solo founder, one operator — **total control is the
> design.** Strip the four "Squads multisig" comments or mark them future work.
> **Do not build toward a multisig. Do not let it block anything.** Revisit when
> there is an actual second party to share control with.

The decision is coherent: a multisig with one signer is theatre, and the honest
record of a solo-operator system is better than a fictional control.

⚠️ **But the strip must cover BOTH halves of the sentence, and the second half is
the dangerous one.** `state.rs:20` reads:

> *"Authority is a Squads multisig and can only tune params; **it can NEVER move
> user/curve funds**."*

Deleting "Squads multisig" leaves the second clause standing — and that clause is
**true of the role and false of the keyholder**:

| | |
| --- | --- |
| `Config.authority`'s **instruction surface** | ✅ genuinely cannot move user or curve funds — no instruction exists that would let it |
| The **keyholder** | ⛔ **can add one.** The same key is the BPF upgrade authority on all six programs, so it can deploy an instruction that moves anything |

**So the replacement text must say what is true:** the authority *role* is
param-only by instruction set, and the *key* that holds it is also the upgrade
key, so the guarantee is **procedural, not structural** — it holds exactly as
long as that key is not used to change the program. Stripping only the word
"Squads" would leave the more reassuring half of a false sentence in place, which
is the failure mode this whole pass has been correcting.

⚠️ **The strip is larger than four sites — verified: 29 occurrences across 12
source files**, including **two shipped IDL JSONs** (`src/lib/bagwork/bounty_escrow.json`,
`src/lib/escrow/prediction_escrow.json`) that carry the claim into client
artifacts, plus `bounty-escrow`, `prediction-escrow` and `sigma-dex-testonly`
which were never part of this feature. Scope the strip by `grep -rn Squads`, not
by the list below.

**The four load-bearing sites, and it is not custom-pairs work:**
[sigma-launchpad/state.rs:20](programs/sigma-launchpad/src/state.rs:20),
[sigma-launchpad-bigred/state.rs:20](programs/sigma-launchpad-bigred/src/state.rs:20),
[sigma-dex/state.rs:3](programs/sigma-dex/src/state.rs:3), and
[sigma-dex/lib.rs:574](programs/sigma-dex/src/lib.rs:574) (which names the
multisig as *the* control bounding the tier-flip oracle boundary, so that
paragraph needs a real answer, not a deletion).

**What this changes:**

1. ⚠️ **Both chains have the same open question, and Solana's is worse.** EVM's
   is a *design* decision about a key that does not exist yet. Solana's is a
   *live* key that already holds total power — so limb (b) "adds no trust
   boundary" not because the risk is absent but because it is **already maximal**.
2. ⚠️ **A documented security control is unimplemented.** `sigma-dex`'s tier-flip
   comment names the multisig as *the* control bounding a trusted-oracle
   boundary. That control does not exist.
3. ⚠️ **The four comments are the same defect class as everything else corrected
   here** — a comment asserting a guarantee the deployment does not have — and
   §5.2's rule applies: the next reader takes it as evidence.

ℹ️ Scope, stated honestly: this is **devnet**; mainnet is absent for all
programs. The defect is that the claim is written as a design property, nothing
forces it to become true before a mainnet deploy, and the "can NEVER move
user/curve funds" promise at `state.rs:20` rests on it.

### 5.7g DECIDED 2026-11-15 — the tier-flip oracle boundary is REMOVED: the tier is derived from the pool's own reserves

§5.7e found that `sigma-dex`'s tier-flip comment named a multisig as *the*
control on a trusted-oracle boundary, and that the control did not exist;
§5.7f deferred the multisig and asked for "a real answer, not a deletion" for
that paragraph. This is the answer: **the boundary is gone.**

- **The rule.** On every swap of a pool the launchpad seeded
  (`Pool.graduated`), the Solana DEX computes `market cap in lamports = mint
  supply × sol_reserves ÷ token_reserves` from the **pre-trade** stored
  reserves and the mint's live supply, by u128 cross-multiplication, and
  charges the LARGE split (0.30%) at or above
  `LARGE_TIER_MARKET_CAP_LAMPORTS` and the STANDARD split (1.30%) below. The
  rates did not change. No oracle, no keeper, no authority signature — so
  there is no trusted input left for a key to get wrong, stale or
  compromised.
- **The constant.** 170,455 SOL (`170_455_000_000_000` lamports), compiled.
  Roughly $15M at about $88/SOL, November 2026 — the rate the Zero Capital
  unlock was tuned at. No dollar figure on chain; to be revisited when the
  Pyth integration lands. It drifts with SOL until then, and moves only by a
  redeploy of the DEX and the launchpad together.
- **`set_pool_tier`** stays on the wire (the deployed IDL is append-only) and
  refuses every call: `TierIsReserveDerived` (6034). `Pool.large_cap` and
  `Pool.fee_bps` are inert display leftovers; nothing on chain reads the
  flag to price anything, including the launchpad's Big Red, which now
  computes the same tier with the DEX's own helper.
- **Sigma-launched pools only.** A pool `seed_pool` did not write keeps its
  fixed Tier 2 schedule byte for byte; the tier maths never runs for it.
- **Rounding.** The total trade fee on a Sigma-launched pool is rounded UP
  (`ceil(amount × total_bps / 10_000)`); the recipient legs stay floored and
  the LP leg absorbs the remainder.
- **D10 is closed by this, as "acceptable (state it)".** A pair pool's
  reserves are the pair asset's base units, there is no pair→SOL price on
  chain, and a lamport threshold means nothing there: **quote pools are
  pinned to the STANDARD tier**, by the program
  (`constants::swap_tier_is_large`), not by a keeper that could not be
  built. A stock-paired market never reaches the 0.30% tier until an
  oracle-backed rule replaces this one.
- **What it costs.** The tier is a cliff a trade can move: a trader just
  under the line can cross with a small buy at 1.30% and then trade at
  0.30%; a trade is priced at the tier it starts in for its whole size; and
  a third party can flip the tier between a quote and its landing. An
  app-built trade is not stopped by that (its `min_out` is built on the
  1.30% quote, so it lands and pays 1.30%); only a tighter caller-supplied
  `min_out` refuses it. Big Red's permissionless
  AUTO path stays refused while the computed tier is LARGE (reasoning in
  `programs/sigma-launchpad/src/constants.rs`,
  `MAX_BIGRED_POOL_FRACTION_BPS`).
- **DECIDED 2026-11-16 — `SELL_RATE_LIMITER_SPEC.md` D24 stands** (was
  recorded here as open). The 404 is cap-invariant: 1.30% at every market
  cap, no exemption from that, and the 404 build inherits it when it
  happens. No 404 code exists yet and nothing changed on chain; the build
  must mark a 404 pool with a creation-time fact the tier rule reads first,
  so it never takes the 0.30% tier. That spec was not edited.
- **DECIDED 2026-11-16 — one rate per swap.** "What it costs" above is the
  explicit rule, not an oversight: the rate is fixed once per swap from the
  pre-trade reserves — under the line the whole swap pays 1.30%, at or
  above it the whole swap pays 0.30% — with no per-side splitting, no band
  and no stored state. The swap `min_out` stays built on the 1.30% quote;
  the extra tolerance on large pools is accepted.

Full contract: `docs/fee-split-pivot-2026-10-11.md` §6.10. Pinned by
`scripts/verify-fee-invariants.ts` §4f.

### 5.8 DECIDED 2026-09-20 — quote asset, token program, and account staging

- **STRCx over STRCon.** The rebase disqualification was void — both wrappers use
  ScaledUiAmount and raw amounts never move. STRCon's float (~350 tokens, ~$34.5k
  notional) is too thin. STRCx's `permanentDelegate` is a real hazard, ruled an
  **issuer-trust question covered by §5.7**, not an accounting one.
- **Token-2022 support is a hard prerequisite, in Phase E.** Neither wrapper can
  be held today: all three programs bind legacy SPL Token and deserialization
  fails on the owner check before any handler runs. Independent of every oracle
  question.
- **SIGMA runs its own price infrastructure.** The 24/7 feeds are listed in
  Hermes but **not posted on Solana**; the only on-chain STRC feed is 36.5 days
  stale. ⚠️ This converts "the feed never goes stale" from a property of Pyth
  into **an operational commitment SIGMA owns** — keeper, funding, on-call.
- **`init_if_needed` is rejected; staging is adopted, decided PER ACCOUNT TYPE.**
  ⚠️ **As first written this bullet contradicted itself in one sentence** — "rejected…
  legitimate only where all-zero is truthful: true for `BigRedState`" re-licenses
  for `BigRedState` exactly what the first clause forbids. **The rejection wins:**
  all four findings that killed `init_if_needed` are mechanical and all four are
  specific to `BigRedState`. "All-zero is truthful" is **necessary but not
  sufficient**.

  **Two tests, not one.** *Test A — is the zeroed byte pattern a truthful,
  non-bricking record?* (governs `init_if_needed`). *Test B — can absence be read
  truthfully and fail closed?* (governs the staged requirement).
  `BigRedState`: A yes but mechanically fatal → **stage**. Quote PDA: A **no**
  (bump 0 bricks; decimals 0 is a 10⁹ error) → **stage, never auto-init**.
  Freshness state: A no, B **no** — absence-means-no-requirement **fails open** →
  neither.

  ✅ **And staging is cheaper than feared, verified live: N = 1.**
  `getProgramAccounts` with the real filter returns exactly **one** market on
  devnet. The completeness proof is **two O(1) RPC calls** — `Config.launch_count`
  cannot decrement and no instruction closes a `Market`, so
  `count(BigRedState) == launch_count` is the assertion, and it lets upgrade N+1
  be signed on evidence rather than belief.

#### How the two lenses split, retained for the record

Neither was a tie-break; each carried its own strongest objection.

- **Product honesty → A-narrow.** It is the only option whose first action is
  *subtraction*. Its own killshot: **A removes the forcing function.** Nothing
  goes red without the §5.4 commit, so the amendment acquires no deadline and D2
  gets recorded as answered while the three questions `dual-chain-curve.md`
  leaves open stay open *and* lose the concrete case that would have forced them.
- **Doctrine and reversibility → B-exempt.** It is the only option that answers
  D2 without killing either the feature (A) or the founder decision (C), and it
  widens by extension later. Its own killshot: **B's carve-out is unfalsifiable
  today** — an exemption from a mechanism that does not exist is a sentence, not
  a decision — and §9's EVM-first order quietly *produces* C, because the first
  custom-pair market lands on 4663, is priced from its own state with nothing
  consulting Solana, and canonical/mirror dies while the register still reads
  "carved out".

⚠️ **§9's EVM-first recommendation must be re-read against the decision.** That
ordering was written before this analysis and it is the mechanism by which B
decays into C.

---

## 6. The open decisions

**None of these is answered here. Each has a default that gets chosen by
accident.**

**D1 — Is a USD price feed a precondition of listing a quote asset?**
Under the USD-first law plus the fail-closed rule, an unpriceable quote asset
does not produce a wrong number — it produces a market with null price, null
market cap, null volume, **no alerts, no ranking**, and an em-dash everywhere
([alerts.ts:22-25](src/lib/alerts.ts:22)). That is *correct* behaviour under
existing doctrine, and it is also a market nobody can use. So the first question
is not "which assets do we allow" — it is whether the allowlist is a **curation**
decision or an **oracle-coverage** decision.

**D2 — Mirroring: restrict, exempt, or reopen? → promoted to [§5](#5-d2-is-a-gate-not-a-register-entry).**
It is not a register entry. It gates the other fourteen, it is a founder
decision, and its pre-code artifact is a three-part commit that touches a green
gate — not a paragraph.
⚠️ This entry previously read *"a per-market quote asset means there may be no
common quantity to mirror."* That is **false**, and §5.3 records why: the
mirrorable quantity is token-side and denomination-free, proven by a gate already
running in `verify:all`. The live argument is **existence**, not denomination.

**D3 — One pool per token, or one per (token, quote)?**
The cheapest decision today and the most expensive later. `sigma-dex`'s seed is
`["pool", token_mint]` — two elements, `init`, one pool per mint forever — and
**answers this by accident in the restrictive direction**. The in-repo AMM spec
uses a four-part key. Deciding now costs a seed change; deciding after the first
market graduates costs a migration on a PDA that cannot be re-derived.

**D4 — Exact-pull, or gross-quoted-with-refund?**
The snipe tax opens at **99%** over a 3-second window. Its only mercy today is
that refunded wei carry no tax — §5b exists to assert exactly that. Under an
exact-pull ERC-20 there is no over-send and no refund, so the entire amount is
taxed at 99% if the transaction lands in the window. This is a materially harsher
mechanism, not a port. Decide it on this ground, not on code simplicity.

**D5 — Fee-on-transfer and rebasing quote tokens: measure, or refuse?**
A fee-on-transfer quote makes the curve credit what it asked for rather than what
arrived. A rebasing quote desyncs with no transfer at all. `sigma-dex` already
set the refusal precedent — `seed_pool` requires mint and freeze authority
revoked, and the legacy-SPL account types exclude Token-2022 entirely.

**D6 — What happens when the quote asset halts or depegs?**
**A tokenized stock does not trade on weekends, and nothing in this repo has a
concept of a halted asset.** The only `paused` is a global Config flag. Meanwhile
the curve is permissionlessly tradeable 24/7, the 90-day stall sweep fires on a
wall clock, and the forced-graduation cron fires on a calendar date. Does a
halted quote freeze trading, freeze only graduation, or nothing?

**D7 — The issuer veto.**
`claimable` is pull-not-push precisely so a recipient who cannot receive cannot
block a trade. With a creator-chosen ERC-20 the veto moves to the **issuer**: a
blacklisted recipient makes `claim()` revert forever; a paused token makes it
revert for everyone at once. The launchpad states a standing rule — *"a bucket
whose only exit is a threshold most launches never cross is a permanent loss"*
([lib.rs:699-704](programs/sigma-launchpad/src/lib.rs:699)) — and the stall sweep
exists to honour it. An ERC-20 quote creates the **sibling case the rule does not
cover**: a bucket whose only exit is a transfer a third party can veto. USDG, the
one ERC-20 that settles on 4663, is Paxos-issued.

**D8 — What replaces §6b's predicate?**
If a creator picks a dollar-pegged quote, then choosing a graduation point *is*
choosing a dollar figure. §6b bans the **shape**, not the spelling, and the only
way to satisfy it literally would be to launder the dollar through a ticker —
the exact evasion its comment was written to close. Its current job (stop an
operator typing `--eth-usd` and baking a rate into an immutable) is worth
keeping. Nobody has drafted the replacement.

**D9 — Reentrancy at the migration seam.**
`migrate()` funds the pool and *then* calls `seed()`. Today the only contracts
that get control are ones we minted. An ERC-20 quote hands arbitrary code control
at the moment `m.migrated` is already true, `lpReservedQuote` is already zeroed,
the pool holds the entire raise, and **the pool's reserves are not yet set**. The
three contracts hold three independent mutexes.

**D10 — The $15M tier keeper becomes unbuildable, not merely unbuilt.**
`Pool.large_cap` is flipped off an off-chain USD market cap; no keeper exists
yet, and `fees.ts` already documents a 4.33× display-vs-charged divergence as a
result. For a market whose quote has no feed, the keeper's input is *undefined* —
so those markets can never leave the standard tier. Acceptable (state it), or a
reason to require an oracle-backed quote (state that instead).
**→ CLOSED 2026-11-15 (§5.7g): acceptable, and stated.** There is no keeper
any more — the tier is derived from the pool's own reserves against a lamport
threshold — and a quote pool is pinned to the standard tier by the program.

**D11 — Which document governs?**
[LIQUIDITY_AMM_V2_SPEC.md](LIQUIDITY_AMM_V2_SPEC.md) already declares
`quoteMint` / `quoteSymbol`, a `(baseMint, quoteMint, feeBps, poolType)`
uniqueness key, a `QuoteSelect (SOL/USDC)` component, and — as its own open
decision 2 — **the allowlist question verbatim**. Its Phase 1 UI is merged. Two
documents answering "what quote assets can a pool have" differently is worse than
one answering it badly. Also: [SIGMA_DEX_SPEC.md:7-9](SIGMA_DEX_SPEC.md:7) states
as *scope*, not as a limitation, that *"graduation always pairs the token with
SOL."*

**D12 — Do the `*Lamports` columns follow the `mintPriceMicroUsd` precedent?**
Additive micro-USD column that wins, legacy left alone — or something else.

**D13 — Parameterized tokenomics: same pass, or after?**
Recommend **after**. It is an independent axis and it re-opens the AMM
reserve-sync question across four contracts: `SigmaPool` tracks reserves in
storage, so a transfer-taxed launch token desyncs them permanently, and `seed()`'s
balance floor would revert migration. Separately, a `mintable` flag **deletes** a
structural guarantee — `SigmaLaunchToken` has no mint function in its bytecode at
all, which is the property Solana's `set_authority(MintTokens, None)` revoke is
buying. And a creator-chosen supply makes four `constant`s into per-market state,
so §2's exhaustion invariant must then be asserted per-config.

**D14 — Is there a protocol-level buyback from custom-pair revenue?**
pump.fun routes 50% of Custom Pair revenue to PUMP buyback-and-burn. Sigma has
Big Red per-launch and no protocol equivalent. Decide before the fee plumbing is
written — it is the same code path as "where does the treasury leg go".

**D15 — Does the product show the quote asset's risk?**
The ledger already models this and the launchpad does not: `StableAsset` carries
`issuer` (with `"unknown"` a deliberate value that must never be rounded up) and
`canonical` (false ⇒ *"a wrapped or pegged claim carrying independent depeg
risk"*). If a creator can launch against an unknown-issuer token, is the trader
told?

---

## 7. What stays true regardless

Not up for renegotiation by this work:

- **No external seed.** The pool is built entirely from what the curve collected
  — no creator deposit, no protocol top-up, and no function accepts one. This is
  why **the graduated pool must be denominated in the curve's quote asset**:
  converting at graduation would need a venue that does not exist on 4663 and
  would break this rule. Pool quote = curve quote, permanently.
- **LP burned, liquidity locked permanently.** ⚠️ **FACTUALLY WRONG ON SOLANA,
  corrected 2026-09-20.** `sigma-dex` does **not burn** the seed LP — it **mints
  no LP tokens at all** (`p.lp_supply = lp; // locked — no LP tokens minted to
  anyone`). The two chains' guarantees are **not the same guarantee**: on EVM the
  lock is a **ledger fact** that only new constructor-time bytecode could change;
  on Solana it is a property of the **deployed instruction set**, already only as
  good as one upgrade key. ⚠️ And the only automated assertion of the lock
  anywhere is a **source-text regex** — a mutation draining the entire graduation
  seed has been verified to pass it.
- **The creator leg is paid in the quote asset, never the launched token.**
- **Pairing is permanent once set** — as on both reference venues. A mutable
  quote would let a creator re-point the denomination after buyers priced the
  launch on it.
- **The USD-first law.** Every figure a user sees is USD; the chain — and now the
  quote asset — is a backend detail. Fail closed to "—", never to a constant.
- **Every bucket needs an exit** — ⚠️ **QUALIFIED 2026-09-20 by [§5.7](#57-decided-2026-09-20--the-issuer-pause-carve-out-for-equity-pairs).**
  It no longer holds for non-native-quoted markets: an issuer pause, freeze or
  confiscation acts from **outside SIGMA's code**, where no design choice can
  reach it. The rule stands unchanged for native-quoted markets and for every
  bucket SIGMA itself controls. ⚠️ Left unqualified, this line sat as a standing
  invariant three sections below the decision that removes it — which is §5.2's
  own killshot applied to doctrine instead of to a script.

---

## 8. Precedents already in this repo

Do not design these from scratch.

| Precedent | What it gives |
| --- | --- |
| [bounty-escrow `Bounty.mint: Option<Pubkey>`](programs/bounty-escrow/src/state.rs:37) | **`None` = native SOL, `Some` = SPL mint** — pump.fun's exact convention, already shipped on Solana. |
| [prediction-escrow `Currency { Sol, Usdc }`](programs/prediction-escrow/src/state.rs:5) | The closed-enum alternative, with the mint pinned in `Config`. Two shapes, already adjudicated once each. |
| [`BigRedState` sibling PDA](docs/market-layout-migration.md) | How to add per-market Solana state without growing `Market`. |
| [`StableAsset` registry](src/lib/ledger/assets.ts:39) | `{symbol, address, decimals, issuer, canonical, riskNote}`, every number verified by `eth_call`, with a deposit watcher that asserts `decimals()` at boot and **refuses to start on a mismatch**. Exactly the right fields — at the wrong cardinality (one asset per chain), and its converters assume the asset *is* a dollar. |
| [`Collection.mintPriceMicroUsd`](prisma/schema.prisma:3711) | The additive-column migration pattern for native-denominated money columns. |

---

## 9. Build order — SUPERSEDED

➡️ **See [docs/custom-pairs-plan.md](docs/custom-pairs-plan.md).** Everything
below predates the Big Red, graduation-seam, halt/oracle and STRC research **and
the §5.6 release decision**.

⚠️ **Three retained claims below are now FALSE on the merits — do not act on
them:**

1. *"Ordering is genuinely free… a recommendation about risk, not a dependency
   graph."* **False.** The plan establishes hard dependencies: four unguarded
   gates die the moment the fork crate is deleted, the programdata `extend` is a
   precondition, and existing markets brick on buy *and sell* until backfilled.
2. *"EVM first — the meta is on 4663."* **False.** The flagship equity asset does
   not exist on 4663 and cannot easily be bridged there; it ships on Solana.
3. *"The founder commit grew from three parts to eight."* **Stale twice over.**
   It is **thirteen** decisions plus one blocking lookup — see
   [docs/custom-pairs-plan.md](docs/custom-pairs-plan.md) §1.2. **Do not take the
   count from any summary, including this one.**

Retained for the *reasoning*, not the order, and not the facts above.

Ordering is genuinely free — no Sigma market holds real money — so this is a
recommendation about risk, not a dependency graph.

0. **§3's close-out.** Not conditional on anything in this document.
1. **[§5.4](#54-the-artifact-that-must-exist-before-the-first-line-of-code)'s
   founder-signed commit.** Nothing below may start first — not the contracts,
   not the registry, not the UI. It is required under all three options.
2. **D1, D5, D13 at minimum**, once §5 has fixed which product is being built.
3. **EVM contracts**, registry first — it is the smallest contract and everything
   else reads it.
4. **The EVM trade leg.** Prerequisite, and it is what makes even the *native*
   launchpad shippable.
5. **EVM rollout**, native-only enabled. Then one stablecoin. Then one tokenized
   stock — one asset at a time, the same discipline as `moneyEnabled` /
   `depositsWatched` in the chain registry.
6. **Solana**, copying a proven design.
7. **Parameterized tokenomics**, if D13 said "after".

**EVM first** — the meta is on 4663, the curve is already written in quote
vocabulary with proven denomination-invariance, and Solana's change is
structurally larger.

⚠️ **But this recommendation was written before §5, and §5 undercuts it.**
EVM-first is not merely "a problem as an accident" — it is **the mechanism by
which B decays into C**. The first custom-pair market lands on 4663, is priced by
`indexMarkets.ts` from its own state with nothing consulting Solana, and
canonical/mirror dies in practice while the register still reads "carved out".
Under B this ordering must either be reversed, or paired with something that
makes the decay visible when it happens. Re-read this step against whichever
option §5 settles on; do not inherit it.

---

## 10. What is deliberately not decided here

- Every item in §6, and the choice in §5.
- Which quote assets ship, and on which chain.
- Whether custom-pair markets are a separate product surface from standard
  launches, or the same surface with a different denominator.
- What a trader sees when their market's quote asset has no price.

---

## See also

- [docs/dual-chain-curve.md](docs/dual-chain-curve.md) — the mirroring decision D2 collides with.
- [docs/market-layout-migration.md](docs/market-layout-migration.md) — Option A, the sibling-PDA pattern.
- [LIQUIDITY_AMM_V2_SPEC.md](LIQUIDITY_AMM_V2_SPEC.md) — the other document that designs a quote selector (D11).
- [SIGMA_DEX_SPEC.md](SIGMA_DEX_SPEC.md) — "graduation always pairs the token with SOL".
- [scripts/evm/verify-curve-parity.mjs](scripts/evm/verify-curve-parity.mjs) — §2 proves the math is free; §5b and §6b are what break.
- [docs/custom-pairs-plan.md](docs/custom-pairs-plan.md) — the ordered plan, and the STRC / oracle / Big Red research behind it.
- [src/lib/ledger/assets.ts](src/lib/ledger/assets.ts) — the registry shape to copy.
