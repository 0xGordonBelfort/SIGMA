// What the Stream Setup card (StreamSetupCard.tsx) and the phone's drawer
// (components/settings/phone/Stream.tsx) show. The card's header says why it is only ever drawn with
// the Demo switch on: nothing takes a stream by it.

export const RTMP_URL = "rtmp://ingest.sigma.app/live";

/** Stable, low-entropy stream-key derivation. NOT cryptographically
 *  secure — this is a stand-in for the real server-issued key. The
 *  same userId always returns the same key string so the user can
 *  paste it once into OBS and reuse it across sessions. Output shape
 *  matches the spec example: `sigma_live_8f3k9p2m7x` (lowercase
 *  alphanumerics, 10 chars after the prefix). */
export function deriveStreamKey(userId: string): string {
  // FNV-1a 32-bit hash — small, deterministic, no deps.
  let hash = 2166136261;
  for (let i = 0; i < userId.length; i++) {
    hash ^= userId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  // Spread the hash into 10 base36 chars by mixing two passes so the
  // tail isn't all the same low-entropy nibble.
  const a = (hash >>> 0).toString(36).padStart(7, "0");
  let h2 = hash;
  h2 ^= h2 << 13;
  h2 ^= h2 >>> 17;
  h2 ^= h2 << 5;
  const b = (h2 >>> 0).toString(36).padStart(7, "0");
  return `sigma_live_${(a + b).slice(0, 10)}`;
}

/** Masked view of the key — keep the `sigma_live_` prefix visible so
 *  the user knows what kind of value they're looking at, then bullet
 *  out the secret tail. Length matches the real value so the layout
 *  doesn't shift when the user toggles reveal. */
export function maskStreamKey(streamKey: string): string {
  const prefix = "sigma_live_";
  return prefix + "•".repeat(streamKey.length - prefix.length);
}
