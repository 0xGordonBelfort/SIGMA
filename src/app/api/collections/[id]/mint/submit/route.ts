import { NextResponse } from "next/server";
import { z } from "zod";
import bs58 from "bs58";
import { PublicKey, Transaction } from "@solana/web3.js";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { effectiveCollectionStatus } from "@/lib/collections/getCollections";
import { decodePaidMintTx, fetchRoyaltyConfig, isNftRoyaltyConfigured, mintFeeLamports, NFT_ROYALTY_NOT_CONFIGURED_CODE } from "@/lib/solana/nftCore";
import { assetReadBack, awaitLanding, isDefinitiveRejection, markMintConfirmed, releaseMintReservation, settlePendingMint } from "@/lib/solana/nftMintSettle";
import { nftMintAuthority } from "@/lib/solana/nftMintAuthority";
import { mintPriceMicroUsdOrNull, quoteMintLamports, withinTolerance } from "@/lib/solana/nftMintQuote";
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
 * cannot both reserve it; the loser is told INDEX_STALE and rebuilds.
 * Re-posting the same signed transaction is idempotent: the row's txHash
 * finds it, and a CONFIRMED row answers ok without re-sending.
 *
 * ── RELEASE ONLY ON A DEFINITIVE NOT-LANDED (audit #14) ──
 * The reservation is given back (row FAILED, counter decremented) ONLY when
 * the transaction provably did not land: refused at preflight, or on chain
 * with an error. A timeout, an RPC/network error, an expired blockhash with
 * no status yet, or a read-back that lags is UNKNOWN: the row stays PENDING
 * and the buyer gets 202 { pending: true, txSig }. A re-post resolves a
 * PENDING row by signature status BEFORE re-sending, and
 * /api/collections/cron/reconcile-mints settles whatever is left once no
 * blockhash could still be alive (src/lib/solana/nftMintSettle.ts). Releasing
 * on an unknown outcome handed a landed buyer's index to the next buyer.
 *
 * ── THE MINT WINDOW (audit #28) ──
 * A NEW reservation requires the drop to be LIVE (not upcoming, not past
 * mintEndsAt, not sold out). An already-reserved PENDING row may finish after
 * the window closes: its buyer signed and paid inside it, and the last piece's
 * own row reads minted == supply, so gating it would break recovery.
 *
 * The mint authority signs nothing but this: no transfer, no payer role.
 */
export const dynamic = "force-dynamic";
// The confirm wait below is budgeted to fit inside this; matching the crons.
export const maxDuration = 60;
const CONFIRM_BUDGET_MS = 30_000;

const BodySchema = z.object({ tx: z.string().min(100).max(8000) });

const PENDING_MESSAGE = "Your mint was sent and is still confirming — check back in a moment.";

function pendingResponse(txSig: string) {
  // 202: accepted, outcome not yet known. The client keeps the signed bytes
  // and re-posts them; it must NOT treat this as a failure (it would build and
  // charge a second mint).
  return NextResponse.json({ pending: true, txSig, message: PENDING_MESSAGE }, { status: 202 });
}


/** The creator price and Sigma fee a signed paid mint carries, read from the
 *  transaction alone — for the resumed paths, which answer before the
 *  RoyaltyConfig/treasury are fetched. Every transfer is from the buyer and
 *  /submit only ever accepted fee == mintFeeLamports(price), so the pair is
 *  recoverable without knowing the destinations: one transfer is the price
 *  (its fee rounded to 0), two are the (price, fee) pair in either order. */
function paidFromTransfers(transfers: { lamports: bigint }[]): { paidLamports: string; feeLamports: string } {
  const [a, b] = transfers.map((t) => t.lamports);
  if (a === undefined) return { paidLamports: "0", feeLamports: "0" };
  if (b === undefined) return { paidLamports: a.toString(), feeLamports: "0" };
  if (mintFeeLamports(b) === a && mintFeeLamports(a) !== b) return { paidLamports: b.toString(), feeLamports: a.toString() };
  return { paidLamports: a.toString(), feeLamports: b.toString() };
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;
  const limit = await rateLimit(`collections:mint-submit:${user.id}`, { max: 60, windowMs: 10 * 60 * 1000 });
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
      supply: true, minted: true, mintPrice: true, mintPriceMicroUsd: true, mintStartsAt: true, mintEndsAt: true,
    },
  });
  if (!c) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (!c.onChain || c.chain !== "SOLANA" || !c.collectionMint) return NextResponse.json({ error: "NOT_ON_CHAIN" }, { status: 409 });
  if (c.mintDelegate !== authority.publicKey.toBase58()) return NextResponse.json({ error: "PUBLIC_MINT_OFF" }, { status: 409 });
  // The mint window is checked in the NEW-reservation branch below (audit
  // #28), not here: a re-post of an already-reserved PENDING row must be able
  // to finish even after the window closes or the drop reads sold out.
  if (!isNftRoyaltyConfigured()) {
    // Audit #9: no royalty program id for this cluster (mainnet with no
    // _MAINNET env). Visibly off rather than addressed at the devnet id.
    console.error("[collections/mint/submit] sigma-nft-royalty program not configured on this cluster");
    return NextResponse.json({ error: NFT_ROYALTY_NOT_CONFIGURED_CODE, message: "Minting isn't available right now — try again shortly." }, { status: 503 });
  }

  // Idempotent re-post of a transaction already seen.
  const seen = await prisma.mint.findUnique({ where: { txHash: txId }, select: { id: true, status: true, itemIndex: true, mintAddress: true, collectionId: true, createdAt: true } });
  if (seen && seen.collectionId !== c.id) return NextResponse.json({ error: "TX_MISMATCH" }, { status: 409 });
  if (seen?.status === "FAILED") {
    // Its reservation was released; the signed blockhash is likely stale too.
    return NextResponse.json({ error: "SEND_FAILED", message: "This mint did not land. Build a fresh one." }, { status: 409 });
  }
  if (seen?.status === "CONFIRMED") {
    // The same figures as a fresh success (audit F184): the client printed
    // "paid 0.0000 SOL … undefined/undefined" for a resumed mint.
    return NextResponse.json({ ok: true, alreadyRecorded: true, asset: seen.mintAddress, txSig: txId, itemIndex: seen.itemIndex, minted: c.minted, supply: c.supply, ...paidFromTransfers(decoded.transfers) });
  }

  const connection = serverConnection();
  if (!connection) {
    // Code-only before: the client printed "RPC_NOT_CONFIGURED" as the error.
    console.error("[collections/mint/submit] no Solana RPC configured");
    return NextResponse.json({ error: "RPC_NOT_CONFIGURED", message: "Minting isn't available right now — try again shortly." }, { status: 503 });
  }
  const collection = new PublicKey(c.collectionMint);

  // ── a PENDING row: resolve by signature BEFORE re-sending ──
  // Its transaction may already have landed (the earlier answer was 202, or
  // the response never reached the buyer). Settle it from the chain first;
  // only a not-yet-seen signature is re-sent below.
  if (seen?.status === "PENDING" && seen.mintAddress) {
    try {
      const settled = await settlePendingMint(connection, {
        id: seen.id,
        collectionId: c.id,
        txHash: txId,
        mintAddress: seen.mintAddress,
        collectionMint: c.collectionMint,
        createdAt: seen.createdAt,
      });
      if (settled === "confirmed") {
        const now = await prisma.collection.findUnique({ where: { id: c.id }, select: { minted: true, supply: true } });
        return NextResponse.json({ ok: true, alreadyRecorded: true, asset: seen.mintAddress, txSig: txId, itemIndex: seen.itemIndex, minted: now?.minted ?? c.minted, supply: now?.supply ?? c.supply, ...paidFromTransfers(decoded.transfers) });
      }
      if (settled === "released") {
        return NextResponse.json({ error: "SEND_FAILED", message: "This mint did not land. Build a fresh one." }, { status: 409 });
      }
      // Still unseen. If its blockhash is already dead a re-send cannot land;
      // answer pending and let the reconciler settle it once it is old enough.
      const live = await connection.isBlockhashValid(tx.recentBlockhash!, { commitment: "confirmed" });
      if (!live.value) return pendingResponse(txId);
    } catch (err) {
      console.error("[collections/mint/submit] status lookup failed:", err instanceof Error ? err.message : err);
      return pendingResponse(txId);
    }
  }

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
  // The live price is checked for a NEW reservation only. A seen PENDING row
  // is the identical signed message (same txId), already priced and accepted;
  // re-pricing it against a later SOL rate could answer PRICE_MOVED, and the
  // client drops a tx on PRICE_MOVED while it may still be landing.
  let quote: Awaited<ReturnType<typeof quoteMintLamports>> | null = null;
  if (!seen) {
    // A null USD price is not a free mint (audit F011) — see the quote route.
    const priceMicroUsd = mintPriceMicroUsdOrNull(c);
    if (priceMicroUsd === null) {
      return NextResponse.json({ error: "NOT_USD_PRICED", message: "This drop isn't priced for a SOL mint." }, { status: 409 });
    }
    try {
      quote = await quoteMintLamports(priceMicroUsd);
    } catch {
      return NextResponse.json({ error: "QUOTE_UNAVAILABLE" }, { status: 503 });
    }
    if (!withinTolerance(toCreator, quote.priceLamports)) {
      return NextResponse.json(
        { error: "PRICE_MOVED", message: "SOL moved more than 3% since the quote. Rebuild the mint." },
        { status: 409 }
      );
    }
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
    // Audit #28: a NEW reservation only inside the mint window. The status
    // helper folds "window closed" into SOLD_OUT (CollectionVM has no ENDED),
    // so the closed-with-supply-left case is told apart here.
    const status = effectiveCollectionStatus(c);
    if (status !== "LIVE") {
      const ended = status === "SOLD_OUT" && c.minted < c.supply;
      const error = status === "UPCOMING" ? "NOT_LIVE" : ended ? "MINT_ENDED" : "SOLD_OUT";
      const message =
        error === "NOT_LIVE" ? "This drop is not open right now." : error === "MINT_ENDED" ? "This drop's mint window has closed." : "Every item in this drop is minted.";
      return NextResponse.json({ error, message }, { status: 409 });
    }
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
            priceMicroUsdAtMint: quote!.priceMicroUsd,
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
  // From here the reservation exists. It is released ONLY on a definitive
  // not-landed; every unknown outcome leaves it PENDING and answers 202.
  try {
    tx.partialSign(authority);
    const raw = tx.serialize();
    // A RE-send (a PENDING row's tx) skips preflight: an earlier copy may be
    // landing right now, and its simulation would then fail on the asset
    // account it already created — a false "definitive" rejection that would
    // release a landed mint. Without preflight no send error is definitive;
    // awaitLanding decides.
    const resend = seen?.status === "PENDING";
    try {
      await connection.sendRawTransaction(raw, { skipPreflight: resend, preflightCommitment: "confirmed", maxRetries: 3 });
    } catch (e) {
      const msg = (e as Error)?.message ?? String(e);
      if (/already been processed|AlreadyProcessed/i.test(msg)) {
        // landed already — fall through to the wait, which will see it
      } else if (/Blockhash not found/i.test(msg)) {
        // A load-balanced node's flake; let the cluster judge. An error from
        // the un-preflighted send proves nothing either way.
        await connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 3 }).catch((e2) => {
          console.error("[collections/mint/submit] resend (no preflight) errored; outcome unknown:", (e2 as Error)?.message ?? e2);
        });
      } else if (!resend && isDefinitiveRejection(e)) {
        // Refused at preflight: never forwarded, cannot land. Give it back.
        // (log line pinned by scripts/verify-viewer-copy.ts)
        console.error("[collections/mint/submit] send failed:", msg);
        await releaseMintReservation(mintId, c.id).catch((re) => console.error("[collections/mint/submit] release failed:", re));
        // The code SEND_FAILED stays: nftCoreClient drops the pending tx on it.
        return NextResponse.json({ error: "SEND_FAILED", message: "This mint couldn't be confirmed — try again shortly." }, { status: 409 });
      } else {
        // Network error, 429, node behind…: it may have been forwarded.
        console.error("[collections/mint/submit] send errored; outcome unknown:", msg);
      }
    }

    // Wait against the transaction's OWN blockhash — see awaitLanding.
    const landing = await awaitLanding(connection, txId, tx.recentBlockhash!, CONFIRM_BUDGET_MS);
    if (landing.kind === "failed") {
      // On chain with an error: it landed and minted nothing. Definitive.
      console.error("[collections/mint/submit] failed on chain:", txId, JSON.stringify(landing.err));
      await releaseMintReservation(mintId, c.id).catch((re) => console.error("[collections/mint/submit] release failed:", re));
      return NextResponse.json({ error: "SEND_FAILED", message: "This mint failed on chain. Nothing was minted — build a fresh one." }, { status: 409 });
    }
    if (landing.kind !== "confirmed") {
      // timeout, or blockhash expired with no status yet (a lagging node can
      // say that about a landed tx): unknown. The reconciler settles it.
      console.warn("[collections/mint/submit] outcome unknown, left PENDING:", txId, landing.kind);
      return pendingResponse(txId);
    }
    if (!(await assetReadBack(connection, cr.asset, collection, buyer))) {
      // Confirmed, but this node cannot show the asset yet. Not a failure.
      console.warn("[collections/mint/submit] confirmed but read-back not yet visible, left PENDING:", txId);
      return pendingResponse(txId);
    }
    await markMintConfirmed(mintId);
    const updated = await prisma.collection.findUnique({ where: { id: c.id }, select: { minted: true, supply: true } });
    return NextResponse.json({
      ok: true,
      asset: cr.asset.toBase58(),
      txSig: txId,
      itemIndex,
      minted: updated?.minted,
      supply: updated?.supply,
      paidLamports: toCreator.toString(),
      feeLamports: toTreasury.toString(),
    });
  } catch (err) {
    // Anything unexpected after the reservation (an RPC throw inside the wait,
    // a DB blip marking CONFIRMED) is UNKNOWN, never a release: the old code
    // released here, and a tx that had landed lost its index to the next
    // buyer. Logged; the buyer re-posts or the reconciler settles it.
    console.error("[collections/mint/submit] outcome unknown:", err instanceof Error ? err.message : String(err));
    return pendingResponse(txId);
  }
}
