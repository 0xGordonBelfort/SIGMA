// Encryption at rest for the Grok and Claude API keys on AiProviderKey.
//
// AiProviderKey.encryptedKey holds a member's own provider API key: a BEARER
// credential that spends the member's money with xAI or Anthropic for as long
// as the key lives. In cleartext any database read would be every connected
// member's billing at once, so it is stored in the same self-describing
// envelope src/lib/marketing/x/tokenCrypto.ts uses for the X tokens:
//
//   sgaik.<ver>.<iv-b64url>.<tag-b64url>.<ciphertext-b64url>
//
// AES-256-GCM, fresh 12-byte IV per write. Its OWN prefix and its OWN key,
// deliberately: an X-token or linked-account envelope must never decrypt as a
// provider key or vice versa, and rotating one key must not touch the other's
// rows.
//
// BOUND TO ITS ROW. The GCM associated data is
//   "sigma:ai-provider-key:v1:" + userId + ":" + provider
// so an envelope copied to another member's row, or from the grok row to the
// claude row, fails authentication and reads as null: whoever can write the
// table but not read the key cannot hand one member's key to another.
//
// The key (the version tag records which key wrote each row):
//   v1  AI_KEY_ENCRYPTION_KEY: 32 bytes, as 64 hex characters or as base64
//       that decodes to exactly 32 bytes. The ONLY key.
//   unset → THROW (AiKeyCryptoMissingError). Unlike tokenCrypto.ts there is NO
//       key derived from SUPABASE_SERVICE_ROLE_KEY: these rows are new, none
//       was ever written under another key, and members' billing credentials
//       must not rise and fall with the service-role key (rotating it would
//       silently wipe them; leaking it would expose them).
//   set but MALFORMED → THROW (AiKeyCryptoMalformedError) and
//       `isAiKeyCryptoConfigured()` false. Never padded, truncated or
//       downgraded into some other key: a one-character paste error must
//       fail loudly while every health signal can say so.
//   Reads never throw: under a missing or malformed key a stored envelope
//   reads as null.
//
// ROTATION: one key, no re-encryption pass. Changing AI_KEY_ENCRYPTION_KEY
// makes every stored key unreadable (decrypt → null) and members re-enter
// their keys. A v2 beside v1 is the way to make that smooth if it is ever
// needed.
//
// ONE MORE THING IS SEALED WITH THIS KEY: what lets the server ask after a model's waiting
// orders (lib/max/agent/desk.ts). Its own prefix and its own associated data, so neither of
// the two ever opens as the other.
//
// NEVER log a key. Errors thrown here carry no key bytes and no plaintext.

import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { isKeyProvider, type KeyProvider } from "./providers";

export const AI_KEY_ENV = "AI_KEY_ENCRYPTION_KEY";

const PREFIX = "sgaik";
const VERSION = "v1";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const AAD_DOMAIN = "sigma:ai-provider-key:v1:";

type KeyState = { kind: "absent" } | { kind: "malformed" } | { kind: "ok"; key: Buffer };

/** AI_KEY_ENCRYPTION_KEY as a tri-state, because "set but wrong" must be told
 *  apart from "unset" (see the header). */
function keyState(): KeyState {
  const raw = process.env.AI_KEY_ENCRYPTION_KEY?.trim();
  if (!raw) return { kind: "absent" };
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return { kind: "ok", key: Buffer.from(raw, "hex") };
  // Base64 (standard or url-safe alphabet, optional padding). Buffer.from
  // skips characters outside the alphabet, so the alphabet is checked first:
  // a stray character is a malformed key, not a different 32 bytes.
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(raw)) return { kind: "malformed" };
  const decoded = Buffer.from(raw, "base64");
  return decoded.length === KEY_BYTES ? { kind: "ok", key: decoded } : { kind: "malformed" };
}

type KeyContext = { userId: string; provider: KeyProvider };

/** The associated data that binds an envelope to its row. Unambiguous:
 *  userId is a cuid and provider one of two fixed words, neither with a colon. */
const aadFor = (ctx: KeyContext): string => `${AAD_DOMAIN}${ctx.userId}:${ctx.provider}`;

function validContext(ctx: KeyContext | null | undefined): ctx is KeyContext {
  return !!ctx && typeof ctx.userId === "string" && ctx.userId.length > 0 && isKeyProvider(ctx.provider);
}

