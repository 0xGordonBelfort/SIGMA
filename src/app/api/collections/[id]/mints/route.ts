import { NextResponse } from "next/server";
import { z } from "zod";
import { Connection, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { fetchCoreAsset } from "@/lib/solana/nftCore";
import { assetReadBack, releaseMintReservation, signatureOutcome } from "@/lib/solana/nftMintSettle";

/**
 * POST /api/collections/[id]/mints — an asset was minted into this collection
 * on Solana; record it and advance the counter.
 *
 * Before this route nothing ever wrote a Mint row or moved
 * Collection.minted (docs/nft-hybrid-create-audit-2026-11-09.md). The
 * creator signs `buildMintAssetTx` in the browser and posts the asset address
 * and signature here.
 *
 * ⚠️ RE-READ, NOT TRUSTED. The route fetches the asset from the chain and
 * records it only if it is an mpl-core asset whose update authority is THIS
 * collection's recorded address. The owner AND the item index come from the
 * asset — the index is parsed from its on-chain uri,
 * `/api/collections/<this id>/items/<n>/metadata.json`, which the mint baked
 * in — never from the body. The index must be below supply and unused (the
 * partial unique index in prisma/sql/2026-11-09-nft-royalty-bps.sql). Row
 * insert and counter increment are one transaction under the DB CHECK
 * (minted <= supply); a race past the pre-check comes back as SOLD_OUT, not
 * as a server fault, because the asset is already real on chain.
 *
 * The creator path RESERVES first (body `{ reserve: true, … }`, see
 * ReserveSchema) and this record then turns that PENDING row CONFIRMED
 * without moving the counter again; an asset with no reservation is still
 * recorded the old way.
 *
 * Price-at-mint is 0: today only the creator mints (the collection's update
 * authority is the only key that can), and a self-mint pays nothing. A
 * buyer-paid path records what was actually paid when it exists.
 */
export const dynamic = "force-dynamic";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

const BodySchema = z.object({
  mintAddress: z.string().regex(BASE58),
  txSig: z.string().regex(SIGNATURE),
  /** Advisory only — must agree with the index the asset's uri names. */
  itemIndex: z.number().int().min(0).max(1_000_000).nullable().optional(),
});

/** The creator path's RESERVATION, posted after the wallet signs and before
 *  the transaction is sent (audit F073 wave 2). It mirrors the paid path's
 *  reservation in /mint/submit: a PENDING Mint row carrying the asset address
 *  and the signature about to be sent, and `minted` incremented, in one
 *  transaction. Two things depend on it:
 *   • metadata.json reveals an index only once it is reserved, so without it
 *     a creator-minted asset served the placeholder (no traits, the avatar)
 *     from landing until the record below — and for good when the record
 *     failed — and indexers cached that.
 *   • a landed asset whose record never arrives (tab closed, retries spent)
 *     is still settled: the reconcile cron confirms or releases every Solana
 *     PENDING row by its signature (src/lib/solana/nftMintSettle.ts).
 *  A re-signed attempt of the same asset (stale blockhash) re-posts with its
 *  new signature; the row's txHash and createdAt follow it so the settle
 *  window is measured from the send that can actually land. */
const ReserveSchema = z.object({
  reserve: z.literal(true),
  mintAddress: z.string().regex(BASE58),
  txSig: z.string().regex(SIGNATURE),
  itemIndex: z.number().int().min(0).max(1_000_000),
  owner: z.string().regex(BASE58),
});

/** The creator path's RELEASE (audit F073 wave 3): the browser's send of a
 *  reserved asset failed — preflight rejected it, it landed with an error, it
 *  expired, or the send errored — and it asks for the index back NOW instead
 *  of after the reconcile cron's 5-minute window. Without this, a creator who
 *  pressed Mint again inside that window was handed index N+1, and the cron's
 *  later release of N (not the tail any more) left N a permanent hole while
 *  metadata.json kept serving N's real traits for a piece that never exists.
 *
 *  The client's word that it failed is NOT trusted. `tx` is the exact signed
 *  transaction (base64) whose signature the row holds: its fee-payer
 *  signature must BE `txSig` and verify, so the blockhash read from it is the
 *  one that bounds that transaction's life. The row is released only when
 *  the chain proves the transaction did not and cannot land — see
 *  releaseCreatorMint. Anything short of proof answers NOT_SETTLED and the
 *  row stays PENDING (the client asks again; the cron is the backstop). */
const ReleaseSchema = z.object({
  release: z.literal(true),
  mintAddress: z.string().regex(BASE58),
  txSig: z.string().regex(SIGNATURE),
  // A Solana transaction is at most 1232 bytes; base64 of that is 1644.
  tx: z.string().min(1).max(2048),
});

/** Postgres CHECK violation (23514) through Prisma's unknown-request error. */
function isCheckViolation(err: unknown): boolean {
  const e = err as { code?: string; message?: string };
  return e?.code === "P2010" || /23514|_ck\b/.test(e?.message ?? "");
}

/** GET — the live counter (`minted` counts PENDING paid-mint reservations
 *  too), so the creator's mint reads the NEXT index right before building
 *  instead of trusting a server-rendered prop a public buyer may have moved
 *  past (audit F074). Public: the same figures the collection page shows. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = await prisma.collection.findUnique({ where: { id }, select: { minted: true, supply: true } });
  if (!c) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  return NextResponse.json({ minted: c.minted, supply: c.supply }, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;
  const limit = await rateLimit(`collections:mints:${user.id}`, { max: 120, windowMs: 10 * 60 * 1000 });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const reserve = ReserveSchema.safeParse(raw);
  if (reserve.success) return reserveCreatorMint(id, user.id, reserve.data);
  const release = ReleaseSchema.safeParse(raw);
  if (release.success) return releaseCreatorMint(id, user.id, release.data);
  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(raw);
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const c = await prisma.collection.findUnique({
    where: { id },
    select: { id: true, createdById: true, onChain: true, chain: true, collectionMint: true, supply: true, minted: true },
  });
  if (!c) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (c.createdById !== user.id) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  if (!c.onChain || c.chain !== "SOLANA" || !c.collectionMint) {
    return NextResponse.json({ error: "NOT_ON_CHAIN", message: "Confirm the collection on chain before recording mints." }, { status: 409 });
  }
  // This asset's own reservation (or an earlier record of it), if any. A
  // reserved asset already holds its place under the counter, so the
  // sold-out pre-check does not apply to it.
  const reserved = await prisma.mint.findFirst({
    where: { collectionId: c.id, chain: "SOLANA", mintAddress: body.mintAddress, status: { not: "FAILED" } },
    select: { id: true, status: true, itemIndex: true, ownerWallet: true },
  });
  if (reserved?.status === "CONFIRMED") {
    // Already recorded — by an earlier post whose answer was lost, or by the
    // reconcile cron settling the reservation. Idempotent success.
    const now = await prisma.collection.findUnique({ where: { id: c.id }, select: { minted: true, supply: true } });
    return NextResponse.json({ ok: true, mintId: reserved.id, itemIndex: reserved.itemIndex, minted: now?.minted ?? c.minted, supply: now?.supply ?? c.supply, ownerWallet: reserved.ownerWallet });
  }
  if (!reserved && c.minted >= c.supply) {
    return NextResponse.json({ error: "SOLD_OUT", message: "Every item in this drop is minted." }, { status: 409 });
  }

  const url = process.env.SOLANA_RPC_URL?.trim();
  if (!url) {
    // Code-only before: the client printed "RPC_NOT_CONFIGURED" as the error.
    console.error("[collections/mints] no Solana RPC configured");
    return NextResponse.json({ error: "RPC_NOT_CONFIGURED", message: "Minting isn't available right now — try again shortly." }, { status: 503 });
  }
  const connection = new Connection(url, "confirmed");

  const tx = await connection.getTransaction(body.txSig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  if (!tx) {
    return NextResponse.json({ error: "TX_NOT_FOUND", message: "That transaction is not confirmed yet. Try again in a moment." }, { status: 409 });
  }
  if (tx.meta?.err) return NextResponse.json({ error: "TX_FAILED" }, { status: 409 });
  const assetKey = new PublicKey(body.mintAddress);
  const keys = tx.transaction.message.getAccountKeys({ accountKeysFromLookups: tx.meta?.loadedAddresses }).staticAccountKeys;
  if (!keys.some((k) => k.equals(assetKey))) {
    return NextResponse.json({ error: "TX_MISMATCH", message: "That transaction does not touch the asset given." }, { status: 409 });
  }

  const asset = await fetchCoreAsset(connection, assetKey);
  // Old wording: "That address is not an mpl-core asset."
  if (!asset) return NextResponse.json({ error: "NOT_AN_ASSET", message: "That address isn't an NFT." }, { status: 409 });
  if (!asset.collection || asset.collection.toBase58() !== c.collectionMint) {
    return NextResponse.json({ error: "WRONG_COLLECTION", message: "That asset does not belong to this collection." }, { status: 409 });
  }

  // The item index, from the asset's own uri — bound to THIS collection id.
  let itemIndex: number;
  {
    let path = "";
    try {
      path = new URL(asset.uri).pathname;
    } catch {
      /* not a url */
    }
    const m = /^\/api\/collections\/([^/]+)\/items\/(\d{1,7})\/metadata\.json$/.exec(path);
    if (!m || m[1] !== id) {
      // Old wording: "That asset's metadata uri does not name an item of this collection."
      return NextResponse.json({ error: "URI_MISMATCH", message: "That NFT doesn't point to an item in this collection." }, { status: 409 });
    }
    itemIndex = Number(m[2]);
    if (itemIndex >= c.supply) {
      return NextResponse.json({ error: "INDEX_BEYOND_SUPPLY", message: `Item #${itemIndex} is beyond this drop's supply of ${c.supply}.` }, { status: 409 });
    }
    if (body.itemIndex != null && body.itemIndex !== itemIndex) {
      return NextResponse.json({ error: "INDEX_MISMATCH", message: `The asset names item #${itemIndex}, not #${body.itemIndex}.` }, { status: 409 });
    }
  }

  // A reserved asset: PENDING → CONFIRMED. The counter moved at reservation.
  if (reserved) {
    if (reserved.itemIndex !== itemIndex) {
      return NextResponse.json({ error: "INDEX_MISMATCH", message: `The asset names item #${itemIndex}, not #${reserved.itemIndex ?? "?"}.` }, { status: 409 });
    }
    try {
      const updated = await prisma.mint.updateMany({
        where: { id: reserved.id, status: "PENDING" },
        data: { status: "CONFIRMED", txHash: body.txSig, ownerWallet: asset.owner.toBase58() },
      });
      const now = await prisma.collection.findUnique({ where: { id: c.id }, select: { minted: true, supply: true } });
      if (updated.count === 1 || (await prisma.mint.count({ where: { id: reserved.id, status: "CONFIRMED" } })) === 1) {
        return NextResponse.json({ ok: true, mintId: reserved.id, itemIndex, minted: now?.minted ?? c.minted, supply: now?.supply ?? c.supply, ownerWallet: asset.owner.toBase58() });
      }
      // Released under us (the cron judged it unlanded): fall through and
      // record it fresh, exactly as an unreserved asset.
    } catch (err) {
      if ((err as { code?: string })?.code === "P2002") {
        return NextResponse.json({ error: "ALREADY_RECORDED", message: "That mint — or that item index — is already recorded for this collection." }, { status: 409 });
      }
      console.error("[collections/mints] confirm reservation failed:", err instanceof Error ? err.message : err);
      return NextResponse.json({ error: "RECORD_FAILED" }, { status: 500 });
    }
  }

  try {
    const mint = await prisma.$transaction(async (db) => {
      const row = await db.mint.create({
        data: {
          collectionId: c.id,
          chain: "SOLANA",
          mintAddress: body.mintAddress,
          itemIndex,
          ownerWallet: asset.owner.toBase58(),
          // A creator self-mint pays nothing; see the header.
          priceMicroUsdAtMint: 0n,
          status: "CONFIRMED",
          txHash: body.txSig,
        },
        select: { id: true },
      });
      const updated = await db.collection.update({
        where: { id: c.id },
        data: { minted: { increment: 1 } },
        select: { minted: true, supply: true },
      });
      return { id: row.id, minted: updated.minted, supply: updated.supply };
    });
    return NextResponse.json({ ok: true, mintId: mint.id, itemIndex, minted: mint.minted, supply: mint.supply, ownerWallet: asset.owner.toBase58() });
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "P2002") {
      return NextResponse.json(
        { error: "ALREADY_RECORDED", message: "That mint — or that item index — is already recorded for this collection." },
        { status: 409 }
      );
    }
    if (isCheckViolation(err)) {
      // Two mints raced past the pre-check; the row rolled back with the
      // increment. The asset is real on chain — the drop is simply full.
      return NextResponse.json({ error: "SOLD_OUT", message: "Every item in this drop is minted." }, { status: 409 });
    }
    console.error("[collections/mints] record failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "RECORD_FAILED" }, { status: 500 });
  }
}

