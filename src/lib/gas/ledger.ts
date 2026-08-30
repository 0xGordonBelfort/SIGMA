import "server-only";

// GasLedger writer — the after-the-fact check on the invisible-gas model.
//
// Quoting gas into a user's total is only honest if someone can later compare
// what was charged against what it actually cost. Without that, a buffer that
// has drifted out of date is invisible until it has been wrong for a month —
// and the direction it fails in (the platform silently eating spikes) is the
// one the product rule forbids.
//
// ⚠️ INTERNAL ONLY. Nothing that renders to a user may read this table. It
// exists to answer an operator's question ("is the margin holding"), not a
// user's. Surfacing any of it would reintroduce the gas line item the whole
// design removes.

import { prisma } from "@/lib/prisma";
import type { MintChain } from "@/lib/mint/chains";

export type RecordGasArgs = {
  /** Chain tx hash / signature. The idempotency key. */
  txId: string;
  chain: MintChain;
  /** Raw chain units actually consumed — wei or lamports. */
  nativeGasUsed: bigint;
  nativeGasPrice: bigint;
  /** What that really cost, micro-USD, at the rate when it landed. */
  usdValueAtTx: bigint;
  /** What we folded into the user's figure, micro-USD. Null for a path that
   *  did not price through the quote layer. */
  quotedMicroUsd?: bigint | null;
  /** "mint" / "swap" / "tip" / … Free-form so a new surface can record its
   *  gas without a migration. */
  surface?: string | null;
};

/**
 * Record one transaction's real gas cost.
 *
 * NEVER THROWS. This is bookkeeping that runs after the user's action has
 * already succeeded — letting a ledger write fail the request would turn an
 * accounting problem into a user-facing failure, and the transaction is on
 * chain either way. A failure is logged loudly instead, because a silent gap
 * in this table is exactly the blindness it exists to prevent.
 *
 * Idempotent on txId: a retried confirm updates the row rather than creating a
 * second cost for the same transaction, which would understate margin.
 */
export async function recordGasActual(args: RecordGasArgs): Promise<boolean> {
  const quoted = args.quotedMicroUsd ?? null;
  // SIGNED, and the sign is the whole point: negative means the quote
  // under-covered and the platform absorbed the difference. Null quote means
  // nothing was charged for gas on this path, so the entire cost is margin
  // impact — recording 0 there would hide a real loss.
  const marginImpact =
    quoted === null ? -args.usdValueAtTx : quoted - args.usdValueAtTx;

  try {
    await prisma.gasLedger.upsert({
      where: { txId: args.txId },
      create: {
        txId: args.txId,
        chain: args.chain,
        nativeGasUsed: args.nativeGasUsed,
        nativeGasPrice: args.nativeGasPrice,
        usdValueAtTx: args.usdValueAtTx,
        quotedMicroUsd: quoted,
        marginImpact,
        surface: args.surface ?? null,
      },
      update: {
        nativeGasUsed: args.nativeGasUsed,
        nativeGasPrice: args.nativeGasPrice,
        usdValueAtTx: args.usdValueAtTx,
        quotedMicroUsd: quoted,
        marginImpact,
        surface: args.surface ?? null,
      },
    });
    return true;
  } catch (err) {
    console.error(
      "[gas-ledger] FAILED to record",
      args.surface ?? "unknown",
      "tx",
      args.txId,
      "-",
      err instanceof Error ? err.message : err
    );
    return false;
  }
}

export type MarginSummary = {
  chain: MintChain;
  surface: string | null;
  txCount: number;
  /** Micro-USD. Negative = the platform absorbed gas over this window. */
  netMarginMicroUsd: bigint;
  /** How many individual transactions came in under water. A net-positive
   *  total can still hide a long tail of under-covered ones. */
  underCoveredCount: number;
};

/** Operator view: is the buffer holding? Internal surfaces only. */
export async function summariseMargin(
  sinceMs: number
): Promise<MarginSummary[]> {
  const rows = await prisma.gasLedger.findMany({
    where: { createdAt: { gte: new Date(Date.now() - sinceMs) } },
    select: { chain: true, surface: true, marginImpact: true },
  });
  const byKey = new Map<string, MarginSummary>();
  for (const r of rows) {
    const key = `${r.chain}::${r.surface ?? ""}`;
    const cur =
      byKey.get(key) ??
      ({
        chain: r.chain as MintChain,
        surface: r.surface,
        txCount: 0,
        netMarginMicroUsd: 0n,
        underCoveredCount: 0,
      } satisfies MarginSummary);
    cur.txCount += 1;
    cur.netMarginMicroUsd += r.marginImpact;
    if (r.marginImpact < 0n) cur.underCoveredCount += 1;
    byKey.set(key, cur);
  }
  return Array.from(byKey.values());
}
