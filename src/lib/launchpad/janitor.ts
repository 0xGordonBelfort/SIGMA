// janitor — two periodic maintenance jobs that ride alongside the
// aggregate sweep in the indexer worker's 5-minute tick:
//
//   1. Stale PENDING flip — rows that wrote metadata but never had
//      the on-chain create tx confirm (the user closed the modal,
//      RPC dropped, wallet refused to sign mid-pipeline). After a
//      grace window (default 5 minutes) we flip them to FAILED so
//      they stop blocking the user's mint claim + drop off the
//      "your pending launches" rail.
//   2. Holder count refresh — counts distinct non-zero ATAs per
//      mint via `getProgramAccounts(TOKEN_PROGRAM, filter=mint)`.
//      Cheap enough at our scale (one batched RPC call per mint).
//      Stored in TokenLaunch.holderCount; surfaces on cue cards.
//
// Both jobs are idempotent + bounded by `whereLive` filters so a
// re-run won't double-update or scan terminated rows.

import type { PrismaClient } from "@prisma/client";
import { Connection, PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";

// 5 minutes — generous enough that a slow Solana confirm has time
// to land. Tunable per-deploy via env if it ever needs to change.
const STALE_PENDING_MS = Number(
  process.env.STALE_PENDING_MS ?? 5 * 60_000
);

export interface JanitorStats {
  staleFlipped: number;
  holdersUpdated: number;
  holdersErrors: number;
}

export async function runJanitor(
  prisma: PrismaClient,
  connection: Connection
): Promise<JanitorStats> {
  const staleFlipped = await flipStalePending(prisma);
  const { updated, errors } = await refreshHolderCounts(prisma, connection);
  return {
    staleFlipped,
    holdersUpdated: updated,
    holdersErrors: errors,
  };
}

/** Flip TokenLaunch rows that have been in PENDING status longer
 *  than `STALE_PENDING_MS` to FAILED. The row stays for audit
 *  (we don't delete it) — it just stops showing up on cue cards.
 *  Returns the number of rows flipped. */
async function flipStalePending(prisma: PrismaClient): Promise<number> {
  const cutoff = new Date(Date.now() - STALE_PENDING_MS);
  const result = await prisma.tokenLaunch.updateMany({
    where: {
      status: "PENDING",
      createdAt: { lt: cutoff },
    },
    data: { status: "FAILED" },
  });
  if (result.count > 0) {
    console.log(
      `[janitor] flipped ${result.count} stale PENDING → FAILED (older than ${STALE_PENDING_MS / 1000}s)`
    );
  }
  return result.count;
}

/** For every LIVE + GRADUATED launch, count distinct non-zero ATAs
 *  and write the count to TokenLaunch.holderCount. We use the
 *  raw `getProgramAccounts` filter rather than a higher-level
 *  helper because the SPL token-account layout is fixed and we
 *  only need the count, not the full account list.
 *
 *  RPC cost: one call per mint per tick. For ~1000 launches @ 5min
 *  cadence that's ~3.3 calls/sec, well inside Helius free-tier
 *  budgets. Could batch via `getMultipleAccounts` if it grows. */
async function refreshHolderCounts(
  prisma: PrismaClient,
  connection: Connection
): Promise<{ updated: number; errors: number }> {
  const launches = await prisma.tokenLaunch.findMany({
    where: { status: { in: ["LIVE", "GRADUATED"] } },
    select: { id: true, mint: true, holderCount: true },
  });
  let updated = 0;
  let errors = 0;
  for (const launch of launches) {
    try {
      const count = await countHolders(connection, launch.mint);
      if (count !== launch.holderCount) {
        await prisma.tokenLaunch.update({
          where: { id: launch.id },
          data: { holderCount: count },
        });
        updated++;
      }
    } catch (e) {
      errors++;
      // Don't log every failure individually — RPC providers
      // sometimes hiccup. Aggregate count goes in the indexer's
      // tick summary instead.
    }
  }
  return { updated, errors };
}

/** Count distinct token-account holders for a mint by calling
 *  getProgramAccounts(TOKEN_PROGRAM, filters: mint == this).
 *
 *  Layout reminder (SPL token account, 165 bytes):
 *    bytes  0..32 = mint pubkey
 *    bytes 32..64 = owner pubkey
 *    bytes 64..72 = amount (u64 LE)
 *    ...
 *  We use a `dataSize` filter + a `memcmp` on offset 0 (mint) so
 *  the RPC returns only token accounts FOR THIS MINT. Then we
 *  client-side filter for non-zero amount.
 *
 *  Note: this is the standard pattern; some RPC providers
 *  (Helius, Triton) accept the request but rate-limit it
 *  aggressively. For production scale, swap to a private
 *  indexer (Helius `searchAssets`) or maintain our own per-mint
 *  holder table updated incrementally from TradeEvent. */
async function countHolders(
  connection: Connection,
  mint: string
): Promise<number> {
  const mintPubkey = new PublicKey(mint);
  const accounts = await connection.getProgramAccounts(TOKEN_PROGRAM_ID, {
    commitment: "confirmed",
    // dataSize 165 = SPL token account exact size. Filters out
    // mint accounts (82 bytes) and any other program-owned data.
    filters: [
      { dataSize: 165 },
      {
        memcmp: {
          offset: 0,
          bytes: mintPubkey.toBase58(),
        },
      },
    ],
  });
  // Filter to non-zero balances. Amount sits at offset 64 as a
  // little-endian u64.
  let nonZero = 0;
  for (const acc of accounts) {
    const data = acc.account.data;
    if (data.length < 72) continue;
    // Read 8 bytes at offset 64 LE — non-zero means a holder.
    let zero = true;
    for (let i = 64; i < 72; i++) {
      if (data[i] !== 0) {
        zero = false;
        break;
      }
    }
    if (!zero) nonZero++;
  }
  return nonZero;
}
