// /api/launchpad/[mint]/holders — the REAL top holders of a token.
//
// Builds on /api/terminal/holders (which returns only anonymous {label, pct}
// slots) and adds the piece the holders TABLE needs: the actual OWNER wallet
// behind each slot, resolved to a Sigma identity where one exists.
//
// getTokenLargestAccounts returns TOKEN ACCOUNT (ATA) addresses — an ATA is NOT
// the holder's wallet, and rendering one as if it were is a real correctness
// bug. We therefore do one extra getMultipleParsedAccounts call over the top
// accounts to read each one's `owner`, then batch-resolve those owners.
//
// Concentration math is inherited verbatim from the terminal route, including
// the subtlety that matters most: before graduation the protocol's curve vault
// PDA holds nearly the entire supply, so it is dropped from the ranking and
// percentages are measured against the CIRCULATING remainder.
//
// AVERAGE ENTRY (2026-12-23, founder: "Build the avg entry on the holder rows
// too"). Each row carries `entryRatio`: the wallet's average entry over the
// price of the launch's latest trade, replayed from the trade ledger
// (lib/portfolio/positionEntry.ts readHolderEntryRatios; averageEntry.ts is
// the arithmetic). A caller multiplies today's market cap by it for the
// entry market cap, and takes 1 over it, less one, for the move since entry.
// This route used to leave it out on purpose, and the reason is still the
// method's limit, so it is said here: a replay knows only what was TRADED
// here. A wallet that never bought (the creator's allocation, tokens sent in
// or granted) has no entry and its ratio is null; a wallet that bought some
// and was sent more is averaged over what it bought.
//
// What this route still does NOT return, because nothing backs it:
//   • realized gains — no per-wallet balance history exists.
//   • per-holder hearts / token-specific diamonds — no such aggregate exists.
// Callers render "—" for those columns.
//
// NETWORK CAVEAT: getConnection() defaults to DEVNET (src/lib/solanaConfig.ts).
// These numbers reflect whatever cluster NEXT_PUBLIC_SOLANA_RPC_URL points at.

import { NextResponse } from "next/server";
import { isValidMintParam, isEvmMintParam } from "@/lib/launchpad/mintParam";
import { PublicKey } from "@solana/web3.js";
import { prisma } from "@/lib/prisma";
import { isFixtureMint } from "@/lib/launchpad/fixtureMint";
import { getConnection } from "@/lib/solanaConfig";
import { deriveSigmaVault, isSigmaConfigured } from "@/lib/solana/programs";
import { resolveWalletIdentities } from "@/lib/launchpad/resolveWallets";
import { readHolderEntryRatios } from "@/lib/portfolio/positionEntry";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

const CACHE_TTL_MS = 30_000;
const TOP_N = 20;

// Per-IP ceiling on the paths that can spend DB reads + three RPC calls (audit
// #33). Cache hits are answered before it — they cost nothing. Per-instance
// only; see the caveat at the top of src/lib/rateLimit.ts.
const MISS_LIMIT = { max: 120, windowMs: 60_000 };

// Public, identical for every caller (holder identities are public profile
// fields), so the CDN may hold it briefly — under the in-memory TTL.
const PUBLIC_CACHE = { "cache-control": "public, s-maxage=15, stale-while-revalidate=30" };

/** Error payloads are never cached here (putCache) and never at the edge. */
function respond(payload: Payload) {
  return NextResponse.json(payload, payload.error ? undefined : { headers: PUBLIC_CACHE });
}

export interface HolderRow {
  rank: number;
  /** The OWNER wallet (not the token account). */
  owner: string | null;
  tokenAccount: string;
  amount: number;
  pct: number;
  isDev: boolean;
  handle: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  /** The wallet's average entry ÷ the price of the launch's latest trade
   *  (0.5 = entered at half today's price). Null with no recorded buy still
   *  held, or when the ledger could not be read. See the header. */
  entryRatio: number | null;
}

interface Payload {
  mint: string;
  top10Pct: number | null;
  holders: HolderRow[];
  /** Set when the chain read failed — callers show an error state, not zeros. */
  error?: string;
  fetchedAt: string;
}

