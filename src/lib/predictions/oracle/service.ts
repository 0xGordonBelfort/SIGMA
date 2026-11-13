// Resolution service — the DB-touching half of the oracle + dispute layer.
//
// Routes stay thin and call in here, so the propose/challenge/finalize
// transitions exist once rather than once per endpoint. The pure decisions
// live in ./policy; this module is what applies them to rows.

import { prisma } from "@/lib/prisma";
import type { MarketOracleSource, PredictionSide, Prisma } from "@prisma/client";
import {
  bondRawFor,
  canPropose,
  disputeWindowSecFor,
  oracleSourceFor,
  settlementGate,
  type SettlementGate,
} from "./policy";
import { resolvePriceMarket } from "./resolvers";

/** Columns every gate/transition needs. One shape so the selects cannot drift
 *  apart between the claim route, the cron and the UI endpoint. */
export const RESOLUTION_SELECT = {
  id: true,
  slug: true,
  // A THESIS market (tokenMint set) has no settlement: no oracle, no
  // proposal, no challenge, no arbitration (founder 2026-10-24). Every
  // resolution path reads this and refuses.
  tokenMint: true,
  question: true,
  status: true,
  engine: true,
  currency: true,
  escrowAddress: true,
  createdById: true,
  resolvesAt: true,
  closesAt: true,
  voided: true,
  winningSide: true,
  poolYesRaw: true,
  poolNoRaw: true,
  volumeUsdc: true,
  pythFeedId: true,
  comparator: true,
  thresholdUsd: true,
  resolutionKind: true,
  oracleSource: true,
  resolutionState: true,
  proposedSide: true,
  proposedVoid: true,
  proposedAt: true,
  proposedById: true,
  proposedSource: true,
  proposedEvidence: true,
  disputeWindowSec: true,
  disputeWindowEndsAt: true,
  disputeBondBps: true,
  creatorBondRaw: true,
  arbitratedAt: true,
  arbitrationNote: true,
} satisfies Prisma.PredictionMarketSelect;

export type ResolutionMarket = Prisma.PredictionMarketGetPayload<{
  select: typeof RESOLUTION_SELECT;
}>;

/**
 * The pot, in the market's own base units.
 *
 * On-chain markets hold real funds in the escrow vault, so the pot is the
 * on-chain pools. Paper markets have no vault; `volumeUsdc` is the DB ledger's
 * play-money total, scaled to micro-USD so a bond computed from it lands in
 * the same units the rest of the ledger uses.
 */
export function potRawFor(m: {
  escrowAddress: string | null;
  poolYesRaw: bigint;
  poolNoRaw: bigint;
  volumeUsdc: Prisma.Decimal;
}): bigint {
  if (m.escrowAddress) return m.poolYesRaw + m.poolNoRaw;
  return BigInt(Math.round(Number(m.volumeUsdc) * 1e6));
}

/** Bond floor in the market's base units.
 *
 *  SOL escrow → 0.01 SOL. USDC escrow and paper → $1 (1e6 base units, and
 *  paper pots are scaled to micro-USD by potRawFor so the same figure is
 *  correct for both). A floor denominated in the wrong unit would be off by
 *  a factor of a thousand, so it is derived from the currency, never
 *  hardcoded once. */
export function bondFloorFor(m: { escrowAddress: string | null; currency: string | null }): bigint {
  if (m.escrowAddress && m.currency === "SOL") return 10_000_000n; // 0.01 SOL in lamports
  return 1_000_000n; // $1 in micro-USD / USDC base units
}

/** The oracle a market uses, computed if it was never stamped.
 *
 *  Falling back to the computation rather than to a permissive default means a
 *  row written before this layer existed still gets the right treatment on
 *  read, instead of silently behaving as if it had no oracle. */
export function sourceFor(m: ResolutionMarket): MarketOracleSource {
  return m.oracleSource ?? oracleSourceFor(m);
}

/** Read the settlement gate for a market, counting open disputes. */
export async function gateFor(marketId: string, nowMs = Date.now()): Promise<SettlementGate> {
  const m = await prisma.predictionMarket.findUnique({
    where: { id: marketId },
    select: { resolutionState: true, disputeWindowEndsAt: true },
  });
  if (!m) return { ok: false, code: "MARKET_NOT_FOUND", message: "Market not found." };
  const openDisputes = await prisma.marketDispute.count({
    where: { marketId, status: "OPEN" },
  });
  return settlementGate({ ...m, openDisputes }, nowMs);
}

