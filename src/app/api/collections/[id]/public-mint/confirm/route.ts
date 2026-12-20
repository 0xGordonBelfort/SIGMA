import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { fetchCoreCollection } from "@/lib/solana/nftCore";
import { nftMintAuthorityAddress } from "@/lib/solana/nftMintAuthority";
import { serverConnection } from "@/lib/solana/nftTreasury";

/**
 * POST /api/collections/[id]/public-mint/confirm — the creator named Sigma's
 * mint authority as an UpdateDelegate additional delegate on the collection
 * (buildEnablePublicMintTx); record that buyers may now mint.
 *
 * Re-read, not trusted: the route fetches the mpl-core collection and writes
 * `mintDelegate` only if the server's own authority is among the additional
 * delegates. No body is needed — the chain is the claim.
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
  const limit = await rateLimit(`collections:public-mint:${user.id}`, { max: 30, windowMs: 10 * 60 * 1000 });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  const authority = nftMintAuthorityAddress();
  // Old wording: "Public minting is not configured on this deployment."
  if (!authority) {
    console.error("[collections/public-mint/confirm] no NFT mint authority key on this deployment");
    return NextResponse.json({ error: "PUBLIC_MINT_UNAVAILABLE", message: "Public minting isn't available right now — try again shortly." }, { status: 503 });
  }

  const c = await prisma.collection.findUnique({
    where: { id },
    select: { id: true, createdById: true, onChain: true, chain: true, collectionMint: true, mintDelegate: true },
  });
  if (!c) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (c.createdById !== user.id) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  if (!c.onChain || c.chain !== "SOLANA" || !c.collectionMint) {
    return NextResponse.json({ error: "NOT_ON_CHAIN", message: "Put the collection on chain first." }, { status: 409 });
  }
  if (c.mintDelegate === authority) return NextResponse.json({ ok: true, mintDelegate: authority, alreadyRecorded: true });

  const connection = serverConnection();
  if (!connection) {
    // Code-only before: the client printed "RPC_NOT_CONFIGURED" as the error.
    console.error("[collections/public-mint/confirm] no Solana RPC configured");
    return NextResponse.json({ error: "RPC_NOT_CONFIGURED", message: "Minting isn't available right now — try again shortly." }, { status: 503 });
  }
  const onChain = await fetchCoreCollection(connection, new PublicKey(c.collectionMint));
  if (!onChain) return NextResponse.json({ error: "NOT_A_COLLECTION", message: "That address isn't a collection on chain." }, { status: 409 });
  if (!onChain.mintDelegates.some((d) => d.toBase58() === authority)) {
    // Old wording: "The collection does not name Sigma's mint authority as a
    // delegate yet. Try again in a moment if you just signed."
    return NextResponse.json(
      { error: "DELEGATE_MISSING", message: "Public minting isn't switched on for this collection yet. Try again in a moment if you just signed." },
      { status: 409 }
    );
  }
  await prisma.collection.update({ where: { id }, data: { mintDelegate: authority } });
  return NextResponse.json({ ok: true, mintDelegate: authority });
}
