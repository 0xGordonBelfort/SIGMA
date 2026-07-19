# Referral columns migration (coordinated — run from the PRIMARY checkout)

Badge-billing phase 1 added **per-purchase referral attribution**:
`Subscription.referrerId` and `Organization.referrerId` (nullable strings
+ indexes) in `prisma/schema.prisma`. The referrer a buyer names at
checkout is stored on the purchased row and receives that row's renewal
payouts; the signup `Affiliate` row remains only as historical signup
attribution, the prefill default, and the LEGACY payout fallback for
rows with no purchase referrer.

## Why this needs a manual step

The Prisma client is SHARED and running `prisma generate` / `prisma db
push` **from a worktree poisons the client's embedded `.env` path**
(hard-learned rule — see the Clip Studio postmortem). So the branch
ships with:

- the schema edited, but
- the generated client **stale** (it doesn't know `referrerId`), and
- the database **not yet migrated** (columns don't exist).

All reads/writes of the new columns go through the raw-SQL bridge in
`src/lib/purchaseReferral.ts`, which probes `information_schema` once
per process and **no-ops / returns null while the columns are missing**
— nothing 500s pre-migration. Pre-migration behavior: a buyer's entered
referrer is still honored for the payment it was entered with (it rides
the request on the USDC rails and the Stripe subscription metadata on
the Stripe rail — Stripe renewals keep honoring it via metadata); only
the DB-persisted per-row attribution waits for the columns.

## The migration (user/coordinator step — quiet window)

From the **primary checkout** (`~/Documents/Claude/Projects/sigma app 1`),
with the badge-billing branch's schema.prisma changes present (merge or
cherry-pick first):

```sh
cd "~/Documents/Claude/Projects/sigma app 1"
npx prisma db push        # adds Subscription.referrerId, Organization.referrerId + indexes
npx prisma generate       # regenerates the shared client with the new fields
# restart dev servers / redeploy so the new client loads
```

Both changes are additive + nullable — `db push` will not rewrite or
drop anything.

## After the migration

1. The raw-SQL bridge starts persisting automatically (the
   `information_schema` probe flips to true on the next fresh process —
   restart any long-running dev servers).
2. **Cleanup task (post-migration TODO):** replace the raw-SQL accessors
   in `src/lib/purchaseReferral.ts` with ordinary Prisma field access
   (`select/update { referrerId }`) and delete the column probes. Grep
   marker: `TODO(referral-migration)`.
3. Optional backfill: Stripe-rail rows self-heal (every `invoice.paid`
   re-syncs the column from the Stripe subscription's
   `purchaseReferrerId` metadata). USDC-rail rows created pre-migration
   have no metadata store, so their per-purchase referrers from the
   pre-migration window are unrecoverable — they fall back to the signup
   Affiliate row, which matches the old behavior.

## Recorded modeling wart (phase-2 schema pass)

`AffiliatePayout.affiliateId` is a required FK onto `Affiliate`. Under
per-purchase attribution the payout's real recipient is `payeeId` (which
may differ from the anchor row's referrer). Group/report payouts **by
`payeeId`**, never by affiliate row. A future pass should make
`affiliateId` nullable or give payouts a first-class referrer FK — not
authorized in this phase.
