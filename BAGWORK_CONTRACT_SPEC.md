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

**Status: IMPLEMENTED ON BOTH CHAINS. DEPLOYED ON SOLANA DEVNET 2026-10-05, AND
INERT.** On EVM the rules are `contracts/evm/SigmaBagworkToken.sol`'s own
transfer path, created through `SigmaBondingCurve.createBagworkLaunch`; the
executable half of this spec, [`test/evm/BagworkSpec.t.sol`](test/evm/BagworkSpec.t.sol),
is bound to it by `test/evm/SigmaBagworkSpec.t.sol` — thirty-eight specs, one per
invariant in §5 — beside `test/evm/SigmaBagworkFalsification.t.sol`. Nothing is
deployed on EVM. On Solana the rules are `programs/sigma-bagwork`, the Token-2022
transfer hook on a mint that also carries Sigma's transfer-fee config (§7),
reached through `sigma-launchpad::create_launch_bagwork`; the thirty-eight are
mirrored by name in `tests/bagwork.ts` (forty-nine cases there: the thirty-eight
plus the floor-naming, no-floor and creation-refusal specs, and the two
enrolment specs of §4.1.1 — see §5 for the count, which this figure had drifted
from),
with the clock-bound ones marked PENDING and pinned instead in the program's own
Rust unit tests, because the local validator cannot move its clock.

