import "server-only";
import { Keypair } from "@solana/web3.js";
import { parseSecretKey } from "@/lib/marketing/onchain/solana";

// Sigma's NFT MINT AUTHORITY — the server-held key a creator names as an
// UpdateDelegate additional delegate on their mpl-core collection so BUYERS
// can mint (nftCore.ts header, "PUBLIC (BUYER-PAID) MINTING").
//
// It signs exactly one thing: the mpl-core createV1 inside a buyer's mint
// transaction, and only after /api/collections/[id]/mint/submit has decoded
// that transaction and checked every instruction. It never pays (the buyer is
// fee payer), never holds funds, and never signs a transfer. Same env shape
// as MARKETING_AUTHORITY_SECRET_KEY (base58, JSON array, or a path), parsed
// by the same function so one mistyped value fails the same loud way.

const ENV = "NFT_MINT_AUTHORITY_SECRET_KEY";

let cached: Keypair | null | undefined;

/** The mint authority, or null when NFT_MINT_AUTHORITY_SECRET_KEY is unset.
 *  Null means public minting is OFF on this deployment: quotes answer
 *  PUBLIC_MINT_UNAVAILABLE and the creator's enable step is hidden. */
export function nftMintAuthority(): Keypair | null {
  if (cached !== undefined) return cached;
  const raw = process.env[ENV]?.trim();
  cached = raw ? parseSecretKey(raw) : null;
  return cached;
}

export function nftMintAuthorityAddress(): string | null {
  return nftMintAuthority()?.publicKey.toBase58() ?? null;
}
