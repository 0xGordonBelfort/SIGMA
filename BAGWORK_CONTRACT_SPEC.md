# Bagwork — creator-set tax on every token movement, reflected to holders — Spec

> ⚠️ **NOT the Bag Work bounty board.** `BAG_WORK.md`, `/bag-work` and
> `src/lib/bagwork/` are the hiring platform. This document is the **Bagwork
> smart contract**: a creator-chosen tax on every movement of the token that
> funds holder reflections, guarded by a two-gate throttle on every movement out
> of a wallet. Same word, different thing.

> **The rules follow the wallet, not the pool** (decided 2026-09-30). Sigma is a
> launchpad first, with its own DEX: the bonding curve and the AMM are both the
> venue's own, and every Bagwork rule — the reflection tax (§2), the 20% wall
> (§4.2), the 5% line (§4.3) and the native-asset floor (§4.6) — binds on every
> movement out of a wallet on either one, before and after graduation, with one
> window per wallet spanning both. A wallet that sells on the AMM meets the same
> wall and the same line as one that sells on the curve. There is no venue
> exemption and no AMM-only path around the discipline. Build consequence: the
> rules live where every movement passes — the launch token's own transfer
> path — not in a venue's swap function; a build that hooks the curve's swap
> leaves the AMM open, and the reverse. On EVM that path is the ERC-20's own
> transfer function. On Solana a mint has no code and the SPL Token program
> calls no one, so the mint carries **Sigma's own transfer hook and
> transfer-fee config** (decided 2026-09-30) — the hook enforcing, the fee
> collecting, on every transfer of the mint, the venue's swaps included — one
> rule set, one enforcement point per chain (§7). Pinned by
> I35–I37. The venue's reserves and the accumulator are counterparties, not
> holders, and the token is told which addresses those are at creation and at
> graduation (A9, confirmed 2026-09-30, §4.5, I38).

**Status: IMPLEMENTED ON BOTH CHAINS, NOTHING DEPLOYED (2026-09-30).** The build
is described in [`docs/bagwork-architecture.md`](docs/bagwork-architecture.md) —
where each rule lives, the decisions the spec left to the implementer, what was
measured. On EVM the rules are `contracts/evm/SigmaBagworkToken.sol`'s own
transfer path, created through `SigmaBondingCurve.createBagworkLaunch`; the
executable half of this spec, [`test/evm/BagworkSpec.t.sol`](test/evm/BagworkSpec.t.sol),
is bound to it by `test/evm/SigmaBagworkSpec.t.sol` and all thirty-eight run
green, beside `test/evm/SigmaBagworkFalsification.t.sol`. On Solana the rules are
`programs/sigma-bagwork`, the Token-2022 transfer hook on a mint that also
carries Sigma's transfer-fee config (§7), reached through
`sigma-launchpad::create_launch_bagwork`; the thirty-eight are mirrored by name
in `tests/bagwork.ts`, with the clock-bound ones pinned in the program's own unit
tests because the local validator cannot move its clock. §6's one open item
stands open, as filed.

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
§6 stood at four items, with a note on the count that the founder should read;
they closed the same day, next.

**Decisions (2026-09-29, closing): the spec is complete.** The founder closed
the four remaining items in one message, verbatim in the appendix. **Chain:**
EVM first; a Solana Bagwork is venue-side, "a different architecture", and a
later, separate build (§7). **Venue recognition:** not needed — "the throttle
measures any movement out of the wallet", a sale or a transfer alike, with no
venue check (§4, §4.5). That **reverses revision 4's "taxed but not
throttled"**: a transfer out is now walled and measured exactly like a sale,
and I28, which pinned the exemption, now pins its absence. **Feature off:** the
closing message said zero tax switches the throttle off too; the founder's next
message, the same day, superseded it — zero tax disables the reflection pool
only and both gates stay on, because the throttle is a separate anti-dump
mechanism, not part of the tax system (§2, §4 — assumption A3 becomes a
decision, the other way from what the suite had assumed, and I3 flips).
**Valuation:** live, from the venue's own pools — the token's price from its
pool, the quote's dollar price from the venue's own dollar-stable pool,
multiplied; no external oracle, no fixed rate (§4.6 — assumption A4 becomes a
decision). The suite grows to thirty-one specs. §6 is empty. Two readings the
founder has not stated in so many words stay marked where they live — A6 (§3)
and A7 (§4.1) — and the consequences of the closing decisions are stated where
they bite (§4.5, §4.6); none is an open item.

**Decision (2026-09-29, last): the rolling window.** "The twenty-four-hour
window resets from the last triggered movement out of the wallet", both routes
sharing one window — verbatim in the appendix. The founder asked for it as a
stated assumption beside A1 and A7, and for a spec pinning that a transfer
which hits the cap resets the window exactly as a sale does. It is reading A8
(§4.1): the window stays live until 24 hours after the wallet's **last**
outflow, and every outflow re-anchors that clock — the narrower reading, only
a cap-hitting outflow re-anchors, is stated there with the hole it leaves and
is the one thing left to say a word about. "Both routes share one window"
confirms A7. The suite grows to thirty-four specs (I32 by sale, I33 by
transfer, I34 any size). "That's the last mechanical rule. Everything else is
decided."

**Decisions (2026-09-30): the floor, the clock, the venues — and an amendment.**
Three decisions and one amendment, verbatim in the appendix. **The floor is
$1,000** of current holdings, inclusive, up from $500 (§4.6; every figure in
§4 and §5 and every floor spec — I19–I24, I27, I29, I31, I37 — moves with it;
the founder's earlier words in the appendix keep their $500). **A8 is
confirmed**: the window stays live until 24 hours after the wallet's last
outflow, every outflow re-anchors the clock, cap hit or not, sale or transfer,
and I34 keeps pinning it (§4.1). **The rules bind on the AMM** as on the curve
— venue-agnostic, they follow the wallet, not the pool — stated in the callout
at the top of this document and pinned by I35–I38; it raises one reading, A9
(§4.5): the venue's reserves are counterparties, not holders. **The amendment**
names the two streams — the platform fee, fixed and separate, and the
reflection tax, the creator's only choice (§1); its per-chain figures are the
creator's cut out of the 1.3%, clarified the same day (§1). The founder's message also
lists three items as still open; §6 records them as listed. The suite grows to
thirty-eight specs.

**Decision (2026-09-30, later): both chains, together.** Chain and feature-off
are closed as decided. "Both chains, same spec — EVM and Solana ship together,
not EVM-first-then-Solana"; the rules are identical on both, and the Solana
side enforces them venue-side, which the founder calls an implementation
detail (§7). One consequence is stated in §6 and §7 because the Solana build
cannot meet this spec without it: a venue sees the sales and buys it performs,
not wallet-to-wallet transfers, so on Solana the transfer rules (§2, §4.5)
hold only if the mint itself sees its transfers — a Token-2022 transfer hook,
which the DEX program refuses today. §6 holds that and the price-read
hardening, nothing else.

**Decisions (2026-09-30, last): A9 confirmed, and Sigma's own hook on Sigma's
own launches.** "A9 stands — the venue's reserves and the accumulator are
counterparties, not holders … The token has to be told this at creation and
graduation, or the contract treats them as regular wallets and the whole model
breaks" (§4.5; I38 now also pins that graduation's own liquidity move is not a
taxed movement). And the Solana transfer gap closes the way the rules
require: "allow Sigma's own hook on Sigma's own launches. The
reject_hazardous_mint_extensions guard exists to keep unknown extensions out of
the pool — Sigma's own hook is a known, audited extension, not a hazard." §7
states what that costs the build: the guard admits the extension set Sigma's
own launch mints carry and keeps refusing everything else, and the DEX's swap
math becomes extension-aware. One reading follows and is marked, A10 (§7): a
hook can refuse a transfer but not carve a tax from it, so the tax on Solana
transfers needs Sigma's own transfer-fee config admitted beside the hook, or
every transfer routed through Sigma's program; the decision is read as
covering the fee config. §6 holds the price-read hardening alone.

**Decision (2026-09-30, closing): A10 confirmed — the transfer-fee config,
rate fixed at creation, authority burned.** "It keeps 'receiver gets the net'
exact, standard wallet transfers keep working, and the withheld fees harvest
straight into the accumulator … The one thing to nail: the fee rate is fixed
at creation with the authority burned." §7 reads confirmed and states, with
the founder's one thing, three more the extension's mechanics impose on the
build: the maximum fee unbounded, the withdraw authority the accumulator's
own, and the three untaxed movements — a claim's payout, graduation's seed,
the venue's own moves — kept untaxed by construction, because the extension
itself exempts nothing. §6 holds the price-read hardening alone; A6 is the one
reading left.

