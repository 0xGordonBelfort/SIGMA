# Migrations — state, and what a deploy needs

## The three 2026-07-25 migrations

`20260725000000_post_draft`, `20260725010000_callout_quote`, `20260725020000_cue_heart`
back the composer-drafts table, the quote-first Call column, and the cue-card heart ledger.

They were hand-written to match the house style, then **verified byte-equivalent to
Prisma's own generator**:

```bash
npx prisma migrate diff \
  --from-schema-datamodel <schema without the three changes> \
  --to-schema-datamodel prisma/schema.prisma --script
```

All 8 statements match the three files exactly — no missing, no extra.

## ⚠️ The migration history is NOT baselined (pre-existing, blocks `migrate deploy`)

This repo has been developed with `prisma db push`, so the database schema is current but
`_prisma_migrations` only records **14** of the **31** migration folders — the newest
recorded is `20260610120000_add_stream_space_type` (June). Everything after it, including
the three above, exists in the database but is unrecorded.

`npx prisma migrate status` therefore reports 17 migrations as "not yet applied", and
running `prisma migrate deploy` against this database would try to re-create tables that
already exist and fail.

There is also **one failed/unfinished row** that will abort `migrate deploy` before it does
anything else:

| migration | started_at | finished_at |
| --- | --- | --- |
| `20260611120000_add_launch_banner_media` | 2026-07-18 09:07:34Z | **null** |

### What a deploy needs (ops, run by a human against the real database)

1. Resolve the failed row — pick the branch that matches reality (the column *does* exist,
   so `applied` is almost certainly correct; confirm first):
   ```bash
   npx prisma migrate resolve --applied 20260611120000_add_launch_banner_media
   ```
2. Baseline every already-applied-but-unrecorded migration, oldest → newest:
   ```bash
   npx prisma migrate resolve --applied <migration_name>   # repeat per folder
   ```
   Verify with `npx prisma migrate status` until it reports the schema up to date.
3. Only then is `npx prisma migrate deploy` safe — and on a **fresh** environment
   (a new database with no `_prisma_migrations`) it already works today with no baselining.

These steps are deliberately **not** scripted here: they mutate migration history on a live
Supabase database, and step 1 needs a human to confirm the failed migration's real state.
