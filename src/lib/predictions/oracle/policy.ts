// Oracle + dispute POLICY — the pure decisions, in one place.
//
// Pure on purpose: no Prisma, no fetch, no Date.now() reading itself. Every
// function takes what it needs and returns a decision, which is what makes the
// settlement gate testable without a database and without a clock.
//
// ── THE TWO LAYERS, AND WHY THEY ARE NOT THE SAME THING ──
//
// The ORACLE decides the initial outcome. The DISPUTE WINDOW is the backstop
// for what the oracle cannot cover. They stack; picking one instead of the
// other is how the hole this closes was opened.
//
//   AUTOMATED       machine-checkable. A price feed decides. The creator is
//                   not the oracle at all and cannot propose. No window,
//                   because there is no human call to dispute.
//   DISPUTE_ONLY    not machine-checkable. The window plus arbitration IS the
//                   protection, so the window is mandatory and non-zero.
//   BONDED_CREATOR  the creator may propose, against a bond that is slashed
//                   if overturned. This is what replaces the unbonded creator.
//
// ── WHAT WAS ACTUALLY WRONG ──
// programs/prediction-escrow/src/lib.rs sets `market.resolver = creator` at
// create_market, and `resolve` for Host/Community takes a caller-supplied
// `host_outcome`. So the creator alone named the winning side with nothing at
// stake: bet heavily, resolve their own way, take the pot minus fees.

import type { MarketOracleSource, MarketResolutionState } from "@prisma/client";

/** 4 hours — the default window for a call a human made. */
export const DISPUTE_WINDOW_DEFAULT_SEC = 4 * 3600;
/** 8 hours — the ceiling. Past this a market is unsettled long enough that the
 *  freeze is its own problem. */
export const DISPUTE_WINDOW_MAX_SEC = 8 * 3600;
/** 15 minutes — the floor for any window that exists at all. Short enough for
 *  a fast market, long enough that "nobody was awake" is not a strategy. */
export const DISPUTE_WINDOW_MIN_SEC = 15 * 60;

/** 24 hours past resolvesAt with no outcome — the point at which an AUTOMATED
 *  market whose resolver keeps refusing is treated as stalled, and moderation
 *  may propose a VOID (with a dispute window) so stakes are not stuck. Long
 *  enough that a delayed or skipped cron run, or a feed blip, never triggers
 *  it; see canPropose. */
export const AUTOMATED_STALL_MS = 24 * 3600 * 1000;

/** Challenger bond as a share of the pot. 1000 = 10%. */
export const DISPUTE_BOND_BPS_DEFAULT = 1000;
/** The reward a CORRECT challenger takes on top of their returned bond, as a
 *  share of their own bond. 5000 = 50%. Funded from the proposer's bond, so it
 *  can never exceed what was actually put up — see disputeSettlement. */
export const DISPUTE_REWARD_BPS = 5000;

/**
 * Which oracle a market gets.
 *
 * AUTOMATED requires a COMPLETE machine-checkable spec. A partial one — a feed
 * id with no threshold, a threshold with no comparator — is not "automated
 * enough": it would route to a resolver that cannot compute an answer, and the
 * market would sit unresolved while the UI claimed a feed was deciding it.
 * Fail toward the layer that has a human backstop, never toward the one that
 * does not.
 */
export function oracleSourceFor(m: {
  pythFeedId?: string | null;
  comparator?: string | null;
  thresholdUsd?: unknown;
  resolutionKind?: string | null;
  escrowAddress?: string | null;
}): MarketOracleSource {
  const machineCheckable =
    !!m.pythFeedId &&
    !!m.comparator &&
    m.thresholdUsd !== null &&
    m.thresholdUsd !== undefined;
  if (machineCheckable) return "AUTOMATED";

  // Real money on the line and no automation → the proposer posts a bond.
  // An on-chain market has an escrow holding actual funds; a paper market
  // does not, and demanding a bond to settle play money would be theatre.
  if (m.escrowAddress) return "BONDED_CREATOR";
  return "DISPUTE_ONLY";
}

/**
 * How long the window runs.
 *
 * AUTOMATED gets ZERO, and that is the point rather than an omission: a Pyth
 * read is trustless and permissionless, the on-chain `resolve` for such a
 * market can be called by anyone, and a DB window over it would freeze nothing
 * while desyncing the mirror from the chain.
 *
 * Everything else gets a real window. It is NOT scaled down for short markets:
 * the window exists to give a HUMAN time to notice a bad call, and how long
 * the market ran has no bearing on how long that takes. Short markets are
 * overwhelmingly price markets, which are AUTOMATED and take no window at all,
 * so this does not put four hours on top of a five-minute crypto micro.
 */
export function disputeWindowSecFor(
  source: MarketOracleSource,
  override?: number | null
): number {
  if (source === "AUTOMATED") return 0;
  const raw = override ?? DISPUTE_WINDOW_DEFAULT_SEC;
  return Math.min(
    DISPUTE_WINDOW_MAX_SEC,
    Math.max(DISPUTE_WINDOW_MIN_SEC, Math.round(raw))
  );
}

