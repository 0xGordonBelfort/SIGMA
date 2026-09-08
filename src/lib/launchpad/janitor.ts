// janitor — two periodic maintenance jobs that ride alongside the
// aggregate sweep in the indexer worker's 5-minute tick:
//
//   1. Stale PENDING flip — rows that wrote metadata but never had
//      the on-chain create tx confirm (the user closed the modal,
//      RPC dropped, wallet refused to sign mid-pipeline). After a
//      grace window of no writes at all (default 5 minutes) we flip
//      them to FAILED so they stop blocking the user's mint claim +
//      drop off the "your pending launches" rail.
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

import { decodeMarketAccount } from "@/lib/solana/marketDecode";
import { deriveSigmaMarket } from "@/lib/solana/programs";

// 5 minutes — generous enough that a slow Solana confirm has time to land.
//
// ⚠️ VALIDATED, NOT JUST DEFAULTED. `Number(env ?? 5 * 60_000)` looks safe and
// is not: `??` only substitutes on UNDEFINED, and dotenv turns a bare
// `STALE_PENDING_MS=` line into "". Number("") is 0, which makes the cutoff
// `now` and matches every PENDING row one millisecond old — including a launch
// a creator is mid-signing. And `STALE_PENDING_MS=5m` gives NaN, so
// `new Date(NaN)` is an Invalid Date, the Prisma call throws, and the holder
// refresh downstream never runs either.
//
// A floor rather than just a finite check: a 1-second window is not a
// misconfiguration the job should honour, it is one it should refuse.
export const STALE_PENDING_FLOOR_MS = 60_000;
export const STALE_PENDING_DEFAULT_MS = 5 * 60_000;

/** Exported so scripts/verify-janitor.ts can exercise every input shape — a
 *  module-level const evaluated once is otherwise untestable, and "" and "5m"
 *  are exactly the inputs that broke it. */
export function resolveStalePendingMs(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return STALE_PENDING_DEFAULT_MS;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < STALE_PENDING_FLOOR_MS) {
    console.warn(
      `[janitor] STALE_PENDING_MS=${JSON.stringify(raw)} is not a duration of at least ` +
        `${STALE_PENDING_FLOOR_MS}ms — using the 5-minute default rather than reaping early.`
    );
    return STALE_PENDING_DEFAULT_MS;
  }
  return n;
}

const STALE_PENDING_MS = resolveStalePendingMs(process.env.STALE_PENDING_MS);

export interface JanitorStats {
  staleFlipped: number;
  holdersUpdated: number;
  holdersErrors: number;
}

