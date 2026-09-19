# Robinhood parity — closure report

**Branch** `feat/robinhood-parity` · 125 commits ahead of `origin/main`
**Gate suite** `npm run verify:all` — **965 checks, 0 failures**, exit 0
(640 at the start of this session; +325, none removed)
**Also green** `npx tsc --noEmit`, `npm run build`

This is the handoff artifact. It records what was found, what was fixed, what was
refuted, and — the part that matters most for whoever picks this up — **what is
still open and where the evidence for it lives.**

---

## 0. How to read this

Three claims appear throughout, and they are not interchangeable:

| Phrase | What it means |
|---|---|
| **by execution** | A harness ran the code (in-process EVM via `@ethereumjs/vm`, or a real Node import) and observed the behaviour. |
| **by source** | A gate read the source and asserted a property of it. Weaker. Solana's rails are all in this category — there is no in-process SVM here, and the harness footers say so. |
| **mutation-tested** | The property was deleted and the gate was re-run. If it did not fail, the guard was not a guard. Every fix in this report carries one. |

**The standard applied to every gate touched:** a check that passes when the
property it names is deleted is not a check. Roughly two thirds of the gate work
below is that one defect in different clothes.

---

## 1. Honest numbers

### The adversarial gate sweep
164 reported gate weaknesses, extracted with a verified defeating mutation each.

| | Count |
|---|---|
| **Closed and mutation-tested** | **86** |
| Verified already closed by an earlier fix | 2 (GW-053, GW-055) |
| **Still open** | **76** |

Files fully closed: `verify-bigred.mjs` (28/28), `verify-fork-parity.mjs`
(28/28), `verify-usd-surfaces.mjs` (21/21), plus 9 of 14 in `verify-indexer.mjs`
and 7 of 25 in `verify-curve-parity.mjs`.

### The fresh sweep (surfaces this session touched)
Run after the fixes, precisely because fixes introduce bugs.

> **⚠️ SUPERSEDED BY §7.** A second sweep — over every surface this session
> touched, **including the gates it had just written** — has since run: 194 raw,
> **90 confirmed**, 104 refuted, and all 90 fixed. The counts in this subsection
> and the open queues in §3 are the state *before* it. §7.1 also records why the
> first summary of that second sweep under-reported: 264 of its 600 agents died
> on a usage limit, all of them refuters, and a finding nobody judged was filed
> as "refuted".

| | Count |
|---|---|
| Raw findings | 76 |
| **Confirmed** (survived 3 adversarial refuters, majority) | **41** |
| **Refuted** | **35** |

Confirmed by severity: 22 high, 16 medium, 3 low.
Confirmed by surface: **new-gates 9** (gates written this session), rust-fees 5,
sweep-janitor 4, indexer 3, treasury 3, rust-fork 2, price-cache 2,
community-privy 2, bonding-progress 2, harness-honesty 2, others 5.

**The largest single cluster of new findings is in the gates written this
session.** That is the sweep working.

