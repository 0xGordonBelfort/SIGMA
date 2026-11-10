import "server-only";
import { Keypair } from "@solana/web3.js";
import { parseSecretKey } from "@/lib/marketing/onchain/solana";
import { diagnoseSecretKey, formatDiagnosis, nearMissEnvNames } from "@/lib/solana/secretKeyDiagnostics";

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
  const rawUntrimmed = process.env[ENV];
  const raw = rawUntrimmed?.trim();
  const build = `deployment=${process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_URL ?? "local"} commit=${(process.env.VERCEL_GIT_COMMIT_SHA ?? "?").slice(0, 7)}`;
  if (!raw) {
    const near = nearMissEnvNames(ENV);
    console.warn(
      `[nft] ${ENV} is ${rawUntrimmed === undefined ? "not set" : "set but blank"} — public minting is OFF. ${build}` +
        (near.length ? ` Similar env names present (typo?): ${near.join(", ")}` : " No similarly named variable is present."),
    );
    cachedStatus = "unset";
    cached = null;
    return cached;
  }
  try {
    cached = parseSecretKey(raw);
    cachedStatus = "ok";
    console.info(`[nft] ${ENV} loaded — mint authority ${cached.publicKey.toBase58()}. ${build}`);
  } catch (err) {
    // Shape-only diagnosis (secretKeyDiagnostics.ts): length, form, the index
    // and code point of every non-base58 character, decoded byte count, and —
    // when it decodes — the PUBLIC address it derives to. Never the value.
    const errName = err instanceof Error ? err.constructor.name : "error";
    console.error(
      `[nft] ${ENV} is set but is not a usable key — public minting is OFF. ${build} parser=${errName} ` +
        formatDiagnosis(diagnoseSecretKey(rawUntrimmed)),
    );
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
