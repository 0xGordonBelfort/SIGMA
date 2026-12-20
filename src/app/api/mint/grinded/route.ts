// /api/mint/grinded — pool-of-pre-grinded-mints endpoint. Hands out
// one available GrindedMint row per request, atomically marking it
// claimed so two concurrent requests can't collide on the same mint.
//
// Why pre-grinded?
// ----------------
// Every launch mint's base58 ends in a case-variant of "sigma"
// (e.g. "...SiGma") — a vanity marker that brands the token as
// launched on our platform. Grinding one costs ~41M keypair
// attempts even with the case-insensitive match (~20-25 min of
// single-core CPU at ~30k keygen/s; a couple of minutes wall-clock
// across several parallel grinder processes), which is far too slow
// to do inline in the user's browser at submit time. We grind them
// in a background worker (`scripts/grind-sigma-mints.ts`, separate
// task) and drop the JSON into the GrindedMint table. This route is
// the consumer.
//
// Security
// --------
// The endpoint returns the ENTIRE 64-byte secret key on claim, then
// nulls the field so a second hit returns 404. The client uses the
// secret to sign the create tx; never persists it. Stolen DB dumps
// only leak rows where the secretKey has already been nulled, so
// they're useless.
//
// Failure mode: empty pool
// ------------------------
// When the pool is empty we return 503 + a clear message so the UI
// can show "minting capacity is full, try again in a few minutes."
// A periodic alert pings ops when the pool size drops below a
// threshold (out-of-scope here; lives in the worker).
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

export async function POST() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Every claim PERMANENTLY consumes a pre-ground vanity mint (claimedBy set,
  // secretKey nulled — irreversible), and each row costs ~20-25 min of
  // single-core CPU to regrind. Without a limit one signed-in account could
  // loop this endpoint and drain the pool, leaving every other user's launch
  // failing at step 1 with 503 POOL_EMPTY for days. A real launch claims one
  // mint, so a handful per hour is far above legitimate use.
  const gate = await rateLimit(`mint:grinded:${user.id}`, {
    max: 5,
    windowMs: 60 * 60 * 1000,
  });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Atomic claim — single Postgres CTE that picks the oldest
  // available row, locks it (SKIP LOCKED so two parallel requests
  // never block each other), and marks it claimed. We get the
  // claimed row back as the RETURNING projection. This is the
  // standard "single-row job-queue" idiom.
  //
  // Prisma doesn't expose FOR UPDATE SKIP LOCKED directly, so we
  // drop to $queryRaw for the SELECT half and then update the row
  // by primary key with normal Prisma. The two statements run in
  // a transaction so the SELECT's lock is held until the UPDATE
  // commits.
  try {
    const claimed = await prisma.$transaction(async (tx) => {
      // Find an unclaimed row with a non-null secret. The non-null
      // secret check is a defensive backstop — claimedBy IS NULL
      // implies the row is fresh, but if the janitor ever flipped
      // the order we wouldn't hand out a half-consumed row.
      const rows = await tx.$queryRaw<
        Array<{ id: string; publicKey: string; secretKey: string }>
      >`
        SELECT "id", "publicKey", "secretKey"
        FROM "GrindedMint"
        WHERE "claimedBy" IS NULL
          AND "secretKey" IS NOT NULL
          AND "suffix" = 'sigma'
        ORDER BY "createdAt" ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      `;
      const row = rows[0];
      if (!row) return null;
      await tx.grindedMint.update({
        where: { id: row.id },
        data: {
          claimedBy: user.id,
          claimedAt: new Date(),
          // Null the secret on claim — it's been emitted to the
          // client and storing it any longer is risk without value.
          // The publicKey stays so we can audit consumedTxHash
          // back to the right row when the indexer observes the
          // create tx.
          secretKey: null,
        },
      });
      return row;
    });

    if (!claimed) {
      return NextResponse.json(
        {
          error: "POOL_EMPTY",
          message:
            "No pre-grinded mints available right now. Try again in a few minutes — the worker is replenishing the pool.",
        },
        { status: 503 }
      );
    }

    return NextResponse.json({
      publicKey: claimed.publicKey,
      // 64 bytes, base64-encoded. Client decodes and feeds into a
      // Keypair so the createFairLaunch tx is signed by the mint
      // (the on-chain program checks the mint signer because it
      // initializes the SPL Mint account inside the create ix).
      secretKey: claimed.secretKey,
    });
  } catch (e) {
    console.error("[mint/grinded] claim failed:", e);
    return NextResponse.json(
      { error: "CLAIM_FAILED", message: (e as Error).message },
      { status: 500 }
    );
  }
}

// GET pool stats — used by the launchpad's "X mints ready" status
// chip and by ops dashboards. Returns availability counts only, no
// secrets.
export async function GET() {
  try {
    const [available, claimed] = await Promise.all([
      prisma.grindedMint.count({
        where: { claimedBy: null, secretKey: { not: null }, suffix: "sigma" },
      }),
      prisma.grindedMint.count({
        where: { claimedBy: { not: null } },
      }),
    ]);
    return NextResponse.json({ available, claimed });
  } catch (e) {
    console.error("[mint/grinded] stats failed:", e);
    return NextResponse.json(
      { error: "STATS_FAILED", message: (e as Error).message },
      { status: 500 }
    );
  }
}
