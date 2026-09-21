# Custom pairs — order of operations

**Status: plan only. No code. Supersedes §9 of
[docs/custom-pairs.md](docs/custom-pairs.md).**

That document records what is decided and what is open. This one records what
order the work happens in, and why several steps in it are not negotiable.
It assumes D2 as signed ([§5.5](docs/custom-pairs.md)): **B-exempt with
class-based selection** — a creator picks a class, it resolves to that chain's
entry, and a non-native-quoted market is single-chain by construction.

External claims below were verified on **2026-09-20** against primary sources
(SEC EDGAR, issuer docs, live issuer and oracle APIs). Each is marked. A
`⚠️ UNVERIFIED` item is a finding, not a gap to paper over.

---

## 0. Four findings that change the plan before it starts

⚠️ §0.2a was added last and is placed before §0.2 deliberately: it is the harder
finding, and it changes what §0.2 is even a question about.

### 0.1 ⚠️ STRC does not exist on Robinhood Chain, and cannot easily be put there

⚠️ *Written when the plan was EVM-first on 4663; superseded by §0.1a and retained
because the finding below is what forced that change.* The flagship asset is not
on 4663 and there is no clean path to bring it.

| Check | Result |
| --- | --- |
| Robinhood's live asset API (`api.robinhood.com/rhj/assets`, queried 2026-09-20) | **194 stock tokens, all `chainId` 4663. STRC absent.** So are STRD, STRF, STRK. **No preferred stocks at all.** |
| Who issues them | **One party only** — Robinhood Assets (Jersey) Limited. A closed set, not a listing venue. |
| Oracle coverage on 4663 | Chainlink is the **sole** provider. 57 feeds, 33 equity, all `us_equities_24/5`. **Zero STRC feeds.** |
| Strategy exposure that *does* exist on 4663 | **MSTR common** (`0xec262a…`), not the preferred. |
| Bridging Ondo `STRCon` or Backed `STRCx` onto 4663 | ⚠️ **UNVERIFIED and probably not available.** The Arbitrum canonical bridge moves ETH and ERC-20s, but both wrappers use permissioned/whitelisted transfer controls and non-US eligibility gating, so the bridge endpoint would have to be an allowed destination in the token's own transfer logic. No evidence either issuer has done this. |

**Where STRC *is* available:** Ondo `STRCon` on **Ethereum, BNB Chain and
Solana** (the brief said "Solana and Ethereum" — BNB was missing), and Backed
`STRCx` on **Ethereum and Solana**.

### 0.1a RESOLVED 2026-09-20 — ship both chains at once, with asymmetric class tables

**Founder decision.**

> Custom pairs ship on **EVM and Solana simultaneously**. EVM v1 carries
> **native + stable (USDG)**. Solana v1 carries **native + stable (USDC) +
> equity (Ondo STRCon)**. STRC joins the EVM allowlist the day a bridgeable
> wrapper exists on 4663; until then it is not a blocker.

⚠️ **AMENDED — the equity asset is now Backed `STRCx`, not Ondo `STRCon`** (§5.8 of the register). The quote above is the decision as originally signed and is left unedited; STRCon was rejected on float (~350 tokens, ~$34.5k notional).

⚠️ **"Joins the allowlist" is the intent, not the mechanism.** `SigmaBondingCurve`
has no proxy and `launchpadAddress()` resolves exactly one address, so adding a
class to a deployed curve is **a second launchpad deployment** — see §1.2b. Scope
it that way when it arrives.

This supersedes the EVM-first ordering throughout this document. It is not one of
the three options offered above — it is the first one with the sequencing
changed, and the change is load-bearing rather than cosmetic. What it does:

- **It puts the equity class on the chain that actually has the asset.** EVM-first
  was an ordering chosen before the asset research existed.
- **The class table becomes asymmetric from day one**, which is the
  class-resolves-per-chain design of [§5.5](docs/custom-pairs.md) doing real work
  in v1 rather than in theory.
- ⚠️ **It inverts the critical path.** EVM-first rested on EVM being the smaller
  change. That is still true — and now irrelevant, because **Solana v1 carries the
  equity class, the halt gate, the Big Red fork merge and the keeper rewrite,
  while EVM v1 carries neither an equity class nor an oracle dependency.** Solana
  now gates the release date. See §0.1b.
- ⚠️ **It removes one of the two mitigations for the B→C decay.** §9 of the design
  doc offered "reverse the order, or instrument it". Reversing is now off the
  table, so **instrumenting is the only remaining defence** and the Phase 0 gate
  stops being optional.

### 0.1b ⚠️ What EVM v1 no longer needs, and what Solana v1 now must have

| | EVM v1 (native + USDG) | Solana v1 (native + USDC + **STRCx**) |
| --- | --- | --- |
| Equity class | ✗ | ✓ |
| Halt / freshness gate | **Not needed** — a stablecoin has no market hours | **Required** |
| Oracle on the curve's hot path | **None** — stays oracle-free | **New dependency** |
| Big Red fork merge | n/a | ⚠️ **Blocking** — see §0.1c |
| Keeper rewrite | n/a | ⚠️ **Blocking** |

⚠️ **Depeg is not halt, and v1 must not conflate them.** USDG is Paxos-issued,
`canonical: false`, and the repo already records that it carries depeg risk
independent of Circle. A depegged stable is *priced and trading*; a halted equity
is *unpriceable*. They want different answers, and only the second is a freshness
problem. Whether v1 needs a depeg gate at all is an open question, not an
assumption.

### 0.1c ⚠️ The Solana Big Red fork cannot fire as deployed — and the fix is an in-place upgrade

Verified from source, and the fork's own header records it:

> `sigma-dex` hardcodes the ORIGINAL launchpad's id as the only authorized
> `seed_pool` (graduation) caller, so this fork's own `migrate` cannot graduate
> its launches into the DEX, and `execute_big_red` (which requires a graduated
> pool) cannot fire on fork-native tokens.

`sigma-dex` pins `seed_pool`'s authority to `PDA([b"market", mint],
LAUNCHPAD_PROGRAM_ID)` with `LAUNCHPAD_PROGRAM_ID` a **hardcoded constant**,
deliberately not a Config field "so a compromised Config.authority cannot repoint
it". The fork signs with its own id, so the constraint can never be satisfied.

The fork's stated fix is to deploy its bytecode **at the original launchpad's
program id, as a V2 in-place upgrade**. Under EVM-first this was deferrable
paperwork. Under simultaneous shipping with Big Red on both chains it is a **v1
blocker**.

⚠️ **It does NOT mean one upgrade.** That was an artifact of EVM-first deferral
reasoning and does not survive §1.2. The landing rule plus B2/B3 force **three
separate upgrades at the one program id** — Phase C (fork merge alone), Phase I
(quote transport + the seam's Solana landing), Phase J (halt and freshness) —
**each with its own `solana program extend`, its own backfill, and its own
irreversible signing event.** Scope three, not one.

⚠️ **Compliance constraint nobody raised:** Ondo Stocks and Backed xStocks are
both **non-US only**, with KYC/AML onboarding; Ondo's direct platform is
currently institutional-only. Robinhood's own Stock Tokens are likewise non-US
(also restricted in Canada, UK, Switzerland). Every equity-class quote asset
carries a jurisdiction gate that the native and stable classes do not. That is a
product and legal decision that precedes the registry, not a field in it.

### 0.2a ⚠️ RETRACTED AND REPLACED 2026-09-20 — the wrapper analysis was wrong

⚠️ **The previous version of this section was wrong in almost every particular,
and a founder decision was made on it. Everything below is verified against
Solana mainnet RPC and issuer primary sources.**

**What was claimed, and what is actually true:**

| Claim | Verdict |
| --- | --- |
| "Backed STRCx passes dividends through by on-chain REBASE, desyncing stored pool reserves continuously" | ❌ **FALSE — an EVM-shaped model.** STRCx is **Token-2022 with the ScaledUiAmount extension**: the raw `u64` in every token account **never changes** on a corporate action; only the *displayed* amount does (raw × multiplier). Backed's own docs: *"Raw Amount: The actual number of tokens stored on-chain. This value never changes due to corporate events."* **Stored reserves cannot desync.** |
| "Ondo STRCon ✅ no rebase" | ❌ **FALSE.** STRCon carries the **same** ScaledUiAmount mechanism (multiplier 1.0533…, verified by RPC + supply arithmetic). **The rebase axis does not discriminate between the wrappers at all.** |
| "STRCx ✅ two on-chain feeds, both 24/7" | ❌ **TRUE OF THE REGISTRY, FALSE OF THE CHAIN.** Neither `Crypto.STRCX/STRC.RR` nor `Crypto.STRCX/USD` has **any price account on Solana mainnet**. **Listed in Hermes is not posted on chain.** The one STRC feed that *is* on Solana is **36.5 days stale**. |
| "Option 2 kills the halt problem in one move" | ❌ **FALSE.** See below — it relocates the problem on-chain and makes it worse. |

**What is actually true, and it reorders the whole question:**

- ✅ **"Track in shares, convert through the RR feed" is a no-op on Solana.** The
  raw amount **is** the share count and the pool already stores raw amounts.
  There is nothing to convert. The accounting half of Option 2 is **zero work**,
  not "materially more complex".
- ✅ **The "no oracle on the hot path" property survives** — but for a different
  reason than the one given. The hot path is oracle-free because **the curve
  consults no feed at all**, not because the RR feed never goes stale. That
  distinction matters because **the RR feed does not exist on Solana**.
- ⚠️ **BLOCKER — no SIGMA program can hold *either* wrapper today.** All three
  programs bind the **legacy SPL Token** program (`Program<'info, Token>`, zero
  `token_interface` hits anywhere); both wrappers are **Token-2022**.
  Deserialization fails on the owner check before any handler runs. This is
  independent of every oracle question and it gates the equity class outright.
