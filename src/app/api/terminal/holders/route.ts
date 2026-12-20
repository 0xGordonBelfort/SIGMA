// /api/terminal/holders — top-10 holder concentration for one token.
//
// GET ?mint=<mint pubkey>
// → 200 { top10Pct: number | null, breakdown: { label: string; pct: number }[] }
// → 404 { error: "NOT_FOUND" } when no TokenLaunch exists for that mint
//
// Reads the chain directly (getTokenLargestAccounts + mint supply) via the
// shared devnet Connection. The entry matching the creator's ATA is labeled
// "Dev" (fieldMap: holders.breakdown[], first = 'Dev'); the rest are "#n".
// Results are cached in-memory for 30s per mint; RPC failures degrade to
// { top10Pct: null, breakdown: [] } so the popover renders empty, not broken.
// Public read — same exposure as the other token data routes, and therefore
// bounded the same way as /api/launchpad/[mint]/holders: known-mint gate,
// capped cache, coalesced misses, failures never cached.

import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import {
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { prisma } from "@/lib/prisma";
import { getConnection } from "@/lib/solanaConfig";
import { deriveSigmaVault, isSigmaConfigured } from "@/lib/solana/programs";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

interface HoldersPayload {
  top10Pct: number | null;
  breakdown: { label: string; pct: number }[];
}

/** Internal only — the `cacheable` flag never reaches the response body. */
interface HoldersResult {
  payload: HoldersPayload;
  /** False when the chain read failed: the empty payload is a placeholder,
   *  not an answer, and pinning it for the whole TTL would hide recovery. */
  cacheable: boolean;
}

const CACHE_TTL_MS = 30_000;

// Per-IP ceiling on the paths that can spend a DB read + two RPC calls (audit
// #33). Cache hits are answered before it — they cost nothing, and a shared
// NAT browsing the board should not be throttled on them. Per-instance only;
// see the caveat at the top of src/lib/rateLimit.ts.
const MISS_LIMIT = { max: 120, windowMs: 60_000 };

// Same data for every caller, so the CDN may hold it briefly. Kept under the
// in-memory TTL so the edge never serves something older than this route would.
const PUBLIC_CACHE = { "cache-control": "public, s-maxage=15, stale-while-revalidate=30" };
// The key is caller-supplied, so an unbounded Map grows without limit under a
// loop of random (but well-formed) mints. /api/launchpad/[mint]/holders hit the
// same problem first; this mirrors its bounds.
const MAX_CACHE_ENTRIES = 500;
const cache = new Map<string, { at: number; payload: HoldersPayload }>();
// Coalesce concurrent misses so a burst on a trending token costs ONE chain read.
const inflight = new Map<string, Promise<HoldersResult>>();

function putCache(key: string, payload: HoldersPayload) {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    // Drop the oldest insertion (Map preserves insertion order).
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), payload });
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const mint = searchParams.get("mint");
  if (!mint) {
    return NextResponse.json({ error: "MINT_REQUIRED" }, { status: 400 });
  }
  let mintPk: PublicKey;
  try {
    mintPk = new PublicKey(mint);
  } catch {
    return NextResponse.json({ error: "INVALID_MINT" }, { status: 400 });
  }

  const key = mintPk.toBase58();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return NextResponse.json(hit.payload, { headers: PUBLIC_CACHE });
  }
  if (hit) cache.delete(key);

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`terminal:holders:${ip}`, MISS_LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Only spend RPC on a mint we actually know about. The board this serves is
  // entirely TokenLaunch-backed, so anything else is an unauthenticated caller
  // burning two provider calls per random base58 string. Doubles as the
  // creator lookup the "Dev" label needs, so it costs no extra query.
  const launch = await prisma.tokenLaunch
    .findUnique({ where: { mint: key }, select: { creatorAddress: true } })
    .catch(() => null);
  if (!launch) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const existing = inflight.get(key);
  if (existing) {
    const r = await existing;
    return NextResponse.json(r.payload, r.cacheable ? { headers: PUBLIC_CACHE } : undefined);
  }
  const job = computeHolders(mintPk, launch.creatorAddress).finally(() =>
    inflight.delete(key)
  );
  inflight.set(key, job);
  const result = await job;
  if (result.cacheable) putCache(key, result.payload);
  // A failed read is a placeholder, not an answer — never let the edge pin it.
  return NextResponse.json(
    result.payload,
    result.cacheable ? { headers: PUBLIC_CACHE } : undefined
  );
}

async function computeHolders(
  mintPk: PublicKey,
  creatorAddress: string | null
): Promise<HoldersResult> {
  try {
    const conn = getConnection();
    const [largest, supply] = await Promise.all([
      conn.getTokenLargestAccounts(mintPk),
      conn.getTokenSupply(mintPk),
    ]);
    const supplyRaw = BigInt(supply.value.amount);
    if (supplyRaw <= 0n) {
      return { payload: { top10Pct: null, breakdown: [] }, cacheable: true };
    }

    // Creator's ATA — lets us tag the dev's slot. A malformed stored address
    // just costs us the label, so the derivation failure is non-fatal.
    let devAta: string | null = null;
    if (creatorAddress) {
      try {
        // Derive under the mint's own token program: post-pivot launches are
        // Token-2022, whose ATA differs from the legacy SPL-Token one.
        const mintAcct = await conn.getAccountInfo(mintPk);
        const tokenProgram =
          mintAcct && mintAcct.owner.equals(TOKEN_2022_PROGRAM_ID)
            ? TOKEN_2022_PROGRAM_ID
            : TOKEN_PROGRAM_ID;
        devAta = getAssociatedTokenAddressSync(
          mintPk,
          new PublicKey(creatorAddress),
          false,
          tokenProgram
        ).toBase58();
      } catch {
        devAta = null;
      }
    }

    // The protocol's curve vault holds nearly the whole supply before
    // graduation — it isn't a holder, so drop it from the ranking and
    // measure concentration against the circulating remainder.
    let vaultToken: string | null = null;
    if (isSigmaConfigured()) {
      try {
        vaultToken = deriveSigmaVault(mintPk)[0].toBase58();
      } catch {
        vaultToken = null;
      }
    }
    const holders = largest.value.filter(
      (acc) => acc.address.toBase58() !== vaultToken
    );
    const vaultRaw = largest.value
      .filter((acc) => acc.address.toBase58() === vaultToken)
      .reduce((sum, acc) => sum + BigInt(acc.amount), 0n);
    const circulatingRaw = supplyRaw - vaultRaw;
    if (circulatingRaw <= 0n) {
      return { payload: { top10Pct: null, breakdown: [] }, cacheable: true };
    }

    // Floor to basis points in bigint, then to a 2-dp percentage.
    const pctOf = (raw: string) =>
      Number((BigInt(raw) * 10_000n) / circulatingRaw) / 100;

    const breakdown = holders.slice(0, 10).map((acc, i) => ({
      label: acc.address.toBase58() === devAta ? "Dev" : `#${i + 1}`,
      pct: pctOf(acc.amount),
    }));
    const top10Pct = Number(
      breakdown.reduce((sum, b) => sum + b.pct, 0).toFixed(2)
    );
    return { payload: { top10Pct, breakdown }, cacheable: true };
  } catch (e) {
    console.warn(
      "[terminal/holders] RPC scan failed:",
      e instanceof Error ? e.message : e
    );
    return { payload: { top10Pct: null, breakdown: [] }, cacheable: false };
  }
}
