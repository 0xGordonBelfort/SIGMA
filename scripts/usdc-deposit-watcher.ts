#!/usr/bin/env tsx
// usdc-deposit-watcher — credits stablecoin deposits into the USD ledger.
//
// Run as a sidecar, not from a Next route: API routes are request-scoped and
// cannot hold a long-lived subscription. Follows the proven shape of
// scripts/sigma-indexer.ts — poll/subscribe, decode, write inside a
// transaction, reconcile on a timer, persist a cursor and replay from it on
// boot — with one deliberate change: THE CURSOR LIVES IN POSTGRES, not /tmp.
// sigma-indexer keeps its slot at /tmp/sigma-indexer.slot, which is fine for
// chart data and not fine for money; this machine's temp cleaner has wiped
// working state overnight, and a lost cursor means either re-scanning from
// genesis or silently skipping every deposit in the gap.
//
//   npm run watch:deposits
//
// FIVE CREDITED CHAINS, THREE STABLECOIN ISSUERS, TWO DECIMAL SCALES.
//
// Credited = CHAINS[c].depositsWatched, which is what main() derives
// DEPOSIT_CHAINS from: solana, base, bsc, robinhood, ethereum. The registry in
// src/lib/wallets/chains.ts holds SIX — hyperevm is registered and moneyEnabled
// but deliberately NOT scanned here (its public RPC caps getLogs at 1,000
// blocks; see the note in main()).
//
// THREE ISSUERS, not three symbols: Circle USDC (solana/base/ethereum),
// Binance-Peg USDC (bsc, 18 decimals, NOT Circle-issued) and Paxos USDG
// (robinhood) are distinct assets with independent depeg risk. Two decimal
// scales, 6 and 18. See src/lib/ledger/assets.ts.
//
// ⚠️ This line said FOUR CHAINS until 2026-08-29 — stale ever since ethereum
// joined the credited set. Re-derive the count from depositsWatched when you
// add a chain; do not count it from memory.
//
// ── THE TWO HALVES, AND WHY BOTH MUST EXIST ──
// Every chain needs an OBSERVE pass (credit to USER_PENDING) and a PROMOTE
// pass (move to USER_AVAILABLE at finality). An earlier version of this file
// had a promote pass for EVM only, and its depositor lookup read a metadata
// key that creditDepositPending never writes — so in practice NOTHING was ever
// promoted on any chain and no deposit in the system was ever spendable. Both
// halves now exist for both drivers, and both resolve the depositor from the
// LEDGER (the USER_PENDING account's ownerId on the pending credit's DEBIT
// leg), which is authoritative and cannot drift from what was actually
// credited. Never re-introduce a metadata- or address-round-trip here.
//
// ── SINGLE WRITER ──
// This process takes ONE durable WatcherLease row for the whole watcher — not
// an advisory lock, and not one per chain; this comment claimed both long
// after the advisory-lock design was abandoned. It exits if another instance
// holds the lease. Two watchers is not a performance problem, it is a
// fund-loss problem: one instance's reorg rewind gets clobbered by the other's
// forward cursor write, and the deposits the first one reversed are then never
// re-scanned or re-credited. See acquireChainLocks().

import { Prisma, PrismaClient } from "@prisma/client";
import {
  BlockNotFoundError,
  createPublicClient,
  http,
  parseAbiItem,
  getAddress,
  type Address,
} from "viem";
import {
  Connection,
  PublicKey,
  type ConfirmedSignatureInfo,
  type SignaturesForAddressOptions,
} from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  creditDepositPending,
  finalizeDeposit,
  reverseDeposit,
  DepositReversalShortfallError,
  type DepositObservation,
} from "../src/lib/ledger/deposits";
import { assetFor, isFastWithdraw } from "../src/lib/ledger/assets";
import {
  CHAINS,
  DEPOSIT_WATCHED_CHAINS,
  SIGMA_CHAINS,
  caip2For,
  type SigmaChain,
} from "../src/lib/wallets/chains";
import { evmRpcUrl } from "../src/lib/wallets/evmRpc";
import {
  DEPOSIT_WATCHER_FENCE_MARK,
  DEPOSIT_WATCHER_LEASE_NAME,
  LEDGER_WALLET_WHERE,
} from "../src/lib/wallets/custody";
import { watcherSolanaRpcUrl } from "../src/lib/solana/mainnetRpc";

const prisma = new PrismaClient();

/** Single-writer lease. See acquireChainLocks() for why this is not an
 *  advisory lock. TTL must exceed the poll interval comfortably, or a slow
 *  tick lets a second instance steal the lease mid-write. */
const LEASE_NAME = DEPOSIT_WATCHER_LEASE_NAME;
const LEASE_TTL_MS = 90_000;
// The mark says "this watcher skips linked (EXTERNAL) wallets". The link route
// reads it from the live lease and refuses to link a wallet while an older
// watcher, one that would credit it, holds the lease (src/lib/wallets/custody.ts).
const LEASE_HOLDER = `${DEPOSIT_WATCHER_FENCE_MARK}${process.pid}-${Date.now().toString(36)}`;

/** Thrown ONLY when another instance genuinely holds the lease. Distinct from
 *  a transport error so the retry loop cannot mistake one for the other. */
class LeaseLostError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "LeaseLostError";
  }
}

/* ─────────────────────────── configuration ─────────────────────────────── */

/**
 * Confirmation policy per chain.
 *
 * `pending` — enough to show the user the money is coming. Applied as
 *             `safeHead = head - pending`, so a log AT safeHead has `pending`
 *             blocks built on top of it and `pending + 1` confirmations by the
 *             inclusive convention. Stated explicitly because "5 confirmations"
 *             means two different depths depending on who is counting, and in a
 *             money path the ambiguity is the bug.
 * `final`   — a FLOOR on how deep we require a deposit to be before we let the
 *             user SPEND it. It is not the whole gate: promoteFinalized* asks
 *             the chain for its own finality marker (`blockTag:"finalized"` on
 *             EVM, `getSlot("finalized")` on Solana) and takes whichever of the
 *             two is MORE conservative.
 *
 * These are not arbitrary:
 *  • Solana   — "confirmed" is optimistic; "finalized" (~32 slots) is the
 *               supermajority-rooted commitment and is what gates spending.
 *               promoteFinalizedSolana asks the cluster per signature rather
 *               than trusting slot arithmetic alone.
 *  • Base     — OP-stack L2. The `finalized` tag tracks L1 finality, which is
 *               the only thing that protects against an L1 reorg rewriting L2
 *               history. Sequencer-level "safe" does not. At 2s blocks, 60n is
 *               two minutes — roughly 320 blocks SHORT of L1 finality — so the
 *               depth alone would promote money that an L1 finality incident
 *               could still take back. The tag is the real gate here; the depth
 *               is only the fallback for an RPC that does not serve it.
 *  • BNB      — BSC has historically produced multi-block reorgs. 15/30 is a
 *               deliberately conservative depth for a money path, and it is
 *               DEEPER than BSC's post-BEP-126 fast-finality head — which is
 *               exactly why the two are combined with a min() rather than the
 *               tag simply replacing the depth.
 *  • Robinhood— Arbitrum Orbit; docs state deposits confirm within ~10 min.
 *               Promoted to spendable at `final` like every other chain, and
 *               `final` IS used here.
 *               ⚠️ This entry used to say deposits are "never promoted to
 *               spendable" and that "the promote pass is skipped outright and
 *               `final` is unused on this chain". That stopped being true when
 *               isFastWithdraw() was corrected to return true for every chain:
 *               Robinhood exits via deBridge DLN (verified live in both
 *               directions), and the 7-day canonical bridge is the fallback,
 *               not the normal path. See the isFastWithdraw docblock in
 *               assets.ts — flipping it back to false for a chain is still the
 *               one-line circuit breaker, and doing so re-arms the skip below.
 */
const CONFIRMATIONS: Record<SigmaChain, { pending: bigint; final: bigint }> = {
  solana: { pending: 1n, final: 32n },
  base: { pending: 5n, final: 60n },
  bsc: { pending: 15n, final: 30n },
  robinhood: { pending: 5n, final: 60n },
  // Ethereum — ~12s blocks, PROBABILISTIC finality (no single-slot). 64 is
  // two epochs, the conventional "finalized" depth.
  ethereum: { pending: 3n, final: 64n },
  // HyperEVM — measured 0.984s blocks; HyperBFT gives single-slot finality,
  // so `final` is depth for safety margin rather than for probability.
  hyperevm: { pending: 2n, final: 10n },
};

/** How far back to rewind and re-scan when a reorg is detected. */
const REORG_REWIND: Record<SigmaChain, bigint> = {
  solana: 64n,
  base: 120n,
  bsc: 60n,
  robinhood: 120n,
  ethereum: 128n,
  hyperevm: 64n,
};

/**
 * How many CONSECUTIVE polls must report a hash mismatch before the mass
 * reversal fires.
 *
 * A load-balanced RPC endpoint serving one stale node returns a stale block for
 * a single call routinely. Reversing hundreds of legitimate deposits because of
 * one unlucky round-robin is far more expensive than waiting one more 12s tick
 * to confirm, and the pending-confirmation depth already covers the delay.
 */
const REORG_CONFIRM_POLLS = 2;

// The RPC table now lives in src/lib/wallets/evmRpc.ts so there is exactly ONE
// copy. It used to be here, and its bsc entry (a dataseed node that refuses
// eth_getLogs while answering every other method) meant BNB deposits were
// never scanned at all. A second copy elsewhere is a second chance to
// reintroduce that. Verify eth_getLogs, not just eth_chainId, before changing
// any entry there.

const TRANSFER_EVENT = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 value)"
);

/* ───────────────────── environment parsing (validated) ─────────────────── */

/**
 * Read a positive integer from the environment, or warn and use the default.
 *
 * BUG THIS FIXES: `Number(process.env.DEPOSIT_POLL_MS ?? 12_000)` accepted
 * anything. `DEPOSIT_POLL_MS=12s` — the obvious thing for an operator to type —
 * evaluates to NaN, and `setTimeout(r, NaN)` fires IMMEDIATELY. The poll loop
 * became an unthrottled hammer on all four RPC endpoints and the Postgres
 * connection pool, with no error and nothing in the logs to explain it. A
 * malformed knob must degrade to the default, never to "as fast as possible".
 */
function positiveIntFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    console.warn(
      `[watcher] ${name}="${raw}" is not a positive number — using ${fallback}.`
    );
    return fallback;
  }
  return Math.floor(n);
}

/**
 * Read a positive BigInt from the environment, or warn and use the default.
 *
 * BUG THIS FIXES: the bare `BigInt(process.env.X ?? default)` threw a
 * SyntaxError at MODULE LOAD on any non-numeric value — before main() ran and
 * before the SIGINT/SIGTERM handlers were installed, so the process died with
 * an unhandled error and without releasing anything. Config is parsed
 * defensively now; nothing in this file may throw at import time.
 */
function positiveBigIntFromEnv(name: string, fallback: bigint): bigint {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  try {
    const v = BigInt(raw.trim());
    if (v <= 0n) throw new RangeError("must be > 0");
    return v;
  } catch {
    console.warn(
      `[watcher] ${name}="${raw}" is not a positive integer — using ${fallback}.`
    );
    return fallback;
  }
}

const POLL_MS = positiveIntFromEnv("DEPOSIT_POLL_MS", 12_000);

/** Largest getLogs window we will ask for in one call. */
const EVM_MAX_LOG_RANGE = 2000n;
/** How far back a chain with no stored cursor starts. */
const EVM_COLD_START_LOOKBACK = 1000n;
/**
 * How many deposit addresses go into ONE eth_getLogs topic filter.
 *
 * The `to` topic is an OR-list, and providers cap how long that list may be
 * (commonly a few hundred). Batching keeps us under any such cap while still
 * letting the NODE do the filtering — see fetchTransferLogsAdaptive for why
 * that matters.
 */
const EVM_ADDRESS_FILTER_BATCH = 100;
/**
 * How many (blockNumber, hash) pairs we remember per chain so a reorg can be
 * traced to its real fork point rather than to a fixed rewind depth.
 *
 * One entry is recorded per successful cursor advance, i.e. one per poll. At a
 * 12s tick that is ~6 blocks on Base and ~4 on BSC, so 64 entries cover several
 * hundred blocks — comfortably deeper than REORG_REWIND. See
 * deepestAgreeingAncestor.
 */
