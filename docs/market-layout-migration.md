# The Market account layout is not backward compatible

**Status: blocking. Do not deploy `sigma-launchpad-bigred` to the main
launchpad's program id until this is resolved.**

## The break

| program | Market fields | payload | allocated (`8 + INIT_SPACE`) | layout version |
| --- | --- | --- | --- | --- |
| `sigma-launchpad` | 20 | 190 B | 198 B | 1 |
| `sigma-launchpad-bigred` | 24 | 202 B | 210 B | 2 |

The fork **appends** `big_red_enabled`, `big_red_buyback_bps`,
`big_red_target_sol` and `big_red_auto_fired` — 12 bytes. Appending keeps the
shared prefix byte-identical, which is why `marketDecode.ts` reads by offset
without trouble, and it is the right way to add fields.

It is still a hard break in one specific direction, and that direction is the
one this fork is designed for.

## Why appending is not enough here

`programs/sigma-launchpad-bigred/src/constants.rs` states the fork is intended
to be deployed **at the original launchpad's program id** — that is what
`NEXT_PUBLIC_LAUNCHPAD_BIGRED` switches between, and it is why the two programs
are held in lockstep on fees, error codes and account ordering.

Anchor allocates `8 + Market::INIT_SPACE` at `init` and then Borsh-deserializes
the **exact** struct on every later read. There is no partial read and no
default for a missing trailing field. So a Market allocated at 198 bytes by the
main program cannot be read by a program expecting 210: it fails
`AccountDidNotDeserialize`, and every `buy`, `sell`, `graduate` and `migrate` on
that market stops working. Permanently — the account cannot grow itself.

**Markets with the old layout already exist.** `DEPLOY_DEVNET.md` §0 records
`scripts/devnet-smoke.ts` completing a full `create_launch → buy 0.5 SOL` on
devnet on 2026-08-30. Mainnet has never been deployed, so the exposure today is
devnet only — but "devnet only" is a fact about today, not a property of the
design.

## The two ways out

**A. A sibling PDA (recommended).** Move the four Big Red fields into their own
`["bigred_state", mint]` account. `Market`'s layout then stays byte-identical
between the two programs and there is no break at all, in either direction, ever
again. It also matches how `big_red_vault` is already modelled — a separate PDA
rather than a field. Cost: the four Big Red instruction contexts and the TS
client's account lists grow by one account, and `verify-fork-parity`'s ordinal
checks need updating with them.

**B. Realloc on first touch.** Grow an existing Market from 198 to 210 bytes the
first time the fork touches it, with a rent top-up from the caller. Anchor
supports this, but it must run before any `Account<Market>` deserialization —
which means an `UncheckedAccount` and manual decode on the path that does the
growing. Cost: a hand-written deserialization step on the hottest instruction in
the program, on a path that cannot be exercised by the local harness.

**A is recommended.** B puts hand-rolled account decoding on the buy path to
solve a problem A makes unrepresentable.

## What is in place now

- `MARKET_LAYOUT_VERSION` in both programs' `constants.rs` (1 and 2).
- `verify-fork-parity` §4e computes each `Market`'s serialized size from the
  source and fails the build if it moves without the version moving with it —
  so the next field added cannot land silently.

## What is explicitly NOT done

Neither migration is implemented. Writing an on-chain account migration that
cannot be executed or tested here — deploys and live RPC are out of scope for
this work — would be shipping untested code on the path that moves every
market's funds. The decision between A and B is a design call, and it is yours.
