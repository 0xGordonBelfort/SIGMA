# Bagwork — creator-set swap tax reflected to holders — Spec

> ⚠️ **NOT the Bag Work bounty board.** `BAG_WORK.md`, `/bag-work` and
> `src/lib/bagwork/` are the hiring platform. This document is the **Bagwork
> smart contract**: a creator-chosen swap tax that funds holder reflections,
> guarded by a two-gate sell throttle. Same word, different thing.

**Status: SPEC, NOT IMPLEMENTED (2026-09-28).** No contract, program, or test
in this repository implements any of it — measured, not assumed: a grep of every
branch, every worktree and every untracked file for `reflection accumulator`,
`sell throttle`, `Bagwork tax` and `disqualif` finds nothing but this file, its
executable half, and unrelated uses of the words. The executable half is
[`test/evm/BagworkSpec.t.sol`](test/evm/BagworkSpec.t.sol): an **abstract**
Foundry suite that compiles today and runs nothing until an implementation binds
it. `scripts/evm/forge-test.mjs` refuses to run a Bagwork contract that has no
binding, so the spec cannot be quietly left unbound.

**Revision 2 (2026-09-28, later the same day).** Two product decisions landed,
quoted verbatim in the appendix: disqualification is **prospective only** (§3,
§4.3), and **the floor lifts the cap** (§4.6). Assumption A1 (the window base)
is confirmed. §6 shrinks from eight open items to seven; forfeiture is no longer
one of them. The suite grows from seventeen specs to twenty-two.

**Revision 3 (2026-09-28).** Two more, also verbatim in the appendix. The floor
is redefined: the wall applies only to wallets whose **current holdings are
worth $500 or more**; below that a sell clips out in one transaction — **no
wall, no tax, no tracking** (§4.6). It is measured on current holdings, not
lifetime buys, so assumption A2 is retired. And disqualification is **per
wallet and permanent**: a wallet that sells to zero and rebuys is still
disqualified (§3). The suite grows to twenty-four specs. One new open item
follows from stating a rule in dollars: how the contract values holdings (§6
item 8, assumption A4).

**Provenance.** The draft being written in the "Holder reflection and
sell-throttle system" session (2026-09-28, chat only, nothing on disk) states the
throttle as ONE gate — "may sell up to 20% of its current balance per 24-hour
window … [exceeding it] permanently disqualifies that wallet from the reflection
pool". That conflates two gates. The founder's clarification and correction of
the same day (quoted in full in the appendix) are the source of truth; this
document is the corrected version, and the draft is superseded by it.

---

## 1. Two fee streams, never conflated

| | Platform fee | Bagwork tax |
| --- | --- | --- |
| Rate | 1.30% of every swap (130 bps) | 0–3% (0–300 bps), chosen by the creator |
| Set by | the protocol; the creator's cut is derived from it | the creator, once, at token creation |
| Changeable | by the protocol's own config, not by Bagwork | **never** — immutable, no setter, no admin path |
| Destination | the venue's own fee legs (creator / referral / house / LP) | the **reflection accumulator**, and from there holders |
| Defined in | `src/lib/launchpad/fees.ts` and the curve / DEX programs | this spec |

The platform fee is shipped and committed. It is the revenue model. **Bagwork
does not touch it, does not route it, and does not reference it** — not in code,
not in storage, not in a comment. A swap pays both: platform fee (1.30%,
existing) **plus** Bagwork tax (0–3%, creator-chosen). Two contracts, two
destinations, no shared state, no interaction. Turning the tax to zero changes
nothing about the platform fee; turning the platform fee up or down changes
nothing about the tax.

**Any code or comment implying the accumulator draws from the platform fee is a
bug.** The accumulator has exactly one source, §2.

## 2. The tax

- `taxBps` is in `[0, 300]`. A value above 300 is refused at creation.
- It is set by the creator **at token creation** and is **immutable
  thereafter**: no setter, no admin path, no upgrade hook, no creator privilege.
  The creator holds no power over it after the constructor returns.
- `taxBps == 0` means **the feature is off**.
- The tax is charged on swaps at the venue, in both directions — a buy pays it
  and a sell pays it (reading of "a swap pays … + Bagwork tax"; see §6 if the
  founder means sells only). One exception: a sell by a wallet whose current
  holdings are worth less than $500 clips out **untaxed** (§4.6).
- It is the **sole funding source** of the reflection accumulator. Nothing else
  feeds the accumulator; the tax feeds nothing else.
