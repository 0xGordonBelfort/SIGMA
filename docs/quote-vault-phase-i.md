# Phase I — the quote vault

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

**"Big Red requires a system-owned vault."** True, and it stays true — the DEX
pulls SOL with `system_program::transfer(from = user)`, whose source cannot be
a program-owned data account. But Big Red is **conditional per market**
(`if ctx.accounts.big_red_state.enabled`, lib.rs:468 and :644), so a
quote-denominated market can simply run with it disabled. It is a feature gap
in v1, not a blocker on selectability.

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
