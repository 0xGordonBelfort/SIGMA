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

---

## Before any fix lands

1. Does the thing I pointed at return what I assumed? *(E — open it)*
2. Does the field/property I claimed absent actually exist? *(F — grep it)*
3. Did I exercise the real value, not the literal? *(A — through the call path)*
4. Who else calls this, and in what states? *(C — list them)*
5. What produced the other side of the comparison? *(B)*
6. Can adjacent code undo my guard? *(D)*
7. Which direction does it fail, and is that the cheap one? *(G)*

`npx tsc --noEmit` is necessary and proves none of the above.

---

## The meta-lesson

Every one of the nine was **asserting before checking**. Not one needed more
code to prevent — each needed one `grep`, one `sed -n`, or one test fed the real
value. The cost asymmetry is the point: a bug that has existed for months costs
less than a fix that breaks something working today.
