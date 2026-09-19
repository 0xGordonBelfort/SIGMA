"use client";

// ReactionsOverlay — floating emoji reactions over the stage / speaker grid.
// Replicates v1's STAGE-mode floater (MobileLiveLayout ~2132–2153): each picked
// emoji rises, drifts, and fades over the profile pictures using the shared
// `sigma-room-heart` keyframe (2800ms, overridden to 1500ms inline). The parent
// owns the queue + cleanup (see NewLiveRoomPreview.onEmojiReact); this is a
// pure, pointer-events-none overlay mounted absolute over the SpeakerGrid.

export interface FloatingReaction {
  id: string;
  /** Horizontal position as a % of the overlay width. */
  left: number;
  emoji: string;
  /** Float lifetime in ms (normal ≈ 1500; green "float" mode ≈ 3500). */
  duration?: number;
}

export function ReactionsOverlay({
  reactions,
}: {
  reactions: FloatingReaction[];
}) {
  if (!reactions.length) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-[35] overflow-hidden">
      {reactions.map((r) => (
        <span
          key={r.id}
          className="absolute bottom-16 animate-sigma-room-heart select-none"
          style={{
            left: `${r.left}%`,
            fontSize: 36,
            lineHeight: 1,
            filter: "drop-shadow(0 2px 8px rgba(0,0,0,0.6))",
            animationDuration: `${r.duration ?? 1500}ms`,
          }}
        >
          {r.emoji}
        </span>
      ))}
    </div>
  );
}
