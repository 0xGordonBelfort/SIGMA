// The retry ladder — ONE object, shared by the price layer and the escrow
// keeper (THESIS-RESOLUTION-SPEC, "Retry schedule"; keeper and app change 2).
// The founder accepted the spec's seventeen defaults on 2026-12-11.
//
// His rule: "One failed read at the deadline does not void or stall the
// market. The resolver retries with exponential backoff — five minutes,
// fifteen, one hour — and settles on the first fresh price that arrives. If no
// usable price shows up within twenty-four hours, it escalates to the
// admin-only override path instead of an open void anyone can trigger.
// Time-sensitive markets like the five-minute windows get a tighter first
// retry window, maybe thirty seconds, but the same principle: never kill the
// market on a single bad timestamp."
//
// Every time counts from the deadline T. Each retry time is also an anchor
// rung: an unusable print moves the anchor to the first rung strictly after
// its publish_time. "The first fresh price" is the first VALID EVIDENCE to
// land — a retry re-delivers the same evidence, never a price read at retry
// time (decision 1).

const SEC = 1_000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;

export interface ThesisResolutionPolicy {
  /** A market whose window (creation → deadline) is at most this is SHORT. */
  shortMarketMaxWindowMs: number;
  /** From each anchor until the next rung, poll this often: Hermes answers 404
   *  while a second is too recent. */
  anchorPollMs: number;
  /** Retry rungs after T, before the hourly run (short markets). */
  shortRetryRungsMs: readonly number[];
  /** The same for standard markets. */
  standardRetryRungsMs: readonly number[];
  /** After the last listed rung, one rung this often, before and after the
   *  escalation, until Resolved or Voided. */
  hourlyEveryMs: number;
  /** T + this, still Open: alert and build the unsigned admin void for the
   *  founder to sign. Valid evidence still settles until the admin acts. */
  escalateAfterMs: number;
  /** Alerts while still Open, as offsets from T. */
  shortAlertsMs: readonly number[];
  allAlertsMs: readonly number[];
  /** The gap between a stock's settling round and its Pyth equity cross-check
   *  that raises an alert. It never blocks a resolve. */
  stockCrossCheckBand: number;
}

export const THESIS_RESOLUTION_POLICY: ThesisResolutionPolicy = {
  shortMarketMaxWindowMs: 15 * MIN,
  anchorPollMs: 5 * SEC,
  shortRetryRungsMs: [30 * SEC, 5 * MIN, 15 * MIN, HOUR],
  standardRetryRungsMs: [5 * MIN, 15 * MIN, HOUR],
  hourlyEveryMs: HOUR,
  escalateAfterMs: 24 * HOUR,
  shortAlertsMs: [2 * MIN],
  allAlertsMs: [15 * MIN, HOUR, 12 * HOUR],
  stockCrossCheckBand: 0.02,
};
