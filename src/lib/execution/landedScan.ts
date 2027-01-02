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
// and the caller defers. The cost of guessing is a double-spend, so deferring
// is the right direction and stays.
//
// ⚠️ BUT THE COST OF DEFERRING IS NOT "a user waits for the next sweep", which
// is what this line used to say. Nothing bounds how many sweeps it can cost.
// The watcher re-runs this scan for the same row every INTENT_POLL_MS (8s), so
// a condition that PERSISTS holds that user's lock indefinitely and reprints
// the same warn every 8 seconds forever. Two such conditions are reachable in
// the shipping configuration: the public mainnet-beta endpoint rate-limiting a
// walk of up to MAX_PAGES, and a non-archival node answering `getTransaction`
// with null for a listed signature old enough to be outside its ledger — which
// the block below deliberately treats as an unreadable scan, not a miss.
// scripts/ops/run-sidecars.sh already warns at boot when SOLANA_MAINNET_RPC_URL
// is unset, because that is exactly the configuration in which the watchers get
// the public endpoint. Treat that warning as load-bearing, not cosmetic.
//
// This module writes no marker on such a row, deliberately: it is a read half, and
// a marker is a write on a money row. What closes the visibility gap instead is
// checkStuckOperations, which counts every state these deferrals leave a row
// parked in.

import {
  type Connection,
  PublicKey,
  VersionedTransaction,
  type VersionedTransactionResponse,
} from "@solana/web3.js";
import { createHash } from "node:crypto";
import type { BuiltRoute } from "@/lib/execution/types";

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

const hashOf = (message: { serialize(): Uint8Array }): string =>
  createHash("sha256").update(Buffer.from(message.serialize())).digest("hex");

/** sha256 of a landed transaction's message: what was recorded before anybody
 *  signed (builtHashOf). Signatures are not part of it. */
export function messageHashOf(tx: VersionedTransactionResponse): string {
  return hashOf(tx.transaction.message);
}

/**
 * What an order is bound to: the hash of the bytes a rail has just built, before
 * anybody signs them. Null for a chain whose bytes are not hashed.
 *
 * VALIDATED BEFORE IT IS DECODED. Buffer.from(x, "hex") never throws: it takes
 * the leading pairs that are valid and stops, so a rail in another encoding used
 * to come out as a short buffer and a deserialize error far from the cause.
 */
export function builtHashOf(built: BuiltRoute): string | null {
  if (built.kind !== "solana-tx") return null;
  const hex = built.payload.startsWith("0x") ? built.payload.slice(2) : built.payload;
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    throw new Error(
      `${built.provider} returned a solana-tx payload that is not 0x-hex (length ${hex.length}); ` +
        `see BuiltRoute.payload in src/lib/execution/types.ts`
    );
  }
  return hashOf(VersionedTransaction.deserialize(new Uint8Array(Buffer.from(hex, "hex"))).message);
}

/**
 * The node has the transaction, and this library cannot read its format.
 *
 * web3.js 1.x stops at version 0, and at the end of 2026 half of mainnet's
 * transactions are version 1. One of those is NEVER OURS: Sigma builds version
 * 0 only, and the version is part of the hashed message. Taken for "the chain
 * could not be read", a single one in a wallet's history (and anybody can send
 * one) kept that wallet's dollars reserved for good.
 */
export function isOtherFormat(e: unknown): boolean {
  return (e as { code?: unknown } | null)?.code === -32015;
}

/** The chain as ONE node saw it: a block height, and the slot it was at. */
export type ChainHead = { height: bigint; slot: number };

export async function chainHead(connection: Connection): Promise<ChainHead> {
  const now = await connection.getEpochInfo("confirmed");
  if (now.blockHeight === undefined) {
    throw new LandedScanUnavailable("the endpoint does not say its block height");
  }
  return { height: BigInt(now.blockHeight), slot: now.absoluteSlot };
}

