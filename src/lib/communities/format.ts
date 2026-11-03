// Pure formatting helpers for communities — SAFE to import from client
// components (no server/RPC imports; keep it that way). Raw base units convert
// to a human $TICKER amount by 10^decimals, and the decimals are the CHAIN's:
// Sigma's Solana mints carry 6 (see launchpad TOKEN_DECIMALS), a Robinhood
// launch token is an ERC-20 with 18.
export const COMMUNITY_TOKEN_DECIMALS = 6; // mirrors sigma-launchpad::TOKEN_DECIMALS
/** SigmaLaunchToken is an OpenZeppelin ERC20, whose decimals() is 18 — the
 *  scale /api/launchpad/evm/record stores a Robinhood Community.minHoldRaw at. */
export const EVM_COMMUNITY_TOKEN_DECIMALS = 18; // independent — the Robinhood ERC-20, not the Solana mint

/**
 * The decimals a community's raw amounts are stored at, per chain.
 *
 * ⚠️ Community.minHoldRaw carries no scale of its own, so every display must be
 * told the chain. Both formatters below used to divide by Solana's 10^6 on
 * every chain, which printed every Robinhood gate exactly 10^12 too large: a
 * 1,000-token minimum read "Hold ≥ 1000000.0B" on the Terminal and
 * "Hold ≥ 1,000,000,000,000,000" in the room.
 */
export function communityTokenDecimals(chain: "solana" | "robinhood"): number {
  return chain === "robinhood" ? EVM_COMMUNITY_TOKEN_DECIMALS : COMMUNITY_TOKEN_DECIMALS;
}

/**
 * Raw base units (string or bigint) at `decimals` → human token amount. 0 on
 * bad input. Display only — uses Number(), so it is approximate above ~9e15
 * base units (Number.MAX_SAFE_INTEGER, under 0.01 of an 18-decimal token); the
 * gate decision itself stays exact BigInt in checkCommunityGate, so this can
 * never affect allow/deny.
 */
export function rawToTokenAmount(raw: string | bigint, decimals: number): number {
  try {
    return Number(BigInt(raw)) / 10 ** decimals;
  } catch {
    return 0;
  }
}

/**
 * Raw base units at `decimals` → a $TICKER display string in the viewer's
 * locale, every fraction digit kept, so the shown amount never rounds ACROSS
 * the gate threshold (a denied 0.999999 must not render as "1", and a small
 * positive threshold must not render as "0").
 *
 * Exact, not rawToTokenAmount: a Number holds ~17 significant digits, so one
 * base unit under a 1,000-token ERC-20 gate (raw 10^21 − 1) would print as
 * "1,000". The raw value is split in BigInt into an exact decimal STRING, and
 * Intl.NumberFormat formats a string without converting it to a Number
 * (ECMA-402 NumberFormat v3), so grouping, the decimal mark and the digits
 * all stay the locale's.
 */
export function formatTokenAmount(raw: string | bigint, decimals: number): string {
  const nf = new Intl.NumberFormat(undefined, { maximumFractionDigits: decimals });
  let value: bigint;
  try {
    value = BigInt(raw);
  } catch {
    return nf.format(0);
  }
  const negative = value < 0n;
  const magnitude = negative ? -value : value;
  const scale = 10n ** BigInt(decimals);
  const fraction = (magnitude % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  const exact = `${negative ? "-" : ""}${magnitude / scale}${fraction ? `.${fraction}` : ""}`;
  // `format` takes a numeric string at runtime; lib.es2022's signature does not say so.
  return nf.format(exact as unknown as number);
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
