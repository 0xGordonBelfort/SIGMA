// LiveKit token issuance endpoint
// Called by Next.js (server-to-server, with x-internal-key header)
// or directly by trusted clients with a Supabase JWT.
import { Router } from "express";
import { z } from "zod";
import { AccessToken } from "livekit-server-sdk";
import { requireInternalKey } from "../middleware/auth.js";

const router = Router();

const TokenSchema = z.object({
  identity: z.string().min(1).max(100),
  name: z.string().max(100).optional(),
  roomName: z.string().min(1),
  canPublish: z.boolean().default(false),
  canSubscribe: z.boolean().default(true),
  metadata: z.string().max(2000).optional(),
});

router.post("/token", requireInternalKey, async (req, res) => {
  try {
    const { identity, name, roomName, canPublish, canSubscribe, metadata } =
      TokenSchema.parse(req.body);

    const at = new AccessToken(
      process.env.LIVEKIT_API_KEY!,
      process.env.LIVEKIT_API_SECRET!,
      { identity, name, ttl: "10m", metadata }
    );
    at.addGrant({
      room: roomName,
      roomJoin: true,
      canPublish,
      canSubscribe,
      canPublishData: true,
    });

    const token = await at.toJwt();
    res.json({ token, url: process.env.LIVEKIT_URL });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

export default router;
