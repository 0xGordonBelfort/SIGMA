"use client";

// ⚠️ DEPRECATED / UNREFERENCED (2026-07-25 audit).
//
// Every clip entry point now opens the V2 editor —
// @/components/clips/editor/CreateClipStudio — which several call sites
// import ALIASED as `CreateClipModal`, so a grep for that name is
// misleading: nothing imports THIS file. Its handlePost was a placeholder
// that never created a clip, which is why it must not be wired back up.
//
// Kept only as a design reference for the V2 editor. Safe to delete in a
// cleanup pass — left in place because deleting 2.7k lines of someone
// else's work is a call for the repo owner, not the audit.
//
// ── original header ──────────────────────────────────────────────────
// Create-Clip-from-Space editor.
//
// Opened from the 3-dot menu on any ENDED + recorded space card
// (PostCard's LiveSpaceCardOverlay). Lets the creator carve a
// short clip out of the recording, dress it with overlay text +
// a music bed + (audio-only) visual extras (soundwave, host PFP,
// user PFP corner watermark), then post it to Timeline, Clips,
// or both.
//
// Real clip rendering doesn't exist yet — this is a UI/design
// surface that produces a payload the backend can later read once
// the encode pipeline lands. The "Post Clip" CTA fakes the
// roundtrip with a 1.2s spinner so the flow feels real.
//
// Layout (top → bottom):
//   1. Header     — title + close (X)
//   2. Preview    — 16:9 frame rendering the chosen background +
//                   any active overlays (soundwave / host PFP /
//                   corner PFP / overlay text in the chosen font)
//   3. Scrub bar  — dual-handle range over the recording's
//                   duration with start/end timestamps
//   4. Visuals    — mode-aware toggle row (audio: 3 chips;
//                   video: just a copy line explaining the text
//                   overlay timing)
//   5. Overlay    — text input + 5-font picker
//   6. Music      — popover dropdown over CLIP_MUSIC_TRACKS
//   7. Post-to    — Timeline / Clips / Both segment + Post CTA
//
// All sections live in the same modal sheet, but each has soft
// dividers + small section labels so the surface still reads as
// "clean and not overwhelming" (the user's exact ask).

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AudioLines,
  Captions,
  ChevronDown,
  Image as ImageIcon,
  Loader2,
  Music,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import {
  CLIP_AUDIO_EFFECTS,
  CLIP_FONT_STYLES,
  CLIP_MUSIC_TRACKS,
  CLIP_POST_DESTINATIONS,
  CLIP_VIDEO_FILTERS,
  CLIP_WAVE_COLORS,
  formatClipSeconds,
  type ClipAudioEffect,
  type ClipFontStyle,
  type ClipMusicTrack,
  type ClipPostDestination,
  type ClipVideoFilter,
  type ClipVideoFilterPreset,
  type ClipWaveColor,
  type ClipWaveColorPreset,
} from "@/lib/clip-editor";
import { cn } from "@/lib/utils";

/** Default audio sample piped through Web Audio when the editor
 *  doesn't have access to the actual source recording's URL. The
 *  Sintel reel starts dialogue around the 8s mark, so the preview
 *  jumps to that timestamp on each play. */
const CLIP_PREVIEW_AUDIO_URL =
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4";

/** How long each tap-to-preview audition runs before auto-stopping.
 *  Long enough to hear the effect on a sentence or two, short enough
 *  not to feel like a full track playback. */
const AUDIO_PREVIEW_MS = 6000;

/** Display fonts for the caption presets in CLIP_FONT_STYLES. These
 *  families are used ONLY inside this editor, so the stylesheet is
 *  injected here on first mount instead of shipping in the root
 *  layout's <head> on every page. Idempotent via the id check — the
 *  link survives modal close/re-open and repeated mounts. Worst case
 *  is a brief font swap inside the editor on the very first open. */
const CLIP_FONT_LINK_ID = "clip-editor-display-fonts";
const CLIP_FONT_STYLESHEET_HREF =
  "https://fonts.googleapis.com/css2?family=Anton&family=Bebas+Neue&family=Montserrat:wght@900&family=Oswald:wght@700&family=Permanent+Marker&display=swap";

function ensureClipEditorFontsLoaded() {
  if (typeof document === "undefined") return;
  if (document.getElementById(CLIP_FONT_LINK_ID)) return;
  const link = document.createElement("link");
  link.id = CLIP_FONT_LINK_ID;
  link.rel = "stylesheet";
  link.href = CLIP_FONT_STYLESHEET_HREF;
  document.head.appendChild(link);
}

interface SpaceForClip {
  id: string;
  title: string;
  backgroundUrl: string | null;
  /** Drives which "Visuals" section we render — audio surfaces get
   *  the soundwave + host PFP + corner PFP toggles; video surfaces
   *  show just the overlay-text-as-speaker copy line. Defaults to
   *  AUDIO when missing. */
  mode?: "AUDIO" | "STAGE" | "PODCAST" | "TRADE" | null;
  /** Total length of the source recording, in seconds. Drives the
   *  scrub bar's max value + the right-hand timestamp. Falls back
   *  to a 4-minute default if we don't know yet. */
  durationSec?: number;
  /** Optional URL for the Voice Effects section to pipe through
   *  Web Audio for real-time previews. When present (e.g. when the
   *  Right-rail Clips reel passes the clip's videoUrl), the
   *  preview plays the actual recording with the chosen filter
   *  applied. When missing, we fall back to a Sintel sample so the
   *  filter chips are still auditionable. */
  audioPreviewUrl?: string | null;
  /** Primary host — surfaced as the centered PFP option on audio.
   *  When the centered PFP visual is enabled, the preview also
   *  renders the host's display name, @handle, and any
   *  affiliate / verification badges directly beneath the avatar
   *  so viewers immediately see who's speaking + which orgs they
   *  represent. Badges are optional — surfaces that don't have
   *  them threaded through (e.g. the right-rail Clips reel) just
   *  hide the badge row. */
  host: {
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    badges?: UserBadge[];
  };
}

interface Props {
  open: boolean;
  onClose: () => void;
  space: SpaceForClip;
  /** Active viewer's avatar — used as the corner watermark option
   *  on audio clips. Falls back to a Σ placeholder if missing so
   *  the watermark toggle still visually demos. */
  viewerAvatarUrl?: string | null;
  /** Source URL of a clip recorded inside the live room. When set,
   *  the editor opens in "recorded-clip" mode:
   *
   *    • The preview canvas mounts a muted, autoplay, looping
   *      <video> at this URL — replacing the static cover-fit
   *      background image used by every other call site.
   *    • The trim handles drive playback in real time: moving the
   *      start handle seeks the video; crossing the end handle
   *      loops the playhead back to start. No separate play/pause
   *      UI is needed — dragging IS auditioning.
   *    • The trim range initialises to the full recording
   *      ([0, durationSec]) so the creator sees the entire
   *      capture on first paint and trims inward, instead of
   *      starting with an arbitrary 30-second window the editor
   *      uses for the multi-minute post-roll path.
   *    • The video stays muted: browsers require it for autoplay,
   *      and it avoids echoing the live-room audio still playing
   *      behind the modal. The clip's audio mixdown is preserved
   *      for the export — only the in-editor preview is muted.
   *    • Every other surface — soundwave, host PFP, captions,
   *      video filter chain, voice-effect chips — still composites
   *      over the video, so the recorded path uses 100% of the
   *      editor's existing toolkit.
   *
   *  Strictly optional. The post-roll path
   *  (PostCard's Clip pill, /streams Replays, ClipViewerModal's
   *  Σ CTA) does NOT pass this prop and continues to render the
   *  static `space.backgroundUrl` image with the default
   *  30-second trim window — byte-identical behavior preserved. */
  recordedVideoUrl?: string | null;
}

/** Default clip length when the editor opens — 30s lands inside
 *  the sweet spot for short-form retention. */
const DEFAULT_CLIP_LENGTH_SEC = 30;

/* ── Drag-and-pinch primitives (placement + multi-pointer gesture) ─
 *
 * The preview canvas treats each draggable element as a
 * percentage-anchored block: `xPct`/`yPct` is the element's
 * center, and `scale` is a multiplier on its rendered size. Storing
 * positions as percentages (instead of pixels) means a placement
 * survives layout changes — the same clip composition reads the
 * same regardless of preview width.
 *
 * Movement design choices, after creator feedback that the previous
 * version felt jolty:
 *   • No collision pushback. Elements can freely overlap each
 *     other. The user explicitly preferred fluid motion over a
 *     "tidy" auto-spaced canvas.
 *   • One-finger / mouse pointer: pure drag — the placement's
 *     centre tracks the pointer 1:1.
 *   • Two-finger touch (mobile): drag + pinch-to-zoom in a single
 *     gesture. Pointer centroid drives translation; the distance
 *     ratio between the two fingers drives `scale`. Re-baselines
 *     whenever a finger lifts so the remaining one doesn't snap
 *     back to the original anchor.
 *   • Sliders + chips remain available for users who don't want to
 *     pinch — they share the same `placement.scale` slot, so
 *     touching, sliding, and toggling all converge on one source
 *     of truth. */
type Placement = { xPct: number; yPct: number; scale: number };

/** Clamp helpers — % bounds for position, scale window for pinch. */
function clampPct(v: number, lo = 2, hi = 98): number {
  return Math.max(lo, Math.min(hi, v));
}
function clampScale(v: number, lo = 0.4, hi = 2.2): number {
  return Math.max(lo, Math.min(hi, v));
}

/** Centroid of every active pointer in the gesture. With one
 *  pointer this is simply that pointer's position; with two it's
 *  the midpoint, which is the right thing for pinch-to-zoom (we
 *  want the element to stay roughly between the two fingers
 *  instead of jumping to one of them). */
function centroidOf(
  pointers: Map<number, { x: number; y: number }>
): { x: number; y: number } {
  let sx = 0;
  let sy = 0;
  for (const p of pointers.values()) {
    sx += p.x;
    sy += p.y;
  }
  const n = Math.max(1, pointers.size);
  return { x: sx / n, y: sy / n };
}

/** Distance between the first two active pointers. Returns 0 when
 *  fewer than 2 are active so the caller can fall back to a pure
 *  drag (no scale change). */