- ⚠️ **BLOCKER — the halt problem gets STRICTLY WORSE, not better.** **Both**
  wrappers carry `pausableConfig`. The issuer can make every transfer revert —
  **sells included** — with no reference to any oracle, from outside SIGMA's
  code where no design choice can reach it. That breaks the standing *"every
  bucket needs an exit"* rule at the token-program level.
- ⚠️ **The real hazard I attributed to rebase exists — on a different mechanism,
  pointing the opposite way.** **STRCx carries a `permanentDelegate`** that can
  move or burn tokens out of a pool vault with **no PDA signature and no transfer
  the pool initiated**. *That* is genuinely "reserves change without a transfer":
  unbounded, one-sided, unarbitrageable. **STRCon does not have it.** So the
  wrapper comparison inverts.
- ⚠️ **STRCon is non-viable on float alone:** total supply ≈ **350 tokens**,
  roughly **$34.5k** of notional. Moving away from it was right — for this
  reason, not the rebase one.
- ⚠️ Both wrappers also carry an **armed-but-empty `transferHook`**. If a hook is
  ever installed, transfers need an `ExtraAccountMetaList` the pool's fixed
  Anchor account lists cannot supply, and **every swap starts failing**. The
  extension cannot be removed, only populated.

**The live choice is now different from the one that was decided:**

✅ **DECIDED — see §5.8 of the register: option 1 below was taken.** SIGMA runs
its own price-pusher and **Backed STRCx is the selected wrapper.** Deferring the
equity class is off the table — §0.1a already commits Solana v1 to carrying it.

1. **Option 2 + SIGMA-run price infrastructure.** Pyth's own guidance:
   *"Applications are advised to run their own price-pusher."* This converts "the
   feed never goes stale" from a property of Pyth into **an operational
   commitment SIGMA owns**, with a keeper, a funding source and an on-call story.
2. **Option 1 — defer the equity class out of v1.** Solana v1 becomes native +
   USDC, EVM stays native + USDG, v1 is symmetric and much smaller.

⚠️ **Either way, Token-2022 support is a hard prerequisite** and belongs to
Phase E, not Phase J. And the `pausableConfig` finding needs an answer to a
question the standing rules cannot currently express: **does an issuer pause
count as a halt, when it cannot be honoured?**

### 0.2 ⚠️ "The oracle is the clock" is not implementable on any oracle this repo can reach

The proposal: the contract needn't know the clock, it needs to know the oracle is
the clock. Verified against oracle source, not docs:

- **Pyth's on-chain price struct carries no market-status field of any kind.**
  Solidity `Price { int64 price; uint64 conf; int32 expo; uint publishTime; }`;
  Solana's `PriceUpdateV2` wraps the same message. Pyth *does* publish
  `market_hours {is_open, next_open, next_close}` on all 1,243 equity feeds —
  **off-chain only**, in the Hermes REST metadata route. It never reaches a
  contract.
- **On-chain, "market closed" is indistinguishable from "oracle down".** Both
  present as a `publish_time` that stopped advancing. `get_price_no_older_than`
  does exactly one temporal check. This is the single hardest constraint on the
  whole design.
- **Chainlink push feeds are no better** — `latestRoundData()` returns no status,
  and all three STRC feeds carry an **86,400-second heartbeat**, which makes
  `updatedAt` staleness useless as a closed-market proxy.
- **The one real on-chain market-status signal** is Chainlink **Data Streams**
  RWA Advanced v11, carrying a `marketStatus` enum (0 unknown, 1 pre-market,
  2 regular, 3 post, 4 overnight, 5 closed) plus `lastSeenTimestampNs`. Two
  caveats: trading **halts are explicitly not covered**, and ⚠️ **whether STRC is
  available as a Data Stream is UNVERIFIED** — the reference directory
  enumerates push feeds only. **This is the gating unknown for the entire
  stock-pair meta and it is one support ticket to resolve. Resolve it before
  Phase 0 closes.**

**And the sharpest point: the curve reads no oracle today.** Neither launchpad's
buy or sell consults any feed — the bonding price is the curve's own state, and
the oracle only renders a USD figure off chain. So a halted quote does not make
the curve's arithmetic wrong; it makes the USD figure unknowable. "Make the
oracle the clock" means **adding an external dependency to the hottest path in
the system, which currently has none.** That is a much larger change than the
phrasing suggests, and it is where an oracle outage becomes a trading outage.

**The design that survives the pressure test** — collapse the axes for money,
separate them for clocks:

| | Axis 1: price freshness | Axis 2: why |
| --- | --- | --- |
| Observable on chain? | **Yes** — from `publish_time` | **No** — no reachable feed carries it |

- **Anything that spends money now** (curve buy, pool swap, Big Red AUTO):
  "closed" and "down" want the **same answer — refuse**. So collapse them and
  gate on Axis 1 alone, which *is* on-chain derivable.
- **Anything that measures elapsed time** (the 90-day stall sweep, the
  forced-graduation cron, alert suppression, UI copy): the two want **different**
  answers — and every one of those is off-chain or off-chain-triggered, where
  Axis 2 *is* reachable via Hermes metadata or Data Streams.

Two consequences that must be decided, not discovered:

- **Sells stay open in every state.** The standing rule is that every bucket
  needs an exit; a halt that closes sells would be the first mechanism in the
  repo to violate it, permanently so for a delisted underlying. There is also no
  arithmetic reason — sell math consults no feed. Refusing sells would be a pure
  product choice with nothing forcing it.
- **The stall clock is the unconsidered consequence, and the obvious fix is
  wrong.** `sweep_stalled_lp_reserve` measures 90 days from `last_activity_at`,
  which a halt freezes by construction — so halted time counts toward stalling
  and a permanently-halted underlying walks the market into a permissionless
  sweep. Pausing the clock during a halt is wrong for the *delisted* case: the
  bucket then never gets its exit either. Needs an explicit answer for both.

### 0.3 "Identical Big Red" is eighteen decisions, one of them founder-locked

Not a port. Eighteen mechanism differences: three that must **not** be
harmonised, eleven with a defensible winner, four that need a founder call.

⚠️ **P16 blocks the stated goal outright: the redirected leg is a different size
on each chain.** Solana redirects **50 bps**, EVM redirects **60 bps**, and
`SigmaBigRed.sol`'s own header still says 0.70% — a third value matching neither.
Big Red's entire mechanism is *defined* as redirecting that leg, so "same fee
routing" is unachievable while three different numbers are asserted in prose.

⚠️ **Superseded by §1.1: no number need win.** "Identical Big Red" is satisfiable
as *"Big Red redirects that chain's creator leg, whatever it is"* — zero constant
changes, and backed by `dual-chain-curve.md`'s standing **"Two fee schedules,
never blended"**. What survives of P16 is four stale present-tense prose sites.
It remains a Phase 0 item only as an *override*. The good news: `TRADE_FEE_BPS` is
130 on both, so the treasury leg absorbs either direction and **the trader pays
exactly the same** — but it is a founder decision and its blast radius is the
widest of any single number in this plan.

⚠️ **P8 — three differences are one decision.** Post-graduation fee routing
(P2), config mutability (P5) and exit gating (P7) are **coupled**. Freeze
`enabled` (adopting EVM's immutability) and the first disjunct of Solana's
`reclaim_big_red` guard becomes permanently false; add EVM's post-graduation
routing and that launch accrues the creator's leg forever into a pot **nobody can
withdraw**. Taking P5 alone, or P2 alone, builds exactly the fund trap the
launchpad's own standing rule forbids. The coherent package is all three
together.

⚠️ **Big Red's AUTO path is the most dangerous actor in a halt, on both chains.**
Its trigger is oracle-free (pool reserves only), it is **permissionless**, and
its latch is **one-shot**. A halt-window AUTO fire permanently consumes the
feature at the worst available price, once, forever. This is the strongest
argument for gating AUTO on freshness even before the curve is gated.

The other resolved winners, in brief: EVM's ledger-credit accrual (Solana's
sell-side push is *unrepresentable* under an SPL quote), EVM's market-cap trigger
(Solana fires on pool *depth* — a different quantity, not a different unit; and
porting it needs **no DEX change**), EVM's hold-until-withdraw custody, EVM's
simulatable `canAutoFire` predicate, Solana's derived-always slippage, Solana's
spend-summing, Solana's residue sweep. One with **no cheap winner** — the MEV
size-bound denominator (P4), where EVM's min(spot, prev-block, pre-add) is
correct on merit but Solana compensates with a LARGE-tier AUTO gate that only
works because a keeper exists.

