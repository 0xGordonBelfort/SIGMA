// /api/launchpad/cron/bigred — the Big Red AUTO keeper, hourly.
//
// AUTO is PERMISSIONLESS on chain: once a Big-Red-enabled, graduated market's
// pool reserves reach `target_sol`, anyone may send `execute_big_red` once and
// the one-shot latch closes. Permissionless is not the same as triggered —
// nothing on chain fires by itself, exactly as nothing graduates a curve by
// itself. This route is the trigger: it scans the launches the DB says opted
// into Big Red and have graduated, reads each one's chain state through the
// SAME reader the dashboard renders from (readBigRedChainView), and fires the
// ones whose plan says `canAutoFire` — reserves ≥ target, pot ≥ the floor, not
// LARGE-tier, not already fired. MANUAL fires are the creator's; this never
// sends one.
//
// Auth + shape mirror /api/launchpad/cron/graduate: Vercel Cron GETs with a
// bearer secret; an admin/external scheduler can POST. `maxDuration` as the
// sibling crons that touch the chain (evm/cron/sync, market-tokens/cron/sync).
//
// HONEST ABOUT THE KEY. The keeper signs, so it needs BIGRED_KEEPER_SECRET_KEY
// (the GRADUATION_KEEPER_SECRET_KEY shape: a JSON secret-key array, a base58
// secret key, or a keypair path — .env.example). Unset, the route still scans
// and REPORTS what it would have fired (`eligible`, with the env var named in
// `note`), so a dashboard reading 200s cannot mistake "no key" for "nothing to
// do". A garbage key is a 500 — a misconfiguration must fail loudly, once.
//
// HONEST ABOUT THE DATABASE (scripts/verify-cron-db-honesty.ts). A cron that
// cannot reach the database must not answer 2xx: the scan's failure is a 500
// with DB_UNREACHABLE, never an empty "ok".
//
// scripts/bigred-keeper.ts is this route's sidecar twin for deployments that
// run a supervised loop instead of Vercel Cron; both call the same builders.