function distanceOf(
  pointers: Map<number, { x: number; y: number }>
): number {
  if (pointers.size < 2) return 0;
  const [a, b] = Array.from(pointers.values());
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Multi-pointer gesture hook. Returns a `pointerdown` handler that
 *  starts (or extends) a single gesture on the element it's bound
 *  to. The gesture captures every pointer that lands on the
 *  element, so a second finger arriving after the first one upgrades
 *  the gesture from drag → pinch + drag without interruption. */
function useGestureOnFrame(
  frameRef: React.RefObject<HTMLDivElement | null>,
  placement: Placement,
  onMove: (next: Placement) => void
): (e: React.PointerEvent) => void {
  // Stable refs so the returned handler doesn't re-create on every
  // render and an in-flight gesture sees the latest placement / the
  // current onMove callback.
  const placementRef = useRef(placement);
  placementRef.current = placement;
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;

  // Per-element gesture state. Lives in a ref so the closure that
  // pointerdown installs reads fresh data on every move/up event.
  const stateRef = useRef<{
    pointers: Map<number, { x: number; y: number }>;
    target: HTMLElement | null;
    rect: DOMRect | null;
    startPlacement: Placement;
    startCentroid: { x: number; y: number };
    startDistance: number;
    listenersAttached: boolean;
  }>({
    pointers: new Map(),
    target: null,
    rect: null,
    startPlacement: { xPct: 50, yPct: 50, scale: 1 },
    startCentroid: { x: 0, y: 0 },
    startDistance: 0,
    listenersAttached: false,
  });

  return (e: React.PointerEvent) => {
    const frame = frameRef.current;
    if (!frame) return;
    e.preventDefault();
    e.stopPropagation();

    const target = e.currentTarget as HTMLElement;
    const state = stateRef.current;

    // Cache the frame's rect at gesture start so percentage maths
    // stay consistent even if the editor scrolls during the drag.
    state.rect = frame.getBoundingClientRect();
    if (state.rect.width === 0 || state.rect.height === 0) return;

    state.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    state.target = target;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      /* not all environments support setPointerCapture */
    }

    // Re-baseline against the current placement and pointer set.
    // Doing this every time a pointer goes down (not just the
    // first) means a second finger arriving doesn't yank the
    // element to the old single-pointer anchor.
    rebaselineGesture(state, placementRef.current);

    if (state.listenersAttached) return;
    state.listenersAttached = true;

    const handleMove = (ev: PointerEvent) => {
      if (!state.pointers.has(ev.pointerId)) return;
      state.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

      const rect = state.rect;
      if (!rect || rect.width === 0 || rect.height === 0) return;

      const centroid = centroidOf(state.pointers);
      const dxPct =
        ((centroid.x - state.startCentroid.x) / rect.width) * 100;
      const dyPct =
        ((centroid.y - state.startCentroid.y) / rect.height) * 100;

      // Pinch component — only kicks in when at least two fingers
      // are down AND we have a baseline distance to compare to.
      let nextScale = state.startPlacement.scale;
      if (state.pointers.size >= 2 && state.startDistance > 0) {
        const dist = distanceOf(state.pointers);
        const ratio = dist / state.startDistance;
        nextScale = clampScale(state.startPlacement.scale * ratio);
      }

      onMoveRef.current({
        xPct: clampPct(state.startPlacement.xPct + dxPct),
        yPct: clampPct(state.startPlacement.yPct + dyPct),
        scale: nextScale,
      });
    };

    const handleUp = (ev: PointerEvent) => {
      if (!state.pointers.has(ev.pointerId)) return;
      state.pointers.delete(ev.pointerId);
      try {
        target.releasePointerCapture(ev.pointerId);
      } catch {
        /* see above */
      }

      if (state.pointers.size > 0) {
        // One finger left mid-pinch — re-baseline so the remaining
        // pointer continues a smooth single-pointer drag from the
        // *current* placement instead of jumping back to where the
        // gesture started.
        rebaselineGesture(state, placementRef.current);
        return;
      }

      // Last pointer up — tear down listeners.
      target.removeEventListener("pointermove", handleMove);
      target.removeEventListener("pointerup", handleUp);
      target.removeEventListener("pointercancel", handleUp);
      state.target = null;
      state.rect = null;
      state.listenersAttached = false;
    };

    target.addEventListener("pointermove", handleMove);
    target.addEventListener("pointerup", handleUp);
    target.addEventListener("pointercancel", handleUp);
  };
}

function rebaselineGesture(
  state: {
    pointers: Map<number, { x: number; y: number }>;
    startPlacement: Placement;
    startCentroid: { x: number; y: number };
    startDistance: number;
  },
  placement: Placement
): void {
  state.startPlacement = placement;
  state.startCentroid = centroidOf(state.pointers);
  state.startDistance = state.pointers.size >= 2
    ? distanceOf(state.pointers)
    : 0;
}

