# Marketing Allocation — the founder's pivot, read against the code (2026-10-11)

> **2026-10-17 — RETITLED.** The mechanic is **pre-launch marketing** and the
> pot is the **pre-launch marketing allocation** (founder directive;
> `docs/pre-launch-marketing-2026-10-17.md`). Code identifiers, DB names,
> routes and error codes keep `marketing`; the founder's P2–P7 sentences stand
> verbatim. Headings below are historical.

**Status: decision document. Nothing is built.** The founder's text — with the
same-day correction on the timer — laid clause by clause against the mechanic
as built on `feat/marketing-allocation` at `91b6771c`. Every claim about code
cites the symbol; numbers were read from the source, not from the spec. §4 is
the point of the document: what the founder's words already settle, and what
they do not. The build follows the answers, in the §5 order. The method is the
Gold second look's (`docs/gold-second-look-2026-10-11.md`): read first, report
what it does versus what it should do, then change it.

Why a document and not a build: the pivot reverses decisions this spec settled
on 2026-10-02 (`docs/MARKETING_ALLOCATION_SPEC.md` §1, §2, §10a, §11) and it
touches two DEPLOYED programs (`sigma_marketing`, `sigma_paperhands`) plus the
deployed launchpad's trade handlers. The standing rule is that reversals are
the founder's call and that nothing is guessed on a deployed program.

## 1. The founder's text

> "the marketing mechanic pivots from its own contract to a bolt-on feature.
> The launchpad mints the billion plus a 200 million airdrop allocation into a
> vault. The creator gets a seven-day timer to hit a hundred wallets before the
> token goes live. If they don't hit it, the 200 million burns automatically —
> no manual trigger. The paper-hands tax is 33% on any sale exceeding 20% of
> the original airdrop allocation, measured against the allocation ledger
> entry per wallet, not the wallet's total balance. The tax goes back to the
> creator. The 24-hour window resets every day."

Correction, same day: **"the marketing timer is not fixed at seven days. The
creator chooses the timer length at creation, anywhere from 24 hours to 21
days. The seven-day figure was just an example. Everything else in item seven
stays the same."**

Refinement, same day — the creation flow and its copy (verbatim, the UI
contract):

> "Creation-flow / further refinement copy for the marketing feature —
> bolt-on option at launch, not a separate contract. Works on the bonding
> curve, DEX, and the 404 contract — the 404 is fungible with a supply, so the
> allocation, vault, wallet threshold, and paper-hands tax all map cleanly.
> NFTs are out.
> The creation flow gets a new toggle: Marketing Allocation. When enabled, the
> launchpad mints the billion plus an airdrop allocation into a vault. Two
> sliders, whole percents only — no decimals.
> Allocation slider: 1% to 20% of supply, in whole percents. Ten million
> tokens per percent on a billion supply. Copy: 'Airdrop allocation: 1–20% of
> supply.'
> Wallet threshold scales with the allocation — five wallets per percent. 1%
> gets five wallets, 3% gets fifteen, 10% gets fifty, 20% gets a hundred.
> Copy: 'Wallet threshold scales with allocation — five wallets per percent.'
> Timer picker: 24 hours to 21 days, chosen at creation. Copy: 'Airdrop
> window: 24 hours to 21 days.' Default to 7 days.
> Copy for the toggle: 'Add a marketing allocation. A token vault unlocks as
> you hit your wallet threshold — if you don't reach it in your chosen window,
> the allocation burns automatically.'
> Copy for the threshold warning: 'Wallet threshold scales with your
> allocation — five wallets per percent. Each wallet must be a real account —
> no disposable addresses.'
> Copy for the burn notice: 'If the threshold isn't met by the deadline, the
> allocation burns instantly. No refund, no extension.'
> Copy for the paper-hands tax disclosure: 'Selling more than 20% of your
> airdrop allocation in any 24-hour window triggers a 33% tax on the excess,
> paid back to the creator.'
> The tax disclosure should appear at creation and again in the wallet when
> the allocation lands — they need to see it before they can sell.
> The paper-hands tax routes to the creator's wallets using the same split
> chosen at launch — if the creator set 50-50 between team and dev wallets,
> the tax splits the same way. One rule for all creator-bound money: the
> launch-time split is honored everywhere, including the tax."

