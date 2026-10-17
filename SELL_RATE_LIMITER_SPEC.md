# The 404 contract — an NFT⇄token hybrid whose arbitrage loops are the product — Spec

**Status: DESIGN ONLY. Revision 8, 2026-10-10.** Nothing is built, nothing is
deployed, nothing is measured. No file under `contracts/` or `programs/` is
touched. Every test name below is **a name to be written**, not a test that
passed.

---

## The game, before the rules

Everything after this section is machinery. This section is what the machinery is
for, and a reader who stops here should still know what Sigma is selling.

**Sigma is a DEX for tokens and a DEX for NFTs, and it charges 1.3% on every 404
leg** (D41). A 404 is the construction that makes those two venues trade against
each other.

**The arbitrage loops are the product, not a side effect.** A 404 pegs a fungible
token to an NFT collection: escrow the NFT and you hold the tokens, return the
tokens and the NFT comes back out. Because the peg is structural and the pool
price is not, the two drift apart — and when they do, someone buys low on one
side and sells high on the other. Each such loop is three taxed trades. **The
loops are the volume the 1.3% is charged on**, which makes them the revenue
engine rather than a correction to it.

**So the peg's job is not price defense.** It is what keeps the loops firing. A
peg nobody can diverge from produces no loops; a token with no peg produces no
returning trades. What the design sells is the *band between them* — wide enough
that divergence happens, narrow enough that correction pays.

**Three prices, deliberately different, and the gaps are priced on purpose:**

| | where it comes from | what moves it |
|---|---|---|
| **the token's price** | the liquidity pool — a constant-product AMM seeded with \$20,000 (9 ETH / 180 SOL) | every buy and sell; it is thin by design, so a \$494 buy moves it 5% |
| **the NFT floor** | the vault — `slice = 1e9 / N` tokens behind every NFT, structural, **no oracle anywhere** | nothing. It is arithmetic, and a redemption at the floor always clears |
| **an individual NFT's price** | the open market, **above** the floor, because traits carry value the floor cannot express | collectors, and the roll's trait lottery |

The floor is a *floor*, not a target. The distance between it and what a
particular NFT fetches is the collection's own market, and the design prices that
gap in two places: the **royalty** (up to 5%, the creator's choice) rides every
NFT-involving leg, and the **roll fee** — the same rate applied to the peg — is
what a holder pays to exchange one NFT for another and reach for a better trait.

**Two revenue layers.** The launchpad takes the creation side: the mint clears
\$20,000 into the pool and everything above it goes to the creator per mint, so a
full mint-out raises \$50,000 and the fail threshold is 40% of that. The DEX
layer takes the 1.3% on volume, for ever, across both venues. The first is a
one-time event per launch; the second is the business.

**The honest cost of taxing every leg, stated here rather than buried in §21.8.**
The tax sets the band's floor. A correcting loop does not pay until the pool has
diverged **3.9%** — and that is at a *zero* royalty, where the creator has
chosen to charge nothing; at the 5% cap it is **8.9% above** the peg and **13.9%
below**. So the fee that monetises the loops also decides how far the price must
drift before one fires. **Raising the tax lowers the volume it is charged on.**
That is a real trade, made deliberately, and no part of this document pretends
the band is tighter than the arithmetic allows.

**What the rest of the document is.** The four mechanisms (§21.8) exist to keep
this engine running rather than as ends in themselves: **vesting** meters new
supply so the thin pool never faces a cliff, the **NFT market** takes the
ordinary exit, the **wall** rate-limits what converts into pool-bound selling at
20% per rolling 24 h, and the **peg arbitrage** holds the band above. §§0–14 are
the wall. §§15–19 are the contract around it — fees, royalty, vault, auction,
dashboard. §§20–21 are the economics, and they are the two sections that stand
on public code alone (item 8).

> ## ▶ START HERE if you are picking this up
>
> 1. **Build from `origin/main`, not from the branch this was written on.**
>    `origin/main` (`32be2b71`) carries the founder's own 404 work —
>    `src/lib/marketplace/peg.ts` and `gaps.ts`, with `GAP_404_ESCROW` dated
>    2026-10-08 — and this document's branch (`feat/marketing-allocation`) forked
>    **13 commits before** it landed. §21.1 is written against that prior art;
>    the rest of the document was written without it. **This outranks every open
>    decision below.**
> 2. **Nothing of the 404 exists in code yet** — no swap, no NFT side on either
>    chain, no peg program, no limiter, no auction, and no royalty surface **for
>    the 404**. *(This used to read "zero hits for `royalt` and `2981` across
>    every `.rs` and `.sol`" — true until 2026-10-10, when the BASIC NFT
>    contracts landed: `contracts/evm/SigmaBasicNFT.sol` implements ERC-2981's
>    `royaltyInfo` and `programs/sigma-nft-royalty` splits it. Those are a
>    different product at a different fee — 1%, not 1.3% — and the 404 still
>    has none of its own.)* §14 is the go-list, in order. **But the
>    creator CLAIM surface does exist and is wired** — `DashboardPanels.tsx`
>    carries Pull fees / Reclaim / Redeem LP on both chains — so the royalty work
>    is a **ledger feeding an existing claim**, not a claim system (§19.6, which
>    retracts an earlier claim to the contrary).
> 3. **The design is settled; the decisions that remain are all
>    implementation-stage, and §13's table is the authority on which (a hard
>    count here only goes stale — it said "seven" and listed six):**
>    ☑️ **ALL CLOSED as of 2026-10-10.** The last six went in one pass — **D39**
>    (the draw reaches the whole vault), **D35** (the NFT fee model is a tier
>    pair on the existing launched-with-us axis), **D16** (permanence is subject
>    to three bytecodes; separate the authority, do not burn it), **D17 / D17a**
>    (the Robinhood 20 bps shift is intended by derivation, and the EVM split
>    reaches the chain through a kind branch in two **undeployed** contracts, so
>    the client fee tier must not ship first), **D18** (two numbers, default 50
>    bps, the royalty on every NFT-involving leg) and **D24** (the 404 is
>    cap-invariant — a `sigma-dex` append). **What remains is implementation,
>    not decision**, and §13a is the list of restatements the closes force.
>
>    **Closed 2026-10-10:** **D40** — a 404 NFT sale **does** carry the 1.3%,
>    royalty on top, and the §15 dash was an omission; the band arithmetic moved
>    with it. **D25** as the house precedent — a server-side
>    `crypto.getRandomValues` draw with **no proof and no verifiability**,
>    accepted with the trade stated. **D37** at **90 days**, matching
>    `STALL_PERIOD_SECONDS`, which makes R27 concrete — the pool fires at
>    `publicMinted == 0.5 N` or 90 days, whichever first. **D38** as a pre-fixed
>    token with the art disclosed
>    by metadata flip — so **D25's randomness problem never reaches the
>    auction**, and the roll stays the only place in this design that needs a
>    draw. **D36** as NFT-only settlement, and **D19** as
>    **moot** with it — an auction winner holds an NFT and no tokens, so R1's
>    *iff* correctly declines to fire, and the credit row arrives when they peg
>    in. Neither of D19's two options gets built, which also deletes the second
>    credit authority, its `Config` field, its caller row and N50.
>
>    *Revision 7 note on the count:* this block said **seven**. D35 had no row at
>    all until revision 7 and D36 was opened by it, so the list is longer than
>    the count claimed — and D19 moved from *"currently sits outside the wall"*
>    to a narrower question, because D29's accepted transfer bypass means an
>    unmetered position is not what the auction uniquely confers (§18.4).
> 4. **It is a rate limiter, not a fortress.** The wall prices and paces the
>    convenient exit; a transfer to a fresh wallet steps around it **by design**
>    (D29, §20.8). Making it unbreakable costs a transfer hook the DEX refuses to
>    graduate, or custody that deletes the re-roll loop, or taint-tracking that
>    is not implementable — so the bypass is what buying none of those looks
>    like. Read §20.8's narrowings as the shape of the mechanism, not as
>    concessions.
> 5. **The shape, in four lines.** The wall is **permanent** and meters **market
>    sales only** (R2, R22, R8n). The contract **reads no price anywhere** — no
>    oracle, no venue account, no feed, on any path. The peg is **reversible
>    escrow**, one pegged token per collection. And four mechanisms cover four
>    different failure modes with no overlap: **vesting** meters new supply, the
>    **NFT market** takes the ordinary exit, the **wall** rate-limits what
>    converts into pool-bound selling, and the **peg arbitrage** holds the band
>    within ~5–6% (§21.8).
>
> 6. **This document assumes a PRIVATE repo, and says things that should not
>    outlive that.** It is published on `spec/404-contract` — off `origin/main`
>    at `c3fb654c`, carrying this file alone — and
>    `github.com/0xGordonBelfort/SIGMA` is private. The paths that are
>    private-only are enumerated in **item 8**; by weight of prose it is
>    `sigma-marketing` (22 citing lines), `sigma-bagwork` (11) and
>    `sigma-paperhands` (7). An audit of all 4,297 lines verified 24 candidate passages and
>    confirmed **nine** whose safety rests on the repo staying private: §0's
>    extension-check table, §3.3, §10.4's gate table, §16.1, §17.5, §18.3, and
>    Appendix B's file list. The sharpest are **not** the dangling paths — a
>    dangling path is a dead link — but the passages naming **weaknesses and
>    exact parameter values in code that has never been published**. §3.3 was
>    rewritten to state its defect as a property rather than an account layout
>    for exactly this reason; the other eight were left as they are.
>    **Clean:** no deployed program ID, contract address, key or RPC URL appears
>    anywhere in this document — scanned for base58 and 20-byte hex, zero hits.
>    **If this repo is ever made public, scrub those passages first.**
>
> 7. **Every line-number citation here assumes the private tree, and without it
>    they misresolve silently.** The two programs this spec cites most are much
>    shorter on `origin/main` than on the branch it was written against —
>    `sigma-launchpad/src/lib.rs` is 2,505 lines public against 5,974 local
>    (58% shorter), `sigma-dex/src/lib.rs` 1,387 against 3,730 (63%) — so the
>    citations below fail in three ways, and only the first two are visible:
>    - **Dead link.** The 21 private-only and 3 proposed paths of item 8 cannot
>      be opened from `origin/main` at all. Unverifiable, but obviously so.
>    - **Past the end.** 19 citations across four public files point beyond the
>      public file's length: `sigma-dex/src/lib.rs` (9 citations, worst
>      overshoot 1,846 lines), `sigma-launchpad/src/lib.rs` (7, overshoot
>      2,106), `scripts/verify-fee-invariants.ts` (2), `src/lib/solana/programs.ts`
>      (1). Also obviously broken.
>    - **In range and wrong — the dangerous one.** `:948-955` is cited as
>      `sigma-launchpad`'s mint-shape `require!`s, which is exactly right on the
>      private tree; on `origin/main` those lines are the tail of a Big Red
>      config event plus a doc comment about permissionless secondary funding.
>      The reader gets real, unrelated, plausible-looking code — so the
>      citation reads as **fabricated** rather than stale, which costs the
>      document its authority instead of merely inconveniencing the reader.
>
>    This is a **credibility** problem, not a leak — it is the one item here
>    that bites whether or not the repo ever goes public, because any reader
>    without the private branches hits it immediately. When revising, cite by
>    **symbol name** (`create_launch_marketing`, `throttle_core`,
>    `FloorEmptyBag`) rather than by line; treat every `:NNN` below as pinned to
>    the private tree as of 2026-10-09.

> 9. **WHEN YOU WITHDRAW A CONSTANT, SWEEP THE LIVE ARITHMETIC FOR IT.** This
>    document appends rather than renumbering, so a withdrawn figure keeps
>    living in the sections that were written around it — and five instances
>    have now been found, each one a number that had already been corrected
>    somewhere else in the same document:
>
>    | withdrawn | survived in | the distortion |
>    |---|---|---|
>    | 200 / 20 / 8 ETH pool floor | §21.3, §21.4's native reading, §21.6's squeeze, Appendix A's reconciliation | §21.6 measured a **2.3× shallower** squeeze than the real one |
>    | the flat 50,000 roll fee | §20's grinder table | overstated the per-attempt brake **10× at N=10,000, 100× at N=100,000** |
>    | the 50% vault toggle | §17's header, §19.4, §19.5, N46 | a test name that **green-lit draining the pool's backing** |
>    | `vaultedBaseUnits / collectionSize` | R19, D21, N45, §20.1 | the wrong divisibility predicate in a test someone would write |
>    | the lift thresholds | — *(clean: every mention records the deletion)* | — |
>
>    **The rule, in three parts.** (a) The *record* keeps the old figure —
>    revision headers, verbatim appendices and correction notes are supposed to
>    say what was withdrawn, and rewriting them falsifies the history. (b) *Live
>    arithmetic* must not: any sentence that computes, compares or quotes a
>    number for a reader to act on carries the current constant. (c) **Do not
>    tune the sweep to hunt pessimism.** The pool floor made the design look
>    *better defended* than it is; the flat roll fee made its brake look
>    *stronger* than it is. A stale constant flatters in whichever direction the
>    arithmetic happens to run, so the test is "is this figure current", never
>    "does this figure look too good".
>
>    **Next candidates: `MINT_DEADLINE` (R27) and whatever D37 settles** — they
>    are the newest constants here and so the ones most likely to move.

> 8. **What this document reasons from — and how much of it you can open.**
>    Read this before the argument, because it bounds what the argument is worth
>    to you. Of **73** distinct file paths cited here, **41 open on
>    `origin/main`**: the DEX, the launchpad, `bounty-escrow`, the fee and quote
>    libraries, and the marketplace peg. Every load-bearing claim about the
>    *existing* contract layer can be checked there. **21 are private-only** —
>    they exist on `feat/marketing-allocation` and nowhere public, so for a
>    reader on `main` the conclusions resting on them are **assertions, not
>    citations**. In full:
>    - **Programs** — `sigma-bagwork` (`lib.rs`, `state.rs`, `constants.rs`),
>      `sigma-marketing` (`lib.rs`), `sigma-paperhands` (`lib.rs`)
>    - **EVM** — `contracts/evm/SigmaBagworkToken.sol`
>    - **Tests** — `test/evm/BagworkSpec.t.sol`,
>      `test/evm/SigmaBagworkGas.t.sol`, `tests/marketing-allocation.test.ts`
>    - **Gates** — `scripts/verify-badges.ts`, `verify-caller-accounts.ts`,
>      `verify-deployed-idl-parity.ts`, `verify-gold.ts`,
>      `verify-launchpad-id-parity.ts`, `verify-localnet-freshness.ts`
>    - **Client** — `src/lib/gold/encode.ts`,
>      `src/lib/marketing/client/claim.ts`,
>      `src/lib/marketing/onchain/encode.ts`, `src/lib/evm/useEvmBigRed.ts`,
>      `src/components/launchpad/ChainPill.tsx`
>    - **Docs** — `docs/TOKEN_CONTRACTS_SPEC.md`, `BAGWORK_CONTRACT_SPEC.md`
>
>    **Three more are roadmap, not broken links.**
>    `contracts/evm/Sigma404Limiter.sol`, `test/evm/Sigma404Limiter.t.sol` and
>    `tests/sigma-404-limiter.ts` exist nowhere — not on `main`, not on this
>    branch, not anywhere — because they are precisely what this document asks
>    to be built: the limiter contract and its two suites, one per chain. They
>    are forward references to §14's go-list, and a reader who checks them
>    should find nothing. Do not read them as citations that failed to resolve.
>
>    **Which conclusions this reaches.** §3.3's enrollment argument, §10.4's
>    gate table, §16.1's royalty bound, §17.5's Bagwork collision and §18.3's
>    commit–reveal gap rest wholly or mostly on the private-only set, as does
>    Appendix B's reading list. §9 is the most lopsided: its precedent argument
>    cites `sigma-marketing` eleven times against `bounty-escrow`'s three, so
>    the custody case is largely built on code a public reader cannot see.
>    **§§20–21 are the exception** — the three fee paths and the pool rest on
>    the public DEX and curve alone; their single private citation
>    (`SigmaBagworkToken.sol:100`, in D26) is a vocabulary precedent for the
>    word *native*, not a mechanism. If you can only read `origin/main`, those
>    two sections are the ones that stand on their own.

> ## Revision 4 — 2026-10-09. The hybrid model: fee stack, royalty, vault supply, blind auction.
>
> **The document's scope widened, so read it in two halves.** §§0–14 are **the
> wall** — scope by swap credit, the 24-hour window, the dust clause, the
> custody question — and they are unchanged by this revision except where an
> integration point is named. §§15–19 are **the rest of the 404 contract**: the
> fee stack (§15), the royalty and the re-roll loop (§16), the vault's supply
> mechanics (§17), the blind auction (§18), and the creator's dashboard (§19).
> The sections are appended rather than renumbered, deliberately: this document
> has had four revisions and its reviews keep finding stale cross-references,
> and renumbering 1,900 lines to put the product before the mechanism would
> manufacture a hundred more.
>
> **⚠️ TWO DIFFERENT VAULTS, AND THIS DOCUMENT NOW HAS TO NAME BOTH.** Revision
> 3 said "the vault" and meant one thing. There are two:
>
> | Name used from here on | What it is | Where |
> |---|---|---|
> | **the escrow vault** | the limiter's custody of a wallet's swap-credited stack, released at 20% per 24 h | §9.0's E2, §9.1.1–§9.1.3 |
> | **the inventory vault** | the NFT⇄token pool itself: the NFTs the contract holds and the tokens backing them. It holds **0.5 N** NFTs — the creator's releasable **0.3 N** lot plus the **0.2 N** whose tokens are the pool's side. *(Revision 4's "if the creation-time toggle is set, the locked 50% of supply" is withdrawn: the 1:1 public/vault mint is mandatory, §21.2.)* | §17, as superseded by §§21.1–21.2 |
>
> Every unqualified "the vault" in §§0–14 means the **escrow** vault. §§15–19
> say which one every time.
>
> **One architectural property this revision completes, and it is the founder's
> doing across two decisions: the 404 contract reads no price anywhere.**
> Revision 3 deleted every price read from the wall. The second auction's
> opening price is a **creation-time constant**, not a live market read
> (decided 2026-10-09, §18.4). So no part of the 404 contract — not the wall,
> not the vault, not the auction — opens a venue account, an oracle or a price
> feed. Nothing in it can be manipulated by moving a price, because nothing in
> it asks what a price is.
>
> **☑️ REVISION 4 WAS THEN REVIEWED, AND SIX OF ITS OWN CLAIMS DID NOT SURVIVE.**
> Corrected in place, listed here because they were the load-bearing ones:
>
> | Was | Is |
> |---|---|
> | "a sixth keying field and a ninth tier id — both client-side; neither is a contract change" | **false, and the largest error in the revision.** The Robinhood legs are compiled constants in **two** deployed contracts with no per-market fee storage, so the schedule is a **contract change** and the tier is only its disclosure (§15.2, **D17a**) |
> | "the 404 needs no new Solana tier at all" | **false at every cap, and for a broader reason than first recorded.** It was first marked false *above \$15M* — `dex_standard` is a bounded band, so past the cliff a Solana 404 would resolve to `dex_large`, creator **5** bps and 30 total. ☑️ **D24 then closed as cap-invariance**, which needs a new Solana tier id **whatever the market cap**, so the claim is false everywhere rather than only past the cliff. The *legs* are still the `STD_*` numbers, so §15.1's "byte-identical to the Solana tiers' legs" survives (§15.1, **D24**) |
> | "exactly one new tier on EVM" | **two** — `bonding_evm` *and* `dex_evm` both depart, so a graduated Robinhood 404 needs its own tier too (§15.2) |
> | "`verify-fee-invariants`' `MODEL` is what fails" | it also fails at a hardcoded 4/4 non-vacuity count, a stage check and a reachability list — **three deliberate edits, not one** (§15.3.3) |
> | the roll is "atomic, in one instruction" | **two instructions.** The output must be a **draw, not a choice**, and an atomic draw is grindable by simulate-then-submit (§16.4, R17, **D25** — and this repo has no randomness primitive at all) |
> | D19(b) is "one line in the auction contract" | **not one line**: `note_swap_credit` is swap-PDA-only, so (b) adds a second credit authority, a caller row, a restated R7 and N50 (§18.4) |
>
> **Scope fence the founder set, and this revision holds it — checked, not
> asserted:** `git status` and `git diff` show exactly three changed paths, all
> documents; no source, contract, script, schema or config file was touched; the
> five pre-existing cells of the chain matrix are preserved verbatim and §10a's
> two-row fee table is untouched. The fee schedule in §15 applies **to the 404
> contract only**. No price point, taxation or
> metric on any other contract is touched by this revision — and §15 names
> exactly what would have been disturbed if it were, because the repo's fee
> model is keyed by chain rather than by launch kind.

> ## Revision 6 — 2026-10-09. The numbers close; the wall's promise is narrowed to match.
>
> **Five decisions, verbatim (Appendix A6).** The escrow model is the anchor —
> *"one pegged token per collection, NFT in, tokens out, tokens back, NFT out.
> That's the whole mechanic, and it's already on main."* The journey reading
> stands, **and the wall never touches it**: *"A redeem-and-repeg grinder never
> hits the market leg, so the wall doesn't brake the grind — the 50,000 fee
> does. The wall's job is the exit, not the loop."* **R22 takes option (b)**:
> *"The wall brakes extraction through Sigma's venues, not movement. A fresh
> wallet defeats it by design, and that's a smaller promise than §§0–14 make —
> but it's coherent and cheap."* **The roll fee is the launch token, not SOL.**
> **It goes to Sigma's treasury**, and **the 1.3% on a no-LP leg is all Sigma.**
> **The roll fee must be public** — *"a payer who can't compute the debit can't
> authorize it."*
>
> | Closed | As |
> |---|---|
> | **D26** (denomination) | the **launch token**, a per-chain decimals constant (`50_000e6` / `50_000e18`) — ⚠️ with one line of arithmetic still open, below |
> | **D27** (destination) | **Sigma's treasury** — and §20.7 names the two things that follow, because no treasury path accepts a launch token today |
> | **D28** (the no-LP split) | **all Sigma** on that leg. §15.5 states it, so it is not reconciled wrongly against the trading stack |
> | **D29** (transfers) | **option (b).** The wall brakes extraction through Sigma's venues, not movement. §§0–14's wider promises are narrowed in place (§20.8) |
> | the roll fee's visibility | **public**, confirming R21 |
>
> **⚠️ AND THE ONE NUMBER THAT DOES NOT RECONCILE — it needs one line from the
> founder, and nothing else in this revision waits on it.** The decision says
> 50,000 tokens is *"five backing slices"* at a 10,000-item collection. Under
> the numbers this document has been using it is **one**:
>
> | | slice | 50,000 tokens is |
> |---|---|---|
> | §17.3 as written: 50% of a 1e9 supply over 10,000 items | 50,000 tokens | **1 slice** |
> | the founder's "five slices at 10,000 items" implies a backing pool of | 10,000 tokens | **5 slices** — which needs **1e8 tokens** backing the collection, i.e. **10%** of supply, not 50% |
> | 1e9 supply over **50,000** items | 10,000 tokens | **5 slices** ✓ |
> | the **full** 1e9 supply over 10,000 items | 100,000 tokens | **half a slice** |
>
> So "five slices" is right for a **50,000-item collection**, or for a
> **10%-backed** 10,000-item one — not for §17.3's 50%-of-supply over 10,000
> items. **The question underneath it is the peg's denominator**, which matters
> more than the ratio: §17.3's R19 divides the **vaulted half**, but the escrow
> model says *every* NFT in the collection is redeemable, which makes the
> natural denominator the **whole supply over the whole collection**. **D26a**
> asks exactly that, and the fee's economics — a roll costing a fifth of an NFT
> versus five of them — follow from it rather than from the 50,000.
>
> The fee itself is settled and needs no further input: **a flat, public,
> immutable 50,000 launch tokens, charged at `request_roll`, paid to Sigma's
> treasury** (R21, D26, D27).

> ## Revision 5 — 2026-10-09. Three paths, three fee stacks, a roll fee — and the wall moves to the sale leg.
>
> **The decisions (Appendix A5, verbatim).** A roll costs a **flat 50,000
> tokens**, a creation-time constant. **The 20% wall applies only to tokens sold
> into the market** — not to a peg redemption (a vault redemption, not a sale
> against the pool) and not to a roll. A holder **cannot roll NFT-to-NFT
> directly**: they must first become liquid on the token side, which is where
> the wall and Sigma's fee catch them. The buy-in leg stays free; the roll fee
> is the only cost on the way back in. And three paths, each with its own stack:
>
> | Path | Creator royalty | The 1.3% stack | The 20% wall | Roll fee |
> |---|---|---|---|---|
> | **1. Peg redemption** — NFT into the vault, tokens out | up to **5%** | **1.3%** | **no** | no |
> | **2. Marketplace sale** — the NFT changes hands for real money | up to **5%** | **1.3%** *(D40, 2026-10-10 — this cell read “— (D28)”, which was an omission, not a royalty-only answer)* | **no** | no |
> | **3. Token sale into the market** | **none** — "the royalty only fires when an NFT is involved" | **1.3%** | **YES** | no |
> | **4. Peg back in** (the roll leg) — tokens in, NFT out | **the royalty rate × the peg** — this *is* the roll fee (R21, §21.7) | **1.3%** — ⚠️ **REVERSED by D41 (2026-10-10).** This read *"none — no Sigma leg on this path (decided 2026-10-09)"*. D41 makes the 1.3% a **transactional tax wherever a trade happens**, and a roll is a trade (tokens in, NFT out). The reversal is not incidental: it is what makes D41's own below-peg figure of `2r + 3.9%` arithmetically true, and without it that loop costs `2r + 2.6%` | **no** | — |
>
> Path 1 totals **6.3%**, and *"the royalty comes out of the token proceeds
> credited to the seller's wallet, so they never pay out of pocket."* **Path 2
> now totals 6.3% as well** (D40): *"the 1.3% applies to Path 2 NFT sales, same
> as every other trade on the platform. The creator's royalty stacks on top, up
> to 5%."* ⚠️ **What D40 does not settle is INCIDENCE — D41.** Path 1's note
> says the royalty is taken from the seller's proceeds; nothing says who bears
> Path 2's 1.3%, and on a marketplace sale there are two parties rather than a
> trader. That answer moves §21.5's above-peg band by a full 1.3 points, so it
> is arithmetic rather than bookkeeping.
>
> **⚠️ THE TWO SENTENCES THAT READ AS CONTRADICTORY, AND HOW THIS REVISION
> RECONCILES THEM.** *"The roll fee is the only friction on the NFT-to-NFT
> path"* and *"a holder cannot roll NFT-to-NFT directly"* are both the founder's,
> hours apart. **The roll is a journey, not an instruction** (§20.3): three
> legs — peg redemption, the market leg, peg back in — whose *net effect* is
> NFT-to-NFT through the vault, with **no single-instruction NFT→NFT swap
> anywhere**. The wall never touches a vault leg; it touches the market leg in
> the middle. That reading satisfies both sentences, and it is stated here rather
> than chosen silently because a later reader will hit the same seam.
>
> **☑️ AND THE FOUNDER'S OWN PRIOR 404 DESIGN IS ALREADY ON `origin/main` — this
> spec was written for five revisions without it.** `src/lib/marketplace/peg.ts`
> (623 lines) and `src/lib/marketplace/gaps.ts` are on the remote default
> branch at `32be2b71`; this machine's `main` is **13 commits behind** and the
> working branch forked before the marketplace landed, which is why no earlier
> revision cites them. They agree with revision 5 and are now its anchor:
>
> - **The peg, verbatim** (`peg.ts:6-9`): *"A 404 hybrid is a fungible token
>   PEGGED to an NFT collection: escrow the NFT and you hold the tokens, return
>   the tokens and the NFT comes back out. So a collection has exactly ONE
>   pegged token."* — which is exactly the founder's "a peg redemption is a
>   vault redemption", and it settles that the peg is **reversible escrow**.
> - **`GAP_404_ESCROW`** (`gaps.ts:175-183`, attributed and dated): *"The 404
>   swap leg is ESCROW-BASED, NOT BURN-BASED (founder 2026-10-08): the NFT is
>   escrowed when swapped for tokens and released when the tokens come back."*
>   Its `needs` names the very program §§17 and 20 specify: *"The 404 vault
>   program (deposit NFT → mint/release pegged tokens; return tokens → release
>   NFT), its PDA layout, and an Escrow404 model recording which items are held
>   against which supply."* **§17.3's R19 is that last clause.**
> - **`GAP_404_PEG`** (`gaps.ts:151-168`) is a **data-model** gap, not a price:
>   *"THE PEG DOES NOT EXIST IN THE LAUNCH DATA MODEL. Nothing links a
>   TokenLaunch to a Collection — no column, no join table, no convention."* It
>   needs `TokenLaunch.peggedCollectionId` / `Collection.peggedLaunchMint` — a
>   migration, so D10's company. And today the only thing claiming a token is
>   404-pegged is a client fixture computing `unit(mint, 341) > 0.7`, which
>   `peg.ts:16-20` calls *"a coin flip rendered as a feature, not a database
>   fact."*
>
> **⚠️ WHAT REVISION 5 OVERTURNS IN THIS DOCUMENT.** Six things, each struck in
> place rather than edited away:
>
> | Was | Is |
> |---|---|
> | **D9 open, E2 (custody) recommended** | **CLOSED as E1.** The founder's *"credited to the seller's wallet"* puts the tokens in the wallet, and the liquidity requirement only *works* under E1 — under custody the "first sell into the token side" leg is §4.8's 42-day wait, not a 20%-per-day sell (§20.5) |
> | the wall meters tokens **reaching** a holder (R17, §4.5) | the wall meters tokens **leaving** a holder **into the market** — the polarity inverts, and so does the metered event (§20.2) |
> | *"Not a venue check… a sale, a sale on the AMM and a transfer are one thing"* (a founder decision of **2026-09-29**) | **reversed by the founder on 2026-10-09**: the wall is now destination-aware. A market sale is metered; a transfer, a redemption and a roll are not. Recorded as a reversal, not a clarification (§20.2) |
> | R17: a roll *"touches no tokens… no token moves"*; N43 *"refuses a token leg in either direction"* | **withdrawn.** A 50,000-token fee *is* a token leg, so N43 as written fails against revision 5's own roll. The surviving rule is **directional**: refuse a leg that **credits** the roller (the exit variant), admit one that **debits** him (R21, N43 rewritten) |
| §16.4: *"as the wall stands, a two-step roll is impossible… the resolution is a roll that never involves tokens"* | **inverted.** Revision 5 *mandates* the two-step path and prices it (§20.3) |
> | §16.3: the royalty *"does not fire on a secondary NFT sale"* | **false.** Path 2 is where the founder says it *"actually earns"* — and that makes royalty **enforcement** a third piece of new construction, on a marketplace that has none (§20.4) |
>
> **And four numbers that need the founder before code** — the roll fee's
> denomination (D26), its destination (D27), the 1.3%'s split on a leg with no
> LP (D28), and whether transfers stay unmetered (D29). §20.6 is the list.

> ## Revision history — what each revision decided, and what it had to retract
>
> Kept in one place because this document has reversed itself four times and a
> reader needs the sequence, not just the current state.
>
> **Revision 1 (brief, Appendix A).** The limiter as a Token-2022 transfer hook
> on Solana and in-token rules on EVM, with a market-cap lift at $1,000.
> Retracted later: the claim that a USD reading was *unavailable* on Solana
> (true of a hook, falsified when the hook went) and the claim that
> `BAGWORK_CONTRACT_SPEC.md` §4.4 contained an arithmetic slip (it did not — the
> founder's cumulative reading was right, §8).
>
> **Revision 2 (seven decisions, Appendix A2).** Native-asset thresholds
> (10 SOL / 0.5 ETH); **standalone program, no transfer hook**; the lift kept as
> a one-way latch with a dwell; the swap and limiter as one round; the chain
> matrix's third column; the Bagwork row clarified; design-only. Its own review
> then overturned five of its claims: the lift was **unreachable before
> graduation** (the curve's FDV floor is 27.96 SOL / 1.3815 ETH); the escrow
> vault is a **holder** to Bagwork and Gold, not an exempt account (D12); the
> creation refusal **could not be keyed** once the hook was gone; the dwell was
> **two samples**, not continuity; and "releases from a pre-mint" named no
> source of tokens (D14).
>
> **Revision 3 (Appendix A3). The wall is permanent; the lift is gone.** Deleted:
> the latch (`lifted`, `lifted_at`, R8, R10), the dwell (`sub_threshold_since`,
> `LIFT_DWELL`, D5, D15), `pokeLift`, the market-cap read (§6 entire), the
> thresholds (§7 entire — revision 2's decision 1, superseded by the founder's
> own later decision), and the venue dependency (`Market` / `Pool` /
> `QuoteConfig` / `PoolQuote` reads, `WrongVenueAccount`, the graduated-or-curve
> branch, the decimals cross-check). Four open items closed by deletion: D1, D2,
> D5, D15. It killed three problems the founder named — the venue-only read on
> mainnet, the two-sample dwell attack, the threshold debate — **and a fourth he
> did not: the creation-time refusal of a quote asset with no threshold
> constant, which was every custom pair.** A stock-paired 404 launch is
> ordinary. What stayed: scope by swap credit (§3), the window and base (§4),
> and **the dust clause (§4.7), now the design's only termination guarantee**.
> Its review then found one more defect of its own: the dust trigger was keyed
> on the **window base**, a stale snapshot, which armed a wallet-held 100% exit
> — fixed in §4.7 (revision 3b), and the trigger is now the current stack alone.
>
> **The permanent-wall property, as arithmetic** (§4.8): 20% of the *remaining*
> stack per window empties a stack **logarithmically** — 42 daily releases for
> 10,000 tokens, 52 for 100,000, 93 for a billion, each tenfold step costing
> about ten more — and the dust clause is what makes that finite rather than
> asymptotic.

---

## 0. What this is, and what it is not

**One rule set, three bindings.** The rule is chain-agnostic and is stated once
(§2–§4 — §§5–7 now state no rule, only what was withdrawn). Solana, Robinhood
Chain (eip155:4663) and Ethereum mainnet
(eip155:1) get three *bindings* of that one rule (§9), and the only things that
may differ between them are (a) the custody/call mechanism the chain gives,
(b) the account/storage shape, and (c) the token's decimals, which is all
`DUST_UNITS` is. (Revision 2 also licensed "the native-asset constant" and
"where the price is read"; revision 3 deletes both.) **No rule differs.** A binding that needs a rule changed is a bug
in the binding or an amendment to this document — never a local decision.

**It is a standalone program, called by the swap** (decided 2026-10-09). Not a
Token-2022 transfer hook, not an extension on the mint, not code inside the
launch token. The 404 swap calls it in the transaction that credits the tokens,
and that call is the only thing that puts a wallet in scope (§3).

**And the wall it enforces is permanent** (decided 2026-10-09, revision 3).
There is no lift, no latch, no threshold and no price read. The limiter reads
**no price, no supply, no reserve and no quote descriptor**: the rule's entire
input is its own row, the clock, and one compiled dust constant. The only
foreign accounts it opens are the ones a token transfer itself forces — the
closed list is in §9.1.4, and the narrower claim is the true one. Every sentence in this document that once turned on a market-cap
reading is withdrawn in §§5–7, in place and visibly, rather than deleted.

> **⚠️ THE DECISION IS NOT MERELY TIDIER — THE HOOK DESIGN WAS UNSHIPPABLE, AND
> THE REPO SAYS SO IN FOUR PLACES.** Revision 1 specified a hook. Four
> independent facts, each read from the code, would have stopped it:
>
> 1. **The DEX refuses an unknown hook outright.** `reject_hazardous_mint_extensions`
>    admits a `TransferHook` only when it points at `PAPERHANDS_PROGRAM_ID` or
>    `GOLD_PROGRAM_ID` with a burned authority, or matches Bagwork's exact
>    fee+hook shape — otherwise `DexError::MintHasTransferHook`
>    (`programs/sigma-dex/src/lib.rs:130-162`, called from `seed_pool` at
>    `:1397`). A mint carrying a `sigma-404-limiter` hook **could never
>    graduate** until that allowlist was widened in a program that is already
>    deployed on devnet.
> 2. **The extension checks are exact-set, not "contains".** `create_launch_marketing`
>    and `create_launch_gold` require `types.len() == 1`; `create_launch_bagwork`
>    requires `exts.len() == 2` (`programs/sigma-launchpad/src/lib.rs:1125-1148`,
>    `:1127-1151`, `:452-468`). The DEX mirrors it and calls itself "brittle BY
>    DESIGN". A limiter hook beside any of them fails every one of those gates.
> 3. **Anchor's `init` cannot express an extension**, so every extension-bearing
>    launch mint has its own `create_launch_*` instruction *and* its own client
>    builder (`programs/sigma-launchpad/src/lib.rs:4377-4380`, `:4468-4471`,
>    `:4547-4551`, each commented "Not `init`: Anchor cannot express the
>    extension"). A hook limiter meant a fifth of each.
> 4. **Token-2022 allows one hook program per mint**, which the Gold path names
>    in its own comment — "one hook per mint, D2a".
>
> So the standalone decision does not trade enforcement for tidiness; it trades
> an unshippable design for a shippable one. What it *does* cost is stated
> immediately and without softening, in §9.0.

**It is adapted, not invented.** The window arithmetic, the base reading, the
rolling clock and the base reading are Bagwork's, already decided and already
pinned
(`BAGWORK_CONTRACT_SPEC.md` §4, `contracts/evm/SigmaBagworkToken.sol`,
`programs/sigma-bagwork/src/lib.rs`). The *cohort* shape — a rule that measures
only wallets a sibling program credited, with no venue check and no allowlist —
is sigma-paperhands'. The *custody* shape — which D9's closure as E1 ruled out — was
sigma-marketing's allocation vault. (Revision 2 also leaned on `SigmaBigRed.marketCapQuote()` for the market-cap
read; revision 3 deletes the read, and §6 keeps the one lesson that outlived
it.) Where this spec departs from any of them, it says so and why, in that
place.

**What it is NOT:**

- **Not a tax.** It charges nothing, mints nothing and pays nothing to anyone.
  No fee surface, no reflections, no claim path, no treasury. It can refuse, and
  (under D9's custody model) it can release what it already holds to the wallet
  that owns it. (Contrast paper-hands, whose 33% excess tax requires a prepay
  CPI because a hook cannot move tokens.)
- **Not Bagwork's two-gate throttle.** There is **one gate** here: the 20% cap.
  No 5% soft line and no eligibility to forfeit — nothing in a 404 launch earns
  reflections, so there is nothing to disqualify from.
- **Not a transfer hook, and therefore not a universal interceptor.** This is
  the whole substance of §9.0. A hook sees every movement of the mint; a
  standalone program sees only what calls it.
- **Not a price-aware contract.** It reads no oracle, no pool, no curve, no
  mint supply and no quote descriptor. It cannot be manipulated by moving a
  price, because it never asks what the price is — which is the whole of what
  revision 3 bought (§6).
- **Not temporary.** Nothing in it ever stops enforcing. There is no condition,
  no authority, no elapsed time and no market state that switches the wall off.
  The only ways tokens leave **through a Sigma venue, from a wallet in scope,**
  are 20% of the window base per 24 h (R2) and the dust clause (R14).
- **Not a venue check.** Where it *is* consulted, it never asks where the tokens
  went — a sale on the curve, a sale on the AMM and a wallet-to-wallet transfer
  are one thing: an outflow (Bagwork §4.5, decided 2026-09-29). It needs no list
  of venue addresses beyond the venue's own accounts (§10.3), ever.
- **Not an admin surface.** No pause, no exemption list, no setter, no
  upgradeable threshold, no authority that can move any number on any live
  launch (R12). **⚠️ And since D29 the reach is narrower than the next sentence
  once implied: tokens leave a wallet freely by transfer, by redemption and by
  roll — only a market sale through a Sigma venue is metered (R22, §20.8).** The
  writes anyone but a holder can perform are exactly **two**,
  both CPI-only from the swap and both enumerated rather than implied: the
  one-shot **`initialize`** and the **credit** (§3, §9.1.3). Revision 2 had a
  third — the permissionless `pokeLift` — and revision 3 deletes it with the
  lift. **Nothing in this program is permissionless any more.**

**Assumption, stated because the name is ambiguous (D0, §13).** "404" here means
**Sigma's NFT-to-token swap path** — a wallet hands over an NFT and is credited
launch tokens — and not literal ERC-404 hybrid semantics (balance-driven NFT
mint/burn inside every transfer). Nothing in this repo implements either today:
the only `404` in `programs/` or `contracts/` is the number `404.2` in a comment
at `contracts/evm/SigmaPool.sol:282`. If the intent *is* literal ERC-404, the
limiter's rule is unchanged — it measures token movements — but D0 names the
consequences for the swap.

---

## 1. The one-paragraph version

The 404 swap, in the transaction that credits a wallet, calls the limiter. From
that moment the wallet is **in scope**: the limiter holds a row for it, and the
swap-credited stack may leave at no more than **20% of what the wallet held
when its window opened, per rolling 24 hours**, cumulatively — **permanently.**
There is no lift, no expiry and no override. A wallet the swap never credited
has **no row**, and the limiter has nothing to say about it — that is how pool
buyers stay free with no allowlist and no venue check. The only thing that ever
releases a stack faster than 20% is the **dust clause** (§4.7): once 20% of the
base floors to zero, or the remainder is below one token, what is left leaves in
one movement — because a rate limit on a quantity too small to divide is a lock,
not a limit. The limiter reads **no price, no supply and no venue**: its entire
input is its own row and the clock. **What makes the cap binding rather than
advisory — given that a standalone program cannot see a transfer it is not
called by — is §9.0, and it is the one question this spec leaves open.**

---

## 2. The rule, normative

**Revision 4 adds R16–R19** (the royalty's incidence, the roll, the inventory
vault's release, and the backing invariant) — they govern the 404 contract
around the wall rather than the wall itself, and §§15–19 are where they are
argued.

**☑️ D9 IS CLOSED (E1, §20.5), and `peg.ts` independently forces the same
answer** — a second basis found 2026-10-10, public where the first was not. D9
was closed on the founder's *"credited to the seller's wallet"* plus the
liquidity requirement; `GAP_404_ESCROW` settles that **the NFT** is what sits in
escrow, so the tokens are necessarily in the wallet, and the two custodies are
**disjoint systems that never share state**: the inventory vault holds NFTs, and
the limiter reads wallet token balances only. That is also why R2a's *"depends on
that answer and on nothing else"* holds rather than being a hostage — under E1
the base reads a wallet balance, and no NFT-side event can move it. **So the
model-dependence note is now history rather than a caveat** — but it is kept, because eleven rows were written in
custody vocabulary and §20.5 names which lose their referent: R2a and R5 read
in their **E1** form; R7 is satisfied by the absence of a row rather than by a
stored list; R15, R16's bracket, N33, N41 and N42 were **properties of an escrow
vault that this path does not have**; and R1, R2, R11, R14 and R17 are the rows
revision 5 rewrote or withdrew outright. Three more are WITHDRAWN by revision 3 — R8, R9 and R10 —
and are kept as struck rows rather than renumbered, so that no later citation
quietly changes meaning.** Everything else binds under both enforcement models. §2 is
not "settled" until D9 closes; it is settled *except* for what those three rows
name.

| # | Rule |
|---|---|
| **R1** | **Scope by credit, never by inference.** A wallet is in scope if and only if a **swap-credit row** exists for it on this launch. The row is written only by the 404 swap, in the transaction that credits the tokens (§3). No row ⇒ no measurement, no window, no refusal. |
| **R2** | **The gate is 20% of the window base, cumulative, for ever.** Cumulative outflows inside the live window may not exceed `base × 2000 / 10000`. Exactly 20% is allowed; one base unit more **reverts**, and **a reverted release moves nothing and records nothing** — it is not a fact about the wallet, and the window is left exactly as it was found (the surviving half of the withdrawn R10). |
| **R2a** | **What the base counts depends on §9.0's enforcement model, and on nothing else.** Under custody (E2) it is the wallet's **escrowed** balance at window open; under a called-check model (E1) it is the wallet's **token** balance at window open. The arithmetic, the clock and every other rule are identical either way. §4.2 states both and names which the brief's words land on. |
| **R3** | **The base is the balance at window open** — Bagwork A1, founder-confirmed 2026-09-28. The rejected reading (each sell measured against the balance at that moment) permits `1 − 0.8ⁿ` of a bag per day, which is not a wall. |
| **R4** | **The window is rolling and every outflow re-anchors it** — Bagwork A8, founder-confirmed 2026-09-30. A window opens at an in-scope wallet's first outflow when none is live, and stays live until **24 h after that wallet's last outflow in it**. Any two outflows less than 24 h apart are in the same window and share one base and one 20%. |
| ~~**R5**~~ | **NARROWED 2026-10-09 (D29) — one window, one total, ONE route: the metered market sale.** A transfer is not a sale and is not measured (R22). The withdrawn text read *"both routes — sales and transfers out accumulate against the same base, Bagwork A7"*; that was true of a destination-blind wall, and §20.8 is the full narrowing. |
| **R6** | **Inflows are never measured.** A buy from the curve or the AMM, a transfer received, and a swap credit itself neither open a window, count against one, nor re-base a live one (§4.4). |
| **R7** | **The venue's own accounts are counterparties, not wallets** — Bagwork A9. The curve reserve, the AMM pool, the Big Red vault and the token's own address are never in scope, never measured, and never refused. **Under E2 they are unreachable rather than exempted**: only the swap's credit creates a row, and it never credits them (§10.2). |
| ~~**R8**~~ | **WITHDRAWN 2026-10-09 — there is no lift.** The row is kept rather than renumbered so that nothing in §§8–14 cites a rule that silently changed meaning. What replaces it: **the wall is permanent** (R8n). |
| **R8n** | **The wall never lifts.** No threshold, no latch, no dwell, no reading, no elapsed time, no *in-program* authority and no market state ends enforcement. **⚠️ The one thing outside the rule that can end it is the program's own upgrade authority — §9.1.6, D16. Every claim of permanence in this document is a claim about the deployed bytecode of **three** programs — the limiter plus the two venues whose sell paths call it — and is subject to those keys **permanently**, because D16 closed on separating them rather than burning them (§9.1.6).** A row, once created, is consulted on every release for the life of the launch (§5, §6). |
| ~~**R9**~~ | **WITHDRAWN 2026-10-09 — nothing is read, so nothing can be unreadable.** Its whole purpose was to make a failed reading fail *closed*; with no reading there is no failure mode to direct. The limiter's inputs are its own row and the clock, both of which it owns. |
| ~~**R10**~~ | **WITHDRAWN 2026-10-09 — there is no transition to be retroactive about.** The half worth keeping is folded into R2: **a refused release moves nothing and records nothing**, so a refusal is not a fact about the wallet and leaves the window exactly as it found it. |
| **R11** | **Scope is per wallet and permanent while anything is escrowed — and permanence is not reach** (D29): a row binds the wallet that holds it and is worth nothing against a wallet that never had one (§20.8). The row is never zeroed and never inherited: releasing does not clear scope, and a transfer out does not put it on the receiver (§4.5, D3). The one deletion is `close_row` at `escrowed == 0` (§9.1.3), which grants nothing — a later credit opens a fresh window on the newly credited stack, which is what R3's snapshot would have done anyway. |
| **R12** | **No override, and now no exception either.** There is no admin path, no creator path, no treasury path and no emergency path through R2 — and since revision 3 there is no *condition* through it either. The only thing that releases more than 20% of a window base is the dust clause (R14), which is arithmetic rather than a permission. |
| **R13** | **The limiter is the only writer of its own state, and the swap is the only writer of scope.** No third party may open, raise, lower or close a row — which is the one place this design departs from `sigma-bagwork` (whose `enroll` is openable by a third party, so its own row can be opened desynced, §3.3) and follows bounty-escrow (whose entitlement row is created by the program that holds the money) and paper-hands (whose enrollment requires both the wallet's own signature and the marketing PDA) instead. |
| **R14** | **A rate limit on a quantity too small to divide is a lock, not a limit — so dust leaves in one movement.** When **the whole remaining stack** is at or below `DUST_UNITS`, the remainder may leave in a single movement (§4.7). A stack of 4 base units has a cap of zero and would be stranded for ever; `DUST_UNITS` (D13) is 250,000× that, so the stack test covers it. **The clause is never keyed on the window base** — a stale base is a manufactured 100% exit (§4.7). |
| **R15** | **A release pays the caller's own account and nothing else.** No third-party destination, no delegate, no `to` argument. The limiter is a rate limit on a holder's own property, never a payment rail (§4.7). |
| **R16** | **The royalty is withheld UPSTREAM of the escrow vault, never subtracted from the row.** The swap sends `slice − royalty` to the vault and `royalty` to the creator; §3.1's bracket then credits what arrived. The other ordering strands `royaltyBps` of every swap inside the vault with no row behind it, unrecoverably (§16.2, N42). |
| ~~**R17**~~ | **WITHDRAWN 2026-10-09 (revision 5) — a roll is not an instruction.** It said a roll was an atomic NFT-for-NFT exchange touching no tokens. Revision 5 forbids a direct NFT→NFT path (R23), charges a token fee on the way back in (R21), and routes the loop through the market (§20.3). Struck in place; what survives of it is R21–R23. The withdrawn text: **A roll is an NFT-for-NFT exchange and touches no tokens.** `roll(nft_in) → nft_out`, atomic: no token moves, no row is read or written, no window opens, no cap is consumed, no clock re-anchors, no royalty is charged. It is not an outflow, because the wall meters tokens reaching a holder and a roll delivers none. **A roll funded from escrowed tokens is forbidden** — that variant is a 100%-per-day exit (§16.4, N43, N44). |
| **R18** | **The inventory vault's release is creator-signed and UNAPPROVED — not "permissionless".** Two contract gates, neither an authority: the signer is the launch's creator, and the clock is at or after the immutable `earliestReleaseAt`. Nobody can approve, veto, accelerate or block it; an any-caller release would let a stranger dump a creator's locked inventory (§17.2, N46). **And a QUANTITY bound, which revision 4 omitted and §21.2 requires:** cumulative releases may never take the inventory vault's NFT count below **`0.2 N`** — at most the creator's **`0.3 N`** lot may ever leave — enforced as a scalar count check against N, never as a per-NFT label (R19n, N59). Without it the two gates above are satisfied by a release that drains the pool's backing. |
| ~~**R19**~~ | **REPLACED 2026-10-09 (revision 7) by R19n — the identity was VAULT-LOCAL, and §21.1's split makes it false by construction.** It said: every NFT the vault holds is backed by exactly one slice *inside the vault*, with `vaultedBaseUnits % collectionSize == 0` refused at creation. The vault holds **0.5 N** NFTs against **0.3 N** slices — short by 0.2 N deliberately, because that 2e8 **is** the pool's token side — so no vault-local identity can hold. Kept struck rather than renumbered so no later citation quietly changes meaning. |
| **R19n** | **One NFT, one slice — held across the vault AND the pool TOGETHER.** `tokens(vault) + tokens(pool) = slice × NFTs(vault)`, with `slice = 1e9 / N` over the **whole** supply and the **whole** collection. **What binds is a COUNT, not a label:** slices are fungible, so no particular NFT is "the pool-locked one" and no per-row label can enforce this — the invariant is that **the inventory vault's NFT count never falls below `0.2 N`** (equivalently: at most `0.3 N`, the creator's lot, may ever leave). A deposit releases one slice, a withdrawal absorbs one, and **a roll conserves the vault's COUNT** — one NFT in, one out, which is a statement about the count and not about identity: the id that leaves need not be the id that arrived, and under D39 it may be any id the vault holds. So rolls never consume release allowance, and the floor is what stops them reaching the pool's backing (N60, N64). Creation-time divisibility is refused on **two** clauses: `1e9 % N == 0` **and** `N % 10 == 0`, so that 0.5 N / 0.3 N / 0.2 N are all whole NFT counts (§21.2, D21, N45, N59, N60). |
| **R20** | **A voided auction slot is spent.** There are exactly two auction slots, both fixed at creation. A creator who does not reveal by the deadline voids that auction — every bid refunded — and **cannot re-run it**: no fresh hidden reserve, no second attempt at the same slot. This bounds the creator's free option at two, and it is the reason the non-reveal fallback is void-and-refund rather than settle-at-top-bid (§18.3). |
| **R21** | **The roll fee is the royalty rate applied to the peg value** — `ROLL_FEE = slice × royaltyBps / 10_000` tokens, where `slice = TOTAL_SUPPLY / collectionSize` (§21.7, decided 2026-10-09; the flat 50,000 is withdrawn). Both inputs are creation-time constants, so the fee is one too: **public, immutable, no oracle, no price read**. Charged on the peg-back-in leg and nowhere else, at `request_roll` rather than `settle_roll` (a fee refundable by not settling is no brake). ⚠️ **REVERSED BY D41 (2026-10-10):** this row said *"the roll leg carries this and nothing else — no Sigma 1.3% (decided 2026-10-09): Sigma's fee applies to the swap and market legs only"*. D41 makes the 1.3% a transactional tax wherever a trade happens, and a roll is a trade — so **the roll leg carries the royalty-rate fee AND the 1.3%**, which is what makes the below-peg loop `2r + 3.9%` rather than `2r + 2.6%` (§21.5). Destination: D27, **the creator**. |
| **R22** | **The wall meters market sales and nothing else.** The 20% per rolling 24 h applies only to tokens sold into the market by a wallet in scope. A peg redemption is a vault redemption: unmetered. A roll delivers no tokens to keep: unmetered. A transfer is not a sale: unmetered (D29). **This reverses the destination-blind reading the founder set on 2026-09-29, and §20.2 states the cost.** |
| **R23** | **No direct NFT→NFT path.** No instruction takes an NFT and returns a different NFT. A different trait is reached by travelling legs 1→3 (§20.3), and the liquidity requirement is that journey's existence rather than an extra check. |
| **R24** | **The royalty claim, four settled properties** (decided 2026-10-09, §§19.6–19.7). **(1) Two balances, never merged**: the launch token (redemptions, rolls) beside the quote asset (marketplace sales), each with **its own running total** and **its own claim action**, and **no path that converts between them** — a conversion is a price read, which §6 forbids. **(2) Per-asset `totalClaimable` is MANDATORY**, not optional: this contract holds the peg reserves, so without it the royalty pot and the backing are indistinguishable and `held − owed` is unknowable. **(3) `SigmaBagworkToken`'s counterparty gate, copied exactly** — a claim path must agree with its own view function. **(4) No gross-up: a plain transfer.** The 404's launch token carries no transfer fee, so there is nothing to compensate for and a gross-up would overpay the creator out of the peg reserve. |
| **R25** | **The 1.3% is constant; only the LP leg's recipient moves.** 0.5 creator / 0.2 LP / 0.6 Sigma, always summing to 130 bps. **On a leg with no liquidity provider the 0.2 routes to Sigma, and it flips to the providers when they appear** (decided 2026-10-09, §15.5). The total never changes, and no leg is ever uncollected. |
| **R26** | **The LP leg is split pro rata; the protocol's share is Sigma's REVENUE, never reinvested.** The 0.2 (R25) divides by liquidity share. **The protocol's share goes to Sigma as revenue** and **the pool stays exactly as seeded — no compounding, no reinvestment** (corrected 2026-10-09, superseding the compounding reading of the same day). Outside providers' shares are theirs and claimable as normal, so the leg "flips to them" **gradually and automatically** as outside liquidity grows — pro rata, with no threshold to detect. **Consequence: the pool never deepens by itself, so §21.4's thinness is permanent and D30 is reopened.** |
| **R27** | **The pool fires when the mint is OVER, and "over" is a disjunction.** `publicMinted == 0.5 N` **or** `now >= MINT_DEADLINE`, whichever comes first; `MINT_DEADLINE` is a mandatory immutable creation-time constant and the firing call is **permissionless and authority-free** — nobody can accelerate, veto or skip it. The \$20,000 floor keeps its other two jobs (fail threshold, pool funding) but **is no longer the trigger**. The second arm is not a safety net: the floor is **40% of a mint-out**, so a 40–99% mint — the modal outcome — clears the floor and never completes, and without a deadline the pool would never fire at all (§21.4, D37, N61). A mint that stalls above the floor **fires rather than refunds**, which §21.4's escrow-ordering invariant already forces. |
| **R28** | **Every auction refund is PULL, never push — and the reveal pays only for the reveal.** The reveal transaction (or a void under D23) **records entitlements and sends nothing**: each losing bidder claims their own refund in their own transaction and pays their own gas. **Two reasons, the second stronger.** *The founder's:* pushing refunds from the reveal makes the winner pay gas for every losing bid, which scales with bidder count and is the wrong incentive — the winner pays for the reveal, nothing else. *The repo's, already stated for `SigmaNFTCollection.sol`:* it *"holds proceeds as `claimable` entries and pays them **pull, not push** (so one reverting recipient cannot brick a drop)"* — a push loop is a **liveness hazard**, because one bidder who is a contract rejecting value, or whose fallback burns the gas, reverts the settlement for everyone, for ever. That is a griefing vector any bidder can arm for the price of one bid, and no deadline fixes it. The claim path carries **N55's counterparty gate** (no venue account, vault or protocol address may claim) and R24's two-balance discipline where the bid asset differs from the refund asset. An unclaimed refund stays claimable indefinitely and the escrow cannot close while any remains — which is correct: a claim that never expires is the opposite of a strand (R20, D23, N63). |

**The un-conflation, in one line:** a 20% outflow succeeds; a 20%-plus-one
outflow reverts and moves nothing; a wallet with no row is never asked either
question.

---

## 3. Scope — how the swap says who is limited

> "Exempt wallets are identified by the swap transaction that credited them."

Read exactly: **the crediting transaction is the only thing that can put a
wallet in scope, and it does so at credit time, in the same transaction.**
Nothing reconstructs scope afterwards from history, logs, an indexer, a merkle
root or a snapshot — all four are off-chain facts a contract cannot check, and
three of them are facts an operator could change.

### 3.1 The credit call

```
noteSwapCredit(wallet, amount)        // EVM: only the 404 swap may call
note_swap_credit(amount)              // Solana: CPI, signed by the swap's PDA
```

- **One caller, immutable.** EVM: `swap` is an immutable set in the limiter's
  constructor — and `msg.sender` at construction is the idiom this tree already
  uses for exactly this (`SigmaLaunchToken.sol:41` `launchpad = msg.sender`;
  `SigmaBagworkFactory.sol:36` and `SigmaGoldFactory.sol:18-23`, "THE VENUE IS
  WHOEVER CALLS, NOT AN ARGUMENT") — so the swap deploys the limiter and is
  thereby its only caller; any other gets `NotSwap()`. Solana: the instruction
  requires the 404 swap program's own PDA as signer, exactly as
  sigma-paperhands' three CPI-only instructions require sigma-marketing's
  `Allocation` PDA. There is no permissionless enrollment on either chain, and
  that follows paper-hands rather than departing from it — the departure is from
  `sigma-bagwork`'s `enroll` (§3.3).
- **Under custody (E2) the credit call and the token transfer are the same act,
  and the credit BRACKETS the transfer.** The swap, in one transaction: reads
  `vault.amount`, moves the tokens in, re-reads, and credits
  `escrowed += (after − before)`. **Credit what arrived, never what was sent** —
  the repo's own rule (`docs/TOKEN_CONTRACTS_SPEC.md` §10c.3, "Credit what
  arrived — required, not optional"), and the only ordering under which
  `Σ Row.escrowed == vault.amount` (N33) survives a fee-bearing mint.
  *(Revision 2 cited sigma-marketing's "the bookkeeping is written before the
  CPIs" (`programs/sigma-marketing/src/lib.rs:254-260`) as if it settled the
  ordering here. It does not: that is a **claim**-path precedent, where the
  amount is known in advance from a snapshot. Atomicity is not the issue — a
  failed inner CPI reverts the whole transaction either way, so "a failed
  transfer unwinds the row with it" is true of both orderings. **Measurement**
  is the issue, and only the bracket measures.)*
- **Additive, idempotent in effect.** The row's `swappedTotal += amount`. A
  second, fifth, hundredth NFT swapped by the same wallet raises that figure
  and **changes nothing else** — not the live window, not its base, not its
  running total, not the clock (§4.4).
- **`swappedTotal` is a credit note, not a balance.** It is provenance and
  telemetry, monotone, and **never the base** (§4.2, R2a). The base is a
  balance snapshot taken at window open — of the escrowed stack under E2, of the
  wallet's tokens under E1.
- **It opens no window.** The credit is an inflow (R6).

### 3.2 Why "absent means out of scope" is safe

The dangerous half of a default is the direction it fails in. Here absence
grants freedom, so absence must be *unforgeable*:

- **EVM.** The row lives in this contract's own `mapping(address => Row)`.
  Absence is a zero slot, and the only way to write a non-zero one is the
  swap's call. A caller cannot present a different mapping.
- **Solana.** The row is a PDA `["s404row", mint, wallet]` (§9.1.1) — derived,
  never passed as an arbitrary address. `release` is signed by the wallet
  itself, so Anchor re-derives the row from `[seed, mint, wallet.key()]` and a
  caller cannot substitute someone else's row or an empty account for its own:
  the seeds constraint is the check, not a comparison the handler has to
  remember. A row that does not exist cannot be released *from*, which under
  custody is the whole of "out of scope" — there is nothing of that wallet's in
  the vault.
  *(Revision 1 justified this by the hook's `ExtraAccountMetaList` resolving the
  row from the token account's `owner` field. There is no hook and no such list
  now; the seeds constraint on a signing wallet is the replacement, and it is
  the stronger of the two because it needs no account-resolution list to be
  correct.)*
- **Both.** A wallet that *should* have been in scope but is not is a bug in
  the **swap**, not here, and it is the swap's single credit call that is worth
  gating in its own tests (§14 item 1).

### 3.3 The one enrollment defect this shape removes

**Corrected 2026-10-10.** An earlier revision of this section pinned this defect
on `sigma-paperhands`, and had it backwards. Paperhands' `Enroll` requires the
marketing allocation PDA as a signer and constrains the enrolled wallet to equal
the payer — its own comment reads *"never a third party, so nobody can open a row
(and a tax) on someone else"* — and it has no optional token-account argument at
all. It is the pattern to copy, not the counter-example, which also makes §3's
claim above (that its CPI-only instructions are the model) consistent rather than
self-contradicting.

The defect is **`sigma-bagwork`'s**. Its `enroll` can be opened by a third party
against any wallet, and the wallet's token account is an optional argument, so a
row can be created that tracks zero while the wallet already holds tokens.
Bagwork names where that leads (`FloorEmptyBag`) and treats walling such a row as
correct; the row is created non-idempotently and nothing re-reads the chain after
creation, so the state does not heal on its own. Described here at the level of
the property rather than the account layout, deliberately — see the START HERE
block's private-repo note.

Here the row can only be created by the program that just credited the tokens,
with the amount it credited, so there is no transaction in which a stranger can
open a desynced row. The error still exists (`RowDesynced`, a release-path precondition
— never a market-cap status, since there are none) because a row *can* fall
behind for other reasons — and under
custody it is checkable rather than merely refusable: `Σ Row.escrowed ==
vault.amount` is an assertable invariant (N33), which a hook over wallet
balances never had. It still refuses rather than guessing, and nobody can
create that state on purpose.

---

## 4. The window

### 4.1 The clock

```
open a window   when  last_outflow_at == 0  OR  now >= last_outflow_at + 86_400
on every outflow:     last_outflow_at = now        // cap-hitting or not (R4)
```

Lifted verbatim from `throttle_core` (`programs/sigma-bagwork/src/lib.rs`) and
`_throttle` (`contracts/evm/SigmaBagworkToken.sol`). Consequences, all
inherited and all already argued in `BAGWORK_CONTRACT_SPEC.md` §4.1:

- Hitting the cap at hour 23 and taking a fresh 20% at hour 24 is impossible.
- A 1% sale at hour 23 pushes the next fresh 20% to hour 47. **This is the
  stated cost of the reading**, and it is the reading the founder confirmed for
  Bagwork precisely because the narrower one "would bind the holder who presses
  max and not the whale who types 19.99%".
- A transfer re-anchors the clock exactly as a sale does.

### 4.2 The base

**Under custody (E2, recommended):** `base = the wallet's ESCROWED balance
immediately before the release that opens the window`. **Under E1:** `base =
the wallet's TOKEN balance` at that moment, its whole bag, swap-credited and
pool-bought tokens alike. R2a. Everything else about the base — snapshot at
window open, never re-read mid-window, Bagwork A1 — is identical.

**Which one the brief's words land on, honestly.** The brief says "twenty
percent of its **total token balance**", which is E1's reading. E2 narrows it to
the swap-credited stack. Two things make that narrowing the better fit rather
than a concession:

1. The brief's own scoping sentence — *"applies only to wallets that acquired
   tokens through the swap path, not to wallets that bought from the liquidity
   pool"* — is about keeping pool-bought tokens **out** of the rule. Under E1 a
   single swapped NFT drags a wallet's entire pool-bought position behind the
   wall, because tokens are fungible and there are no lots. Under E2 the two
   stacks stay separate by construction.
2. **Which base is "stricter" depends on the mix, and the honest statement is
   that they meter different things.** E2 meters the swapped stack tightly and
   the wallet's other tokens not at all; E1 meters a wider base at a wider
   rate — a wallet that swapped 1,000 and bought 99,000 may move 20,000 a day
   under E1 (twenty times its swapped stack) while E2 lets out 200. E2's case
   rests on argument 1 — the brief's own scoping sentence — not on being
   uniformly tighter, and revision 2 over-claimed that it was.

**The two consequences of E1's wider base, which D9's closure makes live:**

1. **Buying widens the wall in absolute terms** — at the next window open, not
   inside the live one. Bagwork's A1 property, and self-taxing: the buyer pays
   price impact and the platform fee for the privilege of exiting faster, and
   the buy itself raises the price they exit into.
2. **A wallet that wants to trade a 404 launch freely should not be the wallet
   that swapped.** A product-surface sentence the swap UI must say, not a
   contract one.

**Under E2 the symmetric statement is milder and still worth saying:** the
escrowed stack and the wallet's freely-held tokens are two different pools of
value with two different rules, and the app must show them as two numbers —
"escrowed: X, releasable today: Y" — or holders will read one balance and
mis-plan against it.

**And the aggregate "holders" number has to make the same distinction**, which
is a product decision rather than an inherited one: the vault is one token
account holding many wallets' stacks, so a holder count that treats it as a
holder is wrong by one and a holder count that ignores it hides N wallets.
`countHolders` prunes protocol PDAs today and must prune this one too — §10.4
carries the gate detail, because the gate that checks it stays green either
way.

### 4.3 Partial sells — the brief's first edge case

A partial sell is the ordinary case, not a special one:

- It consumes its own size from the window's 20% and **leaves the remainder
  available** until the window expires.
- It does **not** create a fresh allowance.
- It **re-anchors the clock** (R4), so the next *fresh* 20% is 24 h after it.
- The unused remainder is **not carried into the next window**: the next window
  opens with a fresh base and a zero total. There is no banking.

| Outflows in the window (base 1,000) | Result |
|---|---|
| 50 | allowed; 150 of the window's 200 remains |
| 50, then 150 | both allowed (cumulative 200 = exactly 20%) |
| 50, then 150, then 1 | third **reverts**; state unchanged |
| 50, then 24 h later 200 | the second **reverts**: a new window opened on a fresh base of 950, so the cap is 190 (see note) |
| 1, 23 h later 1, 1 h later 198 | third **reverts**: both earlier outflows re-anchored the clock, so hour 24 is inside the first window and 198 + 2 > 200 |

> **Note on row 4, because it is the row people get wrong.** The new window's
> base is the balance *then* (1,000 − 50 = 950), not the old base. 20% of 950
> is 190. The cap shrinks with the bag, by design: that is what makes "20% a
> day" a decaying exit rather than a five-day liquidation.

### 4.4 Multiple NFTs over time — the brief's second edge case

A swap credit mid-window raises `swappedTotal` and the wallet's balance, and
**does not touch the live window**: not the base, not the total, not the clock.

**Why, and this is a deliberate divergence from paper-hands.** There,
`apply_outflow` takes `free` as an argument derived from the caller's fresh
`claimed`, so a claim mid-window widens the allowance — correct there, because
the base *is* the claimed amount. Here the base is a **balance snapshot**, and
letting a credit widen it mid-window would hand every holder a re-base button
priced at one NFT: swap, re-base, sell, repeat. The newly credited tokens
therefore raise the base at the **next** window open and not before.

| Sequence | Result |
|---|---|
| Swap #1 credits 1,000. Sell 200. | allowed (exactly 20% of 1,000) |
| …1 h later swap #2 credits 1,000, then sell 1. | **reverts** — the live base is still 1,000 and 200 is spent |
| …24 h after the last outflow, sell. | new window; base = 1,800; cap = 360 |
| Swap #1, #2, #3 credit 1,000 each with no outflow between. | no window exists; the first outflow opens one with base 3,000, cap 600 |

### 4.5 Transfers out, and why taint does not propagate

**Under custody (E2) there is no such thing as a transfer out of the escrow:
the only way tokens leave is `release`, and a release IS the outflow the window
measures.** What the wallet does with released tokens — sell, transfer, gift,
bridge — is outside the rule, by construction and deliberately: the rule meters
the *rate at which the swapped stack reaches the holder*, and metering it twice
would be metering the holder's own property. So R5's "one window, both routes"
collapses into "one window, one route" under E2, and the rule gets simpler
rather than weaker.

**The rest of this section is E1's**, which D9's closure makes the operative
case rather than one of two.

Under E1 a transfer out is an outflow (R5). The receiver gets **no** row: scope
is not inherited (R11).

**⚠️ WITHDRAWN 2026-10-09 (D29) — this argument assumed transfers are measured,
and they are not.** It is struck here rather than deleted because it is the
reason the founder's 2026-09-29 destination-blind reading existed, and §20.8
records what replaced it: 100% of a stack reaches a fresh, row-less wallet in
one transaction, so laundering buys the whole rate rather than none. The
withdrawn text: **the cap is
measured on the *source*, so the maximum quantity that can reach an unlimited
wallet is itself 20% of the source's base per 24 h — the same quantity the
source could have sold directly. **⚠️ That proviso is exactly what E1 cannot
deliver on Solana** (§9.0): with no hook, a raw SPL transfer is measured by
nobody, so the sentence above holds for a hook design and fails for E1. It is
the reason E2 is recommended, and it is the first row of §12. Splitting a bag across fresh wallets therefore liquidates it on
exactly the schedule the rule already permits (`0.8ⁿ` of the bag retained after
n windows), buys no extra rate, and costs a transfer's gas and the platform fee
on each later sale. Bagwork reaches the same conclusion from the same premise
(§4.5: "laundering costs at least what dumping costs, and buys nothing").

**The alternative was considered and rejected.** Propagating the row to the
receiver would cap the receiver too, but it changes only *when inside a day* the
20% can hit the market, never *how much per day* — and it costs an extra row
write on every transfer (on Ethereum mainnet, a fresh `SSTORE` on every
transfer out of an in-scope wallet, forever), plus it makes every airdrop,
gift, exchange deposit and bridge recipient a limited wallet with no way back.
Named here so that it is a decision and not an oversight (D4).

### 4.6 Self-transfers between a wallet's own accounts

**Under custody (E2) the case disappears.** The vault is one token account
owned by one PDA; a wallet has no "own accounts" inside it, and a release goes
to one destination the wallet signs for. Nothing to exempt, nothing to detect.

**Under E1 it returns, and on Solana it carries a trap worth recording even
though no hook will read it:**

- **EVM.** There is no such concept: an address is a wallet. `from == to` is a
  no-op (as in `SigmaBagworkToken._update`).
- **Solana.** A wallet can hold several token accounts for one mint, so
  `src_owner == dst_owner` is a real case and nothing leaves the wallet. A hook
  design exempts it **only when the destination carries `ImmutableOwner`**,
  because a mutable-owner account can be handed to a fresh key with
  `SetAuthority` — which is **not a transfer**, so it would be an unlimited exit
  through an exemption. Every ATA carries `ImmutableOwner`, so the rule costs
  ordinary users nothing (`programs/sigma-paperhands/src/lib.rs:13-15`,
  `:181-186`, `:214-220` `has_immutable_owner`).
- **⚠️ But under E1 this check cannot be reached at all**, because a
  wallet-to-wallet move — self or not — calls nothing. Kept here because it is
  the reason a *future* hook-based revision must re-adopt the rule, and because
  deleting it would lose the only recorded statement of why `SetAuthority` is
  an escape route.

### 4.7 Dust, and where the stack actually ends — the defect this clause removes

**The arithmetic failure, stated first.** `cap = base × 2000 / 10000`, floored.
A window whose base is 4 base units has a cap of **0**, so every release
reverts and those 4 units are stranded **for ever** — there is no lift to wait
for (R8n). At any base below 5 the cap is zero; above it, the stack approaches zero geometrically and
never arrives. This is the same shape Bagwork names in its own §4.6 — *"without
a floor a holder who has sold down to dust is walled for ever: at 20% of a
shrinking window base per day, a bag never reaches zero"* — and **this design
had no answer to it until this clause.**

**The clause (R14).** A release may take the **whole remaining stack in one
movement** when:

```
escrowed <= DUST_UNITS        // the CURRENT stack, never the window base
```

> **⚠️ REVISION 3b — THIS TRIGGER WAS WRONG WHEN FIRST WRITTEN, AND THE BUG WAS
> A WALLET-ARMED LIFT IN THE REVISION THAT DELETED THE LIFT.** The clause read
> `cap == 0 OR escrowed <= DUST_UNITS`, and `cap` is computed from the **window
> base** — a snapshot taken at window open and, by §4.4, never re-based while the
> window is live. The two tests agree on a window opened at the current stack
> (`cap == 0` implies `escrowed <= 4` base units, 250,000× below `DUST_UNITS`),
> but on a *live* window they diverge without bound: a wallet that opens a
> window on a 4-unit residue holds a cap of zero for the next 24 h, and a
> mid-window credit of any size — the whole supply — would then satisfy
> `cap == 0` and **leave in one movement**. The stack test alone covers the
> stranding case the clause exists for, so the `cap` test is deleted rather than
> conjoined. If a belt is ever wanted it must be `cap == 0 && escrowed <=
> DUST_UNITS`, never an `OR`.

and the window/clock rules are otherwise untouched: the release still
re-anchors the clock, still records, still emits. **`cap == 0` is not a
trigger** — see the box above for why that was a defect rather than a
redundancy.

**Why not Bagwork's floor instead.** Bagwork lifts its wall when the *bag's
value* falls below a native constant, which needs a live price read per
outflow. Here the same relief comes from **arithmetic alone** — no price, no
constant that drifts against the native asset, no failure mode when a venue is
unreadable. **After revision 3 that is decisive rather than merely neater: a
value-based floor would reintroduce the entire price-read surface §6 deletes,
for the sake of an edge case two comparisons already cover.**

**`DUST_UNITS` is a token-decimals question, not a value question**, which is
why it can be a plain constant: 6 decimals on Solana (`TOKEN_DECIMALS`), 18 on
EVM (`SigmaLaunchToken.sol:21-25`). Setting it at one whole token — `1e6` and
`1e18` — makes the escape hatch unmistakably dust-shaped rather than a
loophole: one token out of a stack is never the exit anyone was rate-limited
to prevent. **The number is the founder's (D13); the clause is not optional.**

> **⚠️ AND THE DUST CLAUSE IS NOT A SECOND LIFT.** It releases a stack too small
> to divide; it does not lower the cap, does not apply to any stack above
> `DUST_UNITS` whatever the live window's cap happens to be, and — **narrowed
> 2026-10-09 (D29): with transfers unmetered a wallet CAN top up a stale-based
> window by transfer, so the old claim that it "cannot be manufactured" is
> withdrawn. The clause survives because R14 keys it on the CURRENT balance and
> never on the base** — cannot be
> reached by a wallet that still has a meaningful position. A wallet cannot
> manufacture it either: reaching dust means having released everything else at
> 20% a day first.

**Where the stack ends, in one line:** 20% a day until the remainder is dust,
then the remainder, in one movement — so every escrowed stack has a finite exit
even if the launch never dies.

**R15, stated here because it belongs to the same question:** a release pays
**the caller's own account**. On Solana the destination is the caller's ATA for
the mint, derived, not passed; on EVM it is `msg.sender`, with no `to`
parameter in the signature. A third-party destination would make the limiter a
payment rail, would let a wallet stream its metered allowance straight to a
buyer without ever holding it, and would reintroduce E1's one-hop question
under a new name — not as a bypass (the release is still metered) but as a
surface nobody asked for.

---

### 4.8 How long a permanent wall actually takes to empty a stack

**This section exists because "20% per 24 h, forever" is a geometric rule and
people read it as a linear one.** The base is re-snapshotted at each window open
(R3), so each window releases 20% of what is *left*:

```
after n windows, remaining = 0.8ⁿ × stack
windows to reach the dust floor = ln(stack / DUST_UNITS) / ln(1.25)
```

| Stack | Releases to reach the dust floor | Remainder when it fires | Then |
|---|---|---|---|
| 10,000 tokens | **42** | 0.851 tokens | the dust clause takes it in one movement (§4.7) |
| 100,000 tokens | **52** | 0.913 tokens | ″ |
| 1,000,000 tokens | **62** | 0.981 tokens | ″ |
| 1,000,000,000 tokens (the whole supply) | **93** | 0.971 tokens | ″ |

> **These are simulated with the integer arithmetic the contract will use**
> (`cap = base * 2000 / 10000`, floor; `base -= cap` each window; stop when
> `escrowed <= DUST_UNITS`), not read off the closed form — which matters by one
> window: the closed form gives 41.3 for a 10,000-token stack and the real count
> is **42**. The other three agree with the ceiling. Two facts fall out of the
> same simulation and are worth stating because they close §4.7's two branches:
> **the trigger that actually fires is `escrowed <= DUST_UNITS`**, with between
> 0.85 and 0.98 of a token left — the `cap == 0` branch is the backstop for a
> stack that is already smaller than five base units, never the normal exit —
> and **no stack can stall above the dust floor**, because
> `base − floor(base/5) < base` for every `base >= 5`. Both are N19p.

Each release needs its own window, and a window is 24 h from the **last**
release (R4), so those numbers are also days of once-a-day releasing: a
10,000-token stack is a **six-week exit**, the whole supply a **~3-month** one.
It is logarithmic in the stack: each **tenfold** increase costs about ten more
windows (`ln 10 / ln 1.25` ≈ 10.3), so the 100× step from 10,000 to 1,000,000
tokens is 42 → 62, not 42 → 4,200.

**Two consequences worth stating in the product, not just here:**

1. **⚠️ A partial release is expensive now, and permanently.** Every outflow
   re-anchors the clock (R4, Bagwork A8), so releasing 1% at hour 23 pushes the
   next *fresh* 20% to hour 47. Under a wall that lifted, that cost was
   temporary; under a permanent wall it is a standing rule, and it means the
   only sensible strategy is **one maximal release per window**. The app should
   say so at the point of release — "release your full allowance or wait" —
   because a holder who dribbles is strictly worse off and nothing on chain
   warns them.
2. **The wall binds hardest exactly where it was designed to.** A large stack
   at a high market cap is the case a permanent 20% wall constrains most, and
   that is the anti-dump rule working rather than misfiring. The founder's own
   justification covers the other end — *"nobody needs to sell more than a
   thousand dollars before a hundred-thousand-dollar market cap"* — and the
   arithmetic above is what it costs at the top end, stated so that nobody is
   surprised by it later.

**§4.7's dust clause is now the only thing that terminates an exit.** With the
lift gone it is not a tidy-up for an edge case; it is the sole guarantee that a
stack ever reaches zero. Removing it would make every 404 stack asymptotic —
`0.8ⁿ` never reaches zero, and below a base of 5 base units the cap floors to 0
outright.

---

## 5. ⚠️ WITHDRAWN — the lift

**Revision 2 specified a lift: a one-way latch, set when the token's market cap
read below a native-asset threshold for a dwell period, after which the limiter
stopped enforcing for the life of the launch. Revision 3 deletes it.** The
founder's words are in Appendix A3; the short form is *"the wall is the
product."*

This section is struck rather than deleted, in the house style, because four
things that were argued at length here no longer exist and a later reader needs
to know they were considered:

- **The latch** (`lifted`, `lifted_at`) and its one-way argument — that a live
  condition would let anyone re-wall a holder mid-exit by pushing a dead pool's
  price up with a small buy. True, and moot: there is no condition to re-arm.
- **The dwell** (`sub_threshold_since`, `LIFT_DWELL = 3_600`) and the
  correction revision 2's review forced on it — that it measured **two samples
  a dwell apart**, not continuity, so two flash loans an hour apart satisfied
  it. That attack is now unreachable: **there is nothing to attack.**
- **`pokeLift` / `poke_lift`** — the permissionless reading instruction, whose
  justification was that a holder of a dead token should not have to wait on a
  Sigma keeper. With no lift there is no keeper question, no cron, and no
  `verify:cron-honesty` exposure.
- **"No retroactive enforcement, just a clean stop"** (the original brief's
  third edge case, and withdrawn R10) — there is no transition moment left to
  specify. The brief's phrase is answered by its absence: nothing ever stops,
  so nothing is retroactive.

**What replaces the whole section is one sentence: R8n, the wall never lifts.**

## 6. ⚠️ WITHDRAWN — the market-cap read

**With no threshold to compare against, the limiter reads no price at all.**
Deleted here: the definition (`totalSupply × quoteReserve / tokenReserve`), the
status enum and its five named refusals, the venue-account reads, and the
hardening.

**What that removes from the build, concretely** — and this is the largest
single reduction in the spec's history:

| Removed | Was |
|---|---|
| `Market` / `Pool` / `QuoteConfig` / `PoolQuote` prefix structs and `read_prefix` | copied from `programs/sigma-bagwork/src/state.rs`, with a `require_keys_eq!` self-binding each |
| the graduated-or-curve branch | "the curve before graduation, the AMM after" |
| the quote-decimals cross-check | the guard against valuing a 6- or 8-decimal quote as though it were SOL's 9 |
| `NoVenueReserves`, `QuoteHasNoThreshold`, `QuoteDecimalsMismatch`, `Unconsulted`, and the zero-reading trap | five named refusals and a polarity inversion (`SigmaBigRed.marketCapQuote()` returns `0` for "unreadable", which under a lift meant "lift") |
| `reserveQuotePrevBlock()` hardening and `max(spot, prevBlock)` | §6.4's cross-block term, EVM only |
| the Solana account list for all of the above | four accounts per release, each owner-checked |

**Three problems disappear with it**, two named by the founder and one not:

1. **Mainnet's venue-only read problem (D2) is gone.** The limiter never needed
   Sigma's own pool for anything but a price; with no price, a 404 launch on
   Ethereum mainnet can trade anywhere — a Sigma pool, a third-party AMM, or
   nothing yet — and the wall is identical. `docs/TOKEN_CONTRACTS_SPEC.md` §2's
   limitation note is corrected accordingly.
2. **The two-sample dwell attack is gone** (§5).
3. **⚠️ AND THE CUSTOM-PAIRS REFUSAL IS GONE — the founder did not name this
   one, and it is a product gain rather than a simplification.** Revision 2
   required the limiter to refuse, at its own `initialize`, any launch quoted in
   an asset it had no threshold constant for: a stock token, an equity token, a
   stable. That was every custom pair — *"the custom pairs that are the
   launchpad's flagship mechanic"* (`CLAUDE.md`). **With no threshold there is
   no unfloored quote, so a stock-paired 404 launch is ordinary.** The
   `initialize` refusals that survive are D12's composition question alone
   (Bagwork/Gold), not anything about the quote asset.

**One piece of the deleted machinery is worth keeping as a note for whoever
builds the next price-reading contract**, because it was a near-miss rather than
a style point: `SigmaBigRed.marketCapQuote()`
(`contracts/evm/SigmaBigRed.sol:266-274`) returns **0** when it cannot read, and
"fail closed" for Big Red (don't fire) is "fail open" for anything that treats a
low market cap as permissive. The polarity of a shared sentinel is not shared.

## 7. ⚠️ WITHDRAWN — the threshold, and revision 2's decision 1 with it

**`LIFT_MCAP_LAMPORTS = 10 SOL` and `LIFT_MCAP_WEI = 0.5 ETH` do not exist.**
Revision 2's decision 1 — a native-asset constant per chain, no USD anchor, no
oracle — was correct about the *unit* and is **superseded by the founder's own
later decision** that there is no threshold to denominate. Recorded, not
retracted: it was the right answer to a question that has been withdrawn.

Three things from this section outlive it:

1. **The doctrine still governs the one constant that remains.** `DUST_UNITS`
   (§4.7, D13) is a **decimals** question, not a value question — one whole
   token, `1e6` on Solana and `1e18` on EVM — so it is a compiled constant with
   no drift to argue about, and it is not a dollar figure wearing a native
   disguise. That distinction is exactly what §7.1 was for.
2. **The retraction in old §7.2 stands as written** and is worth keeping in
   view: revision 1 claimed a USD reading was *unavailable* on Solana because a
   transfer hook's account list is frozen; decision 2 removed the hook and
   falsified the premise. The lesson generalises past this contract — an
   argument that stops being true must not keep standing because its conclusion
   survived.
3. **The arithmetic that killed the lift before the founder did.** Revision 2's
   review established that the threshold was **unreachable before graduation on
   every chain**: the curve's FDV floor is `1e9 × 30 / 1.073e9` = **27.96 SOL**
   and `1e9 × 1.48235 / 1.073e9` = **1.3815 ETH**, against thresholds of 10 SOL
   and 0.5 ETH (`programs/sigma-launchpad/src/constants.rs:12-18`,
   `contracts/evm/SigmaBondingCurve.sol:288-297`). So the lift could only ever
   have fired post-graduation, after a ~41× decline. **A mechanism that could
   not fire for most of a launch's life is a mechanism whose removal costs
   less than it looked** — which is worth recording beside the decision, not as
   a claim that the decision was forced.

## 8. Worked examples

All rows: one wallet, in scope (a row exists), base 1,000 tokens. There is no
latch, no threshold and no price in any row — revision 3 removed the four rows
that had one.

| Outflows in the window (sale or transfer out) | Result |
|---|---|
| 200 | allowed — exactly 20% |
| 200 + 1 | **reverts**, state unchanged |
| 100, then 100 | both allowed (cumulative 200) |
| 100, 100, then 1 | third **reverts** |
| **E1** 100 by sale, 1 h later 100 by transfer | both allowed — one window, both routes (R5) |
| **E1** 100 by sale, 1 h later 101 by transfer | second **reverts** |
| 100, 12 h later 100, 12 h later 1 | third **reverts**: the window runs 24 h from the *last* outflow, so hour 24 is inside it (R4) |
| **E1** 100, 12 h later 100 by transfer, 24 h after that 200 | the first two allowed; the third **reverts**. The transfer re-anchored the clock exactly as a sale would, so hour 36 opens a fresh window — on a base of 800, where the cap is 160, not 200 (see note) |
| 1, 23 h later 199 | both allowed (cumulative 200) |
| 1, 23 h later 200 | second **reverts** (cumulative 201) |
| 500 from a wallet with **no row** | **E2:** the limiter is never called — there is no decision to make. **E1:** allowed, not in scope (R1) |
| 1,000 (whole bag) from a wallet with no row | same — and this is the row that is a *bypass* under E1 if those tokens were ever credited (§9.0, §12) |
| 1,000 from the **AMM pool's** own account | **E2:** no row exists for it, so no path reaches the limiter. **E1:** allowed, counterparty (R7) |
| 1,000 from the **Big Red vault** | same — a buyback is never metered either way (§10.2) |
| 201 on a **stock-paired** 404 launch | **reverts** — and nothing else: there is no quote-asset question any more, so a custom-pair launch is metered exactly like a SOL- or ETH-quoted one (§6) |
| 201 while the venue has no reserves, or has no pool, or has no venue at all | **reverts** — the limiter never looks (§6). A 404 launch with no market whatsoever is metered identically |
| 1,000 at a $5 market cap, five years from launch | **reverts.** The wall is permanent (R8n); 200 is still the cap |
| the stack is down to 4 base units (20% of it floors to 0) | **the remainder leaves in one movement** — the dust clause, and the only escape in the design (R14, §4.7) |
| the stack is down to 1 token | same — `escrowed <= DUST_UNITS` (§4.7, D13) |
| 200 on day 1, 160 on day 2, 128 on day 3, … | all allowed: each window re-snapshots the base, so the exit is geometric — 42 releases to dust from 10,000 tokens (§4.8) |

> ### ☑️ The Bagwork §4.4 row, clarified (decision 6)
>
> Revision 1 of this document called one row of `BAGWORK_CONTRACT_SPEC.md`
> §4.4's table an arithmetic slip. **That was wrong, and the founder's reading
> is the correct one: the 200 is a cumulative figure, not a third sale.** The
> row (`BAGWORK_CONTRACT_SPEC.md:651`) reads:
>
> > `| 100, 12 h later 100 by transfer, 24 h after that 200 | all allowed: the transfer reset the clock exactly as a sale would; hour 36 is a fresh window |`
>
> **The arithmetic, spelled out so neither reading can be guessed at again**
> (base 1,000; `HARD_WALL_BPS = 2_000`, `WINDOW_SECONDS = 86_400`,
> `programs/sigma-bagwork/src/constants.rs:128-130`):
>
> | | event | amount | running total | vs the window's cap |
> |---|---|---|---|---|
> | **Window 1** opens hour 0, base **1,000**, cap **200** | hour 0, sale | 100 | 100 | 100 ≤ 200 → allowed |
> | …clock re-anchors to hour 12, so window 1 lives to hour 36 | hour 12, transfer out | 100 | **200** | 200 ≤ 200 → allowed, **exactly** the cap |
> | **Window 2** opens hour 36 (`now >= 12 h + 24 h`), base **800**, cap **160** | hour 36 | — | fresh counter | a fresh **20% of 800**, i.e. 160 |
>
> So: **the 200 is the cumulative total of the two 100s, both of which land in
> window 1** — they are 12 h apart, and A8 puts any two outflows less than 24 h
> apart in the same window by construction. The row's "all allowed" is true of
> those two movements. The "24 h after that" clause is about the *clock*: hour
> 36 opens window 2, whose own allowance is 20% of the **reduced** bag — 160,
> not 200. Read as a third movement of 200 it would revert, and that is the
> misreading the wording invites.
>
> **Two facts that settle it beyond the prose.** (1) The sibling row at `:652`
> states its fresh allowance as a *percentage* — "a fresh 20% comes 24 h after
> the last outflow" — which stays true on any base; `:651` states an absolute
> number, which is true only of the first window's 1,000. (2) The caveat is
> **already written, in the test rather than the spec**:
> `programs/sigma-bagwork/src/lib.rs:1621-1622` — *"The row keeps 'base = 1,000'
> for illustration; the fresh window's 20% is of the bag as it stands (A1),
> which two sales have reduced"* — and `:1623-1624` take the fresh allowance as
> `pct(h.tracked_balance, 2_000)`, never the literal 200. Every other
> multi-window test on both chains does the same: `pct(new_base, 2_000)` at
> `lib.rs:1591`, `new_base = h.tracked_balance` at `:1512`,
> `_pct(_balance(ALICE), HARD_WALL_BPS)` at `test/evm/BagworkSpec.t.sol:495`,
> `newBase = _balance(ALICE)` at `:454`. **Not one of them hardcodes 200 for a
> second window.**
>
> **One divergence from the decision's own wording, named rather than
> smoothed.** The decision says the 200 is "cumulative across two separate
> 24-hour windows". By A8 the two 100s are 12 h apart and therefore share
> **one** window — so the *cumulative* reading is confirmed and the *two-window*
> framing is the one adjustment: the sequence spans two windows (window 1 from
> hour 0, window 2 from hour 36), and the 200 is window 1's total, not a sum
> across both. Both halves are now written into
> `BAGWORK_CONTRACT_SPEC.md:651` itself, so the row no longer depends on this
> document to be read correctly.
>
> **This document's own rows above are written in the percentage style for that
> reason**, and the one row that gives a second window's figure gives it as 160.
> **☑️ `BAGWORK_CONTRACT_SPEC.md:651` is edited** (2026-10-09, decision 6): the
> row now says the 200 is cumulative, that A8 puts both outflows in one window,
> and that the fresh window's allowance is 160 rather than 200 — so the
> misreading is closed at the source and not only here.

---

## 9. The three bindings

### 9.0 ⚠️ What a standalone limiter can and cannot gate — the one open question (D9)

A transfer hook is invoked by the token program on **every** movement of the
mint. A standalone program is invoked **only by transactions that call it**. So
with the hook gone, "the limiter blocks any transfer that would exceed the cap"
needs a mechanism, and there are exactly three candidates in this repo. One is
unavailable, one leaks, one holds.

#### E1 — the venue calls the limiter (tokens sit in the wallet)

Sigma's own outbound paths CPI `check_and_record(amount)` before they move a
holder's tokens. There are four such paths and **all four already name both the
mint and the seller's token account**, so the limiter needs no new fact:

| Path | Where | The move |
|---|---|---|
| `sigma-dex::swap` (sell leg) | `programs/sigma-dex/src/lib.rs:972`, struct `:2040` | `user_token → pool_token`, `:1230-1241` |
| `sigma-dex::add_liquidity` | `:687`, struct `:1988` | `user_token → pool_token`, `:765-775` — **easy to miss, and it is an outflow** |
| `sigma-launchpad::sell` | `programs/sigma-launchpad/src/lib.rs:1990`, struct `:4821` | `user_token → vault_token`, `:2075-2085` |
| `sigma-launchpad::sell_v2` | `:3665`, struct `:5067` | `user_token → vault_token`, `:3714-3725` |

**And it can be wired without a wire break**, because the repo already solved
exactly this problem once. Appending a *named* account slot to any of those
instructions fails `verify-deployed-idl-parity` §B — the comparison is
whole-entry canonical JSON (`scripts/verify-deployed-idl-parity.ts:262-267`),
the baseline is `DEPLOYED_COMMIT = 8d86e23b…` (`:64`), and that baseline already
contains every current append, so there is no slack left. A trailing `Option<>`
is not an escape either: both crates deliberately dropped
`allow-missing-optionals`, so an optional account is still required on the wire
(`programs/sigma-launchpad/Cargo.toml:20-26`). The route that works is
`ctx.remaining_accounts`, which is invisible to the IDL and therefore to §B —
and it is **already used for a real CPI on a baseline instruction**: `migrate`
resolves the Bagwork program and config out of remaining accounts via
`find_bagwork_route` (`programs/sigma-launchpad/src/lib.rs:2419-2425`, route fn
`:497-540`, which re-derives the PDA, `require_keys_eq!`s it and asserts
`is_writable` + `executable`) and calls
`sigma_bagwork::cpi::restore_venue_transfer`. The read-only twin `find_gold_route`
does the same on `buy`/`sell` (`:241-245`, dex `:309-312`), with the
"why not a new `Option<>` slot" argument written out at `:221-232`.

**What E1 leaks, stated without softening: one hop defeats it entirely.** A
plain `spl_token_2022::transfer_checked` from an in-scope wallet to a fresh
wallet calls nothing, is seen by nobody, and the receiving wallet **has no row**
— so it may sell 100% immediately. This is not a rate reduction, it is a
bypass: the cap binds only the credited wallet's own sales *through Sigma*. On
EVM the same hole exists for the plain token (`SigmaLaunchToken` has no
`_update` override at all) and is **closable** there (E1′ below); on Solana,
without a hook, nothing can close it.

> **One implementation trap if E1 is chosen.** None of those four instructions
> constrains `user_token`'s owner — no `token::authority = user`, no
> `token::mint` — on any of the four (bare `#[account(mut)]` at dex `:2011-2012`,
> `:2074-2075` and launchpad `:4830-4831`, `:5087-5088`); correctness today comes
> from `transfer_checked` and the token program's own authority check. An SPL
> **delegate** can therefore sign a sale out of an account it does not own, so a
> limiter keyed on *wallets* must read the owner off the token-account bytes and
> must not trust the `user` slot.

#### E2 — the limiter holds the stack and releases it (custody)

The swap credits into a limiter-owned vault instead of the wallet. The wallet
calls `release(amount)`; the limiter enforces the window and transfers out.
Released tokens are ordinary tokens, free for ever.

**Nothing can bypass it, because the wallet never holds what it has not been
released.** No hook, no mint extension, no freeze authority, no DEX change, no
IDL parity exposure, no new launch path — and on EVM, **no token variant at
all**: a 404 launch can use the plain `SigmaLaunchToken`, so not one of §9.2's
fourteen registration points is touched.

The custody half is proven here. `sigma-marketing`'s allocation vault is
`["marketing_vault", mint]`, a **seeded** token account with
`token::authority = allocation` — the PDA — so "only `claim` and `sweep` can
ever sign tokens out of it" (`programs/sigma-marketing/src/lib.rs:608-619`);
releases rebuild the PDA seeds by hand and go through
`spl_token_2022::onchain::invoke_transfer_checked` (`:325`, `:486-509`); rows
are `["claim", allocation, claimant]`, `init_if_needed`, **paid by the
claimant** (`:651-658`), and their mere existence is load-bearing
(`state.rs:64-68`). `bounty-escrow` supplies the inverse row shape this design
needs — an entitlement row created with `init` **by the program that holds the
money, not by the subject** (`programs/bounty-escrow/src/lib.rs:657-664`,
`state.rs:67-70`).

**Four things to copy, and three NOT to.** Copy: the seeded-vault + PDA-authority
shape; `invoke_transfer_checked` with decimals; per-actor rent (the swapper pays
its own row and its own destination ATA); and `payout <= vault.amount` as a belt
(`sigma-marketing/src/lib.rs:294`). Do **not** copy:

1. **`sweep`.** Marketing's is permissionless and pays *the whole vault balance*
   to a pinned founder ATA (`:381`, `:699-703`) — correct there, catastrophic
   here: this vault holds **holders'** tokens. There is no sweep in this design,
   at any authority, ever.
2. **The missing close path.** Marketing never closes the Allocation or the
   vault, so the creator's rent is locked for good (no `close =` anywhere in
   that crate); bounty-escrow closes both to the poster. A fully-released 404
   row **closes to the wallet that paid its rent**.
3. **A fee-bearing mint without "credit what arrived".** Marketing designs
   desync out *at the mint* — `require_hooked_mint` demands **exactly one**
   extension because "a transfer fee would make the vault disagree with
   `reserved` on every claim" (`:511-535`). A 404 launch that is *also* a
   Bagwork launch carries `TransferFeeConfig`, so either the vault credits what
   actually arrived (`docs/TOKEN_CONTRACTS_SPEC.md` §10c.3, "Credit what
   arrived — required, not optional") or the limiter refuses fee-bearing mints
   at creation. Both are defensible; silence is not.

> **⚠️ E2 WOULD BE THIS REPO'S FIRST SCHEDULE-SHAPED RELEASE, AND THE REPO HAS
> AN OPINION ABOUT THAT.** Every vault here releases an entitlement behind a
> predicate, all at once per wallet; there is no vesting or drip anywhere in
> `programs/`. `sigma-marketing/src/lib.rs:13` says it outright — *"There is no
> vesting"* — and `:16`: *"What replaces vesting is the paper-hands tax."*
> A 20%-per-24h release is not vesting (no cliff, no schedule, no end date — it
> is a rate cap on the holder's own property), but it is schedule-*shaped*, and
> the founder has already once chosen a tax over a drip for a neighbouring
> problem. If that choice generalises, the answer to D9 is E1 plus a tax, not
> E2 — and that would be a different spec, not a different section.

#### E3 — freeze authority: ⚠️ UNAVAILABLE, not declined

Freezing the credited ATA and thawing it per release would gate every movement
with the tokens still in the wallet. **It cannot be built on this launchpad.**
Four independent facts, none of them a preference:

- `CreateLaunch` inits the mint with `mint::decimals` and `mint::authority`
  only — **no `mint::freeze_authority` clause anywhere in `programs/`** — so
  Anchor sets it to `None` (`programs/sigma-launchpad/src/lib.rs:4322-4328`).
- The three extension-bearing paths **assert** it:
  `require!(… mint.freeze_authority.is_none())` at `:948-955` (marketing),
  `:1118-1126` (gold), `:1324-1332` (bagwork).
- **The DEX re-asserts it at graduation**:
  `require!(token_mint.freeze_authority.is_none(), DexError::FreezeAuthoritySet)`
  in `seed_pool` (`programs/sigma-dex/src/lib.rs:1402-1405`). A freeze-bearing
  launch is **structurally ungraduatable**.
- `freeze_account` / `thaw_account` / `freezeAccount` / `thawAccount` appear
  **nowhere in the repo** (`.rs`, `.ts`, `.sol`); `DefaultAccountState` appears
  nowhere; `PermanentDelegate` is never on a launch mint (only as a disclosed
  *quote-asset* trait at `programs/sigma-dex/src/lib.rs:3233` and
  `src/lib/launchpad/quoteAssets.ts:400`). On EVM there is no counterpart at
  all: `SigmaLaunchToken.sol:30-33` — the creator "cannot mint, pause,
  blacklist or move anyone's balance".

#### The decision this leaves to the founder — D9

**⚠️ "E1" is two mechanisms, not one, and that is most of the argument.** On
Solana E1 is the **venue CPI** (bypassable by a raw transfer). On EVM the only
shape that closes the raw-transfer hole is **E1′ — an interceptor token whose
`_update` calls the limiter**, which is unavailable on Solana (no hook). So E1
is not one model available on three chains; it is two models with different
guarantees, which is exactly what the brief's "identical across all three"
forbids.

| | E1 (venue CPI, both chains) / E1′ (interceptor token, EVM only) | E2 (custody, all three) |
|---|---|---|
| Tokens are in the wallet at swap time | **yes** | no — in the vault until released |
| A raw transfer bypasses the cap | **E1: yes, completely. E1′: no — but EVM only** | impossible |
| Solana work | CPI from 4 instructions via `remaining_accounts`; no mint change | new program + vault; no mint, DEX or IDL exposure |
| EVM work | **E1′:** new token variant + factory + 14 registration points (§9.2), and the first state-changing external call from a transfer path in `contracts/evm` | escrow contract only; plain `SigmaLaunchToken` works |
| Identical on all three chains | **no** — E1′ on EVM, E1 on Solana, different guarantees | **yes** |
| Base of the 20% (R2a) | token balance at window open | escrowed balance at window open |
| Composes with Bagwork / Gold | **yes** | **not yet** — the vault is a holder to those contracts (D12) |
| The brief's words it satisfies | "gates token transfers from any wallet that received tokens via the swap" | "a wallet can sell at most 20% … per 24 h", "applies only to wallets that acquired tokens through the swap path" |
| The third option, named rather than buried | **E1 + a paper-hands-style tax** — tokens in the wallet, excess movement taxed rather than refused, which is what this repo chose for the neighbouring problem (`sigma-marketing/src/lib.rs:13-16`). It needs a tax-moving program beside the limiter, so it is a different spec, not a different section | |

**Recommendation: E2.** It is the only model under which the cap actually
binds on Solana, and therefore the only one that keeps the brief's own
requirement that *"the logic is identical across all three — only the
network-specific implementation differs."* E1's bypass is not a rate leak to be
priced; it is the rule not existing for anyone willing to make one extra
transfer, and the wallets this rule exists to bind are precisely the ones who
will. E2 also costs less on both chains, and it is the only one that touches no
deployed program.

> **☑️ D12's SUBJECT MIGRATED when D9 closed as E1 (2026-10-09).** The defect
> below is about *the limiter's escrow vault* landing inside another contract's
> holder set — and under E1 there is no escrow vault, which is why §9.0's own
> table already answers *"Coexists with Bagwork / Gold on one launch — **E1:
> yes**, no hook slot used"*. So this framing is **dead as stated**. What
> survives under E1 is the same question asked of a different vault: the
> **inventory** vault (§17, §21) holds tokens and NFTs, so on a 404+Bagwork or
> 404+Gold launch it is a holder to those contracts and would be metered at 20%
> per 24 h and disqualified past 5% (§17.5). **That** is the live D12, and the
> counterparty-set analysis below transfers to it unchanged — only the account
> being argued about is different.

**The honest cost of E2, in one line:** the swap-credited tokens are not in the
holder's wallet, so they do not show in a balance and cannot be transferred
until released. That is a product statement the swap UI must make at swap time,
not a footnote.

> **⚠️ AND A COMPOSITION DEFECT THIS REVISION FOUND AND DOES NOT PATCH OVER —
> E2 ON A BAGWORK OR GOLD LAUNCH (D12, reopened — and then RE-BASED: see the note at the end of this block).** Revision 2 said the escrowed
> stack "does not earn that launch's reflections while escrowed". **That is
> backwards, and the truth is worse.** Bagwork's counterparty set is a closed
> list — `curve_vault_authority`, `pool`, `big_red`, `accumulator_authority`
> (`programs/sigma-bagwork/src/lib.rs` `is_counterparty`) and, on EVM,
> `address(0)`, `launchpad`, `address(this)`, `pool`, `bigRed`
> (`contracts/evm/SigmaBagworkToken.sol:466-471`). **A 404 limiter vault is in
> neither list, so Bagwork classifies it as an ordinary holder**, with three
> consequences:
>
> 1. **Bagwork's own 20% wall would meter the vault.** The vault is the source
>    of every release, so releases are outflows of one "wallet" holding every
>    holder's stack — and Bagwork would cap the **whole vault** at 20% of its
>    own balance per 24 h, and permanently disqualify it past 5%. One holder's
>    release would consume every other holder's allowance.
> 2. **It would accrue reflections nobody can claim** (Solana) or that any
>    caller can move for it (EVM: `claim()` is callable for the vault's
>    account, which desyncs `Σ Row.escrowed == vault.amount`).
> 3. **Releases would be taxed** on a Bagwork mint (`TransferFeeConfig`), which
>    is D11's "credit what arrived" question on the way **out** as well as in.
>
> **So §10.1's "a 404 launch may also be a Bagwork, Gold or Marketing launch"
> is true of E1 and NOT true of E2 as specified.** The two real options, and the
> founder picks: **(a)** refuse the 404+Bagwork / 404+Gold composition at
> creation by name (cheap, immediate, and it shrinks the product); or **(b)**
> teach Bagwork and Gold a one-shot counterparty introduction for the limiter
> vault — the `setBigRed` shape they already have — which is a change to two
> programs, one of them deployed on devnet, and therefore its own round.
> **Until one is chosen, E2 is specified for a plain 404 launch only.**

**Everything from §9.1 down is written for E2, with E1's deltas named in
place.** If D9 lands on E1, the rule sections (§2–§8) stand unchanged, §9.1's
vault becomes the four CPIs above, and §12 gains one row that says the cap is
bypassable by transfer.

### 9.1 Solana — `programs/sigma-404-limiter`, a plain Anchor program

**Shape:** a new Anchor crate, sibling of `sigma-marketing` (which is the
template now, not `sigma-paperhands` — there is no hook here). No
`spl-transfer-hook-interface`, no `spl-tlv-account-resolution`, no
`ExtraAccountMetaList`, no `#[interface(...)]` entry point, and **no fifth
`create_launch_*` instruction** — the mint is ordinary, so the existing
`create_launch` path carries a 404 launch unchanged.

**9.1.1 Accounts — what is left of them after revision 3.**

```
Config   PDA ["s404", mint]
  mint,
  swap_program_authority,                // the only CPI signer that may credit
  vault,                                 // the Config PDA's ATA for the mint (§9.1.2)
  bump

Row      PDA ["s404row", mint, wallet]   // created ONLY by the credit CPI
  mint, wallet,
  escrowed: u64,                         // what the vault holds for this wallet
  swapped_total: u64,                    // provenance, monotone
  window_base: u64, window_outflow: u64,
  last_outflow_at: i64,
  bump
```

`Row` = 8 + 32 + 32 + 8 + 8 + 8 + 8 + 8 + 1 = **113 bytes**, constant.
`Σ Row.escrowed == vault.amount` is the invariant to assert (N33), and
`release <= vault.amount` is the belt, copied from
`sigma-marketing/src/lib.rs:294`.

> **⚠️ WHAT REVISION 3 DELETED FROM `Config`, AND WHY THE SHRINKAGE IS THE
> POINT.** Gone: `lifted`, `lifted_at`, `sub_threshold_since`, `last_mcap`,
> `mcap_status` (the lift's recorded state) **and** `curve_vault_authority`,
> `pool`, `big_red` (the counterparty set). The counterparties were only ever
> there so a price read and a metered movement could tell the venue's accounts
> from a wallet's. With no price read, and with scope created solely by the
> swap's credit, **a counterparty cannot have a row and therefore cannot be
> metered** — R7 is satisfied by construction rather than by a stored list
> (§10.3). **⚠️ One clause of honesty about that "by construction": the
> guarantee is the SWAP's, not the limiter's.** It holds because the swap credits
> only the wallet that handed over an NFT, and a curve reserve, an AMM pool and
> a Big Red vault cannot hand over an NFT. If the swap ever gains a path that
> credits an address it did not take an NFT from, R7 needs its stored list back
> and this paragraph is wrong — so that path is a thing the swap's own spec must
> refuse, and N23 is written to fail if it exists. That also removes the defect revision 2's review found here: a
> *supplied* `big_red` would have been a wallet nobody meters — the
> creator-supplied-input defect class Bagwork's revision-1 history records
> (`stable_decimals`, `quote_usd_pool`). There is nothing left to supply.
>
> `Config` is now four fields, three of which are addresses fixed at creation.
> **The limiter's entire input on every release is one `Row` and the clock.**

**9.1.2 The vault: an ATA, always.** A seeded token account (marketing's shape,
`programs/sigma-marketing/src/lib.rs:608-619`) would work for a plain mint. An
**ATA** is specified instead, for Bagwork's own stated reason — *"because the
ATA program sizes it for the mint's extensions without this program restating
them"* (`programs/sigma-launchpad/src/lib.rs:4608-4611`). One shape, whatever
extensions the launch mint turns out to carry.

**9.1.3 Instructions — four, down from six.**

| Instruction | Caller | Effect |
|---|---|---|
| `initialize` | **CPI only, the swap's PDA signing** — one shot per mint | writes `Config` and creates the vault ATA. **Its only refusal is D12's**: a Bagwork or Gold mint, while that composition is unresolved (§9.0). Revision 2's quote-asset and venue refusals are gone with the price read (§6) |
| `note_swap_credit(amount)` | **CPI only**, the 404 swap's PDA signing | creates or raises a `Row`; credits **what arrived** (§3.1's bracket); touches no window field (§4.4) |
| `release(amount)` | **the wallet itself**, signing | the rule (§2): window, cap, dust clause; then `invoke_transfer_checked` from the vault to the caller's own ATA (R15) |
| `close_row` | the wallet, when `escrowed == 0` | returns the row's rent — the close path `sigma-marketing` lacks |

**Deleted:** `poke_lift` (there is no latch to advance) and `quote_market_cap`
(there is no reading to expose). Nothing in the program is permissionless any
more — every instruction is either CPI-only from the swap or signed by the
wallet whose own stack it moves. That is a smaller authority surface than
revision 2 had, and it is worth stating plainly: **the three writers §0
enumerates are now two.**

**9.1.4 There is no price read — and the assertable property is narrower than
"opens no foreign account".** The narrow one is true: **the release path reads
no price, no supply, no reserve and no quote descriptor.** The accounts a
`release` does open are **`Config`, the caller's `Row`, the vault ATA, the
caller's own destination ATA, the mint, and the token program** — the mint
because `transfer_checked` requires it and because
`spl_token_2022::onchain::invoke_transfer_checked` borrows its data to resolve a
hook (`programs/sigma-marketing/src/lib.rs:478-509`, mirrored at
`programs/sigma-launchpad/src/lib.rs:156-188`). `initialize` adds the ATA and
system programs once, to create the vault ATA. **Nothing of the mint is read
but that**, and `decimals` needs no `Config` field: a launch mint is pinned to
`TOKEN_DECIMALS = 6` (`programs/sigma-launchpad/src/constants.rs:12`, set at
`lib.rs:4325`, asserted at `:951`, `:1122`, `:1328`) — the same constant
`DUST_UNITS` uses. Because §9.1.3 refuses a hooked mint (D12), that list is
complete and no `remaining_accounts` slot exists; if D12 ever admits a hooked
404 launch, the release gains the hook program and its resolved extras and the
list grows by exactly that. **Any account beyond it — a venue, an oracle, a
creator-supplied address — is the defect N18p exists to catch.**
Deleted from this binding: `read_prefix`, the four prefix structs copied from
`programs/sigma-bagwork/src/state.rs`, the `require_keys_eq!` self-binding on
each, the graduated-or-curve branch, the decimals cross-check, and
`WrongVenueAccount`. The gate work that went with them goes too — see §14 item
3, where `verify-quote-registry` §§11/12 is no longer this program's problem,
because this program never reads a quote descriptor.

**9.1.5 Clock.** `Clock::get()?.unix_timestamp`. The local validator cannot move
its clock, so — as in `sigma-marketing`
(`tests/marketing-allocation.test.ts:33-47`) and Bagwork — every clock rule is
pinned in **in-crate Rust unit tests** against a `now` argument, and the
on-chain suite marks those rows PENDING with a pointer. A stated venue
limitation, not a coverage gap. **Revision 3 makes this the only
environment-dependent part of the suite**, since nothing else in the program
depends on anything outside it.

**9.1.6 ⚠️ The three bytecodes this rule depends on, and the keys over them.**
*(Rewritten 2026-10-10 by D16's close. The previous version was written in E2
custody vocabulary — "the code behind the vault PDA", "can … move the whole
vault — the vault's only signer is the program", and an "under E2 that key also
controls every holder's escrowed stack" premise. D9 closed as **E1**: there is no
escrow vault on this path, so none of that describes the exposure.)*

Every claim in §2, §11 and §12 is a claim about **deployed bytecode**, and under
E1 it is about **three programs rather than one**, because the venue meters the
sale: `sigma-404-limiter`, which holds the rule, plus `sigma_launchpad` and
`sigma_dex`, whose sell paths call it. A wall nobody calls is not a wall.

**What each key can actually do, and the distinction is the whole point.**

| | what replacing its bytecode can do |
|---|---|
| **the limiter's key** | **the gate, never the property.** End the wall, invert it into a refusal — of one wallet or of every caller — or move a `Row`'s window state. It cannot move a token: under E1 it holds no vault, has authority over no token account, and signs no transfer |
| **the launchpad's and the DEX's keys** | **everything, including the money.** These hold curve and pool funds, and `docs/custom-pairs.md` says the consequence without hedging — the keyholder *"can deploy an instruction that moves anything"* |

So the honest form is narrower than the old text in one way and **wider in
another**: the limiter's own key cannot take a holder's tokens, and the two
money-path keys can take them whether or not the wall exists.

**This is not hypothetical in this repo.** `docs/ops-secrets.md` records a live
upgrade authority on **all six** deployed Sigma programs — `sigma_launchpad`,
`sigma_dex`, `sigma_marketing`, `sigma_bagwork`, `sigma_gold`, `sigma_paperhands`
— with two rotated to keeper keys and **none burned**; it calls bytecode
replacement *"the more dangerous power"* and notes it *"now sits on keys that can
be kept offline"*. Of those six, three carry this wall.

So **R8n, R12, N17p and N28** are assertions about deployed bytecode rather than
about the deployment. **N35 is not** — it is an E2-only row (*"there is no sweep
… no path moves another wallet's escrow anywhere"*) and has no referent under E1,
on the same footing as R15, R16's bracket, N33 and N42 (§20.5).

**☑️ D16 closed 2026-10-10: option 2, and the authority is SEPARATED rather than
burned.** The wall is permanent *subject to the upgrade authority on three
programs*, and the document says so wherever it claims permanence. Burning was
withdrawn because a burned key cannot **fix** a wall that is refusing honest
sellers, and `docs/KEY-MIGRATION.md` prices that outcome already: the six
original devnet programs *"can never be upgraded"*, with 207.53 devnet SOL
permanently inaccessible. What replaces it is separation — config authority apart
from upgrade authority on all three, following the precedent `ops-secrets` records
for `sigma_marketing` against `sigma_launchpad` and `sigma_dex`, with the upgrade
key on a keeper rather than the deploy wallet.

**On EVM the equivalent is one sentence and it is not optional: the limiter
contract must be non-proxied and ownerless** — no `Ownable`, no upgrade beacon,
no `delegatecall`. *(This read "the escrow must be non-proxied and ownerless";
under E1 there is no EVM escrow, so the requirement attaches to the limiter
itself.)* `contracts/evm/SigmaBagworkToken.sol`'s *"IMMUTABLE. NO ADMIN. NO
UPGRADE."* is the shape to copy — and note it forecloses the same fix on that
chain, which is the price of saying it.

### 9.2 Robinhood Chain (eip155:4663)

**Under E2 (recommended): one contract, and nothing else moves.**
`contracts/evm/Sigma404Limiter.sol` — an escrow holding the launch ERC-20 with
a per-wallet row, `noteSwapCredit` callable only by an immutable `swap`, and
`release(amount)`. The 404 launch token is the **plain `SigmaLaunchToken`**. No
new token, no factory, no curve field, no mapping, no interface, no create
entrypoint, no `_migrateInto` introduction, no client ABI change, no coverage
guard. `SigmaPool` and `SigmaBondingCurve` carry no 404 code.

**Storage — three slots per in-scope wallet** (one packed `Row`, plus the two cold-path mappings beneath it; the packed row is what the hot path touches):

```solidity
struct Row {                 //  one 256-bit slot
    uint96  escrowed;
    uint96  outflow;         //  cumulative in the window
    uint40  lastOutflowAt;   //  ~35,000 years of seconds
    bool    inScope;
}
mapping(address => Row)   private _rows;
mapping(address => uint96) private _swappedTotal;   // provenance; cold path only
mapping(address => uint96) private _windowBase;     // read on EVERY release
```

**Revision 3 deletes the `Lift` slot** (`subThresholdSince`, `liftedAt`,
`lifted`) and with it the only storage in the contract that was not per-wallet.
**Precisely: the limiter has no mutable storage that is not keyed by a wallet** —
three mappings, three immutables, and nothing else. (The escrow's balance is the
ERC-20's own state, not the limiter's; `Σ Row.escrowed == vault.amount`, N33, is
what ties the two together.)

`uint96` holds 7.9e28 base units — 79 billion tokens at 18 decimals. A supply
above that breaks the packing, so the constructor must refuse it
(`SupplyTooLargeForPacking`, N32).

**Under E1′ (and D9 closed there): fourteen registration points, not one
contract.** The 404 token would be a new variant whose `_update` calls the
limiter — and that is the only EVM shape that closes the raw-transfer hole,
because `SigmaLaunchToken` has no override to hang a check on
(`SigmaLaunchToken.sol:26-47`). The full list, from the Gold and Bagwork
precedents:

> (a) new token + **new factory** (the curve cannot inline it: a second token's
> creation bytecode "would push it toward the 24 KB limit",
> `SigmaGoldFactory.sol:9-16`; Big Red's vault took the curve 10.86 KB → 16.38 KB,
> `SigmaBigRedFactory.sol:16-19`) · (b) a curve factory field + **one-shot
> setter**, never a 9th constructor arg — the curve's 8 args are spelled
> positionally at 13 Foundry sites and 2 JS harnesses, and `SigmaBondingCurve.sol:369-377`
> records why a ninth is refused · (c) a **kind mapping**, never a `Market`
> struct field: `markets(address)` is destructured at exact arity by
> `test/evm/FeeSplit.t.sol` and read positionally by both harnesses
> (`:385-391`, `:423-426`) · (d) an interface declaration · (e) a create
> entrypoint + its `launchAndBuy` twin, each re-doing `_openMarket`,
> `allMarkets.push`, `launchCount`, `emit MarketCreated` and the supply check ·
> (f) the `_migrateInto` introduction, **before the seed moves**
> (`:1420` for Bagwork, `:1404-1407` for Gold) · (g) a pool-side field only if
> the pool must behave differently (Bagwork needed none: both venues measure
> what arrived, `SigmaPool.sol:551-567`) · (h) `scripts/evm/deploy-launchpad.ts`
> wiring · (i) the hand-written `LAUNCHPAD_ABI` in `src/lib/evm/useEvmLaunch.ts` ·
> (j) `scripts/evm/verify-curve-parity.mjs` §7 · (k) a `forge-test.mjs` coverage
> guard (today's two are name-specific: `/SigmaGold\w*/` at `:78-87`,
> `/SigmaBagwork\w*/` at `:104-114` — a `Sigma404*` contract gets **no guard**
> unless one is added) · (l) 13 Foundry constructor call sites · (m) nothing in
> `compile.mjs` (it globs `contracts/evm` recursively) **except** that two
> contracts may not share a name anywhere under that tree (`:161-170`) ·
> (n) `foundry.toml`'s `via_ir = true` must match the deploy compile, "or we
> test one bytecode and ship another" (`:12-16`).

> **⚠️ AND IT WOULD BE THE FIRST STATE-CHANGING EXTERNAL CALL FROM A TRANSFER
> PATH IN `contracts/evm`.** Today the only external calls from any ERC-20
> transfer path are `SigmaBagworkToken`'s three `view` staticcalls — conditional
> on the wall binding, and fail-closed (`SigmaBagworkToken.sol:330 → :386 →
> :484 → :497-504`, interfaces `external view` at `:10-19`). A limiter that
> *records* cannot be a staticcall. Measured costs already in the tree, for
> scale: one live external read costs **+5,693 / +5,669 gas per swap** —
> "about 2% of a 180k swap" — and "a cache costs a 20k SSTORE on first read"
> (`SigmaPool.sol:962-971`); dropping three external calls per walled outflow
> moved it from **229,385 to 211,840 gas** (`test/evm/SigmaBagworkGas.t.sol:17-25`).
> E2 pays none of this: the release is its own transaction, not a tax on every
> transfer.

**The venue already brackets what it moves**, which is why an E1 check at the
venue needs no token change: `SigmaBondingCurve.sol:1237-1239` and
`SigmaPool.sol:564-566` both do `balanceOf → transferFrom → balanceOf` and
price `received`, and `SigmaBondingCurve.sol:1230-1231` names that `transferFrom`
as "where a Bagwork token's 20% wall reverts a sale". The cost is that the
*venue* contracts change instead of the token.

**Clock:** `block.timestamp`. Robinhood's measured block time is ~0.1009 s
(`SigmaPool.sol:293`), so the 24 h window is ~856,000 blocks — it is a **time**
condition and a binding must not "optimise" it into a block count. (Revision 2
had a second such condition, the 1 h dwell at ~35,700 blocks; it is gone.)

### 9.3 Ethereum mainnet (eip155:1)

**The contracts are already chain-agnostic.** No Solidity file in
`contracts/evm` reads `block.chainid` or hardcodes a chain id; the only chain
references are docblock prose naming "Robinhood Chain, id 4663"
(`SigmaLaunchToken.sol:8`, `SigmaNFTCollection.sol:8`). So mainnet is a
**deploy-config, app and database** matter, not a contract one. What differs:

1. **Nowhere to record a second EVM deployment.** Every EVM deploy script
   hardcodes 4663, `EVM_LAUNCHPAD_CHAIN_ID = CHAINS.robinhood.evmChainId`
   (`src/lib/evm/launchpadConfig.ts:42`), and `NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM`
   has no per-chain dimension. The unavailability copy even hardcodes the
   sentence "Robinhood launches need the bonding-curve contract deployed on
   chain 4663" (`:45-52`).
2. **Gas is the design constraint**, which is the second reason E2 wins here: a
   per-transfer `SSTORE` that is noise on an Orbit L2 is real money on L1, and
   E2 has no per-transfer anything. Revision 3 removes the rest of it: with no
   price read there is **no external call the rule depends on** — a release is
   two slot reads (the row and its base), one slot write, and one ERC-20
   transfer, and that transfer is the only external call on any path. No gas policy of any kind is compiled into
   this design — **gas coverage is margin-driven and never hardcoded into a
   contract** (`CLAUDE.md`).
3. **`block.timestamp` is proposer-influenceable by seconds, not hours.** The
   24 h window is orders of magnitude above that margin — and with the dwell
   gone it is the only clock condition left in the design.
4. **☑️ THE LIMITATION REVISION 2 CARRIED HERE IS GONE.** It read: *"a
   third-party AMM is unreadable, so the launch can never lift"* — a Uniswap V3
   pool exposes none of `ISigmaPoolFull`'s selectors, this repo has no
   third-party AMM interface in Solidity at all, and **no Sigma pool or curve is
   deployed or scripted for chain id 1**. Every one of those facts is still
   true. **None of them matters any more**, because the limiter reads no price
   (§6). A mainnet 404 launch may trade on a Sigma pool, on a third-party AMM,
   or on nothing at all, and the wall is identical in each case. **D2 is closed
   by deletion, and `docs/TOKEN_CONTRACTS_SPEC.md` §2's limitation note is
   corrected to say so.**

5. **Operational caveat worth one line:** mainnet runs on the public
   `eth.drpc.org` fallback until `ETHEREUM_RPC_URL` is set, and that variable is
   not in `.env.example` (`src/lib/wallets/evmRpc.ts:29`,
   `src/lib/wallets/chains.ts:155-159`).

### 9.4 What differs, in one table

| | Solana | Robinhood (4663) | Ethereum (1) |
|---|---|---|---|
| Mechanism (E2) | Anchor program + vault ATA | escrow contract | escrow contract |
| Mint / token changes | **none** | **none** (plain `SigmaLaunchToken`) | **none** |
| Row storage | PDA `["s404row", mint, wallet]`, 113 B | one packed slot | one packed slot |
| Scope writer | CPI, the swap's PDA signing | `swap` immutable, `NotSwap()` | same |
| Supply read | **none** (it was only a market-cap term) | **none** | **none** |
| Price read | **none** | **none** | **none** — so no venue is required on any chain (§6) |
| Constants | `DUST_UNITS = 1e6` (6 dp) | `DUST_UNITS = 1e18` (18 dp) | `DUST_UNITS = 1e18` |
| External calls on the release path | one token-program CPI (`invoke_transfer_checked`) | one ERC-20 transfer | one ERC-20 transfer |
| Price, supply, reserve or quote-descriptor read, any path | **none** | **none** | **none** |
| Clock | `Clock::get()` | `block.timestamp` | `block.timestamp` |
| Dominant cost | compute units per release | negligible | L1 gas — and E2 pays it once per release, not per transfer |
| Coexists with Bagwork / Gold on one launch | **E1: yes** — no hook slot used. **E2: not yet** — the vault is a holder to those contracts (§9.0, D12) | same | same |
| Deployed code it touches | **none** | none | none |

### 9.5 The chain matrix's third column (decision 5)

`docs/TOKEN_CONTRACTS_SPEC.md` §2 **was** two columns — `| Contract | Solana |
Robinhood EVM |`, five rows. The replacement below is **landed** (unstaged) with
the limiter's own row:

| Contract | Solana | Robinhood EVM | Ethereum mainnet |
|---|---|---|---|
| Fee split (team / dev / holders, locked at creation — `docs/fee-split-pivot-2026-10-11.md` §6) | launchpad `create_launch_split` + `LaunchSplit` PDA, read by all four trade handlers and by the DEX `swap` by offset; built 2026-10-11, awaits the founder's redeploy | `SigmaBondingCurve.createLaunchSplit` + `splits[token]`, `SigmaPool._routeFee` by staticcall (built 2026-10-11, undeployed) | the 404's leg is 50 (D17) and its split sums to 50 — built on its own branch; **not deployed** |
| Gold | `sigma-gold` hook + appends | `SigmaGoldToken` + factory + appends | contract is chain-agnostic; **not deployed** |
| Big Red | deployed (devnet) | contract exists; deploy is the founder's | contract is chain-agnostic; **not deployed** |
| Marketing Allocation | built (uncommitted) | deferred by design | deferred by design |
| Bagwork | built on its branch | built on its branch | chain-agnostic; **not deployed** |
| **404 sell-rate limiter** | **design only (this spec)** | **design only (this spec)** | **design only (this spec)** — no venue is required on any chain (§6, §9.3.4) |

**Five things the third column breaks, each needing a deliberate edit rather
than a silent one** — this is `CLAUDE.md`'s rule about gates that encode an
assumption:

1. **The document's own idiom.** "both chains" is how that spec says "Solana and
   Robinhood" — **27 occurrences** (`grep -c "both chains"`), including three section headings
   (`:66`, `:109`, `:154`) and a *second* two-row per-chain fee table at
   `:833-836`. A third column makes the idiom false wherever it still means two.
2. **`verify-fee-invariants` fails BY DESIGN if mainnet gets its own fee
   schedule.** `scripts/verify-fee-invariants.ts:977-991` asserts that every
   non-Solana chain slug — `"ethereum"` included — maps to `"robinhood"`, which
   is exactly what `toFeeChain()` does today (`src/lib/launchpad/fees.ts:768-772`,
   commented "a platform launch is only ever solana or robinhood"). Its `MODEL`
   has two keys (`:402-423`) and three loops iterate
   `["solana","robinhood"] as const`.
3. **Two gates would SILENTLY SKIP mainnet rather than fail.**
   `scripts/verify-quote-registry.ts:60` and `scripts/verify-badges.ts:53` are
   hand-written `["solana","robinhood"]` literals *typed to* the unions, so
   widening `QuoteChain` / `BadgeChain` compiles and covers nothing new. That is
   the worse failure mode and it is the one to fix first.
4. **Client surfaces that fold or drop mainnet today:**
   `src/app/api/launchpad/chains/route.ts:25-48` (the hardcoded 2-element
   launch-creation registry), `src/lib/launchpad/bondingProgress.ts:27-36`
   (a mainnet launch would be measured against Robinhood's 4.2 ETH graduation),
   `src/components/launchpad/ChainPill.tsx:113` (renders **null** for an
   unrecognised chain), `LaunchCreateInline.tsx:294` / `:328`
   (`"solana" | "robinhood"`, falling back to Solana).
5. **⚠️ THE DATABASE IS THE HARD BLOCKER, AND IT IS A MIGRATION — THEREFORE THE
   FOUNDER'S CALL (D10).** `TokenLaunch` carries
   `CHECK ("chain" IN ('solana','robinhood'))`
   (`prisma/sql/2026-09-06-launch-chain.sql:26-28`), a contract-address check
   with only two branches (`:38-43`), and
   `CHECK ("poolAddress" IS NULL OR "chain" = 'robinhood')`
   (`prisma/sql/2026-09-07-launch-pool-address.sql:21`). **A mainnet token launch
   is not representable today.** `CLAUDE.md`: no migrations unless explicitly
   asked — so the column in the doc can land now; the row in the database cannot.

> **The asymmetry that makes this a 404-shaped problem specifically.** The NFT
> side already admits mainnet: `enum MintChain { ETHEREUM ROBINHOOD SOLANA }`
> (`prisma/schema.prisma:4066-4077`, created by
> `prisma/sql/2026-08-30-multichain-mint.sql:25`). So **a mainnet NFT collection
> is representable today while a mainnet token launch is not** — and a 404 swap
> is precisely the thing that turns the first into the second. That seam is the
> product reason the third column matters, not just the tidiness of a table.

## 10. What this touches in the rest of the contract layer

`CLAUDE.md`: *"Before changing a contract, check the other contracts and the
gates that encode their assumptions. One contract's design must not silently
break another's assumptions."* Five findings, one of them blocking — and the
fifth (§10.5) is a note rather than a finding against either contract.

### 10.1 ◻ RESOLVED FOR THE HOOK SLOT, REOPENED FOR THE VAULT — decision 2 and what it was really hiding

Revision 1 flagged this as blocking: Token-2022 stores **one** hook program per
mint, and `sigma-bagwork`, `sigma-gold` and `sigma-paperhands` each already want
to be it, so a 404 hook would have made a 404 launch mutually exclusive with all
three on Solana. **Decision 2 dissolves the hook half: the limiter uses no hook
slot.** But the capability does not follow automatically — under the recommended
custody model the limiter's **vault** is an ordinary holder to Bagwork and Gold,
which meters and taxes it (§9.0's composition defect, D12). So: **the hook
collision is gone; a 404+Bagwork launch is not yet available, and the reason is
now in the vault rather than the mint.**

The investigation behind this revision found the collision was the *smaller*
half of the problem (§0 carries the four facts). In short: the DEX's
`reject_hazardous_mint_extensions` admits only paper-hands, Gold, or Bagwork's
exact fee+hook shape, so a 404-hooked mint **could never graduate**; the
launchpad's extension checks are `len() == 1` / `len() == 2`, not "contains";
Anchor's `init` cannot express an extension, so each hook kind needs its own
`create_launch_*` plus its own client builder. A 404 hook therefore needed a
widened allowlist in a **deployed** program, three loosened exact-set gates, and
a fifth launch path. **The decision avoids all of it, and the one line to take
forward is that none of it was visible from the hook design's own file.**

**What replaces the refusal, under E2.** For a **plain** 404 launch, nothing at
creation: it is an ordinary launch with an escrow beside it. For a 404 launch
that is *also* Bagwork or Gold, D12 decides between a named creation-time
refusal and a counterparty introduction in those two contracts. The sentence
revision 2 had here — that an escrowed stack simply earns nothing — was wrong
in the holder's favour and is retracted in §9.0.

### 10.2 Big Red must never be metered

Big Red is the flagship (`CLAUDE.md`) and `docs/TOKEN_CONTRACTS_SPEC.md` §1.3
puts it on every pool. Its vault moves tokens. Under the hook design this was
the single highest-value test, because a hook sees the vault's movements and
would have walled a buyback at 20% — freezing the launchpad's flagship
mechanic.

**Under E2 the hazard is structurally absent:** the vault has no row, because
only the swap's credit creates one, and the swap never credits Big Red. The
test (N22) stays anyway — it costs nothing and it is the one failure whose cost
is the whole product — but it is now asserting a property of the design rather
than guarding a live edge. `SigmaBagworkToken.setBigRed`'s shape (one-shot,
launchpad-only, `AlreadySet()` after; `contracts/evm/SigmaBagworkToken.sol:209-216`)
is still the model for how the venue names its own accounts, if the limiter ever
needs to know them.

### 10.3 The counterparty set, and the one thing it is not

Curve reserve, AMM pool, Big Red vault, the token's own address, the zero
address. It is **not** a venue allowlist and it does not reintroduce the venue
check the founder retired on 2026-09-29. Under E2 the set is almost vestigial —
no row, no measurement — and it survives as the explicit statement of who is a
counterparty rather than a wallet. Bagwork's A9, confirmed.

### 10.4 Gates and scripts — measured, and more hostile than revision 1 assumed

Revision 1 said a new crate "should not trip" `verify-fee-invariants` and left
it there. The real inventory, read from the gate sources (two of them executed):

**Things that FAIL the moment a new crate or contract lands:**

| Gate | Why it fails | Fix |
|---|---|---|
| `scripts/verify-gold.ts:477` | It pins the **tail literal** of `test-localnet.sh`'s `PROGRAM_NAMES` — `"sigma_paperhands sigma_gold sigma_bagwork)"` — including the closing paren. Appending a ninth program moves it. Its own comment says so: *"The Bagwork port appended `sigma_bagwork` after `sigma_gold`, which closed the paren this literal was matching and failed a gate that had nothing wrong with it. Whoever appends the next program updates this line in the same commit."* | update that line in the same commit |
| `scripts/verify-fee-invariants.ts:1322-1333` | A crate directory under `programs/` that contributes **no `.rs` file** fails, because "the premise reads every program and contract source" | land the crate with sources, not as a stub |
| `scripts/verify-test-constants.ts:170-176` | Same premise: *"every one of them contributed at least one `.rs` file"* | same |
| `scripts/verify-caller-accounts.ts:77-85` | `IDL_NAMES` is a hand-written list of seven. A new program whose TS call sites use plain `.methods.foo(` and whose IDL is not listed **hard-fails**: *"no IDL defines an instruction `X`… Not skipped: an unrecognised instruction is exactly what a rotting gate would report as green."* | add the IDL name when the client lands |
| `scripts/verify-test-constants.ts:263-278` §4 | A mirror constant that matches **more than one** crate fails. `FLOOR_SOL`, `HARD_WALL_BPS`, `SOFT_LINE_BPS`, `LAMPORTS_PER_SOL` and `SOL_DECIMALS` are unique to `sigma-bagwork` today and are mirrored bare in its tests. **Re-declaring any of those names in the limiter crate breaks Bagwork's existing gate.** | name the limiter's constants distinctly — `CAP_BPS`, `DUST_UNITS`, `WINDOW_SECONDS` (already multi-crate and safely qualified). Revision 3 leaves only three constants to name, so the collision surface is smaller than it was |
| `scripts/evm/compile.mjs:155-170` | Two contracts may not share a name anywhere under `contracts/evm`: *"Artifacts are keyed by contract name, so one would silently overwrite the other and the attestation would verify the survivor against itself."* | one `Sigma404Limiter`, nowhere else |

**⚠️ And the one that fails for a reason nobody would guess:**
`verify-fee-invariants` §4c walks **every `.rs` under `programs/`, every `.sol`
under `contracts/evm` and every file under `src/`** and greps `/cashback/i` on
**raw source — comments included**, unlike `rustConst()` which strips them. So
**the word "cashback" in a comment in the limiter is enough to fail
`verify:all`.** This spec may discuss the retired kind as history; the code may
not name it. **Rewritten 2026-10-11 with the fee-split pivot:** the rebate kind
was scrapped before anything of it deployed, and §4c now pins the SPLIT on
every venue (the launchpad's `find_launch_split` / `split_cuts`, the DEX's
`apply_split`, both EVM `_routeFee`s, fees.ts's ratio arithmetic executed over
every tier, the error rosters, the write routes' sum check) and that the word
is gone everywhere. The limiter's own leg is 50 (D17) and its split sums to 50
when that branch is picked up; it redirects nothing of its own.

**Things that SILENTLY SKIP a new program — the worse failure mode:**

- `verify:rust-units` is an explicit `cargo test -p …` list (`package.json`) that
  already omits `bounty-escrow` and `prediction-escrow`, so a new crate's unit
  tests **never run** until it is named. `verify-gold.ts:480-484` reports a
  missing `-p` as *info*, not a failure.
- `scripts/evm/forge-test.mjs` has two **name-specific** coverage guards
  (`/SigmaGold\w*/` at `:78-87`, `/SigmaBagwork\w*/` at `:104-114`). A
  `Sigma404Limiter` contract with no suite trips nothing. The file's own header
  is the argument for adding a third: *"a suite that can be deleted without a
  gate noticing is not coverage."*
- **⚠️ `scripts/verify-janitor.ts` §4f — "Protocol-owned PDAs are not counted
  as holders" — enumerates nothing from `programs/`.** `countHolders`
  (`src/lib/launchpad/janitor.ts`) keys its set on each token account's **owner**
  and prunes exactly three protocol PDAs. **Under E2 the limiter's `Config` PDA
  is a fourth** — it owns the vault ATA (§9.1.2) — so **`holderCount` is
  inflated by one for the life of every 404 launch, with the gate reporting
  green.** A plain 404 launch is a legacy-SPL mint, which is exactly the program
  `countHolders` queries. The fix is two lines in the same commit as the
  limiter: the limiter's Config PDA joins the prune array (derived from the
  mint, keyed the same way as the fill side), and §4f's required-derivation list
  gains its deriver. The gate's own comment is why it cannot be deferred —
  *"every regex here still matches while holderCount is inflated again."*
- `scripts/verify-localnet-freshness.ts:82-84` iterates the stamp's own keys
  behind `names.length >= 4` — a magic floor, not a count derived from
  `programs/` — so a program that was never stamped stays green and uncertified.
- `scripts/verify-caller-accounts.ts` covers **zero** Bagwork call sites today,
  because its scanner regex (`:269`) cannot match `(bagwork.methods as any)`.
  A client written that way is uncovered rather than refused.
- `verify:deployed-idl-parity` is **not in `verify:all`** (`package.json:62`
  vs `:67`), so §B runs only when invoked by hand. The in-`verify:all`
  substitutes on the source axis are `verify-quote-registry` §13d
  (`FROZEN_13 = [InitQuoteConfig, BuyV2, SellV2]`), `verify-caller-accounts`
  and `verify-client-ordinals`.

**Things that are automatic and need no registration:** `Cargo.toml:6`
`members = ["programs/*"]` picks up a new crate by glob; `compile.mjs` globs
every `.sol` under `contracts/evm` recursively.

**Anchor.toml pins are checked by three hand-written lists**
(`scripts/verify-launchpad-id-parity.ts:120` `BUILD_COUPLED`, `:425-440`
`GOLD_PINS`, `:462-510` `CROSS_PINNED`), so a new program's pin is **ungated**
unless added — and the stated failure mode is the expensive one: *"this literal
starts OVERRIDING idl.address, which reintroduces exactly the 'Attempt to load
a program that does not exist' failure that ran 0 tests. `anchor keys sync` also
rewrites declare_id! FROM here, so a stale value does not just mislead, it can
propagate backwards into the source"* (`Anchor.toml:22-33`).

**`verify-quote-registry` §11/§12** hold the scale-and-ordering invariants the
price read leans on (an absent quote descriptor maps to `(NATIVE_QUOTE,
SOL_DECIMALS)` and therefore *grants* the SOL constant — safe only because
`init_quote_config` refuses once the curve has taken anything and the descriptor
has no close path). A 404 section is needed there, or that ordering invariant is
held by nothing for this program.

**And `SELL_RATE_LIMITER_SPEC.md` itself is read by no gate** — `grep -rln
SELL_RATE_LIMITER scripts/ docs/` returns nothing. Every number in it is
unpinned prose until the suite in §11 exists. The repo's own idiom applies:
measured, not read.

### 10.5 A cross-contract invariant the 404 creates, and neither contract is wrong

**The 404 is the first launch kind whose creator leg differs in SIZE rather than
in division.** §15.2 states the old invariant plainly: the contracts *"change
only **where** the creator's leg goes, never its size"* (confirmed 2026-10-11
under the fee-split pivot: the split divides the leg team / dev / holders, Gold
takes the holders share, Big Red redirects the dev share — none changes its
size). A 404's leg is **50 bps gross** on both chains (D17), against 70 on a
plain Robinhood launch — so its three sliders sum to 50, not 70.

**So the invariant to record is about arithmetic, not about any one contract:**

> **Any fee-waiver or fee-derivation logic that divides by a COMPILED creator
> leg will miscalculate on a 404.** It must read the **resolved** leg for the
> launch it is pricing.

That is a note rather than a defect, and deliberately so. `SigmaBondingCurve`'s
Golden Hour waiver computes `(fee * CREATOR_FEE_BPS) / TRADE_FEE_BPS + (fee *
REFERRAL_FEE_BPS) / TRADE_FEE_BPS` — a hard-wired 70/130 — and that was correct
for every launch kind that existed when it was written, because none of them
moved the leg's size. **Golden Hour is a separate contract and this document has
no standing to legislate its internals**; an earlier revision of this section
wrote the requirement as a 404 rule (R29) and a 404 test name (N65), and both
were out of scope and have been withdrawn. Nor is the 404 at fault for having a
different leg — that is D17's settled decision.

**What the 404 owes, and it is the only obligation on this side:** publish its
resolved split where a consumer can read it, so no other contract has to assume
70/130. The composition question itself — whether a 404 may be a Gold launch at
all, and if so which contract adapts — belongs to **D12**, which already holds
the Solana instance of exactly this shape (the hook slot). This is its EVM
instance, about the fee rather than the slot, and it is recorded here so that
whichever contract is changed, it is changed knowingly.

*(No gate catches this today: `verify-fee-invariants` asserts that a split sums
to its total, never what a waiver divides by. Noting the absence rather than
prescribing the gate, for the same scope reason.)*

## 11. Invariants, and the test that will pin each

**None of these tests exists.** EVM rows land in
`test/evm/Sigma404Limiter.t.sol`; Solana rows land in
`tests/sigma-404-limiter.ts`, except the clock rows (marked ⏱), which land in
`programs/sigma-404-limiter`'s in-crate Rust unit tests because the local
validator cannot move its clock — the split `sigma-marketing`
(`tests/marketing-allocation.test.ts:33-47`) and Bagwork both document, for the
same reason.

Rows marked **E2** assume the custody model; rows marked **E1** replace them if
D9 lands the other way. Everything unmarked is model-independent. **Rows ending
in `p` are revision 3's** — the permanent-wall properties that replaced the
lift, dwell and price-read rows. Rows revision 3 removed outright are **not**
renumbered; N27 is struck in place, and the nine lift-only rows (N17–N21, N24,
N24a, N25, N25a, N29, N30) are gone with their subject.

| # | Invariant | Test |
|---|---|---|
| N1 | a wallet with no row is never measured and never refused — **under E2 this is an absence assertion** (no code path reaches the limiter for that wallet's tokens), under E1 it is "consulted and allowed" | `test_noRow_isNeverMeasured` |
| N2 | a pool buyer is never limited — buy, then move the whole bag | `test_poolBuyer_isNeverLimited` |
| N3 | only the swap may create or raise a row; every other caller reverts by name | `test_scope_onlyTheSwapMayCredit` |
| N4 | the credit is additive across NFTs and never touches a live window | `test_credit_isAdditive_andDoesNotRebaseTheLiveWindow` |
| N5 | exactly 20% of the base is allowed | `test_cap_exactly20pct_isAllowed` |
| N6 | 20% + 1 reverts and moves nothing | `test_cap_above20pct_reverts_andMovesNothing` |
| N7 | the cap is cumulative on the window base, not per movement | `test_cap_isCumulativeOnTheWindowBase` |
| N8 | the base is the balance at window open, not at each movement | `test_base_isTheBalanceAtWindowOpen_notTheRemainder` |
| N9 | ⏱ the window resets 24 h after the last outflow, not before | `test_window_resetsAfter24hFromTheLastOutflow` |
| N10 | ⏱ every outflow re-anchors the clock, cap-hitting or not | `test_window_anyOutflowReanchorsTheClock` |
| N11 | ⏱ the next window's base is the *reduced* stack (the cap shrinks with it) | `test_window_nextBaseIsTheReducedStack` |
| N12 | **E1** sales and transfers share one window and one 20% | `test_oneWindow_bothRoutes_shareTheCap` |
| N13 | inflows open no window, count against none, and do not re-base | `test_inflows_areNeverMeasured` |
| N14 | **E1** the receiver of a transfer inherits no row | `test_scope_isNotInherited_byTheReceiver` |
| N15 | the row survives a full exit: a later credit is still in scope | `test_scope_isPermanent_aLaterCreditIsStillLimited` |
| N16 | **no price read happens on any path** — measured as gas on EVM and compute units on Solana, so a reintroduced read shows up as a number rather than a review note (revision 3 drops the "inside the cap" qualifier: there is no outside-the-cap read either) | `test_noPath_takesAPriceRead` |
| N17p | **the wall never lifts**: a row created at launch is still enforced after any elapsed time, at any market cap, with no instruction in the program able to change it (review + absence assertion — there is no latch, no threshold and no reading to test) | `test_theWallNeverLifts_noPathEndsEnforcement` |
| N18p | the release path opens **exactly** {`Config`, `Row`, vault ATA, caller's destination ATA, mint, token program} and **nothing else** — no venue, no oracle, no creator-supplied account; `initialize` adds only the ATA and system programs (a **closed-allowlist** account assertion, which is how "no price read" is made testable rather than asserted) | `test_releasePath_opensNoAccountOutsideTheAllowlist` |
| N19p | a stack empties geometrically and **terminates**: from 10,000 tokens, **42** windows reach the dust floor and the remainder leaves in one movement (§4.8) | `test_permanentWall_emptiesAStackInLogWindows` |
| N20p | a 404 launch on a **stock-paired** quote, on a third-party AMM, or with no market at all is metered identically — nothing about the venue or the quote asset reaches the rule (§6) | `test_venueAndQuoteAsset_areIrrelevant` |
| N22 | the Big Red vault is never metered (§10.2) | `test_counterparty_bigRedIsNeverMetered` |
| N23 | the curve reserve and the AMM pool are never metered, before and after graduation | `test_counterparty_venueReservesAreNotWallets` |
| N25b | `initialize` is callable once per mint and only by the swap's own authority; nobody else can open a Config or name a counterparty | `test_initialize_isOneShot_andSwapOnly` |
| N26p | one window per wallet, and **no event outside the row resets it** — graduation included, because the program observes no venue (§6, §9.1.4) | `test_oneWindow_perWallet_noExternalEventResetsIt` |
| ~~N27~~ | **WITHDRAWN 2026-10-09 (revision 3) — there is no reading.** It asserted the venue price read §6 deletes ("the curve before graduation, the AMM after") and is unsatisfiable beside N18p. Struck rather than renumbered, in the R8/R9/R10 style | — |
| N28 | no admin, creator, treasury or deployer path moves any number on a live launch (review + no-setter assertion) | `test_noOverride_existsAnywhere` |
| N31 | **what is actually assertable today:** no self-transfer path reaches the limiter under either model — the `ImmutableOwner` / `SetAuthority` reasoning in §4.6 is recorded for a future hook revision and is **not** a test of this design | `test_selfTransfer_reachesTheLimiterUnderNeitherModel` |
| N32 | **EVM** a supply above the packing bound is refused at construction | `test_supply_aboveThePackingBound_isRefused` |
| N33 | **E2** `Σ Row.escrowed == vault.amount` after every credit, every release, every dust release and every `close_row` — **and on a fee-bearing mint it holds only because the credit is bracketed** (§3.1, D11, N37) | `test_vault_accountingIsExact` |
| N34 | **E2** a wallet cannot release another wallet's escrow (seeds/owner constraint, not a handler comparison) | `test_release_cannotTouchAnotherWalletsRow` |
| N35 | **E2** there is **no sweep**: no path, at any authority, moves another wallet's escrow anywhere (review + absence assertion, the `sigma-marketing` shape deliberately *not* copied, §9.0) | `test_noSweepPath_exists` |
| N36 | **E2** a fully-released row closes and returns its rent to whoever paid it | `test_row_closesAndRefundsRent` |
| N37 | **E2** on a fee-bearing mint the vault credits what **arrived**, not what was sent (or the mint is refused at creation — whichever D-path is taken, the test asserts the one that was) | `test_feeBearingMint_creditsWhatArrived_orIsRefused` |
| N38 | **E1** the limiter reads the wallet from the token account's owner bytes, not from the `user` slot — a delegate-signed sale is still attributed correctly (§9.0) | `test_delegateSignedSale_isAttributedToTheOwner` |
| N39 | a stack whose 20% floors to zero leaves in one release, and the rest of the window rules still apply to it (R14, §4.7) | `test_dust_aCapOfZeroReleasesTheRemainder` |
| N40 | the dust clause is not a second wall-exit: **any** stack above `DUST_UNITS` is still capped, whatever the live window's `cap` happens to be — **and a mid-window credit on a stale zero-cap window does NOT release the stack** (the revision-3b bug, §4.7) | `test_dust_isNotASecondExit_andCannotBeArmedByAStaleBase` |
| ~~N41~~ | **WITHDRAWN (revision 5) — there is no release path under E1.** R15 was a property of custody; with the tokens in the holder's wallet there is no release instruction to constrain. Struck rather than renumbered (§20.5) | — |
| N50 | **D19(b) only:** a second credit authority may credit **only the address that signed the winning bid** — no other address, no other amount than the auction settled at, and never twice for one auction (§18.4, §9.1.1's trip condition) | `test_auctionCredit_canOnlyCreditTheWinningBidder` |
| N51 | the `ROLL_FEE` is charged at `request_roll`, is public before signing, and cannot be avoided by abandoning the settle step (R21) | `test_rollFee_isChargedOnRequest_notOnSettle` |
| N52 | **one test per cell of §20's matrix, and the matrix now has FOUR rows** *(restated 2026-10-10 by D18 × D40 × D41; the cell enumerated only paths 1 and 3)*: **path 1** charges the royalty **and** the 1.3%, no wall; **path 2** charges the royalty **and** the 1.3% (D40), no wall; **path 3** charges the 1.3% **and** the wall, no royalty — the only path with no royalty, because no NFT crosses; **path 4** charges the royalty-rate roll fee **and** the 1.3% (D41 reversed its exemption), no wall. The matrix is the product (§20.2), so every cell is a test | `test_feeIncidence_matchesTheFourPaths` |
| N58 | **the pool is never added to after seeding**: no path credits the pool's reserves from a fee leg, and the protocol's LP share lands in Sigma's balance instead — the test fails against a compounding binding (R26) | `test_pool_staysExactlyAsSeeded` |
| N57 | the three legs sum to 130 bps in every configuration: with a pool (0.5 / 0.2 / 0.6) and without one (0.5 / 0.8), and at every outside-LP share in between the LP leg splits pro rata and nothing is uncollected (R25, §15.5) | `test_feeStack_totalsAlways130_whoeverTakesTheLpLeg` |
| N53 | **two balances, never merged**: after any mix of redemptions, rolls and marketplace sales, the token pot and the quote pot are each exactly the sum of their own sources, and **no instruction exists that moves value between them** (R24(1)) | `test_claim_twoBalances_neverConvert` |
| N54 | **per-asset `totalClaimable` makes the pot auditable**: for each asset, `held − (reserve + totalClaimable)` is the surplus and is non-negative at every point — the test must fail against a binding that omits the running total, where the royalty pot and the peg reserve cannot be told apart (R24(2)) | `test_claim_perAssetTotal_separatesPotFromBacking` |
| N55 | **the counterparty gate**: no venue account, vault or protocol address can claim, and the claim path's answer agrees with the view function's for every address (R24(3)) — its absence was a measured drain of 11.45% and 3.88% | `test_claim_counterpartyGate_matchesTheView` |
| N42 | **the royalty is withheld upstream**: after any sequence of swaps at any `royaltyBps`, `Σ Row.escrowed == vault.amount` still holds and the creator's wallet holds exactly the royalties — **and the test must fail against the subtract-from-the-row ordering**, which leaves the difference stranded in the vault (R16, §16.2) | `test_royalty_isWithheldUpstream_notSubtractedFromTheRow` |
| N43 | **the roll's token legs are DIRECTIONAL**: a leg that **debits** the roller is admitted (the `ROLL_FEE`, R21) and a leg that **credits** him is refused by name — the funded variant that would make a pull an exit. Revision 4's "refuses a token leg in either direction" is withdrawn: a fee is a token leg, and direction is what distinguishes a brake from a bypass (R21, R23, §20.3) | `test_roll_debitsAreAdmitted_creditsAreRefused` |
| N44 | neither a peg redemption nor a peg-back-in is metered: each opens no window, consumes no cap, re-anchors no clock — **and a wallet whose 20% is exhausted may still redeem and still peg back in** (R22, §20.2) | `test_vaultLegs_areUnmetered_evenWithTheCapSpent` |
| N44b | **only a market sale is metered**: the same quantity of tokens leaves a wallet by transfer (unmetered), by redemption-return (unmetered) and by sale into the pool (metered), and the test asserts all three polarities in one wallet (R22, D29) | `test_onlyAMarketSale_isMetered` |
| N44a | **the roll's output is a draw, not a choice**: `nft_out` cannot be named by the caller, and a `request_roll` whose outcome is resolvable in the same transaction is refused — the test must fail against both the caller-named and the atomically-drawn variants (R17, D25) | `test_roll_outputIsADraw_notAChoice_andNotSameTx` |
| N45 | `initialize` refuses a collection size failing **either** clause of R19n, by name — `1e9 % N == 0` **and** `N % 10 == 0`, so no remainder is rounded, routed or stranded and 0.5 N / 0.3 N / 0.2 N are all whole NFT counts (**R19n, §21.2** — *not* §17.3's single-clause `vaultedBaseUnits % collectionSize`, which §21.2 replaced) | `test_initialize_refusesAnIndivisibleCollectionSize_byName` |
| N46 | the release is creator-signed and date-gated: a non-creator reverts, a call before `earliestReleaseAt` reverts by its own name, and after it a release succeeds in as many tranches as asked **up to the creator's `0.3 N` lot and no further** — **and no authority anywhere can approve, veto or accelerate one** (R18, §17.2). ⚠️ Revision 4's wording was *"any amount up to the locked balance"*, which under the withdrawn 50% toggle meant the vault's whole holding; written that way the test would pin a handler with no cap and green-light draining the pool's backing (R19n, N59) | `test_release_isCreatorSigned_dateGated_andUnapproved` |
| N59 | **the count floor is a scalar check, and it is the one thing standing between a creator and the pool's backing**: cumulative releases succeed to exactly `0.3 N` and the tranche that would take the inventory vault's NFT count below `0.2 N` **reverts by its own name** — asserted as a count against N, and the test must FAIL against a binding that checks a per-NFT label or the current vaulted balance instead (R18, R19n, §21.2) | `test_release_refusesBelowThePoolLockedFloor_byName` |
| N64 | **the `0.2 N` floor is checked on EVERY egress path, not only on a release** (D39): the test drives the vault down with **peg-back-ins** rather than releases — `settle_roll` and the plain Path 4 pull — and asserts the count never crosses `0.2 N`, reverting by name at the boundary. It must **FAIL** against a binding that checks the floor only in the release handler, which is what N59 alone would admit: N59 scopes it to *"cumulative releases"*, and a release is not how the below-peg arbitrage loop takes NFTs out. Also asserts an **earmarked** id (N62) is never drawable, since D38's pre-fixed token must survive until its auction settles (R18, R19n, N59, N62) | `test_vault_floorHoldsOnEveryEgressPath_notJustRelease` |
| N63 | **refunds are pull and the reveal is cheap** (R28): the reveal records every losing entitlement and **transfers nothing**, each loser's claim pays its own gas, and the test must FAIL against a push binding — including the griefing case, where **one bidder whose receive path reverts or burns its gas must not be able to block the reveal, the settlement, or any other bidder's refund**. Also pins N55's counterparty gate on the claim path, and that an unclaimed refund stays claimable rather than expiring | `test_auction_refundsArePull_andOneHostileBidderCannotBrickIt` |
| N62 | **an armed auction can always settle, and a bid always has an exit** (D36): arming reverts by name before `earliestReleaseAt` and reverts by name for a lot exceeding the unreleased remainder of the 0.3 N; an armed lot is **earmarked by TOKEN ID, not merely by count** (D38: the winner's token is pre-fixed, so the ids are part of what arming commits to — a count-only earmark would let a creator substitute tokens after bids are in), and an ordinary R18 release can neither take the vault below what the auction owes nor release an earmarked id; settlement delivers from *locked* **directly to the winning bidder**, never into released-but-unpulled inventory; and the test must FAIL against a binding where a correctly revealed auction can revert on the date gate or the count floor — the state that strands escrowed bids with no refund trigger (R18, R19n, R20, D23, N59) | `test_auction_armTimeGates_earmark_andNoStrandableBid` |
| N61 | **the pool fires exactly once, on either arm, and nobody can steer it**: it fires when the public mint completes AND, on a mint left short, when `MINT_DEADLINE` passes — a second call reverts, a call before either arm reverts, and the firing instruction accepts **no authority** (the test must fail against a binding with an admin or creator trigger). Includes the stall case explicitly: a mint stopped between the floor and 100% fires at the deadline **with the escrowed floor** and refunds nothing (R27, §21.4) | `test_pool_firesOnceOnMintOutOrDeadline_permissionless` |
| N60 | **a roll conserves the vault's count, so it can never be used to drain the floor**: after any number of rolls the vault's NFT count is unchanged and the remaining release allowance is unchanged — the test must fail against a binding that implements a roll as a release followed by a deposit, which dips below `0.2 N` mid-transaction (R19n, §21.2, §21.6) | `test_roll_conservesVaultCount_andReleaseAllowance` |
| N47 | the dashboard's countdown and date derive from the **on-chain** `earliestReleaseAt`, not a database mirror — a drifted mirror must not enable a button the contract reverts (§19.3) | `test_dashboard_countdownDerivesFromChain_notTheMirror` |
| N48 | the fee disclosure for a 404 launch on Robinhood reads the **404** tier — not `bonding_evm` (overstates the creator by 20 bps) and not the bare Solana constant (right only by coincidence) — and the four-term sum still equals 130 with the creator leg's net at 40 (§15.2) | `test_feeDisclosure_404OnRobinhood_readsThe404Tier` |
| N49 | a voided auction cannot re-open: after a missed reveal the slot is spent, bids are refunded, and no path — creator, admin or otherwise — re-arms it with a fresh reserve (R20, §18.3) | `test_auction_aVoidedSlotIsSpent_andCannotReopen` |
| N56 | **no gross-up**: the creator receives exactly the accrued figure, and the test fails against a binding that grosses up — which would draw the difference from the peg reserve (R24(4)) | `test_claim_paysFlat_noGrossUp` |

**Three of these are falsification rows, not confirmation rows** — each must be
written so that it **fails** against the rejected reading, the rejected binding
built once and thrown away, and the failure recorded here (Bagwork's
"measured, not read" discipline):

- N8 must fail under the per-movement-remainder base (the `1 − 0.8ⁿ` reading).
- N10 must fail under a non-rolling clock (expiry fixed 24 h from window open).
- N19p must fail against a binding with **no dust clause** — which strands
  every stack below a base of five units for ever, and is the defect §4.7
  exists to remove. With the lift gone this is the only termination guarantee
  in the design, so it is the falsification row that matters most.

**And one near-miss worth keeping in the record even though its test is gone
with the lift:** `SigmaBigRed.marketCapQuote()` returns `0` when it cannot read,
which is "fail closed" for a buyback and "fail **open**" for anything treating a
low market cap as permissive. Revision 2 came within one naive reuse of lifting
a live launch's wall on an unreadable pool. Revision 3 deletes the whole path —
**the strongest form of fixing a polarity trap is not having the reading** —
and §6 keeps the note for whoever builds the next price-reading contract.

---

## 12. The attack surface, stated

| Attack | Outcome |
|---|---|
| **Transfer the stack one hop to a fresh wallet, then sell it all** | **⚠️ WORKS, AND SINCE D29 IT IS A STATED RULE RATHER THAN A HOLE.** The receiver has no row and a transfer is not a sale (R22), so nothing meters it — on both chains, by design. The wall brakes **extraction through Sigma's venues from a wallet in scope**, not movement (§20.8) |
| **E2: the same attack** | impossible — the wallet cannot transfer what it has not been released, and a release is metered |
| Split across fresh wallets over days | the rate out is 20% of the base per 24 h either way; costs gas and the platform fee on every later sale |
| Buy more to widen the cap | **E1** only, and only at the next window open, never inside the live one; self-taxing (§4.2). **E2** is immune: the base is the escrowed stack |
| Swap another NFT mid-window to re-base | refused by design — a credit never touches a live window (§4.4) |
| **Any attack on the price** — flash-crash the pool, suppress it across a dwell, push it up to trap sellers, pick a venue nobody can read, launch on a quote asset with no constant | **⚠️ ALL OF THEM UNREACHABLE AS OF REVISION 3.** The limiter reads no price, no supply, no reserve and no quote descriptor, so there is no reading to manipulate in either direction. This row replaces four in revision 2, one of which was a live accepted cost (two flash loans a dwell apart) and one of which was a near-miss polarity trap (§6) |
| Open a desynced zero-balance row to trap a victim | impossible — rows are written only by the crediting program, with the amount it credited (§3.3) |
| Substitute another wallet's row, or an empty account, to escape or to steal | impossible — the row is PDA-derived from the signing wallet (Solana) or a mapping slot keyed by it (EVM); N34 |
| **E2: drain the vault through a sweep or an admin path** | there is none, at any authority — N35, and the one precedent that *does* have one (`sigma-marketing`'s permissionless `sweep` to a pinned founder ATA) is explicitly not copied |
| **E2: strand a stack as dust, below a cap of zero** | closed by R14/§4.7 — and it was open until this revision |
| Manufacture the dust clause to escape the cap | **narrowed (D29)**: a wallet can top up a stale-based window by an unmetered transfer, so "impossible" is withdrawn. It still releases nothing extra, because R14 keys the clause on the **current balance** and never on the window base (§4.7) |
| Release to a third party to stream the allowance straight to a buyer | no destination parameter exists (R15) |
| **E2: strand the stack by never releasing** | the holder controls release; the only thing that can block it is the cap, and the dust clause is what guarantees the last of it leaves (R14) |
| A delegate signs a sale out of an account it does not own | **E1** must attribute it to the owner, not the `user` slot — the four sell paths constrain neither (§9.0); N38 |
| Wait for an operator, a cron or a market condition to unlock the stack | **nothing ever unlocks it.** There is no keeper, no cron and no condition — the exit is 20% per window plus the dust clause, and that is the product (R8n, §4.8) |
| **Replace the bytecode of the limiter, or of either venue that calls it** | **⚠️ ENDS THE WALL — and on the two venues, moves the money too.** No in-program path stops it. The limiter's own key is **gate-only** under E1 (no vault, no token authority, no transfer it can sign); `sigma_launchpad`'s and `sigma_dex`'s keys hold curve and pool funds and can *"deploy an instruction that moves anything"*. This is the exposure §2's permanence claims are subject to, and **D16 closed it as separation rather than a burn** (§9.1.6) — so it is permanent, not pending |
| Re-point the window, the cap or `DUST_UNITS` on a live launch | no such in-program path exists on any chain — and after revision 3 there are only three constants and no mutable contract-level state at all (R12, §9.2) |

---

## 13. Open decisions — the founder's calls

**Closed, and by what.** Revision 2 closed **D6** (supply is fixed by the
launchpad — the swap cannot mint), **D7** (standalone, not in-token) and **D8**
(the hook collision is dissolved rather than refused, §10.1). **Revision 3
closes four more by deletion** — the question no longer exists, which is a
better outcome than an answer:

| # | Was | Closed by |
|---|---|---|
| **D1** | the three lift-threshold constants | there is no threshold (§7) |
| **D2** | which venue a mainnet 404 launch trades on | the limiter reads no venue (§6, §9.3.4) |
| **D5** | `LIFT_DWELL`'s length | there is no dwell (§5) |
| **D15** | strengthening the dwell toward continuity | ditto |

| # | Decision | Status / recommendation |
|---|---|---|
| ~~**D9**~~ | **☑️ CLOSED 2026-10-09 as E1** — the tokens sit in the holder's wallet and the venue meters the sale. Closed by the founder's *"credited to the seller's wallet"* and by the liquidity requirement, which only functions under E1 (§20.5). The question as it stood: |
| ~~D9 (text)~~ | **⚠️ WAS: a CUSTODY question, not a mechanism one: does the swapped stack sit in the holder's wallet (E1/E1′, and then one transfer defeats the cap on Solana) or in the limiter's vault until released (E2)? (§9.0)** | **E2 (custody) — and the recommendation is now on both sides of the table**, the founder's brief and this analysis agreeing: the only model under which the cap binds on Solana, the only one identical on all three chains, the cheapest on both, and the only one that touches no deployed program. **It stays open only because nobody has said the word yes; closing it needs nothing else.** |
| ~~**D34**~~ | **☑️ CLOSED 2026-10-09 — all four properties decided** and carried as **R24**: two balances with their own running totals and no conversion; per-asset `totalClaimable` **mandatory**; `SigmaBagworkToken`'s counterparty gate copied exactly; no gross-up, plain transfer only. The question: **the royalty accrues in two assets** |
| ~~**D30**~~ | **☑️ CLOSED 2026-10-09 — accepted.** *"The pool stays at 9 ETH / 180 SOL for the life of the launch. The vesting mechanic meters new supply into circulation over time, so the thin pool isn't facing a sudden dump of unlocked tokens. The two-sided peg arbitrage defends the price within five to six percent either way, and depth arrives from volume rather than from a bigger slice of the raise."* → §21.8, which records the three supports and corrects one step in the last of them. The question: **the pool never deepens by itself** It was closed by compounding; the correction later the same day routes the protocol's LP share to Sigma as **revenue** with *"no compounding, no reinvestment — the pool stays exactly as seeded"* (R26). So the pool is 9 ETH / 180 SOL for the life of the launch and §21.4's thinness is permanent: a **\$494** buy moves the price 5%, a **\$2,000** buy moves it 21% | **two answers left, the third now excluded by decision.** (a) **Accept the thin pool** — coherent, since §21.5's arbitrage defends the price and the peg is two-sided within ~5–6%; or (b) send a share of the raise above the floor to the pool. Compounding is off the table | (§21.4) A \$20,000 pool meets the founder's 5% test only for buys under **\$494**; a \$2,000 buy moves it 21% | **optional**: hold \$20,000 as the floor and trigger, and send ~10% of the raise above it to the pool too (at a 22.5 ETH mint-out that roughly doubles the pool's depth), creator still taking ~90% above the floor. **Or accept the thin pool** — coherent, since §21.5's arbitrage is what defends the price, provided both directions work |
| ~~**D32**~~ | **☑️ CLOSED 2026-10-09 as (b)** — fixed native constants, `9 ETH` / `180 SOL`, committed at creation; the contract never reads a price; the dollar drift is accepted and the two chains' floors diverge as the ETH/SOL ratio moves. **(a) is dead** (§21.4). The question as it stood: **how does a \$20,000 threshold reach the chain?** (§21.4) A dollar figure cannot be stored; this document's lineage has refused one twice | **(a) convert once, at launch, from Pyth** — the only shape where \$20,000 means \$20,000, newly defensible because it is **one reading at one moment** rather than the per-movement read revision 3 deleted or the frozen constant Bagwork deleted; needs a staleness bound and a named refusal when the feed is absent. **(b)** compile ~8 ETH / ~180 SOL and accept that the two chains' thresholds diverge in dollar terms as the ETH/SOL ratio moves |
| ~~**D31**~~ | **☑️ DEAD 2026-10-09, the founder's call** — *"the fee doesn't break the below-peg arbitrage, it just makes it slightly less profitable, and the squeeze incentive still holds."* Revision 4's "unenforced below" framing is withdrawn with it: the peg is a **floor**, so above the band it works by attraction and at the band's edge the hard arb fires (§21.5). ~~What survives is the **number**: the band is `fee / slice` wide — 33% at N=10,000, 83% at N=100,000 — which makes the collection size a market decision, not just an accounting one.~~ ⚠️ **That clause is retired too (§§21.5, 21.7).** With the roll fee proportional (`slice × royaltyBps`), `fee / slice` **is** `r` at every N — 4.76% at the 5% cap — so N drops out entirely and collection size is back to being an accounting question governed by R19n's two divisibility clauses and nothing else. Sizing a collection to shape a 33–83% band prices a band that no longer exists, and risks an N that R19n refuses at creation. The question as it stood: **the roll fee prices out half the peg's arbitrage** (§21.5). The below-peg correction needs a peg-back-in, where the 50,000 is charged, so the pool must fall **50%** (N=10,000) or **500%** (N=100,000) below the peg before anyone corrects it. The peg is tight above and unenforced below | **charge the roll fee only to a wallet that has redeemed before** — the contract already knows, because that wallet has a row. A fresh arbitrageur pegs in free; a grinder pays every cycle. Its dodge is a fresh wallet per cycle, the same bound D29 already accepted. Alternatives: a fee of 1–5% of a slice, or accept a one-sided peg and stop claiming "every cycle pushes the price back" |
| ~~**D26**~~ | **☑️ DISSOLVED 2026-10-09** — the roll fee is now `slice × royaltyBps / 10_000` (R21, §21.7), so "50,000 of what, and how many slices?" has no referent: the fee **is** `r` of a slice, in tokens, by construction. The flat figure and the 10,000-vs-100,000-item ambiguity behind it are both withdrawn |
| ~~**D33**~~ | **☑️ CLOSED 2026-10-09 — accepted, no minimum floor.** *"0% royalty means free rolls, surfaced in the creation UI so the creator sees the trade."* The peg is tighter at `r = 0`, not looser (§21.5), so the creator picks it with the trade visible. The question: **at `royaltyBps = 0` there is no roll fee and no grind brake** (§21.7). The flat fee braked the vault regardless of the creator's choice; a proportional one is the creator's choice | **accept it**, and say in the creation UI that a 0% royalty means free rolls — the creator chooses it with the trade visible, and the peg is *tighter* at `r = 0`. The alternative is a `MIN_ROLL_BPS` floor of 50–100 bps, independent of the royalty |
| ~~**D27**~~ | **☑️ CLOSED 2026-10-09 — the creator.** *"The roll fee is the royalty, so the creator receives it. One number, one recipient across all three incidences."* Which dissolves the treasury problem: no Sigma path accepts a launch token, while the creator is already paid royalties in tokens on the redemption leg. The superseded question: **where does the roll fee go?** (§21.7) *"The fee goes to Sigma's treasury"* was decided when it was a flat 50,000; *"the roll leg carries only the **creator's** royalty"* says whose it is now that the fee **is** the royalty rate | **the creator.** It is what the words say; it makes `royaltyBps` one number with one recipient across all three incidences; and it **dissolves the open problem** — no Sigma treasury path accepts a launch token (*"ALWAYS denominated in SOL"*), while the creator is already paid royalties in tokens on the redemption leg. **One word closes it.** The superseded question: **where do the 50,000 go?** (§20.6) | unstated, and every answer is a different product: Sigma (no treasury path accepts the launch token — every fee in the repo is *"ALWAYS denominated in SOL"*), the creator (a second royalty), the vault (deflationary, and it breaks R19 unless the slice is recomputed), or burned |
| ~~**D28**~~ | **☑️ CLOSED 2026-10-09** — *"the 1.3% breaks down as 0.5% creator, 0.2% LP, 0.6% Sigma. On a leg with no LP, the 0.2% routes to Sigma until liquidity providers appear, then it flips to them. The total stays 1.3% either way."* → **R25**, and §15.5 notes that on a pool trade the flip is **emergent rather than coded**. The question: **how is the 1.3% split on a leg with no LP?**
| ~~**D29**~~ | **☑️ CLOSED as (b), AND THE NARROWING IS NOW APPLIED IN PLACE.** The wall brakes extraction through Sigma's venues, not movement; a fresh wallet defeats it by design. §20.8 holds the whole narrowing as a table, **and as of 2026-10-09 each of the six wider sentences is struck or narrowed where it sits** — R5, R11, §0's "only ways tokens leave", §4.5's rate argument, §4.7/R14's "cannot be manufactured", and §12's first row — so no original sentence reads as the live promise. The question: **do transfers stay unmetered?** |
| ~~**D17**~~ | **☑️ CLOSED 2026-10-10 — INTENDED, by derivation rather than by a separate decision.** It is the arithmetic of §15's own *"creator 0.5%, LP 0.2%, Sigma 0.6% — 1.3% total, the same on Solana and on EVM"*. On Solana that is already what the chain charges (`FEE_TIERS.bonding` and `FEE_TIERS.dex_standard` are creator 50 / lp 20 / house 60), so a Solana 404 creator loses nothing. On Robinhood the plain split is creator **70** / lp 20 / house **40** (`FEE_TIERS.bonding_evm`, `FEE_TIERS.dex_evm`), so one schedule across both chains is reached by levelling the **EVM creator down to the Solana share** — and the only other route is moving Robinhood's numbers, which §15's scope fence forbids. The shift is **a consequence the founder already chose**, not a side effect to ratify. ⚠️ **COST, named because a named party bears it:** the creator of a **404 on Robinhood** is paid 0.70% → **0.50%** gross, 0.60% → **0.40%** net of a named launch-referral partner — **20 bps of notional per leg**, and D41 makes that every leg of every trade on both sides rather than per round trip. Sigma takes it. Nobody else on either chain is affected and a plain Robinhood launch is untouched. **What it needs in code:** `bondingTierFor(chain)` is **chain-only** — `chain === "robinhood" ? FEE_TIERS.bonding_evm : FEE_TIERS.bonding` — so it cannot express a launch kind, and `creatorFeeLabelFor(chain)` prints from it. Until a kind axis exists the creation surface would quote a Robinhood 404 creator **0.70%** while the chain pays **0.50%**: that is D17a's sequencing fence, and why the client tier must not ship first. The question as it stood: (0.7 → 0.5 creator, 0.4 → 0.6 Sigma; the trader pays the same 1.3%). §15.3 | **confirm it is intended.** It follows directly from "0.5% on both chains", and it is a revenue shift between two parties rather than a side effect. `verify-fee-invariants` then needs a per-kind branch — **never a change to the Robinhood numbers**, which the scope fence forbids |
| ~~**D17a**~~ | **☑️ CLOSED 2026-10-10 as (c), THE SHAPE ITS OWN CORRECTION OPENED UP — a launch-kind branch inside the existing two contracts, with `SigmaPool`'s legs moved from `constant` to factory-set immutables.** Neither of the two shapes this row offered is needed, because the premise that forced them is false: **both contracts are UNDEPLOYED** (see the correction below), so Rule 2's append-only fence does not reach them — it governs *"deployed programs (launchpad, DEX)"* and ends *"new programs may change freely until deployed"*, with a proof gate that enumerates `PROGRAMS = ["sigma_launchpad", "sigma_dex"]` and cannot read Solidity. So neither a separately deployed curve/pool pair **(a)** nor per-market fee storage **(b)** is required: edit the fee routing in place, as the repo has already done twice in these files citing their undeployed status. **The precedent to copy is `SigmaBagworkToken.taxBps`** — `uint16 public immutable taxBps`, a per-token fee **rate** fixed by the constructor and set through `createBagworkLaunch` — not the `isGold[token]` bool this row named, which is a real mapping on `SigmaBondingCurve` but only a waiver. ⚠️ **COST 1, and it is the only real work:** `SigmaPool`'s five legs are `public constant` with no setter, so they must become **factory-set immutables** for a graduated 404 to charge anything but 130/60/20/10/40 — and the constructor's `revert FeeSplitMismatch()` sum check must move with them, from compile time to deploy time per pool. ⚠️ **COST 2:** the sequencing fence **stands but loses its stated harm.** *"The client tier must not ship first or it would misquote the chain by 20 bps per leg"* assumed a live chain to misquote; there is none, so this is **repo hygiene rather than money** — the fence survives because §15's scope rule, not Rule 2, is what forbids moving the Robinhood numbers, and that fence is now the only one here. The question as it stood, and its correction: **⚠️ NEW — how the 404's EVM split reaches the chain** (§15.2). ➕ **CORRECTED 2026-10-10: this row said "two DEPLOYED contracts", and both are UNDEPLOYED — which widens the option space it offers.** `docs/TOKEN_CONTRACTS_SPEC.md` labels the EVM side *"Robinhood (undeployed, free to change)"* and says so three times, naming both contracts: *"The EVM curve is undeployed… so no live money moved — a correction to a contract nobody has traded"* (`:948-949`) and `SigmaPool._routeFee` *"on an UNDEPLOYED contract… a pool nobody has traded"* (`:966-968`). **Rule 2 does not fence them either:** it reads *"**Deployed** programs (launchpad, DEX) change by APPENDS only… **New programs may change freely until deployed**"* (`:30`), its named subjects are the two Solana programs, and its proof gate enumerates `PROGRAMS = ["sigma_launchpad", "sigma_dex"]` — it cannot read a `.sol` file. The genuinely deployed-and-live thing is `sigma_dex` on devnet. **So "exactly two legal shapes" was a false dichotomy, and a third is cheapest: a launch-kind branch inside the existing `SigmaBondingCurve` / `SigmaPool`** — which is what the repo already does for Bagwork. Two refinements that survive the correction: the **stronger precedent is `SigmaBagworkToken.taxBps`** (`contracts/evm/SigmaBagworkToken.sol:134`, `uint16 public immutable taxBps`, a per-token fee RATE set through `createBagworkLaunch`) rather than the `isGold[token]` bool this row names (`SigmaBondingCurve.sol:392`, a real mapping but only a waiver); and option (b) still needs work on the **AMM half regardless**, because `SigmaPool`'s five legs are `public constant` with no setter (`:139-143`) and would have to become factory-set immutables. **And the stated harm weakens:** *"it would misquote the chain by 20 bps per leg"* assumes a live chain to misquote — there is none, so the sequencing survives as repo hygiene rather than as money. §15's scope fence (*never move the Robinhood numbers*) is untouched: that is a founder scope rule, not Rule 2, and it is now the only thing fencing this. The Robinhood legs are compiled constants in **two** deployed contracts with no per-market fee storage, so the schedule is a contract change and the client tier is only its disclosure | **(a) a separately deployed 404 curve/pool pair** with its own constants, or **(b) per-market fee state** on the existing contracts (`isGold[token]` is the precedent). Rule 2 forbids editing the constants in place and the fence forbids moving the Robinhood numbers. **Until one ships, the client tier must not** — it would misquote the chain by 20 bps per leg |
| ~~**D18**~~ | **☑️ CLOSED 2026-10-10 — TWO NUMBERS, default 50 bps — and the royalty rides EVERY NFT-involving leg, not only the vault exit.** The repo settles the two-numbers half by revert: `SigmaPool`'s constructor runs `if (CREATOR_FEE_BPS + LP_FEE_BPS + REFERRAL_FEE_BPS + HOUSE_FEE_BPS != SWAP_FEE_BPS) revert FeeSplitMismatch();`, so a 500 bps creator leg inside a 130 bps total **reverts at deploy under a named error** — not a silent mis-split — and the comment beside it records the same check catching a three-term sum (*"60 + 20 + 40 = 120 != 130"*). One number cannot be both. ➕ **The row's scoping clause was narrower than the live design, and is corrected with the close:** it said the royalty is *"charged only on the NFT-into-vault exit"*, but §15's table charges it on **Path 1** (peg redemption), **Path 2** (a Sigma marketplace sale) and **Path 4** (the roll leg, where `slice × royaltyBps` *is* the fee), and §21.7 says *"one number now does three jobs"*. The surviving exclusion is **Path 3**, a pure token sale: no NFT crosses, so no royalty fires. ⚠️ **COST:** three incidences mean three enforcement surfaces and **one the protocol cannot keep** — §20.4 records no royalty surface for the 404 in `contracts/` or `programs/` *(the basic collections' `SigmaBasicNFT.royaltyInfo` exists but is declarative — "DECLARED here, not enforced here" — so it does not change this)*, so a Path 2 sale **off** Sigma's own venue pays the creator nothing the contract can compel. The honest form: enforceable on the legs this contract owns, marketplace policy everywhere else. The question as it stood: (§16.1): a fixed 50 bps trading leg inside the 130 stack, and a separate `royaltyBps` 0–500 charged only on the NFT-into-vault exit | **two numbers, default 50 bps.** One number cannot be both: a 5% cap on a trading leg inside a 1.3% total breaks the constructor sum. The default is what makes both of the founder's sentences true at once |
| ~~**D19**~~ | **☑️ CLOSED 2026-10-10 as MOOT by D36.** The question only existed if an auction could pay out tokens. Under NFT-only settlement the winner holds **an NFT and no tokens**, so there is nothing for the wall to meter and R1's *iff* correctly declines to fire — no row, no window, no refusal. When the winner later pegs the NFT in, **the swap writes them a credit row like any other swapper** and they are in scope from that moment, metered on the market leg exactly as intended. Neither option the founder was asked to pick between is needed: (a) is what happens by construction, and (b)'s second credit authority — its `Config` field, its §9.1.3 caller row, its restated R1 and R7, and N50 — **is not built at all**. The original question, for the record: R1's *iff* says no, because an auction payout is not a swap credit — so the auction is currently a route to an unmetered launch-sized position | **the founder picks**; silence is the one unacceptable answer. (a) out of scope (the winner paid market price in public), or (b) credit the winner through the swap's own path, making the auction a metered entry — **not one line**: `note_swap_credit` is swap-PDA-only, so (b) adds a second credit authority to `Config`, a row to §9.1.3's caller column, a restated R7 and N50 |
| ~~**D20**~~ | **☑️ DISSOLVED by R21 (and confirmed by D18's close, 2026-10-10) — the question cannot be asked any more.** It read *"does a roll charge the royalty? → **no.** The royalty is a slice of an exit's proceeds and a roll has no proceeds."* Under R21 the roll fee **IS** the royalty rate applied to the peg (`slice × royaltyBps / 10_000`), so a roll charges the royalty **by construction** — there is no version of the roll that does not. Kept struck rather than renumbered. |
| **D21** | **NEW — collection size must divide the WHOLE supply exactly, and be divisible by 10** (R19n, §21.2 — restated from §17.3's *"divides the vaulted supply"*, which §21.1's split superseded) | **refuse at creation, by name.** `1e9 % N == 0` **and** `N % 10 == 0`: 10,000 and 100,000 pass both; 7,777 fails the first. Rounding or routing a remainder creates a slice with no NFT, which is the thing R19 exists to forbid; the second clause keeps the 50/30/20 split whole |
| **D22** | **NEW — blind bids, or only a blind floor?** (§18.3) | **public bids, hidden reserve.** The secret that matters is the one that rejects. Sealed bids need a second commit–reveal over every bid and a second non-reveal fallback |
| **D23** | **NEW — the non-reveal fallback for a committed reserve** (§18.3) | **void and refund, with the slot SPENT** (R20). The alternative — non-reveal waives the reserve and settles at the top bid — deletes the creator's free option but turns a lost salt into a forced sale below their floor, which is the one thing a blind auction exists to prevent. Bounding the option at two slots is the cheaper trade |
| ~~**D24**~~ | **☑️ CLOSED 2026-10-10 as (b) — THE 404 IS CAP-INVARIANT: 130 bps at every market cap, on both chains, for the life of the launch.** D41 decides it. The 1.3% is a **transactional tax on both sides of every trade**, and the front of this document calls that fee the revenue engine, *"for ever, across both venues"*. A fee that falls **77%** at a market-cap threshold — `fee_split(large_cap, graduated)` returns `LARGE_FEE_BPS 30` with `LARGE_CREATOR_FEE_BPS 5`, `LARGE_HOUSE_FEE_BPS 5`, `LARGE_LP_FEE_BPS 20` — is a **schedule, not a tax**; it would cut the engine exactly at the top and take the creator from 50 bps to 5. §15.1's *"all three set at token creation"* also stays literally true under (b) and could not under (a). ⚠️ **COST 1 — it is a `sigma-dex` change, and `sigma_dex` IS DEPLOYED AND LIVE ON DEVNET.** `fee_split` is a `const fn` over two bools and `p.large_cap` is *"the SINGLE source of truth"* with no exemption path, so the 404 needs one: a per-pool flag set at creation that suppresses the `large_cap` branch. Rule 2 admits it as an **append** — a new field at the end of `Pool`, a new parameter on an internal `const fn`, **no instruction signature change** — so `create_launch` stays byte-identical on the wire and `verify-deployed-idl-parity` still passes. ⚠️ **COST 2:** *"the 404 needs no new Solana tier at all"* is **retracted**, and more broadly than this row claimed — false at every cap rather than only above $15M, because a cap-invariant tier is a new tier id in `fees.ts` whatever the market cap. The legs are still the `STD_*` numbers, so §15.1's *"byte-identical to the Solana tiers' legs"* survives. ⚠️ **COST 3:** the keeper's `large_cap` flip becomes **conditional** — it must not change what a 404 charges — a keeper-process change on top of the program change. The question as it stood: (§15.1) Reusing `dex_standard` means a 404 above it resolves to `dex_large` — 30 bps total, creator **5** instead of 50 — which contradicts "1.3% total, the same on Solana and on EVM… all set at token creation" | **the founder picks, and the answers cost differently.** (a) the 404 follows the cliff: the reuse stands, but "1.3% on both chains" holds only below $15M and the disclosure must say so; (b) the 404 is cap-invariant: it needs its **own Solana tier**, so "no new Solana tier at all" is false and it is a `sigma-dex` change, because the program derives the split from `Pool.large_cap` with no 404 exemption. **Silence ships (a) by accident** |
| ~~**D25**~~ | **☑️ CLOSED 2026-10-10 — THE HOUSE PRECEDENT: a server-side draw from `crypto.getRandomValues`, no proof, no verifiability.** *Founder:* **"the roller rolls, gets what they get."** The 404 roll follows `src/lib/diamonds/vault.ts` exactly — a weighted draw from the platform CSPRNG, called from a server route inside the debiting transaction and settled on chain with nothing for a roller to verify. **No commit–reveal, no future-slot hash, no VRF**; §18.3's *(reserve, salt)* commitment stays scoped to the auction's hidden reserve. ⚠️ **The accepted cost, stated plainly because the traits carry market value:** an unverifiable house draw means Sigma *could* choose a roller's outcome and nothing on chain would show it. That is accepted on the same footing as D29's transfer bypass and D30's thin pool — a known trade taken deliberately — and **the product copy must not claim provable fairness**; `src/app/audit/findings.ts:1423` is the precedent for recording such a draw rather than implying otherwise. **The one hard constraint is N60:** the draw may not be a release followed by a deposit, since that dips the vault's count below the `0.2 N` floor mid-transaction — it must be a single conserving exchange. **What it draws FROM is D39.** The question as it stood: There is no VRF, Switchboard, entropy or shuffle primitive anywhere in this repo | **a commitment at `request_roll` plus a value the caller cannot predict or choose at that moment** (a future slot/block hash), resolved in `settle_roll`. Weak against a proposer who is also the roller, adequate against everyone else — and a trait lottery is only as fair as its source, which the product copy must not overstate. The alternative, an off-chain drawn-and-signed outcome, puts Sigma in the loop of every roll. ⚠️ **PRIOR ART, found 2026-10-10 and not previously cited here: the product already does exactly that, and an audit finding accepts it.** The diamonds vault's roll draws its outcome in TypeScript — `scanResult()` in `src/lib/diamonds/vault.ts`, a weighted draw over published odds (2% gold / 10% blue / 38% green / 50% nothing) fed by `secureUnitInterval()`, which pulls a `Uint32` from the platform CSPRNG (`crypto.getRandomValues`). Its only caller is the **server** route `src/app/api/diamonds/vault/scan/route.ts:198`, inside the debiting transaction, so it is the house RNG and not a client draw; `src/app/audit/findings.ts:1423` records the finding raised when it used `Math.random()` and the disposition that replaced it. **So "Sigma in the loop" is the established pattern, not a hypothetical.** Two things make the 404 roll a harder case than diamonds even so, and D25 must answer them rather than inherit past them: diamonds draws from a **house-owned** supply against **published** odds, whereas a roll draws an NFT whose **traits carry market value** (§21.6 makes the pool-locked traits reachable *only* through rolls), so a house draw means Sigma picks which trait a roller gets; and whatever shape is chosen must satisfy **N60** — the draw cannot be implemented as a release followed by a deposit, because that dips the vault's NFT count below the `0.2 N` floor mid-transaction (R19n). **D25 stays OPEN** — this records the precedent, it does not choose |
| ~~**D16**~~ | **☑️ CLOSED 2026-10-10 — STATE PERMANENCE AS SUBJECT TO IT, and SEPARATE the authority rather than burn it. The “burn it once the suite is green” recommendation is WITHDRAWN.** Three corrections make this the answer. **(1) The row's premise is dead.** It opens *"Under E2 that key also controls every holder's escrowed stack"* — D9 closed as **E1**, so there is no escrow vault and the key controls **the gate, never the property**: replacing the limiter's bytecode can end the wall, invert it into a refusal, or move a row's window state, but it cannot move a token, because under E1 it holds no vault, has authority over no token account and signs no transfer. **(2) Permanence depends on THREE bytecodes, not one.** Under E1 *the venue meters the sale*, so the wall is only as permanent as `sigma-404-limiter` **plus** `sigma_launchpad` and `sigma_dex`, whose sell paths call it — both deployed, both live on devnet, both carrying a live upgrade authority. **(3) Burning is the wrong instrument for a gate.** A burned authority cannot be used to **fix** a wall that is refusing honest sellers, and `docs/KEY-MIGRATION.md` records what terminal authority costs: the six original devnet programs *"can never be upgraded"*, with 207.53 devnet SOL permanently inaccessible. So: **separate** config from upgrade authority on all three, following the precedent `docs/ops-secrets.md` records for `sigma_marketing` (separated) against `sigma_launchpad` and `sigma_dex` (one key doing both), and keep the upgrade key on a keeper rather than the deploy wallet — which `863b00b7` has already done for two of the three. ⚠️ **COST, and the document gives up its strongest sentence to pay it:** “permanent” now means **permanent in the deployed bytecode of three programs whose keys a keeper holds**, not permanent in the arithmetic — so R2's permanence, R8n and R12 are assertions about that bytecode, and the honest form is the one this document now carries. On EVM the equivalent is **not** *“the escrow must be non-proxied and ownerless”* (there is no EVM escrow under E1) but that **the limiter contract itself be non-proxied and ownerless**, which forecloses the same fix on that chain. The question as it stood: Under E2 that key also controls every holder's escrowed stack, and `docs/ops-secrets.md:130-136` records a live, unburned authority on all six deployed Sigma programs | **burn it once the suite is green**, recorded in `docs/KEY-MIGRATION.md`. Until then this document claims permanence *subject to the upgrade authority* — the honest form rather than the strong one. On EVM the equivalent is non-negotiable: the escrow must be non-proxied and ownerless |
| **D12** | **the composition defect**, unaffected by revision 3: a 404+Bagwork or 404+Gold launch puts the limiter's vault inside another contract's **holder** accounting — Bagwork would cap the whole vault at 20% per 24 h, disqualify it past 5%, and tax every release (§9.0) | **refuse the composition at `initialize`, now** — and treat a counterparty introduction in Bagwork and Gold as its own later round, because it changes two programs, one deployed. **This is the only refusal `initialize` has left** (§9.1.3) |
| **D13** | `DUST_UNITS` — the stack size below which the remainder leaves in one movement (§4.7) | **one whole token**: `1e6` on Solana, `1e18` on EVM. The clause itself is not optional — revision 3 makes it **the design's only termination guarantee** (§4.8) |
| ~~**D14**~~ | **☑️ ANSWERED by §21.1's split (revision 7), not by a purchase.** The vault's and the pool's token sides are allocated **at creation out of the same 1e9** — 0.5 N public / 0.3 N vault (3e8) / 0.2 N pool-locked whose 2e8 *is* the pool's side — which is exactly why total supply stays at the deployed `TOTAL_SUPPLY = 1e9` and the 404 needs no launchpad change. §21.3 also gives every 404 its own automatic AMM, so the "no market of its own" objection is gone. **Do not fund the vault by market purchase:** then the 0.3 N / 0.2 N reservations never exist, the pool's 2e8 has no source, and R19n cannot be established at launch. ~~WAS: a creator- or treasury-funded deposit, bought on the launch's own venue; a carve-out of the curve's constants changes a deployed program.~~ |
| **D0** | "404" = Sigma's NFT→token swap path, or literal ERC-404 hybrid semantics? | assumed the **swap path**. If literal ERC-404, the limiter's rule is unchanged and the swap spec gains two clauses |
| **D3** | is scope permanent through a full release? (R11) | **permanent** — and after revision 3 the word carries its full weight: a row never stops being consulted. The alternative lets a wallet wash the taint by releasing and re-crediting |
| **D4** | **E1 only:** does scope propagate to a transfer's receiver? (§4.5) | **no** — it changes timing inside a day, never the daily rate, and it makes every gift recipient a limited wallet. Moot under E2 |
| **D10** | Ethereum mainnet in the database — `TokenLaunch`'s two-value CHECK constraints make a mainnet launch unrepresentable (§9.5.5) | **a migration, therefore the founder's explicit ask** (`CLAUDE.md`). The doc column has landed; the DB row cannot |
| **D11** | **E2 only:** a fee-bearing mint (a 404 launch that is also Bagwork) — credit what arrived, or refuse the mint? (§3.1, N37) | **credit what arrived** (`docs/TOKEN_CONTRACTS_SPEC.md` §10c.3), which §3.1 now specifies as a bracketed read. Note D12 may refuse that composition outright, in which case this is moot |
| ~~**D6**~~ | **☑️ CLOSED (revision 2) — supply is fixed by the launchpad; the swap cannot mint.** Recorded here because the closure lived only in §13's prose. This is also what closes the `mint/release` fork in `GAP_404_ESCROW`'s wording: the 404 **releases** from the fixed 1e9, it never mints on deposit (§20.1, §21.1) |
| ~~**D7**~~ | **☑️ CLOSED (revision 2) — standalone, not in-token.** Row added revision 7; the closure was prose-only |
| ~~**D8**~~ | **☑️ CLOSED (revision 2).** Row added revision 7; the closure was prose-only |
| ~~**D26a**~~ | **☑️ CLOSED by §21.1 — the peg's denominator is the whole billion over the whole collection**, not the vaulted half. Row added revision 7; the closure was prose-only |
| ~~**D38**~~ | **☑️ CLOSED 2026-10-10 — PRE-FIXED TOKEN, art disclosed by metadata flip, no draw.** *Founder:* **"the winner's particular NFT is fixed before the auction, art disclosed by metadata flip, no draw. That keeps the auction clear of D25 entirely and leaves the randomness where §16.4 already put it: the roll."** So bidders bid on a **known token id with unknown art**, which is what makes the blind reveal meaningful, and **D25 does not reach the auction** — the one place in this design that needs a randomness source stays the roll. ➕ **One consequence for N62's earmark:** since the token is pre-fixed, the arming earmark must name **which token ids** rather than only how many, or a creator could substitute different tokens between arming and settlement and hand the winner something the bidders never priced. N62 is sharpened accordingly. The question as it stood: D36 settles that the auction sells an NFT and that the winner's claim vests at the reveal (§18.3). It does **not** settle whether the winner's particular token is fixed beforehand — art disclosed by an ordinary metadata flip — or **assigned at the reveal**, which makes it a draw | **the founder picks**, and the stakes are concrete: a pre-fixed token needs nothing new, while assignment at reveal is **D25's problem in a second place** — no on-chain randomness primitive exists, and the house precedent is the server-side CSPRNG `src/lib/diamonds/vault.ts` already uses. Recommended: **pre-fixed token, art revealed by metadata flip**, keeping the auction clear of D25 and leaving the draw where §16.4 already put it — the roll |
| ~~**D37**~~ | **☑️ CLOSED 2026-10-10 — 90 DAYS, matching `STALL_PERIOD_SECONDS`.** *Founder:* **"D37 closes at 90 days, matching STALL_PERIOD_SECONDS."** So R27's predicate is concrete: **the pool fires when `publicMinted == 0.5 N` or 90 days after the mint opens, whichever comes first** — permissionless on both arms, no authority. The number is deliberately **not new**: `programs/sigma-launchpad/src/constants.rs:226` already carries `STALL_PERIOD_SECONDS = 90 * 24 * 60 * 60` for the same hazard in the same codebase (*"a bucket whose only exit is a threshold most launches never cross is a permanent loss"*, `lib.rs:3275`), so a 404 inherits a period the launchpad already reasons about rather than introducing a second one to keep in sync. **Its cost, stated:** the escrowed floor can sit for up to 90 days on a mint that never completes, and `earliestReleaseAt` is an independent creation-time constant — a creator may set it earlier, in which case released inventory sits as available-but-unpullable until tokens exist to pull it with (§21.8's mechanism 1). The question as it stood: R27 makes the deadline mandatory because the \$20,000 floor is only 40% of a mint-out, so the 40–99% band — the ordinary outcome — would otherwise strand: floor cleared so no refund, mint incomplete so no pool. The length is the one free parameter and it trades two ways: too short and a slow-but-real mint gets a shallow pool against a partial float; too long and holders wait with a peg but no venue | **the founder picks**, and the repo's own precedent is **90 days** (`STALL_PERIOD_SECONDS`, `programs/sigma-launchpad/src/constants.rs:226`), chosen for the same hazard — *"a bucket whose only exit is a threshold most launches never cross is a permanent loss"* (`lib.rs:3275`). Recommended: **90 days**, for consistency with the stall period already shipped rather than a new number |
| ~~**D36**~~ | **☑️ CLOSED 2026-10-10 — NFT-ONLY. The auction sells the NFT itself, never token supply.** *Founder:* **"the reveal is the art-project reveal: the NFT is the reveal, the winner's claim is on the NFT from the moment of reveal, and the credit row arrives only when they peg in, which is the swap path the wall was always meant to meter. R1's iff never fires at settlement because the winner holds an NFT and no tokens."** So §18.4's *"or the token supply"* choice is **withdrawn**, which also removes the R19n break a token settlement would have caused (no source in §21.1's split, and `NFTs(vault)` not growing while `tokens(pool)` stays 2e8). **This closes D19 as well — see its row.** The question as it stood: §18.4 offers *"the NFT, or the token supply — a creation-time choice per auction"*, but §21.1's split allocates no raw tokens to an auction and A7 makes the 1:1 public/vault mint mandatory with no toggle, so a token settlement has no source and cannot establish R19n at launch (the same failure §21.1 names refusing a market-funded vault under D14). §21.4 independently reads the auction as the NFT **mint** mechanism. Separately, §18's second auction is a path from the 0.3 N lot to circulation that is nowhere subordinated to R18's date gate or R19n's count cap — which is what makes §21.8's mechanism 1 a cap rather than a pace | **OPEN, and it BLOCKS D19** — D19's gap is conditional on exactly this subject, so answer D36 first: if the token subject is dead, D19 shrinks to the second auction's NFT lot and is a far smaller question. **Recommended answer, revised 2026-10-10 after a prep pass killed the first version.** The first version read *"NFT-only settlement, routed through the release path so it inherits the gate and the cap"* and was wrong in three ways, each of which would have been built: <br><br> **(i) The release path cannot deliver to anybody.** §17.1 is explicit — *"the creator's release does **not** put tokens or NFTs into anyone's hands — it moves a tranche from locked to available as inventory"* — and its state machine's only exit from that middle state is *"a user swaps in and pulls one"*. It is a **supply mechanic with no recipient**, which is also why §14 item 4's auction build list names a reserve, a reveal deadline, void-and-refund and bid escrow but **no delivery instruction**. Routed that way, a winner who has already paid holds no claim on any particular NFT: anyone can pull the just-released inventory by swapping in a slice, and the winner would have to pay a slice per NFT **on top of the bid**. So settle through a **release-with-recipient variant** that moves the lot from *locked* straight to the winning bidder in the settling transaction — reusing R18's signer and date gate and N59's count check, consuming the same allowance, and bypassing the released-but-unpulled state and the swap pull entirely. Make the winner **claim** rather than be pushed to, per §14 item 2's pull-not-push pattern. <br><br> **(ii) Both inherited gates must be checked at ARM time, not at settlement.** Nothing in §18 forbids arming slot 2 before `earliestReleaseAt` (*"fires when the creator chooses"*), and N46 permits the entire 3e8 in a single tranche, so a plain R18 release between arming and settlement can drain the allowance from under a live auction. Refuse at arming on both counts, by name, and **earmark** the lot out of the allowance at arming, restoring it if the auction voids. An arm-time refusal must **not** spend the slot — R20's *"a voided auction slot is spent"* applies to a voided live auction, not to a refused arming. <br><br> **(iii) D23 must widen, or bids strand for ever.** D23's void-and-refund is keyed **solely** to a missed reveal, so a correctly and punctually revealed auction whose settlement reverts on the date gate or the count floor leaves the slot unvoided, R20 unreached, and the escrowed bids with **neither a settle path nor a refund path** — nobody at fault and no fallback callable by anyone. That is precisely the hazard `sigma-launchpad` states as a standing rule (*"a bucket whose only exit is a threshold most launches never cross is a permanent loss"*). Widen D23 to: **any settlement that cannot complete by the deadline, for any reason, voids the slot and refunds every bid.** <br><br> The **NFT-only** half of the answer survived unchanged — a dedicated test found nothing in the fee paths, the peg, the royalty, the dashboard, the wall's scope or any rule or test row that depends on an auction paying out tokens. Pinned by **N62** |
| ~~**D40**~~ | **☑️ CLOSED 2026-10-10 — YES, the 1.3% applies.** *Founder:* **"the 1.3% applies to Path 2 NFT sales, same as every other trade on the platform. The creator's royalty stacks on top, up to 5%. The §15 dash was an omission, not an intended royalty-only answer."** So Path 2 totals **6.3%** like Path 1, R25's split governs it, and §15.5's no-LP flip question applies to it as to every other leg. ➕ **Propagated, because the close moves live arithmetic (item 9):** §21.5's below-peg band goes from `2r + 1.3%` to **`2r + 2.6%`** (12.6% at the cap, and 2.6% rather than 1.3% at a zero royalty) because that loop *ends* on a Path 2 sale; §21.8's mechanism 2 and §§20/21.7's grinder cycle move with it. **What stays unsettled is incidence — D41**, which is what decides whether the *above*-peg loop also gains the point. The question as it stood: §15's path table gives Path 2 — *the NFT changes hands for real money* — **“— (D28)”** in the 1.3% column, so as written a marketplace sale charges the royalty (up to 5%) and **no platform fee**. That is either the intended answer or a 130 bps omission, and the table does not say which. **This is the half of D35 that is decidable from §15 alone**, without `gaps.ts` and without the marketplace-wide tiering policy | **the founder picks, and it is cheap either way because nothing is deployed.** (a) **Royalty only** — then say so in the table rather than leaving a dash, and note that a 404 NFT sale is the one path in this design Sigma takes nothing from, which is a deliberate choice worth stating; or (b) **the stack applies** — then Path 2 gains 130 bps, R25's split governs it, and §15.5's no-LP flip question applies to it as it does to the other legs. Split out from D35 because D35's remainder (the aggregated-collection tier, the Big Red routing) reaches past this spec while this does not |
| ~~**D41**~~ | **☑️ CLOSED 2026-10-10 — BOTH. The 1.3% is a transactional tax on every trade, charged on the buy and the sell alike, so there is no incidence question to settle.** *Founder:* **"the arb loops are the product, not a side effect… the peg isn't a defense mechanism — it's the thing that keeps the loops firing, and the loops are the revenue engine. Sigma is a DEX for tokens and a DEX for NFTs, and the 1.3% applies everywhere a trade happens."** ➕ **Two consequences, both propagated.** (1) **It reverses the roll leg's exemption** — §15's Path 4 read *"none — no Sigma leg on this path (decided 2026-10-09)"*, and a roll is a trade; the reversal is load-bearing rather than incidental, because it is what makes this close's own `2r + 3.9%` figure true (Path 4 untaxed gives `2r + 2.6%`). (2) **The band's floor is now the tax, not the royalty:** `r + 3.9%` above and `2r + 3.9%` below — 8.9% and 13.9% at the cap, and **3.9% either way at a zero royalty**, where the peg was once called *"enforced exactly"*. The question as it stood: D40 settles that a marketplace sale carries the stack; it does not say which side pays it, and unlike a pool trade there are **two parties** rather than one trader. §15's only incidence note covers the royalty on Path 1 (*"the royalty comes out of the token proceeds credited to the seller's wallet, so they never pay out of pocket"*) and says nothing about Path 2's stack | **the founder picks, and it is arithmetic rather than bookkeeping.** The **above-peg** arbitrage loop begins with a marketplace **buy**, so: if the stack is **buyer-borne**, that loop costs `r + 3.9%` (**8.9%** at the cap) and the peg's upper band widens by a further 1.3 points; if **seller-borne**, the arb does not pay it on that leg and the loop stays `r + 2.6%` (**7.6%**). The below-peg loop is unaffected either way, because the arb is the seller there and bears the charge under both answers. Recommended: **seller-borne**, matching Path 1's royalty incidence — one rule for "the party receiving the proceeds pays out of them" is easier to state in product copy and keeps the upper band tighter, which is the side D30's thin pool leans on |
| ~~**D39**~~ | **☑️ CLOSED 2026-10-10 as (a) — THE WHOLE VAULT. One undivided inventory: the draw reaches every NFT the vault holds, the pool-locked `0.2 N` included.** *Founder:* **"the 'same 20% doing two jobs' paragraph stays; striking it would cost more than the draw-pool change is worth."** The document as written is correct, §21.6's *"same 20% of the collection doing two jobs"* stands, and **no label partitions the vault** — the `0.2 N` is a **quota, not a cohort**, so which ids sit behind the pool rotates with every roll. ⚠️ **COST 1, the one that needs code: (b) would have floored the pool's backing STRUCTURALLY, and (a) turns that floor into a check somebody has to write.** Under (b) an above-floor draw pool simply empties. Under (a) the draw reaches into the `0.2 N`, and **N59 scopes the floor to “cumulative releases”** — but a release is not the only way an NFT leaves, because Path 4 (tokens in, NFT out) takes one too. So the floor must be asserted on **every egress path**, `settle_roll` included, or §21.5's below-peg loop — the revenue engine — walks the count under `0.2 N` one cycle at a time. **N64** pins it. ⚠️ **COST 2, a trust cost:** (a) × D25 means the unverifiable house draw now ranges over the rares the pool's backing sits on, so Sigma *could* hand a roller a pool-locked rare and nothing on chain would show it. Accepted on the same footing as D29's bypass, D30's thin pool and D25's own draw — and the product copy still must not claim provable fairness. ⚠️ **COST 3:** because the quota is not a cohort, §17.1's *"the `0.2 N` pool-locked NFTs never leave *locked*"* and §21.8 mechanism 1's *"the 0.2 N behind the pool never leaves at all"* are true of the **quantity** and false of **any particular NFT**; both are in §13a's work list. The question as it stood: D25's close describes the pool as *"whatever's in the vault above the floor — the 0.3 N releasable plus whatever's been cashed back in"*, which **excludes the pool-locked 0.2 N**. §§21.2 and 21.6 say the opposite and treat it as a feature: a roll conserves the count, *"which is why the traits of pool-locked NFTs stay reachable without the accounting breaking"*, and *"the 0.2 N NFTs whose slices fund the pool stay in the vault as **rollable inventory**, so the pool's backing and the trait lottery are the **same** 20% of the collection doing two jobs… the neatest part of this revision"* | **the founder picks — a PRODUCT choice, not an accounting one.** Both readings are safe: a roll conserves the vault's count either way, so R19n, N59 and N60 hold under both. What differs is **which traits a roller can ever reach**. (a) **Whole vault** (the document as written): the rarest traits are reachable even if they sit in the pool-locked 20%, and no labelling is needed — which is what the count-not-label argument buys. (b) **Above the floor only** (D25's phrasing): the 0.2 N becomes unreachable inventory, and the draw must identify *which* NFTs are the floor's — reintroducing the per-NFT label R19n says cannot carry the invariant, though it can serve a draw pool. **If (b) wins, §21.6's "same 20% doing two jobs" paragraph must be struck**: it is load-bearing prose, not decoration. Both readings agree on the remainder — NFTs pegged back in by holders land in the vault and are rollable. ➕ **FOUNDER'S LEAN, 2026-10-10 — open, but not evenly open:** *"the 'same 20% doing two jobs' paragraph stays; striking it would cost more than the draw-pool change is worth."* So **(a) is the standing default** and the document as written is correct until someone argues (b) past that paragraph. Anyone picking (b) therefore owes two things rather than one: the label mechanism for the draw pool, and a reason the lost product property is worth less than what (b) buys |
| ~~**D35**~~ | **☑️ CLOSED 2026-10-10 — the NFT fee model is a tier pair in `src/lib/launchpad/fees.ts`, on the SAME launched-with-us axis the token side already has.** The gap demands a rate *"never a constant in the marketplace code"*, *"split by launched-with-us vs aggregated"* — and **that axis already exists in `FEE_TIERS` as the `nonplatform` stage**: `nonplatform_solana` (70 bps, `creator 0 / referral 20 / house 50 / lp 0`) and `nonplatform_evm` (50 bps, `creator 0 / referral 10 / house 40 / lp 0`), beside the platform tiers `bonding`, `bonding_evm`, `dex_standard`, `dex_evm`. So the NFT side needs **no new policy, only the same policy applied to a second asset class**: a **platform NFT** rate of **100 bps, all of it Sigma's** — `creator 0 / lp 0 / house 100` — ***(corrected 2026-10-10: this close first read "130 bps — `creator 50 / lp 0 / house 80`", R25's split under D28's no-LP rule; later the same day the founder set the basic NFT fee to 1% as a deliberate NFT-side exception, "pure Sigma revenue" with no creator leg in the fee because the creator is paid through the royalty. `SigmaBasicNFT.SIGMA_TRADE_FEE_BPS` and `sigma_nft_royalty::SIGMA_TRADE_FEE_BPS` are both 100. The 404's own Path 2 stays at 130 under D40/D41 — two products, two figures, never one.)*** — and an **aggregated NFT** rate at the existing non-platform figures, `creator 0` because the collection is not ours. The royalty rides on top in both cases (D18). ➕ **Big Red's routing is DEFERRED, and safely rather than conveniently:** Big Red routes *the creator's fee stream*, and on an aggregated sale the creator leg is **zero** — nothing to route. On a 404 sale the leg exists, but whether Big Red accepts an NFT-sourced creator fee is a question about **Big Red's own contract**, and `CLAUDE.md` requires it to work on every pool, not every asset class. ⚠️ **COST:** an aggregated NFT sale pays Sigma 50–70 bps where a 404's pays 130 — the launched-with-us incentive applied to NFTs, so **Sigma earns least on the volume it does not originate** and the marketplace has no single headline rate. And the gap's own justification for those figures (*"Sigma is routing someone else's pair, not running the venue"*) **does not transfer**: on an aggregated NFT sale Sigma *is* the venue. The figures are adopted for consistency with the token side, not because the reason carries. The question as it stood: `GAP_NFT_FEE_MODEL`, the one question on this list that comes from the repo rather than from a founder message** (§20.1) — and it had **no row at all** until revision 7, an open decision missing from the list of open decisions, referenced once in prose | **OPEN — and §20.1 narrows it to its last clause, which is the wrong question to answer.** ➕ **Scoped 2026-10-10.** `GAP_NFT_FEE_MODEL`'s `needs` asks **four** things, and §20.1 paraphrases only the fourth: *"A marketplace fee tier inside `src/lib/launchpad/fees.ts` (never a constant in the marketplace code), **split by launched-with-us vs aggregated**, plus the creator-royalty split it has to compose with — and a decision on whether Big Red's creator-fee routing applies to an NFT sale as it does to a pool."* Its `reason` carries the fact §20.1 drops: *"CLAUDE.md's fee model is TIERED on whether the asset launched with us, **which is a policy decision nobody has made for NFTs**."* So the lead question is **what the platform fee on an NFT sale IS, and whether it is tiered** — not only where the royalty routes. ➕ **And this document has already taken a position on the 404 half without saying so:** §15's path table gives Path 2 (*the NFT changes hands for real money*) **“— (D28)”** in the 1.3% column, i.e. **royalty up to 5% and no platform fee at all**. If that is intended it is an *answer* to D35 for 404 collections and should be stated as one rather than left as a dash; if it is an omission, Path 2 is under-priced by 130 bps. What stays open either way is the **general** marketplace tier (aggregated collections, where CLAUDE.md's launched-with-us axis has never been decided for NFTs) and the Big Red routing question — both of which reach beyond this spec. Nothing in §14 is blocked on it |

---

## 13a. What the closes forced — ☑️ WORKED THROUGH 2026-10-10

Every decision in §13 is closed, and **this list is now exhausted**: each item
below was checked against the tree and applied in the order the dependencies
required — D16's §9.1.6 items first, because anything written against that
subsection before its correction inherits a custody model that no longer exists;
D35's gate numbers last, because `verify-fee-invariants`' literal has to be read
at the moment of editing.

**Three items turned out to be defects in the document rather than
restatements**, which is why the order mattered:

- **§16.2 reasoned from a RETIRED RULE.** Its *"the royalty must sit on the entry
  leg for ever"* bullet rested on **R15**, which §20.5 struck with D9's close as
  a rule *"written about an escrow vault that no longer exists on this path"*.
  The constraint that survives needs no appeal to it: the limiter never touches
  the royalty — it meters, and the swap charges.
- **A CROSS-CONTRACT INVARIANT, and it is a note rather than a defect in either
  contract.** The 404 is the first launch kind whose creator leg differs in
  **size** (50 gross) rather than in destination, so any fee-waiver logic that
  divides by a **compiled** creator leg miscalculates on a 404 by 20 bps.
  `SigmaBondingCurve`'s Golden Hour waiver does exactly that, and was correct for
  every kind that existed when it was written. **Recorded as §10.5.** An earlier
  version of this pass wrote it as a 404 rule (R29) and test name (N65); both
  were out of scope — Golden Hour is a separate contract and this document does
  not legislate its internals — and both are withdrawn. The composition question
  belongs to **D12**, which already holds the Solana instance of the same shape.
- **§15.3 said the non-vacuity gate fails SILENTLY. It does not.** `check`
  increments `failures` and prints `FAIL`; the script exits 1. Corrected,
  because "silent" would justify a different fix.

**What was applied, by close.** The six closes themselves; the five statements
they directly falsified (R21's roll-leg exemption, D20, §16.1's two sites,
§15.1's cliff note); §9.1.6 rewritten out of E2 vocabulary with N35 dropped from
its bytecode-assertion list and the limiter/venue key distinction stated; R8n's
*"until it is burned"*; the attack-surface row; §17.1's state machine and its
second exit from *locked*; §21.8 mechanism 1's quota language; R19n's count
framing; §19.4's panel; §15.2's launch-kinds invariant plus the tier-id count;
§15.3 item 1's per-leg basis; §16.2; N52's four-row matrix; §14 item 3's ordering;
the front cross-reference row; §15.1's two NFT rows; and §15.3 item 3.

**The original list follows, as the record of what was derived.**

**From D39 (the draw reaches the whole vault).** §17.1's *"the `0.2 N`
pool-locked NFTs never leave *locked*"* and §21.8 mechanism 1's *"the 0.2 N
behind the pool never leaves at all"* are true of the **quantity** and false of
any particular NFT — restate both as quota language. §17.1's state machine gains
a second exit from *locked*, because a Path 4 pull can take a locked id. R19n and
N60's *"one NFT in, one out"* is a count statement and should say so. And
§19.4's panel must not imply the pool-locked NFTs are a separate, unreachable
holding.

**From D35 (the NFT tier pair).** §20.1's one-clause paraphrase of
`GAP_NFT_FEE_MODEL` should carry all four parts of its `needs`. §15.1's stack
table gains the two NFT rows. §15.2's counted ask (*"two new tier ids — a ninth
and a tenth"*) moves, and so does `verify-fee-invariants`' non-vacuity literal
and its Solana-reachability list — **check the current numbers in the gate before
writing new ones**, because that literal has been wrong in this document before.

**From D16 (three bytecodes, separate not burn).** §9.1.6 is written in E2
vocabulary throughout: its heading, its *"replacement code can both end
enforcement and move the whole vault"*, its *"Under E2 that key also controls
every holder's escrowed stack"*, its EVM escrow clause, and its inclusion of
**N35** (an E2-only row) in the list of bytecode assertions. All need the
gate-only reading. The *"all six deployed Sigma programs"* figure is correct
(`docs/ops-secrets.md` names launchpad, dex, marketing, bagwork, gold,
paperhands) but should say which three the **wall** depends on.

**From D17 / D17a (intended; a kind branch in undeployed contracts).** §15.3's
item 1 should carry the per-leg basis and the D41 multiplier. §15.2's *"the three
launch kinds change only **where** the creator's leg goes, never its size"* needs
checking against `_goldWaived`, which computes its refund from the compiled
`CREATOR_FEE_BPS + REFERRAL_FEE_BPS` over `TRADE_FEE_BPS` rather than from the
resolved split — if that holds, a 404 × Golden Hour interaction needs its own
rule and the Gold-hour label moves. **Verify before writing.**

**From D18 (three incidences).** §16.2's *"the royalty must sit on the entry leg
for ever… the charge can never be moved to the exit later"* is now false twice
over. N52's cell enumerates two paths where §15's table has four.

**From D24 (cap-invariant).** §14 item 3's *"D24 decides whether…"* becomes a
statement. The front cross-reference table's *"the 404 needs no new Solana tier
at all"* row changes verdict **and** reason. §15.2's tier-id count moves again.

**One standing instruction for whoever picks this up.** A fan-out analysis
produced roughly eighty candidate restatements for these six closes, and its own
adversarial pass found misresolving citations in every one of the six proposals
it checked. Everything applied above was re-verified against the tree first, and
three of its items turned out to be document defects rather than restatements.
Treat anything you find beyond this list as a lead, not a finding, and apply
§START HERE item 9's rule to each: the record keeps the old figure, live
arithmetic must not, and do not tune the check toward pessimism. **The one live
instruction that remains** is §15.3 item 3's: read `verify-fee-invariants`'
literal at the moment you edit it, never from this document.

---

## 14. What must exist before "go"

In order, and nothing here is started.

1. **The 404 swap** (D9 is closed — E1, see §20.5). **Its first check is
   `source !== "mock"` on the resolved peg** — §21.1's boxed precondition, taken
   verbatim from `peg.ts`; a swap built on a guessed peg escrows a real NFT
   against a mint that may not exist. The swap does not exist in this repo — no Solana
   program, no Solidity contract, nothing matching `noteSwapCredit` /
   `note_swap_credit` / `swapCredit` anywhere under `programs/`, `contracts/`,
   `src/` or `scripts/`; the only `404` in either contract tree is the number
   `404.2` in a comment at `contracts/evm/SigmaPool.sol:282`. **The limiter and
   the swap are one round** (decision 4): a limiter with no crediting swap
   meters nobody, and a swap that credits without calling the limiter creates
   unlimited wallets silently. Under E2 they are not merely co-dependent but
   co-designed — the swap's credit call *is* the custody transfer.
2. **The 404's NFT side, which does not exist on either chain.** *(Corrected
   2026-10-10: this said `nft` and `collection` "appear **zero** times under
   `programs/`". `programs/sigma-nft-royalty` now exists — but it is a royalty
   SPLITTER for the basic collections, not a minter and not the 404's. The
   claim that survives is the one that matters here: there is still **no Solana
   NFT MINT path** in the tree, because mpl-core is called client-side, and
   nothing under `programs/` touches the 404.)* As the go-list stood: no contract in
   `contracts/evm` can see both an NFT and a fungible token; and **there is no
   Solana NFT mint path at all** — the adapter refuses `read`, `deploy` and
   `mint` there, and the on-chain leg *"needs a program deploy, not just an env
   var."* So §§16–18 are new construction, not extensions:
   the slice accounting (R19), the roll (R17), the inventory vault (§17), and
   the auction with its commitment (§18). `SigmaNFTCollection.sol` is a pattern
   to copy in two places — pull-not-push payouts and a one-way metadata freeze —
   and a warning in a third: **it has no test file, and the gate over it records
   that "emptying SigmaNFTCollection.sol made no gate in the suite fail."**
3. **The fee work, in the only order that cannot misquote the chain** (§15.2):
   **the contract first** — D17a's separately deployed 404 curve/pool pair, or
   per-market fee state on the existing ones — **then** `fees.ts`'s sixth keying
   field and its **two** new tier ids (curve and AMM, both EVM), stated **gross**
   like every other tier with the net/referral split right (50 gross = 40 net +
   10 referral). Then the **deliberate** `verify-fee-invariants` edits, which are
   three and not one: the hardcoded 4/4 non-vacuity count, the `solanaTierIds`
   stage check, and the tier reachability list (§15.3.3). **Never a change to the
   Robinhood numbers**, which the fence forbids. ☑️ **D24 closed: a Solana 404
   needs a cap-invariant tier, so this is no longer a client-side job alone** —
   `fee_split` derives everything from `p.large_cap`, so the program needs a
   per-pool flag that suppresses the `large_cap` branch, appended to `Pool`
   (D24's row for why that satisfies Rule 2). The on-chain edit comes **first**:
   a client tier that promises 130 bps above \$15M while the program charges 30
   is the misquote this ordering exists to prevent.
4. **Commit–reveal, which the repo has never built** (§18.3): a committed
   reserve per auction, a reveal deadline, the void-and-refund fallback (D23),
   and on-chain bid escrow with refunds — plus the UI consequence that the
   existing auction view publishes `reservePrice` and must not, before the
   reveal. There is **no EVM merkle or commitment machinery at all** to lean on.
5. **Put the 404 program inside `programs/`.** `diamonds-settlement` is a
   deployed Anchor program that lives *outside* it, at
   `src/lib/diamonds/onchain/program/programs/diamonds-settlement/`, so every
   gate that enumerates `programs/` misses it — §10.4's whole second half is
   about gates that silently skip. The 404 program goes where the gates look.
6. **The constants — three, down from five.** `CAP_BPS = 2_000`,
   `WINDOW_SECONDS = 86_400`, and `DUST_UNITS` (`1e6` on Solana, `1e18` on EVM;
   D13). **Named so they do not collide with `sigma-bagwork`'s mirrors**, which
   would break that program's existing `verify:test-constants` §4 coverage
   (§10.4). Gone with the lift: `LIFT_MCAP_LAMPORTS`, `LIFT_MCAP_WEI`,
   `LIFT_DWELL`.
7. **Gates and wiring, before any contract lands** (§10.4 is the inventory):
   the `verify-gold.ts:477` tail literal; `verify:rust-units`' `-p` list; a
   third `forge-test.mjs` coverage guard; `verify-caller-accounts`' `IDL_NAMES`;
   the three `Anchor.toml` pin lists; and **the word "cashback" must not appear
   in the limiter's source, comments included** (since 2026-10-11 the sharper
   form: §4c scans every program, contract and client file for it — the kind
   is gone — and the limiter redirects no leg of its own). — ☑️ **one item shorter than
   revision 2**: the 404 section in `verify-quote-registry` §§11/12 is no longer
   needed, because this program never reads a quote descriptor (§9.1.4).
8. **Two disclosures that are not refusals, and must be on the swap surface at
   credit time** — because neither can be refused without refusing the product:
   **(a) the wall is permanent**, and what that means as arithmetic: 20% of the
   remaining stack per 24 h, 42 daily releases to empty 10,000 tokens, 93 for
   a billion, and a partial release costs a full day of allowance (§4.8) — this
   is "the contract holders bought" and the swap is where they buy it; and
   **(b) the escrowed stack is not in the wallet** until released (§9.0, D12).
   One sentence each, at the moment the NFT is swapped.
9. **The limiter's own `initialize` refusals** — D12's composition refusal, plus
   revision 4's divisibility refusal (R19/D21/N45). Formerly described as (N25b, D12):
   a Bagwork or Gold mint, while that composition is unresolved. Revision 2's
   quote-asset and venue refusals are gone with the price read (§6), and the
   launchpad-side `init_quote_config` gate it replaced **could not have been
   keyed** once decision 2 removed the hook.
10. **The dashboard panel** (§19): a tab and a `PerTokenPanel` body, the launch
   row's explicit `select` list, `dashboard/loading.tsx`'s silhouette, the
   on-chain countdown (N47), the three-vault naming, and a 404 case in whatever
   gate covers the badge resolver.
11. **The chain matrix's third column** (decision 5, §9.5) — ☑️ **the table edit
   itself is done** (`docs/TOKEN_CONTRACTS_SPEC.md` §2), **and revision 3
   corrects both the limitation note beside it and the mainnet cell that
   pointed at it**: the "can never lift on a third-party AMM" caveat is gone,
   because nothing lifts and nothing is read.
   What remains: the "both chains" idiom sweep, the deliberate
   `verify-fee-invariants` update if mainnet gets its own fee schedule, and the
   two gates that would *silently* skip mainnet
   (`verify-quote-registry.ts:60`, `verify-badges.ts:53`). D10 for the database
   half.
12. **The falsification bindings** (§11): build the rejected readings once, watch
   **N8, N10 and N19p** fail, throw them away, record it here. The three defects
   this repo has had to retract — a `_ =>` arm with a false message, a
   creator-supplied `stable_decimals`, and a sentence claiming a check that
   named none — were all caught by someone doing this rather than by reading.
   **This document has had to retract three of its own**: §7.2's impossibility
   claim, §8's "arithmetic slip", and revision 2's "the escrowed stack earns no
   reflections" (§9.0) — which is the argument for the discipline rather than
   an embarrassment.
13. **Then the code**: one Rust crate, one Solidity file, one Foundry suite, one
   on-chain suite, one deploy script per chain. On "go".

---

## 15. The fee stack — three layers, 404 only

> **DECIDED 2026-10-09.** Creator **0.5%**, liquidity providers **0.2%**, Sigma
> **0.6%** — **1.3% total, the same on Solana and on EVM** — all three set at
> token creation. **This schedule applies to the 404 contract and to nothing
> else.** No price point, taxation or metric on any other contract moves.

### 15.1 What the repo already says, and the one place this departs

The 1.3% total is the house model, and the legs come **out of** it, never on top
(`docs/TOKEN_CONTRACTS_SPEC.md:11-27`, rule 1: *"The 1.3% is the TOTAL fee;
every leg comes out of it… Sigma's portion is never touched by any contract"*).
Today that total is split **by chain**:

| | creator | LP | Sigma | total | tier id |
|---|---|---|---|---|---|
| Solana (curve) | 50 | 20 | 60 | 130 | `bonding` (`src/lib/launchpad/fees.ts:333-340`) |
| Solana (AMM) | 50 | 20 | 60 | 130 | `dex_standard` (`:450-459`) |
| Robinhood (curve) | **70** | 20 | **40** | 130 | `bonding_evm` (`:382-389`) |
| Robinhood (AMM) | **70** | 20 | **40** | 130 | `dex_evm` (`:426-434`) |
| Solana (AMM, past the **$15M cliff**) | **5** | 20 | **5** | **30** | `dex_large` (`:466-473`) |
| **404, both chains** | **50** | **20** | **60** | **130** | **new — three ids, §15.2; cap-invariant (D24)** |
| **404 NFT sale** (Path 2, platform) | **50** | **0** | **80** | **130** | **new (D35)** — R25's split under D28's no-LP rule: an NFT sale has no pool, so the LP leg routes to Sigma |
| **aggregated NFT sale** (not launched with us) | **0** | **0** | **50** (EVM) / **70** (Solana) | **50 / 70** | **new (D35)** — the existing `nonplatform_evm` / `nonplatform_solana` figures, creator 0 because the collection is not ours |

**So the 404 stack is byte-identical to the Solana tiers' legs**, which inverts
the usual cost of a new product here: every other launch kind needed a Solana
tier *and* an EVM twin, and the 404's Solana numbers already exist.

> **☑️ D24 CLOSED 2026-10-10 AS (b): THE 404 IS CAP-INVARIANT ON BOTH CHAINS —
> 130 bps at every market cap, for the life of the launch.** The analysis below
> is why reusing `dex_standard` could not stand, and it is kept because it is the
> reason: **`dex_standard` is a bounded band, not a schedule**, so a graduated
> 404 above the cliff would have resolved to `dex_large` and charged 30 bps with
> the creator on 5. D41 settles it — the 1.3% is a transactional tax on both
> sides of every trade and the front of this document calls it the revenue
> engine, *"for ever, across both venues"*. A fee that falls by 77% at a
> market-cap threshold is a schedule, not a tax, and it would cut the engine
> exactly at the top. So the 404 needs a **cap-invariant Solana tier**, and
> §15.1's *"all three set at token creation"* stays literally true, which under
> (a) it could not have been.
>
> **⚠️ The analysis, kept as the reason — "no new Solana tier at all" is false,
> and now for every cap rather than only above $15M.** `maxMarketCapUsd =
> DEX_LARGE_TIER_MARKET_CAP_USD` ends it (`fees.ts:457`, `:149`), and past the
> cliff `resolveDexTier` returns **`dex_large`: 30 bps total, creator 5, Sigma
> 5, LP 20** (`:466-473`, routed at `:744-747`). The same cliff exists on chain:
> `fee_split(large_cap, graduated)` (`programs/sigma-dex/src/lib.rs:995`) over
> `LARGE_FEE_BPS 30 / creator 5 / house 5 / lp 20`
> (`programs/sigma-dex/src/constants.rs:111-115`), flipped by a keeper.
> **Measured by calling the real resolver, not read:** a graduated Solana launch
> at $20M returns `dex_large` with `creator: 5`; at $5M it returns
> `dex_standard` with `creator: 50`.
>
> **And Robinhood has no cliff by design** — *"FLAT FOREVER, NO CLIFF … The $15M
> cliff is a Solana-only construct"* (`SigmaBondingCurve.sol:195-204`). So
> reusing the Solana tiers does not give the 404 one schedule on two chains; it
> gives it a cliff on one and a flat rate on the other, which contradicts this
> section's own headline and the decision's *"all set at token creation"*.
> **D24** is the founder's call: either a 404 follows the cliff — and "1.3% on
> both chains" is true only below $15M, which the creator's disclosure must say
> — or a 404 needs a **cap-invariant Solana tier** too, which retracts "no new
> Solana tier at all" and is a `sigma-dex` change, because the program derives
> the split from `Pool.large_cap` with no 404 exemption. **Silence ships the
> first by accident.**

### 15.2 ⚠️ The structural problem: the fee model has no launch-kind axis

`FeeStageInput` accepts exactly five keying fields — `graduated`, `bucket`,
`marketCapUsd`, `chain`, `isPlatformLaunch` (`fees.ts:650-667`) — and
`resolveFeeTier` reads only those. The fee split and Big Red (the contracts
that exist since the 2026-10-11 pivot) change only **how the creator's leg is
divided and where its shares go**, never its size.
**There is no field a 404 launch could set to get a different schedule.**
`FeeTierId` is a closed union of eight ids.

> ⚠️ **AND THE 404 IS THE FIRST KIND TO BREAK THAT INVARIANT — which has a
> consequence outside this contract.** Because no kind ever changed the leg's
> *size*, logic elsewhere was free to divide by the **compiled** creator
> constant rather than the resolved split. A 404's leg is 50 gross (D17), so any
> such calculation is off by 20 bps on a 404. **§10.5 records it as a
> cross-contract note** — not as a rule here, because the contracts that do the
> dividing are not this one's to legislate.

What the 404 needs **in `fees.ts`** is **a sixth keying field** (the launch
kind) and **two new tier ids** — a ninth and a tenth, because there are *two*
EVM platform tiers at 70/20/40 and the §15.1 table prints both: `bonding_evm`
for the curve and `dex_evm` for the AMM. A graduated Robinhood 404 resolves to
`dex_evm`, so one new tier would leave the post-graduation half of the token's
life quoting the plain Robinhood split.

> ☑️ **And the count moved twice on 2026-10-10, so read it here rather than
> above.** **D24** adds a **cap-invariant Solana tier** — a third id — because
> `fee_split` derives every bps from `p.large_cap` and a 404 must not drop to
> `LARGE_FEE_BPS 30` past the cliff. **D35** adds the **NFT pair** — a platform
> NFT tier at 130 (`creator 50 / lp 0 / house 80`, R25 under D28's no-LP rule)
> and an aggregated one at the existing non-platform figures — which is a fifth
> id and a new `FeeStage`, since `nonplatform_*` already exists for tokens and
> the NFT rates cannot reuse a token tier's `stage`. **These edits are no longer
> all client-side:** D24's is a `sigma-dex` append, and it ships **before** the
> client tier, not after.

> **⚠️ RETRACTED — "neither is a contract change" was false, and it was the
> largest error in revision 4.** The EVM leg that actually *pays* is not
> client-side. `fees.ts` says so itself: *"Enforced on chain by
> contracts/evm/SigmaBondingCurve.sol … This table mirrors that contract; it
> does not drive it"* (`fees.ts:378-381`). On Robinhood the split is compiled in
> and enforced — `CREATOR_FEE_BPS = 60`, `TREASURY_FEE_BPS = 40`
> (`SigmaBondingCurve.sol:265`, `:282`), asserted as a four-term sum by the
> constructor (`:627`), applied in the fee routing at `:1708` — and **the AMM
> carries the same five numbers in a second deployed contract**
> (`SigmaPool.sol:139-143`), which *"has no tier mechanism and must not grow
> one"* (`SigmaBondingCurve.sol:199-201`). There is **no per-market fee storage**
> anywhere; the only per-market fee modifier that exists is Gold's
> `isGold[token]` waiver.
>
> **So a Robinhood 404 at 0.5 / 0.2 / 0.6 is a contract change, on two deployed
> contracts, and the new tier ids are only its disclosure.** Two consequences,
> and the second is a trap:
>
> 1. Rule 2 — *"Deployed programs change by APPENDS only"*
>    (`docs/TOKEN_CONTRACTS_SPEC.md:28-30`) — forbids editing those constants in
>    place, and §15's fence forbids moving the Robinhood numbers for any other
>    launch. That leaves exactly two legal shapes, and the choice is the
>    founder's (**D17a**): **(a)** a separately deployed 404 curve/pool pair with
>    its own constants, or **(b)** per-market fee state on the existing
>    contracts, for which `isGold[token]` is the precedent.
> 2. **Until one of those exists, the client tier must NOT be added.** A
>    client-side 404 tier alone would publish creator 0.5 / Sigma 0.6 while the
>    chain pays 0.7 / 0.4 — precisely the defect `verify-fee-invariants` §3
>    exists to catch: *"the program decides, and a UI quoting a different number
>    is lying about the price"*. The disclosure ships **after** the chain, never
>    before.
>
> On Solana the schedule needs no contract work at all — the numbers are already
> what the program charges — which makes the two chains asymmetric in cost as
> well as in content.

**The gross/net trap, because it has bitten this repo before.** The EVM curve's
constants are `TRADE_FEE_BPS = 130`, `CREATOR_FEE_BPS = 60`, `LP_FEE_BPS = 20`,
`REFERRAL_FEE_BPS = 10`, `TREASURY_FEE_BPS = 40`
(`contracts/evm/SigmaBondingCurve.sol:250-285`), and the constructor asserts the
four-term sum (`:627`). **`CREATOR_FEE_BPS = 60` is the NET** — the creator's
70 gross less the 10 the referral may take. So a 404 tier on EVM is
**50 gross = 40 net + 10 referral**, and the four-term sum becomes
40 + 20 + 10 + 60 = 130. Anyone who writes 50 into a net field has given the
creator 60 gross.

> **⚠️ AND THE WARNING ALREADY IN THE CURVE NOW HAS A THIRD EDGE.**
> `SigmaBondingCurve.sol:189-193` says: *"The bare `CREATOR_FEE_LABEL` is still
> the SOLANA constant, so no Robinhood fee disclosure may read it — it would
> understate the creator's share by 10 bps."* With a 404 tier there are **three**
> ways to be wrong instead of two: a Robinhood 404 disclosure must read the
> **404** tier, not `bonding_evm` (overstates the creator by 20 bps) and not the
> bare Solana constant (which happens to be right by coincidence — the worst
> kind of right, because it will stop being right the moment either number
> moves). Four constants files already spell this model three ways and
> `fees.ts` is the fifth (`docs/TOKEN_CONTRACTS_SPEC.md:891-912`); a 404 tier
> makes six.

### 15.3 Three consequences the founder should see stated, not discover

1. **On Robinhood a 404 launch pays the creator 20 bps less and Sigma 20 bps
   more than a plain launch** (0.7 → 0.5 creator, 0.4 → 0.6 Sigma). The trader
   pays the same 1.3% either way. That is a revenue shift between two parties,
   and it is a decision rather than a side effect — **☑️ D17 closed it as
   INTENDED**, by derivation from §15's own *"0.5% on both chains"* rather than
   by a separate utterance. **The basis, stated because the headline understates
   it:** the 20 bps is **per leg of notional**, and D41 makes the 1.3% a
   transactional tax on **both sides of every trade** — so a round trip moves 40
   bps, and the shift compounds with volume rather than with launches. Below the
   \$15M cliff on Solana nothing moves, because the Solana creator is already on
   50 (D24 then makes the 404 cap-invariant, so it stays there).
2. **The launch referral takes a bigger bite of a 404 creator's leg on
   Robinhood.** The referral is 0.1 carved **out of the creator's own cut** —
   *"0.1 of the 0.5 on Solana, 0.1 of the 0.7 on Robinhood"*
   (`docs/TOKEN_CONTRACTS_SPEC.md:11-27`). On a 404 Robinhood launch the leg is
   0.5, so the carve-out is **20% of the creator's leg instead of 14%**. Nothing
   breaks; the creator's disclosure must say 0.4 net, not 0.6.
3. **`verify-fee-invariants.ts` fails BY DESIGN — and not where revision 4
   first said.** It is not only the per-chain `MODEL`: the gate breaks at a
   **hardcoded 4/4 non-vacuity count** (`:167`), at the `solanaTierIds` stage
   check (`:1006-1016`) and at the tier **reachability list** (`:1100`). A
   per-kind branch in the model repairs none of those three — each needs its own
   deliberate edit.
   > ⚠️ **Two corrections, 2026-10-10.** First, *"the non-vacuity count will
   > fail **silently** in the wrong direction"* is **false**: `check` increments
   > `failures` and prints `FAIL`, and the script exits 1 when `failures` is
   > non-zero. It fails **loudly** — better than this passage claimed, and worth
   > correcting because "silent" would justify a different fix. Second, the
   > standing instruction: **read the literal at the moment you edit it, never
   > from this document.** As of 2026-10-10 it is `flagged.length === 4 &&
   > unflagged.length === 4` and `solanaTierIds` lists five ids — `bonding`,
   > `dex_standard`, `dex_large`, `bonding_evm`, `dex_evm` — with everything else
   > falling into `extra` and facing the stage check. Each new tier moves one or
   > both: the 4/4 count by whether that tier carves the referral out of the
   > creator's leg, and `solanaTierIds` by whether it is a Solana platform tier.
   > **Do not compute the new values from the counts printed here** — this
   > document has written that count wrong before, and D24 and D35 both add ids. This is
   `CLAUDE.md`'s fee-split situation (*"it needs updating deliberately rather
   than being read as a break"*), and the edits are **never a change to the
   Robinhood numbers**, which the fence forbids.

### 15.5 ☑️ The LP leg when there is no LP — and why the flip is emergent, not coded

> **DECIDED 2026-10-09.** *"The 1.3% breaks down as 0.5% creator, 0.2% LP, 0.6%
> Sigma. On a leg with no LP, the 0.2% routes to Sigma until liquidity providers
> appear, then it flips to them. The total stays 1.3% either way."*

**The total is invariant and no leg is ever uncollected** — that is the rule
(R25). What moves is one recipient, and the two cases are different in kind:

**(a) A leg with no pool at all — the peg redemption, and a marketplace sale.**
There is no pool and there never will be on that leg, so the 0.2 routes to
**Sigma permanently**. The "until providers appear" clause is vacuous here, and
the split on those legs is effectively **0.5 creator / 0.8 Sigma**.

**(b) A pool trade — where the flip happens by itself.** An AMM fee credited to
the pool is already distributed **pro rata to liquidity share**, so nothing needs
to detect "providers appearing":

- At launch the pool's liquidity is **entirely the protocol's own** — the 200 M
  tokens and the 9 ETH / 180 SOL, locked for ever (§21.1). So 100% of the LP leg
  accrues to the protocol's position, which is Sigma's by another route.
- As outside providers add liquidity, **their share of the fee grows with their
  share of the pool, automatically.** At 10% outside liquidity they take 10% of
  the LP leg.

**So the flip is a consequence of pro-rata accrual, not a condition to code** —
which matters, because a *coded* flip would need a definition of "providers have
appeared" (a boolean? a threshold? LP supply above the protocol's own?) and a
stated behaviour at every boundary. Crediting the leg to the pool has none of
those edges. **The implementation note is therefore: credit the 0.2 to the pool
on pool trades, and to Sigma directly on legs that have no pool** — and the
second case is the only one that needs new routing.

> **☑️ CORRECTED 2026-10-09 — the protocol's share is REVENUE, not
> reinvestment.** *"The 0.2% LP leg routes to Sigma until outside liquidity
> providers step in, then it flips to them. The pool stays exactly as seeded —
> no compounding, no reinvestment of the protocol's position. Sigma collects
> that leg as revenue until providers appear."* This supersedes the compounding
> reading taken earlier the same day, and **R26** carries it.
>
> **The one thing worth keeping from the withdrawn version is the mechanism, not
> the destination: pro-rata still removes the need for a coded flip.** Credit
> the 0.2 by liquidity share and route **the protocol's share to Sigma** instead
> of back into the pool. Then:
>
> - the pool **stays exactly as seeded**, which is the decision;
> - Sigma takes the whole leg while the protocol is the only provider, which is
>   the decision;
> - and outside providers take **their share** the moment they add liquidity,
>   growing with it — so "flips to them" needs **no boolean, no threshold, and no
>   definition of "providers have appeared."**
>
> That matters because the alternative is a condition someone has to specify at
> every boundary: is one outside LP enough? LP supply above the protocol's own?
> And at 10% outside liquidity, do they take 10% of the leg or all of it?
> **Pro-rata answers all three by construction**, and it is the only part of the
> compounding version that was load-bearing.
>
> **⚠️ AND THE COST, STATED: the pool never deepens by itself.** Compounding was
> what closed D30. Without it the pool is 9 ETH / 180 SOL for the life of the
> launch, and §21.4's arithmetic is permanent — a **\\$494** buy moves the price
> 5%, a **\\$2,000** buy moves it 21%. **D30 is reopened**, with two answers left — **and §21.8 closes it on the first of them** (accept the thin pool), so read this paragraph as the reopening record, not as a live question:
> accept the thin pool (coherent — §21.5's arbitrage is what defends the price),
> or send a share of the raise above the floor to the pool. The third option is
> now off the table by decision.
>
> **One carry-over for R24's shape:** Sigma's own 0.2 is quote-denominated on a
> pool trade but **token-denominated on the peg-redemption leg**, which has no
> pool. So Sigma's revenue pot inherits the same two-asset discipline as the
> creator's — two balances, two totals, no conversion.

### 15.4 The fee stack is not the royalty — four numbers, two incidences

The three layers above are charged **per trade at the venue**, exactly as on
every Sigma launch. The royalty of §16 is charged **per exit at the inventory
vault**, and it is a different number with a different bound. Keeping them
distinct is not pedantry: the stack is pinned by a constructor sum and three
gates, and the royalty is a creation-time parameter the creator chooses.

---

## 16. The royalty, and the re-roll loop

> **DECIDED 2026-10-09.** Creator royalty **up to 5%**, set at creation. It
> comes out of the **seller's proceeds on the NFT-into-vault leg** — the buyer
> pays the same total, the creator skims a slice of the exit. **The buy-in leg
> is free**, minus the DEX and swap fee, because the re-roll pitch is the
> product: swap in, roll for a new trait. The royalty is deducted from the token
> amount, **not from the NFT's value**, so the vault's accounting stays clean.

### 16.1 Two numbers, and why they cannot be one

`royaltyBps` is **immutable at creation, bounded `0 ≤ royaltyBps ≤ 500`**, and
charged on **every leg where an NFT crosses the boundary** — the peg redemption
(Path 1), a marketplace sale through Sigma (Path 2) and the roll leg (Path 4),
where it *is* the roll fee. *(Corrected 2026-10-10 by D18's close: this read
"only on the NFT-into-vault leg", which was true of revision 4 and became false
when §21.7 made one number do three jobs. The exclusion that survives is Path 3,
a pure token sale — no NFT crosses, so no royalty fires.)* It is *not* the 0.5% creator layer
of §15's stack, and the reason is arithmetic rather than taste: a 5% cap
applied to a trading leg inside a 1.3% total is incoherent — it would make the
total 5.8% and break the constructor sum. So:

| | number | where it is charged | who sets it |
|---|---|---|---|
| creator trading leg | **50 bps, fixed** | every trade at the venue (§15) | nobody — it is the house model |
| **`royaltyBps`** | **0–500 bps, default 50** | **every NFT-involving leg** — Path 1 the peg redemption, Path 2 a Sigma marketplace sale, Path 4 the roll (where it *is* the fee); **never** Path 3, a pure token sale (D18) | the creator, once, at creation |

The default of 50 bps is what makes the founder's two sentences agree: a creator
who sets nothing pays and earns 0.5% in both places. **D18** records the
ambiguity and this reading.

For scale: Bagwork's comparable bound is **300 bps** (`MAX_TAX_BPS`,
`contracts/evm/SigmaBagworkToken.sol`). The 404's is 500. Two different
contracts, two different bounds — recorded so that nobody "harmonises" them.

### 16.2 ⚠️ WHERE THE DEDUCTION LANDS — the one clause that must not be got wrong

> **The royalty is withheld UPSTREAM of the escrow vault. It is never
> subtracted from the row.**

The swap, in one transaction, sends `slice − royalty` to the escrow vault and
`royalty` to the creator's wallet. §3.1's credit **bracket** then measures what
arrived and credits exactly that. The bracket is *indifferent* to where value
was withheld, because it measures arrival rather than intent — which is why
D11's "credit what arrived" was the right call one revision early.

**The other reading is unrecoverable, and it is the one the founder's phrasing
invites.** If the royalty were subtracted from the row after the transfer —
`escrowed += (after − before) − royalty` — the royalty would sit **inside** the
escrow vault with no row behind it, so `Σ Row.escrowed < vault.amount` by
`royaltyBps` of every swap, for the life of the launch (N33). And it could never
be retrieved: §9.0 states *"There is no sweep in this design, at any authority,
ever"* (N35), and none of §9.1.3's four instructions can pay a creator. The
founder's own clause — *"so the vault's accounting stays clean"* — **is** the
upstream reading; it is the words "credited to the vault" that admit the other
one. Hence R16 below, and N42.

**Three consequences of the same clause:**

- **The royalty cannot live in the limiter at all.** §0: *"Not a tax… no fee
  surface, no reflections, no claim path, no treasury."* The whole fee stack and
  the royalty belong to the 404 swap; the limiter only ever meters.
- **It is a one-way design choice — for the LIMITER's path, and that is a
  narrower claim than this bullet used to make.** A creator wallet on the
  *release* path would fail N18p's closed allowlist (*"nothing else — no venue,
  no oracle, no creator-supplied account"*) and R15 (a release has no `to`
  parameter), so **on the limiter's own path** the royalty cannot move to the
  exit without re-opening the wall's account list.
  > ⚠️ **This bullet read "the royalty must sit on the entry leg FOR EVER … the
  > charge can never be moved to the exit later", and that is now false twice
  > over (corrected 2026-10-10 by D18's close).** First, the royalty already sits
  > on **three** legs rather than one — Path 1, Path 2 and Path 4 (§15's table,
  > §21.7's *"one number does three jobs"*) — so "the entry leg" is not where it
  > lives. Second, R15 is **retired**: §20.5 struck it with D9's close as a rule
  > *"written about an escrow vault that no longer exists on this path"*, so the
  > release path this bullet reasons about is itself gone under E1. What survives
  > is the real constraint: **the limiter never touches the royalty at all** — it
  > meters, and the 404 swap charges — which is the sentence above this one and
  > needs no appeal to a retired rule.
- **The limiter's telemetry records the net.** `swapped_total` is *"provenance,
  monotone"*, and it will hold `slice − royalty`. The creator's royalty is
  invisible to the limiter, so nobody should reconcile a creator's earnings
  against it.

**The two rules compound, and the product arithmetic is worth one line:** a
seller loses `royaltyBps` off the top, and then releases 20% of the remainder
per 24 h (§4.8). At the default that is 0.5% and then a six-week exit on a
10,000-token slice.

### 16.3 The repo's only existing royalty decision WAS zero — this was the first, and is no longer the only one

> ⚠️ **Heading corrected 2026-10-10.** When written, no contract in the tree took
> a royalty position. `SigmaBasicNFT.MAX_ROYALTY_BPS = 500` with an immutable
> `royaltyBps`, and `sigma_nft_royalty::MAX_ROYALTY_BPS` with the same bound,
> are a second recorded decision — made for the **basic** collections, which
> adopted this section's 0–500 range on top of their own 1% fee. The reasoning
> below is unchanged; only "the only" and "the first" stopped being true.

There is **no royalty surface FOR THE 404 anywhere in the contract layer** today *(narrowed 2026-10-10 — it read "anywhere in the CONTRACT LAYER", which `SigmaBasicNFT.royaltyInfo` has since made false; the basic collections declare ERC-2981 but, as their own docblock says, cannot enforce it — the same limit this bullet is about)*: `royalt`
and `2981` returned zero hits across `contracts/` and `programs/` when this was
written — on **both sides of the fork** — *(the hits since 2026-10-10 are the basic
collections', `SigmaBasicNFT` and `sigma-nft-royalty`, not the 404's)* — and the NFT side's recorded decision is
**`sellerFeeBasisPoints: 0` — "creator royalty 0"**. *(Scoped deliberately:
since 2026-10-09 `origin/main` carries a royalty **vocabulary** in TypeScript —
`royaltyPct` / `royaltyUsd`, a planned `royaltyMicroUsd` column, a
`NO_ROYALTY_SOURCE` refusal, and `GAP_ROYALTY`, which prescribes a royalty
"enforced on-chain at fill time rather than trusted at display time", this
section's own thesis in the repo's voice. None of it collects anything, so the
substance is confirmed; "no royalty code in the repo" would now be wrong as a
flat statement, and is right only as scoped here.)*
Two things follow, both worth saying out loud:

1. **⚠️ RETRACTED (revision 5) — the royalty DOES fire on a marketplace sale.**
   This read: *"a swap-leg charge, not a marketplace royalty … it does not fire
   on a secondary NFT sale."* The founder's path 2 is where it *"actually
   earns — the NFT changes hands for real money."* So the royalty has **two**
   incidences (peg redemption and marketplace sale) and **none** on a token
   sale. What survives of the retracted paragraph is the enforcement problem it
   was wrong about the direction of: there is still no EIP-2981 and no royalty
   leg in Sigma's own on-chain market, so **enforcement is new construction and
   reaches only Sigma's surfaces** — §20.4.
2. **It is the repo's first non-zero creator royalty**, against a standing
   zero-royalty decision on the NFT side. That is a deliberate divergence for
   one product, not a reversal of the other — and it belongs in the record so
   the two do not get "reconciled" later by someone who finds the inconsistency.

### 16.4 ⚠️ THE RE-ROLL LOOP — the pitch and the wall are the same sequence

**The founder's product pitch and §4.4's attack row are one sequence described
from two sides.** §4.4 refuses *"a re-base button priced at one NFT: swap,
re-base, sell, repeat"*; §12 lists *"swap another NFT mid-window to re-base"* as
**refused by design**. The pitch is "swap in, roll for a new trait".

**And as the wall stands, a two-step roll is impossible.** The tokens from the
exit leg are in the escrow vault, not the wallet (§9.0); the only way out is a
metered `release` (§4.5); a release pays the caller and nobody else (R15); and
re-crediting resets nothing (R11, D3). Funding a new NFT from the slice you just
deposited would take **42 daily releases** for a 10,000-token slice (§4.8).
Three of the four levers that could change that are closed: E1 reintroduces the
one-hop bypass (§9.0), an exception through R2 is forbidden by R12 (*"no
override, and now no exception either"*), and a local rule change is forbidden
by §0.

**The resolution is the fourth lever, and it is cleaner than any exemption: a
roll never involves tokens at all.**

> **R17 — the roll.** `roll(nft_in) → nft_out` is an **NFT-for-NFT exchange with
> the inventory vault**. **The output is a DRAW, NOT A CHOICE: `nft_out` is not
> an argument, is not nameable by the caller, and is not predictable at signing
> time.** The depositor's NFT enters the vault; the vault resolves one NFT out. **No token moves, no row is
> read or written, no window opens, no cap is consumed, no clock is
> re-anchored — and no royalty is charged, because a roll has no proceeds to
> skim** (D20). The slices cancel: one slice in, one slice out, so the backing
> invariant (§17.3) is untouched by construction.

**Why this is not a bypass, which is the question to ask of any free path next
to a wall.** A roll leaves the wallet holding **an NFT, not tokens** — exactly
what it held before. No value crosses the wall, because the wall meters *tokens
reaching a holder* and a roll delivers none. The tempting wrong version is a
roll funded from the escrow (escrowed tokens → a vault NFT): **that one is a
100%-per-day exit**, because the NFT is freely transferable and sellable on the
NFT market while the wall never saw the tokens. **So the roll must refuse a
token leg in either direction** — NFT in, NFT out, nothing else. N43 is written
to fail against the funded variant.

> **⚠️ AND THAT MAKES THE ROLL TWO INSTRUCTIONS, NOT ONE — revision 4's
> "atomic, in one instruction" is withdrawn.** Revision 4 said the roll was
> atomic and named no rule for *which* NFT comes back, which is the whole
> product ("roll for a new trait"). Both ways of resolving it atomically fail:
>
> - **Caller-named** (`roll(nft_in, nft_out)`) is not a roll, it is a pick — a
>   free floor-for-rare drain of exactly the vested inventory §17 exists to
>   meter, repeatable for the cost of a fee.
> - **Atomically drawn** is grindable: a caller simulates the transaction, sees
>   the outcome, and submits only when it is favourable. The fee brake §16.4
>   relies on never binds, because a losing roll is never sent.
>
> So the roll is **`request_roll`** — which escrows `nft_in` and stores a
> commitment — and **`settle_roll`**, which resolves `nft_out` against it in a
> later slot or block. Nothing about the rule changes: still no token leg, still
> not an outflow, still no royalty. What changes is the instruction count and
> the need for a randomness source.
>
> **And there is no ON-CHAIN randomness primitive in this repo** — no VRF, no
> Switchboard, no orao, no entropy account, nothing, in `programs/` or
> `contracts/`. **But the repo does already answer this question class
> off-chain, and the answer is on the record** — see the prior art noted under
> D25. **D25** is the source: the cheapest
> credible shape is a commitment made at `request_roll` combined with a value
> the caller cannot predict or choose at that moment (a future slot hash or
> block hash), which is weak against a validator or proposer who is also the
> roller and adequate against everyone else — and the honest statement is that
> a trait lottery resolved on chain is only as fair as that source. An off-chain
> drawn-and-signed outcome is the alternative, and it puts Sigma in the loop of
> every roll.

**What it costs the rest of the spec**, stated because revision 3's review
caught exactly this class of omission: `roll` is **two instructions** (§9.1.3
says four), and **N18p's closed allowlist must be extended by name for the roll
path** — the NFT accounts the exchange touches **plus the commitment and
randomness accounts** `settle_roll` reads. As N18p stands (*"nothing else — no
venue, no oracle, no creator-supplied account"*) it admits only the caller-named
roll, which R17 now forbids. N33's vault identity must also be restated to hold
across a roll (the token total does not change, so it holds trivially — but it
must say so).

**One consequence of a free roll, accepted rather than solved:** trait-hunting
is bounded only by the DEX and swap fee. A holder may roll repeatedly until a
rare trait appears, and the fee is the only brake. That is the pitch working as
intended; it is named here so the fee is set with it in mind.

---

## 17. The inventory vault — vested supply, and a creator-released tranche

> ⚠️ **THREE CLAIMS IN THIS HEADER WERE SUPERSEDED BY §§21.1–21.2 — read them
> before implementing anything in §17.** (a) The **creation-time toggle is
> withdrawn**: the 1:1 public/vault mint is mandatory, so the vault is always
> 0.5 N NFTs and the creator chooses nothing. (b) The release is **capped at the
> creator's 0.3 N lot**, not "any amount up to the vaulted balance" — the
> uncapped form drains the pool's backing (R19n, N59). (c) The vault-local
> backing identity is **false by construction** under the split: the vault is
> 0.2 N slices short, and that shortfall is the pool's token side. The rest of
> §17 — the three states, the squeeze, the release's lack of an approval gate —
> survives unchanged.
>
> **DECIDED 2026-10-09 (revision 4, and now partly superseded).** A
> creation-time toggle lets the creator vault **50% of supply** as locked
> inventory. Release is a call the creator makes with a tranche amount — **no
> approval step, no admin gate** — which **reverts before the earliest release
> date** and, after it, admits any amount up to the vaulted balance. The
> vault-minted NFTs **carry their own supply slice**, so every NFT in the vault
> has tokens behind it and the redemption math never breaks. The
> vaulted NFTs are **a vested supply — a supply squeeze to combat market
> volatility** — and they enter circulation only when someone swaps in and pulls
> one.

### 17.1 Three states, because the decision names two different gates

The decision says the vaulted half *"only enters circulation when the creator
actively requests release"* and also that the vaulted NFTs *"only enter
circulation when someone swaps in and pulls one."* Both are true of different
stages, so the inventory has **three** states and a tranche crosses two gates:

```
LOCKED ──(the creator's release call, after earliestReleaseAt)──▶ IN THE VAULT ──(a user swaps in and pulls one)──▶ CIRCULATING
  └─────────────(a Path 4 pull: tokens in, NFT out — no release call)───────────────────▶
```

⚠️ **Rewritten 2026-10-10 by D39's close, and the second arrow is the point.**
This passage said *"only the creator's `0.3 N` lot traverses these gates at all —
the `0.2 N` pool-locked NFTs never leave *locked*"*. **That is true of the
QUANTITY and false of any particular NFT.** D39 closed as the whole vault:
slices are fungible, no id is labelled pool-locked, so the `0.2 N` is a **quota,
not a cohort** — which ids sit behind the pool rotates with every roll, and the
draw reaches all of them (§21.6's *"same 20% doing two jobs"*).

**So the state machine has a second exit from *locked*, and R18's date gate does
not govern it.** A Path 4 pull — tokens in, NFT out — takes an NFT from the vault
with no release call, no creator signature and no `earliestReleaseAt`, and under
D25/N44a its output is a **draw** rather than a choice, so the roller cannot
even aim at a released id. What caps NFTs reaching circulation is therefore the
**`0.2 N` floor** rather than the release gate: the same `0.3 N` ceiling, enforced
at a different door (N64). §17's *"the creator controls how much inventory
exists"* survives only as a claim about **token supply**, which a Path 4 pull
leaves neutral — a slice in for an NFT out.

The creator's release does **not** put tokens or NFTs into anyone's hands — it
moves a tranche from *locked* to *available as inventory*. A unit becomes
circulating only when a holder takes it out through the swap. That is what makes
the phrase "a supply squeeze" exact: the creator controls how much inventory
*exists*, and the market controls how much of it *moves*.

### 17.2 ⚠️ "Permissionless" is the wrong word for the release, and the word matters here

The decision says *"Release is a permissionless call."* In the sense meant —
**no approver, no admin, no multisig, no Sigma in the loop** — that is exactly
right and it is the design. But in this document "permissionless" has meant
**any caller** (it is what revision 3 deleted along with `pokeLift`), and a
genuinely any-caller release would let a stranger dump a creator's locked
inventory into the vault on day one.

**So the precise form is: creator-signed and unapproved.** Two gates, both in
the contract, neither an authority:

1. **The signer must be the launch's creator** — the same check the repo already
   makes for Big Red, where the program re-verifies `market.creator` before
   signing rather than trusting any client (`src/lib/solana/useSigma.ts`
   re-checks and fails with `BIG_RED_NOT_CREATOR`).
2. **`block.timestamp` / `Clock` must be at or after `earliestReleaseAt`**, an
   immutable creation-time field. Before it the call **reverts by its own named
   error**; after it, any amount up to the vaulted balance, in as many tranches
   as the creator likes.

Nobody can approve, veto, accelerate or block a release. That is the
"permissionless" the decision asks for, and naming it *unapproved* keeps this
document's own vocabulary honest (R18).

### 17.3 The backing invariant, and the division that can break it

> **R19 — one NFT, one slice.** Every NFT the inventory vault holds is backed by
> exactly one supply slice, and every slice in the vault backs exactly one NFT.
> A deposit releases one slice; a withdrawal absorbs one. A roll (R17) exchanges
> an NFT for an NFT and moves no slice at all.

⚠️ **SUPERSEDED DENOMINATOR — read §21.2 before implementing from this
subsection.** The derivation below is revision 4's, and its *reasoning* still
holds exactly; only the denominator moved. §21.1 settled the peg as `1e9 / N`
over the whole supply and §21.2 replaced R19 with **R19n**, whose refusal has
two clauses (`1e9 % N == 0` and `N % 10 == 0`). Everything about why a remainder
is intolerable survives unchanged.

`slice = vaultedBaseUnits / collectionSize`. **That division must be exact, and
nothing makes it exact today.** The launch supply is 1e9 tokens — 1e15 base
units at Solana's 6 decimals, 1e27 at EVM's 18 — so a vaulted half is 5e14 /
5e26 base units. A 10,000-item collection divides cleanly (5e10 base units =
50,000 tokens per NFT). A 7,777-item collection does **not**: 5e14 / 7777 leaves
a remainder, and a remainder is a slice with no NFT behind it — the backing
invariant broken at creation, in the direction nobody notices until a redemption
rounds.

**So it is a creation-time refusal, not a rounding rule:** `initialize` requires
`vaultedBaseUnits % collectionSize == 0` and refuses by name otherwise (N45).
The alternative — routing the remainder somewhere — means choosing a somewhere,
and every candidate is a slice of supply with no NFT, which is the thing the
invariant exists to forbid. **D21** records it, and the practical reading for the
product is: **404 collection sizes are powers and multiples that divide the
supply** (10,000 and 100,000 both work; 7,777 does not).

### 17.4 Where the vaulted half comes from — and why it is not a re-split

The launchpad's supply split is `TOTAL_SUPPLY = 1e9`, `CURVE_TOKENS = 793.1M`,
`LP_RESERVED_TOKENS = 206.9M` (`programs/sigma-launchpad/src/constants.rs:12-20`,
mirrored at `contracts/evm/SigmaBondingCurve.sol:288-291`). **A 50% vault cannot
come out of either**: both are constants in a program that is deployed, and
`docs/TOKEN_CONTRACTS_SPEC.md:28-30` (rule 2) allows deployed programs to change
**by appends only**.

So the vaulted half is **funded into the 404 contract**, the same answer D14
gives for the swap's inventory: tokens the creator or treasury deposits, bought
on the launch's own venue. The curve's split is untouched, nothing deployed
changes, and §9.4's "deployed code it touches: none" stays true. **This is also
the only answer under which the 50% is honest** — a "50% of supply" that came
out of `CURVE_TOKENS` would reduce what the curve can sell, which is a different
product.

### 17.5 The limiter does not see any of this

The inventory vault has **no row**, so R1's *"if and only if a swap-credit row
exists"* puts it out of scope: not a wallet, not a counterparty, simply an
address the limiter was never told about. Nor does it need to be a counterparty
— §10.3's set is *"almost vestigial"* under custody for exactly this reason.

**One interaction that does bite, and it is already open:** if the 404 launch is
also a Bagwork or Gold launch, **both** vaults — escrow and inventory — are
ordinary holders to those contracts, so Bagwork would meter the inventory
vault's every movement at 20% per 24 h and disqualify it past 5%. That is D12,
unchanged by this revision and now twice as sharp, because there are two vaults
to introduce rather than one.

### 17.6 What exists to build on: nothing FOR THE 404, on either chain

> ⚠️ **Heading narrowed 2026-10-10.** "Nothing" was true when written. The tree
> now holds two EVM NFT contracts (`SigmaNFTCollection.sol`, and
> `SigmaBasicNFT.sol` adapted from it with ERC-2981) and one Solana program
> (`sigma-nft-royalty`) — all for the **basic** collections. What this section
> says about `SigmaNFTCollection.sol` having no test file stays true of that
> contract; `SigmaBasicNFT` has 24.

Stated because it sets the scale of §17 and §18. **There is no NFT⇄token
accounting in this repo at all** — `nft` and `collection` appear **zero** times
under `programs/`, and no contract in `contracts/evm` can see both an NFT and a
fungible token (`SigmaNFTCollection.sol` imports no ERC-20 and holds no token
address). And **there is no Solana NFT mint path today**: the mint adapter
refuses `read`, `deploy` and `mint` for Solana, and the on-chain leg *"needs a
program deploy, not just an env var."*

The one existing NFT contract is useful as a pattern, not as a base:
`SigmaNFTCollection.sol` is native-ETH-only with exact payment, holds proceeds
as `claimable` entries and pays them **pull, not push** (so one reverting
recipient cannot brick a drop — the shape the inventory vault's creator payouts
should copy), has an immutable `maxSupply`, a one-way `freezeMetadata()`, and a
contract-wide `PLATFORM_MINT_FEE_BPS = 500`. **It also has no test file at all**
— the gate that covers it records that *"emptying SigmaNFTCollection.sol made no
gate in the suite fail"* — so every number in it is unpinned, and a 404
collection must not inherit that.

---

## 18. The blind auction

> **DECIDED 2026-10-09.** An optional blind auction on the initial NFT mint,
> **before the liquidity pool goes live**, with a creation-time choice whether it
> applies to **the first half of the mint only**. The creator sets a **minimum
> bid floor at creation** — **the public never sees it** — and bids below it are
> rejected; the highest valid bid wins the NFT or the token supply, whichever
> the auction is for. **The second auction's opening price is a creation-time
> constant stored in the contract — no live pricing read, no oracle, no venue
> account** (decided 2026-10-09, second message).

### 18.1 Two hidden reserves, one mechanism

The first auction's **minimum bid floor** and the second auction's **opening
price** are the same kind of object: a number the creator fixes at creation that
the public must not see until it binds. They get **one mechanism with two
instances**, not two mechanisms — which is the whole of §18.3.

### 18.2 ⚠️ The creation-time constant was the only implementable option, and the repo proves it

Revision 4 was going to put four candidates to the founder for "the live market
floor". It does not need to: **an NFT collection's floor price is not an
on-chain fact in this repo, and no small addition makes it one.** Four
independent facts:

1. **No contract or program stores a floor, a lowest ask or a last sale.** Every
   such identifier in the repo is TypeScript.
2. **The only real on-chain NFT marketplace has no collection-level anything.**
   It is `diamonds-settlement` — a deployed ninth Anchor program that lives
   *outside* `programs/`, at
   `src/lib/diamonds/onchain/program/programs/diamonds-settlement/` — and its
   `Listing` PDA is `{asset_id, seller, price_lamports, created_at, bump}` with
   **no collection field**. Its own comment says `lifetime_listings` is
   *"telemetry only… NOT the active-listing count."* There is no account a
   program could read to learn a floor.
3. **The floor the app shows is a JavaScript `Math.min` over a full
   program-account scan, cached 30 seconds** (`src/lib/diamonds/onchain/market.ts`,
   fed by a `getProgramAccounts` scan plus an off-chain DAS resolve). A contract
   cannot perform that reduction.
4. **Solana NFTs here are compressed by construction**, so even *ownership* is a
   merkle leaf proven by a **client-supplied proof** in `remaining_accounts`.
   Price is strictly worse: there is no proof construct for it at all.

**So the decision is forced, not merely convenient** — and it keeps revision 3's
deletion intact: the 404 contract now reads no price anywhere, on any path, for
any purpose.

**What it costs, stated plainly because it is a real weakening.** The founder's
earlier framing was that the second auction *"opens at the live market floor at
that moment… it starts at the floor and can only go up,"* so it *"can't undercut
the community."* With a stored constant:

- **The creator's timing incentive survives completely** — they still choose
  *when* to fire the second auction, so "time it when the floor is high, collect
  the premium, buy back tokens" works exactly as described.
- **"Can only go up" still holds**, from the stored reserve rather than from the
  market: no bid below it can win.
- **But "can't undercut the community" becomes a property of the creator's
  choice at creation, not of a mechanism.** If the market has risen since
  creation, the reserve may sit below the community's floor; if it has fallen,
  above it. Nothing on chain notices either way. That is the honest statement,
  and it is the same shape of accepted drift Bagwork records about its own
  constants.

### 18.3 ⚠️ "The public never sees it" requires commit–reveal, and the repo has none

**A number stored in account data or EVM storage is readable by anyone**,
whatever its Solidity visibility. So a hidden reserve cannot be a stored plain
number — it must be a **commitment**:

```
at creation      store  H = hash(reserve ‖ salt)        // the reserve itself is never on chain
at settlement    the creator reveals (reserve, salt)    // the contract checks H, then applies the reserve
```

**There is no commitment / hash-then-reveal pattern anywhere in this repo.** The
three merkle roots that exist (`sigma-launchpad`'s `whitelist_root`,
`sigma-marketing`'s snapshot root, and no EVM root at all — there is no EVM
merkle machinery, because `SigmaMarketingAllocation.sol` does not exist) are all
**membership** roots whose preimage sets are published off-chain. Nothing on
chain here is ever hidden and later revealed. **This is new construction on both
chains.**

> **⚠️ "THE REVEAL" NAMES TWO EVENTS, AND D36 TIED THEM TOGETHER (2026-10-10).**
> The reveal specified *here* is the creator disclosing `(reserve, salt)` against
> the stored commitment — a **number**. D36 added the other: *"the reveal is the
> art-project reveal: the NFT is the reveal, the winner's claim is on the NFT
> from the moment of reveal"*. They are **one transaction**: the disclosure
> resolves the reserve, the auction, the winner's claim and the art together. Two
> consequences follow, neither a new rule. A creator who never reveals leaves the
> **art** hidden as well as the reserve, and D23 then refunds every bid and
> spends the slot — so the fallback already covers the art case. And the winner's
> claim vests at **reveal**, before delivery, which is why R28's refunds and the
> winner's claim are both recorded-then-pulled rather than pushed.
>
> **What is NOT settled — which NFT a winner gets, and when that is decided
> (D38).** If the winner's token is fixed before the reveal and only its art is
> disclosed (the ordinary metadata flip), nothing further is needed. If the
> assignment happens *at* the reveal, it is a **draw**, and **D25's randomness
> problem applies to the auction as well as the roll** — the same decision in a
> second place, with the same absence of any on-chain primitive.

Four properties it must have, three of them learned from what the repo already
does wrong or nearly wrong:

- **A reveal deadline with a stated fallback.** The exact failure to avoid is
  recorded in the whitelist root's own client: a root nobody can produce a proof
  against is *"an unbuyable launch"*. A creator who never reveals would
  otherwise freeze every bid for ever. **Recommended fallback: no reveal by the
  deadline → every bid refunded and the auction void** (**D23**).

> **⚠️ AND THAT FALLBACK HANDS THE CREATOR A FREE OPTION, WHICH HAS TO BE
> BOUNDED RATHER THAN DENIED.** With public bids (D22) the creator sees the top
> bid before deciding whether to reveal. The commitment stops them *changing*
> the reserve — grinding a second `(reserve, salt)` to the same hash is
> infeasible — but nothing stops them **declining to reveal a reserve the top
> bid cleared**, voiding a sale they would have been bound to. Note what is
> *not* an option: a top bid **below** the reserve ends the same way whether
> they reveal or not, so the option has value only on the upside — "sell now,
> or void and try again later."
>
> **Two ways to close it, and this spec takes the second.**
> **(a) Non-reveal waives the reserve** and the auction settles at the top bid.
> That deletes the option outright — and makes a lost salt or a griefed reveal
> into a forced sale below the creator's intended floor, which is the one
> failure a *blind* auction exists to prevent. Rejected on that ground.
> **(b) A voided slot is SPENT.** There are exactly two auction slots, both
> fixed at creation (§18.4). A creator who voids one does not get it back and
> cannot re-run it with a fresh hidden reserve. So the option exists, costs
> bidders only the escrow's opportunity cost, and is **bounded at two
> attempts** — which is not a price-discovery engine. **R20**, and N49 is
> written to fail against an implementation that lets a voided auction re-open.
- **Bids escrowed on chain, refundable.** Below-floor bids are rejected **at
  settlement**, not at bid time — the contract cannot compare a bid to a number
  it does not yet know — so every bid's funds sit in escrow until the reveal and
  the losers are refunded. `bounty-escrow`'s per-claim refund-and-close shape is
  the precedent to copy.
- **The commitment is per auction, not per launch.** Two auctions, two
  independent commitments, two independent reveals.
- **⚠️ The existing auction UI cannot be reused as-is, because it publishes the
  reserve.** `getAuctionDetail` returns `reservePrice` with no viewer gate and
  the detail view prints *"Reserve $X not met"*, with a public `reserveMet` pill
  whose tooltip names the seller's reserve. A blind auction must not render any
  of that before the reveal — and after the reveal it can render all of it.

**And bids themselves are public, unless the founder wants a second
commitment.** The decision hides *the floor*, not the bids. Public bids make
this an open-outcry auction with a secret reserve, which is a well-understood
shape; sealed bids would need a second commit–reveal over every bid and a
second non-reveal fallback. **D22** names the choice; the recommendation is
public bids, because the secret that matters is the one that rejects.

### 18.4 What the auction is for, and when it runs

- **Subject:** the NFT, or the token supply — a creation-time choice per auction.
  > ⚠️ **UNRESOLVED AGAINST §21 (found 2026-10-10), and D19 depends on it.**
  > §18 is revision-4 work and is **absent from the supersession table** above,
  > but revision 7 may have removed this choice without noticing. A7 makes the
  > 1:1 public/vault mint **mandatory — "no creator choice, no toggle"** — and
  > §21.1's split allocates **no raw tokens to an auction**: every token is
  > either public (5e8), vault (3e8) or pool (2e8). A token-denominated
  > settlement therefore has no source, and worse, it breaks R19n at launch:
  > paying out tokens does not grow `NFTs(vault)` while `tokens(pool)` is still
  > 2e8, so `tokens(vault) + tokens(pool) = slice × NFTs(vault)` cannot be
  > established — the same failure §21.1 names when it refuses a market-funded
  > vault under D14. §21.4 independently reads the auction as the **NFT mint**
  > mechanism (*"a mint that cleared below the peg would be instantly
  > drainable"*). **So this needs settling before D19 can be answered**, because
  > D19's gap is conditional on exactly this subject: if the token subject is
  > dead, D19 shrinks to the second auction's NFT lot and is a much smaller
  > question.
- **Timing:** on the initial mint, **before the liquidity pool goes live**, so the
  auction is the launch's first price-forming event and does not have to compose
  with a live market. The second auction fires when the creator chooses, at the
  stored reserve.
- **Scope:** a creation-time flag restricts it to **the first half of the mint**
  if the creator wants the remainder to mint normally.
- **There is no on-chain auction, bid or highest-bid logic anywhere in this
  repo** — zero occurrences of `auction`, `bid` or `offer` in `programs/` or
  `contracts/evm`. The existing auction product is Postgres plus Next.js route
  handlers, its own schema comment says *"On-chain auction escrow = phase 2"*,
  and its settle path says *"NOT AN ESCROW … nothing here … can force the seller
  to deliver the item."* **So the blind auction is a new on-chain contract on
  both chains, and the floor is unenforceable without one** — an off-chain floor
  check is bypassed by calling the contract directly.

> **⚠️ ONE GAP THIS REVISION FOUND AND DOES NOT CLOSE: is an auction winner's
> stack inside the wall? (D19)** When the auction's subject is **the token
> supply**, the winner receives tokens. §3's R1 is an *if and only if*: a wallet
> is in scope **iff the 404 swap wrote a credit row for it**. An auction payout
> is not a swap credit, so **as every rule currently stands the winner's tokens
> are ordinary tokens, free of the wall** — which makes the auction a route to a
> large unmetered position at launch, bought in public at a price above a hidden
> reserve.
>
> ⚠️ **ONE NARROWING, 2026-10-10: "unmetered" is not what the auction uniquely
> confers.** D29 closed as option (b), so 100% of **any** stack reaches a fresh
> row-less wallet in one transfer and sells unmetered (§20.2, §20.8, and §12's
> first row on both chains). §20.8 promised to strike each over-wide sentence
> *where it sits*, but that sweep was scoped to §§0–14's promises and §18.4 sits
> outside it, so this sentence survived it. The real gap between (a) and (b) is
> therefore **a 20%-per-24 h brake on the convenient exit for a winner who does
> not bother to transfer** — not metered versus unmetered. That is a smaller
> difference than the paragraph implies, and the founder should pick knowing it.
>
> Two defensible answers, and the founder picks: **(a) leave it out of scope** —
> the winner paid a market price in a public auction rather than swapping an
> NFT, and the wall's subject is swap-credited stacks; or **(b) credit the winner
> through the same path the swap uses**, making the auction a metered entry.
> *(⚠️ Corrected 2026-10-10: this read "puts the stack in the escrow vault at
> 20% per 24 h". **There is no escrow vault on this path** — §20.5 closes D9 as
> E1 and retires R15, R16's bracket, N33 and N42 as rules "written about an
> escrow vault that no longer exists on this path". Under E1 option (b) writes
> a **row**; it escrows nothing and paces no delivery. A founder picking (b)
> buys a row, not a release schedule — and under E1 that row meters the
> winner's **entire balance** of the token from then on, not just the auctioned
> stack, which is more than revision 4's wording implied.)*
>
> **⚠️ (b) is NOT one line, and revision 4 said it was.** `note_swap_credit` is
> *"CPI only, the 404 swap's PDA signing"* (§9.1.3) and
> `Config.swap_program_authority` is *"the only CPI signer that may credit"*
> (§9.1.1), so a call from the auction contract **reverts as this spec stands**.
> (b) costs **four** things, and revision 4 listed three. The one it omitted is
> **R1 itself** — the rule the gap is diagnosed with. R1 is two sentences and
> (b) falsifies the second: *"The row is written only by the 404 swap, in the
> transaction that credits the tokens"* (§2), as does §3's opening (*"the
> crediting transaction is the only thing that can put a wallet in scope"*).
> Leave R1 as it stands and §2's rule table contradicts §9's instruction table.
> Then the three revision 4 did name: a **second credit authority** in `Config` — a fifth
> field, re-growing the box revision 3 shrank to four; a **new row in §9.1.3's
> caller column**, against its own *"every instruction is either CPI-only from
> the swap or signed by the wallet whose own stack it moves"*; and a **restated
> R7**, because §9.1.1's by-construction argument is *"the swap credits only the
> wallet that handed over an NFT"* and an auction winner hands over none — the
> exact trip condition §9.1.1 names for itself (*"If the swap ever gains a path
> that credits an address it did not take an NFT from, R7 needs its stored list
> back and this paragraph is wrong"*). The gate that makes (b) safe without the
> stored counterparty list coming back: **the second authority may credit only
> the address that signed the winning bid**, pinned as its own invariant (N50).
>
> **Silence is the one unacceptable answer**, because the difference is an
> unmetered launch-sized position.

---

## 19. The creator's dashboard — the Release Vault control

> **DECIDED 2026-10-09.** The release call lives in the creator's dashboard: a
> **Release Vault** button on the launch dashboard, gated by the creation-time
> toggle and the earliest release date. The creator picks the tranche amount,
> confirms, and the transaction fires. **No CLI, no contract knowledge needed.**
> The button shows the **vaulted balance**, the **earliest release date**, and
> the **remaining time** until release is available.

### 19.1 Where it goes

There is exactly one creator launch dashboard: **`/dashboard`**
(`src/app/(app)/dashboard/page.tsx`, *"the creator's personal management hub for
the tokens they launched"*). `DashboardView` holds tab state;
`DashboardTabs.tsx` declares nine tabs (`overview | tokens | membership |
liquidity | bigred | gold | earnings | engagement | tools`); every panel body
lives in `DashboardPanels.tsx`. Per-token panels use `PerTokenPanel` +
`TokenSelector`, **keyed on the mint** so panel state re-seeds when the creator
switches token — which is the shape a Release Vault panel takes, because a
tranche amount typed for one launch must never carry to another.

Two things that must change with it: the launch row's `select` list in
`page.tsx` (it is explicit, 25 columns) and `dashboard/loading.tsx`, whose own
header says it *"Mirrors DashboardView's silhouette"*.

### 19.2 The gate pattern, copied rather than invented

**Client-side, every creator-gated control in this repo gates on "the connected
wallet equals the creator the CHAIN reports", never the database row** — Big Red
does exactly this. And the dashboard's own comment states the principle the
Release Vault button must follow: *"hiding a section client-side would not be a
gate."*

So three gates, in order of authority:

1. **The contract** — creator-signed and after `earliestReleaseAt` (§17.2).
   This is the only real boundary.
2. **The signing path** re-checks before it signs, as `useSigma` does for Big
   Red (`BIG_RED_NOT_CREATOR`), so a creator gets an error rather than a failed
   transaction.
3. **The UI** hides or disables the control, for clarity and not for safety.

### 19.3 ⚠️ The countdown must come from the chain, not from a mirror

The button shows "remaining time until release is available". If that countdown
is computed from a database copy of `earliestReleaseAt`, the UI will eventually
enable a button the contract reverts — a mirror that drifts by a second is a
mirror that lies at the boundary. **The displayed date and the countdown derive
from the on-chain field**, with the DB row used only for listing and labels
(N47).

### 19.4 What the panel shows

| Field | Source |
|---|---|
| vaulted balance (locked) | the inventory vault's locked amount, on chain |
| available-as-inventory | the released-but-unpulled amount (§17.1's middle state) |
| earliest release date | on-chain `earliestReleaseAt` |
| remaining time | derived from the above and the client clock |
| tranche amount | creator input, bounded by the locked balance |

**And it must show the escrow vault separately from the inventory vault**, per
§4.2's existing rule that a holder reading one balance will mis-plan against it.
On a 404 launch a creator can be looking at three numbers that are all called
"vault" in casual speech: their own escrowed stack (if they swapped an NFT), the
inventory vault's **releasable `0.3 N` lot** (revision 4 called this "the locked
half", i.e. 50% — withdrawn with the toggle, §21.2), and the
released-but-unpulled inventory. The panel names all three or it is misleading
— and it must show the `0.2 N` as a **floor on the count** rather than as a
separate holding of particular NFTs, because D39 closed the draw over the whole
vault: no id is reserved, so a panel that lists "the pool-locked NFTs" as a
distinct, unreachable set would be describing a cohort the contract does not
have. What it must not imply is that the `0.2 N` is **releasable** — it is not
(R19n, N59, N64).

### 19.6 The royalty claim — one more source, and ⚠️ one correction to the premise

> **DECIDED 2026-10-09.** *"The claim feature already exists — all creator fees
> and royalties are claimable, not airdropped. The new roll-leg royalty should
> flow into that same claimable balance, so the creator claims it from the
> dashboard like every other fee. No new claim system, just one more source
> feeding the existing one."*

**The architecture is right and this spec adopts it**: the royalty **accrues**
and is **pulled**, never pushed. All three incidences — redemption, marketplace
sale, roll leg — credit one balance per asset, and the creator claims from the
dashboard.

**And accruing rather than pushing avoids a live bug class, which is the
strongest argument for the decision.** `fold_sub_rent_fees`
(`programs/sigma-dex/src/lib.rs:1876-1898`) diverts a fee leg to House when the
recipient's lamport balance would land under the rent floor — correct for a
push, and its own docblock flags that *"it moves money from the creator to
Sigma… the only one of the three whose destination was never re-decided"*
(`:1866-1873`). The token-leg version of the same test was worse: *"a creator
whose wallet happened to hold less than ~0.0009 SOL had their PAIR-ASSET fee
taken and given to House on EVERY trade, permanently, with nothing reverting
and nothing logged"* (`:1045-1060`). **Nothing is pushed in an accruing
royalty, so no recipient's balance can decide anything.**

> **⚠️ RETRACTED 2026-10-10 — THE FOUNDER'S PREMISE WAS RIGHT AND THIS
> PARAGRAPH'S CORRECTION OF IT WAS WRONG.** Revision 6 said *"'The claim feature
> already exists' is true of the pattern and not of the feature"*, and asserted
> **"There is no claim button and no claim action anywhere in the dashboard."**
> **That is false, and it was false when it was written** — not stale from a
> rebase. `src/components/dashboard/DashboardPanels.tsx` carries a wired,
> signing pull-payment surface:
>
> | | |
> |---|---|
> | `:1113` | **"Pull fees"** → `pull()` — *"moves the vault's accrued creator fee from the curve into the vault"*, disabled when `claimableWei === 0n` |
> | `:1120` | **"Reclaim"** → `withdrawQuote(balance)`, creator-gated |
> | `:943`, `:602` | the Solana **"Reclaim"** → `sigma.reclaimBigRed(mint)` |
> | `:1077` | a Stat reading `claimableWei` as *"accrued, not yet pulled"* |
> | `:1522` | `claimable[creator]` named *"for the creator to pull"* — the exact shape R24 requires |
>
> **How the error was made, because it is a repeatable one.** The investigation
> behind revision 6 read `CreatorRevenueSections.tsx` — which **is** demo-gated
> and read-only, correctly — and generalised *"anywhere in the dashboard"* from
> it, without opening `DashboardPanels.tsx`, the 2,294-line file where the
> per-token panels actually live. The narrow finding was right; the quantifier
> was not. **A claim about the absence of a thing is only as wide as the search
> that looked for it**, and that is the lesson worth more than the fix.
>
> **What is actually true, and it is closer to the founder's sentence than to
> the correction:**
>
> - **The claim mechanism exists and is wired** — accrue-then-pull, creator-gated,
>   signing, on both chains (the EVM pull pair at
>   `src/lib/evm/useEvmBigRed.ts:71`, `:103`, `:106`, exposed as wallet actions at
>   `:295`, `:300`). What is missing is **a royalty ledger feeding it**, not a
>   claim surface to feed.
> - **So "one more source feeding the existing one" is right about the shape.**
>   The work is the ledger, the accrual sites and one panel — not a claim system.
> - Claim builders are also **more than two**: Gold (`src/lib/gold/encode.ts:277`),
>   Marketing (`src/lib/marketing/client/claim.ts:276`), **and**
>   `buildClaimPresaleInstruction` (`src/lib/solana/programs.ts:956`), plus
>   `claimableLamports` (`gold/encode.ts:166`) and `encodeClaim`
>   (`marketing/onchain/encode.ts:169`, `:397`). Still **none** for
>   `claim_reflections` — that one holds.
> - **Creator trading fees are pushed on Solana, pulled on EVM.** The launchpad
>   rule (*"during bonding the creator receives their share in real time"*,
>   `programs/sigma-launchpad/src/state.rs:141-147`) is the **Solana** rule; on
>   Robinhood the creator fee accrues as `claimable[creator]` and is pulled.
>   That asymmetry is why the blanket claim failed.
>
> **What survives of the original point:** a **royalty** ledger is still new
> construction, and `royalt`/`2981` returned **zero hits across every `.rs`** when this was written *(no longer — see §16.3's corrected heading; the hits are the basic collections', not the 404's)*, and at the time across every `.rs`
> and `.sol`** on both sides of the fork (§20.4). The pattern is settled, the
> claim surface exists, and only the royalty plumbing is missing.

**What to copy — decided, not suggested** (R24):

- **The pull shape**, from `SigmaNFTCollection.sol:148-171`:
  `claimable[creator] += …`, and a five-line `claim()` that reads, refuses zero,
  **zeroes before the call**, transfers, and reverts on failure — with
  `nonReentrant`. Its stated reason is the one that governs here: *"Pull, not
  push — a push on every mint lets one reverting recipient brick the drop."*
- **The books-before-CPI ordering and two solvency asserts**, from
  `sigma-marketing`'s claim: `payout = entitlement − already_claimed`, then
  `total_claimed <= reserved` and `payout <= vault.amount`, both `Insolvent`.
- **The counterparty gate**, from `SigmaBagworkToken.claim()`. Its absence was a
  measured drain, not a theoretical one: the launchpad took **11.45%** of the pot
  and a vault named while empty took **3.88%**, after which a real holder's claim
  reverted for insufficient funds. The lesson generalises past reflections —
  **a claim path must agree with its own view function.**
- **The ATA payer rule**, from `sigma-marketing`: the claimant pays their own
  one-time rent (`init_if_needed, payer = claimant`), and a cranker pays only
  when the destination is pinned.

**What NOT to copy — also decided** (R24):

- **`SigmaNFTCollection`'s missing `totalClaimable`.** It survives there because
  that contract holds nothing but mint proceeds. **The 404's contract holds the
  peg reserves**, so a per-asset running total is **mandatory here, not
  optional** — without it the royalty pot and the backing are indistinguishable,
  `held − owed` is unknowable, and the invariant R19n depends on is unauditable.
  That is R24(2) and it is the one clause of this section that is a *requirement*
  rather than a preference.
- **Any gross-up.** Bagwork's exists because Token-2022's fee lives on the mint,
  so a Solana payout is physically taxed and `claim_reflections` must withdraw
  `owed/(1−rate)` — the machinery behind `retained_float`, the harvest-lag
  refusal, and the `0x1` failure whose real cause was a solvency shortfall, not
  the hook. **The 404's launch token carries no transfer fee** — its charges are
  at the venue and the vault — so **the payout is a plain transfer and none of
  that applies.** Porting it would overpay the creator out of the peg reserve.

### ⚠️ 19.7 The royalty accrues in TWO assets, and they can never be merged

The three incidences are not denominated alike:

| source | accrues in |
|---|---|
| peg redemption (royalty off the token proceeds) | **the launch token** |
| the roll leg (`slice × royaltyBps`) | **the launch token** |
| marketplace sale (royalty on the sale price) | **the quote asset** (ETH/SOL) |

**So "one claimable balance" is two balances**, and merging them would require
converting one into the other — a price read, which the whole 404 design forbids
(§6). **The repo has already solved this exact shape and already refuses that
conversion**: `SigmaPool` holds `claimable` (quote) beside `claimableToken`
(token), each with **its own running total** (`totalClaimable`,
`totalClaimableToken`) and **its own claim function**, and nothing anywhere moves
value between them — `claimableToken` has exactly one credit site and one debit
site in the contract. Its `skim()` computes `held − (reserve + totalClaimable)`
**per asset**, and its docblock refuses to fold surplus into reserves because
*"that would move the price."*

**The one on-chain converter in the repo is Big Red, and it reads pool depth to
size itself** (`depth_cap = mul_div(pool0.sol_reserves, …)`), explicitly to keep
its own price impact under the round-trip fee. **That is the read the 404 must
not inherit**, and "convert the quote leg into tokens so the creator has one
number" is how it would arrive.

> **☑️ DECIDED 2026-10-09 (R24, D34 closed):** *"Two balances, two claims, no
> conversion — tokens and quote asset each with their own running total, same
> shape as SigmaPool. Copy SigmaBagworkToken's counterparty gate exactly. No
> gross-up — plain transfer only, since the 404's token carries no transfer fee.
> Add per-asset `totalClaimable`; without it the royalty pot and the peg reserves
> are indistinguishable."*

**D35, which `origin/main` asks in the repo's own voice:** `GAP_NFT_FEE_MODEL`
(`src/lib/marketplace/gaps.ts:321-338`) records that *"THERE IS NO PLATFORM FEE
DEFINED FOR AN NFT SALE"*, that a rate must *"never [be] a constant in the
marketplace code"*, and names the open question **"whether Big Red's creator-fee
routing applies to an NFT sale as it does to a pool."** §§19.6–20.4 assume an
answer and state none.

> ⚠️ **Corrected 2026-10-10 — the sentence that used to end this paragraph
> narrowed D35 to one of its four parts.** It read *"it decides whether path 2's
> royalty rides Big Red's existing routing or gets its own"*, which is the
> **last** clause of the gap's `needs`. The lead clause is a fee tier *"split by
> launched-with-us vs aggregated"*, and the gap's `reason` says why that is the
> hard part: *"CLAUDE.md's fee model is TIERED on whether the asset launched
> with us, which is a policy decision nobody has made for NFTs."* See D35's row
> for the full scope, and for the position §15's Path 2 already takes on the 404
> half of it.

And the dashboard shows them as **two numbers**, the way §19.4 already requires
for the escrow and inventory vaults: *"claimable: X tokens and Y ETH"*, never a
single figure. A single figure is a conversion wearing a label.

### 19.5 Badges and flags

`docs/TOKEN_CONTRACTS_SPEC.md` §6.1 is "one resolver, real flags only". A "404"
or "vested supply" badge must resolve from a **real** on-chain fact and never
from a database column that an API write could set. ⚠️ Revision 4 named that
fact as *"the creation-time toggle"*; the toggle is **withdrawn** (§21.2), so
there is no such flag to read. The on-chain fact is now the vault's own state —
every 404 has a vault holding `0.5 N`, so the badge resolves from the vault
account's existence and its count, not from a creator choice. Whatever gate covers the badge resolver gains a 404 case (§14 item 3).

---

## 20. The three paths, the roll fee, and where the wall actually sits

### 20.1 The peg, from the founder's own prior design

The 404 is **reversible escrow**, not a burn: *"escrow the NFT and you hold the
tokens, return the tokens and the NFT comes back out. So a collection has
exactly ONE pegged token"* (`src/lib/marketplace/peg.ts:6-9`, on `origin/main`).
`GAP_404_ESCROW` dates and attributes it — *"ESCROW-BASED, NOT BURN-BASED
(founder 2026-10-08)"* — and names the program this spec has been specifying:
*"deposit NFT → mint/release pegged tokens; return tokens → release NFT… and an
Escrow404 model recording which items are held against which supply."*

> **☑️ The `mint/release` fork in that sentence is already closed — by D6, and it
> closes as RELEASE.** *"Revision 2 closed D6 (supply is fixed by the launchpad
> — the swap cannot mint)"* (§13). So nothing is minted on deposit: the slices
> come out of the fixed 1e9 allocated at creation (§21.1), which is what keeps
> total supply at the deployed `TOTAL_SUPPLY = 1e9` and is why the 404 needs no
> launchpad change. Stated here because D6's closure sits a thousand lines away
> and this is where the fork appears — an implied rule is the one that gets
> implemented the other way.

Three things follow that no earlier revision had:

1. **"Peg" names a fixed ratio, and R19n is that ratio.** One NFT ⇄ one slice,
   `slice = 1e9 / N` over the **whole** supply and the **whole** collection,
   exact or refused at creation (D21, as restated by R19n). ⚠️ Earlier
   revisions of this point read `vaultedBaseUnits / collectionSize`; §21.1
   settled the denominator as the whole billion and §21.2 replaced R19
   outright. **That is what makes the redemption a peg rather than a
   trade**, and it is why the redemption needs no price read: the rate is
   structural, not quoted. The peg and the no-oracle property are the same fact.
2. **Nothing is burned**, so the NFT the vault holds is the same NFT that comes
   back out — which is what makes a roll a *draw from inventory* rather than a
   mint (D25).
3. **The peg does not exist in the data model yet.** `GAP_404_PEG`: *"Nothing
   links a TokenLaunch to a Collection — no column, no join table, no
   convention."* It needs `TokenLaunch.peggedCollectionId` /
   `Collection.peggedLaunchMint` — a migration, therefore the founder's ask,
   alongside D10.

### 20.2 ⚠️ Where the wall sits now — and the founder decision this reverses

> **R22 — the wall meters market sales, and nothing else.** The 20% per rolling
> 24 h applies **only to tokens sold into the market** by a wallet in scope. A
> **peg redemption** is a vault redemption, not a sale against the pool:
> unmetered. A **roll** delivers no tokens to keep: unmetered. A **transfer**
> is not a sale: unmetered (D29). The wall never touches a vault leg.

**Two things invert, and both were load-bearing elsewhere in this document.**

**(a) The polarity.** R17 and §4.5 said the wall meters tokens *reaching* a
holder — *"the rule meters the rate at which the swapped stack reaches the
holder, and metering it twice would be metering the holder's own property."*
Revision 5 meters tokens *leaving* a holder into the market. The same movement —
NFT into the vault, tokens out — was revision 4's **metered event** and is now
revision 5's **unmetered redemption**. Nothing in between is ambiguous; it is a
straight reversal and the rules below it move with it.

**(b) A founder decision of 2026-09-29 is reversed.** This document carried, as
settled, that the wall is **destination-blind**: *"Not a venue check… a sale on
the curve, a sale on the AMM and a wallet-to-wallet transfer are one thing: an
outflow (Bagwork §4.5, decided 2026-09-29)"*, and §10.3 repeated that it *"does
not reintroduce the venue check the founder retired on 2026-09-29."* Bagwork's
own spec records the same decision twice, including the founder's words for why
(*"a whale can't sell twenty percent and then transfer twenty percent an hour
later to dodge the reset"*). **Revision 5 makes the wall destination-aware.**
That is the founder's call to make and it is made — but it is recorded here as a
**reversal**, because the thing it reverses was itself a dated founder decision
with a stated reason, and because the reason has not gone away:

> **⚠️ THE COST, STATED PLAINLY: with transfers unmetered, one transfer defeats
> the wall completely.** §4.5's rate argument was *"the cap is measured on the
> source, so the maximum quantity that can reach an unlimited wallet is itself
> 20% of the source's base per 24 h."* **That is now false**: 100% of a stack can
> reach a fresh, row-less wallet in one transaction, and that wallet sells
> unmetered. §12's first row — *"⚠️ WORKS, COMPLETELY"* — was E1's known hole on
> Solana only, closable on EVM by an interceptor token; it is now **a stated
> rule on both chains**.
>
> For the **rinse loop** the founder is pricing, this matters less than it
> looks: a grinder needs tokens *back* to pull the next NFT, so a fresh wallet
> per cycle costs an extra transfer and still pays the 50,000 fee and the 1.3%
> legs. **But for the anti-dump purpose the wall was built for, the hole is
> total.** Two closes, and D29 is the choice: **(a)** meter transfers too —
> R5's original reading, which needs an interceptor token on EVM and has no
> mechanism at all on Solana without a hook (decision 2 removed it and the DEX
> allowlist refuses a new one); or **(b)** accept it, and say in the open that
> the 20% wall brakes *extraction through Sigma's venues* and nothing else.
> **(b) is coherent and cheap; it is simply a smaller promise than §§0–14 make.**

### 20.3 The roll is a journey, not an instruction

> **R23 — no direct NFT→NFT path.** There is no instruction that takes an NFT
> and returns a different NFT. A holder who wants a different trait travels:

```
  leg 1   PEG REDEMPTION      NFT  → tokens      royalty (≤5%) + 1.3%      unmetered
  leg 2   THE MARKET LEG      tokens ⇄ quote     1.3%                      ⚠️ METERED (20%/24h)
  leg 3   PEG BACK IN         tokens → NFT       the 50,000 roll fee       unmetered
```

**The liquidity requirement is leg 2's existence**, not an extra check: because
no instruction crosses from an NFT to an NFT, the loop must pass through the
token form, and that is where Sigma's fee and (if the holder sells) the wall
catch it.

**What a grinder actually pays per attempt** — and this is the brake the founder
is buying:

| | cost |
|---|---|
| leg 1 | up to 5% royalty + 1.3% |
| leg 3 | **`slice × r` + 1.3%** — `r` of one NFT's backing (5% at the cap, at any collection size) **plus the transactional tax D41 added to this leg** (R21, §21.7, D41) |
| leg 2, *if they sell* | 1.3% + the wall's 20%/24h cap + slippage, twice |
| **the full cycle** | **`2r + 3.9%`** — 13.9% at the cap, 5.9% at 1%, **3.9% at `r = 0`** (§21.7, as widened by D40 then D41) |

> ⚠️ **Corrected 2026-10-10, and this correction cuts the other way from
> §21.6's.** The leg-3 row read **"50,000 tokens"**, the **flat** fee that §21.7
> replaced with a proportional one. The flat figure was not merely stale, it was
> **enormously stronger**: at N = 10,000 a slice is 100,000 tokens, so 50,000 was
> **half an NFT's entire backing**, and at N = 100,000 it was **five slices —
> 500%**. The live fee is `r` of a slice, **5% at the cap**. So this table
> overstated the per-attempt brake by roughly **10× at N = 10,000 and 100× at
> N = 100,000** — a withdrawn constant making the design look *safer* than it is,
> where §21.6's made it look *better defended* than it is. **The conclusion below
> survives and is unchanged** — the fee binds on every attempt and the wall only
> on exit — but the magnitude it rests on is a twentieth to a hundredth of what
> was written, and at `r = 0` leg 3 costs **nothing at all** (D33), which is the
> coupling D33 accepted explicitly.

> **⚠️ ONE PRECISION ON THE FOUNDER'S OWN SENTENCE** — whose *"50,000 tokens"*
> is itself the withdrawn flat fee; read it as *"`r` of one NFT's backing"*
> (§21.7). *"A grinder trying to
> cycle the vault for a good trait pays 50,000 tokens per attempt, plus the
> wall's 20% cap on how fast they can sell, plus price movement on the token
> leg."* The first and third bind every cycle. **The wall binds only if the
> grinder sells** — a holder who redeems and immediately pegs back in never
> touches leg 2's market, so the wall never meets them. So: **the fee stack
> brakes the grind; the wall brakes the exit.** Both are real; they act at
> different moments, and the fee is the one that binds on every attempt. If the
> founder wants the wall in the grinding path itself, leg 3 would have to
> require tokens that *arrived from a market buy* — which is taint-tracking on a
> fungible token, and is not implementable.

### 20.4 ⚠️ The royalty fires on marketplace sales too — and nothing enforces that

Revision 4 said the royalty *"does not fire on a secondary NFT sale."* **That is
retracted**: path 2 is where the founder says it *"actually earns — the NFT
changes hands for real money."*

**The enforcement problem, which is new construction in a third place:**

- **There is no royalty surface anywhere in the contract layer** — on both sides
  of the fork; see §16.3 for why this is scoped to `.rs`/`.sol` and what
  `origin/main` added above it — `royalt` and
  `2981` returned zero hits across `contracts/` and `programs/` when written — the
  hits since are the basic collections' (§16.3's corrected heading) — and the
  repo's FIRST recorded royalty decision was **zero** (`sellerFeeBasisPoints: 0`);
  the basic collections' 0–500 bps is the second.
- **Sigma's own on-chain NFT market has no royalty logic**: `diamonds-settlement`
  is fixed-price with seven instructions and no royalty leg, and it lives
  *outside* `programs/`. The auction product is Postgres and its own settle path
  says *"NOT AN ESCROW … nothing here … can force the seller to deliver."*
- **A marketplace royalty is only enforceable where the marketplace enforces
  it.** On Sigma's own surfaces, yes. On any other venue — or a bare
  wallet-to-wallet NFT transfer with payment arranged off-chain — **no**. On
  Solana it is worse: these are **compressed** NFTs moved through Bubblegum with
  a client-supplied proof, and there is no transfer hook for a cNFT, so there is
  no on-chain choke point at all.

**So path 2's royalty is a Sigma-marketplace royalty, and the spec says so
rather than implying a protocol-level one.** The honest framing for the creator:
*up to 5% on sales through Sigma; nothing on sales elsewhere.* The alternative —
making the 404 NFT untransferable except through the vault or Sigma's market —
is a different product and a much larger one.

### 20.5 Why this closes D9, and at what price

**D9 is CLOSED: E1 — the tokens sit in the holder's wallet and the venue meters
the sale.** Two independent reasons, neither of them a preference:

1. **The founder's own words put them there**: the royalty *"comes out of the
   token proceeds credited to the seller's wallet."* Under custody they would be
   credited to the escrow vault, and a peg redemption would be metered — which
   R22 forbids.
2. **The liquidity requirement only functions under E1.** Under custody, "first
   sell into the token side" means releasing from escrow at 20% per 24 h: §4.8's
   arithmetic makes that a **42-day** wait for a 10,000-token slice, not the
   20%-per-day sell the founder describes. Custody does not price the rinse
   loop; it deletes it.

**What E1 costs, from §9.0's own table, now that it is the answer and not an
option:** the raw-transfer bypass (§20.2, and under R22 it is by design); a CPI
into the four deployed outbound instructions via `ctx.remaining_accounts` —
available, and the `migrate` → `sigma_bagwork::cpi::restore_venue_transfer`
precedent shows it works without a wire break; **and on EVM, if transfers are to
be metered at all, E1′'s fourteen registration points plus the first
state-changing external call from a transfer path in `contracts/evm`.** Two
claims elsewhere in this document go with it: **§9.4's "deployed code it
touches: none" and §9.2's "one contract, and nothing else moves" are now false** —
they were E2's properties.

**And four rules lose their referent**, because they were written about an
escrow vault that no longer exists on this path: R15 (a release pays the caller
only — there is no release), R16's bracket (defined over `vault.amount`), N33
and N42 (`Σ Row.escrowed == vault.amount`). The royalty still must be withheld
upstream of the *seller's credit* — the reasoning survives, the referent changes
from "the vault's balance" to "the amount credited" — and D11's "credit what
arrived" degrades from a correctness requirement to provenance hygiene, because
under E1 the credited figure no longer sets the base. **The base is the wallet's
token balance at window open (R2a's E1 reading), which §4.2 already specifies.**

> **⚠️ AND ONE DEFECT COMES BACK THAT REVISION 3b REMOVED.** On a
> wallet-balance base, the dust clause (§4.7) is armable by an **unmetered
> transfer**: a wallet whose window opened on a 4-unit residue, then topped up
> by transfer, holds a stale base and a zero cap. R14 says *"the clause is never
> keyed on the window base — a stale base is a manufactured 100% exit"*, and
> §12 says manufacturing it is *"impossible"* because reaching dust means having
> released everything first. **Under E1 with unmetered transfers, neither
> sentence holds.** The fix is the one R14 already took: key the clause on the
> **current balance** and never on the base, which is what §4.7's code block
> says — so the rule survives and the two *claims about it* must be narrowed.

### 20.6 The four numbers the founder still owes, and one word

| # | Question | Why it cannot be guessed |
|---|---|---|
| **D26** | **"50,000 native tokens" — of what?** | *"Native"* means **SOL/ETH** everywhere in this document and the repo (`LIFT_MCAP_LAMPORTS = 10 SOL`; `SigmaBagworkToken.sol:100`, *"a NATIVE-ASSET CONSTANT, not a dollar peg"*). Read literally the fee is **50,000 SOL**. It must be the **launch token** — and then it is a per-chain decimals constant of `DUST_UNITS`' kind (`50_000e6` / `50_000e18`), which §0's three-bindings licence permits |
| **D27** | **Where do the 50,000 go?** | Unstated, and every answer is a different product: **Sigma** (revenue in the launch token, which no treasury path accepts today — every fee in the repo is *"ALWAYS denominated in SOL"*, `programs/sigma-dex/src/lib.rs:949`); **the creator** (a second royalty); **the vault** (accrues to backing — deflationary for remaining holders, and it breaks R19's one-NFT-one-slice unless the slice is recomputed); or **burned** |
| **D28** | **How is the 1.3% split on path 1?** | §15's stack is creator 0.5 / LP 0.2 / Sigma 0.6, but a peg redemption has **no pool and no LP**, and the creator is already paid by the royalty. The founder called it *"Sigma's 1.3%"*, which reads as **all of it to Sigma on that leg** — a different split from §15's, which §15 must state or the two will be reconciled wrongly. Path 2's platform fee is unstated too |
| **D29** | **Do transfers stay unmetered?** | §20.2. (a) meter them — R5's original reading, needing an interceptor token on EVM and having **no mechanism on Solana**; or (b) accept that the wall brakes extraction through Sigma's venues only. **(b) is cheap and coherent; it is a smaller promise than §§0–14 make** |
| **word** | **Is the roll fee public?** | The founder said *"same shape as the hidden bid floor, a committed reserve."* Those are **two different objects** in §18: a plain creation-time constant, and a hash commitment. **A fee must be public before a holder signs** — a payer who cannot compute the debit cannot authorise it — and hiding a *rejection threshold* is coherent where hiding a *charge* is not. So: **a plain, public, creation-time constant** (R21), and the "committed" half of the sentence is read as "fixed at creation, not a live read" |

> **R21 — the roll fee.** A flat `ROLL_FEE` in the launch token, **public**,
> immutable, set at creation, charged on leg 3 and nowhere else. It is the
> contract layer's **first flat fee** — every existing charge is basis points of
> the quote asset, with a `MAX_FEE_BPS = 500` cap that has no flat analogue — so
> it needs its own bound at creation, and it must be charged at **`request_roll`,
> not `settle_roll`**: a fee taken only on settlement is refundable by not
> settling, and the grinding defence §16.4 relies on would never bind.
>
> **⚠️ And at the spec's own worked collection size the fee IS one whole slice.**
> *(Superseded twice over, kept as the record of why the flat fee died: the fee
> is now proportional (§21.7), and the "50,000 tokens per NFT" below is §17.3's
> **vaulted-half** figure — under the live `slice = 1e9 / N` a 10,000-item
> collection gives 100,000 tokens per NFT, so the flat 50,000 was half a slice,
> not one. The conclusion the block draws was right for the wrong denominator.)*
> §17.3: a 10,000-item collection gives *"50,000 tokens per NFT"*. So a roll
> costs **100% of the backing of the NFT being exchanged** — at 100,000 items it
> is **ten times** that NFT's entire backing, and D21 calls both sizes valid.
> Either that is the intent (a roll costs one NFT's worth of tokens, which is a
> strong brake and a legible one) or the two numbers collided. **A flat fee and
> a size-dependent slice cannot both be creation-time constants without one
> being quoted against the other**, and D26 is where that is settled.

### 20.7 Sigma's treasury takes the roll fee — two things follow

> **DECIDED: the 50,000 goes to Sigma's treasury** (D27).

**(a) No treasury path accepts a launch token today.** Every fee in the repo is
basis points **of the quote asset**, and `programs/sigma-dex/src/lib.rs:949`
states it as a rule: *"The fee is ALWAYS denominated in SOL and charged as an
explicit skim of `total_bps` on the SOL leg."* The roll fee is the first charge
denominated in the launch's own token, so it needs a destination account that
can hold one — on Solana an ATA of the treasury authority for that mint, created
once; on EVM a treasury address that can receive an ERC-20. Neither exists for
this purpose now, and the Bagwork accumulator is the only precedent for a
program holding a launch token at all.

**(b) ⚠️ It makes Sigma a holder of every 404 token — which the wall must not
meter, and which is itself market impact.** Two consequences, both stated
rather than discovered:

1. **The treasury must be a counterparty** (R7): it has no swap-credit row, so
   under R1's *iff* it is already out of scope — but it is now an address that
   accumulates a real position, so N23 should name it alongside the curve
   reserve and the pool. A treasury metered at 20% per 24 h would be a wall
   Sigma had built around its own revenue.
2. **Selling that inventory is a market sale like any other.** Sigma collecting
   roll fees in the launch token means Sigma's exit is the same path §20.2
   meters for everyone else — and, being a counterparty, **unmetered**. That is
   the correct mechanical answer and an uncomfortable product one, so it belongs
   in the open: the fee is revenue Sigma can only realise by selling into the
   token it is rate-limiting other people's exits from. If that is unwanted, the
   alternatives are the ones D27 rejected — burn it, or route it to the vault as
   backing — and the choice was made knowing this.

### 20.8 ⚠️ The narrower promise, written back into §§0–14

> **DECIDED (D29, option b): the wall brakes extraction through Sigma's venues,
> not movement.** The founder's words: *"A fresh wallet defeats it by design,
> and that's a smaller promise than §§0–14 make — but it's coherent and cheap."*

Because the promise is smaller, the earlier sections that make the wider one are
narrowed **both here and in place**: as of 2026-10-09 each row below is also
struck or qualified **where the original sentence sits**, so a reader who never
reaches §20.8 cannot take the wider version as live. This table is the
explanation; the in-place edits are the guard. **Each of these is now read as
scoped to a market sale by a wallet in scope:**

| Where | Said | Now reads |
|---|---|---|
| **R5** | "one window, one total, **both routes** — sales and transfers out accumulate against the same base" | **withdrawn as to transfers.** One window, one total, **one route**: the metered market sale. A transfer is not a sale (R22) |
| **§4.5** | "the cap is measured on the source, so the maximum quantity that can reach an unlimited wallet is itself 20% of the source's base per 24 h… laundering buys no extra rate" | **false under R22 and withdrawn.** 100% of a stack reaches a fresh wallet in one transaction, and that wallet sells unmetered. Laundering buys the whole rate; the wall is not what prices it |
| **§0** | "The only ways tokens leave are 20% of the window base per 24 h (R2) and the dust clause (R14)" | the only ways tokens leave **through a Sigma venue, from a wallet in scope**. Tokens leave freely by transfer, by redemption and by roll |
| **§12 row 1** | "⚠️ WORKS, COMPLETELY" as E1's Solana-only hole | **a stated rule on both chains**, not a hole. It is what option (b) accepts |
| **R11 / D3** | scope is "permanent" | permanent **for the wallet that holds the row** — and worth nothing against a wallet that never had one. Permanence is not reach |
| **§4.7 / R14 / §12** | manufacturing the dust clause is "impossible" because reaching dust means having sold everything first | **narrowed**: with transfers unmetered a wallet can top up a stale-based window by transfer. The rule survives because R14 keys the clause on the **current balance and never on the base**; the *claim of impossibility* does not, and is withdrawn |

**What the wall still does, stated positively so the smaller promise is legible
rather than merely smaller:** a wallet that acquired tokens through the peg and
sells them **on Sigma's curve or AMM** is capped at 20% of its balance per
rolling 24 h, permanently, with the dust clause as the only exit — and Sigma
collects 1.3% on every one of those sales. That is the whole of it. It brakes
the exit of a holder trading where Sigma can see them; it does not pretend to
bound what leaves a wallet.

> **☑️ THE CLOSING FRAME, 2026-10-10 — and it changes how every narrowing above
> should be read.** *"The volatility question is settled — the design plays a
> known game, it doesn't need to be unbreakable. The wall is a rate limiter, not
> a fortress, and the transfer bypass is a feature, not a hole."*
>
> Everything in §20.8 is written as a *concession* — withdrawn, narrowed,
> smaller promise — because each line was reached by finding a wider claim that
> did not hold. **Read as a whole, it is not a concession.** A rate limiter that
> can be stepped around by moving tokens to another wallet is doing exactly what
> a rate limiter does: it prices and paces the *convenient* exit, the one through
> the app the holder swapped in. It was never trying to be a fortress, and a
> fortress is not what the four-mechanism frame (§21.8) asks it to be — the NFT
> market is the exit, the pool is the peg's instrument, and the wall's job is to
> meter what converts into pool-bound selling.
>
> **So the transfer bypass is a feature.** A wall that *could not* be stepped
> around would have to intercept every movement of the token — which is the
> transfer hook the DEX refuses to graduate (§0), the custody model that deletes
> the re-roll loop (§20.5), or a taint-tracking scheme that is not implementable
> on a fungible token (§20.3). Each of those costs the product something real.
> **The bypass is what buying none of them looks like.**

**And the honest reading of what that is worth:** against a determined seller it
is one transfer away from nothing. Against the ordinary case — a holder who
swapped an NFT and now wants out through the app they swapped it in — it is the
whole rule, and it is the case that matters for the launch's price. **That is a
product judgement the founder has made explicitly, and it is recorded here so
that nobody later reads §§0–14's older sentences as the live promise.**

---

## 21. The liquidity pool, and the supply split that feeds it

> **DECIDED 2026-10-09 (Appendix A7).** Supply is **a billion tokens, 1:1 with
> the NFTs**. **Every NFT minted to the public mints one to the vault** —
> mandatory, no creator choice, no toggle. **The pool comes out of the vault**:
> 20% of supply, 200 million tokens, pulled from the vault to seed it, which
> permanently decreases the vault's **token** count — **not its NFT count**, as
> an earlier wording of this header said; the two clauses contradicted each other
> within three lines, and the NFT reading is the wrong one (§21.1's table holds
> the vault at 0.5 N, and §21.6 needs those NFTs *in* the vault for their traits
> to stay reachable by roll). **Those NFTs are not burned, they are locked**; their tokens become the pool's token side; the NFTs stay in the
> vault as inventory and their traits stay reachable through the roll. The
> vault's remaining **30% is the creator's secondary-auction inventory**, and the
> **20% in the pool never comes back out.** The pool is **Sigma's own
> constant-product AMM**, created automatically at launch — the creator does
> nothing. **The first 20 ETH of the auction seeds the pool**; below 20 ETH
> everything refunds and the launch fails; **everything above 20 ETH goes to the
> creator's wallet per mint**, with no wait for mint-out. **The pool floor is
> `9 ETH` on EVM and `180 SOL` on Solana — committed native constants, not a
> dollar amount; the contract never reads a price** (D32(b), decided 2026-10-09;
> the 200 ETH, 20 ETH and \$20,000 framings are all withdrawn as the *rule*,
> though \$20,000 is the anchor they were set from). The pool fires the moment
> the floor clears, and opens **at the NFT peg**.

### 21.1 The supply split, and why it now closes

For a collection of **N** items, with `slice = 1e9 / N`:

| | NFTs | tokens | |
|---|---|---|---|
| public mint | **0.5 N** | 5e8 | backed; redeemable at the peg |
| vault — creator's secondary auction | **0.3 N** | 3e8 | backed; releasable by the creator (R18) |
| vault — **pool-locked** | **0.2 N** | — | their 2e8 **is** the pool's token side |
| **the pool** | — | **2e8** | locked in the contract for ever |
| total | **N** | **1e9** | ✓ |

**Two things this correction fixes.** The previous wording minted the pool's 200
million **on top** of the billion, which would have made a 404 launch mint 1.2e9
against a deployed `TOTAL_SUPPLY = 1e9`
(`programs/sigma-launchpad/src/constants.rs:12`) — a constant in a program that
changes by appends only. **Taking the pool out of the vault keeps total supply at
exactly the deployed figure**, so the 404's supply needs no launchpad change and
there is no inflation to explain. And it answers **D26a**: the peg's denominator
is **the whole billion over the whole collection**, not the vaulted half.

> **☑️ WHICH SETTLES THE FEE'S RATIO, AND THE FOUNDER'S "FIVE SLICES" IS RIGHT AT
> 100,000 ITEMS.** `slice = 1e9 / N`, so the 50,000-token roll fee is **5 slices
> at N = 100,000** (slice 10,000) and **half a slice at N = 10,000** (slice
> 100,000). The decision said "five backing slices at a 10,000-item collection";
> the five is right and the 10,000 is the slip — it is a **100,000-item**
> collection. One line of confirmation closes D26 completely, and §21.5 is why
> the ratio matters more than the fee.

> ## ⚠️ A PRECONDITION ON EVERY MONEY-MOVING PATH, FROM `peg.ts` ITSELF
>
> **`source !== "mock"` must gate every path that moves an NFT or a token.**
> `src/lib/marketplace/peg.ts` states this twice, in its own warnings, and this
> document carried neither until 2026-10-10:
>
> - `peg.ts:46-49` — *"NOTHING THAT MOVES MONEY MAY READ A MOCKED PEG… a swap
>   quote built on a guessed peg would send a user's NFT to the wrong vault.
>   Check `source !== "mock"` before quoting, always."*
> - `peg.ts:516-519` — *"`source === "mock"` must gate every execution path."*
>
> **Why it bites this design specifically.** §21.1's split is denominated in
> `slice = 1e9 / N` against *a particular* pegged mint, and §14's swap takes an
> NFT into the inventory vault and credits that mint. But the peg **does not
> exist in the data model** (`GAP_404_PEG`), so `resolvePeggedMint` falls through
> to a *guess* — a hash of the mint string, `unit(mint, 341) > 0.7` — and stamps
> the payload `source: "mock"`. A swap built on that guess escrows a real NFT
> against a coin-flip mint, which is unrecoverable: the NFT is in a vault keyed
> to a token that may not exist.
>
> **So the swap's first check is not a limiter check.** Before any credit call,
> before the royalty withholding of R16, before anything in §§1–14 runs, the
> resolved peg must carry `source !== "mock"` or the instruction must refuse.
> This is a build precondition, not a decision — there is nothing to decide,
> because `peg.ts` already decided it and this document simply had not carried
> it across. Added to §14 item 1 as well, where a builder will look for it.

### 21.2 The backing invariant, restated — R19 was vault-local and had to become system-wide

> **R19n — one NFT, one slice, held across the contract.** Every NFT in
> existence is backed by exactly one slice, and the backing is held **across the
> vault and the pool together**: `tokens(vault) + tokens(pool) = slice × NFTs(vault)`.
> The vault holds **0.5 N NFTs against 0.3 N slices**; the shortfall is not
> missing, it is the pool's token side.
>
> **The constraint that makes this safe is a COUNT, not a label.** Slices are
> fungible, so no particular NFT is "the pool-locked one". What binds is:
> **at most 0.3 N NFTs may ever leave the vault**, which is exactly the
> creator's 30% allowance. A **roll** conserves the vault's count — one NFT in,
> one out — so rolls never eat into it, which is why the traits of pool-locked
> NFTs stay reachable without the accounting breaking. A redemption draws a
> slice against an NFT that came from outside; the vault's ledger is unchanged.
>
> **⚠️ WHICH CONSTRAINS THE `Escrow404` SHAPE `GAP_404_ESCROW` ASKS FOR.** That
> gap wants *"an Escrow404 model recording which items are held against which
> supply"* — an item→slice row. **A row like that encodes a LABEL, and a label
> cannot express this invariant.** Keyed item-to-slice, it permits exactly the
> release the invariant forbids: every individual row looks valid while the
> vault's count walks below `0.2 N`, because no single row is the one that is
> not allowed to leave. Slices are fungible; there is no "pool-locked NFT" for a
> row to mark.
>
> So the two jobs split, and must not be conflated:
>
> | | what it does | shape |
> |---|---|---|
> | **the `Escrow404` row** | records **what is held** — which items are in the vault against which supply | per-item, as the gap asks |
> | **the invariant** | governs **what may leave** — the vault's NFT count never falls below `0.2 N` | a **scalar count check against N**, not a per-row property |
>
> The release path therefore reads a count, not a row: `require(NFTs(vault) −
> tranche ≥ 0.2 × N)`. N is the collection size, fixed at creation, so the floor
> is a creation-time constant like every other threshold in this document — no
> read, no oracle, no scan of the rows (N59). And because a roll conserves the
> count, it needs no allowance accounting at all (N60).

Revision 4's R19 divided `vaultedBaseUnits / collectionSize` and asserted the
identity **inside the vault**. Under this split that identity is false by
construction — the vault is 0.2 N slices short, deliberately — so R19 is
replaced rather than amended, and **N45's divisibility refusal grows a second
clause**: `1e9 % N == 0` *and* **N divisible by 10**, so that 0.5 N, 0.3 N and
0.2 N are all whole NFT counts.

**And §17's creation-time toggle is withdrawn**: the 1:1 public/vault mint is
**mandatory**. What survives of §17 is R18 (the release is creator-signed and
unapproved) and `earliestReleaseAt` — now governing the **30%**, not a 50% the
creator opted into.

### 21.3 The pool is Sigma's own, and it is automatic

A constant-product AMM inside the launchpad — `programs/sigma-dex` on Solana,
`contracts/evm/SigmaPool.sol` on EVM — not Raydium and not an external venue,
which is the house position (`CLAUDE.md`: *"We own the liquidity pools — core
product, not an afterthought"*). The existing machinery already matches the
decision's shape: a pool is created and seeded by the venue itself
(`seed_pool`, reached only by the launchpad's `migrate` CPI), and
`p.graduated = true` is written in exactly one place, so **no creator action can
create, seed or skip a pool.** The 404's difference is both *when* and *what the
condition reads*: the pool is seeded **when the public mint is over** (R27), out
of the first **9 ETH / 180 SOL** of the raise, escrowed from the first mint
onward. *(Corrected 2026-10-10 on both counts: this read "seeded at launch from
the auction's first 20 ETH" — 20 ETH is a withdrawn figure, and "at launch" is
precisely what the firing change moves. "Only *when*" was wrong too: the
launchpad's graduation gates read money raised, never supply sold, so this is a
new gate of a new kind.)* What carries over unchanged is the **shape** — the
venue creates and seeds the pool, `graduated` is written in exactly one place,
and the firing call is permissionless — not the condition.

### 21.4 The $20,000 floor — what it fixes, what it costs, and the one question it reopens

> **CORRECTED twice on 2026-10-09.** *"The minimum raise is \$20,000, not 200
> ETH. The first \$20,000 raised goes to the pool, mandatory — that's roughly 8
> ETH on EVM or roughly 180 SOL on Solana… If the raise doesn't clear \$20,000,
> everything refunds and the launch fails. The pool fires the moment the
> threshold clears."* The 200 ETH and 20 ETH figures are both withdrawn.

**One number, TWO jobs — changed 2026-10-10.** \$20,000 is the fail threshold and
the pool's funding. **It is no longer the trigger.** Below it everything refunds;
everything above it goes to the creator's wallet per mint; and **the pool fires
only when the public mint is over**, not when the floor clears. *Founder:* **"the
pool goes live only after the mint completes in full. During the mint the pool
doesn't exist — there's no market to buy and dump against, so the first buyers
can't set a price that discourages everyone else from minting. The wall stays
as-is; this is a sequencing change, not a rate change."**

> ## ⚠️ R27 — THE FIRING PREDICATE, AND WHY "COMPLETES IN FULL" CANNOT BE THE
> WHOLE OF IT
>
> **"The mint completes in full" is an event this document does not define.**
> *"mint completes"*, *"mint completion"*, *"fully minted"*, *"sold out"*: zero
> occurrences before this revision. Neither does the launchpad — `MarketStatus`
> has two variants, `Active` and `Graduated`, and every graduation gate it has
> reads **money** (`graduation_sol_threshold`, `fixed_raise_target`), never
> supply sold or time elapsed. So this is a **new gate of a new kind**, not the
> existing one moved.
>
> **And taken literally the change strands the ordinary launch.** §21.4's own
> arithmetic two paragraphs down: a full mint-out raises \$50,000 at any
> collection size, so **the floor is 40% of a mint-out**. A launch that sells
> anywhere from 40% to 99% therefore *clears the floor* — so nothing refunds —
> and *never completes* — so the pool never fires. That band is not an edge
> case, it is the **modal outcome**: the launch would hold NFTs, tokens and a
> working structural peg, with the seed escrowed for ever and no venue at all.
> The repo names this hazard as a standing rule in its own voice:
> *"a bucket whose only exit is a threshold most launches never cross is a
> permanent loss"* (`programs/sigma-launchpad/src/lib.rs:3275`), which is why
> `sweep_stalled_lp_reserve` and `STALL_PERIOD_SECONDS = 90 days` exist.
>
> **So the predicate is a disjunction, and the second arm is mandatory:**
>
> ```
> the pool fires when   publicMinted == 0.5 N   OR   now >= MINT_DEADLINE
> ```
>
> - **`MINT_DEADLINE` is a committed, immutable creation-time constant**, in the
>   same family as `earliestReleaseAt`, the pool floor and the auction's sealed
>   reserve — public at creation, no oracle, no authority able to move it. Its
>   length is **D37**.
> - **Firing is permissionless and authority-free**, on the house pattern §21.3
>   already cites: `Migrate` has no authority (its only `Signer` is `payer`, and
>   that grants nothing), and it fires on a state check alone. Nobody can
>   accelerate, veto or skip it. `bounty-escrow` is the precedent for the
>   mandatory deadline that makes a path permissionless — *"no bounty can
>   strand: the deadline is mandatory"* — a shape §18.3 already copies for bids.
> - **A mint that stalls above the floor FIRES; it does not refund.** This is
>   forced, not chosen: §21.4's escrow-ordering invariant is that *"creator
>   payments begin only once [the pool's share] is full — so the refund case can
>   only arise before the pool is funded, when nothing has been paid out,
>   otherwise a failed launch would have to claw back money the creator already
>   holds."* Above the floor the creator has been paid, so refund is already
>   excluded. The pool therefore fires with exactly the escrowed floor behind it,
>   against whatever float actually sold.
> - **The unsold remainder is not minted.** `N` was fixed at creation and R19n is
>   a count identity over the NFTs that exist, so a short mint leaves a smaller
>   collection, not a broken invariant — but the 1:1 public/vault mint means the
>   vault's lot is smaller too, and **§21.1's 0.5/0.3/0.2 split is a split of
>   what MINTED, not of `N` as configured.** That reading has to hold or R19n
>   fails on every short mint; it is stated here because nothing said it before.

> **The ordering invariant that makes the refund safe:** the pool's share fills
> **first** and is escrowed; creator payments begin **only once it is full**. So
> the refund case can only arise before the pool is funded, when nothing has
> been paid out — otherwise a failed launch would have to claw back money the
> creator already holds. The decision's two clauses are consistent only in that
> order, and it is stated because the per-mint payout invites the other one.

#### ☑️ Three numbers the decision determines without naming them

The \$20,000 pool, the 200 M token side and the 1 : 1 backing **jointly fix the
opening peg** — it is derived, not chosen:

```
opening token price  = $20,000 / 200,000,000            = $0.0001
one NFT              = slice × price = (1e9 / N) × $0.0001
```

| N | slice | **opening NFT peg** | a full public mint-out at the peg raises |
|---|---|---|---|
| 10,000 | 100,000 tokens | **\$10.00** | **\$50,000** |
| 100,000 | 10,000 tokens | **\$1.00** | **\$50,000** |

**The full mint-out raise is \$50,000 whatever the collection size** — 0.5 N NFTs
at `$100,000/N` each — so the \$20,000 threshold is **40% of a full mint-out**,
and a launch fails unless two fifths of the public half sells. Those three
figures are worth stating because nobody chose them: they fall out of the
others, and the product copy will quote them.

**And the peg is a FLOOR, not a target.** The blind auction clears wherever
bidders take it, which is normally *above* the peg; the token backing is what
sits underneath. A mint that cleared *below* the peg would be instantly
drainable — mint, redeem, repeat — so the auction's hidden reserve (§18) and the
peg are the same guard rail seen from two sides.

#### ⚠️ The depth, in dollars, because it is chain-independent

A constant-product pool's impact depends only on the buy as a fraction of the
quote side, so at a **\$20,000 pool**:

| buy | % of the pool | price impact |
|---|---|---|
| **\$494** | 2.5% | **5%** — the founder's own threshold |
| \$1,000 | 5% | **10.3%** |
| \$2,000 | 10% | **21.0%** |
| \$5,000 | 25% | **56.2%** |

**So the 5% test is met only by buys under about \$500.** Per chain at open, the
same pool reads very differently in native units — **9 ETH** means a **1 ETH buy
moves the price 23.5%**, while **180 SOL** means a 1 SOL buy moves it **1.1%**
*(corrected 2026-10-10: this read "roughly 8 ETH … 26.6%", an intermediate
figure withdrawn when the floor settled at 9 ETH; 23.5% is `(10/9)² − 1` and
agrees with the depth table above)* — which is an artefact of the unit, not of the design, and is
exactly why the dollar framing is the one to quote.

**This is an accepted cost now rather than a contradiction** (the 200 ETH figure
that made it one is withdrawn): the pool fires **late** and shallow (R27), and
§21.5's arbitrage is what **bounds** the price from pool-open onward —
during the mint there is no pool, so there is no price to defend. **D30** keeps its optional refinement:
hold \$20,000 as the floor and trigger, and send ~10% of the raise above it to
the pool as well — a \$200,000 raise then gives a \$38,000 pool (5% at a \$938
buy) and a \$1 M raise a \$118,000 pool (5% at \$2,914), with the creator still
taking ~90% above the floor.

#### ☑️ DECIDED — fixed native constants, no oracle. D32(a) is dead.

> **The founder's words, 2026-10-09:** *"D32(b) — fixed asset, no oracle. The
> pool floor is 9 ETH on EVM or 180 SOL on Solana, committed constants, not a
> dollar amount. The contract never reads a price. The dollar value drifts with
> the market, and that's the accepted cost — same shape as the hidden bid floor.
> D32(a) is dead."*

```
POOL_FLOOR_WEI      = 9 ether          // EVM
POOL_FLOOR_LAMPORTS = 180 * LAMPORTS_PER_SOL   // Solana
```

**So the \$20,000 is the anchor these were set from, not the rule.** The rule is
9 ETH and 180 SOL. **This keeps the architectural property intact across the
whole 404 design: no part of it reads a price, on any path, for any purpose** —
the wall (§6), the roll fee (R21), the auction's reserves (§18.2) and now the
pool floor are all committed creation-time constants.

**"Committed" here means fixed at creation, not hidden** — the same reading the
roll fee took (§20.6). A pool floor must be **public**: it is the threshold that
decides whether a bidder's money comes back, and a bidder who cannot see it
cannot judge the risk they are taking. Nothing is gained by hiding it, unlike
the auction's reserve, whose whole function is to reject unseen.

**The drift is the accepted cost, and it has one shape worth naming.** At the
anchor both floors are ~\$20,000. They then drift **independently**: if ETH
doubles and SOL does not, the EVM floor is ~\$40,000 while the Solana floor is
still ~\$20,000, so **the two chains' thresholds diverge in dollar terms** and the
same product is twice as hard to launch on one as the other. That is the same
drift Bagwork accepted for `FLOOR_SOL` / `FLOOR_ETH` and the same reasoning —
*"a native-asset constant, not a dollar peg"* — and it is the price of the
no-oracle property rather than an oversight.

#### ☑️ And one invariant that survives the drift completely

Because the threshold **and** the peg both derive from the same constant, their
ratio is structural:

```
peg per NFT   = 5Q / N            (Q = the pool floor, N = collection size)
full mint-out = 0.5N × 5Q/N = 2.5Q
threshold / mint-out = Q / 2.5Q = 40%
```

**The fail threshold is always 40% of a full public mint-out at the peg — on
both chains, at any price, for any collection size and any supply.** Nothing
drifts out of it. At the anchor it reads:

| | pool floor | token price | peg per NFT (N = 100,000) | full mint-out | threshold |
|---|---|---|---|---|---|
| EVM | **9 ETH** | 4.5e-8 ETH | **0.00045 ETH** (~\$1.00) | 22.5 ETH | **40%** |
| Solana | **180 SOL** | 9.0e-7 SOL | **0.009 SOL** (~\$1.00) | 450 SOL | **40%** |

At N = 10,000 every peg figure is ten times larger and the 40% is unchanged.
**That 40% is the launch's real gate**: two fifths of the public half must sell
or everything refunds.

#### ⚠️ The depth, unchanged by the denomination

A constant-product pool's impact depends only on the buy as a fraction of the
quote side, so the founder's 5% test lands at **2.47% of the pool** either way:

| | a 5% price impact needs a buy of | a 1-unit buy moves |
|---|---|---|
| EVM (9 ETH) | **0.222 ETH** (~\$494) | **23.5%** |
| Solana (180 SOL) | **4.45 SOL** (~\$494) | **1.1%** |

Both pools are the same size at the anchor — the "1 ETH vs 1 SOL" gap is a unit
artefact, not a design difference. **The pool is thin by the founder's own
measure and that is the accepted trade**: it fires **with** the floor rather than
waiting for depth — and, since 2026-10-10, only once the mint is over (R27) —
and §21.5's arbitrage is what **bounds** the price from that point on.
**D30** keeps the optional refinement — hold the floor as the trigger and send
~10% of the raise above it to the pool as well, which at a 22.5 ETH mint-out
would roughly double the pool's depth while the creator still takes ~90% of
everything above the floor.

### 21.5 The arbitrage loops — the revenue engine, its two directions, and the band the tax sets

**These loops are the product.** Everything else in §21 exists so that they can
run: the pool gives the token a price that moves, the vault gives the NFT a floor
that does not, and the gap between them is what a loop closes. Each closure is
**three taxed trades**, so the loops are the volume Sigma's 1.3% is charged on
(D41) — which makes this section the revenue model, not a safety analysis.

Reading them as *the peg's defence* is the older framing and it inverts cause and
effect. A peg nobody can diverge from produces no loops and no volume; a token
with no peg produces no returning trades. **What the design sells is the band** —
wide enough that divergence happens often, narrow enough that correcting it pays.
The price bound is the by-product; the fee is the point. (The front of this
document states this first; §21.8's mechanism 2 carries the same reframing and the
tension it creates.)

Two corrections to the decision as given, one editorial and one structural.

**(a) The directions are swapped.** The decision says *"if the pool price drifts
above the peg, traders buy tokens on the pool and redeem for NFTs; if it drifts
below, they buy NFTs and swap for tokens."* Both lose money as written. The
profitable loops are the other way round:

| pool price vs peg | the profitable arb | which legs it needs |
|---|---|---|
| **above** the peg (tokens dear) | **buy an NFT, redeem it for a slice, sell the tokens into the pool** | marketplace buy + **peg redemption** (Path 1) + **the pool sale** (Path 3) |
| **below** the peg (tokens cheap) | **buy tokens in the pool, peg them into an NFT, sell the NFT** | pool buy (Path 3) + **peg-back-in** (Path 4) + **the NFT sale** (Path 2) |

> ⚠️ **Corrected 2026-10-10 — this column used to name two legs per loop and
> each loop has three.** The omitted leg is the one that realises the profit:
> above the peg it is the pool sale, below it the NFT sale. Both are charged
> (§15's table, as it now stands: **every** leg carries the 1.3% — Path 2 gained
> it under D40, Path 4 under D41 — and the royalty rides each leg that involves
> an NFT). The band arithmetic below was computed from the two-leg ledger and is
> corrected with it. *(This note first read "Path 2 carries the royalty off the
> seller's proceeds — and the seller there is the arbitrageur", which was the
> incidence question D41 dissolved: the tax falls on both sides of every trade,
> so there is no side to assign.)*

Worth fixing in the prose because these loops are the engine, not a footnote — a
transposed description of the thing that generates the fees gets copied into
comments, tests and product copy, and each copy is harder to correct than the
last.

**(b) The band in which the HARD arb pays is a RATE, not a token count — and
since D41 the tax sets its floor while the royalty only widens it.** The below-peg loop needs a
**peg-back-in**, which is where the fee is charged, so it must clear
`slice + fee` of cost against one NFT's worth of value. With
`fee = slice × r` (R21, §21.7) that ratio cancels:

```
cost of the below-peg loop   c = 2r + 3.9%     (three taxed legs: pool buy 1.3% + roll fee r AND 1.3% + NFT sale royalty r AND 1.3%)
hard arb pays once           P / p  >  1 + c   →  the pool is  c/(1+c)  below the peg
```

| royalty `r` | roll fee at slice 50,000 | loop cost `c = 2r + 3.9%` | the hard arb pays once the pool is |
|---|---|---|---|
| **5%** (the cap) | 2,500 tokens | **13.9%** | **≈12.2% below peg** |
| 1% | 500 tokens | **5.9%** | **≈5.6% below peg** |
| 0% | 0 | **3.9%** | **≈3.8% below peg** — **the tax is the floor now, not the royalty** |

> ➕ **Widened twice on 2026-10-10, by D40 and then D41.** The original table
> read 4.76% / 0.99% / 0% — the roll fee alone. D40 gave the marketplace sale
> its 1.3% (→ `2r + 2.6%`), and **D41 made the 1.3% a transactional tax on every
> trade**, which adds the roll leg as well (→ `2r + 3.9%`) and removes the
> incidence question entirely: there is no buyer-or-seller to settle, because
> both sides of every trade are taxed. **Three legs of this loop are now
> charged**, and the zero-royalty row is the one to read twice — at `r = 0` the
> peg was once described as *"enforced exactly"*, and it is now enforced no
> tighter than **3.9%**, because the tax does not depend on the creator's
> choice at all.

> ⚠️ **Corrected 2026-10-10. The old table read 4.76% / 0.99% / 0% and counted
> the ROLL FEE ALONE.** §21.7 settles why that is too narrow in its own words —
> quoted here **as §21.7 then read**, before D40 moved the figure:
> *"One number now does three jobs — `royaltyBps` governs the royalty on a peg
> redemption (§16), the royalty on a marketplace sale (§20.4), **and** the roll
> fee. So a grinder's cost per cycle is `2r + 1.3%` in value terms — **11.3% at
> the 5% cap**, 3.3% at 1%."* That is **this same loop**, so the document carried
> two figures for one journey — 4.76% here and 11.3% there — and the three-jobs
> reasoning is the correct one. *(Both numbers have since risen by 1.3 points:
> D40 gave Path 2 the 1.3% stack, so the loop is `2r + 2.6%` and §21.7 now reads
> 12.6% at the cap. The reasoning is untouched — only the count of charged legs
> changed.)* The `r = 0` row also could not have been right:
> the peg is never "enforced exactly", because the pool buy carries the 1.3%
> stack whatever the royalty is.

**The band is independent of collection size**, which is the whole point of the
change: at a 5% royalty it is 4.76% whether the collection is 10,000 items or
100,000. Set against the above-peg side — a redemption costing `r + 1.3%`,
so ~6.3% — **the peg is now two-sided and tight, within about five to six per
cent either way.**

> **☑️ D31 IS DEAD, and the fee change has superseded the number it left
> behind.** The founder's call: *"The fee doesn't break the below-peg
> arbitrage — it just makes it slightly less profitable, and the squeeze
> incentive still holds."* Right on both counts, and revision 4's "unenforced
> below" framing was withdrawn with it: **the peg is a floor, not a target**
> (§21.4), so above the band it works by **attraction** — a token under its hard
> backing is a buy for anyone who believes the floor is real — and at the band's
> edge the **hard arb** fires mechanically.
>
> **And the one consequence this document carried forward is now gone too.**
> Under the flat 50,000 the band was `fee / slice`, so it was 33% at N = 10,000
> and 83% at N = 100,000, which made the collection size a *market* decision.
> With a proportional fee the band is `r` and **N drops out entirely** —
> collection size is back to being an accounting question (R19n, D21) and
> nothing else.

### 21.6 The squeeze, and what actually protects against it

The decision's protection is sound on the token side: **the pool's token side is
always 200 million regardless of how many NFTs have minted**, because it comes
out of the vault at launch rather than accruing with mint progress. So thin mint
participation cannot thin the pool's tokens.

**But the ETH side is the binding constraint, and it is the one that stays
thin.** §21.4's arithmetic is the squeeze in numbers: with **9 ETH** on the
quote side, the first 1 ETH of real buying moves the price **23.5%** whatever the
token side holds. **A constant-product pool's depth is set by the smaller side in
value terms**, and at open both sides are equal by construction (that is what
"opens at the peg" means) — so 9 ETH of quote is 9 ETH of depth, and 200 million
tokens does not change it. **D30's optional scaling is therefore the squeeze fix
too**, and the 200-million figure is what stops the token side from being
*worse*, not what makes the pool deep.
>
> ⚠️ **Corrected 2026-10-10, and the correction makes this worse rather than
> better.** This paragraph was computed on **20 ETH**, a figure withdrawn twice
> over (§21.4 records the 200 ETH and 20 ETH framings as both dead), and quoted
> its impact as **10%** — which is right for a 20 ETH pool, `(21/20)² − 1 =
> 10.25%`. The live floor is **9 ETH**, less than half, so the true impact of the
> same 1 ETH buy is **23.5%** — `(10/9)² − 1`, agreeing with §21.4's depth table.
> **The squeeze this section calls "accepted by design" is therefore more than
> twice what the section measured.** Nothing about the decision changes — D30
> closed on the thin pool knowingly, and §21.4 already quotes the \$494-moves-5%
> figure from the 9 ETH table — but the number here was understating it.

With the floor at 9 ETH, the squeeze
on the quote side is **accepted by design** — the pool fires **late** and
shallow (R27), and §21.5's arbitrage is what **bounds** the price once it is
live. *(§21.8's mechanism 2 therefore has a timing qualifier: the band exists
from pool-open, not from the first mint.)*

> **One thing the pool-locked NFTs give the product, which is worth naming
> because it is not obvious:** the 0.2 N NFTs whose slices fund the pool stay in
> the vault as rollable inventory, so the pool's backing and the trait lottery
> are the **same** 20% of the collection doing two jobs. That is why the roll can
> stay free of the vault's accounting (R19n's count argument) while the pool is
> permanently funded. It is the neatest part of this revision and it only works
> because a roll conserves the count.

---

### 21.8 ☑️ D30 closed — the thin pool, accepted, and the three things that carry it

> **DECIDED 2026-10-09.** *"The pool stays at 9 ETH / 180 SOL for the life of
> the launch. The vesting mechanic meters new supply into circulation over time,
> so the thin pool isn't facing a sudden dump of unlocked tokens. The two-sided
> peg arbitrage defends the price within five to six percent either way, and
> depth arrives from volume rather than from a bigger slice of the raise."*

**The pool is fixed for the life of the launch** — floor to the pool, everything
above to the creator per mint, no scaling and no compounding. §21.4's arithmetic
is therefore permanent and is the number to quote: a **\$494** buy moves the
price 5%, a **\$2,000** buy moves it 21%.

**The three supports, checked:**

1. **⚠️ The vesting CAPS new supply at 0.3 N — but "at the creator's pace" is a
   total, not a rate, and the release is not the only path.** *(Corrected
   2026-10-10.)* The 0.2 N behind the pool is **never drawn below** (R19n, N59,
   N64) — a quota rather than a cohort, since D39 closed the draw over the whole
   vault, so no particular NFT is reserved and the *count* is what holds. That
   half is solid; the gate that holds it is the floor, not the release. The 0.3 N is where the claim overreaches, two ways.
   **One: nothing paces it.** R18 and N46 bound the quantity, not the rate —
   N46's own words are *"in as many tranches as asked up to the creator's 0.3 N
   lot"*, and one is a number of tranches, so the whole 3e8 may be released in a
   single call the moment `earliestReleaseAt` passes. **Two: §18's second
   auction is a second path**, and A7 calls that lot *"the creator's secondary
   **auction** inventory"* — §18.2 even records the incentive to fire it *"when
   the floor is high"*. §21.8 cites no part of §18, and §18 is not subordinated
   to R18's date gate or R19n's cap anywhere. So the honest form of mechanism 1
   is **"the total is capped at 0.3 N"**, not "there is never an unlock event":
   3e8 tokens can reach circulation in one settlement against a pool where
   §21.4 says a \$2,000 buy moves the price 21%. Whether §18's auction must
   route through the release path — inheriting its gate and its cap — is the
   open question this leaves, and it is the same question as D19's subject. So the thin pool is
   never facing an unlock event — a real structural answer rather than a hope.
   *One qualification, because the claim is about **new** supply:* the public's
   0.5 N is already circulating from mint, and for those holders the brake is
   the wall at 20% per 24 h **on Sigma-routed sales only** — and nothing at all
   on a transfer out (D29). The vesting covers the vault; the wall covers the
   venue; the gap between them is the one D29 accepted.
2. **⚠️ The band is TWO-SIDED, which is the load-bearing half of the claim — but
   it is 5–6% only near a 2.4% royalty, not at the cap.** *(Corrected
   2026-10-10; the figures below replace "royalty plus 1.3% ≈ 6.3%" above and
   "`r/(1+r)` = 4.76%" below, both of which counted two legs of a three-leg
   loop — §21.5.)* Each loop's third leg is the one that realises the profit and
   it is charged:

   | | the loop's legs, every one taxed (D41) | cost at `r` | at the 5% cap | at `r = 0` |
   |---|---|---|---|---|
   | **above** the peg | marketplace buy (1.3%) + redemption (`r` + 1.3%) + pool sale (1.3%) | `r + 3.9%` | **8.9%** | **3.9%** |
   | **below** the peg | pool buy (1.3%) + roll (`r` + 1.3%) + NFT sale (`r` + 1.3%) | `2r + 3.9%` | **13.9%** | **3.9%** |

   *(Settled 2026-10-10 by D40 then D41. D41 removed the incidence question by
   making the 1.3% a transactional tax on both sides of every trade, which also
   reversed the roll leg's exemption — so all three legs of each loop are
   charged and the two sides share a **3.9% floor independent of the royalty**.)*

   So the quoted *"five to six percent either way"* lands at **no single royalty
   value** — and after D40 and D41 it is not close at any value: at the 5% cap
   the band is **8.9% above and 13.9% below**, and at a **0%** royalty it is
   **3.9% either way**. The floor is now set by the tax rather than by the
   creator's choice, so no royalty setting brings the band near the quoted five
   to six percent.

   > ➕ **AND D41 REFRAMES WHAT THIS MECHANISM IS FOR.** *Founder:* **"the arb
   > loops are the product, not a side effect… the peg isn't a defense mechanism
   > — it's the thing that keeps the loops firing, and the loops are the revenue
   > engine."** So mechanism 2 does two jobs at once: it bounds the price *and*
   > it is the volume the 1.3% is charged on. ⚠️ **Which makes the tax rate and
   > the loop frequency pull against each other, and that tension is worth
   > stating because nothing else in this document does.** Every leg taxed
   > widens the no-arb band, and a wider band means the price drifts further
   > before any loop is worth running — so raising the tax lowers the volume it
   > is charged on. At the cap the pool must diverge **13.9%** below backing
   > before a correcting loop pays. A revenue engine whose fee sets its own
   > activation threshold is a real design choice rather than a free one. The two-sidedness itself is untouched, and it
   still only arrived when the roll fee went proportional (§21.7).

   > **⚠️ AND D30 WAS CLOSED ON THE OLD NUMBER.** The decision accepted the thin
   > pool because *"the two-sided peg arbitrage defends the price within five to
   > six percent either way"*, and §21.4's depth table says a **\$494** buy moves
   > the price 5% while a **\$2,000** buy moves it 21%. At the 5% royalty cap the
   > hard arb does not fire until the pool is ~10% below backing, which is a
   > materially weaker defence than 4.76% implied. **This does not reopen D30 —
   > that is the founder's call, and the mechanism is unchanged in kind.** What
   > changes is the number the decision quotes, and a creator choosing a high
   > royalty widens the band rather than tightening it — the opposite of the
   > intuition that a bigger royalty means a better-defended peg.
3. **⚠️ "Depth arrives from volume" needs one more step, and R26 is the step.**
   Volume no longer deepens the pool directly: the protocol's LP share is
   **Sigma's revenue, not reinvestment** (R26), so nothing is added back. What
   volume produces is **LP yield**, and **R26's pro-rata split is what pays it to
   outside providers** — so the chain is `volume → fee yield → outside providers
   add liquidity → depth`. One link longer than the sentence, and the link is a
   behaviour rather than a mechanism: **depth arrives when providers choose to
   supply it, and R26 is what makes that worth doing.** Stated because the
   shorter version reads as a mechanism, and someone would then not build the
   thing that attracts them.

### ☑️ 4. The pool defends the peg; it does not absorb every exit

> **CONFIRMED 2026-10-09, and it is the frame the other three sit inside:**
> *"The dynamics hold — vesting meters supply, the NFT-side squeeze absorbs
> selling pressure, and the polite exit is the NFT side, not the pool. The pool
> only has to defend the peg, not absorb every exit."*

**This is the argument that makes a \$20,000 pool reasonable rather than
alarming, and it is structural.** A holder leaving does not have to route
through the pool at all:

| who wants out | their exit | what it costs the pool |
|---|---|---|
| an NFT holder | **sell the NFT on the marketplace** (path 2) — the buyer is another collector paying real money | **nothing.** No pool trade, no wall, no depth consumed |
| a token holder | sell into the pool (path 3) | depth, and the wall rate-limits it |
| …or the same holder | **peg into an NFT and sell that** (path 4 then path 2) | the roll fee, and **nothing from the pool** |

> **☑️ PRECISED 2026-10-10:** *"Both the pool and the NFT side are exits — the
> design accepts that. The wall meters the pool leg, the NFT market absorbs the
> other, and the peg arb holds the band between them."*
>
> Earlier drafts of this section said "the NFT market is the exit and the pool is
> the peg's instrument", which is too strong in one direction: **the pool plainly
> is an exit** — path 3 is selling tokens into it. The accurate statement is
> **two exits, metered differently, linked by the peg**:
>
> | exit | what meters it | what it costs the pool |
> |---|---|---|
> | the **pool leg** (sell tokens) | **the wall** — 20% of the balance per 24 h, through a Sigma venue | depth |
> | the **NFT leg** (sell the NFT) | the marketplace's own liquidity — collector bids | nothing |
> | **the band between them** | **the peg arbitrage**, ~5–6% either way (§21.5) | — |
>
> So the pool is **an exit the wall rate-limits**, not an exit the design
> pretends away — and the NFT market is the one that needs no ETH depth at all.
> The peg is what keeps the two prices honest against each other, which is why
> a holder choosing between them is choosing a route rather than a discount.

**So they are two exits with two different meters, and only one of them needs
depth measured in ETH.** The NFT side's
capacity is the number of collectors, not 9 ETH, and the "squeeze" is that
selling pressure lands on NFT bids rather than on a constant-product curve.

**The limit, named because it is where the thinness finally bites.** The
NFT-side exit is as deep as NFT demand. When NFT bids thin out, the peg converts
NFT selling pressure *into* token selling pressure — no bid for the NFT, so
redeem it for the slice and sell the tokens — and **the pool is the backstop even
though it is not the primary exit.** That is exactly the moment §21.4's
arithmetic applies, and it is also exactly what the **wall** is for: it
rate-limits how fast that converted pressure can reach the pool. The four
mechanisms compose rather than overlap —

```
vesting        meters NEW supply into circulation        (R18, R19n)
the NFT market absorbs exits while collectors bid        (path 2)
the wall       rate-limits pool-bound flow at 20%/24h    (R2, R22)
the peg arb    holds the band within ~5-6%               (§21.5)
```

**So the accepted position, in one line:** the pool is thin and fixed, and that
is survivable because it is not the exit — vesting stops a supply shock reaching
it, the NFT market takes the ordinary exit, the wall meters whatever converts
into pool-bound selling, the peg's two-sided arbitrage holds the band, and depth
is earned by paying outside liquidity providers their share of the flow rather
than bought with a larger slice of the raise.

### 21.7 ☑️ The roll fee, made proportional — and the one thing it couples

> **DECIDED 2026-10-09.** *"Let's make the roll fee dynamic instead of a fixed
> token count. The fee should equal the creator's chosen royalty rate times the
> peg value — the peg is supply divided by NFT count, a creation-time constant,
> so no oracle needed. At a 5% royalty, a 50-grand NFT costs 2,500 to roll; a
> cheap NFT scales down proportionally. The fee always tracks the NFT's value,
> so it's meaningful at every collection size instead of trivial at small N and
> punitive at large N."*

```
slice     = TOTAL_SUPPLY / collectionSize          // creation-time, the peg
ROLL_FEE  = slice × royaltyBps / 10_000            // creation-time, in tokens
```

**Both inputs are creation-time constants, so the fee is one** — it is computed
once at launch and stored, or derived from two stored numbers, and either way
**nothing is read at runtime**. The architectural property holds: no part of the
404 contract reads a price. The founder's worked example checks: a slice of
50,000 tokens at a 5% royalty is a **2,500-token** fee, which is `S/N = 50,000`,
i.e. a 20,000-item collection on a billion supply.

**What it fixes, in one line:** the flat 50,000 was `0.5 slices` at N = 10,000
and `5 slices` at N = 100,000 — *"trivial at small N and punitive at large N"*,
exactly as the founder says, and §21.5's band moved with it from 33% to 83%.
Proportional, the fee is `r` of an NFT's value at every size and **the band is
`r` everywhere**.

**One number now does three jobs.** `royaltyBps` governs the royalty on a peg
redemption (§16), the royalty on a marketplace sale (§20.4), **and** the roll
fee. So a grinder's cost per cycle is `2r + 3.9%` in value terms — **13.9% at
the 5% cap**, 5.9% at 1%, **3.9% at `r = 0`** *(was `2r + 1.3%` / 11.3%; D40 gave
the marketplace-sale leg its 1.3% and D41 gave the roll leg its own, so all three
legs are taxed — and the zero-royalty case now has a brake where it had none)* — which is the anti-grind brake expressed as a rate
rather than a flat figure, and it scales with the thing being ground.

> **⚠️ AND THE COUPLING IS THE ONE THING TO DECIDE: at `royaltyBps = 0` there is
> no roll fee, and therefore no grind brake at all.** The flat 50,000 braked
> the vault regardless of what the creator chose; a proportional fee is the
> creator's choice by construction. At `r = 0` a cycle costs 1.3% and the trait
> lottery is near-free — which is either a legitimate product ("free rolls", a
> creator competing on friction) or an unintended hole, depending on whether
> Sigma wants the vault defended independently of the creator's royalty.
> **D33**: either accept it, or floor the roll fee's rate independently (a
> `MIN_ROLL_BPS` of 50–100 bps, which keeps the 0-royalty launch viable while
> keeping a cycle from being free). **Recommended: accept it**, and say in the
> creation UI that a 0% royalty means free rolls — the creator is choosing it
> with the trade visible, and §21.5's peg is *tighter* at `r = 0`, not looser.

### The roll leg's only charge, and who receives it

> ⚠️ **SUPERSEDED BY D41 (2026-10-10) — the roll leg now carries the 1.3% like
> every other trade.** Kept as the record of what was decided on 2026-10-09 and
> of why it changed: the original reasoning was that a roll moves no value out of
> the system, and D41's reframing is that the 1.3% is a **transactional tax on
> every trade** rather than a charge on value leaving. Both arbitrage loops gain
> a leg's worth of tax as a result (§21.5).
>
> **DECIDED 2026-10-09 (superseded):** *"The roll leg carries only the creator's royalty — no
> Sigma 1.3% on that leg. Sigma's fee applies to the swap and market legs
> only."*

So the four paths divide cleanly along who is being paid for what:

| | charged | to whom |
|---|---|---|
| peg redemption (NFT → tokens) | royalty + **1.3%** | creator + the stack |
| marketplace sale | royalty | creator |
| token sale into the market | **1.3%** + the wall | the stack |
| **the roll leg** (tokens → NFT) | **the royalty rate alone** | — see below |

**The principle underneath it, worth naming because it makes the matrix
memorable: the creator earns on an NFT crossing; Sigma earns on a market
trade.** The roll leg crosses the peg without touching a market, so it carries
the creator's rate and no venue fee.

> **⚠️ WHICH REOPENS D27, because two decisions now disagree about where the
> roll fee goes.** On 2026-10-09 the founder said *"The fee goes to Sigma's
> treasury"* — decided when the fee was a flat 50,000, a thing separate from the
> royalty. Today's wording says the roll leg *"carries only the **creator's**
> royalty"*, and the fee is now literally the royalty rate applied to the peg.
> **Those point to different recipients**, and at a 5% royalty on a
> 20,000-item collection it is 2,500 tokens per roll either way.
>
> **Recommended: the creator**, on three grounds. It is what "the creator's
> royalty" says. It makes `royaltyBps` one number with one recipient across all
> three of its incidences (§16, §20.4, here) instead of one number with two.
> And it **dissolves D27's open problem**: no Sigma treasury path accepts a
> launch token today — every fee in the repo is *"ALWAYS denominated in SOL"*
> (`programs/sigma-dex/src/lib.rs:949`) — whereas the creator is already paid
> the royalty in launch tokens on the redemption leg, so the roll fee rides a
> rail that has to exist anyway. **One word closes it.**

**Three things this withdraws or dissolves:**

- **The flat `50,000`** and every figure derived from it.
- **D26 dissolves.** "50,000 of what, and how many slices?" was a question about
  a flat number; a proportional fee answers it structurally — the fee **is** `r`
  of a slice, in tokens, by definition. The 100,000-vs-10,000-item ambiguity
  behind it no longer changes anything.
- **§21.5's size-dependent band**, and with it the claim that collection size is
  a market decision. It is an accounting decision again (R19n, D21).

---

---

## Appendix A — the brief, verbatim (2026-10-09)

> Build a sell-rate limiter contract for three networks: Solana, Robinhood EVM,
> and Mainnet Ethereum. The logic is identical across all three — only the
> network-specific implementation differs.
>
> The limiter gates token transfers from any wallet that received tokens via the
> 404 NFT-to-token swap. A wallet can sell at most twenty percent of its total
> token balance per twenty-four-hour rolling window. The limiter tracks
> cumulative sells per wallet per window and blocks any transfer that would
> exceed the cap.
>
> The wall lifts automatically when the token's market cap drops below one
> thousand dollars — at that point the limiter stops enforcing and holders can
> sell freely. The check reads the current market cap from the oracle or pool
> price feed.
>
> The limiter applies only to wallets that acquired tokens through the swap
> path, not to wallets that bought from the liquidity pool or received tokens
> any other way. Exempt wallets are identified by the swap transaction that
> credited them.
>
> Edge cases to handle: partial sells that don't fill the window, wallets that
> swap multiple NFTs over time, and the transition moment when the wall lifts —
> no retroactive enforcement, just a clean stop.
>
> Still design only, nothing deployed until I say go.

## Appendix A2 — the decisions, verbatim (2026-10-09, revision 2)

> The wall-lift threshold is a native-asset constant per chain — ten SOL on
> Solana, half an ETH on Ethereum and Robinhood. No USD anchor, no oracle read.
> The sensitivity table in §7.4 stays as a reference document, not a decision
> point.
>
> The limiter runs as a standalone program the 404 swap contract calls directly
> when it credits tokens — no Token-2022 transfer hook on the mint. That keeps
> the mint's single hook slot free for other launches and avoids the
> Bagwork/Gold/paperhands collision.
>
> The lift stays a one-way latch with the one-hour dwell and permissionless
> pokeLift, as written.
>
> The 404 swap contract doesn't exist in this repo yet — the limiter and the
> swap are one round, since a swap that credits without calling the limiter
> creates unlimited wallets silently.
>
> The chain matrix in docs/TOKEN_CONTRACTS_SPEC.md needs a third column for
> Ethereum mainnet. Mainnet also raises one open question: if a mainnet 404
> launch pairs on a third-party AMM, mcap is unreadable and the launch can never
> lift — flag that as a known limitation.
>
> Clarify the Bagwork §4.4 example row so it's obvious the 200 is cumulative
> across two separate 24-hour windows, not one sale.
>
> Still design only — nothing in contracts/ or programs/ until I say go.

**Where this spec answers something other than what the brief or the decisions
say, and why:**

- **"the oracle or pool price feed"** → **superseded by revision 3: neither.**
  The limiter reads no price at all (§6). Revision 2's answer was "the pool,
  always; never an oracle".
- **"one thousand dollars"** → **superseded by revision 3: there is no
  threshold** (§7). Revision 2 closed it at 10 SOL / 0.5 ETH / 0.5 ETH.
- **"a standalone program the swap calls when it credits tokens"** → adopted in
  full, and it also needs a second call on the way **out** — otherwise nothing
  observes the movement the cap is supposed to meter. Which call that is, is
  D9: a release from custody (recommended) or a CPI from Sigma's four outbound
  instructions. **This is the only place where the decisions as written do not
  by themselves yield an enforceable rule**, and §9.0 is the whole of it.
- **"twenty percent of its total token balance"** → under the recommended
  custody model this narrows to the **escrowed** stack (§4.2, R2a), which is
  also the better fit for the brief's own scoping sentence.
- **"blocks any transfer that would exceed the cap"** → reverts, moving
  nothing, recording nothing (§8, N6).
- **"a clean stop"** → **superseded by revision 3: there is no stop.** The
  brief's third edge case is answered by its absence (§5).
- **"the 200 is cumulative"** → confirmed, with the arithmetic, and revision 1's
  "arithmetic slip" claim withdrawn (§8).

## Appendix A3 — the decision, verbatim (2026-10-09, revision 3)

> he wall is permanent — drop the lift entirely. The latch, dwell, and pokeLift
> machinery all go. The wall is the product: 20% of the bag per 24-hour window,
> forever. That's the contract holders bought, and nobody needs to sell more
> than a thousand dollars before a hundred-thousand-dollar market cap.
>
> That kills three open items at once: the venue-only read problem on mainnet,
> the two-sample dwell attack, and the whole lift-threshold debate. The spec
> should say the wall never lifts, not that it lifts under conditions.
>
> The one thing that stays is the dust clause — 20% of a small stack floors to
> zero, so the remainder would be locked forever. That clause stays so holders
> can still empty a dead stack.
>
> The remaining open question is D9: the swapped stack sits in the holder's
> wallet or in the limiter's vault. The vault is the only model that binds on
> Solana, identical on all three chains, and touches no deployed program.
> Recommend the vault.

**How this document answers it, and the two places it adds something:**

- **"The spec should say the wall never lifts, not that it lifts under
  conditions"** → R8n says it in the normative table; §§5–7 are struck in place
  rather than deleted, so a reader who remembers the lift can see what went and
  why; and §0 states it as a property of the contract ("not temporary").
- **"That kills three open items"** → confirmed, and it kills a **fourth** the
  decision does not name: the creation-time refusal of a quote asset with no
  threshold constant, which was every custom pair. **A stock-paired 404 launch
  is now ordinary** (§6, and `CLAUDE.md` calls custom pairs the flagship
  mechanic). D1, D2, D5 and D15 all close by deletion.
- **"The one thing that stays is the dust clause"** → kept, and **promoted**:
  with no lift it is the design's only termination guarantee, so §4.8 now states
  the exit as arithmetic (42 daily releases to empty 10,000 tokens, 93 for a
  billion) and N19p is the falsification row that matters most.
- **"Recommend the vault"** → *(⚠️ superseded — D9 **closed as E1** on 2026-10-09, §20.5. The reading below was correct when written and is kept as the record of what this message did and did not settle.)* D9 stays open because nothing here says *yes*, but
  the recommendation is now on both sides of the table. Closing it needs one
  word; nothing else in this document is waiting on anything else.
- **What this document adds, unasked but load-bearing:** a partial release
  re-anchors the clock (R4), so under a permanent wall a 1% release pushes the
  next full 20% out by 24 h — a standing cost rather than a temporary one, and
  the swap UI should say "release your full allowance or wait" (§4.8).

## Appendix A4 — the decisions, verbatim (2026-10-09, revision 4)

> Update SELL_RATE_LIMITER_SPEC.md with the 404 NFT hybrid contract model. This
> fee schedule applies only to the 404 contract — do not touch existing price
> points, taxation, or metrics on any other contract.
>
> Fee stack, three layers, all set at token creation:
> * Creator royalty: 0.5% on both Solana and EVM, paid to the creator wallet
>   like a normal token.
> * Liquidity providers: 0.2%.
> * Sigma: 0.6%.
>
> Royalty mechanics:
> * Creator royalty up to 5%, set at creation. It comes out of the seller's
>   proceeds on the NFT-into-vault leg — the buyer pays the same total, the
>   creator skims a slice of the exit.
> * The buy-in leg is free, minus the DEX and swap fee, because the re-roll
>   pitch is the product: swap in, roll for a new trait.
> * The royalty is deducted from the token amount credited to the vault, not
>   from the NFT's value, so the vault's accounting stays clean.
>
> Vault supply mechanics:
> * Creation-time toggle: the creator can choose to vault 50% of supply. The
>   vaulted half is locked inventory that only enters circulation when the
>   creator actively requests release.
> * Release is a permissionless call — the creator calls a function on the
>   contract with the release amount, and the vault releases that tranche on the
>   spot. No approval step, no admin gate. Before the earliest release date, the
>   call reverts. After it, any amount up to the vaulted balance.
> * The vault-minted NFTs carry their own supply slice, so the accounting stays
>   matched: every NFT in the vault has tokens behind it, and the redemption
>   math never breaks.
> * The vaulted NFTs are a vested supply — a supply squeeze to combat market
>   volatility. They only enter circulation when someone swaps in and pulls one.
>
> Blind auction:
> * Optional blind auction on the initial NFT mint before the liquidity pool
>   goes live. Creation-time choice whether it applies to the first half of the
>   mint only.
> * The creator sets a minimum bid floor at creation — for example 0.1 on EVM.
>   The public never sees this floor; bids below it are rejected. The highest
>   valid bid wins the NFT or the token supply, whichever the auction is for.
> * The second auction opens at the live market floor at that moment — not the
>   first auction's clearing price. The first auction sets the initial floor, but
>   the market moves between the two, so the second auction starts wherever the
>   floor actually sits when it fires. That means the second auction can't
>   undercut the community — it starts at the floor and can only go up. The
>   creator's incentive is to time it when the floor is high, which aligns with
>   the buyback loop: release when the floor's up, collect the premium, buy back
>   tokens.
>
> UI/UX:
> * The release call lives in the creator's dashboard UI — a Release Vault button
>   on their launch dashboard, gated by the creation-time toggle and the earliest
>   release date. They pick the tranche amount, confirm, and the transaction
>   fires. No CLI, no contract knowledge needed. The button should show the
>   vaulted balance, the earliest release date, and the remaining time until
>   release is available.

**And the amendment, verbatim, same day:**

> The fix is a creation-time constant, not a live read. The second auction's
> opening price is set when the creator configures the launch — a fixed number
> stored in the contract, same shape as the 10 SOL / 0.5 ETH wall constants. No
> oracle, no venue account, no price feed.
>
> That keeps the revision-three deletion intact: the limiter still reads nothing
> outside its own state, and the auction floor is just another stored parameter.
> The creator picks it during setup, the public never sees it, and bids below it
> get rejected.

**Where this document answers something other than the words, and why:**

- **"Release is a permissionless call"** → **creator-signed and unapproved**
  (R18, §17.2). The intent — no approver, no admin, no Sigma in the loop — is
  the design. The word is corrected because in this document "permissionless"
  has meant *any caller*, and an any-caller release would let a stranger dump a
  creator's locked inventory.
- **"deducted from the token amount credited to the vault"** → **withheld
  upstream of the vault** (R16, §16.2). The other reading of the same phrase
  strands `royaltyBps` of every swap inside the escrow vault with no row behind
  it, and this design has no sweep to recover it.
- **"Creator royalty: 0.5% … up to 5%"** → **two numbers** (D18): a fixed 50 bps
  trading leg inside the 1.3% stack, and a separate `royaltyBps` 0–500 on the
  exit leg. One number cannot be both without breaking the fee sum.
- **"the re-roll pitch is the product"** → it needed a **fifth instruction**
  (R17, §16.4). As the wall stood, the pitch was the exact sequence §4.4
  refuses; a roll that never touches tokens is both free and not a bypass, and
  the variant funded from escrow would have been a 100%-per-day exit.
- **"the second auction opens at the live market floor"** → superseded by the
  founder's own amendment, and §18.2 records that the amendment was **forced
  rather than preferred**: an NFT floor is not an on-chain fact in this repo, by
  four independent facts. The cost is named: "can't undercut the community"
  becomes a property of the creator's choice at creation rather than of a
  mechanism.
- **"the public never sees this floor"** → needs **commit–reveal** (§18.3), which
  this repo has never built on either chain. A stored number is public whatever
  its declared visibility.
- **What the founder did not ask and this revision flags anyway:** whether an
  auction winner's token stack is inside the wall (**D19**) — as the rules stand
  it is not, which makes the auction a route to an unmetered launch-sized
  position.

## Appendix A5 — the decisions, verbatim (2026-10-09, revision 5)

> Update SELL_RATE_LIMITER_SPEC.md with the roll fee and liquidity requirement.
> A roll costs a flat 50,000 native tokens per roll, set as a creation-time
> constant — same shape as the hidden bid floor, a committed reserve, not a live
> read.
>
> The roll fee is the only friction on the NFT-to-NFT path. The 20% wall does
> not apply to rolls or peg redemptions — the wall only meters tokens leaving a
> holder into the market, and a roll delivers no tokens. A peg redemption is a
> vault redemption, not a sale against the pool, so it is unmetered.
>
> The liquidity requirement: a holder cannot roll NFT-to-NFT directly. They must
> first sell into the liquid token side, which means the wall meters them and
> Sigma collects the transaction fee on that leg. Only then can they roll back
> into an NFT. This kills the rinse loop — a grinder trying to cycle the vault
> for a good trait pays 50,000 tokens per attempt, plus the wall's 20% cap on
> how fast they can sell, plus price movement on the token leg.
>
> The buy-in leg stays free — that's the re-roll pitch. The roll fee is the only
> cost on the way back in.

**The clarification, same day:**

> Clarification on the wall's scope: the 20% wall applies only to tokens sold
> into the market. It does not apply to pegging or rolls. A peg redemption is a
> vault redemption, not a sale against the pool — it is unmetered. A roll is an
> NFT-to-NFT exchange through the vault — it delivers no tokens, so it is
> unmetered. The wall never touches either path.

**And the fee incidence, same day:**

> Three distinct paths, each with its own fee stack:
> * NFT-to-tokens swap (the peg): up to 5% creator royalty, set at creation,
>   plus Sigma's 1.3% — 6.3% total. The royalty comes out of the token proceeds
>   credited to the seller's wallet, so they never pay out of pocket.
> * Marketplace sale: up to 5% creator royalty, same creation-time setting. This
>   is where the royalty actually earns — the NFT changes hands for real money.
> * Token sale into the market: the 20% per 24-hour wall applies, plus Sigma's
>   1.3% transaction fee. No royalty on this leg — the royalty only fires when
>   an NFT is involved.
>
> The 50,000 token roll fee is separate from all three — it's the cost of
> pegging back into an NFT once they're liquid.

**Where this document answers something other than the words, and why:**

- **"the roll fee is the only friction on the NFT-to-NFT path"** vs **"a holder
  cannot roll NFT-to-NFT directly"** → reconciled as **a journey, not an
  instruction** (§20.3): three legs, net effect NFT-to-NFT, no single-instruction
  swap. Both sentences are true of different things, and the seam is named
  rather than smoothed.
- **"the wall only meters tokens leaving a holder into the market"** → adopted
  as R22, **and recorded as reversing the founder's own destination-blind
  decision of 2026-09-29** (§20.2). The cost that decision's reason anticipated
  is now live: one transfer defeats the wall. **D29.**
- **"same shape as the hidden bid floor, a committed reserve"** → the **plain
  creation-time constant** half of that shape, not the hash commitment: a fee a
  payer cannot compute cannot be authorised (R21, §20.6).
- **"50,000 native tokens"** → read as the **launch token**, because "native"
  means SOL/ETH in this document and 50,000 SOL cannot be meant — **D26**, which
  also notes the figure is exactly one backing slice at the spec's own worked
  collection size.
- **"Sigma's 1.3%"** on the peg leg → read as **all of it to Sigma on that leg**,
  since there is no LP and the creator takes the royalty — a different split
  from §15's trading stack, which §15 must state. **D28.**
- **"plus the wall's 20% cap"** as a brake on grinding → precise version: the fee
  stack brakes the grind on every attempt; **the wall brakes the exit only**
  (§20.3). A grinder who never sells never meets it.
- **the royalty on a marketplace sale** → adopted, and it **retracts revision 4's
  claim** that the royalty is not a marketplace royalty — with the enforcement
  limit stated: Sigma's surfaces only, and on Solana cNFTs there is no on-chain
  choke point at all (§20.4).
- **What this revision closes without being asked:** **D9**, the custody
  question that blocked code through three revisions. The founder's *"credited
  to the seller's wallet"* and the liquidity requirement together answer it as
  **E1** (§20.5).

## Appendix A7 — the pool decision, verbatim (2026-10-09, revision 7)

> ⚠️ **VERBATIM, AND ITS NUMBERS WERE SUPERSEDED LATER THE SAME DAY — do not
> quote figures from this appendix.** The messages below say *"the first 20 ETH
> raised"*, *"the pool fires at 20 ETH"* and *"the minimum raise is 20 ETH, not
> 200"*. All three framings are dead: the rule is **\$20,000 — 9 ETH on EVM or
> 180 SOL on Solana**, committed native constants (D32(b), §21.4). The pool's
> **trigger** moved again on 2026-10-10: it fires when the mint is over, not when
> the floor clears (R27). Kept word-for-word because this appendix's whole
> purpose is to record what was actually said, including the figures that were
> corrected — the live rules are §§21.1–21.8.

> The supply is a billion tokens, one-to-one with NFTs. Every NFT minted to the
> public mints one NFT to the vault. That one-to-one is mandatory — no creator
> choice, no toggle. The vaulted half is locked inventory that only enters
> circulation when the creator actively requests release.
>
> The pool comes out of the vault. 20% of supply — 200 million tokens — is
> pulled from the vault to seed the pool, and that permanently decreases the
> vault's NFT count. Those NFTs are not burned — they are locked. The tokens
> behind them become the pool's token side. The NFTs stay in the vault as
> inventory, and the traits remain accessible through the roll mechanic: a
> holder can roll into the pool, roll into the vault, and those NFTs are all in
> the vault.
>
> The vault's remaining 30% is the creator's secondary auction inventory. When
> the creator sets the secondary auction timer at a later date, they can only
> access that 30%. The 20% locked in the pool never comes back out — it stays in
> the contract forever as the pool's backing.
>
> The pool is Sigma's own DEX — a constant-product AMM built into the launchpad,
> not Raydium, not an external venue. It is created automatically at launch; the
> creator does nothing. The pool is two-sided: 200 million launch tokens against
> the paired asset.
>
> ETH side: the first 20 ETH raised from the blind auction goes to the pool. If
> the raise doesn't clear 20 ETH, everything refunds and the launch fails.
> Everything raised above 20 ETH goes straight to the creator's wallet per mint
> — no waiting for full mint-out.
>
> Peg: the pool opens at the NFT peg. If the pool price drifts above the peg,
> traders buy tokens on the pool and redeem for NFTs; if it drifts below, they
> buy NFTs and swap for tokens. Every cycle pushes the price back to the peg.
>
> Squeeze: the pool fires at 20 ETH with only 200 million tokens in it, so if
> the first 20 ETH comes from a handful of mints, the circulating supply is thin
> and the pool is thin. Any real buy moves the price hard. The 200 million
> locked in the pool is what prevents that — the pool's token side is always 200
> million regardless of how many NFTs have minted.

**The correction, same day:**

> Correction to the pool section I just sent — the minimum raise is 20 ETH, not
> 200. The first 20 ETH raised goes to the pool, mandatory. Anything above 20 ETH
> goes straight to the creator's wallet per mint — no waiting for full mint-out.
> If the raise doesn't clear 20 ETH, everything refunds and the launch fails. The
> 200 ETH figure was wrong — 20 ETH is the floor, and the pool fires the moment
> it clears.

**Where this document answers something other than the words, and why:**

- **"an extra 20% is minted"** (the first version of this decision) → superseded
  by the founder's own correction: **the pool comes out of the vault**, so total
  supply stays at the deployed `TOTAL_SUPPLY = 1e9` and there is no inflation
  (§21.1).
- **"the vaulted half… toggle"** → the 1:1 public/vault mint is now **mandatory**,
  so §17's creation-time toggle is **withdrawn** and D21's framing goes with it
  (§21.2).
- **R19's one-NFT-one-slice** → restated as **R19n**, system-wide across vault and
  pool, because the vault is 0.2 N slices short by construction. What binds is a
  **count**: at most 0.3 N NFTs may ever leave the vault (§21.2).
- **"a 1 ETH buy moves the price more than 5%"** → kept as the measure even though
  the 200 ETH figure it justified is withdrawn — but the figure under it moved
  twice. At the live **9 ETH** floor a 1 ETH buy has a **23.5%** impact
  (`(10/9)² − 1`); this entry said **10.25%**, which is a **20 ETH** pool
  (`(21/20)² − 1`), itself a withdrawn framing. So the thin pool is an
  **accepted cost** — of firing **late** now, not early (R27) — and the cost is
  twice what this line claimed (§21.4, §21.6, D30).
- **the peg's two arbitrage directions** → **transposed in the decision** and
  corrected in §21.5: above the peg you buy an NFT and redeem it; below it you
  buy tokens and peg in.
- **the roll fee vs the peg** → the below-peg correction needs a peg-back-in, which
  is where the 50,000 is charged, so **that half of the arbitrage is priced out**
  and the peg is one-sided. **D31**, with "charge the fee only to a wallet that
  has redeemed before" as the recommendation (§21.5).
- **"five backing slices at a 10,000-item collection"** → the five is right, the
  10,000 is the slip: `slice = 1e9 / N` makes the fee **5 slices at N = 100,000**
  and half a slice at N = 10,000 (§21.1).

## Appendix B — what was read to write this

`CLAUDE.md` · `BAGWORK_CONTRACT_SPEC.md` §4 and §4.6.1 ·
`programs/sigma-bagwork/src/{lib,state,errors}.rs` (`throttle_core`,
`floor_reading`, `floor_decide`, `FloorStatus`, `HolderState`) ·
`contracts/evm/SigmaBagworkToken.sol` (`_update`, `_throttle`, `_valuation`,
`_spot`) · `programs/sigma-paperhands/src/{lib,math,state,constants}.rs` (the
cohort hook, `apply_outflow`, the CPI-only writers, the `ImmutableOwner` rule) ·
`contracts/evm/SigmaPool.sol` (`reserveQuote`, `reserveQuotePrevBlock`,
`reserveQuoteForSizeBound`) · `contracts/evm/SigmaBondingCurve.sol`
(`curveSpot`, the Robinhood constants) · `contracts/evm/SigmaNFTCollection.sol` ·
`docs/TOKEN_CONTRACTS_SPEC.md` §1–§2 · `src/lib/wallets/chains.ts` ·
`Anchor.toml` · `package.json` (the verify suite).

**Revision 2 (2026-10-09)** added, through eight parallel read-only
investigations of this repo: `programs/sigma-launchpad/src/lib.rs` (the four
`create_launch_*` paths, the mint-shape `require!`s at `:948-955`, `:1118-1126`,
`:1324-1332`, the mint-authority revocations, `find_bagwork_route` /
`find_gold_route`, the four outbound instructions and their account structs) ·
`programs/sigma-dex/src/lib.rs` (`reject_hazardous_mint_extensions:130-162`,
`seed_pool`'s freeze and mint-authority gates, `init_pool`'s permissionless but
inert path, `Swap` and `ModifyLiquidity`) · `programs/sigma-marketing/src/lib.rs`
+ `state.rs` + `math.rs` (the vault, `claim`, `sweep`, the three CPIs, the
no-close-path and no-vesting facts) · `programs/bounty-escrow/src/lib.rs` +
`state.rs` (the inverse row shape, close paths, dust) ·
`contracts/evm/SigmaLaunchToken.sol`, `SigmaBagworkFactory.sol`,
`SigmaGoldFactory.sol`, `SigmaCreate2Factory.sol`, `SigmaBondingCurve.sol`
(the registration points, the positional-arity constraints),
`SigmaBigRed.sol:143-149` + `:266-274` (`marketCapQuote`), `SigmaPool.sol:962-971`
(the measured external-read cost) · `test/evm/SigmaBagworkGas.t.sol:17-25` ·
`scripts/verify-deployed-idl-parity.ts`, `verify-fee-invariants.ts`,
`verify-test-constants.ts`, `verify-caller-accounts.ts`, `verify-gold.ts`,
`verify-launchpad-id-parity.ts`, `verify-localnet-freshness.ts`,
`verify-quote-registry.ts`, `evm/forge-test.mjs`, `evm/compile.mjs`,
`evm/verify-curve-parity.mjs` · `docs/token2022-stage2.md` ·
`src/lib/launchpad/{fees,quoteAssets,badges,bondingProgress}.ts` ·
`src/app/api/launchpad/chains/route.ts` · `src/lib/evm/launchpadConfig.ts` ·
`src/lib/execution/sameChainSwap.ts` · `prisma/sql/2026-09-06-launch-chain.sql`,
`2026-09-07-launch-pool-address.sql`, `2026-08-30-multichain-mint.sql` ·
`prisma/schema.prisma` (`TokenLaunch`, `enum MintChain`).

**Nothing in that pass was executed except two read-only gates**
(`verify:caller-accounts` and `verify:test-constants`, both green today). No
build, no Anchor suite, no Foundry run, no network probe — so every claim above
is read from source, and the ones that would need a run to confirm are marked as
such in place.
