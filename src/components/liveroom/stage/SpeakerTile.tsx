"use client";

// SpeakerTile — one participant cell in the new Live Room speaker grid.
//
// COPIED VERBATIM from src/components/stream/MobileLiveLayout.tsx:
//   • SpacesTile  (~12796–13125)  → exported here as <SpeakerTile>
//   • MicGlyph    (~13127–13137)
//   • truncateHandle (~16376–16379)
//
// The JSX + className strings + inline styles are byte-for-byte the
// live-room originals so the tile is pixel-identical (ring/glow tiers,
// @handle, role label, BadgeRow, MicGlyph, ✋ raised-hand, pending
// green dot). Only the public name changed (SpeakerTile vs SpacesTile).
//
// VideoTrack is imported from @livekit/components-react exactly as the
// original — but the preview never supplies a `cameraTrackByIdentity`
// map, so `trackRef` is always undefined and tiles fall back to the
// avatar / initials branch. No LiveKit connection is needed.

import { useRouter } from "next/navigation";
import { VideoTrack } from "@livekit/components-react";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { CamAvatar } from "./CamAvatar";
import { cn } from "@/lib/utils";
import type { MobileHost } from "@/components/stream/MobileLiveLayout";

export function SpeakerTile({
  host,
  isSpeaker,
  raisedHand,
  micOn,
  role,
  reactionEmoji,
  reactionKey,
  cameraTrackByIdentity,
  pendingRequest,
  onTap,
}: {
  host: MobileHost;
  isSpeaker: boolean;
  raisedHand?: boolean;
  micOn?: boolean;
  /** When provided, renders the new Audio-mode layout: explicit role
   *  label below the PFP + raised-hand emoji on the PFP top-right +
   *  muted-only mic indicator on the label row. When omitted (other
   *  modes), keeps the original behavior so Stage / Podcast tiles
   *  don't change. */
  role?: "host" | "cohost" | "speaker" | "listener";
  /** When set, renders a big emoji centered over this tile's PFP.
   *  Cleared by the parent after ~1.5s (the reaction pop). */
  reactionEmoji?: string | null;
  /** Per-click nonce — bumping it re-mounts the reaction so the pop replays on
   *  EVERY click, even when spamming the same emoji. */
  reactionKey?: number;
  cameraTrackByIdentity?: Map<string, any>;
  /** True when this user has a pending speak / video request. Drives
   *  a small green dot in the bottom-right of the PFP — visible to
   *  EVERYONE in the room (not just hosts) so anyone scrolling the
   *  audience grid can see who's currently asking to come up. */
  pendingRequest?: boolean;
  /** Tap / long-press handler — fires once for either gesture. The
   *  parent decides what to do (typically open the user-profile
   *  bottom sheet). When omitted, falls back to navigating to the
   *  full profile page (legacy behavior for non-grid call sites). */
  onTap?: (host: MobileHost) => void;
}) {
  const router = useRouter();
  const greenBorder = isSpeaker || !!raisedHand;
  const trackRef = cameraTrackByIdentity?.get(host.username);

  // Two distinct click targets on the tile per spec:
  //   • The PFP image (avatar / video track) → `fireAvatarTap`
  //     opens the bottom-sheet profile preview when a parent
  //     wired `onTap`. Falls back to navigating to the full
  //     profile route when no `onTap` was passed.
  //   • The handle + role label rows below the PFP → always
  //     navigate to the full /profile/[username] page (regardless
  //     of whether `onTap` is wired).
  // Splitting these gestures lets the user "peek" at a speaker
  // (avatar tap) or "open" their full profile (handle tap)
  // without having to long-press or remember a hidden gesture.
  function fireAvatarTap() {
    if (onTap) onTap(host);
    else router.push(`/profile/${host.username}`);
  }
  function fireHandleTap() {
    router.push(`/profile/${host.username}`);
  }

  return (
    <div className="flex flex-col items-center gap-2.5 select-none relative">
      <div
        role="button"
        tabIndex={0}
        onClick={fireAvatarTap}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            fireAvatarTap();
          }
        }}
        className={cn(
          "relative w-full aspect-square rounded-xl overflow-hidden bg-ink-900 cursor-pointer",
          // Audio-mode tile chrome. The green ring + glow is the SOLE
          // "speaking" signal — it shows ONLY when the person is UNMUTED
          // (micOn), whatever their role. A muted host looks exactly like a
          // muted listener, because on this stage the only thing worth
          // signalling is who can currently be heard.
          //   • Hand raised → soft amber ring (asking to speak; takes
          //     priority so a raised hand still reads even if unmuted).
          //   • Unmuted (micOn) → green ring + green glow = "speaking".
          //   • Muted → NOTHING. No ring, no glow, no hairline.
          //
          // The bare avatar for muted is deliberate (founder 2026-08-05).
          // There used to be a `ring-1 ring-white/15` hairline here, which is
          // what a muted host still showed: a visible border, just a quieter
          // one. "No glow and no border" means the tile carries no ring at
          // all, so the green genuinely means "this person is live".
          //
          // ⚠️ THE AMBER RAISED-HAND RING SURVIVES ON PURPOSE. A listener with
          // their hand up is muted by definition, so a literal "muted → no
          // border" would erase the only cue that anyone is asking to speak,
          // and hosts moderate off it. It is amber, not the green speaking
          // ring, so it is not the border this change is about.
          // Other modes (role undefined) keep the original green-or-ink ring.
          role !== undefined
            ? raisedHand
              ? "ring-1 ring-amber-300/70"
              : micOn === true
                ? "ring-2 ring-green-500/70"
                : ""
            : greenBorder
              ? "ring-2 ring-green-500"
              : "ring-1 ring-ink-700"
        )}
        style={
          role !== undefined
            ? raisedHand
              ? {
                  // Toned-down amber halo — thinner ring + tighter
                  // single-layer glow that doesn't bleed onto
                  // adjacent tiles. Still warm/amber to read as
                  // "raised hand" vs the green speaker glow, just
                  // less shouty.
                  boxShadow: "0 0 6px rgba(252, 211, 77, 0.45)",
                }
              : micOn === true
                ? {
                    // ⚠️ THE FIRST LAYER *IS* THE BORDER, and it has to be
                    // written here. An inline `boxShadow` REPLACES Tailwind's
                    // ring composite (`ring-*` is itself a box-shadow), so the
                    // `ring-2 ring-green-500/70` on the className above was
                    // being silently dropped: measured live, an unmuted tile
                    // computed to the two glow layers and nothing else — glow,
                    // no border. Replicating the ring as layer one restores it
                    // with the same green (green-500 at 70%, 2px), so "green
                    // border and glow" is now literally what renders.
                    // ContentSlot's STAGE_GREEN_RING documents this same trap.
                    boxShadow:
                      "0 0 0 2px rgba(34, 197, 94, 0.7), 0 0 8px rgba(74, 222, 128, 0.45), 0 0 16px rgba(74, 222, 128, 0.22)",
                  }
                : undefined
            : undefined
        }
      >
        {/* No camera track (the preview NEVER has one, and in the real room
            any camera-off participant is the same case) → <CamAvatar/>: the
            profile picture, with the first-initial layer permanently beneath
            it so a null / blank / dead avatarUrl can't leave the tile empty or
            broken. Same fallback contract as the video stage tiles. */}
        {trackRef ? (
          <VideoTrack
            trackRef={trackRef}
            className="w-full h-full object-cover"
          />
        ) : (
          <CamAvatar
            src={host.avatarUrl}
            name={host.username}
            fallbackClassName="bg-ink-700"
            initialClassName="text-xl"
          />
        )}
        {/* Raised-hand emoji — top-right corner of the PFP. Sits a
            few px inside the tile so the fingers (which point up &
            right on most platforms' ✋ glyph) don't get clipped by
            the parent's `overflow-hidden`. Plain cartoon hand glyph
            (no backdrop pill, no glow, no animation) — the PFP itself
            carries the subtle amber halo as the "noticeable" visual. */}
        {role !== undefined && raisedHand && (
          <div
            className="absolute top-1 right-1 leading-none pointer-events-none"
            style={{
              fontSize: 24,
              filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.55))",
            }}
            aria-label="Hand raised"
          >
            ✋
          </div>
        )}
        {/* Pending speak / video request indicator — tiny gently
            pulsing green dot at the bottom-right of the PFP.
            Visible to EVERYONE in the room (not just hosts) so any
            viewer scrolling the audience grid can see who's
            currently asking to come up. Hard-gated on
            `role === "listener"`: speakers, co-hosts, and the host
            can never wear this dot even if a stale id leaks into
            the request set. Smaller (h-1.5 w-1.5) + thinner ring
            + softer glow than the legacy 3px version, with a
            gentle 1.6s pulse via animate-pulse so it reads as a
            "live" beacon without being noisy. */}
        {pendingRequest && role === "listener" && (
          <div
            className="absolute bottom-1 right-1 h-1.5 w-1.5 rounded-full bg-green-400 ring-1 ring-ink-900 pointer-events-none animate-pulse"
            style={{
              boxShadow:
                "0 0 4px rgba(74, 222, 128, 0.75), 0 0 8px rgba(74, 222, 128, 0.4)",
              animationDuration: "1.6s",
            }}
            aria-label="Requested to join the stage"
          />
        )}
        {/* Live emoji reaction — large, centered over the PFP. The
            keyframe runs across the full 1500ms display window
            (matching the parent's setTimeout) so we get a smooth
            fade-in → hold → fade-out feel like X Spaces, not a hard
            unmount. ease-in-out softens the curve at both edges. */}
        {reactionEmoji && (
          <div
            // Key on the per-click nonce (fallback to the emoji) so the pop
            // REPLAYS on every click — spamming the same emoji re-fires.
            key={reactionKey ?? reactionEmoji}
            className="absolute inset-0 flex items-center justify-center pointer-events-none z-10"
            style={{
              filter: "drop-shadow(0 2px 12px rgba(0,0,0,0.9))",
              animation: "sigma-tile-emoji-pop 1500ms ease-in-out forwards",
              // Make this overlay a size container so the emoji can be sized as
              // a share of the tile and fill it edge-to-edge.
              containerType: "inline-size",
            }}
            aria-hidden
          >
            {/* Sized as a share of the tile (container-query units) so it
                scales with the PFP. ~95% of the tile width reads big + balanced
                (fills most of the square without overflowing the border). */}
            <span style={{ fontSize: "95cqi", lineHeight: 1 }}>
              {reactionEmoji}
            </span>
          </div>
        )}
      </div>

      {/* Handle + role label — wrapped in a single button so taps
          on the @handle, badges, mic glyph, or role label all
          route to the FULL /profile/[username] page. The avatar
          above stays the dedicated "open profile sheet" target.
          Hosts get the explicit "open profile" affordance via the
          underline-on-hover treatment so the gesture is
          discoverable. */}
      <button
        type="button"
        onClick={fireHandleTap}
        className="flex flex-col items-center w-full px-0.5 cursor-pointer focus:outline-none focus-visible:underline hover:underline"
        aria-label={`Open ${host.username}'s profile`}
      >
        <div className="flex items-center justify-center gap-1 w-full">
          <span className="text-[12px] font-extrabold text-white truncate min-w-0 leading-tight">
            @{truncateHandle(host.username)}
          </span>
          {host.badges && host.badges.length > 0 && (
            <span className="shrink-0 inline-flex items-center">
              <BadgeRow badges={host.badges} size={14} max={2} />
            </span>
          )}
        </div>

        {role !== undefined ? (
          // Audio-mode label row — the role label, CENTERED under the avatar.
          // No mic icon (removed) and no text glow: the label carries its
          // COLOR only. The green tile glow above is the sole "speaking" cue.
          //   • Host / Co-host / Speaker → matrix-green text (color only).
          //   • Listener → plain white.
          <div className="flex items-center justify-center mt-1">
            <span
              className={cn(
                "text-[9px] uppercase tracking-widest font-extrabold leading-none",
                role === "host" || role === "cohost" || role === "speaker"
                  ? "text-green-400"
                  : "text-white"
              )}
            >
              {/* Max AI override — when SpeakerTile is somehow asked
                  to render the bot (canonical identity "max-ai" /
                  username "maxai"), label as "Co-Pilot" regardless
                  of the computed `role`. Currently Max-bot is
                  rendered through `<MaxCoHostTile />` upstream and
                  shouldn't reach SpeakerTile, but this defensive
                  branch keeps the label consistent if a future
                  surface adds him to `speakers` or `audience`.
                  Human "Co-host" / "Host" / "Speaker" / "Listener"
                  labels are untouched. */}
              {host.userId === "max-ai" || host.username === "maxxai"
                ? "Co-Pilot"
                : role === "host"
                  ? "Host"
                  : role === "cohost"
                    ? "Co-host"
                    : role === "speaker"
                      ? "Speaker"
                      : "Listener"}
            </span>
          </div>
        ) : host.isCreator ? (
          <div className="text-[9px] uppercase tracking-widest font-extrabold text-green-400 mt-1 leading-none">
            Host
          </div>
        ) : isSpeaker ? (
          <div className="text-[9px] uppercase tracking-widest font-extrabold text-green-400 mt-1 leading-none">
            Speaker
          </div>
        ) : raisedHand ? (
          <div className="text-[9px] uppercase tracking-widest font-extrabold text-green-300 mt-1 leading-none">
            Hand
          </div>
        ) : null}
      </button>
    </div>
  );
}

/* ── truncateHandle (MobileLiveLayout ~16376–16379) ───────────────── */

function truncateHandle(username: string): string {
  if (username.length <= 5) return username;
  return `${username.slice(0, 5)}…`;
}
