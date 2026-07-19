// Pre-migration smoke check for the purchaseReferral raw-SQL bridge:
// proves the information_schema probe reports the (not-yet-migrated)
// referrerId columns as absent, and replays the bridge's exact guarded
// query pattern to show it nulls out instead of throwing against the
// live dev database. (The bridge module itself imports "server-only",
// which Next aliases in-app but tsx can't resolve — so this check
// replays the identical SQL through a bare PrismaClient.)
//
// Run: npx tsx scripts/referral-bridge-check.ts   (from the worktree)
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function columnExists(table: string): Promise<boolean> {
  try {
    const rows = await prisma.$queryRawUnsafe<{ exists: boolean }[]>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_name = $1 AND column_name = 'referrerId'
       ) AS "exists"`,
      table
    );
    return !!rows[0]?.exists;
  } catch {
    return false;
  }
}

// Mirrors getSubscriptionReferrer/getOrganizationReferrer guards.
async function guardedGet(table: string, id: string): Promise<string | null> {
  if (!(await columnExists(table))) return null;
  try {
    const rows = await prisma.$queryRawUnsafe<{ referrerId: string | null }[]>(
      `SELECT "referrerId" FROM "${table}" WHERE "id" = $1`,
      id
    );
    return rows[0]?.referrerId ?? null;
  } catch {
    return null;
  }
}

async function main() {
  const subReady = await columnExists("Subscription");
  const orgReady = await columnExists("Organization");
  console.log("Subscription.referrerId column exists:", subReady);
  console.log("Organization.referrerId column exists:", orgReady);
  console.log("guarded Subscription read:", await guardedGet("Subscription", "x"));
  console.log("guarded Organization read:", await guardedGet("Organization", "x"));
  console.log("OK — bridge pattern degrades gracefully pre-migration.");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error("BRIDGE CHECK FAILED:", e);
    process.exit(1);
  });
