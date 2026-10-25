// The DEX board's 7-day price change, from CoinGecko (founder 2026-10-24:
// "get the 7d data from CoinGecko or Birdeye if DexScreener won't give it").
//
// ── WHY COINGECKO, AND WHAT IT COVERS ──
// DexScreener's priceChange stops at h24 and no other integration in the repo
// returns 7d. Measured on the live board (119 pairs): CoinGecko maps 72 by
// exact contract address and returns a 7d figure for 64 (54%) — the majors
// and most Base / BSC / Ethereum / HyperEVM tokens; fresh pump.fun memes are
// not listed and coins under 7 days old return null. Birdeye and CMC need a
// key too and cover less per credit (research workflow wf_81ed7fcc-ac1).
//
// ── WHAT THE VERIFIERS REQUIRED, AND WHERE IT IS ──
//   • A KEY in production. CoinGecko's keyless API "is not suitable for
//     production workloads, scheduled polling" and throttles after ~5
//     calls/min per (shared) IP. `cgConfig()` returns null without
//     COINGECKO_API_KEY when NODE_ENV is "production" — the step then skips
//     and 1h / 24h are untouched. (Keyless is allowed only off-production:
//     local runs and scripts.)
//   • Strict mapping (`buildContractIndex`): keyed on (platform, address),
//     never on address alone (the same EVM address is different coins on
//     different chains); EVM addresses trimmed + lowercased on BOTH sides,
//     Solana exact; NO symbol or name fallback; an address that resolves to
//     more than one id maps to NOTHING.
//   • An asserted chain → platform map (`PLATFORMS`), each EVM platform's
//     chain_identifier verified against /asset_platforms before it is used.
//   • Join /coins/markets by the returned `id`, never by position; only the
//     7d field is taken (1h and 24h stay DexScreener's). A price that
//     disagrees with the board's by more than PRICE_SANITY refuses the
//     reading (a guard against a wrong-token mapping).
//   • Cadence: the 7d step runs at most every SEVEN_DAY_EVERY_MS (CoinGecko's
//     7d is a periodic snapshot); the 4 MB contract list is fetched at most
//     every LIST_COOLDOWN_MS, only when a row's mapping is unchecked or older
//     than MAP_TTL_MS.
//   • Errors / 429 / timeouts keep the last known reading (never blank the
//     column), honour no retry within the invocation, and the read route
//     expires a reading older than 24h to null (CoinGecko ToS §6.1).

import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { isMissingColumn } from "./legacyColumns";

/** Our MarketToken.chain → CoinGecko asset platform, with the EVM chain id
 *  /asset_platforms must report for it. */
export const PLATFORMS: Record<string, { platform: string; chainIdentifier: number | null }> = {
  solana: { platform: "solana", chainIdentifier: null },
  ethereum: { platform: "ethereum", chainIdentifier: 1 },
  base: { platform: "base", chainIdentifier: 8453 },
  bsc: { platform: "binance-smart-chain", chainIdentifier: 56 },
  hyperevm: { platform: "hyperevm", chainIdentifier: 999 },
  robinhood: { platform: "robinhood", chainIdentifier: 4663 },
};

export const SEVEN_DAY_EVERY_MS = 20 * 60 * 1000;
export const MAP_TTL_MS = 24 * 60 * 60 * 1000;
export const LIST_COOLDOWN_MS = 6 * 60 * 60 * 1000;
export const SEVEN_DAY_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** A CoinGecko price outside [1/(1+x), 1+x] of the board's refuses the row. */
export const PRICE_SANITY = 0.33;
const MARKETS_BATCH = 250;
const FETCH_TIMEOUT_MS = 10_000;

// ─────────────────────────────────────────────────────────────────────────
// Pure functions (executed by scripts/verify-dex-7d.ts)

export function isEvm(chain: string): boolean {
  return chain !== "solana";
}

/** EVM: trimmed + lowercased. Solana: trimmed, case kept (base58). */
export function normalizeAddress(chain: string, address: string): string {
  const a = address.trim();
  return isEvm(chain) ? a.toLowerCase() : a;
}

