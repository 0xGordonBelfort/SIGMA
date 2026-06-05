// Degen Mode — the creator-opt-in 24h mechanic.
//
// Lifecycle (see the DegenState enum in schema.prisma):
//   PENDING_MINT → TRADING → BURNING → COMPLETE
//
// This module is the *orchestration + state machine* layer. The three
// on-chain actions it sequences — minting the extra 1B supply,
// running the agent's trades, and burning the agent's leftovers — are
// deliberately NON-EXECUTING STUBS right now (see the `degenSeams`
// object). They advance the state machine so the whole pipeline runs
// end-to-end and is testable, but they do NOT touch the chain, move
// funds, or place any trade.
//
// Two hard prerequisites must land before the seams can be made real,
// and both are intentionally OUT of this file's scope:
//   1. The deployed Anchor `sigma` program must gain a Degen-aware
//      create path (mint 2B instead of 1B and allocate the extra 1B to
//      an agent-controlled account) plus a `burn` instruction. Supply
//      and mint authority are program-controlled — they cannot be
//      changed from this repo.
//   2. A funded custodial agent wallet + an execution service for the
//      24h trading. That carries custody + wash-trading/regulatory
//      exposure and is explicitly on hold pending a separate decision.
//
// Until then: the seams below are the integration points. Each is
// marked with a TODO and returns a `skipped` result.

import type { TokenLaunch } from "@prisma/client";

/** Length of the Degen window. 24h in production; overridable in
 *  non-production via DEGEN_WINDOW_MS so the lifecycle can be tested
 *  without waiting a full day. */
export const DEGEN_WINDOW_MS = 24 * 60 * 60 * 1000;

export function degenWindowMs(): number {
  if (process.env.NODE_ENV !== "production") {
    const raw = process.env.DEGEN_WINDOW_MS;
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n) && n > 0) return n;
  }
  return DEGEN_WINDOW_MS;
}

/** Base token supply every launch mints (1 billion, matching the
 *  on-chain program's default). Degen launches mint this AGAIN. */
export const DEGEN_BASE_SUPPLY = 1_000_000_000n;
/** Extra supply a Degen launch mints on top of the base (→ 2B total),
 *  allocated to the agent. */
export const DEGEN_EXTRA_SUPPLY = 1_000_000_000n;

/** Result of a seam invocation. `skipped: true` means the seam is
 *  still a stub and performed no on-chain work — the state machine
 *  treats that as "advance anyway" so the scaffold runs end-to-end. */
export interface DegenSeamResult {
  ok: boolean;
  skipped: boolean;
  note: string;
}

// ────────────────────────────────────────────────────────────
// INTEGRATION SEAMS — non-executing stubs.
// Replace each body with the real on-chain / agent call once the
// prerequisites above land. Keep the signatures stable so the cron
// orchestration doesn't have to change.
// ────────────────────────────────────────────────────────────

export const degenSeams = {
  /** Mint the extra 1B and allocate it to the agent account.
   *  Prerequisite: Degen-aware `create_*` (or a dedicated
   *  `mint_degen_supply`) instruction on the deployed program. */
  async mintExtraSupply(launch: TokenLaunch): Promise<DegenSeamResult> {
    // TODO: Execute Degen Mode extra-supply mint here.
    //   - call the on-chain program to mint DEGEN_EXTRA_SUPPLY for
    //     launch.mint and route it to the agent-controlled account.
    //   - persist the agent account / tx signature for the burn step.
    return {
      ok: true,
      skipped: true,
      note: `stub: would mint ${DEGEN_EXTRA_SUPPLY} extra supply for ${launch.mint}`,
    };
  },

  /** Run one trading tick for the agent inside the 24h window.
   *  Prerequisite: funded custodial agent wallet + execution service
   *  (ON HOLD — custody + wash-trading review pending). */
  async runAgentTradeTick(launch: TokenLaunch): Promise<DegenSeamResult> {
    // TODO: Execute Degen Mode trading logic here.
    //   - load the agent wallet, read current curve state for
    //     launch.mint, decide buy/sell, sign + send via useSigma's
    //     buy/sell path. DO NOT enable until custody + legal sign-off.
    return {
      ok: true,
      skipped: true,
      note: `stub: would run an agent trade tick for ${launch.mint}`,
    };
  },

  /** Burn whatever supply the agent still holds after the window.
   *  Prerequisite: on-chain `burn` instruction + the agent account
   *  recorded at mint time. */
  async burnAgentRemainder(launch: TokenLaunch): Promise<DegenSeamResult> {
    // TODO: Execute Degen Mode burn here.
    //   - read the agent account's remaining balance for launch.mint
    //     and burn it via the on-chain burn instruction.
    return {
      ok: true,
      skipped: true,
      note: `stub: would burn the agent's remaining ${launch.mint} balance`,
    };
  },
};

// ────────────────────────────────────────────────────────────
// STATE MACHINE — pure planner. Given a row + `now`, decide the
// single next action. The cron applies the resulting patch and calls
// the seam; keeping this pure makes the transitions unit-testable.
// ────────────────────────────────────────────────────────────

export type DegenAction =
  | { type: "noop"; reason: string }
  | { type: "arm-and-mint" } // PENDING_MINT → TRADING (mint seam, arm window)
  | { type: "trade-tick" } //   TRADING (inside window) → run a trade tick
  | { type: "burn" } //         TRADING (window elapsed) → BURNING (burn seam)
  | { type: "finalize" }; //    BURNING → COMPLETE

/** Subset of TokenLaunch the planner needs. */
export interface DegenPlannerRow {
  degenMode: boolean;
  degenState: TokenLaunch["degenState"];
  status: TokenLaunch["status"];
  liveAt: Date | null;
  degenUntil: Date | null;
}

export function planDegenAction(row: DegenPlannerRow, now: number): DegenAction {
  if (!row.degenMode) return { type: "noop", reason: "not a degen launch" };

  switch (row.degenState) {
    case "PENDING_MINT":
      // Wait for the on-chain create to land (indexer flips → LIVE and
      // stamps liveAt) before minting the extra supply + arming the
      // window. The window is anchored to liveAt, not the form submit.
      if (row.status !== "LIVE" || !row.liveAt) {
        return { type: "noop", reason: "awaiting LIVE transition" };
      }
      return { type: "arm-and-mint" };

    case "TRADING":
      if (!row.degenUntil) {
        // Shouldn't happen — TRADING implies the window was armed — but
        // be defensive rather than trade against an unset deadline.
        return { type: "noop", reason: "TRADING without degenUntil" };
      }
      return now >= row.degenUntil.getTime()
        ? { type: "burn" }
        : { type: "trade-tick" };

    case "BURNING":
      return { type: "finalize" };

    default:
      return { type: "noop", reason: `terminal/idle state ${row.degenState}` };
  }
}
