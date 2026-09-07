# The Market account layout is shared, and stays shared

**Status: resolved.** Option A is implemented. There is nothing to migrate,
because the fields that would have needed migrating never live on `Market`.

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
- **Existing devnet markets need nothing.** They never had these fields. A market
  created before the fork simply has no `BigRedState`, and the only instruction
  that would look for one is a Big Red instruction that market cannot use anyway.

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