export async function runJanitor(
  prisma: PrismaClient,
  connection: Connection
): Promise<JanitorStats> {
  // ⚠️ ISOLATED. These used to be two awaits in a row with nothing between
  // them, so a throw in the first — an Invalid Date from a malformed env value
  // was enough — silently stopped holder counts refreshing for every launch.
  // Two jobs on one schedule are still two jobs.
  let staleFlipped = 0;
  try {
    staleFlipped = await flipStalePending(prisma, connection);
  } catch (e) {
    console.error("[janitor] flipStalePending failed (holder refresh continues):", e);
  }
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
 *  Returns the number of rows flipped.
 *
 *  ⚠️ Anchored on `updatedAt`, NOT `createdAt`. The metadata route
 *  deliberately lets a creator re-save a PENDING row (close the
 *  modal mid-signing, re-open, retry) — on `createdAt` that retry
 *  did nothing to the clock, so a draft still got reaped 5 minutes
 *  after its FIRST save no matter how many times the creator came
 *  back. Once FAILED it can never be re-edited: the metadata route
 *  409s every retry with "metadata is frozen". `updatedAt` makes
 *  the grace window mean "abandoned for 5 minutes", which is what
 *  the job is actually for. */
export async function flipStalePending(
  prisma: PrismaClient,
  connection: Connection
): Promise<number> {
  const cutoff = new Date(Date.now() - STALE_PENDING_MS);
  const candidates = await prisma.tokenLaunch.findMany({
    // Solana only: a Robinhood row's mint is a 0x address and has no Market PDA.
    where: { status: "PENDING", updatedAt: { lt: cutoff }, chain: "solana" },
    select: { id: true, mint: true },
    take: 100, // getMultipleAccountsInfo caps here
  });
  if (candidates.length === 0) return 0;

  // ⚠️ ASK THE CHAIN. A CLOCK IS NOT EVIDENCE.
  // This flipped on elapsed time alone, and FAILED is not recoverable by anyone:
  // metadata/route.ts 409s "metadata is frozen" on every retry, so a creator
  // whose launch DID confirm loses it. And the losing path is ordinary — the
  // metadata route deliberately writes PENDING when verifyCreateLaunch hits an
  // RPC error ("An RPC outage is not a failed launch"), and the indexer is a
  // hand-run sidecar that can start late with a cleared slot cache and skip
  // catch-up entirely. Then the janitor's first tick reaps a live market.
  //
  // The Market PDA existing is the definitive signal, and runJanitor already
  // holds the Connection for holder counts.
  let pdas: PublicKey[];
  try {
    pdas = candidates.map((c) => deriveSigmaMarket(new PublicKey(c.mint))[0]);
  } catch (e) {
    console.error("[janitor] could not derive market PDAs; flipping nothing:", e);
    return 0;
  }
  const infos = await connection.getMultipleAccountsInfo(pdas, "confirmed");

  const toFail: string[] = [];
  const toRevive: string[] = [];
  infos.forEach((info, i) => {
    const row = candidates[i]!;
    if (info === null) {
      // Definitively absent: the create never landed. FAILED is correct.
      toFail.push(row.id);
    } else if (decodeMarketAccount(info.data)) {
      // It landed. The row is wrong, not the chain — heal it rather than
      // destroy it.
      toRevive.push(row.id);
    }
    // An account that exists but does not decode is neither: leave it PENDING
    // and let a human look. Ambiguity is not a licence to reap.
  });

  if (toRevive.length > 0) {
    // ⚠️ `status: "PENDING"` IN THE WHERE, NOT JUST THE ID.
    // Candidates are selected at T0, then getMultipleAccountsInfo is awaited —
    // a multi-hundred-ms round trip for up to 100 accounts. A write keyed on
    // `id` alone applies a decision made BEFORE that trip to a row another
    // writer may have moved during it. Adding the status makes the update a
    // compare-and-set: it changes only rows still in the state the decision was
    // made about, and silently no-ops on the rest, which is the correct
    // outcome — the other writer had fresher information.
    await prisma.tokenLaunch.updateMany({
      where: { id: { in: toRevive }, status: "PENDING" },
      data: { status: "LIVE" },
    });
    console.warn(
      `[janitor] ${toRevive.length} PENDING row(s) have a LIVE Market on chain — promoted, not reaped`
    );
  }
  if (toFail.length > 0) {
    // Same compare-and-set, and it matters more on this side: FAILED is
    // unrecoverable, so overwriting a status the indexer set to LIVE during the
    // RPC round trip destroys a real launch on the strength of a stale read.
    await prisma.tokenLaunch.updateMany({
      where: { id: { in: toFail }, status: "PENDING" },
      data: { status: "FAILED" },
    });
    console.log(
      `[janitor] flipped ${toFail.length} stale PENDING → FAILED (no Market account on chain after ${STALE_PENDING_MS / 1000}s)`
    );
  }
  return toFail.length;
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
    // ⚠️ SOLANA ONLY. countHolders() does `new PublicKey(launch.mint)`, and a
    // Robinhood row's mint is an 0x EVM contract address — that throws
    // "Non-base58 character" straight into the deliberately silent catch below.
    // So every Robinhood launch failed here on every 5-minute tick, invisibly,
    // and its holderCount stayed at the schema default of 0 forever while
    // `holdersErrors` climbed with no per-row trace to say which chain.
    //
    // The chain partition was added to aggregateSweep's write and NOT to the
    // janitor that runs in the same tick — one of two jobs fixed.
    //
    // SCOPED AND DEFERRED, deliberately: counting ERC-20 holders needs Transfer
    // logs indexed for chain 4663, which does not exist yet. Until it does, a
    // Robinhood row's holderCount is UNMEASURED, and it still renders as "0"
    // rather than "—" because the column is `Int @default(0)` and non-null.
    // That is a real remaining defect, recorded here rather than papered over.
    where: { status: { in: ["LIVE", "GRADUATED"] }, chain: "solana" },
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

/** Count distinct owner wallets holding a non-zero balance of a mint
 *  by calling getProgramAccounts(TOKEN_PROGRAM, filters: mint == this).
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
  //
  // Counted by OWNER, not by token account: one wallet can hold the
  // same mint across several token accounts (an ATA plus auxiliary
  // accounts, routine after CEX withdrawals and older tooling), and
  // tallying accounts reported that wallet as several holders. The
  // owner pubkey at bytes 32..64 is the identity the "holders" number
  // on cue cards means.
  const owners = new Set<string>();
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
    // Raw bytes as the set key — we only need distinctness here, so
    // there is no reason to pay for a base58 encode per account.
    if (!zero) owners.add(data.subarray(32, 64).toString("hex"));
  }
  return owners.size;
}
