// /api/launchpad/[mint]/bigred — the CHAIN's view of a launch's Big Red,
// read-only. The dashboard's Big Red panel renders from this and nothing else:
// the pot is the vault's balance, the split is BigRedState.buyback_bps, the
// AUTO latch is BigRedState.auto_fired, the trigger is target_sol, and every
// disabled button's reason is the program's own gate (planBigRedFire), so the
// panel can never show a number the chain does not hold.
//
// WHY A ROUTE AND NOT A CLIENT READ. The dashboard page is server-rendered
// from TokenLaunch rows and the panel used to fill the split with a literal 50
// and the pot with 0 — a confident number backed by no data. The panel already
// fetched nothing itself, and the holders table beside it reads through a
// per-mint route with a short cache, so this follows that pattern: one shared
// decoder (src/lib/solana/programs.ts readBigRedChainView — the same function
// the keeper and the hook use), one RPC batch per mint per TTL.
//
// HONEST STATES, not zeros. A fixture mint, an unconfigured program id, a
// market this cluster has never seen, or a failed RPC read each answer with
// `available: false` and a reason; the panel renders "unavailable" with that
// reason rather than an empty pot. An RPC failure is a 503, because a 200
// with fabricated figures is the failure this route exists to replace.
//
// NETWORK CAVEAT: getConnection() reads NEXT_PUBLIC_SOLANA_RPC_URL (devnet by
// default, src/lib/solanaConfig.ts). The figures are that cluster's.

import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { isEvmMintParam, isValidMintParam } from "@/lib/launchpad/mintParam";
import { isFixtureMint } from "@/lib/launchpad/fixtureMint";
import { getConnection } from "@/lib/solanaConfig";
import {
  deriveBigRedVault,
  isBigRedConfigured,
  isSigmaConfigured,
  missingProgramEnvKeys,
  readBigRedChainView,
  type BigRedBlocker,
  type BigRedChainView,
} from "@/lib/solana/programs";
import { readMintTransferInfo } from "@/lib/marketing/client/hookAccounts";
import { readGoldConfig } from "@/lib/gold/read";
import { MAX_HOUR_UTC } from "@/lib/gold/encode";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const CACHE_TTL_MS = 10_000;
const MAX_CACHE_ENTRIES = 500;

/** Why the chain view is not available. Rendered by the panel as copy. */
export type BigRedUnavailableReason =
  | "INVALID_MINT"
  | "FIXTURE"
  | "EVM_MINT"
  | "PROGRAM_NOT_CONFIGURED"
  | "MARKET_NOT_FOUND"
  | "BIG_RED_STATE_MISSING"
  | "QUOTE_CONFIG_UNREADABLE"
  | "CHAIN_READ_FAILED";

/** The chain view, with every u64 as a decimal string (JSON has no bigint). */
export interface BigRedViewPayload {
  creator: string;
  marketStatus: "active" | "graduated";
  migrated: boolean;
  state: {
    enabled: boolean;
    /** The chain's split — the ONLY source for the panel's readout. 0 on a
     *  handed-over market: the stored field is then a flag, not a share
     *  (`handedOver` below), and is never sent as a figure. */
    buybackBps: number;
    /** The creator handed this market's whole creator leg to a fee sharing
     *  config. Big Red is unavailable on it for good: `enabled` is false and
     *  configure_big_red refuses every call. The panel shows that instead of
     *  its controls. */
    handedOver: boolean;
    /** HANDED-OVER markets only: the launch's Golden Hour, UTC 0–23, read off
     *  the mint's Gold config — the hour in which the chain waives the WHOLE
     *  creator leg on a handed-over market (not charged on a buy, returned on
     *  a sell, curve and DEX). null when the mint has no hour (no Gold
     *  config, or hour 255: the launch was created with no holders share) —
     *  such a market never discounts — and on every market that is not
     *  handed over, where the split's own hour rule applies and this route
     *  is not its source. The fee surfaces read it through useHandover. */
    goldHourUtc: number | null;
    /** AUTO trigger, lamports of pool reserves; "0" = manual only. */
    targetSol: string;
    autoFired: boolean;
  };
  denomination: "sol" | "quote";
  quote: { quoteMint: string; quoteTokenProgram: string; decimals: number } | null;
  pool: {
    graduated: boolean;
    /** The pool's fee tier RIGHT NOW, computed from its reserves and the
     *  mint's live supply as the DEX does on every swap (never the stored
     *  `large_cap` byte, which prices nothing). */
    largeTier: boolean;
    solReserves: string;
    tokenReserves: string;
    lpMint: string;
  } | null;
  /** The DEX Config's treasury — the fire's `dex_treasury` slot. */
  dexTreasury: string | null;
  vault: { address: string; lamports: string; rentFloor: string };
  pot: {
    /** Above the rent floor (SOL market) or the quote vault's balance. */
    raw: string;
    /** 0.5% of pool depth, the per-fire clamp. */
    depthCap: string;
    /** What one fire would deploy now: min(raw, depthCap). */
    fireable: string;
  };
  plan: {
    thresholdMet: boolean;
    canAutoFire: boolean;
    autoBlockers: BigRedBlocker[];
    manualFloor: string;
    canManualFire: boolean;
    manualBlockers: BigRedBlocker[];
    reclaimable: boolean;
  };
  mintInfo: { tokenProgram: string; hooked: boolean; hookProgram: string | null; decimals: number };
}

