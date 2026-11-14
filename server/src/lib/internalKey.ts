// Shared secret + URL guard for the sidecar <-> app channel.
//
// Twin of src/lib/internalKey.ts in the Next.js app (server/ is a separate
// package, so the module is duplicated rather than imported across — keep
// the two in step).
//
// The sidecar used to accept and send `INTERNAL_API_KEY ??
// SUPABASE_SERVICE_ROLE_KEY`, making the database admin credential (bypasses
// every row-level-security policy) a valid HTTP bearer. There is no fallback:
// INTERNAL_API_KEY or nothing, and callers fail closed on null.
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

/** Validate a base URL before the shared secret is sent to it. Returns it
 *  without a trailing slash, or null when unset / unparseable. In production
 *  the secret only travels over https: or to a localhost host. */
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

/** Constant-time secret compare. `!==` short-circuits at the first differing
 *  byte, leaking the secret prefix-by-prefix to a caller who can time the
 *  route. Length is compared first because timingSafeEqual THROWS on a
 *  mismatch; the length is not the secret. */
export function keyMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
