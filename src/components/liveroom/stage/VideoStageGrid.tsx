"use client";

// VideoStageGrid — the count-based video layout (adapted from the old
// MobileLiveLayout VideoView grid):
//   1 video → full screen
//   2 videos → split LEFT / RIGHT (two equal columns, side by side)
//   3 videos → host on the LEFT (full height), 2nd + 3rd stacked on the RIGHT
//   4 videos → 2×2 grid
// The layout switch lives in an inline `style` grid template. The preview has
// no LiveKit, so every tile renders the avatar fallback (the real room swaps
// in <VideoTrack/> when a camera track exists). Each tile carries ONE sleek,
// borderless X-Spaces-style name bubble bottom-left: the @handle + Delta /
// gold-check badges. It auto-hides 4s after the person stops speaking and snaps
// back the moment `speaking` goes true again. (Role labels already live under
// each speaker tile's avatar, so they're deliberately NOT duplicated here.)

import { useEffect, useRef, useState } from "react";
import { Video, VideoOff } from "lucide-react";
import type { MobileHost } from "@/components/stream/MobileLiveLayout";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { CamAvatar } from "./CamAvatar";
import { useSpeakerBubbles } from "@/lib/liveroom/useSpeakerBubbles";
import { useIsSpeakingVideo } from "./speakingVideoStore";
import { cn } from "@/lib/utils";

export type VideoParticipant = {
  host: MobileHost;
  /** Stage role for the tile label. Omit for the creator (rendered "Host"). */
  role?: "cohost" | "speaker";
  /** Live "is this person talking" signal — LiveKit `Participant.isSpeaking`,
   *  normalized to `StageTile.speaking` in the real room. Reveals the name
   *  bubbles and holds them up while true; going quiet fades them after 4s.
   *  OMIT to let the tile read the signal from `speakingVideoStore` instead —
   *  that is what the preview room's rotator writes, and reading it here keeps
   *  a rotation from re-rendering the whole room to move one bubble. */
  speaking?: boolean;
  /** Camera on/off for THIS tile. false → the live feed drops back to the
   *  person's profile picture while they stay on stage. Defaults OFF — cameras
   *  start off, and only the tile's own user can turn theirs on. */
  cameraOn?: boolean;
  /** Toggle this tile's camera. Passed ONLY for the LOCAL user's own tile, so
   *  the top-left button (and the "turn on camera" prompt) render only there —
   *  a host never sees a camera control on someone else's tile. Omit → no
   *  button. */
  onToggleCamera?: () => void;
};

// Speaker @handles are hard-capped at 8 chars + "…" on the video tiles so a
// long name never crowds the affiliate / Delta badges that sit beside it. The
// badges always render AFTER the (possibly truncated) name.
function truncateHandle(name: string, max = 8): string {
  return name.length > max ? `${name.slice(0, max)}…` : name;
}

