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
//      and, from the sigma_zerocap program (Zero Capital, 2026-11-06):
//         - ZeroCapGranted    { mint, creator, amount, unlock_fdv_lamports,
//                               unlock_window_seconds, challenge_band_bps }
//         - ZeroCapClaimed    { mint, creator, amount }
//         - ZeroCapArmed      { mint, fdv_lamports, armed_at }
//         - ZeroCapChallenged { mint, fdv_lamports, challenge_level_lamports }
//      and RUNS THE CHALLENGE CRANK for the grant's sustained-FDV hold
//      (ZEROCAP_CRANK_KEYPAIR; see the zerocap section).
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

import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction, sendAndConfirmTransaction } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, getMint } from "@solana/spl-token";
import { PrismaClient } from "@prisma/client";
import bs58 from "bs58";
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
// sigma-dex (post-graduation AMM) — a SEPARATE program with its own id
// (NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID, read at import like the launchpad id;
// the runbook passes env explicitly). deriveDexPool gives us the pool PDA
// for a launch mint, which is how we map SwapEvent.pool back to a mint.
import { DEX_PROGRAM_ID, deriveDexPool } from "../src/lib/solana/dexPrograms";
import { decodeMarketAccount } from "../src/lib/solana/marketDecode";
import {
  ZEROCAP_GRANT_SEED,
  decodeZeroCapGrantAccount,
  zerocapChallengeLevel,
  zerocapFdvLamports,
} from "../src/lib/zerocap/pda";
import { runAggregateSweep } from "../src/lib/launchpad/aggregateSweep";
import { runJanitor } from "../src/lib/launchpad/janitor";
import { presaleDeadlineFrom } from "../src/lib/pump-max";

const prisma = new PrismaClient();

const RPC_URL =
  process.env.SOLANA_RPC_URL ??
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL ??
  "https://api.mainnet-beta.solana.com";
const WS_URL =
  process.env.SOLANA_WS_URL ?? RPC_URL.replace(/^http/, "ws");

const SLOT_CACHE_PATH = process.env.INDEXER_SLOT_CACHE ??
  path.join("/tmp", "sigma-indexer.slot");
// The sigma-dex leg keeps its OWN persisted cursor. The launchpad and DEX
// legs are independent event streams: a single shared cursor lets whichever
// leg is busier drag the cursor past slots the other leg never processed,
// so a restart's catch-up (`slot < startSlot → skip`) would permanently
// drop those txs (missed DexSwap volume/referral rows, or missed
// TokenTrade history — the 5-minute sweep reconciles reserves, not rows).
const DEX_SLOT_CACHE_PATH = process.env.INDEXER_DEX_SLOT_CACHE ??
  `${SLOT_CACHE_PATH}.dex`;

const connection = new Connection(RPC_URL, {
  commitment: "confirmed",
  wsEndpoint: WS_URL,
});

/* ── sigma_zerocap (Zero Capital) ───────────────────────────────
 *
 * docs/zero-capital-launch-2026-11-06.md §8.1. `create_launch_zerocap` CPIs
 * `sigma_zerocap::record_grant`, which emits ZeroCapGranted INSIDE the create
 * transaction — the same transaction whose MarketCreated the launchpad
 * subscription already delivers — so the grant is decoded from those logs
 * with the same invoke-stack attribution (programDataLinesFor, keyed on the
 * ZEROCAP program id, because `emit!` runs in the emitter's own frame). The
 * creator's later `claim` is a transaction to sigma_zerocap alone (the
 * launchpad's `market` is an account it READS, not a program it invokes), so
 * the launchpad subscription never sees it: a third onLogs leg on the zerocap
 * id delivers ZeroCapClaimed.
 *
 * Program id from the environment, like the DEX's: SIGMA_ZEROCAP_PROGRAM_ID
 * server-side, else the client's NEXT_PUBLIC_SIGMA_ZEROCAP_PROGRAM_ID. Unset
 * or unparseable → the zerocap leg is OFF, logged once, launchpad indexing
 * continues: the program may simply not be deployed on this cluster yet, and
 * subscribing to PublicKey.default would index the System Program. */
function parseZeroCapProgramId(): PublicKey | null {
  const raw =
    process.env.SIGMA_ZEROCAP_PROGRAM_ID ?? process.env.NEXT_PUBLIC_SIGMA_ZEROCAP_PROGRAM_ID;
  if (!raw || !raw.trim()) return null;
  try {
    const k = new PublicKey(raw.trim());
    return k.equals(PublicKey.default) ? null : k;
  } catch {
    return null;
  }
}
const ZEROCAP_PROGRAM_ID: PublicKey | null = parseZeroCapProgramId();

/* ── The challenge crank (founder change 2, 2026-11-06) ──
 *
 * The grant's unlock is a sustained-FDV hold: anyone `arm`s it once the curve
 * sits at the unlock, and `claim` opens only after the stamped window has
 * elapsed with no `challenge` in between. A challenge succeeds when the
 * curve's FDV is below the challenge level (the unlock less the grant's
 * band) — and NOTHING ON CHAIN FIRES IT. The lock is exactly as honest as
 * the challenger: with nobody challenging, the rule degrades to two spot
 * reads a window apart. This process already sees every launchpad Buy/Sell,
 * so it is the challenger: on each trade on a Zero Capital mint it re-reads
 * the grant, the Market and the mint's supply from chain, computes the FDV
 * and the level exactly as math.rs does, and sends `challenge()` when the
 * curve is below it. A periodic sweep over armed grants (the row's
 * zeroCapArmedAt mirror) catches a dip the subscription missed.
 *
 * Keyed by ZEROCAP_CRANK_KEYPAIR (a JSON array, a base58 secret or a path to
 * a keypair json — bigred-keeper's loader shape). The instruction pays
 * nothing but the fee, so the key is a DEDICATED, FUNDED hot key; there is no
 * fallback to a personal wallet, for the keeper's reason. Unset → the crank
 * is OFF, logged once (the zerocap leg's own gate pattern), and the
 * degradation above is the deployment's. A refused challenge (NotBelowUnlock
 * — the price recovered before the tx landed; NotArmed — a claim or another
 * challenger got there first) writes nothing on chain and is logged, not
 * retried: the next trade or sweep re-reads. */
function loadCrankKeypair(): Keypair | null {
  const raw = process.env.ZEROCAP_CRANK_KEYPAIR?.trim();
  if (!raw) return null;
  try {
    if (raw.startsWith("[")) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
    if (fs.existsSync(raw)) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(raw, "utf8"))));
    return Keypair.fromSecretKey(bs58.decode(raw));
  } catch (e) {
    console.error("[indexer] ZEROCAP_CRANK_KEYPAIR is set but unreadable — the challenge crank is OFF:", e);
    return null;
  }
}
const ZEROCAP_CRANK: Keypair | null = ZEROCAP_PROGRAM_ID ? loadCrankKeypair() : null;
const ZEROCAP_CRANK_SWEEP_MS = Math.max(10, Number(process.env.ZEROCAP_CRANK_SWEEP_SECONDS ?? 60) || 60) * 1_000;
let zeroCapCrankOffLogged = false;
function zeroCapCrankOffOnce(): void {
  if (zeroCapCrankOffLogged) return;
  zeroCapCrankOffLogged = true;
  console.warn(
    "[indexer] ZEROCAP_CRANK_KEYPAIR is unset — the Zero Capital challenge crank is OFF. Armed holds will not be reset on a dip; the sustained-FDV rule degrades to two spot reads a window apart. Set a dedicated funded keypair in production."
  );
}
/** sha256("global:challenge")[..8] — pinned by sigma_zerocap's unit test as
 *  [16, 107, 14, 39, 244, 150, 81, 187]. */
const IX_ZEROCAP_CHALLENGE = instructionDiscriminator("challenge");

/** The challenge instruction, built HERE rather than through
 *  src/lib/solana/programs.ts's buildZerocapChallengeInstruction: that module
 *  fixes its program id at import from NEXT_PUBLIC_SIGMA_ZEROCAP_PROGRAM_ID,
 *  while this leg honours SIGMA_ZEROCAP_PROGRAM_ID first (parseZeroCapProgramId)
 *  — the two may legitimately differ on a box that indexes one cluster and
 *  serves another. Same four slots in the program's order (caller signer, not
 *  writable · grant writable · mint · market); verify-client-ordinals §2h
 *  measures the app's builder against the IDL and this mirrors it. */
function zerocapChallengeIx(programId: PublicKey, caller: PublicKey, mint: PublicKey): TransactionInstruction {
  const [grant] = PublicKey.findProgramAddressSync([ZEROCAP_GRANT_SEED, mint.toBuffer()], programId);
  const [market] = PublicKey.findProgramAddressSync([Buffer.from("market"), mint.toBuffer()], SIGMA_PROGRAM_ID);
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: caller, isSigner: true, isWritable: false },
      { pubkey: grant, isSigner: false, isWritable: true },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: market, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(IX_ZEROCAP_CHALLENGE),
  });
}

/** One challenge attempt for one mint: read the grant, the Market and the
 *  mint from chain (the DB mirror is a hint, never the authority), and send
 *  `challenge` only when the chain would accept it — armed, unclaimed, Active,
 *  FDV below the level. Returns what it did, for the log. */