**What is on chain, and what that does and does not mean** (recorded in commit
`9de892b5`, each address verified by dumping the deployed bytecode and comparing
sha256 against the local build rather than by trusting the deploy's exit code):

| Program | Address | State |
| --- | --- | --- |
| `sigma_bagwork` | `6ujwEeTEEXZndMzsQiahcoDm35Gv7CXyAtEs8YuRANTm` | **first deploy**, 2026-10-05 |
| `sigma_launchpad` | `NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma` | redeployed the same day |
| `sigma_dex` | `dwxaow2gx8FP9XyYtqviqGiF3HpWdpcbvrKZcESigma` | redeployed the same day |

The two venue programs were redeployed **as one coupled pair**, because the
guard widening (§7 item 1) and the DEX's "credit what arrived" fix are the two
halves of one change and a window with one but not the other is a drain.

`sigma_bagwork` is deployed and **INERT**: no Bagwork mint exists, so there is no
`BagworkConfig`, no per-mint `ExtraAccountMetaList`, and no live caller. Two
consequences the implementer must hold on to. (1) A change to that program is
safe to make but takes effect only on a redeploy. (2) **`sigma_bagwork` sits
OUTSIDE the deployed-IDL parity gate** (`verify:deployed-idl-parity` §B), which
compares every pre-existing instruction of the two venue programs against the
deployed IDL — so that gate will *not* catch a wire break in the hook program.
Only discipline will. The two venue programs are inside it, which is why this
revision's new refusals are **appended** error variants and a **remaining
account** rather than a new slot on a live instruction (§4.6).

The build's own narrative lived in `docs/bagwork-architecture.md`. ⚠️ **That file
is not on this branch**, and the copy that exists elsewhere documents the
*deleted* dollar-floor design (`quote_usd_pool`, `FLOOR_USD_E6`); references to
it in this document and in `programs/sigma-bagwork/src/constants.rs` are
therefore dangling on purpose — a dangling pointer is better than an imported
falsehood. §6 records it.

§6's open items stand as filed.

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
open item stands as filed, now read against the native floor. ~~**The spec moves
alone here:** … this branch's own `programs/sigma-bagwork` and
`contracts/evm/SigmaBagworkToken.sol` still carry the superseded dollar
floor.~~ **No longer true, and struck rather than quietly deleted** (2026-10-05,
later): the spec and the code are now on the same branch and they agree.
`FLOOR_SOL = 10 * LAMPORTS_PER_SOL` is in
`programs/sigma-bagwork/src/constants.rs`, `FLOOR_ETH = 0.5 ether` is in
`contracts/evm/SigmaBagworkToken.sol`, `floor_for_quote` has exactly **one** arm
(`NATIVE_QUOTE`), and `FLOOR_USD_E6`, the `["usd_stables"]` registry with its two
authority instructions, and EVM's `quoteUsdPool()` are all gone — each surviving
only as a comment recording its deletion, and on EVM as a falsification spec
asserting the selector is **absent**. The divergence this paragraph described was
real when it was written and is closed.

**Revision (2026-10-05, later the same day): the claim fix and the creation
refusal.** Two founder decisions, verbatim in the appendix, and this is the
revision that ends the spec/program divergence. **The claim fix** — hold back the
tax-on-the-tax and let the 3% stand: the accumulator now credits holders
`fee − fee(fee)` and **retains `fee(fee)`** in the vault as permanent working
float (§3.1, new; `BagworkConfig.retained_float`). The near-100%-holder failure
was reproduced first, on a validator, and the root cause confirmed before
anything was changed. **The creation refusal** — a Bagwork launch may not be
denominated in a quote asset §4.6 has no floor for, refused by its own appended
error, scoped to Bagwork so that plain quote markets keep working (§4.6).
§4.6 also **retracts a false reassurance** this document carried: the no-floor
case was never "reached by the quote asset's identity" — nothing checked
identity at all. §6 gains two operational items. The rules in §2, §4 and §5 do
not move and the suite still stands at thirty-eight.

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
chains, with the creator's leg **50 bps on Solana and 70 bps on EVM** — and on
both chains the optional 10 bps referral is **a slice of the creator's own leg**,
not an addition to it, so the creator's figure is the 50 or the 70 inclusive.
(Corrected 2026-10-05: this read "on EVM 60 bps plus the 10 bps referral … 70 as
the founder counts it", which double-counted. The 60 is the **Solana House**
leg; EVM divides as creator 70 / liquidity 20 / house 40, and the 70 matches the
founder's figure directly with nothing to add to it.) The
platform fee's split is not Bagwork's to specify, and the founder's conclusion
is this spec's: "the per-chain split is just how the 1.3% gets divided — it
doesn't change the Bagwork spec." Nothing in §2–§7 moves.

## 2. The reflection tax

- `taxBps` is in `[0, 300]`. A value above 300 is refused at creation.
- It is set by the creator **at token creation** and is **immutable
  thereafter**: no setter, no admin path, no upgrade hook, no creator privilege.
  The creator holds no power over it after the constructor returns. On
  Solana the same immutability is the mint's transfer-fee config with its
  authority burned at creation (§7, A10): the rate cannot drift. **Checked, not
  trusted:** `sigma_bagwork::initialize` refuses a mint unless
  `transfer_fee_config_authority` is `None` and the rate equals `taxBps` on
  **both** fee epochs, so a mint whose rate could still move cannot become a
  Bagwork launch at all.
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
  feeds the accumulator; the tax feeds nothing else. Of each tax taken in,
  `fee − fee(fee)` reaches holders and `fee(fee)` is retained in the vault as
  working float (§3.1) — the retained part leaves the accumulator by no path at
  all, which is why it is still true that the tax feeds nothing else.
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
  payout is not taxed *in the accounting*: a slice of a claim is never routed
  back into the accumulator as income, "a claim pays what is claimable" stays
  true, and the same tokens are never taxed twice on their way to the same
  holder. Pinned by I30; say if it should be otherwise. **On Solana the mint
  itself cannot be made to exempt it** — the transfer-fee extension exempts
  nothing (§7 item 3(d)) — so the payout is **grossed up** so that the holder
  receives exactly what the row says, the withheld fee returns to the vault it
  left, and the gross-up is funded by the retained float. That is §3.1, and A6
  is unchanged by it.
- Routes to holders pro-rata, claim-based — **`fee − fee(fee)` of each tax, with
  `fee(fee)` retained in the vault as the gross-up float** (§3.1, decided
  2026-10-05). The accounting pattern (one global reward-per-token index updated
  on every taxed movement, per-holder checkpoints) is the implementer's; this
  spec constrains sources, destinations and eligibility, not the arithmetic. The
  split is the one part of the arithmetic this spec does fix, because the
  destination of the retained part is the thing being specified: nowhere.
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

### 3.1 The gross-up float — why the vault holds more than it owes

Decided 2026-10-05, verbatim in the appendix: **hold back the tax-on-the-tax and
let the 3% stand.** This section states it as the rule it is, not as a defect
noted in passing.

**The hook taxes every transfer, claim payouts included.** That is the design
(§2: one rule, no exceptions) and it is not softened for the accumulator's own
payouts. The accumulator holds the launch token and pays the launch token (§3),
so when a claim leaves the vault the mint withholds its fee on the way out like
on any other movement. **The float is the accounting consequence of that design,
not a bug in it.**

So the accumulator splits every tax it takes in:

| | Amount | Where it goes |
| --- | --- | --- |
| the tax | `fee` | withheld by the mint, harvested into the vault, counted in `total_tax_collected` |
| **distributed** | `fee − fee(fee)` | credited pro-rata to the reward-per-token index — what holders are owed |
| **retained** | `fee(fee)` | stays in the vault as working float; `BagworkConfig.retained_float` names it on chain |

At the maximum 300 bps rate **holders receive ~97% of each tax instead of 100%**,
and the retained sliver is **~0.09% of a claim** (3% of 3%). That is the
documented economics of this design and the stated cost of a zero-IDL-impact
fix: on Solana the whole change is one `struct`, one appended `u64` field, and a
subtraction inside `take_income` — not one instruction, account, type, event or
error moved.

**WHY IT IS NECESSARY — the failure it removes, which is total and not marginal.**
A claim must be **grossed up**: to land `owed` in the claimant's account the
vault must send the smallest gross whose net after the withheld fee is `owed`,
and that gross is strictly larger than `owed` at any non-zero rate. Crediting
the *whole* fee to the index left the vault holding **exactly** what it owed and
not one unit more — so the gross-up overdrew for any wallet whose share of the
pot exceeded `1 − rate`, and the sole holder, whose share is 100%, **could not
be paid at all, on any rate, ever**. Reproduced on a validator at 300 bps before
anything was changed: a claim of 97.4032% of the pot fails, 96.6696% succeeds,
and the crossing sits exactly at `1 − rate`, which is what makes the measurement
a consequence of the accounting rather than a coincidence. Token-2022 refuses at
its own debit check — *before* it computes the fee and *before* it resolves the
hook — so the failure presented as a bare `InsufficientFunds` (`0x1`) naming
neither the vault nor the hook. That is why the hook was the wrong suspect, and
why the reproduction came first.

Holding back `fee(fee)` makes **`vault ≥ grossup(owed)` an invariant of the
accounting** rather than a hope about holder concentration. The proof is short:
`fee − fee(fee)` is a net that a transfer of `fee` itself achieves, so
`grossup(fee − fee(fee)) ≤ fee`; the extension's fee is subadditive, so the sum
over many taxes inherits it. The Rust unit tests check it **exhaustively** —
every rate `initialize` admits × every holder share to the basis point,
301 × 10,001 = 3,011,301 cases, the sole holder among them on all 301 rates —
and again across a long run of fees, because the invariant must survive
accumulation and not merely one tax.

**IT IS WORKING FLOAT, NOT A LEAK AND NOT PROFIT.** No authority can withdraw
it. The vault's only authority is the accumulator PDA and its only payer is
`claim_reflections`; there is no sweep, no admin path, no creator path, and the
retained balance is never credited to anyone's row, so nobody can claim it
either. It is not revenue — it is the thing that makes every claim payable.
`retained_float` is a stored field and not a derived one for exactly this
reason: with only the vault balance in hand an auditor cannot tell designed
float from an unharvested fee, a stray donation, or a leak, and those three
readings have opposite consequences. The identity to audit a fully-harvested
vault against is

```
vault == retained_float + undistributed_tax + Σ pending entitlements
          + per-share flooring dust
```

and the dust is always in the vault's favour.

**A6 SURVIVES INTACT, AND HERE IS WHY.** A claim still pays **exactly what the
holder's row says is claimable**: `settle_claim` returns `due`, the vault debits
`grossup(due)`, the mint withholds the difference, and `due` lands in the
claimant's account. The holder is not short by the tax and is not asked to fund
the gross-up. A6 says a claim's payout is the tax's *destination* and not a taxed
movement in the accounting sense, and that is still true of the ledger: the
payout's own withheld fee is excluded from the accumulator's intake (the hook
skips `take_income` when the source is the accumulator authority) and comes back
to the vault it left on the next harvest. What changed is where the gross-up is
funded from — the float, by construction — not what a holder receives.

**The one bound the float does not cover, stated rather than implied.** Between
harvests each claim costs `grossup(due)` rather than `due`, so enough *dust*
claims in a row — where ceiling rounding makes the payout fee a large fraction
of the claim — can outrun the float until someone runs the permissionless
harvest. That is a **liveness** bound on unharvested dust claims, never a
shortfall in what is owed: the claim waits, it is not lost. §6 records it beside
the harvest lag.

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

### 4.1.1 Whose row the base is read from (Solana only)

**Added 2026-10-10, and it closes a defect rather than recording a decision.**
"The wallet's balance at the moment the window opens" is one number on EVM and
two on Solana, and the second one is where the rule can be made to lie.

`SigmaBagworkToken` reads `balanceOf(from)` inside `_update` and hands it
straight to `_throttle` as `balanceBefore`: the base is the chain's own figure,
always, and there is nothing to desync. **The EVM half has no equivalent of what
follows and needs no port** — the same reason `SigmaGoldToken` states for having
no `enroll` at all.

`sigma_bagwork` cannot read a Token-2022 balance it was not handed, so it keeps
one: `HolderState.tracked_balance`, written at `enroll` and moved thereafter only
by the movements the hook sees. The base is that figure. So the spec's sentence
holds **only while the row agrees with the chain**, and the program's job is to
make sure it does.

It did not. `enroll` took the enrolled wallet as an unchecked account — "anyone
may enroll any wallet" — with the wallet's token account as an *optional*
argument, so **a third party could open a row tracking zero for a wallet that
already held tokens**. Twenty percent of zero is zero, so the victim's next
movement out, of any size, was over the wall; above the floor it refused
(`FloorEmptyBag`) for the life of the mint, since the row was created
non-idempotently and no instruction re-read the chain. Below the floor it was
worse and quieter: the wall lifts there, so the outflow succeeded, cleared the
5% line against a zero base, and **permanently disqualified the wallet** (§3, no
path back) — a third party ending another wallet's reflections for the price of
the rent.

Two changes, and the first is the fix:

1. **Only the wallet may open its own row.** `Enroll.owner` is a signer. This is
   what sigma-paperhands ("never a third party, so nobody can open a row (and a
   tax) on someone else") and sigma-gold ("the only identity that can be enrolled
   by this signature") already did, and what this crate had diverged from while
   gating its own `settle_claim` on the same signature. A sponsor may still pay
   the rent — consent and rent are separate — but not enrol a wallet that did not
   ask.
2. **A row that is behind the chain can be put back.** `resync` re-reads the
   wallet's token account and moves `tracked_balance` onto it, folding what was
   earned at the old balance first so nothing is paid retroactively. It is the
   wallet's own instruction, and it touches **neither the live window** (base,
   running total, clock — writing any of them would hand a capped wallet a fresh
   20%, which is why the row is also still created once and never re-enrolled)
   **nor `disqualified`** (§3's line is permanent; a repair that cleared it would
   be the path back §3 says does not exist). A resync therefore shows up in the
   **next** window and nowhere else, which is exactly what §4.1 says a base is.

A wallet can still desync its own row — enrolling while already holding, without
passing the token account, or holding in two token accounts and enrolling against
one — and that is now a choice with a stated way back rather than a condition
somebody else can impose. `FloorEmptyBag`'s message names `resync`; before this
revision it claimed to say "how to fix it" and no fix existed.

> Pinned by `test_enroll_aStrangerCannotOpenARowOnAFundedWallet_andTheWalletItWouldHaveWalledSellsItsTwentyPercent`
> and `test_enroll_aWalletThatDesyncsItsOwnRowIsWalledByItsOwnName_andResyncIsTheWayBack`
> in `tests/bagwork.ts`, and in-crate by
> `the_griefed_row_a_stranger_could_open_is_repaired_by_resync`,
> `a_zero_base_row_below_the_floor_is_not_walled_but_is_disqualified_by_its_first_outflow`,
> `resync_leaves_the_live_window_alone_so_it_is_never_a_fresh_twenty_percent`,
> `resync_folds_at_the_old_balance_and_accrues_on_the_new_one` and
> `resync_does_not_readmit_a_disqualified_row_to_the_eligible_supply`. Not a row
> in §5's table: that table is the thirty-eight **both chains** bind, and this
> property exists on one of them.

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
| 100, 12 h later 100 by transfer (**cumulative 200**), then 24 h after that a fresh window | all allowed: the two outflows are 12 h apart, so A8 puts both in ONE window, where 200 is exactly its 20% of the 1,000 base. The transfer reset the clock exactly as a sale would, so hour 36 opens a fresh window — whose own allowance is 20% of the bag **as it then stands** (800), i.e. **160, not 200**. The 200 above is a cumulative total, never a third 200-token movement: read that way it would REVERT | disqualified on the first |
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
  Weakening the comparison to `>` goes red: `the_sol_floor_is_inclusive_at_exactly_ten_sol`
  in `programs/sigma-bagwork`'s own unit tests, and
  `test_floor_isInclusiveAtExactlyTheFloor` in
  `test/evm/SigmaBagworkFalsification.t.sol` — the falsification suite rather
  than the thirty-eight, which is where the boundary specs sit on EVM.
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
reaches a launch today and the floor path never guesses a scale.

### 4.6.1 How the no-floor case is actually reached — a retraction, and the refusal that replaces it

⚠️ **RETRACTED (2026-10-05).** This document used to finish the paragraph above
with: *"which is why the no-floor case above is reached by the quote asset's
identity and not by a mis-scaled number."* **That was false as written**, and it
is struck here rather than edited away, because it is the same shape of false
reassurance that let the claim defect in §3.1 survive review — a sentence that
sounds like a check and names none.

**The real mechanism, stated.** `init_quote_config` gated on exactly two things,
and neither is an identity:

1. `require!(quote_mint.decimals == QUOTE_DECIMALS_SUPPORTED)` — a **scale**
   check, `QuoteScaleUnsupported`; and
2. `reject_hazardous_quote_mint` — an **extensions-only** hazard check, which
   refuses a quote mint carrying `TransferFeeConfig` or `TransferHook` and looks
   at nothing else.

There was no allowlist, no registry lookup, and no `address =` constraint on
`InitQuoteConfig.quote_mint`. **Any** 9-decimal, non-hazardous mint was
admissible. So a creator could ship a Bagwork launch and then quote it in an
arbitrary mint, and that launch answers `FloorStatus::QuoteHasNoFloor` on every
floor reading for the rest of its life: §4.6 relief is shut, the 20% wall stands
at every bag size, and **nothing said so at creation** — holders discovered it on
their first attempted exit.

What *is* true, and is the fact the retracted sentence was reaching for, is a
**spelling** fact rather than an identity check. `NATIVE_QUOTE` is the all-zero
pubkey: the **absence** of a quote descriptor, not a mint anyone can pass.
`InitQuoteConfig.quote_mint` is a real `InterfaceAccount<Mint>`, and the all-zero
address is the System Program — owned by the native loader, never a token
account — so it can never deserialize there. **A `QuoteConfig` that exists
therefore always names a quote with no floor**, and "has a floor" on this venue
means "has no `QuoteConfig` at all". That is `QuoteConfig`'s own documented
convention ("ABSENT MEANS SOL"), and it holds only because `init_quote_config`
cannot run once the curve has taken anything and the account has no close path —
an **ordering** invariant, which is why §12 of
`scripts/verify-quote-registry.ts` exists to pin it.

**THE REFUSAL THIS REVISION ADDS** (decided 2026-10-05, verbatim in the
appendix). A Bagwork launch is now **refused at creation time** on a quote asset
bagwork has no floor for, by its own error:

> `LaunchpadError::BagworkQuoteHasNoFloor` — *"a Bagwork launch cannot be quoted
> in an asset sigma-bagwork has no §4.6 floor for: the floor reads
> `FloorStatus::QuoteHasNoFloor`, so the 20% hard wall stands at EVERY bag size
> for EVERY holder for the life of the launch and no exit can ever lift it."*

Six properties of it, each one a decision:

- **Scoped to Bagwork, never a blanket allowlist.** The §4.6 floor exists only
  for Bagwork launches — a plain quote market has no hard wall, so no floor to
  miss — and a blanket refusal on `init_quote_config` would delete the
  quote-market feature outright. It is not a feature with one caller, either:
  `init_quote_config` is reached by the Big Red, Gold and launch-referral
  suites as well as bagwork's own, so a blanket gate would break tests across
  four files for a rule that concerns one launch kind. Plain quote markets are
  untouched by this line. *(A blanket allowlist was also
  measured and found to admit the **empty set**: native SOL is `Pubkey::default()`,
  the absence of a descriptor rather than a mint, and every registered stable is
  6 or 8 decimals, which the scale gate above already refuses. It would have
  refused nothing while reading as though it refused everything.)*
- **Derived from bagwork's own single arm, never a list copied across.**
  `quote_has_bagwork_floor` compares against
  `sigma_bagwork::constants::NATIVE_QUOTE` itself. Repoint or rename that
  constant and the launchpad stops compiling; there is no second copy to drift.
- **It runs AFTER the scale gate, and the order is the error map.** A 6- or
  8-decimal quote has no floor either, so this clause would refuse it too — but
  `QuoteScaleUnsupported` names a narrower and more actionable fact about those
  assets and keeps it. This variant is raised for exactly the case nothing
  refused before: a **9-decimal, non-hazardous, non-SOL** quote on a Bagwork
  launch. Every pre-existing refusal keeps the error it had.
- **It lives on `init_quote_config`, which is the one reachable ordering** — and
  the reason is worth stating, because the decision reads as though it belongs on
  `create_launch_bagwork`. The other order is **unreachable**:
  `CreateLaunchBagwork.market` is `init` on `["market", mint]`, so it refuses
  outright if a Market exists; `["quote", mint]` is created by
  `init_quote_config` and nothing else, and that instruction deserializes an
  existing `Market`; and no account in the program carries a `close =`
  constraint, so neither existence is ever undone. A `QuoteConfig` therefore
  implies a Market, which implies `create_launch_bagwork` already refuses. A
  check on the create door would be **dead code**; the live path is a
  `QuoteConfig` added to an already-created Bagwork market, and that is the door
  this guard stands on.
- **It reads the launch mint from REMAINING accounts, and is therefore
  OMITTABLE — which is a limit, stated plainly, not a detail.** "Is this a
  Bagwork launch" is a fact of the *mint* (its `TransferHook` pointing at
  `sigma_bagwork`), and `InitQuoteConfig` does not name the launch mint. It
  **cannot be made to**: that instruction is live at the deployed commit, and
  `verify:deployed-idl-parity` §B compares its account list against the deployed
  IDL, so an appended slot breaks parity and every deployed caller with it.
  Requiring the mint as a remaining account instead would keep §B *green* while
  breaking every existing caller at runtime — the one wire break that gate
  cannot see. So the guard follows the standing precedent in this very
  instruction (`refuse_gold_mint_if_passed`), and a caller who omits the mint is
  not read. **Measured, not assumed: nothing under `src/` builds an
  `init_quote_config` transaction at all** — the only callers in the repo are the
  TypeScript specs — so as it stands this clause refuses nobody. It is a guard
  placed where the fact can be read at all, ahead of the client that will need
  it, and `verify-quote-registry.ts` §11 **prints the omittability beside the
  OK** rather than leaving it to a docblock.
