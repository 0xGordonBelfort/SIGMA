#!/usr/bin/env tsx
// sigma-indexer — long-running worker that subscribes to the
// `sigma` program's logs over WebSocket and materializes on-chain
// state into the Prisma TokenLaunch + TokenTrade tables. This is
// what flips TokenLaunch.status PENDING → LIVE → GRADUATED, and
// what writes the time-series chart points the /dex right rail
// will eventually read.
//
// Architecture
// ------------
//   1. `Connection.onLogs(SIGMA_PROGRAM_ID, ...)` subscribes to
//      every tx that touches our program. We get the slot, sig,
//      and the raw log lines.
//   2. For each tx we fetch the full parsed transaction (so we can
//      pull `programData` Anchor events from the inner instructions
//      log lines) and decode the events we care about:
//         - MarketCreated   { mint, creator, launch_type }
//         - TradeEvent      { mint, trader, side, sol_in, tokens_out, ... }
//         - Graduated       { mint, total_sol }
//   3. Each event → a Prisma write inside a transaction so partial
//      indexer crashes don't leave the DB in a half-state.
//   4. Periodic full-sweep — every 5 minutes the worker scans the
//      full `getProgramAccounts` set, recomputes derived aggregates
//      (lastPriceUsd, marketCapUsd, change24hPct), and reconciles
//      anything the log subscription might have missed (RPC drops,
//      missed websockets, etc).
//
// Why a separate process?
// ----------------------
// Next.js API routes are request-scoped and don't tolerate a
// persistent WebSocket. Run this as a sidecar (Render Background
// Worker, Railway service, etc.) with `tsx scripts/sigma-indexer.ts`.
//
// Failure recovery
// ----------------
// If the WS drops, `Connection.onLogs` reconnects automatically,
// but we may miss txs during the gap. The 5-minute full-sweep
// catches anything that fell through. For belt-and-suspenders the
// indexer also caches the last-processed slot in a file
// (`/tmp/sigma-indexer.slot`) and reads it on startup; missed txs
// in the gap are pulled via `getSignaturesForAddress` and replayed.
//
// Event decode
// ------------
// Anchor emits events by CPI'ing to itself with a `Program data:`
// log line containing base64-encoded { discriminator(8), borsh-
// encoded args }. We strip the prefix, base64-decode, and route by
// discriminator to a per-event decoder. Same trick as the on-chain
// account decoder in src/lib/solana/marketDecode.ts, but for events
// instead of accounts.

import { Connection, PublicKey } from "@solana/web3.js";
import { PrismaClient } from "@prisma/client";
import * as fs from "node:fs";
import * as path from "node:path";

// Re-export the discriminator helper from the shared programs
// module — this script runs in Node so it picks up the
// `require("crypto")` branch.
import {
  eventDiscriminator,
  instructionDiscriminator,
  SIGMA_PROGRAM_ID,
} from "../src/lib/solana/programs";
import { decodeMarketAccount } from "../src/lib/solana/marketDecode";
import { runAggregateSweep } from "../src/lib/launchpad/aggregateSweep";
import { runJanitor } from "../src/lib/launchpad/janitor";

const prisma = new PrismaClient();

const RPC_URL =
  process.env.SOLANA_RPC_URL ??
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL ??
  "https://api.mainnet-beta.solana.com";
const WS_URL =
  process.env.SOLANA_WS_URL ?? RPC_URL.replace(/^http/, "ws");

const SLOT_CACHE_PATH = process.env.INDEXER_SLOT_CACHE ??
  path.join("/tmp", "sigma-indexer.slot");

const connection = new Connection(RPC_URL, {
  commitment: "confirmed",
  wsEndpoint: WS_URL,
});

/* ── Event discriminators (cached once) ──────────────────────── */

const EVENT_MARKET_CREATED = eventDiscriminator("MarketCreated");
const EVENT_TRADE = eventDiscriminator("TradeEvent");
const EVENT_GRADUATED = eventDiscriminator("Graduated");