const EVM_HASH_WINDOW = 64;

/** getSignaturesForAddress' maximum page size. */
const SOLANA_PAGE_SIZE = 1000;
/**
 * Page cap when walking BACK to a known checkpoint. Hitting it means a genuine
 * backlog (long downtime), and we throw rather than checkpoint: pages are
 * fetched newest-first, so stopping early and saving the newest signature would
 * leave a permanent hole between the checkpoint and the oldest page we fetched.
 */
const SOLANA_MAX_PAGES = 50;
/**
 * Page cap for the REGISTRATION WALK on an address we have never checkpointed.
 *
 * This bounds a search for a boundary, NOT an amount of history to credit.
 * Exhausting the cap means we could not find that boundary, and the response is
 * to skip MORE history, never less.
 *
 * ⚠️ THIS USED TO SAY "See checkpointNewSolanaAddress: the walk is looking for
 * the newest signature that predates the Wallet row". THAT FUNCTION DOES NOT
 * EXIST IN ANY COMMIT. There is no registration walk — the docblock WAS the
 * implementation.
 *
 * That is not a documentation nit: the cold-start branch was written against
 * the wrong signal (`!until`, "have we ever checkpointed a signature") instead
 * of "is this the first look at this address", and every wallet's FIRST deposit
 * was checkpointed past as pre-registration history. The branch now keys on
 * `cursor.fresh`; see it for the full account.
 */
const SOLANA_COLD_START_PAGES = 4;
/** getSignatureStatuses accepts at most 256 signatures per call. */
const SOLANA_STATUS_BATCH = 256;
/**
 * Depth past which "the RPC does not have this signature" is not even worth
 * warning about at WARN level — it is almost certainly pruned history.
 *
 * This used to gate a REVERSAL. It no longer gates anything destructive (see
 * promoteFinalizedSolana — the comment previously named `promoteSolanaRow`,
 * which does not exist); it only chooses how loudly we escalate. ~100k slots is
 * roughly 11 hours at 400ms.
 */
const SOLANA_DROP_WINDOW_SLOTS = positiveBigIntFromEnv(
  "SOLANA_DROP_WINDOW_SLOTS",
  100_000n
);

/** How many un-promoted deposits one promote pass will consider. */
const PROMOTE_BATCH = 500;
/**
 * How many times one deposit may fail to promote before it is excluded from
 * the promote batch. See notePromoteFailure.
 */
const MAX_PROMOTE_ATTEMPTS = 5;

/* ─────────────────────── single-writer LEASE ───────────────────────────── */

/*
 * CORRECTED 2026-08-29. Everything that used to sit here described a design
 * this file does not have.
 *
 * The watcher once took a SESSION-scoped pg_try_advisory_lock, and that
 * approach was abandoned — acquireChainLocks() explains why in its body:
 * advisory locks die with their session, Prisma pools and reconnects, so the
 * lock silently vanished while the process kept running and the liveness check
 * killed the watcher within a tick or two, every time. It was replaced by a
 * durable WatcherLease row reclaimed by expiry.
 *
 * The CODE was replaced. The documentation was not. What stood here was:
 *   - a docblock for a pg_try_advisory_lock namespace constant that no longer
 *     exists,
 *   - a docblock about pinning the lock to a non-multiplexed session, for a
 *     client that no longer exists,
 *   - a docblock for a backend-pid variable that no longer exists,
 *   - and resolveLockUrl(), a whole function about PgBouncer transaction
 *     pooling and DIRECT_URL that had ZERO callers anywhere in the repo.
 *
 * All deleted. Three orphaned docblocks with no functions under them are how a
 * reader concludes the file does something it stopped doing — and this one
 * would have had them chasing a DEPOSIT_LOCK_DATABASE_URL that nothing reads.
 */

/**
 * Take the single watcher lease, or exit.
 *
 * NOT one lock per chain, whatever the name says: LEASE_NAME is the constant
 * string "usdc-deposit-watcher", so one instance holds the watcher outright.
 * The `chains` argument is used for reporting, not for scoping the election.
 * The name is left alone deliberately — renaming an election on a money path
 * to satisfy a comment is the wrong direction.
 *
 * WHY THIS IS NOT OPTIONAL: the idempotency keys make most concurrent paths
 * safe (two instances crediting the same deposit both derive the same
 * `<naturalKey>#<attempt>` and the unique index arbitrates), but the CURSOR is
 * last-write-wins. Instance A can detect a reorg, reverse fifty deposits and
 * rewind to block N, and instance B — holding a getLogs call issued before the
 * rewind — then writes the cursor forward to N+60. Blocks N..N+60 are never
 * re-scanned, the reversals are never paired with a re-credit, and the users
 * are permanently short. A rolling deploy, an overlapping restart, or the
 * repo's documented multi-port dev ladder is enough to produce it.
 *
 * Exit code 0, not 1: losing the election is the expected outcome for the
 * second instance, not a failure a supervisor should crash-loop on.
 */
async function acquireChainLocks(chains: SigmaChain[]): Promise<void> {
  // ── LEASE ROW, NOT A SESSION ADVISORY LOCK ──
  // Advisory locks die with their SESSION. Prisma pools connections and
  // reconnects on an idle timeout or a blip — Supabase's direct endpoint
  // recycles idle connections routinely — so the lock silently disappeared
  // while this process kept running. The liveness check then (correctly)
  // treated that as fatal, and the watcher died within a tick or two, every
  // time. A lease row is durable state: it survives reconnects, and a crashed
  // holder is reclaimed by EXPIRY rather than by someone noticing.
  const now = new Date();
  const expires = new Date(now.getTime() + LEASE_TTL_MS);

  // Take it if it is unheld or expired. One statement, so two racing starts
  // cannot both win: the WHERE is evaluated against the committed row.
  const taken = await prisma.watcherLease.updateMany({
    where: { name: LEASE_NAME, expiresAt: { lt: now } },
    data: { holder: LEASE_HOLDER, expiresAt: expires },
  });

  if (taken.count === 0) {
    // No row yet? Create it. A concurrent creator loses on the primary key.
    try {
      await prisma.watcherLease.create({
        data: { name: LEASE_NAME, holder: LEASE_HOLDER, expiresAt: expires },
      });
    } catch {
      const held = await prisma.watcherLease.findUnique({
        where: { name: LEASE_NAME },
        select: { holder: true, expiresAt: true },
      });
      console.warn(
        `[watcher] another instance holds the lease until ` +
          `${held?.expiresAt.toISOString() ?? "?"}; exiting so the two cannot ` +
          `fight over the cursor. (Exit 0 — losing the election is expected, ` +
          `not a failure a supervisor should crash-loop on.)`
      );
      process.exit(0);
    }
  }

  console.log(
    `[watcher] lease acquired (${LEASE_HOLDER.slice(0, 12)}, ttl ${LEASE_TTL_MS / 1000}s) ` +
      `for: ${chains.join(", ")}`
  );
}


/**
 * Confirm we still hold the lease.
 *
 * This docblock used to describe comparing postgres BACKEND PIDS, because
 * advisory locks die with their session — reasoning that belonged to the
 * design this file no longer uses. There is no pid here. The check reads the
 * WatcherLease row and confirms this process is still the holder, which is
 * what makes the lease durable across the reconnects that killed the advisory
 * lock: a dropped connection is not a lost lease, and the body below is
 * careful to keep those two things apart.
 */
async function assertStillLeader(): Promise<void> {
  if (!LEASE_HOLDER) return;

  // ── A DROPPED CONNECTION IS NOT A LOST LEASE ──
  // Supabase closes idle connections (P1017), and Prisma reconnects on the
  // NEXT query rather than transparently mid-query. An earlier version let any
  // error from this renewal be fatal, so a routine socket close killed the
  // watcher — the same "transient infra condition treated as terminal" failure
  // that the pg advisory lock had. Only a renewal that AFFECTS ZERO ROWS means
  // someone else owns the lease; everything else is worth retrying.
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const renewed = await prisma.watcherLease.updateMany({
        where: { name: LEASE_NAME, holder: LEASE_HOLDER },
        data: { expiresAt: new Date(Date.now() + LEASE_TTL_MS) },
      });
      if (renewed.count === 0) {
        throw new LeaseLostError(
          `watcher lost its lease on "${LEASE_NAME}" — another instance has ` +
            `taken over. Exiting so two writers never advance the same cursor.`
        );
      }
      return; // renewed
    } catch (e) {
      if (e instanceof LeaseLostError) throw e; // genuine takeover
      lastErr = e;
      // Reconnect and retry. The TTL is 90s against a 12s poll, so a few
      // seconds of retrying here cannot let the lease lapse.
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  throw new Error(
    `watcher could not renew its lease after 3 attempts: ${String(lastErr).slice(0, 160)}`
  );
}



/**
 * Leadership check for the statement we are ABOUT to run, not for the tick.
 *
 * BUG THIS FIXES: assertStillLeader() ran once, at the top of each tick. A tick
 * draining a backlog runs for minutes, and if the postgres session dropped
 * anywhere inside it the rest of the tick — including every cursor write, the
 * exact thing the lock exists to serialize — carried on believing it was the
 * leader. Every cursor write is now immediately preceded by this check.
 *
 * It exits rather than throwing: the callers that write cursors sit under
 * per-chain catch blocks that log and continue, which would swallow a lost lock
 * into a warning. A lost lock is not a retryable tick, it is "another instance
 * may now be writing the same cursor".
 */
async function assertStillLeaderOrDie(): Promise<void> {
  try {
    await assertStillLeader();
  } catch (e) {
    console.error("[watcher] fatal:", e);
    await shutdown(1);
  }
}

async function releaseChainLocks(): Promise<void> {
  // Release the lease so a restart does not wait out the TTL. Scoped to the
  // holder: never release a lease another instance has since taken.
  if (!LEASE_HOLDER) return;
  await prisma.watcherLease
    .updateMany({
      where: { name: LEASE_NAME, holder: LEASE_HOLDER },
      data: { expiresAt: new Date(0) },
    })
    .catch(() => {
      // Best effort. If this fails the lease simply expires on its own, which
      // is the whole point of using a TTL rather than a session lock.
    });
}


/* ─────────────────────────── boot assertions ───────────────────────────── */

/**
 * Verify each chain's stablecoin decimals ON CHAIN before processing anything.
 *
 * The registry in assets.ts was verified by hand, but a constant that is wrong
 * by a power of ten does not throw — it silently multiplies every deposit on
 * that chain. BNB's token is 18 decimals where every other chain is 6, so the
 * failure mode is a 10^12 error. Refusing to start is the correct response.
 */
async function assertAssetMetadata(
  chain: SigmaChain,
  client: EvmClient
): Promise<void> {
  const asset = assetFor(chain);
  const onChain = await client.readContract({
    address: getAddress(asset.address),
    abi: [parseAbiItem("function decimals() view returns (uint8)")],
    functionName: "decimals",
  });
  if (Number(onChain) !== asset.decimals) {
    throw new Error(
      `FATAL: ${chain} ${asset.symbol} decimals mismatch — registry says ` +
        `${asset.decimals}, chain says ${onChain}. Every amount on this chain ` +
        `would be wrong by 10^${Math.abs(Number(onChain) - asset.decimals)}. ` +
        `Fix src/lib/ledger/assets.ts before restarting.`
    );
  }
  console.log(`[${chain}] ${asset.symbol} decimals=${onChain} ✓`);
}

/* ───────────────────────────── cursor state ────────────────────────────── */

type CursorRow = {
  key: string;
  lastBlock: bigint;
  lastBlockHash: string | null;
  /** No row exists yet. Distinct from a stored lastBlock of 0 — see pollEvm. */
  fresh: boolean;
};

/**
 * Cursor keys.
 *
 * EVM chains use the bare CAIP-2 id: one head per chain is the whole story.
 * Solana does NOT, because it is scanned per deposit address: one row per chain
 * can only ever hold one address's last signature, so every other address has
 * no working sentinel and no way to page back to where it left off. Per-address
 * rows are keyed by the CAIP-10 account id (`<caip2>:<address>`), which
 * ChainCursor's plain-String primary key stores as-is — no schema change, and
 * no collision with the chain-level key, which is a strict prefix.
 */
function chainCursorKey(chain: SigmaChain): string {
  return caip2For(chain);
}

function solanaAddressCursorKey(address: string): string {
  return `${caip2For("solana")}:${address}`;
}

