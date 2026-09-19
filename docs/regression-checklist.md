# Regression checklist

Written 2026-08-28 after nine regressions shipped in one day, two of which broke
working features outright. Every fix gets checked against this before it lands.

This is not general advice. Every item below is here because a specific change
broke something specific, and the check named would have caught it.

---

## The nine, and what each one actually was

| # | What I shipped | Why it was wrong | The check that catches it |
|---|---|---|---|
| 1 | `stillLandable` block-height gate | Reader used mainnet, writer stamped **devnet** (`SOLANA_RPC_URL` fallback). `420M <= 477M` always true → never released. | **B** — both sides of a comparison must be sourced |
| 2 | `checkStreamAccess` in the SSR loader | Loader's only caller does `if (!data) notFound()`, so every gated room became a bare 404, killing the subscribe screen. | **C** — enumerate who calls this |
| 3 | USDC replay release guard | Released the signature even after the billing period had advanced → retry double-extended = free month. | **C** — enumerate the states this can run in |
| 4 | Indexer "don't advance past failure" | `Math.max(cursor, slot)` let the *next* success carry the cursor past it. The gate did nothing. | **D** — is the guard defeated by adjacent code |
| 5 | Clip SSRF `isPrivateIp` | Matched `::ffff:127.0.0.1`; `new URL()` canonicalises to `::ffff:7f00:1`. **My test asserted on the raw string.** | **A** — test through the real call path |
| 6 | `enforceSingleLiveMatrixSub` on revive | The `CANCELED` write sits outside the `method === "STRIPE"` guard → voided a paid USDC subscription. | **C** — enumerate what else lands in this set |
| 7 | ChatRoom optimistic reconciliation | Searched an unmutated snapshot, so two identical messages both claimed one row → 3 rows for 2 messages. | **A** — test the repeated / N>1 case |
| 8 | Chat receivers → gated GET | **That GET returns the OLDEST 100.** Past 100 messages the window can never hold the id the signal names. Inbound chat died. | **E** — read what the endpoint returns |
| 9 | Layout handlers → refetch | Left two casting the payload, claiming "not persisted" — both **are** in `PinnedStateSnapshot`. | **F** — verify the property before asserting it |

| 10 | The phantom-docblock detector itself | Three versions reported "nothing found" while missing both known phantoms. See the meta-lesson. | **A** — a detector must find its own known positives first |

Near-misses I caught myself, same shapes: returning `cur` instead of `base` (8);
901-block pages against a 1000 cap (D); a third chat receiver the finding never
named (C).

---

## The checks

### A. Test through the real call path, with the real upstream value
Not the arithmetic, not the raw string. The value the code **receives**.

- #5: assert on `new URL(host).hostname`, never on the literal you typed.
- #7: run the N=2 identical case, not just N=1.
- If a value is normalised, canonicalised, or parsed before your code sees it,
  your test must apply the same transform.

### B. Both sides of a comparison need a known source
If you fix where a value is *read*, find where it is *written*.

- #1: I fixed the reader's cluster and never looked at the writer's.
- Ask: what produced the other operand, and does it use the same units,
  cluster, encoding, timezone, precision?

### C. Enumerate every caller and every reachable state before changing behaviour
Write them down. Do not reason from the one you have in mind.

- #2: one caller, and it turned denial into a 404.
- #3: the guard ran in a state where work had already committed.
- #6: the set included rows the action could not legitimately apply to.
- The third chat receiver: `grep` for every subscriber, not the finding's list.

### D. Ask whether the guard can be defeated by code you did not touch
A gate that is correct in isolation can be bypassed by the line after it.

- #4: `Math.max` walked straight past the slot the gate refused to advance.
- Trace: after my check passes/fails, what else writes the same state?

### E. Read what the endpoint returns before pointing anything at it
Ordering, limit, window, shape, redactions.

- #8: `orderBy: asc, take: 100` — the oldest hundred. One `sed -n` would have
  shown it.
- If a fix makes X the source of truth, open X first.

