// /api/terminal/quote — server-side curve quote for a Sigma launch.
//
// ⚠️ NOT WIRED — NOTHING FETCHES THIS ROUTE. It does NOT serve Fast Buy, which
// quotes CLIENT-side (useSigma.ts:830 quoteBuy -> quoteBuyTokensOut, called at
// LaunchpadPageLayout.tsx:774). The only reference anywhere is the
// documentation constant TERMINAL_ENDPOINTS.quote in src/lib/terminal/
// fieldMap.ts; source.ts fetches only TERMINAL_ENDPOINTS.board. So the curve
// math below is a SECOND implementation of the client's, kept in sync by hand.
//
// Tracked as F054 in src/app/audit/findings.ts: delete-vs-wire is a deferred
// product decision, so this is left in place UNWIRED rather than removed. It
// is UNAUTHENTICATED. Audit #33 (2026-11-12) bounded it: a per-IP rate limit,
// and the TokenLaunch existence check now runs BEFORE the RPC read, so a loop
// of random base58 mints costs a 404 and a DB lookup, never provider quota.
// (POST, so no CDN Cache-Control — POST responses are not edge-cached.)
//
// POST { mint: string, side: "buy" | "sell", amount: string }
//   • side "buy":  amount = SOL in, in LAMPORTS (base-10 integer string)
//   • side "sell": amount = tokens in, in RAW token units (6 decimals)
// → 200 { outAmount: string, priceUsd: number | null, feeBps: number }
//   • buy:  outAmount = estimated tokens out (raw units, post-fee)
//   • sell: outAmount = estimated SOL out (lamports, post-fee)
//
// Source of truth is the on-chain Market account, decoded server-side via
// src/lib/solana/marketDecode.ts (curve math mirrors
// programs/sigma-launchpad/src/curve.rs::quote_buy: fees ceiled, tokens out
// floored, the snipe fee applied by seconds since open for an anonymous —
// i.e. non-creator — taker). When the program env is unset or the market
// account doesn't exist yet, we fall back to the DB-mirrored virtual
// reserves on TokenLaunch; with neither we 404. RPC/decoder failures fail
// closed with 502 — never guess on a funds-moving path.

