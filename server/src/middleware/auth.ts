// Middleware: require x-internal-key header to match INTERNAL_API_KEY.
// Used to lock down server-to-server calls from the Next.js backend.
import type { Request, Response, NextFunction } from "express";

export function requireInternalKey(req: Request, res: Response, next: NextFunction) {
  const key = req.header("x-internal-key");
  const expected = process.env.INTERNAL_API_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!expected) {
    // No key configured — allow (dev only). Log a warning.
    console.warn("[sigma-realtime] INTERNAL_API_KEY not set; allowing request");
    return next();
  }
  if (key !== expected) {
    return res.status(401).json({ error: "UNAUTHORIZED" });
  }
  next();
}
