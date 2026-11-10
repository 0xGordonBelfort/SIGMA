import { NextResponse } from "next/server";
import { nftMintAuthorityAddress, nftMintAuthorityStatus } from "@/lib/solana/nftMintAuthority";

/**
 * GET /api/nft/mint-authority — the public key of Sigma's NFT mint authority
 * on this deployment, or null when public minting is off (with `status`
 * saying whether the variable is unset or set to an unusable value).
 *
 * The client needs it twice: to name it as an additional delegate when a
 * creator enables public minting, and as the mpl-core `authority` of a
 * buyer's createV1. Served from the server's key so there is one source and
 * no NEXT_PUBLIC twin to drift.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    // `status` says WHY the address is null: "unset" (no variable) or
    // "invalid" (set, but not a key — fix the value, the reason is in the
    // server log). Never any part of the value itself.
    { address: nftMintAuthorityAddress(), status: nftMintAuthorityStatus() },
    { headers: { "cache-control": "no-store" } }
  );
}