/** See ReserveSchema. Creator-only; the index must be the live counter (the
 *  same "issued in order" rule the paid path holds), checked again inside the
 *  transaction by a conditional increment so a buyer's reservation that lands
 *  between the read and the write cannot share the index. */
async function reserveCreatorMint(id: string, userId: string, body: z.infer<typeof ReserveSchema>) {
  const c = await prisma.collection.findUnique({
    where: { id },
    select: { id: true, createdById: true, onChain: true, chain: true, collectionMint: true, supply: true, minted: true },
  });
  if (!c) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (c.createdById !== userId) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  if (!c.onChain || c.chain !== "SOLANA" || !c.collectionMint) {
    return NextResponse.json({ error: "NOT_ON_CHAIN", message: "Confirm the collection on chain before recording mints." }, { status: 409 });
  }

  const existing = await prisma.mint.findFirst({
    where: { collectionId: c.id, chain: "SOLANA", mintAddress: body.mintAddress, status: { not: "FAILED" } },
    select: { id: true, status: true, itemIndex: true },
  });
  if (existing) {
    if (existing.status !== "PENDING" || existing.itemIndex !== body.itemIndex) {
      return NextResponse.json({ error: "ALREADY_RECORDED", message: "That mint — or that item index — is already recorded for this collection." }, { status: 409 });
    }
    // A re-signed attempt of the same asset: follow its signature.
    try {
      await prisma.mint.updateMany({ where: { id: existing.id, status: "PENDING" }, data: { txHash: body.txSig, createdAt: new Date() } });
    } catch (err) {
      console.error("[collections/mints] re-reserve failed:", err instanceof Error ? err.message : err);
      return NextResponse.json({ error: "RECORD_FAILED", message: "Couldn't hold that piece for you — nothing was sent. Try again." }, { status: 500 });
    }
    return NextResponse.json({ ok: true, reserved: true, mintId: existing.id, itemIndex: body.itemIndex });
  }

  if (c.minted >= c.supply) {
    return NextResponse.json({ error: "SOLD_OUT", message: "Every item in this drop is minted." }, { status: 409 });
  }
  const taken = NextResponse.json(
    { error: "INDEX_TAKEN", message: "Someone minted that piece a moment ago — nothing was sent. Press Mint again." },
    { status: 409 }
  );
  if (body.itemIndex !== c.minted) return taken;
  try {
    const row = await prisma.$transaction(async (db) => {
      const moved = await db.collection.updateMany({
        where: { id: c.id, minted: body.itemIndex },
        data: { minted: { increment: 1 } },
      });
      if (moved.count !== 1) throw Object.assign(new Error("INDEX_TAKEN"), { code: "INDEX_TAKEN" });
      return db.mint.create({
        data: {
          collectionId: c.id,
          chain: "SOLANA",
          mintAddress: body.mintAddress,
          itemIndex: body.itemIndex,
          // Provisional: the record (or the cron) re-reads the owner from the asset.
          ownerWallet: body.owner,
          priceMicroUsdAtMint: 0n,
          status: "PENDING",
          txHash: body.txSig,
        },
        select: { id: true },
      });
    });
    return NextResponse.json({ ok: true, reserved: true, mintId: row.id, itemIndex: body.itemIndex });
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "INDEX_TAKEN" || code === "P2002") return taken;
    if (isCheckViolation(err)) {
      return NextResponse.json({ error: "SOLD_OUT", message: "Every item in this drop is minted." }, { status: 409 });
    }
    console.error("[collections/mints] reserve failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "RECORD_FAILED", message: "Couldn't hold that piece for you — nothing was sent. Try again." }, { status: 500 });
  }
}