export class AiKeyCryptoMissingError extends Error {
  code = "AI_KEY_ENCRYPTION_KEY_MISSING" as const;
  constructor() {
    super("AI_KEY_ENCRYPTION_KEY is not set — refusing to store a provider API key in plaintext.");
    this.name = "AiKeyCryptoMissingError";
  }
}

export class AiKeyCryptoMalformedError extends Error {
  code = "AI_KEY_ENCRYPTION_KEY_MALFORMED" as const;
  constructor() {
    super(
      "AI_KEY_ENCRYPTION_KEY is set but is not 32 bytes (64 hex characters, or base64 of 32 bytes) — refusing to store a provider API key."
    );
    this.name = "AiKeyCryptoMalformedError";
  }
}

/** Why a write would refuse, or null when it would not, so ops sees
 *  "malformed" rather than "missing". */
export function aiKeyCryptoProblem(): "missing" | "malformed" | null {
  const s = keyState();
  if (s.kind === "absent") return "missing";
  if (s.kind === "malformed") return "malformed";
  return null;
}

/** True when a write would succeed. A present-but-malformed key fails CLOSED. */
export function isAiKeyCryptoConfigured(): boolean {
  return aiKeyCryptoProblem() === null;
}

/** `aad`: what it is and whose, which has to be said again to open it. Throws like encryptAiKey. */
function seal(prefix: string, plain: string, aad: string): string {
  const s = keyState();
  if (s.kind === "malformed") throw new AiKeyCryptoMalformedError();
  if (s.kind === "absent") throw new AiKeyCryptoMissingError();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", s.key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [
    prefix,
    VERSION,
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

/** Envelope a provider API key for its row. Throws AiKeyCryptoMissingError
 *  when the key is unset and AiKeyCryptoMalformedError when it is unusable;
 *  never writes plaintext. */
export function encryptAiKey(plain: string, ctx: { userId: string; provider: KeyProvider }): string {
  if (!validContext(ctx)) throw new TypeError("encryptAiKey: the row context needs a userId and a key provider.");
  return seal(PREFIX, plain, aadFor(ctx));
}

/**
 * Recover the key from a stored envelope. NEVER throws.
 *  - envelope + right key + the row it was written for → the key
 *  - anything else (empty or revoked "", no prefix, another version, wrong
 *    or missing key, another member's or provider's row, truncated, tampered)
 *    → null
 * There is no plaintext passthrough: nothing was ever written unwrapped, so a
 * value without the prefix is corrupt, not legacy. Null means "re-enter the
 * key"; the caller must not delete the row.
 */
export function decryptAiKey(
  stored: string | null | undefined,
  ctx: { userId: string; provider: KeyProvider }
): string | null {
  return validContext(ctx) ? unseal(PREFIX, stored, aadFor(ctx)) : null;
}

/** Null for anything that is not this very envelope. NEVER throws. */
function unseal(prefix: string, stored: string | null | undefined, aad: string): string | null {
  try {
    const parts = (stored ?? "").split(".");
    if (parts.length !== 5 || parts[0] !== prefix || parts[1] !== VERSION) return null;
    const s = keyState();
    if (s.kind !== "ok") return null;
    const iv = Buffer.from(parts[2]!, "base64url");
    const tag = Buffer.from(parts[3]!, "base64url");
    // A short tag would weaken GCM's authentication: only the full 16 bytes.
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) return null;
    const decipher = createDecipheriv("aes-256-gcm", s.key, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([
      decipher.update(Buffer.from(parts[4]!, "base64url")),
      decipher.final(),
    ]).toString("utf8");
    return plain || null;
  } catch {
    return null;
  }
}

const DESK_PREFIX = "sgdsk";
const deskAad = (wallet: string): string => `sigma:order-desk:v1:${wallet}`;
/** A wallet's session at the desk its waiting orders lie at, for that wallet's row. */
export const sealDesk = (plain: string, wallet: string): string => seal(DESK_PREFIX, plain, deskAad(wallet));
export const openDesk = (stored: string | null | undefined, wallet: string): string | null => unseal(DESK_PREFIX, stored, deskAad(wallet));

/** The key's last four characters: all the browser ever sees of it. Nothing
 *  for a string too short to keep the rest hidden (a real key never is). */
export function keyHint(plain: string): string {
  return plain.length > 4 ? plain.slice(-4) : "";
}