/**
 * Settle a PAPER market's bets once it reaches FINAL.
 *
 * The resolution layer only ever wrote the MARKET columns (status,
 * winningSide, voided); the only writers of a bet's WON / LOST / payout were
 * the escrow claim and resolve mirrors. So a paper market that finalized left
 * every bet OPEN — no winner, no realized P&L, nothing for the leaderboards.
 * This is the paper twin of those mirrors, and it runs inside the same
 * transaction as the FINAL write so the two cannot disagree:
 *
 *   void   → every OPEN bet REFUNDED, payout = its stake.
 *   a side → the outcome labelled that side wins: its OPEN bets WON, payout =
 *            shares (the AMM pays $1 a share — shares = stake / price at bet);
 *            every other OPEN bet LOST, payout 0. winningOutcomeId is set.
 *
 * Play money: no balance is credited anywhere (the paper ledger has none);
 * this records the outcome every reader settles from.
 *
 * Escrow markets are skipped — real money settles from the chain through the
 * claim mirror. A side with no matching outcome label (a non-binary market,
 * which the binary resolution layer should never finalize) settles nothing
 * rather than guessing a winner. Only OPEN bets move, so a replay is a no-op.
 */
export async function settlePaperBets(
  tx: Prisma.TransactionClient,
  marketId: string,
  now: Date = new Date()
): Promise<{ settled: boolean; reason?: string }> {
  const m = await tx.predictionMarket.findUnique({
    where: { id: marketId },
    select: {
      escrowAddress: true,
      engine: true,
      resolutionState: true,
      voided: true,
      winningSide: true,
      outcomes: { select: { id: true, label: true } },
    },
  });
  if (!m) return { settled: false, reason: "NOT_FOUND" };
  if (m.escrowAddress !== null || m.engine === "PARIMUTUEL") {
    return { settled: false, reason: "ESCROW_MARKET" };
  }
  if (m.resolutionState !== "FINAL") return { settled: false, reason: "NOT_FINAL" };

  if (m.voided) {
    await tx.$executeRaw`
      UPDATE "PredictionBet"
         SET "status" = 'REFUNDED'::"PredictionBetStatus",
             "payoutUsdc" = "stakeUsdc",
             "settledAt" = ${now}
       WHERE "marketId" = ${marketId} AND "status" = 'OPEN'::"PredictionBetStatus"`;
    return { settled: true };
  }

  const side = m.winningSide;
  const winner = side
    ? m.outcomes.find((o) => o.label.trim().toUpperCase() === side)
    : undefined;
  if (!winner) return { settled: false, reason: "NO_WINNING_OUTCOME" };

  await tx.$executeRaw`
    UPDATE "PredictionBet"
       SET "status" = 'WON'::"PredictionBetStatus",
           "payoutUsdc" = "shares",
           "settledAt" = ${now}
     WHERE "marketId" = ${marketId}
       AND "outcomeId" = ${winner.id}
       AND "status" = 'OPEN'::"PredictionBetStatus"`;
  await tx.predictionBet.updateMany({
    where: { marketId, outcomeId: { not: winner.id }, status: "OPEN" },
    data: { status: "LOST", payoutUsdc: 0, settledAt: now },
  });
  await tx.predictionMarket.update({
    where: { id: marketId },
    data: { winningOutcomeId: winner.id },
  });
  return { settled: true };
}

export type ProposeInput = {
  market: ResolutionMarket;
  side: PredictionSide | null;
  isVoid: boolean;
  /** null for an automated proposal — a resolver computed it, and putting a
   *  user's name on a machine's call would misattribute it. */
  proposedById: string | null;
  source: string;
  evidence: string;
  /** APPROXIMATE readings keep a window even on an AUTOMATED market. */
  forceWindow?: boolean;
  bondRaw?: bigint | null;
  nowMs?: number;
};

/**
 * Record a proposed outcome and open the dispute window.
 *
 * Guarded so a proposal can only land on a market that has none: the update is
 * conditional on resolutionState = UNRESOLVED, so two concurrent proposals
 * cannot both write and the second is told the state moved rather than
 * silently overwriting the first.
 */
export async function proposeOutcome(input: ProposeInput): Promise<
  { ok: true; disputeWindowEndsAt: Date | null; state: "PROPOSED" | "FINAL" } | { ok: false; code: string; message: string }
