// Big Red — the creator-opt-in, fee-funded buyback.
//
// When a creator enables Big Red they pick a trigger (BigRedMode):
//   TARGET_MCAP — auto-fires ONCE the first time the coin's market cap
//                 reaches bigRedTargetMcapUsd, spending all accumulated
//                 creator fees on a single buyback.
//   MANUAL      — the creator presses Big Red on demand; it buys with
//                 whatever creator fees have accrued so far.
//
// This module is the *decision + seam* layer. The actual buyback —
// pulling the launch's accumulated creator fees and market-buying its
// own token — is a NON-EXECUTING STUB (see `bigRedSeams`). It moves no
// funds and touches no chain.
//
// Hard prerequisite, intentionally OUT of scope here: a mechanism to
// custody + spend a launch's accumulated creator fees programmatically.
// Today those fees are program-controlled; there is no instruction in
// this repo to redirect them into a buy. Until that lands, the seam
// stays a stub and Big Red only *captures the creator's configured
// intent* (persisted on the row) — it does not fire.
//
// Note: this is a creator buying back their OWN coin with their OWN
// disclosed creator fees, surfaced as an explicit, labeled feature —
// not a hidden market-making/volume mechanic.

import type { TokenLaunch } from "@prisma/client";

/** Result of a seam invocation. `skipped: true` means the seam is
 *  still a stub and performed no on-chain work. */
export interface BigRedSeamResult {
  ok: boolean;
  skipped: boolean;
  note: string;
}

// ────────────────────────────────────────────────────────────
// INTEGRATION SEAM — non-executing stub. Replace the body with the
// real fee-pull + market-buy once a custody/spend mechanism for
// accumulated creator fees exists. Keep the signature stable.
// ────────────────────────────────────────────────────────────

export const bigRedSeams = {
  /** Spend the launch's accumulated creator fees on a buyback of its
   *  own token. `reason` records what fired it (target hit vs. manual
   *  press) for observability. */
  async executeBuyback(
    launch: TokenLaunch,
    reason: "target-mcap" | "manual"
  ): Promise<BigRedSeamResult> {
    // TODO: Execute the Big Red buyback here.
    //   - read launch.mint's accumulated creator-fee balance,
    //   - market-buy the token with the full balance via useSigma's buy
    //     path (or a server-side equivalent),
    //   - record the buyback tx. DO NOT enable until a fee custody/spend
    //     mechanism exists.
    return {
      ok: true,
      skipped: true,
      note: `stub: would fire a ${reason} buyback for ${launch.mint}`,
    };
  },
};

// ────────────────────────────────────────────────────────────
// DECISION — pure helper. Given a row + current market cap, decide
// whether a TARGET_MCAP Big Red should fire now. Kept pure so it's
// unit-testable and callable from either the indexer or a cron.
// ────────────────────────────────────────────────────────────

/** Subset of TokenLaunch the target check needs. */
export interface BigRedTargetRow {
  bigRedButton: boolean;
  bigRedMode: TokenLaunch["bigRedMode"];
  bigRedTargetMcapUsd: TokenLaunch["bigRedTargetMcapUsd"];
  /** Set once the buyback has fired, so TARGET_MCAP fires at most once.
   *  (Column not yet added — see hasFired note below.) */
  bigRedFiredAt?: Date | null;
}

/** Should a TARGET_MCAP Big Red fire given the coin's current market
 *  cap? Returns false for MANUAL mode, when off, when already fired, or
 *  when the cap hasn't been reached. `currentMcapUsd` is the live cap
 *  (e.g. TokenLaunch.marketCapUsd as a number).
 *
 *  NOTE: a `bigRedFiredAt` column will be needed to enforce
 *  fire-at-most-once durably; until then callers must guard against
 *  double-firing themselves. Left as a follow-up so we don't add a
 *  column the executor can't yet write. */
export function shouldFireTargetBuyback(
  row: BigRedTargetRow,
  currentMcapUsd: number | null
): boolean {
  if (!row.bigRedButton || row.bigRedMode !== "TARGET_MCAP") return false;
  if (row.bigRedFiredAt) return false;
  if (row.bigRedTargetMcapUsd == null) return false;
  if (currentMcapUsd == null) return false;
  return currentMcapUsd >= Number(row.bigRedTargetMcapUsd);
}
