// NOTE: deliberately NOT `import "server-only"`: the rails, the settlement and the
// deposit books use this, and the plain Node sidecars in scripts/ load all three.

// Sigma's fee, taken in the same transaction as the trade it is the fee for.
//
// ══════════════════════════════════════════════════════════════════════════
//  WHAT THIS REPLACES
// ══════════════════════════════════════════════════════════════════════════
// The fee on a coin or stock that did not launch here was written down and never
// collected: a purchase moved only the order, and the fee's dollars stayed in the
// buyer's own wallet. Founder, 2026-12-30: "the fee must move in the same
// transaction as the trade and land in the Sigma treasury immediately, not sit as
// a database IOU".
//
// Everything Sigma trades for its users on Solana is put together here before they
// sign it, so the fee is simply one more USDC transfer at the end of it: out of the
// user's account into the treasury's. All of the transaction happens or none of it,
// so nobody is charged for a trade that did not go through.
//
// ── ONE TRANSFER, TO THE TREASURY ──
// A quarter of the fee belongs to the person who brought the trader in. It is not
// paid from here: it is written on the order (tradeFee.ts) and claimed with the rest
// of their rewards. A second transfer would put an account of somebody else's into
// this person's trade, and its owner could stop the trade by closing it.
//
// ── IT NEVER STOPS A TRADE ──
// No treasury named, an account that is not there, a transaction that would be too
// long: the trade goes ahead without the transfer and the fee is written down as it
// was before. The order says which of the two happened and why (FeeLegRecord), and
// every book goes by that, never by a setting that may have changed since.

import { PublicKey, type TransactionInstruction } from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { RouteWouldFailError } from "@/lib/execution/solana/spendBound";
import { InsufficientSellBalanceError, UnsafeRouteError } from "@/lib/execution/types";
import { assetFor, rawToMicroUsd } from "@/lib/ledger/assets";

/* ──────────────────────────── the transfers ───────────────────────────── */

/** Why a fee was written down and not collected. Kept on the order. */
const BOOKED_REASONS = [
  /** The setting is no public key. */
  "treasury_invalid",
  /** It names another treasury of Sigma's, or a user's wallet. */
  "treasury_forbidden",
  /** The treasury has no USDC account, or that account cannot take any. */
  "treasury_account_missing",
  /** One of the checks before could not be answered. */
  "checks_unavailable",
  /** A money watcher of an older version is running, and would charge the fee on
   *  a sale a second time. */
  "watcher_not_ready",
  /** The buyer is the treasury. */
  "payer_is_treasury",
  /** Their dollars on Solana cover the order and not the fee: the rest of their
   *  balance is on another network. */
  "payer_short_of_fee",
  /** The transaction would not fit into one packet any more. */
  "too_long",
  /** It went through without the transfer, and not with it. */
  "failed_with_it",
  /** Somebody else finishes these bytes (Jupiter where it pays the network,
   *  deBridge), and nothing can be added to them. */
  "bytes_not_ours",
] as const;
export type FeeLegBookedReason = (typeof BOOKED_REASONS)[number];

/** What a rail is asked to put into the transaction. */
export type FeeLegRequest = {
  /** The fee, in raw USDC (six decimals: its micro-dollars). */
  raw: bigint;
  treasury: PublicKey;
};

/** The transfer itself, ready to be put at the end of a transaction. */
export type FeeLeg = {
  raw: bigint;
  instructions: TransactionInstruction[];
  treasuryAccount: PublicKey;
};

/** USDC on Solana, by the ledger's own registry: the only coin a fee is paid in. */
export const feeMint = (): PublicKey => new PublicKey(assetFor("solana").address);

/** Somebody's USDC account. A treasury may be a vault, whose address is no wallet's. */
export const usdcAccountOf = (wallet: PublicKey): PublicKey =>
  getAssociatedTokenAddressSync(feeMint(), wallet, true, TOKEN_PROGRAM_ID);

/**
 * One USDC transfer out of the payer's own account.
 *
 * TransferChecked: the coin and its decimals stand in the instruction and the token
 * program checks both again, so it can move no other coin and no other power of ten.
 */
export function feeLeg(payer: PublicKey, { raw, treasury }: FeeLegRequest): FeeLeg {
  if (raw <= 0n) throw new Error(`fee leg: a fee of ${raw}`);
  const { decimals } = assetFor("solana");
  const treasuryAccount = usdcAccountOf(treasury);
  return {
    raw,
    instructions: [
      createTransferCheckedInstruction(
        usdcAccountOf(payer), feeMint(), treasuryAccount, payer, raw, decimals, [], TOKEN_PROGRAM_ID
      ),
    ],
    treasuryAccount,
  };
}

/** Is this a USDC account that can take a transfer right now?
 *  Layout: mint 0..32, owner 32..64, amount 64..72, state at 108 (1: open, 2: frozen). */
