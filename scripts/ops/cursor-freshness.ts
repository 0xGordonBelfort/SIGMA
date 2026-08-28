// cursor-freshness — the one question a process check cannot answer.
//
//   npx tsx --env-file=.env scripts/ops/cursor-freshness.ts
//
// Called by status.sh. Prints, per ChainCursor row:
//   advanced — updatedAt, i.e. when the cursor last MOVED (progress)
//   checked  — lastCheckedAt, i.e. when a watcher last LOOKED (liveness)
//
// The split is the point. Solana cursors are PER-ADDRESS and advance only
// when new signatures exist, so a quiet address has an old `advanced` on a
// perfectly healthy watcher. Before lastCheckedAt existed those two states
// were indistinguishable and telling them apart meant deriving USDC ATAs and
// querying mainnet by hand.
//
// Read-only. Failing here must never look like a watcher problem, so it
// prints its own error and exits 0.

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

function ago(d: Date | null): string {
  if (!d) return "never";
  const mins = Math.round((Date.now() - d.getTime()) / 60_000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.round(mins / 60);
  return hrs < 48 ? `${hrs}h` : `${Math.round(hrs / 24)}d`;
}

async function main() {
  const rows = await prisma.chainCursor.findMany({ orderBy: { caip2: "asc" } });
  if (rows.length === 0) {
    console.log("    (no cursor rows yet)");
    return;
  }
  for (const r of rows) {
    // A cursor never checked is the one genuinely worth staring at: either
    // the row predates lastCheckedAt, or nothing is polling that key.
    // "never" must not read as a duration ("checked never ago"), and it is
    // expected on any row written before lastCheckedAt existed — the flag
    // says so rather than implying a fault.
    const checked =
      r.lastCheckedAt === null
        ? "checked  never  (pre-dates lastCheckedAt, or nothing polls this key)"
        : `checked ${ago(r.lastCheckedAt).padStart(6)} ago`;
    console.log(
      `    ${r.caip2.padEnd(58)} advanced ${ago(r.updatedAt).padStart(6)} ago   ${checked}`
    );
  }
}

main()
  .catch((e) => {
    console.log(`    (unavailable — ${(e as Error).message.slice(0, 70)})`);
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => {});
  });
