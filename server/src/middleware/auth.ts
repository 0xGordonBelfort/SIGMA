// Middleware: require x-internal-key header to match INTERNAL_API_KEY.
// Used to lock down server-to-server calls from the Next.js backend.
import { timingSafeEqual } from "node:crypto";
import type { Request, Response, NextFunction } from "express";

/**
 * Constant-time secret compare.
 *
 * `!==` short-circuits at the first differing byte, which leaks the secret
 * prefix-by-prefix to a caller who can time this route. Length is compared
 * first because timingSafeEqual THROWS on a length mismatch; the length is not
 * itself the secret.
 */
function keyMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Warn ONCE if the shared secret is the database admin credential.
 *
 * Removing the code fallback below does not, on its own, separate these two
 * secrets: an operator who followed the old README ("or reuse
 * SUPABASE_SERVICE_ROLE_KEY") has the service-role value sitting in
 * INTERNAL_API_KEY, and the code cannot tell the difference. Only rotation
 * fixes that, so the reuse is detected and reported rather than assumed away.
 *
 * Compares values in constant time and never logs either one.
 */
let reuseWarned = false;
function warnIfSecretIsServiceRole(expected: string): void {
  if (reuseWarned) return;
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRole) return;
  if (!keyMatches(expected, serviceRole)) return;
  reuseWarned = true;
  console.error(
    "[sigma-realtime] ⚠️  INTERNAL_API_KEY is set to the SAME value as " +
      "SUPABASE_SERVICE_ROLE_KEY. That key bypasses every row-level-security " +
      "policy in the database, and it is being used here as a plain HTTP " +
      "bearer for publish-capable LiveKit token minting — so any proxy log, " +
      "crash dump or sidecar compromise yields full database access. " +
      "Rotate: generate a dedicated secret (`openssl rand -hex 32`), set it as " +
      "INTERNAL_API_KEY in BOTH server/.env and the Next.js app's env (the app " +
      "currently has none and falls back to the service-role key when sending)."
  );
}

export function requireInternalKey(req: Request, res: Response, next: NextFunction) {
  const key = req.header("x-internal-key");
  // ── NO SUPABASE_SERVICE_ROLE_KEY FALLBACK ──
  // This used to read `INTERNAL_API_KEY ?? SUPABASE_SERVICE_ROLE_KEY`, which
  // made a database-admin credential a valid HTTP bearer for this sidecar.
  // The sidecar authenticates on INTERNAL_API_KEY alone; if it is unset we
  // refuse rather than quietly accepting the more powerful secret.
  const expected = process.env.INTERNAL_API_KEY;
  if (!expected) {
    // Fail closed: without a configured secret we cannot authenticate the
    // caller, so refuse rather than allow publish-capable LiveKit token
    // minting. INTERNAL_API_KEY must be set wherever this sidecar runs.
    console.error(
      process.env.SUPABASE_SERVICE_ROLE_KEY
        ? "[sigma-realtime] INTERNAL_API_KEY is not set, and the " +
            "SUPABASE_SERVICE_ROLE_KEY fallback has been REMOVED on purpose. " +
            "Set INTERNAL_API_KEY in server/.env (the sidecar's cwd) to a " +
            "dedicated random secret, and the SAME value in the Next.js app's " +
            "env. Refusing request."
        : "[sigma-realtime] INTERNAL_API_KEY not set; refusing request"
    );
    return res.status(503).json({ error: "INTERNAL_KEY_NOT_CONFIGURED" });
  }
  warnIfSecretIsServiceRole(expected);
  if (!key || !keyMatches(key, expected)) {
    return res.status(401).json({ error: "UNAUTHORIZED" });
  }
  next();
}
