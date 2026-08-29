// NOT `import "server-only"` — shared with the plain Node sidecars in scripts/,
// same as the rest of the ledger layer.

// The reconciler §5.7 asked for.
//
// ══════════════════════════════════════════════════════════════════════════
//  THE VIEWS EXISTED. NOTHING READ THEM.
// ══════════════════════════════════════════════════════════════════════════
// 003-ledger.sql shipped LedgerTrialBalance, LedgerBalanceDrift and
// LedgerChainCustody, and a dozen comments across assets.ts, accounts.ts and
// deposits.ts refer to "the reconciler" as though it exists. It did not. Every
// invariant the ledger is careful to maintain was maintained unobserved, and
// the first real divergence — a $1.00 self-withdrawal that left the ledger
// while the USDC stayed put — sat undetected until someone compared the
// numbers by hand.
//
// ── WHAT THIS CHECKS, AND WHY EACH ONE ──
//
//  1. TRIAL BALANCE. Every transfer is balanced, so the signed sum of ALL
//     account balances must be exactly 0. Anything else means the ledger has
//     lost track of money. This is the halt condition: see haltsWithdrawals().
//
//  2. CACHE DRIFT. LedgerAccount.balanceMicroUsd is a cached aggregate; the
//     journal (LedgerEntry) is the truth. They are kept in step by a trigger,
//     so a divergence means the trigger failed or someone wrote the column
//     directly. Also a halt condition — a wrong cache is what every balance
//     check in the app actually reads.
//
//  3. CUSTODY. What the ledger believes it holds per chain, against the real
//     on-chain balance of the deposit addresses. THE DIRECTION MATTERS and the
//     doc does not distinguish it:
//
//       SHORTFALL (custody < ledger) — we owe more than we hold. This is the
//         dangerous one: a double credit, a missed reversal, or theft. Halts.
//       SURPLUS   (custody > ledger) — we hold more than we owe. Benign to
//         users but still unexplained: an uncredited deposit, or value that
//         left the ledger while staying in a deposit wallet (exactly what a
//         self-withdrawal does). Warns.
//
//  4. STUCK INTENTS. PARTIAL means a user holds the wrong asset on the wrong
//     chain and needs remediation. BRIDGE_PENDING past the stuck threshold
//     means taker liquidity dried up on that route.
//
//  5. STUCK WITHDRAWALS. SUBMITTED past the threshold means a broadcast that
//     never confirmed — the lock is still held and the user is waiting.

import { PrismaClient } from "@prisma/client";
import { prisma as sharedPrisma } from "@/lib/prisma";
import { assetFor } from "@/lib/ledger/assets";
import { chainForCaip2, type SigmaChain } from "@/lib/wallets/chains";

type Db = PrismaClient | typeof sharedPrisma;

export type Severity = "OK" | "WARN" | "CRITICAL";

export type Finding = {
  severity: Severity;
  check: string;
  detail: string;
  /** Machine-readable payload for dashboards; never used for control flow. */
  data?: Record<string, string | number>;
};

export type ReconciliationReport = {
  at: string;
  worst: Severity;
  /** True when something is wrong badly enough that value must not leave. */
  halt: boolean;
  findings: Finding[];
};

/**
 * How far custody may diverge before it is worth reporting.
 *
 * Not zero. Rounding when converting an 18-decimal chain's units into
 * micro-USD is lossy BY DESIGN (rawToMicroUsd rounds down so the ledger can
 * never claim more than custody holds), so a few micro-USD of surplus is the
 * system working correctly, not a fault.
 */
const CUSTODY_EPSILON_MICRO_USD = 10_000n; // $0.01

/** Past this, an unfinished operation is a person waiting, not a slow chain. */
const STUCK_AFTER_MS = 30 * 60_000;

/* ─────────────────────────── individual checks ─────────────────────────── */

/**
 * A check that could not READ its view is CRITICAL, never OK.
 *
 * ── WHY THIS EXISTS ──
 * The three views and both triggers this file depends on live ONLY in
 * prisma/sql/003-ledger.sql, applied by hand with `prisma db execute`. They
 * are NOT in prisma/migrations — `grep -rl LedgerAccount prisma/migrations`
 * returns nothing — so a database built by `migrate deploy` has the
 * LedgerAccount / LedgerEntry tables and none of the invariants. Before this,
 * $queryRawUnsafe threw straight out of solvencyBlock() and /api/withdrawals
 * plus /api/intents/quote returned an opaque 500 per request, with the real
 * cause — an unprovisioned database — visible only as a Postgres 42P01 in the
 * logs.
 *
 * ── WHY CRITICAL AND NOT WARN ──
 * The answer is UNKNOWN, and UNKNOWN must not read as healthy on a money
 * path. solvencyBlock() therefore still blocks, and the two money exits
 * refuse with the same 503 LEDGER_UNHEALTHY shape clients already handle
 * instead of a 500. Nothing moves that would not already have been refused;
 * the only thing that changes is that the refusal says what to fix.
 */