export interface BigRedReadPayload {
  mint: string;
  available: boolean;
  reason?: BigRedUnavailableReason;
  /** Set with PROGRAM_NOT_CONFIGURED — the env keys to fill. */
  missingEnvKeys?: string[];
  /** Set with CHAIN_READ_FAILED — the RPC's message, for support. */
  error?: string;
  view?: BigRedViewPayload;
  fetchedAt: string;
}

const cache = new Map<string, { at: number; payload: BigRedReadPayload }>();
const inflight = new Map<string, Promise<BigRedReadPayload>>();

function putCache(mint: string, payload: BigRedReadPayload) {
  // Never cache a failed read — it would pin an error for the whole TTL.
  if (payload.reason === "CHAIN_READ_FAILED") return;
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(mint, { at: Date.now(), payload });
}

function serialize(
  mint: PublicKey,
  view: BigRedChainView,
  mintInfo: BigRedViewPayload["mintInfo"],
  goldHourUtc: number | null
): BigRedViewPayload {
  const { market, state, quote, quoteDecimals, pool, poolLargeTier, dexConfig, plan, rentFloor, vaultLamports } = view;
  return {
    creator: market.creator,
    marketStatus: market.status,
    migrated: market.migrated,
    state: {
      enabled: state.enabled,
      buybackBps: state.handedOver ? 0 : state.buybackBps,
      handedOver: state.handedOver,
      goldHourUtc: state.handedOver ? goldHourUtc : null,
      targetSol: state.targetSol.toString(),
      autoFired: state.autoFired,
    },
    denomination: quote ? "quote" : "sol",
    quote: quote
      ? {
          quoteMint: quote.quoteMint.toBase58(),
          quoteTokenProgram: quote.quoteTokenProgram.toBase58(),
          decimals: quoteDecimals ?? 0,
        }
      : null,
    pool: pool
      ? {
          graduated: pool.graduated,
          largeTier: poolLargeTier,
          solReserves: pool.solReserves.toString(),
          tokenReserves: pool.tokenReserves.toString(),
          lpMint: pool.lpMint,
        }
      : null,
    dexTreasury: dexConfig?.treasury ?? null,
    vault: {
      address: deriveBigRedVault(mint)[0].toBase58(),
      lamports: vaultLamports.toString(),
      rentFloor: rentFloor.toString(),
    },
    pot: {
      raw: plan.rawPot.toString(),
      depthCap: plan.depthCap.toString(),
      fireable: plan.pot.toString(),
    },
    plan: {
      thresholdMet: plan.thresholdMet,
      canAutoFire: plan.canAutoFire,
      autoBlockers: plan.autoBlockers,
      manualFloor: plan.manualFloor.toString(),
      canManualFire: plan.canManualFire,
      manualBlockers: plan.manualBlockers,
      reclaimable: plan.reclaimable,
    },
    mintInfo,
  };
}

async function readPayload(mintStr: string): Promise<BigRedReadPayload> {
  const fetchedAt = new Date().toISOString();
  if (!isSigmaConfigured() || !isBigRedConfigured()) {
    // Say which keys, as the launchpad surfaces do; the panel shows them.
    const missing = missingProgramEnvKeys().filter((k) => k.startsWith("NEXT_PUBLIC_SIGMA_PROGRAM_ID") || k === "NEXT_PUBLIC_PLATFORM_TREASURY");
    if (!isBigRedConfigured()) missing.push("NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID");
    return { mint: mintStr, available: false, reason: "PROGRAM_NOT_CONFIGURED", missingEnvKeys: missing, fetchedAt };
  }
  const mint = new PublicKey(mintStr);
  const connection = getConnection();
  const read = await readBigRedChainView(connection, mint);
  if (!read.ok) return { mint: mintStr, available: false, reason: read.reason, fetchedAt };
  // The mint's owner and hook, for the panel's fire path (hook accounts must
  // be appended for a hooked mint). Immutable facts, cached per process.
  const info = await readMintTransferInfo(connection, mint);
  // A handed-over market's Golden Hour, from the Gold config the trade itself
  // reads. Asked only when handed over (one more account read, cached with
  // the view). A failed read THROWS — the caller answers 503 and caches
  // nothing — rather than answer "no hour", which would quote the full fee
  // through an hour in which the chain charges less.
  let goldHourUtc: number | null = null;
  if (read.view.state.handedOver) {
    const gold = await readGoldConfig(connection, mint);
    if (gold && Number.isInteger(gold.hourUtc) && gold.hourUtc >= 0 && gold.hourUtc <= MAX_HOUR_UTC) {
      goldHourUtc = gold.hourUtc;
    }
  }
  return {
    mint: mintStr,
    available: true,
    view: serialize(
      mint,
      read.view,
      {
        tokenProgram: info.tokenProgram.toBase58(),
        hooked: info.hooked,
        hookProgram: info.hookProgram?.toBase58() ?? null,
        decimals: info.decimals,
      },
      goldHourUtc
    ),
    fetchedAt,
  };
}