/** What an order or a cash-out remembers of the transaction built for it. */
export type BuiltRow = {
  builtMessageHash: string | null;
  createdAt: Date;
  /** The last block it can be in. Null: it has no such block. */
  lastValidBlockHeight: bigint | null;
};

/** Signatures per page. getSignaturesForAddress caps at 1000. */
const PAGE_LIMIT = 1000;
/**
 * Hard ceiling on pages walked per wallet.
 *
 * ── WHY THIS IS PAGED AT ALL, AND WHY RUNNING OUT IS NOT "NOTHING LANDED" ──
 * This read ONE page of 50 and returned null the moment it ran off the end.
 * Exhausting a page is INDISTINGUISHABLE from reaching back past the row, and
 * both produced the same `null` that both callers convert straight into a
 * release with `provenDead: true`. So the whole protection was defeatable for
 * about six cents: broadcast the real transfer out-of-band, then send ~60
 * self-transfers from the same wallet. Every entry on the page is then newer
 * than the row, the `break` never fires, nothing matches, and the lock is
 * returned for money that has already left.
 *
 * Now the loop pages until it can PROVE it has read back past the row's own
 * creation time, and if it cannot within this budget it THROWS rather than
 * reporting absence. Same discipline as the EVM half of advanceWithdrawal.ts,
 * which proves its window from block timestamps and defers otherwise.
 */
const MAX_PAGES = 20;
/**
 * Clock slack when deciding a signature is too old to be ours.
 *
 * `blockTime` is the validator's wall clock and `createdAt` is ours; they are
 * not the same clock. Two minutes is far wider than any realistic skew and
 * still far narrower than the gap to a previous withdrawal of the same shape.
 */
const CLOCK_SLACK_MS = 2 * 60_000;

/**
 * Throws unless the node keeps what happened at that time. Many keep a day or two, and what
 * is older is missing from a wallet's history without a word, as if it had never been.
 */
async function knowsSince(connection: Connection, ms: number): Promise<void> {
  let from: number | null;
  try {
    const first = await connection.getFirstAvailableBlock();
    if (first === 0) return;
    from = await connection.getBlockTime(first);
  } catch (e) {
    throw new LandedScanUnavailable(e);
  }
  if (from === null || from * 1000 > ms) {
    throw new LandedScanUnavailable(`this node keeps nothing from before ${from === null ? "its first block" : new Date(from * 1000).toISOString()}`);
  }
}

/**
 * Look for a transaction, in these wallets' recent history, whose message is
 * byte-identical to the one we built.
 *
 * Returns null ONLY when the scan provably read back past the row's creation
 * and found nothing. Throws LandedScanUnavailable when the chain could not be
 * read, OR when the page budget ran out before reaching that far — an
 * incomplete scan is not evidence of absence.
 *
 * ── THE LAST SLOT IT CAN BE IN ──
 * The last block is the one after the deadline: a block that is being made does not
 * count itself. A slot holds one block at most, so that block is at least as many
 * slots behind `head` as it is blocks behind it, and two things follow.
 *  · A node is believed only once it has seen that slot. The height comes from
 *    one node and this history may come from another, a few blocks behind: what
 *    it has not seen yet it would report as absent, for a transaction that
 *    landed in the last block it could.
 *  · Whatever came later is not ours, so it is not read. Reading it made one
 *    release cost a call for every transaction the wallet has seen since.
 */