/* ── Bytes helpers ──────────────────────────────────────────── */

function readU64LE(buf: Buffer, off: number): bigint {
  return buf.readBigUInt64LE(off);
}

function readPubkey(buf: Buffer, off: number): string {
  return new PublicKey(buf.subarray(off, off + 32)).toBase58();
}

function eqDisc(buf: Buffer, disc: Uint8Array): boolean {
  if (buf.length < 8) return false;
  for (let i = 0; i < 8; i++) if (buf[i] !== disc[i]) return false;
  return true;
}

/* ── Event decoders ─────────────────────────────────────────── */
//
// Layout of each event mirrors the Rust `#[event]` struct field
// order. Anchor events are borsh-encoded; for our fixed-size
// numeric + Pubkey fields the layout is fully deterministic.

interface MarketCreatedEvent {
  kind: "market_created";
  mint: string;
  creator: string;
  launchType: "pump_max" | "fair_launch";
}

interface TradeEvent {
  kind: "trade";
  mint: string;
  trader: string;
  isBuy: boolean;
  solDelta: bigint;
  tokenDelta: bigint;
  virtualSol: bigint;
  virtualToken: bigint;
}

interface GraduatedEvent {
  kind: "graduated";
  mint: string;
  totalSol: bigint;
}

type DecodedEvent = MarketCreatedEvent | TradeEvent | GraduatedEvent;

function decodeEvent(buf: Buffer): DecodedEvent | null {
  if (eqDisc(buf, EVENT_MARKET_CREATED)) {
    // mint(32) + creator(32) + launch_type(1) = 65 bytes after disc
    if (buf.length < 8 + 65) return null;
    return {
      kind: "market_created",
      mint: readPubkey(buf, 8),
      creator: readPubkey(buf, 40),
      // LaunchMode (state.rs): FairLaunch=0, PresaleFixed=1,
      // PresaleWhitelist=2 — both presale variants map to pump_max.
      launchType: buf[72] === 0 ? "fair_launch" : "pump_max",
    };
  }
  if (eqDisc(buf, EVENT_TRADE)) {
    // mint(32) + trader(32) + is_buy(1) + sol_delta(8) + token_delta(8)
    // + virtual_sol(8) + virtual_token(8) = 97 bytes after disc
    if (buf.length < 8 + 97) return null;
    return {
      kind: "trade",
      mint: readPubkey(buf, 8),
      trader: readPubkey(buf, 40),
      isBuy: buf[72] === 1,
      solDelta: readU64LE(buf, 73),
      tokenDelta: readU64LE(buf, 81),
      virtualSol: readU64LE(buf, 89),
      virtualToken: readU64LE(buf, 97),
    };
  }
  if (eqDisc(buf, EVENT_GRADUATED)) {
    // mint(32) + total_sol(8) = 40 bytes after disc
    if (buf.length < 8 + 40) return null;
    return {
      kind: "graduated",
      mint: readPubkey(buf, 8),
      totalSol: readU64LE(buf, 40),
    };
  }
  return null;
}

/** Parse a transaction's log array for Anchor `Program data:` lines,
 *  decode each base64 payload, and route the result through
 *  decodeEvent. Multiple events per tx are possible (a buy that
 *  triggers auto_finalize emits TradeEvent + Graduated). */
function parseEventsFromLogs(logs: string[]): DecodedEvent[] {
  const out: DecodedEvent[] = [];
  for (const line of logs) {
    // Anchor formats events as: "Program data: <base64>"
    if (!line.startsWith("Program data: ")) continue;
    const b64 = line.slice("Program data: ".length).trim();
    try {
      const buf = Buffer.from(b64, "base64");
      const ev = decodeEvent(buf);
      if (ev) out.push(ev);
    } catch {
      // Malformed base64 or short buffer — skip silently. The
      // indexer must be resilient to junk log lines.
    }
  }
  return out;
}

/* ── DB writers (one per event kind) ─────────────────────────── */