export function VideoStageGrid({
  participants,
  orientation = "landscape",
  compact = false,
  handleChars = 8,
  namesYield = false,
  offDim = 0.3,
}: {
  participants: VideoParticipant[];
  /** "portrait" flips the 2- and 3-cam splits to STACK vertically instead of
   *  side-by-side — used by the Streamer Mode 3 tall left column. "row" lays
   *  every cam out as EQUAL side-by-side columns (a vertical divider between
   *  each) — used by Streamer Mode 2's wide bottom strip so a 3rd/4th cam splits
   *  vertically (line down the middle) instead of stacking. Defaults to the
   *  landscape splits the main video stage uses. */
  orientation?: "landscape" | "portrait" | "row";
  /** Smaller "xs" name bubbles — for the compact boxes in Streamer Mode 4. */
  compact?: boolean;
  /** Where an @handle is cut. The phone's room has the width for whole ones
   *  (liveroom/phone/PhoneRoom). */
  handleChars?: number;
  /** The phone's room (founder, 2026-12-27): the names of those on video "fade
   *  away as they start to talk and fade back in 2-4 seconds after they stop".
   *  Without it a name comes up with its speaker's voice and goes after it. */
  namesYield?: boolean;
  /** How much darker the picture of somebody whose camera is off stands in their square.
   *  On the phone it is as bright as a camera (founder, 2026-12-27: "Let [their] profile
   *  graphic bleed the whole allowed video square"). */
  offDim?: number;
}) {
  const stage = participants.slice(0, 4);
  const stageCount = stage.length;
  const portrait = orientation === "portrait";
  const row = orientation === "row";

  if (stageCount === 0) {
    return (
      <div className="absolute inset-0 flex items-center justify-center text-ink-400 text-sm pointer-events-none">
        Waiting for a camera…
      </div>
    );
  }

  return (
    <div
      className={cn("absolute inset-0 grid", stageCount > 1 && "gap-0.5")}
      style={
        row
          ? // equal side-by-side columns (a vertical line between each cam)
            { gridTemplateColumns: `repeat(${stageCount}, minmax(0, 1fr))` }
          : stageCount === 1
            ? undefined
            : stageCount === 2
              ? portrait
                ? { gridTemplateRows: "1fr 1fr" } // stacked top / bottom
                : { gridTemplateColumns: "1fr 1fr" } // side-by-side left / right
              : { gridTemplateRows: "1fr 1fr", gridTemplateColumns: "1fr 1fr" }
      }
    >
      {stage.map((p, i) => (
        <div
          key={p.host.userId}
          className="relative overflow-hidden"
          // 3-video case: the host (i === 0) spans a full edge — the entire
          // LEFT column in landscape, or the entire TOP row in portrait — while
          // the 2nd + 3rd auto-flow into the remaining two cells, stacked.
          // Every other count uses natural auto-placement.
          style={
            !row && stageCount === 3 && i === 0
              ? portrait
                ? { gridColumn: "1 / span 2", gridRow: "1" }
                : { gridColumn: "1", gridRow: "1 / span 2" }
              : undefined
          }
        >
          <VideoStageTile
            participant={p}
            chipSize={compact ? "xs" : stageCount === 1 ? "lg" : "sm"}
            handleChars={handleChars}
            namesYield={namesYield}
            offDim={offDim}
          />
        </div>
      ))}
    </div>
  );
}

