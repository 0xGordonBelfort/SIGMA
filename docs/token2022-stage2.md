# Token-2022 stage 2 — what must land together, and why

**Status: not built. Stage 1 shipped AND DEPLOYED to devnet 2026-09-21
(`2c2d2351`; upgrades `24T65Hbq…` launchpad, `2VnZgZFM…` dex).**

> Devnet now runs stage 1. Source and production agree — verified by
> `npm run verify:client-ordinals -- --deployed` and by a live
> `npm run smoke:client` (create_launch → buy → sell through the web app's own
> builders, slippage guards at the exact client quote, so client curve math and
> on-chain math are proven identical). `sigma_dex`'s programdata was extended by
> 100,000 bytes to fit (deficit was 9,416); it now has ~90,584 bytes of headroom
> and the launchpad ~102,112, so **stage 2 should not need another extend** —
> confirm before assuming it, an extend is irreversible and costs real SOL.
This is a checklist, not a design. It exists because stage 1 deliberately left
three things unfinished in ways that are safe *only while they stay together*,
and the failure mode of doing them piecemeal is not obvious from any one diff.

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
