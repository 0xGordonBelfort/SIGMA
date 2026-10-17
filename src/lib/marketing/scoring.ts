// Engagement scoring — the pure arithmetic between X public metrics and the
// u64 the chain is handed.
//
// ISOMORPHIC: the info bubble shows these numbers, the poll writes them, the
// verify gate pins them. The aggregation over Prisma rows (sum per campaign ×
// user) lives with the poll, not here — this file must stay importable from
// the client.

import { SCORE_SCALE, X_TIER_WEIGHTS } from "@/lib/marketing/constants";
import type { EngagementMetrics, XPublicMetrics } from "@/lib/marketing/types";

/** A metric that is missing or malformed counts as zero rather than poisoning
 *  the whole post with NaN — X omits fields on some post kinds. */
function count(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
}

/** X API v2 `public_metrics` → the XPost column shape. `retweet_count` is
 *  the API's name for reposts. */
export function metricsFromPublicMetrics(pm: XPublicMetrics | null | undefined): EngagementMetrics {
  return {
    likeCount: count(pm?.like_count),
    replyCount: count(pm?.reply_count),
    repostCount: count(pm?.retweet_count),
    quoteCount: count(pm?.quote_count),
  };
}

/**
 * Points for one post: 4·quotes + 3·replies + 2·reposts + 1·likes.
 *
 * Weights come from X_TIER_WEIGHTS so the info bubble, the poll and this
 * function can never disagree about the tiers.
 */
export function postPoints(m: EngagementMetrics): number {
  return (
    X_TIER_WEIGHTS.quote * count(m.quoteCount) +
    X_TIER_WEIGHTS.reply * count(m.replyCount) +
    X_TIER_WEIGHTS.repost * count(m.repostCount) +
    X_TIER_WEIGHTS.like * count(m.likeCount)
  );
}

/**
 * A post naming N registered tickers credits `points / N` to each campaign.
 *
 * Even split, decimals kept (Prisma Decimal(20,6) stores them): a post that
 * name-drops five coins is worth a fifth to each, so listing every ticker on
 * the board is not a multiplier. Zero tickers → 0, never Infinity/NaN — the
 * caller is expected to skip such posts but must not be able to store garbage.
 */
export function splitAcross(points: number, tickerCount: number): number {
  if (!Number.isFinite(points) || points <= 0) return 0;
  if (!Number.isInteger(tickerCount) || tickerCount <= 0) return 0;
  return points / tickerCount;
}

/** u64::MAX — the leaf/claim `points` field cannot exceed this. */
export const U64_MAX = (1n << 64n) - 1n;

/**
 * Off-chain decimal points → on-chain millipoints (u64), `Math.round(points ×
 * SCORE_SCALE)` as BigInt. Negative, NaN and non-finite inputs become 0n so a
 * corrupt row is EXCLUDED from the snapshot (the builder drops 0-point wallets)
 * rather than written as a nonsense leaf.
 */
export function toMillipoints(points: number): bigint {
  if (!Number.isFinite(points) || points <= 0) return 0n;
  const scaled = Math.round(points * SCORE_SCALE);
  if (scaled <= 0) return 0n;
  const out = BigInt(scaled);
  return out > U64_MAX ? U64_MAX : out;
}

/**
 * The same conversion from a Decimal's STRING form ("12.345678"), done in
 * integer arithmetic. Prisma hands Decimal(20,6) back as a Decimal object whose
 * toString() is exact; routing it through a JS number would be exact too at
 * any realistic magnitude, but the string path costs nothing and removes the
 * question. Rounds half-up like Math.round does for positive values.
 */
export function millipointsFromDecimalString(s: string): bigint {
  const m = /^\s*\+?(\d+)(?:\.(\d*))?\s*$/.exec(s);
  if (!m) return 0n;
  const scaleDigits = Math.round(Math.log10(SCORE_SCALE)); // 3
  const frac = (m[2] ?? "").padEnd(scaleDigits + 1, "0");
  const kept = BigInt(m[1] + frac.slice(0, scaleDigits));
  const roundUp = frac.charCodeAt(scaleDigits) >= 0x35 /* '5' */ ? 1n : 0n;
  const out = kept + roundUp;
  return out > U64_MAX ? U64_MAX : out;
}