/** Simulation errors that say nothing about whether the transaction can land:
 *  the load-balanced RPC's "Blockhash not found" flake, and "already
 *  processed" (it is landing — the opposite of a failure). */
const NON_VERDICT_SIM_ERRORS = new Set(["BlockhashNotFound", "AlreadyProcessed"]);

/** See ReleaseSchema. Creator-only. Releases the PENDING reservation through
 *  releaseMintReservation only when the chain proves the signed transaction
 *  did not land and cannot:
 *   • its signature is on chain WITH an error (landed, did nothing); or
 *   • the signature is not found, the asset account does not exist, AND
 *       – its own blockhash is no longer valid (it can never land now), or
 *       – a sig-verified simulation of the exact bytes, on its own blockhash,
 *         fails with a real error (a preflight rejection: the RPC never
 *         forwarded it, and the cluster would refuse it the same way).
 *  A confirmed signature or an existing asset answers LANDED and touches
 *  nothing — the record call (or the cron) confirms it. Every other state is
 *  NOT_SETTLED. */
async function releaseCreatorMint(id: string, userId: string, body: z.infer<typeof ReleaseSchema>) {
  const c = await prisma.collection.findUnique({
    where: { id },
    select: { id: true, createdById: true, chain: true, collectionMint: true },
  });
  if (!c) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (c.createdById !== userId) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  if (c.chain !== "SOLANA" || !c.collectionMint) {
    return NextResponse.json({ error: "NOT_ON_CHAIN" }, { status: 409 });
  }

  const row = await prisma.mint.findFirst({
    where: { collectionId: c.id, chain: "SOLANA", mintAddress: body.mintAddress, status: { not: "FAILED" } },
    select: { id: true, status: true, txHash: true },
  });
  // Nothing held (never reserved, already released, or already confirmed):
  // nothing to give back. Not an error — the client's ask is satisfied.
  if (!row || row.status !== "PENDING") {
    return NextResponse.json({ ok: true, released: false, status: row?.status ?? "NONE" });
  }
  // Only the attempt the row currently names can be judged: an older
  // signature of a re-signed attempt failing says nothing about the newer one.
  if (row.txHash !== body.txSig) {
    return NextResponse.json({ error: "NOT_CURRENT", message: "That isn't the attempt this piece is held for." }, { status: 409 });
  }

  // The bytes ARE the transaction behind txSig, signed by the wallet.
  let legacy: Transaction;
  let versioned: VersionedTransaction;
  try {
    const bytes = Buffer.from(body.tx, "base64");
    legacy = Transaction.from(bytes);
    versioned = VersionedTransaction.deserialize(bytes);
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const assetKey = new PublicKey(body.mintAddress);
  if (
    !legacy.signature ||
    bs58.encode(legacy.signature) !== body.txSig ||
    !legacy.recentBlockhash ||
    !legacy.verifySignatures(true) ||
    !legacy.compileMessage().accountKeys.some((k) => k.equals(assetKey))
  ) {
    return NextResponse.json({ error: "TX_MISMATCH", message: "That transaction isn't the one this piece is held for." }, { status: 409 });
  }

  const url = process.env.SOLANA_RPC_URL?.trim();
  if (!url) {
    console.error("[collections/mints] no Solana RPC configured");
    return NextResponse.json({ error: "RPC_NOT_CONFIGURED", message: "Minting isn't available right now — try again shortly." }, { status: 503 });
  }
  const connection = new Connection(url, "confirmed");
  const collection = new PublicKey(c.collectionMint);
  const notSettled = () =>
    NextResponse.json({ error: "NOT_SETTLED", message: "That mint may still land — the piece stays held for now." }, { status: 409 });

  try {
    const outcome = await signatureOutcome(connection, body.txSig);
    if (outcome === "confirmed") return NextResponse.json({ ok: true, released: false, status: "LANDED" });
    let provenDead = outcome === "failed";
    if (!provenDead) {
      if (await assetReadBack(connection, assetKey, collection, null)) {
        return NextResponse.json({ ok: true, released: false, status: "LANDED" });
      }
      const valid = await connection.isBlockhashValid(legacy.recentBlockhash, { commitment: "confirmed" });
      if (!valid.value) {
        // Expired: it can never land. Re-read the signature once more so a
        // landing that raced the reads above is not released.
        const again = await signatureOutcome(connection, body.txSig);
        if (again === "confirmed") return NextResponse.json({ ok: true, released: false, status: "LANDED" });
        provenDead = true;
      } else {
        const sim = await connection.simulateTransaction(versioned, {
          sigVerify: true,
          replaceRecentBlockhash: false,
          commitment: "confirmed",
        });
        const err = sim.value.err;
        provenDead = err != null && !(typeof err === "string" && NON_VERDICT_SIM_ERRORS.has(err));
      }
    }
    if (!provenDead) return notSettled();
    const released = await releaseMintReservation(row.id, c.id);
    return NextResponse.json({ ok: true, released, status: released ? "RELEASED" : "SETTLED" });
  } catch (err) {
    // An unreadable chain is never a verdict.
    console.error("[collections/mints] release check failed:", err instanceof Error ? err.message : err);
    return notSettled();
  }
}
