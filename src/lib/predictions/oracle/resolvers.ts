// AUTOMATED RESOLVERS — the layer that stops the creator being the oracle.
//
// For a machine-checkable question ("was BTC above $60,000 at 14:00?") no
// human should name the winner at all. A resolver reads a source, computes the
// outcome, and PROPOSES it. The creator cannot propose on such a market — see
// canPropose in ./policy.
//
// ── THE RULE EVERY RESOLVER OBEYS: ANSWER THE QUESTION AS ASKED, OR REFUSE ──
//
// A resolver that cannot read its source, or can only read it at the wrong
// MOMENT, returns UNAVAILABLE. It never approximates silently. Refusing is
// safe — the market simply stays unresolved and falls through to the human
// path with a dispute window on top. Guessing is not safe: it settles real
// money on a number nobody checked.
//
// ── EXACT vs APPROXIMATE, AND WHY IT CHANGES THE DISPUTE WINDOW ──
//
// A price threshold market asks about a specific instant. Sources differ in
// whether they can answer for that instant:
//
//   EXACT        the source is queried FOR the market's resolution time and
//                returns the price as of then (Pyth's historical endpoint).
//                Nothing is being approximated, so no dispute window is
//                needed — that is the point of a trustless feed.
//   APPROXIMATE  the source only knows "now" (the DexScreener sync, which
//                stores a current price refreshed every 5 minutes). Read
//                shortly after resolution time it is usually right, and near
//                the threshold it can be wrong. So it still proposes — but it
//                is marked approximate and KEEPS the dispute window, because
//                a human can check what it could not.
//
// Getting this distinction wrong in the permissive direction is how an
// "automated" oracle quietly becomes a worse version of the thing it replaced.

import { prisma } from "@/lib/prisma";

export type ResolverOutcome = {
  side: "YES" | "NO";
  /** EXACT → the reading is for the market's resolution time.
   *  APPROXIMATE → the reading is near it, and stays disputable. */
  confidence: "EXACT" | "APPROXIMATE";
  /** Shown on the market page so a reader can check the call themselves. */
  source: string;
  /** The raw reading, for audit. */
  evidence: string;
};

export type ResolverResult =
  | { ok: true; outcome: ResolverOutcome }
  | { ok: false; code: string; detail: string };

/** How far from the market's resolution time an APPROXIMATE reading may sit
 *  before it stops being an answer to the question. The DexScreener sync runs
 *  every 5 minutes (vercel.json), so two cycles is the outer bound of a
 *  reading that is merely late rather than unrelated. */
export const APPROXIMATE_TOLERANCE_MS = 10 * 60 * 1000;

/** Feed id → the symbol the token sync stores it under.
 *
 *  Only assets the create composer actually offers (CreatePredictionComposer
 *  PRICE_ASSETS). An unlisted feed id resolves to nothing and the resolver
 *  refuses, rather than matching a same-named token on some other chain. */
const FEED_ID_TO_SYMBOL: Record<string, string> = {
  ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d: "SOL",
  e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43: "BTC",
};

function normaliseFeedId(feedId: string): string {
  return (feedId.startsWith("0x") ? feedId.slice(2) : feedId).toLowerCase();
}

/**
 * Pyth's historical price endpoint — the EXACT source.
 *
 * ⚠️ DISABLED UNLESS `PYTH_HERMES_URL` IS SET, AND THE SHAPE BELOW IS
 * UNVERIFIED FROM THIS ENVIRONMENT. Outbound HTTP to hermes.pyth.network
 * answered 401 through the egress proxy here, so the response parsing was
 * written from the documented v2 shape and never exercised against a live
 * body. It is therefore off by default and defended by parseHermes below,
 * which refuses anything it does not fully recognise.
 *
 * Enabling it is an ops step: set PYTH_HERMES_URL, confirm one real response
 * parses, and only then rely on it. Until then price markets resolve through
 * the APPROXIMATE source, which keeps its dispute window — the safe direction.
 */
type PriceRead =
  | { ok: true; priceUsd: number }
  | { ok: false; code: string; detail: string };

async function pythHistorical(args: {
  feedId: string;
  atMs: number;
}): Promise<PriceRead> {
  const base = process.env.PYTH_HERMES_URL;
  if (!base) {
    return { ok: false, code: "SOURCE_DISABLED", detail: "PYTH_HERMES_URL is not configured." };
  }
  const publishTime = Math.floor(args.atMs / 1000);
  const url = `${base.replace(/\/$/, "")}/v2/updates/price/${publishTime}?ids%5B%5D=${normaliseFeedId(args.feedId)}&parsed=true&encoding=hex`;

  let body: unknown;
  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 8_000);
    const res = await fetch(url, { signal: ac.signal, cache: "no-store" });
    clearTimeout(timer);
    if (!res.ok) {
      return { ok: false, code: "SOURCE_HTTP", detail: `Hermes returned ${res.status}.` };
    }
    body = await res.json();
  } catch (e) {
    return {
      ok: false,
      code: "SOURCE_UNREACHABLE",
      detail: e instanceof Error ? e.message : "fetch failed",
    };
  }

  const price = parseHermes(body);
  if (price === null) {
    return { ok: false, code: "SOURCE_UNPARSEABLE", detail: "Hermes response did not match the expected shape." };
  }
  return { ok: true, priceUsd: price };
}

/**
 * Strict parse of Hermes' `parsed[0].price` — `{ price, expo }` as strings,
 * value = price * 10^expo.
 *
 * Every field is checked rather than coerced. An unrecognised body returns
 * null and the caller refuses: a resolver that mines an unfamiliar envelope
 * for the first number it finds is how a wrong price settles a market.
 */
