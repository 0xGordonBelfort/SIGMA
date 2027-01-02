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
//     journal (LedgerEntry) is the truth. They are kept in step by postTransfer
//     alone — its guarded UPDATE runs in the SAME transaction as the createMany
//     that writes the entries. NOT by a trigger: 003-ledger.sql defines exactly
//     two (LedgerEntry_no_update, LedgerEntry_balanced) and neither touches this
//     column. That matters when the alarm fires, because it says where to look —
//     a divergence means a write reached the column outside postTransfer, not a
//     trigger to go and repair. Also a halt condition: a wrong cache is what
//     every balance check in the app actually reads.
//
//  3. CUSTODY. What the ledger believes it holds per chain, against the real
//     on-chain balance of the deposit addresses. THE DIRECTION MATTERS and the
//     doc does not distinguish it:
//
//       SHORTFALL (custody < ledger) — we owe more than we hold. This is the
//         dangerous one: a double credit, a missed reversal, or theft. CRITICAL
//         — but it does NOT halt the money paths, because checkCustody is
//         deliberately outside solvencyBlock (an RPC outage must not stop
//         payouts). It sets report.halt, which 503s /api/ledger/reconcile and
//         nothing else. An operator has to act.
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
import { spentMicroUsd } from "@/lib/execution/settlement";
import { collectedFee } from "@/lib/execution/feeLeg";
import { isLedgerDollar } from "@/lib/execution/orderSide";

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
  /** ⚠️ NOT "value cannot leave" — that is what the name suggests and it is
   *  wrong. This is `some finding is CRITICAL`. It 503s /api/ledger/reconcile
   *  and drives a log line; only trial_balance and balance_drift actually
   *  close the money paths, via solvencyBlock. See haltsWithdrawals. */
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

/** What an order that is under way has taken out of its wallet: the order, and
 *  Sigma's fee where that went with it (feeLeg.ts). */