function unreadable(check: string, relation: string, e: unknown): Finding {
  const msg = String(e);
  const missing = msg.includes("42P01") || /does not exist/i.test(msg);
  return {
    severity: "CRITICAL",
    check,
    detail: missing
      ? `"${relation}" DOES NOT EXIST. The ledger invariants and operator ` +
        `views ship in prisma/sql/003-ledger.sql and are applied with ` +
        `\`npx prisma db execute --file ./prisma/sql/003-ledger.sql --schema ` +
        `./prisma/schema.prisma\` — they are NOT in prisma/migrations, so a ` +
        `\`migrate deploy\` alone does not create them. Until it is applied ` +
        `the ledger is unverifiable and withdrawals stay refused. Run ` +
        `\`npm run preflight:multichain\` for the full list.`
      : `could not read "${relation}": ${msg.slice(0, 200)}`,
  };
}

export async function checkTrialBalance(db: Db = sharedPrisma): Promise<Finding> {
  let rows: Array<{ net_micro_usd: bigint; account_count: bigint }>;
  try {
    rows = await db.$queryRawUnsafe<
      Array<{ net_micro_usd: bigint; account_count: bigint }>
    >(`select * from "LedgerTrialBalance"`);
  } catch (e) {
    return unreadable("trial_balance", "LedgerTrialBalance", e);
  }
  const net = rows[0]?.net_micro_usd ?? 0n;
  const accounts = Number(rows[0]?.account_count ?? 0n);
  if (net === 0n) {
    return {
      severity: "OK",
      check: "trial_balance",
      detail: `balanced across ${accounts} accounts`,
      data: { net_micro_usd: net.toString(), accounts },
    };
  }
  return {
    severity: "CRITICAL",
    check: "trial_balance",
    detail:
      `TRIAL BALANCE IS ${net} µUSD, NOT 0. The ledger has lost track of ` +
      `money — every transfer is balanced by construction, so a non-zero sum ` +
      `means a leg was written outside postTransfer or an account was edited ` +
      `directly. Withdrawals are halted until this is explained.`,
    data: { net_micro_usd: net.toString(), accounts },
  };
}

export async function checkBalanceDrift(db: Db = sharedPrisma): Promise<Finding> {
  let rows: Array<{
    id: string;
    kind: string;
    cached: bigint;
    computed: bigint;
    drift: bigint;
  }>;
  try {
    rows = await db.$queryRawUnsafe<
      Array<{ id: string; kind: string; cached: bigint; computed: bigint; drift: bigint }>
    >(`select * from "LedgerBalanceDrift" limit 20`);
  } catch (e) {
    return unreadable("balance_drift", "LedgerBalanceDrift", e);
  }
  if (rows.length === 0) {
    return {
      severity: "OK",
      check: "balance_drift",
      detail: "every cached balance matches the journal",
    };
  }
  const worst = rows[0];
  return {
    severity: "CRITICAL",
    check: "balance_drift",
    detail:
      `${rows.length} account(s) whose cached balance disagrees with the sum ` +
      `of their entries. The cache is what every balance check in the app ` +
      `reads, so it being wrong is worse than it sounds. First: ${worst.kind} ` +
      `cached ${worst.cached} vs computed ${worst.computed} (drift ${worst.drift}).`,
    data: { drifted_accounts: rows.length },
  };
}

/** Reads the real on-chain balance of every deposit address on one chain. */
type CustodyReader = (chain: SigmaChain, addresses: string[]) => Promise<bigint>;