/** The platforms whose /asset_platforms entry matches our asserted map. A
 *  platform missing from the response, or with another chain id, is NOT
 *  used — its rows simply get no 7d. */
export function verifiedPlatforms(
  assetPlatforms: Array<{ id: string; chain_identifier: number | null }>
): Set<string> {
  const ok = new Set<string>();
  for (const [, want] of Object.entries(PLATFORMS)) {
    const hit = assetPlatforms.find((p) => p.id === want.platform);
    if (!hit) continue;
    if (want.chainIdentifier === null || hit.chain_identifier === want.chainIdentifier) ok.add(want.platform);
  }
  return ok;
}

/** (platform, normalized address) → coin id; an address claimed by more
 *  than one id on the same platform maps to null (refused, never ids[0]). */
export function buildContractIndex(
  coins: Array<{ id: string; platforms?: Record<string, string | null> | null }>,
  platforms: Set<string>
): Map<string, string | null> {
  const idx = new Map<string, string | null>();
  const chainOf = new Map(Object.entries(PLATFORMS).map(([chain, p]) => [p.platform, chain]));
  for (const c of coins) {
    for (const [platform, address] of Object.entries(c.platforms ?? {})) {
      if (!address || !platforms.has(platform)) continue;
      const chain = chainOf.get(platform);
      if (!chain) continue;
      const key = `${platform}:${normalizeAddress(chain, address)}`;
      const prev = idx.get(key);
      if (prev === undefined) idx.set(key, c.id);
      else if (prev !== c.id) idx.set(key, null);
    }
  }
  return idx;
}

/** The coin id for one board row, or null (unmapped / ambiguous / platform
 *  not verified). */
export function coinIdFor(
  idx: Map<string, string | null>,
  chain: string,
  tokenAddress: string
): string | null {
  const p = PLATFORMS[chain];
  if (!p) return null;
  return idx.get(`${p.platform}:${normalizeAddress(chain, tokenAddress)}`) ?? null;
}

/** A 7d figure beyond this is not a price change we can trust or store
 *  (the column is Decimal(10,4), max 999,999.9999): refused, not written. */
export const MAX_ABS_7D_PCT = 100_000;

export type SevenDayVerdict =
  | { kind: "value"; pct: number | null }
  | { kind: "keep" }
  | { kind: "refuse"; reason: "PRICE_MISMATCH" | "OUT_OF_RANGE" };

/** One row's verdict from the /coins/markets response, JOINED BY ID:
 *  missing id → keep the last known reading; a price that disagrees with
 *  the board's → refuse; otherwise the 7d figure (null under 7 days). */
export function verdictFor(
  byId: Map<string, { current_price: number | null; price_change_percentage_7d_in_currency: number | null }>,
  coinId: string,
  boardPriceUsd: number | null
): SevenDayVerdict {
  const m = byId.get(coinId);
  if (!m) return { kind: "keep" };
  const cg = typeof m.current_price === "number" ? m.current_price : null;
  if (cg && boardPriceUsd && cg > 0 && boardPriceUsd > 0) {
    const ratio = cg / boardPriceUsd;
    if (ratio > 1 + PRICE_SANITY || ratio < 1 / (1 + PRICE_SANITY)) {
      return { kind: "refuse", reason: "PRICE_MISMATCH" };
    }
  }
  const v = m.price_change_percentage_7d_in_currency;
  if (typeof v !== "number" || !Number.isFinite(v)) return { kind: "value", pct: null };
  if (Math.abs(v) >= MAX_ABS_7D_PCT) return { kind: "refuse", reason: "OUT_OF_RANGE" };
  return { kind: "value", pct: Math.round(v * 10_000) / 10_000 };
}

/** A stored reading the read route may serve: within 24h of our fetch. */
export function servable7d(pct: number | null, at: Date | null, now = Date.now()): number | null {
  if (pct === null || at === null) return null;
  return now - at.getTime() > SEVEN_DAY_MAX_AGE_MS ? null : pct;
}

// ─────────────────────────────────────────────────────────────────────────
// The fetch layer

