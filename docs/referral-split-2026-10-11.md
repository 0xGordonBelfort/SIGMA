# Team wallet / dev wallet split — the founder's slider, read against the code (2026-10-11)

> **Superseded the same day by `docs/fee-split-pivot-2026-10-11.md`.** The
> single team/dev slider became a three-way split of the creator leg (team
> wallet / dev wallet / holders) with Cashback scrapped. The code map below
> (§2, the append-only constraints, the literal pins) still holds and is
> referenced from there; the decisions (§4) are re-cut in the new document.

**Status: decision document. Nothing is built.** The founder's text laid
against the launch referral as built (spec §1.6, `feat/marketing-allocation`
at `91b6771c` plus this pass). Every claim about code cites the symbol; the
numbers were read from the source. §4 lists what the text settles and what it
leaves open; the build follows the answers in the §5 order.

Why a document and not a build: the slice is a compile-time constant in six
places and a founder-confirmed figure in two spec sections and two test
titles ("THE FOUNDER'S SPEC: the SAME wallet is paid 0.10%"); the
`LaunchReferral` account and `set_launch_referral` are DEPLOYED on devnet and
read by offset from the DEX; and the range, the default and the EVM scope are
not in the text. The reversal is the founder's — the shape of it needs five
answers.

## 1. The founder's text

> "the team wallet and dev wallet split — a slider on the creation flow lets
> the creator set 50/50 or whatever split they want, locked at launch, paid
> automatically on every trade."

"Dev wallet" = `Market.creator` (the `has_one = creator` signer;
`creator_quote` on a pair market). "Team wallet" = the launch referral's
`LaunchReferral.wallet`.

## 2. The mechanic as built

- **Who sets it, when.** `set_launch_referral(wallet)`, creator-signed,
  `init`s `["referral", mint]` — one shot, no setter, no close. Refuses the
  creator's own address (`SelfReferral`) and the default key
  (`ReferralWalletMismatch`). Emits `LaunchReferralSet { mint, creator,
  wallet }`. **No lifecycle gate, deliberately** — callable after trades and
  after graduation; the client sends it as a separate post-launch transaction
  and reports a failure rather than throwing, so it can be re-sent. The
  founder's standing instruction: that behaviour stays. EVM mirrors it
  (`SigmaBondingCurve.setLaunchReferral`, `AlreadySet`,
  `test_NamedLater_AppliesForwardOnly`).
- **What is stored.** `LaunchReferral { mint, wallet, bump }` — 73 bytes.
  The account's EXISTENCE is the flag; there is no field on `Market`. **No
  rate is stored anywhere on chain.**
- **The fixed slice.** Launchpad: `TRADE_FEE_BPS` 130 = `CREATOR_FEE_BPS` 50
  + `LP_FEE_BPS` 20 + `TREASURY_FEE_BPS` 60, with `REFERRAL_FEE_BPS` 10 a
  SUBSET of the creator leg (a compile-time assert pins it below
  `CREATOR_FEE_BPS`). Every trade handler: `referral_cut = if
  referral_dest.is_some() { legs.referral } else { 0 }; creator_cut =
  creator_slice − referral_cut` — the slice is taken FIRST, then the
  destination rule (Gold vault / Big Red vault / Cashback rebate / creator)
  applies to the remainder. DEX: `STD_CREATOR_FEE_BPS` 40 /
  `STD_REFERRAL_FEE_BPS` 10 / `STD_HOUSE_FEE_BPS` 60 / `STD_LP_FEE_BPS` 20 —
  the only place in the repo where the split lives INSIDE the constants (the
  creator constant is net of the slice); `LARGE_REFERRAL_FEE_BPS` 0;
  `TIER2_REFERRAL_FEE_BPS` 20 (creatorless pools, per-trade referrer). EVM:
  `CREATOR_FEE_BPS` 60 / `REFERRAL_FEE_BPS` 10 / `LP` 20 / `TREASURY` (curve)
  or `HOUSE` (pool) 40 — "60, NOT 70" is a documented decision because the
  Gold suite and two gates read the four constants as a sum.
- **How each venue pays it.** Curve: `find_launch_referral` scans the
  remaining accounts for the PDA (owner, discriminator, `mint`, address
  re-derived from the stored bump) and the partner's destination (a
  system-owned writable account on a SOL market; a token account of the quote
  mint whose authority is the partner on a pair market); half-presented is
  `ReferralWalletMismatch`. DEX: `read_launch_referral` reads the PDA BY
  OFFSET (`LAUNCH_REFERRAL_LEN` 73, wallet at 40, bump at 72);
  `resolve_referral` honours ONLY the recorded wallet on a creator-bearing
  pool — the named `referrer` slot survives as a place the recorded wallet's
  account may ride; `compute_fees` folds an unpaid slice into the creator
  (`if referrer != Payable { creator += referral; referral = 0 }`). Gold hour
  waives the whole leg, slice included. Clients: `launchReferralKeys` (PDA +
  destination) on the curve builders; `useSigmaDex.swap` reads the team
  wallet, fills the named slot and appends the PDA (since this pass).
