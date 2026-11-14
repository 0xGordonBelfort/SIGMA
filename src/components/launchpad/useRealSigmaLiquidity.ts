"use client";

// useRealSigmaLiquidity — the Liquidity surface's REAL data, for viewers with
// the demo switch off.
//
// Pools: the graduated Solana launches (/api/launchpad/live, phase
// "graduated") with their Sigma DEX pool read on chain in one batched RPC —
// reserves, the large_cap tier flag, and whether ["pool_quote", mint] exists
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

import { useCallback, useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { getConnection } from "@/lib/solanaConfig";
import { DEX_PROGRAM_ID, deriveDexPool, isDexConfigured } from "@/lib/solana/dexPrograms";
import { decodePoolAccount } from "@/lib/solana/dexPoolDecode";
import {
  poolFromLaunch,
  positionFromLp,
  type RealLaunchLite,
  type RealLpRow,
  type SigmaPool,
  type SigmaPosition,
} from "./liquidityMock";

type LaunchRow = RealLaunchLite & { phase?: string; chain?: string };

function poolQuotePda(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("pool_quote"), mint.toBuffer()], DEX_PROGRAM_ID)[0];
}

/** Read each launch's pool + pool_quote in ONE getMultipleAccountsInfo and
 *  build the rows that have a seeded pool. */
async function readPools(launches: LaunchRow[], solUsd: number | null): Promise<SigmaPool[]> {
  const parsed: { launch: LaunchRow; mint: PublicKey }[] = [];
  for (const l of launches) {
    try {
      parsed.push({ launch: l, mint: new PublicKey(l.mint) });
    } catch {
      // Not a base58 mint (an EVM row slipping through) — not a Sigma DEX pool.
    }
  }
  if (parsed.length === 0) return [];
  const keys = parsed.flatMap(({ mint }) => [deriveDexPool(mint)[0], poolQuotePda(mint)]);
  const conn = getConnection();
  const infos: Awaited<ReturnType<typeof conn.getMultipleAccountsInfo>> = [];
  // getMultipleAccountsInfo takes at most 100 keys per call.
  for (let i = 0; i < keys.length; i += 100) {
    infos.push(...(await conn.getMultipleAccountsInfo(keys.slice(i, i + 100), "confirmed")));
  }
  const out: SigmaPool[] = [];
  parsed.forEach(({ launch }, i) => {
    const poolAcc = infos[2 * i];
    if (!poolAcc || !poolAcc.owner.equals(DEX_PROGRAM_ID)) return;
    const pool = decodePoolAccount(poolAcc.data);
    if (!pool || pool.lpSupply === 0n) return;
    // ⚠️ QUOTE-PAIRED POOLS ARE LEFT OUT until the F101 quote-pool client
    // path exists. Their reserves are pair-asset units, not lamports, and
    // dex.addLiquidity / removeLiquidity here send no quote accounts, so the
    // drawer would size a lamport deposit against the wrong unit and the chain
    // would revert with QuoteVaultMissing after the wallet prompt. A row that
    // promises an action that cannot succeed is worse than no row.
    const isQuotePool = infos[2 * i + 1] != null;
    if (isQuotePool) return;
    out.push(
      poolFromLaunch(
        launch,
        { solReserves: pool.solReserves, largeCap: pool.largeCap, isQuotePool },
        solUsd
      )
    );
  });
  return out;
}

export function useRealSigmaLiquidity(enabled: boolean, solUsd: number | null) {
  const [pools, setPools] = useState<SigmaPool[]>([]);
  const [positions, setPositions] = useState<SigmaPosition[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!enabled || !isDexConfigured()) {
      setPools([]);
      setPositions([]);
      setLoaded(enabled);
      return;
    }
    let cancelled = false;
    (async () => {
      let realPools: SigmaPool[] = [];
      try {
        const res = await fetch("/api/launchpad/live", { cache: "no-store" });
        const body = (await res.json().catch(() => null)) as { launches?: LaunchRow[] } | null;
        const graduated = (body?.launches ?? []).filter(
          (l) => l.phase === "graduated" && (l.chain ?? "solana") === "solana"
        );
        realPools = await readPools(graduated, solUsd);
      } catch {
        realPools = [];
      }
      if (cancelled) return;
      realPools.sort((a, b) => b.volume24hUsd - a.volume24hUsd);
      setPools(realPools);
      let realPositions: SigmaPosition[] = [];
      try {
        const res = await fetch("/api/portfolio/lp", { cache: "no-store" });
        if (res.ok) {
          const body = (await res.json().catch(() => null)) as { lpPositions?: RealLpRow[] } | null;
          const byMint = new Map(realPools.map((p) => [p.mint, p]));
          realPositions = (body?.lpPositions ?? []).flatMap((row) => {
            const pool = byMint.get(row.poolId);
            return pool ? [positionFromLp(row, pool)] : [];
          });
        }
      } catch {
        realPositions = [];
      }
      if (cancelled) return;
      setPositions(realPositions);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, solUsd]);

  /** A single launch's pool, for a deep link outside the listed rows. Null
   *  when the launch is unknown or its pool is not seeded yet. */
  const resolvePool = useCallback(
    async (mint: string): Promise<SigmaPool | null> => {
      if (!isDexConfigured()) return null;
      try {
        const res = await fetch(`/api/launchpad/${encodeURIComponent(mint)}`, { cache: "no-store" });
        if (!res.ok) return null;
        const body = (await res.json().catch(() => null)) as { launch?: LaunchRow; fixture?: boolean } | null;
        if (!body?.launch || body.fixture) return null;
        const [pool] = await readPools([body.launch], solUsd);
        return pool ?? null;
      } catch {
        return null;
      }
    },
    [solUsd]
  );

  return { pools, positions, loaded, resolvePool };
}