- **The residual gap is a product decision, not a wire one, and is NOT taken
  here.** `buy_v2` and `sell_v2` *do* name the launch mint, and already refuse a
  Gold mint on a quote market by exactly that route
  (`GoldQuoteMarketUnsupported`, non-omittable because the mint is a named slot
  there). Two lines of the same shape would shut this completely with no IDL
  change — and would also brick a configuration that trades today and that
  `tests/bagwork.ts` drives **on chain** to prove bagwork's own
  `QuoteHasNoFloor` branch. Deleting a tested capability must be decided, not
  slipped in beside a creation-time refusal.

Pinned on chain by four specs in `tests/bagwork.ts`:
`test_creation_bagworkOnAnUnflooredQuote_isRefusedAtCreation_byName`,
`test_creation_theScaleGateStillRunsFirst_soAWrongScaleQuoteKeepsItsOwnError`,
`test_creation_theRefusalIsScopedToBagwork_aPlainQuoteMarketStillWorks` and
`test_creation_theGuardIsOmittable_andThatLIMITisRecorded_notHidden` — the last
of which pins the limit itself, so it cannot quietly become false reassurance
again.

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
together or the gate goes red.

~~Like the constants themselves, that section is on the implementation branches
named in the 2026-10-05 revision note above and not on this one, whose copy of
the script stops at nine sections and never mentions bagwork.~~ **No longer true
(2026-10-05, later).** The script on this branch runs **twelve** sections and
bagwork is the subject of the last three: §10 binds the registry's declared
calibration to the one the program applies, **§11** is the scale-and-identity
coupling above — it brace-matches `floor_for_quote`'s body, parses its
`Some((_, _, decimals))` arms with the guard admitting each, and additionally
reports which of the launchpad's **two quote doors** (`create_launch_bagwork`,
`init_quote_config`) actually refuses and which one binds, naming any refusal
that is omittable — and **§12** pins the create-before-funds, never-close
ordering on `quote_config` that bagwork's "an absent descriptor means SOL"
default rests on (§4.6.1). Two limits of §11 worth carrying: its scale coupling
is on **decimals only**, so it would not notice a second `floor_for_quote` arm
at the same 9-decimal scale, and it reads refusals **by error-variant name**
through one hop into a `refuse_*` helper — a shape chosen so `programs/` is not
forced into one spelling, and recorded here because this section's whole history
is a true-sounding sentence that was not true.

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

