// Encryption at rest for the X OAuth tokens on XAccount.
//
// XAccount.accessToken / refreshToken are BEARER credentials: the access token
// reads the user's timeline as them, and the refresh token mints new access
// tokens for as long as the grant lives. In cleartext any DB read is a durable
// impersonation of every linked X account at once, so they are stored in the
// same self-describing envelope src/lib/linkedAccountToken.ts uses:
//
//   sgxenc.<ver>.<iv-b64url>.<tag-b64url>.<ciphertext-b64url>
//
// AES-256-GCM, fresh 12-byte IV per write. Its OWN prefix and its OWN key
// derivation domain, deliberately: a linked-account envelope must never decrypt
// as an X token or vice versa, and rotating one key must not touch the other's
// rows. The design is otherwise identical — read that file's header for the
// rotation-cost discussion; every word of it applies here.
//
// Key precedence (the version tag records which key wrote each row):
//   v1  X_TOKEN_KEY (32 bytes, hex or base64) — preferred.
//   d1  SHA-256 over a domain-separated SUPABASE_SERVICE_ROLE_KEY — effective
//       with no ops step, but falls with that key.
//   neither → THROW. This differs from linkedAccountToken.ts on purpose: that
//       module fails open because the column it protects pre-dates it and a
//       throw would 500 a working feature. XAccount is new, no row exists in
//       plaintext, and "Connect X" failing loudly on a misconfigured deploy is
//       cheaper than a silently plaintext bearer credential.
//   X_TOKEN_KEY set but MALFORMED (not 64 hex / 32 base64 bytes) → THROW on
//       write, `isXTokenCryptoConfigured()` false. Not a fall-through to d1:
//       an operator who set the key did so to decouple these rows from the
//       service-role key, and a one-character paste error must not quietly
//       undo that while every health signal says the key is in use. Reads are
//       unaffected — a v1 row under a malformed key decrypts to null
//       (TOKEN_UNREADABLE in the poll), d1 rows still open.
//
// NEVER log a token. Errors thrown here carry no token bytes.

import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const PREFIX = "sgxenc.";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const DERIVATION_DOMAIN = "sigma:x-oauth-token:v1:";

type ExplicitKey = { kind: "absent" } | { kind: "malformed" } | { kind: "ok"; key: Buffer };

/** X_TOKEN_KEY as a tri-state, because "set but wrong" must be told apart
 *  from "unset" (see the header). Never padded or truncated into a key. */
function explicitKeyState(): ExplicitKey {
  const raw = process.env.X_TOKEN_KEY?.trim();
  if (!raw) return { kind: "absent" };
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return { kind: "ok", key: Buffer.from(raw, "hex") };
  const decoded = Buffer.from(raw, "base64");
  return decoded.length === KEY_BYTES ? { kind: "ok", key: decoded } : { kind: "malformed" };
}

function explicitKey(): Buffer | null {
  const s = explicitKeyState();
  return s.kind === "ok" ? s.key : null;
}

function derivedKey(): Buffer | null {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!secret) return null;
  // Domain-separated SHA-256 of a high-entropy server secret; not a password
  // KDF because the input already carries 200+ bits.
  return createHash("sha256").update(`${DERIVATION_DOMAIN}${secret}`).digest();
}

function keyForVersion(ver: string): Buffer | null {
  if (ver === "v1") return explicitKey();
  if (ver === "d1") return derivedKey();
  return null;
}

export class XTokenKeyMissingError extends Error {
  code = "X_TOKEN_KEY_MISSING" as const;
  constructor() {
    super(
      "Neither X_TOKEN_KEY nor SUPABASE_SERVICE_ROLE_KEY is set — refusing to store an X OAuth token in plaintext."
    );
    this.name = "XTokenKeyMissingError";
  }
}

export class XTokenKeyMalformedError extends Error {
  code = "X_TOKEN_KEY_MALFORMED" as const;
  constructor() {
    super(
      "X_TOKEN_KEY is set but is not 32 bytes (64 hex chars or 32 base64 bytes) — refusing to fall back to the derived key."
    );
    this.name = "XTokenKeyMalformedError";
  }
}

/** Why a write would refuse, or null when it would not — for the connect
 *  route's 503 body, so ops sees "malformed" rather than "missing". */
export function xTokenKeyProblem(): "missing" | "malformed" | null {
  const s = explicitKeyState();
  if (s.kind === "malformed") return "malformed";
  if (s.kind === "ok" || derivedKey() !== null) return null;
  return "missing";
}

/** True when a write would succeed, so the connect route can refuse before
 *  sending the user to X rather than after they come back with a code. A
 *  present-but-malformed X_TOKEN_KEY fails CLOSED here. */
export function isXTokenCryptoConfigured(): boolean {
  return xTokenKeyProblem() === null;
}

/** Envelope an X access or refresh token for storage. Throws
 *  XTokenKeyMissingError when no key is configured and
 *  XTokenKeyMalformedError when X_TOKEN_KEY is set but unusable — see the
 *  header; a malformed key is never silently downgraded to d1. */
export function encryptXToken(plain: string): string {
  const s = explicitKeyState();
  if (s.kind === "malformed") throw new XTokenKeyMalformedError();
  const version = s.kind === "ok" ? "v1" : "d1";
  const key = s.kind === "ok" ? s.key : derivedKey();
  if (!key) throw new XTokenKeyMissingError();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [
    "sgxenc",
    version,
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

/**
 * Recover the token from a stored envelope.
 *  - envelope + right key → the token
 *  - anything else (no prefix, wrong key, truncated, tampered) → null
 *
 * There is NO plaintext passthrough: unlike linkedAccountToken.ts nothing was
 * ever written unwrapped, so a value without the prefix is corrupt, not
 * legacy. A null means "re-link required" — the poll records it as
 * lastPollError and must not delete the row.
 */
export function decryptXToken(stored: string | null | undefined): string | null {
  if (!stored || !stored.startsWith(PREFIX)) return null;
  const parts = stored.split(".");
  if (parts.length !== 5) return null;
  const key = keyForVersion(parts[1]!);
  if (!key) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(parts[2]!, "base64url"));
    decipher.setAuthTag(Buffer.from(parts[3]!, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(parts[4]!, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}