export function CreateClipModal({
  open,
  onClose,
  space,
  viewerAvatarUrl,
  recordedVideoUrl,
}: Props) {
  const isAudio = !space.mode || space.mode === "AUDIO" || space.mode === "PODCAST" || space.mode === "TRADE";
  const totalSec = space.durationSec && space.durationSec > 0
    ? space.durationSec
    : 4 * 60 + 32; // sensible 4:32 default

  // Editor state
  const [startSec, setStartSec] = useState(0);
  const [endSec, setEndSec] = useState(
    Math.min(DEFAULT_CLIP_LENGTH_SEC, totalSec)
  );
  const [fontStyleId, setFontStyleId] = useState<string>(
    CLIP_FONT_STYLES[0].id
  );
  const [musicTrackId, setMusicTrackId] = useState<string | null>(null);
  const [musicOpen, setMusicOpen] = useState(false);
  const [postDest, setPostDest] = useState<ClipPostDestination>("BOTH");
  // Optional caption that ships alongside the clip:
  //   • Timeline destination → renders as the body of the auto-
  //     created timeline post (quote-style above the clip).
  //   • Clips destination → shown as a small caption beneath the
  //     video in the Clips reel.
  // Capped at 240 chars (matches the global compose ceiling for
  // short posts).
  const [caption, setCaption] = useState("");
  // Audio-only visual toggles. Defaults pick a tasteful starting
  // point: soundwave on (suggests "this is audio"), host PFP on
  // (so the redesigned credentials block — bigger avatar + display
  // name + @handle + badges — is visible immediately).
  const [showSoundwave, setShowSoundwave] = useState(true);
  const [showHostCenter, setShowHostCenter] = useState(true);
  // Single shared accent color powering the soundwave bars + the
  // PFP ring. Picked from CLIP_WAVE_COLORS via a chip row in the
  // Visuals section. Default green keeps continuity with the
  // earlier preview look.
  const [waveColor, setWaveColor] = useState<ClipWaveColor>("green");
  // Clip-level audio mute. Wired to the top-left mute button on the
  // preview canvas + threaded into the voice-effect preview audio
  // element so taps respect the toggle. Persisted into the export
  // payload so the encoder mutes the source audio at render time
  // when this is on.
  const [clipMuted, setClipMuted] = useState(false);

  // Per-element placements on the preview canvas (% of frame +
  // scale multiplier). The defaults spread the three elements
  // vertically (PFP top-third, soundwave middle, caption near the
  // bottom) so the surface lands clean on first paint instead of
  // collapsing into a single stack. Drag handles inside ClipPreview
  // feed back into these via the setters; size sliders below each
  // toggle drive the `scale`. Constrained to 5–95% of the frame so
  // elements never get pinned hard against an edge.
  const [pfpPlacement, setPfpPlacement] = useState<Placement>(() => ({
    xPct: 50,
    yPct: 36,
    scale: 1,
  }));
  const [wavePlacement, setWavePlacement] = useState<Placement>(() => ({
    xPct: 50,
    yPct: 60,
    scale: 1,
  }));
  // Captions get an extra `widthPct` slot on top of the standard
  // Placement triplet so the user can drag-resize the caption box's
  // width independently of its scale. Wider boxes wrap longer
  // captions across multiple lines instead of clipping.
  const [captionPlacement, setCaptionPlacement] = useState<
    Placement & { widthPct: number }
  >(() => ({
    xPct: 50,
    yPct: 88,
    scale: 1,
    widthPct: 80,
  }));

  // Caption rendering style. The two booleans are mutually
  // exclusive — turning Karaoke on flips One Word off and vice
  // versa — so the helper below picks the active style for the
  // preview without callers having to reconcile both flags.
  //   • karaokeMode → words highlight one by one as they're
  //     "spoken" inside the active caption.
  //   • oneWordMode → only the active word is shown, large and
  //     centered (still draggable + resizable on the canvas).
  // With both off, captions render as the full segment text in
  // the chosen font.
  const [karaokeMode, setKaraokeMode] = useState(false);
  const [oneWordMode, setOneWordMode] = useState(false);
  const captionStyle: "default" | "karaoke" | "oneword" = oneWordMode
    ? "oneword"
    : karaokeMode
      ? "karaoke"
      : "default";

  // Instagram/TikTok-style video filter applied to the preview
  // background and (server-side) to the encoded clip. Selection
  // chips live in their own section below; the actual CSS effect
  // chain lives in CLIP_VIDEO_FILTERS.
  const [videoFilter, setVideoFilter] = useState<ClipVideoFilter>("NONE");

  // Voice-effect filter applied to the host's speech. The `id` is
  // what the encoder reads at clip-render time; while the editor is
  // open, tapping a filter also kicks off a 6-second Web Audio
  // preview using either the source recording's URL (when threaded
  // through `audioPreviewUrl`) or a fallback sample so the creator
  // can hear what the chosen filter sounds like before committing.
  const [audioEffect, setAudioEffect] = useState<ClipAudioEffect>("NONE");
  // The filter id currently mid-preview, or null when nothing is
  // playing. Drives the green pulse + "previewing" indicator on the
  // chip; resets when the 6s timer fires or the modal closes.
  const [previewingEffect, setPreviewingEffect] =
    useState<ClipAudioEffect | null>(null);

  // Web Audio refs — kept outside React state because rebuilding
  // the AudioContext / MediaElementAudioSourceNode on every render
  // would create a new graph every time, and createMediaElementSource
  // can only be called ONCE per <audio> element.
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const audioStopTimerRef = useRef<number | null>(null);

  // Whether the "Advanced" drawer is expanded. Defaults to closed
  // so the editor opens TikTok-clean: just Trim, Preview, Visuals,
  // Captions. Filters, voice effects, the per-element size sliders,
  // and the music picker live inside the drawer until the creator
  // explicitly asks for them.
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // Submit state
  const [posting, setPosting] = useState(false);

  // Load the caption-preset display fonts as soon as the editor is
  // in the tree (even while closed) so they're ready before the
  // caption UI first renders. Replaces the global stylesheet link
  // that used to ship in the root layout on every page.
  useEffect(() => {
    ensureClipEditorFontsLoaded();
  }, []);

  // Reset state every time the modal re-opens — otherwise edits
  // persist across uses, which would feel buggy.
  //
  // Trim defaults differ by entry path:
  //   • Recorded-clip path (`recordedVideoUrl` set): the source IS
  //     the clip — usually a short capture (~30s) that the user
  //     wants to trim INWARD from. Default the range to the full
  //     duration so the entire recording is selected on first
  //     paint; the user pulls handles in if they want to tighten.
  //   • Post-roll path (`recordedVideoUrl` null — every existing
  //     call site): the source is a multi-minute room recording.
  //     Default to the first DEFAULT_CLIP_LENGTH_SEC (30s) so the
  //     editor opens with a sane short-form starting window the
  //     user can drag around.
  useEffect(() => {
    if (!open) return;
    setStartSec(0);
    setEndSec(
      recordedVideoUrl
        ? totalSec
        : Math.min(DEFAULT_CLIP_LENGTH_SEC, totalSec)
    );
    setFontStyleId(CLIP_FONT_STYLES[0].id);
    setMusicTrackId(null);
    setMusicOpen(false);
    setPostDest("BOTH");
    setCaption("");
    setShowSoundwave(true);
    setShowHostCenter(true);
    setWaveColor("green");
    setClipMuted(false);
    setPfpPlacement({ xPct: 50, yPct: 36, scale: 1 });
    setWavePlacement({ xPct: 50, yPct: 60, scale: 1 });
    setCaptionPlacement({ xPct: 50, yPct: 88, scale: 1, widthPct: 80 });
    setKaraokeMode(false);
    setOneWordMode(false);
    setVideoFilter("NONE");
    setAudioEffect("NONE");
    setPreviewingEffect(null);
    setAdvancedOpen(false);
    setPosting(false);
  }, [open, totalSec, recordedVideoUrl]);

  // When the modal closes, stop any in-flight preview and clear the
  // auto-stop timer. The AudioContext + source node stay alive so a
  // subsequent open can resume without re-creating them (browsers
  // allow only one MediaElementAudioSourceNode per <audio>).
  useEffect(() => {
    if (open) return;
    const audio = audioElRef.current;
    if (audio) {
      audio.pause();
      audio.playbackRate = 1;
    }
    if (audioStopTimerRef.current !== null) {
      window.clearTimeout(audioStopTimerRef.current);
      audioStopTimerRef.current = null;
    }
  }, [open]);

  // Esc-to-close + background scroll lock. Same affordance the
  // DesktopLiveRoomModal uses while open — locks `document.body`
  // overflow so wheel/touch scrolls are contained inside the
  // editor sheet instead of moving the page underneath.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  // Auto-generated speech-to-text overlays for the selected scrub
  // range. Real STT runs server-side against the source recording
  // during encode; this UI surface produces plausible-looking timed
  // captions so the creator can preview what the final clip's
  // overlays will read like. Re-runs whenever the trim range or the
  // source space changes — same way real STT would re-segment if
  // the creator dragged the handles.
  const captions = useMemo(
    () => generateClipCaptions(startSec, endSec, space.id),
    [startSec, endSec, space.id]
  );

  // Cycle through the captions in the preview at ~3.2s per caption,
  // wrapping back to the first when we reach the end. Mirrors how
  // the real exported clip will render captions one after another.
  // Resets to 0 whenever the captions array changes (new range, new
  // space) so the preview always starts from the first caption.
  const [previewCaptionIndex, setPreviewCaptionIndex] = useState(0);
  // Wall-clock timestamp when the active caption became active.
  // The karaoke renderer uses (now - this) ÷ caption duration to
  // derive which word should currently be highlighted.
  const captionStartedAtRef = useRef<number>(0);
  // Per-word progress driver: ticks ~30Hz while a caption is on
  // screen so the karaoke highlight updates word-by-word without
  // visible stepping.
  const [activeWordIndex, setActiveWordIndex] = useState(0);
  useEffect(() => {
    setPreviewCaptionIndex(0);
    captionStartedAtRef.current = Date.now();
    setActiveWordIndex(0);
    if (captions.length === 0) return;
    const cycle = window.setInterval(() => {
      setPreviewCaptionIndex((i) => (i + 1) % captions.length);
      captionStartedAtRef.current = Date.now();
      setActiveWordIndex(0);
    }, 3200);
    return () => window.clearInterval(cycle);
  }, [captions]);
  useEffect(() => {
    if (captions.length === 0) return;
    const tick = window.setInterval(() => {
      const cap = captions[previewCaptionIndex];
      if (!cap || cap.words.length === 0) return;
      const elapsed = (Date.now() - captionStartedAtRef.current) / 1000;
      // Find the last word whose startSec ≤ elapsed (relative to
      // caption start). Cap to last index so the highlight doesn't
      // snap back to 0 while waiting for the cycle to roll over.
      const capLength = cap.endSec - cap.startSec;
      const local = Math.min(elapsed, capLength);
      let idx = 0;
      for (let i = 0; i < cap.words.length; i++) {
        const wStart = cap.words[i].startSec - cap.startSec;
        if (local >= wStart) idx = i;
      }
      setActiveWordIndex(idx);
    }, 60);
    return () => window.clearInterval(tick);
  }, [captions, previewCaptionIndex]);

  // SSR guard — `document` only exists in the browser, and the
  // editor portals to document.body so it isn't constrained by
  // any wrapping <Link>'s click bubbling.
  // Guarded AFTER all hooks so React's hook-order invariant holds
  // when `open` flips between renders.
  if (!open || typeof document === "undefined") return null;

  const clipLength = Math.max(0, endSec - startSec);
  const fontStyle =
    CLIP_FONT_STYLES.find((f) => f.id === fontStyleId) ?? CLIP_FONT_STYLES[0];
  const musicTrack =
    CLIP_MUSIC_TRACKS.find((t) => t.id === musicTrackId) ?? null;
  const activeCaption = captions[previewCaptionIndex] ?? null;

  /**
   * Tap-to-preview a voice effect. Sets the chosen filter as the
   * export effect AND immediately auditions it on the sample audio
   * so the creator hears what they'll get. AudioContext is created
   * lazily on the first tap (browsers require a user gesture before
   * an AudioContext can produce sound), and the MediaElementAudio-
   * SourceNode is cached for the lifetime of the modal because the
   * Web Audio spec only allows one such node per <audio> element.
   * Each subsequent tap rebuilds the effect chain in place and
   * (re-)arms the 6-second auto-stop timer.
   */
  function previewEffect(effect: ClipAudioEffect) {
    setAudioEffect(effect);
    const audio = audioElRef.current;
    if (!audio) return;

    // Lazy init — fine to bail silently if Web Audio isn't
    // available; the chip selection still updates the export
    // payload either way.
    if (!audioCtxRef.current) {
      try {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!Ctx) return;
        const ctx = new Ctx();
        audioCtxRef.current = ctx;
        audioSourceRef.current = ctx.createMediaElementSource(audio);
      } catch {
        return;
      }
    }
    const ctx = audioCtxRef.current!;
    const source = audioSourceRef.current!;
    if (ctx.state === "suspended") ctx.resume().catch(() => {
      // Resume refused: the preview stays silent, and the next tap on an
      // effect tries again.
    });

    // Tear down the previous chain so the new one starts from the
    // bare source node. `disconnect()` with no args is a no-op when
    // nothing is connected, so this is safe on first run.
    try {
      source.disconnect();
    } catch {
      /* ignore — happens on the very first call */
    }

    // Build per-effect chain. Each branch ends by connecting to
    // ctx.destination, so the last action of the function actually
    // outputs sound.
    audio.playbackRate = 1;
    buildEffectChain(ctx, source, effect, audio);

    // Skip past Sintel's silent intro to land in dialogue. If we're
    // already inside the dialogue band, leave currentTime alone so
    // switching effects doesn't restart playback at the same spot.
    if (audio.currentTime < 5 || audio.currentTime > 25) {
      audio.currentTime = 8;
    }
    audio.play().catch(() => {
      /* autoplay blocked — chip still toggles state */
    });
    setPreviewingEffect(effect);

    if (audioStopTimerRef.current !== null) {
      window.clearTimeout(audioStopTimerRef.current);
    }
    audioStopTimerRef.current = window.setTimeout(() => {
      audio.pause();
      audio.playbackRate = 1;
      setPreviewingEffect(null);
      audioStopTimerRef.current = null;
    }, AUDIO_PREVIEW_MS);
  }

  function handlePost() {
    if (posting || clipLength <= 0) return;
    setPosting(true);
    // Placeholder — real wire-up POSTs the editor state to
    // /api/clips and the encode worker generates the final MP4.
    // For the design surface we just sleep + close.
    setTimeout(() => {
      setPosting(false);
      onClose();
    }, 1200);
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-clip-title"
    >
      {/* Editor sheet — desktop frame is `sm:max-w-[560px]`, a
          deliberately wider footprint than the centered Live
          Space modal (~520px). The extra horizontal real estate
          gives the preview canvas room to breathe with all three
          draggable elements (Soundwave, Host PFP, Auto Caption)
          active at once, and stops the per-element size sliders
          underneath from wrapping awkwardly on smaller laptops.
          `max-h-[88dvh]` leaves a breathing band of scrim above
          and below; the inner scroll handles the editor's
          vertical content while the body overflow lock keeps the
          page beneath frozen. DYNAMIC vh, not `88vh`: on mobile
          Safari `vh` is the LARGE viewport, so with the URL bar
          expanded the sheet measured taller than the visible
          area and its footer sat below the fold. */}
      <div className="relative w-full sm:max-w-[560px] max-h-[88dvh] overflow-y-auto sm:rounded-3xl rounded-t-3xl bg-ink-800 border border-ink-700 shadow-2xl">
        {/* ─── Header ─────────────────────────────────────────────── */}
        <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-3 bg-ink-800/95 backdrop-blur border-b border-ink-700/60">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="h-9 w-9 rounded-full hover:bg-ink-800 inline-flex items-center justify-center text-ink-200 transition"
            >
              <X size={18} />
            </button>
            <h2
              id="create-clip-title"
              className="text-base font-extrabold text-white tracking-tight truncate"
            >
              Create Clip
            </h2>
          </div>
          <span className="text-[11px] text-ink-400 font-semibold tabular-nums">
            {formatClipSeconds(clipLength)} clip
          </span>
        </div>

        {/* ─── 1. Preview ─────────────────────────────────────────── */}
        <div className="p-5">
          <ClipPreview
            isAudio={isAudio}
            backgroundUrl={space.backgroundUrl}
            recordedVideoUrl={recordedVideoUrl ?? null}
            startSec={startSec}
            endSec={endSec}
            host={space.host}
            showSoundwave={isAudio && showSoundwave}
            showHostCenter={isAudio && showHostCenter}
            waveColor={waveColor}
            clipMuted={clipMuted}
            onToggleClipMute={() => setClipMuted((m) => !m)}
            activeCaption={activeCaption}
            captionStyle={captionStyle}
            activeWordIndex={activeWordIndex}
            fontStyle={fontStyle}
            videoFilter={videoFilter}
            pfpPlacement={pfpPlacement}
            wavePlacement={wavePlacement}
            captionPlacement={captionPlacement}
            onPfpMove={(p) => setPfpPlacement(p)}
            onWaveMove={(p) => setWavePlacement(p)}
            onCaptionMove={(p) =>
              setCaptionPlacement((prev) => ({ ...prev, ...p }))
            }
            onCaptionWidthChange={(w) =>
              setCaptionPlacement((p) => ({ ...p, widthPct: w }))
            }
          />
        </div>

        {/* ─── 2. Clip length / scrub bar ─────────────────────────
            Renamed from "Trim" so the section reads as the answer
            to "what gets exported AND captioned" instead of as a
            generic editing chore. The sub-hint underneath spells
            out the relationship: dragging the green handles defines
            the audio range the encoder will pull captions from. */}
        <Section icon={null} title="Clip length">
          <p className="text-[11px] text-ink-400 leading-snug mb-2">
            Drag the green handles — this is the section captions
            will be generated from.
          </p>
          <ScrubBar
            startSec={startSec}
            endSec={endSec}
            totalSec={totalSec}
            onChange={(s, e) => {
              setStartSec(s);
              setEndSec(e);
            }}
          />
        </Section>

        {/* ─── 3. Visuals — toggles + accent color, no sliders ───
            Sliders for Soundwave/PFP scale live in Advanced now
            so the default view stays simple. The two toggles +
            color swatches are enough to compose a clean clip
            without opening anything else. */}
        {isAudio ? (
          <Section icon={<AudioLines size={13} />} title="Visuals">
            <div className="grid grid-cols-2 gap-2">
              <ToggleChip
                active={showSoundwave}
                onClick={() => setShowSoundwave((v) => !v)}
                label="Soundwave"
              />
              <ToggleChip
                active={showHostCenter}
                onClick={() => setShowHostCenter((v) => !v)}
                label="Host PFP"
              />
            </div>

            {/* Accent swatches drive the wave bars + PFP ring.
                Shown whenever either visual is on so the picker is
                discoverable; the single color persists between
                toggle states. */}
            {(showSoundwave || showHostCenter) && (
              <div className="flex items-center gap-2 mt-2">
                {CLIP_WAVE_COLORS.map((c) => (
                  <WaveColorChip
                    key={c.id}
                    preset={c}
                    active={waveColor === c.id}
                    onClick={() => setWaveColor(c.id)}
                  />
                ))}
              </div>
            )}

            <p className="text-[11px] text-ink-400 mt-2 leading-snug">
              Drag to move · pinch to resize.
            </p>
          </Section>
        ) : (
          <Section icon={<AudioLines size={13} />} title="Visuals">
            <p className="text-[11px] text-ink-300 leading-snug">
              Caption stays in sync with the speaker. Drag to move ·
              pinch to resize.
            </p>
          </Section>
        )}

        {/* ─── 4. Auto captions ───────────────────────────────────────
            Replaces the old manual text input. The encoder runs STT
            against the source recording within the trimmed range and
            emits a list of timed caption segments; this surface
            previews them and lets the creator pick a font preset.
            The preview frame above cycles through the captions on a
            ~3.2s cadence so the creator can see how they'll feel
            when stitched into the final clip. */}
        <Section
          icon={<Captions size={13} />}
          title="Auto captions"
        >
          {/* Compact summary line — explicitly points back at the
              Clip length section above so users see the
              cause-and-effect: drag the green handles → this is
              what gets transcribed. Two pieces of info on one
              row: live segment count + a short hint. */}
          <div className="flex items-center gap-1.5 text-[11px] leading-snug">
            <Sparkles
              size={12}
              className="text-green-300 shrink-0"
              style={{
                filter:
                  "drop-shadow(0 0 4px rgba(74, 222, 128, 0.55))",
              }}
            />
            <span className="text-white font-bold shrink-0">
              {captions.length > 0
                ? `${captions.length} segment${captions.length === 1 ? "" : "s"}`
                : "No captions yet"}
            </span>
            <span className="text-ink-400 truncate">
              {captions.length > 0
                ? "· from the trimmed section above"
                : "· trim at least 2s above to generate"}
            </span>
          </div>

          {/* Font picker — five-ish bold display faces, applied to
              whichever caption style is active. */}
          <div className="flex flex-wrap gap-1.5 mt-2">
            {CLIP_FONT_STYLES.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFontStyleId(f.id)}
                aria-pressed={f.id === fontStyleId}
                className={cn(
                  "px-2.5 h-8 rounded-lg text-[12px] tabular-nums transition border",
                  f.id === fontStyleId
                    ? "border-white bg-white/10 text-white"
                    : "border-ink-600 bg-ink-900/50 text-ink-200 hover:text-white hover:border-ink-400"
                )}
                style={f.style}
              >
                <span className={f.className}>{f.label}</span>
              </button>
            ))}
          </div>

          {captions.length > 0 && (
            <>
              {/* Caption style toggles — Karaoke + One Word are
                  mutually exclusive; tapping either flips the other
                  off. Default style (full text) when both are off.
                  Size + width sliders live in Advanced. */}
              <div className="grid grid-cols-2 gap-2 mt-2">
                <CaptionStyleToggle
                  label="Karaoke"
                  active={karaokeMode}
                  onClick={() => {
                    setKaraokeMode((v) => !v);
                    setOneWordMode(false);
                  }}
                />
                <CaptionStyleToggle
                  label="One Word"
                  active={oneWordMode}
                  onClick={() => {
                    setOneWordMode((v) => !v);
                    setKaraokeMode(false);
                  }}
                />
              </div>
            </>
          )}
        </Section>

        {/* ─── 5. Advanced drawer ──────────────────────────────────
            Everything beyond the four primary sections lives here:
            element-level size sliders, video filters, voice
            effects, and the background-music picker. The drawer
            collapses by default so the editor opens TikTok-clean,
            and the body uses `display: none` (Tailwind `hidden`)
            rather than React conditional rendering — this keeps
            the hidden <audio> element mounted across collapse
            cycles so the cached MediaElementAudioSourceNode (which
            can only be created once per element) stays valid. */}
        <div className="border-t border-ink-700/60">
          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            aria-expanded={advancedOpen}
            className="w-full flex items-center gap-2 px-5 py-3 hover:bg-ink-900/40 transition"
          >
            <SlidersHorizontal size={13} className="text-ink-300" />
            <span className="text-[10px] uppercase tracking-widest font-bold text-ink-300 flex-1 text-left">
              Advanced
            </span>
            <span className="text-[10px] text-ink-400 font-semibold">
              Filters · Effects · Music · Sizes
            </span>
            <ChevronDown
              size={14}
              className={cn(
                "text-ink-300 transition-transform duration-200",
                advancedOpen ? "rotate-180" : "rotate-0"
              )}
            />
          </button>

          <div className={cn("px-5 pb-4 space-y-4", !advancedOpen && "hidden")}>
            {/* ── Sizes ─────────────────────────────────────────
                Per-element scale dials. Each row only renders when
                the element it controls is active in the default
                view — no point showing "Soundwave" if the toggle
                is off upstairs. The width slider only renders for
                the stylised caption modes, mirroring the gating
                we used to do in-section. */}
            {(showSoundwave ||
              showHostCenter ||
              (captions.length > 0 &&
                (karaokeMode || oneWordMode || true))) && (
              <div className="space-y-2">
                <AdvancedHeading>Sizes</AdvancedHeading>
                {showSoundwave && (
                  <MiniSlider
                    label="Wave"
                    value={wavePlacement.scale}
                    min={0.4}
                    max={2.2}
                    step={0.05}
                    onChange={(v) =>
                      setWavePlacement((p) => ({ ...p, scale: v }))
                    }
                  />
                )}
                {showHostCenter && (
                  <MiniSlider
                    label="PFP"
                    value={pfpPlacement.scale}
                    min={0.4}
                    max={2.2}
                    step={0.05}
                    onChange={(v) =>
                      setPfpPlacement((p) => ({ ...p, scale: v }))
                    }
                  />
                )}
                {captions.length > 0 && (
                  <MiniSlider
                    label="Caption"
                    value={captionPlacement.scale}
                    min={0.4}
                    max={2.2}
                    step={0.05}
                    onChange={(v) =>
                      setCaptionPlacement((p) => ({
                        ...p,
                        scale: v,
                      }))
                    }
                  />
                )}
                {captions.length > 0 &&
                  (karaokeMode || oneWordMode) && (
                    <MiniSlider
                      label="Width"
                      value={captionPlacement.widthPct / 100}
                      min={0.3}
                      max={0.96}
                      step={0.02}
                      onChange={(v) =>
                        setCaptionPlacement((p) => ({
                          ...p,
                          widthPct: v * 100,
                        }))
                      }
                    />
                  )}
              </div>
            )}

            {/* ── Video filter ────────────────────────────────── */}
            <div>
              <AdvancedHeading icon={<ImageIcon size={11} />}>
                Video filter
              </AdvancedHeading>
              <div className="grid grid-cols-6 gap-1 mt-1.5">
                {CLIP_VIDEO_FILTERS.map((f) => (
                  <FilterChip
                    key={f.id}
                    preset={f}
                    active={videoFilter === f.id}
                    onClick={() => setVideoFilter(f.id)}
                  />
                ))}
              </div>
            </div>

            {/* ── Voice effects ───────────────────────────────── */}
            <div>
              <AdvancedHeading icon={<Wand2 size={11} />}>
                Voice effects
              </AdvancedHeading>
              <div className="grid grid-cols-5 gap-1 mt-1.5">
                {CLIP_AUDIO_EFFECTS.map((eff) => {
                  const active = audioEffect === eff.id;
                  const previewing = previewingEffect === eff.id;
                  return (
                    <button
                      key={eff.id}
                      type="button"
                      onClick={() => previewEffect(eff.id)}
                      aria-pressed={active}
                      title={eff.hint}
                      className={cn(
                        "relative h-9 px-1 rounded-lg border text-[11px] font-bold tracking-wide transition",
                        active
                          ? "bg-white text-black border-white"
                          : "bg-ink-900/50 text-ink-200 border-ink-600 hover:text-white hover:border-ink-400"
                      )}
                    >
                      {eff.label}
                      {previewing && (
                        <span
                          className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-green-400 animate-pulse"
                          style={{
                            boxShadow:
                              "0 0 6px rgba(74, 222, 128, 0.85)",
                          }}
                          aria-hidden
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* ── Background music ────────────────────────────── */}
            <div>
              <AdvancedHeading icon={<Music size={11} />}>
                Background music
              </AdvancedHeading>
              <div className="mt-1.5">
                <MusicPicker
                  open={musicOpen}
                  onToggle={() => setMusicOpen((v) => !v)}
                  selected={musicTrack}
                  onSelect={(t) => {
                    setMusicTrackId(t?.id ?? null);
                    setMusicOpen(false);
                  }}
                />
              </div>
            </div>
          </div>

          {/* Hidden audio source for Voice effect previews. Lives
              OUTSIDE the collapsible body so it stays in the DOM
              even when Advanced is closed — the AudioContext +
              MediaElementAudioSourceNode are tied to this element
              and can't be recreated. `preload="none"` keeps the
              network quiet until the user actually taps a filter. */}
          <audio
            ref={audioElRef}
            src={space.audioPreviewUrl ?? CLIP_PREVIEW_AUDIO_URL}
            crossOrigin="anonymous"
            preload="none"
            muted={clipMuted}
            style={{ display: "none" }}
          />
        </div>

        {/* ─── 6. Caption + Post-to + CTA ─────────────────────────
            Three stacked pieces:
              1. Caption input — ships into the timeline post body
                 / Clips caption depending on destination.
              2. Segmented "Post to" pill (Timeline · Clips · Both).
              3. The big green Post Clip CTA. */}
        <div className="p-5 pt-3 border-t border-ink-700/60 space-y-3">
          {/* Caption input. Single-line so the footer stays compact;
              240-char cap matches the platform's short-post ceiling.
              Live counter on the right keeps the limit visible
              without an external label. */}
          <div className="relative">
            <input
              type="text"
              value={caption}
              onChange={(e) => setCaption(e.target.value.slice(0, 240))}
              placeholder="Write a comment…"
              maxLength={240}
              aria-label="Clip caption"
              className="w-full h-11 rounded-xl bg-ink-900/60 border border-ink-700/60 pl-4 pr-14 text-sm text-white placeholder:text-ink-500 outline-none focus:border-ink-400 transition"
            />
            <span
              className={cn(
                "absolute right-3 top-1/2 -translate-y-1/2 text-[10px] tabular-nums font-semibold pointer-events-none",
                caption.length >= 220 ? "text-orange-300" : "text-ink-500"
              )}
            >
              {caption.length}/240
            </span>
          </div>

          {/* Segmented "Post to" switch. Single rounded container,
              three equal-width slots, the active slot reads as a
              white pill against the dark trough. Keyboard
              accessible via aria-pressed; clicking another slot
              flips the selection. */}
          <div
            role="radiogroup"
            aria-label="Post destination"
            className="grid grid-cols-3 p-1 rounded-xl bg-ink-900/60 border border-ink-700/60 gap-0.5"
          >
            {CLIP_POST_DESTINATIONS.map((d) => {
              const active = d.id === postDest;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setPostDest(d.id)}
                  role="radio"
                  aria-checked={active}
                  title={d.hint}
                  className={cn(
                    "h-9 rounded-lg text-[13px] font-bold transition",
                    active
                      ? "bg-white text-black shadow-sm"
                      : "text-ink-300 hover:text-white"
                  )}
                >
                  {d.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handlePost}
            disabled={posting || clipLength <= 0}
            className="
              w-full h-12 rounded-xl
              bg-green-500 hover:bg-green-400 active:bg-green-600
              text-white font-extrabold text-sm tracking-wide
              transition flex items-center justify-center gap-2
              disabled:opacity-60 disabled:cursor-not-allowed
            "
            style={{
              boxShadow:
                "0 0 18px rgba(34, 197, 94, 0.5), 0 0 36px rgba(34, 197, 94, 0.22)",
            }}
          >
            {posting ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                Posting clip…
              </>
            ) : (
              <>Post Clip</>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/* ─── Sub-components ─────────────────────────────────────────────── */

function Section({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode | null;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="px-5 py-4 border-t border-ink-700/60">
      <div className="text-[10px] uppercase tracking-widest font-bold text-ink-300 mb-2 inline-flex items-center gap-1.5">
        {icon && <span className="text-ink-300">{icon}</span>}
        {title}
      </div>
      {children}
    </div>
  );
}

/**
 * Tiny uppercase header used inside the Advanced drawer to label
 * each sub-group (Sizes, Video filter, Voice effects, Background
 * music) without giving any of them their own full Section
 * frame. Keeps the drawer scannable when expanded.
 */
function AdvancedHeading({
  icon,
  children,
}: {
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="text-[10px] uppercase tracking-widest font-bold text-ink-300 inline-flex items-center gap-1.5">
      {icon && <span className="text-ink-400">{icon}</span>}
      {children}
    </div>
  );
}

function ToggleChip({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "h-10 rounded-xl text-[12px] font-bold tracking-wide transition border",
        active
          ? "bg-white text-black border-white"
          : "bg-ink-900/50 text-ink-200 border-ink-600 hover:text-white hover:border-ink-400"
      )}
    >
      {label}
    </button>
  );
}

/* ── Live preview frame ────────────────────────────────────────────
 *
 * The preview functions as a real mini editor canvas: each of the
 * three movable elements (host PFP, soundwave, auto caption) is
 * positioned by a `Placement { xPct, yPct, scale }` and accepts
 * pointer-and-touch gestures via `useGestureOnFrame`. Drag updates
 * flow back to the parent via the `onPfpMove` / `onWaveMove` /
 * `onCaptionMove` props.
 *
 * Element interactions (after the latest UX pass):
 *   • Mouse / one-finger touch: free 1:1 drag, no collision
 *     pushback. Elements can overlap freely — the canvas trusts the
 *     creator to compose how they like.
 *   • Two-finger touch (mobile): drag + pinch-to-zoom in a single
 *     gesture; placement.scale follows the pinch ratio while the
 *     centroid drives translation.
 *   • Sliders + chips: still wired to the same placement state, so
 *     scaling via slider and pinching produce identical results. */
function ClipPreview({
  isAudio,
  backgroundUrl,
  recordedVideoUrl,
  startSec,
  endSec,
  host,
  showSoundwave,
  showHostCenter,
  waveColor,
  clipMuted,
  onToggleClipMute,
  activeCaption,
  captionStyle,
  activeWordIndex,
  fontStyle,
  videoFilter,
  pfpPlacement,
  wavePlacement,
  captionPlacement,
  onPfpMove,
  onWaveMove,
  onCaptionMove,
  onCaptionWidthChange,
}: {
  isAudio: boolean;
  backgroundUrl: string | null;
  /** Optional clip-source video URL — when present, the preview
   *  renders an autoplay-loop muted <video> in place of the static
   *  background image, and the trim handles drive its playhead. */
  recordedVideoUrl: string | null;
  /** Trim window start (seconds). The video element seeks to this
   *  whenever it changes so the preview always plays from the
   *  current trim-in handle. Ignored when `recordedVideoUrl` is
   *  null (static-background path). */
  startSec: number;
  /** Trim window end (seconds). Each `timeupdate` checks
   *  `currentTime >= endSec` and loops the video back to
   *  `startSec`, so the preview plays only the trimmed range
   *  on repeat. Ignored when `recordedVideoUrl` is null. */
  endSec: number;
  host: SpaceForClip["host"];
  showSoundwave: boolean;
  showHostCenter: boolean;
  waveColor: ClipWaveColor;
  clipMuted: boolean;
  onToggleClipMute: () => void;
  activeCaption: ClipCaptionSegment | null;
  captionStyle: "default" | "karaoke" | "oneword";
  activeWordIndex: number;
  fontStyle: ClipFontStyle;
  videoFilter: ClipVideoFilter;
  pfpPlacement: Placement;
  wavePlacement: Placement;
  captionPlacement: Placement & { widthPct: number };
  onPfpMove: (next: Placement) => void;
  onWaveMove: (next: Placement) => void;
  onCaptionMove: (next: Placement) => void;
  onCaptionWidthChange: (nextWidthPct: number) => void;
}) {
  // Resolve the active filter preset once so we can paint both the
  // CSS filter on the background layer and the optional tint /
  // grain overlay on top of it. NONE returns the first preset which
  // has `filter: "none"` so the JSX paths stay flat.
  const filterPreset =
    CLIP_VIDEO_FILTERS.find((f) => f.id === videoFilter) ??
    CLIP_VIDEO_FILTERS[0];

  // Active wave-color preset — drives both the soundwave bars'
  // fill/glow and the centered PFP's circular border so they read
  // as one accent.
  const waveColorPreset =
    CLIP_WAVE_COLORS.find((c) => c.id === waveColor) ??
    CLIP_WAVE_COLORS[0];
  // Ref to the frame element so the gesture math can compute
  // pointer coordinates relative to the preview's actual rendered
  // size, independent of the modal's outer scroll position.
  const frameRef = useRef<HTMLDivElement>(null);

  // Ref to the recorded-clip <video> element. Only mounted when
  // `recordedVideoUrl` is non-null. Used by the trim-window
  // enforcement effect below to seek + loop within [startSec,
  // endSec]. Stays null on the legacy static-background path so
  // the existing preview behavior is untouched.
  const videoRef = useRef<HTMLVideoElement>(null);

  // Trim-window enforcement for the recorded-clip preview:
  //   1. Whenever `startSec` changes (the user dragged the LEFT
  //      handle of ScrubBar), seek the video to that timestamp so
  //      the playhead snaps to the new in-point immediately.
  //   2. While playing, every `timeupdate` (~4×/sec in modern
  //      browsers) checks `currentTime >= endSec` and rewinds to
  //      `startSec` — the preview plays the trimmed range on a
  //      tight loop without needing a custom play/pause UI.
  // Both effects no-op when `recordedVideoUrl` is null (the legacy
  // static-background path doesn't mount the <video> at all).
  useEffect(() => {
    const v = videoRef.current;
    if (!v || recordedVideoUrl == null) return;
    // Avoid pointless seeks when we're already at startSec — keeps
    // the playhead smooth while the user is mid-drag.
    if (Math.abs(v.currentTime - startSec) > 0.05) {
      try {
        v.currentTime = startSec;
      } catch {
        // Some browsers throw when metadata isn't loaded yet; the
        // loadedmetadata listener below will catch up on the
        // next frame.
      }
    }
  }, [startSec, recordedVideoUrl]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || recordedVideoUrl == null) return;
    const onTimeUpdate = () => {
      // Loop back to startSec when we cross the trim-out handle.
      if (v.currentTime >= endSec) {
        try {
          v.currentTime = startSec;
        } catch {
          // Same fallback as above — harmless if metadata isn't
          // ready, the next tick will recover.
        }
      }
    };
    const onLoadedMetadata = () => {
      // Once metadata lands, snap the playhead to the current
      // start handle so the first paint matches the trim window.
      try {
        v.currentTime = startSec;
      } catch {
        /* no-op */
      }
    };
    v.addEventListener("timeupdate", onTimeUpdate);
    v.addEventListener("loadedmetadata", onLoadedMetadata);
    return () => {
      v.removeEventListener("timeupdate", onTimeUpdate);
      v.removeEventListener("loadedmetadata", onLoadedMetadata);
    };
  }, [startSec, endSec, recordedVideoUrl]);

  // One gesture handler per draggable element. Each accepts
  // pointer-and-touch input, supports pinch-to-zoom on multi-touch,
  // and never blocks based on neighbouring elements — the creator
  // can stack things however they want.
  const startPfpGesture = useGestureOnFrame(
    frameRef,
    pfpPlacement,
    onPfpMove
  );
  const startWaveGesture = useGestureOnFrame(
    frameRef,
    wavePlacement,
    onWaveMove
  );
  const startCaptionGesture = useGestureOnFrame(
    frameRef,
    captionPlacement,
    onCaptionMove
  );

  return (
    <div
      ref={frameRef}
      className="relative w-full aspect-[16/9] rounded-2xl overflow-hidden bg-black border border-ink-600 select-none"
    >
      {/* Background layer — two paths:
            1. recordedVideoUrl present (live-room "Create Clip"
               flow): render an autoplay-loop muted <video> sized
               to cover the frame. The trim-window effect above
               keeps the playhead inside [startSec, endSec], so
               this element handles the actual moving preview.
               Stays muted because (a) browsers gate autoplay on
               sound being off, and (b) the live room's audio is
               still playing behind the modal — unmuting would
               echo it.
            2. Static backgroundUrl (every existing call site —
               PostCard's Clip pill, /streams Replays, etc.):
               render the original CSS-background image div so
               existing flows are byte-identical.
          Both paths apply the same `filter` so video filter chips
          (Vibrant / B&W / Cinematic / etc.) grade either source. */}
      {recordedVideoUrl ? (
        <video
          ref={videoRef}
          src={recordedVideoUrl}
          // Muted + playsInline + autoPlay is the canonical recipe
          // for in-page autoplay on iOS Safari + Chrome. `loop`
          // is a backstop in case the trim-window effect misses a
          // tick on a paused tab — playback still resumes from
          // the file start, and the next timeupdate snaps it back
          // into the trim window.
          muted
          loop
          playsInline
          autoPlay
          preload="auto"
          className="absolute inset-0 w-full h-full object-cover transition-[filter] duration-300 ease-out"
          style={{ filter: filterPreset.filter }}
          aria-hidden
        />
      ) : (
        backgroundUrl && (
          <div
            className="absolute inset-0 transition-[filter] duration-300 ease-out"
            style={{
              backgroundImage: `url(${backgroundUrl})`,
              backgroundSize: "cover",
              backgroundPosition: "center",
              filter: filterPreset.filter,
            }}
          />
        )
      )}

      {/* Optional filter overlay — split-tone tints (Cinematic),
          warm vignette (Vintage), film grain (Grainy). Painted as a
          separate absolute layer with the preset's blend mode and
          opacity. Hidden when the preset doesn't define an
          overlayCss so no extra paint cost on plain Vibrant / B&W. */}
      {filterPreset.overlayCss && (
        <div
          className="absolute inset-0 pointer-events-none transition-opacity duration-300"
          style={{
            background: filterPreset.overlayCss,
            mixBlendMode:
              (filterPreset.overlayBlend as React.CSSProperties["mixBlendMode"]) ??
              "overlay",
            opacity: filterPreset.overlayOpacity ?? 0.7,
          }}
        />
      )}

      {/* Subtle gradient so any overlay text stays legible no
          matter how bright the meme art is. */}
      <div className="absolute inset-0 bg-gradient-to-b from-black/15 via-transparent to-black/65 pointer-events-none" />

      {/* Soundwave — draggable, animated CSS bars. The wrapper
          is positioned via the placement's xPct/yPct (translated
          to its own center) and scaled around its center so resize
          + drag feel like one motion. */}
      {showSoundwave && (
        <DraggableLayer
          placement={wavePlacement}
          onPointerDown={startWaveGesture}
          ariaLabel="Drag soundwave"
        >
          <div
            className="flex items-center justify-center gap-1"
            style={{
              transform: `scale(${wavePlacement.scale})`,
              transformOrigin: "center",
            }}
          >
            {Array.from({ length: 28 }).map((_, i) => (
              <span
                key={i}
                className="sigma-clip-wave-bar w-1.5 rounded-full"
                style={{
                  height: `${28 + ((i * 11) % 64)}px`,
                  animationDelay: `${(i % 8) * 0.1}s`,
                  // Bar fill + glow both come from the active wave
                  // color preset so the picker controls the whole
                  // accent in one move.
                  backgroundColor: waveColorPreset.base,
                  boxShadow: `0 0 8px ${waveColorPreset.glow}`,
                  opacity: 0.92,
                }}
              />
            ))}
          </div>
        </DraggableLayer>
      )}

      {/* Host PFP — draggable group of avatar + credentials block.
          The whole stack moves as one unit so the credentials stay
          tied to the avatar wherever the creator drops it. */}
      {showHostCenter && (
        <DraggableLayer
          placement={pfpPlacement}
          onPointerDown={startPfpGesture}
          ariaLabel="Drag host PFP and credentials"
        >
          <div
            className="flex flex-col items-center gap-2.5"
            style={{
              transform: `scale(${pfpPlacement.scale})`,
              transformOrigin: "center",
            }}
          >
            {/* SQUARE host PFP with a colored ring matching the selected wave
                accent.
                ⚠️ This was a CIRCLE, and the comment here used to explain how to
                escape the shared `<Avatar>` primitive — which renders a rounded
                SQUARE via an inline `borderRadius` that Tailwind's
                `rounded-full` cannot override. That escape was the bug, not the
                primitive: profile pictures are square (branding pass
                2026-09-22), so this now matches `<Avatar>` instead of working
                around it. The image is still rendered directly because the
                colored padding ring must track the same shape — the outer
                radius is the inner radius plus the 4px padding, so the ring
                stays concentric. Radii follow Avatar's own formula,
                max(5, size * 0.12). */}
            <div
              className="shadow-2xl"
              style={{
                padding: 4,
                borderRadius: Math.max(5, 140 * 0.12) + 4,
                backgroundColor: waveColorPreset.base,
                boxShadow: `0 0 36px ${waveColorPreset.glow}, 0 18px 48px rgba(0, 0, 0, 0.55)`,
              }}
            >
              <div
                className="overflow-hidden bg-ink-700 ring-2 ring-black flex items-center justify-center"
                style={{ width: 140, height: 140, borderRadius: Math.max(5, 140 * 0.12) }}
              >
                {host.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={host.avatarUrl}
                    alt={host.username}
                    className="w-full h-full object-cover"
                    draggable={false}
                  />
                ) : (
                  <span
                    className="text-white font-extrabold"
                    style={{ fontSize: 56 }}
                  >
                    {(host.displayName ?? host.username)
                      .slice(0, 1)
                      .toUpperCase()}
                  </span>
                )}
              </div>
            </div>

            {/* Credentials block — display name + @handle + badges. */}
            <div className="flex flex-col items-center gap-0.5 max-w-full">
              <div className="flex items-center gap-1.5 max-w-full">
                <span
                  className="text-[15px] font-extrabold text-white truncate drop-shadow"
                  style={{ textShadow: "0 1px 4px rgba(0,0,0,0.7)" }}
                >
                  {host.displayName ?? host.username}
                </span>
                {host.badges && host.badges.length > 0 && (
                  <BadgeRow badges={host.badges} size={14} max={3} />
                )}
              </div>
              <div
                className="text-[12px] text-ink-100 font-semibold drop-shadow"
                style={{ textShadow: "0 1px 3px rgba(0,0,0,0.7)" }}
              >
                @{host.username}
              </div>
            </div>
          </div>
        </DraggableLayer>
      )}

      {/* Top-left mute toggle. Same chrome family as the
          ClipViewerModal mute button (h-8 w-8 rounded-full
          bg-black/65 with a hairline border + backdrop blur) so
          mute reads as the same control across the editor and the
          consumer-side viewer. The button sits above every other
          overlay (z-30) so dragged elements never cover it. */}
      <button
        type="button"
        onClick={onToggleClipMute}
        aria-label={clipMuted ? "Unmute clip" : "Mute clip"}
        aria-pressed={clipMuted}
        title={clipMuted ? "Unmute" : "Mute"}
        className="absolute top-3 left-3 z-30 h-8 w-8 rounded-full bg-black/65 backdrop-blur border border-white/30 inline-flex items-center justify-center text-white hover:bg-black/85 transition"
      >
        {clipMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
      </button>

      {/* Active auto-caption — draggable text block. Picks up the
          active font preset's classes + inline style. Cycles on
          the parent's 3.2s interval so the creator can audition
          each caption in the preview before exporting.
          Three render modes (driven by `captionStyle`):
            • default  — full segment text, centered.
            • karaoke  — per-word spans; the word at
              `activeWordIndex` glows green, past words dim.
            • oneword  — only the active word renders, large and
              centered. The word swaps out as the timer ticks.
          All modes stay draggable + resizable (widthPct/scale). */}
      {activeCaption && (
        <CaptionLayer
          placement={captionPlacement}
          frameRef={frameRef}
          fontStyle={fontStyle}
          caption={activeCaption}
          captionStyle={captionStyle}
          activeWordIndex={activeWordIndex}
          onPointerDown={startCaptionGesture}
          onWidthChange={onCaptionWidthChange}
        />
      )}

      {/* Permanent Sigma watermark — bottom-right corner, ~35%
          opacity. NOT controllable from the editor: it ships on
          every clip Sigma renders so attribution stays intact even
          when someone downloads the MP4 and reposts elsewhere.
          Backend encoder bakes the same mark into the final video
          at the same coordinates, so what the creator sees here
          matches the exported file 1:1. */}
      <div
        className="absolute bottom-3 right-3 pointer-events-none select-none flex items-center gap-1.5"
        style={{ opacity: 0.35 }}
        aria-hidden
      >
        <SigmaMark size={20} />
        <span
          className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-white drop-shadow"
          style={{ textShadow: "0 1px 2px rgba(0, 0, 0, 0.65)" }}
        >
          Sigma
        </span>
      </div>
    </div>
  );
}

/* ── Drag layer + size slider primitives ──────────────────────────
 *
 * `DraggableLayer` positions a child block at the placement's
 * (xPct, yPct) using transform-translate so we don't have to fight
 * width/height for centering. It enables pointer events only on
 * itself; the dashed hover outline is the visual cue that the
 * element can be dragged. */
function DraggableLayer({
  placement,
  onPointerDown,
  ariaLabel,
  className,
  children,
}: {
  placement: Placement;
  onPointerDown: (e: React.PointerEvent) => void;
  ariaLabel: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role="button"
      aria-label={ariaLabel}
      tabIndex={0}
      onPointerDown={onPointerDown}
      className={cn(
        "absolute group",
        // Dashed outline pops on hover so the editor reads as a
        // real canvas — clear "you can drag this" affordance
        // without overpowering the static preview look.
        "rounded-md outline outline-2 outline-transparent hover:outline-white/50",
        "cursor-grab active:cursor-grabbing transition",
        className
      )}
      style={{
        left: `${placement.xPct}%`,
        top: `${placement.yPct}%`,
        transform: "translate(-50%, -50%)",
        touchAction: "none",
      }}
    >
      {children}
    </div>
  );
}

function SizeSlider({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (next: number) => void;
}) {
  return (
    <div className="mt-3">
      <div className="flex items-center justify-between text-[11px] mb-1">
        <span className="text-ink-300 font-semibold">{label}</span>
        <span className="text-ink-400 tabular-nums">
          {Math.round(value * 100)}%
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="sigma-clip-scrub-handle w-full"
        aria-label={label}
      />
    </div>
  );
}

/**
 * Single-row inline slider used by the compacted editor sections —
 * label on the left, full-width range in the middle, percentage
 * readout on the right. Roughly half the vertical footprint of
 * SizeSlider so a section can stack three of these without
 * dominating the modal.
 */
function MiniSlider({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (next: number) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-[11px] text-ink-300 font-semibold w-12 shrink-0">
        {label}
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="sigma-clip-scrub-handle flex-1"
        aria-label={label}
      />
      <span className="text-[10px] text-ink-400 tabular-nums w-9 text-right">
        {Math.round(value * 100)}%
      </span>
    </div>
  );
}

/* ── Caption layer — drag, resize, and karaoke ───────────────────────
 *
 * The caption block has three responsibilities the other draggable
 * layers don't share:
 *   1. Width control — `widthPct` controls the box's horizontal
 *      span so longer captions wrap across multiple lines instead
 *      of clipping. Drives `width` on the wrapper, plus a small
 *      drag handle on the right edge for direct manipulation.
 *   2. Karaoke rendering — when `karaokeMode` is on, the active
 *      caption splits into per-word spans; the word at
 *      `activeWordIndex` lights up green while past words dim and
 *      future words sit at full white. With karaoke off, the whole
 *      caption renders as one block in the active font.
 *   3. Pointer routing — the resize handle stops drag propagation
 *      via `stopPropagation` so dragging the handle never triggers
 *      the move gesture on the caption body.
 */
function CaptionLayer({
  placement,
  frameRef,
  fontStyle,
  caption,
  captionStyle,
  activeWordIndex,
  onPointerDown,
  onWidthChange,
}: {
  placement: Placement & { widthPct: number };
  frameRef: React.RefObject<HTMLDivElement | null>;
  fontStyle: ClipFontStyle;
  caption: ClipCaptionSegment;
  captionStyle: "default" | "karaoke" | "oneword";
  activeWordIndex: number;
  onPointerDown: (e: React.PointerEvent) => void;
  onWidthChange: (nextWidthPct: number) => void;
}) {
  // Drag-to-resize on the right edge. Translates pointer-x deltas
  // into widthPct deltas using the frame's bounding rect so the
  // resize feels equally responsive at any modal width. Doubled
  // (×2) because the box is centered, so growing one edge by N
  // pixels grows the rendered width by 2N.
  const handleResize = (e: React.PointerEvent) => {
    const frame = frameRef.current;
    if (!frame) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = frame.getBoundingClientRect();
    if (rect.width === 0) return;
    const startX = e.clientX;
    const startWidth = placement.widthPct;
    const target = e.currentTarget as HTMLElement;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    const onMove = (ev: PointerEvent) => {
      const dxPct = ((ev.clientX - startX) / rect.width) * 100 * 2;
      const next = Math.max(20, Math.min(96, startWidth + dxPct));
      onWidthChange(next);
    };
    const onUp = () => {
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
      try {
        target.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
  };

  return (
    <div
      role="button"
      aria-label="Drag caption — drag right edge to resize"
      tabIndex={0}
      onPointerDown={onPointerDown}
      className={cn(
        "absolute group",
        "rounded-md outline outline-2 outline-transparent hover:outline-white/50",
        "cursor-grab active:cursor-grabbing transition"
      )}
      style={{
        left: `${placement.xPct}%`,
        top: `${placement.yPct}%`,
        transform: "translate(-50%, -50%)",
        width: `${placement.widthPct}%`,
        touchAction: "none",
      }}
    >
      <div
        className="px-3 py-1.5 text-center"
        style={{
          transform: `scale(${placement.scale})`,
          transformOrigin: "center",
        }}
      >
        {captionStyle === "oneword" ? (
          // One Word: only the active word renders, ~2.5× the
          // default caption font size so it lands as the focal
          // point. Wrapper width still respects placement.widthPct
          // so resize behaviour is identical to the other modes.
          <p
            className={cn(
              "inline-block max-w-full break-words drop-shadow",
              "leading-none",
              fontStyle.className
            )}
            style={{
              ...fontStyle.style,
              fontSize: "3.75rem",
              letterSpacing:
                (fontStyle.style?.letterSpacing as string) ?? "0.02em",
            }}
          >
            {caption.words[activeWordIndex]?.text ?? ""}
          </p>
        ) : captionStyle === "karaoke" ? (
          <p
            className={cn(
              "inline-block max-w-full break-words drop-shadow",
              "leading-tight",
              fontStyle.className
            )}
            style={{
              ...fontStyle.style,
              fontSize: "1.5rem",
            }}
          >
            {caption.words.map((w, i) => {
              const isActive = i === activeWordIndex;
              const isPast = i < activeWordIndex;
              return (
                <span
                  key={`${i}-${w.text}`}
                  className={cn(
                    "transition-colors duration-150",
                    isActive && "text-green-300",
                    isPast && "text-white/60",
                    !isActive && !isPast && "text-white"
                  )}
                  style={
                    isActive
                      ? {
                          textShadow:
                            "0 0 8px rgba(74, 222, 128, 0.85), 0 0 18px rgba(74, 222, 128, 0.45)",
                        }
                      : undefined
                  }
                >
                  {w.text}
                  {i < caption.words.length - 1 ? " " : ""}
                </span>
              );
            })}
          </p>
        ) : (
          <p
            className={cn(
              "inline-block max-w-full break-words drop-shadow",
              "leading-tight",
              fontStyle.className
            )}
            style={{
              ...fontStyle.style,
              fontSize: "1.5rem",
            }}
          >
            {caption.text}
          </p>
        )}
      </div>

      {/* Right-edge resize handle. Lives at the right edge of the
          caption box, has its own pointer capture, and stops the
          parent's drag gesture so dragging the handle never moves
          the caption. The handle stays subtle until the caption
          group is hovered, then becomes visible as a white
          vertical bar — TikTok-ish "grip" cue. */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize caption width"
        onPointerDown={handleResize}
        className="absolute top-1/2 -translate-y-1/2 right-[-8px] h-12 w-3 rounded-full bg-white/0 group-hover:bg-white/80 transition cursor-ew-resize"
        style={{ touchAction: "none" }}
      />
    </div>
  );
}

/* ── Wave color chip ──────────────────────────────────────────────
 *
 * Compact circular swatch for the soundwave/PFP accent picker.
 * Renders as a colored disc; the active selection picks up an
 * outer white ring so the choice reads at a glance even in the
 * compact 5-color row. */
function WaveColorChip({
  preset,
  active,
  onClick,
}: {
  preset: ClipWaveColorPreset;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={`${preset.label} accent`}
      title={preset.label}
      className={cn(
        // Halved from h-8/w-8 (32px) → h-4/w-4 (16px). Active-state
        // ring tightened (ring-2 → ring-[1.5px], offset 2 → 1) so it
        // reads as a halo around the smaller disc rather than
        // dominating it.
        "h-4 w-4 rounded-full transition relative",
        active
          ? "ring-[1.5px] ring-white ring-offset-1 ring-offset-ink-950 scale-110"
          : "ring-1 ring-white/20 hover:scale-110"
      )}
      style={{
        backgroundColor: preset.base,
        boxShadow: active ? `0 0 8px ${preset.glow}` : undefined,
      }}
    />
  );
}

/* ── Caption-style toggle — Karaoke / One Word ────────────────────
 *
 * Same rounded-pill chrome as the visual ToggleChip but tuned for
 * the caption-style row: a Sparkles icon that lights up green when
 * active, the label, and a small On/Off marker on the right side.
 * Mutual exclusion is the caller's job — toggling either chip flips
 * the other off in CreateClipModal. */
function CaptionStyleToggle({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "h-11 rounded-xl border text-[12px] font-bold tracking-wide transition flex items-center justify-between px-3",
        active
          ? "bg-green-500/15 border-green-400 text-white"
          : "bg-ink-900/50 border-ink-600 text-ink-200 hover:text-white hover:border-ink-400"
      )}
    >
      <span className="inline-flex items-center gap-2 min-w-0">
        <Sparkles
          size={13}
          className={active ? "text-green-300" : "text-ink-400"}
        />
        <span className="truncate">{label}</span>
      </span>
      <span
        className={cn(
          "shrink-0 text-[10px] uppercase tracking-widest font-extrabold",
          active ? "text-green-300" : "text-ink-400"
        )}
      >
        {active ? "On" : "Off"}
      </span>
    </button>
  );
}

/* ── Filter chip — preview tile + label ───────────────────────────── */
function FilterChip({
  preset,
  active,
  onClick,
}: {
  preset: ClipVideoFilterPreset;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "group relative h-11 rounded-lg overflow-hidden border transition",
        active
          ? "border-white ring-2 ring-white/40"
          : "border-ink-600 hover:border-ink-400"
      )}
    >
      {/* Tiny preview tile — a tropical Picsum frame run through the
          same filter recipe, so each chip shows the actual look the
          encoder will produce. Smaller (h-11 ≈ 44px) than before so
          the filter row sits at the same visual weight as the voice-
          effect chips below it. */}
      <div
        className="absolute inset-0 bg-cover bg-center"
        style={{
          backgroundImage:
            "url(https://picsum.photos/seed/sigma-clip-filter-preview/240/160)",
          filter: preset.filter,
        }}
      />
      {preset.overlayCss && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background: preset.overlayCss,
            mixBlendMode:
              (preset.overlayBlend as React.CSSProperties["mixBlendMode"]) ??
              "overlay",
            opacity: preset.overlayOpacity ?? 0.7,
          }}
        />
      )}
      <span className="absolute inset-x-0 bottom-0 px-1 py-0.5 text-[9px] font-extrabold uppercase tracking-widest text-white text-center bg-gradient-to-t from-black/85 to-transparent">
        {preset.label}
      </span>
    </button>
  );
}