### F. Verify a property before writing it into a comment
A false justification in a commit is worse than no justification: it stops the
next reader from checking.

- #9: "not persisted, nothing to re-read" — both fields were in the snapshot
  type and in the parser. I checked two fields, found them absent, and
  generalised to two I never opened.
- Every "this is safe because …" in a diff needs the grep that proves it.

### G. State the failure direction
For any guard: what happens if it fires wrongly, and if it fails to fire?
Prefer the direction that costs a wait over the one that costs money or access
— and say which you chose. (#3 chose wrongly; the deposit-watcher and
`stillLandable` fixes chose deliberately and said so.)

### H. A comment that answers your question is not evidence. Open the code.

Check F covers WRITING a false justification. This is the other half: READING
one. It is the single most productive check in the file, added after round 9,
where the comment was the defect more often than the code was.

The shape is always the same — **a true-sounding sentence that answers the exact
question a reader was about to ask.** That is worse than silence, because
silence invites a check and a confident sentence ends one. None of these is a
phantom function; every one is a claim that reads as verified.

| the sentence | what was actually true | what it cost |
|---|---|---|
| `parseEventsFromLogs`: "Same `Program data:` walk as …" | that parser had NO invoke-stack scoping at all | any program in a tx could forge launchpad events into the DB |
| schema: "0 == any holder (effectively open to holders)" | 0 means "must hold >= 1 base unit"; `gateMint` is non-nullable | the room-chat gate was short-circuited for the DEFAULT case |
| `intent-watcher`: "enforced where value actually leaves — /api/withdrawals" | there are TWO exits | cross-chain intents took a lock with no solvency check |
| `streams/[id]`: explains why `include` leaks `mutedAt` | the DIRECTORY route still used `include` | host wallets, AI context and force-mute state published |
| `useCrossChainBuy` + `CrossChainBuy`: "MAX_COST_BPS defaults to 5000" | it is 2500 | user-facing disclosure understated protection 2x |
| `rateLimit.ts`: "ONE dev-server process, no serverless fan-out" | ships to Vercel, heap per instance | no real spend ceiling on two Anthropic-billed routes |
| deposit watcher: an entire advisory-lock design, in 8 places | a durable lease row; advisory locks were ABANDONED | 3 orphaned docblocks with no functions under them, and a dead `resolveLockUrl()` throwing about an env var nothing reads |

**H2 — a TRUE sentence can be the defect, when its implication is wrong.**

Added 2026-08-29, after three of these in a row in a HANDOFF written by the
same person who had just committed check H. None was false. Each landed wrong
on a skim:

| written | read as | actually |
|---|---|---|
| "mitigated" | handled | mitigated client-side, unfixed on chain |
| "no client-side mitigation" | a gap someone should close | unguardable client-side *by construction* — an on-chain authority check belongs on chain |
| "unfixed on chain" | exploitable right now | the programs are DEVNET-ONLY; zero live exposure |

The third is the sharpest: every row of that table implicitly screamed *act
now*, and none of them could be acted on, because there was no mainnet surface
to act on. The urgency was never stated — it was inferred, and it was wrong.

So the test is not only "is this sentence true?" but **"what will a reader in a
hurry DO with it?"** Status tables, commit subjects and handoffs get this check
harder than code does, because nothing runs `tsc` on a summary and the reader
is by definition skimming.

This is compression, not carelessness — which is why it recurred three times to
someone actively watching for it. `"mitigated client-side, unfixed on chain"` is
six words and `"mitigated"` is one; a table cell rewards the one, and the
qualifier is the first thing compression drops. The format selects for the
failure. So the rule has to be followable WHILE compressing: **put the qualifier
inside the cell, never in prose near it** — the cell is what gets read and the
prose is what gets skipped.

And the corollary, which is where these three came from: a fact worth keeping
("this harm is ours to cause") must not be allowed to manufacture a priority it
does not have. Carry the fact; state the exposure separately.

Two tells worth grepping for directly:

- **"Same as X" / "like X does" / "see X".** An equivalence claim is a fact
  about two files. Open the other one. Three of the seven were this.
