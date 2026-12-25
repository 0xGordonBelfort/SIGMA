# Schema baseline (M6)

Each `schema-baseline-*.sql` file is the SQL Prisma generates for
`prisma/schema.prisma` from an empty database, taken at the commit that added
it. They exist so that a change to the schema can be seen as a text diff.

The newest is `schema-baseline-2026-12-23-spot-orders.sql`. It follows
`schema-baseline-2026-12-21-ai-provider-keys.sql` by spot orders: the
`SpotOrder` and `SpotOrderEvent` models with their three enums, which
`prisma/sql/2026-12-23-spot-orders.sql` creates, and the `SPOT_ORDER` value on
`NotificationType`, which `prisma/sql/2026-12-23-spot-orders-notification-type.sql`
adds (neither applied yet). Compare against the newest; the older ones are kept
as they were.

It is never applied. This database takes hand-applied, additive SQL (the dated
files in `prisma/sql/`) and has no migration table. The file opens a transaction
and fails on purpose in its second statement, so a mistaken run changes nothing.
To build a throwaway local database, pipe the command below into it instead.

## Regenerate

```sh
npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script
```

It reads `schema.prisma` and nothing else. It needs no `DATABASE_URL` and opens
no connection: the snapshot was generated with neither URL set and with network
access denied.

## Compare

### Has `schema.prisma` moved since the snapshot? (offline)

```sh
npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script \
  | diff <(sed '1,/^-- >>> generated output starts below this line$/d' \
      prisma/sql/baseline/schema-baseline-2026-12-23-spot-orders.sql) -
```

No output means no change. Each line that differs should be accounted for by a
dated file in `prisma/sql/` that was reviewed and applied by hand. When that is
so, add a new snapshot under the new date and keep this one.

### Does a database match `schema.prisma`? (needs the database)

This is the database owner's step. It was not run when this file was written.

```sh
npx prisma migrate diff \
  --from-schema-datasource prisma/schema.prisma \
  --to-schema-datamodel prisma/schema.prisma \
  --exit-code
```

It reads the catalog of the database the schema's datasource points at and
writes nothing. It prints a summary and exits 0 when there is no difference and
2 when there is. Leave `--script` off: with it the command prints statements
that would make the database match `schema.prisma`, including the removal of
anything the schema does not declare, and those must never be run here.

Expect the summary to list what only the dated files create and the schema does
not declare, such as a table with no model. Treat every other line as drift to
explain.

## What the snapshot does not cover

Only what `schema.prisma` declares is in it. Tables with no model, CHECK
constraints, partial indexes, views, functions and triggers come from the dated
files alone.