/* ── Dual-handle scrub bar ───────────────────────────────────────── */

function ScrubBar({
  startSec,
  endSec,
  totalSec,
  onChange,
}: {
  startSec: number;
  endSec: number;
  totalSec: number;
  onChange: (start: number, end: number) => void;
}) {
  const startPct = (startSec / totalSec) * 100;
  const endPct = (endSec / totalSec) * 100;
  const minGapSec = 1; // can't drag handles closer than 1 second

  return (
    <div>
      {/* Visual track — a black bar with a green selected region
          between the two handles. The two range inputs sit on top
          (transparent thumbs) and drive the actual values. */}
      <div className="relative h-10 px-1">
        {/* Background track */}
        <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-1.5 rounded-full bg-ink-700" />
        {/* Selected region */}
        <div
          className="absolute top-1/2 -translate-y-1/2 h-1.5 rounded-full bg-green-500"
          style={{
            left: `${startPct}%`,
            right: `${100 - endPct}%`,
            boxShadow: "0 0 8px rgba(34, 197, 94, 0.65)",
          }}
        />
        {/* Start handle. Uses .sigma-clip-scrub-handle from
            globals.css to swap the native thumb for a 16px white
            disc with a green ring.

            Each input's HIT AREA is clipped to its own side of the
            midpoint between the handles: stacked full-width ranges
            otherwise let the last input in DOM capture every press —
            the start thumb was unreachable by mouse and native
            jump-to-click could collapse the window. (pointer-events
            on the thumb pseudo is NOT honored by Chromium, so
            clip-path is the cross-engine fix — same recipe as the
            Clip Studio timeline.) Keyboard focus is unaffected. */}
        <input
          type="range"
          min={0}
          max={totalSec}
          step={1}
          value={startSec}
          onChange={(e) => {
            const v = Math.min(Number(e.target.value), endSec - minGapSec);
            onChange(Math.max(0, v), endSec);
          }}
          aria-label="Clip start"
          className="sigma-clip-scrub-handle absolute inset-0 w-full"
          style={{
            clipPath: `inset(0 ${(100 - (startPct + endPct) / 2).toFixed(2)}% 0 0)`,
          }}
        />
        {/* End handle */}
        <input
          type="range"
          min={0}
          max={totalSec}
          step={1}
          value={endSec}
          onChange={(e) => {
            const v = Math.max(Number(e.target.value), startSec + minGapSec);
            onChange(startSec, Math.min(totalSec, v));
          }}
          aria-label="Clip end"
          className="sigma-clip-scrub-handle absolute inset-0 w-full"
          style={{
            clipPath: `inset(0 0 0 ${((startPct + endPct) / 2).toFixed(2)}%)`,
          }}
        />
      </div>

      <div className="flex items-center justify-between text-[11px] text-ink-300 font-semibold tabular-nums mt-1">
        <span>
          Start <span className="text-white">{formatClipSeconds(startSec)}</span>
        </span>
        <span>
          End <span className="text-white">{formatClipSeconds(endSec)}</span>
        </span>
        <span className="text-ink-400">
          Source {formatClipSeconds(totalSec)}
        </span>
      </div>
    </div>
  );
}

