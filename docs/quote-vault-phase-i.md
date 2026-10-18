# Phase I — the quote vault

> ⚠️ **CORRECTED 2026-10-17 — implemented and on devnet; the reason quoted below
> is retired.** The status line under this note is the record of when the page
> was written. Since then the launchpad and DEX builds deployed to devnet on
> 2026-10-16 (`f294aa37`, the commit `scripts/deployed-program-fingerprints.json`
> records) carry this design: `QuoteConfig` `["quote", mint]`, the curve's
> `["quote_vault", mint]`, Big Red's `["bigred_vault", mint]`,
> `init_quote_config`, `buy_v2` / `sell_v2`, `migrate`'s quote branch into
> sigma-dex's `init_pool_quote` / `PoolQuote`, and `execute_big_red` paying all
> three legs from the quote vault on a quote market (pinned structurally by
> `tests/big-red.ts` "execute_big_red passes the Big Red quote vault to swap,
> not None").
>
> `TRANSPORT_SUPPORT.solana.nonNative` stays **false**, and not for want of a
> vault: the web client has no pair-market path (src/ builds no
> `init_quote_config`, `buy_v2` or `sell_v2`, and the DEX hook passes no
> `DexQuoteLeg` — F216) and trade accounting values every fill at the SOL rate
> (F217). `scripts/verify-transport-claims.ts` §2c/§2d arm the moment it flips.
> Even with both closed, the deployed program admits only 9-decimal pair assets
> (`QuoteScaleUnsupported`) and refuses any mint with a transfer-fee or
> transfer-hook extension, so USDC (6 dp) waits on the scale round and STRCx
> (8 dp, transfer hook) on the scale round plus Phase E — both founder
> decisions (`docs/pre-launch-marketing-2026-10-17.md` §5 item 7). No quote
> market has been created through the product.
>
> The picker's reasons now live once, in `PAIR_REASON`
> (`src/lib/launchpad/quoteAssets.ts`); the sentence quoted below is pinned out
> of every derived reason by `scripts/verify-pump-pairs.ts` §6d.

**Status: specified, not implemented. Blocked on a two-program deploy.**

What makes 154 of 155 pairs unselectable is one derived reason:

> the curve has no quote vault — it holds lamports on the Market PDA

This is the design for removing it, plus an honest account of what it costs
and what it cannot do yet.

---

## 1. Two blockers I previously stated, one of which was wrong

**"Market's layout is shared between two programs at the same deployed id."**
**No longer true.** That described the Big Red fork, which selected between two
bytecodes at one launchpad id via `NEXT_PUBLIC_LAUNCHPAD_BIGRED`. The fork is
gone — `src/lib/solana/programs.ts:117` records its removal, and `programs/`
holds four independent crates. Correcting it here because it was load-bearing
in the "infeasible" verdict and it is not a constraint any more.

What *is* still true is narrower and still binding: `marketDecode.ts` pins
`MARKET_ACCOUNT_LEN = 8 + 190` and returns null rather than mis-reading a
different length. Four live devnet markets are encoded at that length. So
**Market's byte layout is frozen by live data and one client decoder**, not by
a second program.

**"Big Red requires a system-owned vault."** True today, and it is NOT a reason
to switch Big Red off on a quote market. Big Red operates on the CREATOR FEE
STREAM — the creator's cut of the 1.3% trade tax (0.5% on Solana, 0.7% on EVM)
— and that stream exists on every market whatever the quote asset is. Turning
it off for quote markets would silently delete a creator's revenue mechanism on
73 of the 155 pairs.

What actually changes is the fee's DENOMINATION, and that is a real finding:

```
creator leg today   system_program::transfer(from: user, to: big_red_vault)   lib.rs:475
the vault           Option<SystemAccount<'info>>                              lib.rs:1608
```

`SystemAccount` is system-owned and dataless: lamports only, never SPL tokens.
On a USDC-quoted market the buyer pays USDC, so the creator's 0.5% IS USDC —
`system_program::transfer` cannot move it and that vault cannot hold it. So on
a quote market **the creator fee lands in a token account**, and Big Red's
existing path does not work unchanged.

The constraint that made the vault system-owned is narrower than it reads. It
exists because the DEX pulls its QUOTE side with
`system_program::transfer(from = user)` (sigma-dex/src/lib.rs:188) and Big Red
signs as that user — a source that must be system-owned. The DEX's TOKEN side
already moves by `token_interface::transfer_checked`, which takes an AUTHORITY,
and a PDA can be an authority. On a quote-denominated pool the system-owned
requirement simply does not arise.

So Big Red generalises rather than branches away:

```
SOL market     vault ["bigred", mint]         SystemAccount      UNCHANGED
quote market   vault ["bigred_vault", mint]   token account,     NEW
                                              authority = the
                                              ["bigred", mint] PDA
```

Accrual uses `transfer_checked` into the token vault; the buyback spends it
with the same PDA seeds as signer. The `["bigred", mint]` PDA stays the
identity in both cases — only what it custodies changes, which is the same
"absence means SOL" rule the rest of this design uses.

⚠️ THE FEE LEG AND THE QUOTE MUST SHARE ONE DENOMINATION, ALWAYS. The creator
slice is derived from `fee`, which is derived from the amount the buyer paid.
If a future change ever routes the fee in a different asset from the trade,
the 0.5% stops being 0.5% of anything the buyer recognises. Whatever the quote
is, the fee is in it.

## 1b. Big Red semantics — locked, and verified against the shipped code

Three rules. All three ALREADY HOLD in `execute_big_red` today; they are
written down here because nothing was asserting them, and a one-word edit
would have broken any of them silently.

**1. Custody never leaves the creator.** A buyback buys tokens and they land in
the creator's own account. Verified: the DEX swap passes
`user: big_red_vault` (who pays) and `user_token: ctx.accounts.creator_token`
(who receives) — lib.rs LEG A. The protocol is the AGENT of this spend and
never its beneficiary. No path may route buyback output to the protocol, the
treasury, or anyone else.

**2. Liquidity is the creator's too.** Funds the slider sends to liquidity are
the creator depositing into our DEX pool, withdrawable whenever like any LP
position. Verified: minted LP is swept `to: ctx.accounts.creator_lp`, and the
sweep takes `vault_lp.amount` in full so no creator-funded LP is left sitting
in a protocol PDA.

**3. Big Red works on every market, quote markets included.** It operates on
the creator's fee share, which exists on every market whatever the quote asset
is. The slider is the creator's alone: `buyback_bps` is bounded only by
`<= 10_000`, so 100/0, 0/100 and every ratio between are all valid settings.

`scripts/verify-bigred-custody.ts` asserts all of it. Before it existed, the
1,266 lines of `verify-bigred.mjs` checked sizing, latches and slippage and
never once asked where the output went — so changing `creator_token` to
`vault_token` would have turned a creator buyback into a protocol-owned
position with every gate still green.

## 2. The design: a sibling PDA, not a wider Market

The precedent is already in this repo. `BigRedState` exists as a sibling
`["bigred_state", mint]` precisely because appending its fields to `Market`
was "an account-layout break wearing a refactor's clothes"
(`constants.rs`, `MARKET_LAYOUT_VERSION`). Quote support takes the same shape.

```
QuoteConfig   PDA ["quote", mint]        NEW, fork-only in spirit: absent on
                                          every existing market
    quote_mint      Pubkey
    quote_decimals  u8
    token_program   Pubkey                spl-token or token-2022
    vault_bump      u8

quote vault   token account, authority = Market PDA, mint = quote_mint
```

**`Market` is not touched — not one byte.** Its `u64` fields are reinterpreted,
not redefined: on a market that has a `QuoteConfig`, `virtual_sol`,
`real_sol_reserves`, `lp_reserved_sol` and `lp_fee_reserve` hold **quote base
units** instead of lamports. A `u64` is a `u64`; only the unit changes, and the
unit is named by the sibling account. `MARKET_ACCOUNT_LEN` stays 190, the
decoder keeps working, and the four live markets keep decoding.

Absence of `QuoteConfig` means SOL, which is what every existing market is.
That is the backwards-compatibility story and it needs no migration.

## 3. Scope, counted rather than estimated

**`sigma-launchpad`** — 7 `system_program::transfer` sites and 4
`try_borrow_mut_lamports` mutations become a branch: lamports when there is no
`QuoteConfig`, `transfer_checked` through `token_interface` when there is. The
four-leg fee split (creator / referral / LP / treasury) moves with them.
`graduate` and `migrate` must hand the DEX a quote vault rather than lamports.

**`sigma-dex`** — `Pool.sol_reserves` is documented as "lamports tracked as the
SOL side (mirrors the Pool PDA lamports)". A quote-denominated pool needs its
own vault and the same branch at 2 more transfer sites. **This is the half that
makes Phase I two programs rather than one**: a USDC-quoted curve cannot
graduate into a SOL-quoted pool, so shipping the launchpad alone produces
markets that trade and can never graduate.

**`curve.rs`** needs no change. The constant-product math is unit-agnostic —
`buy_tokens_out(virtual_sol, ...)` does not care whether the number counts
lamports or USDC base units. Only the names are SOL-flavoured.

## 4. What it does NOT unlock

73, not 155. The 82 Token-2022 pairs stay blocked on Phase E, which is
correct: `TRANSPORT_SUPPORT.token2022` is a claim about deployed code and must
not be flipped before the code exists.

And **0 until deployed.** `TRANSPORT_SUPPORT.solana.nonNative` is likewise a
claim about deployed code. Flipping it against an undeployed program makes the
picker offer pairs the chain rejects — the exact failure the derived-gating
design in `pairAvailability.ts` exists to prevent. The selectable count is
therefore 1 for as long as this document says "not implemented", no matter how
much of the code is written.

## 5. The blocker

Implementing this means rewriting the value path of two audited programs that
custody real money, then **upgrading both on-chain**. The upgrade is the
founder's call and the founder's signature; the repo's own rule is that no
program deploys happen without the diff being reported first.

Writing the code without deploying moves the selectable count by zero. Writing
half of it — a vault instruction with no curve wired to it — is the "partial
unwired vault" this work is explicitly not allowed to produce.

So the sequence is: founder approves the redesign in principle → implement both
programs behind localnet tests → report the diff → deploy to devnet → flip
`nonNative` → measure. Step one is not a coding task.
