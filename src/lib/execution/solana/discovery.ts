// Pool discovery for the in-house Solana aggregator.
//
// ── THE PROBLEM DISCOVERY NORMALLY HAS, AND WHY WE DON'T HAVE IT ──
// Finding every pool for a mint usually means getProgramAccounts with memcmp
// filters over each AMM program — a scan that public RPCs disable outright and
// paid ones bill heavily for. That single requirement is what usually makes an
// in-house aggregator a paid-infrastructure project.
//
// We already avoid it. The MarketToken sweep ingests DexScreener, whose token
// endpoint enumerates EVERY pair for a mint with its venue and depth. So
// discovery is a lookup we already pay for, and the RPC is only asked to read
// a handful of SPECIFIC accounts — getMultipleAccounts, which every endpoint
// serves cheaply.
//
// ── THE VENDOR IS A DIRECTORY, NOT AN ORACLE ──
// We take exactly two things from DexScreener: which addresses are pools, and
// roughly how deep they are (to bound the work). Every number that reaches a
// user is read from chain. This is not fussiness — GIRLCOIN's pair reports a
// priceNative of 5.286e-8 against reserves of 609,834,306 base / 14.7378 quote,
// and 609,834,306 × 5.286e-8 = 32.2, not 14.7. The vendor's own price and its
// own reserves are mutually inconsistent, because that price is a last-trade
// print and not the pool's marginal price. Quote from it and every fill on a
// thin pool is wrong by the gap.

// NOTE: deliberately NOT `import "server-only"`, matching router.ts.
//
// This module is imported by the verification harness in scripts/, and
// `server-only` resolves to a module that THROWS outside a React Server
// Component — it would kill any plain Node entry point at startup, and
// `tsc --noEmit` would not catch it because the types resolve fine.
//
// Unlike router.ts there is no transitive `@/lib/prisma` import to keep this
// out of a browser bundle, so the guard is by convention: nothing here is
// imported from a "use client" module, and the RPC URL it reads is a
// server-side variable that would be `undefined` in the browser anyway
// (falling back to the public endpoint rather than leaking a paid key).
import bs58 from "bs58";
import {
  CONCENTRATED,
  decodePool,
  type PoolRefs,
  type PoolState,
  type Priced,
} from "./venues";
import { mainnetRpcUrl, hasDedicatedMainnetRpc } from "@/lib/solana/mainnetRpc";

/**
 * Mainnet, always — delegated to @/lib/solana/mainnetRpc.
 *
 * This copy was already CORRECT (no SOLANA_RPC_URL fallback, unlike the four
 * that were), so this is not a bug fix. It is here because mainnetRpc.ts names
 * "the in-house aggregator's pool reads" in its caller list, and that was not
 * true while this file resolved the endpoint itself. Delegating makes the
 * claim true and removes the last place the preference could drift.
 */
function rpcUrl(): string {
  return mainnetRpcUrl();
}

/**
 * True when a real mainnet endpoint is configured rather than the public one.
 *
 * NOTE: no callers repo-wide today. Kept as a delegation rather than deleted
 * because it is the natural pair to rpcUrl() and costs nothing; if it is still
 * unused next time someone reads this, delete it.
 */
export function hasDedicatedRpc(): boolean {
  return hasDedicatedMainnetRpc();
}

type RpcOpts = { retries?: number };

async function rpc<T>(method: string, params: unknown[], opts: RpcOpts = {}): Promise<T> {
  const retries = opts.retries ?? 3;
  let lastErr = "";
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(rpcUrl(), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(12_000),
      });
      const json = await res.json();
      if (!json.error) return json.result as T;
      lastErr = JSON.stringify(json.error);
      // 429 on the shared public endpoint is expected under any real load and
      // is the single strongest argument for SOLANA_MAINNET_RPC_URL.
      if (json.error?.code !== 429 && !/rate/i.test(lastErr)) break;
    } catch (err) {
      lastErr = String(err);
    }
    await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
  }
  throw new Error(`solana rpc ${method} failed: ${lastErr}`);
}

/* ── Candidate pools from the directory ──────────────────────── */

export type Candidate = { pool: string; dexId: string; liquidityUsd: number };

/** A Solana address in base58 — 32 bytes encodes to 32..44 characters. Used
 *  to refuse anything that is not an address BEFORE it reaches a URL path. */
const MINT_BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * Every pool address DexScreener knows for a mint, deepest first.
 *
 * `dexId` is carried for diagnostics ONLY. The venue that decides the maths is
 * resolved from the pool account's owner program in loadPools(), because the
 * label is not reliable: "raydium" covers both AMM v4 (constant product) and
 * CLMM (concentrated), which need completely different treatment.
 */