/* ── Auto-caption generator ──────────────────────────────────────────
 *
 * Real STT runs server-side against the source recording during the
 * encode step — this helper produces plausible-looking timed
 * captions so the editor preview can demo what the final clip will
 * look like before that pipeline exists. Every caption gets ~3.2s
 * of screen time, which lines up with the parent component's
 * cycling interval so the preview frame and the caption list stay
 * in lockstep.
 *
 * Determinism: seeded by the source space's id so every visit to
 * the same clip surfaces the same caption sequence. Dragging the
 * scrub handles re-runs the function with new bounds, mirroring
 * how a real STT pipeline would re-segment after a trim.
 */
const STT_PHRASE_POOL: string[] = [
  "Here's the thing nobody tells you.",
  "Most founders are too cautious — that's the gap.",
  "The product is the marketing.",
  "Build in public. Ship daily.",
  "Liquidity is destiny.",
  "We never planned for this kind of scale.",
  "What we missed early: distribution beats IP.",
  "It's the network, not the protocol.",
  "Compounding works in attention too.",
  "Stop optimizing the form. Optimize the funnel.",
  "Sigma rewards the people who actually show up.",
  "If your edge is a secret, you don't have one yet.",
];

const PER_CAPTION_SEC = 3.2;
const MAX_CAPTIONS = 8;

