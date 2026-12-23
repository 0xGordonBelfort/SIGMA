import "server-only";

// stockMarks — what a held tokenized stock is worth, from the venue it trades on.
//
// ── WHY A VENUE MARK, AND WHAT IT IS NOT ──
// The portfolio values a holding at its market price, the way it values a Sigma
// launch at TokenLaunch.lastPriceUsd. No equity feed is wired (the Pyth route
// equityFixture.ts describes still does not exist, and public Hermes answers
// 401 without a key), so the honest market for these tokens is the pool they
// actually trade in. DexScreener reports it per token, the same source the
// app's market sweep already reads (src/lib/marketTokens/dexscreener.ts).
//
// ⚠️ PER RAW TOKEN, NOT PER SHARE. A pool trades raw token units, so its price
// is for one unscaled token (raw / 10^decimals). xStocks carry Token-2022's
// scaled-UI-amount extension (AAPLx ×1.0038, SNDK ×8 on 2026-11-24), and the
// RPC's uiAmount is already multiplied — so value MUST be raw × this price,
// never uiAmount × this price, which would overstate it by the multiplier.
//
// ── FAIL CLOSED ──
// No pair, a non-positive price, or a pool too thin to mark (< MIN_MARK_LIQ_USD
// of liquidity) is NULL — the holding renders "—" and "not priced yet" and is
// left out of the total, never a confident $0.

const API = "https://api.dexscreener.com";
const TTL_MS = 60_000;
/** A pool shallower than this does not mark a holding: one trade moves it. */
const MIN_MARK_LIQ_USD = 1_000;
/** DexScreener's /tokens/v1 takes at most 30 addresses per call. */
const BATCH = 30;

export type StockMark = {
  /** USD per raw (unscaled) token. */
  priceUsd: number;
  /** DexScreener's 24h move for that pair, or null when it reports none. */
  change24hPct: number | null;
  /** The token's market cap as that venue reports it (its fully diluted
   *  value where it reports no market cap), or null. The phone token page
   *  reads it (founder, 2026-12-23: "Every token has a known market cap"). */
  marketCapUsd: number | null;
};

type DsPair = {
  chainId?: string;
  baseToken?: { address?: string };
  priceUsd?: string | number;
  priceChange?: { h24?: number | string | null } | null;
  liquidity?: { usd?: number | string | null } | null;
  marketCap?: number | string | null;
  fdv?: number | string | null;
};

const cache = new Map<string, { at: number; mark: StockMark | null }>();

const keyOf = (chain: string, address: string) =>
  chain === "solana" ? `solana:${address}` : `${chain}:${address.toLowerCase()}`;

const positive = (n: number | null): number | null => (n !== null && n > 0 ? n : null);

function num(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
}

/**
 * Venue marks for the given tokens on one chain ("solana" | "base").
 * Never throws: a failed fetch leaves those tokens unmarked (absent from the
 * map), which the caller renders as unpriced.
 */
export async function stockMarks(
  chain: "solana" | "base",
  addresses: string[]
): Promise<Map<string, StockMark>> {
  const out = new Map<string, StockMark>();
  const now = Date.now();
  const need: string[] = [];
  for (const a of addresses) {
    const hit = cache.get(keyOf(chain, a));
    if (hit && now - hit.at < TTL_MS) {
      if (hit.mark) out.set(keyOf(chain, a), hit.mark);
    } else {
      need.push(a);
    }
  }
  for (let i = 0; i < need.length; i += BATCH) {
    const batch = need.slice(i, i + BATCH);
    let pairs: DsPair[] = [];
    try {
      const res = await fetch(`${API}/tokens/v1/${chain}/${batch.join(",")}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) continue; // unmarked, and not cached — ask again next time
      const body = (await res.json()) as unknown;
      pairs = Array.isArray(body) ? (body as DsPair[]) : [];
    } catch {
      continue;
    }
    for (const a of batch) {
      const want = chain === "solana" ? a : a.toLowerCase();
      let best: { liq: number; pair: DsPair } | null = null;
      for (const p of pairs) {
        const base = p.baseToken?.address;
        if (!base) continue;
        // Only pairs where the STOCK is the base token: there priceUsd is the
        // stock's price. A pair quoting the stock prices something else.
        if ((chain === "solana" ? base : base.toLowerCase()) !== want) continue;
        const liq = num(p.liquidity?.usd) ?? 0;
        if (!best || liq > best.liq) best = { liq, pair: p };
      }
      const price = best ? num(best.pair.priceUsd) : null;
      const mark =
        best && price !== null && price > 0 && best.liq >= MIN_MARK_LIQ_USD
          ? {
              priceUsd: price,
              change24hPct: num(best.pair.priceChange?.h24),
              marketCapUsd: positive(num(best.pair.marketCap)) ?? positive(num(best.pair.fdv)),
            }
          : null;
      cache.set(keyOf(chain, a), { at: now, mark });
      if (mark) out.set(keyOf(chain, a), mark);
    }
  }
  return out;
}

/** The map key stockMarks uses for (chain, address). */
export function stockMarkKey(chain: string, address: string): string {
  return keyOf(chain, address);
}
