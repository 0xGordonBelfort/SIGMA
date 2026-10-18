# Marketing Allocation + X Engagement Leaderboard — build spec (v2)

> **2026-10-17 — RETITLED.** The mechanic is **pre-launch marketing** and the
> pot is the **pre-launch marketing allocation** (founder directive;
> `docs/pre-launch-marketing-2026-10-17.md`). Code identifiers, DB names,
> routes and error codes keep `marketing`; the founder's P2–P7 sentences stand
> verbatim. Headings below are historical.

> **2026-10-11 — BUILT as the bolt-on on the launchpad** (working tree,
> awaiting the founder's extend + redeploy) — see
> [`docs/fee-split-pivot-2026-10-11.md`](fee-split-pivot-2026-10-11.md) §6.2
> (the module, its accounts, instructions and errors) and
> [`docs/marketing-pivot-2026-10-11.md`](marketing-pivot-2026-10-11.md) §4.1
> (the thirteen pinned points and the founder's exact creation-flow copy).
> The mechanic as built: a 1–20 % whole-percent **airdrop allocation**
> (`marketing_bps`, 100–2000 step 100) minted into a launchpad-owned vault by
> `create_launch_split` — the ONE create — on the same mint, which wears
> sigma_gold's composite hook (holder tracking + the paper-hands rule, O1);
> a wallet threshold of **five real wallets per percent**; a creator-chosen
> **window of 24 h–21 d, default 7 d**; **the vault BURNS** when the threshold
> is not met by the deadline AND the met path's remainder burns after the
> 7-day grace (O11 — no refund, no extension, nothing reverts to the founder);
> the **paper-hands tax** — 33 % of the amount by which a claimant's outflows
> exceed 20 % of their ledger entry in any rolling 24-hour window, for 7 days
> from the wallet's FIRST CLAIM (O11), enforced in the hook, prepaid by
> `pay_paper_hands_tax(excess)` and routed **three ways by the launch's
> split** (O5): team × `team_bps/50` to the team wallet's ATA, dev to the
> founder's ATA, the HOLDERS' share **BURNED** (a token-denominated reflection
> — every holder's share of supply rises). **The hook's grant prepays `excess
> + team + dev` — exactly what the hook measures leaving the payer — while the
> holders' leg is burned from the payer's account and is NOT a hooked outflow,
> so it is unmeasured by design.** The threshold gates CLAIMS only, never
> trading; the founder's wallet never counts toward it and cannot claim.
> "Airdrop" is user-visible copy from here on (§0.4 is REVERSED). The two
> programs this document specifies — `sigma_marketing` and `sigma_paperhands`
> — are deployed and RETIRED: the launchpad no longer links them,
> `create_launch_marketing` refuses with 6090 `MarketingRetiredUseSplit`, and
> their crates stay in the tree until the founder removes them. §§1–2 below
> are the v2 record, annotated where the build departed; §11 carries the four
> answers.

Branch: `feat/marketing-allocation`. Nothing is committed until review passes.

**v2 (2026-09-30, later the same day)** folds in the founder's second message:
the allocation is **minted by the launchpad into the marketing vault at
creation** (not pulled from the founder); **vesting is gone** — the whole
allocation is claimable at once — and a **paper-hands tax** on early sells
replaces it, enforced by a **Token-2022 transfer hook** on the launch mint, the
same pattern as the Bagwork hook (`.claude/worktrees/bagwork-spec`, branch
`claude/bagwork-spec` at d564d3e0: `programs/sigma-bagwork`,
`sigma-launchpad::create_launch_bagwork`, `docs/bagwork-architecture.md`).
Solana only; the EVM twin is deferred. Everything about X-connect, the poll,
scoring and the leaderboard is unchanged from v1 except where §5–§7 say so.

This document is the single contract every implementer works from. Where it
and a hunch disagree, this document wins; where it is silent, mirror the nearest
existing pattern (the Bagwork branch first, then this repo) and say so in a
comment.

## 0. Hard rules (v2)

1. **The deployed programs may be edited ONLY as §2.3 and §2.4 list.** The
   founder's v2 message makes `create_launch`'s behaviour a requirement, so the
   launchpad gains a sibling instruction and hook-aware transfers; the DEX gains
   hook admission and hook-aware transfers. `create_launch` itself stays
   byte-identical on the wire (same args, same accounts) and its behaviour for a
   legacy or hook-less mint is unchanged. `bounty-escrow` and
   `prediction-escrow` are untouched. Every other existing file is edited
   additively only.
2. **No database writes beyond the one migration.** Schema changes are
   `prisma/schema.prisma` edits plus `prisma/sql/2026-09-30-marketing-allocation.sql`
   (`prisma migrate diff --from-schema-datamodel <HEAD copy> --to-schema-datamodel prisma/schema.prisma --script`,
   no URL flag). **Applied 2026-10-02 on the founder's instruction** with the
   repo's documented `npx prisma db execute --file … --schema prisma/schema.prisma`
   (CREATE-only, inside the file's own BEGIN/COMMIT); read-only introspection
   afterwards showed the 7 tables, 2 enums and 9 foreign keys. No seed, no
   `db push`, no row writes. `prisma generate` / `validate` are fine.
3. **No commits, no pushes, no `git add`.** Never read `.env*` except `.env.example`.
4. **Honest UI.** No invented data; empty states are honest; `DEMO_MODE` only
   behind the flag. ~~The word "airdrop" never appears in user-visible copy~~
   **REVERSED 2026-10-11 (founder, marketing-pivot §4.1 P12): "airdrop" IS
   the product's word.** The creation flow carries the founder's exact
   strings — 'Airdrop allocation: 1–20% of supply.', 'Airdrop window: 24 hours
   to 21 days.', the toggle copy, the threshold warning, the burn notice, the
   tax disclosure — and `verify-marketing` §11 PINS them (it used to grep the
   word out). Diamond points remain a separate, visible reward.
5. Marketing and paper-hands never implement a rebate — and since the
   fee-split pivot no code does: the rebate kind (Cashback) is scrapped, and
   `scripts/verify-fee-invariants.ts §4c` scans every program, contract and
   client file for the word while pinning the split (TOKEN_CONTRACTS_SPEC
   §0 rule 6, §1.1). The paper-hands TAX is routed by that same split (O5).
6. Toolchain: `export PATH="$HOME/.cargo/bin:$HOME/.avm/bin:$HOME/.local/share/solana/install/active_release/bin:$HOME/.foundry/bin:$PATH"`.
   Anchor 0.31.1, Agave 4.0.0, cargo 1.98. `anchor build` builds `programs/*`.
7. Comments explain *why*, house voice, no padding.
8. **The marketing and paper-hands programs ARE deployed, and their layouts are
   FROZEN.** `sigma_marketing`'s config PDA is initialised on devnet
   (`docs/ops-secrets.md`'s chain-read authority table), and `sigma-paperhands`
   decodes `Allocation` **by byte offset** in `read_allocation_launch_at` — so a
   layout change here is a change to a live program that another live program
   reads. Like the launchpad and DEX, changes to all four are **APPENDS only**
   (new instruction, new trailing errors/events, remaining-account forwarding).
   *(This rule read "Nothing here is deployed … layouts and error codes are free
   to change in this pass" — drafting-phase language from before the programs
   shipped, struck 2026-10-10. The concept is untouched; only the licence to
   reorder was stale.)*

## 1. Product (v2)

> **As built under the fee-split pivot (2026-10-11) — the rules that replaced
> the bullets below** (`docs/fee-split-pivot` §6.1 O5/O11, §6.2; `docs/
> marketing-pivot` §4.1):
> - **Slider** 1–20 % of supply, whole percents (`marketing_bps` 100–2000, step
>   100; `MarketingBpsOutOfRange` 6043) — still an EXTRA share of the curve
>   supply, minted into the vault by `create_launch_split` (the toggle rides the
>   one create; no separate instruction).
> - **Threshold** = five real wallets per percent (`threshold_wallets = (bps /
>   100) × 5`: 1 % → 5, 20 % → 100), counted from the published snapshot's
>   `participant_count`, the founder's wallet excluded (O11). It gates CLAIMS
>   only — trading is never gated.
> - **Window** chosen at creation, 24 h–21 d (`MarketingWindowOutOfRange` 6072),
>   default 7 d in the form; claims stay open 7 d past it (grace).
> - **Both paths BURN** (O11): threshold not met by the deadline → the whole
>   vault burns at `settle_marketing`, no refund, no extension; threshold met →
>   the unclaimed remainder burns after the grace. Nothing reverts to the
>   founder.
> - **The tax** — 33 % of the excess over 20 % of the wallet's claimed amount
>   in any rolling 24-hour window, for 7 days from the wallet's FIRST CLAIM
>   (the hook's `PaperHandsRow.first_claim_at`, O11) — is routed **three ways
>   by the launch's split** (O5): `team = tax × team_bps / 50` → the team
>   wallet's ATA, `dev = tax − team − holders` → the founder's ATA, `holders =
>   tax × holders_bps / 50` → **BURNED**. The grant (`grant_excess(excess,
>   tax)`, CPI first) prepays `excess + team + dev` — what the hook measures
>   leaving the payer; the holders' burn is not a hooked outflow and is
>   unmeasured by design.
> - **Venues:** the curve, the DEX and (on its branch) the 404; NFTs are out.

- At creation the founder picks **Marketing Allocation** and a slider 1–20%
  (`marketing_bps`, ≤ 2000). `create_launch_marketing` mints the full
  `TOTAL_SUPPLY` (1e9 × 1e6) into the curve exactly as `create_launch` does,
  then mints an **additional** `TOTAL_SUPPLY × bps / 10_000` into the marketing
  vault, then revokes the mint authority. No founder tokens move, no second
  mint authority exists. The curve's math is untouched: it prices against the
  1e9 it received. **The slider means an EXTRA share of the curve supply** —
  at 20% on a 1,000,000,000 curve supply the vault receives exactly
  200,000,000 tokens and the true total becomes 1,200,000,000. That is the
  whole definition (settled by the founder 2026-10-02); the product never
  describes the vault as a fraction of the total supply.
- The bucket is reachable only through the marketing program's `claim` and
  `sweep`.
- **No vesting.** Once the campaign's snapshot meets the participation
  threshold, a participant claims their whole entitlement at once (a later
  snapshot that raises it lets them claim the delta).
- **Participation threshold** 100 unique wallets (wallets with points > 0 on
  the campaign board, counted per the snapshot's `participant_count`), to be met
  **before the claim window closes** (7 days from launch). Met → claims open and
  stay open through the window plus a 7-day grace for latecomers; not met →
  everything reverts to the founder at the close. Unclaimed tokens after the
  grace revert to the founder. No burn. The leaderboard shows the threshold
  and the live participant count.
- **Allocation math** stays points-proportional with a per-participant cap
  (5% of the bucket by default) — §2.2.4.
- **Paper-hands tax.** For the first 7 days after launch, a wallet that has
  claimed may move out up to 20% of its claimed amount per rolling 24-hour
  window free; anything beyond that in the window is **excess**, taxed at 33%,
  paid in the launch token straight to the founder's wallet. Regular curve and
  AMM buys are never measured; a wallet that never claimed is never measured.
  The Token-2022 transfer hook on the launch mint is the enforcement point:
  every outflow from a claimant passes it — a sell on the curve, a sell on the
  AMM, or a plain transfer, with no venue check (the Bagwork reading A7/A8,
  confirmed by the founder for that spec). A hook cannot move tokens, so the
  tax is **prepaid**: `pay_paper_hands_tax(excess)` moves the 33% to the
  founder and records the allowance; an outflow that would exceed the free 20%
  without a matching allowance is refused with `PaperHandsTaxDue`. Sigma's own
  sell path prepays automatically and shows the amount; a wallet-app transfer
  that trips it fails with that error until the tax is paid.
- **X-connect, poll, scoring, leaderboard**: as v1 (§5–§7 below list the
  deltas only).

## 2. Solana programs

> **RETIRED as separate programs (fee-split pivot, 2026-10-11).** The two
> crates below — `sigma_marketing` (`Aj6URz…`) and `sigma_paperhands`
> (`NJYbRM…`) — are DEPLOYED on devnet and RETIRED: the launchpad no longer
> links or CPIs them, `create_launch_marketing` keeps its wire and refuses with
> **6090 `MarketingRetiredUseSplit`**, and the crates stay in the tree until
> the founder removes them (the deployed DEX still admits the paperhands hook
> id on legacy mints). The mechanic lives in the launchpad's
> `programs/sigma-launchpad/src/marketing/{mod,state,math,merkle}.rs` —
> `MarketingAllocation ["allocation", mint]` (178 B), the vault
> `["marketing_vault", mint]` (authority = the MARKET PDA), `MarketingClaim
> ["mclaim", allocation, claimant]` (81 B), `MarketingAuthority
> ["marketing_authority"]`; instructions `set_marketing_authority`,
> `publish_marketing_snapshot`, `claim_marketing`, `settle_marketing`,
> `pay_paper_hands_tax`; errors 6072–6089 — and the paper-hands RULE lives in
> sigma_gold's composite hook (`PaperHandsRow ["ph", mint, wallet]`,
> `enroll_allocation`, `grant_excess`, extra 9). The "A → Token-2022 → A"
> re-entry reasoning below still holds: the launchpad owns the vault and
> moves tokens, sigma_gold is the hook, and the two never re-enter.
> Constants: launchpad `MARKETING_MIN_BPS 100`, `MARKETING_MAX_BPS 2000`,
> `MARKETING_WALLETS_PER_PERCENT 5`, `MARKETING_MIN/MAX_WINDOW_SECONDS` 86_400 /
> 1_814_400, `MARKETING_CLAIM_GRACE_SECONDS 604_800`, `MARKETING_WALLET_CAP_BPS
> 500`, `PAPER_HANDS_TAX_BPS 3300`; sigma_gold `FREE_BPS 2000`, `TAX_BPS 3300`,
> `WINDOW_SECONDS 86_400`, `TAX_PERIOD_SECONDS 604_800` — `verify-marketing`
> §6c pins the client mirrors against them.

Three crates. Dependency direction (no cycles):
`sigma-launchpad → sigma-marketing → sigma-paperhands`, `sigma-launchpad → sigma-paperhands`,
`sigma-dex` pins the paper-hands id as a constant (no crate dependency, the
DEX pattern for the launchpad id). `sigma-paperhands` pins the marketing id
as a constant.

Program ids (keypairs exist under gitignored `target/deploy/`):

| crate | lib name | id |
| --- | --- | --- |
| `sigma-marketing` | `sigma_marketing` | `Aj6URzsSQHM5HtYfQBSBphPHs1SD4UphTgJzKdFEa7mQ` |
| `sigma-paperhands` | `sigma_paperhands` | `NJYbRMyadkjMGdns2kpKqub7eUdkT3xw3Jc74uT7Fi2` |

Both must appear in `Anchor.toml [programs.localnet]` and in
`scripts/test-localnet.sh`'s `PROGRAM_NAMES`.

**Why two new programs and not one.** Solana forbids A → Token-2022 → A
re-entry. The program that owns the vault and transfers the hooked mint
(`claim`, `sweep`, `pay_paper_hands_tax`) therefore cannot be the mint's hook
program. Bagwork solved this by paying claims from the launchpad; here the
rules live in `sigma-paperhands` and the money in `sigma-marketing`. Every
transfer of the launch mint that `sigma-marketing` performs goes
`marketing → Token-2022 → paperhands`, which is allowed.

### 2.1 `sigma-paperhands` — the hook (new)

Files: `Cargo.toml` (anchor-lang 0.31.1 with `init-if-needed` and
`interface-instructions`; anchor-spl 0.31.1; `spl-transfer-hook-interface = "0.9.0"`;
`spl-tlv-account-resolution = "0.9.0"` — exactly the Bagwork crate's
dependency block), `src/{lib,state,constants,errors}.rs`.

Constants:

```rust
pub const EXTRA_ACCOUNT_METAS_SEED: &[u8] = b"extra-account-metas";
pub const ROW_SEED: &[u8] = b"ph";                 // ["ph", mint, wallet]
pub const MARKETING_ALLOCATION_SEED: &[u8] = b"allocation";
pub const MARKETING_PROGRAM_ID: Pubkey = pubkey!("Aj6URzsSQHM5HtYfQBSBphPHs1SD4UphTgJzKdFEa7mQ");
pub const TAX_PERIOD_SECONDS: i64 = 7 * 86_400;     // measured from Allocation.launch_at
pub const WINDOW_SECONDS: i64 = 86_400;            // rolling, re-anchored by every outflow (Bagwork A8)
pub const FREE_BPS: u64 = 2_000;                   // 20% of the wallet's claimed amount per window
pub const TAX_BPS: u64 = 3_300;                    // 33% of the excess, ceil
pub const BPS: u64 = 10_000;
```

State:

```rust
/// PDA ["ph", mint, wallet]. Created by `enroll` (the claimant pays) on the
/// wallet's first claim. Absent ⇒ the wallet never claimed ⇒ never measured.
#[account] #[derive(InitSpace)]
pub struct PaperHandsRow {
    pub mint: Pubkey,
    pub wallet: Pubkey,
    pub claimed: u64,          // cumulative allocation claimed (the 20% base)
    pub last_outflow_at: i64,  // the rolling clock (0 = no window yet)
    pub window_outflow: u64,   // outflow inside the live window, tax payments included
    pub prepaid_excess: u64,   // allowance bought in the live window: Σ(excess + tax)
    pub bump: u8,
}
```

Instructions:

1. `initialize_extra_account_metas()` — CPI-only. Accounts: `allocation: Signer`
   (PDA `["allocation", mint]` with `seeds::program = MARKETING_PROGRAM_ID` — the
   marketing program signs), `payer: Signer` (mut), `mint: InterfaceAccount<Mint>`,
   `extra_account_meta_list` (mut, seeds `["extra-account-metas", mint]`),
   `system_program`. Creates the validation account (rent from `payer`) with
   exactly two extra metas, Execute's fixed accounts being 0 source, 1 mint,
   2 destination, 3 owner, 4 the list:
   - 5: `ExtraAccountMeta::new_with_pubkey(&allocation.key(), false, false)` — the
     Allocation (for `launch_at`). As built: `new_external_pda_with_seeds` in
     spl-tlv-account-resolution 0.9.0 takes the owning program's INDEX in the
     Execute list, which would need a third extra; the Allocation PDA signs this
     instruction, so its literal key is exactly `PDA(["allocation", mint], MARKETING_PROGRAM_ID)`
     for the mint's life.
   - 6: `ExtraAccountMeta::new_with_seeds([Literal "ph", AccountKey 1, AccountData { account_index: 0, data_index: 32, length: 32 }], false, true)` — the SOURCE owner's row (owner is bytes 32..64 of a token account), writable.
2. `enroll(claimed_total: u64)` — CPI-only (`allocation: Signer` as above).
   Accounts: `allocation`, `payer: Signer` (mut; the claimant, its signature
   propagating through the CPI), `wallet: UncheckedAccount` (== payer key),
   `mint`, `row` (init_if_needed, payer, seeds `["ph", mint, wallet]`),
   `system_program`. Sets `mint`, `wallet`, `claimed = claimed_total`, `bump`;
   leaves the window fields alone on a re-claim.
3. `grant_excess(excess: u64, tax: u64)` — CPI-only. Accounts: `allocation`
   (Signer), `mint`, `row` (mut, must exist → `RowMissing`). If the window has
   expired (`now - last_outflow_at >= WINDOW_SECONDS`, or `last_outflow_at == 0`)
   reset `window_outflow = 0`, `prepaid_excess = 0`, `last_outflow_at = now`
   (a grant opens the window so the tax transfer that follows lands inside
   it). Then `prepaid_excess += excess + tax` (checked). `excess > 0` else
   `InvalidAmount`.
4. `execute(amount: u64)` — `#[interface(spl_transfer_hook_interface::execute)]`.
   Accounts (in Execute order): `source_token` (token::mint = mint), `mint`,
   `destination_token` (token::mint = mint), `owner: UncheckedAccount`,
   `extra_account_meta_list` (seeds-checked), `allocation: UncheckedAccount`
   (extra 5), `row: UncheckedAccount` (extra 6, mut). Logic, in order:
   - `require_transferring(source_token)` — the `TransferHookAccount`
     extension's transferring flag (copy Bagwork's helper); refuse otherwise.
   - If `row` is empty (not a claimant) → Ok. This is the common path: every
     curve buy (source: the curve vault) and every AMM trade (source: the
     pool) exits here.
   - Deserialize `allocation` (owner == MARKETING_PROGRAM_ID, discriminator,
     `mint` matches; else refuse `BadAllocation`): read `launch_at`; if
     `now >= launch_at + TAX_PERIOD_SECONDS` → Ok (the period is over; the
     row is left as is).
   - `src_owner = source_token.owner`; if `src_owner == destination_token.owner`
     AND the destination carries the `ImmutableOwner` extension → Ok (a wallet
     moving between accounts it can never lose; Token-2022 ATAs always carry
     it). A mutable-owner destination is NOT exempt: Token-2022 lets its owner
     be reassigned with `SetAuthority(AccountOwner)`, which invokes no hook, so
     a same-owner move into such an account would be a two-step hand-off to a
     rowless wallet — it is measured like any outflow (as built after review).
   - Deserialize `row` (owner == this program, wallet == src_owner). If
     `last_outflow_at == 0 || now - last_outflow_at >= WINDOW_SECONDS` → reset
     `window_outflow = 0`, `prepaid_excess = 0`.
   - `free = claimed × FREE_BPS / BPS` (floor); `new_out = window_outflow + amount`
     (checked); `needed = new_out.saturating_sub(free)`; require
     `needed <= prepaid_excess` else `PaperHandsTaxDue`.
   - Write `window_outflow = new_out`, `last_outflow_at = now`. Ok.

   Worked check (the arithmetic the client mirrors): claimed 1,000, free 200,
   fresh window. Sell 150 → passes (150 ≤ 200), outflow 150. Sell 100 more →
   needed 50, prepaid 0 → `PaperHandsTaxDue`. Client computes
   `excess = max(0, outflow + amount − free − prepaid) = 50`, `tax = ceil(50 × 0.33) = 17`,
   calls `pay_paper_hands_tax(50)`: grant sets prepaid 67; the 17-token tax
   transfer passes (outflow 167, needed 0); the 100-token sell passes (outflow
   267, needed 67 ≤ 67). After 24 quiet hours the window resets.

   Errors: `Unauthorized`, `NotTransferring`, `RowMissing`, `BadAllocation`,
   `PaperHandsTaxDue`, `InvalidAmount`, `MathOverflow`.

   Unit tests (`cargo test -p sigma-paperhands --lib`) on pure functions
   (`window_expired`, `free_amount`, `needed_excess`, `tax_for_excess`,
   `apply_outflow(row, amount, now, free)`): exactly 20% passes, +1 refused,
   the worked row above, tax ceil (1 → 1, 100 → 33, 3 → 1), reset after 24 h
   and not at 23 h 59 m, grant-then-tax-then-sell sequence, period end
   inclusive (`now == launch_at + 7d` is free), `claimed` growth raises the
   free amount mid-window.

### 2.2 `sigma-marketing` — the allocation (rewrite of v1)

`Cargo.toml` adds `sigma-paperhands = { path = "../sigma-paperhands", features = ["cpi"] }`.
Keep `constants.rs`'s launchpad pin (`LAUNCHPAD_PROGRAM_ID`, `LAUNCHPAD_MARKET_SEED`,
`LAUNCHPAD_MARKET_DISCRIMINATOR`) and the merkle module unchanged.

#### 2.2.1 Constants (delta from v1)

Remove `MIN_VESTING_SECONDS`, `MAX_VESTING_SECONDS`. Add:

```rust
pub const CLAIM_WINDOW_SECONDS: i64 = 7 * 86_400;   // threshold must be met before this closes
pub const CLAIM_GRACE_SECONDS: i64 = 7 * 86_400;    // unchanged: claims stay open this long after the window when the threshold was met
pub const TAX_PERIOD_SECONDS: i64 = 7 * 86_400;     // mirrors sigma_paperhands::TAX_PERIOD_SECONDS (a gate compares them)
pub const DEFAULT_WALLET_CAP_BPS: u16 = 500;
pub const DEFAULT_THRESHOLD_WALLETS: u16 = 100;
pub const MAX_ALLOCATION_BPS: u16 = 2_000;          // unchanged
```

#### 2.2.2 State (exact field order — the client decodes by offset)

```rust
#[account] #[derive(InitSpace)]
pub struct Allocation {
    pub mint: Pubkey,             // 32
    pub founder: Pubkey,          // 32  the launch creator; the only account sweep and the tax can pay
    pub allocation_bps: u16,      // 2
    pub reserved: u64,            // 8   TOTAL_SUPPLY × bps / 10_000, minted here by the launchpad
    pub launch_at: i64,           // 8
    pub claim_end: i64,           // 8   launch_at + CLAIM_WINDOW_SECONDS
    pub tax_end: i64,             // 8   launch_at + TAX_PERIOD_SECONDS
    pub wallet_cap_bps: u16,      // 2
    pub threshold_wallets: u16,   // 2
    pub threshold_met: bool,      // 1
    pub snapshot_root: [u8; 32],  // 32
    pub total_points: u64,        // 8
    pub participant_count: u32,   // 4
    pub snapshot_version: u32,    // 4
    pub snapshot_at: i64,         // 8
    pub total_claimed: u64,       // 8
    pub claimant_count: u32,      // 4
    pub swept: bool,              // 1
    pub vault_bump: u8,           // 1
    pub bump: u8,                 // 1   → 174 payload bytes, 182 with the discriminator
}
#[account] #[derive(InitSpace)]
pub struct Claim { pub allocation: Pubkey, pub claimant: Pubkey, pub claimed: u64, pub bump: u8 }
#[account] #[derive(InitSpace)]
pub struct Config { pub authority: Pubkey, pub paused: bool, pub bump: u8 }
```

#### 2.2.3 Instructions

1. `initialize_config(authority)`, `set_authority`, `set_paused` — as v1.
   `paused` blocks `init_allocation` only (so a paused program makes
   `create_launch_marketing` fail, which the create form must surface).
2. `init_allocation(allocation_bps: u16, reserved: u64)` — **CPI-only from the
   launchpad.** Accounts, in order: `config` · `market: Signer` (PDA
   `["market", mint]`, `seeds::program = LAUNCHPAD_PROGRAM_ID` — only the
   venue introduces a launch here) · `creator: Signer` (mut; payer; becomes
   `founder`) · `mint: InterfaceAccount<Mint>` · `allocation` (init, payer
   creator, `["allocation", mint]`) · `vault` (init, payer creator,
   `["marketing_vault", mint]`, `token::mint = mint`, `token::authority = allocation`,
   `token::token_program = token_program`) · `extra_account_meta_list` (mut,
   `["extra-account-metas", mint]` under `sigma_paperhands::ID`) ·
   `paperhands_program: Program<SigmaPaperhands>` · `token_program: Interface`
   · `system_program`. Checks: `!paused`; `1 ≤ bps ≤ MAX_ALLOCATION_BPS`;
   `reserved > 0`; `token_program.key() == spl_token_2022::ID`; the mint carries
   exactly one extension, `TransferHook { program_id = sigma_paperhands::ID, authority = None }`
   (else `MintNotHooked`) — read via `StateWithExtensions::<Mint>` exactly as
   Bagwork's `initialize` does. Effects: fill every field (`launch_at = now`,
   `claim_end`, `tax_end`, defaults for cap/threshold, snapshot zeros, bumps);
   CPI `sigma_paperhands::initialize_extra_account_metas` with the allocation
   PDA signing (seeds `["allocation", mint, bump]`) and `creator` as payer;
   emit `AllocationCreated { mint, founder, allocation_bps, reserved, launch_at, claim_end, tax_end }`.
   The vault balance is NOT checked here: the launchpad mints `reserved` into
   it right after this CPI returns (§2.3), and the localnet suite asserts it.
3. `publish_snapshot(root, total_points, participant_count)` — as v1 with
   `now < claim_end` (else `SnapshotClosed`).
4. `claim(points: u64, proof: Vec<[u8;32]>)` — accounts, in order:
   `allocation` (mut) · `claim` (init_if_needed, payer claimant,
   `["claim", allocation, claimant]`) · `mint` (address = allocation.mint) ·
   `vault` (mut) · `claimant: Signer` (mut) · `claimant_token` (init_if_needed
   ATA, payer claimant, `associated_token::token_program = token_program`) ·
   `row` (mut, UncheckedAccount `["ph", mint, claimant]` under
   `sigma_paperhands::ID`) · `paperhands_program` · `token_program` ·
   `associated_token_program` · `system_program`, PLUS the hook's accounts as
   **remaining accounts** (the client appends them with
   `addExtraAccountMetasForExecute`). Checks: `!swept`; `snapshot_version > 0`;
   `threshold_met`; `now < claim_end + CLAIM_GRACE_SECONDS` (`ClaimWindowClosed`);
   `claimant != allocation.founder` (`FounderCannotClaim` — settled 2026-10-02:
   the founder may appear on its own board but never claims from its own
   vault; its share stays in the vault and returns to it at `sweep` with the
   rest of the unclaimed remainder); `points > 0`; proof; `entitlement = min(reserved × points / total_points, reserved × wallet_cap_bps / 10_000)`;
   `payout = entitlement.saturating_sub(claim.claimed)` > 0 (`NothingToClaim`);
   `total_claimed + payout ≤ reserved` and `payout ≤ vault.amount` (`Insolvent`).
   Effects: first claim → `claimant_count += 1`; `claim.claimed += payout`;
   `total_claimed += payout`; CPI `sigma_paperhands::enroll(claim.claimed)`
   (allocation signs; payer = claimant); then the hooked transfer
   `vault → claimant_token` via `spl_token_2022::onchain::invoke_transfer_checked`
   with `ctx.remaining_accounts` (the source owner is the allocation PDA, which
   has no row, so the hook passes); emit `Claimed`.
5. `sweep()` — as v1 (permissionless, pays the founder's ATA only), gates:
   `!swept` and (`now ≥ claim_end && !threshold_met`) or
   `now ≥ claim_end + CLAIM_GRACE_SECONDS`; the transfer is hooked (remaining
   accounts). Accounts as v1 (with `founder` slot) — the client appends the
   hook accounts.
6. `pay_paper_hands_tax(excess: u64)` — accounts: `allocation` · `mint` ·
   `claim` (`["claim", allocation, payer]`, must exist → `NotAClaimant`) ·
   `payer: Signer` (mut) · `payer_token` (mut, `token::mint`, `token::authority = payer`)
   · `founder: UncheckedAccount` (address = allocation.founder) ·
   `founder_token` (init_if_needed ATA of founder, payer = payer) · `row` (mut,
   under paperhands) · `paperhands_program` · `token_program` ·
   `associated_token_program` · `system_program` + remaining accounts for the
   hooked transfer. Checks: `now < tax_end` (`NothingDue`); `excess > 0`.
   `tax = ceil(excess × TAX_BPS / BPS)` (u128). Effects: CPI
   `sigma_paperhands::grant_excess(excess, tax)` (allocation signs); hooked
   transfer `payer_token → founder_token` of `tax`; emit
   `PaperHandsTaxPaid { mint, wallet, excess, tax }`.
7. **Removed:** `create_allocation` and everything founder-funded
   (`MintNotFixedSupply`, `NotFounder`, `InvalidVesting`, `InvalidCap`,
   `InvalidThreshold`, vesting math). Pre-deploy, the error enum is renumbered
   freely (§0.8).

Errors (final order): Paused, Unauthorized, AllocationTooLarge, ZeroAllocation,
MintNotHooked, SnapshotClosed, InvalidSnapshot, NoSnapshot, ThresholdNotMet,
ClaimWindowClosed, InvalidProof, InvalidPoints, NothingToClaim, Insolvent,
AlreadySwept, SweepNotYetAllowed, NotAClaimant, NothingDue, MathOverflow,
FounderCannotClaim (6019, appended 2026-10-02). With the founder unable to
claim it never holds a row, so `pay_paper_hands_tax` by the founder is
`NotAClaimant` and the earlier founder tax-0 branch is removed.

Events: `AllocationCreated`, `SnapshotPublished`, `Claimed`, `Swept`,
`PaperHandsTaxPaid`.

Math module: `mul_div` and `entitlement` (points ≤ total or `InvalidPoints`),
plus `tax_for_excess(excess) -> u64` (ceil). Unit tests pin product values (20%
of 1e15 = 2e14; a 5% cap binds a 50% share; tax ceil vectors) — remove the
vesting tests.

Merkle module and its fixture (`da7b734a…ddb6e`) unchanged.

### 2.3 `sigma-launchpad` — appends only (mirroring `claude/bagwork-spec`)

Read the Bagwork branch's `programs/sigma-launchpad/src/lib.rs`
(`git show claude/bagwork-spec:programs/sigma-launchpad/src/lib.rs`) and port
the **shape**, renamed for this feature where the Bagwork rules would leak in:

1. `transfer_launch_token(token_program, from, mint, to, authority, extra: &[AccountInfo], amount, decimals, signer_seeds)`
   → `spl_token_2022::onchain::invoke_transfer_checked(...)`. Every transfer
   of the **launch mint** goes through it with `ctx.remaining_accounts` as
   `extra`: `buy`, `sell`, `buy_v2`, `sell_v2` (token legs only — quote legs are
   untouched), `claim_presale`, `migrate` (vault → pool), `reclaim_big_red`,
   `execute_big_red` (its own token moves, AND its CPIs into the DEX get
   `.with_remaining_accounts(ctx.remaining_accounts.to_vec())` so the pool can
   forward them too). Those handlers take `Context<'_, '_, '_, 'info, T<'info>>`.
   For a legacy or hook-less mint `extra` is ignored, so behaviour, wire and
   every existing client are unchanged (the IDL does not list remaining
   accounts). **Do NOT port** "price what arrived" — that exists for the
   Bagwork transfer-fee extension, which this mint does not carry.
2. `open_market(...)` — the shared Market/BigRedState writer, extracted from
   `create_launch`'s body and used by both `create_launch` and the new
   instruction (behaviour-preserving refactor).
3. `create_launch_marketing(mode: LaunchMode, whitelist_root: [u8;32], delay_seconds: u32, marketing_bps: u16)`
   — accounts, in order, all typed accounts Boxed: `config` (mut) · `market`
   (init) · `mint` (mut; client-created in the same transaction) · `vault_token`
   (init, seeds `["vault", mint]`, `token::token_program = token_program`) ·
   `vault` (PDA `["vault", mint, "auth"]`) · `creator: Signer` (mut) ·
   `big_red_state` (init) · `marketing_config` (`["config"]` under
   `sigma_marketing::ID`) · `marketing_allocation` (mut, `["allocation", mint]`
   under `sigma_marketing::ID`) · `marketing_vault` (mut, `["marketing_vault", mint]`
   under `sigma_marketing::ID`) · `extra_account_meta_list` (mut,
   `["extra-account-metas", mint]` under `sigma_paperhands::ID`) ·
   `marketing_program: Program<SigmaMarketing>` · `paperhands_program: Program<SigmaPaperhands>`
   · `token_program: Interface` · `system_program` · `rent`.
   Checks: `!paused`; `delay_seconds ≤ MAX_LAUNCH_DELAY_SECONDS`;
   `1 ≤ marketing_bps ≤ sigma_marketing::constants::MAX_ALLOCATION_BPS`
   (`MarketingBpsOutOfRange`); `token_program.key() == spl_token_2022::ID`; the
   mint is fresh (`supply == 0`, `decimals == TOKEN_DECIMALS`,
   `mint_authority == Some(market)`, `freeze_authority == None`,
   `MarketingMintNotFresh`) and carries exactly `[TransferHook]` with
   `program_id = sigma_paperhands::ID`, `authority = None`
   (`MarketingMintExtensions`).
   Sequence: `reserved = mul_div(TOTAL_SUPPLY, bps, 10_000)`; CPI
   `sigma_marketing::init_allocation(bps, reserved)` signed by the market
   seeds, `creator` as payer; `mint_to(vault_token, TOTAL_SUPPLY)`;
   `mint_to(marketing_vault, reserved)`; `set_authority(MintTokens, None)`;
   `open_market(...)` with `delay_seconds` exactly as `create_launch`;
   `launch_count += 1`; emit `MarketCreated` (unchanged shape) and
   `MarketingLaunched { mint, creator, marketing_bps, reserved }`.
   Errors appended after the last existing variant: `MarketingBpsOutOfRange`,
   `MarketingMintNotFresh`, `MarketingMintExtensions`. Events appended.
   `Cargo.toml` adds `sigma-marketing` and `sigma-paperhands` with `features = ["cpi"]`.
4. `create_launch` — UNCHANGED wire and behaviour (refactored onto `open_market`).

### 2.4 `sigma-dex` — appends only (mirroring `claude/bagwork-spec`)

1. `constants.rs`: `pub const PAPERHANDS_PROGRAM_ID: Pubkey = pubkey!("NJYbRMyadkjMGdns2kpKqub7eUdkT3xw3Jc74uT7Fi2");`
   with the same drift warning the launchpad pin carries.
2. `reject_hazardous_mint_extensions`: admit `TransferHook { program_id = PAPERHANDS_PROGRAM_ID, authority = None }`;
   keep refusing `TransferFeeConfig` (this mint never carries one) and any
   other hook or a mutable hook authority. Docblock: the founder's Bagwork
   decision quoted there applies ("Sigma's own hook is a known, audited
   extension, not a hazard").
3. `transfer_pool_token(...)` → `invoke_transfer_checked` with the
   instruction's remaining accounts, used by every **pool-token** transfer in
   `swap`, `add_liquidity`, `remove_liquidity` (quote legs untouched); those
   handlers take the `'info` lifetime. **Do NOT port** "credit what arrived".

### 2.5 Deploy order (recorded for the founder; nothing is deployed here)

paperhands → marketing (its `initialize_config`) → DEX (guard) → launchpad.
The launchpad's new instruction CPIs the marketing program, so the marketing
program must exist first; the DEX must admit the hook before the first
marketing coin graduates. `scripts/mainnet-deploy.sh`'s whitelist is a founder
decision and is not edited.

## 3. EVM — deferred

`contracts/evm/SigmaMarketingAllocation.sol` and
`test/evm/MarketingAllocation.t.sol` implemented v1 (founder-funded, vesting)
and are **deleted** in this pass rather than left as a stale twin. The
Robinhood create flow does not offer the option (§7.4); `/api/launchpad/evm/record`
refuses `marketingAllocationBps > 0` with 400 `MARKETING_SOLANA_ONLY`.

## 4. Database (delta)

`MarketingCampaign`: `vestingSecs` → `claimWindowSecs Int @default(604800)`,
`vestEnd` → `claimEnd DateTime?`, add `taxEnd DateTime?`. Keep everything
else. Regenerate the SQL file (CREATE-only; applied 2026-10-02, §0.2). `XAccount` keeps the
`pollGap*` columns from the review pass.

## 5. Backend (delta)

- `constants.ts`: remove `DEFAULT_VESTING_SECS`; add
  `CLAIM_WINDOW_SECS = 604_800`, `TAX_PERIOD_SECS = 604_800`,
  `PAPERHANDS_WINDOW_SECS = 86_400`, `PAPERHANDS_FREE_BPS = 2000`,
  `PAPERHANDS_TAX_BPS = 3300`, keep `CLAIM_GRACE_SECS`, `MAX_ALLOCATION_BPS`,
  `DEFAULT_WALLET_CAP_BPS`, `DEFAULT_THRESHOLD_WALLETS`.
- `onchain/encode.ts`: decoders for the v2 `Allocation` layout (§2.2.2) and a
  `decodePaperHandsRow`; instruction encoders/keys for `claim` (v2 accounts),
  `sweep`, `pay_paper_hands_tax`, `publish_snapshot`, admin ixs. Remove
  `create_allocation`. `pda.ts`: add `paperhandsProgramId()`,
  `extraAccountMetasPda(mint)`, `paperHandsRowPda(mint, wallet)`.
- `poll.ts`: `vestEnd` → `claimEnd`; publish while `now < claimEnd`; CLOSED
  once swept or past `claimEnd + grace`; the adoption rule stays (founder
  must be the creator's wallet and bps must match — now guaranteed by the
  launchpad, kept as defense).
- `poll.ts` **continuation runs (settled 2026-10-02, §11.5).** The day's poll
  STARTS at 7 PM Eastern and CONTINUES at 8, 9, 10 and 11 PM Eastern while
  any eligible account has not been read since that day's 7 PM start
  (`lastPolledAt IS NULL OR lastPolledAt < todaysPollStart(now)`). Each run
  reads at most `MAX_ACCOUNTS_PER_RUN = 200` accounts inside the route's time
  budget, so a day covers ≈1,000 linked accounts with no new infrastructure.
  A continuation hour with nothing left answers
  `{ ok: true, skipped: "POLL_COMPLETE" }` after one count; any hour outside
  7–11 PM answers `NOT_7PM_ET` with no database read; `?force=1` runs a full
  pass regardless. `accountsRemaining` is re-counted from the database after
  the account phase. **Snapshots are written and published only when
  `accountsRemaining == 0`** — a partial day never publishes a partial pie,
  because `claim` pays the full entitlement at once and a later, larger
  snapshot cannot claw back an overstated share. Scores are still recomputed
  every run so the board is current. The `accountsRemaining` of the 11 PM run
  is the honest shortfall and the signal to move the poll to a worker.
  **Holds are for the continuation hours only:** a transient failure
  (`XApiError` 5xx, a dropped connection, a mid-account write error) or a 429
  with nothing fetched holds the account's queue place at 7, 8, 9 and 10 PM;
  at the day's last hour (11 PM, `isLastPollHour`) the same outcome MARKS it
  read-with-error instead (`lastPolledAt = now`, `lastPollError` says it was
  marked at the last hour), so one account that fails every hour cannot keep
  every campaign's snapshot waiting — its since_id did not move, so its day
  of posts is caught up tomorrow, delayed, never lost. An account the budget
  never reached, or the deadline cut mid-walk, stays unread at 11 PM and the
  snapshot is still deferred: that shortfall is the worker signal.
- `leaderboard.ts` / route: when a ticker is selected, return
  `threshold: campaign.thresholdWallets` and `participants` = the count of
  payable wallets the next snapshot would carry (`planSnapshotLeaves` over the
  campaign's `XEngagementScore` rows with points > 0 — users with no Solana
  wallet dropped, users sharing a wallet merged — live, from the DB), so the
  board's number is the `participant_count` the chain latches `threshold_met`
  from, in agreement with §1; the aggregate view returns per-campaign
  `{ ticker, participants, threshold }`. The board's "met" label comes from
  the chain's `threshold_met` (campaigns route `onchain.live`), never from
  this count reaching the threshold.
- `campaigns` route detail: `onchain.live` decodes the v2 layout (claimEnd,
  taxEnd, thresholdMet, participantCount, totalClaimed, claimantCount, swept).
- `scripts/verify-marketing.ts`: drop vesting checks; add the §2.1 worked
  paper-hands vector against a TS `quotePaperHandsTax` mirror; assert the
  v2 encode layouts against the rebuilt IDL (the existing generic IDL loop);
  add an **id parity** section: `sigma-paperhands` `declare_id!` equals the
  DEX pin `PAPERHANDS_PROGRAM_ID` and `.env.example`'s comment, and the
  paper-hands crate's `MARKETING_PROGRAM_ID` equals the marketing `declare_id!`;
  `TAX_PERIOD_SECONDS` equal in both crates.

## 6. API (delta)

- `GET /api/marketing/leaderboard?ticker=` adds `threshold` and `participants`.
- `GET /api/marketing/campaigns` items add `participants`, `threshold`, `claimEnd`, `taxEnd`.
- `POST /api/launchpad/evm/record`: `marketingAllocationBps > 0` → 400 `MARKETING_SOLANA_ONLY`.
- `vercel.json`: `/api/marketing/cron/poll` at `0 23 * * *`, `0 0 * * *`,
  `0 1 * * *`, `0 2 * * *`, `0 3 * * *` and `0 4 * * *` — every UTC hour that
  is 7–11 PM Eastern under either DST offset. The route decides which slot is
  the 7 PM start, which are continuations with work left, and which skip.
- Everything else unchanged.

## 7. Client (delta)

1. **Launch pipeline** (`src/lib/solana/launchPipeline.ts`, additive): when
   `marketingAllocationBps > 0`, the launch transaction is
   `SystemProgram.createAccount(mint, space = getMintLen([ExtensionType.TransferHook]), owner = TOKEN_2022)` ·
   `createInitializeTransferHookInstruction(mint, PublicKey.default /* authority None */, PAPERHANDS_ID, TOKEN_2022)` ·
   `createInitializeMint2Instruction(mint, 6, marketPda, null, TOKEN_2022)` ·
   `buildCreateLaunchMarketingInstruction(...)` (new builder in
   `src/lib/solana/programs.ts`, args `mode, whitelistRoot, delaySeconds, marketingBps`,
   accounts per §2.3.3, instruction data 8 + 1 + 32 + 4 + 2 = 47 bytes). The
   plain path is untouched. `scripts/verify-client-ordinals.ts` gains the case.
2. **Hook accounts on every transfer of a hooked mint**
   (`src/lib/marketing/client/hookAccounts.ts`, new):
   `isPaperHandsMint(connection, mint)` (reads the mint's `TransferHook`
   extension; false for legacy mints) and
   `appendHookAccounts(connection, ix, mint, source, destination, owner)` →
   `addExtraAccountMetasForExecute(connection, ix, PAPERHANDS_ID, source, mint, destination, owner, 0n, "confirmed")`.
   Called (additively) in `src/lib/solana/useSigma.ts` for `buy`/`sell`
   (source/destination/owner per direction), in the DEX swap/liquidity send
   paths (`src/lib/solana/useSigmaDex.ts` / `dexPrograms.ts`), and in the
   marketing client's `claim`, `sweep`, `pay_paper_hands_tax`. Every client
   path derives the token program from the mint account's owner (never
   assumes legacy) — verify `useSigma` already does after Token-2022 stage 2
   and fix additively if not.
3. **Sell path prepay** (`src/lib/marketing/client/paperHands.ts`, new):
   `quotePaperHandsTax({ connection, mint, wallet, amount, now })` reads the
   Allocation and the wallet's row (absent row → `{ applies: false }`; past
   `tax_end` → `{ applies: false }`), computes `free`, the effective window
   (reset if expired), `excess = max(0, outflow + amount − free − prepaid)`,
   `tax = ceil(excess × 0.33)`, returns `{ applies, excess, tax, free, windowOutflow, prepaid, taxEnd }`.
   `buildPayPaperHandsTaxInstruction(...)` per §2.2.3.6. `useSigma.sell`
   (additive): when the mint is hooked and the quote says `excess > 0`,
   prepend the tax instruction (with its own hook accounts) to the sell
   transaction and return `paperHandsTax: { excess, tax }` in the result.
   `SimpleSwapPanel.tsx` (LIVE money path — additive, minimal): render one
   line above the Sell control when a quote applies:
   "Paper-hands tax: {tax} {TICKER} to the founder — you're selling {excess}
   more than your free 20% this 24 h." with the ⓘ linking to the bubble copy.
   Never fork the panel.
4. **Create form** (`LaunchCreateInline.tsx`, `MarketingAllocationConfig.tsx`):
   copy v2 — "An extra {pct}% of the curve supply ({N} tokens) is minted into
   the campaign vault at launch. The curve still receives its full supply.
   Holders who post about {TICKER} on X share it once 100 wallets are on the
   board; for 7 days after launch, selling more than 20% of your claim in a
   day is taxed 33% on the excess, paid to you. Claims made after day 7 are
   never taxed. You can't claim from the vault yourself; whatever goes
   unclaimed returns to you when the campaign closes." (the last two
   sentences settled 2026-10-02, §11.2–11.3). Solana only: on Robinhood the
   card renders `disabled` with badge "Solana only" and info "The EVM twin is
   deferred."
5. **Leaderboard panel**: remove the fund affordance and
   `client/createAllocation.ts`; header meta line
   "Participants {n} / {threshold} wallets" with a thin progress bar when a
   ticker is selected (live from the API); claim button pays the full
   entitlement (copy "Claim {amount} {TICKER}"); `ScoringInfoBubble` v2 adds:
   the formula in plain words ("your share = your points ÷ all points × the
   campaign vault, capped at 5% per wallet"), the threshold sentence, and the
   paper-hands sentence ("For 7 days after launch, moving more than 20% of
   your claim out of your wallet in a day is taxed 33% on the excess, paid to
   the founder. Claims made after day 7 are never taxed."), the tax-period
   line ("The tax period is the first 7 days after launch for everyone: a
   wallet that claims after day 7 is never measured, and one that claims late
   is measured only until day 7.") and `FOUNDER_RULE` ("The launch creator
   can't claim from its own campaign vault; its share returns to it when the
   campaign closes."). When the connected wallet is `allocation.founder` the
   Claim control is replaced by "This is your campaign. The creator's share
   isn't claimable here — whatever goes unclaimed returns to your wallet when
   the campaign closes." No "airdrop" anywhere.
6. **X-connect**: unchanged.

## 8. Integration edits (existing files touched, additively)

`src/lib/solana/programs.ts` (new builder + hook-aware helpers export),
`src/lib/solana/useSigma.ts` (hook accounts; sell prepay),
`src/lib/solana/useSigmaDex.ts` and/or `dexPrograms.ts` (hook accounts),
`src/lib/solana/launchPipeline.ts` (Token-2022 mint path),
`src/components/launchpad/SimpleSwapPanel.tsx` (one tax line),
`src/components/launchpad/LaunchCreateInline.tsx` (copy, Robinhood disabled),
`src/app/api/launchpad/evm/record/route.ts` (refuse), `scripts/verify-client-ordinals.ts`
(case), `scripts/test-localnet.sh` (`sigma_paperhands`), `Anchor.toml`,
`.env.example` (`NEXT_PUBLIC_SIGMA_PAPERHANDS_PROGRAM_ID`, `_MAINNET`),
`package.json` (`verify:rust-units` adds `-p sigma-paperhands`; orchestrator),
`prisma/schema.prisma`, `prisma/sql/2026-09-30-marketing-allocation.sql`,
`scripts/graduation-keeper.ts` (the production graduate → init_pool → migrate
caller: token program read from the mint's owner, pool ATA derived under it,
hook accounts appended to `migrate` — source `vault_token`, destination
`pool_token`, owner the vault authority PDA — and a foreign hook refused
before `graduate`; legacy mints unchanged), and the three programs in
§2.3–§2.4.

## 9. File ownership (v2 build)

| Owner | Paths |
| --- | --- |
| R1 hook | `programs/sigma-paperhands/**` |
| R2 marketing | `programs/sigma-marketing/**` |
| R3 launchpad+dex | `programs/sigma-launchpad/**`, `programs/sigma-dex/**`, `Cargo.lock` (build), the workspace `anchor build` |
| T1 tests | `tests/marketing-allocation.test.ts` |
| B1 backend | `src/lib/marketing/{constants,types,poll,campaigns,leaderboard}.ts`, `src/lib/marketing/onchain/{encode,solana,evm}.ts`, `src/lib/marketing/pda.ts`, `src/app/api/marketing/**`, `src/app/api/launchpad/evm/record/route.ts`, `prisma/**`, `scripts/verify-marketing.ts` |
| C1 client | `src/lib/marketing/client/**`, `src/lib/solana/{programs,useSigma,useSigmaDex,dexPrograms,launchPipeline}.ts`, `scripts/verify-client-ordinals.ts` |
| U1 ui | `src/components/marketing/**`, `src/components/launchpad/{LaunchCreateInline,SimpleSwapPanel}.tsx` |
| orchestrator | `Anchor.toml`, `scripts/test-localnet.sh`, `.env.example`, `package.json`, the EVM deletions, this document |
| as built | `scripts/verify-caller-accounts.ts` (IDL_NAMES gains the two programs); `scripts/graduation-keeper.ts` (token program from the mint owner, hook accounts on `migrate`, foreign hook refused before `graduate` — the production graduation path could not migrate a hooked mint); `src/lib/solana/{describeTxError,txErrorLogs}.ts` (C1, new); the v1 X-connect/leaderboard integration files (§8 of v1) carried forward unchanged |

## 10. Verification

- R1: `cargo test -p sigma-paperhands --lib`. R2: `cargo test -p sigma-marketing --lib`.
- R3: `anchor build > .anchor/anchor-build.log 2>&1` (whole workspace; frame-overflow grep = 0; Box until it is), then confirm the four IDLs' addresses and the new instruction/accounts/errors; `cargo test -p sigma-launchpad -p sigma-dex --lib`.
- T1: `SKIP_BUILD=1 ./scripts/test-localnet.sh tests/marketing-allocation.test.ts` green, `SKIP_BUILD=1 MARKETING_GRADUATION=1 ./scripts/test-localnet.sh tests/marketing-allocation.test.ts` green (`npm run test:anchor:marketing-graduation` — the only on-chain proof of the DEX hook admission and the AMM-side rule), AND `SKIP_BUILD=1 ./scripts/test-localnet.sh tests/big-red.ts` green (the launchpad port must not move a legacy launch); `npx tsx scripts/verify-test-constants.ts`; `npx tsx scripts/verify-caller-accounts.ts`.
- B1/C1/U1: `npx tsc --noEmit`; `npx tsx scripts/verify-marketing.ts`; `npx tsx scripts/verify-client-ordinals.ts`; `npx tsx scripts/verify-square-branding.ts`; `npx prisma validate`; `grep -ri airdrop src/components/marketing src/lib/marketing src/components/launchpad/SimpleSwapPanel.tsx src/components/launchpad/LaunchCreateInline.tsx` empty (the pre-existing `src/lib/marketing/constants.ts` wording included).
- Gates unchanged from v1: `verify:fees`, `verify:launchpad-id-parity`, `verify:secrets`, `verify:community-gate`, `verify:cron-honesty`.

## 10a. As built (v2), where the build departed from the text above — all deliberate

- **Hook**: extra meta 5 is the Allocation's literal key (§2.1). `enroll`
  requires `claimed_total > 0` and monotone (the free base may only grow).
  `grant_excess` and Execute take `row` as UncheckedAccount so a missing row is
  `RowMissing` / pass-through rather than a generic Anchor error; the hook also
  requires `row.wallet == source owner`. The Allocation is read by offset with
  a pinned discriminator `sha256("account:Allocation")[..8] = 939a03b19b1983b0`,
  `mint` at 8..40, `launch_at` at 82..90 — the §2.2.2 field order is load-bearing.
  The self-transfer exemption is **ImmutableOwner-gated** (§2.1 execute, found
  in review: without the gate a claimant could self-move its claim into a plain
  account and hand that account to a fresh key with no hook ever firing); the
  localnet suite performs the hand-off and proves the hook measures it.
- **Marketing**: `pay_paper_hands_tax` refuses `excess == 0` with `NothingDue`;
  its `claim` slot is a seeds-checked UncheckedAccount so a non-claimant gets
  `NotAClaimant`. `tax_for_excess` computes on `sigma_paperhands::constants::{TAX_BPS, BPS}`
  (one source of truth); `TAX_PERIOD_SECONDS` is duplicated by design and gated
  equal. Final errors 6000–6019 in the §2.2.3 order (`FounderCannotClaim`
  appended 2026-10-02). **Founder on the board:** `claim` refuses
  `allocation.founder` (§11.3). The founder therefore never holds a `Claim` or
  a `PaperHandsRow`: its `pay_paper_hands_tax` is `NotAClaimant`, the earlier
  founder tax-0 branch is gone, and the client quote has no founder exemption.
  Its share stays in the vault and returns at `sweep` with the rest. The
  claim-window gates are pure predicates in `math.rs` (`snapshot_open`,
  `claims_open`, `sweep_allowed`) pinned by a timeline unit test, since the
  validator cannot move its clock.
- **DEX guard**: six host unit tests on synthetic Token-2022 mint buffers pin
  the admission arm (paper-hands hook, authority burned) and every refusal arm
  (live hook authority, foreign hook, transfer fee), so the deployed-program
  change is covered without a localnet run.
- **Launchpad**: `create_launch_marketing` has 16 accounts (§2.3.3 order; the
  marketing/paper-hands PDAs are seeds-bound UncheckedAccounts to keep the
  marketing `Config` type out of the launchpad IDL); a non-Token-2022 program
  is refused as `MarketingMintExtensions`; errors 6043–6045 appended;
  `MarketingLaunched` event appended. `open_market` also writes
  `created_at`/`trading_starts_at`. `execute_big_red`'s LP-mint transfer stays
  `transfer_checked` (the LP mint is a plain DEX mint). Pre-existing IDL:
  17 instructions byte-identical, mechanically checked. New `.so` sizes fit
  the devnet programdata (launchpad 955,136 / 1,100,784; dex 543,944 / 759,344).
- **Backend**: pure paper-hands math lives in `src/lib/marketing/onchain/paperHandsMath.ts`
  (bigint, shared by the client quote and the gate); `onchain/evm.ts` is an
  inert seam (deferred twin); `registerMarketingCampaign` refuses non-Solana
  chains with `SOLANA_ONLY`; `participants` = distinct payable wallets with
  points > 0 per the snapshot rule (`countPayableWallets`, the poll's own
  planner), computed live from the DB — equal to the next `participant_count`,
  not a per-user row count; the board's "met" label is the chain's
  `threshold_met`. `reconcilePublished` compares ROOTS only: DB snapshot
  versions legitimately lead the chain's (rows are written before publishes
  the poll could not send). `registerMarketingCampaign` is idempotent per
  `launchId` and the metadata route re-attempts it on its `alreadyRecorded`
  and PENDING-resave paths, so a transient first-save failure is not a
  permanently orphaned allocation. **Paper-hands claims after `tax_end`:**
  the tax period is `launch_at + 7 days` for every wallet (the founder's
  "during the first seven days after launch"), so a wallet whose claim lands
  late in the window — or during the 7-day grace, after `tax_end` — is taxed
  for a shorter period, or never. Settled as intended (§11.2) and stated in
  the product copy.
  **Poll continuation, as built (§11.5):** outside 7–11 PM Eastern the route
  answers `{ ok: true, skipped: "NOT_7PM_ET", easternHour }` before any IO; a
  continuation hour (8–11 PM) first runs ONE count,
  `countAccountsUnpolledSince(todaysPollStart(now))`, and answers
  `{ ok: true, skipped: "POLL_COMPLETE" }` when it is zero (that count is
  unwrapped: a dead database is a 500, as at 7 PM). `loadAccounts(limit,
  notPolledSince)` and the count share one predicate
  (`revokedAt IS NULL AND (lastPolledAt IS NULL OR lastPolledAt < since)`).
  After the loop `accountsRemaining` is RE-COUNTED from the rows; if that
  count throws, `recountFailed` is set, eligible − visited is reported as an
  estimate only, and the snapshot step is deferred (a count that did not
  happen is not a zero). `recomputeScores` runs every hour; when
  `accountsRemaining > 0` the snapshot step — read, discovery, reconcile,
  close, build, write, publish — is skipped for every active campaign
  (`snapshotsDeferred`, `publishSkipped`), so discovery and close also wait
  for the completing hour. A **transient** account failure (`XApiError` 5xx,
  a dropped connection, a mid-account write error) HOLDS the account's queue
  place like a 429 with nothing fetched (`isTransientPollFailure`); a 4xx
  marks it read-with-error. That hold is taken at the continuation hours
  only: when `easternHour(now) === POLL_LAST_HOUR_EASTERN` (`isLastPollHour`,
  decided on the run's clock, never on `force`) the account loop's catch and
  the 429-nothing-fetched arm of `pollAccount` both set `lastPolledAt = now`
  and write a `lastPollError` that says so (`LAST_HOUR_MARK (…): <error>` /
  `RATE_LIMITED until <iso> — nothing fetched; marked at the day's last
  hour …`), the summary counts them in `markedAtLastHour`, and the recount can
  reach zero so the snapshot step runs; a `TIME_BUDGET` cut and accounts never
  started keep their hold at every hour, so a non-zero `accountsRemaining` at
  11 PM is only ever the budget's shortfall. Every X request is bounded by
  `X_REQUEST_TIMEOUT_MS = 15_000` and the loop also checks the deadline
  inside an account's page walk, so one hung call cannot eat the route's
  headroom. `force` bypasses both gates but never the partial-pie rule.
- **Client**: `createMarketingLaunch` lives on `useSigma` (it needs the
  connection and partial signing). A first buy on a hooked launch is a
  **second transaction** sent after the launch confirms: launch + buy serialises
  to 1,246 bytes (1,295 with a Jito tip) against the 1,232-byte legacy packet.
  Consequences accepted: the creator's buy is not guaranteed first and pays
  whatever snipe fee remains when it lands; a failed buy is reported in
  `SigmaTxResult.firstBuy` / `LaunchPipelineResult.firstBuy`, never thrown as a
  failed launch (the launch's own compute limit of 600k CU is ample — measured
  ~122k). A mint hooked by an unknown program is refused before the wallet
  prompt (`FOREIGN_TRANSFER_HOOK`); every ATA/token-program derivation follows
  the mint's owner (legacy unchanged); `dexPrograms.buildSwapInstruction`
  derived `pool_token` with the legacy program — corrected in place.
  **Prepay on every venue**: `useSigma.sell`, `useSigmaDex.swap` (sell side)
  and `useSigmaDex.addLiquidity` (quoted on `max_token_in`) all go through one
  helper, `buildPaperHandsPrepay`, and return `paperHandsTax`. The quote reads
  the Clock sysvar in the same batched read as the row (not the browser clock)
  and quotes the last 60 s of a live window as lapsed, so a boundary race ends
  in a refused-and-retried sell rather than an overpaid tax with no refund
  path. **Sell-all**: when balance < amount + tax the client refuses BEFORE the
  wallet prompt with `PAPER_HANDS_TAX_UNAFFORDABLE`, naming the largest amount
  that fits (`maxSellableWithTax`, `quoteMaxPaperHandsSell` for Max controls).
  `appendHookAccounts` throws `HOOK_ACCOUNTS_UNAVAILABLE` instead of silently
  sending an unhooked transfer when a lagging RPC cannot see the validation
  account. Program errors reach the user as sentences: `txErrorLogs.ts` parses
  the raising program and code from the logs, `describeTxError.ts` maps
  paper-hands / marketing / Token-2022 codes to copy; `TxError` carries
  `logs` and `programError` additively. `describeTxError` uses a row only when
  Anchor's parsed error name is absent or agrees with it (a disagreeing name
  means a stale table and falls back to the generic sentence); it maps
  marketing 6019 `FounderCannotClaim` ("The launch creator cannot claim from
  their own campaign vault; unclaimed tokens return to the creator when the
  campaign closes.") and paper-hands 6003 `BadAllocation`. **No founder
  exemption anywhere in the client** (§11.3): `PaperHandsTaxQuote` no longer
  carries `founderExempt`; `maxSellableWithTax` returns the balance only when
  no quote applies; a founder never holds a row, so never a quote.
- **UI**: the tax line is `src/components/marketing/PaperHandsTaxLine.tsx`,
  mounted as one import and one JSX block in `SimpleSwapPanel`; it renders
  whenever a quote applies with `excess > 0`, quotes on the chain clock through
  the same `quotePaperHandsTax` path the prepay uses (no browser-clock quote),
  and prints decimals from the cached mint decode rather than a second RPC
  read. **The founder's connected wallet** sees, in place of the Claim
  control, "This is your campaign. The creator's share isn't claimable here —
  whatever goes unclaimed returns to your wallet when the campaign closes."
  (decided from the campaigns route's `onchain.live.founder`, or the chain
  read when that is absent); the create card tells the founder the same
  before launch. The board says scores refresh daily from 7 PM Eastern in
  hourly batches finishing by 11 PM; "refreshes at" still names the next 7 PM
  start. The create
  card takes an optional `ticker` prop instead of `chain` and is disabled on
  Robinhood, and `submitRobinhood` always sends `marketingAllocationBps: 0`;
  the success pane's "not registered" notice reads the value actually sent
  (`marketingRequested`), not the toggle. The ⓘ copy is derived from constants
  so the board and the sell panel state the rule identically, and it now says
  what the hook does: the free 20% covers everything that leaves the wallet,
  bought tokens included (buying never counts; selling or transferring always
  does), and the tax leaves the seller's balance. **The vault return is
  founder-triggered**: a `SweepAffordance` under the participation meter shows
  the founder's connected wallet "Return unclaimed $TICKER to your wallet" once
  the program's sweep gate holds — no cron, no server signer — and the create
  card and bubble say the founder *can* return it after the window closes. The
  meter's label ("claims open" / "closed, threshold not met") comes from the
  live on-chain Allocation (`thresholdMet`, `swept`, `claimEnd`), never from
  the DB count; the count itself stays live.
- **Gates**: `scripts/verify-caller-accounts.ts` lists the two new IDLs (it
  was judging the marketing test's `claim` against prediction-escrow's);
  `verify:marketing` (652 checks on 2026-10-02) joins `verify:all`.
  **Localnet, full run (2026-10-02):** `BIGRED_FIRING=1` 120 passing / 6
  pending (the 6 are marketing's two clock-bound specs, pinned in `math.rs`,
  and the four `MARKETING_GRADUATION=1` specs); the stamp
  `scripts/localnet-validated.json` now covers six programs including
  marketing and paper-hands and rides with the commit.
  **Big Red on a hooked pool is proven at runtime** (graduation describe,
  49 passing / 2 pending): a paper-hands launch opts into Big Red, accrues
  the creator leg from hooked curve buys, graduates and migrates with hook
  accounts, and `execute_big_red` fires MANUALLY twice — buyback-only and a
  70/30 split — paying the DEX's exact quote to the creator while the hook
  runs once per hooked transfer, writes no row and taxes nothing. Without
  the hook accounts the fire is refused (`0x7dc8348c`); a split fire that
  forwards only the pool's row is refused at LEG B (`0xa261c2c0`) — **a
  client building `execute_big_red` for a hooked mint must forward BOTH the
  pool's and the Big Red vault's hook rows.** No app code builds that fire
  yet (`appendHookAccounts` call sites are buy/sell/claim/tax; the keeper
  has no fire), so this is the rule for whoever writes it. **`verify:deployed-idl-parity`**
  (new, standalone — run after `anchor build`): rebuilds the deployed commit's
  (8d86e23b) launchpad and DEX IDLs from `git archive` + `anchor idl build`
  and compares every instruction, account, type, event and error on the wire
  against today's IDLs — the launchpad's 17 and the DEX's 9 pre-existing
  instructions are identical, every addition is an append — and pins the two
  `.so` and IDL hashes in `scripts/deployed-program-fingerprints.json` (a
  lockfile: drift fails until re-recorded with `--record`). Not in
  `verify:all` because it compiles the baseline. Three reconciliations the
  branch's own launchpad/DEX lifetimes required: the Big Red source marker in
  `scripts/lib/bigred-source.mjs` and the stripper fixture accept
  `pub fn execute_big_red<'info>(` / `pub fn swap<'info>(`;
  `LAUNCH_TOKEN_DECIMALS` carries the `// mirrors sigma-launchpad::TOKEN_DECIMALS`
  marker `verify:token-decimals` classifies on.

## 11. Decisions — settled by the founder on 2026-10-02

1. **The slider is an extra share of the curve supply.** 20% on a 1e9 curve
   supply mints 200,000,000 tokens into the vault; the true total is 1.2e9.
   The earlier "16.7% of total" framing was a wording error, not a
   discrepancy; nothing in the product describes the vault as a fraction of
   the total supply (§1).
2. **Claims after day 7 are never taxed — intended.** The tax period is the
   first seven days after launch for every wallet. A wallet that first claims
   after `tax_end` is enrolled but never measured; one that claims late in the
   window is measured only until day 7. Stated plainly in the product copy.
3. **The founder cannot claim from its own vault.** `claim` refuses the
   founder (`FounderCannotClaim`). The founder may still appear on the board
   (its posts are real marketing and count toward the 100-wallet threshold);
   its share of the vault stays unclaimed and returns to it with the rest at
   `sweep`. This removes the void-tax-to-self edge entirely.
4. **Claim window 7 days, grace 7 days — confirmed.** One constant each
   (`CLAIM_WINDOW_SECONDS`, `CLAIM_GRACE_SECONDS`).
5. **Daily poll ceiling raised to ≈1,000 accounts** via hourly continuation
   runs from 7 to 11 PM Eastern (§5.9); the day's snapshot publishes only when
   every eligible account has been read. Beyond that, a worker.

**The four questions of the pivot (`docs/marketing-pivot-2026-10-11.md` §4.2),
locked 2026-10-11 (`docs/fee-split-pivot` §6.1 O11):**

6. **The threshold gates claims only, never trading** — `claim_marketing`
   refuses `MarketingThresholdNotMet`; the curve and the DEX never read the
   allocation.
7. **The 7-day tax period anchors on the wallet's FIRST CLAIM**, not on launch
   — `PaperHandsRow.first_claim_at`, set once by `enroll_allocation`; a
   21-day window therefore never outlives a claimant's measured week. (This
   supersedes answer 2 above: "claims after day 7 are never taxed" was the
   launch-anchored rule.)
8. **The met path's remainder burns too** — after the 7-day grace,
   `settle_marketing` burns whatever is unclaimed; nothing reverts to the
   founder on either path. (Supersedes "No burn" in §1 and answer 3's "returns
   to it with the rest at `sweep`".)
9. **The founder's wallet does not count toward the threshold** (excluded
   server-side from `participant_count`) and still cannot claim
   (`MarketingFounderCannotClaim`).

## 11a. Still open (not decisions the build needed)

- **Deploy**: devnet redeploys in the §2.5 order — paperhands, marketing, DEX,
  launchpad; both live `.so` files fit their devnet programdata (§10a).
  Needs the funded upgrade authority; the founder's step.
- **Third-party venues** refuse or mishandle hooked mints; Sigma's curve and
  DEX are the venues.
- **Indexer**: the vault's tokens are on-chain supply but not curve
  circulation; claims move tokens without a `TradeEvent`, so
  `TokenLaunch.circulatingRaw` / market cap slightly understate after claims.
- **Tiers "comments = quote posts"** and **X points into the diamond total**
  stay as in v1.
- **Error-message nit**: `MarketingBpsOutOfRange` says "the slider is 0.01%
  to 20%"; the UI slider offers whole percents. Message-only, rebuilds the IDL.
