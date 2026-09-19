// Parimutuel odds + payout math + currency formatting for Predictions V3.
//
// Mirrors the on-chain math in programs/prediction-escrow/src/math.rs
// (`fee_cut` + `payout`, both floored). This module is PURE and
// presentational — it computes display odds and projected payouts. It never
// moves funds; the real deposit is a wallet-signed `place_bet` against the
// audited escrow program.

export type PredictionCurrency = "SOL" | "USDC";

export const SOL_DECIMALS = 9;
export const USDC_DECIMALS = 6;

/** 4% platform + 1% creator = 5% (matches Config defaults). */
export const DEFAULT_TOTAL_FEE_BPS = 500;
/** The two legs of DEFAULT_TOTAL_FEE_BPS, named because three components were
 *  re-deriving them as bare `?? 400` / `?? 100` literals — LivePredictionCard,
 *  PredictionPageRightRail and ParimutuelBetSheet — so a Config change updated
 *  none of them. These are the PREDICTION-MARKET schedule and have nothing to
 *  do with src/lib/launchpad/fees.ts; do not cross-wire the two models. */
export const DEFAULT_PLATFORM_FEE_BPS = 400;
export const DEFAULT_CREATOR_FEE_BPS = 100;
const BPS = 10_000;

export function currencyDecimals(c: PredictionCurrency): number {
  return c === "SOL" ? SOL_DECIMALS : USDC_DECIMALS;
}

/** Parse a base-unit amount (lamports / 1e6) that may arrive as a string,
 *  number, or BigInt-serialized value. Returns 0n on anything unparseable. */
export function parseRaw(raw: string | number | bigint | null | undefined): bigint {
  if (raw == null) return 0n;
  if (typeof raw === "bigint") return raw;
  try {
    return BigInt(typeof raw === "number" ? Math.trunc(raw) : raw.trim());
  } catch {
    return 0n;
  }
}

/** Base-unit bigint → whole-token number (lossy; for display only). */
export function toTokens(raw: bigint, c: PredictionCurrency): number {
  return Number(raw) / 10 ** currencyDecimals(c);
}

/** Whole-token number → base-unit bigint. */
export function tokensToRaw(tokens: number, c: PredictionCurrency): bigint {
  if (!Number.isFinite(tokens) || tokens <= 0) return 0n;
  return BigInt(Math.round(tokens * 10 ** currencyDecimals(c)));
}

export interface ParimutuelOdds {
  potRaw: bigint;
  yesRaw: bigint;
  noRaw: bigint;
  /** Implied probability 0..1 (this side's share of the pot). */
  yesProb: number;
  noProb: number;
  /** Current winning multiple for each side (distributable / sidePool), or
   *  null when that side is empty (no odds yet). */
  yesMultiple: number | null;
  noMultiple: number | null;
  totalFeeBps: number;
  empty: boolean;
}

/** Current display odds from the live pools. The multiple is what one unit on
 *  a side collects if it wins: `(pot − fee) / sidePool`. */
export function computeOdds(
  poolYesRaw: string | number | bigint | null | undefined,
  poolNoRaw: string | number | bigint | null | undefined,
  totalFeeBps: number = DEFAULT_TOTAL_FEE_BPS
): ParimutuelOdds {
  const yesRaw = parseRaw(poolYesRaw);
  const noRaw = parseRaw(poolNoRaw);
  const potRaw = yesRaw + noRaw;
  const empty = potRaw === 0n;
  const pot = Number(potRaw);
  const yes = Number(yesRaw);
  const no = Number(noRaw);
  const distributable = pot * (1 - totalFeeBps / BPS);
  return {
    potRaw,
    yesRaw,
    noRaw,
    yesProb: empty ? 0.5 : yes / pot,
    noProb: empty ? 0.5 : no / pot,
    yesMultiple: yes > 0 ? distributable / yes : null,
    noMultiple: no > 0 ? distributable / no : null,
    totalFeeBps,
    empty,
  };
}

/** Projected outcome if `stakeRaw` is added to `side` and that side wins —
 *  accounts for the bettor's own stake joining the pool (so a big bet into a
 *  thin side dilutes its own multiple, exactly like the on-chain payout). */
export function projectWin(
  stakeRaw: bigint,
  side: "YES" | "NO",
  poolYesRaw: string | number | bigint | null | undefined,
  poolNoRaw: string | number | bigint | null | undefined,
  totalFeeBps: number = DEFAULT_TOTAL_FEE_BPS
): { multiple: number; payoutRaw: bigint; profitRaw: bigint } {
  const yesRaw = parseRaw(poolYesRaw);
  const noRaw = parseRaw(poolNoRaw);
  if (stakeRaw <= 0n) return { multiple: 0, payoutRaw: 0n, profitRaw: 0n };
  const newSide = (side === "YES" ? yesRaw : noRaw) + stakeRaw;
  const newPot = yesRaw + noRaw + stakeRaw;
  const distributable = Number(newPot) * (1 - totalFeeBps / BPS);
  const payout = distributable * (Number(stakeRaw) / Number(newSide));
  const payoutRaw = BigInt(Math.floor(payout));
  return {
    multiple: payout / Number(stakeRaw),
    payoutRaw,
    profitRaw: payoutRaw - stakeRaw,
  };
}

/** Human amount with the currency glyph. SOL → ◎, USDC → $. */
export function formatAmount(
  raw: bigint | number,
  c: PredictionCurrency
): string {
  const tokens = typeof raw === "bigint" ? toTokens(raw, c) : raw;
  if (c === "USDC") {
    return (
      "$" +
      tokens.toLocaleString(undefined, {
        maximumFractionDigits: tokens >= 1000 ? 0 : 2,
      })
    );
  }
  const digits = tokens < 1 ? 3 : tokens < 100 ? 2 : 1;
  return "◎" + tokens.toLocaleString(undefined, { maximumFractionDigits: digits });
}

/** USD-first display (founder 2026-08-23): states the amount in DOLLARS.
 *  USDC is 1:1; SOL converts at the LIVE rate — a null rate withholds the
 *  figure ("—"), never prints ◎ and never guesses a conversion. */
export function formatAmountUsd(
  raw: bigint | number,
  c: PredictionCurrency,
  solUsd: number | null
): string {
  const tokens = typeof raw === "bigint" ? toTokens(raw, c) : raw;
  const usd = c === "USDC" ? tokens : solUsd != null ? tokens * solUsd : null;
  if (usd == null) return "—";
  return (
    "$" +
    usd.toLocaleString(undefined, {
      maximumFractionDigits: usd >= 1000 ? 0 : 2,
    })
  );
}

export function formatMultiple(m: number | null | undefined): string {
  if (m == null || !Number.isFinite(m) || m <= 0) return "—";
  return m.toFixed(m >= 100 ? 0 : 2) + "×";
}