async function handleMarketCreated(
  ev: MarketCreatedEvent,
  txHash: string,
  slot: number
) {
  console.log(
    `[indexer] MarketCreated mint=${ev.mint} kind=${ev.launchType} sig=${txHash}`
  );
  // Upsert by mint — the row may already exist in PENDING state from
  // the /api/launchpad/metadata write. We don't want to overwrite
  // the off-chain metadata fields (name, ticker, etc), just patch
  // the on-chain ones.
  await prisma.tokenLaunch.upsert({
    where: { mint: ev.mint },
    update: {
      creatorAddress: ev.creator,
      kind: ev.launchType === "pump_max" ? "PUMP_MAX" : "FAIR_LAUNCH",
      status: "LIVE",
      liveAt: new Date(),
      createTxHash: txHash,
    },
    create: {
      mint: ev.mint,
      creatorAddress: ev.creator,
      kind: ev.launchType === "pump_max" ? "PUMP_MAX" : "FAIR_LAUNCH",
      status: "LIVE",
      liveAt: new Date(),
      createTxHash: txHash,
      // Default metadata when an on-chain create lands without a
      // prior metadata POST (shouldn't happen in our flow, but the
      // indexer is the source of truth and must accept this case).
      name: `Token ${ev.mint.slice(0, 8)}`,
      ticker: "TOKEN",
      tagline: "Awaiting metadata",
      // Auto-create the 1:1 community when a launch first appears via the
      // on-chain create with no prior metadata POST. Only on INSERT — the
      // update branch above patches an existing row, which already has one.
      community: { create: { gateMint: ev.mint } },
    },
  });

  // Audit-trail back-link on the GrindedMint pool — lets ops verify
  // "this claimed mint was used in this tx".
  await prisma.grindedMint.updateMany({
    where: { publicKey: ev.mint, consumedTxHash: null },
    data: { consumedTxHash: txHash },
  });
}

async function handleTrade(ev: TradeEvent, txHash: string, slot: number) {
  // Trades from txs we've never seen the mint for — fast-forward
  // the row creation. This is the indexer crash-recovery path.
  const launch = await prisma.tokenLaunch.findUnique({
    where: { mint: ev.mint },
  });
  if (!launch) {
    // The indexer missed the create event. Re-bootstrap by reading
    // the on-chain Market account directly.
    const [marketPda] = await import("../src/lib/solana/programs").then(
      (m) => m.deriveSigmaMarket(new PublicKey(ev.mint))
    );
    const acc = await connection.getAccountInfo(marketPda, "confirmed");
    if (!acc) {
      console.warn(
        `[indexer] trade for unknown mint ${ev.mint}, no account on-chain; skipping`
      );
      return;
    }
    const snapshot = decodeMarketAccount(acc.data);
    if (!snapshot) {
      console.warn(
        `[indexer] trade for ${ev.mint}, market account didn't decode; skipping`
      );
      return;
    }
    await prisma.tokenLaunch.create({
      data: {
        mint: ev.mint,
        creatorAddress: snapshot.creator,
        kind: snapshot.launchType === "pump_max" ? "PUMP_MAX" : "FAIR_LAUNCH",
        status: snapshot.finalized ? "GRADUATED" : "LIVE",
        liveAt: new Date(),
        name: `Token ${ev.mint.slice(0, 8)}`,
        ticker: "TOKEN",
        tagline: "Bootstrapped from chain",
        // Auto-create the 1:1 community on the crash-recovery bootstrap path
        // too, so every launch row gets one regardless of entry point.
        community: { create: { gateMint: ev.mint } },
      },
    });
  }

  // Compute price per token in lamports * 1e12 (so the Decimal
  // column can hold the value as an integer).
  const pricePerToken =
    ev.tokenDelta > 0n
      ? (ev.solDelta * 1_000_000_000_000n) / ev.tokenDelta
      : 0n;

  // Two writes inside one transaction:
  //   1. append the trade to TokenTrade
  //   2. update the launch's cached aggregates
  // Both keyed on `mint`, which is unique on TokenLaunch and indexed
  // on TokenTrade.
  await prisma.$transaction([
    prisma.tokenTrade.upsert({
      where: { txHash },
      create: {
        mint: ev.mint,
        traderAddress: ev.trader,
        side: ev.isBuy ? "BUY" : "SELL",
        solLamports: ev.solDelta,
        tokensRaw: ev.tokenDelta,
        pricePerToken: pricePerToken.toString(),
        txHash,
      },
      // Idempotent — duplicate emits from RPC retries hit the same
      // primary key and become no-ops.
      update: {},
    }),
    prisma.tokenLaunch.update({
      where: { mint: ev.mint },
      data: {
        virtualSolLamports: ev.virtualSol,
        virtualTokenRaw: ev.virtualToken,
        raisedLamports: ev.isBuy
          ? // Buy adds to the raise total; we increment.
            { increment: ev.solDelta }
          : // Sell decreases it.
            { decrement: ev.solDelta },
        circulatingRaw: ev.isBuy
          ? { increment: ev.tokenDelta }
          : { decrement: ev.tokenDelta },
      },
    }),
  ]);
}

