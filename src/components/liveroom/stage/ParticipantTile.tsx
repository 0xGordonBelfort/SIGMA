"use client";

// ParticipantTile — one person on stage: avatar/video, name, mic state,
// speaking ring, role affordances (tap → profile drawer; host long-press →
// manage). SKELETON. Renders a StageTile; variants (audio avatar vs video
// feed) decided by tile.hasVideo.

import type { StageTile } from "../types";

export function ParticipantTile({ tile }: { tile: StageTile }) {
  void tile;
  return null; // TODO(fill-in 2)
}
