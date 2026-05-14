// LiveKit token issuance + room introspection — used in API route handlers
// and server-side rendering of timeline cards.
import { AccessToken, RoomServiceClient } from "livekit-server-sdk";

export type LiveKitGrants = {
  identity: string;
  name?: string;
  roomName: string;
  canPublish?: boolean;
  canSubscribe?: boolean;
  canPublishData?: boolean;
  /** JSON metadata visible to all participants (avatar, displayName, etc.) */
  metadata?: string;
};

export async function createLiveKitToken({
  identity,
  name,
  roomName,
  canPublish = true,
  canSubscribe = true,
  canPublishData = true,
  metadata,
}: LiveKitGrants): Promise<string> {
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (!apiKey || !apiSecret) {
    throw new Error("LIVEKIT_API_KEY / LIVEKIT_API_SECRET not configured");
  }

  const at = new AccessToken(apiKey, apiSecret, {
    identity,
    name,
    ttl: "10m",
    metadata,
  });

  at.addGrant({
    room: roomName,
    roomJoin: true,
    canPublish,
    canSubscribe,
    canPublishData,
  });

  return at.toJwt();
}

// ──────────────────────────────────────────────────────────
// Room participant introspection
// ──────────────────────────────────────────────────────────
// Lazily-built singleton — cheaper than instantiating per-call when timelines
// fan out a dozen LIVE streams in a single render pass.
let _roomService: RoomServiceClient | null = null;
function getRoomService(): RoomServiceClient | null {
  const url = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (!url || !apiKey || !apiSecret) return null;
  if (!_roomService) {
    _roomService = new RoomServiceClient(url, apiKey, apiSecret);
  }
  return _roomService;
}

export interface LiveKitParticipantSummary {
  identity: string;
  userId: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  isCreator: boolean;
  /**
   * Whether the participant has at least one published, unmuted CAMERA
   * track right now. Drives the timeline live-card video preview that
   * swaps in the live feed when the host's camera is on.
   */
  hasCameraOn: boolean;
}

/**
 * Fetch the current participant list for a LiveKit room. Returns [] if the
 * room is empty / not found / LiveKit is unreachable so callers can fall back
 * to "no listeners" gracefully on the timeline.
 */
export async function listLiveKitParticipants(
  roomName: string
): Promise<LiveKitParticipantSummary[]> {
  const svc = getRoomService();
  if (!svc) return [];
  try {
    const participants = await svc.listParticipants(roomName);
    return participants.map((p) => {
      let meta: any = {};
      try {
        meta = p.metadata ? JSON.parse(p.metadata) : {};
      } catch {
        /* malformed metadata — fall back to defaults */
      }
      // Detect a published+unmuted camera track. The LiveKit SDK encodes
      // track source as a numeric enum (CAMERA = 1) and exposes a
      // `muted` flag. We fall through to a string check too in case a
      // future SDK upgrade swaps to string sources.
      const hasCameraOn = (p.tracks ?? []).some((t: any) => {
        const isCamera = t.source === 1 || t.source === "CAMERA";
        return isCamera && !t.muted;
      });
      return {
        identity: p.identity,
        userId: meta.userId ?? null,
        displayName: meta.displayName ?? null,
        avatarUrl: meta.avatarUrl ?? null,
        isCreator: !!meta.isCreator,
        hasCameraOn,
      };
    });
  } catch {
    return [];
  }
}
