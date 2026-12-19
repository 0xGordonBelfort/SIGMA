// GET /api/launchpad/[mint]/creator-holdings
//
// M1 (creator drawer). The dock's creator drawer used to ask the viewer's own
// portfolio route for the creator's wallet. That route is session-scoped
// (src/lib/portfolio/owners.ts) and answers only for the viewer's wallets, so
// every other creator's drawer read zeros.
//
// This route answers ONE public question: what does the LAUNCH CREATOR of
// <mint> hold on chain? Their Sigma launch tokens, and their LP positions in
// graduated Sigma pools. It is deliberately narrow:
//   • the subject is taken from the TokenLaunch row (creatorAddress), never
//     from the query string, so it cannot be pointed at an arbitrary wallet;
//   • only public on-chain state of that one wallet is returned (its SPL
//     balances of Sigma launch mints, its LP balances and the pools they are a
//     share of) — no USD ledger, no stock leg, no linked wallets, no user id;
//   • the private portfolio routes and owners.ts are untouched.
// An EVM (0x) creator gets an explicit `evmHoldingsUnsupported` answer, so a
// caller can render "—" rather than a confident $0.
//
// The answer is the same for every viewer (no session is read), so a success
// may sit at the CDN briefly, and is kept in memory here for as long: a mint is
// read once, whoever asks and however often. Errors are never kept, here or at
// the CDN.
//
// A call that has to go to the database and the chain is first counted against
// a per-IP limit, in the sibling holders route's order: mint guard, kept
// answer, limit, read. A kept answer costs nothing and is not counted. A
// refused call is answered 429 and reads nothing.
//
// The LP leg (`lpPositions`) is valued by the code the viewer's own
// /api/portfolio/lp runs (src/lib/portfolio/lpPositions.ts), from the token
// accounts this route has read already under BOTH token programs: the
// creator's wallet is read once. Both, because a pool's LP mint and LP
// accounts sit under the pool's own token program, which is Token-2022 for
// the pool of a Token-2022 launch and the classic program for an older one.
// `lpPositions: null` means UNKNOWN (the read failed, a pool could not
// be read, or there are more pools than one read values) and is never an empty
// list. An answer with an unknown part is not kept, here or at the CDN. A
// creator with no LP gets [], which is a real answer.
//
// What one uncached request can cost, with P = the pools the creator holds LP
// in: at most 3 database queries (the launch row, the rows of what is held,
// the graduated launches) and 2 + P chain calls (the two token-account reads,
// then one read per pool), for P up to MAX_LP_POOLS. Above that no pool is
// read. The SOL price comes from the oracle helper, which keeps its own answer.
import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { getConnection } from "@/lib/solanaConfig";
import { prisma } from "@/lib/prisma";
import { addTokenBalances, readLpPositions, type TokenBalances } from "@/lib/portfolio/lpPositions";
import type { LpPositionVM, TokenHoldingVM } from "@/lib/portfolio/types";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import { isValidMintParam, normalizeMintParam } from "@/lib/launchpad/mintParam";
import { isSpotEquityMint } from "@/lib/stocks/spotEquities";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { isValidSolana } from "@/lib/wallets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ mint: string }> };

const EVM = /^0x[0-9a-fA-F]{40}$/;
// Public, identical for every viewer: let the CDN absorb repeat reads so the
// RPC isn't hit per drawer open.
const CACHE = { "cache-control": "public, s-maxage=30, stale-while-revalidate=60" };
// A refused or failed read must never be the answer the next caller gets.
const NO_STORE = { "cache-control": "no-store" };
// Per-IP ceiling on the calls that can spend database and chain reads: the
// sibling holders route's figure. Where the count is kept (one shared store,
// or this instance's memory) is src/lib/rateLimit.ts's to say.
const MISS_LIMIT = { max: 120, windowMs: 60_000 };
// The most pools one read values a creator's LP in. Each pool costs one chain
// call, so this is what bounds an uncached request: the 2 token-account reads
// plus at most this many pool reads. A creator with LP in more pools gets
// "unknown" for the leg, and no pool is read for them: never a partial list.
const MAX_LP_POOLS = 20;

/** One answer as data, so each caller of a shared read gets a Response of its own. */
type Answer = { body: unknown; init: { status?: number; headers: Record<string, string> } };
const answer = (body: unknown, init: Answer["init"]): Answer => ({ body, init });

// Recent successes and the reads that are running now, both keyed by the
// normalised mint from the path (nothing else in the URL is read). A mint goes
// to the database and the chain once: later callers get the kept answer, and
// callers that arrive while the read is running wait for it. So a busy token
// costs one chain read, not one per request. The store is bounded, because the
// key comes from the caller. Per instance, like the sibling holders route.
const CACHE_TTL_MS = 30_000;
const MAX_CACHE_ENTRIES = 500;
const cache = new Map<string, { at: number; body: unknown }>();
const inflight = new Map<string, Promise<Answer>>();

function putCache(mint: string, body: unknown) {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    // Drop the oldest insertion (Map preserves insertion order).
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(mint, { at: Date.now(), body });
}

/** The kept answer for a mint while it is fresh. One that has aged out is dropped. */
function freshAnswer(mint: string): { body: unknown } | null {
  const hit = cache.get(mint);
  if (!hit) return null;
  if (Date.now() - hit.at < CACHE_TTL_MS) return hit;
  cache.delete(mint);
  return null;
}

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

