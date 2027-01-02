#!/usr/bin/env tsx
// intent-watcher — drives cross-chain intents to a terminal state and settles
// the ledger.
//
//   npm run watch:intents
//
// Runs as a sidecar for the same reason the deposit watcher does: a Next route
// is request-scoped and cannot hold a polling loop. Shares that watcher's
// proven shape — Postgres-backed state, a single-writer advisory lock, and
// per-row error isolation so one poisoned intent cannot head-block the queue.
//
// ── WHAT IT IS RESPONSIBLE FOR ──
//   SOURCE_SUBMITTED → SOURCE_CONFIRMED → BRIDGE_PENDING → FILLED | REFUNDED
//                                                        ↘ PARTIAL
//   plus sweeping intents abandoned in SIGNING past their quote expiry.
//
// The order half of that is src/lib/execution/advanceIntent.ts, and the cash-outs' is
// advanceWithdrawal.ts beside it. A request runs both too, for what its owner asks
// about. This job is what covers the ones nobody is looking at.
//
// Every transition that moves money calls into settlement.ts, whose transfers
// are keyed on the intent id and commit with the state they stand for — so a
// crash anywhere is recovered by simply running again.

import { PrismaClient } from "@prisma/client";
import { Connection } from "@solana/web3.js";
import {
  advanceIntent,
  OPEN_STATES,
  sweepIntent,
} from "../src/lib/execution/advanceIntent";
import { confirmWithdrawal, lookingAt, sweepWithdrawal } from "../src/lib/execution/advanceWithdrawal";
import { caip2For } from "../src/lib/wallets/chains";
import { chainHead, type ChainHead } from "../src/lib/execution/landedScan";
import { watcherHolder } from "../src/lib/execution/feeLeg";
import { watcherSolanaRpcUrl } from "../src/lib/solana/mainnetRpc";
import { runReconciliation } from "../src/lib/ledger/reconcile";
import { readOnChainCustody } from "../src/lib/ledger/custodyReader";

const prisma = new PrismaClient();

const POLL_MS = intFromEnv("INTENT_POLL_MS", 8_000);
/** How long an intent may sit unfilled before it is escalated, not reversed. */
const STUCK_AFTER_MS = intFromEnv("INTENT_STUCK_AFTER_MS", 30 * 60_000);
const BATCH = 200;

/**
 * How often to reconcile. NOT every tick.
 *
 * The tick is 8s and the custody check costs one RPC round-trip per chain, so
 * running it inline would multiply this watcher's RPC load by an order of
 * magnitude to re-answer a question whose answer changes slowly. Five minutes
 * is frequent enough that a solvency break is caught long before anyone could
 * act on it manually, and cheap enough to leave on permanently.
 *
 * This exists so the alarm works with NO external infrastructure. The
 * /api/ledger/reconcile route is still the right thing for an uptime monitor
 * to poll; this is the floor beneath it, so a deployment with no cron
 * configured is not silently unmonitored.
 */
const RECONCILE_EVERY_MS = intFromEnv("RECONCILE_EVERY_MS", 5 * 60_000);
let lastReconcileAt = 0;

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  // `Number("8s")` is NaN and setTimeout(NaN) fires immediately, turning the
  // loop into an unthrottled hammer. Validate rather than trust.
  if (!Number.isFinite(n) || n <= 0) {
    console.warn(`[intents] ${name}="${raw}" is not a positive number; using ${fallback}`);
    return fallback;
  }
  return n;
}

/* ─────────────────────────── single writer ─────────────────────────────── */

const LEASE_NAME = "sigma-intent-watcher";
const LEASE_TTL_MS = 90_000;
const LEASE_HOLDER = watcherHolder(`${process.pid}-${Date.now().toString(36)}`);

