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
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { getConnection } from "@/lib/solanaConfig";
import { prisma } from "@/lib/prisma";
import type { TokenHoldingVM } from "@/lib/portfolio/types";
import { resolvePortfolioOwners } from "@/lib/portfolio/owners";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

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
  // Audit #33: each call costs one getParsedTokenAccountsByOwner per wallet on the account.
  // Session-scoped already (resolvePortfolioOwners), so this only bounds a
  // runaway client or a signed-in loop. Keyed by IP, ahead of the session read,
  // so an anonymous flood is turned away without touching the DB either.
  // Per-instance only — see src/lib/rateLimit.ts. User-specific data: no
  // public Cache-Control.
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = rateLimit(`portfolio:holdings:${ip}`, { max: 60, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // The subject is the signed-in ACCOUNT, not a client-supplied address — see
  // src/lib/portfolio/owners.ts for why the total was previously incoherent.
  const res_ = await resolvePortfolioOwners(req);
  if (!res_.ok) {
    return NextResponse.json({ error: res_.error }, { status: res_.status });
  }
  const owners = res_.owners;
  if (owners.length === 0) {
    return NextResponse.json({ tokens: [] });
  }

  // 1. Enumerate the wallet's SPL token accounts and sum balances per mint.
  let held: Map<string, number>;
  try {
    held = new Map();
    // Accumulating every wallet into ONE map is what makes a user with two
    // wallets see one holding rather than two halves — or, worse, only the
    // half that happened to be connected.
    //
    // BOTH token programs: every current Sigma launch mint is Token-2022 (the
    // only program a hooked mint can live under — programs.ts create_launch),
    // while older launches are classic SPL. Reading only TOKEN_PROGRAM_ID left
    // every new launch out of the Tokens tab and net worth.
    const conn = getConnection();
    for (const owner of owners) {
      const pk = new PublicKey(owner);
      const results = await Promise.all(
        [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].map((programId) =>
          conn.getParsedTokenAccountsByOwner(pk, { programId })
        )
      );
      for (const res of results) {
        for (const acc of res.value) {
          const info = acc.account.data.parsed?.info;
          const mint = info?.mint;
          const amt = info?.tokenAmount?.uiAmount;
          if (typeof mint === "string" && typeof amt === "number" && amt > 0) {
            held.set(mint, (held.get(mint) ?? 0) + amt);
          }
        }
      }
    }
  } catch (e) {
    console.error("[portfolio/holdings] RPC failed:", e);
    return NextResponse.json({ error: "RPC_FAILED" }, { status: 502 });
  }
  if (held.size === 0) return NextResponse.json({ tokens: [] });

  // 2. Resolve held mints against Sigma launches (only these have ticker/price).
  // Network partition (src/lib/launchpad/evmNetwork.ts): a Robinhood row is
  // only ours when it belongs to the ACTIVE network. The fragment is `as const`
  // and Prisma's OR wants a mutable array, hence the copy of its tuple.
  const launches = await prisma.tokenLaunch.findMany({
    where: { mint: { in: [...held.keys()] }, AND: [{ OR: [...ROBINHOOD_NETWORK_FILTER.OR] }] },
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
      // No indexed price yet (a fresh launch, or a null lastPriceUsd): the
      // position is real, its dollar value is UNKNOWN. Flag it `unpriced` so
      // the page renders "—" and says the total excludes it — never a
      // confident $0 / +0.0% (TokenHoldingVM.unpriced).
      const lastPrice = l.lastPriceUsd != null ? Number(l.lastPriceUsd) : NaN;
      const unpriced = !Number.isFinite(lastPrice) || lastPrice <= 0;
      const priceUsd = unpriced ? 0 : lastPrice;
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
        change24hPct: !unpriced && l.change24hPct ? Number(l.change24hPct) : 0,
        ...(unpriced ? { unpriced: true as const } : {}),
      };
    })
    .sort((a, b) => b.valueUsd - a.valueUsd);

  return NextResponse.json({ tokens });
}