import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { prisma } from "@/lib/prisma";
import { getConnection } from "@/lib/solanaConfig";
import {
  deriveSigmaConfig,
  deriveSigmaMarket,
  isSigmaConfigured,
} from "@/lib/solana/programs";
import {
  DEFAULT_TRADE_FEE_BPS,
  decodeConfigAccount,
  decodeMarketAccount,
  quoteBuyTokensOut,
  quoteSellSolOut,
} from "@/lib/solana/marketDecode";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`terminal:quote:${ip}`, { max: 60, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const { mint, side, amount } = (body ?? {}) as {
    mint?: unknown;
    side?: unknown;
    amount?: unknown;
  };

  let mintPk: PublicKey;
  try {
    if (typeof mint !== "string") throw new Error("missing");
    mintPk = new PublicKey(mint);
  } catch {
    return NextResponse.json({ error: "INVALID_MINT" }, { status: 400 });
  }
  if (side !== "buy" && side !== "sell") {
    return NextResponse.json({ error: "INVALID_SIDE" }, { status: 400 });
  }
  // String-only amounts: u64 ranges don't survive JSON numbers.
  if (typeof amount !== "string" || !/^\d+$/.test(amount)) {
    return NextResponse.json({ error: "INVALID_AMOUNT" }, { status: 400 });
  }
  const amountIn = BigInt(amount);
  if (amountIn <= 0n) {
    return NextResponse.json({ error: "INVALID_AMOUNT" }, { status: 400 });
  }

  // Reserves the quote runs against — on-chain Market first, DB mirror as
  // the degraded fallback. realTokenReserves caps a buy exactly like the
  // program; the DB mirror doesn't store it, so the fallback uses
  // virtualToken (a no-op bound — curve output is always < virtualToken;
  // the chain still enforces the true cap at execution).
  let reserves: {
    virtualSol: bigint;
    virtualToken: bigint;
    realTokenReserves: bigint;
    /** On-chain path only: `sell` clamps its gross payout to this
     *  (lib.rs sell, review 2026-11-01), and quoteSellSolOut mirrors it. */
    realSolReserves?: bigint;
  } | null = null;
  let feeBps = DEFAULT_TRADE_FEE_BPS;
  // Snipe-fee inputs, known only from the on-chain Market (the DB fallback
  // quotes the post-window fill). The caller is anonymous → never the creator.
  let buyOpts: { elapsedSeconds: bigint; isCreator: boolean } | undefined;

  // Known-mint gate FIRST (as /api/terminal/holders does): only a mint Sigma
  // launched may spend an RPC read. The same row is the degraded fallback's
  // reserve source below, so this is not an extra query.
  let row: {
    virtualSolLamports: bigint;
    virtualTokenRaw: bigint;
    kind: string;
    status: string;
  } | null;
  try {
    row = await prisma.tokenLaunch.findUnique({
      where: { mint: mintPk.toBase58() },
      select: {
        virtualSolLamports: true,
        virtualTokenRaw: true,
        kind: true,
        status: true,
      },
    });
  } catch (e) {
    console.error("[terminal/quote] launch lookup failed:", e);
    return NextResponse.json({ error: "QUOTE_UNAVAILABLE" }, { status: 502 });
  }
  if (!row) {
    return NextResponse.json({ error: "MARKET_NOT_FOUND" }, { status: 404 });
  }

  if (isSigmaConfigured()) {
    const [marketPda] = deriveSigmaMarket(mintPk);
    const [configPda] = deriveSigmaConfig();
    let marketInfo, configInfo;
    try {
      [marketInfo, configInfo] = await getConnection().getMultipleAccountsInfo([
        marketPda,
        configPda,
      ]);
    } catch (e) {
      console.error("[terminal/quote] RPC read failed:", e);
      return NextResponse.json({ error: "QUOTE_UNAVAILABLE" }, { status: 502 });
    }
    if (marketInfo) {
      const market = decodeMarketAccount(marketInfo.data);
      if (!market) {
        // Account exists at the Market PDA but isn't a Market — fail closed.
        console.error("[terminal/quote] market decode failed for", mint);
        return NextResponse.json(
          { error: "QUOTE_UNAVAILABLE" },
          { status: 502 }
        );
      }
      if (market.finalized) {
        // Curve is locked post-graduation; a curve quote would be wrong.
        return NextResponse.json(
          { error: "MARKET_FINALIZED" },
          { status: 409 }
        );
      }
      if (market.launchMode === 1) {
        // PresaleFixed: on-chain buy is a capped SOL contribution with NO
        // tokens out, and sell is hard-disabled — a curve quote here would
        // promise tokens the buyer never receives.
        return NextResponse.json({ error: "PRESALE_MARKET" }, { status: 409 });
      }
      reserves = {
        virtualSol: market.virtualSol,
        virtualToken: market.virtualToken,
        realTokenReserves: market.realTokenReserves,
        realSolReserves: market.realSolReserves,
      };
      buyOpts = {
        elapsedSeconds: BigInt(Math.floor(Date.now() / 1000)) - market.tradingStartsAt,
        isCreator: false,
      };
      const config = configInfo ? decodeConfigAccount(configInfo.data) : null;
      if (config) feeBps = config.tradeFeeBps;
    }
  }

  if (!reserves) {
    // Program unset / market account missing → DB-mirrored reserves (the row
    // read by the known-mint gate above).
    if (row.virtualSolLamports <= 0n || row.virtualTokenRaw <= 0n) {
      return NextResponse.json(
        { error: "MARKET_NOT_FOUND" },
        { status: 404 }
      );
    }
    // Mirror the on-chain gates: presales never get curve quotes, and a
    // graduated curve is locked. (DB kind can't distinguish the whitelist
    // curve from PresaleFixed — both mirror as PUMP_MAX — so reject both;
    // the on-chain path is authoritative whenever the program is set.)
    if (row.kind === "PUMP_MAX") {
      return NextResponse.json({ error: "PRESALE_MARKET" }, { status: 409 });
    }
    if (row.status === "GRADUATED") {
      return NextResponse.json(
        { error: "MARKET_FINALIZED" },
        { status: 409 }
      );
    }
    reserves = {
      virtualSol: row.virtualSolLamports,
      virtualToken: row.virtualTokenRaw,
      realTokenReserves: row.virtualTokenRaw,
    };
  }

  const outAmount =
    side === "buy"
      ? quoteBuyTokensOut(reserves, amountIn, feeBps, buyOpts)
      : quoteSellSolOut(reserves, amountIn, feeBps);

  // Effective per-token USD price for this exact fill — best-effort only.
  let priceUsd: number | null = null;
  try {
    const solUsd = await fetchSolUsd();
    const solLamports = side === "buy" ? amountIn : outAmount;
    const tokenRaw = side === "buy" ? outAmount : amountIn;
    if (tokenRaw > 0n) {
      priceUsd = (solUsd * (Number(solLamports) / 1e9)) / (Number(tokenRaw) / 1e6);
    }
  } catch {
    priceUsd = null;
  }

  return NextResponse.json({
    outAmount: outAmount.toString(),
    priceUsd,
    feeBps,
  });
}