interface ClipCaptionWord {
  text: string;
  startSec: number;
  endSec: number;
}

interface ClipCaptionSegment {
  startSec: number;
  endSec: number;
  text: string;
  /** Per-word timing inside the segment. Used by the karaoke
   *  highlight + by the encoder to align words to the source audio.
   *  In the editor preview these are evenly spaced; production STT
   *  produces real timestamps proportional to phoneme density. */
  words: ClipCaptionWord[];
}

function generateClipCaptions(
  startSec: number,
  endSec: number,
  seed: string
): ClipCaptionSegment[] {
  const length = Math.max(0, endSec - startSec);
  if (length < 2) return [];

  // Tiny deterministic hash → offset into the phrase pool. Different
  // spaces produce different starting points so the demo doesn't
  // always read the same first caption.
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h = (h ^ seed.charCodeAt(i)) >>> 0;
    h = (h * 16777619) >>> 0;
  }

  const count = Math.max(
    1,
    Math.min(MAX_CAPTIONS, Math.floor(length / PER_CAPTION_SEC))
  );
  const out: ClipCaptionSegment[] = [];
  let t = startSec;
  for (let i = 0; i < count; i++) {
    const text = STT_PHRASE_POOL[(h + i) % STT_PHRASE_POOL.length];
    const next = i === count - 1 ? endSec : Math.min(endSec, t + PER_CAPTION_SEC);
    // Word-level timing — even spacing across the segment. The
    // encoder will replace this with real STT timestamps; the
    // preview just needs something sequential to power the karaoke
    // highlight.
    const tokens = text.split(/\s+/).filter(Boolean);
    const dur = Math.max(0.1, next - t);
    const wordDur = dur / Math.max(1, tokens.length);
    const words: ClipCaptionWord[] = tokens.map((tok, idx) => ({
      text: tok,
      startSec: t + idx * wordDur,
      endSec: t + (idx + 1) * wordDur,
    }));
    out.push({ startSec: t, endSec: next, text, words });
    t = next;
  }
  return out;
}

