// Settling a buyer-paid NFT mint (the PENDING Mint rows that
// /api/collections/[id]/mint/submit reserves) by what the CHAIN says about its
// signature — never by what the send call happened to return.
//
// ── WHY (audit #14) ──
// /submit used to give the reserved index back on ANY error after the
// reservation: a confirm timeout, a dropped RPC connection, a read-back that
// lagged. Those are UNKNOWN outcomes, not failures. If the transaction had in
// fact landed, the row went FAILED with itemIndex NULL and the counter was
// decremented, so the next buyer was built the SAME index — a second asset
// with the same metadata uri, the buyer's paid asset missing from the catalog,
// and `minted` short by one forever.
//
// The rule now: a reservation is released ONLY on a definitive not-landed —
//   • the RPC refused the transaction at preflight (simulation failed / bad
//     signature: it was never forwarded), or
//   • the signature is on chain WITH an error (it landed and did nothing), or
//   • (reconciler only) the row is older than any blockhash can live and the
//     signature is not found even with searchTransactionHistory — it can never
//     land now.
// Everything else stays PENDING until one of those, or a confirmed status,
// settles it.

import { Connection, PublicKey, SendTransactionError } from "@solana/web3.js";
import { prisma } from "@/lib/prisma";
import { fetchCoreAsset } from "@/lib/solana/nftCore";

/** A blockhash lives 150 blocks (~60–90 s). Past this age a PENDING row's
 *  transaction cannot land any more, so "signature not found" is final.
 *  Generous on purpose: releasing too early is the bug this file exists to
 *  fix; releasing late only holds one index a few minutes longer. */
export const MINT_PENDING_SETTLE_AFTER_MS = 5 * 60 * 1000;

export type SignatureOutcome = "confirmed" | "failed" | "not_found";

/** What the cluster knows about `sig`, history included. `processed` is not
 *  enough to call it landed (it can still be dropped with its fork), so it is
 *  reported as not_found — the caller treats that as "not yet". Throws on an
 *  RPC error: an unreadable status is never a verdict. */