Of the 41 confirmed: **16 fixed and mutation-tested**, 24 open, **1 refuted on
re-examination** (#20 — see §2.7).

### The critic pass
16 findings: 13 still valid, 3 already fixed, 0 refuted. 2 of the 13 have since
been fixed here (CF-08, CF-11 overlaps). **11 open.**

---

## 2. Fixed this session, with evidence

### 2.1 A Robinhood raise rendered as $795,228,000,000 · `048bfbe1`
`/trade-view-v2/[mint]` read `TokenLaunch.raisedLamports` and divided by `1e9`
unconditionally. That column holds lamports on Solana and **wei** on Robinhood
(`lib/evm/indexMarkets.ts` writes `raisedLamports: realQuoteReserves`).

Proven by execution against the real modules:

```
raisedLamports = 4200000000000000000 (wei)
BEFORE   $795,228,000,000 in bonding curve · $0 to graduate · bar dead · "Solana"
AFTER    $10,445 in bonding curve · $0 to graduate · 100% · "Robinhood"
overstatement factor 7.613e+7
```

Four fabrications on one screen. Root cause was structural and there were **six
copies** — `useTv2Display` and five `DockSemiExpanded` components each carried
their own `raised / graduationSol` and their own `useSolUsd()` multiply.

Fixed structurally, not per-site: `Tv2TokenData` carries `raisedRaw` (unit not
in the name), `tv2CurveFacts()` is the one derivation, and **`BondingBar` now
takes dollars and holds no rate hook** — a wei-as-SOL multiply is no longer
representable in it.

There was also **no ETH oracle at all**, which is why every Robinhood surface
reached for the SOL one. Added, generalised from the SOL module rather than
copied: per-asset cache, backoff and plausibility band (ETH $1–$100k).

### 2.2 A live market reporting "0 buys · $0 volume" as fact · `21574d9f`
Three by-mint routes read `TokenTrade` / `DexSwap` — tables only the Solana
indexer writes. A Robinhood mint matched nothing, and `/trades` returned
`buys: 0, volumeSol: 0` **with `truncated: false`**, which affirmatively claims
the aggregates are exact. Now null with a named reason.

Same commit: `new PublicKey(mint)` was five quick-buy paths' accidental chain
gate. Four did something wrong with the throw — **DexScreener fired the purchase
reward animation for a buy that never happened**; the dock called a live
Robinhood market "a demo token". One shared guard now.

### 2.3 The attestation gate corrupted any tree it shared · `737178e5`
`verify-attestation.mjs` writes invalid Solidity into `contracts/evm` and puts it
back — the right design. But **measured: 12 of 28 harness runs failed** while it
looped in another shell, reporting "the contracts do not compile", which is true
of what was read and false about the repo. It also bit me twice: two overlapping
`verify:all` runs produced 4 and 2 failures on a tree that is clean serially, and
I nearly reported them as findings.

A lock alone did **not** fix it (a bare harness run is not a second gate). The
fix that worked is deferral in the attestation root: **0 false failures in 1,718
runs**, 1,717 deferred by name. Plus a crash-safe backup — `finally` does not
cover SIGKILL, and a hard kill left broken Solidity in a *tracked* file.

### 2.4 Gate weaknesses GW-000..GW-077 (86 closed)
Six commits. Representative:

- **GW-000** `depthCap` matched any variable of that name near the clamp, so
  `uint256 depthCap = depth;` — the entire MEV bound deleted — passed all 13
  checks. A 2 ETH vault would fire 2 ETH into a 4.2 ETH pool at an
  attacker-set price, once, permanently.
- **GW-002** *(live defect)* The Buyback slider and its readout sit inside a
  `useMemo` whose deps omitted `bigRedBuybackPct`. The label froze while the
  thumb moved: a creator saw 100%, dragged to 40, and got an **immutable**
  `buybackBps = 4000`.
- **GW-006** A not-present check for something *unspellable* — `min(...)` is not
  valid Solidity in that file. Meanwhile `lpTokens += bought;`, the exact bug the
  section is named for, passed everything.
- **GW-048** An entire section did nothing: `const re = new RegExp(...)` was
  built and never used, so "the fork's PROSE must not describe a dead fee model"
  performed **zero** prose-vs-value verification.
- **GW-054** A tautology: the subject of the check was a string literal in the
  regex two lines above it. It could not fail for any content of any file.
- **GW-064** The `-1` sentinel: `indexOf("try {") < indexOf("prisma...")` passes
  when the `try` is **absent**, because `-1` is less than every index.
- **GW-071..077** The curve-parity gate **never read either chain's curve**. `SOL`
  was five script literals carrying `:17 :18 :20` citations into `constants.rs`;
  neither source was opened for them. Sections 1–3 compared the gate's own copy
  of the curve against the gate's own copy. Now parsed from both files —
  changing the Rust `INIT_VIRTUAL_TOKEN` fails 2, the Solidity `CURVE_TOKENS`
  fails 5.

### 2.7 Later fresh-sweep fixes, and one refutation

- **The quote overstated the graduating buy by 11 ETH** (#00). `quoteBuy`
  mirrored `buy()`'s clamped fee re-cut but not its snipe-tax re-derivation —
  half of this session's own fix was ported and half was not. By execution:
  quote said net 16.630 ETH, the transaction took 5.655. The harness now quotes
  a clamped snipe-taxed buy, makes it, and compares against the measured
  balance delta; reverting the fix reproduces the exact discrepancy.
- **A stale decision overwriting a fresher one** (#15). The janitor selects
  PENDING rows, awaits a multi-hundred-ms RPC round trip for up to 100 accounts,
  then wrote on `id` alone. FAILED is unrecoverable. Both writes are
  compare-and-set now.
- **An admitted under-report published as a total** (#19). `poolsUnaccounted`'s
  own docstring says "NON-ZERO MEANS THE TOTAL IS AN UNDER-REPORT" and it was
  excluded from `degraded`.
- **A partial tier sweep quoted as a price** (#23). `rpcFailures` was consulted
  only when *nothing* answered, so best-of-what-answered was returned as
  confident and cached. The failed tier may be the deep pool.

**Refuted (#20).** The sweep claimed the treasury's `status: "GRADUATED"` filter
"can never see" a graduated market with no recorded `poolAddress`. It can:
`indexMarkets.ts:346` sets that status from the chain read in a patch that writes
no `poolAddress`. The case is reachable and is counted. **No change made** — this
is recorded because a refutation is a result, and re-filing it later would waste
the same hour twice.

### 2.6 The two items that needed a decision, not a patch — both closed

**A full-balance sell was impossible on both Anchor programs.** Proven by
execution against the real constants: after ONE 1 SOL buy, `real_sol_reserves`
is 987,000,000 and "sell 100%" quotes 987,000,001 — over by exactly the rounding
dust `buy_tokens_out` gives the buyer. `require!(sol_out_gross <=
real_sol_reserves)` therefore made the most common sell there is impossible for
the sole or final holder, permanently, with an error naming arithmetic and not
the cause. `SigmaBondingCurve.sol:579-585` already clamped, with this exact
reasoning in a comment — the port was right and the original was not. Both
programs now clamp and re-derive the fee on the clamped gross, with
`min_sol_out` checked after. Gate `verify-fork-parity §4g`, on all three
implementations. (Labelled §4e when this was written — a label the Market-layout
section also carried; relabelled by item 6.76.)

**The in-place V2 upgrade bricked every pre-existing market.** `Buy`/`Sell`
require the `["bigred_state", mint]` PDA — correctly, since reading its absence
as "disabled" is a routing bypass forgeable by omission — and only
`create_launch` could `init` it. The fork deploys at the same program id, so
every market that already existed would fail every buy and sell with
`AccountNotInitialized`, forever.

`docs/market-layout-migration.md` asserted the opposite ("Existing devnet
markets need nothing… the only instruction that would look for one is a Big Red
instruction that market cannot use anyway"). The last clause was false, and
because it was written down nobody had to check. Option A moved the *layout*
break out of existence and put this one in its place; only one of the two was
ever closed.

Fixed with `init_big_red_state`: permissionless (a brick nobody can clear is
still a brick), requires the market PDA so it cannot be created for an arbitrary
mint, and writes the DISABLED state — byte-identical to `create_launch`'s.
Enabling stays `has_one = creator`, so the backfill grants nobody anything. The
doc now carries the correction and the migration step. Gate
`verify-fork-parity §4f`.

### 2.5 Fresh-sweep fixes · `d0539dc7`, `bd4d6fa2`, `8377c1c2`
- **A cue-card grid never told the chain.** `LaunchRow` declares `chain`;
  `LAUNCH_SELECT` never selected it, so `toFeeChain(undefined)` → `"solana"` for
  every row. `as LaunchRow` casts hid it from tsc; both are gone.
- **A bar filled from a hash.** `bondingCurvePct()` returned an FNV-1a hash of
  the mint mapped to 22–97% for every non-presale launch, rendered as a filled
  bar with a number, on three surfaces. Now `number | null`.
- **EVM withdrawals signed from whichever wallet connected last.**
  `useWithdraw` used the raw `find(chainType === "ethereum")` that
  `selectWallet.ts` exists to replace. Privy orders that list
  most-recently-connected first. The Solana branch in the same function was
  never exposed — it reads the signer out of the transaction.
- **The Solana half of the community gate** was left on the deprecated mirrors
  while the EVM half read the `Wallet` table the schema calls "THE source of
  truth". Pre-Privy accounts were denied entry while holding.
- **Graduation erased the raise.** `graduate()` zeroes `realQuoteReserves`; the
  indexer wrote it unconditionally, so the first tick after graduation
  overwrote 4.2 ETH with 0 — permanently, and publicly.

---

## 3. Still open — the work queue

> **⚠️ THESE QUEUES ARE CLOSED. See §7.** Every item counted here — 33
> fresh-sweep confirmed, 76 gate weaknesses, 11 critic findings — was worked in
> the stretches after this section was written, and the second sweep's 90
> confirmed findings were then fixed on top. What remains genuinely open is
> listed in §7.7, and it is shorter than this. The section is kept because the
> reasoning in it is still the right reasoning, and because deleting a record of
> what was open is how a report becomes tidy instead of true.

Ordered by what I would do first.

### 3.1 Fresh-sweep confirmed, unfixed (33)
Full records with scenarios and refuter votes, **committed beside this report**
(macOS wipes `/private/tmp` overnight, so the originals are gone):
`docs/closeout/fresh-sweep-confirmed.json` — 41 entries, each with `claim`,
`scenario`, `whyNotHandled`, and the three refuter votes that let it through.
The 35 refuted are in `docs/closeout/fresh-sweep-refuted.json`, kept so nobody
re-files them.

The ones I would take first, all HIGH:

| # | Where | What |
|---|---|---|
| ~~04 / 08~~ | ~~`sigma-launchpad-bigred/src/lib.rs`~~ | **FIXED** — see §2.6. |
| ~~06 / 07~~ | ~~`sigma-launchpad/src/lib.rs:447`~~ | **FIXED** — see §2.6. |
| 03 | `SigmaBigRed.sol:279` | `min(spot, prevBlock)` resists JIT liquidity added *in* the firing block, not one block earlier. |
| 00 | `SigmaBondingCurve.sol:854` | `quoteBuy`'s clamped branch mirrors `buy()`'s fee re-cut but **not** its snipe-tax re-derivation, so the quote is the pre-fix value. |
| 19 / 20 | `treasury/report.ts:414,150` | `poolsUnaccounted` is excluded from `degraded`, so an admitted under-report publishes as a complete total. |
| 15 | `launchpad/janitor.ts:160` | The FAILED/LIVE `updateMany` carries no `status: "PENDING"` guard, so it can overwrite a status another writer set during its RPC round-trip. |
| 23 | `execution/priceEvmToken.ts:342` | Partial tier failure returns best-of-what-answered as a confident `ok: true` **and caches it**. |
| 22 | `TerminalTokenRow.tsx:2043` | The new `nonplatform` fee stage falls into the bonding-curve sentence in the popover copy. |

Plus gate-quality findings on gates written this session — **fix these before
trusting the gates above them**:

- **32** `verify-stripper.mjs:109` — section 4 passes with the entire
  regex-literal branch of the stripper deleted; all 39 checks stay green.
- **33** `verify-janitor.ts:59` — `fakePrisma.findMany` ignores its argument, so
  the entire WHERE clause (`status`, `updatedAt`, `chain`) is untested.
- **36** *(partly fixed)* — the community gate's other enforcement points.
- **37** `verify-sweep-desync.ts:113` — section 3 passes with `chainGraduated`
  collapsed null→false, because the fixture's status is the one value for which
  both produce identical output.

### 3.2 Gate weaknesses still open (76)
`GW-065..GW-070`, `GW-078..GW-101`, `GW-123..GW-163`. By file:
`verify-curve-parity.mjs` 18, `verify-robinhood-nft.ts` 18,
`harness-bigred-latch.mjs` 9, `harness-fee-split.mjs` 8,
`verify-attestation.mjs` 6, `verify-fee-invariants.ts` 5, `verify-indexer.mjs` 5,
others 7.

Source: `docs/closeout/gate-weaknesses.md` (243 KB, one entry per finding with
a verified defeating mutation).

### 3.3 Critic findings still open (11)
`CF-01, 02, 04, 05, 06, 07, 09, 10, 12, 14, 15` —
`docs/closeout/critic-findings.json`. CF-08 and the CF-11 overlap are
closed. Note **CF-06** claims a *factual error in the project's own non-vacuity
evidence* — worth reading early, because it is a claim about whether other
evidence can be trusted.

### 3.4 Original-sweep confirmed findings
The medium/low tail from the original sweep was folded into the same queue and is
**not separately tracked** any more. Where an item survived, it re-appears in
§3.1 or §3.2 with fresher evidence.

---

## 4. Invariants that must not drift

### 4.1 The seed rule — verified intact at this commit

| Chain | Graduation | Where it lives |
|---|---|---|
| Solana | **85 SOL** | `programs/sigma-launchpad/src/constants.rs:26` — the Rust is the spec |
| Robinhood | **4.2 ETH** | `scripts/evm/deploy-launchpad.ts:67` `GRADUATION_TARGET_WEI` |

Both mirrored in `src/lib/launchpad/bondingProgress.ts:28-29`
(`85_000_000_000n` / `4_200_000_000_000_000_000n`).

**They differ because the reference venues differ** — Pump.fun and Pons. Neither
is a conversion of the other. Do **not** equalise them in dollars or coins.
`verify-curve-parity §6b` refuses any reappearance of `graduationUsd`, and
`initVirtualQuote` is derived natively as `target * 30 / 85` in bigint.

### 4.2 The rest
- No raw native units on any user surface; every figure USD; **fail closed** on
  oracle down (`—`, never a constant).
- Two fee schedules, never blended. Graduation vs cliff, everywhere. Robinhood is
  flat forever — no cliff, on curve and AMM both.
- LP reserve held until graduation; **creator payouts flow in real time** on both
  chains (`sigma-launchpad/src/lib.rs:356,470`; `SigmaBondingCurve.sol:882`).

  > **Settled, so nobody re-opens it.** A line reading *"Creator payout held
  > until graduation, released into the seeded pool"* circulated in the working
  > prompt for two turns. It is **stale draft text and was never the spec.** It
  > was flagged rather than implemented, and the founder has confirmed it as a
  > leftover: real-time creator payouts are the locked behaviour and are what
  > both chains ship.
  >
  > Verified, not assumed — the claim appears in **no** committed file. A search
  > across `docs/`, `src/`, `programs/`, `contracts/` and `scripts/` for a
  > creator payout described as held, deferred or withheld returns nothing;
  > `docs/dual-chain-curve.md:52` already reads "Creator payouts flow in real
  > time; everything else is held." No fund-flow code was touched, because none
  > was wrong. The only thing "held until graduation" is the **LP reserve**,
  > which is correct and is the sentence directly above.
- `BigRedState` is a sibling PDA created for every launch; buy/sell require it.
  See §3.1 #04 — this has an unresolved consequence.
- Community gate branches on chain; both halves read the `Wallet` table.
- Pool factory guard refuses by default; `--no-pool-factory` is the typed
  opt-in; `getCode()` runs before the dry-run return.

### 4.3 Declined, unchanged
All deploys, live attestation, and on-chain treasury confirmation via RPC.
Nothing in this branch has been deployed anywhere.

---

## 5. Operational notes for the next session

1. **`verify:all` is not safe to run concurrently.** It now refuses rather than
   corrupting — a second run exits 1 with `ATTESTATION GATE REFUSED`, and a
   harness that catches the window exits 2 with `ATTESTATION DEFERRED ... This
   is NOT a finding about the contracts`. Run it serially and read the exit code
   of *verify*, not of a trailing command in the same shell — that mistake cost
   me two false "green" reports in this session.
2. **Check the baseline before believing a mutation test.** Several of my own
   new checks were wrong and were caught only because the baseline moved off
   zero: counting type declarations as value sites (twice), comparing against an
   import instead of a call, naming a function that does not exist, and a
   mutation that hit `buyTokensOut` because `"function buy"` matches it first.
3. **The gate-weakness corpus is the highest-value backlog.** Every entry ships
   with a verified defeating mutation, so each is a ~20-minute fix with a
   built-in test.
4. All three result sets are committed under `docs/closeout/`. The workflow's
   own gate verdicts predate the fixes in §2.4 and are **stale** — that is why
   `gateTriage` is not committed; the corpus it judged is
   (`gate-weaknesses.md`). The fresh sweep and critic sets are current as of
   `27b134e4` and are committed in full.

---

## 6. What I would not claim

- The gates are **not** proof the system works. They are proof that specific,
  previously-observed defects are absent. 76 known gate weaknesses remain open,
  and 9 of the 41 confirmed fresh findings are in gates written this session.
- Solana's rails are asserted **by source**. There is no in-process SVM in this
  repo. Only the EVM harnesses say "by execution", and they name what they did
  not run.
- Nothing here has touched mainnet, devnet, or any deployed artifact.

---

## 7. The second stretch — the sweep that swept its own instruments

Everything above was written before a second adversarial sweep ran over every
surface the session had touched, **including the gates the session had just
written**. This section is that stretch. It supersedes the counts in §1 and
closes the queues in §3.

### 7.1 The numbers, and the reason the first set was wrong

| | Count |
|---|---|
| Raw findings | 194 |
| **Confirmed** (survived a 3-refuter panel, majority) | **90** |
| Refuted | 104 |

**61 of the 90 are in the gates themselves.** Last round it was 9 of 41. That
is not a regression in the gates; it is the sweep finally being pointed at them.

⚠️ **THE FIRST REPORTED COUNT WAS WRONG, AND THE WAY IT WAS WRONG MATTERS.**
The sweep's first run lost 264 of its 600 agents to a usage limit, and every one
of them was a *refuter*. A dead refuter shrinks the vote array, the
`kept >= 2` majority test fails, and the finding is filed as **refuted with no
reason recorded**. So 88 findings — 17 of them high severity, almost all on the
*source* surfaces rather than the gates — were reported as refuted without ever
having been judged. Reading the summary alone, the source code looked clean.

It was not clean. The 88 were re-run from the finder transcripts on a full
panel: 264/264 agents, zero failures, **29 survived**. Those 29 include the
render-lease throttle, the cashback rebate, the treasury under-report and the
unbounded tranche carry below — every one of them a real defect that the first
summary had already dismissed.

The lesson is narrower than "check your tooling": *an aggregate that treats
"absent" and "refuted" as the same value will report the absence as a verdict.*

### 7.2 What was fixed — 90 of 90

~~Fourteen commits, `32ed756e` … `dd853189` and after.~~ **Corrected by the third
sweep (R#91):** fifteen fix commits, `32ed756e` … `bcf83eea`, then the report
commit `e31e92ad` — sixteen in `git log 32ed756e~1..e31e92ad`. Items 3.12–3.15
landed after `dd853189`. Each finding was verified
against source before being fixed, each fix was mutation-tested with the **real
exit code** of the command, and each mutation was restored and the baseline
re-run before the next.

**The instruments were the worst-affected surface.**

- **The attestation lock had none of its three stated properties** (`32ed756e`).
  The comment said "exclusive create"; the code was `existsSync` then
  `writeFileSync`. Restoring that shape and racing eight processes: **four of
  them won the same lock.** The age test refused a lock only when the owner was
  *both* young and alive, so a run past ten minutes — ordinary here, the gate
  forces ~15 viaIR compiles — was robbed while still working. And a torn read
  parsed as `Number("") === 0`, which read as "no owner" in the one state that
  means another run is acquiring *right now*.
  The lock moved to `scripts/lib/exclusive-lock.mjs` because inline it was not
  testable; `scripts/verify-lock.mjs` now drives all of it BY EXECUTION.

- **The crash-recovery ran 37 lines before the lock it depended on**, writing a
  tracked file and deleting another run's backup. And `BACKUP`'s presence never
  meant what its comment said: written before section 1 — the longest,
  entirely read-only phase — a kill anywhere in there left one behind, and the
  next run restored over whatever the developer had edited since.

- **The OK-count evidence bar was a global 20** for harnesses declaring 83 and
  67 checks. A harness could lose three quarters of its assertions and still be
  certified "BY EXECUTION". ~~Gutting one to 25 checks passes the old bar and
  fails the new per-harness floor of 53.~~ **Corrected by the third sweep
  (R#81):** there was no fixed floor of 53. The floor was `declared * 0.8`,
  re-read on every run from the harness under test, so a gutting that deleted
  checks lowered its own bar — 20 left of 85 were certified. The counts quoted
  were stale too (85 and 67 at `e31e92ad`). The hole is now closed by a
  recorded per-harness minimum in `verify-attestation` §1, a ratchet a
  shrinking harness cannot move.

- **The "evidence of a real run, not a bare footer" check was answered by the
  footer.** `/deploy/i` over stdout matched the success footer's own
  "`require!(deployed)` … are asserted BY SOURCE" — inside the sentence saying
  that half is *not* executed.

- **The seed rule's one-wei check was vacuous for every possible input.**
  `((t*30)//85*85)//30` lands in `[t-3, t]` for every non-negative integer —
  200,000 random samples plus edge cases, zero outside — so both conjuncts held
  for any target, `1n` included. Deleting the check changed nothing on any
  input. Its message also claimed a one-wei bound while the predicate allowed
  ten. It now pins the exact shortfall (1 wei at the locked target).

- **Every parser in `verify-curve-parity` read RAW source.** `String.match`
  returns the first hit, so a commented-out declaration answers the check.
  Proven directly: with the live `CURVE_TOKENS` commented out, the raw read
  still returns `793_100_000 * 1_000_000` and the stripped read returns `null`.
  Fixed at the two bindings every parser derives from, not at N call sites.
  **Corrected by the third sweep (R#82): not every parser.** §7 still read
  `contracts/evm/SigmaPool.sol` through the inline `//`-only pass, fifteen lines
  below the comment calling that pass gone, so a `/* … */` around the real seed
  lines answered the pool-seed check. At `e31e92ad` the sentence above was
  false; the defect was fixed in `a1a50013` (S3#36).

- **SQL block comments do not nest** (`fc6fdb5c`), so a commented-out migration
  containing a commented-out line emitted its DDL as live code — GW-136 exactly,
  reached through the other comment syntax. The branch also had **zero coverage
  in its own gate**: it could be deleted outright with all 39 checks green.

- **The janitor's test double narrowed every write it recorded**, applying only
  `data.status`. So `graduatedAt` was asserted nowhere, and §4e had to fall back
  to grepping the janitor's source for `liveAt`.

- **A hand-typed list of "every place that does X" was hiding three of them**
  (`dd853189`). `tradeChainGuard.ts`'s header said "five quick-buy entry points"
  and listed five; `verify-indexer` §6c checked four by literal path. Deriving
  the list from what the files *do* found **seven**. **Corrected by the third
  sweep (R#90): not closed by that commit.** The header was re-typed with a new
  wrong count — "SIX" beside "each of the five" and "Four different wrong
  answers" — and listed a different six from the seven the walk found; the walk
  was rooted at `src/components` and missed the shared router; and its floor,
  `PATHS.length >= 5`, let two of the seven go unnoticed. The walk and router
  were fixed in `d45f9e5a` (S3#12); the header's counts (R#45) and the floor
  (S3#18) are their own findings — see §8.

**And the source surfaces were not clean either** — these are the 29 the first
summary had dismissed:

- **The render lease was taken and never given back** (`792bbefa`), a regression
  introduced by this session's own CF-10 fix and certified by a gate that proved
  the lease was *taken* and never that it was *released*. ~~Modelled against the
  real predicate and the real cron schedule: 1090 minutes versus 10.~~
  **Corrected by the third sweep (R#83):** that model ran `MAX_PAGES_PER_RUN =
  10`, a value `src/app/api/collections/cron/render/route.ts` has never had —
  it is `4`. Re-modelled with 4 and the strict `startedAt < now −
  RENDER_LEASE_MS` claim: never released → **991 to 1,090 minutes** (a ten- or
  eleven-minute cycle per page, on sub-second tick timing); released at page
  end → **25 minutes**. A ~40× throttle, not 109×. The commit body of
  `792bbefa` carries the wrong pair and cannot be edited.
- **Cashback was promised on four surfaces and paid by none** (`55f3f1c1`).
  `git grep -i cashback -- programs/ contracts/` returns nothing on either
  chain. The popover showed **creator 0 bps, cashback 50 bps** — a rebate that
  does not exist, with the leg the trader actually funds hidden from the list.
- **The treasury published an under-report it had already measured**
  (`7b05cf0e`). `poolsTruncated` was wired into `degraded`; `heldTruncated`, the
  larger leg, was not.
- **The anti-laundering carry renewed itself without bound** (`6e4169ad`), so
  one dust add every 599 blocks pinned the Big Red depth bound at the graduation
  seed permanently. Simulated: bound 4.20 ETH against a pool holding 104.20.
  Driven in the harness: with the bug restored the bound stays at
  4224401056136623083 across three adds and 1,770 blocks.
- **A bonding bar painting 100% for an unmeasurable curve.** `width: ${pct}%`
  with `pct === null` is the string `"null%"`, which React drops, leaving the
  fill at `width: auto` — the full track. Users saw a filled green bar beside
  the label `—`.
- **A gate failing in the repo.** `scripts/referral-program-check.ts` asserted
  the bonding referral was 15 bps against a shipped 10 and exited 1.

### 7.3 Operational notes — every false green this session produced

These are the ways a green result was produced by something other than the code
being right. Each was hit here, not imagined.

1. **A grep over empty output returns 0.** `verify-robinhood-nft` imports a
   module beginning `import "server-only"`, so under bare `npx tsx` it threw
   before any check ran and "FAILs: 0" was read **six times** off a gate that
   was not running. Only the command's own exit code distinguishes them.
2. **An exit code from a trailing command is not the command's.** `${PIPESTATUS[0]}`
   is bash-only; in zsh it is empty, and `npm run x | tail` reports `tail`.
   Every figure in this report is a directly captured `$?`.
3. **A crash is not a catch.** Several mutations exited 1 with *fewer* checks
   and **no FAIL line** — a gate that threw before asserting. Exit 1 alone is
   not evidence a check fired; the check count and the FAIL line are.
4. **A mutation that does not apply is not evidence either way.** Five landed
   nowhere — a wrong anchor, a comment inside the span, a regex missing the real
   site, a trailing comma that made a Python `replace` argument a tuple — and
   each printed `exit=0 FAILs=0`, indistinguishable from "the gate missed it".
5. **Concurrent runs corrupt each other.** Measured earlier at 12 of 28 harness
   runs. Repeated this stretch in a new form: two `next build` processes on one
   `.next` directory, launched by me. Both were killed and **neither counted**.
   A third instance was caught by the new deferral firing on its own — a
   `compile:evm` during a live `verify:attestation` exited 2 rather than
   reporting the gate's deliberate breakage as a finding.
6. **Restoring a file you were editing destroys your own work.** A `git checkout`
   used to clean up a mutation reverted an uncommitted gate fix to HEAD; two
   later mutations then ran against the unfixed gate and read as misses. Backups
   now go to the scratchpad, and only the mutated *source* file is restored.
7. **A gate going green is not the tree compiling.** Widening the janitor double
   left `tsc` at exit 2 while every check reported OK.
8. **A check can be answered by its own comment.** `/\bdisabled\b/` over a
   toggle card was satisfied by the info string "The toggle stays here,
   disabled…". Written into a gate whose entire subject is regexes that comments
   can answer.

### 7.4 Nine of my own checks failed on correct code

Recorded because a gate that fails on correct source teaches the next author to
delete it, which is worse than the hole it was covering.

- A ban on `writeFileSync(LOCK` — section 6 borrows the lock deliberately.
- "`initVirtualQuote` appears exactly twice" — it legitimately appears five
  times. An invented number.
- A "no bare numeric fee" regex that matched the launchpad's trailing `, 0)`, a
  different parameter.
- A file-wide ban on `0.45%` — a legitimate example in the formatter docs, and
  quoted by the corrected paragraph itself.
- A vocabulary slice ending 50 lines before the text it checked.
- `[^>]*` as a JSX card bound — stopped at the `>` inside `size={18} />`.
- A compile-deferral check that named the **lock owner** as a violation.
- Adding the deferral to `compile.mjs` broke the gate's own harnesses — 17 FAILs
  on a correct tree — because the exemption covered `process.ppid` and the lock
  owner is a *grandparent*.
- A `knownPool` regex defeated by `??`: `\?` bound the second `?`, so the
  inverted preference it guards against passed.

And twice I pinned numbers I had invented rather than read — the gate refused my
made-up `nonplatform_evm` split (it is 5/45, not 0/50), and a widened fee net
counted `BPS_DENOMINATOR` as a fee schedule.

### 7.5 The standing-rule correction

Recorded in §4.2 and re-confirmed here: the line *"Creator payout held until
graduation"* was a stale draft artifact and has been deleted. The locked spec is
**real-time creator payouts, on both chains**, and that is what both ship.
`git grep -i "held until graduation"` ~~returns only the **LP reserve** (correct),
this report's own record of the correction, and unrelated features (prediction
markets, diamonds).~~ **Corrected by the third sweep (R#85):** at `e31e92ad` it
returned nine lines — none about a creator payout, and none in prediction
markets or diamonds. They are the LP reserve (`docs/dual-chain-curve.md:51`); the
**treasury and referral legs** held during bonding
(`contracts/evm/SigmaBondingCurve.sol:242`,
`programs/sigma-launchpad/src/state.rs:111`,
`programs/sigma-launchpad-bigred/src/state.rs:106`,
`programs/sigma-launchpad/src/lib.rs:334`), all correct; and this report's own
lines. The rule stands — creator payouts are real time — but the sentence
describing the grep was wrong in both directions. No fund-flow code was touched
for it.

### 7.6 Final verification — serial, one process at a time

Every figure below is the command's own `$?`, captured directly. Nothing here is
a grep over output, and nothing ran concurrently with anything else.

| Command | Exit |
|---|---|
| `cargo check` · `sigma-launchpad` | **0** |
| `cargo check` · `sigma-launchpad-bigred` | **0** |
| `node scripts/evm/compile.mjs` | **0** |
| `npx tsc --noEmit` | **0** |
| `npm run verify:all` | **0** — 1341 checks, 0 FAIL |
| `npm run build` | **0** |

`verify:all` is now **17 gates**, up from 16: `verify:lock` was added and runs
FIRST, because if the lock is broken the attestation gate behind it must not run
unguarded.

**Invariants re-confirmed at this tree:**

- **The seed rule.** `GRADUATION_SOL_THRESHOLD = 85 * 1_000_000_000` in *both*
  crates. `GRADUATION_TARGET_WEI = 4_200_000_000_000_000_000n`, native, with
  `initVirtualQuote = target * 30 / 85` in bigint and the one-wei shortfall now
  pinned to its exact value rather than a range that held for every input.
  `verify-curve-parity` §6b refuses any USD derivation **by shape, not by
  name**, and reads STRIPPED source. ~~As, since this stretch, does every other
  parser in that file.~~ False at `e31e92ad`: §7 read SigmaPool.sol raw until
  `a1a50013` — see §7.2, R#82.
- `docs/dual-chain-curve.md` and `docs/market-layout-migration.md` are current;
  `DEPLOY_DEVNET.md` reflects Option A (the sibling `["bigred_state", mint]`
  PDA, both `Market` structs at 190 bytes, enforced by `verify-fork-parity`
  §4e — the section titled "The Market layout cannot move without saying so",
  `scripts/verify-fork-parity.mjs:744`. A second, unrelated section was also
  labelled 4e — the full-balance sell clamp — until item 6.76 relabelled it §4g
  (R#92)).
- The stale *"Creator payout held until graduation"* line is gone. ~~The only
  matches remaining are the LP reserve (correct) and this report's own record of
  the deletion.~~ The remaining matches are the LP reserve and the treasury and
  referral legs held during bonding — all correct — and this report's own lines
  (§7.5, R#85).

### 7.7 What is actually still open

Short, and specific, because a closure report that claims nothing is open is the
one claim this session has spent itself learning not to make.

1. **The gates written in THIS stretch have not themselves been swept.**
   `scripts/verify-lock.mjs` and `scripts/evm/tree-under-test.mjs` are new;
   `verify-indexer` §6c, `verify-fee-invariants` §4c, `verify-janitor` §4d/§4e,
   `verify-community-gate` §3b and `harness-bigred-latch` §3a3 are new sections.
   **Corrected by the third sweep (R#86): wrong in both directions.**
   `verify-indexer` §6c (`21574d9f`) and `verify-janitor` §4d/§4e (`3847b545`)
   predate this stretch, and this stretch swept both. It ADDED three files, not
   two — `scripts/lib/exclusive-lock.mjs`, the lock implementation itself, was
   missing from this list — and `verify-fee-invariants` §2b was new and unlisted.
   The third sweep (§8) covered all of them.
   Every previous sweep found its largest cluster in the instruments the
   previous stretch had just written — 9 of 41, then **61 of 90**. There is no
   reason to think this stretch is the exception, and the honest expectation is
   that a third sweep finds a comparable cluster here.
2. **`verify-render-worker.ts` is fixed BY SOURCE only.** It needs a live
   database and is not wired into `verify:all`, so its
   CLAIMED_ELSEWHERE-is-a-failure fix and its two non-vacuity assertions have
   not been executed. Stated rather than implied.
3. **The EVM side has never been deployed or exercised on a live chain.** ~~Every
   "BY EXECUTION" claim in this repo means `@ethereumjs/vm` in-process.~~ Every
   "BY EXECUTION" claim about the **EVM** means `@ethereumjs/vm` in-process;
   `verify-lock`'s BY EXECUTION sections are real Node processes racing a real
   lock file, with no VM at all (R#87). The Solana rails that the Big Red harness
   mirrors — `MIN_BIGRED_POT_LAMPORTS`, the `require!(deployed)` in
   `execute_big_red` — are asserted BY SOURCE only; there is no in-process SVM
   here, and the harness footer says so on every ~~run~~ **successful** run — the
   disclosure sits inside the success branch, so a failing run prints none.
4. **A name-based net cannot deliver "under any name".** The pool's fee-schedule
   check now covers FEE/BPS/RATE/CUT vocabulary of any type and mutability, but
   a second schedule named nothing like a rate would still pass it. ~~What
   catches *that* is the leg-sum check, which pins the parts to the total.~~
   **Corrected by the third sweep (R#88):** the leg-sum reads four named
   constants and cannot see a second schedule declared beside them, nor
   `_routeFee` returning a different cut behind a depth test. What catches those
   now is the fee-statement pin (R#6) and an exact pin of `_routeFee`'s three
   legs (R#88).
5. **CF-06's immutable half.** Two commit messages state 9 pre-fix failures
   where the true figure is 8 — `grep -c FAIL` also counts the trailing
   `N check(s) FAILED.` line. Commit messages cannot be edited. ~~The fixable half
   is done: the miscount is recorded here, and the counting method that produced
   it is named in §7.3.~~ **Corrected by the third sweep (R#89):** §7.3 never
   names it, and CF-06's fixable half — a total the counter can key on — is NOT
   done: only `verify-lock` prints `GATE-SUMMARY checks=N failed=M`; every other
   gate prints only `N check(s) FAILED.`. The honest count is the number of lines
   matching `^\s*FAIL\b`, never `grep -c FAIL`, which also matches that trailing
   line. Still open.
6. **Declined, unchanged:** all deploys, live attestation, and on-chain treasury
   confirmation via RPC.
