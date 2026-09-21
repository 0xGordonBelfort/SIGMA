# The Market account layout is shared, and stays shared

**Status: resolved, and since 2026-09-21 unfalsifiable by construction.**
Option A is implemented. There is nothing to migrate, because the fields that
would have needed migrating never live on `Market`.

> ⚠️ **PHASE C (2026-09-21): THERE IS NO LONGER A SECOND PROGRAM.**
> `programs/sigma-launchpad-bigred` was merged into `programs/sigma-launchpad`
> and deleted. Everything below describes a TWO-PROGRAM world and every path it
> cites into the fork crate is dangling — read those as history.
>
> The invariant itself did not weaken; it stopped being a risk. It used to say
> "two programs deployed at one id agree on `Market`'s bytes", which had to be
> asserted by a gate (`verify-fork-parity.mjs`, now retired) because two crates
> can drift. One crate cannot disagree with itself.
>
> What still matters, and is the reason this file is kept: `BigRedState` remains
> a SIBLING PDA (`["bigred_state", mint]`), NOT fields appended to `Market`. That
> was the design choice that made in-place deployment safe, and it is still the
> reason markets created before Big Red are readable today. Appending those four
> fields to `Market` would be an account-layout break wearing a refactor's
> clothes — as true with one program as with two. See
> `programs/sigma-launchpad/src/constants.rs` (`BIG_RED_STATE_SEED`,
> `MARKET_LAYOUT_VERSION`).

## The invariant

| program | Market fields | payload | allocated | layout version |
| --- | --- | --- | --- | --- |
| `sigma-launchpad` | 20 | 190 B | 198 B | 1 |
| `sigma-launchpad-bigred` | 20 | 190 B | 198 B | 1 |

**Byte-identical.** A `Market` written by either program reads in the other,
which is what lets the fork be deployed at the main launchpad's program id — the
thing `NEXT_PUBLIC_LAUNCHPAD_BIGRED` switches — without touching the markets that
already exist there.

`verify-fork-parity` §4e computes each struct's size from the source and requires
both at 190 bytes and the SAME version. Adding a field to `Market` in either
program now fails the build.

## What the break was

The fork briefly **appended** four Big Red fields to `Market`, taking it from 190
bytes to 202 (198 to 210 allocated). Appending is normally the right way to add
fields — the shared prefix stays byte-identical, which is why `marketDecode.ts`
reads by offset without trouble.

It was still a hard break in the one direction this fork is built for. Anchor
allocates `8 + Market::INIT_SPACE` at `init` and Borsh-deserializes the **exact**
struct on every later read: no partial read, no default for a missing trailing
field. A `Market` allocated at 198 bytes by the main program could not be read by
a program expecting 210 — it fails `AccountDidNotDeserialize`, and every `buy`,
`sell`, `graduate` and `migrate` on that market stops working. Permanently: the
account cannot grow itself.

Markets like that exist. `DEPLOY_DEVNET.md` §0 records `scripts/devnet-smoke.ts`
completing a full `create_launch → buy 0.5 SOL` on devnet on 2026-08-30.

## Option A, as implemented

The four fields live in a sibling account:

```rust
// PDA ["bigred_state", mint]
pub struct BigRedState {
    pub mint: Pubkey,      // self-describing when decoded
    pub enabled: bool,
    pub buyback_bps: u16,
    pub target_sol: u64,
    pub auto_fired: bool,
    pub bump: u8,
}                          // 45 bytes payload, 53 allocated
```

- **Created by `create_launch` for every launch**, Big Red on or off. That is
  deliberate: it lets `buy` and `sell` **require** the account with a seed
  constraint. If it were optional, a caller could omit it, and the program would
  read the absence as "Big Red disabled" — which decides whether the creator's
  fee slice goes to their buyback vault or their wallet. That is not a trader's
  choice to make.
- **Ordinals:** the fork adds `big_red_state` immediately after `big_red_vault`
  on `Buy`/`Sell`, and after `creator` on `CreateLaunch`. Every account shared
  with the main program keeps its relative position, which `verify-fork-parity`
  asserts. `src/lib/solana/programs.ts` emits the slots in the same order.
- **It matches how `big_red_vault` was already modelled** — a PDA keyed by mint,
  not a field on `Market`.
- **Existing markets need ONE call — this was wrong here and it mattered.**

  This section used to read: *"Existing devnet markets need nothing. They never
  had these fields. A market created before the fork simply has no
  `BigRedState`, and the only instruction that would look for one is a Big Red
  instruction that market cannot use anyway."*

  **That last clause is false.** `Buy` and `Sell` look for one — deliberately, and
  the reason is good: reading the PDA's ABSENCE as "Big Red disabled" is a
  fee-routing bypass any caller could forge by omitting the account, which is why
  `CreateLaunch` creates it for every launch, Big Red on or off.

  So this fork deploys at the SAME program id as `sigma-launchpad`, and after the
  upgrade every market that already existed has no `BigRedState`: every buy and
  every sell on it fails with `AccountNotInitialized`. Permanently, because
  `create_launch` was the only instruction that could `init` it, and an existing
  market is never created again.

  Option A moved the Market LAYOUT break out of existence and put a different
  break in its place. Only one of the two was closed; the doc asserted otherwise
  and nobody had to check, because a comment answering the question is not
  evidence.

  **The migration, in full:** call `init_big_red_state` once per pre-existing
  market. It is permissionless (a brick nobody can clear is the same as a brick),
  it takes the market PDA so it cannot be created for an arbitrary mint, and it
  writes the DISABLED state — byte-identical to what `create_launch` writes, and
  the only truthful state for a market created before the feature existed.
  Turning Big Red ON remains `configure_big_red`, which is `has_one = creator`,
  so the backfill grants nobody anything.

  `verify-fork-parity §4f` asserts all of that, and fails if the instruction is
  removed, made creator-gated, made to enable, or allowed to run without the
  market PDA.

## Option B, the path not taken

Realloc an existing `Market` from 198 to 210 bytes on first touch, with a rent
top-up from the caller. Anchor supports it, but it has to run **before** any
`Account<Market>` deserialization — which means an `UncheckedAccount` and
hand-written decoding on the hottest instruction in the program.

Retired because it puts hand-rolled account decoding on the buy path to solve a
problem Option A makes unrepresentable, and because it could not have been
tested here: deploys and live RPC are out of scope for this work, so it would
have shipped untested code on the path that moves every market's funds.

## See also

- `programs/sigma-launchpad-bigred/src/state.rs` — `BigRedState`, and the note on
  `Market` saying why it carries no Big Red fields.
- `scripts/verify-fork-parity.mjs` §4e — the size and version invariant.