The last two rows are the whole of the no-floor direction **and, since
2026-10-05, the configuration they describe is refused at creation** when the
launch mint reaches the guard: a Bagwork launch on an unfloored quote raises
`BagworkQuoteHasNoFloor` rather than being created and discovered later (§4.6.1).
The rows are kept, not deleted, for three reasons — the refusal is **omittable**,
so the configuration remains reachable by a caller that omits the launch mint;
the rows state what the floor rule *is* on such a launch, which is what makes
the refusal the right call; and `tests/bagwork.ts` drives exactly this
configuration on chain to prove bagwork's own `QuoteHasNoFloor` branch, so the
behaviour is live and tested even where creation now refuses.

The thirty-eight specs (§5) measure the floor on a natively quoted launch, and
the no-floor reading is pinned in the Solana program's own unit tests —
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

**The count is still thirty-eight; what grew is the binding around it**
(2026-10-05). `test/evm/BagworkSpec.t.sol` carries thirty-eight `test_`
functions, one per row. `tests/bagwork.ts` carries **forty-nine** cases: the
thirty-eight by name, plus the **nine** floor and creation-refusal specs (§4.6
and §4.6.1) and the two enrolment specs (§4.1.1 — Solana-only, because the EVM
base is `balanceOf` and has no row to desync).

