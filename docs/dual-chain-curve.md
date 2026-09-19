# The dual-chain curve

**Status: decided, not built.** No code implements this yet. It is written down
so a future session does not read the current two-launchpad layout and conclude
that Sigma runs two independent bonding curves. It does not, and it will not.

## The decision

**One canonical bonding curve, on Solana.** Robinhood (EVM, chain 4663) mirrors
it during bonding — it is a *reader* of the canonical curve's state, not a second
source of truth. After graduation each chain gets its own native liquidity pool.

    bonding      Solana curve is canonical ──mirror──▶ Robinhood reads it
    graduation   each chain seeds its OWN native pool from what it collected
    after        two independent pools, one canonical price history

## Why this needs saying

The repository currently contains a full Solidity bonding curve
(`contracts/evm/SigmaBondingCurve.sol`) alongside the Anchor one, with matching
fee splits, matching curve shape and its own graduation point. Read cold, that
looks like two independent products that happen to share a design. Under this
decision it is not: the EVM curve is the mirrored side, and where the two
disagree the Solana state wins.

That distinction changes what a defect *is*. A divergence between the two
curves' arithmetic is a mirroring bug, not a difference of opinion between two
valid implementations.

## What stays true regardless

These are already enforced and are not up for renegotiation by the mirroring
work:

- **The graduation points differ by design.** Solana graduates at **85 SOL**
  (Pump.fun's point; the Rust is the spec, a token-count invariant, never
  redenominated). Robinhood graduates at **4.2 ETH** (Pons's point; native,
  `GRADUATION_TARGET_WEI`, with `initVirtualQuote = target * 30 / 85` in bigint
  and the one-wei shortfall stated rather than rounded). Each matches its own
  reference venue. Neither is derived from the other or from a dollar figure —
  `verify-curve-parity` §6b refuses any USD derivation of the EVM target and
  requires Solana's threshold to still evaluate to 85 SOL.
- **The 85/30 curve shape, and every seed invariant.** No external seed, no
  creator deposit, no protocol top-up; LP tokens burned; liquidity locked
  permanently. Identical on both chains.
- **Two fee schedules, never blended.** Solana bonding 1.30%
  (0.50 creator / 0.10 referral / 0.20 LP / 0.50 treasury) with a cliff at 15M
  market cap to 0.30%. Robinhood 1.30% flat forever, no cliff
  (0.70 creator / 0.60 platform). Mirroring the *curve* does not mirror the
  *fees*.
- **The LP reserve is held until graduation** and released into the seeded pool.
  Creator payouts flow in real time; everything else is held.

## The seam

**The relay is the single seam.** All cross-chain state crosses at exactly one
place. That is a deliberate constraint, not an implementation detail: one seam
is auditable, and a second one added later for convenience is how the two sides
start disagreeing.

**Bridge fees fold into the USD total.** The user sees one dollar figure. No raw
ETH, wei, SOL or lamports on any surface, and no separate "bridge fee" line —
the same rule gas already follows. If the fee cannot be priced, the surface fails
closed and shows "—" rather than a total that quietly omits it.

## What is deliberately not decided here

- The relay's trust model, liveness assumptions, and what happens to a mirrored
  launch if it stalls.
- Whether the mirrored side accepts trades during a relay outage, or refuses.
- Reconciliation when the two sides disagree — the rule is "Solana wins", but
  the mechanism is unspecified.

Each of those needs its own decision before any of this is built. Writing them
down as open is the point: an unrecorded open question gets silently answered by
whoever implements first.

## See also

- `src/lib/launchpad/bondingProgress.ts` — the graduation points in code, one
  module, per chain.
- `scripts/evm/verify-curve-parity.mjs` — the invariants above, asserted.
- `programs/sigma-launchpad/src/constants.rs` — the canonical Solana constants.
