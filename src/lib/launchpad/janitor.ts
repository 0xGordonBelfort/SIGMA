// janitor — two periodic maintenance jobs that ride alongside the
// aggregate sweep in the indexer worker's 5-minute tick:
//
//   1. Stale PENDING flip — rows that wrote metadata but never had
//      the on-chain create tx confirm (the user closed the modal,
//      RPC dropped, wallet refused to sign mid-pipeline). After a
//      grace window of no writes at all (default 5 minutes) we flip
//      them to FAILED so they stop blocking the user's mint claim +
//      drop off the "your pending launches" rail.
//   2. Holder count refresh — counts distinct non-zero ATAs per
//      mint via `getProgramAccounts(TOKEN_PROGRAM, filter=mint)`.
//      Cheap enough at our scale (one batched RPC call per mint).
//      Stored in TokenLaunch.holderCount; surfaces on cue cards.
//
// ⚠️ THIS HEADER DESCRIBED A FILE THAT NO LONGER EXISTS.
// It cited `whereLive` filters — a name that appears NOWHERE in the repo except
// in this sentence — and described job 1 as reaping on elapsed time alone,
// which is the exact rule the body below calls a defect and replaced: the
// janitor now asks the CHAIN and reaps only what the chain says never existed.
// Both jobs are idempotent and bounded by their own WHERE clauses (status,
// updatedAt, chain), and every status write is compare-and-set, so a re-run
// cannot double-update or touch a row another writer has moved on.

import type { PrismaClient } from "@prisma/client";
import { Connection, PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";

import { decodeMarketAccount } from "@/lib/solana/marketDecode";
import {
  deriveSigmaMarket,
  deriveSigmaVault,
  deriveSigmaVaultAuthority,
} from "@/lib/solana/programs";
import { deriveDexPool } from "@/lib/solana/dexPrograms";

// 5 minutes — generous enough that a slow Solana confirm has time to land.
//
// ⚠️ VALIDATED, NOT JUST DEFAULTED. `Number(env ?? 5 * 60_000)` looks safe and
// is not: `??` only substitutes on UNDEFINED, and dotenv turns a bare
// `STALE_PENDING_MS=` line into "". Number("") is 0, which makes the cutoff
// `now` and matches every PENDING row one millisecond old — including a launch
// a creator is mid-signing. And `STALE_PENDING_MS=5m` gives NaN, so
// `new Date(NaN)` is an Invalid Date, the Prisma call throws, and the holder
// refresh downstream never runs either.
//
// A floor rather than just a finite check: a 1-second window is not a
// misconfiguration the job should honour, it is one it should refuse.
export const STALE_PENDING_FLOOR_MS = 60_000;
export const STALE_PENDING_DEFAULT_MS = 5 * 60_000;

/** Exported so scripts/verify-janitor.ts can exercise every input shape — a
 *  module-level const evaluated once is otherwise untestable, and "" and "5m"
 *  are exactly the inputs that broke it. */
export function resolveStalePendingMs(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return STALE_PENDING_DEFAULT_MS;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < STALE_PENDING_FLOOR_MS) {
    console.warn(
      `[janitor] STALE_PENDING_MS=${JSON.stringify(raw)} is not a duration of at least ` +
        `${STALE_PENDING_FLOOR_MS}ms — using the 5-minute default rather than reaping early.`
    );
    return STALE_PENDING_DEFAULT_MS;
  }
  return n;
}

const STALE_PENDING_MS = resolveStalePendingMs(process.env.STALE_PENDING_MS);

export interface JanitorStats {
  staleFlipped: number;
  holdersUpdated: number;
  holdersErrors: number;
}

export async function runJanitor(
  prisma: PrismaClient,
  connection: Connection
): Promise<JanitorStats> {
  // ⚠️ ISOLATED. These used to be two awaits in a row with nothing between
  // them, so a throw in the first — an Invalid Date from a malformed env value
  // was enough — silently stopped holder counts refreshing for every launch.
  // Two jobs on one schedule are still two jobs.
  let staleFlipped = 0;
  try {
    staleFlipped = await flipStalePending(prisma, connection);
  } catch (e) {
    console.error("[janitor] flipStalePending failed (holder refresh continues):", e);
  }
  const { updated, errors } = await refreshHolderCounts(prisma, connection);
  return {
    staleFlipped,
    holdersUpdated: updated,
    holdersErrors: errors,
  };
}

