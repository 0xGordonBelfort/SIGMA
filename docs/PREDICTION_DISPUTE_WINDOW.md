# Prediction markets — dispute window

Status: **NOT IMPLEMENTED.** This is a scoped design, not a shipped feature.
Written down because the request to "add a 4–8h dispute window" cannot land
from the app layer, and the reason is specific enough to be worth recording.

## What already holds

**Binary resolution: CONFIRMED, no change needed.** The escrow is a yes/no
market end to end — `WinningSide { None, Yes, No }` and `Side { Yes, No }`
(`programs/prediction-escrow/src/state.rs`), `Comparator { Gte, Lte }` for
price markets, and the composer reads "Resolves YES if {asset} is
Above / Below {threshold}" with YES/NO chips. There is no multi-outcome picker
anywhere in the flow.

**Durations: 5 minutes to 7 days, live as of 2026-08-30.** The program has
enforced `MIN_DURATION_SECS = 300` / `MAX_DURATION_SECS = 604_800` since the
HEAD build; the client capped at 24h only because the deployed build predated
it. The redeploy has happened and was verified by hashing the deployed
ProgramData over RPC (`588952df16de6274`, slot 490287432), so
`DEPLOYED_MAX_DURATION_SEC` is now 604_800.

## Why the dispute window is not here

`prediction-escrow/src/lib.rs:355-366` states the current model plainly:

> THE CREATOR IS THE ORACLE HERE, WITH NO BOND. `resolver` is set to the
> creator at create_market and `host_outcome` is caller-supplied, so for Host
> and Community markets the creator alone names the winning side: they can bet
> heavily, then resolve their own way and take the pot minus fees. There is no
> dispute period, no bond and no independent oracle.

A dispute window is the mitigation for exactly that. It is also **an on-chain
change**: claims are authorised by the program, so an off-chain "hold" would be
theatre — a winner could call `claim` directly and the program would pay. Any
real window has to live where the money does.

## The non-breaking shape, if it is built

The obvious implementation is wrong in a specific way worth stating.

**Do NOT add fields to `Market` or variants to `MarketStatus`.** `Market` is an
Anchor account with `InitSpace`, and `MarketStatus` is a u8 enum inside it.
Growing the struct or renumbering the enum changes the account layout, and
every market PDA already on chain was allocated at the old size — they stop
deserialising. This repo has been bitten by exactly that before (the
"MarketStatus u8 changed + Market layout grew mid-struct" incident).

The non-breaking shape:

1. A **separate `Dispute` PDA**, seeds `["dispute", market]`, created by
   `resolve` rather than stored inside `Market`. New account type, so no
   existing account changes size.
2. `resolve` writes `resolved_at` into that PDA instead of paying out
   immediately.
3. `claim` takes the `Dispute` PDA as an account and requires
   `now >= resolved_at + DISPUTE_WINDOW_SECS`. Adding an account to an
   instruction's context is an interface change (needs a redeploy) but not an
   account-layout change (existing state survives).
4. A `dispute` instruction, bonded, that flips the PDA to contested and routes
   to whatever arbitration the founder chooses. **The arbitration authority is
   a product decision, not a technical one** — without it, a dispute window
   only delays a creator-resolved payout rather than preventing it.

`DISPUTE_WINDOW_SECS`: 4h is the low end of the request and the friendlier one
for 5-minute markets, where an 8h window is 96× the market's own lifetime.
Consider scaling it with duration rather than fixing it.

## What blocks it

A program redeploy, which needs the deploy keypair and is an irreversible
outward action. Beyond that, step 4 needs the founder to name who arbitrates.
