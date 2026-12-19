// GET /api/launchpad/[mint]/creator-holdings
//
// M1 (creator drawer). The dock's creator drawer used to ask the viewer's own
// portfolio route for the creator's wallet. That route is session-scoped
// (src/lib/portfolio/owners.ts) and answers only for the viewer's wallets, so
// every other creator's drawer read zeros.
//
// This route answers ONE public question: which Sigma launch tokens does the
// LAUNCH CREATOR of <mint> hold on chain? It is deliberately narrow:
//   • the subject is taken from the TokenLaunch row (creatorAddress), never
//     from the query string, so it cannot be pointed at an arbitrary wallet;
//   • only public on-chain SPL balances of Sigma launch mints are returned —
//     no USD ledger, no stock leg, no linked wallets, no user id;
//   • the private portfolio routes and owners.ts are untouched.
// An EVM (0x) creator gets an explicit `evmHoldingsUnsupported` answer, so a
// caller can render "—" rather than a confident $0.
//
// The answer is the same for every viewer (no session is read), so a success
// may sit at the CDN briefly. Errors are never cached.
import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { getConnection } from "@/lib/solanaConfig";
import { prisma } from "@/lib/prisma";
import type { TokenHoldingVM } from "@/lib/portfolio/types";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import { isValidMintParam, normalizeMintParam } from "@/lib/launchpad/mintParam";
import { isSpotEquityMint } from "@/lib/stocks/spotEquities";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ mint: string }> };

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM = /^0x[0-9a-fA-F]{40}$/;
// Public, identical for every viewer: let the CDN absorb repeat reads so the
// RPC isn't hit per drawer open.
const CACHE = { "cache-control": "public, s-maxage=30, stale-while-revalidate=60" };
// A refused or failed read must never be the answer the next caller gets.
const NO_STORE = { "cache-control": "no-store" };

function compact(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}
function tintFor(mint: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < mint.length; i++) {
    h ^= mint.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${40 + ((h >>> 0) % 180)},${40 + ((h >>> 8) % 180)},${40 + ((h >>> 16) % 180)}`;
}

export async function GET(_req: Request, ctx: Ctx) {
  // The same guard the sibling by-mint routes use: a base58 mint or a 0x
  // address, with a checksummed 0x lowercased to the stored form.
  const { mint: rawMint } = await ctx.params;
  const mint = rawMint ? normalizeMintParam(rawMint) : rawMint;
  if (!mint || !isValidMintParam(mint)) {
    return NextResponse.json(
      { error: "BAD_MINT", message: "Path param must be a base58 Solana mint or a 0x EVM address." },
      { status: 400, headers: NO_STORE }
    );
  }

  let launch: { creatorAddress: string | null; chain: string } | null;
  try {
    launch = await prisma.tokenLaunch.findUnique({
      where: { mint },
      select: { creatorAddress: true, chain: true },
    });
  } catch (e) {
    console.error("[launchpad/creator-holdings] launch lookup failed:", e);
    // Generic text only: the raw database message is internal detail.
    return NextResponse.json({ error: "QUERY_FAILED" }, { status: 500, headers: NO_STORE });
  }
  if (!launch) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: NO_STORE });

  const creator = launch.creatorAddress?.trim() ?? "";
  if (!creator) {
    return NextResponse.json({ creator: null, tokens: [], creatorUnknown: true }, { headers: CACHE });
  }
  if (EVM.test(creator)) {
    // TODO(remediation): read ERC-20 balances of Sigma EVM launches for this
    // creator (viem multicall over the active Robinhood network's launches).
    return NextResponse.json(
      { creator, chain: "evm", tokens: [], evmHoldingsUnsupported: true },
      { headers: CACHE }
    );
  }
  if (!B58.test(creator)) {
    return NextResponse.json({ creator, tokens: [], creatorUnknown: true }, { headers: CACHE });
  }

  const held = new Map<string, number>();
  try {
    const conn = getConnection();
    const pk = new PublicKey(creator);
    const results = await Promise.all(
      [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].map((programId) =>
        conn.getParsedTokenAccountsByOwner(pk, { programId })
      )
    );
    for (const res of results) {
      for (const acc of res.value) {
        const info = acc.account.data.parsed?.info;
        const m = info?.mint;
        const amt = info?.tokenAmount?.uiAmount;
        if (typeof m === "string" && isSpotEquityMint(m)) continue;
        if (typeof m === "string" && typeof amt === "number" && amt > 0) {
          held.set(m, (held.get(m) ?? 0) + amt);
        }
      }
    }
  } catch (e) {
    console.error("[launchpad/creator-holdings] RPC failed:", e);
    return NextResponse.json({ error: "RPC_FAILED" }, { status: 502, headers: NO_STORE });
  }
  if (held.size === 0) {
    return NextResponse.json({ creator, tokens: [] }, { headers: CACHE });
  }

  let launches: {
    mint: string;
    ticker: string;
    name: string;
    imageUrl: string | null;
    status: string;
    lastPriceUsd: unknown;
    change24hPct: unknown;
  }[];
  try {
    launches = await prisma.tokenLaunch.findMany({
      where: { mint: { in: [...held.keys()] }, AND: [{ OR: [...ROBINHOOD_NETWORK_FILTER.OR] }] },
      select: { mint: true, ticker: true, name: true, imageUrl: true, status: true, lastPriceUsd: true, change24hPct: true },
    });
  } catch (e) {
    console.error("[launchpad/creator-holdings] holdings lookup failed:", e);
    return NextResponse.json({ error: "QUERY_FAILED" }, { status: 500, headers: NO_STORE });
  }
  const tokens: TokenHoldingVM[] = launches
    .map((l) => {
      const balance = held.get(l.mint) ?? 0;
      // No indexed price yet (a fresh launch, or a withheld lastPriceUsd): the
      // position is real, its dollar value is UNKNOWN. `unpriced` says so;
      // the zeros beside it are placeholders (TokenHoldingVM.unpriced).
      const lastPrice = l.lastPriceUsd != null ? Number(l.lastPriceUsd) : NaN;
      const unpriced = !Number.isFinite(lastPrice) || lastPrice <= 0;
      const priceUsd = unpriced ? 0 : lastPrice;
      // The 24h move is withheld on its own too (null on a priced row). That
      // is "not known", flagged, never a move of zero.
      const move = l.change24hPct != null ? Number(l.change24hPct) : NaN;
      const moveKnown = !unpriced && Number.isFinite(move);
      const phase =
        l.status === "GRADUATED" ? ("graduated" as const) : l.status === "LIVE" ? ("live" as const) : ("presale" as const);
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
        change24hPct: moveKnown ? move : 0,
        ...(unpriced ? { unpriced: true as const } : {}),
        ...(!unpriced && !moveKnown ? { change24hUnknown: true as const } : {}),
      };
    })
    .sort((a, b) => b.valueUsd - a.valueUsd);
  return NextResponse.json({ creator, tokens }, { headers: CACHE });
}
