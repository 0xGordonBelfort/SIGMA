// NOTE: deliberately NOT `import "server-only"`.
//
// This module is shared between Next.js server code AND the plain Node sidecar
// in scripts/ (the deposit watcher imports it directly). `server-only` resolves
// to a module that THROWS outside a React Server Component, so importing it
// here made `npm run watch:deposits` die at startup with MODULE_NOT_FOUND /
// "cannot be imported from a Client Component". `tsc --noEmit` did not catch
// it: the types resolve, only the runtime import fails.
//
// Client-side protection comes from the transitive `@/lib/prisma` import, which
// cannot resolve in a browser bundle. Modules that are genuinely Next-only
// (src/lib/privy/server.ts, src/lib/wallets/resolve.ts) DO keep `server-only`.

// Account resolution. Accounts are created lazily on first use and never
// deleted — a deleted account would orphan its entries and break the global
// zero-sum invariant.

import { prisma } from "@/lib/prisma";
import { caip2For, type SigmaChain } from "@/lib/wallets/chains";

export type UserAccountKind =
  | "USER_AVAILABLE"
  | "USER_PENDING"
  | "USER_LOCKED";

/**
 * PLATFORM_FEE is sharded across this many accounts.
 *
 * WHY: every trade credits platform fees. A single row means every concurrent
 * trade in the system queues behind one row lock, and throughput collapses to
 * one transfer at a time no matter how much database you buy. Sixteen shards
 * turn that into sixteen independent lock queues. The "true" fee balance is
 * SUM over the shards — see platformFeeTotal().
 *
 * Must not change once live: the shard for a given key is derived from it, so
 * changing the modulus re-points existing keys and scatters the balance.
 */
export const FEE_SHARDS = 16;

/** Deterministic shard from an arbitrary key. FNV-1a — small, stable, and not
 *  dependent on any Node crypto import (this runs in the request path). */
export function feeShardFor(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % FEE_SHARDS;
}

type EnsureArgs = {
  ownerType: "USER" | "PLATFORM" | "EXTERNAL";
  ownerId: string;
  kind:
    | UserAccountKind
    | "PLATFORM_FEE"
    | "PLATFORM_GAS"
    | "EXTERNAL_WORLD";
  /** "" means deliberately chain-agnostic. Never null — see the schema. */
  caip2?: string;
  hasFloor?: boolean;
};

/**
 * Get or create an account.
 *
 * Uses upsert rather than find-then-create so two concurrent first-touches
 * cannot both create the row — the unique index arbitrates, and the loser's
 * upsert resolves to the winner's row.
 */
async function ensureAccount(args: EnsureArgs): Promise<string> {
  const row = await prisma.ledgerAccount.upsert({
    where: {
      ownerType_ownerId_kind_currency_caip2: {
        ownerType: args.ownerType,
        ownerId: args.ownerId,
        kind: args.kind,
        currency: "USD",
        caip2: args.caip2 ?? "",
      },
    },
    create: {
      ownerType: args.ownerType,
      ownerId: args.ownerId,
      kind: args.kind,
      currency: "USD",
      caip2: args.caip2 ?? "",
      hasFloor: args.hasFloor ?? true,
    },
    update: {},
    select: { id: true },
  });
  return row.id;
}

/**
 * A user's account of a given kind.
 *
 * USER_PENDING is CHAIN-SCOPED and the others are not, deliberately:
 *  • USER_AVAILABLE / USER_LOCKED are the unified balance — the product.
 *  • USER_PENDING holds value that is not yet spendable: deposits that have
 *    been seen but have not reached finality on their own chain.
 *    A single un-scoped pending bucket let one chain's reorg reversal consume
 *    another chain's pending funds and silently confiscate them — the global
 *    trial balance stayed at zero, so nothing alarmed. That reasoning is
 *    unchanged and is why the scoping stays.
 *
 * ⚠️ This used to add "and some of it (all Robinhood Chain value, which has a
 * 7-day L1 exit) is held indefinitely". That is no longer true — isFastWithdraw
 * returns true for every chain, so Robinhood deposits are promoted like any
 * other once final. See the docblock on creditDepositPending.
 */