async function maybeChallengeZeroCap(mintRaw: string, why: string): Promise<"sent" | "skipped" | "failed"> {
  if (!ZEROCAP_PROGRAM_ID || !ZEROCAP_CRANK) return "skipped";
  let mint: PublicKey;
  try {
    mint = new PublicKey(mintRaw);
  } catch {
    return "skipped";
  }
  const [grantPda] = PublicKey.findProgramAddressSync([ZEROCAP_GRANT_SEED, mint.toBuffer()], ZEROCAP_PROGRAM_ID);
  const [marketPda] = PublicKey.findProgramAddressSync([Buffer.from("market"), mint.toBuffer()], SIGMA_PROGRAM_ID);
  const [grantInfo, marketInfo, mintInfo] = await Promise.all([
    connection.getAccountInfo(grantPda, "confirmed"),
    connection.getAccountInfo(marketPda, "confirmed"),
    getMint(connection, mint, "confirmed", TOKEN_2022_PROGRAM_ID).catch(() => null),
  ]);
  const grant = grantInfo ? decodeZeroCapGrantAccount(grantInfo.data) : null;
  const market = marketInfo ? decodeMarketAccount(marketInfo.data) : null;
  if (!grant || !market || !mintInfo) return "skipped";
  if (grant.claimedAt !== 0n || grant.armedAt === 0n || market.status !== "active") return "skipped";
  const fdv = zerocapFdvLamports(mintInfo.supply, market.virtualSol, market.virtualToken);
  if (fdv === null) return "skipped";
  const level = zerocapChallengeLevel(grant.unlockFdvLamports, grant.challengeBandBps);
  if (fdv >= level) return "skipped";
  try {
    const sig = await sendAndConfirmTransaction(
      connection,
      new Transaction().add(zerocapChallengeIx(ZEROCAP_PROGRAM_ID, ZEROCAP_CRANK.publicKey, mint)),
      [ZEROCAP_CRANK],
      { commitment: "confirmed" }
    );
    console.log(`[indexer] zerocap challenge SENT mint=${mintRaw} fdv=${fdv} level=${level} (${why}) sig=${sig}`);
    return "sent";
  } catch (e) {
    // A race the chain settles — the price recovered, or a holder's own
    // challenge landed first — is a named refusal that wrote nothing.
    console.warn(`[indexer] zerocap challenge for mint=${mintRaw} refused or failed (${why}):`, e instanceof Error ? e.message : e);
    return "failed";
  }
}

/** The sweep: every armed, unclaimed grant the rows know of, re-read from
 *  chain. The row's zeroCapArmedAt is only the candidate list — a mint the
 *  Armed event never reached is still picked up by the per-trade path. */
async function sweepZeroCapHolds(): Promise<void> {
  if (!ZEROCAP_CRANK) return;
  const armed = await prisma.tokenLaunch.findMany({
    where: { zeroCapGrant: { not: null }, zeroCapArmedAt: { not: null }, zeroCapClaimedAt: null },
    select: { mint: true },
  });
  for (const { mint } of armed) {
    try {
      await maybeChallengeZeroCap(mint, "sweep");
    } catch (e) {
      console.error(`[indexer] zerocap sweep for mint=${mint} failed:`, e);
    }
  }
}

/** The log line that opens a top-level launchpad instruction — what tells the
 *  zerocap leg a transaction is the launchpad leg's to process. */
const LAUNCHPAD_TOP_LEVEL_INVOKE = `Program ${SIGMA_PROGRAM_ID.toBase58()} invoke [1]`;
let zeroCapUnsetLogged = false;
function zeroCapDisabledOnce(): void {
  if (zeroCapUnsetLogged) return;
  zeroCapUnsetLogged = true;
  console.warn(
    "[indexer] SIGMA_ZEROCAP_PROGRAM_ID / NEXT_PUBLIC_SIGMA_ZEROCAP_PROGRAM_ID is unset or invalid — Zero Capital grant/claim decoding disabled; launchpad indexing continues."
  );
}

/* ── Event discriminators (cached once) ──────────────────────── */

const EVENT_MARKET_CREATED = eventDiscriminator("MarketCreated");
// sigma_zerocap events — same sha256("event:<Name>")[0..8] scheme, third
// program. Pinned by programs/sigma-zerocap's unit tests as
// [100,150,250,119,42,193,88,215], [162,187,11,82,88,51,48,32],
// [130,72,254,209,248,185,200,250] and [15,15,207,47,52,139,243,122].
const EVENT_ZEROCAP_GRANTED = eventDiscriminator("ZeroCapGranted");
const EVENT_ZEROCAP_CLAIMED = eventDiscriminator("ZeroCapClaimed");
const EVENT_ZEROCAP_ARMED = eventDiscriminator("ZeroCapArmed");
const EVENT_ZEROCAP_CHALLENGED = eventDiscriminator("ZeroCapChallenged");
const EVENT_TRADE = eventDiscriminator("TradeEvent");
const EVENT_GRADUATED = eventDiscriminator("Graduated");
// sigma-dex event — same sha256("event:<Name>")[0..8] scheme, different program.
const EVENT_DEX_SWAP = eventDiscriminator("SwapEvent");
// sigma_dex::swap instruction discriminator — used to locate the swap
// instruction(s) inside a fetched transaction for referrer extraction.
const IX_DEX_SWAP = instructionDiscriminator("swap");
// Position of the OPTIONAL `referrer` account in the Swap accounts struct
// (programs/sigma-dex/src/lib.rs `Swap` / buildSwapInstruction keys):
//   0 config, 1 pool, 2 token_mint, 3 pool_token, 4 user, 5 user_token,
//   6 treasury, 7 creator (optional), 8 referrer (optional),
//   9 token_program, 10 system_program.
// Anchor encodes a `None` optional account as the PROGRAM ID at that slot.
const SWAP_REFERRER_ACCOUNT_INDEX = 8;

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
  /** Market.real_sol_reserves AFTER this fill — the absolute on-chain raise,
   *  and the exact quantity graduate() tests against GRADUATION_SOL_THRESHOLD.
   *  null ONLY when the emitted struct is shorter than the current TradeEvent
   *  (an older deployed build); callers fall back to the fee-gross deltas. */
  realSolReserves: bigint | null;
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
    // + virtual_sol(8) + virtual_token(8) = 97 bytes after disc, then
    // real_sol_reserves(8) at offset 105 = 105 bytes after disc in total.
    //
    // ⚠️ THE 97-BYTE GUARD IS DELIBERATELY NOT RAISED TO 105. Returning null
    // is how this decoder says "not our event", so tightening the guard would
    // make a shorter deployed struct drop EVERY trade, silently and totally.
    // Reading the tail conditionally degrades to the old fee-gross delta path
    // instead — see handleTrade.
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
      realSolReserves: buf.length >= 8 + 105 ? readU64LE(buf, 105) : null,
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
 *  decodeEvent. Multiple events per tx are possible — e.g. a sniper bundle
 *  or an atomic buy-then-sell emits two TradeEvents in one transaction,
 *  which is why TokenTrade is keyed on (txHash, eventIndex).
 *
 *  ⚠️ THIS USED TO SAY "a buy that triggers auto_finalize emits TradeEvent +
 *  Graduated". THERE IS NO auto_finalize — grep programs/ for it. A buy can
 *  never emit Graduated, because buy() does not read the threshold at all;
 *  Graduated comes only from the separate graduate() transaction. */
/**
 * Every "Program data:" payload emitted while `programId` is the INNERMOST
 * live frame, in execution order.
 *
 * ── WHY THE INVOKE-STACK WALK IS A SECURITY BOUNDARY ──
 * A transaction's log array is not a record of what OUR program did — it is
 * the concatenation of every program that ran. `Program data:` lines carry no
 * attribution of their own, so a parser that simply scans for the prefix will
 * decode a base64 blob emitted by ANY program in the transaction. Since
 * `onLogs(SIGMA_PROGRAM_ID, …)` fires for any transaction that merely
 * MENTIONS our program, an attacker can include one instruction touching us
 * and another, to a program they control, that emits bytes shaped like our
 * MarketCreated / Traded / Graduated events. The indexer would then write
 * those to the database as though the launchpad had emitted them.
 *
 * Solana brackets each invocation with "Program <id> invoke [depth]" and a
 * matching "success"/"failed", so tracking that stack tells us which program
 * was actually executing when a data line appeared. `emit!` runs inside the
 * emitting program's own invocation, so the innermost live frame is the
 * emitter. This is the same walk Anchor's own EventParser performs.
 *
 * This lived only in the DEX parser below, which called it a security
 * boundary while the launchpad parser above it had no attribution at all —
 * and a docblock that claimed the two performed "the same walk". One
 * implementation, used by both, is the point.
 */
function programDataLinesFor(logs: string[], programId: string): string[] {
  const out: string[] = [];
  const stack: string[] = [];
  for (const line of logs) {
    const invoke = /^Program (\w{32,44}) invoke \[\d+\]$/.exec(line);
    if (invoke) {
      stack.push(invoke[1]!);
      continue;
    }
    if (/^Program \w{32,44} (?:success$|failed)/.test(line)) {
      stack.pop();
      continue;
    }
    if (!line.startsWith("Program data: ")) continue;
    // Attribute to the innermost live frame — emit! runs inside the emitting
    // program's own invocation.
    if (stack[stack.length - 1] !== programId) continue;
    out.push(line.slice("Program data: ".length).trim());
  }
  return out;
}

