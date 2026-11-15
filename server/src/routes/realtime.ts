// Lightweight realtime helpers — presence + room metadata.
// In production you'd back these with Redis. For the MVP they're in-memory.
//
// ⚠️ NOTHING IN THE APP CALLS THESE (verified 2026-08-29: no fetch of
// /realtime/presence, /presence/join or /presence/leave anywhere in src/ or
// server/). Two things to know before wiring them up:
//   • the `presence` map has NO TTL. Entries are removed only by an explicit
//     /presence/leave, so a client that crashes stays "present" forever, and
//     per-room maps are never deleted. Give it an expiry (or the Redis
//     backing above) before any count is trusted or any room is long-lived.
//   • the GET returns every identity + role in a room — not public data — so
//     it is internal-key gated like its POST siblings.
import { Router } from "express";
import { requireInternalKey } from "../middleware/auth.js";

const router = Router();

// roomName -> Map<identity, { joinedAt: number, role: string }>
const presence = new Map<string, Map<string, { joinedAt: number; role: string }>>();

router.post("/presence/join", requireInternalKey, (req, res) => {
  const { roomName, identity, role = "viewer" } = req.body ?? {};
  if (!roomName || !identity)
    return res.status(400).json({ error: "roomName + identity required" });
  const room = presence.get(roomName) ?? new Map();
  room.set(identity, { joinedAt: Date.now(), role });
  presence.set(roomName, room);
  res.json({ ok: true, count: room.size });
});

router.post("/presence/leave", requireInternalKey, (req, res) => {
  const { roomName, identity } = req.body ?? {};
  presence.get(roomName)?.delete(identity);
  res.json({ ok: true });
});

router.get("/presence/:roomName", requireInternalKey, (req, res) => {
  const room = presence.get(String(req.params.roomName));
  if (!room) return res.json({ count: 0, identities: [] });
  res.json({
    count: room.size,
    identities: Array.from(room.entries()).map(([id, meta]) => ({ id, ...meta })),
  });
});

export default router;
