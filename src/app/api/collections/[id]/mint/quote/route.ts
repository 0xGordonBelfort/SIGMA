import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { effectiveCollectionStatus } from "@/lib/collections/getCollections";
import { fetchRoyaltyConfig, isNftRoyaltyConfigured, NFT_ROYALTY_NOT_CONFIGURED_CODE } from "@/lib/solana/nftCore";
import { nftMintAuthorityAddress } from "@/lib/solana/nftMintAuthority";
import { mintPriceMicroUsdOrNull, quoteMintLamports } from "@/lib/solana/nftMintQuote";
import { expectedTreasury, serverConnection } from "@/lib/solana/nftTreasury";

/**
 * POST /api/collections/[id]/mint/quote — everything a buyer's wallet needs
 * to build the paid mint, priced NOW.
 *
 * The price is USD (Collection.mintPriceMicroUsd); the buyer pays SOL at the
 * live rate, locked into the transaction they sign. Sigma's mint fee
 * (SIGMA_NFT_MINT_FEE_BPS) is computed from that SOL figure. Both destinations are read from the chain:
 * the creator from the RoyaltyConfig the collection was initialised with, the
 * treasury from the launchpad Config. Nothing here is persisted — /submit
 * re-prices and tolerates a 3% move, so the quote is advice, not a reservation.
 *
 * Refuses when it cannot be done: not on chain, public minting not enabled
 * for the collection (no mint delegate), window closed, sold out, oracle down,
 * or a destination account that would sit below rent-exemption after the
 * transfer (a buyer must never sign a transaction that will fail).
 */
export const dynamic = "force-dynamic";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;
  const limit = await rateLimit(`collections:mint-quote:${user.id}`, { max: 120, windowMs: 10 * 60 * 1000 });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  const c = await prisma.collection.findUnique({
    where: { id },
    select: {
      id: true, name: true, onChain: true, chain: true, collectionMint: true, mintDelegate: true,
      supply: true, minted: true, mintPrice: true, mintPriceMicroUsd: true, mintStartsAt: true, mintEndsAt: true, status: true,
    },
  });
  if (!c) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (!c.onChain || c.chain !== "SOLANA" || !c.collectionMint) {
    return NextResponse.json({ error: "NOT_ON_CHAIN", message: "This collection is not on chain yet." }, { status: 409 });
  }
  const authority = nftMintAuthorityAddress();
  // Old wording: "Public minting is not configured on this deployment."
  if (!authority) {
    console.error("[collections/mint/quote] no NFT mint authority key on this deployment");
    return NextResponse.json({ error: "PUBLIC_MINT_UNAVAILABLE", message: "Public minting isn't available right now — try again shortly." }, { status: 503 });
  }
  if (c.mintDelegate !== authority) {
    return NextResponse.json({ error: "PUBLIC_MINT_OFF", message: "The creator has not opened this collection to public minting." }, { status: 409 });
  }
  const status = effectiveCollectionStatus(c);
  if (status !== "LIVE") {
    return NextResponse.json({ error: status === "SOLD_OUT" ? "SOLD_OUT" : "NOT_LIVE", message: status === "SOLD_OUT" ? "Every item in this drop is minted." : "This drop is not open right now." }, { status: 409 });
  }

  if (!isNftRoyaltyConfigured()) {
    // Audit #9: no sigma-nft-royalty id for this cluster (mainnet without the
    // _MAINNET env) — the paid mint is visibly off, never pointed at devnet's.
    console.error("[collections/mint/quote] sigma-nft-royalty program not configured on this cluster");
    return NextResponse.json({ error: NFT_ROYALTY_NOT_CONFIGURED_CODE, message: "Minting isn't available right now — try again shortly." }, { status: 503 });
  }

  const connection = serverConnection();
  if (!connection) {
    // Code-only before: the client printed "RPC_NOT_CONFIGURED" as the error.
    console.error("[collections/mint/quote] no Solana RPC configured");
    return NextResponse.json({ error: "RPC_NOT_CONFIGURED", message: "Minting isn't available right now — try again shortly." }, { status: 503 });
  }
  const collection = new PublicKey(c.collectionMint);
  const [config, treasury] = await Promise.all([fetchRoyaltyConfig(connection, collection), expectedTreasury(connection)]);
  if (!config) return NextResponse.json({ error: "ROYALTY_CONFIG_MISSING" }, { status: 409 });
  if (!treasury) {
    // Code-only before: the client printed "TREASURY_NOT_CONFIGURED" as the error.
    console.error("[collections/mint/quote] Sigma treasury is not configured on this cluster");
    return NextResponse.json({ error: "TREASURY_NOT_CONFIGURED", message: "Minting isn't available right now — try again shortly." }, { status: 503 });
  }

  // A null USD price is NOT a free mint. Only a row whose legacy price is
  // also zero (the console's blank-price collections) mints free; a drop
  // priced in diamonds or legacy lamports has no SOL leg and is refused
  // rather than handed out for the network fee alone.
  const priceMicroUsd = mintPriceMicroUsdOrNull(c);
  if (priceMicroUsd === null) {
    return NextResponse.json({ error: "NOT_USD_PRICED", message: "This drop isn't priced for a SOL mint." }, { status: 409 });
  }

  let q;
  try {
    q = await quoteMintLamports(priceMicroUsd);
  } catch {
    return NextResponse.json({ error: "QUOTE_UNAVAILABLE", message: "Live pricing is unavailable — try again in a moment." }, { status: 503 });
  }

  // A transfer that leaves its destination below rent-exemption fails the
  // whole transaction. Check both destinations now rather than after the
  // buyer has signed.
  if (q.priceLamports > 0n) {
    const rent = BigInt(await connection.getMinimumBalanceForRentExemption(0));
    const [creatorBal, treasuryBal] = await Promise.all([
      connection.getBalance(config.creator, "confirmed"),
      connection.getBalance(treasury, "confirmed"),
    ]);
    if (BigInt(creatorBal) + q.priceLamports < rent) {
      return NextResponse.json({ error: "CREATOR_UNFUNDED", message: "The creator's wallet cannot receive this payment yet." }, { status: 409 });
    }
    if (BigInt(treasuryBal) + q.feeLamports < rent) {
      // Old wording: "Sigma's treasury on this cluster cannot receive the fee yet."
      console.error("[collections/mint/quote] treasury below rent on this cluster");
      return NextResponse.json({ error: "TREASURY_UNFUNDED", message: "Minting isn't available right now — try again shortly." }, { status: 503 });
    }
  }

  return NextResponse.json({
    ok: true,
    collectionMint: c.collectionMint,
    creator: config.creator.toBase58(),
    treasury: treasury.toBase58(),
    mintDelegate: authority,
    itemIndex: c.minted,
    name: c.name,
    priceMicroUsd: q.priceMicroUsd.toString(),
    priceLamports: q.priceLamports.toString(),
    feeLamports: q.feeLamports.toString(),
    feeMicroUsd: q.feeMicroUsd.toString(),
    solUsd: q.solUsd,
    /** Advisory: /submit re-prices and tolerates MINT_PRICE_TOLERANCE_BPS. */
    validForSeconds: 90,
  });
}