What the refinement settles that the first text left open: the allocation is
a 1–20% whole-percent SLIDER after all (the 200 M of the first text is its
20% maximum — exactly today's bound, `MAX_ALLOCATION_BPS` 2,000, and today's
UI); the threshold is 5 × percent, not a flat 100 (100 is the 20% case); the
window defaults to 7 days; "in any 24-hour window" is the ROLLING window the
hook already implements (O5 closed); the venues are the curve, the DEX and
the 404 — so the EVM side is IN scope through the 404 contract (O11 closed)
and NFTs are out; "airdrop" is now user-visible copy, which reverses this
spec's §0.4 copy rule (and the `verify-marketing` grep that enforces it) by
the founder's own words; the tax disclosure is a two-point acknowledgement
(creation, and in the wallet before the first sell); and the tax is paid to
the creator-bound SPLIT of `docs/referral-split-2026-10-11.md`, not to one
wallet — "one rule for all creator-bound money", which binds the two
documents together.

## 2. The mechanic as built

- **Shape — three crates, one hook, one vault.** `create_launch_marketing`
  (launchpad) CPIs `sigma_marketing::init_allocation` signed by the Market
  PDA; `sigma_paperhands` is the mint's Token-2022 transfer hook. Two programs
  because the program that transfers a hooked mint cannot be its hook
  (A → Token-2022 → A re-entry is forbidden; stated in both crates' headers).
  **This constraint survives any "bolt-on" pivot: whoever owns the vault
  cannot be the hook.**
- **Allocation size.** `marketing_bps` is a per-launch argument bounded
  `1..=MAX_ALLOCATION_BPS` (2,000); `reserved = TOTAL_SUPPLY × bps / 10_000`,
  so 2,000 bps is exactly 200,000,000 tokens (unit test
  `twenty_percent_of_the_supply_is_two_e14`). It is EXTRA supply on top of the
  curve's 1e9, never a fraction of it. The UI narrows to whole percents 1–20,
  default 5 (`MarketingAllocationConfig`, `LaunchCreateInline`).
- **Where it is held.** `mint_to(vault_token, TOTAL_SUPPLY)`, then
  `mint_to(marketing_vault, reserved)`, then the mint authority is revoked;
  `open_market` runs exactly as for `create_launch`. The vault is
  `["marketing_vault", mint]` under `sigma_marketing`, authority = the
  `Allocation` PDA. Only `claim`, `sweep` and `pay_paper_hands_tax` move it.
- **The ledger.** `Allocation` (`["allocation", mint]`, 8 + 174 bytes,
  APPEND-ONLY — the hook reads `launch_at` at a pinned offset and the client
  decodes by offset), `Claim` (`["claim", allocation, claimant]`, cumulative
  `claimed`), `PaperHandsRow` (`["ph", mint, wallet]`: `claimed`,
  `last_outflow_at`, `window_outflow`, `prepaid_excess`).
- **How wallets receive it — claims, not a push.** The 7 PM Eastern X poll
  scores posts, the server publishes a merkle root with the snapshot authority
  (`publish_snapshot`, `has_one = authority`, only while `snapshot_open`);
  `claim(points, proof)` requires `snapshot_version > 0`, `threshold_met`,
  `claims_open`, `claimant != founder` (`FounderCannotClaim`), capped per
  wallet at `DEFAULT_WALLET_CAP_BPS` (5%). **"A hundred wallets" today is
  `participant_count` ASSERTED by the publisher** (`a.threshold_met |=
  participant_count >= threshold_wallets`, `DEFAULT_THRESHOLD_WALLETS` 100);
  nothing on chain counts wallets.
- **Clocks.** `claim_end = launch_at + CLAIM_WINDOW_SECONDS` (7 d);
  `CLAIM_GRACE_SECONDS` 7 d more; `TAX_PERIOD_SECONDS` 7 d in BOTH crates,
  gate-pinned equal (`verify-marketing` §6c).
- **The paper-hands rule.** `free_amount = claimed × FREE_BPS / BPS` with
  `FREE_BPS = 2_000` — 20% of the wallet's CUMULATIVE claimed allocation
  (`row.claimed`), never its balance; `tax_for_excess` at `TAX_BPS = 3_300`,
  rounded up; measured by the hook on EVERY outflow of the mint (no venue
  check — a curve sell, an AMM sell and a plain transfer are all measured);
  the window is `WINDOW_SECONDS` 86,400, ROLLING from the last outflow or
  grant (`window_expired`, `apply_outflow`, `apply_grant` — the Bagwork A8
  reading); the tax is PREPAID (`pay_paper_hands_tax` → `grant_excess`, then
  a transfer to the founder's ATA pinned `address = allocation.founder`) and
  the hook admits an outflow only while `needed <= prepaid_excess`
  (`PaperHandsTaxDue`); the period ends at `launch_at + TAX_PERIOD_SECONDS`
  (`period_over`). Sigma's sell paths prepay automatically
  (`buildPaperHandsPrepay`).
- **Expiry.** No burn exists anywhere in the marketing path (the only `burn`
  in `programs/` is the DEX's LP burn in `remove_liquidity`). `sweep` is
  permissionless and pays the FOUNDER, allowed at `claim_end` when the
  threshold was never met or at `claim_end + grace` when it was
  (`sweep_allowed`); founder-triggered from the UI (`SweepAffordance`).
- **"Go live" today.** Trading opens at `trading_starts_at = created_at +
  delay_seconds` (`delay_seconds ≤ MAX_LAUNCH_DELAY_SECONDS`, 24 h), written
  by `open_market`; `buy`/`sell` refuse before it (`TradingNotOpen`). **The
  threshold gates CLAIMS only, never trading.**
- **The founder.** Cannot claim; may sit on the board and count toward the 100
  (§11.3).
- **EVM.** Deferred (`MARKETING_SOLANA_ONLY` on the record route;
  `registerMarketingCampaign` refuses non-Solana).
- **Deployment.** `sigma_marketing` and `sigma_paperhands` are DEPLOYED on
  devnet (upgrade authority = the deploy wallet; the marketing `Config` is
  initialised). `create_launch_marketing` is NOT deployed — the launchpad
  baseline `8d86e23b` has one `create_launch`; parity §B classes it, the three
  Marketing errors and `MarketingLaunched` as appended. The DEX's hook
  admission (`PAPERHANDS_PROGRAM_ID`, `transfer_pool_token`) is NOT deployed.
  `init_allocation` is CPI-only from the launchpad's Market PDA, so **no
  Allocation exists on devnet** — there is nothing in flight to migrate.

## 3. Clause by clause

| # | Founder | Now (symbol) | What changes | Deployed? | Reverses |
|---|---|---|---|---|---|
| 1 | "pivots from its own contract to a bolt-on feature" | vault + ledger in `sigma_marketing`; rules in `sigma_paperhands`; the launchpad already links both | vault (`["marketing_vault", mint]`, authority = `Allocation`) and ledger (`Allocation`, `Claim`) become launchpad-owned SIBLING PDAs — never a `Market` field (214-byte live accounts); `claim`/`sweep`/`pay_paper_hands_tax` move into the launchpad; `init_allocation` CPI retired. **The hook stays a separate program** (hard limit) and its compiled pins — `MARKETING_PROGRAM_ID`, `seeds::program`, the `Allocation` offset reader — re-point to the launchpad's PDA, i.e. a redeploy of the hook | marketing + hook: yes (behaviour/appends only); launchpad: `Market` frozen | spec §2 "why two new programs", §0.1/§0.8; TOKEN_CONTRACTS_SPEC §1.4 |
| 2 | "an airdrop allocation … 1% to 20% of supply, in whole percents" (refinement; the first text's 200 M is the 20% case) | exactly this: `marketing_bps` 1..=2,000, `reserved = TOTAL_SUPPLY × bps / 10_000` (10 M tokens per percent), UI whole percents 1–20 | none to the mechanic; the copy becomes 'Airdrop allocation: 1–20% of supply.' — which puts "airdrop" in user-visible copy | — | the §0.4 copy rule ("airdrop" never in user-visible copy) and the `verify-marketing` grep that enforces it — reversed by the founder's own copy |
| 2b | "Wallet threshold scales with the allocation — five wallets per percent" | `DEFAULT_THRESHOLD_WALLETS` 100, stamped into `Allocation.threshold_wallets` at `init_allocation` regardless of bps | `threshold_wallets = bps / 100 × 5` (1% → 5 … 20% → 100) computed at init, or passed and range-checked; the field already exists per launch, so the hook's and the client's offsets do not move | marketing: behaviour change at init (deployed program; `init_allocation`'s caller is the un-deployed launchpad create) | §2.2's flat 100 |
| 2c | "Works on the bonding curve, DEX, and the 404 contract … NFTs are out" | Solana only (`MARKETING_SOLANA_ONLY`); the 404 is the Robinhood/EVM fungible-with-supply contract (`SELL_RATE_LIMITER_SPEC.md`, branch `spec/404-contract`) | the EVM twin comes back, through the 404: no transfer hooks on EVM, so the allocation, vault, threshold and tax live in the 404's own transfer path (it already carries a sell rate limiter — the paper-hands rule is the same shape); the DEX side on Solana is already covered by the hook (every outflow) | EVM: undeployed (free) | spec §3 "EVM twin deferred" |
| 2d | "The tax disclosure should appear at creation and again in the wallet when the allocation lands — they need to see it before they can sell" | the create card discloses the rule; nothing in the wallet gates a sell on having read it | an acknowledgement in the wallet when a claimed allocation lands, required before the first sell is offered (the client's `buildPaperHandsPrepay` path is where the sell is assembled) | client only | — |
| 2e | "The paper-hands tax routes to the creator's wallets using the same split chosen at launch … One rule for all creator-bound money" | `pay_paper_hands_tax` pays ONE destination, pinned `address = allocation.founder` | the tax is split like the creator leg: dev wallet × (1 − split) + team wallet × split, read from the launch's `LaunchReferral` (and its rate, once `docs/referral-split-2026-10-11.md` is built) — on the curve, the DEX and the 404 alike | marketing: behaviour change (deployed), or the launchpad if clause 1 moves the payer | §11's founder-only destination; DEPENDS on the referral split |
| 3 | timer, **creator-chosen 24 h–21 d, default 7 d** (corrected + refined; copy 'Airdrop window: 24 hours to 21 days.') | `CLAIM_WINDOW_SECONDS` fixed 7 d; `claim_end` is already a per-launch field set from it | a per-launch `window_seconds` argument bounded `86_400..=1_814_400`, default 604,800, stored as today (`claim_end = launch_at + window`); a new range error; the client's `claimWindowSecs` already exists on `MarketingCampaign` | marketing: append (new arg on `init_allocation` → a `_v2` or an appended arg; the launchpad caller is not deployed) | §2.2's fixed constant |
| 4 | "hit a hundred wallets before the token goes live" | the threshold gates CLAIMS (`require!(a.threshold_met, ThresholdNotMet)`); the curve trades from `trading_starts_at` | a TRADING gate on the curve: `buy`/`sell`/`buy_v2`/`sell_v2` read the `Allocation` from the remaining accounts (the hook's extra account already carries it on every hooked trade — the `find_gold_route` / `find_cashback_config` pattern) and refuse while unresolved; a new launchpad error appended after 6064 | launchpad trade handlers: deployed — behaviour change on an existing handler, wire unchanged (§B checks wire only) | spec §1 "trading and the campaign are independent"; interacts with §11.2 (O6) |
| 5 | "burns automatically — no manual trigger" | no burn; `sweep` to the founder, UI-triggered | the unmet arm of `sweep_allowed` becomes a burn of `vault.amount` signed by the vault authority (`token_interface::burn`, precedent `remove_liquidity`); "automatically" on Solana means a permissionless crank fired by a cron and/or lazy enforcement on the first post-deadline instruction (O3) | marketing: append (new ix + error after 6020) or the launchpad if clause 1 moves the vault | spec §1 "No burn", §11.3 "returns to it at sweep", §10a "founder-triggered", TOKEN_CONTRACTS_SPEC §1.4 "nothing is burned", the create-card copy |
| 6 | "33% on any sale exceeding 20% of the original airdrop allocation, measured against the allocation ledger entry per wallet, not the wallet's total balance" | **already the rule**: `TAX_BPS` 3,300 on the excess over `free_amount` = 20% of `row.claimed`, never balance | none for the ledger-vs-balance clause. Two readings differ: the code measures EVERY outflow, the founder says "sale" (O8); the base is CUMULATIVE claimed, the founder says "original" (O7) | hook: deployed | nothing, unless "sale" means venue-only |
| 7 | "The tax goes back to the creator" | already — `founder_token` pinned `address = allocation.founder` | none | — | — |
| 8 | "The 24-hour window resets every day" → refined to "in any 24-hour window" | ROLLING from the last outflow/grant (`last_outflow_at`); a 24 h quiet spell resets | **none** — "any 24-hour window" is the rolling window as built (the calendar reading of the first text is withdrawn by the refinement's copy) | — | — |

## 4. Decisions

### 4.1 Pinned by the founder's words (first text + correction + refinement)

- **P1** A creation-flow toggle, "Marketing Allocation" (retitled
  "Pre-launch marketing" 2026-10-17; the toggle's body P6 is unchanged).
  Enabled, the launchpad mints the billion plus the airdrop allocation into a
  vault.
- **P2** Allocation slider 1–20% of supply, whole percents only, 10 M tokens
  per percent (the first text's 200 M is the 20% case). Copy: 'Airdrop
  allocation: 1–20% of supply.'
- **P3** Wallet threshold = 5 × percent (1% → 5, 3% → 15, 10% → 50,
  20% → 100). Copy: 'Wallet threshold scales with allocation — five wallets
  per percent.'
- **P4** Window picker 24 h–21 d, chosen at creation, default 7 d. Copy:
  'Airdrop window: 24 hours to 21 days.'
- **P5** Threshold not met by the deadline → the allocation burns, no refund,
  no extension, no manual trigger. Copy (burn notice): 'If the threshold
  isn't met by the deadline, the allocation burns instantly. No refund, no
  extension.'
- **P6** Toggle copy: 'Add a marketing allocation. A token vault unlocks as
  you hit your wallet threshold — if you don't reach it in your chosen window,
  the allocation burns automatically.' Threshold warning: 'Wallet threshold
  scales with your allocation — five wallets per percent. Each wallet must be
  a real account — no disposable addresses.'
- **P7** The tax: 33% of the amount by which selling exceeds 20% of the
  wallet's airdrop allocation in any 24-hour window — the ledger entry, never
  the balance; the ROLLING window as built. Disclosure copy: 'Selling more
  than 20% of your airdrop allocation in any 24-hour window triggers a 33% tax
  on the excess, paid back to the creator.'
- **P8** The disclosure appears at creation AND in the wallet when the
  allocation lands, before the holder can sell.
- **P9** The tax goes to the creator-bound money's launch-time split (dev
  wallet / team wallet), the same split the creator leg uses — one rule
  everywhere.
- **P10** Bolt-on, not a separate contract: the vault and ledger live with
  the launchpad; the transfer hook stays its own program by Solana's rule.
- **P11** Venues: the bonding curve, the DEX and the 404 contract. NFTs are
  out.
- **P12** "Airdrop" is user-visible copy from here on — §0.4 and the
  `verify-marketing` grep that enforces it are reversed deliberately.
- **P13** Wallets counted toward the threshold must be real accounts — no
  disposable addresses (the server-side account rule, the shape of §1.6 D9's
  referral check).

### 4.2 Open — the founder's answers gate the build

Four remain material; the rest are implementation choices the build can make
and record.

- **O1 Does the threshold gate TRADING, or only the vault?** The first text
  said "before the token goes live"; the refinement's toggle copy says "a
  token vault UNLOCKS as you hit your wallet threshold", which is today's
  semantics (the threshold gates CLAIMS; the curve trades from
  `trading_starts_at`). Recommendation: no trading gate — the vault unlocks
  at the threshold, trading is untouched. One word settles it.
- **O2 Where the 7-day tax period anchors.** `TAX_PERIOD_SECONDS` is 7 d
  from `launch_at` in both crates. With a window of up to 21 days, a wallet
  whose allocation lands on day 20 would be taxed for one day, or never.
  Options: the tax period runs 7 d from the wallet's FIRST CLAIM (per-row —
  `PaperHandsRow` would carry it; the row is the hook's own, append-friendly);
  or 7 d from the window's end; or for the life of the token. Recommendation:
  from the first claim — it is what the disclosure in the wallet describes.
- **O3 The met path.** After a met campaign, the unclaimed remainder: returns
  to the founder after the grace (today's `sweep`), burns too, or stays
  claimable. Recommendation: burns too — "no refund" reads as one rule.
- **O4 The founder's own wallet** (§11.3): still never claims; does it count
  toward 5 × percent? Recommendation: it does not count — "real accounts" is
  about participants.

Implementation choices (the build decides and records them):

- How "burns instantly" is enforced: a permissionless `burn_unmet` crank
  fired by the house cron at the deadline AND lazily by the first instruction
  that touches the allocation afterwards — both, so the burn is observable
  within a slot of the deadline without trusting the cron alone.
- What counts a wallet: today's publisher-asserted `participant_count` (the
  X poll's distinct payable wallets), with the account requirement enforced
  server-side at scoring (P13).
- "Original" vs cumulative claimed: cumulative (`row.claimed`), as built — a
  replacement snapshot that raises a share raises the free amount.
- "Selling" vs any outflow: the hook keeps measuring every outflow (the
  sybil-safe reading); the copy says "selling" because that is what a holder
  does.
- `sigma_marketing`: retired — its vault, ledger, `claim`, `sweep`/burn and
  `pay_paper_hands_tax` move into the launchpad (P10); nothing is on chain to
  migrate; the hook's compiled pins (`MARKETING_PROGRAM_ID`, `seeds::program`,
  the `Allocation` offset reader) re-point and `sigma_paperhands` is
  redeployed.
- DB: `MarketingCampaign` already carries `claimWindowSecs`, `claimEnd`,
  `taxEnd`, `status`; a `thresholdWallets` column needs the founder's explicit
  authorisation (no migrations unless asked) — or the threshold is derived
  from `allocationBps` everywhere.
- The 404: the allocation, vault, threshold and tax map onto the 404's own
  transfer path (no hooks on EVM); designed in `SELL_RATE_LIMITER_SPEC.md`'s
  terms when that branch is picked up, not here.

## 4.3 Same day — the fee-split pivot moves this document's ground

`docs/fee-split-pivot-2026-10-11.md` (founder, later the same day): Cashback
is scrapped and every launch divides its creator leg across team / dev /
holders with Gold as the holders destination. Two consequences for the
bolt-on: (1) **the hook slot** — Gold is a Token-2022 transfer hook and the
paper-hands rule is the other one; one hook per mint; so "marketing bolts
onto this too" needs the composite hook (that document's O1) before any
launch can be both; (2) **the tax destination** (P9 above) becomes the
three-way split unless the founder keeps it to the two wallets (that
document's O5). The delta list below stands; its step 1 (the hook) is now
shared with the pivot's step 1.

## 5. Delta list, in dependency order

Smallest-change reading: two programs (launchpad + hook); the vault and ledger
move into the launchpad only if O10 says retire, otherwise `sigma_marketing`
is appended. **[deployed]** = live devnet program: appends and behaviour
changes only.

1. `programs/sigma-paperhands/src/{math,constants}.rs` **[deployed]** — only
   if O5/O6/O7/O9 move the window, base or anchor: `window_expired`,
   `apply_outflow`, `apply_grant`, `period_over`; `lib.rs` only if a third
   extra meta is added. Gates: `verify:rust-units`, `verify-marketing` §6b/§6c,
   the TS mirror `paperHandsMath.ts`, the hook specs.
2. `programs/sigma-marketing/src/{lib,math,errors,events,constants}.rs`
   **[deployed]** — `window_seconds` argument (P3) with its range error after
   6020; `burn_unmet` or the unmet arm of `sweep` as a burn (P4, O3), event;
   `init_allocation` fixed at 2,000 (P1); claim-gate order if O2(b);
   `Allocation` append-only after `bump` if O6 needs a timestamp. Consider
   adding both small programs to `verify-deployed-idl-parity`'s `PROGRAMS` /
   `PROGRAMDATA` — nothing gates their appends or capacity today.
3. `programs/sigma-launchpad/src/{lib,errors,events,state}.rs` **[deployed;
   `create_launch_marketing` itself is not]** — the trading gate (O1) via
   `find_marketing_allocation` on the remaining accounts, a new error appended
   after 6064; the create's argument change (P1, P3) is free; any new
   per-launch state is a sibling PDA. Gates: parity §B on the 17 baseline
   instructions, §C re-record only after the redeploy, `verify-fee-invariants`
   wording pins, `tests/marketing-allocation.test.ts`, `tests/big-red.ts`, the
   `MARKETING_GRADUATION=1` suite.
4. `programs/sigma-dex/src/lib.rs` **[deployed; hook admission is not]** — no
   change unless O1 gates post-graduation too.
5. `src/lib/marketing/constants.ts`, `onchain/encode.ts`, `client/claim.ts`,
   `client/paperHands.ts`, `onchain/paperHandsMath.ts` — mirrors, the burn
   builder, the window argument, any appended offsets; `describeTxError.ts`
   gains 6020 (missing today regardless) and the new codes.
6. `programs.ts` (`buildCreateLaunchMarketingInstruction`), `useSigma.ts`,
   `launchPipeline.ts`, `MarketingAllocationConfig.tsx`,
   `LaunchCreateInline.tsx` — the toggle and its copy (P6), the allocation
   slider's copy (P2), the threshold line computed as 5 × percent (P3), the
   window picker 24 h–21 d default 7 d (P4), the burn notice (P5), the tax
   disclosure (P7); "airdrop" admitted in copy and `verify-marketing`'s §0.4
   grep flipped to PIN the founder's strings instead (P12);
   `verify-client-ordinals` case for the new argument layout.
6b. The wallet — when a claimed allocation lands, the disclosure (P7) as an
   acknowledgement the holder must pass before the first sell is offered
   (P8): the sell path that assembles `buildPaperHandsPrepay` is the gate.
6c. The tax destination follows the launch-time split (P9): built together
   with `docs/referral-split-2026-10-11.md` — the payer reads the launch's
   `LaunchReferral` (wallet + rate) and pays two destinations.
6d. The 404 (P11): the EVM allocation, vault, threshold and tax in the 404
   contract's transfer path; `/api/launchpad/evm/record` drops
   `MARKETING_SOLANA_ONLY`; `registerMarketingCampaign` admits Robinhood.
7. `src/lib/marketing/poll.ts` (`decideSnapshot`), the marketing API routes,
   the leaderboard panel, `SweepAffordance` — the go-live state, the burn
   crank or affordance, copy.
8. `prisma/schema.prisma` — only with explicit authorisation (O12).
9. Docs — `MARKETING_ALLOCATION_SPEC.md` §1, §2.1/§2.2, §10a, a new §12
   recording the answers; `TOKEN_CONTRACTS_SPEC.md` §1 (the marketing line),
   §1.4, the status table; `Anchor.toml`'s stale "vesting" comment;
   `CLAUDE.md` if the contract list changes.
10. Deploy and stamps (item nine) — paperhands → marketing → DEX → launchpad
    (spec §2.5), then `verify:deployed-idl-parity --record` (§D checks the
    chain) and the localnet re-stamp.

## 6. Found on the way — code vs docs today, independent of the pivot

- `programs/sigma-launchpad/src/errors.rs` `MarketingBpsOutOfRange` says
  "0.01% to 20%"; the UI and the pipeline enforce 1%–20% (spec §11a already
  lists it).
- `programs/sigma-marketing/src/errors.rs` 6020 `SnapshotNotMonotonic` is in
  source (2026-10-06) but, by deploy slot order, not on chain; it is also
  missing from `describeTxError.ts` (rows end at 6019).
- `docs/MARKETING_ALLOCATION_SPEC.md` §10a cites launchpad programdata
  1,100,784; `verify-deployed-idl-parity` has 1,350,784 and the live `.so` is
  1,188,232.
- `Anchor.toml` still says "X engagement vesting"; vesting was removed in v2.
- Item nine's "redeploy both Solana programs" means the launchpad and the DEX
  — the two whose marketing appends (`create_launch_marketing`, the hook
  admission) are not yet on chain.
