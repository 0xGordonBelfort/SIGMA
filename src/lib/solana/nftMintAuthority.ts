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
let cachedStatus: NftMintAuthorityStatus = "unset";

/** Why the key is (or is not) usable. Never carries any part of the value. */
export type NftMintAuthorityStatus = "ok" | "unset" | "invalid";

/** Why a set value failed, in words safe to log: the parser's own message
 *  with anything that looks like key material removed, plus the shape of the
 *  value (length, whether it is quoted or prefixed) — never the value. */
function describeBadValue(raw: string, err: unknown): string {
  const msg = (err instanceof Error ? err.message : String(err)).replace(/[1-9A-HJ-NP-Za-km-z]{20,}/g, "<redacted>");
  const hints: string[] = [`length ${raw.length}`];
  if (/^["']|["']$/.test(raw)) hints.push("wrapped in quotes");
  if (raw.includes("=")) hints.push("contains '=' (was NAME=value pasted?)");
  if (/\s/.test(raw)) hints.push("contains whitespace");
  return `${msg} (${hints.join(", ")})`;
}

/**
 * The mint authority, or null when public minting is OFF on this deployment:
 * the variable is unset, or it is set to something that is not a key.
 *
 * ⚠️ A BAD VALUE IS "OFF", NOT A CRASH (2026-11-10). It used to throw from
 * parseSecretKey, and every route that touches minting — /api/nft/mint-
 * authority, /mint/quote, /mint/submit, /public-mint/confirm — answered an
 * empty 500, so a quoted or truncated paste in Vercel looked like an outage.
 * Now the failure is logged once per process with a reason that names the
 * shape of the mistake but never the value, the status reads "invalid", and
 * the routes answer exactly as they do when the variable is unset.
 */
export function nftMintAuthority(): Keypair | null {
  if (cached !== undefined) return cached;
  const raw = process.env[ENV]?.trim();
  if (!raw) {
    cachedStatus = "unset";
    cached = null;
    return cached;
  }
  try {
    cached = parseSecretKey(raw);
    cachedStatus = "ok";
  } catch (err) {
    console.error(`[nft] ${ENV} is set but is not a usable key — public minting is OFF: ${describeBadValue(raw, err)}`);
    cachedStatus = "invalid";
    cached = null;
  }
  return cached;
}

export function nftMintAuthorityAddress(): string | null {
  return nftMintAuthority()?.publicKey.toBase58() ?? null;
}

/** "ok" | "unset" | "invalid" — for the mint-authority route, so an operator
 *  can tell a bad paste from a missing variable without reading logs. */
export function nftMintAuthorityStatus(): NftMintAuthorityStatus {
  nftMintAuthority();
  return cachedStatus;
}
