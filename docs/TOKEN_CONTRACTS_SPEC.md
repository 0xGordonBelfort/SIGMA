# Token-side contracts — the five, their badges, and the creation flow

> **2026-10-11 — the fee-split pivot is BUILT (working tree, awaiting the
> founder's redeploy).** The creator leg (50 bps Solana, 70 EVM, 50 on the
> EVM 404) is divided at creation across team wallet / dev wallet / holders
> by three whole-bps sliders that must sum to the leg, locked forever; Gold
> is the holders destination AND the one composite hook every launch wears
> (holder tracking + the marketing paper-hands rule); the team wallet
> replaces the fixed 10-bps referral at the rate the creator set; Big Red
> redirects the dev share; the marketing bolt-on lives on the launchpad.
> The former one-of model (Cashback · Gold · Big Red) is RETIRED: Cashback
> is scrapped (nothing of it deployed), `create_launch_gold` and
> `create_launch_marketing` refuse on the wire (6091 / 6090), and every new
> launch is `create_launch_split`. `docs/fee-split-pivot-2026-10-11.md` §6 is
> the locked contract; §1.1 below summarises it. Older sections that still
> describe the one-of model are marked where they are superseded.

**Status: BUILD CONTRACT (2026-10-03), branch `feat/marketing-allocation`, nothing
committed until the loop is complete and verified.** This document is the
single contract every implementer works from. Where it and a hunch disagree,
this document wins. Companion: `docs/MARKETING_ALLOCATION_SPEC.md` (unchanged
by this pass except where §4 below says so).

## 0. Hard rules

1. **The fee model is firm — never describe the creator's cut as "on top".**
   The 1.3% is the TOTAL fee; every leg comes out of it. Solana curve: 0.5
   creator · 0.2 liquidity · 0.6 Sigma. Robinhood EVM: 0.7 creator · 0.2
   liquidity · 0.4 Sigma. **Sigma's portion is never touched by any contract.**
   **The launch referral (§1.6) is a 0.1% slice the creator optionally
   delegates OUT OF THEIR OWN CUT** — 0.1 of the 0.5 on Solana, 0.1 of the 0.7
   on Robinhood; undelegated, the creator keeps the full cut; Sigma's portion
   is never touched by the referral on any contract. Robinhood's curve already
   carves the referral from the creator's 70 (`SigmaBondingCurve.sol:169-182`).
   The Solana curve does NOT yet: `constants.rs:103-107` books the 10 bps as
   its own leg "held in treasury" (Sigma = 50 + 10). Corrected in this pass
   (founder, 2026-10-03): `TREASURY_FEE_BPS` 50 → 60, the referral is paid out
   of the creator's 50 only when a launch referral is set (creator 40 + referral
   10), otherwise the creator receives 50. Sigma's total take is unchanged at
   0.6; `TRADE_FEE_BPS`, `LP_FEE_BPS`, `CREATOR_FEE_BPS` do not move. This is
   the one behaviour change to a deployed program in this pass; `create_launch`
   stays byte-identical on the wire and `verify:fees` is updated deliberately.
2. **Deployed programs (launchpad, DEX) change by APPENDS only**; `create_launch`
   stays byte-identical on the wire; `scripts/verify-deployed-idl-parity.ts`
   proves it. New programs may change freely until deployed.
3. **No database writes.** Schema changes are `prisma/schema.prisma` edits plus
   ONE new CREATE/ALTER-ADD-only file `prisma/sql/2026-10-03-token-contracts.sql`,
   UNAPPLIED (the founder applies it). No `db push`, no seed.
4. **No commits, no pushes, no `git add`** until the whole loop is green. Never
   read `.env*` except `.env.example`.
5. **Honest UI.** Real flags only; no hash-derived feature, no invented figure;
   empty states are honest; `DEMO_MODE` fixtures only behind the flag. The word
   "airdrop" never appears in user-visible copy.
6. **The creator leg is DIVIDED, never redirected to one place** (fee-split
   pivot, founder 2026-10-11 — `docs/fee-split-pivot-2026-10-11.md` §6). Every
   new launch records a `LaunchSplit` (team / dev / holders, whole bps summing
   to the chain's leg) at creation, locked; every venue applies each share as
   a RATIO of its own creator leg, with no rate constant of its own beyond the
   denominator (`LEG_BPS` / `SPLIT_LEG_BPS` 50, `CREATOR_FEE_BPS` 70); Sigma's
   leg and the LP leg never move; a hooked mint that trades without its split
   is refused (`SplitMissing`). The rebate kind that stood here (Cashback) is
   scrapped — nothing of it deployed — and the word must not appear in any
   `.rs`, `.sol` or `src/` file again: `scripts/verify-fee-invariants.ts §4c`
   scans for it and pins the split's shape on every venue (§1.1).
7. Toolchain: `export PATH="$HOME/.cargo/bin:$HOME/.avm/bin:$HOME/.local/share/solana/install/active_release/bin:$HOME/.foundry/bin:$PATH"`.
   Localnet always on `LOCALNET_PORT=18899`. Comments explain *why*, house voice.
8. **Bagwork is NOT merged in this pass.** It stays on `claude/bagwork-spec`
   (d564d3e0); its merge cautions are recorded in §5.5. No hook unification.

## 1. The five contracts — settled semantics

**D1 (as of the fee-split pivot, 2026-10-11): the creator's leg (0.5 Solana /
0.7 Robinhood; 0.5 on the EVM 404) is DIVIDED at creation across three
destinations — the team wallet, the dev wallet and holders — by three whole-bps
sliders summing to the leg, locked for the life of the token.** Gold is the
holders destination (the holders share reflects through it; the Golden Hour
waives that share only, O4); Big Red is the dev share's redirect (O3); the
team wallet is the launch referral partner at the rate the slider set (§1.6).
A trade that hides the team wallet is refused (O2), as is one that hides the
split on a hooked mint; a pair market carries holders 0 until Gold admits the
pair asset (O6). Sigma's leg and the LP leg are never moved by any share (T3).
Marketing Allocation (Solana only) rides the SAME composite hook as the
holders share (O1), so it combines with any split — it is a toggle on the one
create, not a kind. The one-of model this paragraph used to state (Cashback ·
Gold · Big Red, each its own instruction) is retired: Cashback is scrapped,
`create_launch_gold` / `create_launch_marketing` refuse on the wire, every new
launch is `create_launch_split`. Bagwork is a separate contract on a separate
branch.

### 1.1 Fee split — the creator leg, divided at creation (both chains)

**Normative for the build: [`docs/fee-split-pivot-2026-10-11.md`](fee-split-pivot-2026-10-11.md) §6 — the locked contract — and §6.1's decisions.** This section is the summary; where the two disagree, that document wins.

**The Cashback launch kind that stood here was scrapped by the founder on
2026-10-11** ("redundant: Pump.fun already shipped a deprecated Cashback Coin"),
before anything of it deployed. Every symbol, test, gate pin and copy string
left with it; `verify-fee-invariants` §4c now scans every program, contract and
client file for the word. Nothing below is a destination the creator PICKS —
every launch is a split.

- **The split.** At creation the creator divides the creator leg — 50 bps on
  Solana, 70 on the EVM curve and pool (the EVM 404's leg is 50, D17, built on
  its own branch) — across THREE destinations by three whole-bps sliders that
  must sum to the leg: **team wallet** (the launch referral partner, at this
  rate — §1.6), **dev** (the creator; Big Red redirects this share, §1.3),
  **holders** (through Gold, the one holders destination — §1.2). 0.1 / 0.2 /
  0.2 of 0.5 is valid; anything that does not sum to the leg is refused in the
  form (`splitSumIsValid`) and on chain (`SplitSumMismatch` 6062 /
  `SplitSumMismatch()`). Zeros are allowed on any share (O8); `team_bps > 0`
  requires the wallet in the create (O7, `SplitTeamWalletRequired` 6063);
  `holders_bps > 0` requires an hour 0–23 and `holders_bps == 0` requires
  `hour_utc = 255` — no hour (O4, `SplitHourInvalid` 6064); a pair market
  carries holders 0 until Gold admits the pair asset (O6,
  `SplitHoldersOnQuoteMarket` 6066).
- **Locked.** Immutable after launch: no setter, no admin key, no governance
  (F4). The lock is the product — the partner knows the cut before they agree,
  holders know what they are getting.
- **Applied as a RATIO of each venue's creator leg (T1).** The chain stores the
  three figures as entered and computes `cut = leg × share / LEG` on every
  venue — the curve's 50, the standard AMM's 50 and the large tier's 5 alike;
  team and holders floor, the dev takes the remainder (dust to the dev, never
  to Sigma). Sigma's leg and the LP leg are computed from the full fee exactly
  as before and never move (T3). The trader pays the same 1.3% total.
- **Omission is refused, never routed.** A split market whose team share is
  >0 refuses a trade that does not present the team wallet (`TeamWalletMissing`
  6065 / DEX 6026, O2), and a Gold-hooked mint — which every new launch is —
  refuses a trade that does not present its split at all (`SplitMissing` 6092 /
  DEX 6028). The ONLY omission that still folds is the LEGACY plain-mint
  referral (§1.6): a pre-pivot `create_launch` market with a `LaunchReferral`
  pays the creator the slice when the partner's accounts are left out.
- **The Golden Hour waives the HOLDERS share only** (O4): inside the hour the
  holders cut is not charged on a buy and returned to the seller; team and dev
  are paid in the hour; a launch with holders 0 has no hour.
- **Built (Solana, deployed programs — appends; 2026-10-11, Streams L and D):**
  `LaunchSplit ["split", mint]` (79 B, team_wallet / team_bps / dev_bps /
  holders_bps), written by the ONE create for every new launch,
  `create_launch_split(mode, root, delay, hour_utc, team_wallet, team_bps,
  dev_bps, holders_bps, marketing_bps, marketing_window_seconds)`, in the same
  transaction as the Gold-hooked mint; `find_launch_split` reads it from the
  REMAINING accounts of `buy` / `sell` / `buy_v2` / `sell_v2` (no named slot
  moved), `split_cuts` divides by ratio, `find_team_destination` demands the
  team wallet; `configure_big_red` refuses `dev_bps == 0`
  (`BigRedNothingToRedirect` 6067); events `LaunchSplitSet` and `SplitPaid`;
  errors 6062–6071 then the marketing bolt-on's 6072–6089, and 6090
  `MarketingRetiredUseSplit` / 6091 `GoldRetiredUseSplit` / 6092 `SplitMissing`
  — `create_launch_marketing` and `create_launch_gold` are RETIRED on the wire
  (their bodies refuse). The DEX reads the same PDA by offset
  (`LAUNCH_SPLIT_*` offsets, `SPLIT_LEG_BPS 50`), `apply_split` re-carves the
  GROSS creator leg (40 + 10 standard, 5 large), `resolve_split_team` pays the
  team wallet or refuses, `SwapEvent.creator_fee = dev` / `referral_fee =
  team`, `SplitPaid` beside it; errors 6026–6028. **`verify-deployed-idl-parity`
  §B green on both; §C red by design until the founder extends and redeploys
  (`sigma_launchpad.so` 1,422,168 B against 1,350,784 B of programdata — extend
  262144; `sigma_gold.so` 341,624 B against 303,496 B — extend 131072).**
- **Built (EVM, undeployed — changed outright; Stream E):**
  `SigmaBondingCurve.createLaunchSplit(name, symbol, delaySeconds, hourUtc,
  teamWallet, teamBps, devBps, holdersBps, bigRedBuybackBps,
  bigRedAutoTriggerMcap)` with `require(team + dev + holders ==
  CREATOR_FEE_BPS)` where `CREATOR_FEE_BPS` is the GROSS 70 and the fixed
  `REFERRAL_FEE_BPS` is retired (the constructor sums THREE legs, 70 + 20 +
  40); `splits[token]`; `_routeFee` three cuts (`_shareOfLeg`), treasury the
  remainder of the fee; `_goldWaived` the holders cut only. `SigmaPool` reads
  the split by staticcall (`splits(address)`) and credits three recipients from
  its own gross 70; `HOUSE_FEE_BPS` 40 whole; no `REFERRAL_FEE_BPS`.
- **Client (Stream C1 / C2):** `fees.ts` — `LaunchSplitBps`,
  `creatorLegBpsFor`, `splitSumIsValid`, `splitCutsForTier`,
  `computeTradeFeesForTier(tier, { split, goldHour })` returning team / dev /
  holders / house / lp / waived, the share labels; `badges.ts` —
  `TokenContractBadge = "split" | "bigRed"`, the Split glyph's popover built
  from the row's three shares; `serializeForCard` stamps `teamBps` /
  `devBps` / `holdersBps`; the create form's three sliders with the sum gate
  live and at submit; the metadata and EVM record routes validate the sum and
  persist the three columns. `fees.ts`'s `bonding_evm` / `dex_evm` rows carry
  `referral: 0` with no carve-out flag: no EVM market ever paid a fixed slice.

Product consequences: a split launch wears the Split glyph whose popover prints
its three shares ("Creator fee split: team 0.10% · dev 0.20% · holders 0.20% —
locked at creation"), Big Red when armed; the fee breakdown shows Dev / Holders
/ Team wallet rows divided from the tier's leg; **a legacy row with no split, no
Gold and no Big Red is PLAIN** (`contract: null`, no glyph, the dashboard's
"Plain" chip) — the only rows that can be plain are pre-pivot ones.


### 1.2 Gold — the holders share, the Golden Hour, and the one composite hook (both chains)

> **As built under the fee-split pivot (2026-10-11 — `docs/fee-split-pivot`
> §6.1 O1/O4, §6.3).** Gold is no longer a launch KIND a creator picks; it is
> the HOLDERS destination of every split and the ONE transfer hook every new
> launch wears. Read the bullets below with these corrections:
> - **The holders SHARE reflects, not the whole leg.** `holders_bps` of the
>   creator leg (0 / 0 / 50 is "holders-only" — what the retired
>   `create_launch_gold` used to mean; it is RETIRED on the wire, 6091
>   `GoldRetiredUseSplit`, and a holders-only launch is simply that split).
>   Every Gold-hooked mint is a split launch; the "legacy Gold market" has no
>   live instance (sigma_gold owned zero accounts at the pivot), so the only
>   legacy path is the pre-pivot plain-mint `create_launch` +
>   `set_launch_referral` market.
> - **The hour waives the HOLDERS share only** (O4) — team and dev are paid in
>   the hour; the trader's discount is launch-specific (`total − holders`);
>   `hour_utc = 255` is "no hour" and is REQUIRED when `holders_bps == 0`
>   (`initialize(255)` accepted; `is_gold_hour` never fires for it).
> - **One composite hook under the existing `sigma_gold` id** (O1): holder
>   tracking as before PLUS the marketing paper-hands rule, folded in — the
>   extra-account-meta list is the union (`["gold", mint]`, `["gold_vault",
>   mint]`, `["holder", mint, source]`, `["holder", mint, destination]`,
>   `["ph", mint, source]`), five extras on every hooked transfer. Every new
>   launch is hooked, even with holders 0 (one mint shape). The "one hook per
>   mint ⇒ Gold ⟂ Marketing" limitation (D2a) is therefore RETIRED. §3 has the
>   program as built.
> - Reflections still come out of the creator's portion only; Sigma's and the
>   liquidity legs are untouched.

- **All creator fees reflect back to holders, constantly, forever.** ~~The
  reflection comes out of the creator's portion only (0.5 / 0.7)~~ — the
  HOLDERS SHARE of the creator's portion (above); Sigma's and
  the liquidity legs are untouched. Reflections are paid in the market's fee
  currency (SOL or the quote asset on Solana; ETH/quote on Robinhood), never in
  the launch token.
- **The creator picks ONE hour per day (UTC hour 0–23) where creator fees drop
  entirely.** During `[hour:00, hour+1:00)` UTC the creator leg is NOT charged:
  the trader pays `1.3% − creator leg` (0.8% Solana, 0.6% Robinhood). Nobody
  receives the creator leg in that hour — not the creator, not holders, and not
  a launch-referral partner (the referral slice is PART of the creator leg,
  §1.6, so it is dropped with it: the whole 0.5 / 0.7 is waived). The
  liquidity and Sigma legs are unchanged. The hour is set at creation and
  changeable by the creator afterwards (`set_gold_hour` / `setGoldHour`) —
  on Solana only until the creator fees are handed over, when it freezes for
  good (amended 2026-11-16, fee-split pivot §6.9.1b).
- **Distribution model (D2):** pro-rata by tracked balance via an accumulator
  (`acc_per_share`, 2^64-scaled, the house precedent in
  `claude/bagwork-spec:programs/sigma-bagwork/src/lib.rs` — read it with
  `git show`, do not merge it). Balance tracking needs a transfer hook, so a
  Gold mint on Solana is Token-2022 with the **sigma-gold** transfer hook
  (authority None). **Consequence, recorded as a limitation (D2a): one hook per
  mint means Gold and Marketing Allocation are mutually exclusive on Solana.**
  The create form refuses the pair; the launchpad refuses a Gold mint whose hook
  is not sigma-gold and a Marketing mint whose hook is not sigma-paperhands.
- **Eligibility is opt-in (D4):** a wallet earns from the moment it `enroll`s
  (its tracked balance starts at its current balance, its index at the current
  accumulator). The hook checkpoints enrolled source and destination owners on
  every transfer; an un-enrolled owner is simply untracked and earns nothing
  (no account is created inside the hook, no transfer is ever refused by Gold).
  Venue accounts (curve vault, pool, Big Red vault, gold vault) never enroll —
  their owners are PDAs that cannot sign `enroll`. Eligible supply = Σ tracked
  balances of enrolled holders.
- **Income (D3):** the launchpad/DEX route the creator leg into the market's
  Gold vault (lamports on a `["gold", mint]` PDA; or a quote-asset token account
  for quote markets). No CPI on the hot path: sigma-gold folds any vault
  increase it has not yet accounted for into `acc_per_share` on every
  checkpoint/claim (`sync`). Claims (`claim`) pay `pending` from the vault; the
  hook program may move SOL and the QUOTE mint from its own PDAs (the "cannot
  transfer the hooked mint" rule does not apply).
- **UI surface for rewards sent back to holders:** token page block "Rewards to
  holders" (total reflected so far, your claimable, Claim), dashboard Gold panel
  for the creator (total reflected, holders enrolled, the hour window with a
  REAL Save), and the Gold glyph on every card. Copy never says "on top".

**Second look, 2026-10-11** ([docs/gold-second-look-2026-10-11.md](gold-second-look-2026-10-11.md)):
the founder restated Gold as two mechanics — holder rewards (the fee accrues to a
shared pool, pro-rata by position, several times an hour, $20 minimum, visible and
verifiable) and a separate daily fee-free hour. The read found "several times an
hour" and "$20 minimum" have NO counterpart in code on either chain; fifteen
decisions are listed there. Two were delegated and are decided (§6 of that doc):
**G1 — the minimum is a PAYOUT threshold**, a compiled native constant per chain
(`MIN_PAYOUT_LAMPORTS` / `MIN_PAYOUT_WEI`, `BelowMinimumPayout` appended), no
oracle, no eligibility cut; **G2 — cadence is PULL with a keeper that syncs**
(`sync` / `pull()` on a cron, several times an hour; no distributor key, no new
instruction). Neither is built yet; the other thirteen await the founder.

### 1.3 Big Red — the buyback contract (both chains)
Solana contract is green (120 localnet passing, 53 specs incl. 12 firing + 6
hooked-pool). EVM vault + factory exist, undeployed, zero Foundry tests. The
product gap is closed in this pass:
- **The split is a slider from 1% to 100% buyback** (bps 100–10000, step 100;
  widened from 20/80–80/20 by the founder on 2026-12-25,
  default 5000) between BUYBACK and LIQUIDITY: the buyback leg buys on the
  chart against the thinner pool, then the liquidity leg thickens the pool right
  after, through our DEX, so sellers face a deeper book. The creator controls
  the bought tokens; the LP position is the creator's and shows in their
  dashboard. (This is exactly `execute_big_red`'s LEG A / LEG B.)
- **Wire the chain.** Solana: right after `create_launch`/`create_launch_marketing`
  the client sends `configure_big_red(enabled=true, buyback_bps, target_sol)`
  as a second creator-signed transaction (mode TARGET_MCAP → `target_sol`
  converted from USD at the launch-time SOL rate the client already has;
  MANUAL → 0). The split is persisted to a new `bigRedBuybackBps` column and
  read back FROM CHAIN for display (no hardcoded 50). Dashboard: **Fire now**
  (MANUAL `execute_big_red`, creator signs as cranker, hook accounts appended
  for hooked mints — BOTH the pool's and the vault's rows), **Top up**
  (`top_up_big_red`), **Reclaim** (`reclaim_big_red`), all real; the pot, split
  and latch are read from `BigRedState` + vault. AUTO is permissionless on
  chain: a keeper cron `/api/launchpad/cron/bigred` (hourly, same shape as the
  graduate cron) scans Big-Red-enabled graduated markets and fires when the
  pool's reserves meet `target_sol` and the pot is above the floor.
- **EVM:** add Foundry tests for `SigmaBigRed` + factory (create, fire manual,
  fire auto latch, split 20/80 and 80/20 legs, size cap, withdraw) in
  `test/evm/SigmaBigRed.t.sol`; wire the Robinhood Fire/Top up/Reclaim buttons
  through `useEvmLaunch`-style hooks (reachable only once the EVM launchpad is
  deployed — the founder's step; the UI must say so honestly when the address
  env is unset).
- Close audit finding **F022** (`src/app/audit/findings.ts`) as fixed with a
  disposition note naming the new callers; retire `src/lib/launchpad/bigRed.ts`'s
  stub wording (keep the module if anything imports it).

### 1.4 Marketing Allocation — Solana only, by design

> **2026-10-17 — RETITLED.** The mechanic is **pre-launch marketing** and the
> pot is the **pre-launch marketing allocation** (founder directive;
> `docs/pre-launch-marketing-2026-10-17.md`). Code identifiers, DB names,
> routes and error codes keep `marketing`; the founder's P2–P7 sentences stand
> verbatim. Headings below are historical.
>
> **SUPERSEDED.** This section's body ("reverts to the founder; nothing is
> burned", "100 unique wallets") is replaced by
> `docs/fee-split-pivot-2026-10-11.md` §6 O11: both settle paths BURN what is
> unclaimed, and the wallet threshold is five wallets per percent. (Its tax
> "routed to the founder" is likewise replaced by §6.1 O5, the three-way tax.)
> Kept as written for the record.

Unchanged in mechanism. The slider means **an extra X% of the CURVE supply**
minted into the vault (20% on a 1e9 curve supply = 200,000,000 tokens; the true
total becomes 1.2e9) — never "16.7% of total supply". The vault is a pass-through:
100% of the minted allocation is for the marketers on the leaderboard; what is
unclaimed when the window closes (or if 100 unique wallets never join) reverts
to the founder; nothing is burned. Paper-hands tax: 33% on the excess when a
claimant sells more than 20% of its allocation claim within any rolling 24-hour
window during the first 7 days after launch, measured against the claim only,
routed to the founder. This pass only: the Marketing glyph joins the badge
system (§6.1) and the spec wording check is re-run.

### 1.6 Launch referral — the creator's 0.1%, delegated at creation (both chains)

> **2026-10-11 — the team wallet IS the split's team share (fee-split pivot,
> BUILT).** The referral system became the team wallet: the partner's address
> is `LaunchSplit.team_wallet`, the TEAM slider is its rate (F5), set once in
> `create_launch_split` and locked; `team_bps > 0` requires the wallet in the
> create (O7) and a trade that does not present it is REFUSED
> (`TeamWalletMissing`, O2) — there is no fold on a split market. The @handle
> search (F6) fills the same field. **The fixed 10 bps below is the LEGACY
> path**: what a market created before the pivot (`create_launch` +
> `set_launch_referral`, a plain mint) pays, with its omission contract (leave
> the partner out → the slice folds to the creator) — the ONLY omission that
> still folds anywhere. `set_launch_referral` stays on chain for those
> markets and is no longer sent by the app. On EVM the fixed slice never
> deployed and the pivot retired `REFERRAL_FEE_BPS` outright; fees.ts's EVM
> rows carry `referral: 0`. The D9 badge rule applies to the team wallet
> unchanged.
- **What it is.** At creation the creator may name ONE referral wallet. While
  the token trades on the bonding curve, 0.1% of every trade (10 bps of the
  1.3%) goes to that wallet INSTEAD of the creator: creator 0.4 + referral 0.1
  on Solana, 0.6 + 0.1 on Robinhood. No referral → the creator receives the
  whole cut. The liquidity and Sigma legs never change. Works with any
  destination (Cashback / Gold / Big Red): the referral slice is taken first,
  the remaining creator leg follows the destination's rule (Gold's hour drops
  the whole creator leg including the referral slice — nobody is paid;
  Cashback credits the remainder to the trader who paid the fee).
- **Who may be named (D9).** The wallet must correlate to a Sigma profile
  (`User.embeddedWalletAddress` / `walletAddress` / the `Wallet` table) and
  that profile must hold a verification badge: **gold** (org owner),
  **organizational** (org image badge), **team delta** (`_delta_*` platform
  delta), or **matrix** (`_matrix`) — resolved with `src/lib/badges.ts`
  `getBadgesForUser`. The creation flow accepts only wallets that pass
  `GET /api/launchpad/referral/check?wallet=` (new, returns `{ ok, username,
  badges }` or a refusal code `NO_PROFILE` / `NO_VERIFICATION_BADGE` /
  `SELF_REFERRAL`), and the metadata/record routes re-run the same check before
  persisting `TokenLaunch.referralWallet`. The chain stores the wallet it is
  given — the badge rule is a product rule enforced server-side, stated as such.
- **Solana (append-only).** New PDA `LaunchReferral ["referral", mint] { mint,
  wallet, bump }` created by a new creator-signed instruction
  `set_launch_referral(wallet)` sent right after the launch transaction (one-shot;
  refuses `wallet == creator` with `SelfReferral`). `buy`, `sell`, `buy_v2`,
  `sell_v2` gain two optional accounts: `launch_referral` (seeds-checked) and
  `referral_wallet` (must equal `launch_referral.wallet`; SOL markets: a
  SystemAccount; quote markets: the wallet's ATA of the quote mint). Inside
  the existing creator-leg branch: when present, `referral = leg(REFERRAL_FEE_BPS)`
  goes to the referral wallet and the creator receives `creator − referral`;
  when absent, the creator receives the full creator leg. `split_trade_fee`
  drops its treasury-side referral: `treasury = fee − creator − lp` with
  `TREASURY_FEE_BPS = 60`. The pre-existing "referral held in treasury"
  transfers (`lib.rs` ~762, ~1021, ~2275, ~2442) are removed — that money is now
  the treasury leg itself. Errors appended: `SelfReferral, ReferralWalletMismatch`.
  Event appended: `LaunchReferralSet`. Post-graduation the DEX is NOT part of
  this: the AMM keeps its own per-trade referral mechanism (FOMO-style code on
  trading fees, `programs/sigma-dex` `Referrer` enum) — D8. ⚠️ **That last
  sentence is RETIRED**: the AMM now reads this very PDA and pays this very
  wallet after graduation, and the `Referrer` enum survives only on creatorless
  Tier 2 pools. See §10b's "The D8 residual, CLOSED on both chains".
- **Robinhood (undeployed, free to change).** `Market.referralWallet` set by a
  creator-only one-shot `setLaunchReferral(token, wallet)`; `_routeFee` pays
  the 10 bps to `m.referralWallet` when set, else folds it into the creator's
  cut. The per-trade `referrer` parameter on the CURVE's `buy/sell` is retired
  (it was the DEX model on the wrong venue): the parameter stays in the ABI
  for client compatibility but is ignored on the curve, with a comment saying
  why; `SigmaPool` keeps its per-trade referral untouched. `FeeSplit.t.sol`
  is updated to the launch-referral semantics. ⚠️ **"`SigmaPool` keeps its
  per-trade referral untouched" is RETIRED**: the pool now staticcalls
  `launchpad.referralWallet(token)` and discards the caller's argument, which is
  kept unnamed in the signature so it cannot be re-used. §10b, "The D8 residual".
- **The DEX exception, in ONE clause — ⚠️ RETIRED BY THE FOUNDER, see §10b's
  "The D8 residual, CLOSED on both chains".** This bullet is the brief and is
  left as written; the rule it states is no longer the as-built rule. **On every
  market WITH a creator — i.e. every Sigma-launched market — both AMMs now honour
  only the wallet the creator installed at launch, and a caller-supplied referrer
  is ignored**, so the two sentences below that say the AMM "KEEPS its per-trade
  referrer, supplied by whoever builds the swap" and that there is "no badge
  check anywhere in that path" are FALSE as of 2026-10-04: there is no
  caller-supplied destination left to check. The ONE place the old rule survives
  is a creatorless venue — Solana Tier 2 permissionless pools, which no
  transaction can reach — and that is preserved deliberately. The warning
  against "fixing" the AMM to match the curve is likewise retired: the founder
  made exactly that change, deliberately, as the third behaviour change to a
  deployed program in this pass. *The original text.* The two venues deliberately
  disagree
  about WHO may name the wallet and agree completely about WHOSE money it is.
  The CURVE refuses a caller-supplied referrer: the destination comes only from
  the creator's own one-shot install (`LaunchReferral` PDA on Solana,
  the `referralWallet` mapping on Robinhood), and the per-trade `referrer`
  argument survives in the ABI for selector compatibility alone, provably inert
  (`test_retired_referrer_argument_is_inert`). The AMM — `programs/sigma-dex`
  and `SigmaPool` — KEEPS its per-trade referrer, supplied by whoever builds
  the swap, with no badge check anywhere in that path. That is D8, it is
  intentional, and deleting it to match the curve would remove a live
  mechanism, not tidy an inconsistency. What is NOT an exception, on either
  venue or either chain: the 10 bps is carved from the CREATOR's leg only, an
  unnamed slice stays WITH the creator, and Sigma's leg is byte-identical in
  every referrer state. The AMMs did not always behave that way — that is §10b's
  "The unreferred fold, reversed on both chains", the behaviour change that made
  the previous sentence true on chain, and §10b's client-fee-table bullet, which
  made it true in the UI. The residual the asymmetry leaves open — a creator's
  badge-gated delegation does not survive graduation, because the pool never
  reads `referralWallet` — was §10b's D8 bullet and a founder call; **the founder
  closed it, and the delegation now survives graduation on both chains, measured
  to the lamport and to the wei.** The asymmetry this bullet exists to defend is
  gone with it.
- **Creation flow.** A "Team wallet (optional)" field under the
  destination radio: paste a wallet → live check → shows the matched
  `@username` and badge, or the refusal in words; the launch cannot proceed
  with a wallet that fails. Copy: "0.10% of your creator fee goes to this team
  wallet on every curve trade. Leave empty to keep it." Never "on top".
  (This field was specified as "Referral partner (optional)" and renamed by the
  founder on 2026-10-03; the label and copy above are the strings that SHIPPED —
  see §10b's naming bullet, and note that every on-chain, API and DB identifier
  deliberately keeps the `referral` spelling.)
- **Client.** `buildSetLaunchReferralInstruction`, buy/sell builders pass the
  two optional accounts when the launch has a referral (read `LaunchReferral`
  once per market, cached); `useEvmLaunch` adds `setLaunchReferral`.
- **Gates/tests.** `verify:fees` asserts: treasury leg identical with and
  without a referral on both chains (Sigma untouched), creator+referral ==
  creator-leg constant, the launchpad never pays referral to the treasury
  anymore; `tests/launch-referral.ts` (localnet: set → buy/sell pay 10 bps to
  the partner to the lamport, creator gets 40; unset market pays 50; self
  referral refused; stranger cannot set; quote market ATA path);
  `test/evm/LaunchReferral.t.sol`; `verify-client-ordinals` for the builder.

### 1.5 Bagwork — separate branch, not merged
`claude/bagwork-spec` at d564d3e0 holds the full build (1,032-line hook program,
two Solidity contracts, 38 bound specs, nothing deployed). Not touched here.
Merge cautions, recorded: (a) **31** commits behind HEAD (measured
`git rev-list --count claude/bagwork-spec..claude/referral-pass`; this line said
28 and was itself stale) incl. the vanity-id switch; sigma-bagwork hardcodes the
superseded launchpad/DEX ids with no gate; (b) all three `docs/bagwork/*.patch`
fail `git apply --check` against HEAD; (c) the DEX
guard on HEAD refuses every `TransferFeeConfig` and admits only the paper-hands
hook (after this pass: paper-hands and sigma-gold) — a Bagwork mint carries a
fee config by construction, so the guard must learn a third hook and one
fee-config shape, and `guard_refuses_transfer_fee` must be rewritten.

#### 1.5a The merge, prepared and NOT merged — `claude/bagwork-merge-prep`
Branched from `claude/referral-pass` at db20ca2f, uncommitted, for the lead to
merge. The three cautions above are closed as follows, and one of them turned
out to be the wrong shape entirely.

**(a) CLOSED.** Both drifted constants in `programs/sigma-bagwork/src/constants.rs`
now hold the live vanity ids. The missing gate is the substance of the fix, not
the two-line edit: `scripts/verify-launchpad-id-parity.ts` gained §B coverage of
sigma-bagwork's `LAUNCHPAD_PROGRAM_ID`, a new **§H** cross-pinning the DEX's and
Bagwork's own ids across every reader (bagwork's `DEX_PROGRAM_ID`, the DEX's
`BAGWORK_PROGRAM_ID`, both `Anchor.toml` rows), and a new **§I** sweeping all of
`programs/` for superseded ids with **no exemption list**. §I is the one that
matters: §D only ever swept `scripts/` and `src/`, so a stale id pasted into a
program crate was invisible to every gate in the repo — which is exactly where
this drift sat for 31 commits, in a constant whose own comment named that gate.
Re-introducing both ids makes the gate fail three independent ways.

