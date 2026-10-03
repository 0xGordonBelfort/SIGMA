# Token-side contracts — the five, their badges, and the creation flow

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
6. **"cashback" must not appear in any `.rs` or `.sol`** — still true after this
   pass, because Cashback is the plain-token default and implements NOTHING on
   chain (§1). `scripts/verify-fee-invariants.ts §4c` keeps that premise and is
   updated DELIBERATELY where it pinned the old "not available" copy (§6.3).
7. Toolchain: `export PATH="$HOME/.cargo/bin:$HOME/.avm/bin:$HOME/.local/share/solana/install/active_release/bin:$HOME/.foundry/bin:$PATH"`.
   Localnet always on `LOCALNET_PORT=18899`. Comments explain *why*, house voice.
8. **Bagwork is NOT merged in this pass.** It stays on `claude/bagwork-spec`
   (d564d3e0); its merge cautions are recorded in §5.5. No hook unification.

## 1. The five contracts — settled semantics

The creator's leg (0.5 Solana / 0.7 Robinhood) has exactly ONE destination per
launch, chosen at creation (**D1, one-of**): **Cashback** (default) · **Gold** ·
**Big Red**. Marketing Allocation is orthogonal to that choice (Solana only).
Bagwork is a separate contract on a separate branch.

### 1.1 Cashback — the plain-token default
Creator fees route to the creator. Only Sigma's 1.3% total fee applies; no tax
on buys or sells beyond it. Implements nothing on chain — it is the launchpad's
and DEX's existing default path. Product changes: the create card is
**selectable and ON by default** (it is the "destination" radio's default), the
client and server refusals of `cashback: true` are removed, and the badge
renders honestly: a token whose destination is Cashback shows the Cashback glyph
on every surface. Legacy rows with `cashback=false, gold=false, bigRedButton=false`
are DISPLAYED as Cashback (the plain default) — a derivation in one pure
resolver (§6.1), never a DB rewrite.

### 1.2 Gold — the merged Holders + Golden Hour contract (both chains)
- **All creator fees reflect back to holders, constantly, forever.** The
  reflection comes out of the creator's portion only (0.5 / 0.7); Sigma's and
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
  changeable by the creator afterwards (`set_gold_hour` / `setGoldHour`).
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

### 1.3 Big Red — the buyback contract (both chains)
Solana contract is green (120 localnet passing, 53 specs incl. 12 firing + 6
hooked-pool). EVM vault + factory exist, undeployed, zero Foundry tests. The
product gap is closed in this pass:
- **The split is a slider from 20/80 to 80/20** (bps 2000–8000, step 100,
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
- **What it is.** At creation the creator may name ONE referral wallet. While
  the token trades on the bonding curve, 0.1% of every trade (10 bps of the
  1.3%) goes to that wallet INSTEAD of the creator: creator 0.4 + referral 0.1
  on Solana, 0.6 + 0.1 on Robinhood. No referral → the creator receives the
  whole cut. The liquidity and Sigma legs never change. Works with any
  destination (Cashback / Gold / Big Red): the referral slice is taken first,
  the remaining creator leg follows the destination's rule (Gold's hour drops
  the whole creator leg including the referral slice — nobody is paid).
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
  trading fees, `programs/sigma-dex` `Referrer` enum) — D8.
- **Robinhood (undeployed, free to change).** `Market.referralWallet` set by a
  creator-only one-shot `setLaunchReferral(token, wallet)`; `_routeFee` pays
  the 10 bps to `m.referralWallet` when set, else folds it into the creator's
  cut. The per-trade `referrer` parameter on the CURVE's `buy/sell` is retired
  (it was the DEX model on the wrong venue): the parameter stays in the ABI
  for client compatibility but is ignored on the curve, with a comment saying
  why; `SigmaPool` keeps its per-trade referral untouched. `FeeSplit.t.sol`
  is updated to the launch-referral semantics.