- **The creator never receives it**, has no claim on it, and has no path to it.
  A creator who holds the token is an ordinary holder for reflection purposes —
  paid pro-rata like anyone, never paid as creator.

## 3. The reflection accumulator

- Funded by §2 only.
- Routes to holders pro-rata, claim-based. The accounting pattern (one global
  reward-per-token index updated on every taxed swap, per-holder checkpoints)
  is the implementer's; this spec constrains sources, destinations and
  eligibility, not the arithmetic.
- A holder can lose eligibility **permanently** (§4, gate 2), and the loss is
  **prospective only.** From the breaching sell forward the wallet earns
  nothing new. Everything accrued and unclaimed before that moment **stays
  claimable**, and a claim by a disqualified wallet pays it in full. Forfeiture
  applies to future earnings, never to what was already earned. Nothing a
  disqualified wallet stops earning goes to the creator; it stays with the
  pool's remaining eligible holders by the accumulator's own arithmetic.
- Disqualification is **per wallet and permanent**. A disqualified wallet that
  sells to zero and later rebuys is still disqualified: the new bag inherits
  the old status. There is no path back to eligibility — not by time, not by
  emptying the wallet, not by any admin or creator action (none exists).

## 4. The sell throttle — TWO gates, not one

Lives entirely inside Bagwork. Unaffected by the platform fee: it measures
**tokens sold at the venue**, and the platform fee is charged on the quote leg by
the venue.

### 4.1 What is measured

Per wallet, per **24-hour window**. A window opens at the wallet's first sell
after the previous window expired (or its first sell ever) and lasts 24 hours.
The **base** is the wallet's balance at the moment the window opens. Every sell
inside the window accumulates against that one base. When the window expires,
the next sell opens a new window with a fresh base.

> Assumption A1 — "current balance" means the balance when the window opens.
> The other reading, each sell measured against the balance at that moment,
> lets a wallet sell 20%, then 20% of the remainder, and so on: 1 − 0.8ⁿ of its
> holdings per day, which is not a wall. Rejected on that ground.
> **Confirmed by the founder 2026-09-28**, and the suite enforces it — measured,
> not read: against a throwaway binding of each reading (never committed),
> `test_hardWall_above20pct_reverts`, `test_hardWall_isCumulativeOnTheWindowBase`,
> `test_hardWall_resetsAfter24h` and `test_disqualified_isStillBoundByTheHardWall`
> fail under the remainder reading and pass under the window-open reading. The
> other twenty pass under both, which is right: they are not about the base.

### 4.2 Gate 1 — the HARD WALL, 20%

Cumulative sells in the window may not exceed **20% of the base**. A sell that
would push past it **reverts**. No override: no admin, no creator path, no
exemption, and being disqualified does not lift it. Exactly 20% is allowed.

It applies only to a wallet whose **current holdings are worth $500 or more**
(§4.6). Below that Bagwork does not see the sell at all. That is not an
override — it is the rule's own boundary, and it is the holder's bag size, not
anyone's decision.

### 4.3 Gate 2 — the SOFT LINE, 5%

If cumulative sells in the window exceed **5% of the base**, the wallet is
**permanently disqualified from the reflection pool**. The sell itself is
**allowed** (subject only to gate 1). Exactly 5% does not disqualify — "more
than". Under 5%, reflections continue.

Disqualification is **prospective only** (§3): it ends future earnings and
leaves everything already earned claimable.

It is measured only where Bagwork is tracking — a wallet whose current holdings
are worth $500 or more (§4.6). A sub-floor sell is not tracked, so it cannot
strike the line. (Revision 2 said the line applied "regardless of bag size".
That was written against the old token-denominated floor and is superseded by
"no tracking" below the $500 floor; the reading is flagged for confirmation in
the appendix.)

Once struck, the line is **per wallet and permanent** (§3): the wallet stays
disqualified through a full exit and any later rebuy.

At or above the floor the 20% cap is absolute and the 5% line is the
disqualification trigger. They are two thresholds on one measured quantity,
with two different consequences. Below the floor, neither is measured.

### 4.4 Worked examples (base = 1,000 tokens)

