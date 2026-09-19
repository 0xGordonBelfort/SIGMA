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
      // ⚠️ MIRRORS canPublish — it must not be an unconditional `true`.
      //
      // The Next route ties these two together deliberately (see the comment
      // at src/app/api/streams/[id]/token/route.ts, "Data packets are a
      // publisher capability too"): granting listeners the data channel opens
      // a spoofing surface for whatever in-room feature adopts it first.
      // NEXT_PUBLIC_REALTIME_SERVER_URL is set, so THIS is the live issuer —
      // hard-coding true here silently reversed that decision for every token
      // the app actually mints, and handed the data channel to listeners and
      // to force-muted speakers whose publish rights were just revoked.
      canPublishData: canPublish,
    });

    const token = await at.toJwt();
    res.json({ token, url: process.env.LIVEKIT_URL });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

export default router;