> ⚠️ **The figure read "forty-six" and the breakdown named "four
> creation-refusal specs", and both were one short (corrected 2026-10-10).**
> There are five `test_creation_*` specs: the fifth —
> `test_creation_theLayer2TradeGateHasNoReachableState_soTheWholeTrapIsClosedAtLayer1`
> — arrived with the quote-trap closure and the count did not move with it, so
> the file carried **forty-seven** cases before this revision rather than
> forty-six. Counted off the file, not off this paragraph's own history — and
> the same stale figure stood in the status block at the top of this document,
> which is the argument for having stated it once. Both now read forty-nine.

Six of the thirty-eight are marked **PENDING** there and pinned instead in `programs/sigma-bagwork`'s Rust unit
tests — I11, I24 and I32–I34, plus the rollover half of I2 and the next-window
half of I14 — because the local validator cannot move its clock. That is a
stated limitation of the venue, not a gap in the pinning: every clock rule has a
binding, in-crate, with the clock under test control.

The float of §3.1 is pinned separately, because it is accounting rather than a
rule in this table: the in-crate suite proves the gross-up fits for **every**
admissible rate × every holder share and across a long run of fees, and
`tests/bagwork-reflections.ts` drives on chain both the **reproduction** (the
sole holder, owning 100% of the eligible supply, claiming on the first attempt —
the case that failed every time before) and the harvest-lag refusal by name.

