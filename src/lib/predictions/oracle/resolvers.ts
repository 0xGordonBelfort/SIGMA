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
//   APPROXIMATE  the source only knows "now" (the SOL/USD oracle). Read
//                shortly after resolution time it is usually right, and near
//                the threshold it can be wrong. So it still proposes — but it
//                is marked approximate and KEEPS the dispute window, because
//                a human can check what it could not.
//
// ── AND ONE RULE ABOUT IDENTITY, LEARNED THE EXPENSIVE WAY ──
// A price source must be addressed by something that IDENTIFIES the asset — a
// feed id, a contract address — never by ticker symbol. Tickers are not
// unique: the token sync carries two rows symbolled "SOL", priced $0.0000002886
// and $101.73, and neither is Solana. An earlier version of this file looked
// prices up by symbol and would have settled a SOL market against the $101.73
// impostor. See FEED_ID_TO_FALLBACK.
//
// Getting this distinction wrong in the permissive direction is how an
// "automated" oracle quietly becomes a worse version of the thing it replaced.

import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";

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
 *  before it stops being an answer to the question. The resolve cron runs every
 *  5 minutes (vercel.json), so two cycles is the outer bound of a reading that
 *  is merely late rather than unrelated. */
export const APPROXIMATE_TOLERANCE_MS = 10 * 60 * 1000;

/** Feed id → a fallback price source that is SOUND for that asset.
 *
 *  ⚠️ NEVER MATCH A PRICE BY TICKER SYMBOL. This mapping used to resolve a feed
 *  id to a symbol and look that symbol up in the MarketToken sync, with a
 *  comment claiming it avoided "matching a same-named token on some other
 *  chain". It did no such thing: restricting WHICH feed ids are accepted says
 *  nothing about what a bare symbol lookup then matches.
 *
 *  Measured against the live sync, `symbol = "SOL"` returns TWO rows, and
 *  neither is Solana:
 *      solana  $0.0000002886   (a memecoin ticking SOL)
 *      base    $101.73         (another one)
 *  Ordered by liquidity, the resolver would have picked the $101.73 row and
 *  settled "will SOL be above $X" against an impostor token. Tickers are not
 *  identities — anyone can mint a token called SOL — and the canonical assets
 *  are not in the sync at all (wrapped SOL and WBTC: NOT SYNCED).
 *
 *  So the fallback is now per-asset and explicit. `SOL_USD_ORACLE` is the
 *  plausibility-banded feed this app already trusts to size real money
 *  (lib/launchpad/solUsdOracle); anything without an entry has NO fallback and
 *  the resolver refuses, which sends the market to the human path with a
 *  dispute window. Refusing is the safe failure; guessing is not. */
type FallbackSource = "SOL_USD_ORACLE";

