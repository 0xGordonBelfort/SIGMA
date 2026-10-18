// Pre-launch marketing constants (the marketing allocation, retitled by the
// founder 2026-10-17; identifiers keep `marketing`) — the numbers the grind
// threshold is computed from.
//
// ⚠️ CreateConsole.tsx CARRIES ITS OWN COPY of TOKENS_PER_PERCENT and
// WALLETS_PER_PERCENT (~line 2182), written when the console was the only
// surface that needed them. These must stay in sync. They live here as well
// because the pipeline and the communities tab both need them server-side,
// and a component is the wrong place to import product constants from.
// Consolidating onto this module is a separate change against a working
// surface — not done unasked.

/** Tokens minted per whole percent of pre-launch marketing allocation. EXTRA
 *  supply on top of the billion, not carved out of it. */
export const TOKENS_PER_PERCENT = 10_000_000;

/** Qualifying wallets required per whole percent — THE THRESHOLD. Miss it
 *  inside the window and the whole allocation is burned. */
export const WALLETS_PER_PERCENT = 5;

/** Allocation is whole percents only, 1-20. */
export const MIN_ALLOCATION_PCT = 1;
export const MAX_ALLOCATION_PCT = 20;

/** The windows a creator can pick, in hours (CreateConsole MARKETING_WINDOWS). */
export const MARKETING_WINDOW_HOURS = [24, 72, 168, 336, 504] as const;

export function walletsRequiredFor(pct: number): number {
  return pct * WALLETS_PER_PERCENT;
}

export function tokensFor(pct: number): number {
  return pct * TOKENS_PER_PERCENT;
}

/** "24h" / "3d" / "21d" — the label grammar the create console uses. */
export function windowLabel(hours: number): string {
  return hours < 24 ? `${hours}h` : hours === 24 ? "24h" : `${Math.round(hours / 24)}d`;
}