/** Flip TokenLaunch rows that have been in PENDING status longer
 *  than `STALE_PENDING_MS` to FAILED. The row stays for audit
 *  (we don't delete it) — it just stops showing up on cue cards.
 *  Returns the number of rows flipped.
 *
 *  ⚠️ Anchored on `updatedAt`, NOT `createdAt`. The metadata route
 *  deliberately lets a creator re-save a PENDING row (close the
 *  modal mid-signing, re-open, retry) — on `createdAt` that retry
 *  did nothing to the clock, so a draft still got reaped 5 minutes
 *  after its FIRST save no matter how many times the creator came
 *  back. Once FAILED it can never be re-edited: the metadata route
 *  409s every retry with "metadata is frozen". `updatedAt` makes
 *  the grace window mean "abandoned for 5 minutes", which is what
 *  the job is actually for. */
export async function flipStalePending(
  prisma: PrismaClient,
  connection: Connection
): Promise<number> {
  const cutoff = new Date(Date.now() - STALE_PENDING_MS);
  const candidates = await prisma.tokenLaunch.findMany({
    // Solana only: a Robinhood row's mint is a 0x address and has no Market PDA.
    where: { status: "PENDING", updatedAt: { lt: cutoff }, chain: "solana" },
    select: { id: true, mint: true },
    take: 100, // getMultipleAccountsInfo caps here
  });
  if (candidates.length === 0) return 0;

  // ⚠️ ASK THE CHAIN. A CLOCK IS NOT EVIDENCE.
  // This flipped on elapsed time alone, and FAILED is not recoverable by anyone:
  // metadata/route.ts 409s "metadata is frozen" on every retry, so a creator
  // whose launch DID confirm loses it. And the losing path is ordinary — the
  // metadata route deliberately writes PENDING when verifyCreateLaunch hits an
  // RPC error ("An RPC outage is not a failed launch"), and the indexer is a
  // hand-run sidecar that can start late with a cleared slot cache and skip
  // catch-up entirely. Then the janitor's first tick reaps a live market.
  //
  // The Market PDA existing is the definitive signal, and runJanitor already
  // holds the Connection for holder counts.
  let pdas: PublicKey[];
  try {
    pdas = candidates.map((c) => deriveSigmaMarket(new PublicKey(c.mint))[0]);
  } catch (e) {
    console.error("[janitor] could not derive market PDAs; flipping nothing:", e);
    return 0;
  }
  const infos = await connection.getMultipleAccountsInfo(pdas, "confirmed");

  const toFail: string[] = [];
  const toRevive: string[] = [];
  const toGraduate: string[] = [];
  infos.forEach((info, i) => {
    const row = candidates[i]!;
    if (info === null) {
      // Definitively absent: the create never landed. FAILED is correct.
      toFail.push(row.id);
      return;
    }
    // ⚠️ THE SNAPSHOT WAS DECODED, USED FOR TRUTHINESS, AND THROWN AWAY.
    // `else if (decodeMarketAccount(info.data))` never bound the result, so a
    // market that had already GRADUATED on chain was promoted to LIVE — the
    // decode proves the account exists, not what state it is in.
    // aggregateSweep does this correctly two files away
    // (`snap.finalized || snap.status === "graduated"`); the janitor asked the
    // same question and discarded the answer.
    const snap = decodeMarketAccount(info.data);
    if (!snap) {
      // Exists but does not decode: neither promote nor reap. Ambiguity is not
      // a licence to act.
      return;
    }
    // Graduated = migrated into the DEX pool (aggregateSweep's rule): a
    // sold-out curve awaiting graduate/migrate is LIVE, not GRADUATED, or
    // every swap panel would route to a pool that does not exist yet.
    if (snap.status === "graduated" && snap.migrated) {
      toGraduate.push(row.id);
    } else {
      // It landed and is live. The row is wrong, not the chain — heal it.
      toRevive.push(row.id);
    }
  });

  if (toGraduate.length > 0) {
    await prisma.tokenLaunch.updateMany({
      where: { id: { in: toGraduate }, status: "PENDING" },
      data: { status: "GRADUATED", graduatedAt: new Date() },
    });
    console.warn(
      `[janitor] ${toGraduate.length} PENDING row(s) are already GRADUATED on chain — corrected, not promoted`
    );
  }

  if (toRevive.length > 0) {
    // ⚠️ `status: "PENDING"` IN THE WHERE, NOT JUST THE ID.
    // Candidates are selected at T0, then getMultipleAccountsInfo is awaited —
    // a multi-hundred-ms round trip for up to 100 accounts. A write keyed on
    // `id` alone applies a decision made BEFORE that trip to a row another
    // writer may have moved during it. Adding the status makes the update a
    // compare-and-set: it changes only rows still in the state the decision was
    // made about, and silently no-ops on the rest, which is the correct
    // outcome — the other writer had fresher information.
    await prisma.tokenLaunch.updateMany({
      where: { id: { in: toRevive }, status: "PENDING" },
      // ⚠️ STAMP liveAt. Every other LIVE writer does, and PENDING -> LIVE is
      // the ONLY transition that would ever stamp it — so a row healed here
      // stayed permanently without one, and the go-live timer and every
      // "how long has this been trading" read off it have nothing to work from.
      // `new Date()` is the same best-available choice the indexer's own
      // crash-recovery path makes.
      data: { status: "LIVE", liveAt: new Date() },
    });
    console.warn(
      `[janitor] ${toRevive.length} PENDING row(s) have a LIVE Market on chain — promoted, not reaped`
    );
  }
  // ⚠️ THE COUNT RETURNED — AND LOGGED — IS WHAT THE WRITE APPLIED.
  // This returned `toFail.length`, the number of rows the janitor DECIDED to
  // fail, and logged "flipped N" from the same figure. The write is a
  // compare-and-set precisely because another writer can move a row during the
  // RPC round trip; when it does, the WHERE matches nothing, no row is flipped,
  // and the janitor still reported N. The docstring above says "Returns the
  // number of rows flipped" — it now does.
  let flipped = 0;
  if (toFail.length > 0) {
    // Same compare-and-set, and it matters more on this side: FAILED is
    // unrecoverable, so overwriting a status the indexer set to LIVE during the
    // RPC round trip destroys a real launch on the strength of a stale read.
    const res = await prisma.tokenLaunch.updateMany({
      where: { id: { in: toFail }, status: "PENDING" },
      data: { status: "FAILED" },
    });
    flipped = res.count;
    console.log(
      `[janitor] flipped ${flipped} stale PENDING → FAILED (no Market account on chain after ${STALE_PENDING_MS / 1000}s)` +
        (flipped < toFail.length ? ` — ${toFail.length - flipped} had already been moved by another writer and were left alone` : "")
    );
  }
  return flipped;
}