/**
 * The challenger's bond, in the market's own base units.
 *
 * Proportional to the pot so a challenge on a large market costs
 * proportionally, with a floor so a challenge on a tiny pot still costs
 * something. Returns 0n only for an empty pot, which the caller must refuse —
 * `MarketDispute_bond_positive_ck` will reject a zero bond at the database.
 */
export function bondRawFor(potRaw: bigint, bps: number, floorRaw: bigint): bigint {
  if (potRaw <= 0n) return 0n;
  const proportional = (potRaw * BigInt(Math.max(0, Math.round(bps)))) / 10_000n;
  return proportional > floorRaw ? proportional : floorRaw;
}

/**
 * What a ruling pays the challenger, in base units.
 *
 * UPHELD   — bond back, plus a reward slice CAPPED BY THE PROPOSER'S BOND.
 *            The cap is the honest part: the reward has to come from
 *            somewhere, and the only money staked against a wrong call is the
 *            proposer's. With no proposer bond (DISPUTE_ONLY) the challenger
 *            gets their bond back and nothing more, because there is nothing
 *            to take. Paying a reward out of the pot would take it from the
 *            winning bettors, who did nothing wrong.
 * REJECTED  — nothing. The bond is forfeited; this is what stops a challenge
 *            being a free option for every losing bettor.
 * WITHDRAWN — bond back. A challenge nobody had to defend should not cost.
 */
export function disputeSettlement(args: {
  status: "UPHELD" | "REJECTED" | "WITHDRAWN";
  bondRaw: bigint;
  proposerBondRaw: bigint | null;
}): { payoutRaw: bigint; proposerSlashedRaw: bigint } {
  const { status, bondRaw } = args;
  if (status === "REJECTED") return { payoutRaw: 0n, proposerSlashedRaw: 0n };
  if (status === "WITHDRAWN") return { payoutRaw: bondRaw, proposerSlashedRaw: 0n };

  const wanted = (bondRaw * BigInt(DISPUTE_REWARD_BPS)) / 10_000n;
  const available = args.proposerBondRaw ?? 0n;
  const reward = wanted < available ? wanted : available;
  return { payoutRaw: bondRaw + reward, proposerSlashedRaw: reward };
}

/** States in which the outcome is settled for good. */
export function isFinal(state: MarketResolutionState): boolean {
  return state === "FINAL";
}

export type SettlementGate =
  | { ok: true }
  | { ok: false; code: string; message: string; retryAtMs?: number };

/**
 * THE SETTLEMENT GATE. Every payout path calls this and none may re-derive it.
 *
 * Returns ok only when the outcome is FINAL. Everything else — no proposal, a
 * running window, an open dispute, a case in arbitration — refuses, and says
 * which so the UI can show a countdown instead of a dead button.
 *
 * ⚠️ ON-CHAIN MARKETS: THE REAL ENFORCEMENT IS THE RESOLVE TRANSACTION.
 * `claim` in the program requires only MarketStatus::Resolved, and only
 * `resolve` sets that — so the freeze is program-enforced when the platform
 * withholds `resolve` while this gate is shut, with no change to the Market
 * account layout. This function ALSO guards the claim mirror, which is
 * belt-and-braces rather than the primary control: the mirror runs after the
 * chain has already paid, so it can only refuse to RECORD a payout, never
 * prevent one. Both are wired; only the first actually stops money.
 */
export function settlementGate(
  m: {
    resolutionState: MarketResolutionState;
    disputeWindowEndsAt: Date | null;
    openDisputes?: number;
  },
  nowMs: number
): SettlementGate {
  if (m.resolutionState === "FINAL") {
    // A FINAL market with an open dispute row is a contradiction — arbitration
    // sets both or neither. Refuse rather than pay against an inconsistency.
    if ((m.openDisputes ?? 0) > 0) {
      return {
        ok: false,
        code: "DISPUTE_OPEN",
        message: "This market is settled but still carries an open challenge. Payouts are held until it is ruled on.",
      };
    }
    return { ok: true };
  }

  switch (m.resolutionState) {
    case "UNRESOLVED":
      return {
        ok: false,
        code: "NOT_PROPOSED",
        message: "No outcome has been proposed for this market yet.",
      };
    case "PROPOSED": {
      const endsMs = m.disputeWindowEndsAt?.getTime() ?? null;
      // A PROPOSED market with no window end is malformed. Fail closed: the
      // alternative is treating "we lost the deadline" as "the window passed".
      if (endsMs === null) {
        return {
          ok: false,
          code: "WINDOW_UNKNOWN",
          message: "The challenge window for this market is not recorded. Payouts are held.",
        };
      }
      if (nowMs < endsMs) {
        return {
          ok: false,
          code: "WINDOW_OPEN",
          message: "The challenge window is still open. Payouts unlock when it closes.",
          retryAtMs: endsMs,
        };
      }
      // Window elapsed but nothing has finalized it yet. Still not payable —
      // the finalize step is what checks for a late challenge and moves the
      // market to FINAL, and short-circuiting it here would race that check.
      return {
        ok: false,
        code: "AWAITING_FINALIZE",
        message: "The challenge window has closed and this market is being finalized.",
        retryAtMs: endsMs,
      };
    }
    case "DISPUTED":
      return {
        ok: false,
        code: "DISPUTE_OPEN",
        message: "This market's outcome has been challenged. Payouts are frozen until it is ruled on.",
      };
    case "ARBITRATION":
      return {
        ok: false,
        code: "IN_ARBITRATION",
        message: "This market's outcome is in arbitration. Payouts are frozen until a ruling lands.",
      };
    default: {
      // Exhaustiveness: a new state must decide its own payability rather than
      // inheriting a permissive default.
      const never: never = m.resolutionState;
      return { ok: false, code: "UNKNOWN_STATE", message: `Unhandled state ${String(never)}.` };
    }
  }
}