function VideoStageTile({
  participant,
  chipSize,
  handleChars,
  namesYield,
  offDim,
}: {
  participant: VideoParticipant;
  chipSize: "lg" | "sm" | "xs";
  handleChars: number;
  namesYield: boolean;
  offDim: number;
}) {
  const {
    host,
    speaking: speakingProp,
    cameraOn = false,
    onToggleCamera,
  } = participant;
  // Prop wins when the caller supplies one (the real room normalizes LiveKit's
  // isSpeaking into it). When it is omitted the tile subscribes to the shared
  // store, which is what the preview room's rotator writes — the subscription
  // is a boolean for THIS user, so a rotation only re-renders the two tiles
  // whose speaking state actually flipped, instead of the whole room.
  const storeSpeaking = useIsSpeakingVideo(host.userId);
  const speaking = speakingProp ?? storeSpeaking;
  const isLg = chipSize === "lg";
  const isXs = chipSize === "xs";
  // "Show Speaker Bubbles" (⋯ → main page, host-only). OFF → the @handle bubble
  // and its lower-third scrim are not rendered at all. Read here rather than
  // threaded as a prop because this tile is the ONE place the bubble is drawn,
  // for all 13 content modes — a prop would have to be plumbed through
  // ContentSlot, ChartSurface, FacecamArea and four streamer layouts to reach
  // the same node. Same reasoning (and the same localStorage two-channel sync)
  // as useSigmaOverlays, which the ⋯ menu writes and the chat drawer reads.
  const { enabled: bubblesEnabled, hydrated: bubblesHydrated } =
    useSpeakerBubbles();
  // `hydrated` guards an SSR FLASH, not the gate itself. The preference lives in
  // localStorage, so the server always renders the default-ON branch: a host who
  // turned bubbles OFF got them painted on every hard load until hydration swept
  // them away. Waiting for hydration costs nothing when they are ON — the bubble
  // starts at opacity 0 and only reveals when `speaking` goes true, which is a
  // client-driven signal that cannot fire before hydration anyway.
  const showBubbles = bubblesEnabled && bubblesHydrated;
  // Local tile only (onToggleCamera is passed): tapping the top-left slash
  // button while the camera is OFF opens a small "turn on your camera?" prompt
  // (the mock stand-in for the browser's camera-permission ask) before the live
  // feed activates. Turning the camera OFF is immediate (no prompt).
  const [askCameraOn, setAskCameraOn] = useState(false);

  // The name bubble reveals on speech and auto-hide after 4s of silence — the same
  // idle-fade idiom the clip viewer uses (opacity transition + a timeout ref),
  // here driven by the `speaking` signal instead of pointer movement. While the
  // person is talking the countdown is cancelled so the labels stay up; the
  // moment they go quiet a fresh 4s timer fades them out, and the next speech
  // pulse brings them straight back.
  const [labelsVisible, setLabelsVisible] = useState(true);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const clearHide = () => {
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
    if (speaking) {
      clearHide();
      setLabelsVisible(!namesYield);
    } else {
      clearHide();
      hideTimerRef.current = setTimeout(() => setLabelsVisible(namesYield), namesYield ? 3000 : 4000);
    }
    return clearHide;
  }, [speaking, namesYield]);

  const fade = cn(
    "transition-opacity duration-500 ease-out",
    labelsVisible ? "opacity-100" : "opacity-0"
  );
  // Sleek, borderless "gradient black" fill — no hard edge, just a soft dark
  // gradient + blur, the way X Spaces styles its video name tags.
  //
  // Per the founder: 30% MORE SEE-THROUGH. Each stop's alpha is the previous
  // value × 0.7 (a 30% REDUCTION of the alpha, not "alpha = 0.3"):
  //   0.58 → 0.41   ·   0.88 → 0.62
  // The blur, the drop shadow and the lower-third scrim behind the bubble are
  // deliberately UNCHANGED — they are what keep the @handle and the badges
  // readable over a bright frame now that the fill carries less of the load.
  const bubbleBg = {
    background:
      "linear-gradient(155deg, rgba(0,0,0,0.41) 0%, rgba(0,0,0,0.62) 100%)",
    backdropFilter: "blur(8px)",
    WebkitBackdropFilter: "blur(8px)",
    boxShadow: "0 1px 6px rgba(0,0,0,0.35)",
  } as const;

  return (
    <div className="group/vtile relative w-full h-full overflow-hidden bg-ink-900">
      {/* Camera ON  → the live feed. The preview has no real track, so the
          avatar fills the tile (object-cover) as the "video".
          Camera OFF → the profile picture FILLS the whole tile (dimmed a touch
          so it reads as "camera off, showing your photo"); the slash icon marks
          the state. They stay on stage; only the live feed is gone.
          Either way it is <CamAvatar/>, so a null / blank / dead avatarUrl can
          never leave this slot empty or showing a broken-image glyph — the
          first-initial layer is always underneath.
          The dimming goes through `dim` (an ink-900 scrim ABOVE the photo), NOT
          `opacity` on the photo: a translucent photo let that first-initial
          layer ghost through the picture until hydration finished. */}
      <CamAvatar
        src={host.avatarUrl}
        name={host.username}
        dim={cameraOn ? 0.05 : offDim}
        initialClassName={cn(!cameraOn && isLg ? "text-4xl" : "text-2xl")}
      />

      {/* Camera toggle — small compact button, top-left. Rendered ONLY on the
          local user's OWN tile (the parent passes onToggleCamera for that tile
          alone), so a host never sees a control on someone else's video. Slash
          (VideoOff) while off — tapping opens the "turn on camera?" prompt;
          Video icon while on — tapping turns it straight off. Does NOT fade with
          the labels. */}
      {onToggleCamera && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            // On → off immediately; off → ask before activating the live feed.
            if (cameraOn) onToggleCamera();
            else setAskCameraOn(true);
          }}
          aria-label={cameraOn ? "Turn camera off" : "Turn camera on"}
          className={cn(
            // Black in BOTH states — the slash (VideoOff) is the only "off" cue.
            // Only appears on hover of the owner's OWN tile (opacity gate);
            // focus-visible keeps it keyboard-reachable. On touch there is no
            // hover, but pointer-events-auto is unconditional — so without the
            // hover:none escape hatch tapping the top-left of your own tile
            // silently toggles the camera via an invisible button.
            "absolute top-2 left-2 z-30 flex items-center justify-center rounded-full bg-black/55 text-white/90 hover:bg-black/70 backdrop-blur-sm transition active:scale-95 pointer-events-auto opacity-0 group-hover/vtile:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100",
            isLg ? "h-8 w-8" : "h-7 w-7"
          )}
        >
          {cameraOn ? (
            <Video size={isLg ? 16 : 14} strokeWidth={2} />
          ) : (
            <VideoOff size={isLg ? 16 : 14} strokeWidth={2} />
          )}
        </button>
      )}

      {/* "Turn on your camera?" prompt — the preview's stand-in for the browser
          camera-permission ask. Only reachable on the local tile (onToggleCamera
          present) while the camera is off. Confirming activates the live feed. */}
      {onToggleCamera && askCameraOn && !cameraOn && (
        <div
          className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-2 px-2 text-center bg-black/75 backdrop-blur-sm pointer-events-auto"
          role="dialog"
          aria-label="Turn on your camera?"
        >
          <div
            className="font-semibold text-white leading-tight"
            style={{ fontSize: isLg ? 14 : 11 }}
          >
            Turn on your camera?
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setAskCameraOn(false);
              }}
              className={cn(
                "rounded-full font-bold text-white/80 bg-white/10 hover:bg-white/20 transition",
                isLg ? "px-3 py-1.5 text-[12px]" : "px-2 py-1 text-[10px]"
              )}
            >
              Not now
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setAskCameraOn(false);
                onToggleCamera();
              }}
              className={cn(
                "rounded-full font-bold text-black bg-green-400 hover:bg-green-300 transition inline-flex items-center gap-1",
                isLg ? "px-3 py-1.5 text-[12px]" : "px-2 py-1 text-[10px]"
              )}
            >
              <Video size={isLg ? 13 : 11} strokeWidth={2.5} />
              Turn on
            </button>
          </div>
        </div>
      )}

      {/* ── SPEAKER BUBBLE ────────────────────────────────────────────────
          Gated by "Show Speaker Bubbles" (⋯ → main page, host-only). OFF →
          NEITHER node is rendered: no zero-opacity leftovers, nothing in the
          accessibility tree, nothing for a capture to composite. ON → exactly
          the previous behaviour, byte for byte — the reveal-on-`speaking` /
          fade-after-4s effect above is untouched, so flipping the switch back
          on restores the live fade mid-cycle rather than restarting it.
          `data-speaker-bubble` is the stable hook the gate is verified with. */}
      {showBubbles && (
        <>
          {/* Lower-third scrim — a subtle bottom fade so the bubbles read over
              any camera frame. Fades in/out WITH the labels, so an idle tile
              shows clean, unobstructed video. It exists ONLY to keep the bubble
              legible, so it leaves with the bubble: left behind on its own it
              would be an unexplained dark band pulsing at the bottom of a tile
              that has no label. */}
          <div
            data-speaker-bubble="scrim"
            className={cn(
              "absolute inset-x-0 bottom-0 pointer-events-none z-10",
              fade
            )}
            aria-hidden
            style={{
              height: isLg ? 92 : isXs ? 46 : 58,
              background:
                "linear-gradient(0deg, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0.10) 60%, rgba(0,0,0,0) 100%)",
            }}
          />

          {/* @handle bubble — bottom-left, the ONLY label over the video. Compact
              borderless black-gradient pill: @handle + Delta / gold-check badges.
              Width-capped + truncated so a long handle stays tidy on a narrow tile. */}
          <div
            data-speaker-bubble="chip"
            className={cn(
              "absolute z-20 pointer-events-none rounded-lg",
              isLg
                ? "bottom-3 left-3 px-2 py-1"
                : isXs
                  ? // Streamer Mode 4's small boxes: lowered ~4px + tighter padding.
                    "bottom-1 left-1.5 px-1 py-[1px]"
                  : "bottom-2 left-2 px-1.5 py-0.5",
              fade
            )}
            // A phone's names stand whole, however narrow the tile.
            style={{ ...bubbleBg, maxWidth: namesYield ? "calc(100% - 6px)" : "64%" }}
          >
            <div className="flex items-center gap-1 min-w-0">
              <span
                className={cn(
                  "font-bold text-white tracking-tight leading-none shrink-0",
                  isLg ? "text-[13px]" : isXs ? "text-[10px]" : "text-[11px]"
                )}
              >
                @{truncateHandle(host.username, handleChars)}
              </span>
              {host.badges && host.badges.length > 0 && (
                <span className="shrink-0">
                  <BadgeRow
                    badges={host.badges}
                    size={isLg ? 14 : isXs ? 11 : 12}
                    max={2}
                  />
                </span>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
