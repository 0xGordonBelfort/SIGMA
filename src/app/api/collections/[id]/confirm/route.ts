import { NextResponse } from "next/server";
import { z } from "zod";
import { Connection, PublicKey } from "@solana/web3.js";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { resolveAllWallets } from "@/lib/wallets/resolve";
import { deriveSigmaConfig, PLATFORM_TREASURY } from "@/lib/solana/programs";
import { decodeConfigAccount } from "@/lib/solana/marketDecode";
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
 * ⚠️ THE CLIENT'S CLAIM IS NOT THE RECORD, AND A VALID COLLECTION IS NOT
 * ENOUGH EITHER. Every check below re-reads the chain, and four of them bind
 * what was found to THIS user and THIS row — without them any signed-in user
 * could post another creator's public collection and lock that creator out
 * (collectionMint is unique), or point Sigma's royalty leg at themselves:
 *
 *   1. the collection's on-chain `uri` names this row —
 *      `/api/collections/<this id>/metadata.json` (the client bakes it in);
 *   2. `RoyaltyConfig.creator` is a wallet that belongs to the signed-in user
 *      (the Wallet table, not the body);
 *   3. the collection's update authority IS that creator — a collection whose
 *      authority is another key could never be minted into by the creator;
 *   4. `RoyaltyConfig.treasury` is Sigma's treasury as THE SERVER knows it
 *      (the launchpad Config's platform_treasury on chain, env fallback) and
 *      not the creator — `initialize` records it forever, with no setter.
 *
 * Plus the wiring the program's design requires: an mpl-core collection, the
 * Royalties plugin at 100 + royaltyBps naming the RoyaltyConfig PDA as the
 * sole creator at 100%, and the config's royalty_bps equal to the row's.
 * A mismatch is refused, not recorded. Idempotent on the same address.
 */
export const dynamic = "force-dynamic";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

const BodySchema = z.object({
  collectionMint: z.string().regex(BASE58),
  createTxSig: z.string().regex(SIGNATURE),
  royaltyBps: z.number().int().min(0).max(MAX_NFT_ROYALTY_BPS),
});

function serverRpc(): Connection | null {
  const url = process.env.SOLANA_RPC_URL?.trim();
  return url ? new Connection(url, "confirmed") : null;
}

/** Sigma's treasury as the server knows it — never the body's. */
async function expectedTreasury(connection: Connection): Promise<PublicKey | null> {
  try {
    const [configPda] = deriveSigmaConfig();
    const info = await connection.getAccountInfo(configPda, "confirmed");
    const cfg = info ? decodeConfigAccount(info.data) : null;
    if (cfg?.platformTreasury) {
      const pk = new PublicKey(cfg.platformTreasury);
      if (!pk.equals(PublicKey.default)) return pk;
    }
  } catch {
    /* fall through */
  }
  return PLATFORM_TREASURY.equals(PublicKey.default) ? null : PLATFORM_TREASURY;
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
  if (c.onChain && c.collectionMint) {
    if (c.collectionMint === body.collectionMint) {
      return NextResponse.json({ ok: true, collectionMint: c.collectionMint, alreadyRecorded: true });
    }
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
    // Code-only before: the client printed "RPC_NOT_CONFIGURED" as the error.
    console.error("[collections/confirm] no Solana RPC configured");
    return NextResponse.json({ error: "RPC_NOT_CONFIGURED", message: "Minting isn't available right now — try again shortly." }, { status: 503 });
  }

  const collection = new PublicKey(body.collectionMint);
  const tx = await connection.getTransaction(body.createTxSig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  if (!tx) {
    return NextResponse.json(
      { error: "TX_NOT_FOUND", message: "That transaction is not confirmed yet. Try again in a moment." },
      { status: 409 }
    );
  }
  if (tx.meta?.err) return NextResponse.json({ error: "TX_FAILED", message: "That transaction failed on chain." }, { status: 409 });
  const keys = tx.transaction.message.getAccountKeys({ accountKeysFromLookups: tx.meta?.loadedAddresses }).staticAccountKeys;
  if (!keys.some((k) => k.equals(collection))) {
    return NextResponse.json({ error: "TX_MISMATCH", message: "That transaction does not touch the collection address given." }, { status: 409 });
  }

  const wiring = await verifyCollectionRoyaltyWiring(connection, collection, body.royaltyBps);
  if (!wiring.ok || !wiring.onChain || !wiring.config) {
    // Old: `reasons: wiring.reasons` — developer strings naming mpl-core,
    // the RoyaltyConfig PDA and `royalty_bps` went to the creator (and
    // nftCoreClient printed them joined). Logged here instead.
    console.error("[collections/confirm] royalty wiring mismatch:", wiring.reasons.join("; "));
    return NextResponse.json(
      { error: "WIRING_MISMATCH", message: "This collection's royalty setup on chain doesn't match, so it wasn't recorded. Try putting it on chain again." },
      { status: 409 }
    );
  }

  // 1. The on-chain uri names THIS row. Any origin (the metadata is hosted on
  //    Sigma's), but exactly this path — the one thing another creator's
  //    collection can never carry.
  const uriPath = (() => {
    try {
      return new URL(wiring.onChain.uri).pathname;
    } catch {
      return "";
    }
  })();
  if (uriPath !== `/api/collections/${id}/metadata.json`) {
    // Old wording: "That collection's metadata uri does not name this collection."
    return NextResponse.json(
      { error: "URI_MISMATCH", message: "That collection on chain doesn't point back to this collection." },
      { status: 409 }
    );
  }

  // 2. The recorded creator is one of THIS user's wallets.
  const creator = wiring.config.creator;
  const wallets = await resolveAllWallets(user.id);
  if (!wallets.some((w) => w.chain === "solana" && w.address === creator.toBase58())) {
    // Old wording: "The royalty config names a wallet that is not yours."
    return NextResponse.json(
      { error: "CREATOR_MISMATCH", message: "That collection's royalties go to a wallet that isn't yours." },
      { status: 409 }
    );
  }

  // 3. The collection's update authority is that creator, or nothing can ever
  //    be minted into it by them.
  if (!wiring.onChain.updateAuthority || !wiring.onChain.updateAuthority.equals(creator)) {
    // Old wording: "The collection's update authority is not the royalty creator."
    return NextResponse.json(
      { error: "AUTHORITY_MISMATCH", message: "That collection isn't controlled by the wallet its royalties go to." },
      { status: 409 }
    );
  }

  // 4. The treasury is Sigma's, as the server knows it — never the creator.
  const treasury = await expectedTreasury(connection);
  if (!treasury) {
    // Code-only before: the client printed "TREASURY_NOT_CONFIGURED" as the error.
    console.error("[collections/confirm] Sigma treasury is not configured on this cluster");
    return NextResponse.json({ error: "TREASURY_NOT_CONFIGURED", message: "Minting isn't available right now — try again shortly." }, { status: 503 });
  }
  if (!wiring.config.treasury.equals(treasury) || wiring.config.treasury.equals(creator)) {
    // Old wording: "The royalty config does not name Sigma's treasury."
    return NextResponse.json(
      { error: "TREASURY_MISMATCH", message: "That collection's royalty setup doesn't include Sigma's fee." },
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
        // From the chain, not the body.
        mintAuthority: wiring.onChain.updateAuthority.toBase58(),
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
    totalBps: wiring.onChain.royalties!.basisPoints,
  });
}