async function readCursorRow(key: string): Promise<CursorRow> {
  const row = await prisma.chainCursor.findUnique({ where: { caip2: key } });
  if (!row) return { key, lastBlock: 0n, lastBlockHash: null, fresh: true };
  return {
    key,
    lastBlock: row.lastBlock,
    lastBlockHash: row.lastBlockHash,
    fresh: false,
  };
}

async function writeCursorRow(
  key: string,
  lastBlock: bigint,
  lastBlockHash: string | null
) {
  await prisma.chainCursor.upsert({
    where: { caip2: key },
    create: { caip2: key, lastBlock, lastBlockHash },
    update: { lastBlock, lastBlockHash },
  });
}

/**
 * Record that we LOOKED at this cursor, whether or not there was work.
 *
 * ── THE PROBLEM THIS SOLVES ──
 * Solana cursors are PER-ADDRESS and advance only when new signatures
 * exist (pollSolanaWallet returns early on an empty page). So a perfectly
 * healthy watcher leaves a quiet address's cursor untouched indefinitely,
 * and `updatedAt` stops being evidence of anything: a six-day-old
 * timestamp means EITHER "nobody has sent USDC here since Tuesday" OR
 * "this driver has been dead since Tuesday", and the row cannot tell you
 * which. Answering it in Aug 2026 took a hand-rolled mainnet query against
 * three addresses. That is the whole cost this line removes.
 *
 * ── WHY RAW SQL ──
 * `ChainCursor.updatedAt` is `@updatedAt`, which Prisma applies CLIENT-SIDE
 * on every write. Stamping lastCheckedAt through the Prisma API would drag
 * updatedAt forward too, collapsing "last advanced" into "last looked" and
 * destroying the very signal being disambiguated. Raw SQL does not go
 * through @updatedAt (the same reason advanceCursorCas sets it by hand), so
 * the ON CONFLICT branch deliberately touches ONLY lastCheckedAt.
 *
 * ── WHY IT MAY INSERT ──
 * An address whose token account does not exist yet has no cursor row at
 * all, which is indistinguishable from an address nobody is polling. The
 * insert makes "watched but quiet" visible. It is SAFE for the cold-start
 * guard: lastBlockHash stays NULL, so readCursorRow still yields
 * `until === undefined` and the checkpoint-forward-credit-nothing path is
 * unchanged.
 */
async function touchCursorChecked(key: string): Promise<boolean> {
  try {
    await prisma.$executeRaw`
      INSERT INTO "ChainCursor" ("caip2", "lastBlock", "lastBlockHash", "lastCheckedAt", "updatedAt")
      VALUES (${key}, 0::bigint, NULL, NOW(), NOW())
      ON CONFLICT ("caip2") DO UPDATE
         SET "lastCheckedAt" = NOW();`;
    return true;
  } catch (e) {
    // Observability must never be able to break the money path it observes:
    // this still swallows, and the caller still proceeds. That is deliberate —
    // gating crediting on a stamp would let one broken grant on ChainCursor
    // stop every Solana deposit in the system, the direction that costs money.
    //
    // ⚠️ BUT THE INSERT IS NO LONGER PURELY OBSERVABILITY, WHICH THE RATIONALE
    // ABOVE PREDATES. pollSolanaWallet's cold-start guard is armed by
    // `cursor.fresh`, and its correctness argument is "touchCursorChecked
    // INSERTs the row on the first look, so fresh is true on exactly one poll".
    // A swallowed failure on the poll where an address is first seen leaves no
    // row, `fresh` stays true, and that address's FIRST real deposit is then
    // checkpointed past uncredited. The boolean exists so the caller can say so
    // out loud at the moment it happens.
    console.error(
      `[watcher] lastCheckedAt stamp failed for ${key} — if this is the first ` +
        `poll of a new address, its cold-start guard stays armed and its next ` +
        `non-empty page will be checkpointed WITHOUT crediting. Recover with ` +
        `scripts/recover-skipped-deposits.ts:`,
      e
    );
    return false;
  }
}

/**
 * Move the cursor — forward OR backward — only if it is still where we left it.
 *
 * Belt and braces behind the LEASE (not "the advisory lock", which is what
 * this said — there has not been one for some time): if we ever lost the lease
 * unnoticed and a second instance rewound the cursor for a reorg, an
 * unconditional upsert here would drag it back over the rewind and strand every
 * reversal without its re-credit. A compare-and-swap turns that into a logged
 * no-op instead. `updatedAt` is set explicitly because Prisma's `@updatedAt` is
 * client-side and raw SQL does not go through it.
 *
 * THE SWAP IS DIRECTION-AGNOSTIC ON PURPOSE. The reorg rewind used to bypass it
 * with a bare writeCursorRow, so the CAS protected the forward path only and a
 * second instance's rewind could still be clobbered by ours (and vice versa) —
 * precisely the fund-loss race described in acquireChainLocks(). Both paths go
 * through here now.
 *
 * Returns false when the swap did not apply.
 */
async function advanceCursorCas(
  key: string,
  expectedLastBlock: bigint | null,
  lastBlock: bigint,
  lastBlockHash: string | null
): Promise<boolean> {
  const expected = expectedLastBlock === null ? null : expectedLastBlock.toString();
  const affected = await prisma.$executeRaw`
    INSERT INTO "ChainCursor" ("caip2", "lastBlock", "lastBlockHash", "updatedAt")
    VALUES (${key}, ${lastBlock.toString()}::bigint, ${lastBlockHash}, NOW())
    ON CONFLICT ("caip2") DO UPDATE
       SET "lastBlock"     = EXCLUDED."lastBlock",
           "lastBlockHash" = EXCLUDED."lastBlockHash",
           "updatedAt"     = NOW()
     WHERE "ChainCursor"."lastBlock" = ${expected}::bigint;`;
  return affected > 0;
}

/* ─────────────────────── deposit-address resolution ────────────────────── */

/**
 * Every deposit address Sigma watches on this EVM chain, lowercase -> userId.
 *
 * ONE QUERY PER TICK, NOT ONE PER LOG. The observe loop used to call
 * `prisma.wallet.findUnique` for every log eth_getLogs returned, which was only
 * survivable because the filter was wrong in the first place — see
 * fetchTransferLogsAdaptive. With the node filtering by recipient the log count
 * is tiny, but the per-log query would still be a round trip against the POOLED
 * DATABASE_URL inside the hot path, so the set is loaded once and looked up in
 * memory.
 *
 * Queries the Wallet table directly rather than importing the request-path
 * resolver, because that module is "server-only" and this is a plain Node
 * process. Chain-scoped: the same EVM address is a different row per chain.
 *
 * Used ONLY on the observe path, where the address is what the chain gave us.
 * The promote path must never round-trip through an address — see
 * promoteFinalizedEvm.
 *
 * ── RE-READ EVERY TICK, AND THE CURSOR NEVER GOES BACK FOR A NEW ADDRESS ──
 * This set is the recipient filter for THIS tick only, while the cursor is
 * CHAIN-level and scans forward. So a wallet linked after the cursor has
 * already passed its funding block never has that block re-scanned: the address
 * was not in this map when the cursor went by, and nothing revisits it. That
 * deposit is never credited, and unlike Solana's cold start — which at least
 * LOGS the signatures it skipped — there is no trace at all, because the
 * watcher never saw the log.
 *
 * That is the platform-wide rule, not an oversight: deposits count from
 * REGISTRATION, not from chain history. The full argument is at
 * pollSolanaWallet's cold-start block. The funds are in the user's own
 * self-custody wallet, not lost; they send a new transfer, and
 * src/lib/ledger/reconcile.ts reports the difference as a per-chain SURPLUS.
 * Do NOT close this by widening the scan backwards — that is the fabrication
 * path the cold-start guards exist to block. Recovering a specific case needs a
 * new EVM script: scripts/recover-skipped-deposits.ts is Solana-only.
 */
async function watchedEvmAddresses(
  chain: SigmaChain
): Promise<Map<string, string>> {
  // LEDGER_WALLET_WHERE: a wallet the user linked from outside (Phantom,
  // MetaMask) is not custody, so a transfer into it is not a deposit. See
  // src/lib/wallets/custody.ts.
  const rows = await prisma.wallet.findMany({
    where: { ...LEDGER_WALLET_WHERE, caip2: caip2For(chain) },
    select: { address: true, userId: true },
  });
  const out = new Map<string, string>();
  // Wallet.address is stored lowercase for EVM, but normalise anyway: a single
  // mixed-case row would otherwise silently stop crediting that user.
  for (const r of rows) out.set(r.address.toLowerCase(), r.userId);
  return out;
}

/* ────────────────────── un-promoted deposit selection ──────────────────── */

type PendingDepositRow = {
  metadata: Record<string, unknown>;
  naturalKey: string;
  /** From the ledger, not from metadata. See selectUnpromoted(). */
  userId: string;
};

/**
 * Every live pending deposit on `chain` at or below `atOrBelowBlock` that has
 * not been promoted yet.
 *
 * THE DEPOSITOR COMES FROM THE LEDGER. An earlier version read
 * `metadata->>'to'` — a key creditDepositPending has never written — so the
 * lookup was always on the empty string, `if (!userId) continue` fired for
 * every row, and finalizeDeposit was never called on any chain. Worse, the
 * LIMIT + NOT EXISTS shape meant the same un-promotable rows were re-selected
 * on every poll forever, so once the batch filled, no later deposit was even
 * considered. The pending credit's DEBIT leg already points at the depositor's
 * USER_PENDING account, whose ownerId IS the userId: joining it is
 * authoritative, needs no backfill for rows already written, and closes the
 * wallet-reassignment hole where re-resolving an address could promote funds to
 * a different user than the one who was credited.
 *
 * Ordered oldest-first so the batch drains in a defined order rather than
 * head-blocking on whatever the planner returned.
 *
 * Rows that have failed to promote MAX_PROMOTE_ATTEMPTS times are excluded from
 * the SQL, not merely skipped in the loop: the LIMIT is applied by the database,
 * so skipping in application code would leave the poisoned rows occupying the
 * batch window forever and starving newer deposits. See notePromoteFailure.
 */
async function selectUnpromoted(
  chain: SigmaChain,
  atOrBelowBlock: bigint
): Promise<PendingDepositRow[]> {
  const prefix = `dep:${caip2For(chain)}:%`;
  const stuck = [...(stuckDeposits.get(chain) ?? [])];
  const notStuck = stuck.length
    ? Prisma.sql`AND t."naturalKey" NOT IN (${Prisma.join(stuck)})`
    : Prisma.empty;
  return prisma.$queryRaw<PendingDepositRow[]>`
    SELECT t."metadata", t."naturalKey", a."ownerId" AS "userId"
      FROM "LedgerTransfer" t
      JOIN "LedgerEntry" e
        ON e."transferId" = t."id"
       AND e."direction" = 'DEBIT'
      JOIN "LedgerAccount" a
        ON a."id" = e."accountId"
       AND a."ownerType" = 'USER'
       AND a."kind" = 'USER_PENDING'
     WHERE t."kind" = 'DEPOSIT_PENDING'
       AND t."status" = 'POSTED'
       AND t."naturalKey" LIKE ${prefix}
       AND (t."metadata"->>'blockNumber')::numeric <= ${atOrBelowBlock.toString()}::numeric
       AND NOT EXISTS (
         SELECT 1 FROM "LedgerTransfer" f
          WHERE f."naturalKey" = 'fin:' || t."naturalKey"
            AND f."status" = 'POSTED'
       )
       ${notStuck}
     ORDER BY (t."metadata"->>'blockNumber')::numeric ASC
     LIMIT ${PROMOTE_BATCH};`;
}

/* ─────────────────── poisoned-row quarantine (promote) ─────────────────── */

/** Consecutive failed promote attempts, by naturalKey. */
const promoteFailures = new Map<string, number>();
/** naturalKeys excluded from the promote batch, per chain. */
const stuckDeposits = new Map<SigmaChain, Set<string>>();