> {
  const now = input.nowMs ?? Date.now();
  const source = sourceFor(input.market);

  if (input.market.resolutionState !== "UNRESOLVED") {
    return {
      ok: false,
      code: "ALREADY_PROPOSED",
      message: `This market's outcome is already ${input.market.resolutionState.toLowerCase()}.`,
    };
  }
  if (!input.isVoid && !input.side) {
    return { ok: false, code: "NO_OUTCOME", message: "Name an outcome or propose a void." };
  }
  if (now < input.market.resolvesAt.getTime()) {
    return {
      ok: false,
      code: "TOO_EARLY",
      message: "This market has not reached its resolution time yet.",
    };
  }

  // ── ONLY A MARKET THAT WAS ACTUALLY TRADING CAN BE RESOLVED ──
  //
  // A proposal that reaches FINAL writes status = RESOLVED, so without this an
  // admin could propose on a SUGGESTED market — one moderation never approved,
  // that never took a bet — and jump it straight to resolved. Same for a
  // REJECTED one. The cron happens to filter on status, but the propose ROUTE
  // did not, and a guard that lives in only one of the two callers is not a
  // guard. Checked here, where both paths pass through.
  if (input.market.status !== "OPEN" && input.market.status !== "CLOSED") {
    return {
      ok: false,
      code: "NOT_TRADEABLE",
      message: `This market is ${input.market.status.toLowerCase()} and has no outcome to propose.`,
    };
  }

  // AUTOMATED + EXACT → final immediately, no window: there is no human call
  // to dispute. Everything else opens a window.
  const windowSec =
    source === "AUTOMATED" && !input.forceWindow
      ? 0
      : disputeWindowSecFor(source === "AUTOMATED" ? "DISPUTE_ONLY" : source, input.market.disputeWindowSec);
  const endsAt = windowSec > 0 ? new Date(now + windowSec * 1000) : null;
  const state = windowSec > 0 ? "PROPOSED" : "FINAL";

  const res = await prisma.$transaction(async (tx) => {
    const r = await tx.predictionMarket.updateMany({
      // The state guard IS the concurrency control.
      where: { id: input.market.id, resolutionState: "UNRESOLVED" },
      data: {
        oracleSource: source,
        resolutionState: state,
        proposedSide: input.isVoid ? null : input.side,
        proposedVoid: input.isVoid,
        proposedAt: new Date(now),
        proposedById: input.proposedById,
        proposedSource: input.source,
        proposedEvidence: input.evidence,
        disputeWindowSec: windowSec,
        disputeWindowEndsAt: endsAt,
        creatorBondRaw: input.bondRaw ?? undefined,
        // FINAL here means settled — mirror it onto the settlement columns the
        // rest of the app already reads, so a market that finalizes instantly
        // does not need a second pass to look resolved.
        ...(state === "FINAL"
          ? {
              // VOIDS ARE "CANCELLED", NOT "RESOLVED". There is no VOIDED
              // variant in PredictionStatus, and the house convention — stated
              // in the escrow resolve route — is CANCELLED (refunds) plus the
              // `voided` boolean. Writing RESOLVED for a void would make a
              // market voided through the dispute path classify differently from
              // one voided on chain, for the same outcome. Payouts read the
              // boolean so nothing mis-pays, but every status filter in the app
              // would disagree with itself.
              status: input.isVoid ? ("CANCELLED" as const) : ("RESOLVED" as const),
              resolvedAt: new Date(now),
              winningSide: input.isVoid ? null : input.side,
              voided: input.isVoid,
            }
          : {}),
      },
    });
    // An instant FINAL settles a paper market's bets in the same transaction
    // (settlePaperBets skips escrow markets — the chain settles those).
    if (r.count > 0 && state === "FINAL") {
      await settlePaperBets(tx, input.market.id, new Date(now));
    }
    return r;
  });
  if (res.count === 0) {
    return { ok: false, code: "STATE_MOVED", message: "This market's resolution state changed. Reload and try again." };
  }
  return { ok: true, disputeWindowEndsAt: endsAt, state };
}

/**
 * Close an elapsed window that drew no challenge → FINAL.
 *
 * Conditional on there being no OPEN dispute AND on the state still being
 * PROPOSED, both inside the same updateMany, so a challenge landing in the
 * same instant cannot be finalized past. That race is the reason the gate
 * refuses a PROPOSED market whose window has merely elapsed: only this
 * function, having checked for a challenge, may declare it final.
 */
export async function finalizeIfClean(
  marketId: string,
  nowMs = Date.now()
): Promise<{ finalized: boolean; reason?: string }> {
  const open = await prisma.marketDispute.count({ where: { marketId, status: "OPEN" } });
  if (open > 0) return { finalized: false, reason: "DISPUTE_OPEN" };

  const m = await prisma.predictionMarket.findUnique({
    where: { id: marketId },
    select: { proposedSide: true, proposedVoid: true },
  });
  if (!m) return { finalized: false, reason: "NOT_FOUND" };

  const res = await prisma.$transaction(async (tx) => {
    const r = await tx.predictionMarket.updateMany({
      where: {
        id: marketId,
        resolutionState: "PROPOSED",
        disputeWindowEndsAt: { lte: new Date(nowMs) },
        // Never finalize an on-chain escrow market from the DB: its outcome
        // is set by the chain and mirrored by /api/predictions/escrow/resolve.
        escrowAddress: null,
      },
      data: {
        resolutionState: "FINAL",
        // CANCELLED for a void — see proposeOutcome above.
        status: m.proposedVoid ? "CANCELLED" : "RESOLVED",
        resolvedAt: new Date(nowMs),
        winningSide: m.proposedVoid ? null : m.proposedSide,
        voided: m.proposedVoid,
      },
    });
    // Settle a paper market's bets with the FINAL write (no-op for escrow).
    if (r.count > 0) await settlePaperBets(tx, marketId, new Date(nowMs));
    return r;
  });
  return res.count > 0 ? { finalized: true } : { finalized: false, reason: "NOT_ELIGIBLE" };
}