export function userAccount(
  userId: string,
  kind: UserAccountKind,
  chain?: SigmaChain
): Promise<string> {
  if (kind === "USER_PENDING") {
    if (!chain) {
      throw new Error(
        "ledger: USER_PENDING is chain-scoped — pass the chain explicitly"
      );
    }
    return ensureAccount({
      ownerType: "USER",
      ownerId: userId,
      kind,
      caip2: caip2For(chain),
    });
  }
  return ensureAccount({ ownerType: "USER", ownerId: userId, kind });
}

export function platformFeeAccount(key: string): Promise<string> {
  return ensureAccount({
    ownerType: "PLATFORM",
    ownerId: String(feeShardFor(key)),
    kind: "PLATFORM_FEE",
  });
}

/**
 * ⚠️ NO CALLERS, AND PLATFORM_GAS HAS NEVER BEEN POSTED TO. Verified
 * 2026-08-29: repo-wide grep finds PLATFORM_GAS only in this file's union type,
 * in this function, and in the schema enum / 004-multichain-tables.sql — never
 * in a transfer leg.
 *
 * That is not a bookkeeping omission. Users pay their own gas today (see
 * src/lib/gas/policy.ts) and no paymaster is switched on, so there is no
 * sponsored gas going unrecorded. This is forward provisioning.
 *
 * If a paymaster IS turned on, the ledger does not start tracking its spend by
 * itself: gas is paid in a native token, not in the micro-USD unit this ledger
 * keeps, so booking it needs a priced leg against a funding account and a
 * decision about who carries the FX. The existence of this helper and the enum
 * member is not evidence that any of that is wired.
 */
export function platformGasAccount(): Promise<string> {
  return ensureAccount({
    ownerType: "PLATFORM",
    ownerId: "gas",
    kind: "PLATFORM_GAS",
  });
}

/**
 * The contra-account for everything outside this ledger, scoped per chain.
 *
 * Per-chain (rather than one global) so its balance is a direct statement of
 * "how much custody the ledger believes it holds on chain X" — which is
 * precisely what the reconciler compares against the real on-chain totals.
 * A single global account would collapse four independent custody positions
 * into one number and make a per-chain shortfall invisible.
 *
 * hasFloor is FALSE: this account is expected to be deeply negative. Flooring
 * it at zero would reject every deposit after the first withdrawal.
 *
 * ── KNOWN CONTENTION, DELIBERATELY NOT SHARDED ──
 * This is ONE row per chain, and every deposit and withdrawal on that chain
 * takes a FOR NO KEY UPDATE lock on it for the rest of its transaction — the
 * same single-row serialization that FEE_SHARDS above exists to avoid. It is
 * not sharded because the balance of this exact row IS the reconciler's
 * statement of custody on that chain; splitting it across shards means the
 * custody figure becomes a SUM that can be read mid-update and disagree with
 * the on-chain total for reasons that are not a real shortfall.
 *
 * The tradeoff is deliberate at current volume: deposits are human-paced (one
 * per user action), not machine-paced like trade fees. Revisit if per-chain
 * deposit throughput approaches the single-row write ceiling (~hundreds/sec) —
 * the fix then is shard-and-sum with the reconciler reading a snapshot at a
 * fixed txid, not removing the invariant.
 */
export function externalWorldAccount(chain: SigmaChain): Promise<string> {
  const caip2 = caip2For(chain);
  return ensureAccount({
    ownerType: "EXTERNAL",
    ownerId: caip2,
    kind: "EXTERNAL_WORLD",
    caip2,
    hasFloor: false,
  });
}

/* ─────────────────────────────── reads ─────────────────────────────────── */