**Decision (2026-10-05): the floor is a compiled native-asset constant, one per
chain.** The dollar floor is gone — $1,000, and the $500 before it, are
superseded. The floor is now a constant **compiled into the program in the
chain's native asset**: `FLOOR_SOL`, 10 SOL, in
`programs/sigma-bagwork/src/constants.rs`, and `FLOOR_ETH`, 0.5 ether, in
`contracts/evm/SigmaBagworkToken.sol` (§4.6; every figure in §4 and every floor
spec — I19–I24, I27, I29, I31, I37 — moves with it, and the four spec names that
carried `1000Usd` now read `TheFloor`; the founder's earlier words in the
appendix keep their $500 and their $1,000). A native-quoted launch's reserve
ratio is already a price in those units, so nothing is converted anywhere on the
path. Anything **not natively priced** — USDC-quoted, stock- or equity-paired,
any unrecognised quote asset — gets **no floor at all**: the reading lands on
`FloorStatus::QuoteHasNoFloor` and the wall **always stands**, stricter than a
floor and never weaker. The drift is the product rule, in the founder's words:
"the product rule is a native-asset constant, not a dollar peg". No USD
conversion, no oracle, no registry — the `["usd_stables"]` registry and
`FLOOR_USD_E6` are deleted on Solana, the `quoteUsdPool()` authority pointer on
EVM, and the floor is a program constant that only a redeploy can move. §6's one
open item stands as filed, now read against the native floor. **The spec moves
alone here:** this decision is implemented on `feat/marketing-allocation` (and
`claude/bagwork-merge-prep`), neither of which carries a copy of this document —
which is why the implementation pass could not update it — while this branch's
own `programs/sigma-bagwork` and `contracts/evm/SigmaBagworkToken.sol` still
carry the superseded dollar floor. §4.6 is the rule; those branches are where it
is built.

**Provenance.** The draft being written in the "Holder reflection and
sell-throttle system" session (2026-09-28, chat only, nothing on disk) states the
throttle as ONE gate — "may sell up to 20% of its current balance per 24-hour
window … [exceeding it] permanently disqualifies that wallet from the reflection
pool". That conflates two gates. The founder's clarification and correction of
the same day (quoted in full in the appendix) are the source of truth; this
document is the corrected version, and the draft is superseded by it.

---

## 1. Two fee streams, never conflated

| | Platform fee | Reflection tax (the Bagwork tax) |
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

**Amendment (2026-09-30), the founder's framing, verbatim in the appendix.** The
platform fee is "the 1.3% the platform takes on every swap"; the creator's cut
comes out of it; it is the revenue model, shipped and committed, and "not part
of Bagwork". The reflection tax is "the zero-to-three percent the creator picks
at launch", charged on every buy, sell and transfer, collected in the native
token, funding the accumulator for holders, never the creator's. "The
creator's choice is the reflection tax only. The platform fee is fixed and
separate." This document calls the reflection tax the Bagwork tax in places —
one thing, two names. The amendment also gives per-chain figures, "0.5% on
Solana, 0.7% on EVM", and the founder's clarification the same day (verbatim
in the appendix) says what they are: **the creator's cut** out of the 1.3% —
half a percent on Solana, 0.7% on EVM to match launchpads there that pay
creators more — with the rest divided so that the total is always 1.3%. That
is what `src/lib/launchpad/fees.ts` shows at this commit: 130 bps on both
chains; the creator's leg 50 bps on Solana; on EVM 60 bps plus the 10 bps
referral "carved from the CREATOR's leg", 70 as the founder counts it. The
platform fee's split is not Bagwork's to specify, and the founder's conclusion
is this spec's: "the per-chain split is just how the 1.3% gets divided — it
doesn't change the Bagwork spec." Nothing in §2–§7 moves.

## 2. The reflection tax

- `taxBps` is in `[0, 300]`. A value above 300 is refused at creation.
- It is set by the creator **at token creation** and is **immutable
  thereafter**: no setter, no admin path, no upgrade hook, no creator privilege.
  The creator holds no power over it after the constructor returns. On
  Solana the same immutability is the mint's transfer-fee config with its
  authority burned at creation (§7, A10): the rate cannot drift.
