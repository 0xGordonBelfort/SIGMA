# Token-2022 stage 2 — SHIPPED

**Status: BUILT AND DEPLOYED to devnet 2026-09-22.** One commit, launchpad-first.
Upgrades `5MNusNXC…` (launchpad) and `2q9ZRKKQ…` (dex). No extend was needed —
measured, not assumed: launchpad 664,104 of 772,096; dex 437,000 of 527,264.

> The compatibility window is CLOSED. `tests/big-red.ts` no longer proves an old
> client still works — it proves the opposite, asserting `AccountNotEnoughKeys`
> (3005) specifically, so a buy failing for any *other* reason cannot be misread
> as the window having closed.

## What actually shipped, vs what was planned

| # | planned | shipped |
| --- | --- | --- |
| 1 | drop four `Option<>` mint slots | **three**, on buy / sell / claim_presale |
| 2 | delete `staged_transfer` | done, with its error |
| 3 | remove `allow-missing-optionals` | done, both crates |
| 4 | close the `SeedPool` gap | done — **and eleven more like it** |

**`ReclaimBigRed.lp_mint` STAYS OPTIONAL.** Making it required looked consistent
and was wrong: reclaim is reachable on a launch that never graduated, and the LP
mint is created by the DEX's `init_pool`, so there is no account to pass. It
failed with `AccountNotInitialized` (3012) on a legitimate call. It is optional
for exactly the reason `vault_lp` and `creator_lp` are, and is now required only
inside the branch where the LP leg runs (`LpMintRequired`).

**The gap was twelve sites, not one.** Every `associated_token::` constraint in
both programs derived the ATA with the legacy program id. `SeedPool` was merely
the one with no `token_program` field to point at; `Swap`, `InitPool`,
`ModifyLiquidity`, `ExecuteBigRed` and `ReclaimBigRed` had the same defect and a
field sitting right there. Closing one and leaving eleven would have been theatre.

## The one-sentence version

Stage 1 made the programs *accept* Token-2022 and kept every old client working.
Stage 2 removes the compatibility scaffolding — and the scaffolding is what is
currently hiding the `SeedPool` gap, so they come out in the same commit.

## What must land in ONE commit

| # | Change | Why it cannot go alone |
|---|---|---|
| 1 | Drop `Option<>` from the four appended mint slots (`Buy.mint`, `Sell.mint`, `ClaimPresale.mint`, `ReclaimBigRed.lp_mint`) | Once required, `staged_transfer`'s `None` branch is unreachable |
| 2 | Delete `staged_transfer` and `LaunchpadError::MintAccountRequired` | A helper whose fallback cannot fire is a second source of truth about which transfer path runs |
| 3 | Remove `allow-missing-optionals` from both `Cargo.toml`s | Its only purpose was making the append non-breaking. Left on, it silently permits *future* trailing omissions nobody intended |
| 4 | Close the `SeedPool` token-program gap (below) | **This is the one that matters** |

## The `SeedPool` gap, stated precisely

`SeedPool` has no `token_program` field. Its `pool_token` constraint is the
non-init `associated_token::mint = token_mint, associated_token::authority = pool`
form, and with no `associated_token::token_program` clause Anchor derives the
address with the **legacy** program id.

For a Token-2022 mint the real ATA is derived with the Token-2022 program id, so
the two disagree and the constraint rejects. **This fails CLOSED**: graduation of
a Token-2022 token is *blocked*, never mis-routed. A blocked graduation is
recoverable; a pool seeded against the wrong vault address is not.

It is unreachable today because `TRANSPORT_SUPPORT.solana.token2022` is `false`
in `src/lib/launchpad/quoteAssets.ts` and `create_launch` defaults to the legacy
program. **It must be closed before that flag flips** — and flipping that flag is
exactly what stage 2 is for, which is why they are the same commit.

The fix is not a constraint clause: `SeedPool` has no `token_program` field to
point at, and adding one as `Option<>` cannot be referenced from
`associated_token::token_program`. Either append it as **required** (safe — the
`authority` field is PDA-constrained to the launchpad's market, so the launchpad's
`migrate` CPI is the *only* possible caller and it moves in the same commit), or
drop the `associated_token::` constraint and verify the derivation in the handler
where the program can be chosen. Prefer the former; it keeps the check declarative.

⚠️ **Deploy the launchpad BEFORE the DEX** if the required-field route is taken:
extra trailing accounts are ignored (measured, see below), so a new launchpad
passing an account the old DEX does not read is safe, while an old launchpad
missing an account the new DEX requires is not.

## What stage 1 already proved, so stage 2 need not re-litigate it

Both deploy orderings are safe for the *optional* slots, measured rather than
assumed:

- **Client ahead of program** — a 14-key `buy` sent to the 13-account bytecode
  dumped from devnet succeeded and delivered tokens. Extra trailing accounts land
  in `remaining_accounts` and are ignored.
- **Program ahead of client** — `tests/big-red.ts` builds the instruction and
  truncates its account list to 13, the exact pre-upgrade wire format, and the buy
  still succeeds via `allow-missing-optionals`.

**Neither holds once the slots are required.** That is the whole content of
stage 2's risk: it converts an order-independent change into an ordered one.

## The gate that watches this

`npm run verify:client-ordinals` compares every client builder to
`target/idl/*.json` — the **local build**. Between editing a program and deploying
it, the client and the local IDL agree while the deployed program disagrees with
both: the gate is green and production is not.

`npm run verify:client-ordinals -- --deployed` (optional `RPC=…`) compares the
live bytecode hash against the local build and says so. It is not in `verify:all`
on purpose — a build gate that needs an RPC endpoint fails for reasons that are
not the code's fault, the same reasoning `verify-quote-registry.ts` records for
its `--online` probes. **Run it before and after any stage-2 deploy.**

## Explicitly NOT in stage 2

The six reserve writes that credit REQUESTED rather than ARRIVED amounts
(`sigma-dex` 177/249/407/446, `sigma-launchpad` 508/647). Deferred by founder
decision 2026-09-21 and still unreachable: `seed_pool` rejects transfer-fee mints,
`real_sol_reserves` is lamports moved by `system_program::transfer` so no fee
mechanism exists, and `create_launch` inits its mint with no extension clauses so
a launch token structurally cannot carry a fee. Revisit **only** if a fee-bearing
quote asset is ever admitted — at which point it is a blocker, not a cleanup.
