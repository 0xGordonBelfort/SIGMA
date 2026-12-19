// GET /api/portfolio/lp?owner=<wallet> — the viewer's REAL LP positions in
// graduated Sigma DEX pools. For each graduated launch, reads the wallet's LP
// token balance and the pool state on-chain, and derives the position value +
// pool share. Empty when the wallet provides no liquidity anywhere.
//
// feesEarnedUsd / aprPct are NULL — per-position fee accrual isn't tracked
// yet (would need an LP-events indexer), and the row renders "—" rather than a
// confident "$0 fees · APR 0.0%"; value + share are real.
import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { getConnection } from "@/lib/solanaConfig";
import { prisma } from "@/lib/prisma";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import { DEX_PROGRAM_ID, deriveDexPool } from "@/lib/solana/dexPrograms";
import { decodePoolAccount } from "@/lib/solana/dexPoolDecode";
import { lpPositionValueUsd } from "@/lib/launchpad/lpValuation";
import type { LpPositionVM } from "@/lib/portfolio/types";
import { resolvePortfolioOwners } from "@/lib/portfolio/owners";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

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
  // Audit #33: each call costs one token-account read per wallet plus one pool read per graduated launch.
  // Session-scoped already (resolvePortfolioOwners), so this only bounds a
  // runaway client or a signed-in loop. Keyed by IP, ahead of the session read,
  // so an anonymous flood is turned away without touching the DB either.
  // Per-instance only — see src/lib/rateLimit.ts. User-specific data: no
  // public Cache-Control.
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`portfolio:lp:${ip}`, { max: 30, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Subject = the signed-in ACCOUNT. See src/lib/portfolio/owners.ts.
  const res_ = await resolvePortfolioOwners(req);
  if (!res_.ok) {
    return NextResponse.json({ error: res_.error }, { status: res_.status });
  }
  const owners = res_.owners;
  if (owners.length === 0) {
    return NextResponse.json({ lpPositions: [] });
  }

  // Solana-only by construction: every row goes straight into new PublicKey /
  // the sigma-dex PDAs below, so a Robinhood (0x) row could only ever hit the
  // per-pool catch. Said in the query instead of discovered by the throw.
  const launches = await prisma.tokenLaunch.findMany({
    where: { status: "GRADUATED", chain: "solana" },
    select: { mint: true, ticker: true },
  });
  if (launches.length === 0) return NextResponse.json({ lpPositions: [] });

  const conn = getConnection();
  // Oracle down = the dollar value is UNKNOWN, not zero. null propagates into
  // valueUsd below (USD-first law: "—", never a fabricated $0). The position
  // itself is still real and still listed — sharePct needs no oracle.
  const solUsd = await fetchSolUsd().catch(() => null);

  // ── ONE TOKEN-ACCOUNT READ PER WALLET, NOT ONE PER (WALLET × POOL) ──
  // This used to live inside the per-launch loop as
  // getParsedTokenAccountsByOwner(owner, { mint: lpMint }), so one cheap GET
  // cost owners × graduatedLaunches SERIAL RPC round-trips and grew linearly
  // with every graduation. Each wallet's SPL accounts are read once here — the
  // same call /api/portfolio/holdings makes — and the per-pool lookup below
  // becomes a Map hit.
  //
  // Sound because every LP mint is a CLASSIC SPL Token mint: sigma-dex declares
  // `token_program: Program<'info, Token>` on both InitPool and ModifyLiquidity
  // (programs/sigma-dex/src/lib.rs), so no LP account can be sitting under
  // Token-2022 where this programId filter would miss it.
  //
  // Failure direction: an unreadable wallet is skipped and its LP is left out —
  // exactly what the per-launch try/catch below already did with the same
  // failure. Turning that into a 502 is a separate decision about the portfolio
  // loader, not a side effect of a performance fix.
  const lpByMint = new Map<string, bigint>();
  for (const owner of owners) {
    try {
      const accounts = await conn.getParsedTokenAccountsByOwner(
        new PublicKey(owner),
        { programId: TOKEN_PROGRAM_ID }
      );
      for (const acc of accounts.value) {
        const info = acc.account.data.parsed?.info;
        const mint = info?.mint;
        const raw = info?.tokenAmount?.amount;
        if (typeof mint === "string" && typeof raw === "string") {
          lpByMint.set(mint, (lpByMint.get(mint) ?? 0n) + BigInt(raw));
        }
      }
    } catch {
      // Unreadable wallet — skipped, same as the per-launch catch below.
    }
  }

  const lpPositions: LpPositionVM[] = [];

  for (const l of launches) {
    try {
      const mintPk = new PublicKey(l.mint);
      const [pool] = deriveDexPool(mintPk);
      const [lpMint] = PublicKey.findProgramAddressSync(
        [Buffer.from("lp_mint"), mintPk.toBuffer()],
        DEX_PROGRAM_ID
      );

      // Wallet's LP-token balance — a Map hit off the single per-wallet read
      // above. Still one position per pool, summed across the account's wallets:
      // two wallets in the same pool is one LP position, not two.
      const walletLp = lpByMint.get(lpMint.toBase58()) ?? 0n;
      if (walletLp === 0n) continue;

      // Pool reserves + total LP supply, and WHICH ASSET those reserves are in.
      //
      // ⚠️ `Pool.sol_reserves` IS NOT ALWAYS LAMPORTS, AND THIS ROUTE USED TO
      //    ASSUME IT WAS. It read `(Number(p.solReserves) / 1e9) * solUsd` on
      //    every pool. On a quote-denominated pool that field counts the PAIR
      //    ASSET's base units at that mint's decimals, so the figure was wrong
      //    twice — a 1e9 divisor for a possibly-6-decimal mint, and SOL's price
      //    for an asset that might be USDC or a tokenised stock. A USDC pool
      //    holding 85,000 USDC reported roughly $15,300 against a true ~$170,000.
      //
      // A pool's denomination is decided by the EXISTENCE of
      // ["pool_quote", token_mint] and by nothing else — not by the ticker, not
      // by a config table. Both accounts are read in ONE request rather than two
      // per pool.
      const [poolQuote] = PublicKey.findProgramAddressSync(
        [Buffer.from("pool_quote"), mintPk.toBuffer()],
        DEX_PROGRAM_ID
      );
      const [info, quoteInfo] = await conn.getMultipleAccountsInfo([pool, poolQuote]);
      if (!info) continue;
      const p = decodePoolAccount(info.data);
      if (!p || p.lpSupply === 0n) continue;
      const isQuotePool = quoteInfo != null;

      const share = Number(walletLp) / Number(p.lpSupply);
      lpPositions.push({
        poolId: l.mint,
        ticker: l.ticker,
        colorRgb: tintFor(l.mint),
        // Both legs ≈ equal value in an AMM, hence the doubling inside.
        // null when the oracle is down AND when the pool is quote-denominated:
        // the LP balance and pool share are on-chain facts we still publish, the
        // USD figure is not, and $0 would understate the portfolio headline while
        // reading like an answer. See lpValuation.ts for why a quote pool
        // withholds rather than converting.
        valueUsd: lpPositionValueUsd({
          walletLp,
          lpSupply: p.lpSupply,
          reserves: p.solReserves,
          assetUsd: solUsd ?? null,
          assetDecimals: 9,
          isQuotePool,
        }),
        sharePct: share * 100,
        feesEarnedUsd: null,
        aprPct: null,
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