## 6. Open items — three, all operational

Everything the founder was asked has been decided. What remains is owned by
the implementer and the operator, and is stated so that it is not forgotten.

1. **Hardening the live pool-price read** against a single-transaction push
   under the floor (§4.6, A4, consequence 1). A time-weighted read of the venue's
   own pools is still "live, from our own pools" and uses no external oracle;
   whether "live" is meant to exclude it is the question to put to the founder
   when the read is chosen. **Still open and still unbuilt:** neither
   `programs/sigma-bagwork` nor `contracts/evm/SigmaBagworkToken.sol` contains a
   time-weighted read today — the valuation is the spot reserve ratio, as
   decided.

2. **THE HARVEST CRANK HAS NO KEEPER, AND PRODUCTION NEEDS ONE**
   (new 2026-10-05, §7 item 3(c) and §3.1). Token-2022 leaves the withheld tax
   sitting inside whichever accounts received the taxed transfers; it is not
   spendable there. Settlement is two instructions —
   `harvest_withheld_tokens_to_mint` over the holding accounts, then
   `sigma_bagwork::withdraw_withheld_to_vault` — and **until they run, the
   accumulator vault's spendable balance is zero while the whole pot is
   withheld**. So every claim on a fresh launch, of any size, fails. This
   revision gives the failure a name rather than leaving it as a bare
   Token-2022 `0x1` that mentions neither the vault nor the crank:
   `LaunchpadError::BagworkAccumulatorShort`, raised by a pre-flight check in
   `claim_reflections` before it spends, with the two instructions that clear it
   named in the message. **Nothing on the claim path can run the crank** — and
   that is structural, not an omission: `withdraw_withheld_to_vault` needs the
   `mint` **writable**, `ClaimReflections` carries it read-only, and flipping
   that flag on an instruction already in the deployed IDL is precisely what
   §B parity forbids. **Measured, not assumed: nothing in this repo runs the
   crank automatically.** The only callers of either instruction are the two
   programs themselves and the two test files — no script, no scheduled job, no
   `src/` path. Production therefore needs a **keeper**, or the first claimant on
   every launch hits `BagworkAccumulatorShort` and must be told to crank first.
   It is a **lag, not a shortfall**: nothing is lost and the amount owed never
   changes. The dust-claim liveness bound of §3.1 has the same remedy.

