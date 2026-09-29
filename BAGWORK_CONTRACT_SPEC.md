# Bagwork — creator-set tax on every token movement, reflected to holders — Spec

> ⚠️ **NOT the Bag Work bounty board.** `BAG_WORK.md`, `/bag-work` and
> `src/lib/bagwork/` are the hiring platform. This document is the **Bagwork
> smart contract**: a creator-chosen tax on every movement of the token that
> funds holder reflections, guarded by a two-gate sell throttle. Same word,
> different thing.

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

**Revision 4 (2026-09-28).** The tax applies to **every token movement** —
sells, buys and transfers alike, one rule, no exceptions (§2). Transfers are
sells for tax purposes, which retires the "transfers versus sells" open item;
no denylist, no admin key, no exchange exemption. And the floor **lifts the wall
only**: revision 3's "no tax, no tracking" below $500 is withdrawn — a sub-floor
sell or transfer pays the tax, and a sub-floor sell is still measured against
the 5% line (§4.6). That also settles the reading flagged in revision 3. The
suite grows to twenty-nine specs; §6 is back to seven open items.

**Confirmations (2026-09-29).** The founder confirmed all three readings left
open by revision 4, verbatim in the appendix: the floor lifts the wall only, so
the tax and the 5% line apply below $500 and a sub-floor full exit disqualifies
(§4.3, §4.6); a transfer's tax is carved from the amount moved and the receiver
gets the net, the same as a sell's proceeds (§2 — assumption A5 becomes a
decision, and the suite now pins that exact convention); and the tax direction
is both directions, in and out, which closes that item (§6 is down to six).

**Decision (2026-09-29, later): the reward asset is the launch token.** The
accumulator holds launch tokens and reflections pay out in launch tokens (§3);
every tax — buy, sell, transfer — is collected in the launch token and nothing
is ever converted (§2). A claim's payout is the tax's destination, not a taxed
movement (§3, reading A6). The suite pins the unit and grows to thirty specs.
§6 stands at four items, with a note on the count that the founder should read.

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
| Rate | 1.30% of every swap (130 bps) | 0–3% (0–300 bps) of every token movement — sell, buy or transfer — chosen by the creator |
| Set by | the protocol; the creator's cut is derived from it | the creator, once, at token creation |
| Changeable | by the protocol's own config, not by Bagwork | **never** — immutable, no setter, no admin path |
| Destination | the venue's own fee legs (creator / referral / house / LP) | the **reflection accumulator** — a launch-token balance — and from there holders, in launch tokens |
| Defined in | `src/lib/launchpad/fees.ts` and the curve / DEX programs | this spec |

The platform fee is shipped and committed. It is the revenue model. **Bagwork
does not touch it, does not route it, and does not reference it** — not in code,
not in storage, not in a comment. A swap pays both: platform fee (1.30%,
existing) **plus** Bagwork tax (0–3%, creator-chosen). A wallet-to-wallet
transfer pays only the Bagwork tax — there is no venue leg for the platform fee
to sit on, and Bagwork does not invent one. Two contracts, two destinations, no
shared state, no interaction. Turning the tax to zero changes nothing about the
platform fee; turning the platform fee up or down changes nothing about the tax.

**Any code or comment implying the accumulator draws from the platform fee is a
bug.** The accumulator has exactly one source, §2.

## 2. The tax

- `taxBps` is in `[0, 300]`. A value above 300 is refused at creation.
- It is set by the creator **at token creation** and is **immutable
  thereafter**: no setter, no admin path, no upgrade hook, no creator privilege.
  The creator holds no power over it after the constructor returns.
- `taxBps == 0` means **the feature is off**.
- **It triggers on any balance-changing movement of the token** — a sell to
  the pair, a buy from the pair, or a transfer between wallets. Same rate, same
  destination (the accumulator), same immutability. **One rule, no
  exceptions:** no denylist, no admin key, no exchange exemption. (Reflection
  tokens do not get exchange listings, so there is no venue-friction cost to
  weigh.) The floor (§4.6) lifts the wall, never the tax: a sub-floor sell or
  transfer pays it like any other.
