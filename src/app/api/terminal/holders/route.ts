// /api/terminal/holders — top-10 holder concentration for one token.
//
// GET ?mint=<mint pubkey>
// → 200 { top10Pct: number | null, breakdown: { label: string; pct: number }[] }
//
// Reads the chain directly (getTokenLargestAccounts + mint supply) via the
// shared devnet Connection. The entry matching the creator's ATA is labeled
// "Dev" (fieldMap: holders.breakdown[], first = 'Dev'); the rest are "#n".
// Results are cached in-memory for 30s per mint; RPC failures degrade to
// { top10Pct: null, breakdown: [] } so the popover renders empty, not broken.
// Public read — same exposure as the other token data routes.

import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { prisma } from "@/lib/prisma";
import { getConnection } from "@/lib/solanaConfig";
import { deriveSigmaVault, isSigmaConfigured } from "@/lib/solana/programs";

export const dynamic = "force-dynamic";

interface HoldersPayload {
  top10Pct: number | null;
  breakdown: { label: string; pct: number }[];
}

const CACHE_TTL_MS = 30_000;
const cache = new Map<string, { at: number; payload: HoldersPayload }>();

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
    return NextResponse.json(hit.payload);
  }
  if (hit) cache.delete(key);

  const payload = await computeHolders(mintPk);
  cache.set(key, { at: Date.now(), payload });
  return NextResponse.json(payload);
}

async function computeHolders(mintPk: PublicKey): Promise<HoldersPayload> {
  try {
    const conn = getConnection();
    const [largest, supply] = await Promise.all([
      conn.getTokenLargestAccounts(mintPk),
      conn.getTokenSupply(mintPk),
    ]);
    const supplyRaw = BigInt(supply.value.amount);
    if (supplyRaw <= 0n) return { top10Pct: null, breakdown: [] };

    // Creator's ATA — lets us tag the dev's slot. DB miss is non-fatal.
    let devAta: string | null = null;
    try {
      const row = await prisma.tokenLaunch.findUnique({
        where: { mint: mintPk.toBase58() },
        select: { creatorAddress: true },
      });
      if (row?.creatorAddress) {
        devAta = getAssociatedTokenAddressSync(
          mintPk,
          new PublicKey(row.creatorAddress)
        ).toBase58();
      }
    } catch {
      devAta = null;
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
    if (circulatingRaw <= 0n) return { top10Pct: null, breakdown: [] };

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
    return { top10Pct, breakdown };
  } catch (e) {
    console.warn(
      "[terminal/holders] RPC scan failed:",
      e instanceof Error ? e.message : e
    );
    return { top10Pct: null, breakdown: [] };
  }
}