import { NextResponse } from "next/server";
import {
  ComputeBudgetProgram,
  type Keypair,
  PublicKey,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { prisma } from "@/lib/prisma";
import { isCronAuthorized } from "@/lib/cronAuth";
import { getConnection } from "@/lib/solanaConfig";
import { parseSecretKey } from "@/lib/marketing/onchain/solana";
import {
  appendBigRedFireHookAccounts,
  appendBigRedSplitKeys,
  buildExecuteBigRedInstruction,
  deriveBigRedVault,
  isBigRedConfigured,
  missingProgramEnvKeys,
  readBigRedChainView,
} from "@/lib/solana/programs";
import { readMintTransferInfo } from "@/lib/marketing/client/hookAccounts";
import { appendGoldHookAccounts, isGoldHookProgram } from "@/lib/gold/hookAccounts";
import { deriveDexPool } from "@/lib/solana/dexPrograms";

export const dynamic = "force-dynamic";
// isCronAuthorized uses node:crypto (timingSafeEqual) — Node runtime, never edge.
export const runtime = "nodejs";
export const maxDuration = 60;

const KEEPER_ENV = "BIGRED_KEEPER_SECRET_KEY";
/** Rows per run. A fire is ~1 s of RPC; 200 reads fit the budget with room. */
const SCAN_LIMIT = 200;
/** Stop starting new fires this far into the run so the last one can land
 *  and the response still goes out under maxDuration. */
const TIME_BUDGET_MS = 45_000;
/** Same figure as the dashboard's manual fire (useSigma.executeBigRed). */
const FIRE_COMPUTE_UNITS = 600_000;

function loadKeeper(): { keeper: Keypair | null; invalid: string | null } {
  const raw = process.env[KEEPER_ENV]?.trim();
  if (!raw) return { keeper: null, invalid: null };
  try {
    return { keeper: parseSecretKey(raw), invalid: null };
  } catch (e) {
    return { keeper: null, invalid: e instanceof Error ? e.message : String(e) };
  }
}

async function runBigRed() {
  const startedAt = Date.now();
  if (!isBigRedConfigured()) {
    // Not an outage: the program ids are a deployment decision. Say which.
    return NextResponse.json({
      ok: true,
      skipped: "PROGRAM_NOT_CONFIGURED",
      missingEnvKeys: [...missingProgramEnvKeys(), "NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID"].filter(
        (k, i, a) => a.indexOf(k) === i
      ),
    });
  }

  const { keeper, invalid } = loadKeeper();
  if (invalid) {
    return NextResponse.json(
      { error: "KEEPER_KEY_INVALID", detail: `${KEEPER_ENV} did not parse as a keypair: ${invalid}` },
      { status: 500 }
    );
  }

  // Candidates: launches the DB says opted in and graduated, on Solana. The
  // chain decides what actually fires (a stale DB status is harmless — a
  // not-yet-migrated market has no pool and plans POOL_NOT_READY).
  let rows: { mint: string }[];
  try {
    rows = await prisma.tokenLaunch.findMany({
      where: { bigRedButton: true, status: "GRADUATED", chain: "solana" },
      select: { mint: true },
      orderBy: { createdAt: "asc" },
      take: SCAN_LIMIT,
    });
  } catch (e) {
    console.error("[launchpad/cron/bigred] database unreachable:", e);
    return NextResponse.json(
      { error: "DB_UNREACHABLE", detail: e instanceof Error ? e.message : String(e) },
      { status: 500 }
    );
  }

  const connection = getConnection();
  let eligible = 0;
  let fired = 0;
  let failed = 0;
  let unreadable = 0;
  let notEligible = 0;
  let outOfTime = 0;
  const firedMints: string[] = [];
  const blockers: Record<string, number> = {};

  for (const row of rows) {
    if (Date.now() - startedAt > TIME_BUDGET_MS) {
      outOfTime++;
      continue;
    }
    let mint: PublicKey;
    try {
      mint = new PublicKey(row.mint);
    } catch {
      unreadable++;
      continue;
    }
    let read;
    try {
      read = await readBigRedChainView(connection, mint);
    } catch (e) {
      // An RPC failure on one mint is that mint's problem this hour; the next
      // run retries. Counted, never read as "not eligible".
      unreadable++;
      console.error(`[launchpad/cron/bigred] chain read failed for ${row.mint}:`, e);
      continue;
    }
    if (!read.ok) {
      unreadable++;
      continue;
    }
    const { view } = read;
    if (!view.plan.canAutoFire) {
      notEligible++;
      for (const b of view.plan.autoBlockers) blockers[b] = (blockers[b] ?? 0) + 1;
      continue;
    }
    eligible++;
    if (!keeper) continue; // reported below, honestly
    if (!view.dexConfig) {
      failed++;
      console.error(`[launchpad/cron/bigred] ${row.mint}: DEX config unreadable, cannot name the treasury`);
      continue;
    }
    try {
      const info = await readMintTransferInfo(connection, mint);
      const goldHooked = isGoldHookProgram(info.hookProgram);
      if (info.hookProgram && !info.hooked && !goldHooked) {
        // A mint hooked by a program that is not Sigma's (neither the retired
        // paper-hands hook nor the composite Gold hook every post-pivot launch
        // carries): the DEX would refuse the swap inside the CPI anyway.
        // Refuse before signing — useSigma's requireKnownHook, server-side.
        failed++;
        console.error(`[launchpad/cron/bigred] ${row.mint}: foreign transfer hook ${info.hookProgram.toBase58()}`);
        continue;
      }
      const creator = new PublicKey(view.market.creator);
      const ix = buildExecuteBigRedInstruction({
        mint,
        creator,
        cranker: keeper.publicKey,
        dexTreasury: new PublicKey(view.dexConfig.treasury),
        tokenProgram: info.tokenProgram,
        quote: view.quote,
      });
      if (info.hooked) {
        // BOTH rows — the pool's and the vault's. See the builder's docblock.
        await appendBigRedFireHookAccounts(connection, ix, { mint, creator, tokenProgram: info.tokenProgram });
      } else if (goldHooked) {
        // The composite hook (every launch since the pivot) — the same two legs
        // useSigma.executeBigRed derives locally: pool → creator for the two
        // swaps, the Big Red vault → pool for the LP deposit.
        const [poolPda] = deriveDexPool(mint);
        const [bigRedVault] = deriveBigRedVault(mint);
        appendGoldHookAccounts(ix, mint, poolPda, creator);
        appendGoldHookAccounts(ix, mint, bigRedVault, poolPda);
      }
      // A split market's record + team fee vault (DEX id) for the inner swaps
      // (review 2026-11-01). The creator's DEX vault is in the builder's tail.
      await appendBigRedSplitKeys(connection, ix, mint);
      const tx = new Transaction().add(
        ComputeBudgetProgram.setComputeUnitLimit({ units: FIRE_COMPUTE_UNITS }),
        ix
      );
      const sig = await sendAndConfirmTransaction(connection, tx, [keeper], { commitment: "confirmed" });
      fired++;
      firedMints.push(`${row.mint}:${sig}`);
      console.log(`[launchpad/cron/bigred] AUTO fired ${row.mint} ${sig}`);
    } catch (e) {
      failed++;
      console.error(`[launchpad/cron/bigred] fire failed for ${row.mint}:`, e instanceof Error ? e.message : e);
    }
  }

  return NextResponse.json({
    ok: true,
    scanned: rows.length,
    eligible,
    fired,
    failed,
    notEligible,
    blockers,
    unreadable,
    outOfTime,
    firedMints,
    keeperKey: keeper ? "set" : "unset",
    ...(keeper
      ? {}
      : {
          note:
            `${KEEPER_ENV} is not set, so nothing was signed: ${eligible} launch(es) met the AUTO trigger ` +
            `and were left unfired. Set it to a dedicated, funded keeper keypair (see .env.example).`,
        }),
  });
}

export async function GET(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runBigRed();
}

export async function POST(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runBigRed();
}