export async function checkCustody(
  read: CustodyReader,
  db: Db = sharedPrisma
): Promise<Finding[]> {
  let believed: Array<{ caip2: string; custody_micro_usd: bigint }>;
  try {
    believed = await db.$queryRawUnsafe<
      Array<{ caip2: string; custody_micro_usd: bigint }>
    >(`select * from "LedgerChainCustody"`);
  } catch (e) {
    // Report and stop, rather than throwing the whole report away: the two
    // accounting invariants above are still worth having. This check is NOT
    // in solvencyBlock, so it gates nothing on the money paths — but it is
    // still CRITICAL, because "we cannot see custody" must never render as
    // "custody is fine".
    return [unreadable("custody", "LedgerChainCustody", e)];
  }
  const wallets = await db.wallet.findMany({ select: { caip2: true, address: true } });

  const out: Finding[] = [];
  for (const row of believed) {
    const chain = chainForCaip2(row.caip2);
    if (!chain) {
      out.push({
        severity: "WARN",
        check: `custody:${row.caip2}`,
        detail: `ledger holds custody for an unrecognised chain ${row.caip2}`,
      });
      continue;
    }
    const addresses = wallets.filter((w) => w.caip2 === row.caip2).map((w) => w.address);
    let actual: bigint;
    try {
      actual = await read(chain, addresses);
    } catch (e) {
      // An RPC that cannot answer is NOT evidence of a shortfall. Say so
      // rather than raising a false alarm that would halt withdrawals.
      out.push({
        severity: "WARN",
        check: `custody:${chain}`,
        detail: `could not read on-chain custody: ${String(e).slice(0, 120)}`,
      });
      continue;
    }
    const believedMicro = row.custody_micro_usd;
    const divergence = actual - believedMicro;
    const asset = assetFor(chain);
    const base = {
      believed_micro_usd: believedMicro.toString(),
      actual_micro_usd: actual.toString(),
      divergence_micro_usd: divergence.toString(),
      addresses: addresses.length,
    };

    if (divergence < 0n && -divergence > CUSTODY_EPSILON_MICRO_USD) {
      out.push({
        severity: "CRITICAL",
        check: `custody:${chain}`,
        detail:
          `SHORTFALL of ${-divergence} µUSD in ${asset.symbol} on ${chain}: the ` +
          `ledger claims ${believedMicro} but the deposit addresses hold ` +
          `${actual}. We owe more than we hold. Withdrawals are halted.`,
        data: base,
      });
    } else if (divergence > CUSTODY_EPSILON_MICRO_USD) {
      out.push({
        severity: "WARN",
        check: `custody:${chain}`,
        detail:
          `surplus of ${divergence} µUSD in ${asset.symbol} on ${chain}: custody ` +
          `exceeds what the ledger claims. Not owed to anyone, but unexplained ` +
          `— typically an uncredited deposit, or value that left the ledger ` +
          `while staying in a deposit wallet.`,
        data: base,
      });
    } else {
      out.push({
        severity: "OK",
        check: `custody:${chain}`,
        detail: `${asset.symbol} custody matches within epsilon`,
        data: base,
      });
    }
  }
  return out;
}

export async function checkStuckOperations(db: Db = sharedPrisma): Promise<Finding[]> {
  const cutoff = new Date(Date.now() - STUCK_AFTER_MS);
  const [
    partial,
    bridging,
    sourceSubmitted,
    submitted,
    intentsSigning,
    withdrawalsSigning,
  ] = await Promise.all([
    db.crossChainIntent.count({ where: { state: "PARTIAL" } }),
    db.crossChainIntent.count({
      where: { state: "BRIDGE_PENDING", createdAt: { lt: cutoff } },
    }),
    // SOURCE_SUBMITTED was NOT counted here, and that blindness is what let a
    // dropped Solana source tx hold a user's lock indefinitely without anything
    // noticing: the watcher returned silently on an unfound signature, the
    // sweeper only selects SIGNING, and this list only knew about PARTIAL and
    // BRIDGE_PENDING. The watcher now releases that case as SOURCE_TX_DROPPED,
    // and this counts what is left so a row that outlives the window is visible
    // by query rather than by reading sidecar output.
    db.crossChainIntent.count({
      where: { state: "SOURCE_SUBMITTED", createdAt: { lt: cutoff } },
    }),
    db.withdrawal.count({ where: { state: "SUBMITTED", createdAt: { lt: cutoff } } }),
    // ── SIGNING PAST ITS QUOTE IS A STRANDED LOCK, NOT A USER STILL DECIDING ──
    // These two were the blind spot behind the landed-scan strands. Both
    // sweeps DEFER rather than release whenever the chain cannot be read or a
    // sibling already owns the only matching transfer, and deferring is the
    // right direction — but a condition that persists holds the lock forever
    // and reprints the same warning every 8 seconds, where nothing but sidecar
    // output shows it. landedScan.ts's own comment claimed a deferral was
    // "visible to checkStuckOperations"; for the two SIGNING callers that was
    // simply untrue until these counters existed.
    //
    // Past quoteExpiresAt AND older than the stuck window, a SIGNING row is by
    // definition one the sweeper has looked at and failed to resolve — the
    // quote can no longer be signed and no request path will touch it.
    db.crossChainIntent.count({
      where: {
        state: "SIGNING",
        quoteExpiresAt: { lt: cutoff },
      },
    }),
    db.withdrawal.count({
      where: {
        state: "SIGNING",
        quoteExpiresAt: { lt: cutoff },
      },
    }),
  ]);

  const out: Finding[] = [];
  out.push(
    partial === 0
      ? { severity: "OK", check: "intents_partial", detail: "none" }
      : {
          severity: "WARN",
          check: "intents_partial",
          detail:
            `${partial} intent(s) in PARTIAL — the user holds the intermediate ` +
            `asset on the DESTINATION chain and needs remediation.`,
          data: { count: partial },
        }
  );
  out.push(
    bridging === 0
      ? { severity: "OK", check: "intents_bridge_pending", detail: "none stuck" }
      : {
          severity: "WARN",
          check: "intents_bridge_pending",
          detail:
            `${bridging} intent(s) BRIDGE_PENDING for over 30 minutes — taker ` +
            `liquidity may have dried up on that route.`,
          data: { count: bridging },
        }
  );
  out.push(
    sourceSubmitted === 0
      ? { severity: "OK", check: "intents_source_submitted", detail: "none stuck" }
      : {
          severity: "WARN",
          check: "intents_source_submitted",
          detail:
            `${sourceSubmitted} intent(s) SOURCE_SUBMITTED for over 30 minutes — ` +
            `the source transaction was reported but has neither confirmed nor ` +
            `been judged dead. The lock is still held.`,
          data: { count: sourceSubmitted },
        }
  );
  out.push(
    submitted === 0
      ? { severity: "OK", check: "withdrawals_submitted", detail: "none stuck" }
      : {
          severity: "WARN",
          check: "withdrawals_submitted",
          detail:
            `${submitted} withdrawal(s) SUBMITTED for over 30 minutes without ` +
            `confirming. The lock is still held and the user is waiting.`,
          data: { count: submitted },
        }
  );
  out.push(
    intentsSigning === 0
      ? { severity: "OK", check: "intents_signing_stranded", detail: "none stuck" }
      : {
          severity: "WARN",
          check: "intents_signing_stranded",
          detail:
            `${intentsSigning} intent(s) still SIGNING well past their quote — ` +
            `the sweeper has declined to release them (most likely it cannot ` +
            `scan the chain for a landed source transaction). The lock is held.`,
          data: { count: intentsSigning },
        }
  );
  out.push(
    withdrawalsSigning === 0
      ? { severity: "OK", check: "withdrawals_signing_stranded", detail: "none stuck" }
      : {
          severity: "WARN",
          check: "withdrawals_signing_stranded",
          detail:
            `${withdrawalsSigning} withdrawal(s) still SIGNING well past their ` +
            `quote — the sweeper has declined to release them (an unscannable ` +
            `chain, or a duplicate whose transfer a sibling row owns). The ` +
            `lock is held and nothing else selects this state.`,
          data: { count: withdrawalsSigning },
        }
  );
  return out;
}