- **The omission contract.** Omit the PDA → the creator keeps the slice,
  Sigma and LP untouched (the no-partner case on the same bytecode); the
  caller gains nothing. On a Cashback market the referral STATE is the
  condition for the cashback (item one of the master prompt): hidden, the
  trade is plain.
- **Deployment.** `set_launch_referral` / `LaunchReferral` entered the
  launchpad on 2026-10-04 (`224c91f7`); the launchpad was deployed on
  2026-10-07 (`f6a5597a`, chain-verified). The DEX's by-offset reading entered
  on 2026-10-04 (`db20ca2f`) and precedes the fingerprint's DEX record. **Both
  are live wire: the 73-byte layout is frozen (append-only) and the DEX pins
  its offsets.** They are appends relative to the §B baseline `8d86e23b`, so
  §B does not compare them — the discipline is ours.
- **The creation flow.** `ReferralPartnerField` is an address input with the
  copy "{referralFeeLabel} of your creator fee goes to this team wallet …
  your {creatorFeeLabel} leg becomes {creatorNetFeeLabel} to you and
  {referralFeeLabel} to the team wallet". The range-input pattern to clone is
  `BigRedSplitControl` (bounds `BIG_RED_BUYBACK_BPS_MIN/MAX`, default an even
  split). The wallet flows `referralWallet` → `LaunchPipelineInput` →
  `useSigma.setLaunchReferral` → `buildSetLaunchReferralInstruction`
  (discriminator + 32 bytes) → the metadata route (server-side D9 check:
  profile + verification badge, no self) → `TokenLaunch.referralWallet`.

## 3. Clause by clause

| Founder | Now | What changes | Append-only implications |
|---|---|---|---|
| "team wallet and dev wallet split … 50/50 or whatever split they want" | the split is a constant: 10 of the creator's 50 on Solana (20% of the leg), 10 of 70 on EVM (≈14%) | a per-launch rate on chain beside the wallet; every venue computes `referral_cut = creator_leg × rate` instead of `legs.referral` / `split.referral` / the constant. DEX: `STD_CREATOR_FEE_BPS` becomes the GROSS 50 and `compute_fees` takes the rate; `gold_hour_waiver` (which waives the constant NET 40) is re-decided. EVM: `CREATOR_FEE_BPS` 60 → 70 with `REFERRAL_FEE_BPS` as a max or gone; the "60, NOT 70" decision reverses by necessity | `LaunchReferral` is 73 bytes and read by offset → **append `split_bps: u16` AFTER `bump`** (LEN 75; offsets 8/40/72 unchanged; the DEX's `len < LEN` check admits it). Hazard the other way: an existing 73-byte account would fail `try_deserialize` once the struct gains a field and the curve would treat it as "not this" — read manually with a default for `len == 73`, or use a sibling PDA `["referral_split", mint]`, or confirm devnet holds no such account |
| "a slider on the creation flow" | an address input, no rate control | a range input cloned from `BigRedSplitControl`; `launchReferralBpsFor` / `referralFeeLabelFor` / `creatorNetFeeLabelFor` take the per-launch rate; the pipeline, the metadata and EVM record routes validate the range server-side; `TokenLaunch` gains a column (hand-applied SQL, never `prisma db push`) | `set_launch_referral(wallet)`'s wire is live and the app hard-codes its discriminator + 32 bytes → a new `set_launch_referral_v2(wallet, split_bps)` with a range error appended after 6064, the old instruction kept for the deployed caller; `verify-client-ordinals` §2e gains the row |
| "locked at launch" | the WALLET is already locked by `init` (and `AlreadySet` on EVM) | the rate is locked by the same `init` | if read as a lifecycle gate it reverses the "no lifecycle gate" decision the founder said stays — excluded |
| "paid automatically on every trade" | already true on every venue when the client presents the accounts; the honest-client omission contract remains (omit → the creator keeps the slice) | nothing, unless "automatically" means the PDA must be on the wire for every trade of a partnered market — a refusal on every plain trade from a stale client, reversing the §10b reasoning and `a nominee passed with NO ['referral', mint] account pays the CREATOR` | — |

