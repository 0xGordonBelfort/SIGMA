import { NextResponse } from "next/server";
import { z } from "zod";
import bs58 from "bs58";
import { PublicKey, Transaction } from "@solana/web3.js";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { effectiveCollectionStatus } from "@/lib/collections/getCollections";
import { decodePaidMintTx, fetchCoreAsset, fetchRoyaltyConfig, mintFeeLamports } from "@/lib/solana/nftCore";
import { nftMintAuthority } from "@/lib/solana/nftMintAuthority";
import { quoteMintLamports, withinTolerance } from "@/lib/solana/nftMintQuote";
import { expectedTreasury, serverConnection } from "@/lib/solana/nftTreasury";

/**
 * POST /api/collections/[id]/mint/submit — a buyer signed the paid mint; the
 * server checks it, co-signs as Sigma's mint authority, sends, and records.
 *
 * ── WHAT IS CHECKED, FROM THE TRANSACTION ITSELF ──
 *   • it decodes as: ≤2 SystemProgram transfers + one mpl-core createV1, nothing else
 *   • the fee payer signed it (their signature verifies against the message)
 *   • every transfer is FROM the fee payer
 *   • price → the collection's RoyaltyConfig.creator, within 3% of the live
 *     USD→SOL conversion of Collection.mintPriceMicroUsd (the buyer locked the
 *     rate at build time; SOL may have moved a little since)
 *   • fee → Sigma's platform treasury: SIGMA_NFT_MINT_FEE_BPS of the mint
 *     price paid (the NFT mint fee; the token venues are unrelated)
 *   • createV1: collection = this collection's address, authority = this
 *     server's mint authority, payer = owner = the fee payer, uri names
 *     /api/collections/<this id>/items/<next index>/metadata.json
 *
 * ── RESERVATION, THEN SEND ──
 * The item index is reserved in the database BEFORE the send: a PENDING Mint
 * row with this transaction's id as txHash and `minted` incremented, in one
 * DB transaction under the CHECK (minted <= supply) and the partial unique
 * index on (collectionId, itemIndex). Two buyers racing for the same index
 * cannot both reserve it; the loser is told INDEX_STALE and rebuilds. If the
 * send then fails, the reservation is released (row FAILED, counter
 * decremented). Re-posting the same signed transaction is idempotent: the
 * row's txHash finds it, and a CONFIRMED row answers ok without re-sending.
 *
 * The mint authority signs nothing but this: no transfer, no payer role.
 */
export const dynamic = "force-dynamic";

const BodySchema = z.object({ tx: z.string().min(100).max(8000) });

