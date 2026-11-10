import { NextResponse } from "next/server";
import { z } from "zod";
import { Connection, PublicKey } from "@solana/web3.js";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { MAX_NFT_ROYALTY_BPS, royaltyConfigPda, verifyCollectionRoyaltyWiring } from "@/lib/solana/nftCore";

/**
 * POST /api/collections/[id]/confirm — the chain leg landed; record it.
 *
 * The route POST /api/collections has cited this path since the collections
 * surface shipped ("Both stay at their defaults until /api/collections/[id]/
 * confirm verifies a signature") and it did not exist, so `onChain` could
 * never flip (docs/nft-hybrid-create-audit-2026-11-09.md). It exists now, for
 * Solana: the creator signed `buildCreateCollectionTx` (mpl-core collection +
 * sigma-nft-royalty initialize) in the browser and posts the result here.
 *
 * ⚠️ THE CLIENT'S CLAIM IS NOT THE RECORD. The body names a collection address
 * and a signature; the route re-reads the chain and believes only what it
 * finds: the account is an mpl-core collection, its Royalties plugin names the
 * RoyaltyConfig PDA as the sole creator at 100% with `100 + royaltyBps` basis
 * points, and the program's config carries the same `royaltyBps` with THIS
 * creator's wallet as `creator`. A mismatch is refused, not recorded.
 *
 * Writes the two values the royalty program needs that the app did not store
 * (the audit's headline): `royaltyBps` and the collection address
 * (`collectionMint`), plus onChain / chain / deployStatus / mintAuthority /
 * createTxSig. Idempotent on the same collection address.
 */
export const dynamic = "force-dynamic";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

const BodySchema = z.object({
  collectionMint: z.string().regex(BASE58),
  createTxSig: z.string().regex(SIGNATURE),
  royaltyBps: z.number().int().min(0).max(MAX_NFT_ROYALTY_BPS),
  /** The wallet that signed — must be the creator the program recorded. */
  creatorWallet: z.string().regex(BASE58),
});

function serverRpc(): Connection | null {
  const url = process.env.SOLANA_RPC_URL?.trim();
  return url ? new Connection(url, "confirmed") : null;
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;
  const limit = rateLimit(`collections:confirm:${user.id}`, { max: 20, windowMs: 10 * 60 * 1000 });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const c = await prisma.collection.findUnique({
    where: { id },
    select: { id: true, createdById: true, onChain: true, collectionMint: true, royaltyBps: true, chain: true },
  });
  if (!c) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (c.createdById !== user.id) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  if (c.chain && c.chain !== "SOLANA") {
    return NextResponse.json({ error: "WRONG_CHAIN", message: "This collection is not a Solana collection." }, { status: 409 });
  }
  if (c.onChain && c.collectionMint && c.collectionMint !== body.collectionMint) {
    return NextResponse.json(
      { error: "ALREADY_ON_CHAIN", message: "This collection already has an on-chain address." },
      { status: 409 }
    );
  }
  // The royalty the row was created with is what the creator saw and signed;
  // a different figure here is a client that drifted, not a new choice.
  if (c.royaltyBps !== body.royaltyBps) {
    return NextResponse.json(
      { error: "ROYALTY_MISMATCH", message: `This collection was created with ${c.royaltyBps} bps, not ${body.royaltyBps}.` },
      { status: 409 }
    );
  }

  const connection = serverRpc();
  if (!connection) {
    return NextResponse.json({ error: "RPC_NOT_CONFIGURED" }, { status: 503 });
  }

  const collection = new PublicKey(body.collectionMint);
  const tx = await connection.getTransaction(body.createTxSig, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });
  if (!tx) {
    return NextResponse.json(
      { error: "TX_NOT_FOUND", message: "That transaction is not confirmed yet. Try again in a moment." },
      { status: 409 }
    );
  }
  if (tx.meta?.err) {
    return NextResponse.json({ error: "TX_FAILED", message: "That transaction failed on chain." }, { status: 409 });
  }
  const keys = tx.transaction.message.getAccountKeys({ accountKeysFromLookups: tx.meta?.loadedAddresses }).staticAccountKeys;
  if (!keys.some((k) => k.equals(collection))) {
    return NextResponse.json(
      { error: "TX_MISMATCH", message: "That transaction does not touch the collection address given." },
      { status: 409 }
    );
  }

  const wiring = await verifyCollectionRoyaltyWiring(connection, collection, body.royaltyBps);
  if (!wiring.ok) {
    return NextResponse.json({ error: "WIRING_MISMATCH", reasons: wiring.reasons }, { status: 409 });
  }
  if (!wiring.config!.creator.equals(new PublicKey(body.creatorWallet))) {
    return NextResponse.json(
      { error: "CREATOR_MISMATCH", message: "The royalty config names a different creator wallet." },
      { status: 409 }
    );
  }

  try {
    await prisma.collection.update({
      where: { id },
      data: {
        onChain: true,
        collectionMint: body.collectionMint,
        createTxSig: body.createTxSig,
        chain: "SOLANA",
        deployStatus: "DEPLOYED",
        mintAuthority: body.creatorWallet,
        compressed: false,
      },
    });
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "P2002") {
      return NextResponse.json(
        { error: "ADDRESS_TAKEN", message: "Another collection already recorded that address or signature." },
        { status: 409 }
      );
    }
    throw err;
  }

  return NextResponse.json({
    ok: true,
    collectionMint: body.collectionMint,
    royaltyConfig: royaltyConfigPda(collection).toBase58(),
    totalBps: wiring.onChain!.royalties!.basisPoints,
  });
}