/**
 * Record that a deposit could not be promoted, and quarantine it once it has
 * failed often enough.
 *
 * BUG THIS FIXES: selectUnpromoted returns the OLDEST PROMOTE_BATCH rows. A row
 * that can never be promoted — a clawback reverseDeposit refuses, a signature
 * the cluster reports an error on, a deposit stuck below `finalized` forever —
 * was re-selected at the head of that batch on every poll for the rest of time.
 * At PROMOTE_BATCH such rows the batch is entirely poison and NO deposit on
 * that chain is ever promoted again. This is the same starvation the Robinhood
 * short-circuit in promoteFinalizedEvm exists to avoid, arrived at from a
 * different direction.
 *
 * The counter is in memory on purpose: a restart re-tries every quarantined row
 * exactly once more, which is the behaviour an operator expects after deploying
 * a fix. Quarantine is NOT a resolution — the row still holds real money in
 * USER_PENDING, and the error log is the page.
 */
function notePromoteFailure(chain: SigmaChain, naturalKey: string, why: string) {
  const n = (promoteFailures.get(naturalKey) ?? 0) + 1;
  promoteFailures.set(naturalKey, n);
  if (n < MAX_PROMOTE_ATTEMPTS) return;
  let set = stuckDeposits.get(chain);
  if (!set) {
    set = new Set<string>();
    stuckDeposits.set(chain, set);
  }
  if (set.has(naturalKey)) return;
  set.add(naturalKey);
  console.error(
    `[${chain}] ${naturalKey} has failed to promote ${n} times (${why}); ` +
      `EXCLUDING it from the promote batch so it cannot starve other deposits. ` +
      `The funds are still held in USER_PENDING — this needs operator review.`
  );
}

function clearPromoteFailure(naturalKey: string) {
  promoteFailures.delete(naturalKey);
}

/** Rebuild the observation finalizeDeposit needs from a stored pending row. */
function observationFrom(
  chain: SigmaChain,
  row: PendingDepositRow
): DepositObservation {
  const m = row.metadata;
  return {
    chain,
    userId: row.userId,
    txId: String(m.txId),
    index: Number(m.index),
    rawAmount: BigInt(String(m.rawAmount)),
    blockNumber: BigInt(String(m.blockNumber)),
  };
}

/**
 * Promote one row, isolating its failures.
 *
 * Deliberately catches: this is a queue drained under a LIMIT, and letting one
 * poisoned row throw would abort the pass and re-select the same head of the
 * queue on every poll, blocking everyone else's money behind it. The error is
 * logged with its naturalKey so it is actually actionable.
 */
