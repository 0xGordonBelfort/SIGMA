// The pre-launch marketing allocation on Solana — the server's reader and publisher,
// against the LAUNCHPAD since the fee-split pivot (sigma-marketing is retired;
// the allocation is ["allocation", mint] under the launchpad and the row is
// sigma-gold's ["ph", mint, wallet] — src/lib/marketing/pda.ts).
//
// SERVER-ONLY: `publishSnapshot` signs with MARKETING_AUTHORITY_SECRET_KEY,
// which must never reach a bundle. The wire format (borsh, account order,
// decoders) is the isomorphic encode.ts; this file only adds the RPC and the
// key. Reads use the shared connection from src/lib/solanaConfig.ts so the
// poll follows the same cluster the rest of the app is pointed at.
//
// THE AUTHORITY KEY
// Parsed exactly like scripts/graduation-keeper.ts's loadKeeper — a JSON
// secret-key array, a base58 secret key, or a path to a keypair json — so an
// operator can reuse whatever form their other keeper keys already take. There
// is NO ~/.config/solana/id.json fallback: this runs unattended in a cron
// route, and a supervised process must not sign with whichever personal wallet
// happens to be on the box (the keeper's own reasoning for its sidecar mode).
// Unset → `authorityKeypair()` is null and the poll writes the snapshot rows
// but logs that publishing was skipped, never pretending it published.
//
// CONFIRMATION IS NOT INCLUSION. `sendAndConfirmTransaction` throws when the
// blockhash expires before the confirmation poll sees the signature, and that
// races a tx that DID land — a routine Solana failure mode. If publishSnapshot
// rethrew there, the poll would leave the snapshot row unpublished while the
// chain already pays against its root, and every later run would say "root
// unchanged" and never repair it. So on a confirmation error the allocation is
// re-read: root landed → the signature is returned; anything else → rethrow.

import "server-only";
import fs from "node:fs";
import bs58 from "bs58";
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  Transaction,
  sendAndConfirmTransaction,
  type Connection,
} from "@solana/web3.js";
import { getConnection } from "@/lib/solanaConfig";
import {
  allocationPda,
  gatePda,
  isMarketingProgramConfigured,
  isPaperhandsProgramConfigured,
  marketingProgramId,
  paperHandsRowPda,
  vaultPda,
} from "@/lib/marketing/pda";
import {
  MEMBER_ACCOUNT_LEN,
  MEMBER_OFFSETS,
  decodeAllocation,
  decodeGate,
  decodeMember,
  decodePaperHandsRow,
  ixPublishSnapshot,
} from "@/lib/marketing/onchain/encode";
import type {
  AllocationAccount,
  MarketingGateAccount,
  MarketingMemberAccount,
  PaperHandsRowAccount,
} from "@/lib/marketing/types";

const AUTHORITY_ENV = "MARKETING_AUTHORITY_SECRET_KEY";

/** Priority fee for the daily publish. Modest and fixed: one tx a day per
 *  campaign does not need a fee oracle, and a too-low fee only delays the
 *  snapshot until the next run. Override via env for a congested day. */
function computeUnitPriceMicroLamports(): number {
  const raw = Number(process.env.MARKETING_PUBLISH_CU_PRICE_MICRO_LAMPORTS);
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 10_000;
}

/* ── Authority key ───────────────────────────────────────────────────── */

let cachedAuthority: Keypair | null | undefined;

/** Parse a keypair from the three accepted forms; throws on garbage so a
 *  mistyped env var is a loud boot-time failure of the publish step (recorded
 *  in the poll summary), not a silent "unconfigured". */
export function parseSecretKey(raw: string): Keypair {
  const v = raw.trim();
  if (v.startsWith("[")) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(v) as number[]));
  if (fs.existsSync(v)) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(v, "utf8")) as number[]));
  }
  return Keypair.fromSecretKey(bs58.decode(v));
}

/** The publish authority, or null when MARKETING_AUTHORITY_SECRET_KEY is
 *  unset. Cached per process; the env does not change under a running route. */
export function authorityKeypair(): Keypair | null {
  if (cachedAuthority !== undefined) return cachedAuthority;
  const raw = process.env[AUTHORITY_ENV]?.trim();
  cachedAuthority = raw ? parseSecretKey(raw) : null;
  return cachedAuthority;
}

export function isSolanaPublisherConfigured(): boolean {
  return isMarketingProgramConfigured() && authorityKeypair() !== null;
}

/** The publish authority's address, or null when unset. The poll's adoption
 *  rule accepts it as the founder of a campaign with no registered creator
 *  (Sigma's own) — in v2 the launchpad stamps `founder = creator`, so this
 *  is defense in depth, kept because the rule costs nothing. */
export function authorityAddress(): string | null {
  return authorityKeypair()?.publicKey.toBase58() ?? null;
}

/* ── Reads ───────────────────────────────────────────────────────────── */

export interface SolanaAllocationRead {
  /** The allocation PDA — what MarketingCampaign.onchainAddress stores. */
  address: string;
  allocation: AllocationAccount;
}