/** The number the user sees. Spendable only. */
export async function availableBalance(userId: string): Promise<bigint> {
  const row = await prisma.ledgerAccount.findUnique({
    where: {
      ownerType_ownerId_kind_currency_caip2: {
        ownerType: "USER",
        ownerId: userId,
        kind: "USER_AVAILABLE",
        currency: "USD",
        caip2: "",
      },
    },
    select: { balanceMicroUsd: true },
  });
  return row?.balanceMicroUsd ?? 0n;
}

export type UserBalances = {
  available: bigint;
  pending: bigint;
  locked: bigint;
};

/** All three user buckets in one round trip. */
export async function userBalances(userId: string): Promise<UserBalances> {
  const rows = await prisma.ledgerAccount.findMany({
    where: {
      ownerType: "USER",
      ownerId: userId,
      currency: "USD",
      kind: { in: ["USER_AVAILABLE", "USER_PENDING", "USER_LOCKED"] },
    },
    select: { kind: true, balanceMicroUsd: true },
  });
  // PENDING is SUMMED, not picked: it is chain-scoped, so a user has one row
  // per chain they have deposited on. Picking the first would report only one
  // chain's pending value.
  const sum = (k: string) =>
    rows
      .filter((r) => r.kind === k)
      .reduce((a, r) => a + r.balanceMicroUsd, 0n);
  return {
    available: sum("USER_AVAILABLE"),
    pending: sum("USER_PENDING"),
    locked: sum("USER_LOCKED"),
  };
}

/**
 * Summed across shards — never read a single PLATFORM_FEE row and call it the
 * total. FEE_SHARDS is 16, so reading one PLATFORM_FEE row under-reports by up
 * to 16x and looks plausible while doing it. Import this; do not re-derive it.
 *
 * Its caller is the treasury report (src/lib/treasury/report.ts, the BOOKED
 * line). This said "NO CALLERS TODAY" long after the report started calling it.
 *
 * ⚠️ SINCE THE FEE LEG (2026-12-11) THIS IS "BOOKED, NOT COLLECTED". A fee the
 * buy transaction also paid to the fee treasury is posted to PLATFORM_FEE as a
 * DEBIT and a matching CREDIT in the same transfer (settlement.ts
 * releaseLegsFor), so it nets out of this balance. What remains — and keeps
 * growing — is every fee whose USDC still sits in a buyer's own wallet: every
 * cross-chain fee (no leg exists for those yet), every Solana stock fee while
 * the treasury variable is unset or the leg fell back, and all rail fees from
 * before the leg. Collected fees are platformFeeCollectedTotal(), below; the
 * two never overlap.
 */
export async function platformFeeTotal(): Promise<bigint> {
  const rows = await prisma.ledgerAccount.findMany({
    where: { ownerType: "PLATFORM", kind: "PLATFORM_FEE", currency: "USD" },
    select: { balanceMicroUsd: true },
  });
  return rows.reduce((a, r) => a + r.balanceMicroUsd, 0n);
}

/**
 * Rail fees COLLECTED ON CHAIN by their own buy transaction (feeLeg.ts):
 * the sum of the PLATFORM_FEE CREDIT legs that settlement posts beside the
 * booking DEBIT when a fee leg landed. Ledger-derived on purpose — an on-chain
 * read of the treasury would move with every sweep and with any unrelated
 * inflow, and would go null whenever the variable is unset.
 *
 * Only the intent releases that write such a leg are counted, and only while
 * POSTED: a reversed settle's credit is not a collection. Nothing else credits
 * PLATFORM_FEE today; a future write-off or sweep that does must not be
 * mistaken for a collection, which is why the kinds are named here.
 */
export async function platformFeeCollectedTotal(): Promise<bigint> {
  const agg = await prisma.ledgerEntry.aggregate({
    _sum: { amountMicroUsd: true },
    where: {
      direction: "CREDIT",
      account: { ownerType: "PLATFORM", kind: "PLATFORM_FEE", currency: "USD" },
      transfer: {
        status: "POSTED",
        kind: { in: ["INTENT_SETTLE", "INTENT_STRAND", "INTENT_REFUND"] },
      },
    },
  });
  return agg._sum.amountMicroUsd ?? 0n;
}
