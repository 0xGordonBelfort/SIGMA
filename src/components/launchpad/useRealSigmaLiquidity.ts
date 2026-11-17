"use client";

// useRealSigmaLiquidity — the Liquidity surface's REAL data, for viewers with
// the demo switch off.
//
// Pools: the graduated Solana launches (/api/launchpad/live, phase
// "graduated") with their Sigma DEX pool read on chain in one batched RPC —
// reserves, the mint's supply (the fee tier is computed from the two, as the
// DEX does on every swap), and whether ["pool_quote", mint] exists
// (a quote-paired pool is left out entirely until the F101 quote-pool client
// path exists — its reserves are not lamports and add/remove would revert). A
// launch with no seeded pool yet (graduated in the DB, not migrated) is left
// out: there is nothing to deposit into.
//
// Positions: GET /api/portfolio/lp, the existing on-chain LP reader, joined to
// the pools above by mint.
//
// `resolvePool(mint)` serves the token view's Add Liquidity deep link for a
// launch outside the list (the list endpoint caps at 100 rows).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { getConnection } from "@/lib/solanaConfig";
import { isDexConfigured } from "@/lib/solana/dexPrograms";
import { decodeDexPoolState, dexPoolStateKeys } from "@/lib/solana/dexPoolState";
import { isEvmMintParam, isValidMintParam } from "@/lib/launchpad/mintParam";
import { isFixtureMint } from "@/lib/launchpad/fixtureMint";
import {
  poolFromLaunch,
  positionFromLp,
  type RealLaunchLite,
  type RealLpRow,
  type RealPoolReserves,
  type SigmaPool,
} from "./liquidityMock";

type LaunchRow = RealLaunchLite & { phase?: string; chain?: string };

/** One graduated launch with its seeded pool's on-chain facts — the raw read.
 *  USD figures are derived from these against the live SOL price, so a price
 *  tick re-derives rows without re-reading anything. */
type RawPool = { launch: LaunchRow; reserves: RealPoolReserves };

/** Read each launch's pool + mint + pool_quote in ONE getMultipleAccountsInfo
 *  and keep the rows that have a seeded pool. */
async function readPools(launches: LaunchRow[]): Promise<RawPool[]> {
  const parsed: { launch: LaunchRow; mint: PublicKey }[] = [];
  for (const l of launches) {
    try {
      parsed.push({ launch: l, mint: new PublicKey(l.mint) });
    } catch {
      // Not a base58 mint (an EVM row slipping through) — not a Sigma DEX pool.
    }
  }
  if (parsed.length === 0) return [];
  const keys = parsed.flatMap(({ mint }) => dexPoolStateKeys(mint));
  const conn = getConnection();
  const infos: Awaited<ReturnType<typeof conn.getMultipleAccountsInfo>> = [];
  // getMultipleAccountsInfo takes at most 100 keys per call; 99 keeps each
  // launch's three accounts in one call, so they are read at one slot.
  for (let i = 0; i < keys.length; i += 99) {
    infos.push(...(await conn.getMultipleAccountsInfo(keys.slice(i, i + 99), "confirmed")));
  }
  const out: RawPool[] = [];
  parsed.forEach(({ launch }, i) => {
    const state = decodeDexPoolState(infos[3 * i], infos[3 * i + 1], infos[3 * i + 2]);
    if (!state || state.pool.lpSupply === 0n) return;
    const { pool, isQuotePool } = state;
    // ⚠️ QUOTE-PAIRED POOLS ARE LEFT OUT until the F101 quote-pool client
    // path exists. Their reserves are pair-asset units, not lamports, and
    // dex.addLiquidity / removeLiquidity here send no quote accounts, so the
    // drawer would size a lamport deposit against the wrong unit and the chain
    // would revert with QuoteVaultMissing after the wallet prompt. A row that
    // promises an action that cannot succeed is worse than no row.
    if (isQuotePool) return;
    out.push({
      launch,
      reserves: { solReserves: pool.solReserves, largeTier: state.largeTier, isQuotePool },
    });
  });
  return out;
}

/** Why a deep-linked pool could not be opened — the caller tells the user. */
export type ResolvePoolResult =
  | { pool: SigmaPool }
  | {
      pool: null;
      /** not-found: no launch for this id (or not a mint at all).
       *  not-graduated: the launch exists but has not graduated (`phase`
       *    says whether it is in presale or on its bonding curve).
       *  no-pool: graduated, but no seeded Sigma DEX pool to deposit into.
       *  dex-off: the Sigma DEX is not configured on this deployment.
       *  unavailable: the lookup failed (network / server error). */
      reason: "not-found" | "not-graduated" | "no-pool" | "dex-off" | "unavailable";
      ticker?: string;
      phase?: string;
    };