Every literal that moves with a variable rate: `tests/launch-referral.ts`
(`REFERRAL_FEE_BPS` mirror, `legsOf`, the 10,000,000 / 40,000,000 /
50,000,000 figures, every "0.10%" / "0.40%" title, the two "THE FOUNDER'S
SPEC" specs), `tests/cashback.ts` (partner 10 / trader 40), `tests/big-red.ts`
and `tests/gold.ts` partner assertions; `verify-fee-invariants` §1 (`0 <
referral < creator`), §2, §3, §3d `MODEL` (`slice: 10`,
`creatorWhenDelegated: 40/60`); `verify-test-constants`; `verify-gold` §8;
`verify-bigred`; `verify-usd-surfaces`; `verify-curve-parity` and
`harness-fee-split` (the EVM four-term sums); `fees.ts` (`split.referral`,
`REFERRAL_FEE_BPS`, `DEX_REFERRAL_FEE_BPS`, the labels); the DEX and
launchpad Rust units (`unreferred_folds_to_creator_not_house`,
`sigma_market_honours_only_the_recorded_team_wallet`,
`a_referral_moves_money_only_between_the_creator_and_the_partner`, …); copy in
`LaunchCreateInline`, `useSigma.ts` ("route your 0.10% nowhere"),
`errors.rs` ("delegating your own 0.1%"), `useEvmLaunch.ts`; spec §0.1, §1.6,
§10b.

## 4. Decisions

### 4.1 Pinned by the founder's words

- **R1** The creator chooses the split at creation; it is stored per launch
  and locked.
- **R2** The split is between the dev wallet (`Market.creator`) and the team
  wallet, i.e. it divides the CREATOR LEG. Sigma's leg and the LP leg are not
  in the text and stay untouched — the same shape as Cashback.
- **R3** Paid on every trade, every venue, as today.
- **R4** The no-lifecycle-gate behaviour of `set_launch_referral` stays
  (founder, earlier): "locked" means the rate cannot change once set, not
  that it must be set before the first trade.
- **R5** (same day, from the marketing refinement) **"One rule for all
  creator-bound money: the launch-time split is honored everywhere, including
  the tax."** The split is not only the trade fee's creator leg: the
  marketing paper-hands tax — today paid to one destination pinned
  `address = allocation.founder` — is paid dev × (1 − split) + team × split
  too, on the curve, the DEX and the 404 alike. The two builds
  (`docs/marketing-pivot-2026-10-11.md` P9 / delta 6c) share the reader: one
  helper that turns a launch's `LaunchReferral` (wallet + rate) into the two
  destinations and their amounts, used by every payer of creator-bound money.

### 4.2 Open — the founder's answers gate the build

- **S1 Range.** (a) 0–100% of the creator leg (100 = the dev keeps nothing);
  (b) bounded like Big Red's 20–80 ("neither may be starved"); (c) 1–50% so
  the dev keeps the majority. "50/50" is 25 + 25 bps of the 130 on Solana,
  35 + 35 on EVM.
- **S2 Default when a team wallet is named.** Today's effective default is
  20% of the leg on Solana and ≈14% on EVM (the fixed 10 bps). Keep a
  10-bps-equivalent opening position (every pinned figure survives for the
  default case), or open on 50/50 as the founder's example (Big Red opens on
  an even split).
- **S3 Units.** (a) bps of the creator leg, one `u16` 0–10,000, chain-
  independent — the one unit that lets a single `fees.ts` helper describe
  both chains; (b) bps of the 130 (a different cap per chain); (c) whole
  percent.
- **S4 EVM scope.** The EVM launch referral exists and is undeployed, so a
  `referralSplitBps` mapping beside `referralWallet` (not a `Market` field —
  the 18-arity tuple hazard) and a second staticcall from
  `SigmaPool._launchTeamWallet` are free. Whether `setLaunchReferral(token,
  wallet)` gains a third argument (the `delaySeconds` precedent; the ABI
  literal in `useEvmLaunch.ts` follows) or a new setter is added.
- **S5 Cashback interaction.** (R5 sharpens one corner: on a Cashback market
  the creator leg is the TRADER's — but the paper-hands tax is still
  creator-bound money and still splits dev/team. Two different pots, one
  split rule.) On the curve the partner's share is taken
  first and the trader's rebate is the remainder; on the DEX the rebate is
  `fees.creator` after `compute_fees`. With a 50% slider a Cashback trader's
  rebate halves. (a) partner first, trader gets the remainder (today's rule,
  generalised); (b) the slider is disabled under Cashback as Marketing is
  (item five's shape) — the creator has no leg left to split; (c) the partner
  is fixed at the old 10 bps on Cashback markets only.
- **S6 Gold hour on the AMM.** `gold_hour_waiver` waives the constant NET
  share (40), which disappears with a variable split: waive the whole gross
  leg, or the gross leg minus the partner's share (the open call spec §1.6
  already records).
