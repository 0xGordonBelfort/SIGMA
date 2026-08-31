// POST /api/predictions/escrow/markets
//
// Records a parimutuel market AFTER its on-chain `create_market` lands. The
// client signs the tx in the user's wallet, then calls this with the market id
// + off-chain metadata (question/graphic). We re-read the on-chain Market PDA
// as the source of truth (pools, timestamps, currency) and persist a
// PredictionMarket row (engine=PARIMUTUEL, status=OPEN) + its YES/NO outcomes
// so the existing card mapper renders it.

import { NextResponse } from "next/server";
import { Connection } from "@solana/web3.js";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { SOLANA_RPC_URL as SOLANA_RPC_URL_CONFIG } from "@/lib/solanaConfig";
import {
  MIN_DURATION_SEC,
  MAX_DURATION_SEC,
} from "@/lib/predictions/duration";
import {
  deriveMarket,
  decodeMarket,
  fetchConfig,
  Currency as CurrencyEnum,
  Resolution as ResolutionEnum,
} from "@/lib/escrow/programs";

// Network-aware endpoint, NOT a hardcoded devnet URL.
//
// This completes a remediation that was recorded as done and was not. The
// 2026-08 audit flagged all FOUR money-mirroring escrow routes (bets, claim,
// resolve, markets) for defaulting to a pinned devnet endpoint, and its
// dispositionNote states the fix was applied — but only bets/route.ts was
// actually changed. resolve, markets and claim still read the literal below,
// so a finding everybody believed was closed stayed open in three of the four
// places it named.
//
// Why it matters, in the original finding's words: a deployment that sets only
// the NEXT_PUBLIC vars would have clients transacting on the configured
// cluster while the server verified signatures against public devnet — legit
// mirrors fail with TX_NOT_FOUND, and on a mainnet cutover free devnet-faucet
// bets placed against the devnet program could be mirrored into the production
// ledger. claim/ pays out; resolve/ decides outcomes.
//
// SOLANA_RPC_URL from @/lib/solanaConfig is the single network-aware endpoint
// (it defaults to DEVNET, deliberately — see its header on why mainnet
// defaults were removed), and an explicit process.env override still wins.
const RPC = process.env.SOLANA_RPC_URL || SOLANA_RPC_URL_CONFIG;