export function useRealSigmaLiquidity(enabled: boolean, solUsd: number | null) {
  const [rawPools, setRawPools] = useState<RawPool[]>([]);
  const [lpRows, setLpRows] = useState<RealLpRow[]>([]);
  const [loaded, setLoaded] = useState(false);

  // Load ONCE per enable — the SOL price is NOT a dependency: a price tick
  // re-derives TVL / APR below without refetching /api/launchpad/live, the
  // on-chain pool reads and /api/portfolio/lp.
  useEffect(() => {
    if (!enabled || !isDexConfigured()) {
      setRawPools([]);
      setLpRows([]);
      setLoaded(enabled);
      return;
    }
    let cancelled = false;
    (async () => {
      let realPools: RawPool[] = [];
      try {
        const res = await fetch("/api/launchpad/live", { cache: "no-store" });
        const body = (await res.json().catch(() => null)) as { launches?: LaunchRow[] } | null;
        const graduated = (body?.launches ?? []).filter(
          (l) => l.phase === "graduated" && (l.chain ?? "solana") === "solana"
        );
        realPools = await readPools(graduated);
      } catch {
        realPools = [];
      }
      if (cancelled) return;
      setRawPools(realPools);
      let rows: RealLpRow[] = [];
      try {
        const res = await fetch("/api/portfolio/lp", { cache: "no-store" });
        if (res.ok) {
          const body = (await res.json().catch(() => null)) as { lpPositions?: RealLpRow[] } | null;
          rows = body?.lpPositions ?? [];
        }
      } catch {
        rows = [];
      }
      if (cancelled) return;
      setLpRows(rows);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  const pools = useMemo(() => {
    const out = rawPools.map(({ launch, reserves }) => poolFromLaunch(launch, reserves, solUsd));
    out.sort((a, b) => b.volume24hUsd - a.volume24hUsd);
    return out;
  }, [rawPools, solUsd]);

  const positions = useMemo(() => {
    const byMint = new Map(pools.map((p) => [p.mint, p]));
    return lpRows.flatMap((row) => {
      const pool = byMint.get(row.poolId);
      return pool ? [positionFromLp(row, pool)] : [];
    });
  }, [pools, lpRows]);

  // The latest price, read at resolve time without re-creating the callback.
  const solUsdRef = useRef(solUsd);
  solUsdRef.current = solUsd;

  /** A single launch's pool, for a deep link outside the listed rows. Says
   *  WHY when there is none, so the caller can tell the user. The id is
   *  shape-checked first: a non-mint never reaches /api/launchpad/<id>. */
  const resolvePool = useCallback(async (id: string): Promise<ResolvePoolResult> => {
    // A feed repost id is `${mint}-…`; base58 has no "-", so the mint is the head.
    const mint = id.split("-")[0] ?? "";
    // Sigma DEX pools are Solana only — an EVM address has none either. A
    // demo fixture mint (…sigma, over-length by design) is still looked up so
    // a fixture coin on its curve gets the same graduation answer.
    const shapeOk = (isValidMintParam(mint) && !isEvmMintParam(mint)) || isFixtureMint(mint);
    if (!shapeOk) return { pool: null, reason: "not-found" };
    try {
      const res = await fetch(`/api/launchpad/${encodeURIComponent(mint)}`, { cache: "no-store" });
      if (res.status === 400 || res.status === 404) return { pool: null, reason: "not-found" };
      if (!res.ok) return { pool: null, reason: "unavailable" };
      const body = (await res.json().catch(() => null)) as { launch?: LaunchRow; fixture?: boolean } | null;
      if (!body?.launch) return { pool: null, reason: "not-found" };
      const ticker = body.launch.ticker;
      const phase = body.launch.phase;
      if (phase && phase !== "graduated") {
        return { pool: null, reason: "not-graduated", ticker, phase };
      }
      // A graduated fixture has no on-chain pool to read (a fixture pool
      // would already have matched the listed rows).
      if (body.fixture) return { pool: null, reason: "no-pool", ticker };
      if (!isDexConfigured()) return { pool: null, reason: "dex-off", ticker };
      const [raw] = await readPools([body.launch]);
      if (!raw) return { pool: null, reason: "no-pool", ticker };
      return { pool: poolFromLaunch(raw.launch, raw.reserves, solUsdRef.current) };
    } catch {
      return { pool: null, reason: "unavailable" };
    }
  }, []);

  return { pools, positions, loaded, resolvePool };
}