**(b) NOT A CAUTION — A FALSE ALARM.** All three patches **reverse**-apply
cleanly on their own branch (`git apply --check -R`), which is proof they are
ALREADY APPLIED: they are a serialized duplicate of the branch's own committed
work, and one of them edits `BAGWORK_CONTRACT_SPEC.md`, a file HEAD does not
have. They fail forward only from context drift. **Delete them; never apply
them.** Applying them is the one action that would actually corrupt the merge.
This prep branch simply does not carry `docs/bagwork/`.

**(c) CLOSED, AND IT COST MORE THAN THE GUARD.** Bagwork's fee authority is
BURNED (`sigma_bagwork::initialize` requires
`transfer_fee_config_authority == None`), so the worst case — a rate that can be
raised after a pool is live — does not arise and the shape is admissible in
principle. But admitting it on HEAD as it stood would have been a guaranteed
drain, because `swap`'s sell leg priced the fill on `amount_in` and credited
`token_reserves` with `amount_in`, and `add_liquidity` credited `token_in` —
all three being what was SENT, not what arrived. The pool would have paid out
SOL for tokens it never received, on every sale, repeatably. So **"credit what
arrived" is a precondition of the guard change, not a companion to it**, and
`MARKETING_ALLOCATION_SPEC.md` §2.4's "**Do NOT port** 'credit what arrived'"
is correct exactly while the fee arm refuses everything and INVERTS the moment
it does not. Both changes are on this branch; neither may ship without the
other. `seed_pool` needed nothing — it already snapshots the vault balance.

The shipped predicate, the id gate and the measured sites are listed in §10c.

## 2. Chain matrix

| Contract | Solana | Robinhood EVM | Ethereum mainnet |
|---|---|---|---|
| Fee split (§1.1) | launchpad `create_launch_split` + `LaunchSplit` PDA, all four trade handlers, `configure_big_red` / `init_quote_config` branch on it; DEX `swap` reads it by offset — built 2026-10-11, §B green on both, §C awaits the founder's extend + redeploy | `SigmaBondingCurve.createLaunchSplit` + `splits[token]`, `SigmaPool` by staticcall; `CREATOR_FEE_BPS` the gross 70, no `REFERRAL_FEE_BPS` (built 2026-10-11, undeployed) | the 404's leg is 50 (D17), its split sums to 50 — on its own branch; **not deployed** |
| Gold (the holders share + the composite hook) | `sigma-gold` **deployed on devnet** (zero accounts at the pivot) — built as the ONE composite hook (holder tracking + paper-hands; `enroll_allocation`, `grant_excess`, `PaperHandsRow`; 341,624 B, needs `solana program extend` before redeploy); `create_launch_gold` RETIRED (6091) — holders are `holders_bps` of every split | `SigmaGoldToken` + factory; the curve deploys it when `holdersBps > 0`; `_goldWaived` the holders cut only (undeployed) | contract is chain-agnostic; **not deployed** |
| Big Red | deployed; client + cron wired here | contract exists; tests + client here; deploy is the founder's | contract is chain-agnostic; **not deployed** |
| Marketing Allocation | the BOLT-ON on the launchpad (`programs/sigma-launchpad/src/marketing/`), riding sigma_gold's composite hook; `sigma_marketing` / `sigma_paperhands` deployed and RETIRED (`create_launch_marketing` refuses, 6090) — `docs/MARKETING_ALLOCATION_SPEC.md` | deferred by design | deferred by design |
| Bagwork | built on its branch | built on its branch | contract is chain-agnostic; **not deployed** |
| 404 sell-rate limiter | design only (`SELL_RATE_LIMITER_SPEC.md`) | design only (same spec) | design only (same spec) |

> **⚠️ THE THIRD COLUMN IS NEW (2026-10-09), AND FOUR THINGS IN THIS REPO STILL
> ASSUME TWO CHAINS.** Added at the founder's decision, with the 404 sell-rate
> limiter. Stated here rather than discovered later:
>
> 1. **No EVM contract is chain-gated** — nothing under `contracts/evm` reads
>    `block.chainid` or hardcodes a chain id, so "chain-agnostic" above is a
>    fact about the code, not a hope. Mainnet is a deploy-config, app and
>    database question.
> 2. **"both chains" in this document means {Solana, Robinhood}** — 27
>    occurrences, plus the section headings at §1.2, §1.3 and §1.6 and the
>    two-row fee table in §10a. None of them has been rewritten; read each as
>    "the two chains that run a Sigma curve today", which is still true.
> 3. **The launchpad's chain vocabulary is two-valued and folds mainnet into
>    Robinhood**: `QuoteChain` and `FeeChain` are `"solana" | "robinhood"`
>    (`src/lib/launchpad/quoteAssets.ts:37`, `fees.ts:648`), and `toFeeChain()`
>    maps every EVM slug — `"ethereum"` included — to `"robinhood"`
>    (`fees.ts:768-772`). `scripts/verify-fee-invariants.ts:977-991` **asserts**
>    that fold, so giving mainnet its own fee schedule makes that gate fail **by
>    design** and it must be updated deliberately, not read as a break.
>    `verify-quote-registry.ts:60` and `verify-badges.ts:53` would instead
>    **silently skip** mainnet, because their `CHAINS` arrays are hand-written
>    literals typed to those unions.
> 4. **A mainnet token launch is not representable in the database yet.**
>    `TokenLaunch` carries `CHECK ("chain" IN ('solana','robinhood'))`
>    (`prisma/sql/2026-09-06-launch-chain.sql:26-28`) and
>    `CHECK ("poolAddress" IS NULL OR "chain" = 'robinhood')`
>    (`2026-09-07-launch-pool-address.sql:21`). That is a migration, so it is
>    the founder's explicit ask — the column in this table is a product
>    statement; the row in the database is not yet possible. Note the asymmetry
>    it sits beside: `enum MintChain { ETHEREUM ROBINHOOD SOLANA }`
>    (`prisma/schema.prisma:4066-4077`) already admits mainnet, so a **mainnet
>    NFT collection** is representable while a **mainnet token launch** is not —
>    which is precisely the seam a 404 (NFT→token) product on mainnet sits on.
>
> **404 limiter on mainnet — the earlier limitation is retracted.** Mainnet
> needs no readable venue: the limiter's wall is permanent and reads no price.
> An earlier draft of this note said a mainnet 404 launch paired on a
> third-party AMM would have **no readable market cap and a wall that could
> never lift**, and would have to be refused. **That no longer applies: the
> limiter's wall is permanent and it reads no price at all** (founder's
> decision, 2026-10-09 — `SELL_RATE_LIMITER_SPEC.md` revision 3). It reads no
> oracle, no pool, no curve, no supply and no quote descriptor, so a 404 launch
> is metered identically on a Sigma pool, on a third-party AMM, on a
> stock-paired custom pair, or before it has a market at all. Nothing about the
> venue or the quote asset reaches the rule, on any of the three chains.

## 3. Programs — Gold on Solana (`programs/sigma-gold`, new)

> **As built under the fee-split pivot (2026-10-11, Stream G — `docs/fee-split-pivot`
> §6.3 and its "Built" note).** sigma_gold is the ONE composite hook every new
> launch wears (O1), deployed on devnet with zero accounts, wire of the six
> instructions kept and TWO appended (CPI-only, the launchpad MARKET PDA
> signs): `enroll_allocation(claimed_total)` — creates / raises the wallet's
> `PaperHandsRow ["ph", mint, wallet]` (113 B: mint, wallet, claimed,
> first_claim_at, last_outflow_at, window_outflow, prepaid_excess, bump;
> `first_claim_at` set once — the tax period anchors there, O11) — and
> `grant_excess(excess, tax)`. `initialize(hour_utc)` accepts 255 = no hour.
> The extra-account-meta list is the COMPOSITE list — extras 5 `["gold",
> mint]`, 6 `["gold_vault", mint]`, 7 / 8 the source / destination
> `HolderState`, **9 `["ph", mint, source owner]`** (tolerated absent; read
> from `remaining_accounts[0]` inside `execute` so the deployed instruction's
> account list is unchanged). `execute` = the holder tracking below, THEN the
> paper-hands rule when the source owner's row exists (skip after
> `TAX_PERIOD_SECONDS` or on a self-move into an `ImmutableOwner` destination;
> else `apply_outflow` → `PaperHandsTaxDue` when the free 20 % is exceeded
> without a prepaid grant). Constants `FREE_BPS 2_000`, `TAX_BPS 3_300`,
> `WINDOW_SECONDS 86_400`, `TAX_PERIOD_SECONDS 7 × 86_400`. Errors appended:
> `PaperHandsTaxDue` 6007, `BadRow` 6008, `BadAmount` 6009. The launchpad
> append this section specifies (`create_launch_gold`) is RETIRED on the wire
> (6091): every new launch is `create_launch_split`, which CPIs `initialize`
> and routes the HOLDERS SHARE — not the whole leg — to the Gold vault; the
> hour waives that share only. The "Marketing + Gold mint refused by both
> programs" test below is inverted: a Marketing allocation rides this hook.
> `cargo test -p sigma-gold --lib` 39; `.so` 341,624 B against 303,496 B of
> programdata — `solana program extend 9evqbGZ8hFJom8gjZR4yacEg6pSXZDkUBhzuEpZqpeaz 131072`
> before any deploy.

Crate `sigma-gold`, Anchor 0.31.1, `spl-transfer-hook-interface 0.9.0`,
`spl-tlv-account-resolution 0.9.0` (the paper-hands crate is the template for
Cargo, the `#[interface(spl_transfer_hook_interface::execute)]` entry, the
ExtraAccountMetaList, the `Context<'_, '_, '_, 'info, T<'info>>` lifetimes and
the `has_immutable_owner`/`require_transferring` helpers — copy the shape).

**State.** `GoldConfig` PDA `["gold", mint]`: `mint, creator, hour_utc: u8,
quote_mint: Option<Pubkey>` (None = lamports), `acc_per_share: u128,
eligible_supply: u64, total_reflected: u64, accounted: u64, holders: u32,
bump, vault_bump`. Vault: lamports on `["gold_vault", mint]` (SystemAccount) or
a token account of the quote mint owned by the config PDA. `HolderState` PDA
`["holder", mint, wallet]`: `wallet, tracked_balance: u64, acc_paid: u128,
pending: u64, bump`.

**Instructions.**
- `initialize(hour_utc)` — CPI-only from the launchpad (the market PDA signs,
  `seeds::program = LAUNCHPAD_PROGRAM_ID`); verifies the mint's TransferHook
  extension is `program == crate::ID, authority None`; writes the
  ExtraAccountMetaList (source owner HolderState and destination owner
  HolderState as `Seed::AccountData` derivations, both writable, both tolerated
  absent); `hour_utc <= 23` else `BadHour`.
- `set_gold_hour(hour_utc)` — creator-signed, any time; emits `GoldHourSet`.
  *Amended 2026-11-16:* any time UNTIL the creator fees are handed to a fee
  sharing list; from then on it is refused (`HourFrozenAtHandover`, 6010) and
  takes a third account, the launchpad's `["creator_handoff", mint]`
  (`docs/fee-split-pivot-2026-10-11.md` §6.9.1b).
- `enroll()` — wallet-signed; creates HolderState (payer = wallet),
  `tracked_balance = current token balance`, `acc_paid = acc_per_share` after
  `sync`; `eligible_supply += tracked_balance`; `holders += 1`.
- `execute(amount)` — the hook. `require_transferring`; `sync`; for each of
  source-owner and destination-owner HolderState that EXISTS and matches its
  owner: checkpoint (fold `tracked × (acc − acc_paid)` into `pending`, stamp
  `acc_paid`), then `tracked_balance −= amount` (source) / `+= amount`
  (destination), adjusting `eligible_supply`. Self-transfer with both owners
  equal: checkpoint once, balances unchanged. Never refuses a transfer; never
  creates accounts. Missing/foreign row → untracked.
- `claim()` — wallet-signed; `sync`; checkpoint; pay `pending` from the vault
  (lamports via the vault PDA signer, or `transfer_checked` of the quote mint
  from the config-owned token account); `pending = 0`; emits `GoldClaimed`.
- `sync()` (also internal) — `delta = vault_balance − accounted`; if
  `eligible_supply > 0`: `acc_per_share += delta × 2^64 / eligible_supply`,
  `accounted += delta`, `total_reflected += delta`; if no eligible supply, the
  delta waits (stays unaccounted) until a holder enrolls — never lost.
- `is_gold_hour(now, hour_utc)` is a pure fn (`math.rs`), unit-tested on the
  boundaries (`hour:00:00` in, `hour+1:00:00` out, wrap at 23→0).

**Errors** (appended freely until deployed): `Unauthorized, NotTransferring,
BadHour, MintNotHooked, AlreadyEnrolled, NothingToClaim, MathOverflow`.

**Launchpad appends** (`programs/sigma-launchpad`, append-only): sibling
instruction `create_launch_gold(mode, whitelist_root, delay_seconds, hour_utc)`
— same accounts as `create_launch` plus `gold_config`, `gold_vault`,
`extra_account_meta_list`, `gold_program`; requires a fresh Token-2022 mint
with exactly `[TransferHook → sigma_gold, authority None]`; mints the full
`TOTAL_SUPPLY` to the curve exactly as `create_launch` (shared `open_market`
writer); CPI `sigma_gold::initialize(hour_utc)`; emits `GoldLaunched`. The
`Market` account needs a Gold marker: do NOT change its layout — derive "is
Gold" from the presence of the `GoldConfig` PDA passed as an `Option<Account>`
on `buy/sell/buy_v2/sell_v2`, validated by seeds (`seeds::program = sigma_gold::ID`)
and `config.mint == market.mint`. **Routing rule, appended inside the existing
creator-leg branches** (`lib.rs` ~785-811 buy, ~1012-1033 sell, buy_v2/sell_v2
quote legs): when `gold_config` is present: if `is_gold_hour(now, hour_utc)` →
the creator leg is not charged (the trader keeps it; the other legs are
computed exactly as today from the full `fee`); else → the creator leg goes to
the Gold vault instead of the creator (lamports or quote tokens). Big Red and
Gold are exclusive by D1, so the Big Red branch and the Gold branch never both
apply; the program still refuses `configure_big_red(enabled=true)` on a Gold
market (`BigRedWrongMode`-class error appended: `GoldMarket`). Errors appended:
`GoldHourOutOfRange, GoldMintNotFresh, GoldMintExtensions, GoldMarket`.
`transfer_launch_token` already forwards hook accounts.

