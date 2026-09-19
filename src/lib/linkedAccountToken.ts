// Encryption at rest for the Supabase refresh tokens on LinkedAccount.
//
// LinkedAccount.refreshToken is a BEARER credential, not a hash:
// /api/me/linked-accounts/[id]/switch hands it to supabase.auth.setSession()
// and gets a full authenticated cookie session as that user. In cleartext,
// any DB read (backup, injection, over-privileged dashboard) is durable
// account takeover.
//
// Schema migrations are applied by hand in this repo, so this encrypts IN
// PLACE into the existing TEXT column using a self-describing envelope:
//
//   sgenc.<ver>.<iv-b64url>.<tag-b64url>.<ciphertext-b64url>
//
// AES-256-GCM, a fresh 12-byte IV per write. Anything WITHOUT the "sgenc."
// prefix is a legacy plaintext row and is returned verbatim, so rows written
// before this landed keep working and re-encrypt on their next rotation.
//
// Key precedence — the version tag records WHICH key wrote each row, so rows
// stay readable after a later upgrade from d1 to v1:
//   v1  LINKED_ACCOUNT_TOKEN_KEY (32 bytes, hex or base64) — preferred.
//   d1  SHA-256 over a domain-separated SUPABASE_SERVICE_ROLE_KEY. Makes this
//       effective with no ops step and defends against backup/injection
//       reads, but NOT against compromise of the service-role key itself
//       (that key already grants full DB access). Set LINKED_ACCOUNT_TOKEN_KEY
//       to close that gap.
//
//       ROTATION COST — and d1 is what every row written today uses, because
//       LINKED_ACCOUNT_TOKEN_KEY ships EMPTY in .env.example and is set in no
//       env file. Rotating SUPABASE_SERVICE_ROLE_KEY (an ordinary security
//       action) therefore makes every stored envelope undecryptable at once.
//       That is neither data loss nor a stuck account, and the repair needs
//       no ops step: decryptRefreshToken returns null, the switch route 401s
//       and LEAVES THE ROW ALONE, and re-adding the account in the switcher
//       upserts a fresh token onto that same row (the upsert in
//       src/app/api/me/linked-accounts/route.ts). One re-link per affected
//       account, and nothing else in the product reads this column. Plan the
//       rotation with that in mind rather than discovering it from support
//       tickets.
//   neither → the value is stored as plaintext, i.e. exactly today's
//       behaviour. Failing closed here would 500 every "add account" on a
//       deploy that has neither key — a self-inflicted outage of a working
//       feature — so this fails open and warns once.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

const PREFIX = "sgenc.";
const KEY_BYTES = 32;
const IV_BYTES = 12;

function explicitKey(): Buffer | null {
  const raw = process.env.LINKED_ACCOUNT_TOKEN_KEY?.trim();
  if (!raw) return null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, "hex");
  const decoded = Buffer.from(raw, "base64");
  // A malformed key is treated as ABSENT rather than silently padded — a
  // wrong-length key would throw inside createCipheriv on every write.
  return decoded.length === KEY_BYTES ? decoded : null;
}

function derivedKey(): Buffer | null {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!secret) return null;
  // Domain-separated SHA-256 of a high-entropy server secret. Not a password
  // KDF — the input is a 200+ bit JWT, so stretching buys nothing here.
  return createHash("sha256")
    .update(`sigma:linked-account-refresh-token:v1:${secret}`)
    .digest();
}

function keyForVersion(ver: string): Buffer | null {
  if (ver === "v1") return explicitKey();
  if (ver === "d1") return derivedKey();
  return null;
}

let warnedPlaintext = false;

/** Envelope a refresh token for storage. Returns the input unchanged (and
 *  warns once) when no key is configured, so a missing env var can never
 *  take down account linking. */
export function encryptRefreshToken(plain: string): string {
  const explicit = explicitKey();
  const version = explicit ? "v1" : "d1";
  const key = explicit ?? derivedKey();
  if (!key) {
    if (!warnedPlaintext) {
      warnedPlaintext = true;
      console.warn(
        "[linked-accounts] Neither LINKED_ACCOUNT_TOKEN_KEY nor " +
          "SUPABASE_SERVICE_ROLE_KEY is set — Supabase refresh tokens are " +
          "being stored in PLAINTEXT."
      );
    }
    return plain;
  }
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plain, "utf8"),
    cipher.final(),
  ]);
  return [
    "sgenc",
    version,
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

/** Recover the usable refresh token from a stored value.
 *  - legacy plaintext (no envelope) → returned verbatim
 *  - envelope + right key           → the original token
 *  - envelope + missing/wrong key, truncated or tampered value → null
 *  A null means "re-link required". It must NEVER be treated as "no token
 *  needed", and the caller must not delete the row on it. */
export function decryptRefreshToken(
  stored: string | null | undefined
): string | null {
  if (!stored) return null;
  if (!stored.startsWith(PREFIX)) return stored;
  const parts = stored.split(".");
  if (parts.length !== 5) return null;
  const key = keyForVersion(parts[1]);
  if (!key) return null;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(parts[2], "base64url")
    );
    decipher.setAuthTag(Buffer.from(parts[3], "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(parts[4], "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}
