import "server-only";

// The Vault "dispenser" — a SEPARATE hot wallet (NOT the main treasury) that holds only
// the awardable diamond supply. Keeping it separate caps the blast radius: a server-key
// compromise can drain at most the dispenser's current inventory, never the treasury.
//
// Its secret key lives in DIAMONDS_DISPENSER_SECRET_KEY as a JSON byte array (the same
// shape Solana keypair files use) OR a base58 secret key (the Phantom/Solflare export
// shape). A file PATH is deliberately not accepted: a serverless deploy has no keypair
// file to read, and a path would silently resolve to "not configured" there. Server env
// ONLY — it must never reach the client.
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";

let cached: Keypair | null | undefined;

/** The dispenser keypair, or null when DIAMONDS_DISPENSER_SECRET_KEY is unset/malformed. */
export function getDispenserKeypair(): Keypair | null {
  if (cached !== undefined) return cached;
  const raw = process.env.DIAMONDS_DISPENSER_SECRET_KEY;
  if (!raw) {
    cached = null;
    return null;
  }
  const trimmed = raw.trim();
  try {
    cached = trimmed.startsWith("[")
      ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(trimmed) as number[]))
      : Keypair.fromSecretKey(bs58.decode(trimmed));
  } catch {
    // Set but unusable: the Vault will answer VAULT_NOT_CONFIGURED — say WHY, once
    // (cached), without ever printing the value.
    console.warn(
      "[diamonds/dispenser] DIAMONDS_DISPENSER_SECRET_KEY is set but is neither a JSON byte array nor a base58 secret key — the Vault stays offline (VAULT_NOT_CONFIGURED)"
    );
    cached = null;
  }
  return cached;
}

export function dispenserConfigured(): boolean {
  return getDispenserKeypair() !== null;
}

export function dispenserAddress(): string | null {
  return getDispenserKeypair()?.publicKey.toBase58() ?? null;
}
