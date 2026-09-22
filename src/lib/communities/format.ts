// Pure formatting helpers for communities — SAFE to import from client
// components (no server/RPC imports; keep it that way). Sigma launch tokens
// are minted with 6 decimals on-chain (see launchpad TOKEN_DECIMALS), so raw
// base units convert to a human $TICKER amount by 10^6.
export const COMMUNITY_TOKEN_DECIMALS = 6; // mirrors sigma-launchpad::TOKEN_DECIMALS

/**
 * Raw base units (string or bigint) → human token amount. 0 on bad input.
 * Display only — uses Number(), so integer precision is lost above ~9e15 base
 * units (Number.MAX_SAFE_INTEGER); the gate decision itself stays exact BigInt
 * in checkCommunityGate, so this can never affect allow/deny.
 */
export function rawToTokenAmount(raw: string | bigint): number {
  try {
    return Number(BigInt(raw)) / 10 ** COMMUNITY_TOKEN_DECIMALS;
  } catch {
    return 0;
  }
}

/**
 * Raw base units → a $TICKER display string, preserving up to
 * COMMUNITY_TOKEN_DECIMALS fraction digits so the shown amount never rounds
 * ACROSS the gate threshold (a denied 0.999999 must not render as "1", and a
 * small positive threshold must not render as "0").
 */
export function formatTokenAmount(raw: string | bigint): string {
  return rawToTokenAmount(raw).toLocaleString(undefined, {
    maximumFractionDigits: COMMUNITY_TOKEN_DECIMALS,
  });
}

/** Compact count for cards: 12480 → "12.4K", 2_300_000 → "2.3M". */
export function formatCompact(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}K`;
  return Math.round(n).toLocaleString();
}

/** Compact USD for cards: 1_234_567 → "$1.2M". null / ≤0 → "—". */
export function formatUsdCompact(n: number | null): string {
  if (n == null || n <= 0) return "—";
  return `$${formatCompact(n)}`;
}