- **Transfers are sells for tax purposes.** A transfer out of a wallet is taxed
  at the creator's rate and the tax funds the accumulator, exactly as a sell's
  does. Why: a $500 floor that exempted transfers made fresh-wallet laundering
  free — a whale spins up a wallet, moves $500 into it, clips it out, repeats.
  Taxing the transfer closes that at the source, with no list of addresses and
  nobody to keep it. Transfers are taxed but **not throttled** (§4.5).
- **Every tax is collected in the launch token** (the reward asset, decided
  2026-09-29 — §3): a buy's from the tokens received, a sell's from the tokens
  sold before they reach the venue, a transfer's from the amount moved. Nothing
  is converted at the venue and nothing is ever held in the quote asset.
- It is the **sole funding source** of the reflection accumulator. Nothing else
  feeds the accumulator; the tax feeds nothing else.
- **The creator never receives it**, has no claim on it, and has no path to it.
  A creator who holds the token is an ordinary holder for reflection purposes —
  paid pro-rata like anyone, never paid as creator.

> Decided 2026-09-29 (was assumption A5) — who bears a transfer's tax. The tax
> is **carved from the amount moved: the receiver gets the net**, the same
> shape as a sell, whose proceeds are net of tax. The sender parts with exactly
> what it sent; the receiver gets exactly that minus the tax at the creator's
> rate; the accumulator receives the difference. The suite pins that convention
> and no other: a binding in which the sender is debited the tax on top fails
> five specs (measured against a throwaway double, never committed).

## 3. The reflection accumulator

- Funded by §2 only.
- **Holds the launch token and pays the launch token** (decided 2026-09-29:
  "Native token it is"). Every tax is collected in launch tokens (§2), the
  accumulator is a launch-token balance the contract holds, and a claim moves
  launch tokens from it to the holder. Nothing is converted at the venue, so
  the accumulator never touches the quote asset or the platform fee's path.
- **A claim is the tax's destination, not a taxed movement** (reading A6). The
  payout itself is not taxed: taxing it would route a slice of every claim back
  into the accumulator, make "a claim pays what is claimable" false, and tax
  the same tokens twice on their way to the same holder. Pinned by I30; say if
  it should be otherwise.
- Routes to holders pro-rata, claim-based. The accounting pattern (one global
  reward-per-token index updated on every taxed movement, per-holder checkpoints)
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
the venue. Transfers are taxed (§2) but are not sells for the throttle: they are
neither walled nor measured against the line (§4.5).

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
(§4.6). Below that the wall is lifted — and only the wall: the sell is still
taxed and still measured against the line. That is not an override — it is the
rule's own boundary, and it is the holder's bag size, not anyone's decision.

### 4.3 Gate 2 — the SOFT LINE, 5%

If cumulative sells in the window exceed **5% of the base**, the wallet is
**permanently disqualified from the reflection pool**. The sell itself is
**allowed** (subject only to gate 1). Exactly 5% does not disqualify — "more
than". Under 5%, reflections continue.

Disqualification is **prospective only** (§3): it ends future earnings and
leaves everything already earned claimable.

