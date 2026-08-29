// GET /api/portfolio/lp?owner=<wallet> — the viewer's REAL LP positions in
// graduated Sigma DEX pools. For each graduated launch, reads the wallet's LP
// token balance and the pool state on-chain, and derives the position value +
// pool share. Empty when the wallet provides no liquidity anywhere.
//
// feesEarnedUsd / aprPct are 0 for now — per-position fee accrual isn't tracked
// yet (would need an LP-events indexer); value + share are real.
import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { getConnection } from "@/lib/solanaConfig";
import { prisma } from "@/lib/prisma";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import { DEX_PROGRAM_ID, deriveDexPool } from "@/lib/solana/dexPrograms";
import { decodePoolAccount } from "@/lib/solana/dexPoolDecode";
import type { LpPositionVM } from "@/lib/portfolio/types";
import { resolvePortfolioOwners } from "@/lib/portfolio/owners";

export const runtime = "nodejs";

function tintFor(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${40 + ((h >>> 0) % 180)},${40 + ((h >>> 8) % 180)},${40 + ((h >>> 16) % 180)}`;
}

export async function GET(req: Request) {
  // Subject = the signed-in ACCOUNT. See src/lib/portfolio/owners.ts.
  const res_ = await resolvePortfolioOwners(req);
  if (!res_.ok) {
    return NextResponse.json({ error: res_.error }, { status: res_.status });
  }
  const owners = res_.owners;
  if (owners.length === 0) {
    return NextResponse.json({ lpPositions: [] });
  }

  const launches = await prisma.tokenLaunch.findMany({
    where: { status: "GRADUATED" },
    select: { mint: true, ticker: true },
  });
  if (launches.length === 0) return NextResponse.json({ lpPositions: [] });

  const conn = getConnection();
  // Oracle down = the dollar value is UNKNOWN, not zero. null propagates into
  // valueUsd below (USD-first law: "—", never a fabricated $0). The position
  // itself is still real and still listed — sharePct needs no oracle.
  const solUsd = await fetchSolUsd().catch(() => null);
  const lpPositions: LpPositionVM[] = [];

  for (const l of launches) {
    try {
      const mintPk = new PublicKey(l.mint);
      const [pool] = deriveDexPool(mintPk);
      const [lpMint] = PublicKey.findProgramAddressSync(
        [Buffer.from("lp_mint"), mintPk.toBuffer()],
        DEX_PROGRAM_ID
      );

      // Wallet's LP-token balance.
      // One position per pool, summed across the account's wallets — two
      // wallets in the same pool is one LP position, not two.
      let walletLp = 0n;
      for (const owner of owners) {
        const bal = await conn.getParsedTokenAccountsByOwner(new PublicKey(owner), { mint: lpMint });
        for (const acc of bal.value) {
          const raw = acc.account.data.parsed?.info?.tokenAmount?.amount;
          if (typeof raw === "string") walletLp += BigInt(raw);
        }
      }
      if (walletLp === 0n) continue;

      // Pool reserves + total LP supply.
      const info = await conn.getAccountInfo(pool);
      if (!info) continue;
      const p = decodePoolAccount(info.data);
      if (!p || p.lpSupply === 0n) continue;

      const share = Number(walletLp) / Number(p.lpSupply);
      const solSideUsd =
        solUsd == null ? null : (Number(p.solReserves) / 1e9) * solUsd;
      lpPositions.push({
        poolId: l.mint,
        ticker: l.ticker,
        colorRgb: tintFor(l.mint),
        // Both legs ≈ equal value in an AMM. null when the oracle was down:
        // the LP balance and pool share are on-chain facts we still publish,
        // the USD figure is not, and $0 would understate the portfolio
        // headline while reading like an answer.
        valueUsd: solSideUsd == null ? null : share * solSideUsd * 2,
        sharePct: share * 100,
        feesEarnedUsd: 0,
        aprPct: 0,
      });
    } catch {
      // skip this pool on any read/decode error
    }
  }

  // Unvalued positions sort last. With the oracle down every value is null,
  // the comparator is a no-op, and rows keep DB order — no NaN ordering.
  lpPositions.sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));
  return NextResponse.json({ lpPositions });
}