---

## 1. The phases

The simultaneity decision carries one refinement, surfaced by two independent
adversarial passes and **now signed by the founder**:

> **SIGNED 2026-09-20 — simultaneous *shipping*, interleaved *landings*.**
> Both chains go out in one release. Their **contract changes must never land in
> the same commit window**, because every cross-chain gate in this repo is a
> **two-reference** gate: it holds one chain's constants still and measures the
> other against them. Move both at once and each of those checks becomes a
> **co-mutation that cannot fail** — and `verify-curve-parity`'s own header
> records that it shipped exactly this defect once already and had to be
> rewritten to close it.

EVM is **off** the critical path, so the EVM workstream runs in parallel with
Solana's longest pole the whole time; only the *landings* interleave. ⚠️ "Off the
critical path" means **it does not gate the release date** — it does **not** mean
its internal ordering relaxes. See Phase F. The arguments for simultaneous shipping survive
intact, and two of them are stronger than the ones originally given:

- **EVM-first could not have produced Big Red parity at all.** Big Red is broken
  *differently* on each chain, and EVM-first repairs one break four phases before
  the other. Simultaneity is the only ordering in which both repairs land in one
  release — the only moment "identical on both chains" is ever simultaneously
  true.
- **EVM-first is observationally identical to C-reopen for its entire duration.**
  Under it, every non-native market lives on 4663, so the generalisation any
  reader derives is *"non-native = Robinhood"* — a **chain** claim. B-exempt's
  premise is an **existence** claim about the quote asset. Simultaneity is the
  only ordering under which the data supports the decision that was actually
  signed.

### 1.0 Five blockers found scoping the Solana half

| | | Severity |
| --- | --- | --- |
| **B1** | **`verify:all` dies at step 2 of 21.** It is a fail-fast `&&` chain, and the moment the fork merge deletes `programs/sigma-launchpad-bigred`, `verify:stripper` throws on an unguarded `readFileSync` — so **nothing downstream runs, including every EVM gate**. For the whole release window, the command that says whether the EVM half is correct cannot reach it. | **BLOCKER** |
| **B2** | **The upgrade cannot be applied as-is.** `--max-len` never took effect; programdata capacity equals payload **exactly** on all six programs. Measured on disk: `sigma_launchpad.so` = **472,096 B**, merged = **644,432 B**, deficit **172,336 B**. `solana program extend` must run first (~1.2 SOL of devnet rent, and irreversible). ⚠️ The fork's **own** id is already un-upgradeable in place too — 644,376 allocated against a 644,432 build. | **BLOCKER** |
| **B3** | **Existing markets brick on buy *and sell*.** `big_red_state` is a required, non-`Option` account on both, so every pre-existing Market fails `AccountNotInitialized` until backfilled. **Sell bricking means holders cannot exit during the window.** The fix instruction (`init_big_red_state`) exists and is permissionless — but it has **zero callers, zero tests, and no enumeration path**: nothing in the repo can even produce the worklist. | **BLOCKER** |
| **B4** | **The upgrade is irreversible, at a live id, under a key with no seed phrase.** `docs/KEY-MIGRATION.md` §4: *"no seed phrase exists for any of them"* — the JSON files in `~/.sigma-keys/` are the only copies, and *"if `~/.sigma-keys/` is lost, this migration repeats."* Backing that up off-machine is a **precondition**, not a chore. | **BLOCKER** |
| **B5** | **Solana has never proven the current design.** `anchor test` / `cargo test` appear **nowhere** in `verify:all`, so every Solana assertion in the gate chain is a regex over source text, while the EVM half has `forge` plus two **in-process `@ethereumjs/vm`** harnesses. The Solana graduation loop has never executed against real `sigma-dex` bytecode. | **BLOCKER** |

**And two findings that make the work cheaper than feared:**

- **Market is byte-identical across the two crates** — 20 fields, 190-byte
  payload, `MARKET_LAYOUT_VERSION` 1 in both. **There is no account-layout
  migration in the fork merge.** The existing `Config` PDA survives untouched:
  no re-init, no treasury reset, no threshold change.
- **The EVM curve has room.** Deployed bytecode is **12,832 bytes — 52.2% of the
  24,576 EIP-170 limit**, with 11,744 bytes of headroom, and EVM v1 spends it on
  the ERC-20 transport path *alone* rather than sharing it with an oracle client,
  a freshness struct and a market-status decoder.

### 1.1 ⚠️ P16 probably needs no number at all

The plan said the redirected fee leg (50 bps Solana / 60 bps EVM) must be settled
on one number before Big Red parity is achievable. **There is a cheaper
resolution that preserves a signed decision**, and it should be taken unless the
founder wants the alternative:

> "Identical Big Red" is satisfiable as **"Big Red redirects *that chain's*
> creator leg, whatever it is."**

That requires **zero constant changes**, preserves the founder decision that the
two chains split differently on purpose, and reduces P16 to correcting four stale
present-tense prose sites — including `SigmaBigRed.sol`'s header, which still
states a third value (0.70%) matching neither chain. Picking a single number
instead *overturns* a signed decision to solve a documentation problem.

### 1.2 The order

⚠️ **REGRESSION WATCH — the latest restatement enumerates "eight parts (fee leg,
Big Red package, size-bound, struct position, D3, unwind authority, Token-2022
gate, disclosure surfaces)" and that list DROPS the original three.** The
`dual-chain-curve.md` split, the `verify-curve-parity` re-scope and the "mirror"
vocabulary collision are **§5.4's artifact — the entire reason this commit is
step one.** Also missing: the merge direction, P16, and the landing rule. The
list below is authoritative; do not take the count from a summary.

**Phase 0 — the founder-signed commit. THIRTEEN decisions plus one blocking lookup — fourteen items.**

⚠️ The "eight parts" figure predates the simultaneity decision and is now stale
wherever it is quoted. The original eight — the `dual-chain-curve.md` split, the
`verify-curve-parity` re-scope, the "mirror" vocabulary collision, P16, the P8
package, the P4 size-bound choice, the EVM struct position, and D3 — **plus three
the simultaneity decision forces**:

9. The **merge direction**: port Big Red *into* `programs/sigma-launchpad`,
   keeping the crate name and id, rather than moving the fork's id. Anchor pins
   `declare_id!` into the binary, so this is a **source merge, not a deploy
   toggle** — there is no artifact that can sit at both ids.
10. **The landing rule**, written into the commit so it is not re-litigated
    mid-release.

⚠️ P16 is **not** an eleventh item — §1.1's resolution *answers* original item 4
rather than adding to it. **Ten as of the simultaneity decision; three more were added below, making thirteen.**

**Three more added 2026-09-20, taking it to thirteen:**

11. **The unwind — as TERMINAL REDEMPTION, and the governance commitment behind
    it.** ⚠️ **The deadline premise was inverted and is corrected in §5.7d of the
    register: there is NO Solana instruction-set deadline** (programs are
    upgradeable; three upgrades are already scheduled), and **EVM's deadline is
    the FACTORY DEPLOY in Phase G**, not Phase E — `SigmaPoolFactory` does a plain
    `new SigmaPool(...)` with no proxy anywhere, so the redemption path must be in
    that bytecode or it can never exist for any pool. Solana's redemption
    instruction ships in **Phase I**, the same upgrade that first makes non-native
    quotes possible — so no market ever trades under a non-native quote before the
    instruction exists. **What Phase 0 fixes is the commitment and the shape, not
    a mechanical deadline.**

    ⚠️ **Three sub-decisions that must be pinned before Phase G**, because they
    are snapshotted into immutable bytecode: the **redemption denominator**
    (`totalSupply − reserveToken` is the obvious circulating figure), whether the
    **impairment latch is reversible** (an issuer pause can be lifted; a one-shot
    latch is safer against a compromised key but converts a temporary pause into
    permanent market death), and **who holds the key**.
12. **The Token-2022 gate** — which extensions are refused and which tolerated,
    declared before Phase E rather than discovered in it.
13. **The disclosure surfaces** — terms page, token-page risk section, create-flow
    link (§5.7 of the register).

**Plus one thing that is not a decision and still gates the phase:**