export async function candidatePools(mint: string): Promise<Candidate[]> {
  // The mint is spliced into a URL PATH. Unvalidated, a value containing
  // "/", "..", "?" or "#" reshapes the request: fetch resolves dot-segments
  // and honours an injected query, so a crafted "mint" reaches a DexScreener
  // endpoint other than the one this function says it calls. The host is a
  // literal, so this was never internal-network SSRF — but the value was also
  // never checked to be an address at all. Validate the shape AND encode:
  // base58 contains no URL-reserved characters, so a real mint is byte-for-
  // byte unchanged by encodeURIComponent and only a malformed one is altered.
  if (!MINT_BASE58.test(mint)) {
    throw new Error(`candidatePools: not a base58 Solana address: ${mint}`);
  }
  const res = await fetch(
    `https://api.dexscreener.com/latest/dex/tokens/${encodeURIComponent(mint)}`,
    { signal: AbortSignal.timeout(12_000) }
  );
  if (!res.ok) throw new Error(`dexscreener ${res.status}`);
  const json = (await res.json()) as { pairs?: unknown[] };
  const pairs = Array.isArray(json.pairs) ? json.pairs : [];
  return pairs
    .map((p) => p as Record<string, any>)
    .filter((p) => p.chainId === "solana" && typeof p.pairAddress === "string")
    .map((p) => ({
      pool: p.pairAddress as string,
      dexId: String(p.dexId ?? "?"),
      liquidityUsd: Number(p.liquidity?.usd ?? 0),
    }))
    .sort((a, b) => b.liquidityUsd - a.liquidityUsd);
}

/* ── Reading pools from chain ────────────────────────────────── */

export type LoadResult = {
  states: PoolState[];
  /** Why each rejected candidate was rejected — surfaced, never swallowed. */
  skipped: Array<{ pool: string; dexId: string; reason: string }>;
};

/** getMultipleAccounts caps at 100 addresses per call. */
const MAX_PER_CALL = 100;

type AccountValue = { owner: string; data: [string, string] } | null;

async function getAccounts(addresses: string[]): Promise<AccountValue[]> {
  const out: AccountValue[] = [];
  for (let i = 0; i < addresses.length; i += MAX_PER_CALL) {
    const slice = addresses.slice(i, i + MAX_PER_CALL);
    const res = await rpc<{ value: AccountValue[] }>("getMultipleAccounts", [
      slice,
      { encoding: "base64" },
    ]);
    out.push(...res.value);
  }
  return out;
}

/**
 * Read candidate pools and return the ones we can price honestly.
 *
 * Two round trips regardless of pool count: one for the pool accounts, one for
 * every vault at once. Reserves come from the vaults rather than from any
 * cached figure so a quote is never priced off stale state.
 */
export async function loadPools(
  candidates: Candidate[],
  opts: { max?: number } = {}
): Promise<LoadResult> {
  const take = candidates.slice(0, opts.max ?? 12);
  const skipped: LoadResult["skipped"] = [];
  if (take.length === 0) return { states: [], skipped };

  const accounts = await getAccounts(take.map((c) => c.pool));

  const refs: PoolRefs[] = [];
  take.forEach((cand, i) => {
    const acc = accounts[i];
    if (!acc) {
      skipped.push({ ...cand, reason: "pool account does not exist" });
      return;
    }
    const decoded: Priced<PoolRefs> = decodePool(
      cand.pool,
      acc.owner,
      Buffer.from(acc.data[0], "base64")
    );
    if (!decoded.ok) {
      skipped.push({ ...cand, reason: decoded.reason });
      return;
    }
    refs.push(decoded.value);
  });

  if (refs.length === 0) return { states: [], skipped };

  // One batched read for every vault on every surviving pool.
  const vaultAddrs = refs.flatMap((r) => [r.baseVault, r.quoteVault]);
  const vaults = await rpc<{ value: Array<{ data: [string, string] } | null> }>(
    "getMultipleAccounts",
    [vaultAddrs, { encoding: "base64" }]
  );

  const states: PoolState[] = [];
  refs.forEach((r, i) => {
    const base = vaults.value[i * 2];
    const quote = vaults.value[i * 2 + 1];
    if (!base || !quote) {
      skipped.push({ pool: r.pool, dexId: r.venue, reason: "vault account missing" });
      return;
    }
    // SPL token account: amount is a u64 at offset 64 in both Token and
    // Token-2022 (the 2022 extensions are appended AFTER the base layout, so
    // this offset is shared). PumpSwap base vaults are Token-2022 and quote
    // vaults are classic SPL — one decode covers both only because of that.
    const baseReserve = Buffer.from(base.data[0], "base64").readBigUInt64LE(64);
    const quoteReserve = Buffer.from(quote.data[0], "base64").readBigUInt64LE(64);
    if (baseReserve <= 0n || quoteReserve <= 0n) {
      skipped.push({ pool: r.pool, dexId: r.venue, reason: "pool is empty" });
      return;
    }
    states.push({ ...r, baseReserve, quoteReserve });
  });

  return { states, skipped };
}

/** Convenience: discover + read in one call. */
export async function poolsForMint(
  mint: string,
  opts: { max?: number } = {}
): Promise<LoadResult> {
  return loadPools(await candidatePools(mint), opts);
}

/** Human-readable venue name for a program we refuse to price. */
export function concentratedName(owner: string): string | null {
  return CONCENTRATED[owner] ?? null;
}

/** Exported for the verification harness. */
export const __rpc = rpc;
export const __bs58 = bs58;
