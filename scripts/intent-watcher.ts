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
// Every transition that moves money calls into settlement.ts, whose transfers
// are keyed on the intent id — so a crash between "provider says filled" and
// "ledger settled" is recovered by simply running again.

import { createHash } from "node:crypto";
import bs58 from "bs58";
import { PrismaClient, type IntentState, type Prisma } from "@prisma/client";
import { Connection } from "@solana/web3.js";
import { createPublicClient, http } from "viem";
import { evmRpcUrl } from "../src/lib/wallets/evmRpc";
import { providerFor } from "../src/lib/execution/router";
import {
  abandonIntent,
  lockExists,
  refundIntent,
  settleIntent,
  strandIntent,
  type IntentRow,
} from "../src/lib/execution/settlement";
import { caip2For, chainForCaip2, type SigmaChain } from "../src/lib/wallets/chains";
import {
  releaseWithdrawal,
  settleWithdrawal,
  type WithdrawalRow,
} from "../src/lib/execution/withdrawalSettlement";
import {
  findLandedByMessageHash,
  LandedScanUnavailable,
} from "../src/lib/execution/landedScan";
import { watcherSolanaRpcUrl } from "../src/lib/solana/mainnetRpc";
import { runReconciliation } from "../src/lib/ledger/reconcile";
import { readOnChainCustody } from "../src/lib/ledger/custodyReader";
import type { ProviderId } from "../src/lib/execution/types";
import {
  INTENT_WATCHER_LEASE_NAME,
  feeLegRecordOf,
  feeLegWatcherHolder,
  treasuryGainFromMeta,
} from "../src/lib/execution/feeLeg";

const prisma = new PrismaClient();

const POLL_MS = intFromEnv("INTENT_POLL_MS", 8_000);
/** How long an intent may sit unfilled before it is escalated, not reversed. */
const STUCK_AFTER_MS = intFromEnv("INTENT_STUCK_AFTER_MS", 30 * 60_000);
const BATCH = 200;

/**
 * How long an EVM withdrawal must have existed before its lock may be released
 * on "nothing landed".
 *
 * Not a tuning knob — a correctness one. EVM transactions have no expiry, so
 * absence from the logs cannot distinguish "never broadcast" from "still in a
 * mempool", and the quote TTL (90s) is far shorter than an underpriced
 * transfer can idle. Deferring costs a held lock that is counted by
 * checkStuckOperations; releasing early costs a double-spend of real custody.
 */
const EVM_ABANDON_MIN_AGE_MS = 15 * 60_000;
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

const LEASE_NAME = INTENT_WATCHER_LEASE_NAME;
const LEASE_TTL_MS = 90_000;
// ⚠️ THE "feeleg1:" PREFIX IS A PROMISE (feeLeg.ts watcherSettlesFeeLegs).
// The quote route embeds Sigma's fee leg in a buy only while the lease holder
// carries it, because this watcher books a collected fee out of custody and an
// older one would not. Only a watcher that settles fee legs may write it.
const LEASE_HOLDER = feeLegWatcherHolder(`${process.pid}-${Date.now().toString(36)}`);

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

