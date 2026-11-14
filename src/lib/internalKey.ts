// Shared secret + URL guard for the app <-> realtime-sidecar channel.
//
// Every caller used to resolve the bearer as
// `INTERNAL_API_KEY ?? SUPABASE_SERVICE_ROLE_KEY`, which made the database
// admin credential (bypasses every row-level-security policy) a plain HTTP
// header on server-to-server calls — and, on the receiving side, a valid
// password for publish-capable LiveKit token minting. There is no fallback
// any more: INTERNAL_API_KEY or nothing. Callers treat `null` as the existing
// known-quiet skip (no proxy / 401), never as "try another secret".
//
// The sidecar (server/, a separate package) carries a twin of this module at
// server/src/lib/internalKey.ts — keep the two in step.
//
// Node runtime only: node:crypto.
import { timingSafeEqual } from "node:crypto";

/** True when `v` is the Supabase service-role key (constant-time). An
 *  operator who followed the old "or reuse SUPABASE_SERVICE_ROLE_KEY" advice
 *  has the admin key sitting in INTERNAL_API_KEY; that value is treated as
 *  unset so it is neither sent nor accepted. */
export function isServiceRoleKey(v: string): boolean {
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return !!serviceRole && keyMatches(v, serviceRole);
}

/** INTERNAL_API_KEY, trimmed; null when unset, blank, or equal to the
 *  service-role key. Never falls back. */
export function internalKey(): string | null {
  const v = process.env.INTERNAL_API_KEY?.trim();
  if (!v || isServiceRoleKey(v)) return null;
  return v;
}

function isProduction(): boolean {
  return (
    process.env.NODE_ENV === "production" ||
    process.env.VERCEL_ENV === "production"
  );
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** Validate a sidecar base URL before the shared secret is sent to it.
 *
 *  Returns the URL with any trailing slash stripped, or null when unset /
 *  unparseable. In production the secret only travels over https: or to a
 *  localhost host — a plain-http public URL would put INTERNAL_API_KEY on the
 *  wire in cleartext. */
export function internalUrl(raw: string | undefined | null): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (
    isProduction() &&
    parsed.protocol !== "https:" &&
    !LOCAL_HOSTS.has(parsed.hostname)
  ) {
    return null;
  }
  return trimmed.replace(/\/+$/, "");
}

/** Constant-time compare of a provided header against INTERNAL_API_KEY.
 *  False when the key is unset — fail closed. Length is compared first
 *  because timingSafeEqual throws on a mismatch; the length is not the
 *  secret. */
export function internalKeyMatches(provided: string | null | undefined): boolean {
  const expected = internalKey();
  if (!expected || !provided) return false;
  return keyMatches(provided, expected);
}

function keyMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
