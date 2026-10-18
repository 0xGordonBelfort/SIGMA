"use client";

// SpeakerGrid — the scrolling 4-column participant grid for the new
// Live Room.
//
// The grid markup + ordering logic is COPIED VERBATIM from the
// SpacesView grid block in src/components/stream/MobileLiveLayout.tsx
// (~4440–4501): same `grid grid-cols-4 gap-x-3 gap-y-4` container, same
// "Host → Max (when coPilotEnabled) → rest" split, same per-tile role
// derivation. It renders each human via <SpeakerTile> (the verbatim
// copy of SpacesTile) and Max via the standalone <MaxCoHostTile />.

import { memo, type ComponentProps } from "react";
import { MaxCoHostTile } from "@/components/max/MaxCoHostTile";
import type { MobileHost } from "@/components/stream/MobileLiveLayout";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { SpeakerTile } from "./SpeakerTile";

/* ── MEMOIZED TILES ─────────────────────────────────────────────────────────
   A real space renders one tile per connected listener, and the room above
   this grid has no memo boundary — every heart, timer or roster change
   re-renders it. Comparing the few fields a tile actually draws lets an
   unchanged tile skip its render. Host objects are rebuilt by the room on
   every render, so they are compared by content, not identity. */
function sameBadges(a?: UserBadge[], b?: UserBadge[]): boolean {
  if (a === b) return true;
  const la = a?.length ?? 0;
  const lb = b?.length ?? 0;
  if (la !== lb) return false;
  if (la === 0) return true;
  return a!.every((x, i) => x === b![i]);
}
type TileProps = ComponentProps<typeof SpeakerTile>;
const GridTile = memo(
  SpeakerTile,
  (p: TileProps, n: TileProps) =>
    p.host.userId === n.host.userId &&
    p.host.username === n.host.username &&
    p.host.displayName === n.host.displayName &&
    p.host.avatarUrl === n.host.avatarUrl &&
    p.host.isCreator === n.host.isCreator &&
    sameBadges(p.host.badges, n.host.badges) &&
    p.isSpeaker === n.isSpeaker &&
    p.role === n.role &&
    p.raisedHand === n.raisedHand &&
    p.micOn === n.micOn &&
    p.reactionEmoji === n.reactionEmoji &&
    p.reactionKey === n.reactionKey &&
    p.pendingRequest === n.pendingRequest &&
    p.cameraTrackByIdentity === n.cameraTrackByIdentity &&
    p.onTap === n.onTap
);

export function SpeakerGrid({
  hosts,
  speakerIds,
  currentUserId,
  coPilotEnabled,
  hostMicByIdentity,
  raisedHandUserIds,
  pendingRequestUserIds,
  selfReactionEmoji,
  selfReactionKey,
  onTapUser,
  onOpenMaxCoPilotChat,
}: {
  /** Full participant list (speakers + audience), same shape the
   *  live room passes into SpacesView. */
  hosts: MobileHost[];
  /** Set of userIds that are currently on-stage (host + co-hosts +
   *  speakers). Anyone not in this set renders as a listener. */
  speakerIds: Set<string>;
  /** Local viewer's userId — drives the self-reaction overlay on
   *  their own tile. */
  currentUserId: string;
  /** When true, Max sits in the first co-host slot (right after the
   *  Host) via <MaxCoHostTile />. */
  coPilotEnabled?: boolean;
  /** username → mic-on map (unmuted speakers show the green mic). */
  hostMicByIdentity?: Map<string, boolean>;
  /** userIds with a raised hand — drives the amber halo + ✋ glyph. */
  raisedHandUserIds?: Set<string>;
  /** userIds with a pending speak/video request — drives the green
   *  dot on listener tiles. */
  pendingRequestUserIds?: Set<string>;
  /** Emoji popped over the current user's own tile (off/spam modes) — a
   *  temporary reaction that fades after a beat. */
  selfReactionEmoji?: string | null;
  /** Per-click nonce so spamming the same emoji re-pops the reaction. */
  selfReactionKey?: number;
  /** Tap handler for any tile — opens the user-profile sheet. */
  onTapUser?: (host: MobileHost) => void;
  /** Tap handler for the Max co-host tile. */
  onOpenMaxCoPilotChat?: () => void;
}) {
  const audience = hosts.filter((h) => !speakerIds.has(h.userId));
  const speakers = hosts.filter((h) => speakerIds.has(h.userId));
  const raised = raisedHandUserIds ?? new Set<string>();

  return (
    <div
      // Tagged so the room can measure the EMPTY space under the last avatar
      // row and lift the action bar by exactly that much (founder
      // 2026-08-10: the bar sits right below the second row).
      data-speaker-scroller
      className="flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-2"
    >
      <div className="grid grid-cols-4 gap-x-3 gap-y-4">
        {(() => {
          // Split the combined list so we can slot Max right
          // after the Host. We treat the very first creator we
          // find as "the Host"; any additional speakers come
          // after Max (Max takes the first co-host slot).
          const combined = [...speakers, ...audience];
          const hostIdx = combined.findIndex((h) => h.isCreator);
          const beforeAndIncludingHost =
            hostIdx === -1 ? [] : combined.slice(0, hostIdx + 1);
          const afterHost =
            hostIdx === -1 ? combined : combined.slice(hostIdx + 1);
          const renderUserTile = (
            h: (typeof combined)[number],
            key: string
          ) => {
            const onStage = speakerIds.has(h.userId);
            const role: "host" | "cohost" | "listener" = h.isCreator
              ? "host"
              : onStage
                ? "cohost"
                : "listener";
            const isMe = h.userId === currentUserId;
            return (
              <GridTile
                key={key}
                host={h}
                isSpeaker={onStage}
                role={role}
                raisedHand={raised.has(h.userId)}
                micOn={hostMicByIdentity?.get(h.username) ?? false}
                reactionEmoji={isMe ? (selfReactionEmoji ?? null) : null}
                reactionKey={isMe ? selfReactionKey : undefined}
                pendingRequest={pendingRequestUserIds?.has(h.userId) ?? false}
                onTap={onTapUser}
              />
            );
          };
          return (
            <>
              {/* Host (and anyone before them in the speakers
                  array — typically nobody, but defensive). */}
              {beforeAndIncludingHost.map((h) => renderUserTile(h, h.userId))}
              {/* Max in the first co-host slot. */}
              {coPilotEnabled && (
                <MaxCoHostTile onTap={onOpenMaxCoPilotChat} micOn={true} />
              )}
              {/* Remaining co-hosts / speakers / audience. */}
              {afterHost.map((h) => renderUserTile(h, h.userId))}
            </>
          );
        })()}
      </div>
    </div>
  );
}