/**
 * The Allocation for `mint`, or null when none exists (the coin launched
 * without a marketing allocation, or is not a Sigma launch) or the program is
 * not configured on this cluster. An RPC failure THROWS — "could not read" is
 * not "no allocation", and the poll must record it rather than treat the
 * campaign as unfunded.
 */
export async function readAllocation(
  mint: PublicKey | string,
  connection: Connection = getConnection()
): Promise<SolanaAllocationRead | null> {
  if (!isMarketingProgramConfigured()) return null;
  const mintPk = typeof mint === "string" ? new PublicKey(mint) : mint;
  const address = allocationPda(mintPk);
  const info = await connection.getAccountInfo(address, "confirmed");
  if (!info) return null;
  const allocation = decodeAllocation(info.data);
  // An account at the PDA that does not decode is a layout drift between this
  // client and the deployed program — worth a loud error, not a null.
  if (!allocation) {
    throw new Error(`allocation account ${address.toBase58()} did not decode (${info.data.length} bytes)`);
  }
  return { address: address.toBase58(), allocation };
}

/** Base units still in the vault. Zero when the vault does not exist. */
export async function readVaultBalance(
  mint: PublicKey | string,
  connection: Connection = getConnection()
): Promise<bigint> {
  const mintPk = typeof mint === "string" ? new PublicKey(mint) : mint;
  const bal = await connection.getTokenAccountBalance(vaultPda(mintPk), "confirmed").catch(() => null);
  return bal ? BigInt(bal.value.amount) : 0n;
}

/**
 * A wallet's paper-hands row for `mint`, or null when the wallet has none —
 * which is the program's "never claimed, never measured", not an error — or
 * the hook program is not configured. Same drift stance as readAllocation:
 * bytes at the PDA that do not decode throw.
 */
export async function readPaperHandsRow(
  mint: PublicKey | string,
  wallet: PublicKey | string,
  connection: Connection = getConnection()
): Promise<PaperHandsRowAccount | null> {
  if (!isPaperhandsProgramConfigured()) return null;
  const mintPk = typeof mint === "string" ? new PublicKey(mint) : mint;
  const walletPk = typeof wallet === "string" ? new PublicKey(wallet) : wallet;
  const address = paperHandsRowPda(mintPk, walletPk);
  const info = await connection.getAccountInfo(address, "confirmed");
  if (!info) return null;
  const row = decodePaperHandsRow(info.data);
  if (!row) {
    throw new Error(`paper-hands row ${address.toBase58()} did not decode (${info.data.length} bytes)`);
  }
  return row;
}

/* ── The founder's switch and list (2026-10-17) ──────────────────────── */
//
// The CHAIN is the authority on which mode is enforced and who is on the
// list (docs/pre-launch-marketing-2026-10-17.md §3.5): the campaign row's
// `mode` is the founder's intent and the participant rows are the dashboard's
// staging. The poll publishes only when intent and gate agree, and the
// snapshot's leaves drop every member REMOVED here — so these two reads are
// what the server compares against, never a cached copy.

export interface MarketingGateRead {
  /** The gate PDA. */
  address: string;
  /** null ⇔ absent ⇔ the chain enforces OPEN at version 0. */
  gate: MarketingGateAccount | null;
}

/**
 * The allocation's gate for `mint`, or `gate: null` when none exists (open,
 * version 0 — the common case). Null overall when the program is not
 * configured. Bytes at the PDA that do not decode THROW (the readAllocation
 * stance): guessing "open" over a drift would let the poll publish Open leaves
 * while the chain enforces a whitelist.
 */
export async function readMarketingGate(
  connection: Connection,
  mint: PublicKey | string
): Promise<MarketingGateRead | null> {
  if (!isMarketingProgramConfigured()) return null;
  const mintPk = typeof mint === "string" ? new PublicKey(mint) : mint;
  const address = gatePda(mintPk);
  const info = await connection.getAccountInfo(address, "confirmed");
  if (!info || !info.owner.equals(marketingProgramId())) return { address: address.toBase58(), gate: null };
  const gate = decodeGate(info.data);
  if (!gate) throw new Error(`marketing gate ${address.toBase58()} did not decode (${info.data.length} bytes)`);
  if (gate.allocation !== allocationPda(mintPk).toBase58()) {
    throw new Error(`marketing gate ${address.toBase58()} names another allocation (${gate.allocation})`);
  }
  return { address: address.toBase58(), gate };
}

/**
 * EVERY member account of `mint`'s allocation — one getProgramAccounts
 * filtered by size (82) and by the allocation at offset 8. Members whose
 * status is CLEARED are returned too (the dashboard shows an undo as such).
 * Empty when the founder never wrote the list. An RPC failure throws — "could
 * not read the list" is not "nobody is removed".
 */