**DEX appends** (`programs/sigma-dex`): `reject_hazardous_mint_extensions`
admits `TransferHook{program_id == GOLD_PROGRAM_ID, authority None}` as well
(still refuses TransferFeeConfig and any other hook); `swap` takes an optional
`gold_config` (seeds-checked under `sigma_gold::ID`, `mint == pool.token_mint`)
and applies the same hour/vault rule to the creator leg (the creator leg is
Tier-1's `STD_CREATOR_FEE_BPS`; referral unchanged). Unit tests for the guard
arm. `seed_pool`/`migrate` unchanged.

**Tests.** `tests/gold.ts` (localnet, in `scripts/test-localnet.sh`
PROGRAM_NAMES): launch → enroll two holders → buys/sells inside and outside the
hour (pin the clock-independent branch with a far-away hour and a "now" hour
chosen from the validator clock) → vault grows by the creator leg to the unit
outside the hour and by zero inside → `sync`/checkpoint math to the unit → a
transfer between enrolled wallets moves tracked balances → an un-enrolled
recipient earns nothing and the enrolled sender's share shrinks → `claim` pays
pending and the vault debits exactly → `set_gold_hour` by a stranger fails →
Big Red on a Gold market refused → graduate → migrate → AMM swap routes the
creator leg to the Gold vault outside the hour → Marketing + Gold mint refused
by both programs. Rust unit tests: accumulator math, `is_gold_hour` boundaries.
Gates: `scripts/verify-caller-accounts.ts` IDL_NAMES += `sigma_gold`;
`verify-client-ordinals` for the new builders; `verify-test-constants`
mirrors; `verify-launchpad-id-parity` cross-pins (`LAUNCHPAD_PROGRAM_ID` in
sigma-gold, `GOLD_PROGRAM_ID` in the DEX and launchpad); `verify-rust-units`
adds the crate; `verify:fees` §4c scans every crate, contract and client file
for the retired rebate kind's name (it is gone) and pins the split's shape on
every venue.

## 4. Contracts — Gold on EVM (`contracts/evm`, new + appends)

- `SigmaGoldToken.sol` (ERC20, OpenZeppelin 5): `_update` override checkpoints
  `from`/`to` (accumulator in wei of the fee currency, 2^64-scaled); venue
  addresses (curve, pool, Big Red vault) are excluded from eligibility via
  `isVenue` set by the curve (`setPool` one-shot like SigmaBigRed); `receive()`
  / `pull()` claims `ISigmaCurve.claimable(this)` and `ISigmaPool.claimable(this)`
  and distributes; `claim()` pays the caller's pending; `goldHourUtc` (uint8)
  settable by the creator (`setGoldHour`); views `claimable(addr)`,
  `totalReflected()`, `isGoldHour()`.
- `SigmaGoldFactory.sol`: `create(name, symbol, totalSupply, creator, hourUtc)`
  — msg.sender (the curve) becomes the venue.
- `SigmaBondingCurve.sol` appends: `goldFactory` (immutable-style config like
  `bigRedFactory`), `createGoldLaunch(name, symbol, delaySeconds, hourUtc)`
  (and a `launchAndBuyGold` twin), `isGold` mapping; `_routeFee`: when
  `isGold[token]`: if `SigmaGoldToken(token).isGoldHour()` → `creatorCut = 0`
  and the trader is charged `fee − creatorCut` (the buy/sell callers must take
  the reduced fee — implement as "compute legs, then refund the creator leg to
  the trader in the same call", so `TRADE_FEE_BPS` never changes); else
  `claimable[token] += creatorCut`. Graduation seeds the pool with
  `creatorLegRecipient = token` and the pool applies the same hour rule
  (`SigmaPool` appends a `goldToken` read on the recipient).
- Foundry: `test/evm/SigmaGold.t.sol` (routing outside/inside the hour to the
  unit, two-holder pro-rata, transfer moves eligibility, venue exclusion,
  claim, setGoldHour auth, post-graduation pool routing) and
  `test/evm/SigmaBigRed.t.sol` (§1.3). `scripts/evm/forge-test.mjs` keeps the
  "a contract exists but its spec is unbound" guard shape if one is added.

## 5. Database (additive; SQL file UNAPPLIED)

`TokenLaunch`: `gold Boolean @default(false)`, `goldHourUtc Int?`,
`bigRedBuybackBps Int?` (100–10000 when set; 2000–8000 until 2026-12-25), `referralWallet String?`
(§1.6, server-verified before write), `quoteAssetKey String?` (the
registry key of the paired asset — `src/lib/launchpad/quoteAssets.ts`; today
NO column records the pair, so the stock badge has no data without it). Keep
`goldenHour` as a legacy column (read-only; new writes set `gold`). Written by
`/api/launchpad/metadata` (Solana) and `/api/launchpad/evm/record` (Robinhood —
which today persists NO feature flags: it gains `gold, goldHourUtc,
bigRedButton, bigRedMode, bigRedTargetMcapUsd, bigRedBuybackBps, tokenizedAgent,
quoteAssetKey`). Read back by `serializeForCard`, `/api/terminal/board`,
`/api/launchpad/newest`, the dashboard. **Fee-split pivot (2026-10-11, O9):**
three more columns, `teamBps` / `devBps` / `holdersBps` (`Int?`; the team
wallet is `referralWallet`), by the hand-applied SQL file
`prisma/sql/2026-10-11-fee-split.sql` — never `prisma db push`; both write
routes validate the sum and persist them. `cashback` stays, DEAD. `gold` is
now the LEGACY whole-leg flag (new launches express holders through
`holdersBps`).

## 6. Badges, pills, and the creation flow

### 6.1 One resolver, real flags only
`src/lib/launchpad/badges.ts` (pure, isomorphic): `resolveTokenBadges(x)`
→ `{ contract: "split" | "bigRed" | null, split: LaunchSplitBps | null,
marketing: boolean, agent: boolean, stockPair: boolean, chain: "solana" |
"robinhood" }` from a `TokenBadgeInput` (`teamBps / devBps / holdersBps` — the
three split columns, numbers — `bigRed`, the LEGACY `gold` / `goldenHour`,
`marketing` (MarketingCampaign relation present), `tokenizedAgent`,
`quoteAssetKey`, `chain`). **Rule (T4, fee-split pivot 2026-10-11):**
`contract` = `bigRed` if Big Red is armed (a display tiebreak — it is the
flagship and it redirects the dev share; the split is still reported beside
it), else `split` if the row carries all three split columns OR the legacy
`gold || goldenHour` flag (read as the split it is on chain: 0 / 0 / leg, the
whole leg to holders), else `null` — a LEGACY row with neither is PLAIN and no
surface draws a contract glyph for it. One Split glyph for every split launch;
its popover prints THAT row's three shares (`splitBadgeInfo(chain, split)` →
"Creator fee split: team 0.10% · dev 0.20% · holders 0.20% — locked at
creation …"), built from the row, never a typed percentage; `BADGE_INFO.split`
is the generic sentence for surfaces without the row. `splitFromFeatures` is
the one reader every fee surface shares with the resolver, so the popover's
rows and the glyph's shares cannot disagree. The earlier rules (`cashback` as
the plain default; then `cashback` only when the row's kind is Cashback) are
retired with that kind. The
glyph set: Split lucide `Split` amber, Big Red `Target` rose (Cashback's
HandCoins and Gold's Coins left with their kinds), Marketing `Megaphone` blue, Agent `Bot`,
Stock-pair: ONE generic stock badge (not 190 symbols) — a small "STOCK" chip
with a candlestick glyph, shown when the paired asset's registry class is
`equity`. **Chain pill: bottom-right corner of the token graphic on every
surface** (timeline cue card, For You quoted-launch card, DEX rows, token
page), the same placement as PumpFun's chain pill — Solana glyph for Solana,
"R" Robinhood pill for Robinhood; inline SVG, no external image, square/
rounded-lg per the branding gate.

**The DEX row's far-left chain PLATE** (founder, 2026-10-11 — "Pepe on
Ethereum" showed a Solana graphic): the plate is the founder-uploaded graphic
under `public/chains` (`DEX_CHAIN_META`); a chain with no plate renders an
honest stand-in for THAT chain — Ethereum's own mark, or a neutral tile with
the chain's initial (`DexChainPlate`) — and never another chain's plate.
Plates still missing: **Ethereum** and **Hyperliquid** (design's upload;
`public/blockchain graphics/` holds unreferenced variants only, and its
`robinhood.JPG` differs from the live `public/chains/robinhood.jpg`). The four
EVM pair chains — Base, BNB, Ethereum, Hyperliquid — are "external"
(`isExternalPairChain`, the one list) and carry NO pill on any surface,
including a card quoted from the row (`pairChain` on the cue-card VM); every
pill mount on a launch goes through `chainPillFor`, never `badgeChainFrom`
directly. verify-badges §5 pins all of it.

Every surface reads flags from the SAME data path: `serializeForCard` carries
`features` (real flags), `chain`, `quoteAssetKey`; `terminalEntryFromLaunch`
folds REAL features and never hashes (delete the `unit(mint, …)` feature rolls
in `terminalData.ts:322-328`; mock entries get `features` from the fixture
object explicitly); the DEX screener joins Sigma rows to their `TokenLaunch`
features by mint (`dexScreenerData.ts` `contract` union gains `bigRed`, `gold`,
`marketing`); `CreatorTokenCueCard`, `TerminalTokenRow`, `TokenTradingView`,
`DexScreener`, `TrendingCueRail`, the dashboard chips and `DashboardPanels`
all call the resolver. The `CreatorTokenTimelineList` component is dead code
(imported, never rendered) — leave it but make it use the resolver too so it
cannot drift. Legacy demo fixtures that set `goldenHour: true` read as Gold.

### 6.2 Tests and gates for badges
`scripts/verify-badges.ts` (new, in `verify:all`): pure-function cases for the
resolver (every combination of the three destinations, legacy goldenHour,
marketing relation, equity vs non-equity quote, both chains), plus static
checks: no `unit(mint,` feature roll remains anywhere under `src/`;
`serializeForCard` returns `features`; every badge surface imports the
resolver; the chain pill component is mounted on the five surfaces; no
user-visible fee copy contains "on top" (the Marketing "minted on top of the
curve supply" phrasing is about supply, not fees, and is allowed — scope the
check to files under `src/lib/launchpad/fees.ts`, the create form's fee lines,
`TerminalTokenRow` FEATURE_INFO and the dashboard fee copy). **As rewritten
for the fee-split pivot (2026-10-11):** `verify-badges.ts` executes the
`split | bigRed | null` sweep (40 combinations: five split states × the legacy
flags × Big Red; partial columns are not a split), pins the Split glyph and its
row-built copy, the holders-dependent hour label (`goldHourFeeLabelFor(chain,
split)` = total − holders; the legacy whole-leg label only without a split),
the three columns through serializeForCard / the board route / the adapters,
every fee surface pricing with the resolver's split, and keeps the "Plain" chip
pin. `verify-fee-invariants.ts §4c` pins the split on every venue (rule 6).
`verify-indexer.mjs §5e` pins the create form's three sliders and the sum gate
(`splitSumIsValid` live and at submit) with no destination radio.

### 6.3 The creation flow (`LaunchCreateInline.tsx`)
- **Three sliders, no destination radio (fee-split pivot, 2026-10-11 —
  `docs/fee-split-pivot` §6.7):** team wallet / dev / holders, whole bps, min
  0, max the chain's leg (`creatorLegBpsFor`: 50 Solana / 70 EVM), with the
  sum gate (`splitSumIsValid`) LIVE in the form's `valid` state and AGAIN in
  the submit handler; the team-wallet field (raw address or `@handle` search)
  is required when team > 0; the `GoldHourPicker` shows iff holders > 0 (255
  otherwise); on a pair market the holders slider is 0 and disabled (O6); Big
  Red is a post-launch arming toggle (it redirects the dev share and refuses
  when dev = 0). Copy states the division and that the 1.3% total never
  changes. The one-of radio (Cashback · Gold · Big Red) and its cards are
  REMOVED.
- **Gold hour picker:** a 24-option select showing the creator's local wall
  clock with the UTC hour beside it; stored as `goldHourUtc`; sent on chain in
  `create_launch_split` / `createLaunchSplit`; the dashboard **Save window**
  calls `set_gold_hour` / `setGoldHour` (creator signs) and updates the DB.
- **Marketing Allocation:** the card is a toggle on the same create (it rides
  the composite hook, O1 — "Not with Gold" is RETIRED): the 1–20 % whole-percent
  slider, the window picker 24 h–21 d default 7 d, the five-wallets-per-percent
  threshold line, the founder's copy verbatim (`docs/marketing-pivot` §4.1 P2,
  P4, P5, P6, P7 — `verify-marketing` pins the strings).
- **Robinhood:** Gold and Big Red selectable (both have EVM contracts; the
  submit path refuses with an honest message while the EVM launchpad address
  env is unset, as the Marketing card does today for its program ids);
  Marketing stays "Solana only".
- **Features column below 1280px (cross-cutting item 5):** the same cards
  render inside the main form as **Step 4 · Contracts** when the viewport is
  below `xl`, and in the right rail at `xl` and up — never both (`block
  xl:hidden` / `hidden xl:block` on two mounts of ONE shared element tree, state
  shared). Nothing else in the form moves.
- **Pairing step** persists `quoteAssetKey` into the metadata/record body so
  the stock badge has data.
- **Team wallet field** (§1.6; specified as "Referral partner", renamed
  2026-10-03 — §10b): optional wallet input with the live
  verification check; the submit sends `referralWallet` and, on Solana, the
  pipeline sends `set_launch_referral` as a creator-signed transaction right
  after the launch confirms (alongside `configure_big_red` when both apply).

### 6.4 Big Red product wiring
Client: `buildConfigureBigRedInstruction`, `buildExecuteBigRedInstruction`
(hook accounts for BOTH the pool's and the vault's rows on hooked mints — the
runtime proof is `tests/marketing-allocation.test.ts` :1924), `buildTopUp…`,
`buildReclaim…` in `src/lib/solana/programs.ts`; `useSigma.configureBigRed /
executeBigRed / topUpBigRed / reclaimBigRed`; the launch pipeline sends
`configure_big_red` as the second transaction when the destination is Big Red
(spec §1.3); `verify-client-ordinals` gains every new builder. Dashboard
`BigRedPanel`: pot, split, mode, target and the AUTO latch read from chain
(`BigRedState` + vault balance, via a small `/api/launchpad/[mint]/bigred`
route or a client read — pick the one the panel already has a pattern for);
Fire/Top up/Reclaim are real buttons with wallet signing; the split readout is
the chain's `buyback_bps`. Keeper: `/api/launchpad/cron/bigred` (hourly in
`vercel.json`, `isCronAuthorized`, `maxDuration` like the graduate cron) +
`scripts/bigred-keeper.ts` sidecar twin of the graduation keeper, firing AUTO
when `canAutoFire` (reserves ≥ target, pot ≥ floor, not large_cap, not fired),
*(2026-11-15: "not large_cap" is now the tier COMPUTED from the pool's
reserves and the mint's supply at the fire — not the stored flag;
`docs/fee-split-pivot-2026-10-11.md` §6.10.6)*
logging honestly when the keeper key is unset. Robinhood: `useEvmBigRed`
(fire/withdraw/pull via wagmi) wired to the same panel, honest when undeployed.

## 7. Ownership of this pass (agents, file sets)

- **data**: prisma schema + `prisma/sql/2026-10-03-token-contracts.sql`;
  `/api/launchpad/metadata` + `/api/launchpad/evm/record` (persist the new
  fields; remove the cashback refusal); `serializeForCard`/`LaunchCardData`;
  `/api/terminal/board`, `/api/launchpad/newest`, dashboard page server fill
  (`bigRedBuybackBps`, `goldHourUtc`, `quoteAssetKey`, gold).
- **badges**: `src/lib/launchpad/badges.ts`, the chain pill + stock chip
  components, every surface listed in §6.1, `terminalData.ts` de-hashing,
  `dexScreenerData.ts`/`useDexRows.ts` join, `scripts/verify-badges.ts`, the
  deliberate updates to `verify-fee-invariants.ts §4c` and `verify-indexer.mjs §5e`.
- **create-form**: `LaunchCreateInline.tsx` (radio, Gold card + picker, Big
  Red slider 20–80, Marketing/Gold exclusivity, Step 4 below xl), `MarketingAllocationConfig`
  untouched, `launchPipeline.ts` (gold + configure_big_red second tx),
  `useEvmLaunch.ts` (createGoldLaunch, feature body).
- **bigred-wiring**: `programs.ts` builders, `useSigma.ts` Big Red methods,
  `BigRedPanel`, the bigred cron route + keeper script + `vercel.json` entry,
  `findings.ts` F022, `src/lib/launchpad/bigRed.ts` wording, `verify-client-ordinals`
  cases, `useEvmBigRed`.
- **gold-solana**: `programs/sigma-gold/*`, launchpad/DEX appends, Anchor.toml,
  `scripts/test-localnet.sh`, `tests/gold.ts`, Rust unit tests, gate entries,
  client builders `src/lib/gold/*` (pda, encode, enroll/claim/setHour, hook
  accounts), the token-page "Rewards to holders" block and dashboard Gold panel
  data reads.
- **gold-evm**: `SigmaGoldToken.sol`, `SigmaGoldFactory.sol`, curve/pool
  appends, `test/evm/SigmaGold.t.sol`, `test/evm/SigmaBigRed.t.sol`,
  `scripts/evm/deploy-launchpad.ts` (gold factory env, honest "(unset)").
- **referral** (second workflow, after the six above land, §1.6): launchpad
  constants/split/`set_launch_referral`/optional accounts, `tests/launch-referral.ts`,
  `SigmaBondingCurve.sol` referral semantics + `test/evm/LaunchReferral.t.sol`
  + `FeeSplit.t.sol`, `src/lib/launchpad/fees.ts` bonding tier
  `{ creator: 50 (incl. optional referral 10), house: 60, lp: 20 }`,
  `verify-fee-invariants.ts` deliberate update, the check route, the
  metadata/record persistence, the create-form field, client builders.

## 8. Verification loop (all must be green before the single commit)

`npx tsc --noEmit` (both configs) · `npm run verify:all` (with the new
`verify:badges`, `verify:gold`, and `verify:fees` asserting the referral
rule of §1.6) · `tests/launch-referral.ts` and `test/evm/LaunchReferral.t.sol` · `npm run verify:rust-units` (five
crates) · `anchor build` with no frame overflow · `LOCALNET_PORT=18899
SKIP_BUILD=1 npm run test:anchor:firing` (Big Red 120+ passing) ·
`…test:anchor:marketing-graduation` (49+ passing) · `… bash scripts/test-localnet.sh
tests/gold.ts` · `npm run test:evm` (forge, incl. SigmaGold + SigmaBigRed) ·
`npm run verify:deployed-idl-parity` after the build (launchpad/DEX appends
only) · `npx prisma validate` · no validator left running · nothing staged.
Then one commit on `feat/marketing-allocation`, no push.

## 9. Decisions taken here for the founder to confirm

D1 — **superseded 2026-10-11 by the fee-split pivot:** the creator leg is
DIVIDED at creation (team wallet / dev / holders, three whole-bps sliders
summing to the leg, locked; §1.1) rather than sent to one destination; D2 Gold
reflections need a transfer hook — **D2a is RETIRED**: sigma_gold is the ONE
composite hook (holder tracking + paper-hands), so Marketing rides it on any
split (O1); D3 — **superseded (O4):** the hour drops the HOLDERS share only
from what the trader pays (`total − holders`, launch-specific; no hour when
holders = 0), team / dev / liquidity / Sigma unchanged; D4 opt-in enrollment, un-enrolled
holders earn nothing; D5 Big Red split range 20–80 with the split persisted
and configured on chain in a second transaction at launch; D6 the stock badge
keys off the quote registry's `equity` class and needs the new `quoteAssetKey`
column; D7 Bagwork not merged; D8 the launch referral applies on the bonding
curve only — the AMM keeps its own per-trade (FOMO-style) referral mechanism
untouched (closed 2026-10-04: the AMM reads the same record; under the pivot
the record is the split's team wallet and rate, on both venues); D9 the badge
requirement (gold / organizational / team delta / matrix) is enforced
server-side at check and write time, the chain stores the wallet — unchanged
for the team wallet. Any of these can be flipped before the commit.

## 10a. As built (2026-10-03) — where the build departed from the text above, all deliberate

> **Read with the fee-split pivot (2026-10-11) in mind.** Every mention below
> of the Cashback kind, the none→Cashback default, the one-of destination
> radio, `create_launch_gold` / `createGoldLaunch` as a kind, "Gold ⟂
> Marketing" and the whole-leg hour describes the 2026-10-03 build and is
> superseded by §1.1 / §1.2 / §6 as rewritten: Cashback is scrapped (nothing of
> it deployed, no code names it), the leg is divided by three sliders, Gold is
> the holders share and the composite hook, `create_launch_gold` and
> `create_launch_marketing` refuse on the wire, the hour waives the holders
> share only. The paragraphs are kept as the record of that build.

Six build owners, a gate pass (41 gates green, tsc clean, Rust units 83, forge
91, deployed-IDL parity 17/17 launchpad and 9/9 DEX pre-existing instructions
identical with appends only), a five-lens review (26 findings, 22 confirmed,
all fixed across two runs), then the referral pass (§10b).

- **Data.** Five columns, not four: `referralWallet String?` landed with the
  other four in the ONE unapplied SQL file because §1.6 arrived mid-pass.
  `serializeForCard` takes a row with an optional `marketingCampaign` relation
  and carries raw flags (`features {cashback, gold, bigRed, goldenHour,
  tokenizedAgent, marketing}`, `quoteAssetKey`, `bigRedBuybackBps`,
  `goldHourUtc`); the none→Cashback default lived only in the resolver
  (**superseded 2026-10-11, §1.1/§6.1, done the same day: none reads as PLAIN,
  `contract: null`**).
  The metadata route refuses more than one destination (`MULTIPLE_DESTINATIONS`),
  persisted `cashback=true` when none was set (**superseded, done 2026-10-11:
  none persists none on both write routes; reading the flag off the EVM
  receipt rather than the body remains a verification the record route does
  not yet perform**),
  refuses Gold with a marketing
  allocation (`GOLD_WITH_MARKETING`), requires `goldHourUtc` 0–23 with Gold,
  validates `bigRedBuybackBps` 2000–8000 step 100 (null when absent — never a
  hardcoded 5000) and `quoteAssetKey` against the registry; the EVM record
  route now persists the whole feature set (it persisted none). The dashboard's
  `buybackPct` is the stored split or null — the hardcoded 50 is gone. New
  helper `src/lib/launchpad/quoteClass.ts` (`isEquityQuote`) keeps the quote
  registry untouched. `/api/launchpad/live` and `/api/launchpad/[mint]` include
  the campaign relation so the DEX join and the cold deep link see real flags.
- **Badges.** `src/lib/launchpad/badges.ts` is the one resolver; the Gold glyph
  is lucide `Coins` (amber), the stock chip is `CandlestickChart` "STOCK", the
  chain pill (`ChainPill.tsx`, inline SVG, 16 px, `-bottom-1 -right-1`) sits on
  the un-clipped wrapper of every token graphic — cue card grid and timeline,
  terminal row, DEX avatar, token-page header. Consequence: the bonding-curve
  Sigma mark and its trace origin moved from bottom-right to bottom-LEFT on the
  terminal row and the cue-card ring so the pill owns the corner. The cue card
  keeps the founder's two-glyph cap: slot 1 = destination, slot 2 = pair marker
  (STOCK / USDC); Marketing and Agent glyphs show on the terminal row, token
  page, DEX popover and dashboard chips. Every `unit(mint, …)` feature roll is
  deleted; `terminalEntryFromLaunch` reads flags structurally (default false =
  Cashback — **superseded 2026-10-11, done the same day: default false = plain,
  no contract glyph**); the
  DEX screener joins `/api/market-tokens` rows to Sigma launches
  by mint through a second cheap read of `/api/launchpad/live` and its contract
  union is the resolver's. All FEATURE_INFO copy is single-sourced from
  `BADGE_INFO` with every rate derived from fees.ts labels (verify-usd-surfaces
  forbids typed rates). `scripts/verify-badges.ts` (117 checks) joins
  `verify:all`; `verify-fee-invariants §4c` pins Cashback's shape (the creator
  leg to the trader, Sigma's and the LP's untouched, no rate of its own — rule
  6) and still pins the Cash back card SELECTABLE and default; `verify-indexer
  §5e` asserts Cashback is the default destination, not a refusal.
- **Create form.** One `destination` state (`cashback` default | `gold` |
  `bigRed`) with the three booleans derived, so the payload cannot carry two.
  Golden Hour card removed; the Gold card's config is `GoldHourPicker`
  (24 options "local · UTC", local half rendered after mount, default the next
  whole UTC hour). Big Red's split is 20–80 (bps 2000–8000) from
  `programs.ts` `BIG_RED_BUYBACK_BPS_MIN/MAX`, refused at submit on both
  chains. Marketing ⟂ Gold enforced at the control ("Not with Gold" / "Not with
  Marketing"), at submit, and in the pipeline before a mint is claimed. The
  cards tree is ONE memoised element mounted twice: the xl rail and "Step 4 ·
  Contracts" below xl; ids are `useId` per mount (MarketingAllocationConfig's
  literal id is the remaining duplicate — open nit). `launchPipeline` sends
  `configure_big_red` as the second creator-signed transaction after the
  launch confirms; its failure is reported in `result.bigRed`, never thrown.
  TARGET_MCAP → `target_sol` is a GEOMETRY conversion, not a division: the
  program compares `target_sol` against the POOL's SOL reserves, so the client
  solves the constant-product relation for the reserves at which the pool's
  market cap equals the USD target (`bigRedTargetLamportsForMcap` in
  `src/lib/launchpad/bigRed.ts`, mirrored constants named), at the launch-time
  SOL/USD rate; no rate → `BIG_RED_NO_RATE`, MANUAL only. Robinhood sends
  `quoteAssetKey: "robinhood:native"` (the EVM curve has no quote parameter).
- **Big Red wiring.** Four hand-rolled builders pinned by `verify-client-ordinals`
  (configure 5 accounts / 19 bytes, top_up 9 / 16, execute 29 / 8 with the
  quote leg as Anchor optionals, reclaim 18 / 8). `execute_big_red` on a hooked
  mint appends BOTH the pool's and the vault's hook rows (the rule the marketing
  suite proved); every ATA in the fire derives under the launch mint's token
  program. One reader `readBigRedChainView` and one pure gate `planBigRedFire`
  (the program's exact AUTO/MANUAL/reclaim order) serve the route
  `GET /api/launchpad/[mint]/bigred`, the hook, the cron and the keeper.
  `BigRedPanel` renders chain figures only; Fire now / Top up / Reclaim / Save
  split / Enable–Disable sign real transactions, disabled titles are the
  program's own gate, pair-asset markets are labelled in the pair's unit, and
  after the AUTO latch fires every configure passes `target_sol = 0` (the
  program refuses a non-zero target once `auto_fired`). `configure_big_red`
  passes the launch mint as a remaining account so the program can refuse a
  Gold market (`GoldMarket`). Cron `/api/launchpad/cron/bigred` hourly at :20,
  `BIGRED_KEEPER_SECRET_KEY` (reports eligible-but-unfired when unset);
  `scripts/bigred-keeper.ts` is the sidecar twin. F022 closed. `describeTxError`
  maps the launchpad's Big Red codes.
- **Gold on Solana.** `programs/sigma-gold` (id `9evqbGZ8hFJom8gjZR4yacEg6pSXZDkUBhzuEpZqpeaz`),
  SOL markets only in this release (`quote_mint` is a fixed-width zero key;
  buy_v2/sell_v2/init_quote_config on a Gold mint refuse
  `GoldQuoteMarketUnsupported`). `gold_config` and `gold_vault` ride in the
  REMAINING accounts of buy/sell/swap (where the hook's validation list puts
  them) — the launchpad and DEX have allow-missing-optionals OFF, so an appended
  Option slot would brick every deployed caller; "is Gold" comes from the
  mint's immutable hook extension, so omission is `GoldAccountsMissing`, never
  a silent payment. Inside the hour the buyer is simply not debited the leg and
  the seller is paid it with the proceeds; `TradeEvent.sol_amount` and
  `SwapEvent.amount_in` report what was actually taken. The DEX waives the
  creator's OWN leg only (a folded self-referral's 10 bps is not waived; the
  cap `min(leg, fees.creator)`). Enroll before any eligible supply: the waiting
  income folds to the first enrollee (UI shows it as "waiting"). Known
  limitation: Token-2022 runs no hook on burn, so a burned balance stays
  tracked — the other holders' loss, tolerated because nobody is paid to cause
  it (a permissionless clamp-to-ATA reconcile is a product call). Errors
  appended: launchpad 6046–6051, DEX 6024–6025. `tests/gold.ts` 30 passing / 2
  clock-pending; DEX unit tests 29 (8 new); `verify-gold` 215 checks;
  fingerprints re-recorded after §B proved the appends. Client:
  `src/lib/gold/*`, `useSigma.createGoldLaunch`, `GoldRewardsBlock` on the token
  page, `GoldPanel` with a real Save window (`set_gold_hour` + `PATCH
  /api/launchpad/[mint]/gold-hour`, chain-verified); the trade paths admit the
  gold hook and append its accounts. `.so` sizes: launchpad 1,034,016 of
  1,100,784; DEX 552,392 of 759,344; gold 303,496. Deploy order for the
  founder: sigma-gold, then DEX, then launchpad.
- **Gold on EVM.** `SigmaGoldToken` (OZ-5 ERC20, `_update` checkpoints,
  automatic eligibility for every non-venue holder — no enroll, because the EVM
  writes the holder slot on the transfer that gives the balance), venues =
  curve (factory `msg.sender`) + pool introduced once at migrate; income is
  pull-only (`claimable[token]` at both venues, `pull()`/`claim()`/`receive()`);
  `undistributed` carries dust and no-eligible income. `goldFactory` is a
  one-shot authority setter (`setGoldFactory`), not a constructor arg
  (positional encoding by three suites, two harnesses and the deploy script);
  `isGold` is a mapping, not a Market field. The hour waives the WHOLE creator
  leg (60 + the 10 it funds = 70 bps) on curve and pool, so a Robinhood trader
  pays exactly 0.60% in the hour; quote views and the Trade/Swap events report
  figures net of the waiver. Forge: `SigmaGold.t.sol` 36 specs, `SigmaBigRed.t.sol`
  23 specs (Big Red had none); `scripts/evm/forge-test.mjs` refuses a Gold
  contract with no bound suite. Gas: `createGoldLaunch` ≈ 1.49M vs
  `createLaunch` ≈ 0.76M. Curve runtime 16,053 B (8,523 B margin).
- **Review fixes worth knowing.** EarningsPanel copy now states the live
  creator-leg model per chain (it said curve fees go wholly to the treasury);
  fees.ts and the curve header stopped describing the referral as Sigma's;
  `source.ts` carries `quoteAssetKey` so the STOCK chip can fire on the live
  board; the DEX row shim carries the joined flags; the resolver's header
  records why Marketing passes through unconditionally.

## 10b. As built — the referral pass (2026-10-03)

§1.6 and D8/D9, built on `claude/referral-pass` on top of §10a. The pass moves
10 bps of the 130 bps trade fee from one pocket to another and gives it a real
destination; the claim it has to earn is that **Sigma's leg did not move with
it**. It grew a second half the brief did not contain: the two AMM surfaces
still folded an UNDELEGATED slice to Sigma, and that is now reversed on both
chains (see "The unreferred fold, reversed on both chains"). Then it grew a
THIRD half, also outside the brief: the CLIENT fee table was still rendering
that retired fold on both AMM tiers after the chains had stopped paying it, and
that is now corrected too (see "The client fee table, corrected"). Then it grew
a FOURTH half: a sweep of every PROSE and GATE surface that still taught the
retired fold, which found 27 of them and built a gate meant to end the class
(see "The sweep, stated as an inventory" and "The gate pattern"). Then a FIFTH
half, which is where the pass ends up: the founder closed the D8 residual the
document had been carrying as an open founder call — **the AMM now honours ONLY
the team wallet recorded at creation, on both chains** — and the class-ending
gate, measured porous by its own round, was rewritten to assert the fee model
from the contracts' own constants instead of from phrasing (see "The D8
residual, CLOSED on both chains" and "§8d, rewritten…"). Everything
here is a measured result, not a restatement of intent.

**Where the pass stands, stated before the detail. EVERY MECHANICAL TARGET IS
GREEN AND THE PASS IS STILL RED, BECAUSE THE CLASS IS NOT CLOSED. DO NOT
DESCRIBE THIS PASS AS GREEN.** Those two sentences are not in tension, and the
distinction between them is the whole result of this round, so it is stated
first.
*The behaviour is done and independently proven; the pass is held up by five
one-line comments and a stale record.* **Both chains close the D8 residual, and
the rule was re-derived from source, from a run and by an independent mutation
on each chain** — not accepted from the authors' own teeth claims. Measured, 1
SOL in on Solana localnet: recorded team wallet **1,000,000** / creator
**4,000,000** / Sigma **6,000,000** / LP **2,000,000** lamports, with a
trader-supplied nominee taking **0**; measured on the EVM, 1 ETH in: TEAM
**1e15** / CREATOR **6e15** / TREASURY **4e15** / LP **2e15** wei, with the
ATTACKER address passed into the swap taking **0 wei**. `tsc --noEmit` clean on
both projects, `test:evm` **133 / 0** (+8 new D8 specs over the 125 baseline),
the full firing suite **188 passing / 0 failing / 14 pending** on one clean run,
`anchor build` exit 0 with zero stack-frame diagnostics, `verify:rust-units`
**103 / 0**, `launch-referral` 31 / 0, `marketing-graduation` 49 / 0, `prisma
validate` clean, **36 of 41 gates green** each run individually, and
`verify-deployed-idl-parity` **§A and §B fully green on both programs — with
NOTHING appended to the DEX instruction set at all**, which is stronger than the
founder authorised.
*And still RED, on two counts, neither of them a figure the chain pays.* **(1)
`verify:usd-surfaces` exits 1 on three genuine stale comments the rewritten §8d
newly catches** — `scripts/evm/harness-fee-split.mjs:634` and `:638` and
`scripts/verify-bigred.mjs:518`, all three claiming the referral slice is carved
out of / folds into HOUSE, which the constants contradict (`HOUSE_FEE_BPS` is 40
and never moved; `CREATOR` went 70 → 60; `_routeFee` folds both unpayable arms
into `creatorCut`). The gate is RIGHT to fire: these are copies three, four and
five of the inversion item 24 fixed in `.sol`, and `.mjs` was in no agent's file
scope. Applying all three temporarily took the whole gate to **exit 0**, so they
are the only thing between here and clean (item 26). **(2)
`verify-deployed-idl-parity` §C fails on the two `sigma_dex` rows** — an
ORDERING failure, not a measurement one: the fingerprint was recorded at
08:53:59Z against pre-D8 bytecode (552,624 B / `6c47148c…`) and the tree now
builds **557,288 B / `24210b0e…`**. The reproducibility premise that justified
recording was genuinely proven (four forced-recompile builds, plus an
independent rebuild that landed on the same hash), so the row is worth pinning —
just AFTER the change it pins. **Nothing commits until (1) is fixed and (2) is
re-recorded; DO NOT DESCRIBE THIS PASS AS GREEN.** Four further gate failures
(`verify:withdrawals`, `verify:network`, `verify:env`, `verify:money-ready`) are
environmental — unset `NEXT_PUBLIC_*` vars, a live BSC RPC call, a missing CLI
argument — and none of the four is in `verify:all`. The previous round's two
blockers, items **20 and 21** (the class-ending gate's porous verbs and its
proximity laundering), are both **CLOSED and re-proven by mutation**; items 22
and 23 are still open and are not blockers. Item 16 (the operator banner whose
own comment claims §8d pins its arithmetic) was **NOT re-measured against the
rewritten gate** and is therefore still open as written — but §8d's new
enumeration engine does reconcile 3+-leg splits arithmetically against the
declared venues, and `scripts/` is in its corpus, so that comment may now be
true by accident. Re-introducing the 140-summing line as the self-test input
item 16 already prescribes is the cheapest way to find out, and it is one of the
two or three things worth doing before this section is read again. What does NOT block it: no figure the chain pays is in question on
either count.

**The fee model — stated once, firm, and never "on top".** The 1.3% is the
TOTAL the trader pays; every leg comes out of it. The 10 bps is carved from the
CREATOR's leg ONLY, on both chains, and Sigma's portion is never touched by the
delegation in any state.

| | creator leg | LP | Sigma | total | delegating creator nets | with NO team wallet |
|---|---|---|---|---|---|---|
| Solana | 50 | 20 | 60 | 130 | 40 + team wallet 10 | creator keeps **50** |
| Robinhood EVM | 70 | 20 | 40 | 130 | 60 + team wallet 10 | creator keeps **70** |

The last column is load-bearing and it is the half the code got wrong until
this pass. The delegation is OPTIONAL; with none set the creator keeps their
WHOLE leg and Sigma still takes exactly its own 60 (Solana) / 40 (EVM). There
is no state in which an undelegated slice accrues to Sigma, and none in which
Sigma's leg depends on whether a team wallet exists.

**Four constants files spell the same model three ways and all are correct.**
`programs/sigma-launchpad/src/constants.rs` declares
`TRADE 130 = CREATOR 50 + LP 20 + TREASURY 60`, with `REFERRAL 10` documented
as a slice OF `CREATOR_FEE_BPS` and deliberately absent from the sum assertion
(adding it would double-count), plus a compile-time
`REFERRAL_FEE_BPS < CREATOR_FEE_BPS` so `creator - referral` cannot underflow —
the creator leg WHOLE, slice inside it. `SigmaBondingCurve.sol` declares
`TRADE 130 = CREATOR 60 + REFERRAL 10 + LP 20 + TREASURY 40`, and
`SigmaPool.sol` the same four with `HOUSE_FEE_BPS = 40` where the curve says
`TREASURY` — the creator leg NET of the slice, `CREATOR + REFERRAL = 70`.
`programs/sigma-dex/src/constants.rs` is the third spelling and the one most
easily misread: `STD_CREATOR 40 + STD_REFERRAL 10 + STD_HOUSE 60 + STD_LP 20
== 130`, net-of-slice like the EVM but on the Solana leg — so
`STD_CREATOR_FEE_BPS` is **40** while the launchpad's `CREATOR_FEE_BPS` is
**50** and the EVM's is **60**. Three different numbers for "the creator" in
four files, none of them wrong. A reader comparing them side by side should
stop here rather than "fix" any of them; what all four agree on is
`creator leg + LP + Sigma == 130` and `referral ⊂ creator leg`. **A FIFTH file
mirrors the same model and is not in this list: the client fee table,
`src/lib/launchpad/fees.ts`, which states the creator leg GROSS on every tier
that has one — see the client-fee-table bullet below for why it matches the
launchpad's convention rather than either AMM's.**

- **The constants moved; nobody's take did.** On Solana the referral used to be
  a fourth LEG — 10 bps the program routed to the treasury alongside
  `TREASURY_FEE_BPS = 50`, because nothing else could receive it yet. That was
  Sigma collecting 60 under two names, with the prose and the money disagreeing
  about which. This pass makes the name honest rather than changing a recipient:
  `TREASURY_FEE_BPS 50 → 60`, `REFERRAL_FEE_BPS` restated as a SLICE of the
  creator's 50, and the four-term sum assertion rewritten to the three-term
  `CREATOR + LP + TREASURY == TRADE_FEE_BPS` — the old four-term assert only
  balanced *because* some recipient was short by the referral, which is exactly
  the state the file was in. A second compile-time assert
  (`REFERRAL_FEE_BPS < CREATOR_FEE_BPS`) is what makes "a slice of the creator"
  checkable rather than a comment. `HOUSE_FEE_BPS` stayed gone (§10a). On the
  EVM **curve** no constant moved: `CREATOR 60 + REFERRAL 10` was already the
  70 bps leg with Sigma at 40, and the constants deliberately hold still because
  all four are pinned by absolute value in `SigmaGold.t.sol` and read as a
  four-term sum by the constructor, `verify-curve-parity` and
  `harness-fee-split` — what §1.6 changed there is WHO the 10 is paid to, not
  the arithmetic of the legs. **Correction, do not read this as a blanket "the
  EVM did not move":** it is a statement about the CURVE's four constants. No
  constant moved on `SigmaPool.sol` or in `programs/sigma-dex` either, but the
  REALISED split on both of those did — that is the fold-reversal item two
  bullets down, and it is a behaviour change, not an arithmetic one.
  **Sigma's leg is identical with and without a team wallet on both chains**, and
  that is asserted rather than asserted-about: `verify:fees §3d` proves it from
  both constant sets and from the source of both venues, and
  `test_sigma_leg_identical_with_and_without` proves it on the EVM curve in wei.
- **The EVM correction worth recording.** Before this pass the curve's
  `_routeFee` folded an *unreferred* trade's slice into the TREASURY remainder —
  Sigma 50 and the creator 60 on that trade — while the header three lines above
  it documented 0.7 / 0.2 / 0.4. The code and the document disagreed, and the
  code was the version in which Sigma's portion moved because a referral did or
  did not fire, which is the one thing §0.1 says no contract does. It now folds
  to the CREATOR: `if (partner == address(0)) { creatorCut += referralCut;
  referralCut = 0; }`, so the unreferred creator takes the whole 70 and Sigma
  takes its own 40 either way. **The EVM curve is undeployed (§1.6, "Robinhood
  (undeployed, free to change)"), so no live money moved** — this is a
  correction to a contract nobody has traded, not a restitution. Worth recording
  because the `REFERRAL_FEE_BPS` docblock has now been wrong in BOTH directions
  (first "treasury went 40 → 30 to fund it", then "the creator went 70 → 60 to
  fund it" — the second true of the arithmetic but still describing a per-trade
  referrer who could fold the slice back to Sigma), and the contract now carries
  both corrections in its own comment so the next reader inherits the history
  instead of rediscovering it.
- **The unreferred fold, reversed on both chains — the SECOND and THIRD
  deliberate behaviour changes of this pass, and the SECOND to a DEPLOYED
  program.** §0.1 records `TREASURY_FEE_BPS 50 → 60` as "the one behaviour
  change to a deployed program in this pass". Count them precisely, because the
  two halves of this reversal do not carry the same risk. **First:** the
  launchpad constant §0.1 names, which made a name honest without moving a
  recipient. **Second:** `programs/sigma-dex`'s `compute_fees`, and this is the
  one that matters — `sigma_dex` IS DEPLOYED AND LIVE ON DEVNET, and unlike the
  launchpad constant this change moves money between two real pockets on it.
  **Third:** `contracts/evm/SigmaPool.sol`'s `_routeFee`, which is the same
  correction on the other chain but on an UNDEPLOYED contract (§1.6, "Robinhood
  (undeployed, free to change)") — a correction to a pool nobody has traded, not
  a restitution. So: three deliberate behaviour changes in the pass, two of them
  to programs, one of them to a program with live state. Recorded here rather
  than by editing §0.1, which is the brief.
  *What they did before.* Both AMM surfaces treated an undelegated slice as
  Sigma's. `SigmaPool._routeFee` had an `else if (referrer == address(0)) {
  referralCut = 0; }` arm and house took the freed 10 through the remainder, so
  **Sigma realised 50 of the 130 where its own constant says 40**, and the
  creator took 60 where their leg is 70. `sigma-dex`'s `compute_fees` had
  `if referrer == Referrer::None { house += referral; referral = 0; }`, so
  **Sigma realised 70 where its constant is 60**, and the creator took 40 where
  their leg is 50. Because the team wallet is optional and essentially nobody
  sets one, `address(0)` / `Referrer::None` was not an edge case — it was THE
  path every live trade took.
  *What they do now.* `SigmaPool._routeFee`'s two unpayable arms merged into one
  fold to the creator: `if (referrer == msg.sender || referrer == address(0)) {
  creatorCut += referralCut; referralCut = 0; }`, with house still the remainder
  (`fee - creatorCut - lpCut - referralCut`), which after the fold is exactly
  `HOUSE_FEE_BPS` of the fee plus floor dust, so integer division still cannot
  strand wei. `compute_fees` became
  `if referrer != Referrer::Payable { creator += referral; referral = 0; }` and
  the `Referrer::None -> house` block was deleted outright. On both chains
  `None` and a self-referral now land identically — in the creator's leg.
  *Measured, not asserted about.* EVM, on 1 ETH in (fee 1.3e16, which divides
  exactly — asserted as a fixture guard): unreferred **creator
  7000000000000000 / Sigma 4000000000000000 / LP 2000000000000000**; delegated
  **creator 6000000000000000 / team wallet 1000000000000000 / Sigma
  4000000000000000**. Solana, on a 1,000,000-lamport leg: unreferred **creator
  5,000 / LP 2,000 / Sigma 6,000 / team wallet 0**, total 13,000; delegated
  **creator 4,000 / team wallet 1,000 / Sigma 6,000 / LP 2,000**. Sigma's leg is
  bit-identical across the two columns on both chains, and the creator's leg is
  conserved: `40 + 10 == 50`, `60 + 10 == 70`.
  *The IDL did not move on the wire.* No instruction, account, type, event or
  error changed shape; §B is fully green on the DEX — **9/9 instructions
  byte-identical with NOTHING appended**, accounts 3/3, types 7/7, events 4/4,
  errors 24/24 (+2 at 6024–6025, from §1.6, not from this). The gate emits one
  informational line it is built to emit: "instructions: docs/msg-only change on
  `swap` — not wire, reported for the record", from the corrected docblock. The
  IDL FILE hash did move for that reason alone, which is §C's second failing row
  (lockfile item below).
  *Tier 2 / creatorless pools still sweep to house, and that is not an
  exception to the model — there is no creator to fold to.* `fee_split(_, false)`
  is untouched; a permissionless pool has `creator = Pubkey::default()`, so
  `has_creator` is false and the whole 0.70% sweeps to House for every referrer
  state. Step ORDER is load-bearing and unchanged: fold to the creator first,
  let the `!has_creator` sweep run last. Pinned by
  `tier2_creatorless_pool_still_sweeps_the_slice_to_house` and by the existing
  amount/tier/referrer rounding sweep. **There is no EVM equivalent to
  preserve**, verified from source: the constructor rejects a zero `creator_`,
  `seed()` reverts `ZeroAmount` on a zero `creatorLegRecipient_`, both swaps
  gate on `if (!seeded) revert NotSeeded()`, and the factory/curve pass
  `m.creator`, so `creatorLegRecipient` is non-zero wherever `_routeFee` runs.
  *The Gold take-back had to move with the fold, and the coupling is the real
  trap.* `_takeBackGoldLeg` debits the slice from whoever the splitter credited;
  its `address(0)` arm debited `treasury`. It now reads
  `(referrer == address(0) || referrer == msg.sender) ? creatorLegRecipient :
  referrer` — the same party the fold credits (on a Gold pool `seed()` makes
  `creatorLegRecipient` the token). **TWO different mutations have been run at
  this coupling and they produce DIFFERENT failures. Both results are real; they
  are not the same experiment, and conflating them is how the ⚠️ comment's one
  wrong word has survived two rounds.**
  *Mutation A — keep the new `_routeFee`, revert ONLY this arm to `treasury`.*
  This is the counterfactual the ⚠️ comment actually describes, and it does NOT
  revert. `_routeFee` credits `claimable[treasury]` its own 40 bps earlier in the
  same call, the take-back then debits 10, and 40 > 10 at every amount, so the
  subtraction cannot underflow — verified by reading the two bodies, which is
  stronger than either mutation. The failure mode is a silent MIS-SPLIT: the
  holders keep the 10 bps the hour exists to waive and Sigma funds the waiver out
  of its own leg. Reproduced — `test_Pool_InsideHour_WaivesTheLeg_BothDirections`
  fires with "nothing for the holders in the hour: 1000000000000000 != 0".
  *Mutation B — keep this arm, revert `_routeFee` to the retired two-arm shape.*
  This DOES revert, with `panic: arithmetic underflow or overflow (0x11)` in
  `test_Pool_FollowsSetGoldHour` and
  `test_Pool_InsideHour_WaivesTheLeg_BothDirections`, and it is one of the seven
  forge failures the final round's mutation produced. The mechanism is the mirror
  of the comment's: with the two-arm splitter, an unreferred Gold-hour swap
  credits `creatorLegRecipient` only the net 60 bps, while this take-back still
  debits the slice (10) and then `waived - referralCut` (60) from that same
  party — 70 debited against 60 credited.
  *What that settles.* The coupling is real, bidirectional and pinned from both
  sides, which is the point worth recording. But the ⚠️ block above
  `_takeBackGoldLeg` claims specifically that a stale `treasury` arm HERE would
  underflow "reverting every unreferred swap in a Gold hour", and Mutation A is
  that exact counterfactual: it mis-splits, it does not crash. Mutation B's
  panics are evidence for a DIFFERENT sentence — that the splitter and the
  take-back must move together — not for the one the comment makes. The final
  verification report read B as closing this in the comment's favour; that is an
  over-reading of its own mutation, and the open item below stays OPEN on the one
  word, with both experiments recorded so the next reader does not re-run either.
  *The Gold consequence on Solana, stated plainly.* A Gold pool redirects the
  creator's leg to the holders' vault, so with no team wallet that leg is now 50
  bps rather than 40: outside the hour the vault receives 50, and inside it
  `gold_hour_waiver` still waives only the creator's OWN `split.creator` (40),
  so the undelegated 10 now reaches the HOLDERS instead of Sigma. Both follow
  from the model — Sigma takes exactly 60 in every referrer state, and the
  trader's in-hour discount stays a uniform 40 bps across all three states,
  which is the anti-gaming property the waiver cap exists for.
  `gold_hour_waiver` was deliberately NOT touched: waiving the whole of
  `fees.creator` would make the trader's in-hour cost depend on referrer state
  (80 vs 90 bps) and make the unreferred and self-referral paths cheaper than a
  genuinely delegated one. **Whether the hour should waive the creator's WHOLE
  leg is a founder call, newly visible because of this change, and it is open.**
  *Who bears a forged referrer changed hands.* A trader can still pass a second
  wallet they control on `swap`; the chain cannot tell it from a creator's real
  team wallet. Before the reversal that slice would otherwise have been Sigma's
  fold windfall, so SIGMA bore the forgery; now it would otherwise have stayed
  with the creator, so the CREATOR bears it (they net 60 on EVM / 40 on Solana
  on that one trade). Sigma is unaffected either way. That is the right owner —
  it is the creator's leg being delegated — and it is bounded to one trade's own
  fee, but it is a real consequence and it interacts with the D8 residual below.
  *Regression specs, one per chain, as required.* EVM:
  `test/evm/PoolUnreferredSplit.t.sol` (5 tests, new) seeds a live pool as the
  launchpad and measures BALANCES, with
  `test_Unreferred_RealisedSplitIsTheDefaultModel` asserting creator 70 / LP 20 /
  Sigma 40 of a 130 bps fee with every figure `one bps of the fee × a constant
  the pool declares` and no literals; `FeeSplit.t.sol:220`'s
  `HOUSE_FEE_BPS() == 40` gained a realised-split assertion beside it on a live
  seeded pool, because that constant pin passed for the entire life of the
  defect. Solana: 5 specs in `tests/big-red.ts` (NOT `tests/launch-referral.ts`,
  which is the curve's half of the same 10 bps and has no DEX plumbing at all —
  no `init_pool`, no `migrate`, no pool PDA, no `swap`), which already graduates
  a mint into a real AMM pool with a real recorded creator and a real DEX
  treasury; plus Rust units, where `fold_referral_into_house` ASSERTED THE
  DEFECT (`house == 7_000`, `creator == 4_000`) and was rewritten. One
  pre-existing `big-red.ts` assertion was corrected in the same place: it was
  CEILING-only (`houseGain < house + referral + creator`) and called 70 bps "the
  honest figure", so the diversion sailed through the test written to catch a
  diversion; both legs are pinned by equality now.
- **The client fee table, corrected — and the GREEN GATE that was pinning the
  defect. This is the pass's FOURTH deliberate behaviour change and the only one
  that is neither a program nor a contract; read it first, because the lesson is
  not about fees.** This was open item 14:
  `src/lib/launchpad/fees.ts` still rendered the retired fold on both AMM tiers,
  so on every unreferred AMM trade — the default path for every creator who has
  named nobody — the popover shorted the creator 10 bps and inflated Sigma
  10 bps, and Sigma's rendered leg moved with whether a caller typed an address.
  It survived FIVE rounds of verification, and the reason is recorded here
  deliberately: **`verify:fees` did not merely tolerate it, it REQUIRED it.** The
  §3b witness asserted, as an anti-vacuity device, "dex_standard DOES fold its
  per-trade referral into the house (60 -> 70)", justified by a comment reading
  "the AMM keeps its own PER-TRADE referral (spec D8, untouched by this pass)" —
  a premise this pass falsified when it changed `compute_fees`, which is exactly
  where `dex_standard`'s split lives. A second place, §1b, held
  `LAUNCH_REFERRAL_TIERS = ["bonding", "bonding_evm"]` and asserted the flag is
  FALSE on every other tier, with a comment saying "Nothing else may" — so the
  gate would have failed anyone who fixed `fees.ts`, in two places rather than
  one. **A green gate can be the thing holding a defect in place; "all gates
  green" is a statement about the gates.**
  *The fix was DATA, not code.* `fees.ts:842`'s expression
  (`house = insideCreator ? s.house : hasReferrer ? s.house : s.house +
  s.referral`) is UNCHANGED. `dex_evm` and `dex_standard` gained
  `referralInsideCreator: true` and each `split.creator` was restated as the
  GROSS leg (`dex_evm` 60 → 70, `dex_standard` 40 → 50). Special-casing :842 on
  tier ids would have put the venue list into code in a fifth place, which is
  the thing the `referralInsideCreator` docblock exists to prevent.
  **The flag ALONE would NOT have worked, and that is a real gap in the fix item
  14 itself prescribed:** the old rows stated the creator leg NET of the slice
  (matching each AMM's own constant encoding), so flag-only renders `dex_evm`
  unreferred as creator 60 / house 40 — **sum 120, the creator 10 short** — a
  silently short breakdown that still looks plausible. The gross restatement is
  what the flag's contract requires, and the two together make every tier that
  has a creator ONE shape.
  *So the client mirror is now the FIFTH file in that chain, and it deliberately
  does not copy either AMM's encoding.* The four constants files spell the
  creator leg three ways (see that paragraph above): the launchpad GROSS, both
  AMMs NET. `fees.ts` now states it GROSS on every tier that has a creator — the
  launchpad's convention, on all four such tiers — so that ONE row can describe
  both referrer states. A reader comparing `fees.ts`'s `dex_standard` creator 50
  against `STD_CREATOR_FEE_BPS` 40, or its `dex_evm` creator 70 against
  `SigmaPool.CREATOR_FEE_BPS` 60, is looking at the same money written two ways
  and should NOT "fix" either; the gate pins the relationship rather than the
  equality — `STD_CREATOR + STD_REFERRAL == tier.creator`, plus the independent
  `total − house − lp == tier.creator`, both tighter than the single equality
  they replaced. What all five files agree on is unchanged:
  `creator leg + LP + Sigma == total` and `referral ⊂ creator leg`.
  *Rendered, before and after, every tier probed in both referrer states* (bps
  as creator / slice / Sigma / LP, from a direct probe of
  `computeTradeFeesForTier`):

  | tier | flag | total | BEFORE unreferred | AFTER unreferred | referred (unchanged) | Sigma identical both ways? |
  |---|---|---|---|---|---|---|
  | `bonding` | true | 130 | 50/0/60/20 | 50/0/60/20 | 40/10/60/20 | yes, before and after |
  | `bonding_evm` | true | 130 | 70/0/40/20 | 70/0/40/20 | 60/10/40/20 | yes, before and after |
  | `dex_evm` | **now true** | 130 | **60/0/50/20** | **70/0/40/20** | 60/10/40/20 | **no → YES** |
  | `dex_standard` | **now true** | 130 | **40/0/70/20** | **50/0/60/20** | 40/10/60/20 | **no → YES** |
  | `dex_large` | no, on purpose | 30 | 5/0/5/20 | 5/0/5/20 | 5/0/5/20 | yes, before and after |
  | `nonplatform_solana` | no | 70 | 0/0/70/0 | 0/0/70/0 | 0/20/50/0 | n/a — no creator leg |
  | `nonplatform_evm` | no | 50 | 0/0/50/0 | 0/0/50/0 | 0/10/40/0 | n/a — no creator leg |
  | `cross_chain` | no | 50 | 0/0/50/0 | 0/0/50/0 | 0/0/50/0 | yes (house-only) |

  **EXACTLY TWO ROWS MOVED** and both landed on the figures the chain pays. Every
  other tier is unchanged, both bonding tiers included — checked specifically,
  since they share the code path. Independently re-derived in the final
  verification from the program and contract source rather than from the fixer's
  report, and all five tiers with a REACHABLE on-chain venue (`bonding`,
  `bonding_evm`, `dex_evm`, `dex_standard`, `dex_large`) match the chain in BOTH
  referrer states, each leg summing to the tier total, with Sigma's leg identical
  with and without a team wallet on all five. The three that do not match a
  chain state — `nonplatform_solana` (Tier 2, creatorless AND unreachable,
  unproven-item 5), `nonplatform_evm` (no creatorless EVM pool exists: the
  constructor rejects a zero `creator_`, `seed()` reverts `ZeroAmount` on a zero
  `creatorLegRecipient_`, both swaps gate on `NotSeeded`) and `cross_chain`
  (banded, house-only, no Sigma program prices it) — have no on-chain
  counterpart to compare, which is a different statement from "they disagree".
  *`dex_large` must NOT get the flag, and that is now written into the tier.*
  Its `referral` is a real 0, so the flag would change no rendered figure while
  tripping `verify:fees` §1, which requires `0 < referral < creator` on every
  flagged tier. §1b's hardcoded tier list was replaced with the derived
  predicate `referral > 0 && creator > 0` plus a non-vacuity check that it
  actually discriminates 4 tiers from 4, so a new tier cannot land on the wrong
  side of the rule by omission.
  *The witness, inverted and given teeth in BOTH directions.* The old one-line
  witness is now four checks that assert the opposite without being a tautology:
  the slice is non-zero so something could have moved; `hasReferrer` is WIRED
  (flipping it moves the creator's leg by exactly the slice, which a function
  ignoring the flag fails); Sigma's leg does NOT move and equals the program's
  own `STD_HOUSE_FEE_BPS`; and unreferred renders the creator's whole leg. A
  separate witness keeps the fold branch LIVE on `nonplatform_solana`, without
  which `insideCreator` is dead code and every "identical referred vs
  unreferred" check above it is vacuous by construction. **Teeth proven from
  both sides, by two different people mutating two different things.** (i)
  Restoring the old DATA state put `verify:fees` red with 14 broken invariants,
  including both load-bearing witness lines. (ii) The final verification mutated
  the PROGRAM instead — `STD_CREATOR_FEE_BPS 40 → 30` and
  `STD_HOUSE_FEE_BPS 60 → 70` in `programs/sigma-dex/src/constants.rs`, sum
  preserved at 130 so the compile-time assert could not mask it — and
  `verify:fees` went red with 6 broken invariants, including BOTH claimed
  independent anchors ("dex program STD_CREATOR 30 + STD_REFERRAL 10 == fees.ts
  dex_standard creator 50" and "dex program total 130 − house 70 − lp 20 == the
  creator's 50 bps") plus the inverted witness itself. Restored bit-identical
  (`sha256 469cb3a6…`) with `verify:fees` back to exit 0. So the gate is
  anchored to the chain in both directions, which is the property the old
  single-equality witness did not have.
  *One obvious witness would have been a TAUTOLOGY, and this is worth keeping.*
  "Unreferred renders the creator's whole leg" (`wUn.creator ===
  w.split.creator`) PASSED under the OLD data during the teeth test, because it
  compares the rendered value against the tier's own declared value. Only the
  checks anchored to `STD_HOUSE_FEE_BPS` caught the regression. A witness for
  this invariant has to reach outside `fees.ts`.
  *The DEX-row label needed no code change, and the copy consequence item 14
  flagged for the founder is now LIVE.*
  `label: fee.tier.referralInsideCreator ? "Team wallet" : "Referral"` was
  already reading the flag, so DEX rows flipped to "Team wallet" from the data
  change alone, matching the create form's "Team wallet" field exactly. The
  `"Referral"` branch stays live and correct for `nonplatform_*`, where
  `creator: 0` means there is genuinely no creator leg to return a slice to. The
  consequence the founder still owns: a graduated pool whose creator has named
  nobody now shows a **"Team wallet" row for a wallet that does not exist**
  where it used to say "Referral", because `TerminalTokenRow` and the DEX
  screener pass `hasReferrer: true` — see open item 19, and see the naming bullet
  below, whose reasoning this reverses.
  *Prose that had diverged in BOTH directions at once.* `TokenTradingView.tsx:
  1742` and `TerminalTokenRow.tsx:2105` accurately described the stale code and
  stopped being true the moment the data moved; both were corrected in the same
  change, the second into a block that records why the old justification is dead.
  `TerminalTokenRow.tsx:457-462` had the opposite problem — it already said the
  DEX slice "folds back into the CREATOR's leg … It used to fold to house",
  false against the code directly below it and true now. The three live sites
  that were item 18 are now fixed, inside the sweep below.
- **The sweep, stated as an inventory — 27 stale surfaces across 20 files, and
  the reason there was always "one more".** The three defects the previous round
  left open were treated as a class rather than a list, and the surface was swept
  before anything was fixed. The result is the figure to carry: **27 stale
  surfaces were found and fixed in this round, 14 of them never previously
  flagged by any round**, plus **2 confirmed stale and deliberately NOT fixed**
  because they are in `.rs` / `.sol` files outside the sweep's edit scope (item
  24), plus **2 more that the sweep itself missed** and that only the independent
  verification found (items 22 and 23). Every one of the 27 is PROSE, a GATE
  assertion or an operator banner; **no program, no contract and no fee
  constant was touched by the sweep**, and `src/lib/launchpad/fees.ts` was used
  three times as a mutation substrate and restored byte-identical each time
  (`md5 ff0332828c9b8d3f1bb4e610132aee93`, re-confirmed independently).
  *The counts in the sweep's own write-up disagree with each other and the
  enumerated list is the one to trust.* Its header says 17, its narrative says
  "14 beyond the 3 named" and then "11 more", and its numbered inventory runs to
  27 entries. 27 is the figure with a file and a line behind each entry, so 27 is
  what this section records; the discrepancy is noted rather than smoothed,
  because a count nobody can re-derive is how the previous rounds' "cleared"
  lists went wrong.
  *The four worst, by what they would have cost a reader.* (1)
  `src/lib/solana/programs.ts:187-191` carried the retired model COMPLETE and in
  the PRESENT TENSE — "0.50 creator / 0.10 referral / 0.20 LP / 0.50 treasury,
  the referral leg held in the treasury until the programme ships, so the
  treasury currently receives 0.60%" — on the docblock of the exported
  `PLATFORM_TREASURY` constant. That is Sigma booking 60 under two names, stated
  as fact, in the module that names the recipient. (2)
  `src/lib/referralProgram.ts:256-259` cited `computeTradeFeesForTier` as
  AUTHORITY for the opposite of what that function does, and the same docblock
  claimed the rule-sheet checker "asserts 15" and "is wired to no npm script"
  when it asserts 10 and is gate 11 of 40 — three false claims in the rule-sheet
  module the then-failing gate imports. (3) `scripts/devnet-smoke.ts:368-388`
  reached the RIGHT total by TWO CANCELLING ERRORS: `legTreasury = fee − creator
  − referral − lp` understated Sigma's leg by the slice, then `expectProtocol =
  legTreasury + legReferral` added it back. Numerically green, structurally the
  retired model, and wrong the instant either figure moved. Now derived from
  `FEE_TIERS.bonding` as a three-term mirror of `split_trade_fee`. (4)
  `scripts/evm/verify-curve-parity.mjs:522-531` was a GATE modelling the retired
  fold and PASSING, because its only property was conservation (`sum === fee`),
  which holds under both models. It now also asserts the property the retired
  fold VIOLATES — Sigma's remainder identical named vs unnamed — and that
  assertion was proven by re-introducing the fold, which makes the gate exit 1.
  *Why five rounds each found exactly one more.* Every previous round searched a
  PHRASING; this one searched the BEHAVIOUR — arithmetic transitions, constant
  pairs, destination verbs, and the four-leg "referral + treasury" pair. Three of
  the defects wrapped the offending clause across a comment line break, so no
  single line held both the subject and its destination and a per-line scan saw
  none of them; the sweep's own first detector, built from those very defects,
  missed three of seven until the files were flattened. Others used verbs nobody
  had grepped for: "accrues to the treasury", "carved out of the house cut", "the
  treasury receives the referral slice" in reversed word order, and "referral +
  treasury" as a bare pair. **The lesson that generalises: a stale-prose sweep
  that greps sentences will always leave the next instance, because the defect is
  a claim and a claim has unbounded spellings.** The three categories the sweep
  deliberately LEFT are listed with it and must not be "fixed": ⚠️ notes
  describing the retired model AS retired (33 of them, counted live by the new
  gate each run with a floor of 15 as its non-vacuity proof); genuinely
  creatorless venues (`nonplatform_*`, Tier 2 where `creator =
  Pubkey::default()`); and `fold_sub_rent_fees`, a different mechanism that
  really does divert to House. The ⚠️-note count is **27** as re-measured live by
  the new gate, against a floor of 15 — the sweep's own write-up says 33, which
  is one of the two small reporting discrepancies the verification found in it
  (the other: a false positive it documented at `test/evm/FeeSplit.t.sol:369` is
  in fact already excused, by the gate's negation rule, so that stated cost may
  not exist). Neither changes any verdict, and both are recorded because this
  section's figures are supposed to be re-derivable.
- **The gate pattern — the finding worth keeping, and the one most likely to be
  needed again.** This is recorded as a lesson about VERIFICATION, not about
  fees, because the fee model was settled before this round opened and the
  defects still survived five rounds of green gates.
  *What was actually found.* Gates did not merely fail to catch the retired
  behaviour. **Several gates asserted the retired behaviour as deliberate
  anti-vacuity WITNESSES, and reported green for doing so.** `verify:fees` §3b
  asserted "dex_standard DOES fold its per-trade referral into the house (60 ->
  70)" as a witness, and §1b held a hardcoded tier list asserting the
  `referralInsideCreator` flag is FALSE everywhere else with a comment reading
  "Nothing else may" — so the gate would have FAILED anyone who fixed `fees.ts`,
  in two places. `scripts/referral-program-check.ts:224-232` asserted `house ===
  70` on an unreferred DEX trade, a value `computeTradeFeesForTier` cannot
  produce in any state, which made it not a weak gate but a permanently failing
  one once the client was corrected. `scripts/evm/verify-curve-parity.mjs`
  modelled the retired fold inside its conservation sweep and passed, because
  conservation holds either way. A Rust unit was literally named
  `fold_referral_into_house` and asserted `house == 7_000`.
  *And one gate claimed coverage it did not have.* `verify:usd-surfaces` §8b was
  cited in two places — a component comment and this section's own item 14 — as
  pinning the `TerminalTokenRow` fee bullets to the tier table. It was four
  `rowRaw.includes()` presence checks over the WHOLE FILE. Two things made that
  worthless, and both are worth naming because they recur: the legs REPEAT across
  bullets (`bonding_evm` and `dex_evm` are both 70/20/40; `bonding` and
  `dex_standard` both 50/20/60), so any one occurrence satisfied the check for
  every bullet and **the sibling bullet was the cover**; and a presence check has
  no opinion about a WRONG figure, only a missing one. Measured in the previous
  round: changing the `dex_evm` bullet's "0.40 house" to "0.50 house" left the
  gate GREEN. §8b is now rewritten to bind each bullet to its tier by venue
  marker and to assert a CLOSED FIGURE SET per bullet — 37 checks — and the
  rewrite immediately surfaced two stale bullets no round had flagged: the two
  DEX bullets stated the creator leg NET with the slice as a fourth addend while
  the two bonding bullets beside them stated it GROSS. Same model, two shapes,
  both summing to 130, which is precisely why no arithmetic or sum check could
  ever see it. The brief's exact mutation now fails on two independent checks.
  *The lesson, stated plainly and without hedging.* **When a behaviour changes,
  its witnesses must be inverted in the SAME pass as the behaviour** — a witness
  is a copy of the old behaviour held somewhere a `grep` for the new one will not
  look, and leaving it in place converts "all gates green" into a guarantee that
  the defect stays. **And a gate's teeth must be PROVEN BY MUTATION, never
  assumed from the fact that it runs and passes.** Both halves of that were
  earned here the hard way: §8b was believed to pin the bullets by two separate
  readers, and the belief was wrong; and the gate written in THIS round to end
  the class was itself mutation-tested by the final verification and found
  porous, with 11 of 12 phrasings passing (items 20, 21). The corollary is the
  practical one: **a claim of coverage in a comment is not coverage, and this
  document should not repeat one it has not seen fail.** The place that is still
  true of is item 16, where a comment this round wrote asserts §8d pins an
  arithmetic §8d never looks at.
- **The naming: it is the TEAM WALLET in copy, and deliberately still
  "referral" on the wire.** The founder renamed the feature. In every
  user-visible string the 10 bps delegation is a creator's **team wallet** — a
  creator's own internal allocation, like a dev wallet — it is OPTIONAL, and
  with none set the creator keeps the whole leg. The field is
  "Team wallet (optional)" in `LaunchCreateInline.tsx`, which **superseded
  §1.6's and §6.3's quoted "Referral partner (optional)" label — and those two
  quotes have now been corrected in place** (§1.6's creation-flow bullet and
  §6.3's field bullet), each keeping a one-clause note of the original name so
  the rename stays traceable rather than silently rewritten. The string
  "Referral partner" now appears nowhere in the component. Renamed with it: the
  explainer box ("0.10% of your creator fee goes to this team wallet on every
  curve trade. Leave empty to keep it.", followed by the visible arithmetic),
  both chain-mismatch refusals, the two fetch fallbacks, the EVM and Solana
  wallet-step labels, the set-failure message, the post-launch warning, the
  three server `message` strings in `/api/launchpad/referral/check`, and the
  self-delegation and all-zero-address refusals in `useSigma.ts`. The wallet
  must still correlate to a Sigma profile holding a gold check, an
  organizational badge, a platform team Δ or Matrix — the D9 gate below,
  already built and verified.
  **The divergence from the wire is intentional and must not be "finished".**
  Every on-chain and API identifier keeps the `referral` spelling:
  `set_launch_referral` / `setLaunchReferral`, the `LaunchReferral` account,
  `referralWallet` (contract getter, DB column and request body), the
  `REFERRAL_FEE_BPS` family across all four fee files (the DEX spells its
  `STD_` / `LARGE_` / `TIER2_` variants), the
  `/api/launchpad/referral/check` route path, and the `NO_PROFILE` /
  `SELF_REFERRAL` / `NO_VERIFICATION_BADGE` codes. Renaming any of them would
  break deployed-IDL parity (§B), the hand-written ABI literal in
  `useEvmLaunch.ts`, the client builders, a Postgres column and a live route
  path — for a word. Verified by count after the rename:
  `set_launch_referral` 19, `setLaunchReferral` 16, `referralWallet` 54, the
  check route 12, `SELF_REFERRAL` 8, `NO_VERIFICATION_BADGE` 2, the
  `setting-referral` step key 3, `BAD_REFERRAL_WALLET` 1. Internal component
  and variable names (`ReferralPartnerField`, `referralInput`,
  `referralVerdict`, `referralValid`) also stay, with a docblock on the
  component recording why, so the next reader does not carry the rename into the
  IDL. One surface is not a flat rename but a FLAG READ:
  `TerminalTokenRow.tsx`'s fee-breakdown label is
  `fee.tier.referralInsideCreator ? "Team wallet" : "Referral"`.
  ⚠️ **CORRECTED — this bullet used to say that choice kept DEX rows reading
  "Referral", and that is no longer what ships.** The old reasoning was that the
  AMM's per-trade referrer is somebody else's attribution beside the creator's
  leg rather than the creator's own allocation, so "team wallet" would be wrong
  there. The first half of that premise described the retired CLIENT fold, not
  the chain: `sigma-dex` and `SigmaPool` both carve the slice out of the
  CREATOR's leg and return it to the creator when nobody is named, so whose
  money it is was never actually in question — only the ATTRIBUTION is
  per-trade (D8). ⚠️ **Even that last clause has since been retired:** with D8
  closed, the attribution is no longer per-trade either — a Sigma-launched
  market's AMM slice goes to the wallet the creator installed at launch, which
  makes the "Team wallet" label the DEX rows already render strictly MORE correct
  than when it was chosen. Item 19's phantom row is unaffected: `hasReferrer:
  true` still renders a "Team wallet 0.10%" line for a pool whose creator named
  nobody, and now that line is wrong about a destination the chain genuinely
  resolves rather than about one it merely accepted. Both DEX tiers now carry
  `referralInsideCreator`, so **DEX rows
  read "Team wallet" today**, with no code change to the ternary, and a creator
  reads one word for one slice of their own leg on every venue. The `"Referral"`
  branch is still reachable and still correct for `nonplatform_*` external
  pairs, which have `creator: 0` and so name no creator at all; the label block
  in the component carries this same reversal in full. The live consequence —
  a pool whose creator named nobody now showing a "Team wallet" row — is open
  item 19. This section itself still says "partner" in places written before the
  rename; where it does, it means the team wallet.
- **Remaining accounts, not two appended `Option<>` slots — a deliberate
  departure from §1.6's sketch.** §1.6 sketches `launch_referral` and
  `referral_wallet` as two optional accounts on `buy` / `sell` / `buy_v2` /
  `sell_v2`. They are not built that way. This crate dropped
  `allow-missing-optionals` (Cargo.toml), so a trailing `Option<T>` is NOT
  optional on the wire: an exhausted account slice is `AccountNotEnoughKeys`,
  not `Ok(None)`. All four instructions are LIVE on devnet, so appending two
  Option slots would break every deployed client, test and keeper on the very
  next trade — the failure mode §10a records Gold hitting, and the exact thing
  `scripts/verify-deployed-idl-parity.ts` exists to forbid. So the pair rides in
  REMAINING accounts, the same pattern and for the same reason as Gold's
  `gold_config` / `gold_vault`, and that buys a stronger property for free:
  remaining accounts are not in the IDL at all, so all four trade instructions
  stay byte-identical on the wire rather than merely compatible — which is what
  §B below reports. One way it differs from Gold: "is Gold" is an immutable fact
  of the mint, so omitting Gold's accounts is `GoldAccountsMissing`; "is
  referred" is just this PDA's existence, so omission is simply not read. That
  is §1.6's own semantics and it is safe in the direction that matters — the
  trader pays 1.30% either way, Sigma's 60 and the LP's 20 come off the full fee
  untouched, and the 10 bps cannot be stolen, only left with the creator who
  chose to delegate it. HALF-present is refused: pass the PDA without the
  destination and the trade fails `ReferralWalletMismatch`, so a caller cannot
  hand over the config and quietly keep the slice. A forged config is refused
  four ways — program owner, discriminator (`try_deserialize`), its stored
  `mint` against `market.mint`, and re-deriving `["referral", mint]` from its own
  stored bump — the same four checks `find_gold_route` makes.
- **`set_launch_referral` — accounts, data, PDA.** Four named accounts, in this
  order: `market` (seeds `[MARKET_SEED, market.mint]`, `has_one = creator`, so
  the signer must be THIS market's creator), `launch_referral` (`init`, payer
  `creator`, seeds `[REFERRAL_SEED = b"referral", market.mint]`, space
  `8 + LaunchReferral::INIT_SPACE`), `creator` (`mut`, `Signer`), and
  `system_program`. Data is 40 bytes: the 8-byte discriminator plus one raw
  `Pubkey` argument. `init` — NOT `init_if_needed` — is what makes it one-shot:
  a second call fails in the runtime before the handler runs, so there is no code
  path that can change or clear a partner. The account is
  `LaunchReferral { mint, wallet, bump }`; `mint` is redundant with the seed and
  kept because the trade path re-checks it against `market.mint` before paying
  anyone. On a SOL market `wallet` is the lamport destination itself; on a quote
  market it is the AUTHORITY of the token account the leg is paid into, never
  that token account's address — an ATA is derivable from the owner and the
  reverse is not. The handler refuses `wallet == creator` (`SelfReferral`) and
  `wallet == Pubkey::default()` (`ReferralWalletMismatch` — the default pubkey is
  the system program's own address, so a partner set to it would route 10 bps per
  trade somewhere unspendable, forever, with no setter), then emits
  `LaunchReferralSet { mint, creator, wallet }`. No lifecycle gate, deliberately:
  the client sends this right after the launch confirms and a second transaction
  can fail for reasons that have nothing to do with the market, so a creator must
  be able to retry; setting it late only shortens the window in which the partner
  is paid. `verify-client-ordinals` grew a new §2e for it — 4 accounts / 40 bytes
  read from the IDL rather than typed, the creator the one and only signer, and
  the 32 bytes after the discriminator asserted to be the WALLET positionally,
  because the two plausible wrong answers are the creator (which the program
  refuses) and the mint (which it does not, and which would pay an unspendable
  address for the life of the curve).
  **On the EVM the partner is a `mapping(address => address) public
  referralWallet`, not the `Market.referralWallet` field §1.6 names.**
  `markets(address)` returns the struct as a tuple and two suites destructure it
  at EXACT ARITY — `SigmaGold.t.sol`'s `_reserves` and `SigmaBigRed.t.sol`'s
  vault read, 18 components each — so a nineteenth field does not fail their
  assertions, it stops them COMPILING, and forge builds the whole test tree
  before running any of it. `isGold` is the same decision for the same reason
  (§10a). `referralWallet(token)` is the getter, so every off-chain reader still
  gets the spec's field by name. `setLaunchReferral(token, wallet)` is a separate
  creator-only one-shot rather than a `createLaunch` argument, because that
  parameter list is encoded POSITIONALLY by both harnesses, every suite under
  `test/evm`, `deploy-launchpad.ts` and the hand-written ABI literal in
  `useEvmLaunch.ts` — the literal that has already shipped one silent break when
  `delaySeconds` was appended (the reason `verify-curve-parity §7` exists).
- **Verified — re-measured after the SWEEP. 40 OF 40 GATES GREEN AND
  `verify:all` EXITS 0. The pass is nonetheless RED on the class-closure
  question; see the teeth bullet below, which is the part that is not green.**
  This is the honest state of the pass as this section is written, and it is the
  first round whose figures come from a run taken after both the client fee table
  and the prose/gate sweep. Three earlier readings — "37 of 40, three red",
  "40 of 40, every gate green" and "39 of 40, one red blocker" — are all
  SUPERSEDED. Every number below comes from the final verification run of
  2026-10-04 and nothing in it is inherited; where a figure was NOT re-taken in
  that run it says so.
  *The previous round's blocker is CLEARED, and it was cleared the right way.*
  `verify:referral` (gate 11 of 40) now passes. The defect was
  `scripts/referral-program-check.ts:224-232` asserting `belowNoRef.recipients
  .house === 70` under the label "under, UNREFERRED: 10 bps folds into house
  (60→70)" — a value `computeTradeFeesForTier` **cannot produce in any state**
  (probed live: `dex_standard` unreferred returns creator 50 / referral 0 / house
  60 / LP 20), so it was a permanently failing gate rather than a weak one. It is
  now inverted, with every figure read from `FEE_TIERS` instead of the four
  literals it used to type (70/125/30/5, including a "125" that was never
  `dex_standard`'s 130), and the load-bearing assertion is an **equality across
  two breakdowns** — house must equal the tier constant AND be identical referred
  vs unreferred — because either half alone is satisfiable by the retired model.
  Its live output now reads "under, UNDELEGATED: the 10 bps stays with the
  CREATOR — their whole 50, nothing to house" and "and HOUSE IS 60 IN BOTH
  STATES". The gate's own banner was wrong too and is fixed: it printed
  "[volume side · 0.15%]" directly above eight ticks proving 0.10%, and the label
  is now interpolated from the constant. Old item 15 is closed.
  *Green, measured.* `tsc --noEmit` clean on BOTH `tsconfig.json` and
  `tsconfig.test.json` (exit 0, zero diagnostics each), re-confirmed on the
  restored tree after the whole mutation battery. **40 of 40** gates pass, each
  run as its own `npm run` with its own exit code — NOT through the `&&` chain —
  and this time the 40-entry list was **enumerated programmatically out of
  `package.json`'s `verify:all` chain rather than typed**, so it cannot drift
  from what the chain actually runs (count re-confirmed: 40). **`npm run
  verify:all` itself then ran end to end and exited 0**, 3,093 output lines with
  no `FAIL` or `✗` line anywhere (the only two `grep` hits are section headers
  containing the word FAILURE). Green by name:
  `lock`, `secrets`, `stripper`, `rust-units`, `fees`, `test-constants`,
  `token-decimals`, `square-branding`, `client-ordinals`, `dex-sdk`,
  **`referral`**, `robinhood-nft`, `treasury-denomination`, `usd-surfaces`,
  `usd-chain`, `bigred`, `curve-parity`, `price-cache`, `janitor`,
  `sweep-desync`, `community-gate`, `wallet-selection`, `indexer`,
  `attestation`, `harness:evm`, `harness:bigred`, `test:evm`, `cron-honesty`,
  `quote-registry`, `transport-claims`, `bigred-custody`,
  `launchpad-id-parity`, `localnet-freshness`, `keeper-quote-detection`,
  `lp-valuation`, `caller-accounts`, `pump-pairs`, `marketing`, `badges`,
  `gold` — so the round before last's three failures (`verify:attestation`,
  `harness:evm`, `test:evm`) are still clear, and `referral`, the previous
  round's sole red gate, is now in this list.
  `test:evm` **125 passed / 0 failed / 0 skipped** over 8 suites, matching the
  125/0 baseline, and that total includes both untracked files —
  `LaunchReferral.t.sol` (**22**) and `PoolUnreferredSplit.t.sol` (**5**).
  `verify:rust-units` green (`cargo test --lib` across `sigma-launchpad`,
  `sigma-dex`, `sigma-marketing`, `sigma-paperhands`, `sigma-gold`) — the final
  run records the PASS without per-crate counts, so **the 93/0 breakdown this
  section used to carry is NOT re-measured and is dropped rather than
  restated**; the 93 figure stands only as the previous round's reading. The full
  firing suite (`LOCALNET_PORT=18899 BIGRED_FIRING=1 SKIP_BUILD=1 npm run
  test:anchor:firing`) is **182 passing / 0 failing / 14 pending**, ~10 minutes,
  on a SINGLE clean run, re-run in full in the final round and reporting
  "✓ suite passed" — no `TransactionExpiredTimeoutError`, no flake, no
  retry. It re-stamped `scripts/localnet-validated.json` itself against current
  bytecode (unproven-item 8 below carries the new stamp). **No hung `mocha` and
  no port contention: port 18899 was free before and after every suite, so
  nothing had to be killed.** The DEX rows ran green by name: "THE FOUNDER'S
  SPEC: an UNREFERRED swap pays creator 0.50%, LP 0.20%, Sigma 0.60% — to the
  lamport", "SIGMA'S LEG IS BYTE-IDENTICAL WITH AND WITHOUT A TEAM WALLET", and
  "a TIER 2 permissionless pool is CREATORLESS and UNREACHABLE".
  `test:anchor:marketing-graduation` **49 passing / 0 failing / 2 pending**, 1
  minute, correctly reporting "partial run — NOT stamping" and leaving the full-
  run stamp alone. `./scripts/test-localnet.sh tests/launch-referral.ts` **25
  passing / 0 failing**, 2 minutes, likewise not stamping, including "an UNSET
  market pays the creator the whole 0.50% and no partner is paid", "SIGMA'S LEG
  IS BYTE-IDENTICAL WITH AND WITHOUT A PARTNER", and the quote / Token-2022 /
  Gold / Big Red variants. `anchor build` exit 0 with **ZERO** occurrences of
  "Stack offset" and no frame-exceeded or overflow diagnostic of any kind, and
  that build is the bytecode the localnet run above consumed, so the firing
  evidence is against POST-FIX DEX bytecode. The final run reports its warnings
  only as **one pre-existing benign warning (the unused import `Transfer as
  SplTransfer`) plus a borsh 1.6.1 future-incompat note**, so the "164 warnings,
  127 unexpected-cfg / 12 deprecated-method / 5 deprecated-macro / 7
  future-incompat" breakdown this section used to carry is NOT re-measured and
  stands only as the previous round's reading. (The "1,875-line log" figure is
  likewise dropped.) `prisma validate` clean on `prisma/schema.prisma` ("the
  schema at prisma/schema.prisma is valid"). On-disk artifacts, re-measured:
  DEX `.so` **`6c47148c…`** / **552,624 B** and DEX IDL **`624e1aeb…`**. The
  launchpad rows are reported only as "every launchpad row green", so its `.so`
  `e321a453` / 1,060,976 B, IDL `ce9f97ff` / 172,066 B, the DEX IDL's
  58,844 → 59,020 B sizes and the **39,808 B** / **206,720 B** programdata
  headroom figures are READINGS CARRIED FROM EARLIER ROUNDS, not re-taken — what
  the final run re-measured is that both `.so` files still fit devnet
  programdata with headroom. Environment clean, checked after each suite and at
  the end: `lsof -nP -iTCP:18899` empty, no `solana-test-validator`, no `anvil`,
  no `mocha`, `git diff --cached` empty, HEAD unmoved at `6a42d675`, and
  `node_modules`, `.env` and `.env.local` all still symlinks into
  `/Users/maxgains/SIGMA`. No `git add`, no commit, no push, no `npm run build`,
  no `.env` read, in either the sweep or the verification. The pid-27531
  validator an earlier closer left as an outstanding item was already gone
  before the final round opened; that item is closed.
  *What the sweep and the verification WROTE, stated so the diff is
  accountable.* The sweep's edits are 20 files, all prose, gate assertions or
  operator banners (listed in the sweep bullet above). The verification wrote
  only `scripts/localnet-validated.json`, and only because the instructed full
  firing run re-stamps it. **`scripts/deployed-program-fingerprints.json` was
  NOT written** — its mtime (Oct 4 00:38) predates the session, so the two
  deliberate §C failures below are still unrecorded, as intended. **No `.rs` and
  no `.sol` file was written by either agent**, which is why item 24's two
  confirmed defects are still open.
  *Teeth, proven by mutation in an earlier round rather than inherited.*
  Reverting `_routeFee`'s merged fold to the retired TWO-ARM shape made
  `harness:evm` exit 1 on the splitter pin and **7 of 125** forge tests fail
  naming the retired figures — creator 6000000000000000 where 7000000000000000
  is required, Sigma 5000000000000000 where 4000000000000000 is required,
  sell-path creator 5923078001274233 where 6910257668153271 is required.
  Restored and re-verified byte-identical by hash: `contracts/evm/SigmaPool.sol`
  `afdea87df41d16fc3be705251ffada23cc05515fd0b168d5b5d3c5eb1f2ec022`, with
  `harness:evm` back to exit 0 and `test:evm` back to 125 / 0.
  *What was red and how it cleared — kept because the figures are the record of
  what the stale pins asserted.* (a) `test:evm` was **124 / 1**, the failure
  `test/evm/SigmaGold.t.sol:test_Pool_OutsideHour_RoutesLegToToken` ("the pool
  holds the creator leg for the token: 7000000000000000 != 6000000000000000"),
  which computed the creator leg as `(fee * CREATOR_FEE_BPS) / SWAP_FEE_BPS` —
  the retired net 60 — and swapped with `address(0)`, so it ASSERTED the defect;
  the file already had the right helper, `_poolHourLeg(pool, fee)`, the gross 70
  floored as two separate terms, which is exactly what the fold credits. Now
  **125 / 0**. (b) `harness:evm` was exactly 1 check — the line-by-line pin of
  `_routeFee`'s body in the retired two-arm shape (unproven-item 2). Now exit 0.
  (c) `verify:attestation` was 4 checks, every one "harness-fee-split.mjs exits
  0" / "attests against bytecode from that very run", i.e. pure knock-on of (b).
  Now exit 0. (d) The firing suite was **178 / 14 / 4 FAILING**, all four in
  `tests/gold.ts` under "graduation → migrate → the DEX routes the creator leg
  the same way", and all four the creator's leg being 50 rather than 40: expected
  2,500,000 got 2,000,000 (40 vs 50 bps of `amountIn`); expected 92,667,965 got
  74,134,372 (the same ratio on `outGross`); expected 510,272,495 got
  509,772,495 (**+500,000**, the undelegated 10 bps now reaching the holders'
  vault in-hour); expected 517,122,936 got 510,272,495 (**+6,850,441**, the
  sell-side equivalent). Now **182 / 14 / 0**. Every one of (a)–(d) was fixed
  TEST-SIDE, by re-pinning the stale assertion to the model; no program and no
  contract was changed to satisfy one.
  *Baselines, reconciled.* forge moved 120 → **125** total (+5, all
  `PoolUnreferredSplit.t.sol`) and is 125 PASSING, not 124. The firing suite
  moved 177 → 178 passing while four Gold specs were red (177 + 5 new DEX specs
  − 4 = 178) and then to **182** passing once those four were re-pinned
  (178 + 4 = 182), with pending steady at 14 throughout — so the +5 DEX specs
  and the 4 re-pinned Gold specs both reconcile exactly against the pass's
  177 / 0 baseline. Rust units 89 → **93** (+4) as of the round that counted
  them; the final run did not re-count. `launch-referral` **25** and
  `marketing-graduation` **49** did not move at any point in the pass, including
  across the client fix — which is the expected result, since the fix is
  client-side and neither suite reads `fees.ts`. The
  earlier round's forge 120 and firing 177 were themselves above the pass's
  starting baseline of 117 and 171 by exactly the §1.6 specs (+3 EVM in
  `SigmaBigRed.t.sol`, +6 localnet in `tests/launch-referral.ts`). No baseline
  moved underneath anyone. One count is still NOT reconciled: §10a records
  "41 gates" and `verify:all` holds 40 today with `package.json` untouched by
  this pass — recorded as measured, cause unknown.
  *TEETH, PROVEN BY MUTATION IN THIS ROUND — three gates gained real teeth and
  THREE SURFACES WERE PROVEN TO HAVE NONE. This paragraph is the part of the
  pass that is not green, and it is the reason the headline above says RED.*
  Every result here is a measured mutation, applied and then restored; all 11
  mutated files were confirmed `cmp`-identical to their pre-mutation backups
  afterwards, `fees.ts` included (`md5 ff0332828c9b8d3f1bb4e610132aee93`), and no
  probe string survives anywhere in the tree. Two mutation attempts were silent
  no-ops (a `perl` run interpolating `${…}`, and a multi-line `-pe` pattern);
  both were caught by grepping the mutated line and re-run properly, **so no
  "green" result in this record rests on a mutation that never applied** — which
  is itself a defect class worth knowing about, since an unapplied mutation looks
  exactly like a gate with teeth.
  **PASS — `verify:usd-surfaces` §8b, the gate that previously claimed to pin
  the fee bullets and did not.** 6 of 6 mutations caught, **each on two
  independent checks**. The brief's exact case — `TerminalTokenRow`'s Robinhood
  DEX bullet, "0.40 house" → "0.50 house", which left the gate GREEN last round —
  now fails with both "cites the house leg from `dex_evm` (0.40 house)" and
  "every fee figure in it belongs to `dex_evm` (stray 0.50)". Also caught: the
  sibling `bonding_evm` bullet's house, Solana `bonding` 0.60 → 0.70,
  `dex_standard` creator 0.50 → 0.40 (the retired NET shape), `dex_large` house
  0.05 → 0.15, `bonding_evm` creator 0.70 → 0.60. The per-bullet venue binding
  plus the closed figure set is what removed the duplicate-figure cover.
  **PASS — `verify:referral`.** Dropping `referralInsideCreator` from
  `dex_standard` fires 3 assertions, including the equality-across-two-breakdowns
  one by name: "house was 60 referred / 70 unreferred against a constant of 60".
  Setting `dex_standard`'s creator to the retired NET 40 fires it too, and
  `verify:fees` goes red alongside.
  **PASS — `verify:curve-parity`'s conservation sweep.** Re-modelling the retired
  fold (holding the creator at the NET 60/130 with `referral = 0n` and letting
  the treasury pick the slice up) now makes the gate exit 1 with "FAIL and
  Sigma's remainder is IDENTICAL named vs unnamed" — the property conservation
  alone could never see.
  **FAIL — §8d's verb coverage (item 20).** 11 of 12 alternate phrasings of the
  identical retired-fold claim PASS. Missed: *sends, pays, transfers, assigns,
  awards, allocates, books, attributes, becomes, ends up* — plus *accrues* in
  verb-first order, the very verb the gate's own comment says it added after a
  measured miss. Caught: only *folds* (and *goes* / *accrues* in slice-first
  order). The cause is structural rather than a missing word, which is why this
  is an item and not a one-line patch: `FOLD_RE[0]` requires the slice BEFORE the
  verb, and `FOLD_RE[1]`, the verb-first path, carries only
  `folds|routes|sweeps|diverts`. So plain active voice ("`compute_fees` credits
  the referral slice to the house") and plain passive voice ("the referral slice
  is sent to the house") both clear it, as do bare and plural forms ("those 10
  bps **go** to the house" — the list has `goes|went`, not `go`).
  **FAIL — §8d's creatorless exemption window (item 21).** Proven by a controlled
  pair: the IDENTICAL sentence "An unreferred swap folds the referral slice to the
  house leg." makes the gate **exit 1** in `src/lib/referral.ts` and **exit 0** in
  `src/lib/launchpad/fees.ts`. `CREATORLESS_RE` is tested against a **±700-char
  SYMMETRIC window**, so any `nonplatform` / Tier 2 / `Pubkey::default` mention
  within 700 characters excuses a live fold claim about a creator-BEARING venue.
  Measured blind coverage: **34% of `fees.ts`** (~18.4k of 54k flattened chars,
  35 markers), 15% of `verify-fee-invariants.ts`, 9% each of
  `TerminalTokenRow.tsx`, `dexPrograms.ts` and `referralProgram.ts` — i.e.
  concentrated in exactly the fee-bearing files — and **39 corpus files have
  blind regions**.
  **FAIL — `scripts/evm/deploy-launchpad.ts`'s operator banner (item 16).**
  Content fixed, pinned by NOTHING, and the file says otherwise. Re-introducing
  the exact defect in its exact shipped shape — interpolated, not typed —
  renders "creator 70 / lp 20 / referral 10 / treasury 40 bps = 130", four
  addends summing to 140, and `verify:usd-surfaces`, `verify:fees`,
  `verify:curve-parity`, `verify:referral`, `harness:evm` and
  `verify:client-ordinals` **all exit 0**.
  *§8d's own non-vacuity proofs do hold, which is worth separating from its two
  holes.* Live figures: **1,426 files scanned** (floor 200), 27 historical notes
  (floor 15), 7 creatorless, 4 sub-rent, 13 net-constant, 12
  negated-or-creator-destination; **all 8 `MUST_CATCH` probes fire and all 4
  legitimate shapes stay silent**, and the sweep's own 7-reintroduction battery
  across 6 files plus one brand-new file was 7 for 7. So the gate is not
  vacuous — it is porous, and only against phrasings nobody tested until the
  final round.
  **The mechanical blocker of the previous round is gone and NOTHING MECHANICAL
  REPLACED IT.** (a)–(d) are green, `verify:referral` is green, `verify:all`
  exits 0, the stamp in unproven-item 8 has been refreshed against post-fix
  bytecode, and the judgement call previous rounds left open — the client fee
  table and the `verify:fees` witness that required it — is FIXED, not deferred.
  What is NOT closed is the class: items **20** and **21** (the class-ending
  gate's two measured holes), item **16** (a false coverage claim about an
  operator banner no gate pins), and items **22** and **23** (two stale surfaces
  the sweep missed, found by the verification). Items 24 and 19 are a forbidden
  file-type and a founder call. **None of these changes a figure the chain pays**,
  and none of them is a reason to call the pass green.
- **Deployed-wire parity (`verify:deployed-idl-parity`).** §A rebuilds the
  baseline IDL from the deployed commit `8d86e23b`, resolved in full in the final
  round as `8d86e23b65d9ae2907c00286da8bf4612a827a20` with both baseline IDLs
  present. §B is fully green: the
  launchpad's **17/17** pre-existing instructions and the DEX's **9/9** are
  byte-identical on the wire, and every change is an APPEND — launchpad +3
  instructions (`create_launch_gold`, `create_launch_marketing`,
  `set_launch_referral`), +1 account (`LaunchReferral`), +3 events, +4 types,
  +11 errors at codes 6043–6053, all above the baseline's last (6042); DEX +2
  errors at 6024–6025. Re-run after the fold reversal AND again after the client
  fix, and **still fully green on both programs** with the deployed ADDRESS
  unchanged on each: launchpad accounts 5/5, types 15/15, events 8/8, errors
  43/43 identical; DEX accounts 3/3, types 7/7, events 4/4, errors 24/24
  identical and
  **nothing appended to its instruction set at all**. The DEX fee-routing change
  produced exactly one line of gate output, and it is informational by design:
  "instructions: docs/msg-only change on `swap` — not wire, reported for the
  record". That is what makes this shippable to a program already live on devnet,
  and it is the property the remaining-accounts choice above was made to protect.
  Re-run once more after the sweep, with the same result on both programs: §B
  fully green, §A green, and §C failing on **exactly the two deliberate
  `sigma_dex` rows and nothing else** — every other §C row green, including both
  `.so` programdata fits and "record was taken against the same baseline".
  **§B passing is what makes those two §C rows non-wire**, and at the time of
  writing they stayed unrecorded (see the next bullet).
  **SUPERSEDED on the recording decision, twice over, and the later state is the
  one to act on.** The two DEX rows were subsequently RECORDED on the founder's
  instruction once `anchor build` was proven byte-reproducible, and they then
  went stale again within minutes because the D8 change landed after the record
  was taken — so §C still fails on exactly those two rows, for a new reason. §B
  was re-run after D8 and is **still fully green on both programs, with nothing
  at all appended to the DEX instruction set**. The current §C figures, the
  reproducibility proof and the re-record instruction are in "The fingerprint
  lockfile — the `sigma_dex` rows ARE now recorded" below; read that bullet, not
  this one, for the state of the file.
- **The fingerprint lockfile, recorded in part and ON PURPOSE — SUPERSEDED, and
  kept only for the three-point `.so` chain it records.** ⚠️ **Do not act on this
  bullet.** The "recorded in part" state it describes lasted until the founder
  authorised recording the DEX rows too; the launchpad figures below have ALSO
  moved since (a comment-only `state.rs` edit took the `.so` to `515116f2…` and
  the IDL to `51618446…`, both accounted for byte by byte). The live state, the
  reproducibility proof that justified recording, and the re-record that is still
  owed are in "The fingerprint lockfile — the `sigma_dex` rows ARE now recorded"
  below. What stays useful here: the two-cause history of the `sigma_dex` `.so`
  row, and the `_note`/`--record` hazard, which was then observed for real.
  `scripts/deployed-program-fingerprints.json` now pins the launchpad's
  reviewed state — `.so` 1,034,016 → **1,060,976 B** (of 1,100,784 programdata,
  39,808 B headroom) and IDL `00fdba76` → **`ce9f97ff`**, both wire-safe per §B
  above. It was HAND-EDITED, never `--record`ed, and both launchpad rows PASS §C
  against the on-disk artifacts. The **`sigma_dex` rows were deliberately LEFT
  STALE** on the founder's instruction — **that instruction is DISCHARGED: all
  four rows were later written by `--record`, and this whole hand-edited record
  is superseded.**
  **§C now reports TWO failures, not one, and they have different causes.**
  (a) `.so`: recorded 552,392 B / `815f0612…` against **552,624 B /
  `6c47148c…`** on disk. (b) IDL: recorded 58,844 B / `696707cc…` against
  **59,020 B / `624e1aeb…`** on disk. The IDL row was GREEN before this round and
  went red on a docs-only change — the corrected `swap` docblock, 7 lines in the
  IDL's `docs` array and nothing else, with §B above proving the wire did not
  move. Anyone checking the gate against an older reading of this section will
  see two failures where it promised one; this is why.
  **The `.so` row is a THREE-POINT CHAIN with two distinct causes, and only one
  of them is explained.** Recorded 552,392 / `815f0612` (an older reviewed
  state) → **552,728 / `70a19074`** on disk before this pass (cause 1: a
  build-environment artifact — toolchain or cargo cache. When that was
  investigated `programs/sigma-dex` was clean in git and `anchor build` from
  that clean source reproduced 552,728 and could not reproduce 552,392, which
  pins it to the environment rather than to code) → **552,624 / `6c47148c`**
  now (cause 2: this pass's deliberate fee-routing change, reviewed, §B green,
  byte-reproducible across two builds). The second hop is fully accounted for;
  **the first is not, and must not be absorbed into this round's number.**
  ⚠️ **The lockfile's own embedded `_note` argues from a premise that is now
  DEAD.** It says "`programs/sigma-dex` is clean in git
  (`git diff HEAD -- programs/sigma-dex` is empty)" and that a build from that
  clean source reproduces the on-disk 552,728. Neither is true any more — the
  DEX source now carries the routing change across `lib.rs` and `constants.rs`,
  and the build reproduces 552,624. The decision to leave the row unrecorded
  still stands, but it stands for a BETTER reason now (a reviewed deliberate
  change stacked on top of older unexplained drift), and the note must be
  rewritten to the three-point chain rather than left arguing from cleanliness.
  **Why not just `--record`.** A blanket `--record` would bless the unexplained
  pre-pass drift in the same stroke as this round's reviewed change, which is
  precisely what a lockfile exists to prevent. Three things follow. (1)
  `verify:deployed-idl-parity` is NOT one of the 40 gates in `verify:all`
  (enumerated), so the three RED gates recorded above are unrelated to it and
  the deliberate parity failure is suppressed nowhere. (2) The `_note` key is
  non-schema: the gate reads only `recordedAt`, `deployedCommit` and
  `programs[<name>].{so,idl,baselineIdl}` and iterates its own hardcoded program
  list, so the key is inert — verified empirically by parsing the file with the
  note present — but **`--record` WILL silently delete it**, because it rewrites
  the whole file from `{recordedAt, deployedCommit, programs}`. Anything in that
  note that must survive has to live HERE. (3) **To clear §C:** explain or accept
  the pre-pass `.so` hop on its own terms (reproduce 552,392, or ratify 552,728
  as reviewed), THEN re-record both DEX rows together — `.so` to the then-current
  build and IDL to `624e1aeb` — and move the note's content permanently into this
  section, because the re-record will drop it.
- **The two gaps this pass closed.** Both were arithmetically implied and
  neither had been executed.
  *Big Red + a referral on one market* — the partner's slice and the Big Red
  redirect are ONE code path, not two features that coexist: the trade handlers
  carve `referral_cut` out of `creator_slice` and then choose a destination for
  what is LEFT, so the order is load-bearing (slice first, redirect second) and
  getting it backwards pays the vault the whole leg and the partner nothing.
  On Solana, `tests/launch-referral.ts §5` adds three specs: a referred Big Red
  SOL market pays **partner 10 / vault 40** with the creator's wallet at zero,
  asserted against a second Big Red market with no partner at the same trade
  size — so Sigma's 60 and the LP's 20 are COMPARED across the two markets and
  then pinned, not inferred; the sell path, where both halves are `debit_market`
  against the Market PDA rather than system transfers from the trader; and
  `configure_big_red(true)` flipped ON *after* the partner is named, the
  sequence a real creator is likeliest to produce, where only the destination of
  the remaining 40 changes. On the EVM the accrual split was ALREADY pinned
  before this pass by `test_BigRed_SliceToThePartner_RemainderToTheVault` in
  `LaunchReferral.t.sol` (**partner 10 / vault 60**, the same rule on the chain
  whose creator leg is 70), so the EVM half of the gap was narrower than framed;
  what was newly proven is whether the two payees can actually TAKE the money,
  in three specs added to `SigmaBigRed.t.sol` beside the unreferred twin —
  `test_BigRedWithPartner_VaultTakesRemainder_PartnerTakesSlice` (the accrual
  plus the end-to-end sweep: `pull()` moves the vault's 60, `claim()` pays the
  partner's 10), `test_BigRedWithPartner_SigmaAndLpIdenticalToUnreferredVault`
  (a wei-identical Sigma AND LP control against an unreferred vault market), and
  `test_BigRedWithPartner_HoldsOnTheSellPath`. `LaunchReferral.t.sol` could not
  reach the sweep: it builds its curve with `poolFactory_ = address(0)` and
  imports no `SigmaBigRed`, so it holds no vault handle to call `pull()` on.
  Note for whoever adds one later: **the EVM has no `configure_big_red`
  analogue** — the vault is attached only by `createLaunch`, through the factory
  call in `SigmaBondingCurve.sol`, with no post-hoc setter — so "a market with
  both" can only mean one launched with a split and referred afterwards, which
  is what these specs do. A post-hoc attach would have to decide the slice-first
  ordering deliberately rather than inherit it.
  *The quote-market Token-2022 path* — `init_quote_config` records
  `quote_token_program` from an `Interface<TokenInterface>` with no allowlist,
  so Token-2022 is a live configuration a creator can produce today, and
  `find_launch_referral`'s pair-asset branch locates the partner's destination
  by matching the account's OWNER against that stored program. The legacy specs
  would all still pass with that comparison hardcoded to the legacy program;
  these do not. `tests/launch-referral.ts §6` adds three: `buy_v2` + `sell_v2`
  on a Token-2022 quote mint against a LEGACY launch mint (the asymmetric wiring
  a tokenised-stock pair actually produces) paying partner 100,000 and creator
  400,000 raw on a 100,000,000 quote-in, with the partner's lamport balance
  asserted untouched so a SOL-branch regression cannot hide; an UNSET Token-2022
  quote market where the creator takes the whole 500,000; and a right-mint,
  right-program, wrong-owner account refused `ReferralWalletMismatch`. The
  partner's destination is deliberately a NON-canonical token account, with an
  explicit assertion that it is not the canonical ATA, because the program checks
  mint + authority rather than re-deriving an ATA — a departure from §1.6's
  "the wallet's ATA of the quote mint", and the stronger rule, since an ATA
  derivation would forbid a partner whose quote account is not canonical. One
  load-bearing helper fix came out of writing them: `tokenBal` now takes a
  `programId`, because `getAccount` validates the account owner against the
  program it is given and throws on a mismatch — read with the legacy default,
  every §6 assertion would have compared two zeroes and passed vacuously. Every
  §6 figure is additionally pinned to a literal raw amount, which a zero delta
  cannot satisfy.
- **`FeeSplit.t.sol` is derived, with exactly one anchor.** Every expectation in
  the EVM fee suites now comes from the contract's own constants through
  `_fee` / `_creatorNet` / `_slice` / `_lp` / `_wholeLeg` / `_sigmaLeg`, which
  mirror `_routeFee`'s truncation (each leg floored separately from the same
  fee, treasury taking the remainder — never one combined `fee * 70 / 130`
  numerator, which differs by a wei at some amounts). The same six-literal
  defect was cleaned out of `LaunchReferral.t.sol`, where
  `fee - _wholeLeg(fee) - (fee * 20) / 130` pinned the LP share and the trade
  total as bare literals inside an otherwise derived expression. The
  re-derivation changed NO expected value, and that was proven empirically
  rather than by eye: a temporary test asserted old-literal == new-derived at
  both the round buy fee and the non-round sell fee (creator net 6000000000000000,
  LP 2000000000000000, slice 1000000000000000, Sigma 4000000000000000, gross leg
  7000000000000000; sell slice 987000000000000, creator net 5922000000000000),
  passed, and was deleted. The bare literals 60/20/10/40/130 survive in
  `test_assert_four_term` ALONE, and that is deliberate: it is the only thing in
  the suite that knows what the numbers are supposed to BE. Derive it too and it
  becomes `assertEq(CREATOR_FEE_BPS, CREATOR_FEE_BPS)` — a tautology green for
  any split, including the 50/20/10/50 that would quietly move 10 bps from the
  creator to Sigma. It also pins the helpers themselves at a unit fee of 130, so
  a helper rewritten to take its share out of Sigma's 40 fails there rather than
  moving every expectation in the file in lockstep. Zero bare-literal leg
  arithmetic remains anywhere under `test/evm`.
- **The gates deliberately updated, and why.** `verify:fees` gained §1b (which
  tiers carry the launch referral and which do not) and §3d (the referral comes
  out of the CREATOR on both chains — Sigma never touched), the latter proving
  it twice: from the constants, and BY SOURCE that the launchpad no longer pays
  the referral to the treasury and that the EVM curve's treasury is the
  remainder either way. Its Solana sum check became three-leg, and it now pins
  `REFERRAL_FEE_BPS < CREATOR_FEE_BPS` — the check that makes "a slice" falsifiable
  rather than decorative; §4c's per-line prose-vs-number rule is why
  `REFERRAL_FEE_BPS` keeps a trailing percentage comment even though it carries a
  docblock. `verify:curve-parity` moved the same way (cross-chain comparison now
  on the creator LEG — Solana's 50 with the slice inside it, the EVM's 60 + 10 —
  and "leg + LP + Sigma == total" on both, which goes false the moment a chain
  funds the referral from the treasury), and its source pins were rewritten from
  the two branches §1.6 deleted (`referrer == msg.sender` and
  `referrer == address(0)`) onto the shape that IS there: the partner read from
  STORAGE, the no-partner fold landing in `creatorCut`, and `referralCut = 0` in
  exactly TWO places — the creator fold and the Gold hour's whole-leg drop — so a
  bare third zeroing is the retired treasury fold returning. `harness:evm`'s
  assertions moved from a 50/130 protocol leg to Sigma's own 40/130, now stated
  as an identity that holds whether a partner was named or not; its independent
  40 is left NOT derived from the three constants on purpose, the bytecode-level
  counterpart to `FeeSplit`'s anchor. `verify-client-ordinals` gained §2e (above).
  `verify:gold` and `verify:usd-surfaces` took small follow-on edits.
  `SigmaGold.t.sol` and `SigmaBigRed.t.sol` had specs that PINNED the retired
  model — the outside-hour unreferred cases asserted "treasury takes 40 plus the
  folded 10" — and were re-pinned on a new `_creatorLegGross` helper (the two
  floors `fee*60/130 + fee*10/130`, from the contract's constants, so a leg that
  moves again fails rather than being re-typed); the in-hour figures needed no
  edit, because `_hourLeg` was already the whole 70, which is exactly the creator
  leg §1.6 defines.
  **Three of those EVM tests were VACUOUS and are now strictly stronger.**
  `test_NamedReferrer_NotPaidInsideTheHour`,
  `test_NamedReferrer_PaidOutsideTheHour` and
  `test_SelfReferralInsideHour_SameSeventyAsAnyone_NothingKept` named their
  "partner" by handing `REFERRER` to `buy()` — an argument the curve now IGNORES.
  They were passing on what is, as far as the curve is concerned, an unreferred
  market, and proved nothing about a partner at all. Rewritten onto
  `setLaunchReferral`, they now assert a real delegation: the partner paid its 10
  bps slice outside the hour with the holders taking the creator's 60 and the two
  together equal to `_creatorLegGross`; nobody paid inside it, with the buyer
  getting the whole 70 back; and `setLaunchReferral(token, CREATOR)` reverting
  `SelfReferral` with `referralWallet(token)` asserted still `address(0)`
  afterwards, so the degenerate case is refused outright instead of paid back
  through a second code path. In all three, treasury is asserted at its own 40 —
  the same 40 the referred and unreferred markets take, to the wei.
- **Teeth proven by mutation, contracts restored byte-identical.** Three
  mutations, each aimed at an assertion whose teeth were otherwise unproven. M1:
  `CREATOR_FEE_BPS 60 → 50` and `TREASURY_FEE_BPS 40 → 50` in memory — the exact
  half-reverted creator-pays regression, still summing to 130 so the
  constructor's four-term assert passes. Only `test_assert_four_term` failed
  ("curve creator, net of the slice: 50 != 60"); the five re-derived tests stayed
  green, which is the intended architecture — a moved constant fails once, by
  name, instead of six tests whose arithmetic has become a disagreeing second
  implementation of `_routeFee`. M2: `_routeFee`'s Big Red branch made to swallow
  the partner's slice (`vault += creatorCut + referralCut; referralCut = 0`),
  leaving Sigma's 40 untouched so no treasury assertion could see it — all three
  new `BigRedWithPartner` specs fired, including the 70-vs-60 inversion caught by
  name. M3: `find_launch_referral`'s pair-branch owner comparison hardcoded to
  the legacy token program, the precise regression §6 exists to catch — 24
  passing / 1 failing, the Token-2022 `buy_v2`/`sell_v2` payout spec dying with
  `ReferralWalletMismatch` while all three pre-existing legacy-SPL quote specs in
  §3 stayed green, proving both halves of the claim at once. Everything restored
  and verified by hash: `SigmaBondingCurve.sol` `00d20168…`, `lib.rs` `def14a77…`,
  and a rebuild reproducing `sigma_launchpad.so` at `e321a453` — byte-identical
  to the recorded fingerprint. Honest caveat: only ONE of the three §6 specs is
  actually sensitive to M3. The refusal spec expects
  `ReferralWalletMismatch` and the mutation produces that same error for the
  wrong reason, and the unset-market spec never reaches the branch. If anyone
  later trims §6, deleting the payout spec removes all Token-2022 teeth while
  leaving two green tests behind.
- **D9, as enforced.** `checkReferralWallet` in
  `src/app/api/launchpad/referral/check/route.ts` is the ONE implementation:
  the wallet must resolve to a Sigma profile (`User.embeddedWalletAddress`, the
  legacy `User.walletAddress`, or the `Wallet` table — all three, since every
  Robinhood address lives in the table) and that profile must hold a gold
  check, an organizational badge, a platform team Δ (`_delta_*`) or Matrix
  (`_matrix`), resolved by `src/lib/badges.ts` `getBadgesForUser` and never
  re-derived locally. A paid org-member Δ does NOT qualify, and that exclusion
  cannot be spoofed: `slugify` collapses every non-`[a-z0-9]` character, so a
  real org slug can never contain an underscore and the `_delta_*` / `_matrix`
  synthetic namespace is unreachable from user-chosen names. Three refusal codes
  — `NO_PROFILE`, `NO_VERIFICATION_BADGE`, `SELF_REFERRAL` — checked in that
  order, so a creator naming their own unbadged wallet reads `SELF_REFERRAL`
  rather than something misleading; and self-referral is resolved by PROFILE
  identity, which is strictly stronger than the chain's `wallet == creator`. The
  create form calls it live (debounced, session-gated, a chain-shape pre-test
  before the network call, a 401 surfaced as "Sign in to check" rather than as a
  verdict) and cannot submit a wallet that failed. BOTH write routes re-run the
  same exported function before persisting `TokenLaunch.referralWallet` —
  `/api/launchpad/metadata` on Solana and `/api/launchpad/evm/record` on
  Robinhood — each returning 400 with the check's own code and assigning the
  local `referralWallet` only after it passes, so a hand-built POST hits the same
  rule as the form and the form's green tick cannot diverge from the stored row.
  **Two boundaries worth stating plainly.** First, the badge rule is server-side
  only: a program cannot read a Sigma profile, so `set_launch_referral` stores
  whatever wallet it is handed and a creator driving the program from a raw
  client bypasses the check entirely, the chain enforcing only the narrower
  `wallet == creator` → `SelfReferral`. Second, the ORDER: both pipelines send
  the on-chain setter in step 3c, BEFORE the server-checked write in step 4
  (`launchPipeline.ts` with the metadata write at step 4;
  `LaunchCreateInline.tsx` with the record POST after), so a refusal withholds
  the DB row from an install that already happened on chain — the "two writers
  disagreeing about who gets 10 bps for the life of the curve" state the metadata
  route's own comment warns about. Both are accepted design, not oversights, but
  together they mean the badge requirement is a PRODUCT guarantee and never a
  chain guarantee, and it must not be described as the latter. Scope note that
  ties D9 to D8: the gate covers the CURVE's launch referral only. The pool's
  per-trade referrer has no badge check of any kind, so the same wallet refused
  `NO_VERIFICATION_BADGE` at creation can collect 10 bps per swap on the
  graduated pool. ⚠️ **That consequence is GONE as of the D8 round, and it is
  the one place where closing D8 made D9 stronger rather than only tidier.** The
  AMM accepts no caller-supplied destination on a market with a creator, so the
  only wallet it can pay post-graduation is the one that already passed the badge
  gate at creation. The badge requirement is still a PRODUCT guarantee rather
  than a chain guarantee — the launchpad's own ordering residual (item 7) is
  untouched — but a wallet refused at creation can no longer be paid by a swap.
- **Open for the founder — the SigmaPool asymmetry (D8).** The curve retired
  its per-trade `referrer` argument precisely because a caller-supplied
  referrer can redirect the CREATOR's leg to a wallet the creator never chose;
  the argument survives in the ABI for selector compatibility and is provably
  inert (`test_retired_referrer_argument_is_inert`). `SigmaPool` KEEPS its
  per-swap referrer, and the audit of that asymmetry came back **not the simple
  confirm it was posed as.** What it cleared: no trader can divert the creator's
  leg or Sigma's own constant leg. `creatorCut` is a pure function of the fee and
  a constant and the only branch touching it ADDS (the self-referral arm), on
  both chains; with any named third-party referrer the house lands on exactly its
  own 40 bps (EVM) / 60 bps (Solana). On that reading the asymmetry is
  defensible: the curve's refusal closes a materially different and real hole,
  since on a curve the creator's leg is the WHOLE 70 / 50 and a per-trade field
  genuinely let any trader re-point it.
  **Both halves of this bullet are now CLOSED, and the asymmetry it defends no
  longer exists: the founder retired `SigmaPool`'s per-swap referrer the way the
  curve's was retired, on both chains.** The reasoning below is kept in full
  because it is the argument the decision overturned — read it as history, not as
  the current rule, and see "The D8 residual, CLOSED on both chains" for what
  replaced it.
  The audit raised two consequences that did not sit with rules stated as
  absolute elsewhere in this document. **The first was RESOLVED earlier in this
  pass; the second was still live until this round and is now resolved too.**
  **(1) RESOLVED — the unreferred fold.** `_routeFee` used to zero the slice on
  `referrer == address(0)` and let house take it through the remainder, so
  Sigma's leg was 40 bps with a referrer and 50 without, i.e. it moved with a
  caller's argument — the one thing §0.1 says no contract does.
  `programs/sigma-dex`'s `compute_fees` had the same shape upward (70 instead of
  60). The founder chose the reversal this bullet asked for and **both branches
  are reversed**: see "The unreferred fold, reversed on both chains" above for
  the code, the Gold coupling, the Tier 2 carve-out and the regression specs.
  The figures this bullet originally carried are SUPERSEDED — it measured
  unreferred house 5000000000000000 / creator 6000000000000000 on a live seeded
  pool at 1 ETH in; the measured values now are **house 4000000000000000 /
  creator 7000000000000000**, pinned to the wei by
  `test_Unreferred_RealisedSplitIsTheDefaultModel`. The creator's leg is 70 on
  the curve AND 70 on the pool for the same token. Two sentences this bullet used
  to end with are now false and are retired with it: "no `.sol` or
  `programs/sigma-dex` file was touched in this pass" (both were: `SigmaPool.sol`
  plus `SigmaGold.t.sol`/`FeeSplit.t.sol`/`PoolUnreferredSplit.t.sol`, and
  `programs/sigma-dex/src/{lib,constants}.rs` plus `tests/big-red.ts`), and "the
  sentence 'Sigma's portion is never touched on any contract' is false on
  SigmaPool and sigma-dex today" — **it is true on every contract now**, and
  that is measured on both chains rather than argued. It is also true on every
  CLIENT surface now, which it was not when this bullet was first written: the
  fee table kept rendering the retired fold for a round after the chains stopped
  paying it (see the client-fee-table bullet above).
  **(2) RESOLVED THIS ROUND, was "STILL LIVE, and the reversal sharpens it
  rather than closing it".** The delegation now survives graduation on both
  chains, measured: on Solana the recorded team wallet takes 1,000,000 lamports
  of a 13,000,000 fee on the AMM while a trader-supplied nominee gets **0**, and
  on the EVM the pool reads `launchpad.referralWallet(token)` and pays TEAM 1e15
  while the ATTACKER address passed into the swap gets **0 wei**. The paragraph
  below described the hole and its bearer correctly and is retired with the
  bullet; the one sentence of it that outlived the fix is that **no badge check
  sits on the AMM path** — none is needed now, because the AMM no longer accepts
  a destination to check: it re-derives the creator's own one-shot install. The
  server-signed attestation this bullet deferred is therefore NOT the
  precondition it was described as. *The original text.* The
  pool never reads `referralWallet`, so a creator's badge-gated delegation **does
  not survive graduation** — the team wallet stops being paid the moment the
  token moves to the AMM, and any swapper supplies the referrer word themselves,
  with no badge check anywhere in that path. `FeeSplit.t.sol` already asserts the
  curve and pool TOTALS match so a trader sees no rate change at graduation; the
  DESTINATIONS do change, silently. What changed with the fold is WHO bears a
  forged referrer: it used to come out of Sigma's windfall, and now it comes out
  of the creator's leg (they net 60 EVM / 40 Solana on that one trade). Sigma is
  unaffected either way, so the model holds, but the bearer changed hands.
  Unchanged by this pass and still a founder call; closing it needs the
  server-signed attestation already deferred as a product decision, since the
  launchpad's badge gate on SETTING a team wallet cannot reach a trader-supplied
  account on `swap`.
- **The D8 residual, CLOSED on both chains — the THIRD deliberate behaviour
  change to a DEPLOYED program in this pass, and the FOURTH overall.** Count
  them once more, because this round adds to the tally in the fold bullet above:
  (1) the launchpad's `TREASURY_FEE_BPS 50 → 60` (deployed, made a name honest),
  (2) `programs/sigma-dex`'s `compute_fees` fold reversal (deployed, live money),
  (3) **`programs/sigma-dex`'s referral RESOLUTION, this round (deployed, live
  money)**, and (4) `SigmaPool.sol`'s `_routeFee` and swap paths (undeployed, so
  a correction rather than a restitution). `SigmaPool` has now been changed twice
  in the pass and `sigma-dex` twice; no deployed program other than those two has
  been touched.
  *The rule, stated once.* On a market that HAS a creator — i.e. every
  Sigma-launched market, since only `seed_pool` via the launchpad's `migrate` CPI
  ever records one — the AMM honours exactly ONE referral destination: the wallet
  the creator installed at launch. A caller-supplied referrer cannot change who
  is paid, cannot invent a payee where none was installed, and cannot be used to
  pay itself. Creatorless venues keep their per-trade referrer verbatim, and
  that is deliberate (below). So the delegation now SURVIVES GRADUATION, which is
  the residual the D8 bullet above left open as part (2), and that part is now
  RESOLVED rather than still live.
  *Solana — the mechanism, and why it is NOT an appended optional account.* The
  `LaunchReferral` PDA rides in **remaining accounts**, following the in-crate
  precedent (`find_gold_route`) and the launchpad's own `find_launch_referral`,
  and both reasons are written into `programs/sigma-dex/src/lib.rs:258-272` so
  the choice is not re-litigated. (a) `sigma-dex` deliberately dropped
  `allow-missing-optionals`, so a trailing `Option<T>` on an exhausted account
  slice is `AccountNotEnoughKeys`, not `Ok(None)` — appending a slot to a `swap`
  that is LIVE ON DEVNET bricks every deployed caller on its next trade. (b)
  `verify-deployed-idl-parity` §B compares each pre-existing instruction's WHOLE
  definition through `canon(b, NON_WIRE)`, `accounts` array included, so
  appending to `swap` fails §B by construction. Remaining accounts are absent
  from the IDL altogether, which buys the strictly stronger property: **`swap` is
  byte-identical on the wire, not merely compatible — §B reports 9/9 pre-existing
  instructions identical with NOTHING ADDED.** The code is
  `constants.rs:294-303` (`LAUNCHPAD_REFERRAL_SEED` plus the `LaunchReferral`
  discriminator, length and field offsets, read by offset because a reverse
  dependency on the launchpad is a cargo cycle — the same rule the Gold block
  already follows), `lib.rs:212 read_launch_referral` (owner, discriminator,
  stored-mint and length checks), `lib.rs:258 find_launch_team_wallet`
  (re-derives `["referral", mint]` from the account's own stored bump under the
  pinned `LAUNCHPAD_PROGRAM_ID` and `require_keys_eq!`s it, so a launchpad-owned
  buffer at a non-canonical address cannot name a wallet), `lib.rs:343
  resolve_referral` (the rule and its security argument), and `lib.rs:822`, where
  `swap` calls it and `referrer_lamports`, the quote-account owner check and both
  referral payment sites read the RESOLVED destination — the two `.unwrap()`s on
  the payment path became `ok_or`.
  *Omission is safe, and that is reasoned rather than left open.* There is no
  proof of absence and there cannot be: the PDA's existence IS the flag, so a
  caller can always force the no-referrer branch by withholding it. It is safe
  because the trader's debit is `bps_of(leg, split.total)`, read off
  `split.total` BEFORE any fold, and every fold only redistributes among
  creator / referral / house with `lp` as the remainder. Withholding therefore
  pays the CREATOR more (50 instead of 40), Sigma and the LPs exactly their
  constants, and the caller nothing — pinned by
  `omitting_the_launch_referral_cannot_pay_the_caller_more`. The one place a
  referrer state could reach the trader's own debit is a Gold pool inside the
  creator's hour, and that was already closed: `gold_hour_waiver` waives
  `split.creator` (the 40 bps constant) capped at `fees.creator`, so the waiver
  is 40 bps either way.
  *One gap the mechanism itself opened, and closed.* Remaining accounts carry no
  constraints, whereas `Swap::referrer` is `#[account(mut)]`. An unwritable
  destination would have failed inside `sol_transfer` with a system-program
  privilege error, breaking the crate's rule that a swap never reverts on a
  referrer state — so `resolve_referral` also requires `is_writable` and folds to
  the creator otherwise, the same safe direction as omission.
  *Robinhood — the mechanism, and why it READS rather than being PUSHED at
  `seed()`.* `swapQuoteForToken` and `swapTokenForQuote` now take the referrer
  slot **unnamed** (`address /* referrer */`, `SigmaPool.sol:495` and `:543`),
  the curve's own idiom: with no `referrer` identifier in scope outside
  `_routeFee`'s own parameter, an edit that re-routes the slice to a caller's
  word does not compile. Each path resolves ONCE through `_resolvedReferrer()` →
  `_launchTeamWallet()`, a staticcall to `launchpad.referralWallet(token)` that
  fails CLOSED (empty returndata or a non-answering launchpad → `address(0)` →
  `_routeFee` folds the slice into the creator's cut), and hands that one value
  to BOTH `_routeFee` and `_takeBackGoldLeg`, which is what keeps the Gold
  reversal debiting the party the splitter credited. A `launchTeamWallet()`
  public view was added so a client can read the honoured payee (additive, no
  selector moves). The read is live rather than a copy pushed at migration
  because **`setLaunchReferral` has no lifecycle gate** — deliberately callable
  on a graduated / finalized / migrated market so a creator can retry a dropped
  post-launch transaction — while `seed()` is one-shot: a pushed value would be
  permanently blind to exactly that retry, with the curve paying the partner and
  the pool paying the creator and nothing on chain able to correct it
  (`test_DelegationAfterMigration_IsHonouredByThePool` is that case and fails
  against the pushed design). It also leaves the handover ABI still, which
  `verify-bigred` §C4 pins — three arguments to `ISigmaPool.seed`, the exact
  expression the curve calls it with, and a refusal of any second `seed(` call
  site. Cost, measured not estimated (`forge --gas-report`, min case):
  **+5,693 gas on `swapQuoteForToken`, +5,669 on `swapTokenForQuote`** = 2,600
  cold account + 2,100 cold SLOAD + ~1k encode/decode. A pushed copy would be
  ~2,100, so the live read costs ~3.6k more per swap (~2% of a 180k swap); it is
  deliberately NOT cached, because a cache costs a 20k SSTORE and reintroduces
  the staleness window it was meant to remove. Size: `SigmaPool` runtime
  **7,771 B** (initcode 8,217 B) against 7,500 B before, **+271 B with 16,805 B
  of runtime margin**.
  *Measured on Solana, on localnet, 1 SOL in (1,000,000,000 lamports; 130 bps =
  13,000,000):* recorded team wallet **1,000,000** (10 bps) · creator
  **4,000,000** (40) · Sigma **6,000,000** (60) · LP **2,000,000** (20). With the
  trader supplying a DIFFERENT referrer: that nominee's balance **unchanged at 0
  lamports**, the ORIGINAL team wallet still 1,000,000, creator still 4,000,000,
  Sigma still 6,000,000. With no `["referral", mint]` account at all: creator
  **5,000,000** — the FULL 50 bps leg — nominee 0, Sigma unchanged at 6,000,000.
  Pool / Sigma / LP legs identical across all three referrer states.
  *Measured on the EVM, from the `forge` trace of
  `test_TeamWallet_SurvivesGraduation`, 1 ETH in (fee 1.3e16 = 1.30%):* TEAM
  **1,000,000,000,000,000** wei (1e15, 10 bps) · CREATOR **6e15** (60) ·
  TREASURY **4e15** (40) · LP **2e15** (20), summing to 1.3e16 exactly. The
  ATTACKER address the swapper passed as the referrer argument received **0
  wei**, and `launchTeamWallet() == curve.referralWallet(token) == TEAM` across
  the handover, so ONE record serves both venues. Gross creator leg 70 = 60 net
  + the 10 bps slice.
  *Creatorless venues are genuinely untouched, and the proof is NOT a measured
  swap — that distinction is the honest part.* Source: `resolve_referral`'s
  `!has_creator` branch returns the per-trade referrer verbatim in all four
  states, and `compute_fees` still sweeps creator + referral into house when
  `!has_creator`. Measured in Rust on a 1,000,000-lamport leg
  (`tier2_creatorless_pool_still_sweeps_the_slice_to_house`): creator **0** ·
  referral **0** · house **7,000** (0.70%) · lp **0**, IDENTICAL for `Payable`,
  `None` and `SelfReferral`, with
  `tier2_creatorless_pool_keeps_the_per_trade_referrer` pinning the preservation
  — 4 passed, 0 failed. But **no localnet swap can reach that branch**, re-derived
  from source this round: `init_pool` sets `creator = Pubkey::default()` and
  `graduated = false` (`lib.rs:510-513`), `add_liquidity` `require!`s
  `pool.graduated` (`:542`), `seed_pool` is reachable only from the launchpad's
  `migrate` CPI and records a real creator, and `swap` `require!`s
  `sol_res > 0 && token_res > 0` (`:789`) — so a permissionless pool keeps zero
  reserves forever and `swap` refuses it with `EmptyPool`. Correct code and dead
  code at once; see unproven-item 5, which this round re-derived rather than
  inherited. The EVM has no creatorless case AT ALL — the constructor reverts
  `ZeroAmount` on `creator_ == address(0)` (`:366-367`) — so there is no branch
  there to preserve, and Solana's Tier 2 is documented in-contract as the
  exception that lives on the other chain.
  *Teeth, proven by mutation on both chains and restored byte-identical.*
  **Solana, mutated by the independent verification rather than by the author:**
  deleting the `.filter(|ai| *ai.key == team)` guard from `resolve_referral`'s
  Sigma arm fails `sigma_market_honours_only_the_recorded_team_wallet` (43
  passed / 1 failed); `lib.rs` restored to `sha256 ef3c88e7…`. **EVM mutation A**
  (name both referrer params and pass them to the splitter — the D8 defect
  restored) fails **10 tests across 3 suites, 20 failing assertions**:
  `test_CallerSuppliedReferrer_IsIgnoredEntirely`,
  `test_DelegatedMarket_CallerCannotRedirectTheSlice`,
  `test_DelegatedMarket_SellPathAlsoIgnoresTheCallersWord`,
  `test_HouseIsIndifferentToTheReferrerWord`,
  `test_TeamWallet_PaidTheSliceOutOfTheCreatorLeg`,
  `test_TeamWallet_SurvivesGraduation`,
  `test_TeamWallet_SurvivesGraduation_SellSide`,
  `test_DelegationAfterMigration_IsHonouredByThePool`,
  `test_UndelegatedMarket_CallerCannotInventAReferral`,
  `test_Pool_OutsideHour_ReferrerPaid` — and it needed TWO signature edits to
  even compile, which is the unnamed slot working as a guard rather than as a
  comment. **EVM mutation B** (`_takeBackGoldLeg(fee, msg.sender)` while
  `_routeFee` gets the resolved value) reverts every in-hour swap on a DELEGATED
  Gold market with `panic: arithmetic underflow (0x11)`, caught by the newly
  added `test_Pool_InsideHour_DelegatedPartnerIsNotPaidEither` and by nothing
  that existed before it — the pre-existing in-hour tests cannot see a
  `msg.sender` mismatch, because on an UNDELEGATED market the splitter treats
  `msg.sender` and `address(0)` identically. That is the landmine unproven-item
  11 argues about, measured at the coupling it is actually about. `SigmaPool.sol`
  restored to `sha256 517abf21f15ac6d2434246fedadd9fb724a96bc049e73c36831fe4c6b5e9ea4b`
  after each mutation.
  *Specs added.* 9 Rust unit tests over hand-built `AccountInfo`s covering every
  branch, the seeds check, both owner guards, the forged-PDA refusal, another
  launch's PDA and the omission arithmetic (`sigma-dex` now 44 units);
  `tests/launch-referral.ts:1737` section 7, **6 localnet specs** carrying ONE
  partner keypair from `set_launch_referral` through a curve buy, graduation,
  migration and AMM swaps — deliberately in that file rather than `big-red.ts`,
  because the founder's claim is about ONE object's lifecycle and the curve half
  is already proven there with its fixtures, so splitting it across two files
  would make "the SAME wallet" span two launches and two keypairs; and **8 EVM
  specs** across `ReferralSurvivesGraduation.t.sol` (new, UNTRACKED — it must be
  named explicitly in the commit), `PoolUnreferredSplit.t.sol` and
  `SigmaGold.t.sol`.
  *A pre-existing localnet spec was asserting the residual AS IF IT WERE THE
  MODEL, and that is the most useful thing this round found.* `tests/big-red.ts`
  carried `it("the 10 bps comes OUT OF THE CREATOR'S LEG: 40 to the creator, 10
  to the team wallet…")` which read those figures off a wallet **the TRADER
  handed to `swap`** and called it a team wallet. That file never calls
  `set_launch_referral`, so no `["referral", mint]` account existed and nothing
  had been delegated: what the spec actually measured was any caller's ability to
  point 10 bps of the creator's leg at an address of their choosing on every
  post-graduation trade. By asserting it as the model it made the residual look
  like the feature. The failure was reproduced empirically before the rewrite
  (expected 4,000,000, actual 5,000,000 at `big-red.ts:3651`) and the spec is now
  its own counter-example at `big-red.ts:3692` — a nomination moves nothing and
  the creator keeps the whole 0.50% — with `teamWallet` → `nominee` and
  `referred` → `withNominee`, the neighbouring "byte-identical" spec flagged as
  now weaker, and the file header's claim that `launch-referral.ts` has no DEX
  plumbing corrected, since it does now.
  *One claim in the new code is OVERSTATED and is recorded as such*, because this
  is the exact honesty class §8d exists to police: `lib.rs:290-296` says twice
  that on a Sigma-launched market "the caller's `referrer` slot is **NOT READ AT
  ALL**". It IS read — `resolve_referral` does
  `nominee.map(|r| r.to_account_info()).filter(|ai| *ai.key == team)`, so the
  slot is consulted and then PINNED to the wallet `LaunchReferral` records. The
  behaviour is correct and arguably better than the comment claims (a client
  already filling the slot with the right wallet keeps working), but the sentence
  as written is false and the EVM contract gets the same mechanism right at
  `SigmaPool.sol:959-976`, where the slot genuinely is unreachable. Unproven-item
  27.
  *Supersedes in the brief.* §1.6's "The DEX exception, in ONE clause" bullet
  described the surviving per-trade referrer as intentional and warned against
  removing it. The founder retired it; that bullet now carries a supersession
  note pointing here, and the sentences "the AMM … KEEPS its per-trade referrer,
  supplied by whoever builds the swap" and "`SigmaPool` keeps its per-trade
  referral untouched" are FALSE as of this round on every market with a creator.
- **§8d, rewritten to assert the fee model from the contracts' own constants —
  and the gate that bet on verbs no longer does.** The previous §8d was the
  class-ending gate that re-encoded the class: unproven-items 20 and 21 recorded
  both holes, and both were re-measured against the OLD gate before anything was
  rewritten, so the repair has a baseline rather than a story. **Defect 1, the
  verb bet: 11 of 12 phrasings of the identical figureless claim "An unreferred
  swap `<verb>` the referral slice to the house leg." PASSED** (only *folds* went
  red). **Defect 2, laundering by proximity: the single sentence "An unreferred
  swap folds the referral slice to the house leg." exited 1 in
  `src/lib/referral.ts` and exited 0 at `src/lib/launchpad/fees.ts:183`**,
  decided entirely by an unrelated `nonplatform_*` mention inside the ±700-char
  symmetric creatorless window.
  *What it does now.* §8d parses the four sources of truth at RUNTIME —
  `programs/sigma-launchpad/src/constants.rs`,
  `programs/sigma-dex/src/constants.rs`, `contracts/evm/SigmaBondingCurve.sol`,
  `contracts/evm/SigmaPool.sol`, plus `sigma-dex`'s LARGE and TIER2 tiers —
  using DECLARATION syntax only (`pub const NAME: u16 = N;` /
  `uint16 public constant NAME = N;`). Each source declares its own encoding, so
  the launchpad's GROSS creator leg and the AMMs' / EVM curve's NET leg both
  resolve to the same gross/net pair instead of one shape being assumed — which
  is the "four constants files spell the same model three ways" problem above,
  now machine-read rather than trusted to a reader. The parse is PINNED before it
  is trusted: per-venue sum identity, slice strictly inside the creator leg, and
  curve-vs-AMM agreement on each chain — the last being a real D8 pin, since a
  team wallet cannot survive graduation into a pool that splits the fee
  differently. Three engines then reconcile every surface figure against it:
  **(1) ENUMERATION** — a stated split of three or more legs must equal some
  declared venue exactly under one of the two encodings, with figures normalised
  to canonical integer-bps tokens first so `0.60%`, `60 bps` and `0.60 house`
  compare identically, and a figure introduced by `=` / `→` or followed by a
  total cue read as the total rather than the last leg; **(2) SIGMA LEG** — a
  lone figure stated for house / treasury / Sigma in trade-fee context must be a
  figure that chain's constants declare; **(3) RELATION** — the residue, for
  claims that state no figure: a determined slice noun, any intervening words,
  then a **PREPOSITION** before the house noun. Prepositions are a closed class;
  verbs are not. **That is the whole repair.**
  *The creatorless hole is closed by scoping, not by a longer window.*
  `CREATORLESS_RE` no longer runs against ±700 symmetric chars; every exemption
  (historical, creatorless, sub-rent mechanism) is now scoped to the matched
  clause's own SENTENCE, with negation scoped from sentence start to the end of
  the match — the same lesson `HISTORICAL_RE` learned, finally applied to the
  exemption sitting beside it. The ±420/240-char `NET_CONSTANT_SUM_RE`
  vocabulary exemption is GONE entirely, because arithmetic now does that job,
  and the character-level `isArithmetic` exemption was removed after it was
  measured firing **zero times across 1,426 files**.
  *Teeth, measured by the independent verification as a DELTA against the clean
  baseline of exactly 3 violations, not by reading the exit code.* **12 of 12
  verb phrasings CAUGHT**, each reported as a DESTINATION violation — *sends,
  pays, transfers, assigns, awards, allocates, books, attributes, becomes, ends
  up, accrues, folds* — and **12 of 12 of the same verbs used CORRECTLY** ("…to
  the creator's own leg") stayed SILENT. The verb genuinely stopped mattering.
  The controlled proximity pair now fires in **BOTH** `src/lib/referral.ts` AND
  `src/lib/launchpad/fees.ts:183`, the latter inside the very `nonplatform_*`
  creatorless docblock that used to launder it. On numbers, with the verifier's
  own novel figures rather than the author's fixtures: SIGMA LEG fired on
  **0.65%** ("65 bps on solana is not declared (5/50/60)") and on **0.45%** ("45
  bps on evm is not declared (40)") and stayed silent on the correct 0.60% and
  0.40%; ENUMERATION fired on **{45/10/60/15}** and **{50/10/50/20}** and stayed
  silent on the correct {40/10/60/20} and {60/10/40/20}. §8d's own self-tests
  fire on all **24 MUST_CATCH** entries (the 8 verbatim removed defects, the 12
  phrasings, and 4 wrong figures with no destination wording) and stay silent on
  all **20 MUST_NOT_CATCH** (history, negation, creatorless, sub-rent, 10 verbs
  used correctly, and every declared split in both encodings).
  *Where the teeth stop, stated plainly because the rewrite's own claim is
  broader than the measurement.* In the box-drawn fee table at the head of
  `src/lib/launchpad/fees.ts` — the single most-read fee surface in the repo —
  only **2 of 5** single-figure mutations fired: caught were `:47`
  (Solana Sigma 0.60 → 0.55%) and `:56` (EVM Sigma 0.40 → 0.30%); **SILENT were
  `:42` (Solana creator 0.50 → 0.45%), `:53` (EVM creator 0.70 → 0.80%) and
  `:68` (Solana Sigma 0.60 → 0.65%)**. Engine 1 needs three or more legs
  enumerated together and engine 2 keys on the Sigma / house noun, so a wrong
  CREATOR-leg figure stated on its own row is not caught at all. The historical
  exemption was tested and RULED OUT as the cause of the `:68` miss, so that one
  is still unexplained. "Asserts the model from the constants" is therefore true
  of Sigma-leg figures and of enumerated splits, and NOT YET of a lone
  creator-leg figure — unproven-item 28. The reverse word order ("the treasury
  receives the referral slice") is the one direction that still names verbs,
  because with house as the subject no preposition introduces the slice; it is
  stated in the section comment rather than hidden, and engines 1 and 2 cover
  that direction whenever a figure is present.
  *One lesson from building it, worth more than the gate.* The parser's first
  version matched `NAME = N` anywhere in the file and **read
  `SigmaBondingCurve`'s `REFERRAL_FEE_BPS` as 70 out of its own comment**
  (`CREATOR_FEE_BPS + REFERRAL_FEE_BPS = 70`) — the exact failure class §8d
  exists to stop, committed by §8d. The shipped parser is anchored to declaration
  syntax and THROWS on a missing declaration rather than defaulting. A second:
  the index map must be built AFTER normalisation, because normalising
  percentages to bps tokens post-flatten shifted every character offset past the
  first rewritten figure and produced nine false positives in `fees.ts` alone;
  normalisation now happens per line inside the flatten.
  *Non-vacuity, since a gate this exemption-heavy can go quiet.* 1,426 files
  scanned (floor 200); **17 stated splits and 8 Sigma-leg figures actively
  reconciled** (floor 10 on splits); 33 historical notes, 6 creatorless venues,
  1 sub-rent fold and 9 negated-or-creator-destination statements — every
  exemption exercised live except the one deleted for firing zero times. The six
  creatorless exemptions in the corpus are all legitimate and none reaches across
  a sentence: `nonplatform_evm`'s `split: { creator: 0, referral: 10, house: 40,
  lp: 0 }` reconciles against no declared venue and is correctly excused because
  the row names its own venue inside the clause that states the split, and the
  same holds for `cross_chain` and Tier 2. The corpus is still
  `src/` + `scripts/` + `prisma/schema.prisma`; `contracts/`, `programs/` and
  `test*/` remain out, and §8d says so — but with item 24's two surfaces now
  fixed (next bullet), the precondition for widening it is met, and the constants
  parser already proves those trees are reachable.
- **Item 24's two stale comments, FIXED — and a build fact worth keeping about
  comment-only edits to `.rs`.** `contracts/evm/SigmaBigRed.sol:~356` was stale
  AND INVERTED; it now states the settled model (creator 70 · LP 20 · Sigma 40,
  the slice carved from the creator's leg) and records why its own stated
  rationale was void, verified against `SigmaPool._routeFee`'s merged body where
  BOTH unpayable arms credit `creatorCut` — on a vault market that is Big Red
  itself through `creatorLegRecipient`, which
  `test_CreatorLegAccruesToVault_AndPull` already asserts against `_wholeLeg`.
  `programs/sigma-launchpad/src/state.rs:~115` now documents
  `protocol_fee_reserve` as **the treasury leg ALONE**, confirmed from the code
  rather than taken on faith: all four writers (`lib.rs:1348, 1569, 2936, 3127`)
  add exactly `treasury_cut`, `treasury_cut = legs.treasury` (`:1175, 1495, 2814,
  3022`), and `referral_cut` is transferred in real time beside `creator_cut`
  (`:1279-1302`) — so the held-vs-paid paragraph was corrected too. *The build
  fact:* that comment-only `.rs` edit **moved the launchpad bytecode**. The `.so`
  went `e321a453…` → `515116f2…` at an UNCHANGED 1,060,976 B, and `cmp -l` shows
  exactly **8 differing bytes — 4 Anchor error-site line-number constants, each
  appearing twice, each +10**, matching the net +10 lines the docblock added
  (Anchor's generated error sites embed `file!()` / `line!()`; `strings` confirms
  the doc prose itself is absent from the `.so`). The launchpad IDL moved too
  (`ce9f97ff…` → `51618446…`) because Anchor embeds doc comments, which §B
  correctly reported as "types: docs/msg-only change on `Market` — not wire". So
  a prose-only sweep in `.rs` is a fingerprint event, and the launchpad rows had
  to be re-recorded as well as the DEX rows the instruction named.
- **The fingerprint lockfile — the `sigma_dex` rows ARE now recorded, the
  reproducibility premise WAS actually proven, and §C is red anyway because the
  record was taken BEFORE the change it is supposed to pin.** This supersedes the
  "recorded in part and ON PURPOSE" bullet above, which is why that bullet now
  carries a pointer here. The standing instruction to leave the two DEX rows
  stale is DISCHARGED: the founder authorised recording them once `anchor build`
  was shown byte-reproducible, and it was shown, not assumed.
  *The premise, tested.* **Four `anchor build` runs, each with the program
  sources `touch`ed first so cargo genuinely recompiled and relinked** (the `.so`
  mtimes advanced every run, so no run was a no-op): `sigma_dex.so` came out
  **552,624 B / `6c47148c…` on all four**, matching a fifth artifact built ~90
  minutes earlier from the same committed source. Stronger, and from the other
  direction: run 3 reverted `state.rs` to HEAD and the launchpad `.so`
  **round-tripped EXACTLY** back to the previously recorded `e321a453…` with IDL
  `ce9f97ff…`. A build that returns to a known hash on reverting a change is
  reproducible in the only sense this lockfile needs. The independent
  verification then reproduced the premise a second time from its own build,
  arriving at the same hash the D8 author reported — so this row pins a
  **verified-reproducible artifact, not unexplained drift**, and unproven-item 4
  (the pre-pass `.so` hop) is no longer load-bearing on it: the single number was
  never decomposable into its two causes and no longer needs to be.
  *What was recorded, and the one thing done by hand.* `--record` was run gated
  on §A + §B both green, at which point §C was **FULLY GREEN at
  2026-10-04T08:53:59Z on all four rows**, and the `_note` was re-added by hand
  because `--record` rewrites the whole file from
  `{recordedAt, deployedCommit, programs}` and silently drops everything else —
  the hazard this section already warned about, now observed.
  *And then it went stale within minutes, which is an ORDERING failure rather
  than a measurement one.* The record was taken at 08:53:59Z against the
  **committed HEAD `224c91f7`** source; the D8 change landed in the same shared
  worktree afterwards and took `sigma_dex.so` to **557,288 B /
  `24210b0e71a63ab224c181bc9af9d3d83aa1f5e7b656385bf639b0dc402aac8a`** — about
  4,664 B of genuinely new code — so **§C now fails on exactly the two
  `sigma_dex` rows (`.so` and IDL) and all five launchpad rows pass.** Recording
  earlier was the right call on its own terms (pinning in-flight work with
  failing tests would have blessed red work, and it was a moving target besides)
  and it is still the wrong state to ship: **`npm run verify:deployed-idl-parity
  -- --record` must be re-run AFTER this round lands and the `_note` restored by
  hand, and the re-record must PRECEDE the §2.5 redeploy, not follow it.** §B
  passing on all 9/9 DEX instructions is what makes those two rows non-wire and
  therefore safe to re-record.
- **Verified — the FINAL round (2026-10-04). NOT GREEN, and both blockers are one
  step from closed.** Every figure below is from the independent verification,
  which re-ran the gates individually, rebuilt the artifacts itself, and
  mutation-tested both chains rather than accepting the authors' teeth claims.
  *Green.* `npx tsc --noEmit` clean on BOTH projects (app and
  `tsconfig.test.json`), zero output lines. `test:evm` **133 passed / 0 failed /
  0 skipped** across 9 suites, +8 over the stated 125 baseline, matching the 8
  new D8 specs. `anchor build` exit 0 with **zero** `exceeded max offset` /
  `overflows the maximum allowed frame` lines and zero error lines.
  `verify:rust-units` **103 passed / 0 failed** across five crates (44 in
  `sigma-dex`, including all 9 new `resolve_referral` units). The full firing
  suite **188 passing / 14 pending / 0 failing** on one clean run, which
  re-stamped `scripts/localnet-validated.json` as designed;
  `test:anchor:marketing-graduation` **49 passing / 2 pending / 0 failing**;
  `tests/launch-referral.ts` **31 passing / 0 failing** with all 6 section-7
  graduation specs green. `prisma validate` clean. **36 of 41 gates pass**, each
  run individually with its own exit code.
  *§A and §B.* §A green, baseline resolved in full as
  `8d86e23b65d9ae2907c00286da8bf4612a827a20` with both baseline IDLs present. §B
  **fully green on both programs, and STRONGER than the founder authorised**:
  `sigma_dex` address unchanged, **instructions 9/9 pre-existing identical with
  NOTHING ADDED**, accounts 3/3, types 7/7, events 4/4 nothing added, errors
  24/24 pre-existing identical with +2 appended (pre-existing Gold codes
  6024/6025 after the baseline's 6023), and the only note the
  informational "docs/msg-only change on `swap` — not wire";
  `sigma_launchpad` likewise fully green (17/17 instructions, 5/5 accounts, 15/15
  types, 8/8 events, 43/43 errors pre-existing identical, every addition appended
  at contiguous codes 6043-6053). No optional account was appended anywhere.
  *Artifacts, from the verification's own build.* `sigma_dex.so` **557,288 B /
  `24210b0e71a63ab224c181bc9af9d3d83aa1f5e7b656385bf639b0dc402aac8a`**;
  `sigma_launchpad.so` **1,060,976 B /
  `515116f2e49a98a7473d9939536110c835a9a7e39e15aeb57ad4e212081251d0`**.
  *RED, count 1 — and the gate is RIGHT to fire.* `verify:usd-surfaces` exits 1:
  20 of 21 §8d checks OK, the main reconciliation check failing on **exactly 3
  violations, all pre-existing and all genuinely false**, each verified against
  the declarations rather than against a report —
  `scripts/evm/harness-fee-split.mjs:634` ("The referral leg was carved out of
  house on both sides of graduation"), `:638` ("The referral was carved OUT of
  house (40 -> 30)"), and `scripts/verify-bigred.mjs:518` ("address(0) folds the
  0.10% referral leg into house, mirroring Solana"). `SigmaPool` declares
  `HOUSE_FEE_BPS = 40` and it never moved; `CREATOR_FEE_BPS` went 70 → 60; and
  `_routeFee:1057-1059` is
  `if (referrer == msg.sender || referrer == address(0)) { creatorCut +=
  referralCut; referralCut = 0; }` — both unpayable arms credit the CREATOR,
  never house. These are **copies three, four and five of the same inversion**
  item 24 fixed in `SigmaBigRed.sol`, and `.mjs` fell outside every agent's file
  scope, which is exactly why they survived. The §8d author verified by temporary
  application and restore that **these three one-line edits alone take the whole
  gate to exit 0.** Unproven-item 26.
  *RED, count 2.* `verify:deployed-idl-parity` §C on the two `sigma_dex` rows —
  the ordering failure in the lockfile bullet above.
  *Not red, and not green either — four environmental gate failures, NONE of them
  in `verify:all`:* `verify:withdrawals` (a live BSC `readContract` throws),
  `verify:network` (4 MISS: `NEXT_PUBLIC_SIGMA_PROGRAM_ID`,
  `NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID`, `NEXT_PUBLIC_BAGWORK_ESCROW_PROGRAM_ID`,
  `NEXT_PUBLIC_PREDICTION_ESCROW_PROGRAM_ID` unset), `verify:env` (the same two
  plus `NEXT_PUBLIC_PLATFORM_TREASURY` unset) and `verify:money-ready` (a usage
  error — it requires a `<chain>` argument). No `.env*` was read in any round.
  *Hygiene.* No `solana-test-validator` and no `mocha` process left, port 18899
  free, `git diff --cached` empty — **0 files staged, no `git add`, no commit, no
  push, no `npm run build`** — and every temporary mutation restored and verified
  by `sha256` (`src/lib/referral.ts`, `src/lib/launchpad/fees.ts`,
  `scripts/verify-usd-surfaces.mjs`, `programs/sigma-dex/src/lib.rs` all
  byte-identical to their pristine hashes).
  **So: DO NOT DESCRIBE THIS PASS AS GREEN.** Nothing commits until
  `verify:usd-surfaces` exits 0 on the three comment fixes and §C is re-recorded.
  No figure the chain pays is in question on either count.
- **ALL THREE deployed-program behaviour changes are INERT on devnet until the
  redeploy, and the `solana program extend` question is answered NO on the
  current ids.** The
  redeploy goes in the **§2.5 order — paperhands, marketing, DEX, launchpad**
  (`docs/MARKETING_ALLOCATION_SPEC.md` §11a), needs the funded upgrade authority,
  and is the founder's step. Until it lands, the launchpad's
  `TREASURY_FEE_BPS 50 → 60` and both of `sigma_dex`'s changes — the fold
  reversal and this round's referral resolution — are built-but-not-running:
  `deployedCommit` in the
  lockfile still pins the §A baseline `8d86e23b`, and the recorded hashes are
  BUILT artifacts, not what devnet is executing. **Order matters: re-record §C
  first, then redeploy** — a redeploy before the re-record ships bytes the
  lockfile does not name.
  *On `extend`, recorded because the premise handed to this round was wrong and
  the wrong answer costs SOL.* `docs/KEY-MIGRATION.md` §3 does say `--max-len`
  did not take effect and that on-chain programdata capacity equals the payload
  EXACTLY — but that is a record of the **2026-09-13 generation**, the six
  now-stranded ids (its own example is `sigma_launchpad_bigred`, 644,376 B
  allocated for a 644,376 B binary). The live programs are the **2026-09-29
  vanity ids** (`sigma_launchpad` `NLLtPSqZ…Sigma`, `sigma_dex`
  `dwxaow2g…Sigma`, both confirmed unchanged in this round's
  `localnet-validated.json` stamp), and `docs/deploy-vanity-devnet.md` records
  that deploy as `--max-len = .so + 250,000` **honoured on a direct deploy** —
  the lesson §3 taught, paid for at 1.2700 SOL and then applied: programdata
  **1,100,784 B** for an 850,784 B launchpad and **759,344 B** for a 509,344 B
  DEX, which is where `verify-deployed-idl-parity`'s `PROGRAMDATA` constants come
  from. Against those, this round's artifacts fit with **39,808 B of launchpad
  headroom and 202,056 B of DEX headroom**, and §C's two "fits the devnet
  programdata" rows are green. **So no `extend` is required for either program at
  these sizes.** Two caveats kept deliberately: those capacities are a DOCUMENTED
  allocation, not an observed `solana program show`, so confirm on chain before
  the upgrade — and the launchpad's 39,808 B is now tight enough that the next
  `.so` growth of any size is worth checking against it rather than assumed.
- **Still unproven after this pass — honestly.**
  1. **RESOLVED, was "SigmaPool's REALIZED split is pinned by no test".** It was
     true and it was the gap that let the defect live: `FeeSplit.t.sol` asserted
     `pool.HOUSE_FEE_BPS() == 40`, a constant the default `address(0)` path did
     not honor, so pool coverage stayed green through the whole life of the
     mis-split. Now pinned on both chains — 5 EVM specs in
     `PoolUnreferredSplit.t.sol` measuring balances on a live seeded pool, a
     realised-split assertion added beside that constant pin in
     `FeeSplit.t.sol`, 5 localnet specs in `tests/big-red.ts`, and 4 new Rust
     units. Teeth proven by mutation on each chain: folding back to house fires
     the EVM spec on the creator figure, the house figure and the sell path (in
     opposite directions by exactly the slice), and the Rust/localnet side
     catches the same inversion by name.
  2. **RESOLVED, was "`scripts/evm/harness-fee-split.mjs` contradicts itself and
     the fold reversal has made it a FAILING gate".** Both halves are fixed and
     both gates re-run green in the final verification: `harness:evm` exit 0 and
     `verify:attestation` exit 0. Recorded for the history, because the file was
     the single point that turned two gates red. *The prose was* a header
     (~:56–71) stating that `address(0)` folds the slice into the TREASURY leg
     and that the file measures "creator 60/130, lp 20/130, treasury 50/130",
     with a success banner (~:996–998) printing the same retired model, while
     the file's own assertions ~300 lines below said the opposite in capitals
     ("40/130, NOT 50/130"); `git blame` put the header at `c49fd04d2`
     (2026-09-19), outside this pass's diff, and the assertions INSIDE it. *The
     pin was* ~:683–693, `_routeFee`'s body line by line in the OLD two-arm
     shape ending `} else if (referrer == address(0)) {` / `referralCut = 0;` /
     `}`. It now pins the merged body — `if (referrer == msg.sender || referrer
     == address(0)) {`, `creatorCut += referralCut;`, `referralCut = 0;`, `}` —
     and the ⚠️ comment above it, which used to argue FOR two destinations,
     moved with it. The pin has TEETH and that is measured, not assumed:
     reverting `_routeFee` to the two-arm shape puts `harness:evm` back to exit
     1 on this very check (see the mutation evidence in the Verified bullet).
     The literal leg expectations were correct throughout and were left alone.
  3. **`BuyV2` / `SellV2` do not pin `quote_token_program`** to
     `quote_config.quote_token_program` (declared as a bare
     `Interface<TokenInterface>` with no `address =` constraint), while
     `init_quote_config`'s own docblock states the opposite rule — a CPI's
     dispatch target must be pinned by the market, never by whoever builds the
     transaction — and the graduation helper `pay_treasury_leg` does enforce it.
     Not exploitable as far as could be established: the caller-chosen program is
     also the owner-program `find_launch_referral` scans for, but the destination
     must still be a real token account of the market's quote mint owned by the
     stored partner, and the first `transfer_checked` dispatches to the chosen
     program against accounts it does not own, so the transaction fails before
     any value moves. Hardening that would make the docblock true at the type
     level; its own sequenced round, not a mid-review change.
  4. **The PRE-PASS half of the `sigma_dex.so` drift is unexplained on its own
     terms.** Narrowed to a build-environment artifact, not identified. It is now
     one of TWO causes stacked on that row — see the lockfile item, which carries
     the three-point chain.
  5. **TIER 2 is unreachable in FULL — upgraded from "the referral constant is
     unreachable", and now proven rather than inherited.** The audit's
     `TIER2_REFERRAL_FEE_BPS = 20` finding was correct and understated it. The
     only writers that give a pool non-zero reserves are `add_liquidity`, which
     `require!(pool.graduated)` (lib.rs:335), and `seed_pool`, which SETS
     `graduated` true and records a real creator (lib.rs:987/997). So a
     permissionless pool keeps zero reserves forever and `swap` refuses it with
     `EmptyPool` (lib.rs:575): Tier 2's entire 0.70% split — and with it the
     whole `!has_creator` branch — cannot be reached by any transaction.
     Re-derived independently this round and demonstrated on localnet
     (`NotGraduated` on `add_liquidity`, `EmptyPool` on `swap`), which is why the
     creatorless spec asserts the UNREACHABILITY and the fold itself is pinned by
     a Rust unit rather than by a swap the program cannot accept. Safe in
     direction, but the constants describe revenue sharing that cannot happen.
     **Founder call, not acted on:** delete the Tier 2 split, or give a
     permissionless pool a seeding path — which would then need the creatorless
     House sweep covered by an on-chain spec rather than a unit test. The
     localnet spec deliberately pins the two facts that make the unreachability
     true, so if either moves the test says so. Re-derived again in the final
     round, and with one consequence newly stated: the mirror of this tier,
     `nonplatform_solana`, is the one client row with no reachable chain
     counterpart, and the DEX screener renders it with `hasReferrer: true`
     (`DexScreener.tsx:1705`), so an external Solana pair's popover today shows
     "Referral 0.20% / Sigma 0.50%" for a split no transaction can execute. That
     is not a chain mismatch — it is a client row describing a dead venue — but
     it is the one place where making the venue LIVE would make the render wrong,
     and it is half of item 19.
  6. **`/api/launchpad/evm/record` stores `body.referralWallet` un-normalized**,
     while `contractAddress` and `creatorAddress` are lowercased on the two lines
     below it precisely because the wallet registry canonicalizes EVM addresses
     lowercase and Postgres unique indexes are case-sensitive. A checksummed
     referral wallet will persist mixed-case and miss a lowercase lookup. One
     line, guarded to EVM so a case-significant base58 value is never folded.
     Re-confirmed in the final round with line numbers, and flagged there as
     "this is the branch that ships the feature it concerns": assigned at :283,
     written at :389, with `contractAddress`/`creatorAddress` lowercased at
     :289-290 and the comment three lines above explaining exactly why that
     matters. Better than the one-line guard: route it through the same
     `canonicalAddress()` the registry uses, so there is one rule rather than two.
  7. **The D9 ordering residual** (step 3c before step 4, above) is recorded, not
     resolved: binding or advisory is a founder call, and binding means the check
     must precede the chain call or become a server-signed attestation the
     program verifies.
  8. **RESOLVED, was "`scripts/localnet-validated.json` IS NOW STALE and its
     gate cannot see that".** The stale stamp was **177 passing / 14 pending at
     `2026-10-04T02:03:00Z`**, taken against PRE-FIX DEX bytecode and before
     `tests/gold.ts` started failing; every partial run since correctly reported
     "partial run — NOT stamping" and left it alone, and a failing firing suite
     cannot stamp at all. Each green full run re-stamps it itself; the stamp on
     disk now is the one the FINAL round's run wrote:
     **`validatedAt` 2026-10-04T07:49:52Z** (from 06:17:36Z, which was from
     05:31:18Z, itself from 05:14:01Z — each hop a green full run re-stamping
     itself), `fullSuite` true, `firingSuites` true, **passingSpecs 182
     / pendingSpecs 14**, all 7 program ids unchanged (`sigma_launchpad`
     `NLLtPSqZ…`, `sigma_dex` `dwxaow2g…`, `bounty_escrow` `j52Cv4TV…`,
     `prediction_escrow` `j5SSaPBr…`, `sigma_marketing` `Aj6URzsS…`,
     `sigma_paperhands` `NJYbRMya…`, `sigma_gold` `9evqbGZ8…`) — and it was
     taken against the `anchor build` of that same
     session, i.e. post-fix DEX bytecode, which is precisely what the staleness
     concern was about. `verify:localnet-freshness` re-run after the stamp moved:
     exit 0. The file is MODIFIED in the worktree and was written by the harness,
     not by hand. **The gate's underlying weakness is NOT resolved and must not
     be read as fixed by this:** it compares PROGRAM IDS only and says so in its
     own output ("A green run means a full localnet suite certified THESE IDS. It
     says nothing about source changed since"), so it would have passed over the
     stale stamp indefinitely. Only the stamp was refreshed; the gate still
     cannot detect the next staleness.
  9. **Nothing was committed or staged.** Still true after the D8 round, verified
     independently: `git diff --cached` empty, **0 files staged**, no `git add`,
     no commit, no push, no `npm run build`, and HEAD unmoved — the commit is the
     lead's with explicit paths. **`test/evm/ReferralSurvivesGraduation.t.sol` is
     UNTRACKED and carries the founder's required "survives graduation" spec on
     the EVM side, so it must be named explicitly or the proof is not in the
     commit**; `node_modules` is untracked here too, which is exactly why
     `git add -A` / `git add .` must not be used. The paths, as handed over:
     `contracts/evm/SigmaBigRed.sol`, `contracts/evm/SigmaPool.sol`,
     `programs/sigma-dex/src/constants.rs`, `programs/sigma-dex/src/lib.rs`,
     `programs/sigma-launchpad/src/state.rs`, `scripts/verify-usd-surfaces.mjs`,
     `scripts/deployed-program-fingerprints.json`,
     `scripts/localnet-validated.json`, `test/evm/PoolUnreferredSplit.t.sol`,
     `test/evm/SigmaGold.t.sol`, `test/evm/ReferralSurvivesGraduation.t.sol`,
     `tests/big-red.ts`, `tests/launch-referral.ts`,
     `docs/TOKEN_CONTRACTS_SPEC.md` — plus the three item-26 comment fixes and
     the §C re-record, both of which must land BEFORE the commit, not after.
     *The earlier round's count, for the history.* **52 modified + 5 untracked**
     after the
     sweep (up from the 37 + 5, 36 + 5, 32 + 5 and 28 + 4 the previous rounds
     recorded, as the re-pinned test files, the client fix, the 20-file prose and
     gate sweep and the doc work landed), HEAD unmoved
     at `6a42d675`, `git diff --cached` empty, `node_modules` a symlink unknown
     to git — the blanket-add hazard is live, so the commit must use explicit
     paths — no `.env*` touched, no validator left running and port 18899 free.
  10. **Prose surfaces that teach the retired fold — the two previously-open
     ones are CLOSED, and this item's own "cleared" list contained one FALSE
     entry.** *Cleared and verified:* `scripts/evm/harness-fee-split.mjs`'s
     header and success banner (item 2, gate green),
     `scripts/evm/deploy-pool.ts:109`'s operator-facing "no referrer → folds to
     house (0.50%) · self-referral → back to creator (0.70%)",
     `scripts/verify-fee-invariants.ts:205`'s prose,
     `contracts/evm/SigmaGoldToken.sol:29`, and now `tests/gold.ts:1122`, whose
     comment reads "`compute_fees` folded an absent referrer's 10 bps to HOUSE …
     It folds to the creator leg now" — the retired behaviour recorded as
     history rather than taught as current. The client surfaces backed by
     `src/lib/launchpad/fees.ts` were never merely prose and were BEHAVIOUR;
     they are fixed, see item 14.
     ⚠️ **`scripts/evm/deploy-launchpad.ts:166` WAS LISTED HERE AS CLEARED AND
     IT IS NOT.** It was cleared of the fold PROSE only; the arithmetic on that
     very line, and on :163, is wrong today and is worse than the prose was.
     Do not read this list as covering it — item 16. The lesson is specific:
     "cleared" was recorded by reading the sentence, and the defect is in the
     interpolated expressions beside it, which only show up when executed.
     Three further live sites teaching the fold were found outside this item's
     sweep (item 18, now fixed) — **and then 24 more beyond those**, by the
     behaviour-led sweep, which is the final word on this item's method: a
     "cleared" list built by reading sentences will always be an undercount. 27
     surfaces were fixed in total; two more were missed even by that sweep and
     are items 22 and 23.
  11. **STILL OPEN on one word. ADJUDICATED A SECOND TIME AND RULED THE SAME
     WAY: the item does NOT close in the comment's favour.** The ruling and its
     ground, stated before the history. *The ruling:* the comment's claim of an
     UNDERFLOW is false on the counterfactual the comment itself describes, so
     the one word stands uncorrected and the item stays open. *The ground, read
     this round from the two bodies rather than from either report:*
     `buy`/`sell` call `_routeFee(fee, referrer)` and THEN
     `_takeBackGoldLeg(fee, referrer)` (`SigmaPool.sol:474` then `:479`, and the
     same pairing on the sell path). `_goldWaived` waives only
     `CREATOR_FEE_BPS + REFERRAL_FEE_BPS` — the hour never touches the house
     leg — so `_routeFee` credits `claimable[treasury]` its own 40 bps of that
     same fee a few lines earlier, and `claimable` is a running balance that
     only accumulates. A stale `treasury` arm would then debit 10 bps against a
     balance just credited 40 bps of the same fee: **40 > 10 at every amount,
     and it cannot underflow.** *Why no new evidence moved it:* neither report
     in this round re-ran either mutation at this coupling, or mentioned it at
     all — the client fix touched no `.sol` file — so there is no new experiment
     to weigh, and the only new input is the direct reading above, which agrees
     with the previous adjudication. *What WOULD settle it the other way:* a
     Mutation-A run (new splitter, this arm alone reverted to `treasury`) that
     actually produces `panic: 0x11`. Two rounds have now offered Mutation-B
     panics in its place; a third should not be spent re-running B. The ⚠️ block
     above
     `_takeBackGoldLeg` says a stale `treasury` arm "would underflow a house
     balance that was never credited the slice, reverting every unreferred swap
     in a Gold hour". The coupling is real and worth the warning, but on that
     exact counterfactual — the new splitter, this arm alone reverted — house is
     credited its own 40 bps before the 10 bps debit and 40 > 10 at every amount,
     so it cannot underflow; the failure is a silent mis-split. The final
     verification report proposed closing this item IN THE COMMENT'S FAVOUR on
     the strength of two `panic: arithmetic underflow or overflow (0x11)`
     failures (`test_Pool_FollowsSetGoldHour`,
     `test_Pool_InsideHour_WaivesTheLeg_BothDirections`). Those panics are real,
     but they came from mutating `_routeFee`, not this arm — the opposite
     experiment, with the opposite credit/debit asymmetry. See "TWO different
     mutations" in the fold item, which records both in full. The fix is still
     one word in a comment whose whole purpose is to stop someone reverting the
     arm; what the comment should say is that the splitter and the take-back must
     move TOGETHER, which both mutations prove and neither contradicts.
  12. **A blind spot in `scripts/verify-test-constants.ts`, found while
     satisfying it.** It matches
     `/^const ([A-Z][A-Z0-9_]*)\s*=\s*([0-9_]+)\s*;(.*)$/` — anchored at column
     zero with a decimal-only literal — so any ALL-CAPS mirror that is indented
     (inside a `describe`) or written as a BigInt (`40n`) is invisible to it and
     escapes the "nothing is unclassified" rule the gate exists to enforce. The
     new DEX test constants are both. They carry `// mirrors sigma-dex::NAME`
     annotations anyway so they are correct if the regex is ever widened, and
     `CREATOR_LEG_BPS` is derived from the two constants it is made of rather
     than typed as a third 50. Reported, not fixed: widening that regex is its
     own round and would likely surface other files.
  13. **Open founder call made newly visible by the fold reversal — should the
     Gold hour waive the creator's WHOLE leg?** Today it waives only
     `split.creator` (40 bps), so with no team wallet the undelegated 10 reaches
     the holders' vault instead of the trader. Waiving all of `fees.creator`
     would make the unreferred and self-referral paths cheaper for the trader
     than a genuinely delegated one (80 vs 90 bps), which is the exact gaming the
     waiver cap was added to prevent — so it was deliberately left alone. The
     question simply did not exist before the fold moved, which is why it is
     recorded here rather than in §9.
  14. **FIXED, was "⚠️ THE CLIENT FEE TABLE STILL IMPLEMENTS THE RETIRED FOLD,
     ON BOTH CHAINS … behind a GREEN gate".** Both DEX tiers now carry
     `referralInsideCreator` with their creator legs restated GROSS, the
     `verify:fees` witness that REQUIRED the defect is inverted and anchored to
     the program's own constants, and §1b's hardcoded tier list — which actively
     FORBADE the correct state — is a derived predicate. `dex_evm` unreferred
     renders **70/0/40/20** and `dex_standard` unreferred **50/0/60/20**, both
     matching what the contract and the program pay; the full before/after
     probe of all eight tiers in both referrer states, the data-not-code
     reasoning, the gross-restatement trap and the two-directional teeth are in
     "The client fee table, corrected — and the GREEN GATE that was pinning the
     defect" above. The figures this item used to carry (`dex_evm` 60/0/50/20,
     `dex_standard` 40/0/70/20) are the BEFORE column there.
     **Two things this item got wrong are worth keeping, because both are about
     how a defect hides.** (i) Its prescribed fix — item 14(a), "give
     `dex_evm` and `dex_standard` `referralInsideCreator: true`" — was NOT
     sufficient: the old rows stated the creator leg net, so the flag alone
     renders `dex_evm` unreferred at creator 60 / house 40, **sum 120**. A
     plausible-looking short breakdown would have shipped. (ii) Its closing
     advice said to re-run `verify:usd-surfaces` because "§8b pins literal
     substrings in the `TerminalTokenRow` block" — that gate was re-run and
     stayed green, and §8b was then shown by mutation NOT to pin those bullets
     positionally. §8b has since been rewritten and NOW pins them — 6 of 6
     mutations caught — and the rewrite found two further stale bullets this item
     never saw; see item 17, where the overstatement is also corrected.
     What this item got right and should not be forgotten: it named the green
     gate as the reason five rounds missed the defect, and that is exactly what
     happened a second time with `verify:referral` (item 15).
     The three dependent parts this item prescribed all landed in the same
     change — the tier data, the `verify:fees` witness, and the two comments at
     `TokenTradingView.tsx:1742` and `TerminalTokenRow.tsx:2105` that accurately
     described the stale code and stopped being true the moment the data moved.
     The copy consequence it flagged for the founder is now LIVE rather than
     hypothetical and is item 19; the naming bullet above, whose reasoning it
     said could not co-exist with the fix, has been corrected rather than left
     to contradict it.
  15. **RESOLVED, was "⚠️ BLOCKER FOR `verify:all` —
     `scripts/referral-program-check.ts` IS A SECOND GATE ASSERTING THE RETIRED
     FOLD, AND IT IS RED".** Gate 11 of 40 is green and `verify:all` exits 0.
     Kept in full because the diagnosis changed on contact and the corrected one
     is the reusable part. *What it actually was:* lines 224-232 asserted
     `belowNoRef.recipients.house === 70`, and a live probe of the module shows
     `dex_standard` unreferred returns `{creator: 50, referral: 0, house: 60, lp:
     20}` — so **70 was UNREACHABLE in every state, making this a permanently
     failing gate rather than a weak one.** Also learned in the measuring: piping
     the gate to `tail` masks its exit code, so it reads as 0; it must be run
     unpiped.
     *How it was fixed, which is more than the one line this item predicted.*
     The assertion was inverted and **every figure is now read from `FEE_TIERS`**
     rather than typed — the old block typed 70 / 125 / 30 / 5 as literals,
     including a "125" that was never `dex_standard`'s 130. The load-bearing
     assertion is deliberately an **equality across two breakdowns**: house must
     equal the tier constant AND be identical referred vs unreferred, because
     each half ALONE is satisfiable by the retired model. Three further stale
     surfaces in the same file went with it: the §4 heading that printed
     "[volume side · 0.15%]" directly above eight ticks proving 0.10% (now
     interpolated from the constant), the table row labelled "NO referrer
     (folds→house)", and the "total drops 125→30" line with its typed 30 / 5.
     Teeth proven by mutation: dropping `referralInsideCreator` from
     `dex_standard` fires 3 assertions including "house was 60 referred / 70
     unreferred against a constant of 60".
  16. **⚠️ STILL OPEN, NARROWED AND NOW WORSE IN ONE SPECIFIC WAY: the
     `scripts/evm/deploy-launchpad.ts` banner's ARITHMETIC IS FIXED, it is PINNED
     BY NOTHING, AND THE FILE NOW CLAIMS IT IS PINNED.** *The content half is
     closed.* The two lines did print false arithmetic to an operator at the
     irreversible deploy step — :163 rendered "fee split creator 70 / lp 20 /
     referral 10 / treasury 40 bps = 130", **four addends summing to 140 against
     its own "= 130"**, the slice counted twice; :166 rendered "the creator keeps
     their full **80**" (`SPLIT.creator + SPLIT.referral`), a leg no contract
     pays in any referrer state. Both were rebuilt into `deploy-pool.ts`'s
     repaired three-leg form and the rendered output was verified to sum to 130.
     *The coverage half is open, and it is the part that matters.* The final
     verification re-introduced the exact defect in its exact shipped shape —
     interpolated from the tier, not typed — and **`verify:usd-surfaces`,
     `verify:fees`, `verify:curve-parity`, `verify:referral`, `harness:evm` and
     `verify:client-ordinals` all exited 0.** Meanwhile the comment written above
     the fix, at `:175-177`, asserts: "§8c proves the figures are INTERPOLATED
     rather than typed; it cannot check that the sentence built from them is
     true, so the shape is fixed here and §8d (verify-usd-surfaces) now pins the
     arithmetic." **The first clause is right and the last is false** — §8d looks
     for fold claims and never for a sum. This is a false coverage claim about
     the one surface an operator reads while holding the private key, and it is
     exactly how this defect returns: the next reader trusts the comment. It is
     also the live instance of the lesson in "The gate pattern" above.
     *The fix: delete the false clause, or make it true, and making it true is
     cheap.* It belongs in §8c, which already globs every `deploy-*.ts` (floor
     3): for each rendered fee-split line, parse the bps integers out of the
     emitted string and assert they sum to the stated total. A few lines, it
     covers `deploy-pool.ts` and every future deploy script by the glob §8c
     already has, and it catches the whole family — a wrong addend, a
     double-counted slice, a stale total — rather than this one sentence. Add the
     140-summing line as its known-bad self-test input, the way §8a and §8c
     already prove themselves. Note why this gap is structural: §8c checks the
     SHAPE (derived vs typed) and so PASSES a false sentence built out of correct
     constants.
  17. **RESOLVED, was "A GATE TWO PLACES CITE AS COVERING THE
     `TerminalTokenRow` FEE BULLETS DOES NOT COVER THEM — PROVEN BY MUTATION".**
     §8b is rewritten and now has teeth proven from the other side: **6 of 6
     mutations caught, each on two independent checks**, including the exact case
     that was green last round (0.40 house → 0.50 house, which now fails both
     "cites the house leg from `dex_evm` (0.40 house)" and "every fee figure in it
     belongs to `dex_evm` (stray 0.50)"). 37 checks, each bullet bound to its
     tier by venue marker, asserting BOTH directions plus a **closed figure set**
     per bullet — the closed set is what a presence check can never have, because
     a presence check has no opinion about a figure that is merely WRONG.
     *And the rewrite immediately found two stale bullets no round had flagged.*
     The two DEX bullets stated the creator leg NET with the slice as a FOURTH
     addend (0.60 / 0.40) while the two bonding bullets beside them stated the
     same model's creator leg GROSS (0.70 / 0.50) with the slice declared inside.
     All four tiers carry `referralInsideCreator`; **both shapes sum to 130**,
     which is exactly why no arithmetic or sum check could ever have seen it.
     Both are now GROSS. The original diagnosis is kept below because the cause
     generalises — and because the same two sentences of false coverage have now
     recurred verbatim in item 16.
     *The original finding, for the record.* The comment at
     `src/components/launchpad/TerminalTokenRow.tsx:443-445` says
     "verify-usd-surfaces §8b now reads this block RAW and pins it to the tier
     table, because §7/§7b strip comments and cannot see it", and item 14 above
     repeated it. §8b (`scripts/verify-usd-surfaces.mjs:1229-1262`) in fact pins
     only three substrings, through `rowRaw.includes()`: "0.70 creator",
     "0.40 house" and "0.60 house". **"0.40 house" occurs at BOTH line 439 and
     line 441, and "0.60 house" at both 436 and 443** — so a wrong figure in one
     bullet passes as long as the right figure survives in another. Measured:
     changing line 441's `dex_evm` bullet from "0.40 house" to "0.50 house" left
     `verify:usd-surfaces` GREEN (exit 0); changing the single-occurrence
     "0.70 creator" at 438 to "0.75 creator" DID fire ("FAIL the ROBINHOOD
     bullets cite fees.ts's creator leg (0.70)"), which isolates the weakness
     precisely. **The two DEX bullets' creator figures are pinned by nothing at
     all.** Both mutations were restored bit-identical
     (`sha256 3769c25a6302bc44147f0cdbd14de2cd364e02999f4bbc013c6e6e4db7ebd348`)
     and both gates reconfirmed green.
     *The fix, as prescribed and as carried out.* §8b now parses the bullets
     positionally and compares each bullet's own figures against the tier it
     names, extended to the two DEX bullets' creator legs, and the component
     comment's overstatement is corrected. The reason the overstatement mattered
     is the durable part: **as written, those two sentences invited the next
     reader to trust coverage that was not there, which is how the original fold
     survived behind a green gate in the first place** — and item 16 is the same
     sentence, written in this round, still open.
  18. **RESOLVED, was "Three live sites still teach the retired fold, one of
     them in the file that BUILDS the swap instruction, and no gate reads any of
     them".** All three are fixed, inside the 27-surface sweep above — which also
     establishes that **this item's own closing claim was wrong**: it said "a
     sweep outside `programs/` and `contracts/` found only these three live", and
     the behaviour-led sweep found 24 more in exactly that territory. The
     original text is kept because the three sites are a good sample of the class
     and because the undercount is the point of "The gate pattern".
     (a) `src/lib/solana/useSigmaDex.ts:208` — the JSDoc on the `referrer`
     option itself: "Omit → folds to House on-chain." False; omitting the account
     yields `Referrer::None` and `compute_fees` step 1 folds it to the CREATOR on
     every reachable pool (house is a fold destination only under
     `!has_creator`, i.e. the unreachable Tier 2). (b) the same file at :340-341
     — "Self-referral folds to House on-chain … but don't rely on that — pass
     null explicitly": the BEHAVIOUR is right (null is equivalent) but
     `Referrer::SelfReferral` folds to the creator, so the stated reason is the
     retired model. (c) `src/lib/referralProgram.ts:256-259` — "Contrast the
     *unreferred* case BELOW the ceiling, where the 10 bps does fold to House
     (`computeTradeFeesForTier` in fees.ts)": false of `fees.ts` now and false of
     the chain before. These are the same class as the two comments the client
     fix corrected, in files that were outside the fix's list and that item 14
     did not name. *The fix:* (a) → the slice stays with the CREATOR
     (`Referrer::None` folds into the creator's leg, never into Sigma's); (b)
     keep passing null and say WHY — a self-referral folds back to the creator,
     so the trader gains nothing; (c) delete the contrast or invert it (below the
     ceiling the slice stays with the creator, Sigma is 60 either way, and the
     ceiling case differs because the whole schedule drops to 30 bps). A sweep
     outside `programs/` and `contracts/` found only these three live:
     `scripts/launchpad-e2e.ts:435-460` is the genuinely-still-correct sub-rent
     fold (`fold_sub_rent_fees`), explicitly distinguished from the three-state
     enum, and `tests/gold.ts:1122` is now corrected (item 10).
  19. **FOUNDER CALL, NOW LIVE: two surfaces quote the same graduated token
     differently, and the one most people see quotes a payment that usually is
     not happening.** `TokenTradingView` passes `hasReferrer: false` — correct,
     it reports what was actually paid on 24h volume — and renders Creator
     0.50% / Sigma 0.60%. `TerminalTokenRow:477` and `DexScreener:1705` pass
     `hasReferrer: true` and render Creator 0.40% / Team wallet 0.10% / Sigma
     0.60% for the SAME token. Both are internally consistent, both sum to
     1.30%, and Sigma's leg no longer moves either way — the original defect
     really is gone. But because the label ternary reads the flag
     (`TerminalTokenRow:2125`), a graduated pool whose creator has named nobody
     now shows a **"Team wallet 0.10%" row for a wallet that does not exist**,
     where it used to say "Referral". The same `hasReferrer: true` makes an
     external Solana pair's popover render `nonplatform_solana` as "Referral
     0.20% / Sigma 0.50%" — a split that cannot execute at all (unproven-item 5).
     *The call:* either the quick-trade and screener popovers use
     `hasReferrer: false` like the trading view, so an undelegated pool shows the
     creator's whole leg and no phantom row; or the "Team wallet" row is
     suppressed when the pool has no partner; or the wording distinguishes a
     per-trade AMM attribution from the launch-time delegation the create form
     sells (`LaunchCreateInline:3289`, with `useSigma.ts:1886` warning it "cannot
     be changed later"). *Separately, and smaller:* `DEX_CREATOR_FEE_LABEL` (now
     "0.50%", derived from `dex_standard`) is a Solana-only constant, and
     `DashboardPanels.tsx:1433/1507` prints it as the creator's own DEX earnings
     on EVERY chain — a Robinhood creator earns 0.70% there. Pre-existing, the
     same chain-blindness that justified creating the `dex_evm` tier; there is no
     `dexTierFor(chain)` sibling to `bondingTierFor`, and adding one with the
     token's chain threaded through closes the last place a flat Solana fee
     constant describes a Robinhood creator's own money.
  20. **RESOLVED, was "⚠️ OPEN — THE CLASS-ENDING GATE BETS ON WHICH VERB THE
     NEXT WRITER REACHES FOR, WHICH IS THE FAILURE MODE IT WAS BUILT TO END."**
     §8d was rewritten to assert the fee model from the contracts' own declared
     constants, and it **stopped enumerating verbs** — the "better" fix this item
     prescribed. Re-measured by the independent verification as a delta against a
     clean baseline: **all 12 phrasings below now FAIL, each as a DESTINATION
     violation, and all 12 of the same verbs used CORRECTLY stay silent.** The
     12-probe battery is a `MUST_CATCH` block, as prescribed, inside 24
     MUST_CATCH / 20 MUST_NOT_CATCH self-tests. See "§8d, rewritten to assert the
     fee model from the contracts' own constants" above; what it does NOT yet
     reach is a lone creator-leg FIGURE, which is item 28 rather than this item.
     *The original finding, kept because the baseline is what makes the repair
     measurable.* §8d
     (`scripts/verify-usd-surfaces.mjs:2027`) flattens 1,426 files and flags any
     sentence routing the slice to house or treasury unless it is marked
     historical, names a creatorless venue, is the sub-rent fold, is a
     net-constant sum, or names the creator as destination. The final
     verification mutated **12 alternate phrasings of the identical retired-fold
     claim** into `src/lib/referral.ts`; **11 passed.** Missed: *sends, pays,
     transfers, assigns, awards, allocates, books, attributes, becomes, ends
     up* — plus *accrues* in verb-first order, the very verb the gate's own
     comment says it added after a measured miss. Caught: only *folds* (and
     *goes* / *accrues* in slice-first order).
     *The cause is structural, not a missing word.* `FOLD_RE[0]` requires the
     slice to appear BEFORE the verb, and `FOLD_RE[1]`, the verb-first path,
     carries only `folds|routes|sweeps|diverts`. So plain active voice
     ("`compute_fees` credits the referral slice to the house") and plain passive
     voice ("the referral slice is sent to the house") both clear it, as do bare
     and plural forms ("those 10 bps **go** to the house" — the list has
     `goes|went`, not `go`).
     *Currently LATENT, which matters for triage:* re-running §8d's own structure
     with the hole closed over all 1,425 corpus files found **0 live exploits**,
     so nothing in the tree is wrong today. But this gate is the only thing
     standing between the repo and a sixth round of this defect, and it is porous
     to the most natural way to write the sentence.
     *The fix.* Give `FOLD_RE[1]` the same verb list as `FOLD_RE[0]` instead of
     four verbs, and widen both to bare, plural and passive forms
     (`send|sent`, `pay|paid`, `transfer|transferred`, `assign`, `allocate`,
     `award`, `book`, `attribute`, `become`, `end up`, `go`, `credit`, `keep`,
     `collect`). **Better: stop enumerating verbs at all** — match
     slice-token … (any ≤6 words) … Sigma-token in EITHER order within one
     clause, and let the five existing exemptions carry the false-positive load.
     That inverts the polarity the same way §8a's own comment records having had
     to learn, and §8a's allowlist shows the cost is one line per legitimate
     case. Then re-run the 12-probe battery as a `MUST_CATCH` block so the next
     round cannot silently re-narrow it.
  21. **RESOLVED, was "⚠️ OPEN — §8d's CREATORLESS EXEMPTION LAUNDERS LIVE FOLD
     CLAIMS BY PROXIMITY, AND IT BLINDS THE GATE WORST IN EXACTLY THE FILES THAT
     MATTER MOST."** Fixed the way this item prescribed: **every exemption —
     historical, creatorless and sub-rent — is now scoped to the matched clause's
     own SENTENCE**, with negation scoped from sentence start to the end of the
     match, and the ±420/240-char `NET_CONSTANT_SUM_RE` vocabulary exemption
     deleted outright because arithmetic now does that job. The controlled pair
     below was added as the `MUST_CATCH` entry this item asked for and **fires in
     BOTH files** — re-measured independently, including at
     `src/lib/launchpad/fees.ts:183`, inside the `nonplatform_*` docblock that
     used to launder it. The predicted false positives did not materialise: six
     creatorless exemptions fire in the corpus, all legitimate, none reaching
     across a sentence. *The original finding, for the record.* Proven by a
     controlled pair: the identical sentence "An unreferred
     swap folds the referral slice to the house leg." makes `verify:usd-surfaces`
     **exit 1** when inserted into `src/lib/referral.ts` and **exit 0** when
     inserted into `src/lib/launchpad/fees.ts` at line 889. `CREATORLESS_RE` is
     tested against a **±700-char SYMMETRIC window**, so any mention of
     `nonplatform` / Tier 2 / `Pubkey::default` within 700 characters excuses a
     claim about a creator-BEARING venue. Measured blind coverage: **34% of
     `fees.ts`** (~18.4k of 54k flattened chars, 35 markers), 15% of
     `verify-fee-invariants.ts`, 9% each of `TerminalTokenRow.tsx`,
     `dexPrograms.ts` and `referralProgram.ts`; **39 corpus files have blind
     regions**, concentrated in the fee-bearing set.
     *Why this one is galling rather than merely open:* it is the same
     laundering-by-proximity failure the gate narrowed its HISTORICAL window from
     ±420 chars to SAME-SENTENCE to defeat, after three separate reintroductions
     were laundered by unrelated ⚠️ notes elsewhere in the same docblock. **The
     lesson was learned for one exemption in this very file and left unapplied to
     the one sitting beside it.**
     *The fix.* Scope `CREATORLESS_RE` the way `HISTORICAL_RE` is scoped — to the
     matched clause, or at most the same sentence — so a creatorless venue
     excuses only a sentence that actually names one. The stated reason for the
     wide window (`fees.ts`'s `referralInsideCreator` docblock explains the
     absent-flag case several sentences before naming its tiers) is worth
     re-measuring rather than assuming; if narrowing produces false positives,
     fix them the way this pass already fixed two, by moving the venue name into
     the sentence that depends on it. Then add the controlled pair above as a
     `MUST_CATCH` entry: identical sentence, two files, **both must fire**.
  22. **⚠️ OPEN — MISSED BY THE SWEEP: `src/lib/launchpad/fees.ts:889`, in the
     file this pass treated as "CORRECT and proven".** The exported interface
     `TradeFeeBreakdown` documents its `hasReferrer` field as "*Whether a
     referral share was carved out (vs. folded into the House).*" On all four
     creator-bearing tiers — `bonding`, `bonding_evm`, `dex_standard`,
     `dex_evm`, i.e. every venue with a creator — `hasReferrer: false` means the
     slice **STAYS WITH THE CREATOR**, not that it folds to the House; the fold
     is true only for `nonplatform_*`. **The file contradicts itself twice within
     fifty lines:** the `ComputeTradeFeesOptions` docstring twelve lines below at
     :897-905 states it correctly ("a team wallet is named, so the slice comes out
     of the creator's leg instead of staying with them. The House is the same
     either…"), and the implementation at :939-949 branches on
     `referralInsideCreator` exactly as the settled model requires. This surface
     appears in **none** of the sweep's four categories.
     *It is also the surface that demonstrates both §8d holes at once*, verified
     separately: the abbreviation period in "vs." terminates `FOLD_RE`'s `[^.;]`
     clause scan, and even with that removed the ±700-char creatorless window
     excuses it (`nonplatform_*` appears at :863 and :903).
     *The fix:* rewrite the parenthetical to the settled model — e.g. "Whether a
     referral share was carved out of the creator's leg (vs. kept by the
     creator — or, on a creatorless `nonplatform_*` tier, folded to the House)."
     It is a docstring on an exported type: no behaviour changes and no gate
     figure moves. Worth doing in the same edit as items 20 and 21.
  23. **⚠️ OPEN — MISSED BY THE SWEEP, AND A DIFFERENT CLASS: a stale RATE rather
     than a stale DESTINATION. `scripts/launchpad-e2e.ts:128`** states "the
     STANDARD referral on a 0.5 SOL buy (**15 bps = 750k lamports**) is below the
     ~890k rent-min". The standard referral is **10 bps**: on 0.5 SOL that is
     **500,000** lamports, not 750,000. The same file contradicts itself four
     lines later — its own ⚠️ note at :134-139 reads "creator 50 -> 40 funds the
     10 bps referral" with `STD = { total: 130, creator: 40, referral: 10, house:
     60, lp: 20 }`. **The conclusion survives** (500k is still under the ~890k
     rent floor, so the pre-funding rationale holds), which is exactly why five
     rounds missed it: the sentence is still persuasive and only the number is
     dead. Nothing can catch it today — §8d looks only for fold claims and has no
     opinion about a stale rate, and `launchpad-e2e.ts` is not in `verify:all`
     because it needs a live validator. The sweep's inventory lists this file
     twice (:140 `STD` as correct, :437-460 §8b as legitimate) and never :128.
     *The fix:* interpolate rather than retype — `(${STD.referral} bps =
     ${feeOf(sol(0.5), STD.referral)} lamports)`; both helpers are defined two
     lines below, so the figure then cannot disagree with the tier the rest of
     the file asserts against. **The general point is the item:** a stale RATE is
     a whole class §8d does not address at all, and the cheapest coverage is a
     gate that reconciles every referral bps/percentage figure in prose against
     `FEE_TIERS` — which is how this one was found.
  24. **RESOLVED, was "⚠️ OPEN AND DELIBERATELY UNTOUCHED — two stale comments
     in file types the sweep was forbidden to edit (`.rs`, `.sol`)."** Both are
     fixed, each verified against the code rather than against this item's
     description of it — see "Item 24's two stale comments, FIXED" above, which
     also records that the comment-only `.rs` edit moved the launchpad `.so` by
     exactly 8 bytes (Anchor error-site line numbers) and its IDL as well, so a
     prose sweep in `.rs` is a fingerprint event. **The precondition this item
     named is therefore met: §8d's corpus can now be widened to `contracts/` and
     `programs/` without being red on arrival** — do it with the
     `FeeSplit.t.sol:369` marker caveat below, re-measured rather than assumed.
     What the fixes did NOT reach is the same inversion in `.mjs`, which the
     rewritten §8d found in three more copies and which is now the pass's
     blocker (item 26). *The original finding.* Both confirmed independently,
     both prose-only, NO behaviour wrong.
     (a) `contracts/evm/SigmaBigRed.sol:356-364` is stale **and INVERTED**: "the
     0.10% leg folds to house, exactly as it does on Solana … Passing
     `address(0)` is what actually sends it to house; the alternative would
     quietly pay the vault 10 bps more." `SigmaPool._routeFee:884` is
     `if (referrer == msg.sender || referrer == address(0)) { creatorCut +=
     referralCut; referralCut = 0; }` — **both arms credit the creator**, which
     on a vault market is Big Red itself via `creatorLegRecipient`. So
     `address(0)` and Big Red's own address land in the SAME place and the stated
     rationale is void; the same comment block already half-contradicts itself by
     noting `_routeFee` "now returns that leg to the CREATOR", and
     `test/evm/SigmaBigRed.t.sol:225` already contradicts it outright by
     asserting the vault takes the WHOLE 70 on an `address(0)` buy. *Lowest-risk
     fix:* say both arms fold to the creator, and that `address(0)` is chosen for
     clarity, not for destination.
     (b) `programs/sigma-launchpad/src/state.rs:115` documents
     `protocol_fee_reserve` as "The referral + treasury legs, accrued across
     bonding and NOT paid out". It holds the **treasury leg ALONE**:
     `split_trade_fee:147-150` computes `treasury = fee − creator − lp` (three
     terms) and the handlers accrue `treasury_cut` (`lib.rs:1348, 2936, 3127`).
     Reading the field as referral+treasury overstates Sigma's held revenue by
     the partner's slice. **This is the same defect that was repaired in
     `src/lib/solana/marketDecode.ts:76` — which reads this very account by
     offset — one layer down**, so the two must be read together.
     *And the reason these two are an item rather than a footnote:* **§8d's
     corpus is `src/` + `scripts/` + `prisma/schema.prisma`, with `contracts/`,
     `programs/` and `test*/` deliberately EXCLUDED**, and the gate says so in
     its own comment, because including them makes it **red on arrival** on
     exactly these two surfaces — and a gate that is red on arrival gets
     disabled. So fixing (a) and (b) is the precondition for widening the gate's
     corpus, which is where it should end up: the classifier was run over those
     trees separately and reported only these two plus one false positive. That
     false positive is worth knowing before widening —
     `test/evm/FeeSplit.t.sol:369` is a proper ⚠️ note whose marker sits in the
     PREVIOUS sentence, so §8d's same-sentence historical reach would flag it;
     fix it when widening by moving the marker into the sentence. (The final
     verification notes that this one may in fact already be excused by the
     gate's negation rule, since the sentence contains "never" — so re-measure
     rather than assuming the cost.)
  25. **Two fee mirrors are correct by reading and exercised by NO gate, and one
     of them has a history of being wrong in a way reading does not catch.**
     `scripts/devnet-smoke.ts` and `scripts/launchpad-e2e.ts` are not in
     `verify:all` (they need devnet / a live validator). `devnet-smoke.ts`'s fee
     mirror was repaired this round and is now derived from `FEE_TIERS.bonding`
     with a three-term `legTreasury = fee − legCreator − legLp` matching
     `split_trade_fee:147-150` — verified line by line — **but its predecessor
     reached the right total by two cancelling errors, which is precisely the
     shape that reads fine and fails on contact.** It has not been run against a
     chain since the repair. Worth one devnet pass before relying on it, and
     worth a line in each file saying it is gate-less so the next reader knows
     the comment is the only proof. The same applies to `launchpad-e2e.ts`, whose
     §8b sub-rent assertions are the only live check of `fold_sub_rent_fees`.
  26. **⚠️ BLOCKING — THREE MORE COPIES OF THE HOUSE-FOLD INVERSION, IN `.mjs`,
     AND THEY ARE THE WHOLE REASON THIS PASS IS NOT GREEN.**
     `scripts/evm/harness-fee-split.mjs:634` and `:638` and
     `scripts/verify-bigred.mjs:518` all state that the referral slice is carved
     out of / folds into HOUSE. `SigmaPool` declares `HOUSE_FEE_BPS = 40` and it
     never moved, `CREATOR_FEE_BPS` went 70 → 60, and `_routeFee:1057-1059`
     credits `creatorCut` on BOTH unpayable arms, so all three are live-false.
     The rewritten §8d catches them — this item exists because the gate works,
     not because it is weak — and `verify:usd-surfaces` exits 1 on exactly these
     three and nothing else. **They were in no agent's file scope:** the §8d
     author owned `verify-usd-surfaces.mjs` alone, and the comment sweep was
     scoped to `.rs` / `.sol`, so the same sentence item 24 fixed in
     `SigmaBigRed.sol` survived in three `.mjs` copies.
     *The fix, measured:* the §8d author applied all three temporarily and ran
     the full gate — **exit 0** — then restored them, so these are the only thing
     between here and a clean gate. Suggested text:
     `verify-bigred.mjs:518` → "address(0) leaves the 0.10% referral slice in the
     CREATOR's leg, mirroring Solana — Sigma's 0.40% is identical either way",
     and review the sentence after it ("A THIRD-PARTY address there would divert
     that leg on every firing"), which is MOOT now the pool ignores the caller's
     argument entirely; `harness-fee-split.mjs:634` → "carved out of the
     CREATOR's leg on both sides of graduation"; `:638` → "carved OUT of the
     creator's leg (70 → 60)". Three one-line edits, no behaviour, no figure.
  27. **⚠️ OPEN — A COMMENT IN THE NEW CODE OVERSTATES WHAT THE CODE DOES, which
     is the honesty class §8d polices, committed inside the change that closed
     D8.** `programs/sigma-dex/src/lib.rs:290-296` says twice that on a
     Sigma-launched market "the caller's `referrer` slot is NOT READ AT ALL". It
     IS read: `resolve_referral` does
     `nominee.map(|r| r.to_account_info()).filter(|ai| *ai.key == team)`, so the
     slot is consulted and then PINNED to the wallet `LaunchReferral` records.
     The behaviour is correct and the filter is load-bearing — deleting it fails
     `sigma_market_honours_only_the_recorded_team_wallet` — and reading the slot
     is arguably BETTER than the comment claims, since a client already filling
     it with the right wallet keeps working. But the sentence is false, the
     D8-Solana hand-off repeats it, and the EVM contract describes the same rule
     accurately at `SigmaPool.sol:959-976` where the slot genuinely is
     unreachable. *The fix:* say the slot is read and its key pinned to the
     recorded wallet, so a caller's choice cannot change who is paid. The two
     chains should not disagree about their own mechanism.
  28. **⚠️ OPEN — §8d's NUMBER TEETH DO NOT REACH A LONE CREATOR-LEG FIGURE, and
     items 22 and 23 are still open behind that boundary.** Measured in the
     `src/lib/launchpad/fees.ts` header table: `:42` (Solana creator
     0.50 → 0.45%), `:53` (EVM creator 0.70 → 0.80%) and `:68` (Solana Sigma
     0.60 → 0.65%) all produced NO violation, while `:47` and `:56` did — 2 of 5.
     Engine 1 needs three or more legs enumerated together and engine 2 keys on
     the Sigma / house noun, so the most-read fee table in the repo can have its
     creator figures edited freely. The historical-note exemption was tested and
     ruled out as the cause of the `:68` miss, so that one is unexplained. *The
     fix:* extend engine 2's noun set to the creator and LP legs with the same
     per-chain reconciliation it already does for Sigma, or teach the flattener
     to read a box-drawn table block as ONE enumerated split so engine 1 sees all
     four rows together; then re-run the five table mutations expecting 5 of 5,
     and find why `:68` escapes while `:47` fires.
     *Consequences for the two surfaces the sweep missed.* **Item 22**
     (`fees.ts:889`, `TradeFeeBreakdown.hasReferrer` documented as "carved out
     (vs. folded into the House)") is STILL OPEN and still uncaught: the
     verification enumerated §8d's violations as exactly three, none of them this
     line, so the rewrite did not reach it — consistent with item 22's own
     measurement that the abbreviation period in "vs." terminates the clause
     scan. **Item 23** (`launchpad-e2e.ts:128`, "15 bps = 750k lamports" where
     the standard referral is 10 bps = 500,000 on 0.5 SOL) is STILL OPEN and is a
     stale RATE rather than a stale destination, a class §8d still does not
     address at all. Both remain docstring/comment-only, no behaviour.
  29. **⚠️ OPEN AND IT STOPS THE FEATURE PAYING ANYONE — the Solana client has
     not been taught the remaining-accounts shape.**
     `src/lib/solana/dexPrograms.ts` (referrer handling ~:198-270) fills the
     NAMED `referrer` slot and appends no remaining accounts. After this round
     the AMM pays a delegated market's partner only when the caller appends
     `["referral", mint]` (read-only) AND the partner's wallet (writable) to
     `swap`'s remaining accounts — the shape `referralRemaining` uses in
     `tests/launch-referral.ts`. Until `dexPrograms.ts` does that, **every
     post-graduation trade on a referred market silently pays the CREATOR the
     full 50 bps instead of splitting 40/10.** That is the SAFE direction —
     nobody is robbed and the creator gains — but it is not the product
     behaviour, and it will read as the feature silently not working.
     `src/lib/solana/useTokenTrade.ts:40-52` also documents `opts.referrer` as
     "an AMM-only referral SOL recipient", which is now true only of Tier 2
     pools — i.e. of nothing reachable. Deliberately out of the D8 author's scope
     ("do NOT touch any client file"), so it does not block the commit; it blocks
     the feature.
  30. **⚠️ FOUNDER CALL, and this round makes it materially worse: the sub-rent
     fold still routes an unpayable referral leg to HOUSE.**
     `fold_sub_rent_fees`' own docblock already flags it as the only one of the
     three folds whose destination was never re-decided. The team wallet is now
     pinned at creation, ONE-SHOT, with no setter and no close, so a creator who
     records a wallet that stays below the ~890,880-lamport rent floor leaks
     **10 bps of their own leg to Sigma on every AMM trade, permanently and
     unlogged** — and that is a live counter-example to the invariant
     `big-red.ts` asserts by name, since Sigma would take 70 bps, not 60.
     Changing the fold's destination to the creator would be a FOURTH behaviour
     change to a deployed program and was not authorised, so it was correctly
     left alone. It should be settled before or alongside the §2.5 redeploy,
     because the redeploy is what makes the one-shot pinning live.
  31. **Two residuals that are NOT defects, recorded so neither is mistaken for
     coverage or for a bug.** *(a) The fee harnesses are blind to WHOSE address
     reaches the splitter.* `harness:evm` exits **0 with the D8 defect fully
     restored** (measured under mutation A), and the same reasoning applies to
     `verify:fees` and `verify:bigred`: they pin `_routeFee`'s arithmetic and the
     four constants summing to 130, and have no opinion about the destination —
     the four legs still sum, house still realises its own 40, the slice still
     comes out of the creator's leg. **Only the 8 new EVM specs and the 9 new
     Rust units catch this class**, and the Rust ones were confirmed to bite by
     an independent mutation. A green `verify:all` must not be read as coverage
     of the D8 rule. *(b) `_routeFee`'s `referrer == msg.sender` arm has a
     narrowed meaning.* No caller can name anyone now, so it can only fire when
     the TEAM WALLET ITSELF is the swapper, and the slice then folds into the
     creator's cut for that trade instead of paying the partner. Creator leg 70,
     house 40 and the trader's 1.30% are all unchanged — it is 10 bps of one
     trade moving between two parties who are already partners. Documented in the
     contract and left standing, because the strict reading requires deleting one
     line from the pinned `_routeFee` body AND the matching literal in
     `scripts/evm/harness-fee-split.mjs`'s body-pin array, in the same commit.
  32. **⚠️ OPEN — a prose class the sweep could not have covered, because the
     rule it teaches is one round old: surfaces that still assert the RETIRED
     per-trade referrer.** The 27-surface sweep above chased the retired FOLD;
     these teach the retired D8 asymmetry, and §8d does not catch them because
     they carry no figure in a shape its engines parse. In this document:
     §1.6's "Robinhood" bullet ("`SigmaPool` keeps its per-trade referral
     untouched") and its "DEX exception" bullet ("KEEPS its per-trade referrer,
     supplied by whoever builds the swap… with no badge check anywhere in that
     path"), both now carrying supersession notes rather than rewrites, plus the
     same claim inside §10b's client-fee-table and D8 bullets, corrected in
     place. Outside it, and NOT fixed: `src/lib/launchpad/fees.ts:169`,
     `src/components/launchpad/TerminalTokenRow.tsx:459` and `:2119` ("it is
     still the per-trade referrer (D8)"), and
     `programs/sigma-launchpad/src/lib.rs:3292` ("the DEX, which keeps its
     separate per-trade referral (§1.6 D8)"). Sweep them once the behaviour
     commits, and note that item 24's two fixes removed the precondition that
     kept `contracts/` and `programs/` out of §8d's corpus — widening it is now
     the cheapest way to stop this class recurring in the trees where the rule
     actually lives.

## 10c. As prepared — the Bagwork merge (2026-10-04, `claude/bagwork-merge-prep`)

**NOT MERGED. NOT COMMITTED. NOT DEPLOYED.** A prep branch off db20ca2f for the
lead to merge, per the founder's instruction that the conflict be closed and
verified first. Everything below is uncommitted working-tree state.

### 10c.1 The guard predicate, exactly as shipped

`reject_hazardous_mint_extensions` now takes `is_pool_token_mint: bool` and
ADMITS a mint iff:

```
owner == spl_token::ID                                       (legacy SPL, unread)
OR  for every extension present:
      TransferFeeConfig  → admitted ONLY under BAGWORK below
      TransferHook       → program ∈ {PAPERHANDS, GOLD} ∧ authority == None
                           OR admitted under BAGWORK below
      anything else      → admitted, unchanged (`_ => {}`)

BAGWORK  ≡  is_pool_token_mint
         ∧  extension set == EXACTLY {TransferFeeConfig, TransferHook}   (len 2, either order)
         ∧  hook.program_id == BAGWORK_PROGRAM_ID
         ∧  hook.authority  == None
         ∧  fee.transfer_fee_config_authority == None
         ∧  fee.withdraw_withheld_authority  == PDA(["bagwork", mint], BAGWORK_PROGRAM_ID)
         ∧  older.transfer_fee_basis_points == newer.transfer_fee_basis_points
         ∧  both ≤ BAGWORK_MAX_TAX_BPS (300)
         ∧  older.maximum_fee == newer.maximum_fee == u64::MAX
```

Four things it does that the Bagwork branch's own version did not, and each is
load-bearing rather than belt-and-braces:
1. **The rate is bounded by a literal.** The branch checked only the two
   authorities, so a mint with a FIXED 10_000 bps (100%) fee and a burned
   authority satisfied it. The clause that looks like proof of a Bagwork launch
   — withdraw-withheld == the config PDA — is **not a security property**: that
   address derives from any mint for anybody, and nobody has to call
   `initialize` for it to derive. The literal `≤ 300` is the real margin.
2. **`maximum_fee == u64::MAX`**, so the tax stays proportional and cannot
   degenerate into a flat skim. Note this is the one field pinned to the EXACT
   value rather than the SAFE direction — a lower cap would be strictly safer
   for the pool, and is rejected only because it is not the mechanism.
3. **Fee and hook are paired in both directions, as an exact set of two.**
   Neither half is admitted alone and no third extension rides in beside them.
4. **Scoped to the pool token mint.** The function also guards
   `init_pool_quote`'s QUOTE mint, which the launchpad documents as
   creator-supplied with no allowlist on any path; that side keeps the absolute
   `MintHasTransferFee` refusal it has always had.

**What was NOT narrowed:** the `_ => {}` arm. Permanent-delegate, pausable and
scaled-ui-amount still pass alone, per the founder's 2026-09-21 decision —
narrowing it would make the tokenized-equity class ungraduatable (STRCx carries
both), and `widening_for_bagwork_did_not_narrow_the_permissive_arm` pins that.

**The available next narrowing, deliberately not taken:** pin the rate EXACTLY
by requiring the real `BagworkConfig` in remaining accounts and checking owner +
discriminator + stored mint + `tax_bps` against the fee — the shape
`read_gold_config` already uses, which would also turn "this PDA address
derives" into "this launch exists". Not taken because it changes what
`seed_pool` requires on the wire and only the launchpad's `migrate` CPI could
supply it: a bigger, deployed-program-shaped change than the guard itself.

### 10c.2 `guard_refuses_transfer_fee`, rewritten — and why the old one was worse than failing

The old fixture built its fee config with a bare
`init_extension::<TransferFeeConfig>(true)` and **no fields at all**, so every
byte was zero. Against the widened guard that mint is still refused (a zero
withdraw authority is not the config PDA) — so the test would have stayed
**green while proving nothing**, and no test could have failed if the whole
shape check were deleted. A green test that cannot go red is the failure mode
the rewrite exists to close. `mint_buf` gained a `Fee` parameter so the fixture
can express the admitted shape at all.

12 tests (sigma-dex: 57 unit tests total, all green). One admission ×3 rates +
order-independence; refusals for a live fee authority, a rate above the ceiling
(×3, incl. 10_000), disagreeing epochs, a capped maximum, a wrong withdraw
authority (wallet, and another mint's PDA), the wrong hook behind a good fee,
the Bagwork hook with no fee, a third extension beside the pair, and the whole
shape on the quote path; plus
`widening_for_bagwork_did_not_un_admit_paperhands_or_gold`, which is the
regression the branch's own guard would have shipped (its hook arm admitted
Bagwork and **nothing else**, refusing every live paper-hands and Gold mint on
`seed_pool` — a one-shot path, market already finalized).

**Each clause was mutation-tested.** Ten mutations, ten reds: drop the rate
bound, the exact-set clause, the pool-token scoping, the `maximum_fee` pin, the
withdraw-authority clause, the epoch equality, the hook arm, the burned-fee-
authority clause, or the bagwork hook-identity clause — exactly one test (or a
named few) goes red for each. The exact-set clause was initially unproven and
the mutation run is what caught it; the test closing it was added afterwards.

### 10c.3 "Credit what arrived" — required, not optional

Two sites on Solana, both in `programs/sigma-dex/src/lib.rs`:
* `add_liquidity` — brackets the inbound transfer with `pool_token.amount` and a
  `reload()`, credits `received`, and RE-DERIVES `lp_out` on it (re-asserting
  `min_lp_out`, because a taxed deposit buys less LP than the quote implied).
* `swap`'s SELL leg — the transfer MOVED AHEAD of the pricing, so the fill is
  quoted on `received` and the reserve credited with it. The old order was the
  drain twice over: it credited a reserve the pool never received AND paid the
  seller for tokens that never came.
* `seed_pool` — **no change needed, and this is a proof not an omission**: it
  already sets `p.token_reserves = ctx.accounts.pool_token.amount`, the measured
  vault balance, treating the caller's figure as a claimed upper bound only.

One site on EVM, `contracts/evm/SigmaPool.sol` — `sell` (price and reserve) and
`addLiquidity` (shares re-derived on what arrived). This is the EVM twin of the
Solana change, it is not Bagwork-specific, and it exempts nothing: it is the
pool declining to believe a number it did not measure. The view quote is
deliberately NOT changed — a quote prices the amount the caller asks about.

**Value-identical on every mint and token live today** (`received == amount_in`
on anything that withholds nothing), which is what makes it safe to land. All
133 EVM forge tests pass unchanged, and the localnet Anchor suite passes, which
is the evidence for that claim rather than the claim itself.

### 10c.4 The cost, stated plainly

Changing the guard **and** the reserve arithmetic is the FOURTH deliberate
behaviour change to a deployed program in this pass, and the most expensive:
`verify:deployed-idl-parity` reports `sigma_dex` **instructions 9/9
pre-existing identical, nothing added** (so hard rule 2 holds — the wire and
`create_launch` are untouched, the only IDL delta is docs/msg text), but §C
fails on bytecode: 557,288 → 561,072 B. **`sigma_dex` needs a fresh devnet
redeploy** at `dwxaow2gx8FP9XyYtqviqGiF3HpWdpcbvrKZcESigma`, followed by
re-recording the fingerprint. The fingerprint was deliberately NOT re-recorded
here — doing so would record a deploy that has not happened.

**Sequencing the lead should consider:** land "credit what arrived" FIRST, as
its own change with its own redeploy and the localnet suite green, and widen the
guard second. It is behaviour-identical on every mint that exists, so it carries
almost no risk alone; that turns two coupled changes to a live AMM into one
one-function diff against a DEX whose accounting is already correct.

### 10c.5 What is on the branch, and what is NOT

ON: `programs/sigma-bagwork/` (the whole crate, both ids corrected, 15 unit
tests green, `anchor build` clean, IDL + `.so` produced); the DEX guard,
constants and measured reserve writes; `contracts/evm/SigmaBagworkToken.sol` and
`SigmaBagworkFactory.sol` (compile clean); `SigmaPool.sol`'s measurement;
`Anchor.toml`'s `sigma_bagwork` row; the id gate's §B/§H/§I; and
`verify:rust-units` extended to `-p sigma-bagwork`, which otherwise would never
have run those 15 tests in CI.

NOT ON, and each is a deliberate stop rather than an oversight:
* **The launchpad's two appended instructions** (`create_launch_bagwork`,
  `claim_reflections`) and their structs/errors/events. The branch's versions
  predate the Gold, referral and team-wallet passes and its
  `constants.rs` carries the SUPERSEDED four-leg fee model
  (`TREASURY_FEE_BPS = 50`, `CREATOR + REFERRAL + LP + TREASURY` const_assert)
  which will not compile against HEAD's 60 — **take HEAD's `constants.rs`
  whole**. The lifetime plumbing on buy/sell/claim_presale/migrate/
  reclaim_big_red/buy_v2/sell_v2 is a merge NO-OP: HEAD converged on the same
  `'info` shape independently. Until this lands the guard widening is **inert**
  — `seed_pool` admits only the launchpad's market PDA, so no Bagwork pool can
  be seeded by anyone — which makes this a safe place to stop.
* **The Bagwork appends to `SigmaBondingCurve.sol` / `SigmaBigRed.sol`** and the
  four Bagwork forge specs, which import them. Measured divergence from the
  branch: curve 1,145 diff lines, pool 618 — a real merge, not a copy.
* **`tests/bagwork.ts`** (38 specs, 33 executing). Needs the launchpad
  instruction to run at all. Its 5 validator-clock pendings name Rust unit tests
  that DO exist and pass: `hard_wall_resets_after_24h_not_before`,
  `window_runs_24h_from_the_last_outflow`,
  `any_outflow_reanchors_the_clock_not_only_a_cap_hit`,
  `disqualification_is_permanent_and_the_wall_still_holds`.

### 10c.6 Two findings for the lead, outside the merge

1. **The withheld slice inside the pool's own token account needs a written
   policy.** On a user→pool sell the hook credits the accumulator while the tax
   sits withheld in the POOL's token account. `restore_venue_transfer` would
   push it back, but it is gated to the launchpad market PDA and is not atomic
   with the swap, so the DEX cannot call it. Harvest and the pool is
   permanently short; restore and the accumulator owes claims nothing funded.
   Choose harvest, and gate `restore_venue_transfer` so it cannot target the
   pool after graduation.
2. **The Bagwork hook refuses instructions on a rule the DEX cannot see.** It
   requires an ENROLLED source whenever the source is not a venue counterparty,
   and applies the 20%/24h wall to it. So an un-enrolled wallet cannot
   `add_liquidity` at all, and any deposit or sale over the wall reverts the
   whole swap. Intentional for Bagwork, but it makes arbitrage and liquidation
   against a Bagwork pool unreliable BY DESIGN — and the paper-hands precedent
   recorded in the DEX docblock ("the hook only ever refuses, never skims")
   does **not** transfer: this hook refuses AND skims.
