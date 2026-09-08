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
`min_sol_out` checked after. Gate `verify-fork-parity §4e`, on all three
implementations.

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