async function releaseReservation(mintId: string, collectionId: string) {
  // itemIndex goes back to NULL with the counter: the partial unique index on
  // (collectionId, itemIndex) would otherwise hold the piece for a FAILED row
  // forever, and every later mint of that index would be refused.
  await prisma.$transaction([
    prisma.mint.update({ where: { id: mintId }, data: { status: "FAILED", itemIndex: null } }),
    prisma.collection.update({ where: { id: collectionId }, data: { minted: { decrement: 1 } } }),
  ]);
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;
  const limit = rateLimit(`collections:mint-submit:${user.id}`, { max: 60, windowMs: 10 * 60 * 1000 });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  let tx: Transaction;
  try {
    tx = Transaction.from(Buffer.from(body.tx, "base64"));
  } catch {
    return NextResponse.json({ error: "BAD_TX", message: "That is not a Solana transaction." }, { status: 400 });
  }
  const decoded = decodePaidMintTx(tx);
  if (!decoded || decoded.foreign > 0) {
    return NextResponse.json({ error: "TX_SHAPE", message: "The transaction is not a Sigma mint." }, { status: 409 });
  }
  // The buyer's own signature must already be on it and verify against the
  // message; the authority's slot is the one still empty.
  const buyer = decoded.feePayer;
  const buyerSig = tx.signatures.find((s) => s.publicKey.equals(buyer));
  if (!buyerSig?.signature) return NextResponse.json({ error: "UNSIGNED", message: "The buyer has not signed." }, { status: 409 });
  try {
    if (!tx.verifySignatures(false)) return NextResponse.json({ error: "BAD_SIGNATURE" }, { status: 409 });
  } catch {
    return NextResponse.json({ error: "BAD_SIGNATURE" }, { status: 409 });
  }
  const txId = bs58.encode(buyerSig.signature);

  const authority = nftMintAuthority();
  if (!authority) return NextResponse.json({ error: "PUBLIC_MINT_UNAVAILABLE" }, { status: 503 });

  const c = await prisma.collection.findUnique({
    where: { id },
    select: {
      id: true, onChain: true, chain: true, collectionMint: true, mintDelegate: true,
      supply: true, minted: true, mintPriceMicroUsd: true, mintStartsAt: true, mintEndsAt: true,
    },
  });
  if (!c) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (!c.onChain || c.chain !== "SOLANA" || !c.collectionMint) return NextResponse.json({ error: "NOT_ON_CHAIN" }, { status: 409 });
  if (c.mintDelegate !== authority.publicKey.toBase58()) return NextResponse.json({ error: "PUBLIC_MINT_OFF" }, { status: 409 });
  // The mint window, checked here too — the quote is advice, not a gate.
  if (effectiveCollectionStatus(c) === "UPCOMING") {
    return NextResponse.json({ error: "NOT_LIVE", message: "This drop is not open right now." }, { status: 409 });
  }

  // Idempotent re-post of a transaction already seen.
  const seen = await prisma.mint.findUnique({ where: { txHash: txId }, select: { id: true, status: true, itemIndex: true, mintAddress: true, collectionId: true } });
  if (seen && seen.collectionId !== c.id) return NextResponse.json({ error: "TX_MISMATCH" }, { status: 409 });
  if (seen?.status === "FAILED") {
    // Its reservation was released; the signed blockhash is likely stale too.
    return NextResponse.json({ error: "SEND_FAILED", message: "This mint did not land. Build a fresh one." }, { status: 409 });
  }
  if (seen?.status === "CONFIRMED") {
    return NextResponse.json({ ok: true, alreadyRecorded: true, asset: seen.mintAddress, txSig: txId, itemIndex: seen.itemIndex });
  }

  const connection = serverConnection();
  if (!connection) {
    // Code-only before: the client printed "RPC_NOT_CONFIGURED" as the error.
    console.error("[collections/mint/submit] no Solana RPC configured");
    return NextResponse.json({ error: "RPC_NOT_CONFIGURED", message: "Minting isn't available right now — try again shortly." }, { status: 503 });
  }
  const collection = new PublicKey(c.collectionMint);
  const [config, treasury] = await Promise.all([fetchRoyaltyConfig(connection, collection), expectedTreasury(connection)]);
  if (!config) return NextResponse.json({ error: "ROYALTY_CONFIG_MISSING" }, { status: 409 });
  if (!treasury) {
    // Code-only before: the client printed "TREASURY_NOT_CONFIGURED" as the error.
    console.error("[collections/mint/submit] Sigma treasury is not configured on this cluster");
    return NextResponse.json({ error: "TREASURY_NOT_CONFIGURED", message: "Minting isn't available right now — try again shortly." }, { status: 503 });
  }

  // ── the create ──
  const cr = decoded.create;
  if (!cr.collection.equals(collection)) return NextResponse.json({ error: "WRONG_COLLECTION" }, { status: 409 });
  if (!cr.authority.equals(authority.publicKey)) return NextResponse.json({ error: "WRONG_AUTHORITY", message: "The create does not name Sigma's mint authority." }, { status: 409 });
  if (!cr.payer.equals(buyer) || !cr.owner.equals(buyer)) return NextResponse.json({ error: "PAYER_OWNER", message: "The buyer must pay for and own the asset." }, { status: 409 });
  let uriPath = "";
  try {
    uriPath = new URL(cr.uri).pathname;
  } catch {
    /* not a url */
  }
  const m = /^\/api\/collections\/([^/]+)\/items\/(\d{1,7})\/metadata\.json$/.exec(uriPath);
  if (!m || m[1] !== id) return NextResponse.json({ error: "URI_MISMATCH" }, { status: 409 });
  const itemIndex = Number(m[2]);

  // ── the money ──
  if (!decoded.transfers.every((t) => t.from.equals(buyer))) return NextResponse.json({ error: "TRANSFER_FROM", message: "Every payment must come from the buyer." }, { status: 409 });
  const toCreator = decoded.transfers.filter((t) => t.to.equals(config.creator)).reduce((a, t) => a + t.lamports, 0n);
  const toTreasury = decoded.transfers.filter((t) => t.to.equals(treasury)).reduce((a, t) => a + t.lamports, 0n);
  const elsewhere = decoded.transfers.filter((t) => !t.to.equals(config.creator) && !t.to.equals(treasury));
  if (elsewhere.length > 0) return NextResponse.json({ error: "TRANSFER_TO", message: "A payment goes somewhere other than the creator or Sigma." }, { status: 409 });
  let quote;
  try {
    quote = await quoteMintLamports(c.mintPriceMicroUsd ?? 0n);
  } catch {
    return NextResponse.json({ error: "QUOTE_UNAVAILABLE" }, { status: 503 });
  }
  if (!withinTolerance(toCreator, quote.priceLamports)) {
    return NextResponse.json(
      { error: "PRICE_MOVED", message: "SOL moved more than 3% since the quote. Rebuild the mint." },
      { status: 409 }
    );
  }
  if (toTreasury !== mintFeeLamports(toCreator)) {
    return NextResponse.json({ error: "FEE_MISMATCH", message: "The platform fee is not 1% of the price paid." }, { status: 409 });
  }

  // ── reserve the index ──
  let mintId: string;
  if (seen) {
    mintId = seen.id; // a PENDING row from an earlier attempt of this same tx
    if (seen.itemIndex !== itemIndex) return NextResponse.json({ error: "INDEX_MISMATCH" }, { status: 409 });
  } else {
    if (itemIndex !== c.minted) {
      return NextResponse.json({ error: "INDEX_STALE", message: "Another mint landed first — rebuild for the next piece.", next: c.minted }, { status: 409 });
    }
    try {
      const reserved = await prisma.$transaction(async (db) => {
        const row = await db.mint.create({
          data: {
            collectionId: c.id,
            chain: "SOLANA",
            mintAddress: cr.asset.toBase58(),
            itemIndex,
            ownerWallet: buyer.toBase58(),
            priceMicroUsdAtMint: quote.priceMicroUsd,
            status: "PENDING",
            txHash: txId,
          },
          select: { id: true },
        });
        await db.collection.update({ where: { id: c.id }, data: { minted: { increment: 1 } }, select: { id: true } });
        return row;
      });
      mintId = reserved.id;
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === "P2002") return NextResponse.json({ error: "INDEX_STALE", message: "Another mint took that piece — rebuild for the next one." }, { status: 409 });
      if (/23514|_ck\b/.test((err as Error)?.message ?? "")) return NextResponse.json({ error: "SOLD_OUT" }, { status: 409 });
      throw err;
    }
  }

  // ── co-sign and send ──
  try {
    tx.partialSign(authority);
    const raw = tx.serialize();
    let sig: string;
    try {
      sig = await connection.sendRawTransaction(raw, { skipPreflight: false, preflightCommitment: "confirmed", maxRetries: 3 });
    } catch (e) {
      if (/Blockhash not found/i.test((e as Error).message)) {
        sig = await connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 3 });
      } else throw e;
    }
    const bh = await connection.getLatestBlockhash("confirmed");
    const conf = await connection.confirmTransaction({ signature: sig, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight }, "confirmed");
    if (conf.value.err) throw new Error(`failed on chain: ${JSON.stringify(conf.value.err)}`);
    const asset = await fetchCoreAsset(connection, cr.asset);
    if (!asset || !asset.owner.equals(buyer) || !asset.collection?.equals(collection)) {
      throw new Error("asset read-back does not match the buyer and collection");
    }
    const updated = await prisma.mint.update({ where: { id: mintId }, data: { status: "CONFIRMED" }, select: { collection: { select: { minted: true, supply: true } } } });
    return NextResponse.json({
      ok: true,
      asset: cr.asset.toBase58(),
      txSig: sig,
      itemIndex,
      minted: updated.collection.minted,
      supply: updated.collection.supply,
      paidLamports: toCreator.toString(),
      feeLamports: toTreasury.toString(),
    });
  } catch (err) {
    // The send did not land (or could not be shown to have): give the index
    // back. If it DID land and only the read-back failed, the next re-post
    // of the same tx finds the PENDING row and tries again.
    const msg = err instanceof Error ? err.message : String(err);
    const landed = /already been processed|AlreadyProcessed/i.test(msg);
    if (!landed) await releaseReservation(mintId, c.id).catch(() => undefined);
    console.error("[collections/mint/submit] send failed:", msg);
    // Old: `message: msg.slice(0, 300)` — the raw RPC / exception text went to
    // the buyer. It is logged above; the buyer gets fixed copy. The code
    // SEND_FAILED stays: nftCoreClient drops the pending tx on it.
    return NextResponse.json({ error: "SEND_FAILED", message: "This mint couldn't be confirmed — try again shortly." }, { status: 409 });
  }
}
