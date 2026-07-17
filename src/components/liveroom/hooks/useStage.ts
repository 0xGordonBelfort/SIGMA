"use client";

// useStage — derives the stage tile model from live LiveKit participants.
// SKELETON.
//
// WRAPS: useParticipants/useTracks (@livekit/components-react) + the hosts
// list from RoomContext. This is the ONLY place livekit-client types are
// translated into our StageTile shape — stage/ views render StageTile[]
// and never import livekit-client.
//
// Mirrors (via extraction at fill-in, not rewrite): AudioSpaceLayout's
// participant→tile mapping, speaking-detection, and camera-track selection
// (Track.Source.Camera, watermarked publisher identity).

import type { StageTile } from "../types";

export interface StageModel {
  /** Slot-ordered host/cohost tiles (always rendered). */
  stage: StageTile[];
  /** Listeners currently in the room (audience strip / count). */
  audience: StageTile[];
  listenerCount: number;
}

export function useStage(): StageModel {
  // TODO(fill-in 2): participants → StageTile[]; hosts matched by livekit
  // identity; speaking flags from audio levels (same thresholds as v1).
  throw new Error("SKELETON: useStage not implemented");
}
