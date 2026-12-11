// Resolving a thesis market: the keeper's ladder, as a pure function of the
// market's creation time, its deadline and the clock (THESIS-RESOLUTION-SPEC
// "Retry schedule"; decisions 1, 2 and 15 as accepted on 2026-12-11).
//
// - It never voids. An unusable print moves the anchor to the next rung; a
//   failed delivery retries on the ladder with the same evidence.
// - At T + 24 h it escalates ONCE (alert, and the keeper builds the unsigned
//   admin void for the founder to sign) and keeps trying every hour: valid
//   evidence still settles until the admin acts.
// - The caller stores the state and owns the clock, the sources and the
//   on-chain calls (advance_anchor, resolve), which come with the program
//   change; this decides what is due.

import { THESIS_RESOLUTION_POLICY, type ThesisResolutionPolicy } from "./resolutionPolicy";
import { thesisOutcome, thesisPriceAt, type Comparator, type ThesisSettlementDeps } from "./router";
import type { PriceReading, ThesisAsset } from "./types";

export interface ThesisMarketClock {
  /** When the market was created (ms): its window decides short or standard. */
  createdAtMs: number;
  /** T, the deadline (ms). */
  deadlineMs: number;
}

export interface ResolutionState {
  /** The instant the evidence must cross: T until an unusable print moves it. */
  anchorMs: number;
  /** Failed attempts so far. */
  attempts: number;
  lastAttemptAtMs: number | null;
  /** The previous tick: each alert fires once, when the clock passes it. */
  lastTickMs: number | null;
  escalatedAtMs: number | null;
  lastFailure: { code: string; detail: string } | null;
}

export function freshResolutionState(clock: ThesisMarketClock): ResolutionState {
  return { anchorMs: clock.deadlineMs, attempts: 0, lastAttemptAtMs: null, lastTickMs: null, escalatedAtMs: null, lastFailure: null };
}

export function isShortMarket(policy: ThesisResolutionPolicy, clock: ThesisMarketClock): boolean {
  return clock.deadlineMs - clock.createdAtMs <= policy.shortMarketMaxWindowMs;
}

/** The first rung strictly after `afterMs`: T, the listed retries, then one
 *  every `hourlyEveryMs` for as long as the market stays Open. */
export function nextRungAfterMs(policy: ThesisResolutionPolicy, clock: ThesisMarketClock, afterMs: number): number {
  const T = clock.deadlineMs;
  if (afterMs < T) return T;
  const listed = isShortMarket(policy, clock) ? policy.shortRetryRungsMs : policy.standardRetryRungsMs;
  for (const off of listed) if (T + off > afterMs) return T + off;
  const last = T + (listed[listed.length - 1] ?? 0);
  return last + (Math.floor((afterMs - last) / policy.hourlyEveryMs) + 1) * policy.hourlyEveryMs;
}

/** When the next attempt is due: from each anchor, a poll every few seconds
 *  until the next rung (Hermes 404s a too-recent second); after that, each rung. */
export function nextAttemptAtMs(policy: ThesisResolutionPolicy, clock: ThesisMarketClock, state: ResolutionState): number {
  if (state.lastAttemptAtMs === null || state.lastAttemptAtMs < state.anchorMs) return state.anchorMs;
  const pollWindowEnd = nextRungAfterMs(policy, clock, state.anchorMs);
  const poll = state.lastAttemptAtMs + policy.anchorPollMs;
  if (poll < pollWindowEnd) return poll;
  return nextRungAfterMs(policy, clock, state.lastAttemptAtMs);
}

/** Codes that mean "something is wrong", not "the price is not there yet":
 *  they alert at once and the ladder carries on. */
export const LOGIC_FAILURE_CODES: ReadonlySet<string> = new Set([
  "KEY_REFUSED",
  "NOT_CROSSING",
  "SOURCE_UNPARSEABLE",
  "SOURCE_IMPLAUSIBLE",
  "PYTH_NOT_SUBSCRIBED",
  "STOCK_NO_FEED",
  "BEFORE_PHASE",
  "SEARCH_BOUND",
  "POOL_ACCUMULATOR_REQUIRED",
]);

export type Escalation = {
  reason: "NO_USABLE_PRICE" | "BAD_CONDITION";
  deadlineMs: number;
  escalatedAtMs: number;
  attempts: number;
  lastFailure: { code: string; detail: string } | null;
};

export interface ResolutionTick {
  action: "NOT_YET" | "WAIT" | "SETTLED" | "RETRY" | "ADVANCE_ANCHOR";
  /** Store this for the next tick. */
  state: ResolutionState;
  nextAttemptAtMs: number | null;
  /** Due this tick: STILL_OPEN_<offset>, LOGIC_<code>, CROSS_CHECK_<…>, ANCHOR_MOVED. */
  alerts: string[];
  /** Set on the one tick that escalates. */
  escalation: Escalation | null;
  settlement: { side: "YES" | "NO"; reading: PriceReading } | null;
}

