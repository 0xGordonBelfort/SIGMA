# Phase I — devnet deploy record

**Deployed 2026-09-23. The flag is OFF: nothing points at v2 yet.**

| | program id | slot | size |
|---|---|---|---|
| v1 (live) | `FzxqunrgotJxH1dwi61Kxnv6eg89ZARyM1TYjiVa52dE` | 502531759 | 772,096 |
| v2 (new)  | `G9EfRXpp8vioiwqPffEfYaiMggr4F2CAB2iAwrMUzc8c` | 503019503 | 772,256 |

Upgrade authority on both: `2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp`.
Deploy signature: `65UVtNq11JkAUsJ8yq6m7aVW1pijNcbxdQCKAMBrv9jFkXS564JcHffxsjC8Yevk41PEqn8NWzZGaHcWgBk6rByL`

v1 was **not** upgraded — its last-deployed slot is older than v2's, which is the
check worth repeating before believing any "old id untouched" claim.

## The flag is an env var that already existed

`NEXT_PUBLIC_SIGMA_PROGRAM_ID` (src/lib/solana/programs.ts:95) is what the client
resolves the launchpad from. So the rollout switch needs no code:

```
flip ON      NEXT_PUBLIC_SIGMA_PROGRAM_ID = G9EfRXpp8vioiwqPffEfYaiMggr4F2CAB2iAwrMUzc8c
flip BACK    NEXT_PUBLIC_SIGMA_PROGRAM_ID = FzxqunrgotJxH1dwi61Kxnv6eg89ZARyM1TYjiVa52dE
```

It is a Vercel env var, not a repo value, so flipping it is a founder action and a
web redeploy — deliberately not something a source change can do by accident.

## `declare_id!` moved, and it had to

The repo's `declare_id!` now reads the **v2** address. Anchor's entrypoint checks
`program_id == ID`, so a binary cannot run at an address it was not built for —
a fresh id is impossible without it. The source is therefore AHEAD of what the
flag serves, which is the normal state of a flagged rollout, not a mismatch.

Verified byte-level rather than by reading: the v2 id appears in the .so exactly
once and the v1 id zero times. (`strings` finds neither — the id is stored as raw
32 bytes, so a text grep proves nothing here.)

## v2's Config — this section USED TO SAY v2 WAS INERT, AND IT NO LONGER IS

⚠️ **CORRECTED 2026-09-29.** This heading read "v2 IS INERT UNTIL
`initialize_config` RUNS, AND I DID NOT RUN IT", and the body concluded "v2
accepts no instruction: every handler reads the Config PDA". Measured against the
chain: `getProgramAccounts` on v2 returns **one account, a 134-byte Config PDA**
(`7QKTCHV7bLKx8QJB…`, discriminator `155 12 170 224 30 250 204 130`). So
`initialize_config` HAS run since this was written, and v2 accepts instructions.

A stale claim in this direction is the expensive one: it says a program is safe
to ignore when it is live, and `platform_treasury` — where fee revenue routes —
has already been set by whoever ran it. **Check that value before flipping the
flag rather than trusting this page.**

What remains true: a fresh program id means a fresh Config PDA and **zero
markets**. v2 still has none, which is measured, not assumed — and it is what
made appending `created_at` / `trading_starts_at` to `Market` safe. The four live
devnet markets belong to v1 and v2 cannot see them, so flipping the flag today
still shows an empty board.

## What v2 has that v1 does not

`init_quote_config`, `buy_v2`, `sell_v2`, and the `QuoteConfig` / `quote_vault` /
`bigred_vault` PDAs. `buy`, `sell` and every other instruction are byte-for-byte
identical — the merged diff deletes zero non-comment lines under `programs/`.

## Not in this deploy

> ⚠️ **NOTE 2026-10-17 — landed in a later deploy.** This section is true of the
> 2026-09-23 v2 deploy recorded on this page and is kept as that record. The
> spend half it says is missing has since shipped: in the `f294aa37` launchpad
> on devnet since 2026-10-16 (`scripts/deployed-program-fingerprints.json`),
> `execute_big_red` reads the pot from `big_red_quote_vault` on a quote market
> and passes that vault as `user_quote` to all three legs (`sigma_dex::cpi::swap`
> twice, `add_liquidity` once), and sigma-dex carries `init_pool_quote` /
> `PoolQuote`, so a quote market can graduate into a quote pool. Pinned
> structurally by `tests/big-red.ts` ("execute_big_red passes the Big Red quote
> vault to swap, not None"); no quote market has been created through the
> product: the web client builds no `init_quote_config`, `buy_v2` or `sell_v2`,
> its DEX hook passes no quote leg (F216), and
> `TRANSPORT_SUPPORT.solana.nonNative` is still false — see
> `docs/quote-vault-phase-i.md`'s note.

Big Red cannot yet FIRE on a quote market: `execute_big_red` references
`big_red_quote_vault` zero times and its LEG A pays `sigma_dex::cpi::swap`, which
is SOL/TOKEN by construction. Accrual is proven by the localnet test; the spend
half waits on the sigma-dex quote-pool round.
