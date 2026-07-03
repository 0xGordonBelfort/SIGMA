// Middleware: require x-internal-key header to match INTERNAL_API_KEY.
// Used to lock down server-to-server calls from the Next.js backend.
import type { Request, Response, NextFunction } from "express";

export function requireInternalKey(req: Request, res: Response, next: NextFunction) {
  const key = req.header("x-internal-key");
  const expected = process.env.INTERNAL_API_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!expected) {
    // Fail closed: without a configured secret we cannot authenticate the
    // caller, so refuse rather than allow publish-capable LiveKit token
    // minting. INTERNAL_API_KEY must be set wherever this sidecar runs.
    console.error("[sigma-realtime] INTERNAL_API_KEY not set; refusing request");
    return res.status(503).json({ error: "INTERNAL_KEY_NOT_CONFIGURED" });
  }
  if (key !== expected) {
    return res.status(401).json({ error: "UNAUTHORIZED" });
  }
  next();
}