// Bounded LRU-ish cache. The key is caller-supplied, so an unbounded Map would
// grow without limit under a loop of random (but well-formed) mints — and every
// miss costs two RPC calls. We also coalesce concurrent misses for the same mint
// so a burst of traffic on a trending token produces ONE chain read, not N.
const MAX_CACHE_ENTRIES = 500;
const cache = new Map<string, { at: number; payload: Payload }>();
const inflight = new Map<string, Promise<Payload>>();

function putCache(mint: string, payload: Payload) {
  // Never cache a failed read — it would pin an error for the whole TTL.
  if (payload.error) return;
  if (cache.size >= MAX_CACHE_ENTRIES) {
    // Drop the oldest insertion (Map preserves insertion order).
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(mint, { at: Date.now(), payload });
}

export async function GET(
  req: Request,
  ctx: { params: Promise<{ mint: string }> }
) {
  const { mint } = await ctx.params;
  if (!mint || !isValidMintParam(mint)) {
    // Terminal-board fixture mints fail base58 by design (…sigma suffixes,
    // no on-chain key — new PublicKey(mint) below would throw anyway). The
    // empty-valid shape lets useTv2Tables' DEMO_MODE fallback own the table
    // instead of the page 400-spamming the console on every poll.
    if (mint && isFixtureMint(mint)) {
      return NextResponse.json({
        mint,
        top10Pct: null,
        holders: [],
        fetchedAt: new Date().toISOString(),
      } satisfies Payload);
    }
    return NextResponse.json(
      { error: "BAD_MINT", message: "Path param must be a base58 Solana mint or a 0x EVM address." },
      { status: 400 }
    );
  }
  const hit = cache.get(mint);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return respond(hit.payload);
  }
  if (hit) cache.delete(mint);

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`launchpad:holders:${ip}`, MISS_LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Only spend an RPC read on a mint we actually know about — otherwise anyone
  // can burn provider quota with a loop of random base58 strings.
  const known = await prisma.tokenLaunch
    .findUnique({ where: { mint }, select: { mint: true } })
    .catch(() => null);
  if (!known) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "No launch for that mint." },
      { status: 404 }
    );
  }

  const existing = inflight.get(mint);
  if (existing) return respond(await existing);

  const job = computeHolders(mint).finally(() => inflight.delete(mint));
  inflight.set(mint, job);
  const payload = await job;
  putCache(mint, payload);
  return respond(payload);
}

