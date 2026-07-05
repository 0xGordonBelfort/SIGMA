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
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  deriveMarket,
  decodeMarket,
  fetchConfig,
  Currency as CurrencyEnum,
  Resolution as ResolutionEnum,
} from "@/lib/escrow/programs";

const RPC = process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com";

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
  // the on-chain account (it stores resolves_at, not now-at-create), so the
  // client passes it through. Clamp to the program's bounds; fall back to the
  // closes→resolves window only if absent.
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
  const durationSeconds =
    Number.isFinite(durationFromClient) && durationFromClient >= 300
      ? Math.min(86_400, Math.round(durationFromClient))
      : Number(m.resolvesAt) - Number(m.closesAt) + 5;

  try {
    const market = await prisma.predictionMarket.create({
      data: {
        slug: slugify(question),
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
        poolYesRaw: m.poolYes,
        poolNoRaw: m.poolNo,
        // Fee bps come from the on-chain Config (what resolve/claim will
        // actually charge), not hardcoded constants that could drift.
        platformFeeBps: config?.platformFeeBps ?? 400,
        creatorFeeBps: config?.creatorFeeBps ?? 100,
        escrowAddress,
        escrowBump: m.bump,
        pythFeedId:
          m.resolution === ResolutionEnum.PRICE_PYTH
            ? Buffer.from(m.feedId).toString("hex")
            : null,
        comparator: m.comparator === 1 ? "LTE" : "GTE",
        thresholdUsd: m.thresholdE6 ? Number(m.thresholdE6) / 1e6 : null,
        createdById: user.id,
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
    return NextResponse.json({ ok: true, ...market, depositTxHash });
  } catch (err) {
    return NextResponse.json(
      {
        error: "PERSIST_FAILED",
        message: err instanceof Error ? err.message : "unknown",
      },
      { status: 500 }
    );
  }
}
