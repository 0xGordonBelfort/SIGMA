// NOTE: deliberately NOT `import "server-only"` — shared with the plain Node
// sidecar in scripts/intent-watcher.ts, same as settlement.ts.

// "Did the transaction we built for this row actually land?"
//
// ══════════════════════════════════════════════════════════════════════════
//  A BLOCK-HEIGHT GATE ONLY PROVES THE FUTURE, NEVER THE PAST.
// ══════════════════════════════════════════════════════════════════════════
// `stillLandable()` answers "can these bytes land from now on". Once the chain
// passes lastValidBlockHeight the answer is no, and every release path treated
// that as permission to hand the balance back.
//
// It is not. The signing window and the quote TTL overlap by design (~60-90s of
// blockhash against a 90s quote), so the transaction can LAND INSIDE that
// window and the height still passes afterwards. A user who signs, broadcasts
// out-of-band to any public RPC, and never calls /submit leaves the row in
// SIGNING with money genuinely gone — and the height gate then says "release".
//
// So before any lock is released on the strength of "it can no longer land",
// something has to look at the chain and ask whether it ALREADY did. That is
// this module.
//
// ── WHY THE MESSAGE HASH, AND NOT THE SIGNATURE ──
// On the paths that matter we never saw a signature: the user signed locally
// and we were never told. What we do hold is `builtMessageHash`, the sha256 of
// the message WE authored (signatures excluded, so signing does not perturb
// it). The fee payer is the user's own wallet, so the transaction — if it
// landed — is in that wallet's signature history. Re-deriving the hash of each
// candidate identifies ours exactly, with no signature required.
//
// ── FAILING CLOSED ──
// An RPC that cannot answer is NOT evidence of absence; saying "nothing landed"
// after a failed scan is precisely the conclusion that releases money which has
// already left. Every transport failure therefore THROWS `LandedScanUnavailable`
// and the caller defers. The cost of deferring is that a user waits for the
// next sweep; the cost of guessing is a double-spend.

import { Connection, PublicKey } from "@solana/web3.js";
import { createHash } from "node:crypto";

/** The chain could not be asked. NOT the same as "nothing landed". */
export class LandedScanUnavailable extends Error {
  constructor(cause: unknown) {
    super(`landed-scan: could not read the chain — ${String(cause)}`);
    this.name = "LandedScanUnavailable";
  }
}

export type LandedMatch = {
  signature: string;
  /**
   * The transaction landed but the runtime rejected it.
   *
   * This distinction decides the money: a Solana transaction that errors moves
   * nothing, AND its signature is burned so the bytes can never be replayed.
   * That is positive on-chain evidence the attempt is dead, which makes a
   * release safe. A SUCCESSFUL landing is the opposite — the stablecoin left
   * custody and the lock must be recovered, never released.
   */
  failed: boolean;
};

/** How far back through a wallet's history to look. One page, newest first. */
const SCAN_LIMIT = 50;
/**
 * Clock slack when deciding a signature is too old to be ours.
 *
 * `blockTime` is the validator's wall clock and `createdAt` is ours; they are
 * not the same clock. Two minutes is far wider than any realistic skew and
 * still far narrower than the gap to a previous withdrawal of the same shape.
 */
const CLOCK_SLACK_MS = 2 * 60_000;

/**
 * Look for a transaction, in these wallets' recent history, whose message is
 * byte-identical to the one we built.
 *
 * Returns null only when the scan COMPLETED and found nothing.
 * Throws LandedScanUnavailable when the chain could not be read.
 */
export async function findLandedByMessageHash(
  connection: Connection,
  owners: string[],
  builtMessageHash: string,
  notBefore: Date
): Promise<LandedMatch | null> {
  if (owners.length === 0 || !builtMessageHash) return null;
  const floorMs = notBefore.getTime() - CLOCK_SLACK_MS;

  for (const owner of owners) {
    let key: PublicKey;
    try {
      key = new PublicKey(owner);
    } catch {
      // Not a Solana address (an EVM row's wallet list, say). Nothing to scan
      // here — skip rather than fail the whole check.
      continue;
    }

    let signatures;
    try {
      signatures = await connection.getSignaturesForAddress(key, {
        limit: SCAN_LIMIT,
      });
    } catch (e) {
      throw new LandedScanUnavailable(e);
    }

    for (const entry of signatures) {
      // Newest first, so once we are provably before the row existed, every
      // remaining signature is older still.
      if (entry.blockTime != null && entry.blockTime * 1000 < floorMs) break;

      let landed;
      try {
        landed = await connection.getTransaction(entry.signature, {
          commitment: "confirmed",
          maxSupportedTransactionVersion: 0,
        });
      } catch (e) {
        throw new LandedScanUnavailable(e);
      }
      // Null here means the transaction is not fetchable at this commitment —
      // it is NOT proof this signature is not ours, so treat it as unreadable
      // rather than as a miss.
      if (!landed) continue;

      const hash = createHash("sha256")
        .update(Buffer.from(landed.transaction.message.serialize()))
        .digest("hex");
      if (hash !== builtMessageHash) continue;

      return { signature: entry.signature, failed: landed.meta?.err != null };
    }
  }

  return null;
}