const ORDER_IN_FLIGHT = {
  sellCaip2: true,
  sellToken: true,
  sellRaw: true,
  sellDecimals: true,
  feeMicroUsd: true,
  quote: true,
} as const;
const leftWith = (o: { sellRaw: bigint; sellDecimals: number; feeMicroUsd: bigint; quote: unknown }): bigint =>
  spentMicroUsd(o) + collectedFee(o);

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

  // ══════════════════════════════════════════════════════════════════════════
  //  VALUE IN THE RAIL'S ESCROW IS NEITHER IN THE WALLET NOR BOOKED OUT YET.
  // ══════════════════════════════════════════════════════════════════════════
  // A cross-chain order's stablecoin physically leaves the user's wallet when
  // the SOURCE transaction lands, into a DLN/Relay escrow account that is not a
  // Wallet row. The outbound EXTERNAL_WORLD leg is only posted at SETTLE time,
  // when the rail reports a terminal outcome. So between those two moments the
  // on-chain read is short by the whole order while the believed figure is
  // unchanged — and with CUSTODY_EPSILON at $0.01 against a $2 order minimum,
  // EVERY order tripped a CRITICAL SHORTFALL for its entire bridging phase,
  // which this file itself treats as normal for up to 30 minutes.
  //
  // That is not a benign false positive. This alarm is defined to mean a double
  // credit, a missed reversal, or theft; firing it on the happy path makes it
  // unreadable, and it 503s /api/ledger/reconcile — the endpoint a monitor is
  // told to page on — whenever anyone has an order open.
  //
  // ── THE TEST IS "HAS THE OUTBOUND LEG BEEN BOOKED YET", NOT "IS IT BUSY" ──
  // A state belongs here only if BOTH are true: the watcher has POSITIVELY
  // bound a landed source transaction, and no terminal resolution has yet
  // debited EXTERNAL_WORLD for it. Two states qualify, and the first draft of
  // this list got a third one wrong in the direction that matters:
  //
  //   • PARTIAL was included and MUST NOT BE. strandIntent resolves to PARTIAL
  //     through INTENT_STRAND, which debits EXTERNAL_WORLD exactly like
  //     INTENT_SETTLE — the value is already booked out. Counting it again here
  //     added the order a SECOND time, and PARTIAL is terminal, so the
  //     inflation never cleared: every later real shortfall on that chain was
  //     masked by it, permanently, which is the precise failure this alarm
  //     exists to catch.
  //   • SOURCE_SUBMITTED is excluded because its signature may be a client
  //     claim for a transaction that never landed; crediting it would mask a
  //     real shortfall of exactly that size. The residual is a one-tick window
  //     per order, not a 30-minute one.
  //   • NEEDS_REVIEW IS EXCLUDED, AND CREDITING IT WAS TRIED AND REVERTED.
  //     Five of its six writers fire on SOURCE_SUBMITTED, when the binding
  //     FAILED — those must stay out for the reason above. The sixth
  //     (RAIL_FAILED_NEEDS_REVIEW) fires from OPEN_STATES, so its source
  //     transaction IS proven and the stablecoin IS gone, and a previous pass
  //     therefore credited it. That was wrong for the second half of its life:
  //     when the rail returns the funds to the user's own wallet the deposit
  //     watcher credits them as an ordinary deposit, so `actual` AND `believed`
  //     both rise — and the escrow credit, which nothing clears, then counts
  //     the same money a second time, forever. That is the PARTIAL bug from the
  //     other side.
  //
  //     Neither answer is right for the whole lifetime and no signal on the row
  //     says which half it is in, so the honest move is not to fabricate a
  //     credit at all: these rows are excluded, and any shortfall finding
  //     REPORTS the unresolved rail-failure exposure alongside it (below), so
  //     an operator sees the likely explanation instead of a number silently
  //     absorbed in either direction.
  //
  // THE TEST, stated so it does not have to be re-derived: a state belongs here
  // when the source transaction is PROVEN landed AND no EXTERNAL_WORLD debit
  // has been posted for it. Do not reach for resolveIntent's `kind` — these
  // rows never go through resolveIntent at all (all six NEEDS_REVIEW writers
  // are bare updateMany calls), so "it has no debiting kind" is true of the
  // masking rows as well and answers nothing.
  //
  // Only an order that SPENDS the ledger's dollars has dollars in flight. A sale
  // sends a coin the ledger never counted, and its raw amount is not money.
  const inFlight = await db.crossChainIntent.findMany({
    where: { state: { in: ["BRIDGE_PENDING", "DEST_PENDING"] } },
    select: ORDER_IN_FLIGHT,
  });
  const escrowedByCaip2 = new Map<string, bigint>();
  for (const i of inFlight) {
    if (!isLedgerDollar(i.sellCaip2, i.sellToken)) continue;
    escrowedByCaip2.set(
      i.sellCaip2,
      (escrowedByCaip2.get(i.sellCaip2) ?? 0n) + leftWith(i)
    );
  }

  // Not credited — reported. See the NEEDS_REVIEW note above: the money left
  // custody for certain, but whether the rail has since returned it is exactly
  // what nobody knows until an operator looks. Surfacing the figure lets a
  // shortfall be recognised without the reconciler pretending to know.
  const railStuck = await db.crossChainIntent.findMany({
    where: { state: "NEEDS_REVIEW", failureCode: "RAIL_FAILED_NEEDS_REVIEW" },
    select: ORDER_IN_FLIGHT,
  });
  const railStuckByCaip2 = new Map<string, bigint>();
  for (const i of railStuck) {
    if (!isLedgerDollar(i.sellCaip2, i.sellToken)) continue;
    railStuckByCaip2.set(
      i.sellCaip2,
      (railStuckByCaip2.get(i.sellCaip2) ?? 0n) + leftWith(i)
    );
  }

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
    // In-flight value is gone from the wallet and not yet booked out, so it is
    // counted as still held. Anything short BEYOND it is a real divergence.
    const escrowed = escrowedByCaip2.get(row.caip2) ?? 0n;
    const railStuckMicro = railStuckByCaip2.get(row.caip2) ?? 0n;
    const divergence = actual + escrowed - believedMicro;
    const asset = assetFor(chain);
    const base = {
      believed_micro_usd: believedMicro.toString(),
      actual_micro_usd: actual.toString(),
      in_flight_micro_usd: escrowed.toString(),
      rail_failed_needs_review_micro_usd: railStuckMicro.toString(),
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
          `${actual}${escrowed > 0n ? ` plus ${escrowed} in flight` : ""}. ` +
          (railStuckMicro > 0n
            ? `${railStuckMicro} µUSD of that is very likely explained by ` +
              `intent(s) in NEEDS_REVIEW / RAIL_FAILED_NEEDS_REVIEW, whose ` +
              `source transaction landed but which have no ledger resolution ` +
              `yet — check those first. `
            : "") +
          `We owe more than we hold. This does NOT halt withdrawals by itself — ` +
          `checkCustody is deliberately not in solvencyBlock (an RPC outage ` +
          `must not stop payouts), so the money paths stay open and an ` +
          `operator has to act.`,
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
    intentsNeedsReview,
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
    // Only those that hold dollars. One that was built and never handed in holds none,
    // and stands there until its owner comes back.
    db
      .$queryRawUnsafe<Array<{ n: bigint }>>(
        `select count(*) as n from "Withdrawal" w
          where w.state = 'SIGNING' and w."quoteExpiresAt" < $1
            and exists (select 1 from "LedgerTransfer" t
                         where t."idempotencyKey" = 'wlock:' || w.id)`,
        cutoff
      )
      .then(([row]) => Number(row.n)),
    // NEEDS_REVIEW holds the lock ON PURPOSE — it is reached when the source
    // transaction's identity could not be established, so the funds' location
    // is unknown and releasing would be a guess. That part is a documented
    // tradeoff. Being INVISIBLE was not: these writes set no terminalAt, so
    // unreleased_terminals cannot see them either, and every other counter
    // enumerates states this one is not in. The lock sat in USER_LOCKED with
    // one console.error as its only trace.
    db.crossChainIntent.count({ where: { state: "NEEDS_REVIEW" } }),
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
  out.push(
    intentsNeedsReview === 0
      ? { severity: "OK", check: "intents_needs_review", detail: "none" }
      : {
          severity: "WARN",
          check: "intents_needs_review",
          detail:
            `${intentsNeedsReview} intent(s) in NEEDS_REVIEW — the source ` +
            `transaction could not be identified, so the lock is held on ` +
            `purpose and an operator has to decide. Nothing else will ever ` +
            `move these rows.`,
          data: { count: intentsNeedsReview },
        }
  );

  // ══════════════════════════════════════════════════════════════════════════
  //  A TERMINAL ROW WHOSE LOCK WAS NEVER RELEASED IS MONEY STUCK FOREVER.
  // ══════════════════════════════════════════════════════════════════════════
  // Until 2026-12-29 (orders) and 2027-01-01 (cash-outs) the guarded state flip
  // was one transaction and the ledger legs another. A throw in between (a write
  // conflict exhausted on the deliberately unsharded EXTERNAL_WORLD row, a pool
  // drop, the 10s interactive-transaction timeout) left the row terminal with the
  // balance still in USER_LOCKED. Both flip inside the ledger transaction now, so
  // this finds rows from before that, and would find a regression.
  //
  // Nothing recovers it and nothing else notices: the watcher swallows the
  // throw per row, every sweep query selects non-terminal states, trial balance
  // stays 0 because the money is still on the books, and checkBalanceDrift is
  // clean. One console.error was the entire trace.
  //
  // The invariant is exact rather than heuristic: every release shares ONE
  // idempotency key per row (`unlock:<id>` / `wunlock:<id>`, stated in both
  // settlement headers), so "the lock transfer exists and the release transfer
  // does not" is precisely this failure. Deliberately NOT auto-repaired here:
  // re-posting means choosing which legs the release should have had, and
  // guessing SETTLE where the truth was REFUND would debit EXTERNAL_WORLD for a
  // transfer that never happened. An operator reads the row and decides.
  let unreleased: Array<{ intents: bigint; withdrawals: bigint }> = [];
  // Tracked separately from the array: on a throw the array stays empty, which
  // reads identically to "the query ran and found nothing". The first version
  // pushed the CRITICAL "could not read" AND an OK "none" for the same check,
  // in that order — so an operator (or any consumer scanning for the LAST
  // finding of a check) saw a clean bill of health stapled to the alarm.
  let unreleasedReadable = true;
  try {
    unreleased = await db.$queryRawUnsafe<Array<{ intents: bigint; withdrawals: bigint }>>(`
      select
        (select count(*) from "CrossChainIntent" i
           where i."terminalAt" is not null and i."terminalAt" < $1
             and exists (select 1 from "LedgerTransfer" t
                          where t."idempotencyKey" = 'lock:' || i.id)
             and not exists (select 1 from "LedgerTransfer" t
                              where t."idempotencyKey" = 'unlock:' || i.id)
        ) as intents,
        (select count(*) from "Withdrawal" w
           where w."terminalAt" is not null and w."terminalAt" < $1
             and exists (select 1 from "LedgerTransfer" t
                          where t."idempotencyKey" = 'wlock:' || w.id)
             and not exists (select 1 from "LedgerTransfer" t
                              where t."idempotencyKey" = 'wunlock:' || w.id)
        ) as withdrawals
    `, cutoff);
  } catch (e) {
    unreleasedReadable = false;
    out.push(unreadable("unreleased_terminals", "LedgerTransfer", e));
  }
  const stuckIntents = Number(unreleased[0]?.intents ?? 0);
  const stuckWithdrawals = Number(unreleased[0]?.withdrawals ?? 0);
  if (!unreleasedReadable) {
    // The CRITICAL above IS this check's finding. Do not add a second one.
    return out;
  }
  out.push(
    stuckIntents + stuckWithdrawals === 0
      ? { severity: "OK", check: "unreleased_terminals", detail: "none" }
      : {
          severity: "WARN",
          check: "unreleased_terminals",
          detail:
            `${stuckIntents} intent(s) and ${stuckWithdrawals} withdrawal(s) ` +
            `reached a terminal state but their lock was never released — the ` +
            `state flip committed and the ledger post did not. The balance is ` +
            `stuck in USER_LOCKED and no sweep will re-select these rows.`,
          data: { intents: stuckIntents, withdrawals: stuckWithdrawals },
        }
  );
  return out;
}

