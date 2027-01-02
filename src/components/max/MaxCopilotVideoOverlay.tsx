"use client";

// MaxCopilotVideoOverlay — the persistent "Max is on stage" corner
// orb shown over the video pane while a STAGE-mode room has Max AI
// Co-Pilot enabled.
//
// Unlike <MaxCoHostTile />, which lives INSIDE the audio-mode speaker
// grid as a full speaker cell, this overlay is a small floating
// corner badge layered on top of the live video feed. It exists for
// two reasons:
//
//   1. Visibility — viewers in STAGE mode don't see the speaker grid,
//      so they have no other surface that reveals "Max is in this
//      room and listening". A persistent corner orb gives every
//      participant (retail viewer, co-host, host) a constant
//      reminder that Max is present.
//
//   2. Speaking affordance — when Max is actively speaking (his
//      LiveKit participant's `isSpeaking` flips true), the orb
//      pulses + brightens, matching the green-ring treatment used
//      on the audio-mode speaker tiles. This is the only visual
//      signal on the video surface that Max just chimed in.
//
// LAYOUT:
//   • Column flex — "MAX AI" label on top (via the canonical
//     <MaxIdentityName />, with "AI" in Sigma-green), the orb tile
//     in the middle, and a "Co-Pilot" role label underneath ("Co-"
//     in white, "Pilot" in Sigma-green) so the cluster reads as a
//     compact identity card. No text on the orb itself — the labels
//     bookend the visual.
//
// The overlay is purely presentational. The parent owns:
//   • whether to render it at all (gate on viewMode === "STAGE" +
//     coPilotEnabled),
//   • where to place it (defaults to the parent's chosen corner),
//   • whether it's tappable (onTap → opens the Max Co-Pilot drawer),
//   • and whether it should currently be marked "talking" (derived
//     from the LiveKit participant.isSpeaking up in AudioSpaceLayout
//     and threaded through MobileLiveLayoutProps.maxIsSpeaking).
//
// Shape language matches the rest of the platform's Max chrome:
//   • Square with rounded corners (`rounded-xl`) — same envelope as
//     the audio cohost tile, the pinned-response card, and the
//     existing video-side Max corner bubble.
//   • Hard green border (`border-2 border-green-400`) — matches the
//     overlay-on-video pinned response bubble and the corner-tile
//     ring used on speaker grids.
//   • MaxOrb canvas oversampled into the orb tile + the same
//     brightness/saturate/contrast filter used in chat rows +
//     pinned cards so the identity reads consistently across
//     surfaces.

import { MaxOrb } from "@/components/max/MaxOrb";
import { MaxIdentityName } from "@/components/max/MaxIdentityName";
import { cn } from "@/lib/utils";

interface MaxCopilotVideoOverlayProps {
  /** True when Max's LiveKit participant is currently the active
   *  speaker. Drives the pulse animation + brighter halo. Derived in
   *  AudioSpaceLayout from `participantByIdentity.get("max-ai")
   *  ?.isSpeaking` and threaded through MobileLiveLayout → VideoView. */
  talking?: boolean;
  /** Tap handler — typically opens the Max Co-Pilot drawer so the
   *  viewer can chat with Max directly. No-op when undefined. */
  onTap?: () => void;
  /** Optional class overrides — lets the parent shift the overlay's
   *  positioning chrome (e.g., `absolute bottom-3 right-3`) without
   *  baking corner placement into the component itself. */
  className?: string;
}

