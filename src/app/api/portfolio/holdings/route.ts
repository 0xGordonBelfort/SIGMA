// GET /api/portfolio/holdings?owner=<wallet> — the viewer's REAL Sigma token
// holdings. Enumerates the wallet's SPL token accounts on-chain, then resolves
// each mint against our TokenLaunch rows (ticker / name / logo / price / phase).
//
// Only Sigma-launched tokens are returned — the Portfolio's Tokens tab is about
// the user's positions in coins launched on the platform; arbitrary SPL tokens
// (no ticker/price source) are ignored. Returns an empty list honestly when the
// wallet holds none — never the demo WOJAK/SIGMA sample.
import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { getConnection } from "@/lib/solanaConfig";
import { prisma } from "@/lib/prisma";
import type { TokenHoldingVM } from "@/lib/portfolio/types";

export const runtime = "nodejs";

/** Compact human token count: 1_240_000 → "1.24M". */
function compact(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

/** Deterministic "r,g,b" tint from the mint so the fallback avatar is stable
 *  per token (no Tailwind purge concerns — inline rgb). */
function tintFor(mint: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < mint.length; i++) {
    h ^= mint.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  const r = 40 + ((h >>> 0) % 180);
  const g = 40 + ((h >>> 8) % 180);
  const b = 40 + ((h >>> 16) % 180);
  return `${r},${g},${b}`;
}

export async function GET(req: Request) {
  const owner = new URL(req.url).searchParams.get("owner");
  if (!owner) {
    return NextResponse.json({ error: "MISSING_OWNER" }, { status: 400 });
  }
  let ownerPk: PublicKey;
  try {
    ownerPk = new PublicKey(owner);
  } catch {
    return NextResponse.json({ error: "INVALID_OWNER" }, { status: 400 });
  }

  // 1. Enumerate the wallet's SPL token accounts and sum balances per mint.
  let held: Map<string, number>;
  try {
    const res = await getConnection().getParsedTokenAccountsByOwner(ownerPk, {
      programId: TOKEN_PROGRAM_ID,
    });
    held = new Map();
    for (const acc of res.value) {
      const info = acc.account.data.parsed?.info;
      const mint = info?.mint;
      const amt = info?.tokenAmount?.uiAmount;
      if (typeof mint === "string" && typeof amt === "number" && amt > 0) {
        held.set(mint, (held.get(mint) ?? 0) + amt);
      }
    }
  } catch (e) {
    console.error("[portfolio/holdings] RPC failed:", e);
    return NextResponse.json({ error: "RPC_FAILED" }, { status: 502 });
  }
  if (held.size === 0) return NextResponse.json({ tokens: [] });

  // 2. Resolve held mints against Sigma launches (only these have ticker/price).
  const launches = await prisma.tokenLaunch.findMany({
    where: { mint: { in: [...held.keys()] } },
    select: {
      mint: true,
      ticker: true,
      name: true,
      imageUrl: true,
      status: true,
      lastPriceUsd: true,
      change24hPct: true,
    },
  });

  // 3. Build the view models.
  const tokens: TokenHoldingVM[] = launches
    .map((l) => {
      const balance = held.get(l.mint) ?? 0;
      const priceUsd = l.lastPriceUsd ? Number(l.lastPriceUsd) : 0;
      const phase =
        l.status === "GRADUATED"
          ? ("graduated" as const)
          : l.status === "LIVE"
            ? ("live" as const)
            : ("presale" as const);
      return {
        mint: l.mint,
        ticker: l.ticker,
        name: l.name,
        logoUrl: l.imageUrl ?? null,
        colorRgb: tintFor(l.mint),
        balanceLabel: `${compact(balance)} tokens`,
        phase,
        priceUsd,
        valueUsd: balance * priceUsd,
        change24hPct: l.change24hPct ? Number(l.change24hPct) : 0,
      };
    })
    .sort((a, b) => b.valueUsd - a.valueUsd);

  return NextResponse.json({ tokens });
}