const offsetLabel = (ms: number) => (ms % 3_600_000 === 0 ? `${ms / 3_600_000}h` : ms % 60_000 === 0 ? `${ms / 60_000}m` : `${ms / 1000}s`);

/** One keeper tick for one market. */
export async function resolveThesisMarket(
  market: { asset: ThesisAsset; clock: ThesisMarketClock; condition: { comparator: Comparator; thresholdUsd: number } },
  state: ResolutionState,
  nowMs: number,
  deps: ThesisSettlementDeps,
  policy: ThesisResolutionPolicy = THESIS_RESOLUTION_POLICY
): Promise<ResolutionTick> {
  const { clock } = market;
  const T = clock.deadlineMs;
  if (nowMs < T) {
    return { action: "NOT_YET", state, nextAttemptAtMs: T, alerts: [], escalation: null, settlement: null };
  }

  const alerts: string[] = [];
  const alertOffsets = [...(isShortMarket(policy, clock) ? policy.shortAlertsMs : []), ...policy.allAlertsMs];
  for (const off of alertOffsets) {
    const at = T + off;
    if ((state.lastTickMs === null || at > state.lastTickMs) && at <= nowMs) alerts.push(`STILL_OPEN_${offsetLabel(off)}`);
  }
  let escalation: Escalation | null = null;
  let s: ResolutionState = { ...state, lastTickMs: nowMs };
  if (s.escalatedAtMs === null && nowMs >= T + policy.escalateAfterMs) {
    escalation = { reason: "NO_USABLE_PRICE", deadlineMs: T, escalatedAtMs: nowMs, attempts: s.attempts, lastFailure: s.lastFailure };
    s = { ...s, escalatedAtMs: nowMs };
  }

  const due = nextAttemptAtMs(policy, clock, s);
  if (nowMs < due) {
    return { action: "WAIT", state: s, nextAttemptAtMs: due, alerts, escalation, settlement: null };
  }

  const price = await thesisPriceAt(market.asset, s.anchorMs, nowMs, deps, { stockCrossCheckBand: policy.stockCrossCheckBand });
  alerts.push(...price.alerts);

  if (price.ok) {
    const side = thesisOutcome(market.condition, price.reading);
    if (side !== null) {
      return { action: "SETTLED", state: s, nextAttemptAtMs: null, alerts, escalation, settlement: { side, reading: price.reading } };
    }
    // A threshold that is not a price is a definition bug: no retry fixes it.
    const failure = { code: "BAD_THRESHOLD", detail: `Threshold ${market.condition.thresholdUsd} is not a price.` };
    const failed = { ...s, attempts: s.attempts + 1, lastAttemptAtMs: nowMs, lastFailure: failure, escalatedAtMs: s.escalatedAtMs ?? nowMs };
    return {
      action: "RETRY",
      state: failed,
      nextAttemptAtMs: nextAttemptAtMs(policy, clock, failed),
      alerts: [...alerts, "LOGIC_BAD_THRESHOLD"],
      escalation: escalation ?? (s.escalatedAtMs === null ? { reason: "BAD_CONDITION", deadlineMs: T, escalatedAtMs: nowMs, attempts: failed.attempts, lastFailure: failure } : null),
      settlement: null,
    };
  }

  const failure = { code: price.code, detail: price.detail };
  if (price.code === "UNUSABLE_PRINT" && price.publishTimeS !== undefined) {
    // The print exists but is unusable: the anchor moves to the first rung
    // strictly after it, and the keeper calls advance_anchor at once.
    const moved: ResolutionState = {
      ...s,
      anchorMs: nextRungAfterMs(policy, clock, price.publishTimeS * 1000),
      attempts: s.attempts + 1,
      lastAttemptAtMs: nowMs,
      lastFailure: failure,
    };
    return { action: "ADVANCE_ANCHOR", state: moved, nextAttemptAtMs: nextAttemptAtMs(policy, clock, moved), alerts: [...alerts, "ANCHOR_MOVED"], escalation, settlement: null };
  }
  const failed: ResolutionState = { ...s, attempts: s.attempts + 1, lastAttemptAtMs: nowMs, lastFailure: failure };
  if (LOGIC_FAILURE_CODES.has(price.code)) alerts.push(`LOGIC_${price.code}`);
  return { action: "RETRY", state: failed, nextAttemptAtMs: nextAttemptAtMs(policy, clock, failed), alerts, escalation, settlement: null };
}