- `taxBps == 0` means **the reflections are off** — no tax is collected,
  nothing accrues, nothing is paid — and **the throttle stays on**, both gates
  (decided 2026-09-29: "zero tax disables the reflection pool only. The
  twenty-percent wall and five-percent disqualification stay on"). The
  throttle is not part of the tax system; it is a separate anti-dump mechanism
  that protects the market whether or not the creator wants reflections. The
  creator may opt out of reflections; the creator may not remove the sell
  discipline. (The founder's closing message of the same day said the
  opposite — "switches the throttle off too" — and was superseded by the next
  one; both are in the appendix, and the later governs.) Measured against a
  throwaway binding of the superseded reading: I3 alone fails.
- **It triggers on any balance-changing movement of the token** — a sell to
  the pair, a buy from the pair, or a transfer between wallets. Same rate, same
  destination (the accumulator), same immutability. On the bonding curve and
  on the AMM alike, before and after graduation (decided 2026-09-30): the tax
  is a property of the token's movement, not of the venue it moves through. **One rule, no
  exceptions:** no denylist, no admin key, no exchange exemption. (Reflection
  tokens do not get exchange listings, so there is no venue-friction cost to
  weigh.) The floor (§4.6) lifts the wall, never the tax: a sub-floor sell or
  transfer pays it like any other.
- **Transfers are sells for tax purposes.** A transfer out of a wallet is taxed
  at the creator's rate and the tax funds the accumulator, exactly as a sell's
  does. Why: a floor that exempted transfers made fresh-wallet laundering free
  — a whale spins up a wallet, moves a sub-floor bag into it, clips it out,
  repeats.
  Taxing the transfer closes that at the source, with no list of addresses and
  nobody to keep it. Transfers out are taxed **and throttled** (§4.5, decided
  2026-09-29): the throttle measures any movement out of the wallet.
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
  **prospective only.** From the breaching outflow forward the wallet earns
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

Lives entirely inside Bagwork. It measures **outflows**: every movement of
tokens out of a wallet — a sale at the venue or a transfer to another wallet —
with no venue check (decided 2026-09-29: "the tax fires on every
balance-changing movement, so the throttle measures any movement out of the
wallet — no venue check required"). "Sell" in this section means an outflow of
either kind; the founder's name for the mechanism is kept. Unaffected by the
platform fee, which the venue charges on the quote leg of a swap and which a
transfer never meets. Buys and receipts are inflows: never walled, never
measured (§4.5). And it is **not part of the tax system**: at `taxBps == 0`
the reflections are off and both gates stay on (§2) — "a separate anti-dump
mechanism that protects the market regardless of whether the creator wants
reflections". And it binds on the bonding curve and on the AMM alike — both
are the venue's own — with the window the wallet's, so an outflow on the curve
and an outflow on the AMM share it (decided 2026-09-30: the rules follow the
wallet, not the pool; I35–I37).

### 4.1 What is measured

Per wallet, per **24-hour window**. A window opens at the wallet's first
outflow when none is live (its first outflow ever, or the first that comes 24
hours or more after the previous one) and **stays live until 24 hours after
the wallet's last outflow in it** — every outflow re-anchors that clock (A8).
The **base** is the wallet's balance at the moment the window opens. Every
outflow inside the window — sales and transfers out alike, one running total
— accumulates against that one base. When the window expires, the next outflow
opens a new window with a fresh base.

> Assumption A1 — "current balance" means the balance when the window opens.
> The other reading, each sell measured against the balance at that moment,
> lets a wallet sell 20%, then 20% of the remainder, and so on: 1 − 0.8ⁿ of its
> holdings per day, which is not a wall. Rejected on that ground.
> **Confirmed by the founder 2026-09-28**, and the suite enforces it — measured,
> not read: against a throwaway binding of each reading (never committed),
> `test_hardWall_above20pct_reverts`, `test_hardWall_isCumulativeOnTheWindowBase`,
> `test_hardWall_resetsAfter24h` and `test_disqualified_isStillBoundByTheHardWall`
> fail under the remainder reading and pass under the window-open reading, and
> since 2026-09-29 so do the shared-total assertion of
> `test_transfer_isAnOutflow_walledAndMeasuredLikeASell`, the three clock
> specs (I32–I34), whose hour-24 wei fits under a per-outflow wall, and the two
> venue specs that reach the cap on the AMM (I35, I36). The other twenty-eight
> pass under both, which is right: they are not about the base.

> Reading A7 — one window, one total. Sales and transfers out share the window
> and its base: 10% out by transfer and 10% by sale is 20%, and one more wei by
> either route reverts. The other reading — a budget per route — would let a
> wallet move 40% out per day, which is not "the throttle measures any movement
> out of the wallet". Pinned by I28. **Confirmed by the founder 2026-09-29:**
> "Both routes share one window, so a whale can't sell twenty percent and then
> transfer twenty percent an hour later to dodge the reset."

> Reading A8 — the clock (stated 2026-09-29 as an assumption at the founder's
> request, beside A1 and A7; **confirmed by the founder 2026-09-30**, in the
> wider reading, below). The window stays live until **24 hours after the
> wallet's last outflow in it**, and every outflow re-anchors that clock: a
> sale or a transfer, the one that hits the cap or one of any size. A new
> window, with a fresh base, opens at the first outflow that comes 24 hours or
> more after the previous one. Consequence: any two outflows less than 24
> hours apart are in the same window, so together with everything between them
> they are bounded by 20% of one base — hitting the cap at hour 23 and taking a
> fresh 20% at hour 24 is impossible, because there is no next window until 24
> quiet hours have passed. The founder's sentence names the outflow "that hits
> the twenty-percent cap" as the one the clock runs from; the narrower reading
> — only a cap-hitting outflow re-anchors, any other leaves the expiry at hour
> 24 — is rejected on this ground: 20% minus one wei at hour 23 is not a cap
> hit, the window would expire at hour 24, and a fresh 20% would follow an hour
> later — 40% in an hour, dodged by a wei, and the rule would bind the holder
> who presses "max" and not the whale who types 19.99%. The cost of the reading
> pinned, stated: a 1% sale at hour 23 pushes the next fresh 20% to hour 47.
> Pinned by I32 (the cap hit by sale), I33 (by transfer, which resets exactly
> as a sale does — the founder's asked-for spec) and I34 (an outflow of any
> size). Measured against throwaway bindings, never committed: with the
> narrower reading I34 alone fails; with no rolling clock at all (expiry fixed
> 24 hours after the window opened) I32, I33 and I34 fail. **Confirmed
> 2026-09-30**: "the wider rolling-clock reading is confirmed … every outflow
> re-anchors the clock, cap hit or not, sale or transfer … keep I34 pinning
> the wider reading."

### 4.2 Gate 1 — the HARD WALL, 20%

Cumulative outflows in the window may not exceed **20% of the base**. An
outflow — a sale or a transfer — that would push past it **reverts**. No
override: no admin, no creator path, no exemption, and being disqualified does
not lift it. Exactly 20% is allowed. The window's clock runs from the wallet's
last outflow (§4.1, A8): hitting the cap by sale or by transfer, or moving
anything at all, puts the next fresh 20% twenty-four hours after that movement.

It applies only to a wallet whose **current holdings are worth the floor or
more** — 10 SOL on Solana, 0.5 ETH on EVM, compiled native-asset constants
(§4.6) — and to every wallet on a launch whose quote asset has no floor at all.
Below the floor the wall is lifted — and only the wall: the outflow is still
taxed and still measured against the line. That is not an override — it is the
rule's own boundary, and it is the holder's bag size, not anyone's decision.

### 4.3 Gate 2 — the SOFT LINE, 5%

If cumulative outflows in the window exceed **5% of the base**, the wallet is
**permanently disqualified from the reflection pool**. The outflow itself is
**allowed** (subject only to gate 1). Exactly 5% does not disqualify — "more
than". Under 5%, reflections continue.

Disqualification is **prospective only** (§3): it ends future earnings and
leaves everything already earned claimable.

It is measured on **every outflow**, above or below the floor: the floor lifts
the wall only (§4.6), so a sub-floor 100% exit is over the line and disqualifies.
(Revision 3 read "no tracking" as lifting the line too, and flagged it; the
founder's revision-4 words — "the floor only lifts the wall, never the tax" and
"lifts the wall only" — settle it the other way, back to revision 2's
"regardless of bag size". **Confirmed by the founder 2026-09-29:** "the tax and
the five-percent line still apply below five hundred, so a sub-floor full exit
disqualifies".)

Every outflow strikes it: a sale at the venue or a transfer to another wallet,
no venue check (decided 2026-09-29). Moving more than 5% of a bag to another
wallet — one's own included — ends the sending wallet's future reflections, and
100% of a bag by transfer is over the line like 100% by sale. Receiving is never
an outflow: the receiver is untouched by the sender's breach. (Revision 4 read
transfers as taxed but not measured, and this section said so until 2026-09-29;
the founder's closing decision reversed it, §4.5.)

It strikes at `taxBps == 0` too (§2): the flag is set and reads true. With the
tax immutable at zero the token never has a pool, so there is nothing to
forfeit — the rule is one rule, and a token launched without reflections
carries the same sell discipline as any other.

Once struck, the line is **per wallet and permanent** (§3): the wallet stays
disqualified through a full exit and any later rebuy.

The 20% cap is absolute at or above the floor and lifted below it. The 5% line
is the disqualification trigger everywhere. Two thresholds on one measured
quantity, two consequences — one of them floor-dependent, the other not.

### 4.4 Worked examples (base = 1,000 tokens)

| Outflows in the window (sale or transfer out) | Gate 1 | Gate 2 |
| --- | --- | --- |
| 50 | allowed | still eligible (exactly 5%) |
| 50 + 1 wei | allowed | **disqualified** |
| 150 | allowed | disqualified |
| 200 | allowed (exactly 20%) | disqualified |
| 200 + 1 wei | **reverts**, state unchanged | unchanged — a reverted outflow disqualifies nobody |
| 100, then 100 | both allowed (cumulative 200) | disqualified on the first |
| 100, 100, then 1 wei | third **reverts** | — |
| 30, then 30 | both allowed | disqualified on the second (cumulative 60 > 50) |
| 30, 24 h later 30 | both allowed | still eligible — new window, new base |
| 200 by sale, 1 h later 200 by transfer | second **reverts**: one window, both routes (A7) | disqualified on the first |
| 100, 12 h later 100, 12 h later 1 wei | third **reverts**: the window runs 24 h from the last outflow (A8), so hour 24 is inside it | disqualified on the first |
| 100, 12 h later 100 by transfer, 24 h after that 200 | all allowed: the transfer reset the clock exactly as a sale would; hour 36 is a fresh window | disqualified on the first |
| 50, 23 h later 10, 1 h later 200 | third **reverts**: an outflow of any size re-anchors the clock (A8); 140 still fits, a fresh 20% comes 24 h after the last outflow | disqualified on the second (60 > 50) |

Every row above is a wallet **at or above the floor** (§4.6): the bag is worth
well over 10 SOL — 0.5 ETH on EVM — throughout. Below the floor, gate 1's
column reads "allowed" in every row and gate 2's column is unchanged; on a
launch whose quote asset has no floor at all, gate 1's column is the one above
at every bag size, dust included. At `taxBps == 0` the table is unchanged in
both columns (§2): only the tax is zero.

The un-conflation in one line: **a 15% outflow succeeds and disqualifies; a 25%
outflow reverts and does not** — by sale or by transfer.

### 4.5 Inflows and outflows — buys, receipts, transfers

**Inflows are never throttled, never disqualifying.** A buy from the pair or a
transfer received neither opens a window, counts against one, nor strikes the
line. Both are **taxed** (§2).

**Transfers out are outflows** (decided 2026-09-29): walled at or above the
floor and measured against the line exactly like a sale, in the same window
against the same base (§4.1, A7). There is no venue check — the throttle does
not ask where the tokens went, only that they left the wallet. So a wallet may
not move 25% of a 40 SOL bag to another wallet in one day, its owner's other
wallet included, and moving more than 5% of it ends its future reflections.
The clock is shared too: a whale that sells 20% cannot transfer 20% an hour
later — it is one window, and it runs 24 hours from the last outflow by either
route (A7, confirmed; A8).

**This reverses revision 4**, which read transfers as taxed but not throttled
and let 100% of a bag leave in one transaction; the founder's closing decision
withdrew that ("the throttle measures any movement out of the wallet"), and I28
now pins the opposite of what it pinned before. Consequences the implementer
should know, none of them open: a holder consolidating wallets walks the same
wall a seller does; a wallet-to-wallet gift over 5% costs the giver's
eligibility; and because a transfer is taxed and throttled by the same rule as
a sale, the contract needs no list of venue addresses, ever — before or after
graduation.

The tax and the throttle remain two mechanisms: the tax fires on every
movement, in or out; the throttle on outflows alone.

Measured, not read: against a throwaway binding of revision 4's reading
(transfers taxed, never throttled — never committed) I3, I27, I28 and I29 fail,
and so do the clock specs I32–I34 and the venue specs I35 and I36 at their
transfer-route assertions; the other twenty-nine pass. Against the decided
rules all thirty-eight pass.

> Reading A9 — the venue's reserves (raised by the 2026-09-30 decision that the
> rules bind on the AMM; **confirmed by the founder the same day**: "A9 stands
> … the pool isn't a wallet that earns reflections, and the accumulator isn't
> a holder either; it's the tax's destination. The token has to be told this
> at creation and graduation"). The bonding curve's token reserve, the AMM pool's,
> and the accumulator's own balance are **counterparties, not holders**: a
> movement out of a reserve is a buy — an inflow to a wallet, never throttled,
> taxed on the buyer's side (§2, above) — a movement out of the accumulator is a
> claim (§3, A6), and none of the three earns reflections. The other reading —
> the pool is a wallet like any other — would wall the pool's own outflows (a
> busy day's buys past 20% of the reserve would revert: the market frozen by
> its own anti-dump rule) and route a share of every tax to a reserve that
> never claims. Rejected on both grounds; pinned by I38 (the reserve accrues
> nothing and is never measured, before and after graduation). The build
> consequence, stated: the token's transfer path must know which addresses are
> the venue's own reserves and the accumulator. That is not the venue check the
> founder retired on 2026-09-29 — a wallet's outflow is throttled wherever it
> goes, no check — it is the venue knowing its own contracts: set by the venue
> at creation and at graduation, never by the creator, never a list anyone
> keeps by hand. Corollary, pinned by I38: graduation moves the venue's own
> tokens from one of its accounts to another — the curve's reserve seeds the
> pool — and nothing of a holder's moves, so it is not a taxed movement: the
> accumulator is unchanged by it and nobody accrues on it.

### 4.6 The floor — a compiled native-asset constant, one per chain

Without a floor a holder who has sold down to dust is walled for ever: at 20%
of a shrinking window base per day, a bag never reaches zero. The floor is the
bag's value at the moment of the outflow, read live from the venue's own pools
and compared against **a constant compiled into the program — the chain's
native asset, never a dollar figure** — and it lifts **the wall, and only the
wall**:

- **The floor is a native-asset constant, one per chain** (decided 2026-10-05,
  superseding the $1,000 of 2026-09-30 and the $500 before it). On Solana it is
  `FLOOR_SOL = 10 * LAMPORTS_PER_SOL` — 10 SOL — in
  `programs/sigma-bagwork/src/constants.rs`; on EVM it is `FLOOR_ETH = 0.5 ether`,
  in `contracts/evm/SigmaBagworkToken.sol`. A native-SOL-quoted launch's pool
  reserve ratio is a price in lamports already, so a bag's value compares
  against the constant **directly, with no conversion of any kind**; every EVM
  pool is ETH-quoted (`SigmaBondingCurve.buy` and
  `SigmaPool.swapQuoteForToken` are payable and credit the quote reserve from
  `msg.value`), so the same holds in wei there and the wall
  applies to every EVM Bagwork launch. The same floor on the curve and on the
  AMM (I37).
- **"At or above the floor" is inclusive**: a bag worth exactly 10.000000000 SOL
  is walled and one lamport below it is not — 0.5 ETH and one wei on EVM.
  Weakening the comparison to `>` goes red (`the_sol_floor_is_inclusive_at_exactly_ten_sol`,
  `test_floor_isInclusiveAtExactlyTheFloor`).
- **The wall applies only to a wallet whose current holdings are worth the floor
  or more. Below it an outflow clips out in one transaction — no wall.** Nothing
  else changes: it **pays the tax** (§2) and **is measured against the 5%
  line** (§4.3), so a sub-floor 100% exit — sold or transferred — is taxed and
  disqualifies. Revision 3 said "no tax, no tracking" here; both are withdrawn
  by the founder's revision-4 decision ("the floor only lifts the wall, never
  the tax"), confirmed 2026-09-29. The venue's platform fee is unaffected either
  way (§1).
- **A quote asset that is not natively priced gets NO floor, and the wall ALWAYS
  STANDS.** There is one floor constant per chain and it is the native asset's,
  so a USDC-quoted launch, a stock- or equity-paired launch — the custom pairs
  that are the launchpad's flagship mechanic — and any unrecognised quote asset
  have no constant to be compared against. The reading lands on
  `FloorStatus::QuoteHasNoFloor` and the outflow refuses by its own named error,
  at every bag size, for the life of the launch. That is **stricter than any
  floor, never weaker**: a floor can only ever lift the wall, so an asset with
  no floor is an asset whose wall never lifts. It is a loud refusal and not a
  disable — the tax (§2) and the 5% line (§4.3) are untouched by it, and the
  consequence is stated rather than softened: on such a launch no bag ever clips
  out in one movement, and 20% of the window base is the only exit, which is the
  accepted cost of having no rate to read. A venue with nothing to read is the
  same direction — `NoVenueReserves`, an unseeded pool — and so is every other
  non-`Priced` reading: unpriceable is walled, on both chains.
- **Measured on current holdings**, at the moment of each outflow, on the bag
  **before** it, at the pools' live prices (below). Not on lifetime buys —
  revision 2's assumption A2 is retired, and nothing about a wallet's history
  needs recording for the floor.
- **The rules compose.** A walled outflow that lands the bag below the floor is
  measured (and disqualifies if it is over the line); from there the remainder
  clips out — taxed, measured, and in one movement — in the same window whose
  wall the crossing outflow exhausted.
- **Transfers out obey the floor exactly as sales do** (§4.5): taxed at any
  bag size, walled at or above the floor and not below, measured everywhere.
  Splitting a bag into sub-floor wallets therefore costs the tax on every
  transfer and again on every sale, is walled at 20% a day while the source bag
  is worth the floor or more, ends the source wallet's reflections past 5%, and
  disqualifies each fresh wallet on its exit: laundering costs at least what
  dumping costs, and buys nothing.
- **Disqualification is untouched by the floor.** A disqualified wallet below
  the floor clips out like any other; its status persists (§3), and a rebuy at
  or above the floor is walled and still disqualified.
- A wallet whose holdings rise to the floor or more — by buying, by transfers
  in, or by the price moving — is walled from its next outflow; one whose
  holdings fall below it — by selling, by transferring out, or by the price
  moving — is unwalled from its next. The valuation is live, so the price alone
  can do either (I31).

> Decided 2026-10-05 — **a native-asset constant, not a dollar peg**, and the
> drift that follows is the product rule. The founder's words: "when ETH runs to
> four thousand, the floor becomes two thousand dollars; when it drops to
> fifteen hundred, the wall loosens. Same drift as 10 SOL on Solana — the
> product rule is a native-asset constant, not a dollar peg." So the dollar
> protection a bag gets moves with the native asset and nothing on chain
> corrects it, **by design, not by oversight**. The alternative is worse rather
> than better: a dollar figure compiled into a deployed program is one day's
> market frozen in place, so the same bag is walled on one launch and clips out
> of another and nothing on chain notices or can correct that either. An
> intermediate `FLOOR_QUOTE = 900 USDC` was built and then deleted for exactly
> that reason — it was derived as 10 SOL × $90/SOL, the one SOL/USD anchor
> recorded anywhere in this repo, which makes it **a price rather than a
> policy**, and a dollar floor drifts against a SOL floor on every SOL move:
> at $180/SOL the SOL floor is $1,800 of protection while the dollar one is
> still $900.

> **No USD conversion, no oracle, no registry.** The floor is a program
> constant — never an instruction argument, never an account, never a feed — so
> the only way it moves is a redeploy. The `["usd_stables"]`
> launchpad-authority registry and `FLOOR_USD_E6` are **deleted** on Solana,
> and the `quoteUsdPool()` authority pointer is **deleted** on EVM; each was an
> admin surface that could move every live launch's wall at once, and a
> constant has none. Nor is it an operator's number:
> `scripts/evm/deploy-launchpad.ts` derives `minBuyQuote` from an
> operator-supplied rate, and the floor is compiled in with nobody to pass it.
> **Why a conversion is unavailable rather than declined** — the stronger and
> more specific claim, stated because the weaker one would be false. The floor
> is consulted inside a Token-2022 **transfer hook**, whose account list comes
> from the `ExtraAccountMetaList` this program writes **once** at `initialize`:
> a fixed, seed-derived list. Pyth is a **pull** oracle — the caller must post
> a fresh `PriceUpdateV2` account in the same transaction — and a hook cannot
> make whoever is sending tokens bring an oracle update account along, so there
> is no transaction shape in which the rate arrives. This venue does **not**
> lack an on-chain oracle: `programs/prediction-escrow/src/pyth.rs` is a
> working `PriceUpdateV2` reader and `resolve` is wired to it. The platform's
> only USD feed otherwise is a CoinGecko HTTP call at
> `src/lib/launchpad/solUsdOracle.ts`, which no BPF program can reach at all.

> Decided 2026-09-29 (was assumption A4), **amended 2026-10-05** — the bag's
> valuation is **live, from the venue's own pools**, and it is now **one read**:
> the token's price from the token's own pool, in the launch's own quote asset.
> The founder's 2026-09-29 words — "Token price from the token's pool, SOL/USD
> from the SOL/USDC pool, multiply for the dollar value of holdings" —
> described a dollar valuation with two factors; the floor is no longer in
> dollars, so **the second factor goes with it**. On the one leg that has a
> floor the quote asset *is* the native asset, the reserve ratio is already a
> price in lamports (in wei on EVM), and nothing is multiplied, converted, or
> read from a second pool. Before graduation the token's pool is the curve,
> after it the AMM pool — both are the venue's own. The floor itself is **not**
> live and is not meant to be: it is frozen into the program at compile time,
> which is the decision above. Two consequences follow, stated because they
> change what gets built, not because they are open. (1) A live spot price is a
> price that can be moved inside a transaction: a holder can push their own bag
> under the floor with a large sale on the same pool — or a flash-loaned one —
> and clip out in the next call. The rule is decided and the suite pins it (I31
> pins that the valuation follows the pool; no spec fixes a rate). How the read
> is hardened is the implementer's — a time-weighted read of the same pools is
> still "live, from our own pools" and uses no external oracle — and is the one
> thing to ask about at implementation if "live" is meant to exclude it. (2) The
> wall can lift and re-arm within one window as the price moves: a bag walled at
> 12 SOL at its first outflow may be unwalled at its second an hour later if the
> pool fell, because the floor is judged per outflow, not per window. The suite
> pins the rule against the contract's OWN valuation and pins that the valuation
> follows the pool; the pool-reading arithmetic is the binding's. A binding that
> fixes the valuation at creation fails I31 alone (measured against a throwaway
> double, never committed).

**Decimals are an explicit branch, never an assumption.** Equity quote assets
carry 8 decimals and stables 6; `QUOTE_DECIMALS_SUPPORTED = 9` in
`programs/sigma-launchpad/src/constants.rs`, enforced by a `require!` in
`init_quote_config`, **refuses both at creation**. So no 6- or 8-decimal quote
reaches a launch today and the floor path never guesses a scale — which is why
the no-floor case above is reached by the quote asset's identity and not by a
mis-scaled number.

**And that coupling is machine-enforced, not remembered.** The two crates
compile separately: nothing inside `sigma-bagwork` asserts which scale
`sigma-launchpad` admits, so a future SCALE round that widened the launchpad to
6- or 8-decimal quotes without revisiting the floor in the same breath would
compile, deploy, and silently shut §4.6 relief for every holder on those
launches — each one walled at every bag size by `QuoteHasNoFloor`, with nothing
red to show it. Section 11 of `scripts/verify-quote-registry.ts` — "The scale
the LAUNCHPAD admits is a scale BAGWORK can FLOOR" — now reads the scale
`init_quote_config` admits on one side and the scales `floor_for_quote`
actually covers on the other, and **fails the build** when the launchpad
admits a scale bagwork has no floor arm for. The widening and the floor move
together or the gate goes red. Like the constants themselves, that section is on
the implementation branches named in the 2026-10-05 revision note above and not
on this one, whose copy of the script stops at nine sections and never mentions
bagwork.

Worked examples (the window base is the bag when the window opened; figures in
SOL against the 10 SOL floor — the EVM table is the same shape against
0.5 ETH: 2 ETH for 40 SOL, 0.6 ETH for 12 SOL, 0.3 ETH for 6 SOL):

| Holdings before the movement | Movement | Gate 1 | Gate 2 | Bagwork tax |
| --- | --- | --- | --- | --- |
| 40 SOL | sells 25% | **reverts** | — | — |
| 40 SOL | sells 20% | allowed | disqualified | charged |
| 12 SOL | sells 20% (2.4 SOL) | allowed; the bag is now ~9.6 SOL, below the floor | disqualified | charged |
| ~9.6 SOL, same window | sells 100% | **allowed**: no wall | already disqualified | **charged** |
| 6 SOL, never sold before | sells 100% | allowed: no wall | **disqualified**: 100% is over the line | **charged** |
| 6 SOL, rebought the same day | sells 100% | allowed: the wall stays lifted | still disqualified (§3) | charged |
| that wallet, next day, rebuys 40 SOL | sells 25% | **reverts**: walled again | — | — |
| a disqualified wallet, sold to zero, rebuys 40 SOL | sells 20% | allowed | still disqualified: the bag inherits it | charged |
| 40 SOL | transfers 25% to another wallet | **reverts**: an outflow is walled like a sale, venue or no venue | — | — |
| 40 SOL | transfers 10% to another wallet | allowed | **disqualified**: 10% out is over the line; the receiver is not | **charged**; the receiver gets the net |
| that wallet, same window | sells 10% | allowed: 10% by transfer and 10% by sale is exactly 20% (A7) | already disqualified | charged |
| that wallet, same window | sells or transfers one base unit more | **reverts**: one window, one total | — | — |
| 6 SOL | transfers 100% out | allowed: no wall below the floor | **disqualified**: 100% out is over the line | **charged**: the floor lifts the wall, never the tax |
| a 40 SOL whale | transfers 10% (4 SOL) to a fresh wallet, which sells 100% | the transfer is inside the wall; the fresh wallet's sale has none; the whale's next 25% sale **reverts** (cumulative 35%) | **both** disqualified: 10% out and 100% out are over the line | charged **twice** — on the transfer and on the sale |
| 12 SOL | none: the token's pool price falls 30% | the bag is now worth 8.4 SOL, read live — the wall is lifted | — | — |
| that 8.4 SOL bag | sells 100% | allowed: no wall | disqualified | charged |
| any bag on a USDC-quoted or stock-paired launch | sells 25% | **reverts**: no floor for the quote asset, so the wall never lifts (`QuoteHasNoFloor`) | — | — |
| the same launch, a dust bag | sells 100% | **reverts**: still walled — there is no floor to fall below | — | — |

The last two rows are the whole of the no-floor direction: the thirty-eight
specs (§5) measure the floor on a natively quoted launch, and the no-floor
reading is pinned in the Solana program's own unit tests —
`a_dollar_quoted_launch_has_no_floor_at_all_and_is_walled_at_every_size`,
`native_sol_is_the_only_quote_asset_with_a_floor`,
`a_non_sol_quote_asset_can_never_lift_the_wall_at_any_size` and
`every_path_without_a_usable_floor_is_named_and_leaves_the_wall_standing`.
It cannot arise on EVM today, where every pool is ETH-quoted.

## 5. Invariants, and the test that pins each

| # | Invariant | Test in `BagworkSpec.t.sol` |
| --- | --- | --- |
| I1 | `taxBps ≤ 300`, refused above | `test_taxBps_isBoundedAt300` |
| I2 | `taxBps` never moves after creation | `test_taxBps_isImmutableAcrossActivity` (+ review: no setter) |
| I3 | `taxBps == 0` is the reflections off — nothing accrues, nothing is owed — and the throttle stays on: the wall reverts and the line strikes, by sale or by transfer (decided 2026-09-29) | `test_taxZero_isReflectionsOff_theThrottleStaysOn` |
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
| I19 | at or above the floor, a 25% sell reverts | `test_floor_wallHoldsAtOrAboveTheFloor_25pctReverts` |
| I20 | below the floor, the whole bag clips out in one sell | `test_floor_belowTheFloor_clipsOutInOneSell` |
| I21 | below the floor the sell is still taxed; the platform fee accrues too | `test_floor_belowTheFloor_sellIsTaxed_platformFeeToo` |
| I22 | below the floor the line still measures: a 100% exit disqualifies; the wall stays lifted for a rebuy | `test_floor_belowTheFloor_lineStillMeasures_100pctExitDisqualifies` |
| I23 | the wall lands a bag below the floor; the remainder clips out in one sell, taxed, in the same window | `test_floor_theWallLandsBelowIt_thenTheRemainderClipsOut` |
| I24 | disqualification is per wallet: a rebuy after selling to zero inherits it | `test_disqualification_isPerWallet_aRebuyInheritsIt` |
| I25 | a transfer is taxed at the creator rate, carved from the amount moved: the sender parts with exactly what it sent, the receiver gets the net, the accumulator grows by exactly the difference, in launch tokens | `test_transfer_isTaxedAtTheCreatorRate_intoTheAccumulator` |
| I26 | the transfer tax is linear in `taxBps`, and zero at zero | `test_transfer_taxIsLinearInRate_andZeroAtZero` |
| I27 | a sub-floor holder transferring out still pays the tax, the accumulator grows by exactly it, and 100% out is over the line: the sender is disqualified, the receiver is not | `test_transfer_belowTheFloor_stillPaysTheTax` |
| I28 | a transfer out is an outflow: 25% reverts at or above the floor, 10% is allowed and disqualifies the sender (never the receiver), and sales and transfers share one window and one 20% (A7) | `test_transfer_isAnOutflow_walledAndMeasuredLikeASell` |
| I29 | laundering through a fresh wallet is taxed on the transfer and again on the sale, both in launch tokens at the creator rate; 10% out is over the line, so the whale is disqualified too, and it stays walled | `test_launder_viaFreshWallet_isTaxedTwice_andTheWhaleStaysWalled` |
| I30 | reflections pay out in launch tokens: a claim grows the claimer's balance by exactly the amount paid, and the payout is not a taxed movement | `test_claim_paysLaunchTokens_untaxed` |
| I31 | the floor reads the pools live: an untouched 12 SOL bag is walled, and clips out after the token's pool price falls 30% | `test_floor_readsLivePoolPrices_aPriceDropLiftsTheWall` |
| I32 | the window runs 24 h from the last outflow, by sale: a cap hit at hour 12 keeps hour 24 walled by either route; hour 36 is a fresh window | `test_window_runs24hFromTheLastOutflow_bySale` |
| I33 | a transfer that hits the cap resets the window exactly as a sale would | `test_window_runs24hFromTheLastOutflow_aTransferHittingTheCapResetsItLikeASale` |
| I34 | every outflow re-anchors the clock, not only a cap hit (A8, confirmed): 1% at hour 23 keeps hour 24 in the same window — the old base's remainder fits, a new 20% does not | `test_window_anyOutflowReanchorsTheClock_notOnlyACapHit` |
| I35 | after graduation the wall and the line bind on the AMM as on the curve: 25% reverts, 15% succeeds and disqualifies, the cap is the cap, by sale or by transfer | `test_venue_afterGraduation_theWallAndTheLineBindOnTheAmm` |
| I36 | one window per wallet, spanning graduation: 10% on the curve and the rest of the 20% on the AMM is the cap; 1 wei more on the AMM reverts | `test_venue_theWindowFollowsTheWallet_acrossGraduation` |
| I37 | after graduation the floor and the tax bind on the AMM: a sub-floor bag clips out in one AMM sale, taxed at the creator rate, disqualified, the pool's own fee accruing beside it | `test_venue_afterGraduation_theFloorAndTheTaxBindOnTheAmm` |
| I38 | the venue's reserves are counterparties, not holders (A9): neither the curve's nor the pool's earns reflections or is measured | `test_venue_reservesAreCounterparties_notHolders` |

Both chains, one table (decided 2026-09-30). The Foundry suite is the EVM
binding's; the Solana build binds the same thirty-eight, by the same names, in
the localnet suite against the programs — and the transfer rows (I25–I29, and
the transfer-route assertions of I3 and I32–I36) bind there through Sigma's
own transfer hook on the mint (decided 2026-09-30, §7).

## 6. Open items — one, implementation-time

Everything the founder was asked has been decided. What remains is owned by
the implementer and is stated so that it is not forgotten.

1. **Hardening the live pool-price read** against a single-transaction push
   under the floor (§4.6, A4, consequence 1). A time-weighted read of the venue's
   own pools is still "live, from our own pools" and uses no external oracle;
   whether "live" is meant to exclude it is the question to put to the founder
   when the read is chosen.

Resolved and removed, in order: forfeiture (revision 2, §3); transfers versus
sells (revision 4, §2; throttled alike 2026-09-29, §4.5); tax direction
(2026-09-29); the reward asset (2026-09-29, §3); venue recognition (2026-09-29:
no venue check; 2026-09-30: both venues bind — the callout at the top);
on-chain dollar valuation (2026-09-29, §4.6); the floor's figure and its unit
($500, then $1,000, then a compiled native-asset constant per chain —
2026-10-05, §4.6); the rolling clock (A8, confirmed 2026-09-30, §4.1); chain
(2026-09-30: both chains, together, §7); feature off (2026-09-29, §2); the
Solana transfer gap (2026-09-30, last: Sigma's own hook on Sigma's own
launches, §7). The Cashback-premise gate is an implementation step, §7.

One reading the founder has not stated in so many words, marked where it lives
and a one-line change if wrong: **A6** — a claim's payout is not a taxed
movement (§3, I30). A1, A7, A8, A9 and A10 are confirmed.

## 7. What this spec does not change

The 130 bps platform total, its per-tier splits, the curve's snipe tax, and the
fee paths of `SigmaBondingCurve.sol`, `SigmaPool.sol`, `sigma-launchpad` and
`sigma-dex`. If implementing Bagwork requires editing any of those files, that
edit is a separate decision with its own gates.

**Both chains, together** (decided 2026-09-30, superseding "EVM first" of the
day before): "EVM and Solana ship together, not EVM-first-then-Solana" — one
spec, identical rules. Where they are enforced differs, and the founder calls
that an implementation detail. On EVM the launch token's own transfer function
sees every movement — `contracts/evm/SigmaLaunchToken.sol` already models
creation-time immutables with a creator who holds no privileges — so the tax,
the wall, the line and the floor live there, and every venue's swap passes
through them. On Solana a mint has no code and the SPL Token program calls no
one, so the mint carries **Sigma's own transfer hook** (decided 2026-09-30,
last: "allow Sigma's own hook on Sigma's own launches … a known, audited
extension, not a hazard"): a Token-2022 mint whose hook program is Sigma's,
invoked on every transfer of the mint — a sale to the venue, a buy from it, a
wallet-to-wallet transfer — so the rules have one enforcement point on Solana
too, and the venue programs (`sigma-launchpad` before graduation, `sigma-dex`
after) carry no rule logic, only the plumbing. Their fee paths stay as they
are. What the decision costs the build, stated:

1. `reject_hazardous_mint_extensions` in `programs/sigma-dex` refuses every
   TransferHook and TransferFee extension today, because a pool that receives
   less than its swap math assumed is mispriced or drained. It admits the
   extension set Sigma's own launch mints carry — keyed to Sigma's own program
   ids and configs, never to a creator's — and keeps refusing everything else.
   That edit is the separate decision this section's first paragraph names,
   and the founder has made it.
2. The DEX's swap math becomes extension-aware for those mints: amounts
   measured as received, the hook's extra accounts passed on every transfer
   the venue performs.
3. A10, **confirmed 2026-09-30**: the tax on Solana is the mint's own
   transfer-fee config — "the right call. It keeps 'receiver gets the net'
   exact, standard wallet transfers keep working, and the withheld fees
   harvest straight into the accumulator" — because a transfer hook can
   refuse a transfer but not carve a tax from it (Token-2022 invokes the hook
   after the amount has moved and lets it only pass or fail), and routing
   every transfer through Sigma's program "breaks plain wallet-to-wallet
   sends, which is a non-starter for a token people are supposed to actually
   hold". The founder's one thing to nail, and three more the extension's
   mechanics impose, stated as build requirements: (a) the fee rate is the
   creator's `taxBps`, set at creation, and the config authority is burned at
   creation — the rate cannot drift, which is §2's immutability on Solana;
   (b) the extension's maximum fee is left unbounded, or a large enough
   transfer pays less than the rate and I4's and I26's linearity fail exactly
   where a whale would test them; (c) the withdraw-withheld authority is the
   accumulator's own — the Bagwork program — never the creator, never an
   admin key; withheld fees sit in the receiving accounts until harvested, so
   the accumulator's balance lags the tax until the harvest crank runs, and
   the Solana mirror of I25–I29 harvests before it asserts; (d) the extension
   exempts nothing — every transfer of the mint pays — so the three movements
   this spec says are not taxed must not be plain transfers of the mint on
   Solana, or must be made whole: a claim's payout (A6, I18, I30),
   graduation's seed (A9's corollary, I38) and any movement between the
   venue's own accounts. Mint-and-burn for the venue's own movements, and
   claims either grossed up by the rate with the returned fee kept out of the
   accumulator's intake or paid by a fee-free path, are the implementer's to
   choose; the invariants are not.

The Solana build mirrors the thirty-eight specs in the localnet suite by the
same names (§5).

**The AMM is bound, and that is a build requirement, not a change to the pool's
fee path** (decided 2026-09-30). The pool's 130 bps and its splits are
untouched; what the decision fixes is where Bagwork lives: in the launch
token's own transfer path, which every venue's swap must pass through — so
`SigmaPool.sol` needs no Bagwork code, and must have none that exempts it. The
one thing the token must be told is A9's: which addresses are the venue's own
reserves and the accumulator, set by the venue at creation and at graduation.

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
(reading A6). On "the last open item": by the founder's own list of the day
before, four remained, and §6 said so; they closed the same day, below.

### Decisions (2026-09-29, closing): the four remaining items

> The four items are all closed by decisions already made in this conversation
> — he doesn't need to ask, he needs to fold these in.
> Chain: EVM first. The abstract suite is already Foundry, and the Solana
> venue-side path is a different architecture — a launch token can't observe
> its own transfers, so that comes later as a separate build.
> Venue recognition: not needed. The tax fires on every balance-changing
> movement, so the throttle measures any movement out of the wallet — no venue
> check required.
> Feature off: zero tax switches the throttle off too. A sell wall with no
> reward attached is a punishment with no upside.
> Dollar valuation: live, from your own pools. Token price from the token's
> pool, SOL/USD from the SOL/USDC pool, multiply for the dollar value of
> holdings. No external oracle, no fixed rate.
> Send him that as one message and the spec is complete.

Chain is §7. Venue recognition is §4 and §4.5 — and it **reverses revision 4's
"transfers are taxed but not throttled"**, which this document and I28 stated
until this message; I28 now pins the opposite (a 25% transfer out reverts, a
10% one disqualifies the sender and never the receiver, and a transfer and a
sale share one window — reading A7), I27 and I29 gained the sender's
disqualification, and I3 a transfer-out revert at zero tax. Measured against a
throwaway binding of revision 4's reading, those four fail, and so do the clock
and venue specs added later (I32–I36) at their transfer-route assertions;
nothing else does. Feature off: superseded by the next message, below.
Valuation is §4.6 (A4 decided; I31 is new and pins that the floor follows the
pool). The suite stands at thirty-one specs; §6 is empty.

### Decision (2026-09-29, last): zero tax and the throttle

> The zero-tax option is a real product choice, not a contradiction — the
> creator can opt out of the whole system, and that's fine. But the throttle
> is not part of the tax system. It's a separate anti-dump mechanism that
> protects the market regardless of whether the creator wants reflections.
> So the spec should say: zero tax disables the reflection pool only. The
> twenty-percent wall and five-percent disqualification stay on. A creator who
> turns off the tax doesn't get to remove the sell discipline too.
> That's the clear line to give him.

This supersedes the third item of the closing message above ("zero tax
switches the throttle off too") and is §2 and §4. Assumption A3 — which the
suite had read as the throttle off at zero since revision 1 — is decided the
other way: I3 is rewritten to pin the wall reverting and the line striking at
`taxBps == 0`, by sale and by transfer, with nothing accruing and nobody owed.
Measured against a throwaway binding of the superseded reading, I3 alone
fails. The spec is complete.

### Decision (2026-09-29, last of all): the rolling window

> Confirm the rolling window rule: the twenty-four-hour window resets from the
> last triggered movement out of the wallet — a sell or a transfer that hits
> the twenty-percent cap. Both routes share one window, so a whale can't sell
> twenty percent and then transfer twenty percent an hour later to dodge the
> reset. Fold this into the spec as a stated assumption alongside A1 and A7,
> and add a spec pinning that a transfer crossing the wall resets the window
> the same as a sell would.
> That's the last mechanical rule. Everything else is decided.

"Both routes share one window" confirms A7 (§4.1). The rolling window is
reading A8 (§4.1), stated as the founder asked: the window stays live until 24
hours after the wallet's last outflow, and every outflow re-anchors it. The
sentence names the outflow "that hits the twenty-percent cap"; the reading
pinned is the wider one, because the narrower leaves 20% minus one wei at hour
23 free to take a fresh 20% at hour 24, and A8 says so. The asked-for spec is
I33 (a transfer that hits the cap resets the window exactly as a sale would),
beside I32 (the same by sale) and I34 (an outflow of any size re-anchors —
the one spec that separates the two readings). Measured against throwaway
bindings: the narrower reading fails I34 alone; no rolling clock at all fails
I32, I33 and I34. The suite stands at thirty-four specs; §6 is empty.

### Decisions (2026-09-30): the floor, the clock, the venues

> Fold three decisions into the Bagwork spec on claude/bagwork-spec, parent
> 7e884ebd. No contract built, branch unmerged, main checkout untouched.
> verify:all green before the commit.
> 1. Floor raised from $500 to $1,000. Update §4.6 and every spec that names
>    the floor — I21, I22, I23, I29, I31 and any others. The wall lifts at
>    $1,000 of holdings, inclusive. Below it, the holder can exit in one shot;
>    the tax and the 5% disqualification line still apply.
> 2. A8 — the wider rolling-clock reading is confirmed. The window stays live
>    until 24 hours after the wallet's last outflow, and every outflow
>    re-anchors the clock, cap hit or not, sale or transfer. The narrower
>    reading — reset only on a cap hit — is the hole: 20% minus one wei at
>    hour 23 is not a cap hit, the window expires at hour 24, and a fresh 20%
>    follows an hour later. The wider reading closes that. The cost is stated:
>    a 1% sale at hour 23 pushes the next fresh 20% to hour 47. Fold A8 as
>    confirmed in §4.1 alongside A6 and A7, and keep I34 pinning the wider
>    reading.
> 3. The tokenomics apply on the AMM — this is the build-changing one. Sigma
>    is a launchpad first with its own DEX. The bonding curve and the AMM are
>    our venues, and the Bagwork rules bind on every movement out of a wallet
>    on either one: the 20% wall, the 5% disqualification line, the $1,000
>    floor, and the creator tax. A wallet that sells on the AMM is subject to
>    the same wall and the same line as a wallet that sells on the bonding
>    curve. There is no venue exemption and no "AMM-only" path around the
>    discipline. The spec should state this at the top level — the tokenomics
>    are venue-agnostic, they follow the wallet, not the pool.
> Open items still open: chain (EVM first, Solana venue-side later), feature
> off (zero tax disables the reflection pool only; the wall and the line stay
> on), and the implementation-time question of hardening the live pool-price
> read against a single-transaction push under $1,000.
> That closes the floor, locks A8, and makes the AMM binding explicit so the
> build doesn't treat the DEX as an escape hatch.

The floor is §4.6 and every floor spec — the founder names I21, I22, I23, I29
and I31; I19, I20, I24, I27 and the new I37 name it too, and all of them
moved. A8 is confirmed in §4.1 (A6 sits in §3 and stays a reading: the
founder's sentence places it beside A7 but does not confirm it, and this
document does not declare it confirmed). The venues are the callout at the top,
§2, §4, §7 and I35–I37; the reading they raise is A9 (§4.5, I38). The three
items the founder lists as still open are §6, recorded as listed, with the
decisions already made noted against the first two. The suite stands at
thirty-eight specs.

### Amendment (2026-09-30): two streams, two names

> Amendment — two distinct tax streams, do not conflate them.
> The platform fee is the 1.3% the platform takes on every swap — 0.5% on
> Solana, 0.7% on EVM. The creator's cut comes out of this fee. This is the
> revenue model, already shipped and committed. It is not part of Bagwork.
> The reflection tax is the zero-to-three percent the creator picks at launch.
> It is charged on every buy, sell, and transfer, collected in the native
> token, and funds the reflection accumulator for holders. The creator never
> receives it — it routes to holders only.
> The creator's choice is the reflection tax only. The platform fee is fixed
> and separate.
> That corrects the conflation and keeps the two streams clean.

§1 is amended and §2 is retitled. Nothing in this document routed the platform
fee into Bagwork before the amendment and nothing does after it; the amendment
names the streams, and the spec adopts the names. The per-chain figures are
recorded in §1 and applied nowhere: the platform fee's split is
`src/lib/launchpad/fees.ts`'s, not Bagwork's. What the two figures name, the
founder said the same day, next.

### Clarification (2026-09-30): the per-chain figures are the creator's cut

> t's because, okay, the context there is 1.3 in total, and that's with the
> platform fees and and our DEX fees, that's our entire platform uh and and
> liquidity fee, right? Uh the way it breaks down is differently for EVM and
> for Solana, okay? Solana creators, uh token creators, only receive half
> percent, a .5 out of every 1.3. And then on the EVM side, we we had to be
> more competitive because there's other creators on that side that have
> larger creator fees, so we had to match them at a .7. And then the rest of
> it breaks down, but it always comes to one 1.3 in total.
>
> That makes sense — the creator cut varies by chain to stay competitive, and
> the platform keeps the rest so the total always lands at 1.3%.
> The amendment insert stays the same: the platform fee is the fixed 1.3% with
> the creator's cut coming out of it, and the reflection tax is the separate
> zero-to-three percent the creator picks. The per-chain split is just how
> the 1.3% gets divided — it doesn't change the Bagwork spec.

(A voice transcript, quoted as sent.) §1 is updated: the figures are the
creator's cut out of the fixed 1.3%, they match the creator leg
`src/lib/launchpad/fees.ts` shows on each chain — 50 bps on Solana, 60 plus the
10 bps referral carved from the creator's leg on EVM — and, in the founder's
own words, they change nothing in the Bagwork spec. The question §1 held open
for a day is closed; §2–§7 are untouched.

### Decision (2026-09-30, later): both chains, together

> Both chains, same spec — EVM and Solana ship together, not
> EVM-first-then-Solana. The spec already covers both: the tax fires on every
> movement, the wall, the line, the floor, all venue-agnostic.
> The only real difference is the Solana side needs venue-side enforcement,
> since a launch token can't observe its own transfers. That's an
> implementation detail, not a product decision — the rules are identical on
> both chains.
> Send him: close chain and feature-off as decided. Both chains ship together,
> same rules, same spec.

The founder then asked —

> What do you mean a launch token can't reserve its own? I don't get, what do
> you mean by that?

— and was told:

> A Solana token is just a mint — it has no code of its own. The SPL Token
> program handles transfers, and it doesn't call back into anything. So a
> Bagwork contract can't watch transfers happen; it only sees what it's told.
> On EVM, the token contract itself runs the transfer logic, so it can enforce
> the tax and the wall directly inside the transfer function.
> On Solana, the enforcement has to live in the venue — the DEX or launchpad —
> which sees the movement and applies the rules at that point. Same rules,
> different place they get enforced.

Chain and feature-off are closed; "EVM first" is superseded; §6 and §7 read
accordingly. The explanation the founder was given is right about sales and
buys and wrong about transfers: the venue sees the movements it performs, and
a wallet-to-wallet transfer is not one of them — the SPL Token program moves
the tokens and tells no one. Venue-side enforcement alone therefore leaves a
Solana transfer untaxed and unthrottled, the exact path revision 4 closed. This
spec keeps the rules identical, as decided, and states in §6 what that costs
on Solana: a Token-2022 mint carrying the venue's own transfer hook, which the
DEX program refuses today. Nothing else changes; the suite is untouched.

### Decisions (2026-09-30, last): A9 stands; Sigma's own hook on Sigma's own launches

> A9 stands — the venue's reserves and the accumulator are counterparties, not
> holders. The pool isn't a wallet that earns reflections, and the accumulator
> isn't a holder either; it's the tax's destination. The token has to be told
> this at creation and graduation, or the contract treats them as regular
> wallets and the whole model breaks.
> On the Solana transfer hook: allow Sigma's own hook on Sigma's own launches.
> The reject_hazardous_mint_extensions guard exists to keep unknown extensions
> out of the pool — Sigma's own hook is a known, audited extension, not a
> hazard. The alternative is a Solana build that can't enforce the rules you
> just decided, which defeats the point of shipping both chains together.

A9 is confirmed (§4.5); I38 gains the corollary that graduation's own
liquidity move is not a taxed movement — measured against a throwaway binding
that taxes it, I38 alone fails. The hook decision is §7, with the three things
it costs the build and reading A10: a hook refuses, it does not collect, so
the decision is read as admitting Sigma's own transfer-fee config beside the
hook. §6 holds one implementation-time item. The suite stands at thirty-eight
specs.

### Decision (2026-09-30, closing): A10 stands — the transfer-fee config

> A10 stands — the transfer-fee config is the right call. It keeps "receiver
> gets the net" exact, standard wallet transfers keep working, and the
> withheld fees harvest straight into the accumulator. The alternative —
> routing every transfer through Sigma's program — breaks plain
> wallet-to-wallet sends, which is a non-starter for a token people are
> supposed to actually hold.
> The one thing to nail: the fee rate is fixed at creation with the authority
> burned. That matches the creator's zero-to-three percent being immutable,
> and it means the rate can't drift later.

A10 is confirmed in §7, item 3, with the founder's one thing and three more
the extension's mechanics impose: the maximum fee unbounded, the withdraw
authority the accumulator's own, and the untaxed movements — a claim's payout,
graduation's seed, the venue's own moves — kept untaxed by construction, since
the extension exempts nothing. §2 notes that the burned authority is its
immutability on Solana. A6 is the one reading left; §6 holds the price-read
hardening alone. The suite is untouched.

### Decision (2026-10-05): the floor is a native-asset constant, one per chain

> when ETH runs to four thousand, the floor becomes two thousand dollars; when
> it drops to fifteen hundred, the wall loosens. Same drift as 10 SOL on
> Solana — the product rule is a native-asset constant, not a dollar peg.

The floor is §4.6, rewritten: **one compiled constant per chain** — `FLOOR_SOL`
= 10 SOL in `programs/sigma-bagwork/src/constants.rs`, `FLOOR_ETH` = 0.5 ether
in `contracts/evm/SigmaBagworkToken.sol` — and no dollar figure anywhere on the
path. The drift the founder describes is therefore the product rule and is
stated as accepted, not noted as a risk. Anything not natively priced gets no
floor: the reading is `FloorStatus::QuoteHasNoFloor` and the wall stands at
every bag size, which is the stricter direction, never the weaker one. An
intermediate `FLOOR_QUOTE` = 900 USDC was built and deleted — derived from a
$90/SOL snapshot, so a price rather than a policy, and drifting against the SOL
floor on every SOL move. The registry and the pointer that supported a dollar
floor are deleted with it (`["usd_stables"]` and `FLOOR_USD_E6` on Solana,
`quoteUsdPool()` on EVM), and the floor is a program constant that no
instruction, account or feed can reach — only a redeploy moves it. §4.6 states
why a conversion is **unavailable** rather than declined: the floor is read
inside a Token-2022 transfer hook whose accounts come from an
`ExtraAccountMetaList` written once at `initialize`, and Pyth is a pull oracle,
so no transaction shape delivers a rate — this repo's own
`programs/prediction-escrow/src/pyth.rs` is a working `PriceUpdateV2` reader, so
"no on-chain oracle" would be false; the platform's only USD feed is a
CoinGecko HTTP call (`src/lib/launchpad/solUsdOracle.ts`) that no BPF program
can reach.

A4 is **amended rather than reopened**: the bag's valuation is still live from
the venue's own pools, now one read in the launch's own quote asset, and the
second factor — the quote's dollar price — is deleted with the dollar floor. The
floor itself is deliberately not live. Every floor spec moves with the unit
(I19–I24, I27, I29, I31, I37), and the four that named the dollar figure are
renamed in the bound suite: `test_floor_wallHoldsAtOrAboveTheFloor_25pctReverts`,
`test_floor_belowTheFloor_clipsOutInOneSell`,
`test_floor_belowTheFloor_sellIsTaxed_platformFeeToo` and
`test_floor_belowTheFloor_lineStillMeasures_100pctExitDisqualifies`. The
no-floor reading sits outside the thirty-eight, in the Solana program's own unit
tests. Decimals are an explicit branch and not an assumption — equity quotes are
8dp, stables 6dp, and `QUOTE_DECIMALS_SUPPORTED` = 9 with its `require!` in
`init_quote_config` refuses both at creation — and the launchpad↔bagwork scale
coupling is now machine-enforced by section 11 of
`scripts/verify-quote-registry.ts`, so a future SCALE round that admits 6- or
8-decimal quotes fails the build instead of silently shutting §4.6 relief for
holders on those launches. The suite stands at thirty-eight specs. §6 holds the
price-read hardening alone; A6 is the one reading left. Nothing else in this
document moves: the reflection tax, the two-gate throttle, the 20% wall, the
24-hour window from the last outflow and the >5% line are unchanged.
