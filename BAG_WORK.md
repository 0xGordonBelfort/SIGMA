# Bag Work — bounty marketplace

A SOL/USDC bounty board for the Sigma app. Paid members post bounties and fund
the reward into on-chain escrow; the community claims and delivers work; funds
release to the worker on redeem. Route: `/diamonds?tab=bagwork` (the Bag Work tab of the Diamond Marketplace; `/bag-work` 307s here. Moved 2026-10-11 — it no longer has its own page.) (auth-gated by
`(app)/layout.tsx`). Left nav is intentionally untouched — add the entry when
you're ready.

## Who can post (entitlement)

Posting is gated **server-side** by `canPostBounty()`
(`src/lib/bagwork/entitlement.ts`), which mirrors `subscriptionPerks.ts`'s
three live queries verbatim. Access = **any** of:

| Via | Rule |
| --- | --- |
| `MATRIX` | `Subscription.kind = GREEN_MATRIX`, status `ACTIVE`/`GRACE_PERIOD` ($18/mo) |
| `GOLD_ORG` | `Organization.ownerId = you` and `status = ACTIVE` ($99/mo) |
| `DELTA` | An `ACTIVE` `OrganizationMember` of an `ACTIVE` org (a $9 team seat) |
| `FOUNDER` | `isAdmin` / `FOUNDER_EMAIL` — founders bypass the paywall (product decision, 2026-07-08) |

Identity resolves through Supabase (`getCurrentUser`/`requireUser`), never Privy
(Privy is client-only wallet plumbing). Claiming/submitting/redeeming needs
**no** subscription — anyone signed in can earn.

## State machine (multi-winner)

The bounty row is the LISTING; every worker runs their OWN pipeline on a
`BountyClaim`:

```
Bounty:  OPEN ──(last winner slot redeemed)──▶ COMPLETED
            └──(poster/admin cancel, nothing in flight)──▶ CANCELED (escrow refunded)

Claim:   claim ▶ ACTIVE ──submit──▶ SUBMITTED ──approve──▶ APPROVED ──redeem──▶ REDEEMED
                   │                    │
                   └──abandon(reason)───┘ → ABANDONED
                   └── work window elapsed → keeper → EXPIRED
```

Rules:
- **Multiple winners**: `winners` (1–50) is set at creation. The FULL pool is
  escrowed once; each approved claim redeems an equal share
  (`rewardRaw / winners`). The share is snapshotted onto the claim row at
  CLAIM time via BigInt floor division — leaderboards/payout feeds sum
  `claim.rewardRaw` directly. **Dust policy**: the remainder
  (`rewardRaw % winners`, at most `winners - 1` base units) stays in the
  vault and returns to the poster through the escrow's refund/close path.
  `winnersApproved`/`winnersPaid` gate the slots
  atomically (`SLOTS_FULL` on over-approval). When `winnersPaid == winners`,
  the bounty COMPLETES and the escrow fully RELEASES.
- **Claims are unlimited** — anyone may claim + submit while slots remain
  (that's the race). One live claim per user per bounty; a REDEEMED (paid)
  claimer can't rejoin the same bounty (`ALREADY_WON`)
  (`ALREADY_CLAIMED_BY_YOU`).
- **Every claimer gets their own work window**: claiming stamps
  `expiresAt = now + claimWindowSecs` on THEIR claim. The card's action button
  is their live LED countdown. Missing it expires only their claim (keeper);
  SUBMITTED claims never expire — review has no deadline.
- **Poster review**: submissions land in a review queue
  (`GET /bounties/[id]/claims` + SubmissionsModal); approve takes a `claimId`
  and consumes a winner slot.
- **Abandon requires a reason** (≥3 chars), ends only the caller's claim.
- Poster can't claim their own bounty; **cancel** only while nothing is in
  flight (no ACTIVE/SUBMITTED/APPROVED claims → `CLAIMS_IN_FLIGHT` otherwise).
- Redeem is per-claim from `APPROVED`; a replayed release signature can't
  double-settle (`payoutTxSig` uniqueness + the bounty's own deposit/refund
  sigs rejected).

## Escrow (custody)

Reward is funded into escrow **at creation** and released to the worker on
redeem — matching Fable 5's conventions: **client-signed** via the shared
`window.__sigmaWalletSigner__` bridge, **server verify-then-mirror** (the server
holds no keypair; it only verifies a confirmed signature and writes the row,
with the tx hash stored `@unique`).

`escrowStatus`: `UNFUNDED → FUNDED → RELEASED | REFUNDED`. Create makes the row
`UNFUNDED`; the client funds the vault and calls `POST /api/bagwork/escrow/confirm`,
which verifies the deposit on-chain and flips it `FUNDED` (→ listed).

> ⚠️ **The existing `prediction-escrow` program cannot back bounties** — its
> release is `#[account(has_one = user)]` (funds only ever return to the
> depositor). A dedicated **`bounty-escrow`** program is required; see
> `BOUNTY_ESCROW_SPEC.md`. Until `NEXT_PUBLIC_BAGWORK_ESCROW_PROGRAM_ID` points
> at a deployed program, `isBagworkEscrowConfigured()` is false: the adapter
> refuses to emit any on-chain tx, and under `DEMO_MODE` bounties are marked
> `FUNDED` with no funds moving so the board is reviewable.

## Data model (Prisma)

- `Bounty` — listing + denormalized current claim + escrow refs (`escrowVault`,
  `depositTxSig`/`releaseTxSig`/`refundTxSig` all `@unique`).
- `BountyClaim` — append-only ledger (audit, abandon reasons, Top Earners).
- Enums `BountyStatus`, `BountyEscrowStatus`, `BountyClaimStatus`, `BountyCurrency`.
- Money = `currency` enum + `rewardRaw BigInt` (lamports / 1e6 micros) + optional
  `rewardUsd Decimal(20,6)` display mirror.

Migration is **not** applied yet — run `npx prisma db push` (or a migration) when
ready. Until then the page renders demo rows.

## API

`POST /api/bagwork/bounties` (create, entitlement-gated) · `GET` (board + mine) ·
`[id]/claim` · `submit` · `approve` · `redeem` · `abandon` · `cancel` ·
`escrow/confirm` (deposit mirror) · `GET eligibility` · `GET top-earners` ·
`GET|POST cron/reopen`. All follow the canonical
`requireUser → zod → rateLimit → prisma → { ok }` shape.

## Top Earners

`src/lib/bagwork/leaderboard.ts` — two-layer `fetch*` + `unstable_cache(60s)`
like `points-leaderboard.ts`. Ranks by REDEEMED-claim count, then SOL, then
USDC. No FX oracle assumed — SOL and USDC totals are shown separately.

## Ops

- Auto-reopen keeper: `GET|POST /api/bagwork/cron/reopen`
  (`CRON_SECRET`/`SIGMA_INTERNAL_TOKEN`, idempotent, `take:500`). Registered in
  `vercel.json` every 15 min.
- Env: `NEXT_PUBLIC_BAGWORK_ESCROW_PROGRAM_ID` (once the program is deployed),
  `NEXT_PUBLIC_DEMO_MODE=1` for the sample board.

## Files

`src/app/(app)/diamonds/page.tsx (server shell; `src/app/(app)/bag-work/page.tsx` is now a redirect stub)` · `src/components/bagwork/*` ·
`src/lib/bagwork/*` · `src/app/api/bagwork/**` · `prisma/schema.prisma` (+3
models/+4 enums) · `vercel.json` (cron).