/**
 * Two instances would both drive the same intent and could double-settle. The
 * ledger's idempotency keys make that survivable, but "survivable" is not a
 * reason to run two writers.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  LEASE ROW, NOT A SESSION ADVISORY LOCK.
 * ══════════════════════════════════════════════════════════════════════════
 * This used pg_try_advisory_lock, with a comment directly above it warning
 * that a session lock needs a NON-POOLED connection. It then took that lock on
 * `prisma`, whose DATABASE_URL carries ?pgbouncer=true. So the lock landed on a
 * pooled backend and OUTLIVED THE PROCESS: killing the watcher left the lock
 * held by an idle PgBouncer backend, and every restart exited with "another
 * instance holds the lock" against a process that no longer existed. Observed
 * directly — pg_locks showed one advisory lock, state idle, on a pid with no
 * watcher behind it.
 *
 * The deposit watcher hit exactly this and moved to a lease row in 36f73a1;
 * this one never got the fix. A lease row is durable state rather than session
 * state: it survives reconnects, and a crashed holder is reclaimed by EXPIRY
 * rather than by someone noticing and hunting down a backend to terminate.
 */
async function acquireLock(): Promise<boolean> {
  const now = new Date();
  const expires = new Date(now.getTime() + LEASE_TTL_MS);

  // Take it if unheld or expired. One statement, so two racing starts cannot
  // both win — the WHERE is evaluated against the committed row.
  const taken = await prisma.watcherLease.updateMany({
    where: { name: LEASE_NAME, expiresAt: { lt: now } },
    data: { holder: LEASE_HOLDER, expiresAt: expires },
  });
  if (taken.count > 0) return true;

  try {
    await prisma.watcherLease.create({
      data: { name: LEASE_NAME, holder: LEASE_HOLDER, expiresAt: expires },
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Renew the lease, or stop.
 *
 * A DROPPED CONNECTION IS NOT A LOST LEASE. Supabase closes idle connections
 * and Prisma reconnects on the next query, so a transient error here must not
 * be terminal — only a renewal that affects ZERO ROWS means someone else owns
 * it. Same reasoning as the deposit watcher's assertStillLeader.
 */
async function renewLease(): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const renewed = await prisma.watcherLease.updateMany({
        where: { name: LEASE_NAME, holder: LEASE_HOLDER },
        data: { expiresAt: new Date(Date.now() + LEASE_TTL_MS) },
      });
      return renewed.count > 0;
    } catch (e) {
      if (attempt === 2) {
        console.warn("[intents] lease renewal failed transiently; continuing", e);
        return true; // not evidence someone else took it
      }
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  return true;
}

/** Best-effort release so a clean restart does not wait out the TTL. */
async function releaseLease(): Promise<void> {
  await prisma.watcherLease
    .updateMany({
      where: { name: LEASE_NAME, holder: LEASE_HOLDER },
      data: { expiresAt: new Date(0) },
    })
    .catch(() => {});
}

/* ────────────────────────────── the loop ───────────────────────────────── */

async function tick(connection: Connection) {
  await sweepAbandoned(connection);
  await advanceWithdrawals(connection);
  await maybeReconcile();

  const open = await prisma.crossChainIntent.findMany({
    where: { state: { in: OPEN_STATES } },
    orderBy: { createdAt: "asc" },
    take: BATCH,
  });

  for (const intent of open) {
    // PER-ROW ISOLATION. advanceIntent throws on a real accounting fault, and an
    // unguarded throw here would abort the pass and re-select the same row
    // first on every subsequent poll — blocking every other user's trade behind
    // one broken one.
    try {
      await advanceIntent(intent, connection, { stuckAfterMs: STUCK_AFTER_MS });
    } catch (e) {
      console.error(`[intents] ${intent.id} failed to advance:`, e);
    }
  }
}

/* ───────────────────────────── reconciliation ──────────────────────────── */

/**
 * Run the ledger health check on a slow timer and say what it found.
 *
 * Deliberately does NOT throw or exit on a CRITICAL finding. The halt is
 * enforced where value actually leaves, which is BOTH exits: /api/withdrawals
 * (route.ts:187) and /api/intents/quote, each calling solvencyBlock() before
 * it takes a lock. An earlier version of this sentence named only the
 * withdrawal route, and that reading — one exit, stated as though it were all
 * of them — is why the intent path went ungated. Killing the watcher would be
 * actively harmful:
 * it is what releases abandoned locks and settles confirmed transfers, so
 * stopping it during an accounting incident would strand user funds on top of
 * whatever went wrong.
 */
async function maybeReconcile() {
  if (Date.now() - lastReconcileAt < RECONCILE_EVERY_MS) return;
  lastReconcileAt = Date.now();
  try {
    const report = await runReconciliation(readOnChainCustody, prisma);
    if (report.worst === "OK") {
      console.log("[reconcile] ok — all invariants hold");
      return;
    }
    for (const f of report.findings) {
      if (f.severity === "OK") continue;
      const tag = f.severity === "CRITICAL" ? "[reconcile] CRITICAL" : "[reconcile] warn";
      console[f.severity === "CRITICAL" ? "error" : "warn"](`${tag} ${f.check}: ${f.detail}`);
    }
    if (report.halt) {
      // ⚠️ NOT EVERY CRITICAL HALTS ANYTHING, AND THIS LINE USED TO SAY IT DID.
      // /api/withdrawals and /api/intents/quote call solvencyBlock(), which
      // runs ONLY the trial balance and the cache drift. A custody shortfall is
      // CRITICAL and sets report.halt, but it is deliberately not in
      // solvencyBlock — an RPC outage must not stop payouts — so the exits stay
      // open. Telling an operator "withdrawals are halted" when they are not is
      // the worst direction for this message to be wrong in.
      const blocking = report.findings.some(
        (f) =>
          f.severity === "CRITICAL" &&
          (f.check === "trial_balance" || f.check === "balance_drift")
      );
      console.error(
        blocking
          ? "[reconcile] WITHDRAWALS ARE HALTED. solvencyBlock() refuses every " +
              "withdrawal and every quote while this holds. Do not clear it by " +
              "editing balances — find the transfer that is missing a leg."
          : "[reconcile] CRITICAL, but the money paths remain OPEN: nothing " +
              "here is a check solvencyBlock() runs. Withdrawals and quotes are " +
              "still being served — act on this yourself."
      );
    }
  } catch (e) {
    // A reconciler that cannot run must not take the watcher down with it, and
    // must not be mistaken for a clean bill of health.
    console.error("[reconcile] FAILED TO RUN — treat as UNKNOWN, not healthy:", e);
  }
}

/* ───────────────────────────── withdrawals ─────────────────────────────── */

/**
 * Drive withdrawals to a terminal state.
 *
 *   SIGNING   → EXPIRED   (never signed; give the balance back, if any was held)
 *   SUBMITTED → CONFIRMED (landed; the dollars really left custody)
 *             → FAILED    (reverted on chain, or it can never land)
 *
 * ── WHY SETTLEMENT LIVES HERE AND NOT IN /submit ──
 * A broadcast is not a confirmation. Settling on the strength of a submitted
 * transaction would book the dollars as gone against something that may never
 * land, and the ledger would then under-report custody forever. The chain
 * decides; advanceWithdrawal.ts only reports what it decided.
 */
async function advanceWithdrawals(connection: Connection) {
  // The ones that were looked at longest ago first, both. Some can't end for now, and would
  // hide the others for good.
  const stale = await prisma.withdrawal.findMany({
    where: { state: "SIGNING", quoteExpiresAt: { lt: new Date() } },
    orderBy: { updatedAt: "asc" },
    take: BATCH,
  });
  await lookingAt(stale);
  // Read once for the whole batch, before any scan. Without it only the Solana rows
  // that hold dollars have to wait: each of them asks for itself, and fails by itself.
  let head: ChainHead | undefined;
  if (stale.some((w) => w.caip2.startsWith("solana:"))) {
    head = await chainHead(connection).catch((e) => {
      console.warn("[withdrawals] cannot read block height", e);
      return undefined;
    });
  }
  for (const w of stale) {
    try {
      await sweepWithdrawal(w, connection, head);
    } catch (e) {
      console.error(`[withdrawals] ${w.id} could not be swept:`, e);
    }
  }

  const submitted = await prisma.withdrawal.findMany({
    where: { state: "SUBMITTED" },
    orderBy: { updatedAt: "asc" },
    take: BATCH,
  });
  await lookingAt(submitted);
  for (const w of submitted) {
    try {
      await confirmWithdrawal(w, connection);
    } catch (e) {
      console.error(`[withdrawals] ${w.id} failed to advance:`, e);
    }
  }
}

/**
 * Release funds locked for intents the user never signed.
 *
 * Without this a user who opens a quote and walks away has their balance
 * committed forever: the lock is taken at quote time (so two overlapping
 * trades cannot share dollars), and nothing else ever releases a SIGNING row.
 */
async function sweepAbandoned(connection: Connection) {
  const stale = await prisma.crossChainIntent.findMany({
    where: { state: "SIGNING", quoteExpiresAt: { lt: new Date() } },
    take: BATCH,
  });
  if (stale.length === 0) return;

  // Which of them may be closed is the chain's call, not the clock's: see
  // sweepIntent. The head is read once for the whole batch, before any scan.
  let head: ChainHead;
  try {
    head = await chainHead(connection);
  } catch (e) {
    console.warn("[intents] cannot read block height; deferring sweep", e);
    return;
  }

  for (const intent of stale) {
    try {
      await sweepIntent(intent, connection, head);
    } catch (e) {
      console.error(`[intents] ${intent.id} could not release lock:`, e);
    }
  }
}

/**
 * Refuse to run against the wrong Solana cluster.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  THIS IS THE MOST EXPENSIVE MISTAKE IN THIS STACK, AND IT IS SILENT.
 * ══════════════════════════════════════════════════════════════════════════
 * `.env` pins SOLANA_RPC_URL at DEVNET for the app's own DEX, while
 * src/lib/ledger/assets.ts uses the MAINNET USDC mint. Point this watcher at
 * devnet and nothing errors: it scans a chain where that mint does not exist,
 * finds no transfers, advances its cursor, and reports perfect health while
 * every real deposit goes uncredited. It cost hours before anyone thought to
 * check which network was being polled.
 *
 * CAIP-2 already carries the answer — a Solana chain id IS the first 32
 * characters of its genesis hash — so the configured chain and the connected
 * cluster can simply be compared. No new constant, nothing to keep in sync.
 */
async function assertSolanaCluster(connection: Connection): Promise<void> {
  const expected = caip2For("solana").split(":")[1];
  let genesis: string;
  try {
    genesis = await connection.getGenesisHash();
  } catch (e) {
    throw new Error(
      `FATAL: cannot read the Solana genesis hash, so the cluster cannot be ` +
        `verified. Refusing to start rather than risk scanning the wrong ` +
        `network. ${e}`
    );
  }
  const actual = genesis.slice(0, 32);
  if (actual !== expected) {
    throw new Error(
      `FATAL: SOLANA_RPC_URL points at the WRONG CLUSTER. Expected genesis ` +
        `${expected} (from caip2For("solana")) but the endpoint reports ` +
        `${actual}. The USDC mint in assets.ts is mainnet-only, so scanning ` +
        `here would silently credit nothing while looking healthy. Set ` +
        `SOLANA_RPC_URL to a MAINNET endpoint.`
    );
  }
  console.log(`[solana] cluster verified: genesis ${actual} ✓`);
}

/* ──────────────────────────────── main ─────────────────────────────────── */

async function main() {
  if (!(await acquireLock())) {
    const held = await prisma.watcherLease.findUnique({
      where: { name: LEASE_NAME },
      select: { expiresAt: true },
    });
    console.log(
      `[intents] another instance holds the lease until ` +
        `${held?.expiresAt.toISOString() ?? "?"}; exiting. (Exit 0 — losing ` +
        `the election is expected, not a crash-loop.)`
    );
    process.exit(0);
  }
  console.log(
    `[intents] watcher started (lease ${LEASE_HOLDER}, ttl ${LEASE_TTL_MS / 1000}s)`
  );
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.on(sig, () => {
      void releaseLease().then(() => process.exit(0));
    });
  }

  // Empty must mean unset — see watcherSolanaRpcUrl(). The `??` chain that used
  // to sit here accepted the supervisor's empty-string override and threw on
  // `new Connection("")`, crash-looping this watcher forever.
  const connection = new Connection(watcherSolanaRpcUrl(), "confirmed");
  await assertSolanaCluster(connection);

  for (;;) {
    if (!(await renewLease())) {
      console.error(
        "[intents] lost the lease — another instance has taken over. Exiting " +
          "so two writers never settle the same intent."
      );
      await prisma.$disconnect().catch(() => {});
      process.exit(0);
    }
    try {
      await tick(connection);
    } catch (e) {
      console.error("[intents] tick failed:", e);
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

main().catch((e) => {
  console.error("[intents] fatal:", e);
  process.exit(1);
});