| Sells in the window | Gate 1 | Gate 2 |
| --- | --- | --- |
| 50 | allowed | still eligible (exactly 5%) |
| 50 + 1 wei | allowed | **disqualified** |
| 150 | allowed | disqualified |
| 200 | allowed (exactly 20%) | disqualified |
| 200 + 1 wei | **reverts**, state unchanged | unchanged — a reverted sell disqualifies nobody |
| 100, then 100 | both allowed (cumulative 200) | disqualified on the first |
| 100, 100, then 1 wei | third **reverts** | — |
| 30, then 30 | both allowed | disqualified on the second (cumulative 60 > 50) |
| 30, wait 24 h, 30 | both allowed | still eligible — new window, new base |

Every row above is a wallet **at or above the $500 floor** (§4.6): the bag is
worth well over $500 throughout. Below the floor neither column applies.

The un-conflation in one line: **a 15% sell succeeds and disqualifies; a 25%
sell reverts and does not.**

### 4.5 Buys

Never throttled, never disqualifying. The throttle is a **sell** throttle.

### 4.6 The floor — $500 of current holdings

Without a floor a holder who has sold down to dust is walled for ever: at 20%
of a shrinking window base per day, a bag never reaches zero. The floor is a
dollar figure on the bag as it stands, and it switches the whole mechanism off
beneath it:

- **The wall applies only to a wallet whose current holdings are worth $500
  or more.** "$500 or more" is inclusive: a bag worth exactly $500.00 is
  walled.
- **Below $500 a sell clips out in one transaction — no wall, no tax, no
  tracking.** Bagwork does not see it: the sell pays no Bagwork tax, is not
  counted against a window, does not open one, and does not move the 5% line.
  The venue's platform fee is unaffected (§1): the exemption is Bagwork's, and
  Bagwork does not reach the platform fee.
- **Measured on current holdings**, at the moment of each sell, on the bag
  **before** the sell. Not on lifetime buys — revision 2's assumption A2 is
  retired, and nothing about a wallet's history needs recording for the floor.
- **The rules compose.** A walled sell that lands the bag below $500 is
  tracked (and disqualifies if it is over the line); from there the remainder
  clips out, untaxed and untracked, in the same window whose wall the crossing
  sell exhausted.
- **Disqualification is untouched by the floor.** A disqualified wallet below
  $500 clips out like any other; its status persists (§3), and a rebuy at or
  above $500 is walled and still disqualified.
- A wallet whose holdings rise to $500 or more — by buying, or by the price
  moving — is tracked from its next sell.

> Assumption A4 — valuation. The rule is stated in dollars and the chain cannot
> read dollars. The venue's spot price turns tokens into quote units; turning
> quote units into dollars needs a rate — exact for a dollar-pegged quote, a
> policy reference or an oracle otherwise. Which rate, and whether the $500 is
> fixed in quote units at creation (this repo's pattern for USD-denominated
> on-chain parameters: `scripts/evm/deploy-launchpad.ts` derives `minBuyQuote`
> from a USD floor and an operator-supplied rate) or read live, is a mechanism
> decision this spec does not make (§6 item 8). The suite pins the rule against
> the CONTRACT'S OWN valuation of a wallet and leaves the mechanism to the
> binding. The $500 itself is decided; confirm the mechanism when it is chosen.

Worked examples (the window base is the bag when the window opened):

| Holdings before the sell | Sells | Gate 1 | Gate 2 | Bagwork tax |
| --- | --- | --- | --- | --- |
| $2,000 | 25% | **reverts** | — | — |
| $2,000 | 20% | allowed | disqualified | charged |
| $600 | 20% ($120) | allowed; the bag is now ~$480, below the floor | disqualified | charged |
| ~$480, same window | 100% | **allowed**: no wall | not measured (already disqualified either way) | **none** |
| $300, never sold before | 100% | allowed: no wall | not measured — still eligible | none |
| $300, again the same day | 100% | allowed: nothing was tracked | still eligible | none |
| that wallet, next day, rebuys $2,000 | 25% | **reverts**: walled again | — | — |
| a disqualified wallet, sold to zero, rebuys $2,000 | 20% | allowed | still disqualified: the bag inherits it | charged |

## 5. Invariants, and the test that pins each