/** States the watcher is still responsible for advancing. */
const OPEN_STATES: IntentState[] = [
  "SOURCE_SUBMITTED",
  "SOURCE_CONFIRMED",
  "BRIDGE_PENDING",
  "DEST_PENDING",
];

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
    // PER-ROW ISOLATION. settleIntent/refundIntent throw on a real accounting
    // fault, and an unguarded throw here would abort the pass and re-select
    // the same row first on every subsequent poll — blocking every other
    // user's trade behind one broken one.
    try {
      await advance(intent, connection);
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
 * Does this withdrawal's sender still have an unmined transaction in flight?
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  THIS MUST BE READ *BEFORE* THE LOG SCAN, NOT AFTER.
 * ══════════════════════════════════════════════════════════════════════════
 * findLandedEvmTransfer snapshots the chain head ONCE on entry and clamps every
 * page to it, so it answers "was this mined at or before block N". Running it
 * first and the nonce second left a window: a transfer included in a block
 * produced between the two reads is outside the scan's horizon AND already
 * counted by `blockTag: "latest"`, so the scan says "nothing landed" and the
 * nonce says "nothing pending" — both individually true, jointly wrong — and
 * the lock is released for USDC that just left. On an 8s tick against a scan
 * that spans several RPC round trips, that window is seconds wide and retried
 * every tick, not an instant coincidence.
 *
 * Reading the nonce FIRST closes it in both directions: a transaction pending
 * at this moment reports pending > mined and we hold, and a transaction that
 * mines after this moment falls inside the later scan's window, because the
 * scan takes its head snapshot afterwards.
 *
 * The two reads are also SEQUENTIAL, mined first. Under Promise.all a `mined`
 * resolved after inclusion could pair with a `pending` resolved before it and
 * report equality for a transaction that is in flight. Mined-then-pending can
 * only ever err toward reporting flight, which holds the lock.
 */
async function evmSenderHasPending(
  client: ReturnType<typeof createPublicClient>,
  w: { id: string; userId: string; caip2: string },
  chain: SigmaChain
): Promise<"in-flight" | "clear" | "unreadable"> {
  const senders = await prisma.wallet.findMany({
    where: { userId: w.userId, caip2: w.caip2 },
    select: { address: true },
  });
  try {
    for (const sender of senders) {
      const addr = sender.address as `0x${string}`;
      const minedNonce = await client.getTransactionCount({
        address: addr,
        blockTag: "latest",
      });
      const pendingNonce = await client.getTransactionCount({
        address: addr,
        blockTag: "pending",
      });
      if (pendingNonce > minedNonce) return "in-flight";
    }
  } catch (e) {
    console.warn(
      `[withdrawals] ${w.id}: cannot read the sender's pending nonce on ` +
        `${chain}; deferring rather than releasing`, e
    );
    return "unreadable";
  }
  return "clear";
}

/**
 * Did THIS withdrawal's ERC20 transfer actually land on chain?
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ONE SCAN, TWO CALLERS — BECAUSE THE ASYMMETRY WAS THE BUG.
 * ══════════════════════════════════════════════════════════════════════════
 * This was inline in the SIGNING sweep only. The SUBMITTED confirm path had
 * no equivalent, so its revert branch released a lock on the strength of four
 * fields (to, calldata, value, sender) that are IDENTICAL for any two
 * withdrawals of the same (chain, destination, amount) — and identical for a
 * deliberately under-gassed decoy the user authors themselves. Reporting that
 * decoy's hash returned the balance in full while the real transfer, already
 * broadcast, had taken the USDC.
 *
 * A revert proves that ONE HASH moved nothing. It does not prove the
 * withdrawal's value stayed. Only this scan answers that, so both callers run
 * it before releasing.
 *
 * It reads Transfer LOGS, which the EVM emits only for transfers that
 * SUCCEEDED — a reverted call produces none. So a `found` here is always real
 * value that left, never the decoy being asked about.
 *
 * Failure direction: anything that cannot be proven returns `unprovable` and
 * the caller DEFERS. Saying "nothing landed" after a scan that could not read
 * the chain is the conclusion that hands back money which already left.
 */
type EvmScanResult =
  | { kind: "found"; hash: `0x${string}` }
  | { kind: "none" }
  | { kind: "unprovable" };

async function findLandedEvmTransfer(
  client: ReturnType<typeof createPublicClient>,
  w: {
    id: string;
    userId: string;
    caip2: string;
    asset: string;
    destination: string;
    amountRaw: bigint;
    createdAt: Date;
  },
  chain: SigmaChain
): Promise<EvmScanResult> {
  let landed: `0x${string}` | null = null;
  try {
        const latest = await client.getBlockNumber();

        // ── THE WINDOW IS ANCHORED TO THE ROW, NOT TO CHAIN HEAD ──
        // A flat `latest - 2000` was justified by the 90s signing window but
        // measured from the head AT SCAN TIME, and nothing bounds how long a
        // SIGNING row waits to be scanned (no age filter, take: 200, every
        // RPC error defers, and the sidecar dies with the laptop). Measured
        // live, 2000 blocks on Robinhood Chain is 201 SECONDS — of which up
        // to 90 are gone before the row is even eligible. One sleep, one
        // sidecar restart or a two-minute RPC blip and a transfer that DID
        // land falls outside the window; the sweep then takes the "nothing
        // was broadcast" branch and credits the user back money that has
        // already left the chain.
        //
        // Block time is MEASURED rather than assumed — no per-chain constant
        // to drift — but a measurement is a STARTING POINT, not a proof of
        // coverage; the timestamp check below is what actually bounds the
        // window. The range is paged, because the HyperEVM public
        // endpoint caps filtered eth_getLogs at 1,000 blocks (documented at
        // evmRpc.ts:81). Asking for 2,000 there threw
        // "query exceeds max block range 1000" on EVERY sweep, a JSON-RPC
        // error viem never retries, so those rows deferred forever and their
        // locks were never released at all.
        const REF_SPAN = 500n;
        const refNumber = latest > REF_SPAN ? latest - REF_SPAN : 0n;
        const [headBlock, refBlock] = await Promise.all([
          client.getBlock({ blockNumber: latest }),
          client.getBlock({ blockNumber: refNumber }),
        ]);
        const spanBlocks = latest - refNumber;
        const spanSec = Number(headBlock.timestamp - refBlock.timestamp);
        const secPerBlock =
          spanBlocks > 0n && spanSec > 0 ? spanSec / Number(spanBlocks) : 1;
        const elapsedSec = Math.max(
          0,
          (Date.now() - w.createdAt.getTime()) / 1000
        );
        // ══════════════════════════════════════════════════════════════
        //  THE RATE IS A GUESS. THE BLOCK TIMESTAMP IS A FACT.
        // ══════════════════════════════════════════════════════════════
        // secPerBlock is measured over the last 500 blocks, and those 500
        // blocks are not this row's lifetime. When the recent sample is
        // SLOWER than the chain was while the row waited — a congestion
        // spike, a halted-then-resumed sequencer, or the `: 1` fallback
        // above landing on a ~0.1s/block chain — `elapsedSec / secPerBlock`
        // UNDER-counts the blocks that elapsed, fromBlock lands INSIDE the
        // row's lifetime, and the scan misses the transfer it exists to
        // find. The sweep then takes the "nothing was broadcast" branch and
        // passes provenDead:true, which is the ONE flag that bypasses the
        // gate in releaseWithdrawal() — and that gate now refuses EVERY
        // release it cannot prove (see withdrawalStillLandable), so this
        // scan is the whole protection. An under-covering window therefore hands
        // the balance back for USDC that already left: the double-spend this
        // block exists to prevent, reached through the block itself.
        //
        // +120 blocks of margin does not close it. The shortfall scales with
        // the row's age; the margin is a constant.
        //
        // So the rate only PROPOSES a starting point. Coverage is PROVEN by
        // reading fromBlock's own timestamp and requiring it to predate the
        // row, doubling back until it does. One extra getBlock in the common
        // case (a 2s/block chain covers a 200s-old row on the first try);
        // more only when the rate lied, which is exactly when it matters.
        const PAGE_BLOCKS = 900n;
        const MAX_PAGES = 24;
        // The scan range is INCLUSIVE of both ends, so a span of N blocks is
        // N+1 blocks and needs ceil((N+1)/PAGE_BLOCKS) pages. 21,599 is the
        // largest span that still fits in MAX_PAGES pages — writing
        // PAGE_BLOCKS * MAX_PAGES here spans one block too many and trips the
        // page belt below on every scan that reaches the ceiling.
        const MAX_SCAN_BLOCKS = PAGE_BLOCKS * BigInt(MAX_PAGES) - 1n;
        let blocksBack = BigInt(Math.ceil(elapsedSec / secPerBlock) + 120);
        if (blocksBack > MAX_SCAN_BLOCKS) blocksBack = MAX_SCAN_BLOCKS;
        let fromBlock = latest > blocksBack ? latest - blocksBack : 0n;
        // Three clocks meet here: w.createdAt is the DATABASE clock
        // (@default(now())), Date.now() above is this host's, and the block
        // timestamp is the chain's. Require the window to start a further
        // 120s before createdAt so a modest skew cannot shave the beginning
        // of the row's lifetime off the scan. This only ever widens the
        // window; the candidate filter further down deliberately does NOT
        // get the same slack — read the note there before "fixing" the
        // asymmetry.
        const CLOCK_SKEW_SEC = 120n;
        const coverBeforeSec =
          BigInt(Math.floor(w.createdAt.getTime() / 1000)) - CLOCK_SKEW_SEC;
        let covered = fromBlock === 0n; // genesis predates every row
        // Bounded by construction: the first estimate is >= 120 blocks and
        // each miss doubles, so the 21,599 ceiling is reached in ~8 hops. The
        // hop cap is structural insurance — no future edit to the clamp can
        // spin here, and running out of hops falls through to the same DEFER.
        for (let hop = 0; hop < 16 && !covered; hop++) {
          const startBlock = await client.getBlock({ blockNumber: fromBlock });
          if (startBlock.timestamp <= coverBeforeSec) {
            covered = true;
            break;
          }
          if (blocksBack >= MAX_SCAN_BLOCKS) break; // page budget exhausted
          blocksBack *= 2n;
          if (blocksBack > MAX_SCAN_BLOCKS) blocksBack = MAX_SCAN_BLOCKS;
          fromBlock = latest > blocksBack ? latest - blocksBack : 0n;
          covered = fromBlock === 0n;
        }
        // DEFER rather than release on an incomplete scan. Saying "no
        // transfer found" after a window that does not reach back to the row
        // is exactly the conclusion that hands back money which already left.
        // FAILURE DIRECTION, DELIBERATELY CHOSEN: firing wrongly costs the
        // user a lock held longer (and an ops log line); failing to fire
        // costs the ledger a real double-spend. On a ~0.1s/block chain the
        // 21,599-block ceiling is ~36 minutes, so a row abandoned longer than
        // that will sit here permanently and needs an operator — which is the
        // same trade the page cap already made, now made honestly.
        if (!covered) {
          console.warn(
            `[withdrawals] ${w.id}: cannot prove a scan window covering its ` +
              `lifetime on ${chain} within ${MAX_PAGES} log pages ` +
              `(${MAX_SCAN_BLOCKS} blocks back is still newer than the row); ` +
              `deferring rather than releasing on an incomplete scan. Needs ` +
              `ops if this persists.`
          );
          return { kind: "unprovable" };
        }
        // Belt to the proof's braces: MAX_SCAN_BLOCKS is what bounds the loop
        // above, so this can only fire if someone tunes one constant and not
        // the other.
        // PAGE_BLOCKS is the page SIZE, so a page spans
        // [start, start + PAGE_BLOCKS - 1] — 900 blocks exactly. Writing it
        // as `start + PAGE_BLOCKS` spans 901, which still clears the
        // documented 1,000 cap but is the kind of off-by-one that stops
        // clearing it the moment someone tunes the constant. (Caught by
        // asserting page sizes rather than eyeballing the loop.)
        const pages = Number((latest - fromBlock) / PAGE_BLOCKS) + 1;
        if (pages > MAX_PAGES) {
          console.warn(
            `[withdrawals] ${w.id}: would need ${pages} log pages to cover ` +
              `its lifetime on ${chain}; deferring rather than releasing on an ` +
              `incomplete scan. Needs ops if this persists.`
          );
          return { kind: "unprovable" };
        }

        // ── THE SENDER MUST BE THIS USER'S OWN WALLET ──
        // Matching on (asset, to, value) alone adopts ANY transfer of the
        // right size to the right address — including one sent by a
        // completely unrelated party, which is not evidence that OUR
        // withdrawal was broadcast. Constraining `from` to the user's own
        // wallets on this chain makes the log specific to them.
        //
        // Read straight from the Wallet table rather than resolveWallet:
        // src/lib/wallets/resolve.ts keeps `server-only`, which throws
        // outside a React Server Component and would kill this sidecar at
        // startup (the same trap router.ts documents at its top).
        const wallets = await prisma.wallet.findMany({
          where: { userId: w.userId, caip2: w.caip2 },
          select: { address: true },
        });
        if (wallets.length === 0) {
          console.warn(
            `[withdrawals] ${w.id}: no wallet on ${w.caip2} for its owner; ` +
              `cannot identify a broadcast transfer, deferring rather than releasing`
          );
          return { kind: "unprovable" };
        }
        const senders = new Set(wallets.map((x) => x.address.toLowerCase()));

        const transferEvent = {
          type: "event",
          name: "Transfer",
          inputs: [
            { name: "from", type: "address", indexed: true },
            { name: "to", type: "address", indexed: true },
            { name: "value", type: "uint256", indexed: false },
          ],
        } as const;
        // Paged under the smallest documented cap. Seeded from the first
        // call and concatenated so the element type — and its decoded
        // `args` — is INFERRED; a hand-written Log<> annotation erases the
        // event typing and loses args entirely.
        const pageAt = (from: bigint, to: bigint) =>
          client.getLogs({
            address: w.asset as `0x${string}`,
            event: transferEvent,
            args: { to: w.destination as `0x${string}` },
            fromBlock: from,
            toBlock: to,
          });
        const lastOf = (start: bigint) => {
          const end = start + PAGE_BLOCKS - 1n;
          return end > latest ? latest : end;
        };
        let logs = await pageAt(fromBlock, lastOf(fromBlock));
        for (
          let start = fromBlock + PAGE_BLOCKS;
          start <= latest;
          start += PAGE_BLOCKS
        ) {
          logs = logs.concat(await pageAt(start, lastOf(start)));
        }
        const candidates = logs.filter(
          (l) =>
            l.args?.value === w.amountRaw &&
            typeof l.args?.from === "string" &&
            senders.has((l.args.from as string).toLowerCase())
        );

        // ── AND IT MUST HAVE HAPPENED AFTER THIS WITHDRAWAL EXISTED ──
        //
        // ── NO CLOCK_SKEW_SEC SLACK HERE, AND THAT IS THE POINT ──
        // The scan WINDOW above widens by 120s for clock skew; this
        // comparison does not, and the Solana sibling is not a precedent for
        // adding it. landedScan.ts can afford CLOCK_SLACK_MS because it
        // identifies its match by the sha256 of the message we built, which
        // no other transaction carries — slack there only widens how far
        // back it reads. Here the timestamp IS the identifier, so 120s of
        // slack would let a PREVIOUS withdrawal of the same (chain,
        // destination, amount) whose row never recorded a txId be adopted as
        // this one's; the already-claimed check below only catches the case
        // where that row DID record it.
        //
        // The cost of the choice, stated rather than implied: a transfer
        // that IS ours but whose block timestamp precedes createdAt — this
        // host's/the DB's clock running ahead of the chain's by more than
        // the sign-and-broadcast delay — is skipped, `landed` stays null,
        // and the release below runs with provenDead:true. That is the
        // double-spend direction. If it ever fires in anger the answer is a
        // tighter identifier (record the tx hash at broadcast), never slack
        // on the only discriminator this scan has.
        // EVM payloads for the same (chain, destination, amount) are
        // byte-identical, so a PREVIOUS withdrawal's transfer looks exactly
        // like this one's. The block timestamp is the only thing that
        // separates them. Read only when there is a candidate (rare), so
        // this costs nothing on the common empty path — and no invented
        // per-chain block-time constant is involved.
        // ── AND A TRANSFER A SIBLING ALREADY OWNS IS NOT A CANDIDATE ──
        // The ownership check used to sit AFTER this loop and `continue` the
        // whole withdrawal, which turned a duplicate into a permanent hang.
        // The client's idempotency key buckets on 10s (useWithdraw.ts), so a
        // retry 10s later opens a SECOND row with the same chain, destination
        // and amount — byte-identical calldata, indistinguishable transfers.
        // Whichever row settled recorded the hash; the other one found that
        // hash, saw it was taken, gave up, and did so again on every tick
        // forever. Nothing else selects SIGNING (the request path refuses all
        // EVM rows), and at the time checkStuckOperations counted SUBMITTED but
        // not SIGNING, so the user's dollars sat in USER_LOCKED with no path
        // back and no alarm — trial balance and per-chain custody both stay
        // correct, because the settled sibling booked the only real
        // EXTERNAL_WORLD leg. The same change added
        // withdrawals_signing_stranded, closing the blindness half; this loop
        // is what stops a row needing it.
        //
        // Skipping instead of surrendering is what the enumeration is for: if
        // the user really did broadcast twice there are two transfers here,
        // and this row takes the one its sibling did not. If every candidate
        // is spoken for, then every transfer on chain is already accounted to
        // some withdrawal, this row's value never left, and the release below
        // is correct rather than a double-spend.
        for (const cand of candidates) {
          const blk = await client.getBlock({ blockNumber: cand.blockNumber });
          if (Number(blk.timestamp) * 1000 < w.createdAt.getTime()) continue;
          // ── WHOSE CLAIM ON THIS TRANSFER IS CREDIBLE? ──
          // Two failures pull in opposite directions here, and a rule that
          // fixes one by itself causes the other. Both have been shipped.
          //
          //  • SKIP ON ANY RECORDED txId, and a DECOY works: an EVM row's txId
          //    is whatever the client POSTed to /submit, unverified, any
          //    well-formed 32 bytes. A user opens a $1 decoy withdrawal,
          //    reports the REAL transfer's hash on it, and this scan reports
          //    "nothing landed" for the real row — releasing a lock whose USDC
          //    genuinely left. The double-spend the scan exists to prevent.
          //  • SKIP ONLY ON CONFIRMED, and a genuine DUPLICATE strands: two
          //    rows for the same (chain, destination, amount) — which the
          //    client's 10s idempotency bucket produces on an ordinary retry —
          //    can both clear the age floor in ONE pass of this loop. Adoption
          //    writes SUBMITTED, not CONFIRMED, and settlement happens in the
          //    NEXT pass, so the first row is never CONFIRMED while the second
          //    is deciding. Both adopt the same transfer; one settles and the
          //    other parks in TX_ALREADY_SETTLED_ELSEWHERE forever, which is
          //    the permanent USER_LOCKED strand R47 closed.
          //
          // The property that separates them is not the sibling's STATE, it is
          // whether the sibling could own this transfer at all. The candidate
          // was matched on `value === w.amountRaw` and `to === w.destination`,
          // so a sibling built for a DIFFERENT amount or destination provably
          // did not produce it, whatever hash it reports. A decoy is different
          // by construction (it has to be, or it is just a duplicate — and a
          // duplicate SHOULD block). CONFIRMED still blocks unconditionally,
          // because a settled row's txId came through the receipt binding.
          const owner = await prisma.withdrawal.findFirst({
            where: {
              // Case-insensitive, like every other hash comparison here: the
              // /submit route stores the client's string verbatim, so a
              // mixed-case hash for the same transaction would otherwise slip
              // past both ownership guards.
              txId: { equals: cand.transactionHash, mode: "insensitive" },
              id: { not: w.id },
              OR: [
                { state: "CONFIRMED" },
                {
                  // ⚠️ userId IS PART OF THE TEST, and leaving it out was a
                  // hole, not a simplification. caip2/asset/destination/
                  // amountRaw are public facts OF THE TRANSFER, so a row
                  // belonging to a DIFFERENT user matches all four — while the
                  // candidate itself was matched on `from ∈ this user's
                  // wallets`, and Wallet is @@unique([caip2, address]), so that
                  // row provably cannot own the transfer. It can never adopt it
                  // (the sender filter excludes it) and never settle it (the
                  // confirm binding fails). Without this line, anyone could
                  // open a same-amount withdrawal to the same address, POST the
                  // victim's hash to /submit — unverified, by that route's own
                  // admission — and make the victim's scan report "nothing
                  // landed", releasing a lock whose USDC had left.
                  userId: w.userId,
                  caip2: w.caip2,
                  asset: w.asset,
                  destination: w.destination,
                  amountRaw: w.amountRaw,
                },
              ],
            },
            select: { id: true },
          });
          if (owner) {
            console.warn(
              `[withdrawals] ${w.id}: transfer ${cand.transactionHash} is ` +
                `already settled by withdrawal ${owner.id}; trying the next ` +
                `candidate rather than deferring this row forever.`
            );
            continue;
          }
          landed = cand.transactionHash;
          break;
        }
  } catch (e) {
    // An RPC that cannot answer is NOT evidence of absence. Defer.
    console.warn(`[withdrawals] ${w.id}: cannot scan ${chain} for a landed transfer; deferring`, e);
    return { kind: "unprovable" };
  }
  return landed ? { kind: "found", hash: landed } : { kind: "none" };
}

/**
 * Drive withdrawals to a terminal state.
 *
 *   SIGNING   → EXPIRED   (never signed; give the balance back)
 *   SUBMITTED → CONFIRMED (landed; the dollars really left custody)
 *             → FAILED    (reverted on chain, or the blockhash died undelivered)
 *
 * ── WHY SETTLEMENT LIVES HERE AND NOT IN /submit ──
 * A broadcast is not a confirmation. Settling on the strength of a submitted
 * transaction would book the dollars as gone against something that may never
 * land, and the ledger would then under-report custody forever. The chain
 * decides; this loop only reports what it decided.
 */
async function advanceWithdrawals(connection: Connection) {
  // ── (1) Sweep the unsigned ──
  const stale = await prisma.withdrawal.findMany({
    where: { state: "SIGNING", quoteExpiresAt: { lt: new Date() } },
    // Oldest first, like the SUBMITTED pass below. With two sibling rows for
    // the same (chain, destination, amount) the scan cannot tell their
    // transfers apart, so the row that has waited longest should get first
    // claim rather than whichever order Postgres happened to return.
    orderBy: { createdAt: "asc" },
    take: BATCH,
  });

  let head: bigint | null = null;
  if (stale.length > 0) {
    try {
      head = BigInt(await connection.getBlockHeight("confirmed"));
    } catch (e) {
      console.warn("[withdrawals] cannot read block height; deferring sweep", e);
    }
  }

  for (const w of stale) {
    try {
      // ══════════════════════════════════════════════════════════════════
      //  EVM: NEVER RELEASE WITHOUT LOOKING FOR THE TRANSFER FIRST.
      // ══════════════════════════════════════════════════════════════════
      // On EVM, Privy BROADCASTS and only then hands the client a hash to POST
      // back. If that POST fails — a dropped connection, a closed tab — the row
      // stays SIGNING while the transfer is already live on chain. Releasing on
      // the clock would give the balance back for money that genuinely left:
      // a double-spend, and the one failure mode this sweeper exists to avoid.
      //
      // So look for it. The built calldata names the recipient and the exact
      // amount, which is specific enough to identify our own transfer among the
      // sender's recent activity. Finding one RECOVERS the lost submit instead
      // of releasing; finding none means nothing was broadcast and the lock is
      // safe to return.
      if (!w.caip2.startsWith("solana:")) {
        const chain = chainForCaip2(w.caip2);
        if (!chain) {
          console.error(`[withdrawals] ${w.id}: unsupported chain ${w.caip2}`);
          continue;
        }
        const client = createPublicClient({ transport: http(evmRpcUrl(chain)) });
        // ── THE CHEAP FACT FIRST, BECAUSE THE SCAN IS NOT CHEAP ──
        // A row younger than EVM_ABANDON_MIN_AGE_MS cannot be released no
        // matter what the scan says, and the sweep has no age predicate: it
        // re-selects every expired-quote SIGNING row on every 8s tick. Running
        // the scan first meant ~100 full paged eth_getLogs walks per abandoned
        // row instead of one, against the public multi-tenant endpoints this
        // repo has already been burned by twice (see evmRpc.ts). Worse, it is
        // self-reinforcing: any RPC error makes the scan return `unprovable`
        // and defer, so load caused by the extra scans blocks the very release
        // the age gate is waiting to permit.
        //
        // Recovering a lost /submit is not urgent — the transfer is on chain
        // either way and the confirm path settles it once the row moves — so
        // there is nothing lost by not scanning a row we could not act on.
        if (Date.now() - w.createdAt.getTime() < EVM_ABANDON_MIN_AGE_MS) {
          continue; // too young to distinguish "never sent" from "still pending"
        }
        // Liveness BEFORE the scan — see evmSenderHasPending for why the order
        // is load-bearing rather than stylistic.
        const sigFlight = await evmSenderHasPending(client, w, chain);
        if (sigFlight !== "clear") continue; // in flight, or unreadable: hold
        // The scan lives in findLandedEvmTransfer so the confirm path below
        // runs the SAME proof. Keeping it inline here is what let the two
        // paths drift apart in the first place.
        const scan = await findLandedEvmTransfer(client, w, chain);
        if (scan.kind === "unprovable") continue; // reason already logged
        const landed = scan.kind === "found" ? scan.hash : null;
        if (landed) {
          // Ownership was settled inside the candidate loop — `landed` is by
          // construction a transfer no other withdrawal has settled or could
          // credibly own (see the note there). The
          // conditional update below is still the thing that makes adoption
          // atomic against a concurrent /submit on this same row.
          const claimed = await prisma.withdrawal.updateMany({
            where: { id: w.id, state: "SIGNING" },
            data: { state: "SUBMITTED", txId: landed },
          });
          if (claimed.count > 0) {
            console.log(
              `[withdrawals] ${w.id} was broadcast as ${landed} but never ` +
                `submitted — recovered to SUBMITTED instead of releasing.`
            );
          }
          continue;
        }
        // ══════════════════════════════════════════════════════════════
        //  ON EVM, "NOT MINED" IS NOT "DEAD" — THERE IS NO DEADLINE.
        // ══════════════════════════════════════════════════════════════
        // The log scan answers "has it been mined", never "can it still be
        // mined". A Solana row has lastValidBlockHeight, so the chain itself
        // eventually says no; EVM has no equivalent, which
        // withdrawalStillLandable states outright and is why it refuses EVERY
        // EVM release unless provenDead bypasses it. Passing that flag on an
        // empty log scan therefore claimed a proof the scan cannot give: a
        // transfer Privy broadcast (that is the premise of this whole block —
        // the client gets a hash and the POST back to /submit can be lost) sits
        // in the mempool while the 90s quote lapses, and on Ethereum at a
        // modest priority fee that is ordinary, not exotic. The balance went
        // back and the transfer then mined.
        //
        // The SUBMITTED branch below refuses exactly this release for exactly
        // this reason and holds the lock instead. Two branches, one risk, one
        // conclusion each — this is the one that was wrong.
        //
        // So two more facts are established BEFORE the scan runs, in that
        // order, above:
        //   1. IT IS OLD ENOUGH TO HAVE RESOLVED. A live broadcast mines or is
        //      dropped well inside this window; the 90s quote TTL is not a
        //      meaningful wait on a congested chain.
        //   2. NOTHING OF THEIRS IS IN FLIGHT (evmSenderHasPending). Read
        //      BEFORE the scan on purpose — the scan freezes its head snapshot
        //      on entry, so a transfer mined after that snapshot would be
        //      invisible to it while already counted by a later nonce read.
        // Either one unreadable, or either one unsatisfied, DEFERS. That costs
        // a held lock, which checkStuckOperations now counts
        // (withdrawals_signing_stranded); guessing costs a double-spend.
        // Mined nothing, nothing pending, and old enough that a broadcast would
        // have resolved. THAT is the proof releaseWithdrawal's flag asserts.
        const res = await releaseWithdrawal(
          w as WithdrawalRow, ["SIGNING"], "EXPIRED", "ABANDONED_BEFORE_SIGNING",
          undefined, { provenDead: true }
        );
        if (res.ok) console.log(`[withdrawals] ${w.id} expired unsigned (nothing on chain); lock released`);
        continue;
      }

      if (head === null) break;
      // THE CLOCK DOES NOT DECIDE WHEN A TRANSACTION IS DEAD. THE CHAIN DOES.
      // quoteExpiresAt is 90s; a Solana blockhash outlives it. Releasing on the
      // wall clock alone would let a user sign, let the quote lapse, get their
      // balance back, and THEN submit the still-valid bytes to any public RPC —
      // the transfer executes and the ledger has already refunded them.
      if (w.lastValidBlockHeight !== null && head <= w.lastValidBlockHeight) {
        continue; // still landable — do NOT give the money back yet
      }

      // ══════════════════════════════════════════════════════════════════
      //  AND THE HEIGHT ONLY PROVES THE FUTURE. ASK WHETHER IT ALREADY LANDED.
      // ══════════════════════════════════════════════════════════════════
      // Past lastValidBlockHeight the bytes cannot land FROM NOW ON. They could
      // still have landed INSIDE the window: the user signs, broadcasts
      // out-of-band to any public RPC, never calls /submit, and the row sits in
      // SIGNING while the USDC genuinely leaves. Releasing on the height alone
      // gives that balance back — the same double-spend the EVM branch above
      // scans to prevent, which this branch never did.
      //
      // The signature is unknown to us (we never saw it), so the transfer is
      // identified by re-deriving the message hash of each recent transaction in
      // the sender's own history and comparing it to what we built.
      if (w.builtMessageHash) {
        const senders = await prisma.wallet.findMany({
          where: { userId: w.userId, caip2: w.caip2 },
          select: { address: true },
        });
        let landed;
        try {
          landed = await findLandedByMessageHash(
            connection,
            senders.map((s) => s.address),
            w.builtMessageHash,
            w.createdAt
          );
        } catch (e) {
          if (e instanceof LandedScanUnavailable) {
            console.warn(
              `[withdrawals] ${w.id}: cannot scan for a landed transfer; ` +
                `deferring rather than releasing`, e
            );
            continue;
          }
          throw e;
        }
        if (landed && !landed.failed) {
          // It DID land and it succeeded. The dollars left custody; recover the
          // lost submit instead of releasing, and let the confirm loop settle it.
          const claimed = await prisma.withdrawal.updateMany({
            where: { id: w.id, state: "SIGNING" },
            data: { state: "SUBMITTED", txId: landed.signature },
          });
          if (claimed.count > 0) {
            console.log(
              `[withdrawals] ${w.id} was broadcast out-of-band as ` +
                `${landed.signature} but never submitted — recovered to ` +
                `SUBMITTED instead of releasing.`
            );
          }
          continue;
        }
      }

      const res = await releaseWithdrawal(
        w as WithdrawalRow,
        ["SIGNING"],
        "EXPIRED",
        "ABANDONED_BEFORE_SIGNING",
        undefined,
        // Height compared above AND the sender's history scanned: nothing
        // landed, or what landed failed and burned its signature.
        { provenDead: true }
      );
      if (res.ok) {
        console.log(`[withdrawals] ${w.id} expired unsigned; lock released`);
      }
    } catch (e) {
      console.error(`[withdrawals] ${w.id} could not release lock:`, e);
    }
  }

  // ── (2) Confirm the submitted ──
  const submitted = await prisma.withdrawal.findMany({
    where: { state: "SUBMITTED" },
    orderBy: { createdAt: "asc" },
    take: BATCH,
  });

  for (const w of submitted) {
    // PER-ROW ISOLATION, same reason as intents: settlement throws on a real
    // accounting fault, and an unguarded throw would re-select this row first
    // on every tick and head-block every other user's withdrawal behind it.
    try {
      if (!w.txId) {
        // SUBMITTED with no signature is not reachable through /submit, which
        // writes both in one statement. Leave it for an operator rather than
        // guessing which way to resolve money.
        console.error(`[withdrawals] ${w.id} is SUBMITTED with no txId — needs an operator`);
        continue;
      }

      // ── EVM: verify the LANDED transaction, then settle ──
      // Privy broadcast this one and handed back only a hash, so there was no
      // pre-broadcast binding. A client could have reported ANY hash. The
      // binding therefore happens here, against what actually landed: unless
      // to/input/value match the call the server authored, this settles nothing.
      if (!w.caip2.startsWith("solana:")) {
        const chain = chainForCaip2(w.caip2);
        if (!chain) {
          console.error(`[withdrawals] ${w.id}: unsupported chain ${w.caip2}`);
          continue;
        }
        const client = createPublicClient({ transport: http(evmRpcUrl(chain)) });
        let receipt;
        try {
          receipt = await client.getTransactionReceipt({
            hash: w.txId as `0x${string}`,
          });
        } catch {
          receipt = null; // not mined yet, or the RPC has not indexed it
        }
        if (!receipt) {
          // EVM transactions have no blockhash deadline, so absence alone is
          // not terminal. Give up only well past the signing window, and say
          // so — a dropped transaction and a lagging RPC look identical here.
          //
          // ══════════════════════════════════════════════════════════════
          //  THIS USED TO BE AN ABSORBING STATE. IT HELD THE LOCK FOREVER.
          // ══════════════════════════════════════════════════════════════
          // The comment here said "nothing here can prove the transfer dead"
          // and marked the row NO_RECEIPT_NEEDS_OPERATOR. Both halves were
          // wrong in the same way: there IS no operator route, and SUBMITTED
          // has no other exit for an EVM row — TX_DROPPED below is gated on
          // `lastValidBlockHeight !== null`, which is null for every EVM build,
          // and the SIGNING sweep does not select SUBMITTED. So the user's
          // whole withdrawal sat in USER_LOCKED permanently, unspendable and
          // unrecoverable (reverse-undelivered-withdrawal.ts refuses a row with
          // no settle transfer), with trial balance and custody both clean
          // because the money never moved. One authenticated POST of any
          // well-formed 32-byte hash reaches it — and so does an ordinary Privy
          // broadcast that is evicted or replaced before being mined.
          //
          // The proof the old comment said did not exist is the one the SIGNING
          // sweep 200 lines above already uses, and the revert branch below
          // already calls with a SUBMITTED row: a timestamp-proven paged
          // Transfer-log scan, plus pending-nonce == mined-nonce, plus an age
          // floor. Releasing on that is not a double-spend risk — if the real
          // transfer landed under a different hash, findLandedEvmTransfer finds
          // it and this rebinds instead of releasing, exactly as the revert
          // branch does.
          const ageMs = Date.now() - w.createdAt.getTime();
          if (ageMs < EVM_ABANDON_MIN_AGE_MS) continue; // too young to judge

          // Liveness BEFORE the scan. See evmSenderHasPending — reading them
          // the other way round leaves a window in which a transfer that mines
          // mid-check is invisible to both proofs.
          const nrFlight = await evmSenderHasPending(client, w, chain);
          if (nrFlight === "unreadable") continue;
          if (nrFlight === "in-flight") {
            // Something of theirs is unmined. Mark it so a persistent case is
            // findable by query, and wait — this is the mempool the branch is
            // right to be afraid of.
            if (w.failureCode !== "NO_RECEIPT_NEEDS_OPERATOR") {
              console.warn(
                `[withdrawals] ${w.id}: no receipt for ${w.txId} after ` +
                  `${Math.round(ageMs / 60000)}m and the sender has an unmined ` +
                  `transaction in flight on ${chain}; holding the lock.`
              );
              await prisma.withdrawal.updateMany({
                where: { id: w.id, state: "SUBMITTED" },
                data: { failureCode: "NO_RECEIPT_NEEDS_OPERATOR" },
              });
            }
            continue;
          }

          const noReceiptScan = await findLandedEvmTransfer(client, w, chain);
          if (noReceiptScan.kind === "unprovable") continue; // logged; retry
          if (noReceiptScan.kind === "found") {
            // Our transfer DID land, under a hash the client never reported.
            // Rebind and let the next tick settle it normally.
            await prisma.withdrawal.updateMany({
              where: { id: w.id, state: "SUBMITTED" },
              data: { txId: noReceiptScan.hash, failureCode: null },
            });
            console.warn(
              `[withdrawals] ${w.id}: reported tx ${w.txId} has no receipt, but ` +
                `a matching transfer ${noReceiptScan.hash} is on ${chain}. ` +
                `Rebound; the lock was NOT released.`
            );
            continue;
          }

          // Mined nothing, nothing pending, old enough that a broadcast would
          // have resolved. Same proof, same flag, as the SIGNING sweep.
          const nrRes = await releaseWithdrawal(
            w as WithdrawalRow, ["SUBMITTED"], "FAILED", "TX_DROPPED",
            undefined, { provenDead: true }
          );
          if (nrRes.ok) {
            console.warn(
              `[withdrawals] ${w.id}: reported tx ${w.txId} never landed on ` +
                `${chain}, nothing pending from the sender, and the row is ` +
                `${Math.round(ageMs / 60000)}m old; lock released`
            );
          }
          continue;
        }
        if (w.failureCode === "NO_RECEIPT_NEEDS_OPERATOR") {
          // The receipt arrived after all — a lagging RPC, not a dropped
          // transaction. Clear the flag BEFORE this row settles: resolveWithdrawal
          // writes `failureCode: args.failureCode ?? undefined` and
          // settleWithdrawal passes none (withdrawalSettlement.ts), so the marker
          // would otherwise survive onto a CONFIRMED withdrawal and read forever
          // as a problem nobody resolved.
          await prisma.withdrawal.updateMany({
            where: { id: w.id, state: "SUBMITTED" },
            data: { failureCode: null },
          });
        }
        // ══════════════════════════════════════════════════════════════════
        //  BIND FIRST. BOTH OUTCOMES MOVE MONEY.
        // ══════════════════════════════════════════════════════════════════
        // `txId` here is whatever the CLIENT reported to /submit — Privy
        // broadcasts EVM sends and hands back only a hash, so there was no
        // pre-broadcast binding and this route's own docblock says the watcher
        // is where it happens.
        //
        // It used to happen only on the success path. The revert branch sat
        // ABOVE it and released the lock on any hash whose receipt was not a
        // success — so reporting the hash of ANY failed transaction, from any
        // wallet, returned the balance in full while the real transfer (already
        // broadcast by Privy, already mined) had taken the USDC. Same defect as
        // the intent revert-refund, on the withdrawal side: a refund path that
        // skips the check its sibling settle path enforces.
        //
        // The binding therefore runs BEFORE the outcome is read, and gates both.
        const tx = await client.getTransaction({ hash: w.txId as `0x${string}` });
        const expected = JSON.parse(w.payload ?? "{}") as {
          to?: string; data?: string; value?: string;
        };
        // ── AND THE SENDER MUST BE THIS USER'S OWN WALLET ──
        // to/input/value alone are NOT specific to this withdrawal. The
        // calldata is a plain `transfer(destination, amount)`, so anyone can
        // author a byte-identical call from any wallet — including one funded
        // with nothing, so it reverts on purpose. Matching only the three
        // fields therefore still accepted a stranger's failed transfer as
        // "ours, and dead", which is the release the binding above exists to
        // prevent. The SIGNING sweep constrains `from` to the user's wallets
        // for exactly this reason (see "THE SENDER MUST BE THIS USER'S OWN
        // WALLET" there); the confirm path did not.
        const senderRows = await prisma.wallet.findMany({
          where: { userId: w.userId, caip2: w.caip2 },
          select: { address: true },
        });
        const ownSenders = new Set(
          senderRows.map((s) => s.address.toLowerCase())
        );
        const matches =
          !!expected.to &&
          tx.to?.toLowerCase() === expected.to.toLowerCase() &&
          tx.input.toLowerCase() === (expected.data ?? "").toLowerCase() &&
          tx.value === BigInt(expected.value ?? "0") &&
          typeof tx.from === "string" &&
          ownSenders.has(tx.from.toLowerCase());
        if (!matches) {
          // The user (or something acting as them) submitted a hash for a
          // DIFFERENT transaction. Settling would book dollars against a
          // transfer we never authored; RELEASING would hand back dollars for
          // one that may well have landed. Do neither.
          console.error(
            `[withdrawals] ${w.id}: landed tx ${w.txId} does not match the built ` +
              `call — refusing to settle or release. Needs an operator.`
          );
          await prisma.withdrawal.updateMany({
            where: { id: w.id, state: "SUBMITTED" },
            data: { failureCode: "TX_DOES_NOT_MATCH_BUILD" },
          });
          continue;
        }
        if (receipt.status !== "success") {
          // ══════════════════════════════════════════════════════════════
          //  A REVERT PROVES THIS HASH MOVED NOTHING. NOT THAT THE VALUE STAYED.
          // ══════════════════════════════════════════════════════════════
          // The binding above is real but it is not UNIQUE: `to`, the calldata,
          // `value` and `from` are identical for any two withdrawals of the
          // same (chain, destination, amount) — the built payload is a plain
          // `transfer(destination, amount)` — and identical again for a decoy
          // the user authors from their own wallet with too little gas. So the
          // four fields matching says "this is a transfer of the right shape
          // from the right wallet", not "this is the transfer we authored".
          //
          // Releasing on that alone was a user-triggerable double-spend: let
          // Privy broadcast the real payload (the USDC leaves), never report
          // its hash, and POST the decoy's instead. The receipt reverts, every
          // field matches, and provenDead:true — the one flag that bypasses
          // withdrawalStillLandable, which otherwise refuses EVERY EVM release
          // — handed the whole lock back. The same decoy hash works again for
          // every future withdrawal to the same address for the same amount.
          //
          // So ask the chain the question the revert cannot answer. The scan
          // reads Transfer LOGS, which only a SUCCESSFUL transfer emits, so it
          // can never re-find the reverted decoy — a hit is real value gone.
          // ── THE THIRD RELEASE SITE, AND IT HAD ONE THIRD OF THE PROOF ──
          // provenDead is passed at three EVM sites (six in all, counting the
          // Solana ones, which are proven by blockhash height and a
          // message-hash scan instead); of the EVM three, the SIGNING sweep and
          // the no-receipt branch each establish an age floor and
          // evmSenderHasPending BEFORE scanning, and this one did neither. The
          // commit that fixed the read order said it fixed "both release
          // paths" — it counted two. The scan here predates evmSenderHasPending
          // and never picked it up.
          //
          // Without them the branch is exploitable, not merely racy: a user can
          // keep one mined-but-REVERTED transaction whose calldata matches the
          // built transfer byte for byte (the docblock above already names that
          // decoy), let Privy broadcast the REAL transfer, report the decoy's
          // hash, and have the scan — which only ever proves "nothing mined at
          // or before the head snapshot it froze on entry" — report nothing
          // while the real transfer is still in the mempool. Losing that race
          // costs nothing (the scan finds the transfer and rebinds), so it is
          // simply retried. The two guards make it deterministic the other way.
          //
          // The SUBMITTED selector has no age predicate of its own, so a
          // seconds-old row reaches here.
          if (Date.now() - w.createdAt.getTime() < EVM_ABANDON_MIN_AGE_MS) {
            continue; // too young to tell a dead attempt from a pending one
          }
          const revFlight = await evmSenderHasPending(client, w, chain);
          if (revFlight !== "clear") continue; // in flight, or unreadable: hold
          const scan = await findLandedEvmTransfer(client, w, chain);
          if (scan.kind === "unprovable") continue; // logged; retry next tick
          if (scan.kind === "found") {
            // The value DID leave, under a different hash. Rebind and let the
            // next tick settle it properly; releasing here would refund a
            // transfer that completed.
            await prisma.withdrawal.updateMany({
              where: { id: w.id, state: "SUBMITTED" },
              data: { txId: scan.hash },
            });
            console.warn(
              `[withdrawals] ${w.id}: reported tx ${w.txId} reverted, but a ` +
                `SUCCESSFUL matching transfer ${scan.hash} is on ${chain}. ` +
                `Rebound to it; the lock was NOT released.`
            );
            continue;
          }
          // Reverted, and no successful transfer of ours exists on chain.
          // Positive evidence that no value moved.
          const res = await releaseWithdrawal(
            w as WithdrawalRow, ["SUBMITTED"], "FAILED", "TX_REVERTED",
            undefined, { provenDead: true }
          );
          if (res.ok) console.log(`[withdrawals] ${w.id} reverted on ${chain}; lock released`);
          continue;
        }
        // ── AND NO OTHER WITHDRAWAL MAY ALREADY OWN THIS TRANSFER ──
        // Two withdrawals for the same (chain, destination, amount) build
        // BYTE-IDENTICAL calldata from the same wallet, so every field checked
        // above matches both — and `Withdrawal.txId` is indexed, not unique.
        // Reporting one real transfer's hash against both therefore settled
        // both, debiting USER_LOCKED twice for one on-chain movement. The
        // SIGNING sweep guards this ("AND NO OTHER WITHDRAWAL MAY ALREADY OWN
        // IT"); the confirm path did not.
        const claimedBy = await prisma.withdrawal.findFirst({
          where: {
            txId: { equals: w.txId, mode: "insensitive" },
            id: { not: w.id },
            state: "CONFIRMED",
          },
          select: { id: true },
        });
        if (claimedBy) {
          console.error(
            `[withdrawals] ${w.id}: transfer ${w.txId} is already settled by ` +
              `withdrawal ${claimedBy.id} — refusing to settle it twice. Needs ` +
              `an operator.`
          );
          await prisma.withdrawal.updateMany({
            where: { id: w.id, state: "SUBMITTED" },
            data: { failureCode: "TX_ALREADY_SETTLED_ELSEWHERE" },
          });
          continue;
        }
        const res = await settleWithdrawal(w as WithdrawalRow, ["SUBMITTED"], w.txId);
        if (res.ok) {
          console.log(
            `[withdrawals] ${w.id} confirmed on ${chain} (${w.txId}); ` +
              `$${(Number(w.amountMicroUsd) / 1e6).toFixed(6)} settled to EXTERNAL_WORLD`
          );
        }
        continue;
      }

      const status = await connection.getSignatureStatuses([w.txId], {
        searchTransactionHistory: true,
      });
      const st = status.value[0];

      if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) {
        if (st.err) {
          // It landed and reverted. Nothing left custody, so give it back.
          //
          // Safe to skip the landability gate: this signature is OURS — the
          // Solana submit path verifies builtMessageHash against the signed
          // bytes and then broadcasts them itself, so txId cannot be a hash the
          // client chose (unlike the EVM path above). A recorded, reverted
          // signature is positive evidence the attempt is dead and unreplayable.
          const res = await releaseWithdrawal(
            w as WithdrawalRow,
            ["SUBMITTED"],
            "FAILED",
            "TX_REVERTED",
            undefined,
            { provenDead: true }
          );
          if (res.ok) {
            console.log(`[withdrawals] ${w.id} reverted on chain (${w.txId}); lock released`);
          }
          continue;
        }
        const res = await settleWithdrawal(w as WithdrawalRow, ["SUBMITTED"], w.txId);
        if (res.ok) {
          console.log(
            `[withdrawals] ${w.id} confirmed (${w.txId}); ` +
              `$${(Number(w.amountMicroUsd) / 1e6).toFixed(6)} settled to EXTERNAL_WORLD`
          );
        }
        continue;
      }

      // ── "STILL PROCESSING" IS NOT "NOT FOUND", AND ONLY ONE OF THEM IS DEAD ──
      // This branch used to take BOTH: anything that was not confirmed or
      // finalized fell through to the release, and the release's own comment
      // then justified provenDead with "getSignatureStatuses ran with
      // searchTransactionHistory above and did not find it". That is false when
      // `st` is non-null — the cluster DID find the signature and it is sitting
      // in a block. The two reads can also disagree across a load-balanced
      // endpoint (the deposit watcher documents exactly that hazard for this
      // cluster, and the default is the shared public one), so a lagging
      // backend saying "processed" while a fresh one reports a higher height
      // released a lock for a transfer that then rooted: USDC gone, dollars
      // handed back, and a permanent custody shortfall that halts nothing
      // because checkCustody sits outside solvencyBlock. The row is FAILED by
      // then, and the confirm pass selects SUBMITTED, so nothing re-examines it.
      //
      // The intent sibling in this same file already gets this right — it
      // returns on any status that is not confirmed/finalized and only releases
      // inside `if (!s)`. Deferring costs one 8s tick, after which the status
      // is either confirmed (settle) or genuinely absent (release, correctly).
      if (st) continue;

      // Not found. Only give up once the chain is provably past the point where
      // these bytes could still land — the same rule the sweeper uses, for the
      // same reason.
      if (w.lastValidBlockHeight !== null) {
        const h = BigInt(await connection.getBlockHeight("confirmed"));
        if (h > w.lastValidBlockHeight) {
          // getSignatureStatuses ran with searchTransactionHistory above and
          // did not find it, and the blockhash is now dead — so these bytes
          // neither landed nor can. Height compared here, hence provenDead.
          const res = await releaseWithdrawal(
            w as WithdrawalRow,
            ["SUBMITTED"],
            "FAILED",
            "TX_DROPPED",
            undefined,
            { provenDead: true }
          );
          if (res.ok) {
            console.log(
              `[withdrawals] ${w.id} never landed and its blockhash expired; lock released`
            );
          }
        }
      }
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

  // ── THE CLOCK DOES NOT DECIDE WHEN A TRANSACTION IS DEAD. THE CHAIN DOES. ──
  // `quoteExpiresAt` is 90s (QUOTE_TTL_MS in intents/quote/route.ts) and a
  // Solana blockhash is landable for ~60-90s, so the two windows overlap. An
  // earlier version released the lock on the wall clock alone, so a user could
  // sign, let the quote lapse, get their balance back, and THEN submit the
  // still-valid bytes to any public RPC — the trade executes, custody drops,
  // and the ledger has already refunded them.
  //
  // The height comparison below closes the FORWARD half of that window only.
  // It cannot speak for the window that already elapsed, which is why each row
  // is also scanned for a source transaction that landed inside it — see the
  // block in the loop.
  let head: bigint | null = null;
  try {
    head = BigInt(await connection.getBlockHeight("confirmed"));
  } catch (e) {
    console.warn("[intents] cannot read block height; deferring sweep", e);
    return;
  }

  for (const intent of stale) {
    try {
      if (intent.lastValidBlockHeight !== null && head <= intent.lastValidBlockHeight) {
        continue; // still landable — do NOT give the money back yet
      }
      if (intent.lastValidBlockHeight === null && !(await lockExists(intent.id))) {
        // No lock and no height to reason about: just close the row.
        await prisma.crossChainIntent.updateMany({
          where: { id: intent.id, state: "SIGNING" },
          data: { state: "EXPIRED", failureCode: "ABANDONED_BEFORE_SIGNING", terminalAt: new Date() },
        });
        continue;
      }

      // ══════════════════════════════════════════════════════════════════
      //  THE HEIGHT ONLY PROVES THE FUTURE. ASK WHETHER IT ALREADY LANDED.
      // ══════════════════════════════════════════════════════════════════
      // Passing lastValidBlockHeight proves these bytes cannot land FROM NOW
      // ON. It says nothing about the ~60-90s window that just closed, and the
      // whole point of that window is that the user could broadcast in it. A
      // user who signs, sends the real order straight to a public RPC and never
      // calls /submit leaves this row in SIGNING with the USDC genuinely gone —
      // and this sweep then handed the balance back. Either the DLN order fills
      // (tokens delivered AND balance restored) or it refunds to their own
      // wallet, where the deposit watcher credits it a second time.
      //
      // The EVM withdrawal sweep already scans the chain before releasing for
      // exactly this reason; intents never did. We have no signature — the user
      // never told us — so the transaction is identified by re-deriving the
      // message hash of each recent transaction in their own wallet history.
      const sellChain = chainForCaip2(intent.sellCaip2);
      if (sellChain === "solana" && intent.builtMessageHash) {
        const senders = await prisma.wallet.findMany({
          where: { userId: intent.userId, caip2: intent.sellCaip2 },
          select: { address: true },
        });
        let landed;
        try {
          landed = await findLandedByMessageHash(
            connection,
            senders.map((s) => s.address),
            intent.builtMessageHash,
            intent.createdAt
          );
        } catch (e) {
          if (e instanceof LandedScanUnavailable) {
            console.warn(
              `[intents] ${intent.id}: cannot scan for a landed source tx; ` +
                `deferring rather than releasing`, e
            );
            continue;
          }
          throw e;
        }
        if (landed && !landed.failed) {
          // The source transaction succeeded. Custody has already moved and
          // there IS an order on the rail — recover the lost submit and let
          // advance() drive it, instead of refunding money that left.
          const claimed = await prisma.crossChainIntent.updateMany({
            where: { id: intent.id, state: "SIGNING" },
            data: { state: "SOURCE_SUBMITTED", sourceTxId: landed.signature },
          });
          if (claimed.count > 0) {
            console.log(
              `[intents] ${intent.id} was broadcast out-of-band as ` +
                `${landed.signature} but never submitted — recovered to ` +
                `SOURCE_SUBMITTED instead of releasing the lock.`
            );
          }
          continue;
        }
      }

      const res = await abandonIntent(
        intent,
        ["SIGNING"],
        "EXPIRED",
        "ABANDONED_BEFORE_SIGNING",
        undefined,
        // The head was fetched ONCE above and compared for this row six lines
        // up. abandonIntent now enforces the same gate for every other caller,
        // so telling it the check is done avoids one getBlockHeight per row
        // per tick — the batch is why the head is read in bulk here at all.
        { blockHeightAlreadyChecked: true }
      );
      if (res.ok) {
        console.log(`[intents] ${intent.id} expired unsigned; lock released`);
      }
    } catch (e) {
      console.error(`[intents] ${intent.id} could not release lock:`, e);
    }
  }
}

async function advance(
  intent: {
    id: string;
    userId: string;
    state: IntentState;
    provider: ProviderId;
    sellCaip2: string;
    sellRaw: bigint;
    sellDecimals: number;
    buyCaip2: string;
    buyToken: string;
    buyMinRaw: bigint;
    providerOrderId: string | null;
    sourceTxId: string | null;
    builtMessageHash: string | null;
    /** Solana only: the height past which the signed bytes cannot land. Already
     *  present on the rows tick() fetches (a bare findMany, no select) — it was
     *  simply missing from this type, which is why the dropped-tx case below
     *  had nothing to reason about. */
    lastValidBlockHeight: bigint | null;
    lockTransferId: string | null;
    settleTransferId: string | null;
    createdAt: Date;
    /** Sigma's fee on this order, micro-USD (settlement reserves and books it). */
    feeMicroUsd: bigint | null;
    /** Carries the row's `feeLeg` record — whether the signed bytes also paid
     *  the fee to the fee treasury (src/lib/execution/feeLeg.ts). Listed so a
     *  future `select` on tick()'s findMany cannot silently drop it: without
     *  it a collected fee would be booked as uncollected and reconcile would
     *  read every such buy as a custody shortfall. */
    quote: Prisma.JsonValue;
  },
  connection: Connection
) {
  // ── 1. Confirm the source transaction actually landed ──
  // Until it does there is no order, and asking the provider about an order
  // id it has never seen returns a misleading "pending".
  if (intent.state === "SOURCE_SUBMITTED") {
    const chain = chainForCaip2(intent.sellCaip2);
    if (chain === "solana" && intent.sourceTxId) {
      // Reject a signature that is not even well-formed before spending an RPC
      // call on it. Base58 decode also stops a malformed string poisoning this
      // row on every tick forever.
      try {
        if (bs58.decode(intent.sourceTxId).length !== 64) throw new Error("len");
      } catch {
        await prisma.crossChainIntent.updateMany({
          where: { id: intent.id, state: "SOURCE_SUBMITTED" },
          data: { state: "NEEDS_REVIEW", failureCode: "MALFORMED_SIGNATURE" },
        });
        return;
      }

      const st = await connection.getSignatureStatuses([intent.sourceTxId], {
        searchTransactionHistory: true,
      });
      const s = st.value[0];
      if (!s) {
        // ══════════════════════════════════════════════════════════════════
        //  NOT VISIBLE IS ONLY TEMPORARY UNTIL THE BLOCKHASH DIES.
        // ══════════════════════════════════════════════════════════════════
        // This was a bare `return`, so a signature that NEVER landed — the
        // ordinary Solana congestion outcome, where the blockhash expires
        // before inclusion — parked the row in SOURCE_SUBMITTED permanently.
        // Nothing else could move it: sweepAbandoned selects SIGNING only,
        // /cancel refuses anything past SIGNING, and checkStuckOperations
        // counts PARTIAL and BRIDGE_PENDING but not this state. The user's
        // whole reservation (notional + fee) stayed in USER_LOCKED with no
        // path back and no log line — silent, and on live mainnet money.
        //
        // ⚠️ BUT THE ABSENCE OF *THIS* SIGNATURE IS NOT THE ABSENCE OF *OUR*
        // TRANSACTION, AND THE FIRST VERSION OF THIS BRANCH CONFLATED THEM.
        //
        // `sourceTxId` is not always something we produced. On the sponsored
        // path Privy broadcasts and /submit records whatever string the client
        // reported — that route's own docblock says so, and calls it safe on
        // the grounds that "recording a signature settles NOTHING... the lock
        // stays held until it passes". Releasing here on `!s` broke exactly
        // that promise: sign the quote, broadcast the REAL bytes out-of-band
        // (tokens deliver), then POST a signature of 64 random bytes. It is
        // absent from the chain because it never existed, the height passes,
        // and the full reservation — notional AND fee — came back. Tokens and
        // balance, both kept, once per order.
        //
        // The withdrawal sibling this was copied from does not have that hole:
        // a Solana Withdrawal.txId can only be sendRawTransaction's return
        // value or a signature the landed scan itself found, because that
        // route accepts no client-supplied Solana signature at all. The proof
        // does not transfer, so it is re-established here directly.
        //
        // So the reported signature is only the TRIGGER. The proof is the same
        // one sweepAbandoned uses: re-derive the message hash of each recent
        // transaction in the user's own wallet history and ask whether OUR
        // bytes are there under any signature. Only an affirmative, complete
        // scan that found nothing releases the lock.
        //
        // Note the read order. The height is fetched BEFORE the scan, so the
        // deadline is proven first and absence is sampled after it — reversed,
        // a transaction landing in the last valid slot between the two reads
        // would be judged dead.
        if (intent.lastValidBlockHeight === null) return; // no deadline to judge by
        let head: bigint | null = null;
        try {
          head = BigInt(await connection.getBlockHeight("confirmed"));
        } catch (e) {
          console.warn(
            `[intents] ${intent.id}: cannot read block height to judge a ` +
              `missing signature; retrying next tick`, e
          );
          return;
        }
        if (head <= intent.lastValidBlockHeight) return; // still landable

        if (!intent.builtMessageHash) {
          // Nothing to identify our transaction by, so absence can never be
          // shown. Hold the lock and escalate — the same call the reverted
          // branch below makes for the same reason.
          await prisma.crossChainIntent.updateMany({
            where: { id: intent.id, state: "SOURCE_SUBMITTED" },
            data: { state: "NEEDS_REVIEW", failureCode: "NO_BUILT_HASH_TO_BIND" },
          });
          console.error(
            `[intents] ${intent.id}: reported signature is absent from the ` +
              `chain but the row has no builtMessageHash to prove OUR bytes ` +
              `never landed. Lock held; needs review.`
          );
          return;
        }

        const senders = await prisma.wallet.findMany({
          where: { userId: intent.userId, caip2: intent.sellCaip2 },
          select: { address: true },
        });
        let landed;
        try {
          landed = await findLandedByMessageHash(
            connection,
            senders.map((s) => s.address),
            intent.builtMessageHash,
            intent.createdAt
          );
        } catch (e) {
          if (e instanceof LandedScanUnavailable) {
            console.warn(
              `[intents] ${intent.id}: reported signature is absent, but the ` +
                `chain could not be scanned for our built transaction; ` +
                `deferring rather than releasing`, e
            );
            return;
          }
          throw e;
        }
        if (landed) {
          // Our bytes DID land — under a signature other than the one reported.
          // Correct the record and return: next tick the existing success and
          // reverted branches take over, and each re-derives the hash itself,
          // so this only replaces an unverified claim with a proven signature.
          // Deliberately NOT released either way: a success means custody moved
          // and a revert is the refund path's business, not this one's.
          await prisma.crossChainIntent.updateMany({
            where: { id: intent.id, state: "SOURCE_SUBMITTED" },
            data: { sourceTxId: landed.signature },
          });
          console.warn(
            `[intents] ${intent.id}: reported signature ${intent.sourceTxId} ` +
              `is not on chain, but OUR transaction landed as ` +
              `${landed.signature} (failed=${landed.failed}). Rebound; the ` +
              `lock was NOT released.`
          );
          return;
        }

        // Complete scan, our message hash nowhere in the sender's history, and
        // the blockhash is dead. The bytes provably never landed.
        const res = await abandonIntent(
          intent,
          ["SOURCE_SUBMITTED"],
          "FAILED",
          "SOURCE_TX_DROPPED",
          undefined,
          // Both halves of the contract are satisfied above: the head was
          // compared for this row, and the sender's history was scanned for a
          // landed source tx. Neither alone would be enough.
          { blockHeightAlreadyChecked: true }
        );
        if (res.ok) {
          console.warn(
            `[intents] ${intent.id}: source transaction never landed and its ` +
              `blockhash has expired; lock released`
          );
        }
        return;
      }
      if (s.err) {
        // ══════════════════════════════════════════════════════════════════
        //  BIND THE SIGNATURE BEFORE REFUNDING ANYTHING.
        // ══════════════════════════════════════════════════════════════════
        // On the sponsored path `sourceTxId` is a signature the CLIENT handed
        // us — Privy broadcast, so /submit never saw the bytes and recorded
        // whatever it was told. The success path below re-fetches the landed
        // transaction and compares ITS message hash to `builtMessageHash`
        // precisely because of that.
        //
        // This branch did not, and it is the branch that hands money back: a
        // caller could broadcast the real order out-of-band (the tokens
        // deliver), then report ANY confirmed-with-error signature — one from
        // an unrelated wallet, deliberately made to fail — and the full
        // reservation was credited straight back to USER_AVAILABLE. Tokens and
        // balance, both kept, once per order.
        //
        // So the same binding runs first, and a signature that is not ours
        // refunds nothing.
        if (!intent.builtMessageHash) {
          // Every Solana intent is built as a solana-tx and stamped at quote
          // time, so a null here is anomalous rather than routine — and without
          // it there is nothing to bind against. Hold the lock.
          await prisma.crossChainIntent.updateMany({
            where: { id: intent.id, state: "SOURCE_SUBMITTED" },
            data: { state: "NEEDS_REVIEW", failureCode: "NO_BUILT_HASH_TO_BIND" },
          });
          console.error(
            `[intents] ${intent.id}: reported a reverted signature but the row ` +
              `has no builtMessageHash to bind it to. Lock held; needs review.`
          );
          return;
        }
        const revertedTx = await connection.getTransaction(intent.sourceTxId, {
          commitment: "confirmed",
          maxSupportedTransactionVersion: 0,
        });
        // Visible in statuses but not yet fetchable. Retry next tick rather
        // than refunding on an unverified claim.
        if (!revertedTx) return;
        const revertedHash = createHash("sha256")
          .update(Buffer.from(revertedTx.transaction.message.serialize()))
          .digest("hex");
        if (revertedHash !== intent.builtMessageHash) {
          await prisma.crossChainIntent.updateMany({
            where: { id: intent.id, state: "SOURCE_SUBMITTED" },
            data: {
              state: "NEEDS_REVIEW",
              failureCode: "SIGNATURE_DOES_NOT_MATCH_INTENT",
            },
          });
          console.error(
            `[intents] ${intent.id}: reported reverted signature ` +
              `${intent.sourceTxId} landed a DIFFERENT transaction (message hash ` +
              `${revertedHash.slice(0, 16)} != built ` +
              `${intent.builtMessageHash.slice(0, 16)}). Refusing to refund — ` +
              `the real source transaction may have succeeded. Lock held.`
          );
          return;
        }

        // It is ours, and it reverted. No stablecoin left the wallet, so the
        // lock must be returned in full.
        await abandonIntent(
          intent,
          ["SOURCE_SUBMITTED"],
          "FAILED",
          "SOURCE_TX_REVERTED",
          undefined,
          // BYPASS THE HEIGHT GATE, DELIBERATELY — and this one is load-bearing.
          //
          // getSignatureStatuses just told us the source transaction landed and
          // REVERTED. That is positive on-chain evidence it is dead, which is
          // strictly stronger than "the blockhash has not expired yet": the
          // signature is recorded and cannot be replayed.
          //
          // Without this bypass the gate would refuse while lastValidBlockHeight
          // is still in the future — and NOTHING would retry, because this row
          // is in SOURCE_SUBMITTED while sweepAbandoned only selects SIGNING. A
          // safety check would have permanently stranded a refund the user is
          // unambiguously owed.
          { blockHeightAlreadyChecked: true }
        );
        console.warn(`[intents] ${intent.id} source tx reverted; refunded`);
        return;
      }
      if (s.confirmationStatus !== "confirmed" && s.confirmationStatus !== "finalized") {
        return;
      }

      // ── RESTORE THE BINDING THAT SPONSORSHIP REMOVED ──
      //
      // On the sponsored path Privy broadcasts, so the submit route never saw
      // the signed bytes and could not compare them to what we built. The
      // client simply told us a signature. Without this check, a caller could
      // report ANY confirmed signature — including one from an unrelated
      // transaction, or another user's — and the watcher would happily settle
      // their locked balance against it.
      //
      // So: fetch what actually landed and compare ITS message hash to the one
      // recorded at build time. `message.serialize()` excludes signatures, so
      // it is exactly the value the submit route computes on the user-pays
      // path — the same binding, enforced one step later.
      if (intent.builtMessageHash) {
        const landed = await connection.getTransaction(intent.sourceTxId, {
          commitment: "confirmed",
          maxSupportedTransactionVersion: 0,
        });
        if (!landed) return; // visible in statuses but not yet fetchable; retry

        const landedHash = createHash("sha256")
          .update(Buffer.from(landed.transaction.message.serialize()))
          .digest("hex");

        if (landedHash !== intent.builtMessageHash) {
          // NOT the transaction we built. Do not settle, do not refund — we do
          // not know what this signature did or whose it is. Hold the lock and
          // escalate; releasing on an unverified claim is exactly how a caller
          // would drain their own locked balance back out.
          await prisma.crossChainIntent.updateMany({
            where: { id: intent.id, state: "SOURCE_SUBMITTED" },
            data: {
              state: "NEEDS_REVIEW",
              failureCode: "SIGNATURE_DOES_NOT_MATCH_INTENT",
            },
          });
          console.error(
            `[intents] ${intent.id}: reported signature ${intent.sourceTxId} ` +
              `landed a DIFFERENT transaction (message hash ` +
              `${landedHash.slice(0, 16)} != built ` +
              `${intent.builtMessageHash.slice(0, 16)}). Lock held; needs review.`
          );
          return;
        }

        // ── SAME CHAIN: THE LANDED SWAP IS THE FILL ──
        // A Solana stock buy (sell and buy both on Solana) is ONE atomic
        // transaction. It confirmed and it is bound to the bytes we built, so
        // the user holds the stock now — there is nothing left to wait for.
        // Settling it through the rail's status would make the books wait on
        // Relay indexing a transaction Sigma broadcast ITSELF, which nothing
        // asks Relay to do (its own SDK notifies /transactions/single; we do
        // not), and an unindexed request answers "unknown" forever — the row
        // would sit in BRIDGE_PENDING with the user's dollars locked. So the
        // fill is read from this transaction's own token-balance diffs: raw
        // units (Token-2022's scaled-UI multiplier does not touch them), for
        // the fee payer — the user, who is the recipient on this path — in
        // the bought mint.
        if (intent.buyCaip2 === intent.sellCaip2) {
          const meta = landed.meta;
          if (!meta) return; // fetchable but without meta yet; retry next tick
          const payer = landed.transaction.message.staticAccountKeys[0]?.toBase58();
          const sumFor = (
            list:
              | Array<{ mint: string; owner?: string; uiTokenAmount: { amount: string } }>
              | null
              | undefined
          ): bigint =>
            (list ?? []).reduce(
              (s, b) =>
                b.mint === intent.buyToken &&
                b.owner === payer &&
                /^[0-9]+$/.test(b.uiTokenAmount.amount)
                  ? s + BigInt(b.uiTokenAmount.amount)
                  : s,
              0n
            );
          const delivered = sumFor(meta.postTokenBalances) - sumFor(meta.preTokenBalances);
          // ── AN ALARM, NOT A DECISION: DID THE TREASURY RECEIVE SIGMA'S FEE? ──
          // These bytes are hash-bound to the built ones and the transaction
          // succeeded, so a leg the row records as embedded RAN — settlement
          // books it as collected from that record (settlement.ts). This reads
          // the treasury's gain from the transaction's own token-balance meta
          // (atomic, the same technique as `delivered` above) only to shout if
          // the "impossible" happens; it never re-books money the chain moved.
          const feeRecord = feeLegRecordOf(intent.quote);
          if (feeRecord?.status === "embedded") {
            const gained = treasuryGainFromMeta(meta, feeRecord);
            if (gained < BigInt(feeRecord.raw)) {
              console.error(
                `[intents] ${intent.id} ALARM: the landed transaction carries the fee leg but the ` +
                  `treasury's USDC rose by ${gained}, not ${feeRecord.raw}. Booked as collected from ` +
                  `the row's record; an operator should compare the transaction with the books.`
              );
            }
          }
          if (delivered < intent.buyMinRaw) {
            // The guard at build time and Jupiter's on-chain floor both stand
            // between the user and this — reaching it means one of them failed.
            // Same treatment as a rail-reported shortfall: books square, user's
            // holding recorded, surfaced for resolution.
            await handlePartial(intent, null, delivered > 0n ? delivered : 0n);
            return;
          }
          const res = await settleIntent(intent, OPEN_STATES);
          if (res.ok) {
            await prisma.crossChainIntent.updateMany({
              where: { id: intent.id },
              data: { destTxId: intent.sourceTxId, buyFilledRaw: delivered },
            });
            console.log(
              `[intents] ${intent.id} FILLED (same-chain swap, settled from its own transaction)`
            );
          }
          return;
        }
      }
    }
    await prisma.crossChainIntent.updateMany({
      where: { id: intent.id, state: "SOURCE_SUBMITTED" },
      data: { state: "BRIDGE_PENDING" },
    });
    return;
  }

  // ── 2. Ask the rail what happened ──
  if (!intent.providerOrderId) {
    // Nothing to poll. Escalate rather than guess — an order we cannot
    // identify must never be auto-refunded, because the funds may well be in
    // flight and refunding would pay the user twice.
    console.error(
      `[intents] ${intent.id} is ${intent.state} with no providerOrderId; ` +
        `cannot poll. Needs operator review.`
    );
    return;
  }

  const status = await providerFor(intent.provider).status(
    intent.providerOrderId,
    intent.sourceTxId ?? ""
  );

  switch (status.state) {
    case "FILLED": {
      // ── PARTIAL DETECTION ──
      // The rail reports the order as fulfilled, but "fulfilled" means the
      // taker delivered SOMETHING. If what landed is below the min we
      // enforced, or the rail tells us the destination call reverted, the
      // user is holding the intermediate asset on the far side rather than
      // the token they asked for.
      const filled = status.filledRaw ?? null;
      const shortfall = filled !== null && filled < intent.buyMinRaw;

      if (status.stranded || shortfall) {
        await handlePartial(intent, status.stranded ?? null, filled);
        return;
      }

      // The stablecoin genuinely left our custody and the user holds the
      // bought token in their own wallet on the destination chain.
      const res = await settleIntent(intent, OPEN_STATES);
      if (res.ok) {
        await prisma.crossChainIntent.updateMany({
          where: { id: intent.id },
          data: { destTxId: status.destTxId ?? null, buyFilledRaw: filled },
        });
        console.log(`[intents] ${intent.id} FILLED`);
      }
      return;
    }

    case "REFUNDED": {
      // The order was cancelled and the escrow unwound on the SOURCE chain.
      //
      // ⚠️ "Nothing left custody" used to be written here and was FALSE: this
      // case is only reachable from OPEN_STATES, all of which mean the source
      // transaction already landed, so the stablecoin had physically left the
      // user's wallet. Pairing that wrong assumption with a deposit watcher
      // that credits the returning USDC (it has no idea intents exist) credited
      // every rail refund TWICE. leftCustody() in settlement.ts now books the
      // outbound leg here so the watcher's inbound credit is its matching half.
      const res = await refundIntent(intent, OPEN_STATES, "RAIL_REFUNDED");
      if (res.ok) console.warn(`[intents] ${intent.id} REFUNDED by the rail`);
      return;
    }

    case "PARTIAL": {
      // A provider reporting PARTIAL directly. Previously this fell into
      // `default:` and was written back as BRIDGE_PENDING — a STRANDED trade
      // silently reclassified as "still in flight", looping forever with the
      // user's funds locked.
      await handlePartial(intent, status.stranded ?? null, status.filledRaw ?? null);
      return;
    }

    case "DEST_PENDING": {
      // Forward-only. The old `default:` wrote BRIDGE_PENDING unconditionally,
      // which DEMOTED a destination-executing order back a step and then made
      // the stuck-escalation guard permanently true for it.
      await prisma.crossChainIntent.updateMany({
        where: { id: intent.id, state: { in: ["SOURCE_SUBMITTED", "SOURCE_CONFIRMED", "BRIDGE_PENDING"] } },
        data: { state: "DEST_PENDING" },
      });
      return;
    }

    case "FAILED": {
      // Terminal per the rail, but WHERE the money ended up is not something
      // a status string can tell us. Do NOT auto-refund: if the source escrow
      // was consumed, refunding pays the user twice out of platform funds.
      // Move it OUT of the poll set. Leaving it in BRIDGE_PENDING meant the
      // watcher re-hit the provider and re-logged this every 8 seconds forever.
      // NEEDS_REVIEW is terminal for the watcher, not for the operator, and the
      // lock stays held on purpose — the funds' whereabouts are unknown.
      await prisma.crossChainIntent.updateMany({
        where: { id: intent.id, state: { in: OPEN_STATES } },
        data: { state: "NEEDS_REVIEW", failureCode: "RAIL_FAILED_NEEDS_REVIEW" },
      });
      console.error(
        `[intents] ${intent.id} reported FAILED by the rail. NOT auto-refunding ` +
          `— the source escrow may already be consumed. Operator must confirm ` +
          `on chain and then either refund or settle.`
      );
      return;
    }

    default: {
      // Still in flight. Escalate if it has been far too long, but never act:
      // a slow fill is not a failed one, and DLN orders can legitimately sit
      // waiting for a taker.
      const age = Date.now() - intent.createdAt.getTime();
      if (age > STUCK_AFTER_MS && intent.state !== "DEST_PENDING") {
        console.warn(
          `[intents] ${intent.id} still ${status.state} after ` +
            `${Math.round(age / 60_000)}m — taker liquidity may be thin on ` +
            `${intent.buyCaip2}. Not acting; escalating.`
        );
      }
      if (intent.state !== "BRIDGE_PENDING") {
        await prisma.crossChainIntent.update({
          where: { id: intent.id },
          data: { state: "BRIDGE_PENDING" },
        });
      }
      return;
    }
  }
}

/**
 * The bridge delivered, but not what the user asked for.
 *
 * ── WHY THE LEDGER SETTLES ANYWAY ──
 * The stablecoin left our custody on the source chain. That is a fact about
 * the world, and the ledger has to record it or the custody reconciler will
 * report a shortfall that does not exist. So the lock is released against
 * EXTERNAL_WORLD exactly as a fill would be — the difference is that the
 * intent is marked PARTIAL and the stranded asset is recorded, because the
 * USER is owed a resolution even though the BOOKS are square.
 *
 * ── REMEDIATION IS DELIBERATELY NOT AUTOMATIC ──
 * The obvious move is to retry the destination swap. It is also the move most
 * likely to compound the loss: the reason the first attempt failed is usually
 * that the destination price moved past the min-out, and firing again into the
 * same conditions burns more gas to fail again. Worse, an automatic retry loop
 * on a token with no liquidity is unbounded.
 *
 * So this records the position precisely and surfaces it. The user's real
 * options are to retry at a fresh quote, or to bridge the stranded asset back
 * — both of which are ordinary new intents, and both of which should be the
 * user's choice because both cost money.
 */
async function handlePartial(
  intent: IntentRow & { buyCaip2: string; buyToken: string },
  stranded: { chain: SigmaChain; token: string; raw: bigint } | null,
  filledRaw: bigint | null
) {
  // `stranded.chain` is a SigmaChain slug ("base"), NOT a CAIP-2. The column
  // holds CAIP-2 ("eip155:8453") and its fallback below is a real CAIP-2, so
  // writing the slug raw would mix two formats in one column and make every
  // chainForCaip2() lookup on it return null.
  const strandedCaip2 = stranded ? caip2For(stranded.chain) : intent.buyCaip2;

  const res = await strandIntent(intent, OPEN_STATES, {
    buyFilledRaw: filledRaw,
    strandedCaip2,
    strandedToken: stranded?.token ?? intent.buyToken,
    strandedRaw: stranded?.raw ?? filledRaw,
  });
  if (!res.ok) return; // another writer resolved it first

  console.error(
    `[intents] ${intent.id} PARTIAL — the user holds ` +
      `${stranded?.raw ?? filledRaw} of ${stranded?.token ?? intent.buyToken} ` +
      `on ${strandedCaip2} instead of the token they bought. Ledger is square ` +
      `(the stablecoin did leave custody); the USER needs a resolution. ` +
      `No automatic retry — see the docblock above.`
  );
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
