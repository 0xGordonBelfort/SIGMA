// Lightweight realtime helpers — presence + room metadata.
// In production you'd back these with Redis. For the MVP they're in-memory.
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

router.get("/presence/:roomName", (req, res) => {
  const room = presence.get(req.params.roomName);
  if (!room) return res.json({ count: 0, identities: [] });
  res.json({
    count: room.size,
    identities: Array.from(room.entries()).map(([id, meta]) => ({ id, ...meta })),
  });
});

export default router;
