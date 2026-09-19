# Verification harness rows — 2026-08-31

The oracle/dispute and render-pipeline work was verified against **the shared
Supabase database**, not a local throwaway one. That was a mistake in method:
the verification itself was right to be end-to-end (real S3, real compositing,
real constraints — several defects were only findable that way), but it should
have run against a scratch database.

Nothing was deleted, per the session's hard no-DROP / no-DELETE rule. Every
harness row is still there and is marked so it cannot be mistaken for real
data. This file exists so the cleanup is a two-minute job for whoever wants to
do it, rather than an archaeology exercise.

## What is there

**Collections — 12 rows, names prefixed `[TEST]`.** These DO appear on the
collections board; there is no hidden/archived status on `Collection` to put
them in, so the prefix is the strongest non-destructive marker available.

| slug prefix | count | supply each | what it was for |
| --- | --- | --- | --- |
| `render-verify-` | 7 | 30–40 | end-to-end render worker runs |
| `scale-verify-` | 3 | 10,000 | pagination at real scale |
| `render-throughput-` | 1 | 100 | one-full-page throughput measurement |
| `resur-` | 1 | 1 | worker status-guard probe |

**GeneratedItem — ~30,700 rows**, almost all from the three 10,000-piece
`scale-verify-` collections. 280 carry real composited art in S3.

**PredictionMarket — 6 rows**, all `status = REJECTED` with a
`rejectedReason` naming them as harness rows, so they do not appear as live
markets (`liveMarkets = 0`).

**MarketDispute — 2 rows**, attached to a harness market.

**RenderJob — 20 rows**, attached to harness collections.

**S3 — objects under `render-verify/`** (trait swatches and composited
pieces), plus `collections/<harness-collection-id>/items/*.png`.

## Cleanup, when the no-DROP rule is lifted

Cascades handle the children: `GeneratedItem`, `TraitLayer`, `TraitValue` and
`RenderJob` are all `onDelete: Cascade` from `Collection`, and `MarketDispute`
cascades from `PredictionMarket`.

```sql
-- Check first.
SELECT slug, name, supply FROM "Collection"
WHERE slug LIKE 'render-verify-%' OR slug LIKE 'scale-verify-%'
   OR slug LIKE 'render-throughput-%' OR slug LIKE 'resur-%';

SELECT slug, status, "rejectedReason" FROM "PredictionMarket"
WHERE slug LIKE 'gate-test-%' OR slug LIKE 'repro-gate-%';
```

Then delete those same rows, and remove the S3 prefixes `render-verify/` and
the `collections/<id>/items/` folders for those collection ids.

Also worth removing at the same time, and unrelated to this session — the
redundant index noted in `prisma/sql/2026-08-31-render-jobs.sql`:

```sql
DROP INDEX IF EXISTS "GeneratedItem_collectionId_index_idx";
```

## Doing this better next time

Point `DATABASE_URL` at a scratch database for harnesses that write, or gate
the write-heavy scripts behind an explicit env flag. The three 10,000-piece
collections in particular did not need to live in the shared database to prove
what they proved.