async function computeHolders(mint: string): Promise<Payload> {
  const fetchedAt = new Date().toISOString();

  // ── ROBINHOOD HOLDERS ARE NOT INDEXED, AND THE MINT IS NOT INVALID ──
  // isValidMintParam accepts an 0x address on purpose (the route serves both
  // chains' pages), but everything below is Solana: getTokenLargestAccounts,
  // ATA owner resolution, the curve-vault PDA. `new PublicKey("0x…")` threw and
  // this returned error: "INVALID_MINT" — which is false. The address is
  // perfectly valid; what is missing is an ERC-20 holder index.
  //
  // Building one means walking Transfer logs from genesis, and the EVM indexer
  // documents (indexMarkets.ts) that the public 4663 endpoint refuses wide
  // filtered ranges — 24h alone needs ~96 paged calls per market at 0.1009
  // s/block. That is a persistence workstream, not a request-time read.
  //
  // Until it exists, say WHY. A wrong reason sends the next reader after a
  // malformed mint, and reads to the user as a broken token.
  if (isEvmMintParam(mint)) {
    return {
      mint,
      top10Pct: null,
      holders: [],
      error: "HOLDERS_NOT_INDEXED_ON_CHAIN",
      fetchedAt,
    };
  }

  let mintPk: PublicKey;
  try {
    mintPk = new PublicKey(mint);
  } catch {
    return { mint, top10Pct: null, holders: [], error: "INVALID_MINT", fetchedAt };
  }

  try {
    const conn = getConnection();
    const [largest, supply] = await Promise.all([
      conn.getTokenLargestAccounts(mintPk),
      conn.getTokenSupply(mintPk),
    ]);
    const decimals = supply.value.decimals;
    const supplyRaw = BigInt(supply.value.amount);
    if (supplyRaw <= 0n) {
      return { mint, top10Pct: null, holders: [], fetchedAt };
    }

    // Drop the protocol's curve vault — it holds nearly the whole pre-graduation
    // supply and is not a holder. Concentration is measured against what's
    // actually circulating.
    let vaultToken: string | null = null;
    if (isSigmaConfigured()) {
      try {
        vaultToken = deriveSigmaVault(mintPk)[0].toBase58();
      } catch {
        vaultToken = null;
      }
    }
    const ranked = largest.value.filter(
      (a) => a.address.toBase58() !== vaultToken
    );
    const vaultRaw = largest.value
      .filter((a) => a.address.toBase58() === vaultToken)
      .reduce((sum, a) => sum + BigInt(a.amount), 0n);
    const circulatingRaw = supplyRaw - vaultRaw;
    if (circulatingRaw <= 0n) {
      return { mint, top10Pct: null, holders: [], fetchedAt };
    }

    const top = ranked.slice(0, TOP_N);

    // ONE call resolves every token account's owner. Without this the table
    // would be showing ATAs labelled as wallets.
    let owners: (string | null)[] = top.map(() => null);
    try {
      const parsed = await conn.getMultipleParsedAccounts(
        top.map((a) => a.address)
      );
      owners = parsed.value.map((acc) => {
        const data = acc?.data;
        if (data && typeof data === "object" && "parsed" in data) {
          const o = (data as { parsed?: { info?: { owner?: string } } }).parsed
            ?.info?.owner;
          return typeof o === "string" ? o : null;
        }
        return null;
      });
    } catch (e) {
      console.warn(
        `[/api/launchpad/${mint}/holders] owner lookup failed:`,
        e instanceof Error ? e.message : e
      );
    }

    const creator = await prisma.tokenLaunch
      .findUnique({ where: { mint }, select: { creatorAddress: true } })
      .then((r) => r?.creatorAddress ?? null)
      .catch(() => null);

    const identities = await resolveWalletIdentities(
      owners.filter((o): o is string => !!o)
    );

    // Each holder's average entry, from the trade ledger. Never the reason
    // the holders themselves fail to load: a failed read is "no entry".
    let entries: Map<string, number> | null = null;
    try {
      entries = await readHolderEntryRatios(mint, owners.filter((o): o is string => !!o));
    } catch (e) {
      console.warn(
        `[/api/launchpad/${mint}/holders] entry read failed:`,
        e instanceof Error ? e.message : e
      );
    }

    // Floor to basis points in bigint before converting, so rounding can't
    // inflate a slot's share.
    const pctOf = (raw: string) =>
      Number((BigInt(raw) * 10_000n) / circulatingRaw) / 100;

    const holders: HolderRow[] = top.map((acc, i) => {
      const owner = owners[i] ?? null;
      const id = owner ? identities.get(owner) : undefined;
      return {
        rank: i + 1,
        owner,
        tokenAccount: acc.address.toBase58(),
        amount: Number(BigInt(acc.amount)) / 10 ** decimals,
        pct: pctOf(acc.amount),
        // Tagged off the real owner wallet, which is stricter than the ATA
        // comparison the terminal route has to fall back on.
        isDev: !!owner && !!creator && owner === creator,
        handle: id?.handle ?? null,
        displayName: id?.displayName ?? null,
        avatarUrl: id?.avatarUrl ?? null,
        entryRatio: owner ? (entries?.get(owner) ?? null) : null,
      };
    });

    const top10Pct = Number(
      holders
        .slice(0, 10)
        .reduce((sum, h) => sum + h.pct, 0)
        .toFixed(2)
    );

    return { mint, top10Pct, holders, fetchedAt };
  } catch (e) {
    console.warn(
      `[/api/launchpad/${mint}/holders] RPC scan failed:`,
      e instanceof Error ? e.message : e
    );
    // Degrade to an explicit error, never to zeros that would read as
    // "this token has no holders".
    return {
      mint,
      top10Pct: null,
      holders: [],
      error: "RPC_UNAVAILABLE",
      fetchedAt,
    };
  }
}