/** For every LIVE + GRADUATED launch, count distinct non-zero ATAs
 *  and write the count to TokenLaunch.holderCount. We use the
 *  raw `getProgramAccounts` filter rather than a higher-level
 *  helper because the SPL token-account layout is fixed and we
 *  only need the count, not the full account list.
 *
 *  RPC cost: one call per mint per tick. For ~1000 launches @ 5min
 *  cadence that's ~3.3 calls/sec, well inside Helius free-tier
 *  budgets. Could batch via `getMultipleAccounts` if it grows. */
async function refreshHolderCounts(
  prisma: PrismaClient,
  connection: Connection
): Promise<{ updated: number; errors: number }> {
  const launches = await prisma.tokenLaunch.findMany({
    // ⚠️ SOLANA ONLY. countHolders() does `new PublicKey(launch.mint)`, and a
    // Robinhood row's mint is an 0x EVM contract address — that throws
    // "Non-base58 character" straight into the deliberately silent catch below.
    // So every Robinhood launch failed here on every 5-minute tick, invisibly,
    // and its holderCount stayed at the schema default of 0 forever while
    // `holdersErrors` climbed with no per-row trace to say which chain.
    //
    // The chain partition was added to aggregateSweep's write and NOT to the
    // janitor that runs in the same tick — one of two jobs fixed.
    //
    // SCOPED AND DEFERRED, deliberately: counting ERC-20 holders needs Transfer
    // logs indexed for chain 4663, which does not exist yet. Until it does, a
    // Robinhood row's holderCount is UNMEASURED, and it still renders as "0"
    // rather than "—" because the column is `Int @default(0)` and non-null.
    // That is a real remaining defect, recorded here rather than papered over.
    where: { status: { in: ["LIVE", "GRADUATED"] }, chain: "solana" },
    select: { id: true, mint: true, holderCount: true },
  });
  let updated = 0;
  let errors = 0;
  for (const launch of launches) {
    try {
      const count = await countHolders(connection, launch.mint);
      if (count !== launch.holderCount) {
        await prisma.tokenLaunch.update({
          where: { id: launch.id },
          data: { holderCount: count },
        });
        updated++;
      }
    } catch (e) {
      errors++;
      // Don't log every failure individually — RPC providers
      // sometimes hiccup. Aggregate count goes in the indexer's
      // tick summary instead.
    }
  }
  return { updated, errors };
}