/* ── Voice-effect Web Audio graph builders ────────────────────────
 *
 * Each branch of `buildEffectChain` wires the source node into a
 * different processing chain that ends at `ctx.destination`. The
 * editor only ever has one chain alive at a time — the previous
 * one is torn down before this runs, so we don't worry about
 * disconnecting per-node here.
 *
 * Reverb is the marquee filter: a procedural impulse response
 * (3.2s decay, exponent 2) plus a wet/dry mix that leans heavily
 * wet (0.85 wet, 0.35 dry). That recipe lands the sound in
 * cathedral-style "voice in your head" territory familiar from
 * motivational montage clips. The other filters are practical
 * Web Audio idioms: a feedback delay for Echo, a low-pass +
 * low-shelf boost combined with playbackRate=0.82 to drop the
 * pitch for Deep Voice, and a band-pass + soft WaveShaper drive
 * for Radio. */
function buildEffectChain(
  ctx: AudioContext,
  source: AudioNode,
  effect: ClipAudioEffect,
  audio: HTMLAudioElement
): void {
  switch (effect) {
    case "NONE": {
      source.connect(ctx.destination);
      return;
    }
    case "REVERB": {
      const conv = ctx.createConvolver();
      conv.buffer = generateImpulseResponse(ctx, 3.2, 2);
      const dryGain = ctx.createGain();
      dryGain.gain.value = 0.35;
      const wetGain = ctx.createGain();
      wetGain.gain.value = 0.85;
      // Dry path
      source.connect(dryGain);
      dryGain.connect(ctx.destination);
      // Wet path through the convolver
      source.connect(conv);
      conv.connect(wetGain);
      wetGain.connect(ctx.destination);
      return;
    }
    case "ECHO": {
      const delay = ctx.createDelay(2);
      delay.delayTime.value = 0.32;
      const feedback = ctx.createGain();
      feedback.gain.value = 0.45;
      delay.connect(feedback);
      feedback.connect(delay);
      // Dry
      source.connect(ctx.destination);
      // Wet
      source.connect(delay);
      delay.connect(ctx.destination);
      return;
    }
    case "DEEP": {
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 1800;
      const ls = ctx.createBiquadFilter();
      ls.type = "lowshelf";
      ls.frequency.value = 250;
      ls.gain.value = 9;
      source.connect(lp);
      lp.connect(ls);
      ls.connect(ctx.destination);
      // Drop the pitch by slowing the source. Real production
      // would use a pitch shifter that preserves duration, but for
      // a 6-second preview the playbackRate trick lands close
      // enough to demo the effect.
      audio.playbackRate = 0.82;
      return;
    }
    case "RADIO": {
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 1700;
      bp.Q.value = 1.4;
      const ws = ctx.createWaveShaper();
      ws.curve = makeDistortionCurve(18);
      const out = ctx.createGain();
      out.gain.value = 0.9;
      source.connect(bp);
      bp.connect(ws);
      ws.connect(out);
      out.connect(ctx.destination);
      return;
    }
  }
}