export async function signatureOutcome(connection: Connection, sig: string): Promise<SignatureOutcome> {
  const { value } = await connection.getSignatureStatuses([sig], { searchTransactionHistory: true });
  const st = value[0];
  if (!st) return "not_found";
  if (st.err) return "failed";
  if (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized") return "confirmed";
  return "not_found";
}

/** A send error that proves the transaction was NOT forwarded: the RPC ran
 *  preflight and the simulation failed, or the signatures do not verify.
 *  "Blockhash not found" (a load-balanced node's flake) and "already
 *  processed" (it landed) are excluded; so is everything that is not a
 *  SendTransactionError from a preflighted send — network errors, 429s,
 *  "node is behind" — because the transaction may still be out there. */
export function isDefinitiveRejection(e: unknown): boolean {
  if (!(e instanceof SendTransactionError)) return false;
  const m = e.message;
  if (/Blockhash not found|already been processed|AlreadyProcessed/i.test(m)) return false;
  return /^Simulation failed/.test(m) && /simulation failed|signature verification fail/i.test(m.replace(/^Simulation failed/, ""));
}

export type LandingResult =
  | { kind: "confirmed" }
  | { kind: "failed"; err: unknown }
  /** The tx's own blockhash expired and the signature is not found. Final on a
   *  healthy node, but a lagging node can say this too — callers that have
   *  not waited MINT_PENDING_SETTLE_AFTER_MS treat it as unknown. */
  | { kind: "expired" }
  /** The wait budget ran out first. Unknown. */
  | { kind: "timeout" };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Waits for `sig` against the transaction's OWN recentBlockhash — not a fresh
 * one. The old code confirmed against `getLatestBlockhash()` taken AFTER the
 * send, which extends the wait past the point the transaction could possibly
 * land and says nothing about whether it did. The blockhash a transaction was
 * signed over is the only one that bounds its life; `isBlockhashValid` on it
 * is that bound, without needing the lastValidBlockHeight the buyer's wallet
 * saw (the signed bytes do not carry it).
 *
 * `budgetMs` keeps the wait inside the serverless time limit; running out is
 * "timeout" (unknown), never a failure.
 */
export async function awaitLanding(
  connection: Connection,
  sig: string,
  recentBlockhash: string,
  budgetMs: number
): Promise<LandingResult> {
  const started = Date.now();
  for (;;) {
    const { value } = await connection.getSignatureStatuses([sig]);
    const st = value[0];
    if (st?.err) return { kind: "failed", err: st.err };
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return { kind: "confirmed" };
    // A load-balanced RPC can report a FRESH blockhash as unknown for a moment
    // (the "Blockhash not found" flake in nftCoreClient), so expiry is only
    // consulted once the transaction has had time to be seen.
    if (Date.now() - started > 10_000) {
      const valid = await connection.isBlockhashValid(recentBlockhash, { commitment: "confirmed" });
      if (!valid.value) {
        const final = await signatureOutcome(connection, sig);
        if (final === "confirmed") return { kind: "confirmed" };
        if (final === "failed") return { kind: "failed", err: "on-chain error" };
        return { kind: "expired" };
      }
    }
    if (Date.now() - started > budgetMs) return { kind: "timeout" };
    await sleep(1500);
  }
}

/** Gives the reserved index back: row FAILED with itemIndex NULL (the partial
 *  unique index on (collectionId, itemIndex) would otherwise hold the piece
 *  forever) and the counter decremented. Guarded on status = PENDING inside
 *  the transaction so two settlers racing (a re-post and the cron) cannot
 *  decrement twice. Returns whether this call released it. */
export async function releaseMintReservation(mintId: string, collectionId: string): Promise<boolean> {
  return prisma.$transaction(async (db) => {
    const row = await db.mint.findUnique({ where: { id: mintId }, select: { itemIndex: true, status: true } });
    if (!row || row.status !== "PENDING") return false;
    const r = await db.mint.updateMany({ where: { id: mintId, status: "PENDING" }, data: { status: "FAILED", itemIndex: null } });
    if (r.count !== 1) return false;
    // TAIL-ONLY decrement. Indexes are issued as `itemIndex === minted`, so
    // decrementing for a row that is no longer the tail (later buyers already
    // reserved minted-1, minted-2, …) would hand the NEXT buyer an index that
    // is still held — a unique-index collision that wedges the drop. Release
    // is deferred for unknown outcomes (up to MINT_PENDING_SETTLE_AFTER_MS),
    // which makes that interleaving common. A released non-tail index stays a
    // hole: the drop mints one piece fewer, which is safe; a wedge is not.
    if (row.itemIndex !== null) {
      await db.collection.updateMany({
        where: { id: collectionId, minted: row.itemIndex + 1 },
        data: { minted: { decrement: 1 } },
      });
    }
    return true;
  });
}

/** PENDING → CONFIRMED, guarded the same way. The counter was incremented at
 *  reservation, so nothing else moves. */
export async function markMintConfirmed(mintId: string): Promise<void> {
  await prisma.mint.updateMany({ where: { id: mintId, status: "PENDING" }, data: { status: "CONFIRMED" } });
}

/** The read-back after a confirmed status: the asset exists and sits in this
 *  collection. The OWNER is checked only on the live submit (`requireOwner`):
 *  a reconciler running minutes later can find the buyer already moved it,
 *  and a confirmed createV1 that /submit verified named the buyer as owner. */
export async function assetReadBack(
  connection: Connection,
  asset: PublicKey,
  collection: PublicKey,
  requireOwner: PublicKey | null
): Promise<boolean> {
  const a = await fetchCoreAsset(connection, asset);
  if (!a || !a.collection?.equals(collection)) return false;
  if (requireOwner && !a.owner.equals(requireOwner)) return false;
  return true;
}

export type PendingMintRow = {
  id: string;
  collectionId: string;
  txHash: string;
  mintAddress: string;
  collectionMint: string;
  createdAt: Date;
};

export type SettleResult = "confirmed" | "released" | "pending";

/**
 * Settles ONE PENDING row by its signature:
 *   confirmed + read-back ok        → CONFIRMED
 *   confirmed + read-back not yet   → stays PENDING (RPC lag; the next pass)
 *   on chain with an error          → released
 *   not found, row past the blockhash lifetime → released
 *   not found, younger              → stays PENDING
 * An RPC error throws (caller keeps it PENDING).
 */
export async function settlePendingMint(connection: Connection, row: PendingMintRow, now = Date.now()): Promise<SettleResult> {
  const outcome = await signatureOutcome(connection, row.txHash);
  if (outcome === "confirmed") {
    const ok = await assetReadBack(connection, new PublicKey(row.mintAddress), new PublicKey(row.collectionMint), null);
    if (!ok) return "pending";
    await markMintConfirmed(row.id);
    return "confirmed";
  }
  if (outcome === "failed") {
    await releaseMintReservation(row.id, row.collectionId);
    return "released";
  }
  if (now - row.createdAt.getTime() > MINT_PENDING_SETTLE_AFTER_MS) {
    // "not found" is only as good as the RPC's signature history — a pruned
    // node answers null for a tx that landed. A landed createV1 leaves the
    // asset account behind, so check it before giving the index back.
    const landed = await assetReadBack(connection, new PublicKey(row.mintAddress), new PublicKey(row.collectionMint), null);
    if (landed) {
      await markMintConfirmed(row.id);
      return "confirmed";
    }
    await releaseMintReservation(row.id, row.collectionId);
    return "released";
  }
  return "pending";
}

/**
 * The reconciler (audit #14): every Solana PENDING mint older than the
 * blockhash lifetime is settled by signature status, and only THEN released.
 * Run from /api/collections/cron/reconcile-mints. Bounded per run; oldest
 * first so a backlog drains in order.
 *
 * Two flows leave Solana rows PENDING, both reserved before their send with
 * the signature that can land: buyer-paid mints (/mint/submit) and, since
 * audit F073 wave 2, the creator self-mint's reservation (POST /mints
 * `reserve`). Both settle by the same rule. EVM rows are excluded by chain.
 */
export async function reconcilePendingSolanaMints(
  connection: Connection,
  opts: { limit?: number; olderThanMs?: number } = {}
): Promise<{ scanned: number; confirmed: number; released: number; pending: number; errors: number }> {
  const cutoff = new Date(Date.now() - (opts.olderThanMs ?? MINT_PENDING_SETTLE_AFTER_MS));
  const rows = await prisma.mint.findMany({
    where: { chain: "SOLANA", status: "PENDING", createdAt: { lt: cutoff }, txHash: { not: null }, mintAddress: { not: null } },
    orderBy: { createdAt: "asc" },
    take: opts.limit ?? 50,
    select: { id: true, collectionId: true, txHash: true, mintAddress: true, createdAt: true, collection: { select: { collectionMint: true } } },
  });
  const tally = { scanned: rows.length, confirmed: 0, released: 0, pending: 0, errors: 0 };
  for (const r of rows) {
    if (!r.txHash || !r.mintAddress || !r.collection.collectionMint) {
      tally.pending++;
      continue;
    }
    try {
      const res = await settlePendingMint(connection, {
        id: r.id,
        collectionId: r.collectionId,
        txHash: r.txHash,
        mintAddress: r.mintAddress,
        collectionMint: r.collection.collectionMint,
        createdAt: r.createdAt,
      });
      tally[res === "confirmed" ? "confirmed" : res === "released" ? "released" : "pending"]++;
    } catch (err) {
      tally.errors++;
      console.error("[nftMintSettle] could not settle", r.id, err instanceof Error ? err.message : err);
    }
  }
  return tally;
}