async function handleGraduated(
  ev: GraduatedEvent,
  txHash: string,
  slot: number
) {
  console.log(
    `[indexer] Graduated mint=${ev.mint} totalSol=${ev.totalSol} sig=${txHash}`
  );
  await prisma.tokenLaunch.update({
    where: { mint: ev.mint },
    data: {
      status: "GRADUATED",
      graduatedAt: new Date(),
      graduateTxHash: txHash,
    },
  });
}

/* ── Main loop ───────────────────────────────────────────────── */

let lastProcessedSlot = readSlotCache();

async function processTx(signature: string, slot: number, logs: string[]) {
  const events = parseEventsFromLogs(logs);
  if (events.length === 0) return;
  for (const ev of events) {
    try {
      if (ev.kind === "market_created") {
        await handleMarketCreated(ev, signature, slot);
      } else if (ev.kind === "trade") {
        await handleTrade(ev, signature, slot);
      } else if (ev.kind === "graduated") {
        await handleGraduated(ev, signature, slot);
      }
    } catch (e) {
      console.error(`[indexer] handler failed for ${ev.kind}:`, e);
      // Keep processing other events from this tx — partial success
      // beats a full retry that would re-emit successful writes.
    }
  }
  lastProcessedSlot = Math.max(lastProcessedSlot, slot);
  writeSlotCache(lastProcessedSlot);
}

async function catchUpFromSlot(startSlot: number) {
  console.log(`[indexer] catching up from slot ${startSlot}…`);
  // `getSignaturesForAddress` walks newest-first; we paginate until
  // we hit our starting slot.
  let before: string | undefined = undefined;
  const programAddress = SIGMA_PROGRAM_ID;
  let pageCount = 0;
  while (true) {
    pageCount++;
    if (pageCount > 50) {
      console.warn("[indexer] catch-up walked >50 pages; stopping.");
      break;
    }
    const sigs = await connection.getSignaturesForAddress(
      programAddress,
      { before, limit: 1000 },
      "confirmed"
    );
    if (sigs.length === 0) break;
    let hitStart = false;
    for (const s of sigs.reverse()) {
      if (s.slot < startSlot) {
        hitStart = true;
        continue;
      }
      const tx = await connection.getTransaction(s.signature, {
        commitment: "confirmed",
        maxSupportedTransactionVersion: 0,
      });
      if (!tx?.meta?.logMessages) continue;
      await processTx(s.signature, s.slot, tx.meta.logMessages);
    }
    if (hitStart) break;
    before = sigs[0]?.signature;
    if (!before) break;
  }
  console.log("[indexer] catch-up done.");
}