async function promoteOne(chain: SigmaChain, row: PendingDepositRow) {
  try {
    const res = await finalizeDeposit(observationFrom(chain, row));
    if (res.status === "posted") {
      console.log(`[${chain}] finalized ${row.naturalKey} -> ${row.userId}`);
      clearPromoteFailure(row.naturalKey);
      return;
    }
    if (res.status === "duplicate") {
      // Already promoted under this key. The NOT EXISTS filter will drop it
      // from the next batch on its own.
      clearPromoteFailure(row.naturalKey);
      return;
    }
    // "held" reaches here only if a non-fast-withdraw chain was let into the
    // promote pass; every other status is a real refusal. Either way the row
    // will be re-selected forever, so it must be counted.
    console.warn(`[${chain}] finalize ${row.naturalKey} returned ${res.status}`);
    notePromoteFailure(chain, row.naturalKey, `finalizeDeposit -> ${res.status}`);
  } catch (e) {
    console.error(`[${chain}] finalize ${row.naturalKey} failed:`, e);
    notePromoteFailure(chain, row.naturalKey, "finalizeDeposit threw");
  }
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/* ───────────────────────────── EVM driver ──────────────────────────────── */

// NOTE: deliberately built WITHOUT viem's `chain` option. Passing `chain: base`
// returns an OP-stack-extended client type that is not assignable to the
// generic PublicClient, so every helper below would need a different signature
// per chain. All the actions used here are plain JSON-RPC reads that need only
// a transport — including `getBlock({ blockTag: "finalized" })`, which is just
// an eth_getBlockByNumber param and needs no chain metadata — so one concrete
// client type serves all three EVM chains.
function evmClient(chain: SigmaChain) {
  return createPublicClient({ transport: http(evmRpcUrl(chain)) });
}

type EvmClient = ReturnType<typeof evmClient>;

/** Consecutive polls that have reported a hash mismatch, per chain. */
const reorgStrikes = new Map<SigmaChain, number>();
/**
 * Whether this chain's RPC serves `blockTag:"finalized"`. Absent = not yet
 * known; true = it has worked at least once; false = it answered that it does
 * not. The three states are distinct because they demand different responses to
 * a failure — see finalizedHeadFor.
 */
const finalizedTagSupported = new Map<SigmaChain, boolean>();

/** A block height we committed the cursor to, and the hash we committed to. */
type CommittedHash = { number: bigint; hash: string };
/** Recent committed hashes per chain, ascending by block number. */
const committedHashes = new Map<SigmaChain, CommittedHash[]>();

/**
 * Remember the hash we just committed to, dropping anything at or above it.
 *
 * Entries at or above a new commit are by definition no longer what we believe
 * (either we rewound past them or they were superseded), so keeping them would
 * make deepestAgreeingAncestor compare against a chain we already abandoned.
 */
function rememberCommittedHash(
  chain: SigmaChain,
  number: bigint,
  hash: string | null
) {
  if (!hash) return;
  const kept = (committedHashes.get(chain) ?? []).filter(
    (h) => h.number < number
  );
  kept.push({ number, hash });
  while (kept.length > EVM_HASH_WINDOW) kept.shift();
  committedHashes.set(chain, kept);
  // Persist alongside the in-memory copy. Fire-and-forget: losing a window
  // write costs precision on a future rewind, never correctness, and must not
  // block the poll. See hydrateCommittedHashes for why persisting matters.
  void persistCommittedHashes(chain, kept);
}

/** Mirror the window onto ChainCursor so it survives a restart. */
async function persistCommittedHashes(chain: SigmaChain, kept: CommittedHash[]) {
  try {
    await prisma.chainCursor.update({
      where: { caip2: chainCursorKey(chain) },
      data: {
        recentHashes: kept.map((h) => ({
          b: h.number.toString(), // BigInt is not JSON-serialisable
          h: h.hash,
        })),
      },
    });
  } catch {
    // The row may not exist yet on the very first commit; the next write
    // covers it. Deliberately silent — this is a cache, not a source of truth.
  }
}

/**
 * Load the persisted hash window at boot.
 *
 * WHY THIS MATTERS: the window was previously in-memory only, so after ANY
 * restart the first reorg detection found an empty window, concluded that
 * nothing it remembered was canonical, rewound below everything and
 * mass-reversed — paging an operator for a reorg that had not happened. A
 * rolling deploy was enough to trigger it. The window is a cache of what we
 * committed to, and it needs to outlive the process that built it.
 */
async function hydrateCommittedHashes(chain: SigmaChain) {
  const row = await prisma.chainCursor.findUnique({
    where: { caip2: chainCursorKey(chain) },
    select: { recentHashes: true },
  });
  const raw = row?.recentHashes;
  if (!Array.isArray(raw)) return;
  const parsed: CommittedHash[] = [];
  for (const e of raw) {
    if (
      e &&
      typeof e === "object" &&
      typeof (e as Record<string, unknown>).b === "string" &&
      typeof (e as Record<string, unknown>).h === "string"
    ) {
      const rec = e as { b: string; h: string };
      try {
        parsed.push({ number: BigInt(rec.b), hash: rec.h });
      } catch {
        // A malformed entry is skipped rather than crashing the boot.
      }
    }
  }
  parsed.sort((a, b) => (a.number < b.number ? -1 : a.number > b.number ? 1 : 0));
  if (parsed.length) {
    committedHashes.set(chain, parsed.slice(-EVM_HASH_WINDOW));
    console.log(
      `[${chain}] restored ${parsed.length} committed block hash(es) from the cursor`
    );
  }
}

/**
 * Detect a reorg by re-reading the block the cursor last committed to and
 * comparing hashes. A mismatch means the chain we indexed no longer exists.
 *
 * THE CATCH IS NARROW ON PURPOSE. viem throws for every transport failure —
 * HttpRequestError on a 429 or 502, TimeoutError, RpcRequestError — and the
 * public BSC endpoint above is rate-limited. A bare `catch { return true }`
 * turns one 429 into a full mass reversal of every legitimate deposit above the
 * rewind floor. Only an actual missing block is a reorg signal; everything else
 * propagates to main()'s per-chain handler, which logs and retries next tick
 * without advancing OR rewinding the cursor.
 *
 * ── A MISSING BLOCK IS NOT ALWAYS A MISSING BLOCK ──
 * BUG THIS FIXES: `if (e instanceof BlockNotFoundError) return true` treated an
 * un-synced node as a reorg. viem raises BlockNotFoundError whenever
 * eth_getBlockByNumber returns null, and a node that has simply not reached
 * that height yet returns null. The cursor sits only `pending` blocks behind
 * head (5 on Base, 15 on BSC), so any backend a handful of blocks behind
 * "proved" a reorg. Two such polls in a row reversed every deposit above the
 * rewind floor — on BSC that reaches deposits already promoted to
 * USER_AVAILABLE, where a user who has spent one makes reverseDeposit throw by
 * contract and stalls the chain permanently. So: ask the node where its head
 * is. If its head is below the block it could not find, the node is behind and
 * the transport error is the truth; re-throw it and let the tick retry.
 */
async function detectEvmReorg(
  chain: SigmaChain,
  client: EvmClient,
  cursor: CursorRow
): Promise<boolean> {
  if (cursor.fresh || cursor.lastBlock === 0n || !cursor.lastBlockHash) {
    return false;
  }
  try {
    const block = await client.getBlock({ blockNumber: cursor.lastBlock });
    return block.hash !== cursor.lastBlockHash;
  } catch (e) {
    if (!(e instanceof BlockNotFoundError)) throw e;
    // cacheTime:0 — a cached head from earlier in this tick would defeat the
    // whole check.
    const head = await client.getBlockNumber({ cacheTime: 0 });
    if (head < cursor.lastBlock) {
      console.warn(
        `[${chain}] RPC has no block ${cursor.lastBlock} but its head is only ` +
          `${head} — the node is BEHIND, not reorged. Retrying next tick.`
      );
      throw e;
    }
    return true;
  }
}

/**
 * The deepest block we still hold a hash for that the chain agrees with.
 *
 * BUG THIS FIXES: the rewind was a fixed depth (REORG_REWIND) below the cursor,
 * with no check that the block it landed on was itself canonical — and it then
 * wrote `lastBlockHash = null`, which makes the next detectEvmReorg
 * short-circuit to false. So a reorg deeper than the fixed depth was reversed
 * and re-scanned only in its top slice; the deposits credited on the orphaned
 * fork BELOW the rewind floor were never reversed, never re-scanned, and became
 * spendable a minute later — money that exists on no chain, with no later poll
 * able to notice.
 *
 * Walking our own committed hashes newest-first and stopping at the first one
 * the chain confirms finds the ACTUAL fork point, however deep, bounded only by
 * how far back we remember. BlockNotFoundError while probing means that height
 * is gone too, so keep going deeper.
 */
async function deepestAgreeingAncestor(
  chain: SigmaChain,
  client: EvmClient,
  below: bigint
): Promise<CommittedHash | null> {
  const known = (committedHashes.get(chain) ?? []).filter(
    (h) => h.number < below
  );
  for (let i = known.length - 1; i >= 0; i--) {
    const candidate = known[i];
    try {
      const block = await client.getBlock({ blockNumber: candidate.number });
      if (block.hash === candidate.hash) return candidate;
    } catch (e) {
      if (e instanceof BlockNotFoundError) continue;
      throw e;
    }
  }
  return null;
}

/**
 * Reverse and rewind for a confirmed reorg. Returns false if the cursor moved
 * under us, in which case nothing further may run this tick.
 */
async function rewindForReorg(
  chain: SigmaChain,
  client: EvmClient,
  cursor: CursorRow
): Promise<boolean> {
  const ancestor = await deepestAgreeingAncestor(chain, client, cursor.lastBlock);

  let trustedBlock: bigint;
  let trustedHash: string | null;

  if (ancestor) {
    // PROVEN canonical: we re-read this exact height this tick and the chain
    // returned the hash we committed to.
    trustedBlock = ancestor.number;
    trustedHash = ancestor.hash;
    console.warn(
      `[${chain}] REORG confirmed at ${cursor.lastBlock}; deepest hash we and ` +
        `the chain still agree on is ${trustedBlock} — rewinding there.`
    );
  } else {
    // Nothing we remember is canonical any more: the fork is deeper than our
    // window (or we have just started and remember nothing). Rewind below
    // EVERYTHING we have committed to this run and shout — this is a reorg
    // deeper than the watcher can reason about.
    const known = committedHashes.get(chain) ?? [];
    const oldest = known[0]?.number ?? cursor.lastBlock;
    const floor = oldest < cursor.lastBlock ? oldest : cursor.lastBlock;
    trustedBlock = floor > REORG_REWIND[chain] ? floor - REORG_REWIND[chain] : 0n;
    trustedHash = null;
    console.error(
      `[${chain}] REORG at ${cursor.lastBlock} and NONE of the ${known.length} ` +
        `block hashes we remember is still canonical. Rewinding to ` +
        `${trustedBlock} (below everything we have committed to) and reversing ` +
        `above it. A reorg this deep needs operator review.`
    );
    committedHashes.delete(chain);
  }

  if (trustedHash === null) {
    // NEVER leave the stored hash null. That is what silently disarms
    // detectEvmReorg on the next poll — see deepestAgreeingAncestor. Resolved
    // BEFORE anything is reversed, so a read failure costs us nothing but a
    // tick: a reversal we cannot pair with a rewind is a stranded reversal.
    try {
      trustedHash = (await client.getBlock({ blockNumber: trustedBlock })).hash;
    } catch (e) {
      console.error(
        `[${chain}] rewind target ${trustedBlock} could not be read, so its ` +
          `hash cannot be stored. Nothing reversed, cursor untouched; the ` +
          `mismatch will still be there next tick.`,
        e
      );
      return false;
    }
  }

  await reverseFromBlock(chain, trustedBlock);

  await assertStillLeaderOrDie();
  const rewound = await advanceCursorCas(
    chainCursorKey(chain),
    cursor.lastBlock,
    trustedBlock,
    trustedHash
  );
  if (!rewound) {
    console.error(
      `[${chain}] cursor moved under us during a reorg rewind (expected ` +
        `${cursor.lastBlock}). Reversals are posted but the rewind did not ` +
        `land — check for a second watcher IMMEDIATELY.`
    );
    return false;
  }
  rememberCommittedHash(chain, trustedBlock, trustedHash);
  return true;
}

/**
 * Reverse every credited deposit STRICTLY ABOVE `trustedBlock` on this chain.
 *
 * Entries are never deleted: reverseDeposit posts compensating transfers, and
 * the re-scan that follows re-credits anything that survived the reorg under a
 * FRESH idempotency key (naturalKey#attempt+1). That pairing is what makes a
 * reorg non-destructive — see the header of src/lib/ledger/deposits.ts.
 *
 * THE PREDICATE IS EXCLUSIVE AND THAT IS THE WHOLE POINT. It used to be `>=`
 * while the re-scan restarted at `cursor.lastBlock + 1` — so the block at the
 * rewind floor was reversed and then never re-observed, and any deposit mined
 * in it was destroyed even though it was hundreds of blocks deep and entirely
 * canonical. The reversed set is now `(trustedBlock, ∞)` and the re-scanned set
 * is `[trustedBlock + 1, ∞)`: the same set, by construction. Do not change one
 * of these two without changing the other.
 *
 * ── EVERY ROW IS ATTEMPTED; A FAILED CLAWBACK STILL STOPS THE TICK ──
 * These are two separate rules and the file used to get the first one wrong.
 *
 * 1. One un-clawable deposit used to abort the sweep at whatever position the
 *    planner happened to return it in, leaving every later orphaned deposit
 *    credited — and, if already promoted, spendable — so the shortfall GREW
 *    with each retry. Each row is now isolated: the already-spent case is
 *    logged with its naturalKey and the sweep continues.
 *
 * 2. If ANY row could not be reversed this function still throws, so
 *    rewindForReorg never reaches its cursor write. That is deliberate and it
 *    is the cheap direction: the cursor is FROZEN, not advanced, so the chain
 *    stops crediting and promoting until an operator settles the shortfall and
 *    every deposit in the gap is scanned once it moves. Nothing is lost, only
 *    delayed. (Long stalls can outrun a public RPC's log retention — that is
 *    the reason to treat the error log as a page, not a reason to continue.)
 *
 *    ⚠️ DO NOT "FIX" THIS INTO A CONTINUE. postTransfer writes NOTHING when it
 *    refuses (see PostResult.insufficient_funds), so an un-clawed deposit is
 *    still POSTED, and `index` is viem's block-scoped `log.logIndex` — a
 *    reorged tx re-mined at a different position re-scans under a DIFFERENT
 *    naturalKey and gets credited a SECOND time, doubling the loss for the one
 *    user who is already short. The stall costs a wait; rewinding costs money.
 *
 * Only DepositReversalShortfallError is isolated. Every other error — a dropped
 * connection, a serialization failure — is transient and propagates untouched,
 * because retrying those DOES work and swallowing one would let the cursor
 * write claim a reorg was handled when rows are still un-reversed.
 */
async function reverseFromBlock(chain: SigmaChain, trustedBlock: bigint) {
  const prefix = `dep:${caip2For(chain)}:%`;
  const rows = await prisma.$queryRaw<
    Array<{ metadata: Record<string, unknown> }>
  >`
    SELECT "metadata"
      FROM "LedgerTransfer"
     WHERE "kind" = 'DEPOSIT_PENDING'
       AND "status" = 'POSTED'
       AND "naturalKey" LIKE ${prefix}
       AND ("metadata"->>'blockNumber')::numeric > ${trustedBlock.toString()}::numeric;`;

  let unclawable = 0;
  for (const r of rows) {
    const m = r.metadata;
    // Only chain/txId/index are needed — the compensating entries are mirrored
    // from the original transfer. An earlier version looked up a userId via
    // metadata->>'to', a field creditDepositPending never writes; it always
    // resolved to null and was never used anyway.
    try {
      await reverseDeposit(
        { chain, txId: String(m.txId), index: Number(m.index) },
        `reorg on ${chain} above block ${trustedBlock}`
      );
    } catch (e) {
      // ONLY the already-spent case is isolated — see rule 2 in the docblock.
      if (!(e instanceof DepositReversalShortfallError)) throw e;
      unclawable++;
      console.error(
        `[${chain}] reorg: CANNOT claw back ${e.naturalKey} — the funds are ` +
          `already spent (account ${e.accountId}). Continuing the sweep so one ` +
          `un-clawable deposit does not leave the others credited too. This is ` +
          `a REAL SHORTFALL: the credit is still POSTED, the custody ` +
          `reconciler will report ledger above on-chain for ${chain}, and it ` +
          `needs manual settlement.`
      );
    }
  }
  if (rows.length) {
    console.warn(
      `[${chain}] reorg: reversed ${rows.length - unclawable} of ` +
        `${rows.length} deposit(s)`
    );
  }
  if (unclawable > 0) {
    // Deliberate: the cursor must not be rewound while any orphaned deposit is
    // still credited. This chain stops crediting and promoting until a human
    // settles it — a wait, not a loss. See rule 2 in the docblock.
    throw new Error(
      `[${chain}] reorg above block ${trustedBlock}: ${unclawable} deposit(s) ` +
        `could not be clawed back because the funds are already spent. The ` +
        `cursor is NOT being rewound, so this chain will retry every tick and ` +
        `credit nothing new until the shortfall is settled by hand.`
    );
  }
}

/**
 * One eth_getLogs call, filtered by RECIPIENT as well as by token and event.
 *
 * BUG THIS FIXES: the filter was address+event only, so the node returned EVERY
 * USDC Transfer on the chain in the window — on Base that is a token doing over
 * a million transfers a day. A 2000-block window after any downtime therefore
 * asked for tens of thousands of logs; the RPC answers "query returned more
 * than 10000 results", pollEvm throws, the cursor never advances, and the same
 * oversized window is retried every 12 seconds FOREVER. No deposit on that
 * chain is ever credited again, and the only symptom is a repeating
 * console.error. (When the RPC did serve it, the loop then issued one
 * `wallet.findUnique` per log against the pooled DATABASE_URL.)
 *
 * `args.to` maps onto the indexed `to` topic, so the NODE does the filtering
 * and the result set is proportional to our deposits, not to USDC's volume.
 */
async function getTransferLogsPage(
  client: EvmClient,
  token: Address,
  recipients: Address[],
  from: bigint,
  to: bigint
) {
  return client.getLogs({
    address: token,
    event: TRANSFER_EVENT,
    args: { to: recipients },
    fromBlock: from,
    toBlock: to,
  });
}

type TransferLog = Awaited<ReturnType<typeof getTransferLogsPage>>[number];

/**
 * Does this error mean "your query was too big", as opposed to a real failure?
 *
 * Providers phrase it differently and none of them use a standard code, so this
 * is deliberately a broad match on the phrasings actually seen from Base, BSC
 * and the common hosted providers. A false positive costs one halved retry; a
 * false negative just propagates the error as before.
 */
function isQueryTooLarge(e: unknown): boolean {
  const parts: string[] = [];
  if (e instanceof Error) parts.push(e.message);
  const details = (e as { details?: unknown } | null)?.details;
  if (typeof details === "string") parts.push(details);
  const text = parts.join(" ");
  return /more than \d+ results|too many results|response size|exceed|too large|too wide|limit exceeded|query timeout|block range/i.test(
    text
  );
}

/**
 * Fetch the window's transfer logs, halving the window if the RPC refuses it.
 *
 * Returns the block we actually reached — the caller must checkpoint to THAT,
 * not to the block it asked for, or the halved-away tail is skipped forever.
 */
async function fetchTransferLogsAdaptive(
  chain: SigmaChain,
  client: EvmClient,
  token: Address,
  recipients: Address[],
  from: bigint,
  requestedTo: bigint
): Promise<{ logs: TransferLog[]; to: bigint }> {
  let to = requestedTo;
  for (;;) {
    try {
      const logs: TransferLog[] = [];
      // Batched because a topic OR-list has a provider-specific length cap.
      for (const batch of chunk(recipients, EVM_ADDRESS_FILTER_BATCH)) {
        logs.push(...(await getTransferLogsPage(client, token, batch, from, to)));
      }
      return { logs, to };
    } catch (e) {
      if (to <= from || !isQueryTooLarge(e)) throw e;
      const span = to - from + 1n;
      const halved = from + span / 2n - 1n;
      to = halved < from ? from : halved;
      console.warn(
        `[${chain}] RPC refused a ${span}-block getLogs window; retrying ` +
          `${from}..${to} and checkpointing only that far.`
      );
    }
  }
}

async function pollEvm(chain: SigmaChain, client: EvmClient) {
  const asset = assetFor(chain);
  const conf = CONFIRMATIONS[chain];
  let cursor = await readCursorRow(chainCursorKey(chain));

  // BUG THIS FIXES: reorgStrikes was only ever reset in the `else` branch, so a
  // THROWN detection left the counter untouched. A lagging node (strike 1), a
  // rate-limited poll (throw — counter frozen at 1) and another lagging node
  // (strike 2) then reached the mass reversal without two CONSECUTIVE polls
  // ever having agreed, which on a public endpoint is a matter of hours. A
  // failed observation is not corroboration: it resets.
  let mismatch = false;
  try {
    mismatch = await detectEvmReorg(chain, client, cursor);
  } catch (e) {
    reorgStrikes.set(chain, 0);
    throw e;
  }

  if (mismatch) {
    const strikes = (reorgStrikes.get(chain) ?? 0) + 1;
    reorgStrikes.set(chain, strikes);
    if (strikes < REORG_CONFIRM_POLLS) {
      console.warn(
        `[${chain}] hash mismatch at ${cursor.lastBlock} (${strikes}/` +
          `${REORG_CONFIRM_POLLS}) — waiting for it to reproduce before ` +
          `reversing anything.`
      );
      return;
    }
    // Everything strictly above the rewind target is reversed; the next scan
    // starts at target + 1. Same set, by construction — see reverseFromBlock.
    if (!(await rewindForReorg(chain, client, cursor))) return;
    reorgStrikes.set(chain, 0);
    cursor = await readCursorRow(chainCursorKey(chain));
  } else {
    reorgStrikes.set(chain, 0);
  }

  const head = await client.getBlockNumber({ cacheTime: 0 });
  const safeHead = head > conf.pending ? head - conf.pending : 0n;
  if (safeHead === 0n) return;
  if (!cursor.fresh && safeHead <= cursor.lastBlock) {
    await promoteFinalizedEvm(chain, client, head);
    return;
  }

  // Bounded window: an RPC will refuse an unbounded getLogs range, and a
  // cold start would otherwise ask for millions of blocks in one call.
  //
  // `fresh` — no stored row — is what selects the cold-start lookback, NOT
  // `lastBlock === 0n`. Those are different states: a reorg rewind on a short
  // chain can legitimately WRITE 0, and treating that as a cold start would
  // jump the scan forward to safeHead - 1000 and skip every block that had just
  // been reversed, which is the same hole the rewind off-by-one used to open.
  //
  // ⚠️ THE COLD-START WINDOW CREDITS PRE-REGISTRATION HISTORY, AND THE SOLANA
  // DRIVER REFUSES TO DO THAT. On a fresh cursor the scan starts 1,000 blocks
  // behind the safe head and the loop below posts every watched-address
  // transfer in it — including transfers received before that wallet was
  // linked, to an address the user still controls and can empty. That is the
  // money-fabrication shape pollSolanaWallet's cold start exists to block. The
  // asymmetry is real; do not re-read that block's "only ever scans forward"
  // line as covering this one.
  //
  // IT IS KEPT DELIBERATELY, because on EVM the cursor is CHAIN-level, not
  // per-address: `fresh` means "this chain has never been scanned" — which is
  // ALSO the state a lost or restored-without-it ChainCursor row leaves behind.
  // Narrowing the window to zero would turn cursor loss into "every deposit in
  // the gap silently uncredited", the exact failure the file header says the
  // Postgres cursor exists to prevent. What bounds the exposure: it can fire on
  // at most ONE tick per chain lifetime, spans ~1,000 blocks (~33min Base,
  // ~50min BSC, ~3.3h Ethereum), and only reaches wallets already in the Wallet
  // table at that instant. The warning below makes that tick auditable instead
  // of silent. Closing it properly means filtering each log against its
  // wallet's link time, which needs block timestamps — a real change, not a
  // comment.
  const from = cursor.fresh
    ? safeHead > EVM_COLD_START_LOOKBACK
      ? safeHead - EVM_COLD_START_LOOKBACK
      : 0n
    : cursor.lastBlock + 1n;
  if (cursor.fresh) {
    console.warn(
      `[${chain}] ⚠️ COLD START — no ChainCursor row. Scanning ${from}..${safeHead} ` +
        `and CREDITING everything found for a watched address. Any transfer in ` +
        `that window predating its wallet's link is a pre-registration credit ` +
        `(funds Sigma does not custody). Audit this tick against Wallet.createdAt ` +
        `before trusting the balances it produces.`
    );
  }
  const requestedTo =
    safeHead - from > EVM_MAX_LOG_RANGE ? from + EVM_MAX_LOG_RANGE : safeHead;
  if (requestedTo < from) return;

  // One query per tick, not one per log. See watchedEvmAddresses.
  const watched = await watchedEvmAddresses(chain);
  let to = requestedTo;

  if (watched.size > 0) {
    const recipients = [...watched.keys()].map((a) => getAddress(a));
    const fetched = await fetchTransferLogsAdaptive(
      chain,
      client,
      getAddress(asset.address),
      recipients,
      from,
      requestedTo
    );
    to = fetched.to;

    for (const log of fetched.logs) {
      const to_ = log.args.to as Address | undefined;
      const value = log.args.value as bigint | undefined;
      if (!to_ || value === undefined || log.logIndex === null) continue;

      // The topic filter already restricted the node's answer to these
      // recipients; this is the in-memory confirmation of that, and the only
      // place the userId comes from on the observe path.
      const userId = watched.get(to_.toLowerCase());
      if (!userId) continue; // not a Sigma deposit address

      const obs: DepositObservation = {
        chain,
        userId,
        txId: log.transactionHash,
        index: log.logIndex,
        rawAmount: value,
        blockNumber: log.blockNumber,
      };

      const res = await creditDepositPending(obs);
      if (res.status === "credited") {
        console.log(
          `[${chain}] +${res.microUsd} µUSD -> ${userId} (${log.transactionHash}:${log.logIndex})`
        );
      }
    }
  }
  // watched.size === 0: no deposit address exists on this chain, so no log in
  // the window can be a deposit. The cursor still advances — stalling it would
  // build a backlog that the first wallet to appear would have to wade through.

  const toBlock = await client.getBlock({ blockNumber: to });
  await assertStillLeaderOrDie();
  const advanced = await advanceCursorCas(
    chainCursorKey(chain),
    cursor.fresh ? null : cursor.lastBlock,
    to,
    toBlock.hash
  );
  if (!advanced) {
    // Someone else moved the cursor while we were scanning. Everything we
    // credited is idempotent, so nothing is lost — but we must not overwrite
    // their position, and we must not run the promote pass on a view of the
    // world we no longer own.
    console.error(
      `[${chain}] cursor moved under us (expected ${cursor.lastBlock}); ` +
        `skipping this tick's cursor write. Check for a second watcher.`
    );
    return;
  }
  rememberCommittedHash(chain, to, toBlock.hash);

  await promoteFinalizedEvm(chain, client, head);
}

/**
 * The deepest block we are willing to call final on this chain.
 *
 * Combines the chain's OWN finality marker with the configured depth and takes
 * whichever is more conservative, because neither alone is right everywhere:
 *
 *  • On Base the tag is far stricter than the depth (L1 finality is ~12.8
 *    minutes ≈ 384 L2 blocks; `final: 60n` is two minutes). Promoting on depth
 *    alone hands the user spendable money ~11 minutes before the L1 batch
 *    containing it can be considered final.
 *  • On BSC the tag is far LOOSER than the depth (fast finality is a couple of
 *    blocks; we deliberately want 30 because BSC has produced multi-block
 *    reorgs). Letting the tag replace the depth would quietly undo that choice.
 *
 * A FAILURE IS NOT A DOWNGRADE. Once the tag has worked on a chain, a later
 * failure is the transport talking, and quietly falling back to the depth gate
 * would promote Base deposits on a two-minute timer the moment the RPC returned
 * one 429 — the same "treat a transient error as a fact about the chain"
 * mistake that used to turn a rate-limit into a mass reversal. We skip the
 * promote pass for that tick instead; nothing is lost by promoting 12s later.
 *
 * Returns null when nothing is final yet, or when the gate cannot be trusted
 * this tick.
 */
async function finalizedHeadFor(
  chain: SigmaChain,
  client: EvmClient,
  head: bigint
): Promise<bigint | null> {
  const conf = CONFIRMATIONS[chain];
  const byDepth = head > conf.final ? head - conf.final : 0n;

  let byTag: bigint | null = null;
  try {
    const finalized = await client.getBlock({ blockTag: "finalized" });
    const n: bigint | null = finalized.number;
    if (n !== null) {
      byTag = n;
      finalizedTagSupported.set(chain, true);
    }
  } catch (e) {
    if (finalizedTagSupported.get(chain) === true) {
      console.warn(
        `[${chain}] blockTag:"finalized" failed but has worked before — ` +
          `holding promotion this tick rather than falling back to a shallower ` +
          `gate:`,
        e
      );
      return null;
    }
    // Genuinely unsupported (some RPCs and proxies 400 on the tag). Fall back
    // to the depth gate, and say so once rather than every 12 seconds.
    if (!finalizedTagSupported.has(chain)) {
      finalizedTagSupported.set(chain, false);
      console.warn(
        `[${chain}] RPC does not serve blockTag:"finalized" — falling back to ` +
          `a ${conf.final}-block depth gate, which does NOT track L1 finality. ` +
          `Point *_RPC_URL at an endpoint that supports it.`
      );
    }
  }

  const gate = byTag === null ? byDepth : byTag < byDepth ? byTag : byDepth;
  return gate > 0n ? gate : null;
}

/** Promote deposits that have passed the finality gate. */
async function promoteFinalizedEvm(
  chain: SigmaChain,
  client: EvmClient,
  head: bigint
) {
  // ── DORMANT CIRCUIT BREAKER, NOT A LIVE SKIP ──
  // isFastWithdraw() returns true for EVERY chain today, so this returns for
  // none of them and Robinhood is promoted like the rest. It is kept because
  // it is the other half of that one-line breaker: if DLN fills start failing
  // on a chain and isFastWithdraw is flipped back to false for it, this stops
  // the promote pass immediately.
  //
  // Why the guard has to exist at all when it does fire: without it,
  // finalizeDeposit would be called on every deposit on that chain, on every
  // poll, each returning `held` without posting a `fin:` transfer — so the
  // NOT EXISTS filter never shrinks the queue and the batch fills with rows
  // that can never leave it.
  //
  // ⚠️ The comment here previously asserted Robinhood deposits "are credited
  // and HELD in USER_PENDING forever". They are not, and have not been since
  // isFastWithdraw was corrected — see assets.ts.
  if (!isFastWithdraw(chain)) return;

  const gate = await finalizedHeadFor(chain, client, head);
  if (gate === null) return;

  const rows = await selectUnpromoted(chain, gate);
  for (const row of rows) {
    if (!row.userId) continue;
    await promoteOne(chain, row);
  }
}

/* ──────────────────────────── Solana driver ────────────────────────────── */

/**
 * Solana deposits.
 *
 * SPL transfers are INNER instructions and do not appear as a cheaply
 * filterable top-level instruction, and `logMessages` is truncated on large
 * transactions. So we do not parse logs: we diff `preTokenBalances` against
 * `postTokenBalances`, which the RPC returns structured, with owner, mint and
 * exact amounts. That is the only source that is both complete and unambiguous.
 *
 * ── WATCH THE ATA, NOT THE OWNER ──
 * USDC does not land on the wallet's owner pubkey; it lands in that owner's
 * Associated Token Account. A plain spl-token Transfer's account keys are
 * [source ATA, destination ATA, authority] — the destination's OWNER appears
 * nowhere in the transaction. getSignaturesForAddress indexes by account key,
 * so calling it on the owner address does not return those transfers at all.
 * (It appears to work in a fresh-wallet test only because the first deposit
 * usually creates the ATA, and createAssociatedTokenAccount DOES list the
 * owner — then every returning depositor silently goes missing.) We derive the
 * ATA and watch that; the `p.owner === address` check below stays as a
 * correctness assertion on the decoded balance.
 *
 * ── KNOWN CEILING ──
 * This is still one getSignaturesForAddress call per wallet per tick. With a
 * per-address checkpoint an idle wallet costs exactly that one (empty) call and
 * nothing else, which is what makes the polling shape survivable at all — but
 * it does not scale past a few thousand wallets on a 12s tick. The structural
 * answer is a subscription or webhook keyed on the mint (onLogs / Helius /
 * Yellowstone) rather than fan-out polling. Deliberately not attempted here:
 * that is an infrastructure change, not a bug fix.
 */
async function pollSolana(connection: Connection) {
  const chain: SigmaChain = "solana";
  const asset = assetFor(chain);
  const mintKey = new PublicKey(asset.address);

  // Stable order. findMany without orderBy can return rows in a different
  // sequence between polls, which mattered enormously when a single global
  // cursor belonged to "whichever wallet came back first".
  // LEDGER_WALLET_WHERE: linked (EXTERNAL) wallets are never polled for
  // deposits. See watchedEvmAddresses and src/lib/wallets/custody.ts.
  const watched = await prisma.wallet.findMany({
    where: { ...LEDGER_WALLET_WHERE, caip2: caip2For(chain) },
    select: { address: true, userId: true },
    orderBy: { createdAt: "asc" },
  });
  if (watched.length === 0) return;

  for (const w of watched) {
    try {
      await pollSolanaWallet(connection, mintKey, asset.address, w.address, w.userId);
    } catch (e) {
      // One unreachable address must not stop the other wallets from being
      // scanned, and must not stop the promote pass from running.
      console.error(`[solana] scan failed for ${w.address}:`, e);
    }
  }

  await promoteFinalizedSolana(connection);
}

async function pollSolanaWallet(
  connection: Connection,
  mintKey: PublicKey,
  mint: string,
  address: string,
  userId: string
) {
  let ata: PublicKey;
  try {
    // allowOwnerOffCurve = true: a Sigma deposit address may be a PDA-backed
    // wallet, and the strict form throws on those.
    ata = getAssociatedTokenAddressSync(mintKey, new PublicKey(address), true);
  } catch (e) {
    console.error(`[solana] cannot derive USDC ATA for ${address}:`, e);
    return;
  }

  const key = solanaAddressCursorKey(address);
  const cursor = await readCursorRow(key);
  const until = cursor.lastBlockHash ?? undefined;

  const page = await collectNewSignatures(connection, ata, until, address);

  // STAMPED HERE, AFTER THE CHAIN ANSWERED AND BEFORE THE EARLY RETURN.
  //
  // Placement is the whole design. After, so a throwing or hanging RPC does
  // NOT get recorded as a healthy check — a failed query must look failed.
  // Before the empty-page return, so "asked, nothing there" is recorded at
  // all; that is the case that used to leave no trace and made a quiet
  // address indistinguishable from a dead driver.
  const stamped = await touchCursorChecked(key);

  // This stamp is what DISARMS the cold-start guard below — it creates the
  // ChainCursor row, which is what makes `cursor.fresh` false on the next poll.
  // If it failed, this address stays "fresh", and its next non-empty page —
  // possibly the user's first real deposit — gets checkpointed past uncredited.
  // Say it here, on the poll where the hole opens, rather than later when the
  // money has already been skipped with no trace. Crediting is deliberately NOT
  // gated on this; see touchCursorChecked for why.
  if (!stamped && cursor.fresh) {
    console.error(
      `[solana] ${address}: cold-start guard is STILL ARMED — the ChainCursor ` +
        `row was not created this poll. The next non-empty page for this ` +
        `address will be checkpointed without crediting. Re-check once the ` +
        `database recovers, and recover any missed deposit with ` +
        `scripts/recover-skipped-deposits.ts.`
    );
  }

  if (page.length === 0) return;

  // ── COLD START: CHECKPOINT FORWARD, CREDIT NOTHING ──
  //
  // No cursor row means this wallet was linked just now. Its ATA may already
  // hold years of USDC history that has nothing to do with Sigma, and crediting
  // that history was a live MONEY-FABRICATION path: an authenticated user could
  // link any unclaimed Solana address holding USDC and be credited its entire
  // inbound past as spendable balance — funds Sigma never custodied. The link
  // route now derives addresses from a Privy-signed token, which removes the
  // "any address" half; this removes the payoff entirely.
  //
  // The EVM driver has never had a per-address backfill. It is NOT, however,
  // forward-only, and reading this line as though it were is how the asymmetry
  // stayed invisible: on a fresh CHAIN cursor, pollEvm scans
  // EVM_COLD_START_LOOKBACK (1,000) blocks BACK from the safe head and credits
  // every watched-address transfer it finds there, pre-registration ones
  // included. The two drivers genuinely disagree on this question. See the
  // cold-start note in pollEvm for what bounds that window and why it is kept.
  // Solana is the strict one, and this branch is what makes it strict.
  //
  // Deposits therefore count from REGISTRATION, not from genesis. A user who
  // funded the address before linking it must send a new transfer. That is the
  // correct trade: the alternative credits money we do not hold.
  //
  // ⚠️ THE PREDICATE IS `cursor.fresh`, NOT `!until`, AND THE DIFFERENCE IS A
  // LOST DEPOSIT. `!until` asks "have we ever checkpointed a SIGNATURE" —
  // which is not the same question as "is this the first look at this
  // address".
  //
  // A newly linked Privy wallet has no USDC ATA at all, so
  // getSignaturesForAddress returns [] on every poll and lastBlockHash stays
  // NULL. When the user's FIRST real deposit finally lands, `until` is still
  // undefined, this branch fires, and their money is checkpointed past as
  // "pre-registration history" — logged as skipped, never credited, no
  // LedgerTransfer row. The ledger reads $0 while the USDC sits in the ATA,
  // and checkCustody reports it only as a benign surplus WARN. Only the SECOND
  // deposit a wallet ever receives was credited.
  //
  // `fresh` is true only when there is no ChainCursor row, and
  // touchCursorChecked above INSERTs one on the first look — before the
  // empty-page return, deliberately — so `fresh` is true on exactly one poll
  // per address. That makes this branch mean what its comment always claimed.
  //
  // ⚠️ "EXACTLY ONE POLL" HOLDS ONLY IF THAT INSERT SUCCEEDS, and
  // touchCursorChecked swallows its failure by design. A DB blip on the one
  // poll where an address is first seen with an empty ATA leaves no row, so
  // `fresh` is still true on the next poll — and if the user's FIRST deposit
  // has landed by then, this branch checkpoints past it without crediting: the
  // very bug the fresh/until rework was written to eliminate, re-opened for one
  // address. The stamp's outcome is now logged at the call site so that window
  // is visible instead of silent. The guard is deliberately not gated on the
  // stamp — a permanently failing stamp would otherwise stop crediting every
  // Solana deposit — and recover-skipped-deposits.ts exists for exactly this.
  //
  // No history is re-opened by the change: the only way to reach a later poll
  // with `until` still undefined is an address whose ATA had NO signatures at
  // registration, so its entire history IS post-registration. An address that
  // did carry history had a non-empty page on its first look and was
  // checkpointed here, exactly as before. And touchCursorChecked runs AFTER
  // the chain answers, so a throwing RPC never creates the row and never
  // consumes the one fresh poll.
  if (cursor.fresh) {
    const newest = page[0];
    // Leadership re-checked immediately before the write, like the two EVM
    // cursor writes. The docblock on assertStillLeaderOrDie says "every cursor
    // write is now immediately preceded by this check"; these two Solana writes
    // were not, and Solana is the home chain that funds every cross-chain
    // intent. A tick draining a backlog runs for minutes, so the session can
    // drop mid-tick and a demoted process would otherwise still move the cursor.
    await assertStillLeaderOrDie();
    await writeCursorRow(key, BigInt(newest.slot), newest.signature);
    console.log(
      `[solana] ${address}: cold start — checkpointed at ${newest.signature} ` +
        `without crediting ${page.length} pre-registration signature(s)`
    );
    return;
  }

  // OLDEST FIRST, AND CHECKPOINT ONLY WHAT WE ACTUALLY PROCESSED.
  //
  // The old code advanced the cursor from a SECOND, later getSignaturesForAddress
  // call issued after the processing loop had finished. Anything that confirmed
  // in the gap between the two fetches became the checkpoint without ever being
  // processed — and the next poll then `break`ed on it, so it was never
  // processed on any later poll either. A deposit received on chain, credited
  // nowhere, forever. The checkpoint is now written per signature, immediately
  // after that signature's work is done, so it can never run ahead of the work.
  //
  // Errored signatures are checkpointed too, not skipped: an unprocessable
  // sentinel at the head of the list is a sentinel that never matches.
  for (let i = page.length - 1; i >= 0; i--) {
    const s = page[i];
    if (!s.err) {
      const outcome = await creditSolanaSignature(
        connection,
        mint,
        address,
        userId,
        s,
        ata.toBase58()
      );
      // ── DO NOT CHECKPOINT PAST A SIGNATURE WE COULD NOT READ ──
      //
      // getSignaturesForAddress and getTransaction can hit different backends
      // behind one load-balanced endpoint. The second can be a slot behind and
      // return null for a transaction the first just listed. Treating that as
      // "nothing for us" and checkpointing meant the next poll sent
      // `until = <this signature>`, so the RPC never returned it again: a real
      // deposit, credited nowhere, forever, with no error and no alarm.
      //
      // STOP the pass instead. We process oldest-first, so leaving the cursor
      // where it is means the next poll re-reads from the same point and
      // retries this signature. Continuing to newer ones would checkpoint past
      // this gap, which is the bug.
      if (outcome === "rpc-unavailable") {
        console.warn(
          `[solana] ${address}: getTransaction returned null for ${s.signature}; ` +
            `pausing this address until the next poll rather than checkpointing past it`
        );
        return;
      }
    }
    // Same rule as the cold-start checkpoint above: prove leadership, then move
    // the cursor. This one advances once per credited signature.
    await assertStillLeaderOrDie();
    await writeCursorRow(key, BigInt(s.slot), s.signature);
  }
}

/**
 * Every signature on `address` newer than `until`, newest-first.
 *
 * Pages with getSignaturesForAddress' own `until` option instead of a fixed
 * 25-signature window. The old fixed window was the entire memory of the
 * scanner: an address that received more transfers than that between two polls
 * lost the oldest ones permanently, because nothing ever reached back for them.
 *
 * A short page means the RPC reached `until` (or the end of history), so there
 * is no gap. Exhausting the page cap WITHOUT reaching `until` means there IS a
 * gap between the checkpoint and the oldest page we hold — pages are fetched
 * newest-first, so processing what we have and saving the newest signature
 * would jump the checkpoint over that gap and lose everything inside it. We
 * throw instead: nothing is written, nothing is lost, and the operator gets a
 * message naming the address.
 */
async function collectNewSignatures(
  connection: Connection,
  address: PublicKey,
  until: string | undefined,
  label: string
): Promise<ConfirmedSignatureInfo[]> {
  const out: ConfirmedSignatureInfo[] = [];
  const maxPages = until ? SOLANA_MAX_PAGES : SOLANA_COLD_START_PAGES;
  let before: string | undefined;

  for (let page = 0; page < maxPages; page++) {
    const opts: SignaturesForAddressOptions = { limit: SOLANA_PAGE_SIZE };
    if (before) opts.before = before;
    if (until) opts.until = until;

    const sigs = await connection.getSignaturesForAddress(address, opts, "confirmed");
    out.push(...sigs);
    if (sigs.length < SOLANA_PAGE_SIZE) return out;
    before = sigs[sigs.length - 1]?.signature;
    if (!before) return out;
  }

  if (until) {
    throw new Error(
      `[solana] ${label}: more than ${maxPages * SOLANA_PAGE_SIZE} signatures ` +
        `since the last checkpoint. Refusing to checkpoint over the gap — ` +
        `raise SOLANA_MAX_PAGES or investigate the backlog.`
    );
  }
  // Cold start: bounded on purpose. History older than this is not back-filled.
  console.warn(
    `[solana] ${label}: first scan capped at ${maxPages * SOLANA_PAGE_SIZE} ` +
      `signatures; older history is not back-filled.`
  );
  return out;
}

async function creditSolanaSignature(
  connection: Connection,
  mint: string,
  address: string,
  userId: string,
  s: ConfirmedSignatureInfo,
  /** The owner's ASSOCIATED token account — the only account we credit. */
  ataAddress: string
): Promise<"processed" | "rpc-unavailable"> {
  const tx = await connection.getTransaction(s.signature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });
  // `null` means the RPC could not serve it (a lagging backend), which is NOT
  // the same as "processed, nothing owed". The caller must not checkpoint past
  // it. `tx.meta.err` IS a real, terminal outcome and is safe to skip.
  if (tx === null || !tx.meta) return "rpc-unavailable";
  if (tx.meta.err) return "processed";

  const pre = tx.meta.preTokenBalances ?? [];
  const post = tx.meta.postTokenBalances ?? [];

  for (const p of post) {
    if (p.mint !== mint) continue;
    if (p.owner === undefined) {
      // The RPC has returned `owner` since 1.9; without it we cannot attribute
      // the balance and must not guess.
      console.warn(
        `[solana] ${s.signature}: token balance with no owner field — skipped`
      );
      continue;
    }
    if (p.owner !== address) continue;

    // ── AND IT MUST BE THE ATA, NOT MERELY AN ACCOUNT THIS OWNER CONTROLS ──
    // Owner identity alone credited ANY token account the wallet owns, but the
    // two systems that answer for that money read only the ATA: custodyReader
    // derives getAssociatedTokenAddressSync and reads that one account, and the
    // withdrawal builder spends from exactly that ATA. A deposit swept into a
    // secondary token account was therefore credited as dollars the platform
    // can neither see in custody nor move on a withdrawal — a permanent
    // shortfall in the reconciler, and a balance the user can spend elsewhere.
    // The signature is discovered by scanning the ATA's history, so a
    // transaction only has to TOUCH the ATA to get here; the balance that
    // changed need not be the account that was scanned.
    //
    // Failure direction, chosen deliberately: if the account keys cannot be
    // resolved we CREDIT anyway and shout, because failing to credit a real
    // deposit is money the user sent and cannot see, which is worse than the
    // asymmetry this check exists to close.
    let creditedAccount: string | null = null;
    try {
      creditedAccount =
        tx.transaction.message
          .getAccountKeys({ accountKeysFromLookups: tx.meta.loadedAddresses })
          .get(p.accountIndex)
          ?.toBase58() ?? null;
    } catch (e) {
      console.warn(
        `[solana] ${s.signature}: cannot resolve account keys to check the ` +
          `ATA; crediting on owner match alone`, e
      );
    }
    if (creditedAccount !== null && creditedAccount !== ataAddress) {
      console.warn(
        `[solana] ${s.signature}: +${
          BigInt(p.uiTokenAmount.amount) -
          BigInt(pre.find((b) => b.accountIndex === p.accountIndex)?.uiTokenAmount.amount ?? "0")
        } raw landed in ${creditedAccount}, which is owned by ${address} but is ` +
          `NOT its ATA (${ataAddress}). Not credited: custody cannot see it and ` +
          `a withdrawal cannot spend it. Move it to the ATA to have it credited.`
      );
      continue;
    }

    const before = pre.find((b) => b.accountIndex === p.accountIndex);
    const delta =
      BigInt(p.uiTokenAmount.amount) -
      BigInt(before?.uiTokenAmount.amount ?? "0");
    if (delta <= 0n) continue; // outbound or unchanged

    const res = await creditDepositPending({
      chain: "solana",
      userId,
      txId: s.signature,
      // accountIndex disambiguates several credits to the same owner in
      // one transaction. Reusing it as `index` keeps the natural key
      // unique per real transfer, exactly like DexSwap's eventIndex.
      index: p.accountIndex,
      rawAmount: delta,
      blockNumber: BigInt(s.slot),
    });
    if (res.status === "credited") {
      console.log(`[solana] +${res.microUsd} µUSD -> ${userId} (${s.signature})`);
    }
  }
  return "processed";
}