export function cgConfig(env: NodeJS.ProcessEnv = process.env): {
  base: string;
  headers: Record<string, string>;
  keyless: boolean;
} | null {
  const key = env.COINGECKO_API_KEY?.trim();
  if (key) {
    const pro = (env.COINGECKO_API_TIER ?? "").trim().toLowerCase() === "pro";
    return pro
      ? { base: "https://pro-api.coingecko.com/api/v3", headers: { "x-cg-pro-api-key": key }, keyless: false }
      : { base: "https://api.coingecko.com/api/v3", headers: { "x-cg-demo-api-key": key }, keyless: false };
  }
  // Never keyless in production (CoinGecko: not for scheduled polling).
  if (env.NODE_ENV === "production") return null;
  return { base: "https://api.coingecko.com/api/v3", headers: {}, keyless: true };
}

class CgHttpError extends Error {
  constructor(public status: number, public path: string) {
    super(`CoinGecko ${status} on ${path}`);
  }
}

async function cgGet<T>(cfg: NonNullable<ReturnType<typeof cgConfig>>, path: string): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`${cfg.base}${path}`, {
      headers: { accept: "application/json", ...cfg.headers },
      signal: ctrl.signal,
      cache: "no-store",
    });
    if (!res.ok) throw new CgHttpError(res.status, path.split("?")[0]);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export type SevenDayResult = {
  ran: boolean;
  skipped: null | "NO_KEY" | "CADENCE" | "COLUMNS_MISSING" | "NO_ROWS";
  keyless: boolean;
  listRefreshed: boolean;
  mapped: number;
  written: number;
  nulls: number;
  kept: number;
  refused: number;
  error: string | null;
  /** Write batches that failed (each batch fails alone; the rest go on). */
  batchErrors: number;
};

/** Time one CoinGecko call may take, plus margin — the step does not START a
 *  call with less than this left before its deadline. */
const CALL_RESERVE_MS = FETCH_TIMEOUT_MS + 2_000;