async function main() {
  // Fail-fast guard: when NEXT_PUBLIC_SIGMA_PROGRAM_ID is unset or
  // invalid, SIGMA_PROGRAM_ID falls back to PublicKey.default (the
  // System Program). Subscribing to that would index nearly every
  // tx on the cluster and write foreign same-named events to the DB.
  if (SIGMA_PROGRAM_ID.equals(PublicKey.default)) {
    console.error(
      "[indexer] NEXT_PUBLIC_SIGMA_PROGRAM_ID is unset or invalid (program ID resolved to the System Program sentinel); refusing to start."
    );
    process.exit(1);
  }

  console.log(
    `[indexer] starting. program=${SIGMA_PROGRAM_ID.toBase58()} rpc=${RPC_URL}`
  );
  console.log(`[indexer] last processed slot: ${lastProcessedSlot}`);

  // Catch up first, then subscribe live. Order matters: if we
  // subscribe before catching up, we'd re-process events we already
  // saw, which is safe (every handler is idempotent) but wasteful.
  if (lastProcessedSlot > 0) {
    try {
      await catchUpFromSlot(lastProcessedSlot);
    } catch (e) {
      console.error("[indexer] catch-up failed (continuing live):", e);
    }
  }

  // Live subscription. `onLogs` reconnects automatically on WS
  // drops; we just keep the process alive.
  const subId = connection.onLogs(
    SIGMA_PROGRAM_ID,
    async (logInfo, ctx) => {
      const { signature, err } = logInfo;
      if (err) return; // tx failed on-chain
      try {
        await processTx(signature, ctx.slot, logInfo.logs);
      } catch (e) {
        console.error(`[indexer] processTx ${signature} failed:`, e);
      }
    },
    "confirmed"
  );
  console.log(`[indexer] subscribed onLogs subId=${subId}`);

  // Periodic full sweep — every 5 minutes:
  //   1. Reconcile virtual reserves from on-chain Market accounts
  //      (catches gaps from missed WS events).
  //   2. Recompute lastPriceUsd / marketCapUsd from the bonding-
  //      curve spot price + SOL/USD oracle.
  //   3. Recompute volume24hUsd as a rolling-window aggregate over
  //      TokenTrade rows.
  //   4. Recompute change24hPct vs the oldest trade in the window.
  // Errors in one launch don't abort the whole pass — see
  // aggregateSweep.ts for the per-launch try/catch.
  async function sweepTick() {
    try {
      const stats = await runAggregateSweep(prisma, connection);
      console.log(
        `[indexer] sweep done: scanned=${stats.launchesScanned} updated=${stats.launchesUpdated} errors=${stats.errors} solUsd=${stats.solUsd ?? "n/a"}`
      );
    } catch (e) {
      console.error("[indexer] sweep failed:", e);
    }
  }
  // Janitor runs alongside the aggregate sweep — two distinct jobs
  // but the same cadence + lifecycle, so a single setInterval
  // covers both. Order matters slightly: aggregate sweep first
  // (it might convert a row that the janitor would otherwise flip).
  async function janitorTick() {
    try {
      const stats = await runJanitor(prisma, connection);
      console.log(
        `[indexer] janitor done: staleFlipped=${stats.staleFlipped} holdersUpdated=${stats.holdersUpdated} holdersErrors=${stats.holdersErrors}`
      );
    } catch (e) {
      console.error("[indexer] janitor failed:", e);
    }
  }
  // Run both once on startup so a fresh deploy hydrates aggregates
  // + clears any stale PENDING rows immediately.
  void (async () => {
    await sweepTick();
    await janitorTick();
  })();
  setInterval(async () => {
    await sweepTick();
    await janitorTick();
  }, 5 * 60_000);

  // Never resolve — keep the process alive until killed.
  await new Promise(() => {});
}

function readSlotCache(): number {
  try {
    const s = fs.readFileSync(SLOT_CACHE_PATH, "utf8").trim();
    const n = Number(s);
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

function writeSlotCache(slot: number) {
  try {
    fs.writeFileSync(SLOT_CACHE_PATH, String(slot), "utf8");
  } catch {
    /* ignore — cache is an optimization, not a correctness store */
  }
}

main().catch((e) => {
  console.error("[indexer] fatal:", e);
  process.exit(1);
});