/** Procedural impulse response — white noise with exponential
 *  decay. Stereo so the reverb tail spreads naturally across
 *  speakers. `decay` controls how steeply the tail falls off; 2 is
 *  a balanced "open hall" curve for the Reverb preset. */
function generateImpulseResponse(
  ctx: AudioContext,
  durationSec: number,
  decay: number
): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(2, length, sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      data[i] =
        (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
    }
  }
  return buffer;
}

/** Standard "soft saturation" curve — small `amount` values give a
 *  gentle drive that sounds like a pushed AM-radio speaker without
 *  turning the audio into noise. The Float32Array is built on an
 *  explicit ArrayBuffer (rather than letting the runtime pick a
 *  SharedArrayBuffer) so it matches the WaveShaperNode.curve
 *  setter's `Float32Array<ArrayBuffer>` type signature. */
function makeDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const samples = 256;
  const buffer = new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(buffer);
  const k = amount;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] =
      ((3 + k) * x * 20 * (Math.PI / 180)) /
      (Math.PI + k * Math.abs(x));
  }
  return curve;
}

/* ── Music picker (popover over CLIP_MUSIC_TRACKS) ───────────────── */

function MusicPicker({
  open,
  onToggle,
  selected,
  onSelect,
}: {
  open: boolean;
  onToggle: () => void;
  selected: ClipMusicTrack | null;
  onSelect: (track: ClipMusicTrack | null) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);

  // Click-outside closes the popover so it doesn't trap clicks on
  // the rest of the modal.
  useEffect(() => {
    if (!open) return;
    function onPointer(e: PointerEvent) {
      if (
        rootRef.current &&
        !rootRef.current.contains(e.target as Node)
      ) {
        // Toggle closed via the parent's setter
        onToggle();
      }
    }
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Group tracks by category for a tidy scrollable list.
  const grouped = useMemo(() => {
    const map = new Map<string, ClipMusicTrack[]>();
    for (const t of CLIP_MUSIC_TRACKS) {
      const arr = map.get(t.category) ?? [];
      arr.push(t);
      map.set(t.category, arr);
    }
    return Array.from(map.entries());
  }, []);

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full h-11 rounded-xl bg-ink-800 border border-ink-600 px-3 flex items-center gap-2 text-left hover:border-ink-400 transition"
      >
        <Music size={14} className="text-ink-300 shrink-0" />
        {selected ? (
          <>
            <span className="text-sm font-bold text-white truncate flex-1">
              {selected.name}
            </span>
            <span className="text-[10px] uppercase tracking-wider text-ink-400 font-bold shrink-0">
              {selected.category}
            </span>
            <span className="text-[11px] text-ink-300 tabular-nums shrink-0">
              {formatClipSeconds(selected.durationSec)}
            </span>
          </>
        ) : (
          <span className="text-sm text-ink-300 flex-1">
            None — original audio only
          </span>
        )}
      </button>

      {open && (
        <div className="absolute z-20 left-0 right-0 mt-1 max-h-72 overflow-y-auto rounded-xl border border-ink-600 bg-ink-800 shadow-2xl py-1.5">
          <button
            type="button"
            onClick={() => onSelect(null)}
            className={cn(
              "w-full text-left px-3 py-2 text-sm font-semibold hover:bg-ink-800/60 transition",
              selected === null ? "text-white" : "text-ink-200"
            )}
          >
            No background music
          </button>
          {grouped.map(([cat, tracks]) => (
            <div key={cat} className="mt-1">
              <div className="px-3 py-1 text-[10px] uppercase tracking-widest font-bold text-ink-400">
                {cat}
              </div>
              {tracks.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onSelect(t)}
                  aria-pressed={selected?.id === t.id}
                  className={cn(
                    "w-full px-3 py-2 flex items-center gap-2 text-left hover:bg-ink-800/60 transition",
                    selected?.id === t.id && "bg-ink-800/40"
                  )}
                >
                  <Music
                    size={12}
                    className={
                      selected?.id === t.id
                        ? "text-green-300"
                        : "text-ink-400"
                    }
                  />
                  <span className="text-[13px] font-bold text-white truncate flex-1">
                    {t.name}
                  </span>
                  <span className="text-[11px] text-ink-300 tabular-nums shrink-0">
                    {formatClipSeconds(t.durationSec)}
                  </span>
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

