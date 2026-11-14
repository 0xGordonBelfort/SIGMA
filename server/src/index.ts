import "dotenv/config";
import express from "express";
import cors from "cors";
import livekitRouter from "./routes/livekit.js";
import realtimeRouter from "./routes/realtime.js";
import maxBotRouter from "./routes/max-bot.js";
import { stopAll as stopAllMaxBots } from "./lib/max-bot/registry.js";
import { reconcileOnBoot } from "./lib/max-bot/reconcile.js";

const app = express();
app.use(express.json({ limit: "1mb" }));

// CORS. This used to default to `*` with credentials:true — any site could
// script cross-origin calls at the sidecar. Now: ALLOWED_ORIGIN unset means
// NO CORS headers at all (origin:false; the server-to-server callers don't
// need them), otherwise a comma-separated allow-list. credentials:false
// because the sidecar authenticates on the x-internal-key header, never on
// cookies.
const allowedOrigins = (process.env.ALLOWED_ORIGIN ?? "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
if (allowedOrigins.length === 0 && process.env.NODE_ENV === "production") {
  console.warn(
    "[sigma-realtime] ALLOWED_ORIGIN is not set — CORS is disabled (no " +
      "browser origin may call this service). Set a comma-separated list if " +
      "a browser client needs it."
  );
}
app.use(
  cors({
    origin: allowedOrigins.length > 0 ? allowedOrigins : false,
    credentials: false,
  })
);

app.get("/health", (_req, res) => res.json({ ok: true, service: "sigma-realtime" }));

app.use("/livekit", livekitRouter);
app.use("/realtime", realtimeRouter);
// Max AI bot — see ./routes/max-bot.ts. Three endpoints
// (spawn / stop / speak) for the Next.js orchestrator to drive
// Max's LiveKit-side audio presence. Internal-key gated.
app.use("/max-bot", maxBotRouter);

const port = Number(process.env.PORT ?? 4000);
const server = app.listen(port, () => {
  console.log(`[sigma-realtime] listening on :${port}`);
  // Fire-and-forget reconciliation. Waits a brief delay internally
  // so the HTTP listener is settled, then re-spawns Max-bots for
  // every LIVE stream with coPilotEnabled=true. Safe to call once
  // per process boot; survives a Next.js side that's still booting
  // via internal retry/backoff. See ./lib/max-bot/reconcile.ts.
  void reconcileOnBoot().catch((err) =>
    console.error("[sigma-realtime] reconcile threw:", err)
  );
});

// Graceful shutdown — disconnect every active Max-bot before the
// process exits so we don't leave ghost participants in LiveKit
// rooms after a redeploy / restart. SIGTERM is the standard signal
// platforms send before terminating; SIGINT covers Ctrl+C in dev.
async function shutdown(signal: string): Promise<void> {
  console.log(`[sigma-realtime] ${signal} received — disconnecting bots`);
  try {
    await stopAllMaxBots();
  } catch (err) {
    console.error("[sigma-realtime] stopAllMaxBots failed:", err);
  }
  server.close(() => {
    console.log("[sigma-realtime] HTTP server closed");
    process.exit(0);
  });
  // Hard exit after 10s if `server.close` hangs on a slow client.
  setTimeout(() => {
    console.warn("[sigma-realtime] shutdown timed out — forcing exit");
    process.exit(1);
  }, 10_000).unref();
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