/**
 * May this user propose an outcome?
 *
 * THE CREATOR-AS-ORACLE ELIMINATION, in one function.
 *   AUTOMATED       — nobody names a side. Not the creator, not an admin.
 *                     The resolver computes it or it does not get proposed.
 *                     The one exception is a VOID by an admin once the
 *                     resolver has stalled past AUTOMATED_STALL_MS.
 *   BONDED_CREATOR  — the creator, and only against a bond.
 *   DISPUTE_ONLY    — a moderator. Not the creator: with no bond posted there
 *                     is nothing to take off them, which is the exact hole
 *                     being closed.
 */
export function canPropose(args: {
  source: MarketOracleSource;
  isCreator: boolean;
  isAdmin: boolean;
  hasBond: boolean;
  /** Is the proposal a VOID? Only consulted on the AUTOMATED stall path. */
  isVoid?: boolean;
  /** How long the market has sat past its resolution time with no outcome.
   *  Omitted = unknown, which never opens the stall path. */
  stalledMs?: number;
  /** Does the market settle on chain (escrow PDA or PARIMUTUEL engine)?
   *  Omitted = unknown, which is treated as on-chain: the stall void is a DB
   *  write, so it only opens when the caller says the DB is the ledger. */
  isOnChain?: boolean;
}): { ok: true } | { ok: false; code: string; message: string } {
  switch (args.source) {
    case "AUTOMATED":
      // ── THE STALL VOID: an AUTOMATED market must not be a dead end ──
      //
      // The resolver can refuse forever: no exact source configured (BTC has
      // no fallback), or the one cron run inside the approximate tolerance
      // was missed (READING_OUT_OF_WINDOW on every later run). With nobody
      // allowed to propose, those markets could never void or finalize and
      // every stake sat behind a shut claim gate with no settlement path.
      //
      // The way out is narrow on purpose: an ADMIN may propose a VOID — never
      // a side — and only once the market has been stalled past
      // AUTOMATED_STALL_MS. A void refunds every bettor, so it cannot be used
      // to pick a winner, and the trust claim ("no one names the outcome by
      // hand") still holds. The caller must open a dispute window on it.
      //
      // NEVER FOR AN ON-CHAIN MARKET. An escrow market's DB row stays
      // UNRESOLVED until the chain's resolve is mirrored, so it "stalls" any
      // time nobody cranks the permissionless resolve. A DB void there would
      // finalize CANCELLED while the Market PDA is still Open — the DB
      // leading the chain — and every claim_refund the UI then offers fails.
      // An on-chain market's way out of a stall is cranking the chain's own
      // resolve/void, not a DB write.
      if (args.isOnChain !== false && args.isAdmin && args.isVoid === true) {
        return {
          ok: false,
          code: "AUTOMATED_ONLY",
          message:
            "This market settles on chain. A stalled on-chain market is resolved or voided by its on-chain instruction, not by moderation.",
        };
      }
      if (
        args.isAdmin &&
        args.isVoid === true &&
        args.stalledMs !== undefined &&
        args.stalledMs >= AUTOMATED_STALL_MS
      ) {
        return { ok: true };
      }
      if (args.isAdmin && args.isVoid === true) {
        return {
          ok: false,
          code: "AUTOMATED_ONLY",
          message: `This market resolves from a data feed. Moderation can void it only after it has gone ${AUTOMATED_STALL_MS / 3_600_000} hours past its resolution time without an outcome.`,
        };
      }
      return {
        ok: false,
        code: "AUTOMATED_ONLY",
        message:
          "This market resolves from a data feed. No one can propose its outcome by hand — that is what makes it trustless.",
      };
    case "BONDED_CREATOR":
      if (!args.isCreator && !args.isAdmin) {
        return { ok: false, code: "NOT_PROPOSER", message: "Only the market's creator can propose its outcome." };
      }
      if (args.isCreator && !args.hasBond) {
        return {
          ok: false,
          code: "BOND_REQUIRED",
          message:
            "Proposing an outcome on this market requires a bond. It comes back if the call stands, and is slashed if it is overturned.",
        };
      }
      return { ok: true };
    case "DISPUTE_ONLY":
      if (!args.isAdmin) {
        return {
          ok: false,
          code: "NOT_PROPOSER",
          message:
            "This market has no automated source and no creator bond, so its outcome is proposed by moderation and then open to challenge.",
        };
      }
      return { ok: true };
  }
}