export function MaxCopilotVideoOverlay({
  talking = false,
  onTap,
  className,
}: MaxCopilotVideoOverlayProps) {
  // Shared text shadow used by both labels so the white + green text
  // stays readable against arbitrary video frames underneath. Same
  // rgba values used in MaxIdentityName's green half + the cohost
  // tile's role-label row so the cluster reads in the same family.
  const labelShadow =
    "0 1px 2px rgba(0, 0, 0, 0.85), 0 0 6px rgba(0, 0, 0, 0.6)";
  const greenAccentShadow =
    "0 0 6px rgba(74, 222, 128, 0.85), 0 0 12px rgba(74, 222, 128, 0.45)";

  return (
    <button
      type="button"
      onClick={onTap}
      aria-label={talking ? "Maxx AI Co-Pilot — speaking" : "Maxx AI Co-Pilot"}
      title="Maxx AI Co-Pilot"
      // Whole overlay is one tappable column — labels + orb together
      // so a single tap anywhere on the cluster opens the Max drawer.
      // `items-center` centers labels over the orb so the cluster
      // reads as one tight identity card. `touch-manipulation`
      // strips mobile browsers' 300ms tap delay.
      className={cn(
        "inline-flex flex-col items-center gap-1 select-none",
        "active:scale-[0.97] transition-transform touch-manipulation",
        className
      )}
    >
      {/* TOP LABEL — "MAX AI" with "AI" in green (canonical brand
          treatment via <MaxIdentityName />). Tight tracking + extra-
          bold weight to read at corner-overlay scale (12px). The
          drop-shadow underneath the whole label keeps both halves
          legible on any video frame. Pulses with the orb when
          talking so the cluster reads as one breathing identity. */}
      <span
        className={cn(
          "leading-none",
          talking && "animate-pulse"
        )}
        style={{ textShadow: labelShadow }}
      >
        <MaxIdentityName
          glow
          className="text-[12px] font-extrabold text-white leading-none tracking-wide"
        />
      </span>

      {/* The orb tile itself — 66px square with the MaxOrb canvas
          oversampled at 84px native for crispness on high-DPR
          screens. Solid black inner ground + hard green border.
          Pulse the whole tile via `animate-pulse` when speaking;
          the brighter boxShadow gives the green-glow punch under
          the pulse. */}
      <span
        className={cn(
          "inline-flex items-center justify-center shrink-0",
          "rounded-xl overflow-hidden",
          "bg-black border-2 border-green-400",
          "transition-[box-shadow,transform]",
          talking && "animate-pulse"
        )}
        style={{
          width: 66,
          height: 66,
          // Halo intensifies when speaking. Same green rgba family
          // as the audio-mode speaker ring — bumped when talking
          // for the extra "active speaker" punch.
          boxShadow: talking
            ? "0 0 18px rgba(74, 222, 128, 0.85), 0 0 36px rgba(74, 222, 128, 0.5)"
            : "0 0 10px rgba(74, 222, 128, 0.45), 0 0 20px rgba(74, 222, 128, 0.22)",
        }}
      >
        {/* Brightness + saturate + contrast filter mirrors the
            pinned-response corner bubble's Max orb so the identity
            reads at identical vividness across both video-side
            surfaces. Native size 84px sits inside a 66px clip —
            oversampling keeps the canvas crisp on high-DPR screens. */}
        <span
          className="inline-flex items-center justify-center"
          style={{
            filter: "brightness(1.25) saturate(2.4) contrast(1.25)",
          }}
          aria-hidden
        >
          <MaxOrb size={84} glow breathing talking={talking} />
        </span>
      </span>

      {/* BOTTOM LABEL — "Co-Pilot" with "Pilot" in green, mirroring
          the green-accent pattern <MaxIdentityName /> uses for "AI"
          on the line above. Matrix-tracker treatment (uppercase,
          wide tracking, extrabold) so it reads as the same
          typographic family as Max's audio-mode role label
          ("Co-Pilot" in the cohost tile). The shared drop-shadow
          keeps it legible on any video frame underneath. Pulses
          with the orb + top label when speaking. */}
      <span
        aria-hidden
        className={cn(
          "inline-flex items-baseline leading-none",
          "text-[10px] font-extrabold uppercase tracking-widest",
          talking && "animate-pulse"
        )}
        style={{ textShadow: labelShadow }}
      >
        <span className="text-white">CO-</span>
        <span
          className="text-green-300"
          style={{ textShadow: greenAccentShadow }}
        >
          PILOT
        </span>
      </span>
    </button>
  );
}