export async function findLandedByMessageHash(
  connection: Connection,
  owners: string[],
  row: BuiltRow,
  head: ChainHead
): Promise<LandedMatch | null> {
  // ── AN EMPTY OWNER LIST IS NOT A SCAN THAT FOUND NOTHING ──
  // This used to `return null` here, which every caller reads as "provably
  // absent" and answers by releasing the lock. All three callers build `owners`
  // from `prisma.wallet.findMany({ userId, caip2 })`, so a user whose wallet row
  // for that chain is missing produced a confident absence from zero RPC calls —
  // the one input under which this function cannot have looked at anything.
  // Same conclusion when every address is unparseable below. Failure direction:
  // throwing strands the row instead of handing back a balance whose funds may
  // have left custody. checkStuckOperations counts all three callers' stranded
  // states — intents_source_submitted for the dropped-tx branch, and
  // intents_signing_stranded / withdrawals_signing_stranded for the two SIGNING
  // sweeps — so a persistent deferral is findable by query. It was NOT, for the
  // two SIGNING callers, when this comment first claimed it.
  if (!row.builtMessageHash) {
    throw new LandedScanUnavailable("no builtMessageHash to identify ours by");
  }
  if (owners.length === 0) {
    throw new LandedScanUnavailable("no candidate sender addresses to scan");
  }
  const floorMs = row.createdAt.getTime() - CLOCK_SLACK_MS;
  /** Asked once at the most, and only where a history ends. */
  let keeps: Promise<void> | undefined;
  const keepsTheFloor = () => (keeps ??= knowsSince(connection, floorMs));
  const last = row.lastValidBlockHeight === null ? null : row.lastValidBlockHeight + 1n;
  const dead = last !== null && head.height >= last;
  const lastSlot = dead ? head.slot - Number(head.height - last) : head.slot;

  let scannedAny = false;
  for (const owner of owners) {
    let key: PublicKey;
    try {
      key = new PublicKey(owner);
    } catch {
      // Not a Solana address (an EVM row's wallet list, say). Nothing to scan
      // here — skip rather than fail the whole check.
      continue;
    }
    scannedAny = true;

    // Walk pages newest-first until we are provably older than the row.
    let before: string | undefined;
    let reachedFloor = false;
    /** This wallet has no more, or this node has thrown the rest away. */
    let ended = false;

    for (let page = 0; page < MAX_PAGES && !reachedFloor && !ended; page++) {
      let signatures;
      try {
        signatures = await connection.getSignaturesForAddress(key, {
          limit: PAGE_LIMIT,
          minContextSlot: lastSlot,
          ...(before ? { before } : {}),
        });
      } catch (e) {
        throw new LandedScanUnavailable(e);
      }

      if (signatures.length < PAGE_LIMIT) ended = true;

      for (const entry of signatures) {
        // Newest first, so once we are provably before the row existed, every
        // remaining signature is older still.
        if (entry.blockTime != null && entry.blockTime * 1000 < floorMs) {
          reachedFloor = true;
          break;
        }
        if (dead && entry.slot > lastSlot) continue;

        let landed;
        try {
          landed = await connection.getTransaction(entry.signature, {
            commitment: "confirmed",
            maxSupportedTransactionVersion: 0,
          });
        } catch (e) {
          if (isOtherFormat(e)) continue;
          throw new LandedScanUnavailable(e);
        }
        // Null means not fetchable at this commitment. That is NOT proof this
        // signature is not ours — and this line used to `continue`, which
        // silently downgraded an unreadable entry to a confirmed miss, while
        // the comment above it said the opposite. An entry we cannot read is
        // an unreadable SCAN.
        if (!landed) {
          throw new LandedScanUnavailable(
            `signature ${entry.signature} is listed but not fetchable at ` +
              `"confirmed"; cannot rule it out as ours`
          );
        }

        if (messageHashOf(landed) !== row.builtMessageHash) continue;

        return { signature: entry.signature, failed: landed.meta?.err != null };
      }

      before = signatures[signatures.length - 1]?.signature;
    }

    // A history that ends here reaches the floor only if this node would know of more.
    if (ended && !reachedFloor) await keepsTheFloor();

    // Budget exhausted without reading back past the row. We have NOT shown
    // the transfer is absent, so we must not say so.
    if (!ended && !reachedFloor) {
      throw new LandedScanUnavailable(
        `history for ${owner} did not reach back to ${row.createdAt.toISOString()} ` +
          `within ${MAX_PAGES} pages; refusing to report absence`
      );
    }
  }

  if (!scannedAny) {
    throw new LandedScanUnavailable(
      `none of the ${owners.length} candidate address(es) is a Solana address; ` +
        `nothing was scanned, so absence is unproven`
    );
  }
  return null;
}