| # | Invariant | Test in `BagworkSpec.t.sol` |
| --- | --- | --- |
| I1 | `taxBps ≤ 300`, refused above | `test_taxBps_isBoundedAt300` |
| I2 | `taxBps` never moves after creation | `test_taxBps_isImmutableAcrossActivity` (+ review: no setter) |
| I3 | `taxBps == 0` is the feature off | `test_taxZero_isFeatureOff` |
| I4 | the tax is linear in `taxBps` | `test_tax_isLinearInRate` |
| I5 | the creator receives none of it | `test_creator_receivesNoneOfTheTax` |
| I6 | the platform fee is independent of the tax | `test_platformFee_isIndependentOfTheTax` |
| I7 | buys are never throttled | `test_buys_areNeverThrottled` |
| I8 | exactly 20% is allowed | `test_hardWall_exactly20pct_isAllowed` |
| I9 | above 20% reverts | `test_hardWall_above20pct_reverts` |
| I10 | the wall is cumulative on the window base | `test_hardWall_isCumulativeOnTheWindowBase` |
| I11 | the window resets after 24 h, not before | `test_hardWall_resetsAfter24h` |
| I12 | exactly 5% keeps reflections | `test_softLine_exactly5pct_keepsReflections` |
| I13 | above 5% disqualifies, the sell succeeds | `test_softLine_above5pct_disqualifies_butTheSellSucceeds` |
| I14 | the line is cumulative within the window | `test_softLine_isCumulativeWithinTheWindow` |
| I15 | disqualification is permanent | `test_disqualification_isPermanent` |
| I16 | the two gates are distinct | `test_gatesAreDistinct_15pctDisqualifies_25pctReverts` |
| I17 | a disqualified wallet is still walled | `test_disqualified_isStillBoundByTheHardWall` |
| I18 | disqualification is prospective: the pre-breach balance is claimed in full, then nothing more accrues | `test_disqualification_isProspective_accruedStaysClaimable` |
| I19 | at or above $500, a 25% sell reverts | `test_floor_wallHoldsAtOrAbove500Usd_25pctReverts` |
| I20 | below $500, the whole bag clips out in one sell | `test_floor_below500Usd_clipsOutInOneSell` |
| I21 | below $500, no Bagwork tax; the platform fee is unaffected | `test_floor_below500Usd_paysNoTax_platformFeeUnchanged` |
| I22 | below $500, nothing is tracked: no disqualification, repeat clip-outs inside 24 h | `test_floor_below500Usd_isNotTracked_noDisqualification` |
| I23 | the wall lands a bag below the floor; the remainder clips out untaxed in the same window | `test_floor_theWallLandsBelowIt_thenTheRemainderClipsOut` |
| I24 | disqualification is per wallet: a rebuy after selling to zero inherits it | `test_disqualification_isPerWallet_aRebuyInheritsIt` |

## 6. Open decisions — NOT decided by this spec

Stated so the implementer asks rather than assumes. None of them changes §1–§4.
The founder confirmed on 2026-09-28 that these seven are still open; forfeiture,
which was the eighth, is decided (§3: prospective only) and removed. Revision 3
adds an eighth of its own, item 8 — new, not on the founder's list, and not
resolved here.

1. **Chain.** The natural home is EVM: `contracts/evm/SigmaLaunchToken.sol`
   already models creation-time immutables with a creator who holds no
   privileges. On Solana an SPL launch token cannot observe its own transfers —
   the programs refuse Token-2022 transfer hooks and fees outright
   (`reject_hazardous_mint_extensions`) — so a Solana Bagwork would have to
   live venue-side. Not decided here.
2. **Venue recognition.** A sell is a swap at the venue. Before graduation the
   venue is the curve, after it the pool; how Bagwork learns which addresses are
   venues, and who may tell it, is open — but it must not be a creator path.
3. **Reward asset.** Whether reflections are paid in the quote asset or the
   launch token. The executable spec is written to be agnostic.
4. **Sells vs. transfers.** The throttle measures venue sells. A wallet-to-wallet
   transfer to a fresh wallet that then sells is an evasion; whether transfers
   count, or fresh wallets inherit a window, is open. The floor (§4.6) adds a
   second angle: a bag split across wallets each worth under $500 clips out
   piece by piece, untracked and untaxed.
5. **Tax direction.** §2 reads "a swap pays" as both directions. If the tax is
   sells-only, say so; the executable spec's buy-side tax assertions then change.
6. **Feature off.** §2 says `taxBps == 0` turns the feature off. The executable
   spec reads that as the throttle off too (assumption A3). If the throttle
   should apply at zero tax, one test flips.