/**
 * The fast, LOCAL solvency gate, for the money paths to call inline.
 *
 * Deliberately only the two pure-SQL invariants. The custody check needs an
 * RPC round-trip per chain, which is too slow to sit in front of every
 * withdrawal and adds a failure mode — an RPC outage would block withdrawals
 * that are perfectly well backed. Trial balance and cache drift are two
 * indexed queries and are the checks that actually mean "the ledger has lost
 * track of money".
 *
 * Returns null when healthy, or the reason to refuse.
 */
export async function solvencyBlock(db: Db = sharedPrisma): Promise<Finding | null> {
  const [trial, drift] = await Promise.all([
    checkTrialBalance(db),
    checkBalanceDrift(db),
  ]);
  if (trial.severity === "CRITICAL") return trial;
  if (drift.severity === "CRITICAL") return drift;
  return null;
}

/* ──────────────────────────────── runner ───────────────────────────────── */

const RANK: Record<Severity, number> = { OK: 0, WARN: 1, CRITICAL: 2 };

/**
 * Does this report mean value must not leave the system?
 *
 * ONLY the accounting invariants halt: a broken trial balance, a drifted
 * cache, or a real shortfall. A surplus does not halt — we hold more than we
 * owe, so paying someone out is still fully backed — and neither does a stuck
 * intent, which is a person waiting rather than money missing. Halting on
 * those would take the product down for conditions that are not solvency
 * problems.
 */
export function haltsWithdrawals(report: ReconciliationReport): boolean {
  return report.findings.some((f) => f.severity === "CRITICAL");
}

export async function runReconciliation(
  read: CustodyReader,
  db: Db = sharedPrisma
): Promise<ReconciliationReport> {
  const findings: Finding[] = [
    await checkTrialBalance(db),
    await checkBalanceDrift(db),
    ...(await checkCustody(read, db)),
    ...(await checkStuckOperations(db)),
  ];
  const worst = findings.reduce<Severity>(
    (acc, f) => (RANK[f.severity] > RANK[acc] ? f.severity : acc),
    "OK"
  );
  const report: ReconciliationReport = {
    at: new Date().toISOString(),
    worst,
    halt: false,
    findings,
  };
  report.halt = haltsWithdrawals(report);
  return report;
}