- **Creation flow.** A "Referral partner (optional)" field under the
  destination radio: paste a wallet → live check → shows the matched
  `@username` and badge, or the refusal in words; the launch cannot proceed
  with a wallet that fails. Copy: "0.1% of your creator fee goes to this
  partner on every curve trade. Leave empty to keep it." Never "on top".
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
Merge cautions, recorded: (a) 28 commits behind HEAD incl. the vanity-id switch;
sigma-bagwork hardcodes the superseded launchpad/DEX ids with no gate; (b) all
three `docs/bagwork/*.patch` fail `git apply --check` against HEAD; (c) the DEX
guard on HEAD refuses every `TransferFeeConfig` and admits only the paper-hands
hook (after this pass: paper-hands and sigma-gold) — a Bagwork mint carries a
fee config by construction, so the guard must learn a third hook and one
fee-config shape, and `guard_refuses_transfer_fee` must be rewritten.

## 2. Chain matrix

| Contract | Solana | Robinhood EVM |
|---|---|---|
| Cashback | default path (no code) | default path (no code) |
| Gold | NEW `sigma-gold` hook + launchpad/DEX appends | NEW `SigmaGoldToken` + factory + curve/pool appends |
| Big Red | deployed; client + cron wired here | contract exists; tests + client here; deploy is the founder's |
| Marketing Allocation | built (uncommitted) | deferred by design |
| Bagwork | built on its branch | built on its branch |

## 3. Programs — Gold on Solana (`programs/sigma-gold`, new)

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
adds the crate; `verify:fees` §4c scope widens to the new crate (no "cashback").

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
`bigRedBuybackBps Int?` (2000–8000 when set), `referralWallet String?`
(§1.6, server-verified before write), `quoteAssetKey String?` (the
registry key of the paired asset — `src/lib/launchpad/quoteAssets.ts`; today
NO column records the pair, so the stock badge has no data without it). Keep
`goldenHour` as a legacy column (read-only; new writes set `gold`). Written by
`/api/launchpad/metadata` (Solana) and `/api/launchpad/evm/record` (Robinhood —
which today persists NO feature flags: it gains `cashback, gold, goldHourUtc,
bigRedButton, bigRedMode, bigRedTargetMcapUsd, bigRedBuybackBps, tokenizedAgent,
quoteAssetKey`). Read back by `serializeForCard`, `/api/terminal/board`,
`/api/launchpad/newest`, the dashboard.

## 6. Badges, pills, and the creation flow

### 6.1 One resolver, real flags only
`src/lib/launchpad/badges.ts` (new, pure, isomorphic): `resolveTokenBadges(x)`
→ `{ contract: "cashback" | "gold" | "bigRed", marketing: boolean,
agent: boolean, stockPair: boolean, chain: "solana" | "robinhood" }` from a
`TokenBadgeInput` (`cashback, gold, bigRedButton, goldenHour (legacy → gold),
marketingAllocation (MarketingCampaign relation present), tokenizedAgent,
quoteAssetKey, chain`). Rule: `contract` = `bigRed` if `bigRedButton`, else
`gold` if `gold || goldenHour`, else `cashback` (the plain default, D1). The
glyph set: Cashback `HandCoins` green, Gold (gold-toned, replaces the Golden
Hour clock), Big Red `Target` rose, Marketing `Megaphone` blue, Agent `Bot`,
Stock-pair: ONE generic stock badge (not 190 symbols) — a small "STOCK" chip
with a candlestick glyph, shown when the paired asset's registry class is
`equity`. **Chain pill: bottom-right corner of the token graphic on every
surface** (timeline cue card, For You quoted-launch card, DEX rows, token
page), the same placement as PumpFun's chain pill — Solana glyph for Solana,
"R" Robinhood pill for Robinhood; inline SVG, no external image, square/
rounded-lg per the branding gate.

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
`TerminalTokenRow` FEATURE_INFO and the dashboard fee copy). Existing gates
updated deliberately: `verify-fee-invariants.ts §4c` (keep the no-"cashback"
-in-programs premise; REPLACE the "card is disabled / not available" checks with
"card is selectable, default on, copy says creator fees route to the creator";
drop the metadata-route refusal check), `verify-indexer.mjs §5e` (the refusal
is gone — assert instead that `cashback` is the default destination).

