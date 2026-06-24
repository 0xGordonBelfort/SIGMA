import "server-only";

// The Vault "dispenser" — a SEPARATE hot wallet (NOT the main treasury) that holds only
// the awardable diamond supply. Keeping it separate caps the blast radius: a server-key
// compromise can drain at most the dispenser's current inventory, never the treasury.
//
// Its secret key lives in DIAMONDS_DISPENSER_SECRET_KEY as a JSON byte array (the same
// shape Solana keypair files use). Server env ONLY — it must never reach the client.
import { Keypair } from "@solana/web3.js";

let cached: Keypair | null | undefined;

/** The dispenser keypair, or null when DIAMONDS_DISPENSER_SECRET_KEY is unset/malformed. */
export function getDispenserKeypair(): Keypair | null {
  if (cached !== undefined) return cached;
  const raw = process.env.DIAMONDS_DISPENSER_SECRET_KEY;
  if (!raw) {
    cached = null;
    return null;
  }
  try {
    cached = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw) as number[]));
  } catch {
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
