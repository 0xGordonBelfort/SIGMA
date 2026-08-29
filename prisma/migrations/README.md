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

---

## ✅ BASELINED 2026-07-27 — this blocker is CLOSED

The existing database has been baselined. All **35** migration folders are
recorded in `_prisma_migrations`, and both checks are clean:

    prisma migrate status  → "Database schema is up to date!"
    prisma migrate deploy  → "No pending migrations to apply."

What was actually wrong (it differed from this file's earlier description):
there was **no `_prisma_migrations` table at all** — the database had been
built entirely with `db push`, so there was no partial history to repair and
`scripts/baseline-migrations.ts` failed on its first query (42P01). The fix
was the documented Prisma baselining path: `prisma migrate resolve --applied`
for each folder, which creates the table and records each migration.

This was safe because the live database already matched `schema.prisma`
exactly (`migrate diff --from-schema-datasource → "No difference detected"`),
so marking every migration applied is consistent with what is really there.
No application data was touched — the operation only creates
`_prisma_migrations` and inserts one row per folder.

Companion change: `20260727000000_backfill_missing_schema_objects` supplies
the 10 tables / 8 enums / 9 columns that had never been captured as
migrations, so a FRESH database now deploys the complete schema
(`migrate diff --from-migrations → "No difference detected"`).

---

## ⚠️ 2026-08-29 — that last sentence is OUT OF DATE, and it is the dangerous kind

It was true on **2026-07-27**, when it was written. The USD-ledger and
multi-chain money layer landed on **2026-08-20/21** (`43d16d2`, `df93306`,
`36f73a1`, `aeb19c4`) — a month later — and **none of it went into
`prisma/migrations`**. Two commands prove it:

```bash
grep -rl "LedgerAccount"      prisma/migrations   # prints nothing
grep -rl "LedgerTrialBalance" prisma/sql          # prints 003-ledger.sql
```

Note also that `migrate diff` compares the Prisma **datamodel**. Views,
triggers, functions and CHECK constraints are invisible to it, so "No
difference detected" could never have covered `prisma/sql/003-ledger.sql`
even when it was current.

### What a fresh `migrate deploy` does NOT create

| missing | lives in | what breaks |
| --- | --- | --- |
| `Wallet` partial unique index + CHECK | `prisma/sql/001-wallet.sql` | two primary wallets per user/chain |
| `LedgerAccount` / `LedgerEntry` / `LedgerTransfer` / `ChainCursor` / `CrossChainIntent` | `prisma/schema.prisma` (via `db push`), also `prisma/sql/004-multichain-tables.sql` | every ledger and intent read |
| CHECKs `LedgerEntry_amount_positive_ck`, `LedgerAccount_floor_ck` | `prisma/sql/003-ledger.sql` | negative balances accepted by the DB |
| triggers `LedgerEntry_no_update`, `LedgerEntry_balanced` | `prisma/sql/003-ledger.sql` | mutable journal; unbalanced transfers commit |
| views `LedgerTrialBalance`, `LedgerBalanceDrift`, `LedgerChainCustody` | `prisma/sql/003-ledger.sql` | `solvencyBlock()` cannot read → `/api/withdrawals` and `/api/intents/quote` refuse **every** request |
| `WatcherLease`, `Withdrawal` | `prisma/sql/005`, `006` | deposit watcher single-writer lease; the exit |

The refusal direction is the safe one — no money leaves an unprovisioned
database — but it is silent about the cause, which is why the checks below
exist.

### The provisioning order the files themselves document

⚠️ **This is assembled from the headers of `prisma/sql/001`–`006`. Nobody has
run it end-to-end against a fresh database.** The first person who does should
correct this list rather than trust it.

1. `npx prisma migrate deploy` — the migrations tree (pre-August schema).
2. `npx prisma db push` — **fresh/empty database only.** It creates every
   model `schema.prisma` has that the tree does not, which covers everything
   `004-multichain-tables.sql` would create. Never run it after step 3:
   `db push` does not know about the SQL-only views and triggers and offers to
   drop objects it cannot see.
3. `npx prisma db execute --file ./prisma/sql/00N-….sql --schema ./prisma/schema.prisma`
   for `001-wallet`, `002-wallet-backfill`, `003-ledger`, `005-watcher-lease`,
   `006-withdrawals` (use `004-multichain-tables` in place of step 2 where
   `db push` is not permitted), then every dated `prisma/sql/2026-*.sql` in
   filename order. All are idempotent and safe to re-run.
4. `npm run preflight:multichain` — **the verification.** Its exit code is the
   blocker count, and as of 2026-08-29 it reports every missing `003` view,
   trigger and CHECK as a BLOCKER. It previously reported missing views as
   `UNKNOWN`, which `process.exit(blockers)` does not count, so an
   unprovisioned ledger passed it with exit code 0.

⚠️ Against the **existing** database, both `db push` and the `migrate`
commands are unsafe — see `docs/multichain-architecture.md`. The block above
is for a fresh database only.

### Why this is a doc fix and not migration files

Capturing the ledger as migrations is the right answer and is deliberately
NOT done here: it is a schema-migration change, and the files cannot be
verified without a throwaway database to deploy them into. Until that
happens, `npm run preflight:multichain` is the answer to "is this database
actually provisioned".
