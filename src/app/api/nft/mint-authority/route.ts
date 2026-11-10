import { NextResponse } from "next/server";
import { nftMintAuthorityAddress } from "@/lib/solana/nftMintAuthority";

/**
 * GET /api/nft/mint-authority — the public key of Sigma's NFT mint authority
 * on this deployment, or null when public minting is off.
 *
 * The client needs it twice: to name it as an additional delegate when a
 * creator enables public minting, and as the mpl-core `authority` of a
 * buyer's createV1. Served from the server's key so there is one source and
 * no NEXT_PUBLIC twin to drift.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    { address: nftMintAuthorityAddress() },
    { headers: { "cache-control": "no-store" } }
  );
}