- **A docblock with no function under it.** If the identifier it documents does
  not exist, the design it describes probably does not either.

And the standing rule that follows: when you correct the code, correct the
sentence in the same commit. A fix does not survive a reader who trusts the old
comment — every fix in round 9 that removed a boundary violation also had to
remove the sentence that explained the boundary was already there.

---

## Before any fix lands

1. Does the thing I pointed at return what I assumed? *(E — open it)*
2. Does the field/property I claimed absent actually exist? *(F — grep it)*
3. Did I exercise the real value, not the literal? *(A — through the call path)*
4. Who else calls this, and in what states? *(C — list them)*
5. What produced the other side of the comparison? *(B)*
6. Can adjacent code undo my guard? *(D)*
7. Which direction does it fail, and is that the cheap one? *(G)*
8. Is a comment the only reason I believe this is already handled? *(H — open it)*

`npx tsc --noEmit` is necessary and proves none of the above.

---

## The meta-lesson

Every one of the nine was **asserting before checking**.

An earlier draft of this file said "not one needed more code to prevent". That
framing is wrong, and the correction matters because it is the difference
between a rule that generalises and one that does not.

It is true that each of the nine needed only a `grep`, a `sed -n`, or a test fed
the real value. It is NOT true that the lesson is "less code" — because the tool
written to catch this very failure, `scripts/ops/find-phantom-docblocks.py`, is
more code, and it reported a clean bill of health **three times** before it
worked:

| version | why it found nothing | what it missed |
|---|---|---|
| v1 | required the name be written as a call `name(` | `checkpointNewSolanaAddress:` has a colon; `auto_finalize` has neither |
| v2 | required a name of >= 14 characters | `auto_finalize` is 13 |
| v3 | applied the snake_case pattern only to `.rs` | `auto_finalize` is named in TypeScript comments |

Each version would have been reported as "swept, nothing systemic found". The
detector built to catch assert-before-checking exhibited it three times in a
row — which is why it now asserts it can find its two known phantoms before it
prints anything, and why **check A applies to tooling as hard as to fixes**: a
detector that cannot find the bug it was built for is worse than no detector,
because it converts an unknown into a false all-clear.

So: the lesson is **verify before asserting**, full stop. More code is fine.
Unverified code is not, and that includes the code that verifies.

The cost asymmetry is still the reason to care: a bug that has existed for
months costs less than a fix that breaks something working today.

---

## The gate's blind spot (added after round 9)

Round 9 ran every finding through an A-G gate before it was allowed to land,
and the gate earned its place: it blocked a chat-cursor fix that would have
live-locked any busy room, an `update` -> `updateMany` that would have turned a
self-healing retry into permanent silent loss, and a deposit-watcher "fix" that
was a verbatim revert of a money fix from six hours earlier.

It is still not a spec.

Of the gate's approved specs that were implemented, **three were wrong in ways
that would have caused harm**:

| the spec | what it would have done |
|---|---|
| guard the curve overcharge cap on `launchType === "fair_launch"` | re-enabled a 97.9% overcharge for whitelist launches |
| gate the presale-raise sweep on `kind === "PUMP_MAX"` | overwritten every whitelist launch's real raise with 0, on every sweep |
| reject when `best.costBps` exceeds the ceiling | killed the whole quote when a compliant rail was sitting right behind the winner |

Two more carried claims that were simply false ("keeps more rows" — it is a
dedup, same count, different winner; "wins only when both legs are absent" —
measured, an absent INPUT leg wins by $99.30).

The pattern: **a gate screens WHETHER to land a change. It does not screen
whether the change is right.** All five were caught the same way — by opening
the Rust or the schema instead of trusting the label in the finding. Two of
them were the same trap twice (a two-value DB enum standing in for a
three-variant on-chain enum).

So: treat gate output as a proposal, not an instruction. The implementer still
owes every check in this file, and a spec that survived review is not evidence
— it is the same true-sounding sentence as check H, wearing a different hat.