export async function readMarketingMembers(
  connection: Connection,
  mint: PublicKey | string
): Promise<MarketingMemberAccount[]> {
  if (!isMarketingProgramConfigured()) return [];
  const mintPk = typeof mint === "string" ? new PublicKey(mint) : mint;
  const allocation = allocationPda(mintPk).toBase58();
  const rows = await connection.getProgramAccounts(marketingProgramId(), {
    commitment: "confirmed",
    filters: [{ dataSize: MEMBER_ACCOUNT_LEN }, { memcmp: { offset: MEMBER_OFFSETS.allocation, bytes: allocation } }],
  });
  const out: MarketingMemberAccount[] = [];
  for (const r of rows) {
    const m = decodeMember(r.account.data);
    if (!m) throw new Error(`marketing member ${r.pubkey.toBase58()} did not decode (${r.account.data.length} bytes)`);
    if (m.allocation === allocation) out.push(m);
  }
  return out.sort((a, b) => (a.wallet < b.wallet ? -1 : a.wallet > b.wallet ? 1 : 0));
}

/* ── Publish ─────────────────────────────────────────────────────────── */

export interface PublishSnapshotSolanaArgs {
  mint: PublicKey | string;
  /** 32 bytes, non-zero. */
  root: Uint8Array;
  /** Millipoints summed over the leaves. */
  totalPoints: bigint;
  participantCount: number;
  connection?: Connection;
}

/**
 * Send `publish_marketing_snapshot` signed by the authority — FARMED
 * allocations only: the program refuses a founder-curated one
 * (MarketingCuratedFounderPublish, 6100; the founder publishes its own
 * slices). Returns the confirmed
 * signature, or null when no authority key is configured (the caller logs
 * "skipped"). Throws on a rejected or unconfirmed transaction — the poll
 * records the message on the summary and leaves `publishedTx` null, so the
 * snapshot row honestly says it was never published.
 */
export async function publishSnapshot(a: PublishSnapshotSolanaArgs): Promise<string | null> {
  const authority = authorityKeypair();
  if (!authority) return null;
  const connection = a.connection ?? getConnection();
  const mintPk = typeof a.mint === "string" ? new PublicKey(a.mint) : a.mint;
  const ix = ixPublishSnapshot({
    authority: authority.publicKey,
    mint: mintPk,
    root: a.root,
    totalPoints: a.totalPoints,
    participantCount: a.participantCount,
  });
  const tx = new Transaction().add(
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: computeUnitPriceMicroLamports() }),
    ix
  );
  tx.feePayer = authority.publicKey;
  try {
    return await sendAndConfirmTransaction(connection, tx, [authority], {
      commitment: "confirmed",
      skipPreflight: false,
    });
  } catch (e) {
    // See the header: the tx may have landed even though confirmation did not
    // come back. sendTransaction signs in place, so `tx.signature` is set once
    // the tx was sent; the expiry error also carries it.
    const sig = signatureAfterSend(tx, e);
    if (sig) {
      const after = await readAllocation(mintPk, connection).catch(() => null);
      if (after && after.allocation.snapshotRoot === Buffer.from(a.root).toString("hex")) {
        console.warn(
          `[marketing/solana] publish_snapshot ${sig}: confirmation failed (${e instanceof Error ? e.message : String(e)}) ` +
            `but the allocation now holds this root — recording it as published`
        );
        return sig;
      }
    }
    throw e;
  }
}

function signatureAfterSend(tx: Transaction, e: unknown): string | null {
  const fromError = (e as { signature?: unknown } | null)?.signature;
  if (typeof fromError === "string" && fromError) return fromError;
  return tx.signature ? bs58.encode(tx.signature) : null;
}

/* ── Reconciliation lookup ───────────────────────────────────────────── */

/** How far back the reconciler looks for a publish. The allocation PDA sees
 *  one publish a day plus claims and tax payments; 25 recent signatures cover
 *  weeks of quiet and a busy claim day alike, and bounds the getTransaction
 *  calls. */
const PUBLISH_LOOKUP_SIGNATURES = 25;

/**
 * The newest successful `publish_snapshot` signature touching the mint's
 * allocation, or null when none is found in the recent history. Used by the
 * poll to repair a snapshot row whose publish landed on chain but was never
 * recorded (a confirmation timeout, a database error after the send). Never
 * invents a signature: an RPC failure throws, "nothing found" is null.
 */
export async function findPublishSnapshotSignature(
  mint: PublicKey | string,
  connection: Connection = getConnection()
): Promise<string | null> {
  if (!isMarketingProgramConfigured()) return null;
  const mintPk = typeof mint === "string" ? new PublicKey(mint) : mint;
  const sigs = await connection.getSignaturesForAddress(allocationPda(mintPk), { limit: PUBLISH_LOOKUP_SIGNATURES }, "confirmed");
  for (const s of sigs) {
    if (s.err) continue;
    const tx = await connection.getTransaction(s.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    // Anchor logs "Instruction: <Name>" per handler, so this is the cheapest
    // discriminator we have without re-decoding the message. The launchpad's
    // handler is `publish_marketing_snapshot`; the retired program's
    // "PublishSnapshot" is matched too so a pre-pivot row still reconciles.
    if (
      tx?.meta?.logMessages?.some(
        (l) => l.includes("Instruction: PublishMarketingSnapshot") || l.includes("Instruction: PublishSnapshot")
      )
    )
      return s.signature;
  }
  return null;
}