7. **The Cashback premise.** `scripts/verify-fee-invariants.ts` asserts that no
   program or contract implements cashback and treats that as the premise of
   every check below it. Bagwork is not Cashback — Cashback rebates the
   **platform fee** to holders; Bagwork reflects a **creator-set tax** that is
   not the platform fee — but it is money to holders, and the gate scans by
   word. Per CLAUDE.md, when the contract lands that gate is updated
   deliberately, not read as a break.
8. **Valuing holdings in dollars (new in revision 3).** The floor is $500 of
   current holdings and the chain cannot read dollars. Spot price from the
   venue, then quote-to-dollar by a pegged assumption, a policy reference, or
   an oracle; fixed in quote units at creation or read live. Assumption A4
   states what the suite pins meanwhile. Not decided here.

## 7. What this spec does not change

The 130 bps platform total, its per-tier splits, the curve's snipe tax, and the
fee paths of `SigmaBondingCurve.sol`, `SigmaPool.sol`, `sigma-launchpad` and
`sigma-dex`. If implementing Bagwork requires editing any of those files, that
edit is a separate decision with its own gates.

---

## Appendix — the founder's words, verbatim (2026-09-28)

> Clarification — two separate fee streams, do not conflate them.
> The platform fee is already shipped and committed: 1.3% on every swap,
> creator's cut derived from it. That is the revenue model. Do not touch it, do
> not route it, do not reference it inside Bagwork.
> Bagwork is a separate contract with its own tax: zero to three percent, set by
> the creator at token creation, immutable thereafter, zero meaning the feature
> is off. This tax is the sole funding source of the reflection accumulator. It
> routes to holders through the accumulator — the creator never receives it, has
> no claim on it, no setter, no admin path.
> So a swap pays: platform fee (1.3%, existing) + Bagwork tax (0–3%,
> creator-chosen, funds reflections). Two contracts, two destinations, no shared
> state, no interaction. The sell throttle — 20% of current balance per 24h,
> breach disqualifies from the pool permanently — lives entirely inside Bagwork
> and is unaffected by the platform fee.
> If any existing code or comment implies the accumulator draws from the
> platform fee, that is a bug. Fix it.

> Correction to the Bagwork spec: the sell throttle has two gates, not one. Hard
> wall at twenty percent of current balance per twenty-four-hour window — any
> swap exceeding it reverts, no override. Soft line at five percent: selling
> more than five percent in the window disqualifies that wallet from the
> reflection pool permanently, even though the swap itself is allowed. Under
> five percent, reflections continue. The twenty percent cap is absolute; the
> five percent line is the disqualification trigger.

The sentence "breach disqualifies from the pool permanently" in the first block
is the conflation the second block corrects. §4 is the corrected reading.

### Decisions (2026-09-28, later the same day)

> 1. Disqualification is prospective only. A wallet that breaches the five
>    percent line stops earning new reflections from that moment forward. All
>    accrued, unclaimed rewards stay claimable — forfeiture applies to future
>    earnings, never to what they've already earned.
>
> 2. Floor lifts the cap. The twenty percent hard wall applies only while the
>    wallet holds more than five percent of its original buy amount. Once the
>    bag drops to five percent or below of the original buy, the cap is removed
>    entirely and the holder may exit the remainder in a single transaction.
>    The five percent disqualification line still applies independently —
>    breaching it forfeits future reflections regardless of bag size.
>
> Open decisions still open (do not resolve these): reward asset, tax
> direction, whether zero tax disables the throttle, cashback-premise gate,
> transfers versus sells, venue recognition, chain.

Decision 1 is §3 and §4.3; decision 2 is §4.6 as it stood in revision 2. The
seven items named open are §6, in full.

### Decisions (2026-09-28, revision 3)

> Floor: the wall only applies to wallets whose current holdings are five
> hundred dollars or more. Anything below that clips out in one sell — no
> wall, no tax, no tracking. The floor is measured on current holdings, not
> lifetime buys, so A2 is retired.

> Inheritance: disqualification is permanent and per-wallet. A disqualified
> wallet that sells to zero and later rebuys is still disqualified — the new
> bag inherits the old status. No path back to eligibility.

The floor is §4.6 and supersedes revision 2's; inheritance is §3 and §4.3. One
reading is flagged for confirmation: "no tracking" is taken to mean a sub-floor
sell cannot strike the 5% line, which retires revision 2's "the line applies
regardless of bag size" (a sentence written against the old token-denominated
floor). If the line is meant to measure sub-floor sells after all, §4.3, §4.6
and specs I22 and I23 change; nothing else does.
