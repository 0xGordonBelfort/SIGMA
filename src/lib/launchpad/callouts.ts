// Callouts — pure reward + climb logic shared by the client (toast
// copy), the create endpoint, and the resolver cron. No DOM / no
// Prisma here so it imports cleanly on both sides.
//
// The 6-hour cooldown is now enforced server-side (off the user's most
// recent Callout.createdAt); the old localStorage helpers are gone.

/** 6 hours between calls (enforced in POST /api/callouts). */
export const CALLOUT_COOLDOWN_MS = 6 * 60 * 60 * 1000;

/** A Callout `where` fragment that keeps CALLS and leaves out THESES.
 *
 *  A thesis (POST /api/launchpad/[mint]/thesis) is stored as a Callout row
 *  for its quote / heart / by-mint read, but it is a statement, not a call:
 *  it never mints a CalloutReward. A real call ALWAYS does — POST
 *  /api/callouts creates its base reward in the same insert. So "has a
 *  reward" is the marker, with no schema change: the cooldown, the recent
 *  calls feed and the leaderboard's call counts read only these rows, and a
 *  thesis neither restarts the 6h cooldown nor counts as a call. */
export const CALLS_NOT_THESES = { rewards: { some: {} } };

/** Flat reward for making a call (the 1× baseline). */
export const CALLOUT_BASE_REWARD = 100;

/** How long the resolver keeps tracking a call before marking it
 *  RESOLVED and leaving it alone. */
export const CALLOUT_RESOLVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Hard cap on the simulated multiple so rewards can't run away. */
export const CALLOUT_MAX_MULTIPLE = 50;

/**
 * Diamond Points a callout is worth once the subject has reached
 * `multiple`× the market cap it was called at:
 *
 *   • Base 100 (for making the call — multiple 1×, no climb)
 *   • +100 per additional 1× climbed, up to 10×
 *   • +200 per additional 1× climbed beyond 10×
 *
 * e.g. 1× → 100, 2× → 200, 10× → 1000, 15× → 2000.
 *
 * Awards are issued as the *delta* between the new multiple and the
 * last one already rewarded, so the ledger sums to this total.
 */
export function calculateCalloutReward(multiple: number): number {
  const climbed = Math.max(0, Math.floor(multiple) - 1);
  const upToTen = Math.min(climbed, 9); // 2×..10× → 9 steps of +100
  const beyondTen = Math.max(0, climbed - 9);
  return CALLOUT_BASE_REWARD + upToTen * 100 + beyondTen * 200;
}

/**
 * Diamond Points to award when a callout climbs from `fromMultiple` to
 * `toMultiple` (the incremental reward). Zero if it didn't climb.
 */
export function calloutRewardDelta(
  fromMultiple: number,
  toMultiple: number
): number {
  return Math.max(
    0,
    calculateCalloutReward(toMultiple) - calculateCalloutReward(fromMultiple)
  );
}

/**
 * DEMO SIMULATION — deterministic "current multiple" for a call as a
 * function of how long ago it was made. Real tokens are static mock
 * data in dev, so there's nothing live to climb; this stands in for a
 * price feed so 2×/5×/10× bonuses visibly fire when the resolver runs.
 * Seeded per call, so each one has its own believable trajectory.
 * Swap this out for `currentMarketCap / calledAtMarketCap` once real
 * indexed prices are flowing.
 */
export function simulateCalloutMultiple(
  seed: string,
  calledAtMs: number,
  nowMs: number
): number {
  const elapsedMin = Math.max(0, (nowMs - calledAtMs) / 60_000);
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const r = ((h >>> 0) % 1000) / 1000; // 0..1
  // Every call climbs (varying speed) so the demo always shows
  // something accruing — decelerating curve crosses 2×/5×/10× over
  // minutes, not hours.
  const rate = 0.4 + r * 1.8; // 0.4..2.2
  const multiple = 1 + rate * Math.pow(elapsedMin, 0.7);
  return Math.min(CALLOUT_MAX_MULTIPLE, multiple);
}

/** Human-friendly cooldown remaining, e.g. "5h 12m" / "12m" / "<1m". */
export function formatCalloutCooldown(ms: number): string {
  if (ms <= 0) return "now";
  const totalMin = Math.floor(ms / 60_000);
  if (totalMin < 1) return "<1m";
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}