/**
 * Promote Solana deposits that the cluster has actually finalized.
 *
 * THIS PATH DID NOT EXIST, and Solana is the home chain and the funding base —
 * so no deposit anywhere in the system ever became spendable. `finalizeDeposit`
 * was called from exactly one site (the EVM promote pass), and
 * `CONFIRMATIONS.solana.final` was declared and read by nothing.
 *
 * The gate is the cluster's own answer, not slot arithmetic: candidates are
 * selected at or below `getSlot("finalized")` and then each signature's
 * `confirmationStatus` is checked directly. Slot depth is used only for the
 * second half of the job — deciding when a signature the RPC cannot find has
 * been gone long enough to count as a dropped slot rather than as a slow node.
 */
async function promoteFinalizedSolana(connection: Connection) {
  const chain: SigmaChain = "solana";
  const conf = CONFIRMATIONS[chain];

  const finalizedSlot = BigInt(await connection.getSlot("finalized"));
  if (finalizedSlot <= 0n) return;

  const rows = await selectUnpromoted(chain, finalizedSlot);
  if (rows.length === 0) return;

  for (const batch of chunk(rows, SOLANA_STATUS_BATCH)) {
    const sigs = batch.map((r) => String(r.metadata.txId));
    const statuses = await connection.getSignatureStatuses(sigs, {
      // The candidates are usually seconds old, but a promote pass resuming
      // after downtime can be looking at signatures the node has moved out of
      // its recent-status cache.
      searchTransactionHistory: true,
    });

    for (let i = 0; i < batch.length; i++) {
      const row = batch[i];
      const st = statuses.value[i];
      const slot = BigInt(String(row.metadata.blockNumber));

      if (st && st.err) {
        // We only ever credit successful transactions, so this is a real
        // inconsistency rather than a routine outcome. Do not reverse on it
        // silently — surface it.
        console.warn(
          `[solana] ${row.naturalKey} is credited but the cluster reports an ` +
            `error on that signature; needs operator review.`
        );
        continue;
      }
      if (st && st.confirmationStatus === "finalized") {
        await promoteOne(chain, row);
        continue;
      }

      // Not finalized (or not found). How long has it been that way?
      const depth = finalizedSlot > slot ? finalizedSlot - slot : 0n;
      if (depth < conf.final) continue; // still inside the normal finality lag

      if (st) {
        // Present but stuck below `finalized` well past the expected depth.
        console.warn(
          `[solana] ${row.naturalKey} still ${st.confirmationStatus ?? "unknown"} ` +
            `${depth} slots after its slot — not promoting.`
        );
        continue;
      }

      // ── A MISSING STATUS IS NEVER PROOF OF A DROP. ESCALATE, DO NOT REVERSE. ──
      //
      // An earlier version auto-reversed whenever the RPC returned no status
      // and `depth` sat between conf.final (32 slots) and the drop window
      // (100k slots ≈ 11 hours). That range is far wider than the evidence
      // supports: a node's signature-status cache covers only ~150-300 slots,
      // and `searchTransactionHistory: true` requires full-ledger or BigTable
      // access that many providers cap or ignore outright. So "not found" is
      // the NORMAL answer for anything more than a couple of minutes old.
      //
      // The concrete failure: restart the watcher for a 5-minute deploy. On the
      // first tick back, every deposit credited before the restart is ~750
      // slots old — past conf.final, inside the window — and the RPC returns
      // null for all of them. Every one would be reversed. These are finalized,
      // real, in-custody deposits.
      //
      // The asymmetry decides it. Wrongly reversing a finalized deposit
      // destroys money the user actually sent us, and the Solana path has no
      // cursor rewind to re-credit it (the checkpoint is already newer, so
      // `until` excludes it forever — there is no second chance). Wrongly
      // LEAVING a genuinely dropped deposit credited creates a phantom balance
      // that the custody reconciler is specifically built to catch, because
      // ledger custody will exceed the on-chain total for this chain.
      //
      // So: escalate, always. A dropped-before-rooted slot is rare; a
      // destroyed real deposit is unrecoverable. If auto-reversal is ever
      // reinstated it needs POSITIVE proof — the slot is below the finalized
      // root AND getBlock on that slot does not contain the signature — and it
      // must rewind the per-address cursor in the same transaction so the
      // re-scan can re-credit under `#attempt+1`.
      // Within the window a missing signature is at least PLAUSIBLY a real
      // drop, so it pages louder; beyond it, "the node pruned it" is the more
      // likely explanation and this is closer to routine noise. Neither
      // reverses anything — the distinction is purely how hard to shout.
      const escalate = depth <= SOLANA_DROP_WINDOW_SLOTS ? console.error : console.warn;
      escalate(
        `[solana] ${row.naturalKey} not found by the RPC ${depth} slots deep. ` +
          `NOT reversing — a missing status is not proof of a dropped slot ` +
          `(status caches are ~150-300 slots and searchTransactionHistory is ` +
          `often unavailable). If this is a genuine drop, the custody ` +
          `reconciler will show ledger custody above the on-chain total for ` +
          `Solana. Needs operator review.`
      );
      continue;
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

async function shutdown(code: number): Promise<never> {
  await releaseChainLocks();
  await prisma.$disconnect().catch(() => {});
  process.exit(code);
}

async function main() {
  // Founder 2026-08-28: Ethereum joins the credited set.
  //
  // ⚠️ HYPEREVM IS DELIBERATELY ABSENT, and that is not an oversight. Its
  // moneyEnabled is ON — balances, USD pricing, quotes and swaps on 999 are
  // real. But the public RPC caps filtered eth_getLogs at 1,000 blocks and
  // HyperEVM produces a block every 0.98s, so that window is ~16 MINUTES of
  // history. A deposit watcher that falls behind by more than that can never
  // catch up, and unlike a noisy failure this one credits nothing while
  // looking healthy. Add "hyperevm" here once HYPEREVM_RPC_URL points at a
  // paid archive endpoint and `npm run verify:money-ready -- hyperevm`
  // returns GO.
  //
  // Ethereum's own endpoint is still the public drpc fallback; it PASSED the
  // archive probe (4,750 logs at -50,000 blocks), which is why it is here and
  // 999 is not. The lag column in status.sh is the early warning either way.
  const enabled = (
    // Derived, not typed twice: CHAINS[c].depositsWatched is what the APP
    // believes about crediting (/api/positions/sell refuses a sell on a chain
    // whose proceeds nothing would credit), and this is the process that does
    // the crediting. Today this joins to exactly the literal it replaced,
    // "solana,base,bsc,robinhood,ethereum" — hyperevm is the only false.
    process.env.DEPOSIT_CHAINS ?? DEPOSIT_WATCHED_CHAINS.join(",")
  )
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean)
    // An unrecognised slug reaches CHAINS[chain].chainType and TypeErrors, so
    // it is dropped loudly here rather than crashing the watcher at boot.
    .filter((c): c is SigmaChain => {
      const ok = (SIGMA_CHAINS as readonly string[]).includes(c);
      if (!ok) console.error(`[watcher] ignoring unknown DEPOSIT_CHAINS entry: ${c}`);
      return ok;
    });

  console.log(`[watcher] chains: ${enabled.join(", ")}`);

  // ── DRIFT BETWEEN THE ENV LIST AND THE REGISTRY FLAG, SAID OUT LOUD ──
  // The flag and this env var are set in different files by different people,
  // and a mismatch is silent in both directions:
  //   • scanned but flag false  — the app keeps refusing sells there (a wait)
  //   • flag true but unscanned — deposits and sell proceeds credit NOWHERE
  // WARN, never refuse to start: refusing would take the other chains' deposit
  // crediting down over a one-line config disagreement, which is the direction
  // that costs money rather than time.
  for (const c of enabled) {
    if (!CHAINS[c].depositsWatched) {
      console.error(
        `[watcher] ⚠️ scanning ${c}, but CHAINS.${c}.depositsWatched is false — ` +
          `the app still refuses sells there. Flip it in src/lib/wallets/chains.ts.`
      );
    }
  }
  for (const c of DEPOSIT_WATCHED_CHAINS) {
    if (!enabled.includes(c)) {
      console.error(
        `[watcher] ⚠️ CHAINS.${c}.depositsWatched is true but ${c} is NOT in ` +
          `DEPOSIT_CHAINS — nothing will credit deposits or sell proceeds there.`
      );
    }
  }

  // ── CLUSTER CHECK FIRST, BEFORE THE LEASE ──
  // A watcher pointed at the wrong network must fail immediately, without
  // contending for the lease. Doing this after the election meant a
  // misconfigured process could win the lease, hold it for its TTL, and block
  // a correctly-configured one from taking over.
  const solanaEnabled = enabled.includes("solana");
  // Empty must mean unset — see watcherSolanaRpcUrl(). The `??` chain that used
  // to sit here accepted the supervisor's empty-string override and threw on
  // `new Connection("")`, crash-looping this watcher forever — with the
  // consequence that landed mainnet USDC deposits were never credited.
  const connection = solanaEnabled
    ? new Connection(watcherSolanaRpcUrl(), "confirmed")
    : null;
  if (connection) await assertSolanaCluster(connection);

  // One writer, full stop — a single lease for the whole watcher, not one per
  // chain. (This said "One writer per chain." See acquireChainLocks.)
  await acquireChainLocks(enabled);
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.on(sig, () => {
      void shutdown(0);
    });
  }

  const evmClients = new Map<SigmaChain, EvmClient>();
  for (const chain of enabled) {
    if (CHAINS[chain].chainType !== "EVM") continue;
    const client = evmClient(chain);
    await assertAssetMetadata(chain, client); // refuses to start on a mismatch
    // Restore the committed-hash window BEFORE the first poll, so a reorg
    // detected on tick one is measured against what we actually committed to
    // rather than against an empty window.
    await hydrateCommittedHashes(chain);
    evmClients.set(chain, client);
  }

  // Serial within a tick, on purpose: a chain that throws must not take the
  // others down, and unbounded concurrency against the pooled DATABASE_URL
  // exhausts the connection pool under a backlog.
  for (;;) {
    try {
      await assertStillLeader();
    } catch (e) {
      console.error("[watcher] fatal:", e);
      await shutdown(1);
    }

    for (const [chain, client] of evmClients) {
      try {
        await pollEvm(chain, client);
      } catch (e) {
        console.error(`[${chain}] poll failed:`, e);
      }
    }
    if (connection) {
      try {
        await pollSolana(connection);
      } catch (e) {
        console.error("[solana] poll failed:", e);
      }
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

main().catch(async (e) => {
  console.error("[watcher] fatal:", e);
  await shutdown(1);
});