3. **The creation refusal is omittable** (new 2026-10-05, §4.6.1). Closing it
   completely is two lines on `buy_v2` / `sell_v2`, where the launch mint is a
   named slot — at the cost of bricking a configuration that trades today and
   that `tests/bagwork.ts` drives on chain. A product decision, deliberately not
   taken in this pass, recorded so it stays visible.

**Not an open item, recorded because the doc used to point at it:**
`docs/bagwork-architecture.md` is **absent from this branch**. The copy that
exists elsewhere still documents the deleted dollar-floor design (`quote_usd_pool`,
`FLOOR_USD_E6`, pre-vanity program ids), so it was deliberately **not** ported
forward — a dangling reference is preferable to importing a description of a
design that no longer exists. References to it here and in
`programs/sigma-bagwork/src/constants.rs` dangle until that narrative is
rewritten against the native floor.

Resolved and removed, in order: forfeiture (revision 2, §3); transfers versus
sells (revision 4, §2; throttled alike 2026-09-29, §4.5); tax direction
(2026-09-29); the reward asset (2026-09-29, §3); venue recognition (2026-09-29:
no venue check; 2026-09-30: both venues bind — the callout at the top);
on-chain dollar valuation (2026-09-29, §4.6); the floor's figure and its unit
($500, then $1,000, then a compiled native-asset constant per chain —
2026-10-05, §4.6); the rolling clock (A8, confirmed 2026-09-30, §4.1); chain
(2026-09-30: both chains, together, §7); feature off (2026-09-29, §2); the
Solana transfer gap (2026-09-30, last: Sigma's own hook on Sigma's own
launches, §7); the **Cashback-premise gate** (resolved 2026-10-05 — the gate is
green with the contract in the tree and needed no update, §7); the **claim
fix** (2026-10-05: hold back the tax-on-the-tax, §3.1); and the **creation
refusal on an unfloored quote** (2026-10-05, §4.6.1).

One reading the founder has not stated in so many words, marked where it lives
and a one-line change if wrong: **A6** — a claim's payout is not a taxed
movement (§3, I30), which §3.1 keeps true in the accounting while the mint taxes
the payout itself. A1, A7, A8, A9 and A10 are confirmed.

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
   and the founder has made it. **Built and live** (deployed 2026-10-05 as half
   of the coupled pair): the guard admits a mint only on the **whole Bagwork
   shape** — `is_bagwork_mint_shape`, which requires the hook *and* the fee
   config *together*, the hook pointing at `sigma_bagwork` with its authority
   burned, and only on the pool's token mint. Admitting either half on its own
   was a real defect on an earlier revision, and the two halves are now one
   condition for that reason.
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
   mechanics impose. **All four are now BUILT and machine-checked, not merely
   stated** (2026-10-05) — `sigma_bagwork::initialize` refuses a mint whose
   `TransferFeeConfig` does not satisfy every one of them, on **both** fee
   epochs, before a launch can exist:
   (a) the fee rate is the creator's `taxBps`, set at creation, and the config
   authority is **burned** (`transfer_fee_config_authority` is `None`) — the
   rate cannot drift, which is §2's immutability on Solana;
   (b) the extension's maximum fee is left **unbounded** (`u64::MAX`), or a large
   enough transfer pays less than the rate and I4's and I26's linearity fail
   exactly where a whale would test them. The unbounded cap turns out to be
   load-bearing for §3.1 as well: `claim_reflections` seeds its gross-up from
   the uncapped closed form and then corrects by counting **up** only, so under
   a capped schedule that seed could start above the vault's whole balance and
   never come back down. §3.1's proofs are stated for the uncapped schedule
   because it is the only schedule `initialize` admits;
   (c) the withdraw-withheld authority is the accumulator's own — the
   `["bagwork", mint]` PDA — never the creator, never an admin key. Withheld
   fees sit in the receiving accounts until harvested, so the accumulator's
   balance **lags** the tax until the crank runs; the Solana mirror of I25–I29
   harvests before it asserts, and the lag now has a named error and an open
   item of its own (§6 item 2);
   (d) the extension **exempts nothing** — every transfer of the mint pays — so
   the three movements this spec says are not taxed must not be plain transfers
   of the mint on Solana, or must be made whole: a claim's payout (A6, I18,
   I30), graduation's seed (A9's corollary, I38) and any movement between the
   venue's own accounts. **The choice is made for claims** (2026-10-05): the
   payout is **grossed up**, the returned fee is kept out of the accumulator's
   intake, and the gross-up is funded by the retained float — §3.1, which is
   where "the extension exempts nothing" stops being an abstract build note and
   becomes the float. Mint-and-burn for the venue's own movements remains the
   implementer's; the invariants are not.