/**
 * Fees that went to the treasury with their trade (execution/feeLeg.ts) and were
 * booked as if they were still in the trader's wallet. The quote route sends none
 * along while an older watcher holds a lease (tradeFee.ts), so this finds one that
 * was started by hand. A WARN, and somebody sets the books right, each order once, by
 * what it was:
 *   · a PURCHASE has its fee in PLATFORM_FEE as if the dollars were still in the wallet,
 *     and custody reads short by it: DEBIT EXTERNAL_WORLD, CREDIT PLATFORM_FEE;
 *   · a SALE was charged twice, by its own transaction and again out of what it brought,
 *     and it is the seller who is short: DEBIT USER_AVAILABLE, CREDIT PLATFORM_FEE.
 * Going back to an older version of the app would do the same to every open order. So
 * unset RAIL_FEE_TREASURY_SOLANA first, and let what is open close.
 */
export async function checkCarriedFees(db: Db = sharedPrisma): Promise<Finding> {
  const check = "carried_fees";
  try {
    const rows = await db.$queryRawUnsafe<Array<{ id: string }>>(`
      with booked as (
        select i.id, t.id as transfer
          from "CrossChainIntent" i
          join "LedgerTransfer" t
            on t.status = 'POSTED'
           and (t."idempotencyKey" = 'unlock:' || i.id
                or (t.kind = 'DEPOSIT_FINALIZE' and t.metadata ->> 'intentId' = i.id))
         where i.state in ('FILLED', 'PARTIAL', 'REFUNDED')
           and i.quote -> 'feeLeg' ->> 'status' = 'embedded'
      )
      select b.id
        from booked b
       group by b.id
      having not bool_or(exists (
               select 1
                 from "LedgerEntry" e
                 join "LedgerAccount" a on a.id = e."accountId"
                where e."transferId" = b.transfer
                  and e.direction = 'CREDIT'
                  and a.kind = 'PLATFORM_FEE'))
       limit 20
    `);
    if (rows.length === 0) return { severity: "OK", check, detail: "none" };
    return {
      severity: "WARN",
      check,
      detail:
        `${rows.length}${rows.length === 20 ? "+" : ""} trade(s) paid Sigma's fee to the treasury on chain and were ` +
        `booked without it (an older watcher settled them): custody, or a seller, is short by those fees.`,
      data: { count: rows.length, first: rows[0].id },
    };
  } catch (e) {
    return { severity: "WARN", check, detail: `could not read: ${String(e).slice(0, 120)}` };
  }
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
 * ⚠️ THIS FUNCTION DOES NOT HALT WITHDRAWALS. ITS NAME SAYS OTHERWISE.
 *
 * It answers "is any finding CRITICAL", and its only consumers are the 503 on
 * /api/ledger/reconcile and a log line in the sidecar. The gate that actually
 * refuses money is solvencyBlock(), which runs the trial balance and the cache
 * drift and NOTHING else.
 *
 * So a CRITICAL custody SHORTFALL sets this true while /api/withdrawals and
 * /api/intents/quote keep serving — deliberately, because checkCustody needs an
 * RPC per chain and an outage must not stop payouts. Reading this name as a
 * guarantee is how three separate call sites came to tell operators that a
 * stranded balance closes the exits; it does the opposite, leaving the one
 * alarm that means theft pinned red while the doors stay open.
 *
 * A surplus and a stuck intent are WARN and do not reach here at all.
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
    await checkCarriedFees(db),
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