export async function GET(req: Request, ctx: Ctx) {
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

  const kept = freshAnswer(mint);
  if (kept) return NextResponse.json(kept.body, { headers: CACHE });

  // M1: from here a call may go to the database and the chain, so it is
  // counted first. The IP is read the way the sibling holders route reads it.
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`launchpad:creator-holdings:${ip}`, MISS_LIMIT);
  if (!gate.ok) {
    // The house 429. Nothing was read for it, it is not kept here, and it says
    // no-store like every other refusal of this route.
    const refused = rateLimited(gate.retryAfterMs);
    refused.headers.set("cache-control", NO_STORE["cache-control"]);
    return refused;
  }
  // The limiter can take a moment (it may ask a shared store). A read that was
  // running when this caller arrived may have finished and been kept since.
  const landed = freshAnswer(mint);
  if (landed) return NextResponse.json(landed.body, { headers: CACHE });

  let job = inflight.get(mint);
  if (!job) {
    job = readCreatorHoldings(mint)
      .then((a) => {
        // Kept here only when the CDN may keep it too. A refusal or a failure
        // is read again for the next caller.
        if (a.init.headers === CACHE) putCache(mint, a.body);
        return a;
      })
      .finally(() => inflight.delete(mint));
    inflight.set(mint, job);
  }
  const a = await job;
  return NextResponse.json(a.body, a.init);
}

/** The read itself: the launch row, the creator's token accounts, the launch
 *  rows of what they hold, their LP positions. Every outcome comes back as data. */
async function readCreatorHoldings(mint: string): Promise<Answer> {
  let launch: { creatorAddress: string | null; chain: string } | null;
  try {
    launch = await prisma.tokenLaunch.findUnique({
      where: { mint },
      select: { creatorAddress: true, chain: true },
    });
  } catch (e) {
    console.error("[launchpad/creator-holdings] launch lookup failed:", e);
    // Generic text only: the raw database message is internal detail.
    return answer({ error: "QUERY_FAILED" }, { status: 500, headers: NO_STORE });
  }
  if (!launch) return answer({ error: "NOT_FOUND" }, { status: 404, headers: NO_STORE });

  const creator = launch.creatorAddress?.trim() ?? "";
  if (!creator) {
    return answer({ creator: null, tokens: [], creatorUnknown: true }, { headers: CACHE });
  }
  if (EVM.test(creator)) {
    // TODO(remediation): read ERC-20 balances of Sigma EVM launches for this
    // creator (viem multicall over the active Robinhood network's launches).
    return answer(
      { creator, chain: "evm", tokens: [], evmHoldingsUnsupported: true },
      { headers: CACHE }
    );
  }
  // The app's one test of a Solana wallet address (it also decodes it), so a
  // by-mint route carries no base58 pattern of its own. A creator address that
  // is not a key is unknown: there is nothing on chain to read for it.
  if (!isValidSolana(creator)) {
    return answer({ creator, tokens: [], creatorUnknown: true }, { headers: CACHE });
  }

  const held = new Map<string, number>();
  // Every token account of the creator, under both token programs, kept for
  // the LP leg. A pool's LP is under one program or the other (see
  // addTokenBalances in src/lib/portfolio/lpPositions.ts), so the two reads
  // made here for the holdings are also all of the creator's LP balances.
  let tokenAccounts: TokenAccounts = [];
  try {
    const conn = getConnection();
    const pk = new PublicKey(creator);
    const results = await Promise.all(
      [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].map((programId) =>
        conn.getParsedTokenAccountsByOwner(pk, { programId })
      )
    );
    tokenAccounts = results.flatMap((r) => r.value);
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
    return answer({ error: "RPC_FAILED" }, { status: 502, headers: NO_STORE });
  }
  if (held.size === 0) {
    return withCreatorLp(creator, [], tokenAccounts);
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
    return answer({ error: "QUERY_FAILED" }, { status: 500, headers: NO_STORE });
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
  return withCreatorLp(creator, tokens, tokenAccounts);
}

/** One wallet's token accounts, as getParsedTokenAccountsByOwner answers,
 *  from both token programs. */
type TokenAccounts = Parameters<typeof addTokenBalances>[1];

/** The answer for a creator whose wallet was read: the holdings, and the LP
 *  leg beside them. Kept, here and at the CDN, only when no part is unknown. */
async function withCreatorLp(
  creator: string,
  tokens: TokenHoldingVM[],
  tokenAccounts: TokenAccounts
): Promise<Answer> {
  const lp = await readCreatorLp(tokenAccounts);
  return answer(
    { creator, tokens, lpPositions: lp.positions },
    { headers: lp.complete ? CACHE : NO_STORE }
  );
}

/** The creator's LP positions, from the token accounts already read.
 *  `positions: null` = UNKNOWN: the read failed, a pool the creator holds LP in
 *  could not be read or valued, or there are more pools than one read values.
 *  Never an empty list for a read that did not answer, and never a partial one.
 *  `complete` is false as well when a position is listed without a value only
 *  because the SOL price could not be read just now: that answer is real, but
 *  the next caller should get a fresh one. */
async function readCreatorLp(
  tokenAccounts: TokenAccounts
): Promise<{ positions: LpPositionVM[] | null; complete: boolean }> {
  try {
    const balances: TokenBalances = new Map();
    addTokenBalances(balances, tokenAccounts);
    const read = await readLpPositions({ balances, maxPools: MAX_LP_POOLS });
    if (read.tooManyPools) return { positions: null, complete: false };
    // A pool the creator holds LP in that is not in the list could not be
    // read or valued. The viewer's own route leaves such a pool out; here the
    // total is built on this list, so a list with a pool missing is unknown.
    const missing = read.heldPools - read.lpPositions.length;
    if (missing !== 0) {
      console.error(`[launchpad/creator-holdings] LP read incomplete: ${missing} of ${read.heldPools} pool(s) not read`);
      return { positions: null, complete: false };
    }
    return { positions: read.lpPositions, complete: !read.solPriceMissing };
  } catch (e) {
    console.error("[launchpad/creator-holdings] LP read failed:", e);
    return { positions: null, complete: false };
  }
}
