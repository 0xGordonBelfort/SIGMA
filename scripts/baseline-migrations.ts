/**
 * One-time migration-history baseline.
 *
 * This repo was developed with `prisma db push`, so the DATABASE SCHEMA is
 * current but `_prisma_migrations` only records a fraction of the migration
 * folders. `prisma migrate deploy` therefore tries to re-run migrations whose
 * tables already exist and fails — and one row is stuck unfinished, which
 * aborts deploy before it does anything at all.
 *
 * This script prints the exact `prisma migrate resolve` commands to fix that,
 * computed from the LIVE database (never a hardcoded list, so it stays correct
 * as migrations are added).
 *
 *   npx tsx scripts/baseline-migrations.ts           # inspect + print commands
 *   npx tsx scripts/baseline-migrations.ts --apply   # actually resolve them
 *
 * ── READ BEFORE --apply ──────────────────────────────────────────────────
 * `migrate resolve --applied` only writes to `_prisma_migrations`; it does NOT
 * run SQL or touch your data. It asserts "this migration's changes are already
 * in the database". That assertion is TRUE here only because db push kept the
 * schema in sync — verify that first, which this script does for you:
 * it refuses to proceed unless `prisma migrate diff` reports the database
 * already matches schema.prisma.
 *
 * Run it against ONE environment at a time, and never against a database whose
 * schema you haven't confirmed.
 */
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");

function sh(args: string[]): string {
  return execFileSync("npx", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/** True when the live database already matches schema.prisma. */
function schemaMatchesDatabase(): boolean {
  const out = sh([
    "prisma",
    "migrate",
    "diff",
    "--from-schema-datasource",
    "prisma/schema.prisma",
    "--to-schema-datamodel",
    "prisma/schema.prisma",
    "--script",
  ]);
  return /empty migration/i.test(out);
}

async function main() {
  const folders = readdirSync("prisma/migrations")
    .filter((f) => /^\d{14}_/.test(f) || f === "0_init")
    .sort();

  const rows = await prisma.$queryRawUnsafe<
    { migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }[]
  >("select migration_name, finished_at, rolled_back_at from _prisma_migrations");
  const byName = new Map(rows.map((r) => [r.migration_name, r]));

  const unfinished: string[] = [];
  const unapplied: string[] = [];
  for (const f of folders) {
    const r = byName.get(f);
    if (!r) unapplied.push(f);
    else if (!r.finished_at && !r.rolled_back_at) unfinished.push(f);
  }

  console.log(`migration folders : ${folders.length}`);
  console.log(`recorded rows     : ${rows.length}`);
  console.log(`unfinished        : ${unfinished.length}`);
  console.log(`unapplied         : ${unapplied.length}\n`);

  if (unfinished.length === 0 && unapplied.length === 0) {
    console.log("✅ History is already baselined — `prisma migrate deploy` is safe.");
    return;
  }

  console.log("Checking the database really does match schema.prisma…");
  if (!schemaMatchesDatabase()) {
    console.error(
      "\n❌ REFUSING TO CONTINUE: `migrate diff` reports drift between the database\n" +
        "   and schema.prisma. Baselining now would mark migrations as applied whose\n" +
        "   changes are NOT in the database. Resolve the drift first."
    );
    process.exitCode = 1;
    return;
  }
  console.log("✅ Database matches schema.prisma — baselining is sound.\n");

  const cmds = [
    ...unfinished.map((m) => `npx prisma migrate resolve --applied ${m}`),
    ...unapplied.map((m) => `npx prisma migrate resolve --applied ${m}`),
  ];

  if (!APPLY) {
    console.log("Run these in order (or re-run this script with --apply):\n");
    for (const c of cmds) console.log("  " + c);
    console.log("\nThen verify:  npx prisma migrate status");
    return;
  }

  for (const m of [...unfinished, ...unapplied]) {
    process.stdout.write(`resolve ${m} … `);
    try {
      sh(["prisma", "migrate", "resolve", "--applied", m]);
      console.log("ok");
    } catch (e) {
      console.log("FAILED");
      console.error(e instanceof Error ? e.message : e);
      console.error("\nStopped. Fix the above, then re-run.");
      process.exitCode = 1;
      return;
    }
  }
  console.log("\n✅ Baselined. Verify with: npx prisma migrate status");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