It is measured on **every sell**, above or below the $500 floor: the floor lifts
the wall only (§4.6), so a sub-floor 100% exit is over the line and disqualifies.
(Revision 3 read "no tracking" as lifting the line too, and flagged it; the
founder's revision-4 words — "the floor only lifts the wall, never the tax" and
"lifts the wall only" — settle it the other way, back to revision 2's
"regardless of bag size". **Confirmed by the founder 2026-09-29:** "the tax and
the five-percent line still apply below five hundred, so a sub-floor full exit
disqualifies".)

Only sells strike it. A transfer of any size — 100% of a bag included — is
taxed (§2) and does not disqualify (§4.5).

Once struck, the line is **per wallet and permanent** (§3): the wallet stays
disqualified through a full exit and any later rebuy.

The 20% cap is absolute at or above the floor and lifted below it. The 5% line
is the disqualification trigger everywhere. Two thresholds on one measured
quantity, two consequences — one of them floor-dependent, the other not.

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
worth well over $500 throughout. Below the floor, gate 1's column reads
"allowed" in every row and gate 2's column is unchanged.

The un-conflation in one line: **a 15% sell succeeds and disqualifies; a 25%
sell reverts and does not.**

### 4.5 Buys and transfers

Never throttled, never disqualifying. The throttle is a **sell** throttle: a
buy from the pair or a transfer between wallets neither opens a window, counts
against one, nor strikes the line — a wallet may transfer 100% of its bag in one
transaction. Both are **taxed** (§2). The tax and the throttle are two
mechanisms with two triggers: the tax fires on every movement, the throttle on
sells alone.

### 4.6 The floor — $500 of current holdings

Without a floor a holder who has sold down to dust is walled for ever: at 20%
of a shrinking window base per day, a bag never reaches zero. The floor is a
dollar figure on the bag as it stands, and it lifts **the wall, and only the
wall**:

- **The wall applies only to a wallet whose current holdings are worth $500
  or more.** "$500 or more" is inclusive: a bag worth exactly $500.00 is
  walled.
- **Below $500 a sell clips out in one transaction — no wall.** Nothing else
  changes: the sell **pays the tax** (§2) and **is measured against the 5%
  line** (§4.3), so a sub-floor 100% exit is taxed and disqualifies. Revision 3
  said "no tax, no tracking" here; both are withdrawn by the founder's
  revision-4 decision ("the floor only lifts the wall, never the tax"),
  confirmed 2026-09-29. The venue's platform fee is unaffected either way (§1).
- **Measured on current holdings**, at the moment of each sell, on the bag
  **before** the sell. Not on lifetime buys — revision 2's assumption A2 is
  retired, and nothing about a wallet's history needs recording for the floor.
- **The rules compose.** A walled sell that lands the bag below $500 is
  measured (and disqualifies if it is over the line); from there the remainder
  clips out — taxed, measured, and in one sell — in the same window whose wall
  the crossing sell exhausted.
- **Transfers ignore the floor in both directions.** A transfer is taxed at any
  bag size and walled at none (§4.5). Splitting a bag into sub-floor wallets
  therefore costs the tax on every transfer and again on every sell, and each
  fresh wallet's exit disqualifies it: laundering costs at least what dumping
  costs, and buys no eligibility.
- **Disqualification is untouched by the floor.** A disqualified wallet below
  $500 clips out like any other; its status persists (§3), and a rebuy at or
  above $500 is walled and still disqualified.
- A wallet whose holdings rise to $500 or more — by buying, by transfers in,
  or by the price moving — is walled from its next sell.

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

| Holdings before the movement | Movement | Gate 1 | Gate 2 | Bagwork tax |
| --- | --- | --- | --- | --- |
| $2,000 | sells 25% | **reverts** | — | — |
| $2,000 | sells 20% | allowed | disqualified | charged |
| $600 | sells 20% ($120) | allowed; the bag is now ~$480, below the floor | disqualified | charged |
| ~$480, same window | sells 100% | **allowed**: no wall | already disqualified | **charged** |
| $300, never sold before | sells 100% | allowed: no wall | **disqualified**: 100% is over the line | **charged** |
| $300, rebought the same day | sells 100% | allowed: the wall stays lifted | still disqualified (§3) | charged |
| that wallet, next day, rebuys $2,000 | sells 25% | **reverts**: walled again | — | — |
| a disqualified wallet, sold to zero, rebuys $2,000 | sells 20% | allowed | still disqualified: the bag inherits it | charged |
| $2,000 | transfers 100% to a fresh wallet | not walled: transfers are not sells | not measured | **charged** on the transfer |
| $300 | transfers 100% out | not walled | not measured | **charged**: the floor lifts the wall, never the tax |
| a whale | transfers $300 to a fresh wallet, which sells 100% | neither is walled | the fresh wallet is disqualified; the whale is not | charged **twice** — on the transfer and on the sell |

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
| I18 | disqualification is prospective: the pre-breach balance is claimed in full, in launch tokens, then nothing more accrues | `test_disqualification_isProspective_accruedStaysClaimable` |
| I19 | at or above $500, a 25% sell reverts | `test_floor_wallHoldsAtOrAbove500Usd_25pctReverts` |
| I20 | below $500, the whole bag clips out in one sell | `test_floor_below500Usd_clipsOutInOneSell` |
| I21 | below $500 the sell is still taxed; the platform fee accrues too | `test_floor_below500Usd_sellIsTaxed_platformFeeToo` |
| I22 | below $500 the line still measures: a 100% exit disqualifies; the wall stays lifted for a rebuy | `test_floor_below500Usd_lineStillMeasures_100pctExitDisqualifies` |
| I23 | the wall lands a bag below the floor; the remainder clips out in one sell, taxed, in the same window | `test_floor_theWallLandsBelowIt_thenTheRemainderClipsOut` |
| I24 | disqualification is per wallet: a rebuy after selling to zero inherits it | `test_disqualification_isPerWallet_aRebuyInheritsIt` |
| I25 | a transfer is taxed at the creator rate, carved from the amount moved: the sender parts with exactly what it sent, the receiver gets the net, the accumulator grows by exactly the difference, in launch tokens | `test_transfer_isTaxedAtTheCreatorRate_intoTheAccumulator` |
| I26 | the transfer tax is linear in `taxBps`, and zero at zero | `test_transfer_taxIsLinearInRate_andZeroAtZero` |
| I27 | a sub-floor holder transferring out still pays the tax, and the accumulator grows by exactly it | `test_transfer_belowTheFloor_stillPaysTheTax` |
| I28 | a transfer is not throttled and disqualifies nobody: 100% out in one transaction | `test_transfer_isNotThrottled_andDoesNotDisqualify` |
| I29 | laundering through a fresh wallet is taxed on the transfer and again on the sell, both in launch tokens at the creator rate; the whale stays walled | `test_launder_viaFreshWallet_isTaxedTwice_andTheWhaleStaysWalled` |
| I30 | reflections pay out in launch tokens: a claim grows the claimer's balance by exactly the amount paid, and the payout is not a taxed movement | `test_claim_paysLaunchTokens_untaxed` |

## 6. Open decisions — NOT decided by this spec

Stated so the implementer asks rather than assumes. None of them changes §1–§4.
**Four items.** Resolved and removed, in order: forfeiture (revision 2, §3:
prospective only); **transfers versus sells** (revision 4, §2: transfers are
sells for tax purposes; the throttle stays a sell throttle, §4.5); **tax
direction** (2026-09-29: both directions, in and out — the suite's buy-side tax
assertions I4, I6 and I12 stand); and the **reward asset** (2026-09-29: the
launch token, §3). The Cashback-premise gate, formerly listed here, is an
implementation step rather than a decision and has moved to §7.

> ⚠️ A count the founder should see. The message that closed the reward asset
> called it "the last open item" and the spec "complete — six decisions, all
> decided, nothing left to flag". Six decisions have been made and no reading
> is flagged. But the founder's own list of 2026-09-28 named seven open items;
> since then two closed (tax direction, reward asset) and one was reclassified
> (the Cashback gate), which leaves the four below. Each changes what gets
> built — where it lives, what a "sell" is, what zero tax switches off, and
> how $500 is read on chain — and none is decided by inference here. They can
> be closed in one message; they cannot be closed by this document.

1. **Chain.** The natural home is EVM: `contracts/evm/SigmaLaunchToken.sol`
   already models creation-time immutables with a creator who holds no
   privileges. On Solana an SPL launch token cannot observe its own transfers —
   the programs refuse Token-2022 transfer hooks and fees outright
   (`reject_hazardous_mint_extensions`) — so a Solana Bagwork would have to
   live venue-side. Not decided here.
2. **Venue recognition.** The tax no longer needs it (every movement is taxed),
   but the throttle does: a "sell" is a movement to a venue, and only sells are
   walled or measured. Before graduation the venue is the curve, after it the
   pool; how Bagwork learns which addresses are venues, and who may tell it, is
   open — but it must not be a creator path.
3. **Feature off.** §2 says `taxBps == 0` turns the feature off. The executable
   spec reads that as the throttle off too (assumption A3). If the throttle
   should apply at zero tax, one test flips.
4. **Valuing holdings in dollars (new in revision 3, assumption A4).** The
   floor is $500 of current holdings and the chain cannot read dollars. Spot
   price from the venue, then quote-to-dollar by a pegged assumption, a policy
   reference, or an oracle; fixed in quote units at creation or read live.
   Assumption A4 states what the suite pins meanwhile. Not decided here.

## 7. What this spec does not change

The 130 bps platform total, its per-tier splits, the curve's snipe tax, and the
fee paths of `SigmaBondingCurve.sol`, `SigmaPool.sol`, `sigma-launchpad` and
`sigma-dex`. If implementing Bagwork requires editing any of those files, that
edit is a separate decision with its own gates.

One implementation step travels with the contract and is not a decision: the
**Cashback-premise gate**. `scripts/verify-fee-invariants.ts` asserts that no
program or contract implements cashback and treats that as the premise of every
check below it. Bagwork is not Cashback — Cashback rebates the **platform fee**
to holders; Bagwork reflects a **creator-set tax** that is not the platform fee
— but it is money to holders and the gate scans by word. Per CLAUDE.md, when
the contract lands that gate is updated deliberately, not read as a break.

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
reading was flagged for confirmation here: "no tracking" was taken to mean a
sub-floor sell cannot strike the 5% line. **Settled by revision 4** ("the floor
only lifts the wall"): the line does measure sub-floor sells, and "no tax" is
withdrawn with it. §4.3, §4.6 and specs I21–I23 now read that way.

### Decision (2026-09-28, revision 4)

> Decision: the tax applies to every token movement — sells, buys, and
> transfers alike. One rule, no exceptions. A transfer out of a wallet is taxed
> at the same creator-set rate (zero to three percent) as a sell, and the tax
> funds the reflection accumulator either way. This retires the "transfers
> versus sells" open item — transfers are sells for tax purposes.
> Why: the five-hundred-dollar floor exemption made fresh-wallet laundering
> free — a whale could spin up a new wallet, receive five hundred, clip it out
> untaxed, repeat. Taxing transfers closes that path at the source. No
> denylist, no admin key, no CEX exemption. Reflection tokens don't get CEX
> listings anyway, so there's no venue-friction cost to weigh.
>
> Unchanged: the 20% hard wall, the five-percent disqualification line, the
> five-hundred-dollar floor (lifts the wall only), prospective-only
> disqualification, permanent inheritance. The platform's 1.3% fee stays a
> separate stream — do not conflate.
> Open items still open: reward asset, tax direction, zero-tax-disables-
> throttle, cashback-premise gate, venue recognition, chain, on-chain dollar
> valuation (A4).

The tax rule is §2; "lifts the wall only" is §4.2, §4.3 and §4.6. Two readings
were flagged here — A5 (who bears a transfer's tax) and the standing of "tax
direction" — and both were confirmed the next day, below.

### Confirmations (2026-09-29)

> The floor reading stands — "lifts the wall only" means the tax and the
> five-percent line still apply below five hundred, so a sub-floor full exit
> disqualifies. That's the right call and it matches what we decided.
> On the two flags: the transfer tax is carved from the amount moved, receiver
> gets the net — same as a sell's proceeds. And tax direction is both
> directions, in and out; close that item, it's not open anymore.

The floor confirmation is §4.3 and §4.6 as they already read. A5 is decided in
§2 and the suite now pins the receiver-gets-the-net convention exactly (I25,
I26, I27, I29 measure the tax as what was sent minus what arrived, with the
sender parting with exactly what it sent). Tax direction is removed from §6.

### Decision (2026-09-29, later): the reward asset

> Native token it is — the accumulator holds launch tokens, reflection pays out
> in launch tokens, and the sell restraints you just named are the whole
> product: five percent exits you from reflection, twenty percent per
> twenty-four hours caps the dump, and the five-hundred-dollar floor lifts the
> wall once you're past it.
> That's the last open item closed. The spec's complete — six decisions, all
> decided, nothing left to flag.

The reward asset is §3, and the suite now pins the unit: I25, I27 and I29
measure the accumulator's growth in launch tokens exactly, and I18 and I30 pin
that a claim grows the claimer's balance by exactly what was paid, untaxed
(reading A6). On "the last open item": see the note at the top of §6 — by the
founder's own list of the day before, four remain.