/** The sync's 7d step. Never throws; never blanks a stored reading on error. */
export async function runSevenDayStep(
  now = new Date(),
  /** Epoch ms the whole invocation must be done by (the cron's maxDuration
   *  minus a margin). The step never starts a call it cannot finish. */
  deadlineAt = Number.POSITIVE_INFINITY
): Promise<SevenDayResult> {
  const out: SevenDayResult = {
    ran: false,
    skipped: null,
    keyless: false,
    listRefreshed: false,
    mapped: 0,
    written: 0,
    nulls: 0,
    kept: 0,
    refused: 0,
    error: null,
    batchErrors: 0,
  };
  const timeLeft = () => deadlineAt - Date.now();
  const cfg = cgConfig();
  if (!cfg) {
    out.skipped = "NO_KEY";
    return out;
  }
  out.keyless = cfg.keyless;

  let rows: Array<{
    id: string;
    chain: string;
    tokenAddress: string;
    priceUsd: Prisma.Decimal | null;
    coingeckoId: string | null;
    coingeckoCheckedAt: Date | null;
    change7dAt: Date | null;
  }>;
  try {
    rows = await prisma.marketToken.findMany({
      select: {
        id: true,
        chain: true,
        tokenAddress: true,
        priceUsd: true,
        coingeckoId: true,
        coingeckoCheckedAt: true,
        change7dAt: true,
      },
    });
  } catch (err) {
    if (isMissingColumn(err)) {
      console.error("[market-tokens:7d] 7d columns missing — apply prisma/sql/2026-10-24-market-token-7d.sql");
      out.skipped = "COLUMNS_MISSING";
      return out;
    }
    out.error = (err as Error).message;
    return out;
  }
  if (rows.length === 0) {
    out.skipped = "NO_ROWS";
    return out;
  }
  const t = now.getTime();
  const newest7d = rows.reduce((acc, r) => Math.max(acc, r.change7dAt?.getTime() ?? 0), 0);
  if (newest7d && t - newest7d < SEVEN_DAY_EVERY_MS) {
    out.skipped = "CADENCE";
    return out;
  }
  out.ran = true;
  // One write batch failing (one bad row) must not cost the others.
  const runBatches = async (ops: Prisma.PrismaPromise<unknown>[]) => {
    for (let i = 0; i < ops.length; i += 50) {
      try {
        await prisma.$transaction(ops.slice(i, i + 50));
      } catch (err) {
        out.batchErrors++;
        console.error("[market-tokens:7d] write batch failed:", (err as Error).message);
      }
    }
  };

  try {
    // ── The contract → id map, rebuilt at most every LIST_COOLDOWN_MS and only
    // when some row's mapping is unchecked or older than MAP_TTL_MS.
    const lastListAt = rows.reduce((acc, r) => Math.max(acc, r.coingeckoCheckedAt?.getTime() ?? 0), 0);
    const stale = rows.some((r) => !r.coingeckoCheckedAt || t - r.coingeckoCheckedAt.getTime() > MAP_TTL_MS);
    if (stale && (!lastListAt || t - lastListAt > LIST_COOLDOWN_MS) && timeLeft() > 2 * CALL_RESERVE_MS) {
      const assetPlatforms = await cgGet<Array<{ id: string; chain_identifier: number | null }>>(cfg, "/asset_platforms");
      const platforms = verifiedPlatforms(assetPlatforms);
      const coins = await cgGet<Array<{ id: string; platforms?: Record<string, string | null> }>>(cfg, "/coins/list?include_platform=true");
      const idx = buildContractIndex(coins, platforms);
      const updates = rows.map((r) => {
        const id = coinIdFor(idx, r.chain, r.tokenAddress);
        r.coingeckoId = id;
        r.coingeckoCheckedAt = now;
        return prisma.marketToken.update({
          where: { id: r.id },
          // A row that lost its mapping loses its reading with it.
          data: id
            ? { coingeckoId: id, coingeckoCheckedAt: now }
            : { coingeckoId: null, coingeckoCheckedAt: now, change7dPct: null, change7dAt: null },
          select: { id: true },
        });
      });
      await runBatches(updates);
      out.listRefreshed = true;
    }

    // ── The 7d figures, one /coins/markets call per 250 ids, joined by id.
    const mapped = rows.filter((r) => r.coingeckoId);
    out.mapped = mapped.length;
    const ids = [...new Set(mapped.map((r) => r.coingeckoId as string))];
    const byId = new Map<string, { current_price: number | null; price_change_percentage_7d_in_currency: number | null }>();
    for (let i = 0; i < ids.length; i += MARKETS_BATCH) {
      if (timeLeft() < CALL_RESERVE_MS) {
        out.error = "DEADLINE";
        break;
      }
      const chunk = ids.slice(i, i + MARKETS_BATCH);
      const page = await cgGet<
        Array<{ id: string; current_price: number | null; price_change_percentage_7d_in_currency: number | null }>
      >(
        cfg,
        `/coins/markets?vs_currency=usd&ids=${encodeURIComponent(chunk.join(","))}&per_page=${MARKETS_BATCH}&page=1&price_change_percentage=7d`
      );
      for (const m of page) byId.set(m.id, m);
    }
    const writes: Prisma.PrismaPromise<unknown>[] = [];
    for (const r of mapped) {
      const v = verdictFor(byId, r.coingeckoId as string, r.priceUsd === null ? null : Number(r.priceUsd));
      if (v.kind === "keep") {
        out.kept++;
        continue;
      }
      const pct = v.kind === "value" ? v.pct : null;
      if (v.kind === "refuse") out.refused++;
      else if (pct === null) out.nulls++;
      else out.written++;
      writes.push(
        prisma.marketToken.update({
          where: { id: r.id },
          data: { change7dPct: pct === null ? null : new Prisma.Decimal(pct), change7dAt: now },
          select: { id: true },
        })
      );
    }
    await runBatches(writes);
  } catch (err) {
    // 429 / timeout / 5xx: the stored readings stand; the next run retries.
    out.error = err instanceof CgHttpError ? `HTTP_${err.status}` : (err as Error).name === "AbortError" ? "TIMEOUT" : (err as Error).message;
    console.error("[market-tokens:7d] step failed:", out.error);
  }
  return out;
}