export function takesUsdc(
  account: { owner: PublicKey; data: Buffer | Uint8Array } | null,
  wallet: PublicKey
): boolean {
  if (!account || !account.owner.equals(TOKEN_PROGRAM_ID) || account.data.length < 165) return false;
  const data = Buffer.from(account.data);
  return (
    data.subarray(0, 32).equals(feeMint().toBuffer()) &&
    data.subarray(32, 64).equals(wallet.toBuffer()) &&
    data[108] === 1
  );
}

/* ─────────────────────── with the trade, or without ─────────────────────── */

/** What became of the fee a rail was asked to take along. */
export type FeeOutcome = { carried: FeeLeg } | { booked: FeeLegBookedReason };

/**
 * Build a transaction with the fee in it, and without it when it is the fee that
 * stands in the way.
 *
 * `attempt` builds, runs and checks one version, and throws when it is no good.
 * A price that has moved, a wallet without SOL or a node that does not answer has
 * nothing to do with the fee: that is thrown on, as it always was.
 */
export async function withFee<T>(
  payer: PublicKey,
  asked: FeeLegRequest | undefined,
  attempt: (fee: FeeLeg | null) => Promise<T>
): Promise<{ built: T; fee: FeeOutcome | null }> {
  if (!asked) return { built: await attempt(null), fee: null };
  let booked: FeeLegBookedReason = "payer_is_treasury";
  if (!payer.equals(asked.treasury)) {
    const leg = feeLeg(payer, asked);
    try {
      return { built: await attempt(leg), fee: { carried: leg } };
    } catch (e) {
      const reason = blameOnFee(e);
      if (!reason) throw e;
      booked = reason;
    }
  }
  return { built: await attempt(null), fee: { booked } };
}

function blameOnFee(e: unknown): FeeLegBookedReason | null {
  // Thrown again, in so many words, when the order alone is too much as well.
  if (e instanceof InsufficientSellBalanceError) return "payer_short_of_fee";
  if (e instanceof RouteWouldFailError) return e.why === "other" ? "failed_with_it" : null;
  if (e instanceof UnsafeRouteError) return /too long/.test(e.message) ? "too_long" : "failed_with_it";
  return null;
}

/* ─────────────────────────── what the order says ─────────────────────────── */

/**
 * Whether the fee left with the trade, kept on the order (`quote.feeLeg`) from
 * before anybody could sign it.
 *
 * The same order is settled by whoever gets to it first: the request that sent it,
 * the next page that asks, a watcher with settings of its own. All of them go by
 * this, so a changed setting can never turn a collected fee into an open one.
 */
export type FeeLegRecord =
  /** `raw`: USDC, as digits. JSON has no large whole numbers. */
  | { v: 1; status: "embedded"; raw: string; treasuryAccount: string }
  | { v: 1; status: "booked"; raw: string; reason: FeeLegBookedReason };

export function feeLegRecord(outcome: FeeOutcome, raw: bigint): FeeLegRecord {
  return "booked" in outcome
    ? { v: 1, status: "booked", raw: raw.toString(), reason: outcome.booked }
    : {
        v: 1,
        status: "embedded",
        raw: outcome.carried.raw.toString(),
        treasuryAccount: outcome.carried.treasuryAccount.toBase58(),
      };
}

const DIGITS = /^[0-9]{1,20}$/;

/** The record of an order, or null when it has none that can be read: such an order
 *  is settled as one whose fee was only written down. */
export function feeLegRecordOf(quote: unknown): FeeLegRecord | null {
  const r = (quote as { feeLeg?: Record<string, unknown> | null } | null)?.feeLeg;
  if (!r || typeof r !== "object" || r.v !== 1 || typeof r.raw !== "string" || !DIGITS.test(r.raw)) return null;
  const { raw } = r;
  if (r.status === "booked") {
    const reason = BOOKED_REASONS.find((known) => known === r.reason);
    return reason ? { v: 1, status: "booked", raw, reason } : null;
  }
  return r.status === "embedded" && typeof r.treasuryAccount === "string"
    ? { v: 1, status: "embedded", raw, treasuryAccount: r.treasuryAccount }
    : null;
}

/**
 * The fee that leaves the wallet with this order, in micro-dollars, or 0 when its fee
 * was only written down.
 *
 * A record that does not say what the order says about its own fee is not believed.
 */
export function collectedFee(order: { quote: unknown; feeMicroUsd?: bigint | null }): bigint {
  const r = feeLegRecordOf(order.quote);
  if (r?.status !== "embedded") return 0n;
  const microUsd = rawToMicroUsd(BigInt(r.raw), assetFor("solana").decimals);
  return microUsd === (order.feeMicroUsd ?? 0n) ? microUsd : 0n;
}

/* ───────────────────────── an older watcher at work ───────────────────────── */

/** A money watcher that knows all this says so in the lease it renews. One that
 *  does not would take the fee out of a sale's dollars again. */
const KNOWS_FEE_LEGS = "feeleg1:";
export const watcherHolder = (processId: string): string => `${KNOWS_FEE_LEGS}${processId}`;
export const everyWatcherKnows = (holders: readonly string[]): boolean =>
  holders.every((h) => h.startsWith(KNOWS_FEE_LEGS));