/**
 * Run the automated resolver for one market.
 *
 * Only ever proposes what a source actually returned. Every refusal path
 * leaves the market untouched, which lets the human path pick it up with a
 * dispute window rather than settling on a number nobody read.
 */
export async function runAutomatedResolver(
  market: ResolutionMarket,
  nowMs = Date.now()
): Promise<{ proposed: boolean; code: string; detail?: string }> {
  if (market.tokenMint) return { proposed: false, code: "THESIS_MARKET" };
  const source = sourceFor(market);
  if (source !== "AUTOMATED") return { proposed: false, code: "NOT_AUTOMATED" };
  if (market.resolutionState !== "UNRESOLVED") return { proposed: false, code: "ALREADY_PROPOSED" };
  if (nowMs < market.resolvesAt.getTime()) return { proposed: false, code: "TOO_EARLY" };
  if (!market.pythFeedId || !market.comparator || market.thresholdUsd === null) {
    return { proposed: false, code: "INCOMPLETE_SPEC" };
  }

  const result = await resolvePriceMarket({
    pythFeedId: market.pythFeedId,
    comparator: market.comparator,
    thresholdUsd: Number(market.thresholdUsd),
    resolvesAtMs: market.resolvesAt.getTime(),
    nowMs,
  });
  if (!result.ok) return { proposed: false, code: result.code, detail: result.detail };

  const proposal = await proposeOutcome({
    market,
    side: result.outcome.side,
    isVoid: false,
    proposedById: null,
    source: result.outcome.source,
    evidence: result.outcome.evidence,
    // An APPROXIMATE reading keeps its window even though the oracle is
    // AUTOMATED — see the resolvers header.
    forceWindow: result.outcome.confidence === "APPROXIMATE",
    nowMs,
  });
  if (!proposal.ok) return { proposed: false, code: proposal.code, detail: proposal.message };
  return { proposed: true, code: proposal.state, detail: result.outcome.evidence };
}

/** Permission + bond check for a manual proposal. */
export async function canUserPropose(args: {
  market: ResolutionMarket;
  userId: string;
  isAdmin: boolean;
  bondRaw: bigint | null;
  /** Void proposals are the only kind the AUTOMATED stall path admits. */
  isVoid?: boolean;
  nowMs?: number;
}) {
  const source = sourceFor(args.market);
  const nowMs = args.nowMs ?? Date.now();

  // ── AN EMPTY POT NEEDS NO BOND, AND DEMANDING ONE IS A DEAD END ──
  //
  // The bond is a share of the pot, so a market nobody has bet on computes a
  // bond of ZERO — and `hasBond: 0n > 0n` is false, so a BONDED_CREATOR
  // market with no bets refused its own creator with "this requires a bond"
  // that they could never satisfy, permanently.
  //
  // Requiring one there is also incoherent on its own terms: the bond exists
  // because naming the winning side of a pot you are betting in is worth
  // money. With no pot there is nothing to win by lying and nothing to slash,
  // so the honest answer is that no stake is needed.
  const potIsEmpty = potRawFor(args.market) <= 0n;

  return canPropose({
    source,
    isCreator: args.market.createdById === args.userId,
    isAdmin: args.isAdmin,
    hasBond: potIsEmpty || (args.bondRaw ?? 0n) > 0n,
    isVoid: args.isVoid,
    // The stall void is a DB write; an on-chain market must settle on chain.
    isOnChain: args.market.escrowAddress !== null || args.market.engine === "PARIMUTUEL",
    // Only an UNRESOLVED market can be stalled; past its resolution time the
    // gap is how long the automated resolver has failed to produce an answer.
    stalledMs:
      args.market.resolutionState === "UNRESOLVED"
        ? Math.max(0, nowMs - args.market.resolvesAt.getTime())
        : undefined,
  });
}

/** The bond a challenger must post on this market. */
export function requiredBondFor(m: ResolutionMarket): bigint {
  return bondRawFor(potRawFor(m), m.disputeBondBps, bondFloorFor(m));
}