export function parseHermes(body: unknown): number | null {
  if (typeof body !== "object" || body === null) return null;
  const parsed = (body as { parsed?: unknown }).parsed;
  if (!Array.isArray(parsed) || parsed.length === 0) return null;
  const first = parsed[0];
  if (typeof first !== "object" || first === null) return null;
  const price = (first as { price?: unknown }).price;
  if (typeof price !== "object" || price === null) return null;
  const rawPrice = (price as { price?: unknown }).price;
  const rawExpo = (price as { expo?: unknown }).expo;
  const n = typeof rawPrice === "string" ? Number(rawPrice) : typeof rawPrice === "number" ? rawPrice : NaN;
  const e = typeof rawExpo === "string" ? Number(rawExpo) : typeof rawExpo === "number" ? rawExpo : NaN;
  if (!Number.isFinite(n) || !Number.isFinite(e)) return null;
  // Pyth exponents are small negatives (-8 typical). A wild exponent means we
  // are not looking at what we think we are.
  if (e < -18 || e > 0) return null;
  const value = n * 10 ** e;
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

/**
 * The APPROXIMATE source — the token sync's stored price.
 *
 * Live and already running: /api/market-tokens/cron/sync refreshes MarketToken
 * every 5 minutes from DexScreener. It knows only "now", so it is accepted
 * only when "now" is close enough to the market's resolution time to still be
 * an answer to the question, and the reading keeps its dispute window either
 * way.
 */
async function tokenSyncPrice(args: {
  symbol: string;
  atMs: number;
  nowMs: number;
}): Promise<{ ok: true; priceUsd: number; observedAt: Date } | { ok: false; code: string; detail: string }> {
  const rows = await prisma.marketToken.findMany({
    where: { symbol: args.symbol, priceUsd: { not: null } },
    select: { priceUsd: true, updatedAt: true, chain: true, liquidityUsd: true },
    // Deepest liquidity first — the same "most trustworthy pool" rule the sync
    // itself uses when it picks which pair to store.
    orderBy: [{ liquidityUsd: "desc" }],
    take: 1,
  });
  const row = rows[0];
  if (!row || row.priceUsd === null) {
    return { ok: false, code: "NO_PRICE_ROW", detail: `No synced price for ${args.symbol}.` };
  }

  const drift = Math.abs(row.updatedAt.getTime() - args.atMs);
  if (drift > APPROXIMATE_TOLERANCE_MS) {
    // REFUSE rather than approximate. The reading exists, but it is not a
    // reading of the moment the market asked about.
    return {
      ok: false,
      code: "READING_OUT_OF_WINDOW",
      detail: `Nearest reading is ${Math.round(drift / 60000)} minutes from the market's resolution time (tolerance ${APPROXIMATE_TOLERANCE_MS / 60000}m).`,
    };
  }

  return { ok: true, priceUsd: Number(row.priceUsd), observedAt: row.updatedAt };
}

/**
 * Resolve a price-threshold market automatically.
 *
 * Tries the EXACT source first, falls back to the APPROXIMATE one, and refuses
 * if neither can answer. Refusing leaves the market unresolved, which is the
 * safe failure: it falls through to the human path, which has a dispute
 * window. There is deliberately no third fallback that guesses.
 */
export async function resolvePriceMarket(args: {
  pythFeedId: string;
  comparator: "GTE" | "LTE";
  thresholdUsd: number;
  resolvesAtMs: number;
  nowMs: number;
}): Promise<ResolverResult> {
  const { comparator, thresholdUsd } = args;
  if (!Number.isFinite(thresholdUsd) || thresholdUsd <= 0) {
    return { ok: false, code: "BAD_THRESHOLD", detail: `Threshold ${thresholdUsd} is not a usable price.` };
  }

  const decide = (priceUsd: number): "YES" | "NO" =>
    comparator === "GTE"
      ? priceUsd >= thresholdUsd
        ? "YES"
        : "NO"
      : priceUsd <= thresholdUsd
        ? "YES"
        : "NO";

  // ── EXACT ──
  const hermes = await pythHistorical({ feedId: args.pythFeedId, atMs: args.resolvesAtMs });
  if (hermes.ok) {
    const p = hermes.priceUsd;
    return {
      ok: true,
      outcome: {
        side: decide(p),
        confidence: "EXACT",
        source: `Pyth ${normaliseFeedId(args.pythFeedId).slice(0, 8)}… at ${new Date(args.resolvesAtMs).toISOString()}`,
        evidence: `price=$${p} ${comparator === "GTE" ? "≥" : "≤"} threshold=$${thresholdUsd}`,
      },
    };
  }

  // ── APPROXIMATE ──
  const symbol = FEED_ID_TO_SYMBOL[normaliseFeedId(args.pythFeedId)];
  if (!symbol) {
    return {
      ok: false,
      code: "NO_SOURCE",
      detail: `Feed ${normaliseFeedId(args.pythFeedId).slice(0, 10)}… has no exact source configured (${hermes.code}) and no mapped fallback symbol.`,
    };
  }
  const approx = await tokenSyncPrice({ symbol, atMs: args.resolvesAtMs, nowMs: args.nowMs });
  if (!approx.ok) {
    return {
      ok: false,
      code: approx.code,
      detail: `${approx.detail} (exact source unavailable: ${hermes.code})`,
    };
  }

  return {
    ok: true,
    outcome: {
      side: decide(approx.priceUsd),
      confidence: "APPROXIMATE",
      source: `${symbol}/USD price sync, read ${approx.observedAt.toISOString()}`,
      evidence: `price=$${approx.priceUsd} ${comparator === "GTE" ? "≥" : "≤"} threshold=$${thresholdUsd} (reading ${Math.round(Math.abs(approx.observedAt.getTime() - args.resolvesAtMs) / 1000)}s from resolution time)`,
    },
  };
}