- **S7 Legacy 73-byte accounts.** Default their rate to the 10-bps
  equivalent when read (both venues), or confirm devnet holds none.

## 5. Delta list, in dependency order

1. **Spec first** — `docs/TOKEN_CONTRACTS_SPEC.md` §0.1, §1.6 (also correct
   "two optional accounts" to remaining accounts), §10b; a D-number for the
   slider. Fix the three stale D8 sentences found on the way (§6).
2. **Launchpad program (append-only, deployed)** — `LaunchReferral` gains
   `split_bps: u16` after `bump` (or a sibling PDA, S7); `find_launch_referral`
   returns `(dest, rate)` with a manual decode for 73-byte accounts; the four
   `referral_cut` sites compute from the rate; new `set_launch_referral_v2`
   with the range check (the `configure_big_red` pattern) and a new error
   after 6064; `LaunchReferralSet` gains the rate; units rewritten to sweep
   rates. Gates: parity §B on the 17 baseline instructions,
   `verify-client-ordinals` §2e row.
3. **DEX program (append-only, deployed)** — `LAUNCH_REFERRAL_SPLIT_OFFSET`
   73 / LEN v2 75; `read_launch_referral` returns the rate (default on 73
   bytes); `resolve_referral` carries it; `STD_CREATOR_FEE_BPS` → 50 gross and
   `compute_fees` takes the rate; `gold_hour_waiver` per S6; units updated;
   `verify-gold` roster if an error is appended; `verify-usd-surfaces`.
4. **EVM (undeployed, free)** — `SigmaBondingCurve` mapping + setter + `70`
   with `REFERRAL_FEE_BPS` as a max (`_goldWaived`, `_routeFee`, constructor
   sum); `SigmaPool` second staticcall + `_routeFee`; `SigmaBigRed` comments;
   `LaunchReferral.t.sol`, `ReferralSurvivesGraduation.t.sol`,
   `FeeSplit.t.sol`, `PoolUnreferredSplit.t.sol`, the Gold suite's absolute
   pins, `SigmaCashback.t.sol`; `verify-curve-parity`, `harness-fee-split`,
   `verify-bigred`, `verify-fee-invariants` §3d robinhood branch.
5. **Client fee model** — `fees.ts`: `FeeSplitBps.referral` becomes a
   max/default; `launchReferralBpsFor` / `referralFeeLabelFor` /
   `creatorNetFeeLabelFor` take the rate; `computeTradeFeesForTier`;
   `verify-fee-invariants` §1–§3d; `badges.ts` copy.
6. **Client wire** — `programs.ts`: decode 73 or 75 bytes, `readLaunchReferral`
   returns the rate, `buildSetLaunchReferralV2Instruction`; `useSigma.ts`
   `setLaunchReferral(mint, partner, splitBps)`; `useEvmLaunch.ts` ABI;
   `verify-client-ordinals` §2e/§2f, `verify-gold` §8 string pins.
7. **Pipeline + API + DB** — `launchPipeline.ts`, the metadata and EVM record
   routes validate the range; `TokenLaunch.referralSplitBps` by hand-applied
   SQL (never `prisma db push`), `prisma validate`.
8. **Creation flow** — `ReferralPartnerField` gains the range input; the
   success banner and copy; the Cashback interaction per S5.
9. **Localnet suites** — `tests/launch-referral.ts` rewritten against the
   recorded rate (the two "THE FOUNDER'S SPEC" specs included),
   `tests/cashback.ts`, `tests/big-red.ts`, `tests/gold.ts`; both spec gates
   re-stamped.
10. **Deploy + record** — item nine first (the Cashback appends), then this
    pass's appends: redeploy launchpad and DEX, `--record`, and the
    `sigma_launchpad.so` size against the programdata fit.

## 6. Found on the way — code vs docs today, independent of the slider

- `set_launch_referral`'s docblock still says setting it after graduation
  "pays nobody anything — the curve is the only venue that reads this account,
  and the DEX keeps its own separate per-trade referral". False since
  `db20ca2f`: the DEX reads the PDA. The same stale sentence sits in
  `fees.ts` ("DEX STAGE: the ATTRIBUTION is still per-trade (§1.6 D8)") and
  in `TerminalTokenRow.tsx`.
- Spec §1.6 says buy/sell "gain two optional accounts"; the code uses
  remaining accounts (the crate dropped `allow-missing-optionals`; the test
  header records the correction).