const FEED_ID_TO_FALLBACK: Record<string, FallbackSource> = {
  ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d: "SOL_USD_ORACLE",
  // BTC has NO sound fallback here. The sync carries no WBTC row and no
  // trustworthy BTC/USD feed is wired, so a BTC market simply does not
  // auto-resolve — it falls through to propose-and-challenge. Deliberately
  // absent rather than pointed at something approximate.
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
 *
 * Hermes has refused keyless calls since 2026-08-26, so this reads nothing
 * without PYTH_API_KEY (the one env name main's scripts and the crank scope
 * use), and sends it as `Authorization: Bearer`. Founder 2026-12-11: the paid
 * plan is deferred and the Pyth reads simply do not run until the key is set.
 * Settlement evidence comes from ./pythCrossing, which also checks the
 * crossing rule; this reader serves the paper markets' resolver.
 */
export type PriceRead =
  | { ok: true; priceUsd: number }
  | { ok: false; code: string; detail: string };

export async function pythHistorical(args: {
  feedId: string;
  atMs: number;
}): Promise<PriceRead> {
  const base = process.env.PYTH_HERMES_URL;
  const apiKey = process.env.PYTH_API_KEY?.trim();
  if (!base || !apiKey) {
    return { ok: false, code: "SOURCE_DISABLED", detail: "PYTH_HERMES_URL or PYTH_API_KEY is not configured." };
  }
  const publishTime = Math.floor(args.atMs / 1000);
  const url = `${base.replace(/\/$/, "")}/v2/updates/price/${publishTime}?ids%5B%5D=${normaliseFeedId(args.feedId)}&parsed=true&encoding=hex`;

  let body: unknown;
  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 8_000);
    const res = await fetch(url, {
      signal: ac.signal,
      cache: "no-store",
      headers: { Authorization: `Bearer ${apiKey}` },
    });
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
 * The APPROXIMATE source — a real, banded SOL/USD price.
 *
 * `fetchSolUsd` is the oracle this app already uses to size actual trades in
 * both directions, with a plausibility band that rejects an implausible
 * reading rather than passing it on. It knows only "now", so what it returns
 * is an approximation of the market's resolution instant — which is why a
 * proposal built on it KEEPS its dispute window (see the header).
 *
 * Freshness is not checkable here the way a stored row's `updatedAt` was: the
 * oracle caches for 60s and returns a number, not a timestamp. So the
 * staleness bound is applied to the CALL time against the market's resolution
 * time — if the cron is running long after the market resolved, the reading is
 * not an answer to the question and is refused.
 */
async function approximatePrice(args: {
  source: FallbackSource;
  resolvesAtMs: number;
  nowMs: number;
}): Promise<{ ok: true; priceUsd: number; observedAtMs: number } | { ok: false; code: string; detail: string }> {
  const drift = Math.abs(args.nowMs - args.resolvesAtMs);
  if (drift > APPROXIMATE_TOLERANCE_MS) {
    // REFUSE rather than approximate. A price read now is not a reading of the
    // moment the market asked about.
    return {
      ok: false,
      code: "READING_OUT_OF_WINDOW",
      detail: `This resolver ran ${Math.round(drift / 60000)} minutes from the market's resolution time (tolerance ${APPROXIMATE_TOLERANCE_MS / 60000}m), so a live price is no longer an answer to the question.`,
    };
  }

  if (args.source === "SOL_USD_ORACLE") {
    let solUsd: number;
    try {
      solUsd = await fetchSolUsd();
    } catch (e) {
      return {
        ok: false,
        code: "SOURCE_UNREACHABLE",
        detail: e instanceof Error ? e.message : "SOL/USD oracle unavailable",
      };
    }
    if (!Number.isFinite(solUsd) || solUsd <= 0) {
      return { ok: false, code: "SOURCE_IMPLAUSIBLE", detail: `oracle returned ${solUsd}` };
    }
    return { ok: true, priceUsd: solUsd, observedAtMs: args.nowMs };
  }

  return { ok: false, code: "NO_SOURCE", detail: `No fallback wired for ${args.source}.` };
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
  const fallback = FEED_ID_TO_FALLBACK[normaliseFeedId(args.pythFeedId)];
  if (!fallback) {
    return {
      ok: false,
      code: "NO_SOURCE",
      detail: `Feed ${normaliseFeedId(args.pythFeedId).slice(0, 10)}… has no exact source configured (${hermes.code}) and no sound fallback. It will not auto-resolve.`,
    };
  }
  const approx = await approximatePrice({
    source: fallback,
    resolvesAtMs: args.resolvesAtMs,
    nowMs: args.nowMs,
  });
  if (!approx.ok) {
    return {
      ok: false,
      code: approx.code,
      detail: `${approx.detail} (exact source unavailable: ${hermes.code})`,
    };
  }

  const drift = Math.round(Math.abs(approx.observedAtMs - args.resolvesAtMs) / 1000);
  return {
    ok: true,
    outcome: {
      side: decide(approx.priceUsd),
      confidence: "APPROXIMATE",
      source: `SOL/USD oracle, read ${new Date(approx.observedAtMs).toISOString()}`,
      evidence: `price=$${approx.priceUsd} ${comparator === "GTE" ? "≥" : "≤"} threshold=$${thresholdUsd} (read ${drift}s from resolution time)`,
    },
  };
}
