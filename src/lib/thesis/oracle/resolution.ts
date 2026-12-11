// Resolving a thesis market off chain: retry with backoff, never void on a bad
// read, escalate to the admin override after the policy's limit (founder
// 2026-12-11; the rule is quoted in ./resolutionPolicy).
//
// Pure: the caller owns the clock, the price sources and where the attempt
// state lives, so the whole ladder is checked without a network or a database.
// The keeper that runs it, and the on-chain admin void-and-refund it escalates
// to, come with the resolution spec and the held-fixes PR.

import { THESIS_RESOLUTION_POLICY, type ThesisResolutionPolicy } from "./resolutionPolicy";
import { thesisOutcome, thesisPriceAt, type Comparator, type ThesisPriceDeps } from "./router";
import type { PriceReading, ThesisAsset } from "./types";

export interface ThesisMarketClock {
  /** When the market opened (ms). Its window decides the retry ladder. */
  opensAtMs: number;
  /** The deadline its price is read for (ms). */
  deadlineMs: number;
}

/** What the caller stores between attempts. */
export interface ResolutionState {
  /** Failed attempts so far. */
  attempts: number;
  lastAttemptAtMs: number | null;
  lastFailure: { code: string; detail: string } | null;
}

export const FRESH_RESOLUTION_STATE: ResolutionState = { attempts: 0, lastAttemptAtMs: null, lastFailure: null };

export type Escalation = {
  reason: "NO_USABLE_PRICE" | "BAD_CONDITION";
  deadlineMs: number;
  escalatedAtMs: number;
  attempts: number;
  lastFailure: { code: string; detail: string } | null;
};

export type ResolutionStep =
  | { kind: "NOT_YET"; deadlineMs: number }
  | { kind: "WAIT"; nextAttemptAtMs: number }
  | { kind: "SETTLE"; side: "YES" | "NO"; reading: PriceReading; attempts: number }
  | { kind: "RETRY"; state: ResolutionState; nextAttemptAtMs: number }
  | { kind: "ESCALATE"; escalation: Escalation };

/** The ladder this market uses: the tight one for time-sensitive windows. */
export function retryDelaysFor(policy: ThesisResolutionPolicy, clock: ThesisMarketClock): readonly number[] {
  const window = clock.deadlineMs - clock.opensAtMs;
  return window <= policy.fastMarketMaxWindowMs ? policy.fastRetryDelaysMs : policy.retryDelaysMs;
}

/** When the next attempt is due: at the deadline first, then after each
 *  failure the ladder's next wait (its last wait repeats). */
export function nextAttemptAtMs(policy: ThesisResolutionPolicy, clock: ThesisMarketClock, state: ResolutionState): number {
  if (state.attempts === 0 || state.lastAttemptAtMs === null) return clock.deadlineMs;
  const ladder = retryDelaysFor(policy, clock);
  const wait = ladder[Math.min(state.attempts - 1, ladder.length - 1)] ?? 0;
  return state.lastAttemptAtMs + wait;
}

/** Decide whether to read now, wait, or hand the market to the admin path. */
export function resolutionDue(
  policy: ThesisResolutionPolicy,
  clock: ThesisMarketClock,
  state: ResolutionState,
  nowMs: number
): Extract<ResolutionStep, { kind: "NOT_YET" | "WAIT" | "ESCALATE" }> | { kind: "ATTEMPT" } {
  if (nowMs < clock.deadlineMs) return { kind: "NOT_YET", deadlineMs: clock.deadlineMs };
  const escalateAt = clock.deadlineMs + policy.escalateAfterMs;
  if (nowMs >= escalateAt) {
    return {
      kind: "ESCALATE",
      escalation: {
        reason: "NO_USABLE_PRICE",
        deadlineMs: clock.deadlineMs,
        escalatedAtMs: nowMs,
        attempts: state.attempts,
        lastFailure: state.lastFailure,
      },
    };
  }
  const next = nextAttemptAtMs(policy, clock, state);
  if (nowMs < next) return { kind: "WAIT", nextAttemptAtMs: Math.min(next, escalateAt) };
  return { kind: "ATTEMPT" };
}

/**
 * One keeper tick for one market. Reads a price only when an attempt is due;
 * settles on the first usable reading; otherwise records the failure and says
 * when to try again. It never voids: past the policy's limit it escalates.
 */
export async function resolveThesisMarket(
  market: { asset: ThesisAsset; clock: ThesisMarketClock; condition: { comparator: Comparator; thresholdUsd: number } },
  state: ResolutionState,
  nowMs: number,
  deps: ThesisPriceDeps,
  policy: ThesisResolutionPolicy = THESIS_RESOLUTION_POLICY
): Promise<ResolutionStep> {
  const due = resolutionDue(policy, market.clock, state, nowMs);
  if (due.kind !== "ATTEMPT") return due;

  const price = await thesisPriceAt(market.asset, market.clock.deadlineMs, nowMs, deps, {
    liveReadToleranceMs: policy.liveReadToleranceMs,
    stockCrossCheckBand: policy.stockCrossCheckBand,
  });
  if (price.ok) {
    const side = thesisOutcome(market.condition, price.reading);
    if (side === null) {
      // A market whose threshold is not a price is a definition bug, not a
      // bad read: retrying cannot fix it, so it goes straight to the admin.
      return {
        kind: "ESCALATE",
        escalation: {
          reason: "BAD_CONDITION",
          deadlineMs: market.clock.deadlineMs,
          escalatedAtMs: nowMs,
          attempts: state.attempts + 1,
          lastFailure: { code: "BAD_THRESHOLD", detail: `Threshold ${market.condition.thresholdUsd} is not a price.` },
        },
      };
    }
    return { kind: "SETTLE", side, reading: price.reading, attempts: state.attempts + 1 };
  }

  const failed: ResolutionState = {
    attempts: state.attempts + 1,
    lastAttemptAtMs: nowMs,
    lastFailure: { code: price.code, detail: price.detail },
  };
  return {
    kind: "RETRY",
    state: failed,
    nextAttemptAtMs: Math.min(nextAttemptAtMs(policy, market.clock, failed), market.clock.deadlineMs + policy.escalateAfterMs),
  };
}
