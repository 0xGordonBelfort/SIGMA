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

### What a deploy needs (ops — one command, run by a human)

`scripts/baseline-migrations.ts` does the whole pass. It computes the work from the LIVE
database (never a hardcoded list, so it stays correct as migrations are added) and **refuses
to run unless `prisma migrate diff` confirms the database already matches `schema.prisma`** —
because baselining is only sound when the changes really are present.

```bash
npx tsx scripts/baseline-migrations.ts            # inspect: prints the exact commands
npx tsx scripts/baseline-migrations.ts --apply    # perform the baseline
npx prisma migrate status                         # verify: "up to date"
```

As of 2026-07-25 it reports **1 unfinished + 20 unapplied** folders and confirms the schema
already matches, so the baseline is sound to run.

`migrate resolve --applied` only writes to `_prisma_migrations` — it runs no SQL and touches
no data. It is still **deliberately left for a human to execute**: it rewrites migration
history on a live Supabase database, and that is not an agent's call to make unprompted. Run
it against one environment at a time.

After the baseline, `npx prisma migrate deploy` is safe. A **fresh** database (no
`_prisma_migrations`) deploys cleanly today with no baselining at all.