14. ⚠️ **THE BLOCKING LOOKUP (not a decision) — and it is THREE questions, not one.** They have
    different answers, different timelines, and only one of them actually
    blocks. Collapsing them is how Phase 0 ends up waiting on a vendor for a
    decision the founder could make today.

    - **Q1 — Is there an on-chain price source for the wrapper we chose, on the
      chain we chose?** ⚠️ **ANSWERED, AND THE ANSWER IS NO. See §0.2a — this is
      a v1 blocker and it is not a support ticket.**
    - **Q2 — Does Pyth expose anything *on-chain* for equity market status?**
      A vendor question with an unknown timeline. What is already verified: the
      current on-chain structs (`PriceUpdateV2` / `PriceFeedMessage`) carry **no
      status field**, and `market_hours` lives only in Hermes REST metadata,
      which never reaches a contract. So Q2 is really *"is it coming?"*, not
      *"does it exist?"* — and a roadmap answer cannot gate a release.
    - **Q3 — Do we accept the collapsed "refuse on stale" design as FINAL?**
      ⚠️ **This is a founder decision available today, with no external
      dependency, and answering it YES unblocks Phase 0 regardless of Q2.**
      The cost of "yes" is precise and small: the contract cannot tell a closed
      market from a dead oracle, so both refuse and the **UI cannot say which**.
      Q2 would later buy better copy and an on-chain stall-clock distinction —
      an enhancement, not a prerequisite.

⚠️ **Three hazards found designing the unwind, each with no owner in this list:**

- **The migration paths are the hole most likely to be missed, and they turn a
  recoverable curve into an unrecoverable pool.** Solana's `migrate` is **fully
  permissionless** — its accounts struct contains **no `Signer` of any kind** —
  and EVM's `migrateStalled` is permissionless after 90 days. **Either will seed
  a pool with a dead quote** unless the impairment predicate lands in **both**.
- **A write-down-only reconcile is cheaper than the unwind and more urgent.** A
  `permanentDelegate` confiscation **does not fail loudly**: both chains price
  against **stored** reserves, so the pool keeps quoting quote that no longer
  exists until some unrelated transfer reverts. A permissionless, write-down-only
  reconcile needs **no authority, no latch and no custody**.
- ⚠️ **Pre-graduation, the existing global pause ALREADY breaks "every bucket
  needs an exit"** on both launchpads — `sell` is pause-gated — while the DEX made
  the opposite choice deliberately (`remove_liquidity` is **not** pause-gated).
  The impairment state must be **per-market**, must **refuse buys and leave sells
  open**, and **neither chain can express that today.**

**Phase A — re-anchor every gate that reads the fork crate. Before a single Rust
file is deleted.** Both adversarial passes put this second, independently.

⚠️ **B1 names only step 2, and that is an undercount.** Verified: **four**
artifacts read `programs/sigma-launchpad-bigred` with **zero `existsSync`
guards**, and all four die on the merge — `verify:stripper` (step 2),
`verify:fork-parity` (step 6), `verify:bigred` (step 9) and `harness:bigred`
(step 19) of 21. Fixing step 2 alone leaves three dead. **Two of the four are
EVM-facing**: the EVM Big Red transport rewrite is anchored, **executed
in-process against attested bytecode**, to a Rust constant in the crate this
release deletes.

⚠️ **`verify-fork-parity` cannot be re-anchored — it must be RETIRED.** Its
thesis is literally *"Assert programs/sigma-launchpad-bigred still matches
programs/sigma-launchpad"*; with one crate there is nothing to compare. But its
§4f is the **only automated assertion anywhere in the repo** that
`init_big_red_state` exists — verified: the whole repo contains exactly two
references to that instruction and both are in this file. **Phase C's backfill
depends on it, and Phase C deletes it.** Relocate §4f into the single-crate gate
set *before* retiring the file, or B3's fix ships with no check on it.

**Phase B — add the Solana execution coverage `verify:all` has never had.** B5 is
not a nice-to-have when the next step is an irreversible upgrade: program-vs-
client ordinal checks for every instruction builder, and a real graduation-loop
run.

### DECIDED 2026-09-20 — close the brick window in Phase 0

**Founder decision — the GOAL is locked: the question is settled now, before any
market is live, not per-upgrade.** ⚠️ **The MECHANISM has since been corrected:
`init_if_needed` is the weaker of the two on the founder's own criterion. See the
update below.** *"Relitigating it mid-upgrade with holders
unable to sell is how you lose users."*

⚠️ **The repo has already been bitten by this exact pattern and wrote down what
it costs.** `sigma-launchpad`'s Buy carries `contribution` as `init_if_needed`
today, and the comment above it is the price, in the repo's own words:

> `init_if_needed` is an ACCOUNT CONSTRAINT: Anchor runs it **before the handler**
> and cannot see `launch_mode`, so a FairLaunch / PresaleWhitelist buy
> initialises this PDA too, **at the buyer's expense** (…≈ 0.00146 SOL rent)…
> No instruction in this program closes a Contribution, so **that rent is
> unrecoverable**, and a buyer funded for exactly `sol_in` + tx fee **fails their
> FIRST buy on the rent, not on anything the error text names.**

So the real choice is a **trilemma**, and every corner is already documented:

| | Brick window | Cost |
| --- | --- | --- |
| **Required** (today's fork) | ⚠️ Buy **and sell** brick until backfilled | Holders cannot exit |
| **`init_if_needed`** | ✅ None | First trader pays **unrecoverable** rent for an account they do not own; a precisely-funded trader fails on rent with an error naming nothing relevant. ⚠️ **On SELL this partially defeats the purpose** — exiting now costs rent on top of the tx fee. |
| **`Option<Account<…>>`** | ✅ None | ⚠️ Reopens the hole required-ness was built to close: *"a caller could omit it, and the program would read the absence as 'Big Red disabled' — which decides whether the creator's fee slice goes to their buyback vault or their wallet. That is not a trader's choice to make by omitting an account."* |

⚠️ **UPDATE 2026-09-20 — `init_if_needed` does not survive scrutiny. Four
findings, all verified, all pushing the same way:**

1. **It does not compile naively.** anchor-syn 0.31.1 **rejects `bump = <target>`
   alongside `init_if_needed`**. Buy and Sell cannot ship the obvious version;
   the bare-bump change is forced by the compiler.
2. ⚠️ **And the consequence that is NOT compile-caught is the one that matters.**
   A trade-created `BigRedState` is **zeroed**, so its stored bump is `0` — and
   the three instructions still validating with `bump = big_red_state.bump` can
   then **never resolve the PDA**. Naive adoption unbricks trading and
   **permanently bricks Big Red on every market it touches**, and
   `init_big_red_state` cannot repair it because plain `init` fails on an account
   that already exists.
3. ⚠️ **Fixing (2) creates the re-initialisation surface `init_big_red_state` was
   written to avoid** — over an account holding a **terminal latch**. Anchor
   exposes no "was newly created" flag, so the guard is hand-written; get it
   wrong and every trade clears `auto_fired`, turning a one-shot permissionless
   buyback into an unlimited one.
4. ⚠️ **It does not deliver the stated goal.** It *narrows* the sell window
   rather than closing it: the first trader on a legacy market pays ~0.00126 SOL
   of unrecoverable rent **inside `try_accounts`, before the handler runs** — and
   on the sell path that trader is a **SELLER**, the exact user the decision
   exists to protect and the one least likely to hold spare lamports. It also
   forces an **account-ordinal change to Sell**, the one instruction the decision
   exists to keep alive, which today carries no `system_program` in either the
   struct or the client builder.

⚠️ **And one rule does NOT cover all three windows — it yields three different
answers.** Hot-path auto-init is legitimate only where all-zero is the
**truthful** state for a pre-existing market and the handler writes nothing. That
holds for `BigRedState`; it **fails** for Phase I's quote PDA; and for Phase J's
freshness state it converts a brick into a **universal refusal**.

**→ STAGE THE REQUIREMENT ACROSS TWO UPGRADES. This is now the recommendation,
not the alternative.**

1. Ship `init_big_red_state` (permissionless, already written) in an upgrade that
   does **not** yet require the account on buy/sell.
2. Backfill every market at leisure. **No brick window, no rent on the hot path,
   no omission hole.**
3. A second upgrade makes it required, once the backfill is provably complete.

It costs one extra upgrade per required-account introduction, against a plan that
already carries three. It is the only option that gets the founder's stated goal
— *holders never unable to sell* — **without** paying for it somewhere else. ⚠️
**Decide between `init_if_needed` and staging before Phase 0 closes**; the
decision above stands only if staging is rejected on its merits.

**The general rule, whichever is chosen:** this is not a per-upgrade decision.
Every upgrade that introduces a required account repeats the cycle, and Phase I's
sibling quote PDA is the next one. Write the rule into Phase 0 once.

⚠️ **Scope the brick window per upgrade, not once.** Markets brick because
`big_red_state` is a *required* account pre-existing markets lack (B3) — so
**every upgrade that adds a required account repeats the cycle**, and Phase I's
quote transport adds one (the sibling quote PDA), and Phase J's freshness state
may add another. **Plan three brick-and-backfill windows, not one.** Each window
lasts until every existing market is backfilled, one transaction each, and
**holders cannot sell for its duration**. Two things set its length and neither
exists today: the market enumerator (nothing in the repo can produce the
worklist) and the backfill caller. ⚠️ Decide `init_if_needed` on Buy/Sell **once,
in Phase 0** — it closes the window structurally for all three upgrades at the
cost of rent on the hot path, and deciding it per-upgrade means relitigating it
under pressure with markets already bricked.

### ⚠️ THE EXTEND / UPGRADE SEQUENCE — two transactions, in this order

**Founder decision 2026-09-21.** `solana program extend` and the upgrade that
adds a required account are **separate transactions and must stay separate**.
Extend, **verify the space**, then upgrade. If the upgrade fails after a bundled
extend you have spent the rent and gained nothing — and **a program cannot be
shrunk**, on devnet or mainnet.

⚠️ **And extend ONCE, sized for all three upgrades — not three times.** Phase C
is not the only upgrade that grows the binary: Phase I adds the sibling quote
PDA and Phase J the freshness state. Sizing the extend to exactly fit Phase C
means paying an **irreversible** operation twice more, and each repetition is
another chance to get it wrong. One generous extend is cheaper in total rent and
removes two irreversible steps.

**The full order, and each step gates the next:**

0. ⚠️ **`anchor build` FIRST — the pre-merge artifacts are a silent revert.**
   `target/deploy/sigma_launchpad.so` was the 472 KB **pre-merge** binary, and
   `scripts/mainnet-deploy.sh`, `dex-localnet-e2e.sh` and
   `verify-deployed-programs.sh --SKIP_BUILD=1` all deploy that exact path.
   Deploying it **reverts the entire merge and nothing says so.** The
   pre-merge `target/idl/sigma_launchpad.json` was equally wrong — 9
   instructions, with `init_big_red_state`, `execute_big_red`,
   `configure_big_red` and `reclaim_big_red` all **absent** — and six scripts
   read it, including `graduation-keeper`. Both were moved aside on 2026-09-21
   so a stale deploy is impossible rather than merely discouraged. **Program
   keypairs were NOT touched** — they hold the program ids.

1. `solana program extend <id> <bytes>` — sized for C + I + J, not just C.

   ⚠️ **MEASURE THE DEFICIT, DO NOT INHERIT THE ESTIMATE.** The 172,336-byte
   figure in §1.0 B2 was derived from artifacts that are now stale and have been
   removed. Get the real number from a fresh build:
   `ls -l target/deploy/sigma_launchpad.so` against the on-chain programdata
   capacity. On devnet a wrong estimate costs another extend; on mainnet it
   costs an **irreversible** one, and a program cannot be shrunk.
2. **Verify** the programdata capacity actually grew. `--max-len` silently did
   nothing on all six original deploys; do not assume this one took either.
3. Deploy the upgrade.
4. `tsx scripts/backfill-bigred-state.ts --proof` → must read **NO**, then
   `--execute` until failed is 0.
5. `--proof` again → must read **YES** before the follow-up upgrade that makes
   the account *required* is signed. That upgrade is signed **on evidence**, not
   on belief.

ℹ️ Devnet costs are not the constraint (founder, 2026-09-21) — the sequencing is.
Doing it correctly here is the rehearsal for the id that matters.

**Phase C — Solana upgrade #1: the fork merge, alone, with no quote asset in
it.** Preconditions in order: back up `~/.sigma-keys/` off-machine (B4);
`solana program extend` (B2); **build the market enumerator and the backfill
caller that do not exist** (B3). ⚠️ **Close the window by STAGING THE
REQUIREMENT** — ship `init_big_red_state` without requiring the account, backfill
(N = 1), then require it in a second upgrade. **`init_if_needed` was REJECTED**
on four verified mechanical findings (§5.8 of the register), one of which
permanently bricks Big Red on every market it touches. Do not re-decide it here.

**Phase D — the keeper rewrite**, before any quote change touches the program:
per-market threshold resolution, a `chain: "solana"` predicate, and a hard
failure rather than a silent-open default. ⚠️ Its eligibility read currently
fails **silently open** on a field rename.

**Phase E — QuoteAssetRegistry, both chains, asymmetric from day one.** EVM
native + USDG; Solana native + USDC. **The equity class is declared in the
registry here but not ENABLED until Phase J**, after the halt gate exists — that
is the sequencing §0.1a's "Solana v1 carries equity" depends on, and it is a
staged enable, not an absence.

**Phase E2 — the P8 package, both chains, one commit. The one named exception to
the landing rule.** P2 post-graduation fee routing, P5 config mutability and P7
exit gating land **together** — §0.3: taking any one alone builds the fund trap
the launchpad's standing rule forbids — and **while both curves are still
native-only**, so the fee change has exactly one variable. P16's four prose
corrections ride along; they touch no constant.

⚠️ **Why this is safe as a two-chain commit when nothing else is.** The landing
rule exists because two-reference gates degrade into co-mutations that cannot
fail. **No gate compares the two chains' fee schedules** — `verify-curve-parity`
§4 checks each chain's legs sum to its *own* 130 and never compares them — so
there is no fixed reference to lose here. Every other two-chain contract commit
remains forbidden.

**Phase F — the EVM trade leg. Before transport, not after.** See **§1.6** for
the full specification; the summary is here.

> ⚠️ **Corrected 2026-09-20.** A previous revision put this *after* Phase G by
> conflating **"off the critical path"** (it does not gate the release date —
> true) with **"comes later"** (false). There is no curve trade path in the app
> at all, so transport-first means the first ERC-20 buy executes inside a harness
> whose funding primitive writes an **EVM account balance** and has **no ERC-20
> analogue**. Transport-first means rewriting that harness blind.

✅ **Phase F changes NO Solidity.** Every deliverable is TypeScript, a forge test
or a harness helper. Nothing enters the factory bytecode, nothing is on §1.4's
immutable surface, and **nothing is gated by D4** — which is why it precedes
transport while sitting off the critical path. It is the only phase that produces
a real caller without spending an irreversible moment.

⚠️ **Precondition: exactly one, and it is not D4.** Phase F needs only **Phase A**
(it edits `harness-bigred-latch`, one of the four re-anchored gates). It does
**not** need Phase E, E2, F2 or a deploy — the hook's *not-deployed refusal* runs
in every environment that exists today, and writing that path correctly is the
part that ships first.

⚠️ **F2 is not "Phase F part two."** F2 is §1.4's design freeze and gates **G**,
not F. D4 *joins* F2; it does not create it.



**Phase G — EVM transport** (curve, pool, Big Red; native + USDG, no oracle, no
halt), with each gate rewritten **in the commit of the contract it pins** — see
§1.2a for where the "tests" phase went. ⚠️ It **reads the registry**, so it
cannot run in parallel with Phase E — it runs in parallel with **C–D** and lands
after E in its own window.

⚠️ **D4 has no owner and it is bytecode-shaping — it belongs in F2, not later.**
Exact-pull versus gross-quoted-with-refund decides whether the 99% snipe tax can
be charged on money the contract hands straight back. Under an exact-pull ERC-20
there is no over-send and no refund, so `verify-curve-parity` §5b's pinned
assertion `refund = msg.value - executedGross` has no subject. It cannot be
revisited after G.

**Phase H — the graduation seam, EVM landing.** See §1.2b: it is one design with
two landings, and this is the first.

**Phase I — Solana upgrade #2: the quote transport *and the seam's Solana
landing***, as its own upgrade with its own sibling-PDA decision, its own
backfill, its own `sigma-dex` change and its own `extend`.

**Phase J — Solana upgrade #3: halt and freshness. Solana only.** `execute_big_red`
gated **first** — it is permissionless, one-shot, terminal, and today not even
covered by the global `paused` flag. Then enable the **STRCx** equity class. ⚠️ Recorded as STRCon before §5.8 of the register selected STRCx; **enabling STRCon would ship a rejected asset with ~$34.5k of total float.**

**Phase K — the app layer, not just the UI.** ⚠️ This phase read "UI" and that
was a label, not a phase. The register's §4.3 names work that had no home
anywhere in this plan:

- **`bondingProgress` keyed by market, not chain** — `Record<FeeChain, bigint>`
  today, so every custom-pair progress bar measures against the wrong target.
- **Both pricing engines per-asset** — `indexMarkets.ts` *and*
  `aggregateSweep.ts`, the sole writer of `lastPriceUsd` / `marketCapUsd` /
  `volume24hUsd` / `change24hPct` for every Solana launch. Without this the
  equity class is unpriceable on the chain that carries it.
- **`solUsdOracle`'s `Record<FeeChain, AssetSpec>`** — two entries, keyed by
  chain by design, with hand-set plausibility bounds. A per-market quote breaks
  the guarantee its own comment states.
- **The discriminated oracle response** replacing `{usd: null}` + HTTP 200 + a
  60-second CDN cache, which destroys a seven-code failure taxonomy at the HTTP
  boundary and would outlive a halt transition.
- **The four read surfaces that coerce a null price to `0`** and render $0.00 on
  a money surface where the doctrine requires an em-dash.
- **The class selector**, its permanence warning at the control, and the equity
  entry added to the `unsupported` refusal array rather than silently dropped.
- **§5.5's chains copy** — *"the UI must say which chains a market lives on"*,
  which that section calls "a deliverable, not a detail".
- **The §5.7c disclosure surfaces** — the terms page (a real document replacing
  the 103-line placeholder), the token page's risk section, and the create-flow
  link. Fine-print, not friction: no checkbox, no trade-time interrupt. ⚠️ The §3
  close-out must land first, or the risk copy ships beside a live toggle that
  lies about this exact capability.

**Running unconditionally alongside everything above: the §3 close-out.** It
touches no contract and is not conditional on anything in this plan;
`serializeForCard`'s feature-flag carrier must land before the class selector,
and the four KILL sites go with it.

### 1.2a Where the "tests" phase went

Dissolving a phase is not deleting the work, and a reader needs to be told where
it moved. **Every gate is rewritten in the same commit as the contract it pins.**
The reason is B1's cousin: `verify-bigred` pins the exact native transport
spelling in five regexes and both Big Red gates sit inside `verify:all`, so they
go red the instant transport lands. A tests-last plan spends the whole transport
phase with a red build, and the only way to make progress is to relax the gates —
§5.2's named failure mode.

⚠️ **Phase B is the exception and it is new work, not moved work.** `verify:all`
has never contained `anchor test` or `cargo test`, so there is no Solana
execution coverage to relocate — it has to be written (B5).

### 1.2b The graduation seam — one design, two landings

⚠️ **Restored 2026-09-20.** The revision dropped this as a named phase. It is
named here because it is the seam where everything meets, and because the landing
rule means it **cannot** land once — which is a fact about the release, not a
reason to stop naming it.

**The invariant, unchanged:** the curve collects the quote from trade one; the
pool is seeded **entirely** from what the curve collected; **pool quote = curve
quote, permanently.** No external seed, no creator deposit, no protocol top-up.

| | Landing | What changes |
| --- | --- | --- |
| **EVM** | Phase H | `SigmaPool.seed()`'s floor and `skim()`'s surplus move from `address(this).balance` to `balanceOf`; swaps become amount-argument; `_send` becomes an ERC-20 push. `graduate()` still moves nothing — it is pure bookkeeping. |
| **Solana** | Phase I | `migrate`'s direct lamport arithmetic becomes `token::transfer`; the DEX's "lamports above rent" reserve convention becomes **a second vault**, and someone must pay its rent. |
| **Big Red** | both | The `{value:}` calls become ERC-20 approvals on EVM; on Solana the vault's system-owned constraint **dissolves for free** once the DEX pulls tokens rather than lamports. |
| **The keeper** | Phase D | Rewritten **early and deliberately**, before any quote change touches the program — it is the only production graduation trigger and its eligibility test is one global 85-SOL constant with no per-market quote dimension. Listed here because it is seam work; scheduled at D because a quote change landing first would strand every curve at its threshold. |

⚠️ **The reentrancy window is the seam's own hazard.** `migrate()` funds the pool
and *then* calls `seed()`. An ERC-20 quote hands control to arbitrary code at the
point where `migrated` is already true, `lpReservedQuote` is already zeroed, the
pool holds the entire raise, and its reserves are **not yet set**. Three
contracts, three independent mutexes. This is D9, and it is the reason the seam
gets a design of its own rather than being absorbed into transport.

⚠️ **The EVM equity class, when STRC reaches 4663, is not an allowlist entry.**
`SigmaBondingCurve` has no proxy and `launchpadAddress()` resolves exactly one
address, so adding a class to a deployed curve is **a second launchpad
deployment**. Scope it that way when it arrives.

### 1.3 What did not survive scrutiny

⚠️ **The B→C decay gets *worse* under simultaneity, not better, and the
compounding is the problem.** Simultaneity is not the "reversal" the design doc
offered — that was Solana-first — so **instrumentation is the only defence left**.
But the instrument is `verify-curve-parity`, which is exactly what co-mutation
degrades. **The decision that makes the instrument the sole defence is the same
decision that removes its fixed reference.** The landing rule in §1.2 is what
repairs this, and it is the reason that rule is not optional.

⚠️ **P8 lands at Phase E2, as the single named exception to the landing rule.**
P16 needs no code at all (§1.1), so P8's coupled P2/P5/P7 package is the only
two-chain contract commit in the plan. It is safe for a stated reason — no gate
compares the two chains' fee schedules, so there is no fixed reference for a
co-mutation to destroy — and the exception is named rather than left as a
collision between the rule and §1.3.

### 1.4 ⚠️ THE IMMUTABLE SURFACE — everything that must be in Phase G's bytecode

**This is the single hardest deadline in the plan and it is a physics deadline,
not a scheduling one.** `SigmaPoolFactory` does a plain `new SigmaPool(...)` with
**no proxy machinery anywhere in `contracts/`**. Every pool ever deployed gets
the bytecode the factory carries at deploy time. **Anything absent from it can
never exist for any pool, and no upgrade, migration or governance action can add
it later.**

Five things are currently specified to live there. They were discovered
separately, across four investigations, and they are **one deliverable**:

| # | What | Why it cannot wait |
| --- | --- | --- |
| 1 | **Terminal redemption** — ledger-determined rate, caller-only destination, no recipient argument | The executable core of limb (b) (§5.7d of the register) |
| 2 | **The impairment predicate in `migrateStalled`** | Permissionless after 90 days; without it, it **seeds a pool with a dead quote** |
| 3 | **The write-down-only reconcile** | A `permanentDelegate` confiscation **fails silently** — the pool keeps quoting quote that no longer exists, because reserves are stored, not read |
| 4 | **Per-market impairment state** — refuse buys, **leave sells open** | The only pause that exists today is global and gates `sell`, which already breaks the exit rule. The DEX made the opposite choice deliberately |
| 5 | **The three snapshotted constants** — see below | Each is baked into immutable bytecode at construction |

⚠️ **Note what items 2–4 have in common: none of them is the unwind.** They are
the hazards that make a *dead-quote market* survivable at all, and all three were
found while designing something else. A Phase G that ships only redemption
satisfies the founder decision and still leaves three permanent holes.

**The three constants that must be pinned before the factory deploys:**

1. **The redemption denominator — WHICH token's supply, and live vs snapshotted.**

   ⚠️ **First, untangle a conflation that is easy to make:** `totalSupply −
   reserveToken` contains **no quote-asset term at all**. Both are **launch-token**
   quantities, so a quote asset that rebases or charges a transfer fee **cannot
   drift the denominator**. The exposure is real but sits in the **numerator**.

   **The numerator is where it bites, and it is the confiscation case.**
   `reserveQuote` is **stored, not read** ([SigmaPool.sol:138](contracts/evm/SigmaPool.sol:138),
   assigned at :386 and :486) — deliberately, so a donation cannot move the price.
   After a `permanentDelegate` seizure, **stored exceeds actual**, redemption
   promises more quote than exists, and payouts become **first-come-first-served
   against a phantom reserve**. ⚠️ **This is why §1.4 item 3's write-down reconcile
   must run BEFORE redemption can pay** — it is not an independent nicety, it is
   redemption's precondition.

   **Second: read both terms LIVE. Snapshot neither. There is a proof.**
   Pro-rata is **rate-invariant** under live reading. With reserve `Q` and
   circulating `C`, a holder redeeming `a` receives `Q·a/C`; afterwards the
   reserve is `Q(1−a/C)` and circulating is `C(1−a/C)`, so the next rate is
   `Q(1−a/C) / C(1−a/C) = Q/C` — **unchanged**. Snapshotting is what introduces
   both a race and a drift; live reading removes them and can never over-promise.

   **Third: the two chains' denominators are not the same quantity.**

   | | `totalSupply` behaviour | Consequence |
   | --- | --- | --- |
   | **EVM** | **Constant forever.** `SigmaLaunchToken` is 47 lines with `_mint` in the constructor and **no `mint`, no `burn`, not `ERC20Burnable`** | The denominator moves only as `reserveToken` moves |
   | **Solana** | **Can SHRINK.** The mint authority is revoked (`AuthorityType::MintTokens, None`) so supply cannot grow — but **SPL `burn` is permissionless for a holder** | Must read `mint.supply` **live**. A burner effectively donates their pro-rata share to the remaining holders, which is coherent but must be stated |
2. ✅ **DECIDED 2026-09-20 — the REDEMPTION latch is ONE-SHOT.**

   **The mechanism that makes this right, stated because it is not obvious:** a
   reversible redemption latch creates a **toggleable arbitrage between two
   pricing paths**. Redemption pays **pro-rata against reserves**; the AMM prices
   **with impact and fees**. Those are different rates by construction, so anyone
   able to latch and un-latch can redeem pro-rata, un-latch, and re-enter through
   the curve — repeatedly. *"A rug with extra steps"* is literal.

   ⚠️ **Note this is a STRONGER argument than key-compromise, which cuts the
   other way:** a one-shot latch makes a stolen key's damage **permanent**, where
   a reversible one is recoverable by rotating the key. The decision is right on
   the arbitrage ground, not the custody ground — and the record should say so,
   because someone re-deriving it from the custody argument alone will reach the
   opposite answer.

   ⚠️ **But the arbitrage argument does NOT reach the impairment flag, and §1.4
   item 4 is a separate mechanism from this latch.** Refusing buys while leaving
   sells open opens **no second pricing path**, so it creates no arbitrage and
   nothing irreversible happens while it is set. Therefore:

   | | Reversible? | Why |
   | --- | --- | --- |
   | **Impairment flag** (item 4) — refuse buys, sells stay open | ✅ **yes** | No second pricing path, so no toggle arbitrage. A lifted issuer pause simply clears it and the market resumes. |
   | **Redemption latch** (item 1) — opens pro-rata redemption | ⛔ **one-shot** | Opens a second rate. Toggling it is the rug above. |

   **Two stages, not one, and it costs nothing to have both.** A temporary issuer
   pause sets the reversible flag and the market survives it. Only a sustained or
   confirmed impairment opens redemption, irreversibly — and because that action
   *is* unrecoverable, it can carry a heavier gate (timelock, stricter proof) than
   the flag does. A single one-shot latch, as originally specified, would kill a
   market permanently over a pause that lifted the next morning.

   ⚠️ **This distinction must be in the Phase G bytecode.** Conflating the two
   into one latch is not a refinement that can be added later.
3. **Who holds the key.** ⚠️ **The "moot on Solana" framing was verified and is
   wrong — see §5.7e of the register.** The Squads multisig that four source files
   assert as a standing fact **does not exist**: the recorded authority is
   System-Program-owned with zero data (a plain wallet), recovered from a Phantom
   wallet, and is simultaneously deploy signer, fee payer, `Config.authority` on
   every program and BPF upgrade authority on all six — with no seed phrase and no
   gate checking otherwise.

   So **both chains have the same open question**. EVM's is a design decision
   about a key that does not exist yet and is **binding at Phase G**. Solana's is
   a **live key that already holds total power**, which makes it the more urgent
   of the two and **independent of custom pairs entirely.**

**The Solana halves of 1–4 are NOT on this deadline.** They ship in **Phase I**,
the same upgrade that first makes non-native quotes possible — so no Solana
market ever trades under a non-native quote before they exist. Solana's constraint
is upgrade *cost* (extend, backfill, an irreversible signing event), not
impossibility.

### 1.5 Phases, consolidated

The list has been amended many times; this is the current state in one place.
⚠️ **There is no "Phase 5" — that numbering predates the revision.**

| Phase | What | Gates the date? |
| --- | --- | --- |
| **0** | Founder commit — **thirteen items** (§1.2) | ✅ blocks everything |
| **A** | Re-anchor the four gates that read the fork crate; **retire `verify-fork-parity`**, relocating §4f first | ✅ `verify:all` dies at step 2 of 21 without it |
| **B** | Solana execution coverage — `verify:all` has never had any | ✅ precedes an irreversible upgrade |
| **C** | Solana upgrade #1 — fork merge alone, **staged requirement** (N = 1) | ✅ longest pole |
| **D** | Keeper rewrite — before any quote change touches the program | ✅ |
| **E** | QuoteAssetRegistry **+ Token-2022 support** | ✅ `autoTriggerMarketCap` is immutable inside `createLaunch` |
| **E2** | P8 package, both chains, one commit — **the one landing-rule exception** | ✅ before transport on either chain |
| **F** | EVM trade leg — **before** transport | — |
| **F2** | ⚠️ **§1.4 design freeze** — the immutable surface, specified and reviewed | ✅ **hard gate on G** |
| **G** | EVM transport **+ factory deploy** ⚠️ **THE IMMUTABLE MOMENT** | — |
| **H** | Graduation seam, EVM landing (§1.2b) | — |
| **I** | Solana upgrade #2 — quote transport, seam landing, **and the Solana halves of §1.4** | — |
| **J** | Solana upgrade #3 — halt/freshness; `execute_big_red` gated first | — |
| **K** | App layer, UI selector, **disclosure surfaces** (§5.7c) | — |
| **∥** | §3 close-out — unconditional, alongside everything, **before K's create-flow link** | — |

⚠️ **The redemption instruction is NOT "designed before Phase E".** Its EVM half
is bound at **Phase G** (the factory deploy — a physics deadline) and its Solana
half ships in **Phase I**. Phase E is neither. What Phase 0 fixes is the shape
and the commitment; what Phase F2 fixes is the specification; what Phase G fixes
is the bytecode.

⚠️ **The critical path runs 0 → A → B → C → D → E → E2 → F2 → G.** F, H, J and K
are off it. The §3 close-out is off it **and** is a prerequisite for K.

### 1.6 Phase F specified — the EVM trade leg

The readiness audit found this the only named deliverable of fifteen an engineer
could not start from the documents alone. It was thirteen lines naming no file,
no contract function, no precondition and no exit criterion.

#### What is built — six new modules, three edits

| File | Role |
| --- | --- |
| `src/lib/evm/curveAbi.ts` | One ABI module + a revert-selector table. Both venues' fragments and **two revert vocabularies**. |
| `src/lib/evm/evmCurveReads.ts` | Client-safe quote and state reads. Memoized `createPublicClient`, `markets()` decoded **by ABI name, never positionally**. |
| `src/lib/evm/evmTradeRoute.ts` | The venue predicate, as its own module so Phase H changes one file. |
| `src/lib/evm/useEvmTrade.ts` | The hook. |
| `src/lib/evm/useEvmTokenApproval.ts` | Allowance read + conditional approve. |
| `test/evm/CurveTrade.t.sol` | The forge suite the hook's expectations derive from. |

**Edits:** `tradeChainGuard.ts` (the EVM verdict becomes a *route*),
`useTokenTrade.ts` (pick chain from the row's own field, not from whether base58
parses), and the nine refusing surfaces.

#### ⚠️ It is FOUR legs, not two

Two venues map one-to-one onto `useTokenTrade`'s `isAmm`: `SigmaBondingCurve`
before graduation, `SigmaPool` after. **Curve buy, curve sell, pool buy, pool
sell.** A hook implementing only the curve ships a sell button that reverts on
every graduated market.

#### The exported shape is not new

`useEvmTrade` must expose the existing **`TokenTrade`** contract — `isAmm`,
`configured`, `ready`, `missingEnvKeys`, `walletAddress`, `connect`, `buy`,
`sell`, plus `tokensForQuote` mirroring `tokensForSol`. **`buy`/`sell` THROW on
failure and return `{signature, mint}`.** Returning a result object is the one
change that makes it un-substitutable — and `useQuickBuyTrade` already proves the
substitution works, returning an **EVM tx id** in `signature` today.

#### Approve, exactly: 1 / 2 / 2 / 2

A native-quote **buy** needs no approve — one transaction. **Every sell needs
one**, on both venues, with no native exception, because both pull the launch
token with `transferFrom`. After Phase G a USDG-quote buy becomes two as well.
**Never better than 1/2 for any sell, ever.**

⚠️ **There is no permit shortcut and one cannot be retrofitted.**
`SigmaLaunchToken` is plain OpenZeppelin ERC20 — no `ERC20Permit`, no `nonces`,
no `DOMAIN_SEPARATOR`. And **the token's bytecode is fixed by the LAUNCHPAD's
bytecode**, because the curve constructs the token itself. Adding permit is a
launchpad redeploy, and every market from an earlier launchpad keeps a permitless
token forever.

⚠️ **Unverified, and it belongs in Phase F rather than after it:** whether USDG on
4663 implements EIP-2612. It decides whether a post-G USDG buy is one signature
or two. A five-minute `eth_call` on `DOMAIN_SEPARATOR()` / `nonces(address)`
settles it, and `assets.ts`'s own header prescribes the standard of proof.

#### Quoting — and what the UI must not promise

- **Buy: consume all FOUR return values of `quoteBuy`.** It faithfully mirrors
  `buy()` including the clamped re-pricing and re-derived snipe tax. Reading
  `tokensOut` alone is wrong by an order of magnitude on the graduating buy of
  every market — the contract's own comment measures **10.975 ETH on a 50 ETH
  send**.
- ⚠️ **`quoteSell` is NOT a faithful mirror, and diverges twice.** It omits
  `sell()`'s clamp to `realQuoteReserves`, so it **overstates** the payout for
  exactly the caller the clamp was added for — the sole or final holder selling
  100%; and it checks only `UnknownMarket`, not `NotActive`, so it will **price a
  sell the transaction refuses.** Both are contract defects. Fix in the contract
  or compensate in the client — but decide, because the client fix is invisible
  to `verify-curve-parity`.
- ⚠️ **Never promise an exact tokens-out in a market's first three seconds.** The
  snipe tax runs 9900 → 4950 → 2475 → 0 bps and `quoteBuy` reads its *own* block,
  not the execution block. Quote at t=0, mine at t=2: wrong by **74.25 points of
  the send.** Present a worst-case-at-current-tax figure or refuse to quote.

#### ⚠️ A third routing state: graduated but not migrated

`graduated == true` so the curve reverts `NotActive` on **both** legs, and
`pool == address(0)` so there is nothing to route to. **Neither venue trades.**
Exit is an authority-only `migrate` or a permissionless `migrateStalled` after 90
days. This needs its own sentence — *"temporarily unavailable, nothing was
charged"* — not a generic failure.

#### ✅ No wallet binding — struck 2026-09-20. But the SIGNER choice is a separate, live question

**Founder decision: any holder sells from any wallet.** No per-wallet binding, no
cross-wallet restriction — the same as every other crypto platform.

**The contracts agree and there was never a restriction to strike.** `buy` sends
to `msg.sender`, `sell` pulls from `msg.sender`, so whoever holds the tokens can
sell them; moving them to another wallet and selling from there works. ⚠️ An
earlier draft of this section said *"a buy from the embedded wallet can only be
sold from the embedded wallet"* — that **overstated** a constraint the bytecode
does not impose. Struck.

⚠️ **What is NOT struck, because it answers a different question: which of the
user's own wallets the app SIGNS with by default.** That is not a restriction on
holders; it is a correctness requirement on the hook, and it is governed by a
live gate with a recorded production incident.

`verify-wallet-selection` §6 sweeps **every** file in `src` and flags any that
matches the raw `linkedWallets.find(w => w.chainType === "ethereum")` **and**
also signs. Its own comment names why: `useWithdraw.ts` once picked whichever
wallet was connected most recently, *"so connecting MetaMask once redirected
every EVM withdrawal away from the Sigma-custodied wallet the balance lives
in."* A negative lookahead permits the **address-pinned** form, and a
non-vacuity check (≥ 3 files must use the selector) stops the rule being
satisfied by simply not calling it.

**So `useEvmTrade` must use `findEmbeddedWallet` or the address-pinned form.**
Privy orders `linkedWallets` most-recently-connected first, so the naive
selector would sign a user's trade from whichever wallet they last connected —
which is a bad default even though any wallet is *allowed* to trade.

#### The harness work — why this precedes transport

Both harnesses fund actors with **`setBalance(addr, wei)`** / `putAccount`, which
mutate the **balance field of an account record**. An ERC-20 balance is a word in
a **third contract's storage** at `keccak256(abi.encode(holder, slot))` —
unreachable by that setter. **Eighteen funding calls** across the two harnesses;
ten fund a Big Red vault whose entire pot *is* `address(this).balance`, so all
ten lose their subject at once under an ERC-20 quote.

✅ **The forced-balance vector loses its primitive but not its coverage** — say so,
or the next reader over-estimates the damage. `setBalance` drives it because it
bypasses `receive()`; a plain ERC-20 `transfer()` runs no pool code either.

➡️ **Put the new ERC-20 coverage in forge, not the harnesses.** A mock under
`contracts/evm` enters the attestation set; a mock anywhere else is invisible to
`artifact()`. Forge has neither problem. ⚠️ `test/evm/FeeSplit.t.sol` is **step 20
of 21 in `verify:all`** and covers the fee split *only* — no graduation, no pool
swap, no snipe-tax decay, no clamp.

#### What must not break

✅ **`verify-curve-parity` §5b pins five things and Phase F breaks none** — it
changes no Solidity. (Under D4's exact-pull at Phase G, two of the five lose
their subject; that is F2's problem, not F's.)

⚠️ **The gate Phase F actually breaks is `verify-indexer` §6c, in three places** —
including a literal regex over DexScreener's EVM branch. `TRADE_CALLS` only
recognises receivers named `sigma` or `dex`, so a differently-named EVM venue
object is **never discovered**. **Widen discovery BEFORE editing any surface.**

#### Exit criteria — four, where Phase F previously named none

1. `verify:all` green with §6c **widened**: discovery finds the EVM venue, every
   submit is dominated by a **chain decision** rather than a refusal, and the
   DexScreener reward rule still holds.
2. `verify-wallet-selection` §6 green with the new hook in the sweep, non-vacuity
   count still ≥ 3.
3. `test/evm/CurveTrade.t.sol` green, executing the snipe-tax ladder, the clamp,
   and both sell legs.
4. All nine surfaces route rather than refuse — including the two that toast
   *"Buying $X of $TICKER…"* **before** the guard runs and must correct that
   sentence rather than leave it standing.

#### Three gaps the trade hook opens that nothing else closes

- **No balance source for the sell leg.** `/api/positions` derives holdings from
  intent rows keyed on `buyCaip2`; a direct curve buy creates no row, so the
  holding is invisible, and there is no EVM equivalent of the ATA read driving
  the Solana sell-% presets.
- **No EVM referrer.** Both venues take `address referrer`; the resolver is
  Solana-typed end to end. **The referral leg folds to treasury by default** — a
  silent product change unless stated in Phase K's copy.
- **Quick Buy routes a Robinhood target to the cross-chain intent branch**, which
  is wrong for a Sigma EVM curve market.

## 2. Not in the plan, and why

- **Parameterized tokenomics** — D13, independent axis, re-opens AMM reserve-sync
  across four contracts.
- **A protocol buyback from custom-pair revenue** — D14, undecided, same code
  path as the treasury leg.
- **Anything that presumes a relay.** B-exempt's carve-out is unfalsifiable until
  one exists; the Phase 0 gate is what makes it falsifiable later.

⚠️ **Two live defects found in passing, unrelated to this feature:**
`src/lib/predictions/oracle/resolvers.ts` calls Hermes with no `Authorization`
header, and Hermes has required an API key since 2026-08-26 — latent only because
`PYTH_HERMES_URL` is unset. And `prediction-escrow`'s two-sided 90-second
freshness window is sound for 24/7 crypto feeds and **breaks for any equity
feed** outside session hours.

---

## 3. STRC dossier

| | Verified 2026-09-20 |
| --- | --- |
| Instrument | Strategy Inc "Variable Rate Series A Perpetual Stretch Preferred Stock", Nasdaq **STRC** (SEC 8-K, 2026-08-31) |
| Rate | **12.00%** effective for semi-monthly periods from 2026-09-16, $0.50/share semi-monthly ✅ |
| ⚠️ But | **Variable.** Launched 9.00% (Aug 2025), rose monthly for seven months to 11.50% by Mar 2026, 12.00% from Aug 2026. **Next reset due ~end Sept 2026. Any hardcoded 12% will be wrong.** |
| ⚠️ "$100 par" | **$100 is the *stated amount*.** Legal par is **$0.001**. Code written against "par" picks the wrong number by five orders of magnitude. |
| ⚠️ Peg | **Not currently holding.** ~$98.51 on 2026-09-19; 52-week range **$71.25–$100.42**, despite ~$635M of buybacks. "Near-stable" is directionally right; it has traded 29% below stated amount. |
| Wrappers | Backed **STRCx** ✅ selected (Ethereum, Solana) · Ondo **STRCon** ✗ rejected — float too thin. **Both are Token-2022 with ScaledUiAmount.** |
| ⚠️ Feeds vs wrappers | **RESOLVED — see §0.2a and §5.8 of the register.** Neither wrapper discriminates on rebase (both are Token-2022 ScaledUiAmount; raw amounts never move). **STRCx is selected.** Its Pyth feeds are listed in Hermes but **not posted on Solana mainnet**, which is exactly why SIGMA runs its own price-pusher. |
| ⚠️ STRCx | ⚠️ **RETRACTED — see §0.2a.** The rebase claim was an EVM-shaped error: STRCx is Token-2022 **ScaledUiAmount**, raw amounts never move, reserves cannot desync. **STRCx is the SELECTED wrapper** (§5.8 of the register). STRCon is non-viable on float alone (~350 tokens, ~$34.5k). |
| Hours | Underlying: Nasdaq 09:30–16:00 ET, Mon–Fri. Wrappers: secondary trading effectively 24/7, but **primary mint/redeem — the arbitrage that holds the peg — is 24/5 at every issuer.** STRC is in the 24/5 bucket everywhere; it is not among Ondo's six 24/7 exceptions. |
| Feeds | Pyth `Equity.US.STRC/USD` (schedule-aware off-chain) · Pyth `Crypto.STRCX/USD` **24/7** (the *wrapper's* price, not the underlying) · Chainlink ×3 on Ethereum, all `us_equities_24/5`, 86,400s heartbeat |

**On the 24/7 timeline — real, but do not state it as settled.** The SEC's
**Innovation Exemption of 2026-09-17** (three days before this was written) gives
tokenized-securities venues temporary conditional relief — and **does not
authorize 24/7 trading**. One of its conditions runs the other way: *trading must
stop concurrently with underlying stock halts.* That makes the halt gate aligned
with the regulatory direction rather than merely prudent. The 2027 target is
**exchange-announced and SEC-approval-contingent** (Nasdaq/Kraken), not approved;
and LSEG's announced 2027 product is **24/5, not 24/7** — do not merge the two
timelines.

**Design for the halt now, and it degrades gracefully on its own**: when the
underlying trades continuously, the freshness gate simply never trips. No code
has to be removed for the problem to go away.

---

## See also

- [docs/custom-pairs.md](docs/custom-pairs.md) — the decision register; §5.5 is the signed D2.
- [docs/dual-chain-curve.md](docs/dual-chain-curve.md) — amended by Phase 0.
- [docs/market-layout-migration.md](docs/market-layout-migration.md) — the sibling-PDA pattern Phase I reuses.