/** Count distinct owner wallets holding a non-zero balance of a mint
 *  by calling getProgramAccounts(filters: mint == this) on BOTH token
 *  programs (classic SPL Token and Token-2022 — see the read below).
 *
 *  Layout reminder (SPL token account, 165 bytes):
 *    bytes  0..32 = mint pubkey
 *    bytes 32..64 = owner pubkey
 *    bytes 64..72 = amount (u64 LE)
 *    ...
 *  We use a `dataSize` filter + a `memcmp` on offset 0 (mint) so
 *  the RPC returns only token accounts FOR THIS MINT. Then we
 *  client-side filter for non-zero amount.
 *
 *  Note: this is the standard pattern; some RPC providers
 *  (Helius, Triton) accept the request but rate-limit it
 *  aggressively. For production scale, swap to a private
 *  indexer (Helius `searchAssets`) or maintain our own per-mint
 *  holder table updated incrementally from TradeEvent. */
async function countHolders(
  connection: Connection,
  mint: string
): Promise<number> {
  const mintPubkey = new PublicKey(mint);
  // ⚠️ BOTH TOKEN PROGRAMS (D10, 2026-12-11). This read only the classic SPL
  // Token program with `dataSize: 165`, and post-pivot launches are
  // Token-2022 mints (the fee-split hook rides a Token-2022 transfer hook).
  // Their holders' accounts are owned by TOKEN_2022_PROGRAM_ID and are LONGER
  // than 165 bytes (an ATA carries ImmutableOwner, a hooked mint's accounts
  // carry TransferHookAccount), so the old query matched none of them and
  // every Token-2022 launch was written holderCount 0 on every tick — a
  // measured-looking zero on the board and the cue cards.
  //
  // The Token-2022 read filters on the mint alone (an account's size varies
  // with its extensions); the base layout is the classic one, so the owner
  // (32..64) and amount (64..72) offsets below hold for both programs. Only
  // ACCOUNTS are kept: 165 bytes exactly is a base account, and anything
  // longer carries its AccountType at byte 165 (2 = Account, 1 = Mint).
  const [classicAccounts, t22Accounts] = await Promise.all([
    connection.getProgramAccounts(TOKEN_PROGRAM_ID, {
      commitment: "confirmed",
      // dataSize 165 = SPL token account exact size. Filters out
      // mint accounts (82 bytes) and any other program-owned data.
      filters: [
        { dataSize: 165 },
        {
          memcmp: {
            offset: 0,
            bytes: mintPubkey.toBase58(),
          },
        },
      ],
    }),
    connection.getProgramAccounts(TOKEN_2022_PROGRAM_ID, {
      commitment: "confirmed",
      filters: [
        {
          memcmp: {
            offset: 0,
            bytes: mintPubkey.toBase58(),
          },
        },
      ],
    }),
  ]);
  const accounts = [
    ...classicAccounts,
    ...t22Accounts.filter(
      (acc) =>
        acc.account.data.length === 165 ||
        (acc.account.data.length > 165 && acc.account.data[165] === 2)
    ),
  ];
  // Filter to non-zero balances. Amount sits at offset 64 as a
  // little-endian u64.
  //
  // Counted by OWNER, not by token account: one wallet can hold the
  // same mint across several token accounts (an ATA plus auxiliary
  // accounts, routine after CEX withdrawals and older tooling), and
  // tallying accounts reported that wallet as several holders. The
  // owner pubkey at bytes 32..64 is the identity the "holders" number
  // on cue cards means.
  const owners = new Set<string>();
  for (const acc of accounts) {
    const data = acc.account.data;
    if (data.length < 72) continue;
    // Read 8 bytes at offset 64 LE — non-zero means a holder.
    let zero = true;
    for (let i = 64; i < 72; i++) {
      if (data[i] !== 0) {
        zero = false;
        break;
      }
    }
    // Raw bytes as the set key — we only need distinctness here, so
    // there is no reason to pay for a base58 encode per account.
    if (!zero) owners.add(data.subarray(32, 64).toString("hex"));
  }

  // ⚠️ A PROGRAM-OWNED VAULT IS NOT A HOLDER. The set is keyed on the token
  // account's OWNER, and two of those owners are PDAs this protocol controls:
  // the launchpad's curve vault authority, which holds nearly the whole supply
  // during bonding, and — after migration — the DEX pool. Counting them
  // inflated holderCount by 1 on every bonding launch and by 2 after
  // graduation, which on a launch with three real holders is a 33-66%
  // overstatement of the number cue cards print.
  //
  // Derived, not listed: both come from the mint already in hand, so this
  // cannot drift from wherever the PDAs are defined.
  for (const pda of [
    deriveSigmaVaultAuthority(mintPubkey)[0],
    deriveSigmaVault(mintPubkey)[0],
    deriveDexPool(mintPubkey)[0],
  ]) {
    owners.delete(pda.toBuffer().toString("hex"));
  }
  return owners.size;
}