The Solana build mirrors the thirty-eight specs in the localnet suite by the
same names (§5).

**The AMM is bound, and that is a build requirement, not a change to the pool's
fee path** (decided 2026-09-30). The pool's 130 bps and its splits are
untouched; what the decision fixes is where Bagwork lives: in the launch
token's own transfer path, which every venue's swap must pass through — so
`SigmaPool.sol` needs no Bagwork code, and must have none that exempts it. The
one thing the token must be told is A9's: which addresses are the venue's own
reserves and the accumulator, set by the venue at creation and at graduation.

One implementation step travelled with the contract and is not a decision: the
**Cashback-premise gate**. `scripts/verify-fee-invariants.ts` §4c asserts that no
program or contract implements cashback and treats that as the premise of every
check below it. Bagwork is not Cashback — Cashback rebates the **platform fee**
to holders; Bagwork reflects a **creator-set tax** that is not the platform fee
— but it is money to holders and the gate scans by word. Per CLAUDE.md, when the
contract landed that gate was to be updated deliberately rather than read as a
break.

**Resolved, and it needed no update** (verified 2026-10-05). The gate's scan is
`/cashback/i` over the program and contract files, and **no Bagwork file contains
the word** — not `programs/sigma-bagwork`, not `SigmaBagworkToken.sol`, not
`SigmaBagworkFactory.sol`. The premise is intact and the gate is green with the
contract in the tree. Recorded as closed rather than deleted, because the reason
it is closed is a naming accident and not a property anyone enforced: a future
Bagwork file that reaches for the word "cashback" in a comment trips a gate about
a different product.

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

### Decision (2026-10-05, later): the claim fix — hold back the tax-on-the-tax

> hold back the tax-on-the-tax — let the 3% stand. The 3% transfer fee is the
> product working as designed. The hook taxes every transfer, including claim
> payouts, and the gross-up float is the accounting consequence, not a bug. The
> vault holds more than owed because each tax-on-tax round leaves a sliver —
> about 0.09% of the claim — and that sliver is the cost of a zero-IDL-impact
> fix. The retained float is permanent working float, not a leak — holders
> receive 97% of each tax instead of 100%, which is the documented economics.
> Reproduce the near-100% holder failure first to confirm the root cause, then
> document the float as expected behavior in the spec.

This is **§3.1**, written as the founder framed it: the hook taxes every
transfer *including* claim payouts, so the float is the design's accounting
consequence rather than a defect; holders receive ~97% of each tax at 300 bps;
and the retained sliver is permanent working float that no authority can
withdraw. The asked-for order was followed — the failure was **reproduced
first**, on a validator, and the boundary it exposed sits exactly at `1 − rate`,
which is what identifies the accounting rather than the hook as the cause. The
implementation is one `struct`, one appended field
(`BagworkConfig.retained_float`) and a subtraction in `take_income`: no
instruction, account, type, event or error moved, which is the zero-IDL-impact
the decision asks for. §3 and §2 point at it, A6 is unchanged, and the harvest
lag it surfaced is §6 item 2 with its own named error. §5's table does not move.

### Decision (2026-10-05, later): the creation refusal — at the launch, not a blanket allowlist

> refuse at create_launch_bagwork, NOT a blanket init_quote_config allowlist.
> The allowlist as originally specified was proven to admit the EMPTY SET
> (native SOL is Pubkey::default(), the ABSENCE of a descriptor, not a mint; and
> every registered stable is 6 or 8 dp so the existing 9-dp gate already refuses
> it). A blanket refusal would delete the quote-market feature and break 17
> passing tests. The §4.6 floor only matters for BAGWORK launches — a plain
> quote market has no wall at all — so refuse a BAGWORK launch on an unfloored
> quote and leave plain quote markets working.

This is **§4.6.1**, and the decision's substance is implemented exactly: the
refusal is **scoped to Bagwork launches**, plain quote markets are untouched, and
no blanket allowlist was added. One departure from the decision's letter is
recorded here rather than buried, because it is a mechanism difference and not a
scope one: **the refusal could not live on `create_launch_bagwork`**, because a
`QuoteConfig` cannot exist when that instruction runs — `CreateLaunchBagwork.market`
is `init`, a `QuoteConfig` implies a Market, and no account here is ever closed,
so a check on the create door would be unreachable dead code. The one reachable
ordering is a `QuoteConfig` added to an already-created Bagwork market, so the
refusal stands on `init_quote_config` **scoped to Bagwork** — which is the
decision's own distinction (Bagwork launches only, never a blanket gate), placed
at the only door that can see the configuration it refuses. §4.6.1 states the
reasoning, the error, the ordering against the scale gate, and the one real
limit: the guard reads the launch mint from remaining accounts, so a caller that
omits it is not refused, and the slot cannot be made mandatory without breaking
every deployed caller at runtime behind a green parity gate. That limit is §6
item 3 and is itself pinned by a spec, so it cannot decay into false
reassurance.