### 6.3 The creation flow (`LaunchCreateInline.tsx`)
- **Destination radio, D1:** Cashback (default) · Gold · Big Red — picking one
  turns the others off; each keeps its own config panel (Gold: hour picker;
  Big Red: mode, target, split slider 20–80). Copy for each states where the
  creator leg goes and that the 1.3% total never changes. The old Golden Hour
  card is REMOVED (merged into Gold); the Cash back card's `disabled`/`on={false}`
  go away.
- **Gold hour picker:** a 24-option select showing the creator's local wall
  clock with the UTC hour beside it; stored as `goldHourUtc`; sent on chain in
  `create_launch_gold` / `createGoldLaunch`; the dashboard **Save window**
  calls `set_gold_hour` / `setGoldHour` (creator signs) and updates the DB.
- **Marketing Allocation:** unchanged card; on Solana it is disabled with a
  badge "Not with Gold" while Gold is selected (D2a) and vice-versa.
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
- **Referral partner field** (§1.6): optional wallet input with the live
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

D1 one destination per launch (Cashback | Gold | Big Red); D2 Gold reflections
need a transfer hook, so D2a Gold ⟂ Marketing Allocation on Solana; D3 hour
window drops the creator leg from what the trader PAYS (0.8% / 0.6% in that
hour), referral/liquidity/Sigma unchanged; D4 opt-in enrollment, un-enrolled
holders earn nothing; D5 Big Red split range 20–80 with the split persisted
and configured on chain in a second transaction at launch; D6 the stock badge
keys off the quote registry's `equity` class and needs the new `quoteAssetKey`
column; D7 Bagwork not merged; D8 the launch referral applies on the bonding
curve only — the AMM keeps its own per-trade (FOMO-style) referral mechanism
untouched; D9 the badge requirement (gold / organizational / team delta /
matrix) is enforced server-side at check and write time, the chain stores the
wallet. Any of these can be flipped before the commit.

## 10a. As built (2026-10-03) — where the build departed from the text above, all deliberate

Six build owners, a gate pass (41 gates green, tsc clean, Rust units 83, forge
91, deployed-IDL parity 17/17 launchpad and 9/9 DEX pre-existing instructions
identical with appends only), a five-lens review (26 findings, 22 confirmed,
all fixed across two runs), then the referral pass (§10b).

- **Data.** Five columns, not four: `referralWallet String?` landed with the
  other four in the ONE unapplied SQL file because §1.6 arrived mid-pass.
  `serializeForCard` takes a row with an optional `marketingCampaign` relation
  and carries raw flags (`features {cashback, gold, bigRed, goldenHour,
  tokenizedAgent, marketing}`, `quoteAssetKey`, `bigRedBuybackBps`,
  `goldHourUtc`); the none→Cashback default lives only in the resolver. The
  metadata route refuses more than one destination (`MULTIPLE_DESTINATIONS`),
  persists `cashback=true` when none is set, refuses Gold with a marketing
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
  Cashback); the DEX screener joins `/api/market-tokens` rows to Sigma launches
  by mint through a second cheap read of `/api/launchpad/live` and its contract
  union is the resolver's. All FEATURE_INFO copy is single-sourced from
  `BADGE_INFO` with every rate derived from fees.ts labels (verify-usd-surfaces
  forbids typed rates). `scripts/verify-badges.ts` (117 checks) joins
  `verify:all`; `verify-fee-invariants §4c` keeps the no-"cashback"-in-programs
  premise and now pins the Cash back card SELECTABLE and default; `verify-indexer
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
