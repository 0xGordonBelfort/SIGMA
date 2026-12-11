// How a thesis market's price is retried and when it escalates — ONE object, so
// the resolution spec (docs/platform-audit-2026-12-08/THESIS-RESOLUTION-SPEC.md,
// in review) retunes these without a rewrite.
//
// The founder's rule (2026-12-11): "One failed read at the deadline does not
// void or stall the market. The resolver retries with exponential backoff —
// five minutes, fifteen, one hour — and settles on the first fresh price that
// arrives. If no usable price shows up within twenty-four hours, it escalates
// to the admin-only override path instead of an open void anyone can trigger.
// Time-sensitive markets like the five-minute windows get a tighter first
// retry window, maybe thirty seconds, but the same principle: never kill the
// market on a single bad timestamp."

const SEC = 1_000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;

export interface ThesisResolutionPolicy {
  /** The wait after each failed attempt, in order; the last one repeats. */
  retryDelaysMs: readonly number[];
  /** The same for time-sensitive markets: a tighter first retry. */
  fastRetryDelaysMs: readonly number[];
  /** A market whose window (open → deadline) is at most this is time-sensitive. */
  fastMarketMaxWindowMs: number;
  /** No usable price this long after the deadline → the admin override path. */
  escalateAfterMs: number;
  /**
   * How far from the deadline a LIVE-only reading (a pool's reserves) may be
   * taken and still answer it. Sources with history (Pyth, Chainlink,
   * CoinGecko) answer for the deadline on any retry; a live read cannot, so a
   * retry past this window does not settle on it. The spec decides whether to
   * widen this (founder: "settles on the first fresh price that arrives") or to
   * anchor pools to a running average instead.
   */
  liveReadToleranceMs: number;
  /** The largest gap between the stock price and its cross-check that passes. */
  stockCrossCheckBand: number;
}

export const THESIS_RESOLUTION_POLICY: ThesisResolutionPolicy = {
  retryDelaysMs: [5 * MIN, 15 * MIN, HOUR],
  fastRetryDelaysMs: [30 * SEC, 5 * MIN, 15 * MIN, HOUR],
  // Placeholder until the spec says: anything an hour or shorter counts as time-sensitive.
  fastMarketMaxWindowMs: HOUR,
  escalateAfterMs: 24 * HOUR,
  liveReadToleranceMs: 10 * MIN,
  stockCrossCheckBand: 0.02,
};