function slugify(q: string): string {
  const base = q
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  // deterministic-ish suffix from the question length + first chars (no RNG)
  const suffix = Math.abs(
    [...q].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7)
  )
    .toString(36)
    .slice(0, 6);
  return `${base || "market"}-${suffix}`;
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = ((await req.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  const marketId = Number(body.marketId);
  const question = typeof body.question === "string" ? body.question.trim() : "";
  const depositTxHash =
    typeof body.signature === "string" ? body.signature : null;
  const imageUrl = typeof body.imageUrl === "string" ? body.imageUrl : null;
  // The real market duration (the create slider value) isn't recoverable from
  // the on-chain account (it stores resolves_at, not now-at-create, and Market
  // has no created_at field), so the client passes it through. Clamp to the
  // program's bounds; store NULL when it's absent or out of range.
  const durationFromClient = Number(body.durationSeconds);
  if (!Number.isInteger(marketId) || marketId < 0) {
    return NextResponse.json({ error: "BAD_MARKET_ID" }, { status: 400 });
  }
  if (question.length < 8) {
    return NextResponse.json({ error: "BAD_QUESTION" }, { status: 400 });
  }

  // ── Re-read the on-chain market (source of truth) ──
  const [marketPda] = deriveMarket(marketId);
  const connection = new Connection(RPC, "confirmed");
  let acc, config;
  try {
    [acc, config] = await Promise.all([
      connection.getAccountInfo(marketPda, "confirmed"),
      fetchConfig(connection),
    ]);
  } catch {
    return NextResponse.json(
      { error: "VERIFICATION_UNAVAILABLE" },
      { status: 502 }
    );
  }
  if (!acc) {
    return NextResponse.json(
      { error: "MARKET_NOT_ONCHAIN", message: "Market PDA not found yet." },
      { status: 409 }
    );
  }
  const m = decodeMarket(acc.data);
  if (!m) {
    return NextResponse.json({ error: "MARKET_DECODE_FAILED" }, { status: 500 });
  }

  // Only the on-chain creator may mirror the market (they author the OFF-chain
  // metadata — question/image). Without this, anyone watching the chain could
  // claim someone else's market with forged copy and become its DB "creator".
  const creatorB58 = m.creator.toBase58();
  const myWallets = [user.embeddedWalletAddress, user.walletAddress].filter(
    (w): w is string => typeof w === "string" && w.length > 0
  );
  if (!myWallets.includes(creatorB58)) {
    return NextResponse.json(
      {
        error: "NOT_ONCHAIN_CREATOR",
        message: "Your account's wallets do not match the market's on-chain creator.",
      },
      { status: 403 }
    );
  }

  // ── THE CREATOR-AS-UNBONDED-ORACLE ELIMINATION ──
  //
  // A HOST or COMMUNITY market on chain names the CREATOR as its resolver:
  // create_market does `market.resolver = ctx.accounts.creator.key()` and
  // `resolve` takes a caller-supplied `host_outcome`. So the creator alone
  // decides the winning side, with nothing at stake — bet heavily, resolve
  // your own way, take the pot minus fees.
  //
  // NO APP-LAYER GATE CAN FIX THAT ONCE THE MARKET EXISTS. The creator holds
  // the resolver key and can send `resolve` straight to the program without
  // touching this app at all; every dispute window, bond and arbitration in
  // lib/predictions/oracle would sit downstream of a payout that already
  // happened. The only place it CAN be closed from here is the door: refuse
  // to record such a market, so the app never gives one an audience, a
  // question, or a card to take bets through.
  //
  // What remains available, and covers the same product surface:
  //   • PRICE_PYTH on chain — trustless. The program reads Pyth at resolve;
  //     the creator is not the oracle and `resolve` is permissionless.
  //   • Host / social markets as PAPER — settled by this app's ledger, where
  //     the dispute window and arbitration are genuinely enforceable.
  //
  // Lifting this is a program change, not a config flag: prediction-escrow
  // must stop making the creator the resolver, or gate `resolve` behind a
  // proposal window. Until that ships and is deployed, this stays closed.
  // Zero markets existed when this landed, so nothing was grandfathered.
  if (m.resolution !== ResolutionEnum.PRICE_PYTH) {
    return NextResponse.json(
      {
        error: "CREATOR_RESOLVED_MARKET_REFUSED",
        message:
          "This market names its creator as the resolver, which would let them decide their own payout. Price-feed markets settle on chain trustlessly; host markets run on the platform ledger, where an outcome can be challenged.",
      },
      { status: 409 }
    );
  }

  const escrowAddress = marketPda.toBase58();
  // Idempotent: if we already recorded this escrow, return it.
  const existing = await prisma.predictionMarket.findUnique({
    where: { escrowAddress },
    select: { id: true, slug: true },
  });
  if (existing) {
    return NextResponse.json({ ok: true, ...existing, deduped: true });
  }

  const currency = m.currency === CurrencyEnum.USDC ? "USDC" : "SOL";
  const isPrice = m.resolution === ResolutionEnum.PRICE_PYTH;
  const resolutionKind = isPrice ? "PRICE_PYTH" : "LIVE_SOCIAL";
  // Crypto-price markets → CRYPTO; host/social markets → GENERAL.
  const category = isPrice ? "CRYPTO" : "GENERAL";
  const closesAt = new Date(Number(m.closesAt) * 1000);
  const resolvesAt = new Date(Number(m.resolvesAt) * 1000);
  // No fallback. `resolves_at - closes_at` is ALWAYS exactly
  // RESOLVE_BUFFER_SECS (5) — create_market derives closes_at FROM resolves_at
  // — so the old `+ 5` reconstruction produced a constant 10 for every market,
  // below this column's own 300s floor. The column is nullable and has no
  // readers; an honest null beats a fabricated number.
  const durationSeconds =
    Number.isFinite(durationFromClient) && durationFromClient >= MIN_DURATION_SEC
      ? Math.min(MAX_DURATION_SEC, Math.round(durationFromClient))
      : null;

  // The slug base is deterministic (question-derived), so two markets with
  // the same question collide on the @unique slug. By the time we're here the
  // user has ALREADY signed and paid the on-chain create_market — a permanent
  // persist failure would strand a funded market with no DB row. So: try the
  // deterministic slug first, and on a unique-constraint collision retry with
  // a fresh random suffix (same grammar as prediction-markets/suggest).
  const baseSlug = slugify(question);
  // Snapshot the narrowed lets for the inner create closure — TS
  // narrowing on `let` doesn't flow into hoisted functions.
  const mRow = m;
  const cfg = config;
  const creator = user;
  let market: { id: string; slug: string } | null = null;
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 4 && !market; attempt++) {
    const slug =
      attempt === 0
        ? baseSlug
        : `${baseSlug}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      market = await createMarketRow(slug);
    } catch (err) {
      lastErr = err;
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        // Unique-constraint hit. A concurrent double-mirror of the SAME
        // market trips the escrowAddress unique — return the winner's row
        // (idempotent, matching the pre-create check). Anything else is a
        // slug collision → loop with a fresh random suffix.
        const dupe = await prisma.predictionMarket.findUnique({
          where: { escrowAddress },
          select: { id: true, slug: true },
        });
        if (dupe) {
          return NextResponse.json({ ok: true, ...dupe, deduped: true });
        }
        continue;
      }
      break;
    }
  }
  if (!market) {
    return NextResponse.json(
      {
        error: "PERSIST_FAILED",
        message: lastErr instanceof Error ? lastErr.message : "unknown",
      },
      { status: 500 }
    );
  }
  return NextResponse.json({ ok: true, ...market, depositTxHash });

  function createMarketRow(slug: string) {
    return prisma.predictionMarket.create({
      data: {
        slug,
        question,
        description: null,
        category,
        marketType: "BINARY",
        imageUrl,
        status: "OPEN",
        closesAt,
        resolvesAt,
        // ── V3 parimutuel ──
        engine: "PARIMUTUEL",
        currency,
        resolutionKind,
        durationSeconds,
        poolYesRaw: mRow.poolYes,
        poolNoRaw: mRow.poolNo,
        // Fee bps come from the on-chain Config (what resolve/claim will
        // actually charge), not hardcoded constants that could drift.
        platformFeeBps: cfg?.platformFeeBps ?? 400,
        creatorFeeBps: cfg?.creatorFeeBps ?? 100,
        escrowAddress,
        escrowBump: mRow.bump,
        pythFeedId:
          mRow.resolution === ResolutionEnum.PRICE_PYTH
            ? Buffer.from(mRow.feedId).toString("hex")
            : null,
        comparator: mRow.comparator === 1 ? "LTE" : "GTE",
        thresholdUsd: mRow.thresholdE6 ? Number(mRow.thresholdE6) / 1e6 : null,
        createdById: creator.id,
        // Seed YES/NO outcomes so the binary card renders its buttons.
        outcomes: {
          create: [
            { label: "Yes", order: 0, currentPrice: 0.5 },
            { label: "No", order: 1, currentPrice: 0.5 },
          ],
        },
      },
      select: { id: true, slug: true },
    });
  }
}
