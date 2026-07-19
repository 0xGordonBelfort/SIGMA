# Badge-system migration (consolidated — run from the PRIMARY checkout)

ONE coordinated `db push && generate` covers everything the badge-billing
branch added to `prisma/schema.prisma` across phases 1–3:

| Phase | Addition | Purpose |
|---|---|---|
| P1 | `Subscription.referrerId` (+index) | per-purchase referral attribution |
| P1 | `Organization.referrerId` (+index) | per-purchase referral attribution |
| P3 | `SubscriptionKind.ORG` enum value | org USDC bookkeeping rows stop inheriting the retired ACCESS default |
| P3 | `CreatorSubSettings` table | creator monetization switch + price |
| P3 | `CreatorSubscription` table | fan→creator subs (grandfathered price, referrerId) |
| P3 | `CreatorSubPayment` table | verified on-chain payment ledger w/ fee split |
| P3 | `PostAudience` enum + `Post.audience` (+`[authorId, audience]` index) | subscriber-only posts |
| P3 | `Stream.subscriberGateEnabled` | subscriber-only live rooms |
| P4 | `User.greenDiamonds` **Int → BigInt** (type ALTER) | whale balances outgrow Int32 (M1) |

Everything except the last row is additive (new tables, nullable/
defaulted columns, appended enum values). The greenDiamonds row is a
**widening type ALTER** — `int4 → int8` is lossless (every Int32 value
fits in BigInt), no backfill needed; `db push` performs it in place.

### greenDiamonds verify step (run right after `db push`)

```sql
-- type flipped:
SELECT data_type FROM information_schema.columns
WHERE table_name = 'User' AND column_name = 'greenDiamonds';  -- expect: bigint
-- balances preserved (compare against a note taken before the run):
SELECT COUNT(*), SUM("greenDiamonds") FROM "User";
```

Code compatibility: every server read is `Number()`-wrapped (BigInt
doesn't JSON.stringify; balances stay far below 2^53), and writes use
plain JS numbers, which Prisma accepts for BigInt columns — so the same
code runs correctly against the Int column today and BigInt after.

## Why this needs a manual step

The Prisma client is SHARED and running `prisma generate` / `prisma db
push` **from a worktree poisons the client's embedded `.env` path**
(hard-learned rule — Clip Studio postmortem). So the branch ships with
the schema edited, the generated client **stale**, and the database
**unmigrated**. All new-surface access goes through the raw-SQL bridges —
`src/lib/purchaseReferral.ts` (P1 columns + the ORG kind),
`src/lib/creatorSubs.ts` + `src/lib/pgProbe.ts` (P3) — which probe
`information_schema`/`pg_enum` once per process and **no-op / return
empties / answer 503 while the schema is missing**. Nothing 500s
pre-migration:

- P1 referral behavior: entered referrers are honored for the payment
  they rode in on (request/Stripe metadata); only cross-renewal
  persistence waits for the columns.
- P3 creator subs: settings PUT answers `503 NOT_MIGRATED`, every read
  returns empty/disabled, no gated content can exist, redaction is
  vacuously safe, stream gates read as off.

## The migration (user/coordinator step — quiet window)

### ⚠️ PRE-FLIGHT — do not skip (a real run failed on this)

`prisma db push` pushes **whatever schema the checkout currently has**.
On 2026-07-19 a run from the primary checkout "ran clean" but applied
NOTHING: the checkout was on `feat/diamonds-integration`, whose
schema has none of the badge-billing changes — so db push truthfully
reported "already in sync" and `generate` rebuilt the client from the
WRONG schema. A clean-looking run is NOT proof the migration happened.

Before running, from the primary checkout, ALL of these must pass:

```sh
grep -c "model CreatorSubSettings" prisma/schema.prisma   # expect ≥ 1
grep -c "greenDiamonds BigInt"     prisma/schema.prisma   # expect 1
grep -c "^  ORG$"                  prisma/schema.prisma   # expect 1
```

If any is 0, the badge-billing branch's schema isn't present — merge or
cherry-pick `feat/badge-billing-phase1` (or at minimum its
`prisma/schema.prisma`) into the checkout first.

### The run

From the **primary checkout** (`~/Documents/Claude/Projects/sigma app 1`):

```sh
cd "~/Documents/Claude/Projects/sigma app 1"
npx prisma db push        # adds all rows in the table above
npx prisma generate       # regenerates the shared client
# restart dev servers / redeploy so probes re-run and the new client loads
```

### POST-FLIGHT — prove it took (read-only, from any worktree)

```sh
npx tsx scripts/referral-bridge-check.ts
# MUST print: "Subscription.referrerId column exists: true" (and Organization)
```

and in SQL (covers P3/P4 too):

```sql
SELECT table_name FROM information_schema.tables
WHERE table_name IN ('CreatorSubSettings','CreatorSubscription','CreatorSubPayment');
-- expect 3 rows
SELECT e.enumlabel FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
WHERE t.typname = 'SubscriptionKind';   -- expect ACCESS, GREEN_MATRIX, ORG
SELECT data_type FROM information_schema.columns
WHERE table_name = 'User' AND column_name = 'greenDiamonds';  -- expect bigint
```

Only after these pass may the marked bridge cleanup
(`TODO(referral-migration)` / `TODO(badge-migration)`) be performed.

## After the migration

> **STATUS 2026-07-19: MIGRATION LANDED + CLEANUP DONE.** Post-flight
> proofs passed (bridge check PRESENT; 3 tables; ORG label;
> greenDiamonds bigint; native-model row reads OK). The raw-SQL bridges
> in `src/lib/purchaseReferral.ts` + `src/lib/creatorSubs.ts` were
> replaced with native Prisma access; the marked casts were removed;
> `src/lib/pgProbe.ts` was slimmed to a single table probe KEPT on
> purpose (it backs `creatorSubsMigrated()`'s honest 503 on fresh,
> not-yet-pushed environments). Remaining items below are optional.

1. ~~Bridges start persisting automatically on the next fresh process.~~ ✅
2. ~~**Cleanup task:** replace the raw-SQL bridges with ordinary Prisma
   access.~~ ✅ done 2026-07-19 (pgProbe intentionally kept, see above).
3. Optional backfills:
   - Stripe-rail referrerId self-heals on the next renewal (subscription
     metadata). Pre-migration USDC-rail referrers are unrecoverable —
     they fall back to the signup Affiliate row (old behavior).
   - Historical org bookkeeping rows can be re-kinded:
     `UPDATE "Subscription" s SET "kind"='ORG' FROM "Payment" p
      WHERE p."subscriptionId" = s."id" AND s."kind"='ACCESS'
        AND EXISTS (SELECT 1 FROM "Organization" o WHERE o."ownerId" = s."userId")
        AND s."externalId" IS NOT NULL AND s."externalId" NOT LIKE 'sub_%';`
     — review before running (it re-kinds legacy personal ACCESS rows
     only when they look like org tx-hash rows; skip if unsure, the
     default is harmless).

## Recorded modeling notes

- `AffiliatePayout.affiliateId` stays a required FK — group payout
  reporting by `payeeId`, never by affiliate row (P1 wart, phase-4
  schema pass candidate).
- The P3 creator-sub models are deliberately relation-free (plain id
  columns) so the raw-SQL bridge and the generated client can't
  disagree; a later pass may add `User` relations.
- Creator-sub `referrerId` is RECORDED but accrues no payout — creator
  referral economics were never specced (flagged for product).
