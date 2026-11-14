// Middleware: require x-internal-key header to match INTERNAL_API_KEY.
// Used to lock down server-to-server calls from the Next.js backend.
import { internalKey, isServiceRoleKey, keyMatches } from "../lib/internalKey.js";
import type { Request, Response, NextFunction } from "express";

/**
 * True (and logs ONCE) if the shared secret is the database admin credential.
 *
 * Removing the code fallback below does not, on its own, separate these two
 * secrets: an operator who followed the old README ("or reuse
 * SUPABASE_SERVICE_ROLE_KEY") has the service-role value sitting in
 * INTERNAL_API_KEY. The sidecar must not accept the service-role key under
 * any name, so that configuration is REFUSED (fail closed), not merely
 * reported. Only rotation fixes it.
 *
 * Compares values in constant time and never logs either one.
 */
let reuseWarned = false;
function secretIsServiceRole(): boolean {
  const configured = process.env.INTERNAL_API_KEY?.trim();
  if (!configured || !isServiceRoleKey(configured)) return false;
  if (reuseWarned) return true;
  reuseWarned = true;
  console.error(
    "[sigma-realtime] ⚠️  INTERNAL_API_KEY is set to the SAME value as " +
      "SUPABASE_SERVICE_ROLE_KEY. That key bypasses every row-level-security " +
      "policy in the database, and it is being used here as a plain HTTP " +
      "bearer for publish-capable LiveKit token minting — so any proxy log, " +
      "crash dump or sidecar compromise yields full database access. " +
      "Every internal request is REFUSED until it is rotated. " +
      "Rotate: generate a dedicated secret (`openssl rand -hex 32`), set it as " +
      "INTERNAL_API_KEY in BOTH server/.env and the Next.js app's env (the " +
      "app no longer falls back to the service-role key, so it must be set " +
      "there too)."
  );
  return true;
}

export function requireInternalKey(req: Request, res: Response, next: NextFunction) {
  const key = req.header("x-internal-key");
  // ── NO SUPABASE_SERVICE_ROLE_KEY FALLBACK ──
  // This used to read `INTERNAL_API_KEY ?? SUPABASE_SERVICE_ROLE_KEY`, which
  // made a database-admin credential a valid HTTP bearer for this sidecar.
  // The sidecar authenticates on INTERNAL_API_KEY alone; if it is unset we
  // refuse rather than quietly accepting the more powerful secret. Read via
  // internalKey() so a blank / whitespace-only value counts as unset.
  // Checked first: internalKey() reads a reused service-role value as unset,
  // and the operator needs the rotation message, not "not set".
  if (secretIsServiceRole()) {
    return res.status(503).json({ error: "INTERNAL_KEY_NOT_CONFIGURED" });
  }
  const expected = internalKey();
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
  if (!key || !keyMatches(key, expected)) {
    return res.status(401).json({ error: "UNAUTHORIZED" });
  }
  next();
}