export async function GET(_req: Request, ctx: { params: Promise<{ mint: string }> }) {
  const { mint } = await ctx.params;
  const fetchedAt = new Date().toISOString();
  if (!mint || !isValidMintParam(mint)) {
    if (mint && isFixtureMint(mint)) {
      // DEMO_MODE launches have no chain; say so rather than 404 or zeros.
      return NextResponse.json<BigRedReadPayload>({ mint, available: false, reason: "FIXTURE", fetchedAt });
    }
    return NextResponse.json<BigRedReadPayload>(
      { mint: mint ?? "", available: false, reason: "INVALID_MINT", fetchedAt },
      { status: 400 }
    );
  }
  if (isEvmMintParam(mint)) {
    // Robinhood launches read their vault through useEvmBigRed (viem); this
    // route decodes Solana accounts only.
    return NextResponse.json<BigRedReadPayload>({ mint, available: false, reason: "EVM_MINT", fetchedAt });
  }

  const hit = cache.get(mint);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return NextResponse.json(hit.payload);

  let pending = inflight.get(mint);
  if (!pending) {
    pending = readPayload(mint).finally(() => inflight.delete(mint));
    inflight.set(mint, pending);
  }
  try {
    const payload = await pending;
    putCache(mint, payload);
    return NextResponse.json(payload);
  } catch (e) {
    // The RPC did not answer. Not cached, not 200: the panel shows
    // "unavailable" with the message, never a zero pot.
    return NextResponse.json<BigRedReadPayload>(
      {
        mint,
        available: false,
        reason: "CHAIN_READ_FAILED",
        error: e instanceof Error ? e.message : String(e),
        fetchedAt,
      },
      { status: 503 }
    );
  }
}

// POST — sync the row's Big Red flag FROM THE CHAIN after a configure_big_red.
//
// The AUTO keeper (/api/launchpad/cron/bigred) scans rows with
// `bigRedButton = true`, and that column used to be written only at create —
// so a creator who armed Big Red from the dashboard (or redid a failed
// create-time configure there, as launchPipeline tells them to) was never
// scanned, and a launch disabled on chain stayed in the scan. The dashboard
// POSTs here after its configure confirms. Nothing in the body is trusted:
// the route re-reads BigRedState (bypassing the cache) and writes what the
// chain says — `enabled` and the split. Idempotent; any signed-in user may
// ask, because the answer is the chain's, not theirs.
export async function POST(_req: Request, ctx: { params: Promise<{ mint: string }> }) {
  try {
    await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { mint } = await ctx.params;
  if (!mint || !isValidMintParam(mint) || isEvmMintParam(mint)) {
    return NextResponse.json({ error: "BAD_MINT" }, { status: 400 });
  }
  cache.delete(mint);
  let payload: BigRedReadPayload;
  try {
    payload = await readPayload(mint);
  } catch (e) {
    return NextResponse.json(
      { error: "CHAIN_READ_FAILED", detail: e instanceof Error ? e.message : String(e) },
      { status: 503 }
    );
  }
  if (!payload.available || !payload.view) {
    return NextResponse.json({ error: payload.reason ?? "UNAVAILABLE" }, { status: 409 });
  }
  putCache(mint, payload);
  const { enabled, buybackBps } = payload.view.state;
  try {
    const res = await prisma.tokenLaunch.updateMany({
      where: { mint, chain: "solana" },
      data: { bigRedButton: enabled, bigRedBuybackBps: enabled ? buybackBps : null },
    });
    return NextResponse.json({ ok: true, synced: res.count, enabled, buybackBps });
  } catch (e) {
    console.error("[launchpad/bigred] sync write failed:", e);
    return NextResponse.json({ error: "DB_UNREACHABLE" }, { status: 500 });
  }
}