export function parseEventsFromLogs(logs: string[]): DecodedEvent[] {
  const out: DecodedEvent[] = [];
  for (const b64 of programDataLinesFor(logs, SIGMA_PROGRAM_ID.toBase58())) {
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

/* ── Zero Capital event decode ───────────────────────────────── */

interface ZeroCapGrantedEvent {
  kind: "zerocap_granted";
  mint: string;
  creator: string;
  /** Base units — 30_927_835_051_546 (exactly 3% of curve + grant; one
   *  constant, a marketing bucket does not move it) for every launch while
   *  GRANT_BPS is 300. */
  amount: bigint;
  unlockFdvLamports: bigint;
  /** The hold rule the grant was stamped with (founder change 2). */
  unlockWindowSeconds: bigint;
  challengeBandBps: number;
}

interface ZeroCapClaimedEvent {
  kind: "zerocap_claimed";
  mint: string;
  creator: string;
  amount: bigint;
}

interface ZeroCapArmedEvent {
  kind: "zerocap_armed";
  mint: string;
  fdvLamports: bigint;
  armedAt: bigint;
}

interface ZeroCapChallengedEvent {
  kind: "zerocap_challenged";
  mint: string;
  fdvLamports: bigint;
  challengeLevelLamports: bigint;
}

type ZeroCapEvent = ZeroCapGrantedEvent | ZeroCapClaimedEvent | ZeroCapArmedEvent | ZeroCapChallengedEvent;

/** Layouts mirror programs/sigma-zerocap/src/events.rs field order. Short
 *  buffers return null ("not our event"), as decodeEvent does. */
function decodeZeroCapEvent(buf: Buffer): ZeroCapEvent | null {
  if (eqDisc(buf, EVENT_ZEROCAP_GRANTED)) {
    // mint(32) + creator(32) + amount(8) + unlock_fdv_lamports(8) +
    // unlock_window_seconds(8) + challenge_band_bps(2) = 90 after disc. The
    // last two were APPENDED with the hold rule; the program is undeployed,
    // so no shorter payload exists on any cluster.
    if (buf.length < 8 + 90) return null;
    return {
      kind: "zerocap_granted",
      mint: readPubkey(buf, 8),
      creator: readPubkey(buf, 40),
      amount: readU64LE(buf, 72),
      unlockFdvLamports: readU64LE(buf, 80),
      unlockWindowSeconds: buf.readBigInt64LE(88),
      challengeBandBps: buf.readUInt16LE(96),
    };
  }
  if (eqDisc(buf, EVENT_ZEROCAP_ARMED)) {
    // mint(32) + fdv_lamports(8) + armed_at(8) = 48 after disc
    if (buf.length < 8 + 48) return null;
    return { kind: "zerocap_armed", mint: readPubkey(buf, 8), fdvLamports: readU64LE(buf, 40), armedAt: buf.readBigInt64LE(48) };
  }
  if (eqDisc(buf, EVENT_ZEROCAP_CHALLENGED)) {
    // mint(32) + fdv_lamports(8) + challenge_level_lamports(8) = 48 after disc
    if (buf.length < 8 + 48) return null;
    return { kind: "zerocap_challenged", mint: readPubkey(buf, 8), fdvLamports: readU64LE(buf, 40), challengeLevelLamports: readU64LE(buf, 48) };
  }
  if (eqDisc(buf, EVENT_ZEROCAP_CLAIMED)) {
    // mint(32) + creator(32) + amount(8) = 72 after disc
    if (buf.length < 8 + 72) return null;
    return {
      kind: "zerocap_claimed",
      mint: readPubkey(buf, 8),
      creator: readPubkey(buf, 40),
      amount: readU64LE(buf, 72),
    };
  }
  return null;
}

/** The zerocap events in a transaction's logs, attributed to the ZEROCAP
 *  program's own frames — a launchpad create carries them as CPI output; a
 *  claim carries them top-level. Empty when the leg is off. */
export function parseZeroCapEventsFromLogs(logs: string[]): ZeroCapEvent[] {
  if (!ZEROCAP_PROGRAM_ID) return [];
  const out: ZeroCapEvent[] = [];
  for (const b64 of programDataLinesFor(logs, ZEROCAP_PROGRAM_ID.toBase58())) {
    try {
      const ev = decodeZeroCapEvent(Buffer.from(b64, "base64"));
      if (ev) out.push(ev);
    } catch {
      // Malformed base64 or short buffer — skip, as parseEventsFromLogs does.
    }
  }
  return out;
}

/** Write a grant or a claim to the row. updateMany, not update, for the
 *  reason handleGraduated gives: a missing row must not wedge the cursor.
 *  IDEMPOTENT by construction — both writes set a column to the value the
 *  chain states (the grant figure; the claim instant from the block time the
 *  caller resolved, or now), so a re-seen event rewrites the same fact. The
 *  metadata route writes `zeroCapGrant` too, from the pipeline's claim
 *  checked against the same constant; the figures cannot differ, so there is
 *  no ordering between the two writers to get wrong. */
async function handleZeroCapEvent(ev: ZeroCapEvent, txHash: string): Promise<void> {
  if (ev.kind === "zerocap_granted") {
    console.log(
      `[indexer] ZeroCapGranted mint=${ev.mint} creator=${ev.creator} amount=${ev.amount} unlock=${ev.unlockFdvLamports} window=${ev.unlockWindowSeconds}s band=${ev.challengeBandBps}bps sig=${txHash}`
    );
    const n = await prisma.tokenLaunch.updateMany({
      where: { mint: ev.mint },
      data: { zeroCapGrant: ev.amount },
    });
    if (n.count === 0) {
      // The create transaction's MarketCreated is handled in the same
      // processTx pass BEFORE this event (the launchpad frame logs first and
      // handleMarketCreated upserts the row), and the zerocap leg skips every
      // transaction the launchpad was invoked in, so this handler sees a
      // grant exactly once, after the upsert. A miss here therefore means the
      // launchpad decode itself failed — loud, not wedging, like Graduated.
      console.error(
        `[indexer] ZeroCapGranted for mint=${ev.mint} (sig=${txHash}) matched NO TokenLaunch row; the grant is NOT recorded for this mint. Re-run this signature once the row exists.`
      );
    }
    return;
  }
  if (ev.kind === "zerocap_armed" || ev.kind === "zerocap_challenged") {
    // The hold's mirror: Armed stamps the chain's armed_at (the event carries
    // it, so a replay rewrites the same instant), Challenged clears it. Both
    // are absolute facts, so a re-seen event is idempotent by construction.
    // Never gated on zeroCapClaimedAt: claim leaves armed_at as it was, and
    // the sweep filters claimed rows itself.
    const armedAt = ev.kind === "zerocap_armed" ? new Date(Number(ev.armedAt) * 1000) : null;
    console.log(
      ev.kind === "zerocap_armed"
        ? `[indexer] ZeroCapArmed mint=${ev.mint} fdv=${ev.fdvLamports} armedAt=${ev.armedAt} sig=${txHash}`
        : `[indexer] ZeroCapChallenged mint=${ev.mint} fdv=${ev.fdvLamports} level=${ev.challengeLevelLamports} sig=${txHash}`
    );
    const n = await prisma.tokenLaunch.updateMany({ where: { mint: ev.mint }, data: { zeroCapArmedAt: armedAt } });
    if (n.count === 0) {
      console.error(`[indexer] ${ev.kind} for mint=${ev.mint} (sig=${txHash}) matched NO TokenLaunch row; the hold is NOT mirrored for this mint.`);
    }
    return;
  }
  console.log(`[indexer] ZeroCapClaimed mint=${ev.mint} creator=${ev.creator} amount=${ev.amount} sig=${txHash}`);
  // `claimed_at` on the chain's grant row is the authority; the column mirrors
  // it. Stamped only once (NULL → now) so a replayed claim never moves it —
  // the chain refuses a second claim anyway (AlreadyClaimed).
  //
  // circulatingRaw moves HERE, in the same guarded write. It is a running sum
  // of TradeEvent deltas (handleTrade), and the grant never passed through a
  // trade: the mint-to filled the sigma_zerocap vault and the claim's hooked
  // transfer emits no TradeEvent. Yet selling the grant into the curve is the
  // designed path, and each such sell DECREMENTS tokens the sum never added —
  // marketCapUsd (aggregateSweep: circulatingRaw × price) then understates by
  // up to the grant, and once circulatingRaw goes negative the sweep's
  // `marketCap >= 0` gate freezes the figure. The claim is the moment the
  // grant becomes tokens in a wallet, so it is the moment they circulate; the
  // `zeroCapClaimedAt: null` filter makes the increment exactly-once for the
  // same reason the stamp is.
  const n = await prisma.tokenLaunch.updateMany({
    where: { mint: ev.mint, zeroCapClaimedAt: null },
    data: { zeroCapClaimedAt: new Date(), circulatingRaw: { increment: ev.amount } },
  });
  if (n.count === 0) {
    const exists = await prisma.tokenLaunch.count({ where: { mint: ev.mint } });
    if (exists === 0) {
      console.error(
        `[indexer] ZeroCapClaimed for mint=${ev.mint} (sig=${txHash}) matched NO TokenLaunch row; the claim is NOT recorded for this mint.`
      );
    }
    // else: already stamped — a replay, nothing to do.
  }
}

/** Decode and write every zerocap event in a transaction. Called from the
 *  launchpad's processTx (the create carries ZeroCapGranted as CPI output)
 *  and from the zerocap leg's own subscription (claims only — that leg skips
 *  transactions the launchpad was invoked in). Returns whether a
 *  handler failed, so processTx can hold its cursor exactly as it does for
 *  launchpad events. */
async function processZeroCapEvents(signature: string, logs: string[]): Promise<boolean> {
  const events = parseZeroCapEventsFromLogs(logs);
  let failed = false;
  for (const ev of events) {
    try {
      await handleZeroCapEvent(ev, signature);
    } catch (e) {
      console.error(`[indexer] handler failed for ${ev.kind}:`, e);
      failed = true;
    }
  }
  return failed;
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
  // Pre-sale raises get their 10-day deadline stamped at the SAME
  // instant the raise opens (founder 2026-08-24) — the RAISE ENDS clock
  // and the (pending) on-chain refund window both count from here.
  const now = new Date();
  const presaleEndsAt =
    ev.launchType === "pump_max" ? presaleDeadlineFrom(now) : null;
  await prisma.tokenLaunch.upsert({
    where: { mint: ev.mint },
    update: {
      // ── IMMUTABLE ON-CHAIN FACTS ONLY ──
      // The lifecycle fields (status, liveAt, presaleEndsAt) are deliberately
      // NOT patched here; they move through the guarded transitions below.
      // This branch runs on every RE-SEEN MarketCreated, and re-seeing one is
      // routine: catch-up walks getSignaturesForAddress newest-first and only
      // reverses within a page, so a create and its later graduate can arrive
      // in the wrong order, and noteUnhandled() pulls the cursor back below
      // old slots to replay them. Writing status: "LIVE" unconditionally
      // therefore walked GRADUATED rows BACKWARDS — re-opening a finished
      // launch, re-stamping its 10-day presale deadline, and flipping pricing
      // off the AMM pool back onto the frozen curve reserves.
      creatorAddress: ev.creator,
      kind: ev.launchType === "pump_max" ? "PUMP_MAX" : "FAIR_LAUNCH",
      createTxHash: txHash,
    },
    create: {
      mint: ev.mint,
      creatorAddress: ev.creator,
      kind: ev.launchType === "pump_max" ? "PUMP_MAX" : "FAIR_LAUNCH",
      status: "LIVE",
      liveAt: now,
      presaleEndsAt,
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

  // ── PENDING/FAILED -> LIVE, AND ONLY THAT DIRECTION ──
  // Guarded so a replay cannot regress a GRADUATED row. `liveAt` rides along
  // inside the same guard, so it records the first flip rather than the most
  // recent replay.
  //
  // ⚠️ FAILED IS INCLUDED, AND IT IS NOT A REGRESSION — IT IS THE RESCUE.
  // FAILED is not an on-chain fact. The janitor writes it to any row that has
  // sat PENDING for five minutes (STALE_PENDING_MS), which is a GUESS that the
  // create never landed. This event is that guess being disproven: the market
  // exists on chain, the creator paid gas, and trades are already indexing.
  // When the update branch above stopped patching lifecycle fields, the only
  // path that could correct such a row went with it — handleTrade rescues only
  // when the row is ABSENT — so a create confirming late left a real token
  // permanently FAILED, which every launch surface filters out and no creator
  // can repair (metadata refuses to re-register a confirmed mint).
  //
  // GRADUATED and LIVE are still excluded, which is the property that guard was
  // added for: those are on-chain facts and a replay must never walk them back.
  await prisma.tokenLaunch.updateMany({
    where: { mint: ev.mint, status: { in: ["PENDING", "FAILED"] } },
    data: { status: "LIVE", liveAt: now },
  });

  // ── THE RAISE DEADLINE IS STAMPED ONCE ──
  // Separate statement, guarded on null rather than on status: the clock starts
  // when the raise opens and must not be pushed out by a re-seen create — that
  // would silently extend a live raise (and, after graduation, resurrect a
  // deadline for a launch that no longer has one).
  if (presaleEndsAt) {
    await prisma.tokenLaunch.updateMany({
      where: { mint: ev.mint, presaleEndsAt: null },
      data: { presaleEndsAt },
    });
  }

  // Audit-trail back-link on the GrindedMint pool — lets ops verify
  // "this claimed mint was used in this tx".
  await prisma.grindedMint.updateMany({
    where: { publicKey: ev.mint, consumedTxHash: null },
    data: { consumedTxHash: txHash },
  });
}

async function handleTrade(
  ev: TradeEvent,
  txHash: string,
  slot: number,
  eventIndex: number
) {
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
    // Crash-recovery bootstrap: the create event was missed, so "now" is
    // the best liveAt we have — the deadline anchors to it the same way
    // (only for a still-raising pump_max; a finalized one has no window).
    const bootNow = new Date();
    await prisma.tokenLaunch.create({
      data: {
        mint: ev.mint,
        creatorAddress: snapshot.creator,
        kind: snapshot.launchType === "pump_max" ? "PUMP_MAX" : "FAIR_LAUNCH",
        // GRADUATED means the DEX pool exists (status graduated AND migrated),
        // not that the curve sold out — `finalized` flips at sellout, before
        // graduate()/migrate() run. Same rule as aggregateSweep (F211).
        status:
          snapshot.status === "graduated" && snapshot.migrated
            ? "GRADUATED"
            : "LIVE",
        presaleEndsAt:
          snapshot.launchType === "pump_max" && !snapshot.finalized
            ? presaleDeadlineFrom(bootNow)
            : null,
        liveAt: bootNow,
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
  //
  // The aggregates are DELTAS, so they may only be applied when the trade row
  // is genuinely new — otherwise a duplicate emit (RPC retry, websocket
  // re-emit, catch-up replay of an already-indexed tx) silently double-counts
  // raisedLamports / circulatingRaw, which drive the curve-fill bar and
  // market cap and have no reconciliation path. `createMany({ skipDuplicates })`
  // is the guard: the unique txHash makes a replay resolve to count 0 with no
  // throw and no read-then-write race, and we bail before the increment.
  // Skipping the virtualSol/virtualToken snapshots on that path is correct too
  // — they're absolute, so the stored pair is either identical or already
  // advanced by a later trade we'd otherwise regress.
  await prisma.$transaction(async (tx) => {
    const inserted = await tx.tokenTrade.createMany({
      data: [
        {
          mint: ev.mint,
          traderAddress: ev.trader,
          side: ev.isBuy ? "BUY" : "SELL",
          solLamports: ev.solDelta,
          tokensRaw: ev.tokenDelta,
          pricePerToken: pricePerToken.toString(),
          txHash,
          // Position within the transaction — see the schema note. Without it
          // a second fill in the same tx collided with the first and its
          // raisedLamports / circulatingRaw deltas were silently dropped.
          eventIndex,
        },
      ],
      skipDuplicates: true,
    });
    if (inserted.count === 0) return;
    await tx.tokenLaunch.update({
      where: { mint: ev.mint },
      data: {
        virtualSolLamports: ev.virtualSol,
        virtualTokenRaw: ev.virtualToken,
        // ── ABSOLUTE FROM CHAIN, NOT A SUM OF EVENT LEGS ──
        // ⚠️ THE MECHANISM THIS USED TO STATE WAS WRONG IN BOTH HALVES.
        // It said real_sol_reserves "moves by the fee-NET amount in BOTH
        // directions" and that the fee "never enters the reserves". Read against
        // programs/sigma-launchpad/src/lib.rs:
        //   buy  (:392) real_sol_reserves += sol_for_curve   — fee-NET
        //        (:414) event sol_amount   = sol_for_curve + fee — fee-GROSS
        //   sell (:507) real_sol_reserves -= sol_out_gross   — fee-GROSS
        //        (:522) event sol_amount   = sol_out         — fee-NET
        // So the reserve moves NET on a buy and GROSS on a sell, the opposite
        // of the event in each case — and the LP leg does not leave the market
        // at all, it moves into m.lp_fee_reserve.
        //
        // The CONCLUSION was right and is unchanged: on a buy the event
        // overstates the reserve movement by the fee, on a sell it understates
        // the withdrawal by the fee, so a running +=/-= of sol_amount drifts
        // ABOVE chain in both directions. The reasoning under it is now the
        // reasoning the code actually supports. So a +=/-= of sol_amount drifts on every
        // fill and runs ABOVE chain by trade_fee_bps of cumulative volume,
        // growing with churn rather than with the raise. That number is a
        // graduation bar (board + launchpad/newest divide it by 85 SOL, the
        // same GRADUATION_SOL_THRESHOLD graduate() tests real_sol_reserves
        // against), so the drift shows a full curve on a market graduate()
        // still rejects. The event carries the real figure; use it.
        //
        // Only FairLaunch and PresaleWhitelist can reach here: lib.rs buy()
        // returns inside its PresaleFixed branch after emitting
        // PresaleContributed, so a fixed-raise presale emits no TradeEvent and
        // this can never fight aggregateSweep's total_contributed write.
        //
        // Fallback keeps the old delta for an event too short to carry the
        // field — never worse than today.
        raisedLamports:
          ev.realSolReserves !== null
            ? ev.realSolReserves
            : ev.isBuy
              ? { increment: ev.solDelta }
              : { decrement: ev.solDelta },
        circulatingRaw: ev.isBuy
          ? { increment: ev.tokenDelta }
          : { decrement: ev.tokenDelta },
      },
    });
  });
}

async function handleGraduated(
  ev: GraduatedEvent,
  txHash: string,
  slot: number
) {
  console.log(
    `[indexer] Graduated mint=${ev.mint} totalSol=${ev.totalSol} sig=${txHash}`
  );
  // ── updateMany, NOT update: A MISSING ROW MUST NOT WEDGE THE INDEXER ──
  // `update` throws P2025 when no row matches, which processTx turns into
  // handlerFailed -> noteUnhandled(slot) -> the cursor is PULLED BACK below
  // that slot and cursorCeiling() caps every future advance at floor - 1. The
  // floor is never cleared, and a replay cannot succeed because the row still
  // will not exist — so one Graduated event for an unknown mint permanently
  // stops ALL launchpad indexing, for every token.
  //
  // Failure direction, chosen deliberately (checklist G): a missed graduation
  // flag on ONE mint we never saw created costs that mint's status field; a
  // wedged cursor costs every other launch's trades, prices and lifecycle
  // indefinitely. The miss is made LOUD rather than silent so it is
  // recoverable — this is not a case where swallowing is acceptable, only one
  // where throwing is worse.
  //
  // ⚠️ graduate() IS NOT THE POOL. The Graduated event lands before
  // init_pool + migrate seed the DEX pool, and status GRADUATED flips every
  // swap panel to dex.swap — so flipping here routed trades to a pool that did
  // not exist yet (POOL_NOT_FOUND) whenever migrate lagged or failed. Record
  // the graduation facts always; flip status only when the chain already says
  // migrated. Otherwise aggregateSweep promotes the row once `migrated` is set
  // (same rule: status graduated AND migrated, F211). A failed read is treated
  // as not-yet-migrated — the sweep heals it on its next pass.
  let migrated = false;
  try {
    const [marketPda] = await import("../src/lib/solana/programs").then((m) =>
      m.deriveSigmaMarket(new PublicKey(ev.mint))
    );
    const acc = await connection.getAccountInfo(marketPda, "confirmed");
    const snap = acc ? decodeMarketAccount(acc.data) : null;
    migrated = !!snap && snap.status === "graduated" && snap.migrated;
  } catch (err) {
    console.warn(
      `[indexer] Graduated mint=${ev.mint}: market read failed, leaving status for the sweep`,
      err
    );
  }
  const flipped = await prisma.tokenLaunch.updateMany({
    where: { mint: ev.mint },
    data: {
      ...(migrated ? { status: "GRADUATED" as const } : {}),
      graduatedAt: new Date(),
      graduateTxHash: txHash,
    },
  });
  if (flipped.count === 0) {
    console.error(
      `[indexer] Graduated for mint=${ev.mint} (sig=${txHash}) matched NO ` +
        `TokenLaunch row — its MarketCreated was never indexed. The graduation ` +
        `is NOT recorded for this mint; everything else keeps indexing. Needs ` +
        `an operator to backfill the row and re-run this signature.`
    );
  }
}

/* ── sigma-dex swap indexing ─────────────────────────────────── */
//
// Second leg of the worker: subscribes to the sigma-dex AMM program and
// materializes SwapEvent emits into the DexSwap table. This is what makes
// referral volume/earnings (/api/wallet/referrals-summary) and per-token
// DEX volume REAL. Fully independent of the launchpad leg above — nothing
// in this section touches TokenLaunch/TokenTrade writes.

/** Decoded sigma-dex SwapEvent (programs/sigma-dex/src/events.rs). */
export interface DexSwapEventDecoded {
  pool: string;
  trader: string;
  /** true = SOL→token (buy), false = token→SOL (sell). */
  solToToken: boolean;
  amountIn: bigint;
  amountOut: bigint;
  solReserves: bigint;
  tokenReserves: bigint;
  // Fee breakdown, lamports (SOL-denominated) — appended fields in the
  // Rust struct, so they sit after token_reserves in the borsh layout.
  creatorFee: bigint;
  referralFee: bigint;
  houseFee: bigint;
  lpFee: bigint;
}

/** Borsh layout after the 8-byte discriminator, mirroring the Rust field
 *  order exactly: pool(32) + trader(32) + sol_to_token(1) + amount_in(8)
 *  + amount_out(8) + sol_reserves(8) + token_reserves(8) + creator_fee(8)
 *  + referral_fee(8) + house_fee(8) + lp_fee(8) = 129 bytes. */
export function decodeSwapEvent(buf: Buffer): DexSwapEventDecoded | null {
  if (!eqDisc(buf, EVENT_DEX_SWAP)) return null;
  if (buf.length < 8 + 129) return null;
  return {
    pool: readPubkey(buf, 8),
    trader: readPubkey(buf, 40),
    solToToken: buf[72] === 1,
    amountIn: readU64LE(buf, 73),
    amountOut: readU64LE(buf, 81),
    solReserves: readU64LE(buf, 89),
    tokenReserves: readU64LE(buf, 97),
    creatorFee: readU64LE(buf, 105),
    referralFee: readU64LE(buf, 113),
    houseFee: readU64LE(buf, 121),
    lpFee: readU64LE(buf, 129),
  };
}

/** SwapEvents emitted by sigma-dex itself, in execution order.
 *
 *  The invoke-stack scoping is a security boundary — without it ANY
 *  program in the tx could `sol_log_data` a fabricated 129-byte payload
 *  matching the SwapEvent discriminator and forge volume/referral-earnings
 *  rows. That walk now lives in programDataLinesFor(), which this shares
 *  with parseEventsFromLogs.
 *
 *  This docblock used to open "Same walk as parseEventsFromLogs", and that
 *  was FALSE when it was written: the launchpad parser had no attribution
 *  at all and decoded every "Program data:" line in the transaction. The
 *  sentence describing a security boundary was the reason nobody looked.
 *  It is true now because both call the same function.
 *
 *  The array ORDER is load-bearing: the i-th SwapEvent pairs with the
 *  i-th `swap` invocation in EXECUTION order (resolveSwapReferrers
 *  enumerates top-level + inner instructions to match), and its
 *  position becomes DexSwap.eventIndex. */
export function parseSwapEventsFromLogs(logs: string[]): DexSwapEventDecoded[] {
  const out: DexSwapEventDecoded[] = [];
  for (const b64 of programDataLinesFor(logs, DEX_PROGRAM_ID.toBase58())) {
    try {
      const buf = Buffer.from(b64, "base64");
      const ev = decodeSwapEvent(buf);
      if (ev) out.push(ev);
    } catch {
      // Malformed base64 or short buffer — skip silently, same
      // resilience contract as the launchpad parser.
    }
  }
  return out;
}

/* ── Pool → mint resolution ── */
//
// SwapEvent carries the pool PDA, not the launch mint the app keys on.
// The pool is deterministically ["pool", mint] under the DEX program, so
// we derive the PDA for every TokenLaunch mint once at startup into a
// Map, and lazily rebuild when an unknown pool shows up (a launch can
// graduate — and get its pool seeded — while the worker is running).

/** Pure derivation: mint list → Map<poolBase58, mintBase58>. */
export function buildDexPoolMap(mints: string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const mint of mints) {
    try {
      const [pool] = deriveDexPool(new PublicKey(mint));
      map.set(pool.toBase58(), mint);
    } catch {
      // A malformed mint string in the DB must not kill the worker.
    }
  }
  return map;
}

let dexPoolToMint = new Map<string, string>();
// Throttle the lazy rebuild — foreign/unknown-pool txs must not turn
// into a DB full-scan per event.
let dexPoolMapRefreshedAt = 0;
const DEX_POOL_MAP_REFRESH_MIN_MS = 30_000;

async function refreshDexPoolMap(): Promise<void> {
  const launches = await prisma.tokenLaunch.findMany({ select: { mint: true } });
  dexPoolToMint = buildDexPoolMap(launches.map((l) => l.mint));
  dexPoolMapRefreshedAt = Date.now();
}

// Pools that already forced a rebuild and STILL didn't resolve — almost
// certainly not one of our launches. Remembered with a TTL so repeated
// swaps on a foreign pool can't turn into a DB rebuild per event, while a
// BRAND-NEW pool (a launch's first DEX swap landing seconds after the last
// rebuild) bypasses the 30s throttle and resolves immediately instead of
// being dropped inside the throttle window.
const dexPoolMissedAt = new Map<string, number>();
const DEX_POOL_MISS_TTL_MS = 5 * 60_000;

/** Map a pool PDA back to its launch mint; on a miss, rebuild the map in
 *  case the launch appeared after startup. The 30s throttle only applies
 *  to pools that a rebuild ALREADY failed to resolve recently — a
 *  first-sighting miss always refreshes. */
async function resolveDexPoolMint(pool: string): Promise<string | null> {
  const hit = dexPoolToMint.get(pool);
  if (hit) return hit;
  const now = Date.now();
  const lastMiss = dexPoolMissedAt.get(pool);
  const throttleElapsed =
    now - dexPoolMapRefreshedAt >= DEX_POOL_MAP_REFRESH_MIN_MS;
  const firstSighting =
    lastMiss === undefined || now - lastMiss >= DEX_POOL_MISS_TTL_MS;
  if (throttleElapsed || firstSighting) {
    await refreshDexPoolMap();
    const resolved = dexPoolToMint.get(pool);
    if (resolved) {
      dexPoolMissedAt.delete(pool);
      return resolved;
    }
  }
  dexPoolMissedAt.set(pool, now);
  // Bound the miss cache — evict the oldest insertion once it grows.
  if (dexPoolMissedAt.size > 512) {
    const oldest = dexPoolMissedAt.keys().next().value;
    if (oldest !== undefined) dexPoolMissedAt.delete(oldest);
  }
  return null;
}

/* ── Referrer extraction ── */
//
// SwapEvent does NOT carry the referrer pubkey — only referral_fee. The
// wallet actually paid lives in the swap INSTRUCTION's optional accounts,
// so when referral_fee > 0 we fetch the transaction and read account
// index SWAP_REFERRER_ACCOUNT_INDEX (8) of each `swap` instruction.
// Anchor encodes an omitted optional account as the program id itself.

/** getTransaction with a small bounded retry. The live onLogs handler
 *  fires at `confirmed`, but some RPC backends briefly return null from
 *  getTransaction at the same commitment (WS-vs-HTTP node race) — without
 *  the retry a paid referral would be written with a null referrer. */
async function getTransactionWithRetry(signature: string) {
  for (let attempt = 1; ; attempt++) {
    const tx = await connection.getTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    if (tx || attempt >= 3) return tx;
    await new Promise((r) => setTimeout(r, 500 * attempt));
  }
}

/** Fetch the tx and return the referrer wallet (or null for Anchor-None)
 *  for EVERY `swap` invocation — top-level AND CPI (inner) — in execution
 *  order, so index i pairs with the i-th SwapEvent from the logs even
 *  when a foreign program CPI-wraps a swap in the same tx as a direct
 *  one (zipping only top-level ixs would credit the wrong wallet).
 *  Execution order = each top-level instruction followed by its inner
 *  instructions (meta.innerInstructions groups, flattened in order);
 *  sigma-dex never CPIs into itself, so this enumeration matches the
 *  order the swap frames emitted their events.
 *  Returns null when the tx could not be fetched at all — the caller
 *  distinguishes "unresolved" (retryable) from "no referrer". */
async function resolveSwapReferrers(
  signature: string
): Promise<(string | null)[] | null> {
  const tx = await getTransactionWithRetry(signature);
  if (!tx) return null;
  const keys = tx.transaction.message.getAccountKeys({
    accountKeysFromLookups: tx.meta?.loadedAddresses ?? undefined,
  });
  const out: (string | null)[] = [];
  const pushIfSwap = (
    programIdIndex: number,
    accountIdxs: readonly number[],
    data: Buffer
  ) => {
    const programId = keys.get(programIdIndex);
    if (!programId?.equals(DEX_PROGRAM_ID)) return;
    if (!eqDisc(data, IX_DEX_SWAP)) return;
    const refIdx = accountIdxs[SWAP_REFERRER_ACCOUNT_INDEX];
    const referrer = refIdx !== undefined ? keys.get(refIdx) : undefined;
    out.push(
      // Program id at the slot = Anchor `None` (no referrer supplied).
      !referrer || referrer.equals(DEX_PROGRAM_ID) ? null : referrer.toBase58()
    );
  };
  // Inner instructions grouped by their parent top-level index. Inner ix
  // data is base58 in the RPC response (top-level is already bytes).
  const innerByParent = new Map<
    number,
    { programIdIndex: number; accounts: number[]; data: string }[]
  >();
  for (const group of tx.meta?.innerInstructions ?? []) {
    innerByParent.set(group.index, group.instructions);
  }
  tx.transaction.message.compiledInstructions.forEach((ix, i) => {
    pushIfSwap(ix.programIdIndex, ix.accountKeyIndexes, Buffer.from(ix.data));
    for (const inner of innerByParent.get(i) ?? []) {
      pushIfSwap(
        inner.programIdIndex,
        inner.accounts,
        Buffer.from(bs58.decode(inner.data))
      );
    }
  });
  return out;
}

/* ── DEX tx processor ── */

async function processDexTx(signature: string, slot: number, logs: string[]) {
  const events = parseSwapEventsFromLogs(logs);
  if (events.length === 0) return;

  // Solana truncates a tx's log buffer past the limit — and getTransaction
  // returns the SAME truncated meta.logMessages, so a replay can't recover
  // events lost after the cut either. Surface it loudly (manual backfill
  // from instruction data is possible) and keep the cursor pinned below.
  const truncated = logs.some((l) => l.startsWith("Log truncated"));
  if (truncated) {
    console.error(
      `[indexer] dex tx ${signature} logs are TRUNCATED — SwapEvents after the cut are unrecoverable from logs; manual backfill may be required`
    );
  }

  // One tx fetch covers every swap in the tx — only paid when at least
  // one event actually routed a referral slice.
  //
  // ⚠️ referral_fee == 0 DOES NOT MEAN SIGMA TOOK THE SLICE. This said "the
  // share folded to the House", the retired model's destination. sigma-dex's
  // `compute_fees` adds the slice to the CREATOR's leg on every non-`Payable`
  // referrer state (absent, self, or non-System-owned), so a zero referral_fee
  // means the creator kept their whole leg — it is visible in the same event's
  // creator_fee, which carries the gross leg on those rows. House is its own
  // constant either way. What the zero still licenses is the only thing this
  // code needs from it: there is no payee to resolve, so `referrerAddress` is
  // null by rule and the tx fetch can be skipped.
  // `null` ≠ [] here: null means "could not resolve" (fetch failed or
  // event/instruction counts diverged) — paid-referral rows then land
  // with a null referrer AND the cursor stays put, so a restart's
  // catch-up replays the tx and the upsert's update branch backfills.
  let referrers: (string | null)[] | null = [];
  if (events.some((ev) => ev.referralFee > 0n)) {
    try {
      referrers = await resolveSwapReferrers(signature);
    } catch (e) {
      console.error(`[indexer] dex referrer fetch ${signature} failed:`, e);
      referrers = null;
    }
    // Zip guard: index-pairing is only sound when the instruction walk
    // found exactly one `swap` invocation per event. A mismatch (e.g.
    // truncation ate an event) could credit fees to the WRONG wallet —
    // store null for every row instead of guessing.
    if (referrers && referrers.length !== events.length) {
      console.warn(
        `[indexer] dex tx ${signature}: ${events.length} SwapEvents vs ${referrers.length} swap instructions — storing null referrers rather than guessing`
      );
      referrers = null;
    }
  }

  let fullyHandled = !truncated;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    try {
      const mint = await resolveDexPoolMint(ev.pool);
      if (!mint) {
        // Not one of our launches — skip rather than write an orphan row.
        // fullyHandled stays false so the cursor doesn't advance past a
        // tx whose events never landed (a restart can then repair it).
        console.warn(
          `[indexer] dex swap for unknown pool ${ev.pool} sig=${signature}; skipping`
        );
        fullyHandled = false;
        continue;
      }
      const referrerAddress =
        ev.referralFee > 0n ? (referrers ? referrers[i] ?? null : null) : null;
      if (ev.referralFee > 0n && referrerAddress === null) {
        console.warn(
          `[indexer] dex swap ${signature}#${i} paid referral_fee=${ev.referralFee} but no referrer resolved from the tx`
        );
        // Row lands (volume/fees are real) but the referrer is missing —
        // hold the cursor so a catch-up replay can backfill it.
        fullyHandled = false;
      }
      await prisma.dexSwap.upsert({
        // Composite key — a tx with multiple swap instructions produces
        // one row per event; replays hit the same key.
        where: { txSig_eventIndex: { txSig: signature, eventIndex: i } },
        create: {
          txSig: signature,
          eventIndex: i,
          mint,
          pool: ev.pool,
          traderAddress: ev.trader,
          solToToken: ev.solToToken,
          // GROSS SOL leg on BOTH sides, so buy and sell volume are
          // symmetric. The event's amount_in on a buy is already gross
          // (fees are skimmed FROM it); amount_out on a sell is the
          // trader's NET (out_gross - all fees), so add the fee legs
          // back to recover out_gross. Storing net sells would make a
          // round-trip undercount its sell side by the fee take.
          solLamports: ev.solToToken
            ? ev.amountIn
            : ev.amountOut + ev.creatorFee + ev.referralFee + ev.houseFee + ev.lpFee,
          // Token side: output on a buy, input on a sell.
          tokensRaw: ev.solToToken ? ev.amountOut : ev.amountIn,
          referralLamports: ev.referralFee,
          creatorLamports: ev.creatorFee,
          houseLamports: ev.houseFee,
          lpLamports: ev.lpFee,
          referrerAddress,
          slot: BigInt(slot),
        },
        // Replays are no-ops EXCEPT for the referrer: a row first written
        // while the tx fetch was failing carries null, and a later replay
        // that resolves the wallet fills it in (the value is deterministic
        // from the tx, so re-writing an already-set referrer is harmless).
        update: { referrerAddress: referrerAddress ?? undefined },
      });
    } catch (e) {
      console.error(`[indexer] dex swap handler ${signature}#${i} failed:`, e);
      // Keep processing the tx's remaining events — same partial-success
      // policy as the launchpad processTx.
      fullyHandled = false;
    }
  }
  // Advance the DEX leg's OWN cursor (never the shared launchpad one), and
  // only when every event landed completely: the catch-up skip check is a
  // strict `slot < startSlot`, so an incompletely-handled tx left at or
  // above the cursor gets replayed on the next restart.
  if (!fullyHandled) {
    // Same floor as the launchpad leg. Without it this gate was decorative:
    // the next fully-handled tx at a higher slot pushed the cursor past this
    // one through Math.max, and catch-up's strict `slot < startSlot` then
    // skipped it forever.
    noteUnhandled(slot, true);
  } else {
    const nextDex = Math.min(
      Math.max(lastProcessedDexSlot, slot),
      cursorCeiling(true)
    );
    if (nextDex > lastProcessedDexSlot) {
      lastProcessedDexSlot = nextDex;
      writeSlotCache(DEX_SLOT_CACHE_PATH, lastProcessedDexSlot);
    }
  }
}

/** DEX-side catch-up, mirroring catchUpFromSlot: walk the DEX program's
 *  signatures newest-first until we pass the cached slot, replaying each
 *  tx through processDexTx (idempotent upserts make overlap safe). The
 *  launchpad leg has the 5-minute sweep as a second safety net; the DEX
 *  leg has only this + the WS auto-reconnect, so it matters more here. */
async function catchUpDexFromSlot(startSlot: number) {
  console.log(`[indexer] dex catching up from slot ${startSlot}…`);
  let before: string | undefined = undefined;
  let pageCount = 0;
  while (true) {
    pageCount++;
    if (pageCount > 50) {
      console.warn("[indexer] dex catch-up walked >50 pages; stopping.");
      break;
    }
    const sigs = await connection.getSignaturesForAddress(
      DEX_PROGRAM_ID,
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
      if (s.err) continue; // tx failed on-chain
      const tx = await connection.getTransaction(s.signature, {
        commitment: "confirmed",
        maxSupportedTransactionVersion: 0,
      });
      if (!tx?.meta?.logMessages) continue;
      await processDexTx(s.signature, s.slot, tx.meta.logMessages);
    }
    if (hitStart) break;
    before = sigs[0]?.signature;
    if (!before) break;
  }
  console.log("[indexer] dex catch-up done.");
}

/* ── Main loop ───────────────────────────────────────────────── */

let lastProcessedSlot = readSlotCache(SLOT_CACHE_PATH);
/** True while catchUpFromSlot is walking history.
 *  Declared beside lastProcessedSlot because it gates writes to it: during a
 *  catch-up the slot advances in memory but is persisted only once, at the
 *  end. See catchUpFromSlot for why per-transaction persistence is unsafe. */
let catchUpInProgress = false;

/**
 * The LOWEST slot whose work did not fully land, per leg. Null = nothing
 * outstanding.
 *
 * ── WHY A FLOOR AND NOT JUST "DON'T ADVANCE ON FAILURE" ──
 * Refusing to advance on the failing transaction is not enough, because the
 * cursor is `Math.max(cursor, slot)`: tx A at slot 100 fails and is skipped,
 * then tx B at slot 110 succeeds and pushes the cursor to 110 — straight past
 * 100. The gate looks correct and does nothing, since catch-up's skip test is
 * a strict `slot < startSlot`.
 *
 * This is the hole in my OWN earlier fix to processTx, found when round 2
 * flagged the identical shape on the DEX leg. Both legs now clamp: the cursor
 * may never pass the earliest slot still outstanding.
 *
 * ── NEITHER FLOOR IS EVER CLEARED, AND THAT IS THE DESIGN ──
 * Nothing resets these to null; only a process restart does (module reload).
 * So after a failure at slot S the cursor is pinned at S-1 for the rest of the
 * run — `Math.min(Math.max(lastProcessedSlot, slot), cursorCeiling(false))` in
 * processTx can never exceed S-1 again — and the on-disk slot cache with it.
 * In the normal case that is simply true: catch-up runs ONCE at boot (main)
 * and the live onLogs feed does not re-deliver S, so the work IS still
 * outstanding. handleGraduated's docblock states the same rule.
 *
 * The one case where the floor over-holds is the slot's work landing later
 * in-process anyway — a duplicate WS emit, or an RPC retry. Cost: a redundant
 * replay from S-1 after the next restart (idempotent — handleTrade uses
 * createMany({ skipDuplicates }), DexSwap upserts) and a slot cache reading
 * lower than reality. Clearing the floor on a later success would have to
 * prove EVERY event at that slot landed; getting that wrong reopens
 * regression #4 in docs/regression-checklist.md — a permanent hole in the
 * index, which is far worse than a stale cursor. Do not "fix" this.
 */
let earliestUnhandledSlot: number | null = null;
let earliestUnhandledDexSlot: number | null = null;

/**
 * Record a slot whose events did not fully land, so the cursor stops below it —
 * and PULL THE CURSOR BACK if it has already gone past.
 *
 * The pull-back is not hypothetical. Catch-up walks pages newest-first and only
 * reverses WITHIN a page, so a lower slot is routinely processed after a higher
 * one; a failure discovered then sits behind a cursor that has already moved.
 * Clamping only future advances leaves exactly the hole this exists to close.
 * (Found by running the sequence rather than reasoning about it: a failure at
 * 98 arriving after the cursor reached 99 was silently skipped.)
 *
 * Moving a cursor backwards is safe here — replay is idempotent (handleTrade
 * uses createMany({ skipDuplicates }) and gates aggregates on a real insert;
 * DexSwap upserts on a composite key) — and the alternative is a permanent hole.
 */
function noteUnhandled(slot: number, dex: boolean): void {
  if (dex) {
    if (earliestUnhandledDexSlot === null || slot < earliestUnhandledDexSlot) {
      earliestUnhandledDexSlot = slot;
    }
    if (lastProcessedDexSlot >= slot) {
      lastProcessedDexSlot = slot - 1;
      writeSlotCache(DEX_SLOT_CACHE_PATH, lastProcessedDexSlot);
    }
    return;
  }
  if (earliestUnhandledSlot === null || slot < earliestUnhandledSlot) {
    earliestUnhandledSlot = slot;
  }
  if (lastProcessedSlot >= slot) {
    lastProcessedSlot = slot - 1;
    if (!catchUpInProgress) writeSlotCache(SLOT_CACHE_PATH, lastProcessedSlot);
  }
}

/** Highest slot the cursor may take: never at or past anything outstanding. */
function cursorCeiling(dex: boolean): number {
  const floor = dex ? earliestUnhandledDexSlot : earliestUnhandledSlot;
  return floor === null ? Number.MAX_SAFE_INTEGER : floor - 1;
}
// DEX leg's own cursor — see DEX_SLOT_CACHE_PATH for why it's separate.
let lastProcessedDexSlot = readSlotCache(DEX_SLOT_CACHE_PATH);

async function processTx(signature: string, slot: number, logs: string[]) {
  const events = parseEventsFromLogs(logs);
  // Zero Capital's grant rides the create transaction as CPI output, so a
  // launchpad transaction with no launchpad events of its own still has
  // nothing of ours to read — the early return stands.
  if (events.length === 0) return;
  let handlerFailed = false;
  // Indexed, because handleTrade needs the event's position within the
  // transaction as part of its dedupe key — see TokenTrade.eventIndex.
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    try {
      if (ev.kind === "market_created") {
        await handleMarketCreated(ev, signature, slot);
      } else if (ev.kind === "trade") {
        await handleTrade(ev, signature, slot, i);
      } else if (ev.kind === "graduated") {
        await handleGraduated(ev, signature, slot);
      }
    } catch (e) {
      console.error(`[indexer] handler failed for ${ev.kind}:`, e);
      // Keep processing other events from this tx — partial success
      // beats a full retry that would re-emit successful writes.
      handlerFailed = true;
    }
  }
  // AFTER the launchpad events: handleMarketCreated has upserted the row the
  // grant is written to. Same cursor rule — a failed grant write holds the
  // slot so the replay can land it (idempotent, see handleZeroCapEvent).
  if (await processZeroCapEvents(signature, logs)) handlerFailed = true;

  // THE CHALLENGE CRANK, off every trade on a Zero Capital mint: the price
  // just moved, so re-read the hold from chain and challenge a dip. Outside
  // the cursor rule — a challenge is a chain action the next trade or the
  // sweep re-attempts, not a write this slot must land — so it never holds
  // the slot, and it is awaited so the signer is used one tx at a time.
  if (ZEROCAP_CRANK) {
    const traded = new Set(events.filter((e) => e.kind === "trade").map((e) => e.mint));
    for (const mint of traded) {
      const row = await prisma.tokenLaunch.findUnique({ where: { mint }, select: { zeroCapGrant: true } });
      if (row?.zeroCapGrant == null) continue;
      try {
        await maybeChallengeZeroCap(mint, `trade ${signature.slice(0, 8)}…`);
      } catch (e) {
        console.error(`[indexer] zerocap crank for mint=${mint} failed:`, e);
      }
    }
  }

  // ── DO NOT ADVANCE PAST WORK THAT FAILED ──
  // The cursor used to move and PERSIST unconditionally, immediately after a
  // catch that swallows handler errors. So a transient failure — the database
  // briefly unreachable, a constraint conflict — logged a line, advanced the
  // slot past that transaction, and wrote it to disk. The event was then
  // unreachable forever: the next catch-up starts after it.
  //
  // Re-processing is safe, which is what makes holding the cursor the right
  // call: handleTrade inserts with `createMany({ skipDuplicates })` and only
  // moves the launch aggregates when a row actually inserted, and
  // handleGraduated is an updateMany. A replay writes nothing twice.
  //
  // ⚠️ THE TRADE THIS MAKES: an event that fails EVERY time now wedges the
  // cursor instead of being skipped. That is deliberate — silent loss is not
  // repairable after the fact and a wedge is. But be exact about how visible
  // the wedge is, because this comment used to overstate it: status.sh's
  // cursor-health section runs scripts/ops/cursor-freshness.ts over
  // ChainCursor rows, and THIS indexer writes no ChainCursor row (its cursor
  // is the file at SLOT_CACHE_PATH); status.sh's own indexer section is a
  // bare pgrep. Nothing alarms on a frozen launchpad slot today — the
  // evidence is the error line below naming the handler and the event kind,
  // plus a slot cache that stops moving. Wiring a real lag check for this
  // leg is the follow-up this trade actually assumes. If this stalls, the log line above names the
  // handler and the event kind.
  if (handlerFailed) {
    // Remember the slot, do not merely skip it: a LATER successful tx would
    // otherwise carry the cursor past this one via Math.max.
    noteUnhandled(slot, false);
    console.error(
      `[indexer] NOT advancing the slot cursor past ${slot} (tx ${signature}) — ` +
        `a handler failed and the event would otherwise be skipped permanently.`
    );
    return;
  }

  const next = Math.min(Math.max(lastProcessedSlot, slot), cursorCeiling(false));
  if (next > lastProcessedSlot) {
    lastProcessedSlot = next;
    // During catch-up the cursor is persisted ONCE, at the end — see
    // catchUpFromSlot for why writing it per-transaction is unsafe there.
    if (!catchUpInProgress) writeSlotCache(SLOT_CACHE_PATH, lastProcessedSlot);
  }
}

async function catchUpFromSlot(startSlot: number) {
  console.log(`[indexer] catching up from slot ${startSlot}…`);
  // ── THE CURSOR IS PERSISTED ONCE, AT THE END, NOT PER TRANSACTION ──
  // getSignaturesForAddress walks NEWEST-FIRST. Each page is reversed so its
  // own transactions run oldest-first, but page 1 is still the most RECENT
  // batch — so within seconds of starting, lastProcessedSlot is near chain
  // head while pages 2..N (the OLDER history this catch-up exists to replay)
  // have not been touched.
  //
  // With the cursor written per transaction, a crash, a restart or an RPC
  // failure at that point left "caught up to head" on disk while a hole
  // remained in the middle. The next boot would start after the hole and never
  // look back, and nothing downstream would report anything wrong.
  //
  // Suppressing the write until a clean finish makes an interrupted catch-up
  // simply repeat itself, which is safe: handleTrade inserts with
  // createMany({ skipDuplicates }) and only moves aggregates when a row really
  // inserted, and handleGraduated is an updateMany.
  catchUpInProgress = true;
  try {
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
    // Only a clean walk earns the cursor. An exception leaves the on-disk
    // value untouched, so the next boot replays this range instead of
    // skipping it.
    writeSlotCache(SLOT_CACHE_PATH, lastProcessedSlot);
    console.log("[indexer] catch-up done.");
  } finally {
    catchUpInProgress = false;
  }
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

  // ── sigma-dex leg ──
  // Same sentinel convention as the launchpad guard above, but warn-only:
  // an unset NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID must not take down launchpad
  // indexing (the DEX may simply not be deployed yet on this cluster).
  if (DEX_PROGRAM_ID.equals(PublicKey.default)) {
    console.warn(
      "[indexer] NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID is unset or invalid — DEX swap indexing disabled; launchpad indexing continues."
    );
  } else {
    // Prime pool→mint before any event can arrive, so the common path
    // never touches the DB for resolution.
    await refreshDexPoolMap();
    console.log(
      `[indexer] dex program=${DEX_PROGRAM_ID.toBase58()} poolMap=${dexPoolToMint.size} pools lastDexSlot=${lastProcessedDexSlot}`
    );
    // The DEX catch-up starts from the DEX leg's OWN cursor — never from
    // `lastProcessedSlot`, which the launchpad catch-up/subscription above
    // has already advanced to the launchpad tip by this point (using it
    // would skip every DEX swap from an outage window).
    if (lastProcessedDexSlot > 0) {
      try {
        await catchUpDexFromSlot(lastProcessedDexSlot);
      } catch (e) {
        console.error("[indexer] dex catch-up failed (continuing live):", e);
      }
    }
    const dexSubId = connection.onLogs(
      DEX_PROGRAM_ID,
      async (logInfo, ctx) => {
        const { signature, err } = logInfo;
        if (err) return; // tx failed on-chain
        try {
          await processDexTx(signature, ctx.slot, logInfo.logs);
        } catch (e) {
          console.error(`[indexer] processDexTx ${signature} failed:`, e);
        }
      },
      "confirmed"
    );
    console.log(`[indexer] subscribed dex onLogs subId=${dexSubId}`);
  }

  // ── sigma_zerocap leg (Zero Capital claims) ──
  // `onLogs(program)` is a subscription BY MENTION, so this leg receives the
  // create transaction too — `create_launch_zerocap` names sigma_zerocap as
  // the program it CPIs, so the id is among the create's account keys. The
  // grant on that transaction is the LAUNCHPAD leg's to write: processTx
  // upserts the row from MarketCreated first and only then writes the grant,
  // while this leg has no row to write into yet (the metadata POST lands
  // after the create confirms), so handling the create here raced the
  // upsert and logged a false "grant NOT recorded" once per launch. This
  // leg therefore SKIPS any transaction the launchpad program was invoked
  // in (its top-level `invoke [1]` line) and handles only what the
  // launchpad leg can never see: claims, which are transactions to
  // sigma_zerocap alone. Warn-only when unset, like the DEX leg. NO
  // persisted cursor and NO catch-up for this leg (deliberate, stated): a
  // claim missed during an outage leaves `zeroCapClaimedAt` NULL for a grant
  // the chain says is claimed — a stale "locked" readout on one creator's
  // card, never a wrong figure — and the chain's `ZeroCapGrant.claimed_at`
  // is the authority any surface can re-read. A cursor here would be a third
  // slot file to keep honest for an event that fires once per launch.
  if (!ZEROCAP_PROGRAM_ID) {
    zeroCapDisabledOnce();
  } else {
    const zeroCapSubId = connection.onLogs(
      ZEROCAP_PROGRAM_ID,
      async (logInfo) => {
        const { signature, err } = logInfo;
        if (err) return; // tx failed on-chain
        // The launchpad leg owns this transaction (see the comment above).
        if (logInfo.logs.some((l) => l.startsWith(LAUNCHPAD_TOP_LEVEL_INVOKE))) return;
        try {
          await processZeroCapEvents(signature, logInfo.logs);
        } catch (e) {
          console.error(`[indexer] processZeroCapEvents ${signature} failed:`, e);
        }
      },
      "confirmed"
    );
    console.log(
      `[indexer] subscribed zerocap onLogs subId=${zeroCapSubId} program=${ZEROCAP_PROGRAM_ID.toBase58()} (claims, arms and challenges; the create's grant rides the launchpad leg)`
    );
    // The challenge crank's sweep. The per-trade path (processTx) is the
    // primary challenger; this catches a dip whose trade the subscription
    // dropped, so an armed hold is never left to ride a missed websocket.
    if (!ZEROCAP_CRANK) {
      zeroCapCrankOffOnce();
    } else {
      console.log(
        `[indexer] zerocap challenge crank ON signer=${ZEROCAP_CRANK.publicKey.toBase58()} sweep every ${ZEROCAP_CRANK_SWEEP_MS / 1000}s`
      );
      setInterval(() => void sweepZeroCapHolds(), ZEROCAP_CRANK_SWEEP_MS);
    }
  }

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

function readSlotCache(cachePath: string): number {
  try {
    const s = fs.readFileSync(cachePath, "utf8").trim();
    const n = Number(s);
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

function writeSlotCache(cachePath: string, slot: number) {
  try {
    fs.writeFileSync(cachePath, String(slot), "utf8");
  } catch {
    /* ignore — cache is an optimization, not a correctness store */
  }
}

// Harness escape hatch: decode-verification scripts import this module for
// the exported SwapEvent decoder / pool-map builder without spinning up the
// live worker. Unset (the normal case) → identical behavior to before.
if (process.env.INDEXER_HARNESS !== "1") {
  main().catch((e) => {
    console.error("[indexer] fatal:", e);
    process.exit(1);
  });
}
