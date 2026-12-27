"use client";

// ============================================================================
// CreateClipStudio — the V2 clip editor ("Clip Studio").
//
// A ground-up redesign of src/components/post/CreateClipModal.tsx that keeps
// EVERY mechanic the legacy editor ships (see the parity contract below) and
// reshapes the surface into a native-feeling mobile video editor: big canvas,
// filmstrip timeline, horizontal tool dock with swappable panels — TikTok /
// CapCut / Reels grammar in the Sigma dark-cyber-green system.
//
// THE LEGACY EDITOR IS NOT TOUCHED. It has 5 live call sites (ClipButton,
// ClipViewerModal, MobileLiveLayout, liveroom NewLiveRoomPreview, launchpad
// LaunchDetailModal); this component is prop-superset-compatible so the swap
// is mechanical when greenlit:
//   <CreateClipModal open onClose space viewerAvatarUrl recordedVideoUrl />
//     → <CreateClipStudio ...same props />  (+ optional reactionTo /
//        reactionCatalog / token)
//
// PARITY CONTRACT (everything preserved from the legacy editor):
//   • portal to body, z-[200] black/80 blur backdrop, scrim-click + Esc close,
//     body scroll-lock, 560px sheet, max-h-[88vh], bottom-sheet on mobile
//   • isAudio derivation (STAGE = video, else audio), totalSec 4:32 fallback
//   • trim: dual green handles, 1s min gap, recorded → full range, else 0–30s;
//     trim drives the recorded <video> live (seek on start, loop at end,
//     snap on loadedmetadata) — dragging IS auditioning, no play/pause UI
//   • auto captions: deterministic fake STT (FNV-1a over space.id, 3.2s
//     segments, max 8, empty under 2s), 3.2s cycler, 60ms karaoke word
//     ticker, default/karaoke/one-word modes, drag + pinch + width resize
//   • 6 CLIP_FONT_STYLES (same webfont injection, same <link> id — never
//     double-injects next to the legacy editor), 6 CLIP_VIDEO_FILTERS with
//     overlay blends, 5 CLIP_AUDIO_EFFECTS with the real Web-Audio chains
//     (convolver reverb, 320ms echo, deep lowpass + 0.82 rate, radio
//     bandpass + waveshaper) + 6s audition + once-only source node +
//     always-mounted hidden <audio>
//   • 24-track label-only music library, wave/PFP audio visuals with the 7
//     CLIP_WAVE_COLORS, drag/pinch placement system (0.4–2.2 scale, 2–98%
//     position, rebaseline on pointer add/remove, no collision pushback)
//   • caption input (240 cap, orange at 220), Post-to segment (Timeline /
//     Clips / Both, default BOTH, white-active), Post CTA (green glow,
//     disabled while posting or clipLength <= 0, fake 1.2s roundtrip)
//   • permanent Σ "Sigma" watermark bottom-right at 0.35 — encoder parity
//
// NEW IN STUDIO (all persisted via StudioExportPayload in lib/clip-studio):
//   • Reactions — react to an existing clip X/TikTok-style: the source clip
//     becomes the base layer and your REAL camera (getUserMedia, mirrored)
//     composites over it as a draggable Bubble / Card / Green-screen layer.
//     Recording is a timed take (2:00 cap) — capture itself stays stubbed,
//     matching every other recorder in the app (no MediaRecorder exists).
//   • Speed (0.5–3×, live playbackRate), per-channel Volume mix (original
//     drives the hidden audio element for real), free Text overlays (fonts +
//     wave-color palette), Sigma-native Sticker tray (Σ / ◆ / +$ ticker /
//     LIVE / 69K / degen set), token context chip ($TICK + bonding % from
//     the house mcap/69k formula) stamped into the payload.
//
// `viewerAvatarUrl` — dead in the legacy editor — is USED again here: it is
// the camera-denied/idle fallback tile in reaction mode.
// ============================================================================

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  AudioLines,
  Camera,
  CameraOff,
  Captions,
  Check,
  Gauge,
  Loader2,
  Mic,
  Music,
  Palette,
  PictureInPicture2,
  Plus,
  Sparkles,
  Square,
  Sticker as StickerIcon,
  Trash2,
  Type,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from "lucide-react";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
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
  type ClipMusicTrack,
  type ClipPostDestination,
  type ClipVideoFilter,
  type ClipWaveColor,
} from "@/lib/clip-editor";
import {
  DEFAULT_STUDIO_SPEED,
  DEFAULT_VOLUME_MIX,
  MAX_STICKER_LAYERS,
  MAX_TEXT_LAYERS,
  MAX_TEXT_LENGTH,
  REACTION_LAYOUTS,
  REACTION_MAX_SEC,
  STUDIO_SPEEDS,
  STUDIO_STICKERS,
  bondingPctOf,
  formatSpeed,
  type ReactionLayout,
  type ReactionSourceClip,
  type StudioExportPayload,
  type StudioPlacement,
  type StudioSpeed,
  type StudioStickerLayer,
  type StudioTextLayer,
  type StudioTokenContext,
  type StudioVolumeMix,
} from "@/lib/clip-studio";
import { DEMO_MODE } from "@/lib/demoMode";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { cn } from "@/lib/utils";

/* ========================================================================== */
/* Constants shared with the legacy editor (same values, same link id)        */
/* ========================================================================== */

/** Same Sintel fallback the legacy editor uses for voice-effect auditions. */
const CLIP_PREVIEW_AUDIO_URL =
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4";

const AUDIO_PREVIEW_MS = 6000;

/** SAME id as the legacy editor — whichever mounts first injects the fonts,
 *  the other becomes a no-op. Keeps both editors coexisting during rollout. */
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

const DEFAULT_CLIP_LENGTH_SEC = 30;

/** Filter-chip thumbnail — same seed as the legacy editor for parity. */
const FILTER_PREVIEW_URL =
  "https://picsum.photos/seed/sigma-clip-filter-preview/240/160";

/* ========================================================================== */
/* Props                                                                      */
/* ========================================================================== */

/** Structurally identical to the legacy (non-exported) SpaceForClip, exported
 *  here so call sites can type against the studio directly. */
export interface StudioSpaceForClip {
  id: string;
  title: string;
  backgroundUrl: string | null;
  mode?: "AUDIO" | "STAGE" | "PODCAST" | "TRADE" | null;
  durationSec?: number;
  audioPreviewUrl?: string | null;
  host: {
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    badges?: UserBadge[];
  };
}

export interface CreateClipStudioProps {
  open: boolean;
  onClose: () => void;
  space: StudioSpaceForClip;
  /** Fallback tile for the reaction camera when permission is idle/denied. */
  viewerAvatarUrl?: string | null;
  /** Live-room recorded-clip mode — identical semantics to the legacy prop. */
  recordedVideoUrl?: string | null;
  /** Open directly in reaction mode over this clip (e.g. from the Clips
   *  modal rail "React" action). */
  reactionTo?: ReactionSourceClip | null;
  /** Clips offered by the in-editor React picker. Callers usually map the
   *  Clips reel they already hold (MockClip[] / Clip rows) into this. */
  reactionCatalog?: ReactionSourceClip[];
  /** Token identity of the source room, when it has one — renders the $TICK
   *  bonding chip and stamps the mint into the export payload. */
  token?: StudioTokenContext | null;
}

/* ========================================================================== */
/* Fake STT captions (parity with the legacy generator)                       */
/* ========================================================================== */

// Verbatim copy of the legacy pool — same space.id must yield the SAME
// caption text in both editors during the rollout overlap.
const STT_PHRASE_POOL = [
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
  words: ClipCaptionWord[];
}

/** Deterministic per-space fake STT — FNV-1a over the seed picks the phrase
 *  offset, segments tile at 3.2s from the trim start (max 8), words spread
 *  evenly. Returns [] when the trimmed window is under 2s, and always []
 *  unless `demo` (the viewer's demo switch): the text is invented, and with
 *  the switch off it would sit on a real creator's clip as their words. */
function generateClipCaptions(
  startSec: number,
  endSec: number,
  seed: string,
  demo: boolean
): ClipCaptionSegment[] {
  if (!demo) return [];
  const length = endSec - startSec;
  if (length < 2) return [];
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h = (h ^ seed.charCodeAt(i)) >>> 0;
    h = (h * 16777619) >>> 0;
  }
  const count = Math.max(
    1,
    Math.min(MAX_CAPTIONS, Math.floor(length / PER_CAPTION_SEC))
  );
  const segments: ClipCaptionSegment[] = [];
  for (let i = 0; i < count; i++) {
    const segStart = startSec + i * PER_CAPTION_SEC;
    const segEnd = i === count - 1 ? endSec : Math.min(endSec, segStart + PER_CAPTION_SEC);
    const text = STT_PHRASE_POOL[(h + i) % STT_PHRASE_POOL.length];
    const tokens = text.split(" ");
    const wordDur = Math.max(0.001, (segEnd - segStart) / tokens.length);
    segments.push({
      startSec: segStart,
      endSec: segEnd,
      text,
      words: tokens.map((t, w) => ({
        text: t,
        startSec: segStart + w * wordDur,
        endSec: segStart + (w + 1) * wordDur,
      })),
    });
  }
  return segments;
}

/* ========================================================================== */
/* Placement gesture system (parity: drag + pinch, rebaseline, free overlap)  */
/* ========================================================================== */

function clampPct(v: number, lo = 2, hi = 98) {
  return Math.min(hi, Math.max(lo, v));
}
function clampScale(v: number, lo = 0.4, hi = 2.2) {
  return Math.min(hi, Math.max(lo, v));
}

type PointerMap = Map<number, { x: number; y: number }>;

function centroidOf(pointers: PointerMap) {
  let x = 0;
  let y = 0;
  for (const p of pointers.values()) {
    x += p.x;
    y += p.y;
  }
  const n = Math.max(1, pointers.size);
  return { x: x / n, y: y / n };
}

function distanceOf(pointers: PointerMap) {
  if (pointers.size < 2) return 0;
  const pts = [...pointers.values()];
  return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
}

/** One-pointer drag (1:1 with the frame) + two-pointer pinch (scale around
 *  the gesture centroid). Rebaselines whenever a pointer is added or removed
 *  so nothing snaps. Listeners attach to the layer element itself and tear
 *  down when the last pointer lifts. */
function useGestureOnFrame(
  frameRef: React.RefObject<HTMLDivElement | null>,
  placement: StudioPlacement,
  onMove: (next: StudioPlacement) => void
) {
  const placementRef = useRef(placement);
  placementRef.current = placement;
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;

  const stateRef = useRef<{
    pointers: PointerMap;
    rect: DOMRect | null;
    base: StudioPlacement;
    baseCentroid: { x: number; y: number };
    baseDist: number;
    target: HTMLElement | null;
    attached: boolean;
  }>({
    pointers: new Map(),
    rect: null,
    base: placement,
    baseCentroid: { x: 0, y: 0 },
    baseDist: 0,
    target: null,
    attached: false,
  });

  return useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const frame = frameRef.current;
      if (!frame) return;
      e.preventDefault();
      e.stopPropagation();
      const st = stateRef.current;
      const target = e.currentTarget as HTMLElement;
      st.target = target;
      st.rect = frame.getBoundingClientRect();
      st.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try {
        target.setPointerCapture(e.pointerId);
      } catch {
        /* capture can throw on synthetic events — drag still works */
      }
      // Rebaseline on every pointer add so pinch→drag transitions are smooth.
      st.base = placementRef.current;
      st.baseCentroid = centroidOf(st.pointers);
      st.baseDist = distanceOf(st.pointers);

      if (st.attached) return;
      st.attached = true;

      const handleMove = (ev: PointerEvent) => {
        if (!st.pointers.has(ev.pointerId) || !st.rect) return;
        st.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
        const centroid = centroidOf(st.pointers);
        const dxPct = ((centroid.x - st.baseCentroid.x) / st.rect.width) * 100;
        const dyPct = ((centroid.y - st.baseCentroid.y) / st.rect.height) * 100;
        let scale = st.base.scale;
        if (st.pointers.size >= 2 && st.baseDist > 0) {
          scale = clampScale(st.base.scale * (distanceOf(st.pointers) / st.baseDist));
        }
        onMoveRef.current({
          xPct: clampPct(st.base.xPct + dxPct),
          yPct: clampPct(st.base.yPct + dyPct),
          scale,
        });
      };

      const handleUp = (ev: PointerEvent) => {
        st.pointers.delete(ev.pointerId);
        if (st.pointers.size > 0) {
          // Rebaseline for the remaining pointer(s) — no snap-back.
          st.base = placementRef.current;
          st.baseCentroid = centroidOf(st.pointers);
          st.baseDist = distanceOf(st.pointers);
          return;
        }
        st.attached = false;
        st.target?.removeEventListener("pointermove", handleMove);
        st.target?.removeEventListener("pointerup", handleUp);
        st.target?.removeEventListener("pointercancel", handleUp);
      };

      target.addEventListener("pointermove", handleMove);
      target.addEventListener("pointerup", handleUp);
      target.addEventListener("pointercancel", handleUp);
    },
    [frameRef]
  );
}

/* ========================================================================== */
/* Web Audio voice-effect chains (parity with the legacy DSP)                 */
/* ========================================================================== */

function makeDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const n = 256;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

function generateImpulseResponse(ctx: AudioContext, duration = 3.2, decay = 2) {
  const rate = ctx.sampleRate;
  const len = Math.floor(rate * duration);
  const impulse = ctx.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
  }
  return impulse;
}

function buildEffectChain(
  ctx: AudioContext,
  source: MediaElementAudioSourceNode,
  effect: ClipAudioEffect,
  audio: HTMLAudioElement
) {
  source.disconnect();
  audio.playbackRate = 1;
  switch (effect) {
    case "REVERB": {
      const convolver = ctx.createConvolver();
      convolver.buffer = generateImpulseResponse(ctx, 3.2, 2);
      const dry = ctx.createGain();
      dry.gain.value = 0.35;
      const wet = ctx.createGain();
      wet.gain.value = 0.85;
      source.connect(dry).connect(ctx.destination);
      source.connect(convolver).connect(wet).connect(ctx.destination);
      break;
    }
    case "ECHO": {
      const delay = ctx.createDelay(2);
      delay.delayTime.value = 0.32;
      const feedback = ctx.createGain();
      feedback.gain.value = 0.45;
      delay.connect(feedback).connect(delay);
      source.connect(ctx.destination);
      source.connect(delay).connect(ctx.destination);
      break;
    }
    case "DEEP": {
      const lowpass = ctx.createBiquadFilter();
      lowpass.type = "lowpass";
      lowpass.frequency.value = 1800;
      const lowshelf = ctx.createBiquadFilter();
      lowshelf.type = "lowshelf";
      lowshelf.frequency.value = 250;
      lowshelf.gain.value = 9;
      source.connect(lowpass).connect(lowshelf).connect(ctx.destination);
      audio.playbackRate = 0.82; // the pitch-drop trick
      break;
    }
    case "RADIO": {
      const bandpass = ctx.createBiquadFilter();
      bandpass.type = "bandpass";
      bandpass.frequency.value = 1700;
      bandpass.Q.value = 1.4;
      const shaper = ctx.createWaveShaper();
      shaper.curve = makeDistortionCurve(18);
      const gain = ctx.createGain();
      gain.gain.value = 0.9;
      source.connect(bandpass).connect(shaper).connect(gain).connect(ctx.destination);
      break;
    }
    default:
      source.connect(ctx.destination);
  }
}

/* ========================================================================== */
/* Tool dock model                                                            */
/* ========================================================================== */

type StudioTool =
  | "speed"
  | "filters"
  | "text"
  | "stickers"
  | "captions"
  | "sound"
  | "volume"
  | "fx"
  | "react"
  | "visuals";

interface ToolDef {
  id: StudioTool;
  label: string;
  icon: React.ComponentType<{ size?: number | string; className?: string }>;
  audioOnly?: boolean;
}

const TOOLS: ToolDef[] = [
  { id: "filters", label: "Filters", icon: Palette },
  { id: "speed", label: "Speed", icon: Gauge },
  { id: "text", label: "Text", icon: Type },
  { id: "stickers", label: "Stickers", icon: StickerIcon },
  { id: "captions", label: "Captions", icon: Captions },
  { id: "sound", label: "Sound", icon: Music },
  { id: "volume", label: "Volume", icon: Volume2 },
  { id: "fx", label: "Voice FX", icon: Wand2 },
  { id: "react", label: "React", icon: PictureInPicture2 },
  { id: "visuals", label: "Visuals", icon: AudioLines, audioOnly: true },
];

type CamStatus = "idle" | "pending" | "live" | "denied";

interface ReactionState {
  source: ReactionSourceClip;
  layout: ReactionLayout;
  camPlacement: StudioPlacement;
}

let layerNonce = 0;
function nextLayerId(prefix: string) {
  layerNonce += 1;
  return `${prefix}-${layerNonce}`;
}

/* ========================================================================== */
/* Main component                                                             */
/* ========================================================================== */

export function CreateClipStudio({
  open,
  onClose,
  space,
  viewerAvatarUrl = null,
  recordedVideoUrl = null,
  reactionTo = null,
  reactionCatalog = [],
  token = null,
}: CreateClipStudioProps) {
  const isAudio = !space.mode || space.mode !== "STAGE";
  // The viewer's demo switch — the fake STT auto-captions follow it.
  const demo = useDemoMode();

  /* ------------------------------ state ------------------------------- */

  const [tool, setTool] = useState<StudioTool>("filters");
  const [reaction, setReaction] = useState<ReactionState | null>(null);

  // Reaction replaces the base media, so the trim window retargets to the
  // source clip's duration while a reaction is active.
  const spaceTotalSec =
    typeof space.durationSec === "number" && space.durationSec > 0
      ? space.durationSec
      : 4 * 60 + 32;
  const totalSec = reaction
    ? Math.max(1, Math.round(reaction.source.durationSec || DEFAULT_CLIP_LENGTH_SEC))
    : spaceTotalSec;

  const [startSec, setStartSec] = useState(0);
  const [endSec, setEndSec] = useState(() => Math.min(DEFAULT_CLIP_LENGTH_SEC, totalSec));

  const [speed, setSpeed] = useState<StudioSpeed>(DEFAULT_STUDIO_SPEED);
  const [videoFilter, setVideoFilter] = useState<ClipVideoFilter>("NONE");
  const [audioEffect, setAudioEffect] = useState<ClipAudioEffect>("NONE");
  const [previewingEffect, setPreviewingEffect] = useState<ClipAudioEffect | null>(null);
  const [musicTrackId, setMusicTrackId] = useState<string | null>(null);
  const [musicCategory, setMusicCategory] = useState<string>("All");
  const [volume, setVolume] = useState<StudioVolumeMix>(DEFAULT_VOLUME_MIX);
  const [clipMuted, setClipMuted] = useState(false);

  const [fontStyleId, setFontStyleId] = useState<string>(CLIP_FONT_STYLES[0].id);
  const [karaokeMode, setKaraokeMode] = useState(false);
  const [oneWordMode, setOneWordMode] = useState(false);
  const [captionPlacement, setCaptionPlacement] = useState<
    StudioPlacement & { widthPct: number }
  >({ xPct: 50, yPct: 88, scale: 1, widthPct: 80 });

  const [showSoundwave, setShowSoundwave] = useState(true);
  const [showHostCenter, setShowHostCenter] = useState(true);
  const [waveColor, setWaveColor] = useState<ClipWaveColor>("green");
  const [wavePlacement, setWavePlacement] = useState<StudioPlacement>({
    xPct: 50,
    yPct: 60,
    scale: 1,
  });
  const [pfpPlacement, setPfpPlacement] = useState<StudioPlacement>({
    xPct: 50,
    yPct: 36,
    scale: 1,
  });

  const [texts, setTexts] = useState<StudioTextLayer[]>([]);
  const [selectedTextId, setSelectedTextId] = useState<string | null>(null);
  const [textDraft, setTextDraft] = useState("");
  const [stickers, setStickers] = useState<StudioStickerLayer[]>([]);
  const [selectedStickerId, setSelectedStickerId] = useState<string | null>(null);

  const [camStatus, setCamStatus] = useState<CamStatus>("idle");
  const [recording, setRecording] = useState(false);
  const [recSec, setRecSec] = useState(0);
  /** Blob URL of the last recorded camera take (real MediaRecorder capture
   *  when the camera is live; null when the take was timer-only). */
  const [takeUrl, setTakeUrl] = useState<string | null>(null);

  const [caption, setCaption] = useState("");
  const [postDest, setPostDest] = useState<ClipPostDestination>("BOTH");
  const [posting, setPosting] = useState(false);
  /** Inline post-failure message — the sheet stays open with the edit
   *  intact so Post can retry (grammar: ClipQuoteComposer's inline
   *  submit error). Null = no failure surfaced. */
  const [postError, setPostError] = useState<string | null>(null);
  const [burstKey, setBurstKey] = useState(0);
  /** "Discard this clip?" sheet — raised by Esc / X / scrim when the edit
   *  is dirty, so one keypress can't silently throw the whole edit away
   *  (there is no clip draft store to fall back on). */
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const [previewCaptionIndex, setPreviewCaptionIndex] = useState(0);
  const [activeWordIndex, setActiveWordIndex] = useState(0);
  const [playheadPct, setPlayheadPct] = useState<number | null>(null);

  /* ------------------------------- refs ------------------------------- */

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  // The source node is keyed to the element it was created for: the hidden
  // <audio> unmounts with the sheet (return null on close), so a reopen
  // mounts a NEW element and needs a NEW source node — the once-only rule
  // is per element, not per component instance.
  const audioSourceRef = useRef<{
    el: HTMLAudioElement;
    node: MediaElementAudioSourceNode;
  } | null>(null);
  const audioStopTimerRef = useRef<number | null>(null);
  const captionStartedAtRef = useRef<number>(Date.now());
  const camStreamRef = useRef<MediaStream | null>(null);
  // Bumped by every stopCamera/close/unmount — a getUserMedia resolution
  // from an older generation stops its tracks instead of storing them
  // (otherwise: Esc while the permission prompt is up → the promise
  // resolves later and the webcam LED stays on with no owner).
  const camGenRef = useRef(0);
  const openRef = useRef(open);
  openRef.current = open;
  const recTimerRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  // Mirror of takeUrl so unmount cleanup can revoke without effect deps.
  const takeUrlRef = useRef<string | null>(null);
  takeUrlRef.current = takeUrl;
  // The raw recorded blob — uploaded at post time (/api/clips/upload).
  const takeBlobRef = useRef<Blob | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  // The endSec the open-reset effect seeded — the baseline "untouched trim".
  const initialEndRef = useRef<number>(0);

  /* ----------------------------- derived ------------------------------ */

  const clipLength = Math.max(0, endSec - startSec);
  // `clipLength` is the SOURCE trim window — it drives the scrub math, the
  // caption tiling and the "is there anything to post" guards, and must stay
  // in source seconds. What the encode worker actually RENDERS is that window
  // played at `speed`, so every statement about the clip's LENGTH (the header
  // chip, the persisted Clip.durationSec) has to use the speed-adjusted output
  // length instead — a 38s window at 2× is a 19s clip, not a 38s one.
  const outputLength = speed > 0 ? clipLength / speed : clipLength;
  // Has the user actually built something? Anything they had to act on to
  // change — trim handles moved off the seeded window, a tool applied, a
  // layer added, a caption typed, a take recorded, a react source picked
  // that wasn't the one we opened with. Drives the discard confirmation.
  const isDirty =
    startSec !== 0 ||
    endSec !== initialEndRef.current ||
    speed !== DEFAULT_STUDIO_SPEED ||
    videoFilter !== "NONE" ||
    audioEffect !== "NONE" ||
    musicTrackId !== null ||
    karaokeMode ||
    oneWordMode ||
    texts.length > 0 ||
    stickers.length > 0 ||
    caption.trim().length > 0 ||
    !!takeUrl ||
    (!!reaction && !reactionTo);
  const fontStyle =
    CLIP_FONT_STYLES.find((f) => f.id === fontStyleId) ?? CLIP_FONT_STYLES[0];
  const filterPreset =
    CLIP_VIDEO_FILTERS.find((f) => f.id === videoFilter) ?? CLIP_VIDEO_FILTERS[0];
  const waveColorPreset =
    CLIP_WAVE_COLORS.find((c) => c.id === waveColor) ?? CLIP_WAVE_COLORS[0];
  const musicTrack = CLIP_MUSIC_TRACKS.find((t) => t.id === musicTrackId) ?? null;
  // Depend on the source ID, never the reaction object — camPlacement drags
  // recreate `reaction` on every pointermove and would otherwise tear down
  // and restart both caption intervals per move.
  const captionSeed = reaction?.source.id ?? space.id;
  const captions = useMemo(
    () => generateClipCaptions(startSec, endSec, captionSeed, demo),
    [startSec, endSec, captionSeed, demo]
  );
  const activeCaption = captions.length
    ? captions[previewCaptionIndex % captions.length]
    : null;
  const captionStyle: "default" | "karaoke" | "oneword" = oneWordMode
    ? "oneword"
    : karaokeMode
      ? "karaoke"
      : "default";
  const selectedText = texts.find((t) => t.id === selectedTextId) ?? null;
  const selectedSticker = stickers.find((s) => s.id === selectedStickerId) ?? null;

  /** The media that fills the canvas. Reaction wins, then the recorded take,
   *  then the static space background (legacy order of precedence).
   *  Reaction sources may be video-less (image/text posts, token cards) —
   *  the static-background / quote-card branches take over downstream. */
  const baseVideoUrl = reaction
    ? (reaction.source.videoUrl ?? null)
    : recordedVideoUrl;

  /* --------------------------- camera helpers -------------------------- */

  const stopCamera = useCallback(() => {
    camGenRef.current += 1; // invalidate any in-flight getUserMedia
    camStreamRef.current?.getTracks().forEach((t) => t.stop());
    camStreamRef.current = null;
    setCamStatus("idle");
  }, []);

  const clearTake = useCallback(() => {
    takeBlobRef.current = null;
    setTakeUrl((url) => {
      if (url) URL.revokeObjectURL(url);
      return null;
    });
  }, []);

  const stopRecording = useCallback(() => {
    if (recTimerRef.current !== null) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    // Stopping the recorder fires onstop → the take blob lands in takeUrl.
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      try {
        recorderRef.current.stop();
      } catch {
        /* recorder already torn down */
      }
    }
    recorderRef.current = null;
    setRecording(false);
  }, []);

  const enableCamera = useCallback(async () => {
    if (camStreamRef.current || typeof navigator === "undefined") return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamStatus("denied");
      return;
    }
    const gen = camGenRef.current;
    setCamStatus("pending");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480, facingMode: "user" },
        audio: false,
      });
      // Stale resolution (modal closed / reaction exited / unmounted while
      // the permission prompt was up): release the hardware immediately.
      if (gen !== camGenRef.current || !openRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      camStreamRef.current = stream;
      setCamStatus("live");
    } catch {
      if (gen === camGenRef.current && openRef.current) setCamStatus("denied");
    }
  }, []);

  const startRecording = useCallback(() => {
    // Timed take over the source clip. When the camera is live the take is
    // REALLY captured via MediaRecorder (webm) and replayable in the cam
    // layer; without a camera the take stays timer-only. Either way the
    // recorded blob is local until the upload pipeline lands — the export
    // payload carries recordedSec + hasRecordedTake.
    clearTake();
    setRecSec(0);
    setRecording(true);
    if (recTimerRef.current !== null) window.clearInterval(recTimerRef.current);
    recTimerRef.current = window.setInterval(() => {
      // Pure updater — the cap-stop side effect lives in the effect below
      // (updaters can be double-invoked; side effects here would run twice).
      setRecSec((s) => Math.min(REACTION_MAX_SEC, s + 1));
    }, 1000);

    const stream = camStreamRef.current;
    if (!stream || typeof MediaRecorder === "undefined") return;
    const mime = [
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm",
    ].find((m) => MediaRecorder.isTypeSupported(m));
    if (!mime) return;
    try {
      const recorder = new MediaRecorder(stream, { mimeType: mime });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = () => {
        if (!chunks.length) return;
        const blob = new Blob(chunks, { type: mime });
        // The raw blob is kept for the post-time upload (/api/clips/upload);
        // the object URL only drives the in-layer replay.
        takeBlobRef.current = blob;
        const url = URL.createObjectURL(blob);
        // clearTake at the top of the next startRecording revokes this.
        setTakeUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
      };
      recorder.start(1000);
      recorderRef.current = recorder;
    } catch {
      recorderRef.current = null; // capture unsupported — timer-only take
    }
  }, [clearTake]);

  const exitReaction = useCallback(() => {
    stopRecording();
    stopCamera();
    clearTake();
    setReaction(null);
    setRecSec(0);
    // Retarget the trim window to the restored space media (totalSec snaps
    // back the moment reaction is null — a longer reaction source could
    // otherwise leave endSec past the end of the track) and drop the speed
    // back to 1× with the mode switch.
    setStartSec(0);
    setEndSec(
      recordedVideoUrl
        ? spaceTotalSec
        : Math.min(DEFAULT_CLIP_LENGTH_SEC, spaceTotalSec)
    );
    setSpeed(DEFAULT_STUDIO_SPEED);
  }, [stopCamera, stopRecording, clearTake, recordedVideoUrl, spaceTotalSec]);

  const enterReaction = useCallback((source: ReactionSourceClip) => {
    setReaction({
      source,
      layout: "bubble",
      camPlacement: { xPct: 78, yPct: 72, scale: 1 },
    });
    const dur = Math.max(1, Math.round(source.durationSec || DEFAULT_CLIP_LENGTH_SEC));
    setStartSec(0);
    setEndSec(Math.min(DEFAULT_CLIP_LENGTH_SEC, dur));
    setRecSec(0);
    setSpeed(DEFAULT_STUDIO_SPEED); // take timer + cyclers run wall-clock
  }, []);

  /* ------------------------------ effects ------------------------------ */

  // Display fonts (idempotent, shared link id with the legacy editor).
  useEffect(() => {
    ensureClipEditorFontsLoaded();
  }, []);

  // Full reset when the modal opens — identical policy to the legacy editor,
  // extended to the studio-new state. `reactionTo` seeds reaction mode.
  useEffect(() => {
    if (!open) return;
    const initialReaction = reactionTo
      ? {
          source: reactionTo,
          layout: "bubble" as ReactionLayout,
          camPlacement: { xPct: 78, yPct: 72, scale: 1 },
        }
      : null;
    const initTotal = initialReaction
      ? Math.max(
          1,
          Math.round(initialReaction.source.durationSec || DEFAULT_CLIP_LENGTH_SEC)
        )
      : spaceTotalSec;
    const initialEnd =
      !initialReaction && recordedVideoUrl
        ? initTotal
        : Math.min(DEFAULT_CLIP_LENGTH_SEC, initTotal);
    // Remembered so "did the user move the trim handles?" is answerable
    // without re-deriving this expression at every render (see isDirty).
    initialEndRef.current = initialEnd;
    setReaction(initialReaction);
    setStartSec(0);
    setEndSec(initialEnd);
    setConfirmDiscard(false);
    setTool(initialReaction ? "react" : "filters");
    setSpeed(DEFAULT_STUDIO_SPEED);
    setVideoFilter("NONE");
    setAudioEffect("NONE");
    setPreviewingEffect(null);
    setMusicTrackId(null);
    setMusicCategory("All");
    setVolume(DEFAULT_VOLUME_MIX);
    setClipMuted(false);
    setFontStyleId(CLIP_FONT_STYLES[0].id);
    setKaraokeMode(false);
    setOneWordMode(false);
    setCaptionPlacement({ xPct: 50, yPct: 88, scale: 1, widthPct: 80 });
    setShowSoundwave(true);
    setShowHostCenter(true);
    setWaveColor("green");
    setWavePlacement({ xPct: 50, yPct: 60, scale: 1 });
    setPfpPlacement({ xPct: 50, yPct: 36, scale: 1 });
    setTexts([]);
    setSelectedTextId(null);
    setTextDraft("");
    setStickers([]);
    setSelectedStickerId(null);
    setCamStatus("idle");
    setRecording(false);
    setRecSec(0);
    takeBlobRef.current = null;
    setTakeUrl((url) => {
      if (url) URL.revokeObjectURL(url);
      return null;
    });
    setCaption("");
    setPostDest("BOTH");
    setPosting(false);
    setPostError(null);
    setBurstKey(0); // else the post celebration replays on reopen
    setPlayheadPct(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, spaceTotalSec, recordedVideoUrl, reactionTo]);

  // Close/unmount cleanup: audio audition, camera, REC timer. The
  // AudioContext + source node are intentionally kept alive (parity — a
  // MediaElementAudioSourceNode can only ever be created once per element).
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
    setPreviewingEffect(null);
    stopRecording();
    stopCamera();
  }, [open, stopCamera, stopRecording]);

  // Reaction take cap-stop — the REC interval's updater only clamps
  // recSec (pure updater; see startRecording), so the side effect of
  // actually stopping the MediaRecorder at the 2:00 cap lives here.
  // Without it the pill pins at 2:00 / 2:00 while the camera keeps
  // capturing an arbitrarily long take.
  useEffect(() => {
    if (recording && recSec >= REACTION_MAX_SEC) stopRecording();
  }, [recording, recSec, stopRecording]);

  useEffect(
    () => () => {
      // Hard unmount (callers can unmount with open still true — the
      // preview harness does): release hardware AND kill the audition.
      camGenRef.current += 1;
      camStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          /* already gone */
        }
      }
      if (takeUrlRef.current) URL.revokeObjectURL(takeUrlRef.current);
      if (recTimerRef.current !== null) window.clearInterval(recTimerRef.current);
      if (audioStopTimerRef.current !== null) {
        window.clearTimeout(audioStopTimerRef.current);
      }
      audioElRef.current?.pause();
      // The context is only kept alive across close/reopen; after unmount
      // it is unreachable, and Chrome caps live AudioContexts per tab.
      void audioCtxRef.current?.close().catch(() => undefined);
    },
    []
  );

  // Mirrors so the document-level Escape listener below can read the CURRENT
  // dirty / confirming state without re-registering on every keystroke.
  const isDirtyRef = useRef(false);
  isDirtyRef.current = isDirty;
  const confirmDiscardRef = useRef(false);
  confirmDiscardRef.current = confirmDiscard;

  /** User-initiated close (Esc / X / scrim). A dirty edit raises the
   *  confirmation instead of closing — the studio has no draft store, so a
   *  bare close is a permanent, unannounced loss of everything they built.
   *  The post-success path calls `onClose` directly and is unaffected. */
  const requestClose = useCallback(() => {
    if (isDirtyRef.current) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }, [onClose]);

  // Esc-to-close + body scroll lock (parity). CAPTURE phase + stop the
  // event: the studio often opens ABOVE host modals that register their own
  // document-level Escape→close (ExpandedMarketModal, LaunchDetailModal,
  // popovers…) — one keypress must close ONLY the topmost layer (this
  // studio), not eject the user from the surface underneath.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        // Escape over the confirmation dismisses the confirmation only —
        // it is the "keep editing" answer, never a second discard.
        if (confirmDiscardRef.current) {
          setConfirmDiscard(false);
          return;
        }
        if (isDirtyRef.current) {
          setConfirmDiscard(true);
          return;
        }
        onClose();
      }
    };
    document.addEventListener("keydown", onKey, true);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  // Caption cycler (3.2s) — parity. Gated on `open`: callers keep this
  // component mounted while closed, and captions are non-empty from mount.
  useEffect(() => {
    setPreviewCaptionIndex(0);
    setActiveWordIndex(0);
    captionStartedAtRef.current = Date.now();
    if (!open || !captions.length) return;
    const id = window.setInterval(() => {
      captionStartedAtRef.current = Date.now();
      setActiveWordIndex(0);
      setPreviewCaptionIndex((i) => (i + 1) % captions.length);
    }, PER_CAPTION_SEC * 1000);
    return () => window.clearInterval(id);
  }, [captions, open]);

  // Karaoke word ticker (60ms) — parity, same `open` gate.
  useEffect(() => {
    if (!open || !captions.length) return;
    const cap = captions[previewCaptionIndex % captions.length];
    const id = window.setInterval(() => {
      const elapsed = (Date.now() - captionStartedAtRef.current) / 1000;
      const capLength = cap.endSec - cap.startSec;
      const t = Math.min(elapsed, capLength);
      let idx = 0;
      for (let w = 0; w < cap.words.length; w++) {
        if (cap.words[w].startSec - cap.startSec <= t) idx = w;
      }
      setActiveWordIndex(idx);
    }, 60);
    return () => window.clearInterval(id);
  }, [captions, previewCaptionIndex, open]);

  // Trim → live video: seek to startSec when it moves (parity).
  useEffect(() => {
    if (!baseVideoUrl) return;
    const video = videoRef.current;
    if (!video) return;
    try {
      if (Math.abs(video.currentTime - startSec) > 0.05) {
        video.currentTime = startSec;
      }
    } catch {
      /* pre-metadata seeks throw — loadedmetadata snaps below */
    }
  }, [startSec, baseVideoUrl]);

  // Trim → live video: loop inside the window + metadata snap + playhead.
  useEffect(() => {
    if (!baseVideoUrl) {
      setPlayheadPct(null);
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    const onTime = () => {
      if (video.currentTime >= endSec) {
        try {
          video.currentTime = startSec;
        } catch {
          /* ignore */
        }
      }
      const span = Math.max(0.001, endSec - startSec);
      setPlayheadPct(
        Math.min(1, Math.max(0, (video.currentTime - startSec) / span))
      );
    };
    const onMeta = () => {
      try {
        video.currentTime = startSec;
      } catch {
        /* ignore */
      }
    };
    video.addEventListener("timeupdate", onTime);
    video.addEventListener("loadedmetadata", onMeta);
    return () => {
      video.removeEventListener("timeupdate", onTime);
      video.removeEventListener("loadedmetadata", onMeta);
    };
  }, [baseVideoUrl, startSec, endSec]);

  // Speed → live playbackRate (studio-new).
  useEffect(() => {
    const video = videoRef.current;
    if (video) video.playbackRate = speed;
  }, [speed, baseVideoUrl]);

  // Original-channel volume → hidden audio element (studio-new; the element
  // is also the voice-effect audition source, mirroring the legacy wiring).
  useEffect(() => {
    const audio = audioElRef.current;
    if (audio) audio.volume = Math.min(1, Math.max(0, volume.original / 100));
  }, [volume.original]);

  /* ---------------------------- voice audition ------------------------- */

  const previewEffect = useCallback((effect: ClipAudioEffect) => {
    setAudioEffect(effect);
    const audio = audioElRef.current;
    if (!audio || typeof window === "undefined") return;
    type WindowWithWebkitAudio = Window & { webkitAudioContext?: typeof AudioContext };
    const Ctx =
      window.AudioContext ?? (window as WindowWithWebkitAudio).webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtxRef.current) audioCtxRef.current = new Ctx();
    const ctx = audioCtxRef.current;
    void ctx.resume().catch(() => undefined);
    // Once-only per ELEMENT: the hidden <audio> remounts on close→reopen,
    // so a stale node (from the destroyed element) must be replaced or the
    // audition would route through a dead graph and play dry.
    if (!audioSourceRef.current || audioSourceRef.current.el !== audio) {
      try {
        audioSourceRef.current?.node.disconnect();
      } catch {
        /* stale node may already be gone */
      }
      try {
        audioSourceRef.current = {
          el: audio,
          node: ctx.createMediaElementSource(audio),
        };
      } catch {
        return; // already claimed by another graph — audition unavailable
      }
    }
    buildEffectChain(ctx, audioSourceRef.current.node, effect, audio);
    // Jump somewhere audible so the effect is actually hearable. The old
    // hard-coded 8s assumed the long Sintel sample — when the studio opens
    // from a reel clip the source IS that clip (often 7–15s), so the seek
    // landed at/past the end and the audition played nothing. Clamp into
    // the source: 8s when it's long enough, else 30% in.
    const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
    const target = dur > 0 ? Math.min(8, dur * 0.3) : 8;
    if (dur === 0 || audio.currentTime < target - 3 || audio.currentTime > 25) {
      try {
        audio.currentTime = target;
      } catch {
        /* ignore */
      }
    }
    // Short sources would end mid-audition — loop so the 6s window always
    // has audio to work with (cleared when the audition stops).
    audio.loop = dur > 0 && dur < 12;
    void audio.play().catch(() => undefined);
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
  }, []);

  /* -------------------------------- post ------------------------------- */

  const handlePost = useCallback(() => {
    if (posting || clipLength <= 0) return;
    const payload: StudioExportPayload = {
      spaceId: space.id,
      startSec,
      endSec,
      speed,
      videoFilter,
      audioEffect,
      musicTrackId,
      volume,
      muted: clipMuted,
      fontStyleId,
      captionMode: captionStyle,
      captionPlacement,
      // WYSIWYG: the preview hides audio visuals while a reaction is
      // active — the payload must not claim them either.
      showSoundwave: isAudio && !reaction && showSoundwave,
      showHostCenter: isAudio && !reaction && showHostCenter,
      waveColor,
      wavePlacement,
      pfpPlacement,
      texts,
      stickers,
      reaction: reaction
        ? {
            sourceClipId: reaction.source.id,
            layout: reaction.layout,
            camPlacement: reaction.camPlacement,
            recordedSec: recSec,
            hasRecordedTake: !!takeUrl,
            takeUrl: null, // filled after the upload settles, below
          }
        : null,
      token: token ? { mint: token.mint, ticker: token.ticker } : null,
      caption,
      destination: postDest,
    };

    // Persist for real when the master media is addressable: the recorded
    // camera take (if any) is uploaded first (/api/clips/upload → public
    // URL, stamped into the render job), then the Clip row is created
    // (videoUrl = the un-encoded master) with the full editor state as
    // Clip.editPayload for the future encode worker. Only a non-http
    // master with no take (mock/demo media — nothing to persist) keeps
    // the legacy stubbed close; a real upload/POST failure surfaces
    // inline below instead of silently discarding the edit.
    const sourceUrl = reaction
      ? (reaction.source.videoUrl ?? null)
      : (recordedVideoUrl ?? space.audioPreviewUrl ?? null);
    const isHttp = (u: string | null | undefined): u is string =>
      !!u && /^https?:\/\//i.test(u);
    const thumb = reaction?.source.thumbnailUrl ?? space.backgroundUrl;
    const takeBlob = reaction ? takeBlobRef.current : null;
    // …EXCEPT demo media, which the isHttp() test alone cannot recognise:
    // the DEMO_MODE reel (demoReelClips / MOCK_CLIPS) carries REAL public
    // sample URLs (Google's gtv-videos-bucket), so a demo clip reads as an
    // addressable master and would persist a genuine Clip row whose video is
    // fixture footage and whose spaceId is a mock id. The mock cohort's ids
    // are "<prefix>_<n>" ("c_1"…"c_18") — a real row's id is always a cuid,
    // which never contains an underscore — so a demo source is identifiable
    // here and takes the same stubbed close mock media already takes.
    const isDemoContentId = (id: string) => /^[a-z]+_\d+$/i.test(id);
    const fromDemoSource =
      DEMO_MODE && isDemoContentId(reaction ? reaction.source.id : space.id);
    // Video-less reaction sources (image/text posts) can still persist a
    // Clip when a camera take exists — the uploaded take becomes the
    // master until the encode worker renders the composite.
    //
    // The request resolves to an OUTCOME (never rejects): a real failure —
    // expired session, rate limit, offline, take upload down — keeps the
    // sheet open with an inline error so the edit is never silently
    // discarded; the celebration only fires on 2xx.
    type PostOutcome = { ok: true } | { ok: false; error: string };
    const request: Promise<PostOutcome> = (isHttp(sourceUrl) || takeBlob) &&
    !fromDemoSource
      ? (async (): Promise<PostOutcome> => {
          let uploadedTakeUrl: string | null = null;
          if (takeBlob && payload.reaction) {
            const form = new FormData();
            form.append(
              "file",
              new File([takeBlob], "take.webm", {
                type: takeBlob.type || "video/webm",
              })
            );
            const up = await fetch("/api/clips/upload", {
              method: "POST",
              body: form,
            }).catch(() => null);
            if (!up?.ok) {
              // The recorded take is part of what the user built (and IS
              // the master for video-less sources) — surface the failure
              // instead of silently posting without it. The blob stays in
              // takeBlobRef, so Post retries cleanly.
              return {
                ok: false,
                error:
                  "Couldn't upload your camera take — check your connection and try again.",
              };
            }
            const { publicUrl } = (await up.json().catch(() => ({}))) as {
              publicUrl?: string;
            };
            uploadedTakeUrl = publicUrl ?? null;
            payload.reaction.takeUrl = uploadedTakeUrl;
          }
          const masterUrl = isHttp(sourceUrl) ? sourceUrl : uploadedTakeUrl;
          if (!isHttp(masterUrl)) {
            return {
              ok: false,
              error: "Couldn't upload your camera take — try again.",
            };
          }
          const res = await fetch("/api/clips", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              title: (caption.trim() || space.title || "Sigma clip").slice(0, 200),
              videoUrl: masterUrl,
              thumbnailUrl: isHttp(thumb) ? thumb : undefined,
              // When the take IS the master (video-less source), the clip's
              // real length is the take length, not the synthetic trim window.
              // Otherwise it is the SPEED-ADJUSTED trim window (`outputLength`):
              // the raw window would claim 38s for a 2× clip that renders 19s.
              // The take is captured in wall-clock seconds and has no source
              // video to re-time, so it is never divided.
              durationSec: Math.max(
                1,
                Math.round(isHttp(sourceUrl) ? outputLength : recSec || outputLength)
              ),
              editPayload: payload,
            }),
          });
          if (!res.ok) {
            return {
              ok: false,
              error:
                res.status === 401
                  ? "Sign in to post clips."
                  : res.status === 429
                    ? "Clip limit reached — try again in about an hour."
                    : "Couldn't post your clip — try again.",
            };
          }
          if (process.env.NODE_ENV !== "production") {
            console.debug("[clip-studio] clip persisted with render payload");
          }
          return { ok: true };
        })().catch(
          (): PostOutcome => ({
            ok: false,
            error:
              "Couldn't post your clip — check your connection and try again.",
          })
        )
      : (() => {
          // No addressable master and nothing recorded (or the master is
          // DEMO_MODE fixture footage) — the legacy demo stub; keep its
          // celebrate-and-close.
          if (process.env.NODE_ENV !== "production") {
            console.debug(
              fromDemoSource
                ? "[clip-studio] demo source — payload only, nothing persisted"
                : "[clip-studio] no http master URL — payload only",
              payload
            );
          }
          return Promise.resolve<PostOutcome>({ ok: true });
        })();
    // Keep the legacy 1.2s posting rhythm as the FLOOR so the pending state
    // reads, but never resolve before the request settles.
    const minDelay = new Promise<void>((r) => {
      window.setTimeout(r, 1200);
    });
    setPosting(true);
    setPostError(null);
    void Promise.allSettled([request, minDelay]).then(([settled]) => {
      const outcome: PostOutcome =
        settled.status === "fulfilled"
          ? settled.value
          : { ok: false, error: "Couldn't post your clip — try again." };
      if (!outcome.ok) {
        setPosting(false);
        setPostError(outcome.error);
        return;
      }
      // 2xx (or the demo stub): diamond celebration over the CTA, then a
      // short hold so the burst reads before the sheet closes.
      setBurstKey((k) => k + 1);
      window.setTimeout(() => {
        setPosting(false);
        onClose();
      }, 900);
    });
  }, [
    posting,
    clipLength,
    outputLength,
    space.id,
    startSec,
    endSec,
    speed,
    videoFilter,
    audioEffect,
    musicTrackId,
    volume,
    clipMuted,
    fontStyleId,
    captionStyle,
    captionPlacement,
    isAudio,
    showSoundwave,
    showHostCenter,
    waveColor,
    wavePlacement,
    pfpPlacement,
    texts,
    stickers,
    reaction,
    recSec,
    takeUrl,
    recordedVideoUrl,
    space.audioPreviewUrl,
    space.backgroundUrl,
    space.title,
    token,
    caption,
    postDest,
    onClose,
  ]);

  /* --------------------------- layer helpers --------------------------- */

  const addText = useCallback(() => {
    const value = textDraft.trim();
    if (!value || texts.length >= MAX_TEXT_LAYERS) return;
    const layer: StudioTextLayer = {
      id: nextLayerId("text"),
      text: value.slice(0, MAX_TEXT_LENGTH),
      fontStyleId,
      colorId: "white",
      placement: { xPct: 50, yPct: 30 + texts.length * 10, scale: 1 },
    };
    setTexts((t) => [...t, layer]);
    setSelectedTextId(layer.id);
    setTextDraft("");
  }, [textDraft, texts.length, fontStyleId]);

  const addSticker = useCallback(
    (stickerId: string) => {
      if (stickers.length >= MAX_STICKER_LAYERS) return;
      const layer: StudioStickerLayer = {
        id: nextLayerId("sticker"),
        stickerId,
        placement: {
          xPct: 40 + ((stickers.length * 12) % 30),
          yPct: 32 + ((stickers.length * 9) % 26),
          scale: 1,
        },
      };
      setStickers((s) => [...s, layer]);
      setSelectedStickerId(layer.id);
    },
    [stickers.length]
  );

  /* -------------------------------- render ----------------------------- */

  if (!open || typeof document === "undefined") return null;

  const bondingPct = token ? bondingPctOf(token) : null;

  return createPortal(
    <div
      className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="clip-studio-title"
    >
      <div className="relative w-full sm:max-w-[560px] max-h-[88vh] overflow-y-auto sm:rounded-3xl rounded-t-3xl bg-ink-800 border border-ink-700 shadow-2xl">
        {/* ------------------------------ header ------------------------ */}
        {/* z-30: must stay above the preview's z-20 chrome (mute/REC) as it
            scrolls underneath the sticky header */}
        <div className="sticky top-0 z-30 flex items-center justify-between gap-2 px-4 py-2.5 bg-ink-800/95 backdrop-blur border-b border-ink-700/60">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={requestClose}
              aria-label="Close"
              className="h-9 w-9 shrink-0 rounded-full hover:bg-ink-700/70 inline-flex items-center justify-center text-ink-200 transition"
            >
              <X size={18} />
            </button>
            <div className="min-w-0">
              <h2
                id="clip-studio-title"
                className="text-[15px] font-extrabold text-white tracking-tight truncate leading-tight"
              >
                Create Clip
              </h2>
              {reaction ? (
                <p className="text-[10px] text-ink-400 font-semibold truncate leading-tight">
                  Reacting to @{reaction.source.author.username}
                </p>
              ) : (
                <p className="text-[10px] text-ink-400 font-semibold truncate leading-tight">
                  {space.title}
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {token && bondingPct !== null && (
              <div
                className="hidden sm:flex items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-900/60 px-2 py-1"
                title={`$${token.ticker} · $${Math.round(token.marketCapUsd).toLocaleString()} MC`}
              >
                <span className="text-[11px] font-extrabold tracking-wide text-green-300/80">
                  ${token.ticker}
                </span>
                {token.phase === "graduated" ? (
                  <span className="text-[9px] font-extrabold tracking-widest text-green-300">
                    DEX
                  </span>
                ) : (
                  <>
                    <span className="relative h-1.5 w-14 rounded-full bg-ink-700 overflow-hidden">
                      <span
                        className="absolute inset-y-0 left-0 rounded-full"
                        style={{
                          width: `${bondingPct}%`,
                          background:
                            "linear-gradient(90deg, #255a3b 0%, #46c179 60%, #86efac 100%)",
                        }}
                      />
                    </span>
                    <span className="text-[10px] font-black tabular-nums text-white">
                      {bondingPct}%
                    </span>
                  </>
                )}
              </div>
            )}
            <span className="text-[11px] text-ink-400 font-semibold tabular-nums">
              {formatClipSeconds(outputLength)} clip
            </span>
          </div>
        </div>

        {/* ------------------------------ preview ----------------------- */}
        <div className="px-4 pt-4">
          <StudioPreview
            frameRef={frameRef}
            videoRef={videoRef}
            baseVideoUrl={baseVideoUrl}
            posterUrl={reaction?.source.thumbnailUrl ?? null}
            backgroundUrl={space.backgroundUrl}
            filterPreset={filterPreset}
            clipMuted={clipMuted}
            onToggleMute={() => setClipMuted((m) => !m)}
            isAudio={isAudio && !reaction}
            showSoundwave={showSoundwave}
            showHostCenter={showHostCenter}
            waveColorPreset={waveColorPreset}
            wavePlacement={wavePlacement}
            onWaveMove={setWavePlacement}
            pfpPlacement={pfpPlacement}
            onPfpMove={setPfpPlacement}
            host={space.host}
            activeCaption={activeCaption}
            captionStyle={captionStyle}
            fontStyle={fontStyle}
            captionPlacement={captionPlacement}
            onCaptionMove={setCaptionPlacement}
            activeWordIndex={activeWordIndex}
            texts={texts}
            selectedTextId={selectedTextId}
            onSelectText={setSelectedTextId}
            onTextMove={(id, p) =>
              setTexts((all) => all.map((t) => (t.id === id ? { ...t, placement: p } : t)))
            }
            stickers={stickers}
            selectedStickerId={selectedStickerId}
            onSelectSticker={setSelectedStickerId}
            onStickerMove={(id, p) =>
              setStickers((all) =>
                all.map((s) => (s.id === id ? { ...s, placement: p } : s))
              )
            }
            reaction={reaction}
            camStatus={camStatus}
            camStreamRef={camStreamRef}
            viewerAvatarUrl={viewerAvatarUrl}
            takeUrl={takeUrl}
            onCamMove={(p) =>
              setReaction((r) => (r ? { ...r, camPlacement: p } : r))
            }
            recording={recording}
            recSec={recSec}
            onStopRecording={stopRecording}
          />
        </div>

        {/* ------------------------------ timeline ---------------------- */}
        <StudioTimeline
          startSec={startSec}
          endSec={endSec}
          totalSec={totalSec}
          playheadPct={baseVideoUrl ? playheadPct : null}
          speed={speed}
          onSpeedTap={() => setTool("speed")}
          onChange={(s, e) => {
            setStartSec(s);
            setEndSec(e);
          }}
        />

        {/* ------------------------------ tool dock --------------------- */}
        <div className="border-t border-ink-700/60">
          <div className="flex gap-1 overflow-x-auto no-scrollbar px-3 py-2">
            {TOOLS.filter((t) => {
              if (t.audioOnly && !(isAudio && !reaction)) return false;
              // Voice FX audition plays the source audio — meaningless for
              // video-less reaction subjects (would audition a stock sample
              // against a silent camera take).
              if (t.id === "fx" && reaction && !reaction.source.videoUrl) {
                return false;
              }
              return true;
            }).map((t) => {
              const ActiveIcon = t.icon;
              const active = tool === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTool(t.id)}
                  aria-pressed={active}
                  className="w-[52px] shrink-0 flex flex-col items-center gap-1 py-0.5 group"
                >
                  <span
                    className={cn(
                      "h-9 w-9 rounded-lg inline-flex items-center justify-center border transition",
                      active
                        ? "bg-green-500 text-black border-green-400"
                        : "bg-ink-800 text-ink-300 border-ink-700 group-hover:text-white group-hover:border-ink-500"
                    )}
                    style={
                      active
                        ? { boxShadow: "0 0 12px rgba(74,222,128,0.35)" }
                        : undefined
                    }
                  >
                    <ActiveIcon size={16} />
                  </span>
                  <span
                    className={cn(
                      "text-[9px] font-bold uppercase tracking-wide whitespace-nowrap",
                      active ? "text-green-300" : "text-ink-500 group-hover:text-ink-300"
                    )}
                  >
                    {t.label}
                  </span>
                </button>
              );
            })}
          </div>

          {/* ---------------------------- tool panel -------------------- */}
          <div className="px-4 pb-4 min-h-[132px]" key={tool}>
            <div className="animate-sigma-pop-in">
              {tool === "speed" && (
                <SpeedPanel speed={speed} onChange={setSpeed} />
              )}
              {tool === "filters" && (
                <FilterPanel active={videoFilter} onChange={setVideoFilter} />
              )}
              {tool === "text" && (
                <TextPanel
                  texts={texts}
                  selected={selectedText}
                  draft={textDraft}
                  onDraft={setTextDraft}
                  onAdd={addText}
                  onSelect={setSelectedTextId}
                  onRemove={(id) => {
                    setTexts((all) => all.filter((t) => t.id !== id));
                    setSelectedTextId((cur) => (cur === id ? null : cur));
                  }}
                  onPatch={(id, patch) =>
                    setTexts((all) =>
                      all.map((t) => (t.id === id ? { ...t, ...patch } : t))
                    )
                  }
                />
              )}
              {tool === "stickers" && (
                <StickerPanel
                  layers={stickers}
                  selected={selectedSticker}
                  onAdd={addSticker}
                  onSelect={setSelectedStickerId}
                  onRemove={(id) => {
                    setStickers((all) => all.filter((s) => s.id !== id));
                    setSelectedStickerId((cur) => (cur === id ? null : cur));
                  }}
                  onScale={(id, scale) =>
                    setStickers((all) =>
                      all.map((s) =>
                        s.id === id
                          ? { ...s, placement: { ...s.placement, scale } }
                          : s
                      )
                    )
                  }
                />
              )}
              {tool === "captions" && (
                <CaptionsPanel
                  captions={captions}
                  autoCaptions={demo}
                  fontStyleId={fontStyleId}
                  onFont={setFontStyleId}
                  karaokeMode={karaokeMode}
                  oneWordMode={oneWordMode}
                  onKaraoke={(on) => {
                    setKaraokeMode(on);
                    if (on) setOneWordMode(false);
                  }}
                  onOneWord={(on) => {
                    setOneWordMode(on);
                    if (on) setKaraokeMode(false);
                  }}
                  placement={captionPlacement}
                  onPlacement={setCaptionPlacement}
                />
              )}
              {tool === "sound" && (
                <SoundPanel
                  selected={musicTrack}
                  category={musicCategory}
                  onCategory={setMusicCategory}
                  onSelect={setMusicTrackId}
                  musicVolume={volume.music}
                  onMusicVolume={(v) => setVolume((m) => ({ ...m, music: v }))}
                />
              )}
              {tool === "volume" && (
                <VolumePanel
                  mix={volume}
                  onChange={setVolume}
                  muted={clipMuted}
                  onToggleMute={() => setClipMuted((m) => !m)}
                  micActive={!!reaction}
                  musicActive={!!musicTrack}
                />
              )}
              {tool === "fx" && (
                <FxPanel
                  active={audioEffect}
                  previewing={previewingEffect}
                  onPick={previewEffect}
                />
              )}
              {tool === "react" && (
                <ReactPanel
                  reaction={reaction}
                  catalog={reactionCatalog}
                  camStatus={camStatus}
                  recording={recording}
                  recSec={recSec}
                  hasTake={!!takeUrl}
                  onPick={enterReaction}
                  onExit={exitReaction}
                  onLayout={(layout) =>
                    setReaction((r) => (r ? { ...r, layout } : r))
                  }
                  onEnableCamera={enableCamera}
                  onStartRecording={startRecording}
                  onStopRecording={stopRecording}
                />
              )}
              {tool === "visuals" && isAudio && !reaction && (
                <VisualsPanel
                  showSoundwave={showSoundwave}
                  showHostCenter={showHostCenter}
                  onSoundwave={setShowSoundwave}
                  onHostCenter={setShowHostCenter}
                  waveColor={waveColor}
                  onWaveColor={setWaveColor}
                  wavePlacement={wavePlacement}
                  onWaveScale={(scale) =>
                    setWavePlacement((p) => ({ ...p, scale }))
                  }
                  pfpPlacement={pfpPlacement}
                  onPfpScale={(scale) => setPfpPlacement((p) => ({ ...p, scale }))}
                />
              )}
            </div>
          </div>
        </div>

        {/* ------------------------------ footer ------------------------ */}
        <div className="p-4 pt-3 border-t border-ink-700/60 space-y-3">
          <div className="relative">
            <input
              type="text"
              value={caption}
              onChange={(e) => setCaption(e.target.value.slice(0, 240))}
              maxLength={240}
              placeholder="Write a comment…"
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

          <div
            role="radiogroup"
            aria-label="Post destination"
            className="grid grid-cols-3 p-1 rounded-xl bg-ink-900/60 border border-ink-700/60 gap-0.5"
          >
            {CLIP_POST_DESTINATIONS.map((d) => (
              <button
                key={d.id}
                type="button"
                role="radio"
                aria-checked={postDest === d.id}
                title={d.hint}
                onClick={() => setPostDest(d.id)}
                className={cn(
                  "h-9 rounded-lg text-[13px] font-bold transition",
                  postDest === d.id
                    ? "bg-white text-black shadow-sm"
                    : "text-ink-300 hover:text-white"
                )}
              >
                {d.label}
              </button>
            ))}
          </div>

          {/* Inline post error — same grammar as ClipQuoteComposer's
              inline submit error; the sheet stays open with the edit
              intact so the CTA doubles as retry. */}
          {postError && (
            <p className="text-[11px] font-bold text-rose-300">{postError}</p>
          )}

          <div className="relative">
            <button
              type="button"
              onClick={handlePost}
              // Video-less reaction sources (text/image posts, cards) have
              // nothing to persist without a camera take — gate the CTA so
              // the post can't silently vanish into the stubbed close.
              disabled={
                posting ||
                clipLength <= 0 ||
                (!!reaction && !reaction.source.videoUrl && !takeUrl)
              }
              title={
                !!reaction && !reaction.source.videoUrl && !takeUrl
                  ? "Record a camera take first — it becomes the reaction video"
                  : undefined
              }
              className="w-full h-12 rounded-xl bg-green-500 hover:bg-green-400 active:bg-green-600 text-white font-extrabold text-sm tracking-wide transition flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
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
                <>
                  <span
                    className="font-black leading-none"
                    style={{ fontSize: 17 }}
                  >
                    Σ
                  </span>
                  {reaction ? "Post Reaction" : "Post Clip"}
                </>
              )}
            </button>
            {burstKey > 0 && <DiamondBurst key={burstKey} />}
          </div>
        </div>

        {/* Hidden audition audio — always mounted at the sheet root so the
            once-only MediaElementAudioSourceNode survives every panel swap
            (parity with the legacy "outside the collapsible" rule). */}
        <audio
          ref={audioElRef}
          src={space.audioPreviewUrl ?? CLIP_PREVIEW_AUDIO_URL}
          crossOrigin="anonymous"
          preload="none"
          muted={clipMuted}
          style={{ display: "none" }}
        />
      </div>

      {/* Discard confirmation — raised by Esc / X / scrim on a dirty edit.
          FIXED (not absolute inside the sheet): the sheet is a scroll
          container, so an absolutely-positioned overlay would sit at the top
          of its scroll height and could be off-screen when the user is deep
          in the tool dock. Same two-terminal-options grammar as
          CreatePostModal's sheet, minus "save to drafts" — clips have no
          draft store. */}
      {confirmDiscard && (
        <div
          className="fixed inset-0 z-[201] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          onClick={(e) => e.target === e.currentTarget && setConfirmDiscard(false)}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="clip-studio-discard-title"
        >
          <div className="w-full max-w-sm rounded-2xl border border-ink-600 bg-ink-900 shadow-2xl overflow-hidden">
            <div className="px-5 pt-5 pb-3">
              <div
                id="clip-studio-discard-title"
                className="text-base font-extrabold text-white tracking-tight"
              >
                Discard this clip?
              </div>
              <p className="text-[12px] text-ink-400 leading-relaxed mt-1">
                Your trim, edits and caption aren&apos;t saved anywhere yet —
                closing now loses them.
              </p>
            </div>
            <div className="border-t border-ink-700">
              <button
                type="button"
                onClick={() => setConfirmDiscard(false)}
                className="w-full px-5 py-3 text-left flex items-center gap-2.5 hover:bg-white/[0.05] transition border-b border-ink-700"
              >
                <Wand2 size={14} className="text-green-300" />
                <span className="text-sm font-bold text-white">
                  Keep editing
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmDiscard(false);
                  onClose();
                }}
                className="w-full px-5 py-3 text-left flex items-center gap-2.5 hover:bg-rose-500/10 transition"
              >
                <Trash2 size={14} className="text-rose-300" />
                <span className="text-sm font-bold text-rose-300">
                  Discard clip
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body
  );
}

/* ========================================================================== */
/* Preview canvas                                                             */
/* ========================================================================== */

interface StudioPreviewProps {
  frameRef: React.RefObject<HTMLDivElement | null>;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  baseVideoUrl: string | null;
  posterUrl: string | null;
  backgroundUrl: string | null;
  filterPreset: (typeof CLIP_VIDEO_FILTERS)[number];
  clipMuted: boolean;
  onToggleMute: () => void;
  isAudio: boolean;
  showSoundwave: boolean;
  showHostCenter: boolean;
  waveColorPreset: (typeof CLIP_WAVE_COLORS)[number];
  wavePlacement: StudioPlacement;
  onWaveMove: (p: StudioPlacement) => void;
  pfpPlacement: StudioPlacement;
  onPfpMove: (p: StudioPlacement) => void;
  host: StudioSpaceForClip["host"];
  activeCaption: ClipCaptionSegment | null;
  captionStyle: "default" | "karaoke" | "oneword";
  fontStyle: (typeof CLIP_FONT_STYLES)[number];
  captionPlacement: StudioPlacement & { widthPct: number };
  onCaptionMove: (p: StudioPlacement & { widthPct: number }) => void;
  activeWordIndex: number;
  texts: StudioTextLayer[];
  selectedTextId: string | null;
  onSelectText: (id: string | null) => void;
  onTextMove: (id: string, p: StudioPlacement) => void;
  stickers: StudioStickerLayer[];
  selectedStickerId: string | null;
  onSelectSticker: (id: string | null) => void;
  onStickerMove: (id: string, p: StudioPlacement) => void;
  reaction: ReactionState | null;
  camStatus: CamStatus;
  camStreamRef: React.RefObject<MediaStream | null>;
  viewerAvatarUrl: string | null;
  onCamMove: (p: StudioPlacement) => void;
  recording: boolean;
  recSec: number;
  onStopRecording: () => void;
  takeUrl: string | null;
}

function StudioPreview(props: StudioPreviewProps) {
  const {
    frameRef,
    videoRef,
    baseVideoUrl,
    posterUrl,
    backgroundUrl,
    filterPreset,
    clipMuted,
    onToggleMute,
    isAudio,
    reaction,
  } = props;

  return (
    <div
      ref={frameRef}
      className="relative w-full aspect-[16/9] rounded-2xl overflow-hidden bg-black border border-ink-600 select-none"
    >
      {/* base media */}
      {baseVideoUrl ? (
        <video
          key={baseVideoUrl}
          ref={videoRef}
          src={baseVideoUrl}
          poster={posterUrl ?? undefined}
          muted
          loop
          playsInline
          autoPlay
          preload="auto"
          aria-hidden
          className="absolute inset-0 w-full h-full object-cover transition-[filter] duration-300 ease-out"
          style={{ filter: filterPreset.filter }}
        />
      ) : backgroundUrl ? (
        <div
          aria-hidden
          className="absolute inset-0 transition-[filter] duration-300 ease-out"
          style={{
            backgroundImage: `url(${backgroundUrl})`,
            backgroundSize: "cover",
            backgroundPosition: "center",
            filter: filterPreset.filter,
          }}
        />
      ) : reaction?.source.postText ? (
        // Text-only reaction source (e.g. reacting to a text post): the
        // body renders as a quote card on a dark canvas — the encode
        // worker rasterizes the same card as the base layer.
        <div
          aria-hidden
          className="absolute inset-0 flex items-center justify-center px-10 transition-[filter] duration-300 ease-out"
          style={{
            background:
              "radial-gradient(120% 120% at 50% 20%, #1d1d22 0%, #101013 58%, #0a0a0c 100%)",
            filter: filterPreset.filter,
          }}
        >
          <blockquote className="max-w-[420px] text-center">
            <span
              className="block text-[26px] font-black leading-none text-green-400/50 select-none"
              style={{ textShadow: "0 0 12px rgba(74,222,128,0.35)" }}
            >
              “
            </span>
            <p
              className="text-[19px] font-extrabold leading-snug text-white/95 break-words"
              style={{
                display: "-webkit-box",
                WebkitLineClamp: 6,
                WebkitBoxOrient: "vertical",
                overflow: "hidden",
                textShadow: "0 1px 8px rgba(0,0,0,0.6)",
              }}
            >
              {reaction.source.postText}
            </p>
            <footer className="mt-3 text-[12px] font-bold text-ink-300">
              @{reaction.source.author.username}
            </footer>
          </blockquote>
        </div>
      ) : null}

      {/* filter overlay wash */}
      {filterPreset.overlayCss && (
        <div
          aria-hidden
          className="absolute inset-0 pointer-events-none transition-opacity duration-300"
          style={{
            background: filterPreset.overlayCss,
            mixBlendMode: (filterPreset.overlayBlend ??
              "overlay") as React.CSSProperties["mixBlendMode"],
            opacity: filterPreset.overlayOpacity ?? 0.7,
          }}
        />
      )}

      {/* legibility scrim */}
      <div className="absolute inset-0 bg-gradient-to-b from-black/15 via-transparent to-black/65 pointer-events-none" />

      {/* audio visuals */}
      {isAudio && props.showSoundwave && (
        <DraggableLayer
          frameRef={frameRef}
          placement={props.wavePlacement}
          onMove={props.onWaveMove}
          ariaLabel="Drag soundwave"
        >
          <div
            className="flex items-center justify-center gap-1"
            style={{
              transform: `scale(${props.wavePlacement.scale})`,
              transformOrigin: "center",
            }}
          >
            {Array.from({ length: 28 }, (_, i) => (
              <span
                key={i}
                className="sigma-clip-wave-bar w-1.5 rounded-full"
                style={{
                  height: 28 + ((i * 11) % 64),
                  animationDelay: `${(i % 8) * 0.1}s`,
                  backgroundColor: props.waveColorPreset.base,
                  boxShadow: `0 0 8px ${props.waveColorPreset.glow}`,
                  opacity: 0.92,
                }}
              />
            ))}
          </div>
        </DraggableLayer>
      )}

      {isAudio && props.showHostCenter && (
        <DraggableLayer
          frameRef={frameRef}
          placement={props.pfpPlacement}
          onMove={props.onPfpMove}
          ariaLabel="Drag host PFP and credentials"
        >
          <div
            className="flex flex-col items-center gap-2.5"
            style={{
              transform: `scale(${props.pfpPlacement.scale})`,
              transformOrigin: "center",
            }}
          >
            <div
              className="rounded-full shadow-2xl"
              style={{
                padding: 4,
                backgroundColor: props.waveColorPreset.base,
                boxShadow: `0 0 36px ${props.waveColorPreset.glow}, 0 18px 48px rgba(0,0,0,0.55)`,
              }}
            >
              <div
                className="rounded-full overflow-hidden bg-ink-700 ring-2 ring-black flex items-center justify-center"
                style={{ width: 140, height: 140 }}
              >
                {props.host.avatarUrl ? (
                  // Raw <img>: the shared <Avatar> is square-rounded by design;
                  // this hero disc is deliberately circular (legacy parity).
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={props.host.avatarUrl}
                    alt=""
                    draggable={false}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="text-white font-extrabold" style={{ fontSize: 56 }}>
                    {(props.host.displayName ?? props.host.username)
                      .slice(0, 1)
                      .toUpperCase()}
                  </span>
                )}
              </div>
            </div>
            <div className="flex flex-col items-center gap-0.5 max-w-[220px]">
              <span
                className="text-[15px] font-extrabold text-white truncate drop-shadow"
                style={{ textShadow: "0 1px 4px rgba(0,0,0,0.7)" }}
              >
                {props.host.displayName ?? props.host.username}
              </span>
              {props.host.badges && props.host.badges.length > 0 && (
                <BadgeRow badges={props.host.badges} size={14} max={3} />
              )}
              <span
                className="text-[12px] text-ink-100 font-semibold drop-shadow"
                style={{ textShadow: "0 1px 3px rgba(0,0,0,0.7)" }}
              >
                @{props.host.username}
              </span>
            </div>
          </div>
        </DraggableLayer>
      )}

      {/* free text layers */}
      {props.texts.map((t) => {
        const font =
          CLIP_FONT_STYLES.find((f) => f.id === t.fontStyleId) ?? CLIP_FONT_STYLES[0];
        const color =
          CLIP_WAVE_COLORS.find((c) => c.id === t.colorId) ?? CLIP_WAVE_COLORS[0];
        return (
          <DraggableLayer
            key={t.id}
            frameRef={frameRef}
            placement={t.placement}
            onMove={(p) => props.onTextMove(t.id, p)}
            onTap={() => props.onSelectText(t.id)}
            ariaLabel={`Drag text: ${t.text}`}
            highlighted={props.selectedTextId === t.id}
          >
            <span
              className={cn(
                "inline-block max-w-[420px] px-2 text-center break-words leading-tight",
                font.className
              )}
              style={{
                ...font.style,
                color: color.id === "white" ? "#fff" : color.base,
                fontSize: "1.9rem",
                textShadow:
                  font.id === "neon-glow"
                    ? font.style?.textShadow
                    : `0 0 10px ${color.glow}, 0 2px 6px rgba(0,0,0,0.7)`,
                transform: `scale(${t.placement.scale})`,
                transformOrigin: "center",
              }}
            >
              {t.text}
            </span>
          </DraggableLayer>
        );
      })}

      {/* sticker layers */}
      {props.stickers.map((s) => (
        <DraggableLayer
          key={s.id}
          frameRef={frameRef}
          placement={s.placement}
          onMove={(p) => props.onStickerMove(s.id, p)}
          onTap={() => props.onSelectSticker(s.id)}
          ariaLabel="Drag sticker"
          highlighted={props.selectedStickerId === s.id}
        >
          <span
            className="inline-block"
            style={{
              transform: `scale(${s.placement.scale})`,
              transformOrigin: "center",
            }}
          >
            <StickerGlyph stickerId={s.stickerId} />
          </span>
        </DraggableLayer>
      ))}

      {/* reaction camera */}
      {reaction && (
        <ReactionCamLayer
          frameRef={frameRef}
          layout={reaction.layout}
          placement={reaction.camPlacement}
          onMove={props.onCamMove}
          camStatus={props.camStatus}
          camStreamRef={props.camStreamRef}
          viewerAvatarUrl={props.viewerAvatarUrl}
          takeUrl={props.takeUrl}
          recording={props.recording}
        />
      )}

      {/* auto captions */}
      {props.activeCaption && (
        <CaptionLayer
          frameRef={frameRef}
          caption={props.activeCaption}
          mode={props.captionStyle}
          fontStyle={props.fontStyle}
          placement={props.captionPlacement}
          onMove={props.onCaptionMove}
          activeWordIndex={props.activeWordIndex}
        />
      )}

      {/* source credit (reaction) */}
      {reaction && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 max-w-[70%] rounded-md bg-black/60 backdrop-blur px-2 py-1 pointer-events-none">
          <span className="block text-[10px] font-bold text-white/90 truncate">
            ▶ {reaction.source.title}
          </span>
        </div>
      )}

      {/* mute */}
      <button
        type="button"
        onClick={onToggleMute}
        aria-pressed={clipMuted}
        title={clipMuted ? "Unmute" : "Mute"}
        className="absolute top-3 left-3 z-20 h-8 w-8 rounded-full bg-black/65 backdrop-blur border border-white/30 inline-flex items-center justify-center text-white hover:bg-black/85 transition"
      >
        {clipMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
      </button>

      {/* REC pill */}
      {props.recording && (
        <div className="absolute top-3 right-3 z-20 flex items-center gap-2 rounded-full bg-black/70 backdrop-blur border border-red-500/50 pl-3 pr-1.5 py-1">
          <span
            className="h-2 w-2 rounded-full bg-red-500 animate-pulse"
            style={{ boxShadow: "0 0 8px rgba(239,68,68,0.9)" }}
          />
          <span className="text-[11px] font-bold text-white tabular-nums">
            {formatClipSeconds(props.recSec)} / {formatClipSeconds(REACTION_MAX_SEC)}
          </span>
          <button
            type="button"
            onClick={props.onStopRecording}
            aria-label="Stop recording"
            className="h-5 w-5 rounded-full bg-red-500/20 hover:bg-red-500/40 inline-flex items-center justify-center text-red-300 transition"
          >
            <Square size={9} fill="currentColor" />
          </button>
        </div>
      )}

      {/* Σ watermark — encoder parity, not user-controllable */}
      <div
        aria-hidden
        className="absolute bottom-3 right-3 pointer-events-none select-none flex items-center gap-1.5"
        style={{ opacity: 0.35 }}
      >
        <SigmaMark size={20} />
        <span
          className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-white drop-shadow"
          style={{ textShadow: "0 1px 2px rgba(0,0,0,0.65)" }}
        >
          Sigma
        </span>
      </div>
    </div>
  );
}

/* ========================================================================== */
/* Reaction camera layer                                                      */
/* ========================================================================== */

function ReactionCamLayer({
  frameRef,
  layout,
  placement,
  onMove,
  camStatus,
  camStreamRef,
  viewerAvatarUrl,
  takeUrl,
  recording,
}: {
  frameRef: React.RefObject<HTMLDivElement | null>;
  layout: ReactionLayout;
  placement: StudioPlacement;
  onMove: (p: StudioPlacement) => void;
  camStatus: CamStatus;
  camStreamRef: React.RefObject<MediaStream | null>;
  viewerAvatarUrl: string | null;
  /** Recorded take (blob URL) — replayed in the layer between takes. */
  takeUrl: string | null;
  recording: boolean;
}) {
  // srcObject can't be set declaratively — ref callback wires the stream.
  const attachStream = useCallback(
    (el: HTMLVideoElement | null) => {
      if (el && camStreamRef.current && el.srcObject !== camStreamRef.current) {
        el.srcObject = camStreamRef.current;
      }
    },
    [camStreamRef]
  );

  const shape =
    layout === "bubble"
      // circle-ok: a webcam LAYOUT shape the creator picks, one of three
      // (bubble / card / square) — not a profile picture, token logo or pool
      // graphic. Squaring it would delete a composition option rather than
      // enforce branding. See scripts/verify-square-branding.ts.
      ? { width: 110, height: 110, borderRadius: 9999 }
      : layout === "card"
        ? { width: 168, height: 94, borderRadius: 9 }
        : { width: 240, height: 240, borderRadius: 18 };

  const inner = (
    <div
      className="relative overflow-hidden bg-ink-900"
      style={{
        ...shape,
        transform: `scale(${placement.scale})`,
        transformOrigin: "center",
        boxShadow: `0 0 0 2px rgba(74,222,128,0.85), 0 0 18px rgba(74,222,128,0.5), 0 12px 32px rgba(0,0,0,0.55)`,
        // Green-screen mode fakes the chroma key with a soft oval mask —
        // the encode worker performs the real key on export.
        ...(layout === "green"
          ? {
              WebkitMaskImage:
                "radial-gradient(ellipse 68% 62% at 50% 44%, black 58%, transparent 76%)",
              maskImage:
                "radial-gradient(ellipse 68% 62% at 50% 44%, black 58%, transparent 76%)",
            }
          : {}),
      }}
    >
      {takeUrl && !recording ? (
        // Recorded take replay. The raw capture is unmirrored; mirror the
        // replay so it matches what the live preview showed while recording.
        <>
          <video
            key={takeUrl}
            src={takeUrl}
            autoPlay
            loop
            muted
            playsInline
            aria-hidden
            className="h-full w-full object-cover"
            style={{ transform: "scaleX(-1)" }}
          />
          <span className="absolute top-1.5 left-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[8px] font-extrabold uppercase tracking-widest text-green-300 pointer-events-none">
            Take
          </span>
        </>
      ) : camStatus === "live" ? (
        <video
          ref={attachStream}
          autoPlay
          playsInline
          muted
          aria-hidden
          className="h-full w-full object-cover"
          style={{ transform: "scaleX(-1)" }}
        />
      ) : (
        <div className="h-full w-full flex flex-col items-center justify-center gap-1.5 bg-ink-900">
          {viewerAvatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={viewerAvatarUrl}
              alt=""
              draggable={false}
              className="h-full w-full object-cover opacity-60"
            />
          ) : (
            <>
              {camStatus === "denied" ? (
                <CameraOff size={20} className="text-ink-400" />
              ) : (
                <Camera size={20} className="text-ink-400" />
              )}
              <span className="text-[9px] font-bold uppercase tracking-widest text-ink-400">
                {camStatus === "pending"
                  ? "Starting…"
                  : camStatus === "denied"
                    ? "No camera"
                    : "You"}
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );

  return (
    <DraggableLayer
      frameRef={frameRef}
      placement={placement}
      onMove={onMove}
      ariaLabel="Drag reaction camera"
    >
      {inner}
    </DraggableLayer>
  );
}

/* ========================================================================== */
/* Draggable layer chrome (parity: hover outline, grab cursor, % anchored)    */
/* ========================================================================== */

/** Keyboard support shared by every canvas layer: arrows nudge 2% (Shift =
 *  6%), +/- scales in the pinch clamp, Enter/Space selects. Keeps the
 *  role="button" honest for keyboard users. */
function layerKeyHandler(
  placement: StudioPlacement,
  onMove: (p: StudioPlacement) => void,
  onTap?: () => void
) {
  return (e: React.KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onTap?.();
      return;
    }
    const step = e.shiftKey ? 6 : 2;
    let dx = 0;
    let dy = 0;
    let dScale = 0;
    if (e.key === "ArrowLeft") dx = -step;
    else if (e.key === "ArrowRight") dx = step;
    else if (e.key === "ArrowUp") dy = -step;
    else if (e.key === "ArrowDown") dy = step;
    else if (e.key === "+" || e.key === "=") dScale = 0.1;
    else if (e.key === "-" || e.key === "_") dScale = -0.1;
    else return;
    e.preventDefault();
    e.stopPropagation();
    onMove({
      xPct: clampPct(placement.xPct + dx),
      yPct: clampPct(placement.yPct + dy),
      scale: clampScale(placement.scale + dScale),
    });
  };
}

function DraggableLayer({
  frameRef,
  placement,
  onMove,
  onTap,
  ariaLabel,
  highlighted = false,
  children,
}: {
  frameRef: React.RefObject<HTMLDivElement | null>;
  placement: StudioPlacement;
  onMove: (p: StudioPlacement) => void;
  onTap?: () => void;
  ariaLabel: string;
  highlighted?: boolean;
  children: React.ReactNode;
}) {
  const handlePointerDown = useGestureOnFrame(frameRef, placement, onMove);
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={ariaLabel}
      onKeyDown={layerKeyHandler(placement, onMove, onTap)}
      onPointerDown={(e) => {
        onTap?.();
        handlePointerDown(e);
      }}
      className={cn(
        "absolute z-10 rounded-md outline outline-2 cursor-grab active:cursor-grabbing transition",
        highlighted
          ? "outline-green-400/80"
          : "outline-transparent hover:outline-white/50"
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

/* ========================================================================== */
/* Caption layer (parity: 3 modes + drag + right-edge width resize)           */
/* ========================================================================== */

function CaptionLayer({
  frameRef,
  caption,
  mode,
  fontStyle,
  placement,
  onMove,
  activeWordIndex,
}: {
  frameRef: React.RefObject<HTMLDivElement | null>;
  caption: ClipCaptionSegment;
  mode: "default" | "karaoke" | "oneword";
  fontStyle: (typeof CLIP_FONT_STYLES)[number];
  placement: StudioPlacement & { widthPct: number };
  onMove: (p: StudioPlacement & { widthPct: number }) => void;
  activeWordIndex: number;
}) {
  const handlePointerDown = useGestureOnFrame(
    frameRef,
    placement,
    (p) => onMove({ ...p, widthPct: placement.widthPct })
  );

  const handleResize = (e: React.PointerEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const frame = frameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    const startX = e.clientX;
    const startWidth = placement.widthPct;
    const target = e.currentTarget as HTMLElement;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    const move = (ev: PointerEvent) => {
      // ×2: the layer is center-anchored, so each px of edge travel grows
      // the box on both sides (legacy behavior).
      const dxPct = ((ev.clientX - startX) / rect.width) * 100 * 2;
      onMove({
        ...placement,
        widthPct: Math.min(96, Math.max(20, startWidth + dxPct)),
      });
    };
    const up = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  };

  const word = caption.words[Math.min(activeWordIndex, caption.words.length - 1)];

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Drag captions"
      onKeyDown={layerKeyHandler(placement, (p) =>
        onMove({ ...p, widthPct: placement.widthPct })
      )}
      onPointerDown={handlePointerDown}
      className="absolute z-10 group rounded-md outline outline-2 outline-transparent hover:outline-white/50 cursor-grab active:cursor-grabbing transition"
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
        style={{ transform: `scale(${placement.scale})`, transformOrigin: "center" }}
      >
        {mode === "oneword" ? (
          <span
            className={cn(
              "inline-block max-w-full break-words drop-shadow leading-none",
              fontStyle.className
            )}
            style={{
              ...fontStyle.style,
              fontSize: "3.75rem",
              letterSpacing: fontStyle.style?.letterSpacing ?? "0.02em",
            }}
          >
            {word?.text ?? ""}
          </span>
        ) : mode === "karaoke" ? (
          <span
            className={cn("leading-tight", fontStyle.className)}
            style={{ ...fontStyle.style, fontSize: "1.5rem" }}
          >
            {caption.words.map((w, i) => (
              <span
                key={i}
                className={cn(
                  "transition-colors duration-150",
                  i === activeWordIndex
                    ? "text-green-300"
                    : i < activeWordIndex
                      ? "text-white/60"
                      : "text-white"
                )}
                style={
                  i === activeWordIndex
                    ? {
                        textShadow:
                          "0 0 8px rgba(74,222,128,0.85), 0 0 18px rgba(74,222,128,0.45)",
                      }
                    : undefined
                }
              >
                {w.text}
                {i < caption.words.length - 1 ? " " : ""}
              </span>
            ))}
          </span>
        ) : (
          <span
            className={cn("leading-tight drop-shadow", fontStyle.className)}
            style={{ ...fontStyle.style, fontSize: "1.5rem" }}
          >
            {caption.text}
          </span>
        )}
      </div>
      <span
        role="separator"
        aria-orientation="vertical"
        onPointerDown={handleResize}
        className="absolute top-1/2 -translate-y-1/2 right-[-8px] h-12 w-3 rounded-full bg-white/0 group-hover:bg-white/80 transition cursor-ew-resize"
      />
    </div>
  );
}

/* ========================================================================== */
/* Sticker glyph renderer                                                     */
/* ========================================================================== */

function StickerGlyph({ stickerId }: { stickerId: string }) {
  const def = STUDIO_STICKERS.find((s) => s.id === stickerId);
  if (!def) return null;
  switch (def.kind) {
    case "sigma":
      return (
        <span
          className="inline-block"
          style={{ filter: "drop-shadow(0 0 9px rgba(0,212,243,0.45))" }}
        >
          <SigmaMark size={44} />
        </span>
      );
    case "diamond":
      return (
        <span className="inline-block text-green-300">
          <DiamondGlyph size={40} />
        </span>
      );
    case "ticker":
      return (
        <span
          className="inline-block rounded-md bg-black/60 backdrop-blur px-2 py-1 font-mono font-black tabular-nums text-green-300"
          style={{
            fontSize: 18,
            transform: "skewX(-6deg)",
            textShadow: "0 0 6px rgba(74,222,128,0.95), 0 0 14px rgba(74,222,128,0.5)",
          }}
        >
          {def.value}
        </span>
      );
    case "live":
      return (
        <span
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-ink-800/85 backdrop-blur border border-white/30 text-white text-[11px] font-extrabold tracking-widest"
          style={{
            boxShadow: "0 0 6px rgba(74,222,128,0.55), 0 0 12px rgba(74,222,128,0.3)",
          }}
        >
          <span
            className="h-1.5 w-1.5 rounded-full bg-green-400 animate-pulse"
            style={{ boxShadow: "0 0 6px rgba(74,222,128,1)" }}
          />
          LIVE
        </span>
      );
    case "bonding":
      return (
        <span
          className="inline-block rounded-full border border-green-400/45 bg-black/70 backdrop-blur px-3 py-1 font-extrabold tabular-nums text-green-200"
          style={{
            fontSize: 15,
            boxShadow:
              "0 0 14px rgba(74,222,128,0.55), inset 0 0 8px rgba(74,222,128,0.18)",
            textShadow: "0 0 8px rgba(74,222,128,0.7)",
          }}
        >
          {def.value}
        </span>
      );
    case "chip":
      return (
        <span
          className="inline-block rounded-lg bg-white px-3 py-1 font-black uppercase tracking-wide text-black"
          style={{ fontSize: 20, transform: "rotate(-4deg)", boxShadow: "0 6px 18px rgba(0,0,0,0.45)" }}
        >
          {def.value}
        </span>
      );
    default:
      return (
        <span className="inline-block leading-none" style={{ fontSize: 44 }}>
          {def.value}
        </span>
      );
  }
}

/* ========================================================================== */
/* Timeline (always-visible filmstrip trim)                                   */
/* ========================================================================== */

function StudioTimeline({
  startSec,
  endSec,
  totalSec,
  playheadPct,
  speed,
  onSpeedTap,
  onChange,
}: {
  startSec: number;
  endSec: number;
  totalSec: number;
  playheadPct: number | null;
  speed: StudioSpeed;
  onSpeedTap: () => void;
  onChange: (start: number, end: number) => void;
}) {
  const minGapSec = 1;
  // Fractions (numbers) — calc() multiplies a length by a NUMBER, which is
  // valid everywhere; percent×percent "typed arithmetic" is CSS Values 4
  // only (drops silently in Firefox / older Safari+Chrome).
  const startFrac = startSec / totalSec;
  const endFrac = endSec / totalSec;

  return (
    <div className="px-4 pt-3 pb-1">
      <div className="relative h-11">
        {/* filmstrip track */}
        <div
          className="absolute inset-x-1 top-1/2 -translate-y-1/2 h-8 rounded-lg overflow-hidden border border-ink-700 bg-ink-900"
          style={{
            backgroundImage:
              "repeating-linear-gradient(90deg, rgba(255,255,255,0.05) 0px, rgba(255,255,255,0.05) 1px, transparent 1px, transparent 14px), repeating-linear-gradient(90deg, rgba(255,255,255,0.02) 0px, rgba(255,255,255,0.02) 7px, transparent 7px, transparent 14px)",
          }}
        />
        {/* selected window */}
        <div
          className="absolute top-1/2 -translate-y-1/2 h-8 rounded-md border-2 border-green-500 bg-green-500/15 pointer-events-none"
          style={{
            left: `calc(4px + (100% - 8px) * ${startFrac.toFixed(4)})`,
            right: `calc(4px + (100% - 8px) * ${(1 - endFrac).toFixed(4)})`,
            boxShadow:
              "0 0 8px rgba(34,197,94,0.65), inset 0 0 12px rgba(34,197,94,0.12)",
          }}
        />
        {/* playhead */}
        {playheadPct !== null && (
          <div
            className="absolute top-1/2 -translate-y-1/2 h-9 w-0.5 rounded-full bg-white pointer-events-none"
            style={{
              left: `calc(4px + (100% - 8px) * ${(
                startFrac +
                (endFrac - startFrac) * playheadPct
              ).toFixed(4)})`,
              boxShadow: "0 0 6px rgba(255,255,255,0.8)",
            }}
          />
        )}
        {/* Native dual handles (legacy-styled thumbs). Each input's hit
            area is CLIPPED to its own side of the midpoint between the
            handles — stacked full-width ranges otherwise let the last
            input capture every press, and native jump-to-click collapses
            the window. (pointer-events:none + thumb auto is NOT honored
            by Chromium's ::-webkit-slider-thumb, so clip-path it is.)
            Keyboard focus/arrows are unaffected by clip-path. */}
        <input
          type="range"
          min={0}
          max={totalSec}
          step={1}
          value={startSec}
          aria-label="Clip start"
          onChange={(e) =>
            onChange(Math.min(Number(e.target.value), endSec - minGapSec), endSec)
          }
          className="sigma-clip-scrub-handle absolute inset-0 w-full"
          style={{
            clipPath: `inset(0 ${(100 - ((startFrac + endFrac) / 2) * 100).toFixed(2)}% 0 0)`,
          }}
        />
        <input
          type="range"
          min={0}
          max={totalSec}
          step={1}
          value={endSec}
          aria-label="Clip end"
          onChange={(e) =>
            onChange(startSec, Math.max(Number(e.target.value), startSec + minGapSec))
          }
          className="sigma-clip-scrub-handle absolute inset-0 w-full"
          style={{
            clipPath: `inset(0 0 0 ${(((startFrac + endFrac) / 2) * 100).toFixed(2)}%)`,
          }}
        />
      </div>
      <div className="flex items-center justify-between text-[11px] text-ink-300 font-semibold tabular-nums mt-1">
        <span>
          Start <b className="text-white font-bold">{formatClipSeconds(startSec)}</b>
        </span>
        <button
          type="button"
          onClick={onSpeedTap}
          className="inline-flex items-center gap-1 rounded-md border border-ink-700 bg-ink-900/60 px-1.5 py-0.5 text-[10px] font-extrabold text-green-300 hover:border-ink-500 transition tabular-nums"
          title="Playback speed"
        >
          <Gauge size={10} />
          {formatSpeed(speed)}
        </button>
        <span>
          End <b className="text-white font-bold">{formatClipSeconds(endSec)}</b>
        </span>
        <span className="text-ink-400">
          Source {formatClipSeconds(totalSec)}
        </span>
      </div>
    </div>
  );
}

/* ========================================================================== */
/* Tool panels                                                                */
/* ========================================================================== */

function PanelHint({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] text-ink-400 leading-snug">{children}</p>;
}

function MiniSlider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format = (v: number) => `${Math.round(v * 100)}%`,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-[11px] text-ink-300 font-semibold w-14 shrink-0">
        {label}
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
        className="sigma-clip-scrub-handle flex-1"
        style={{ height: 20 }}
      />
      <span className="text-[10px] text-ink-400 tabular-nums w-10 text-right">
        {format(value)}
      </span>
    </div>
  );
}

/* ------------------------------- Speed ---------------------------------- */

function SpeedPanel({
  speed,
  onChange,
}: {
  speed: StudioSpeed;
  onChange: (s: StudioSpeed) => void;
}) {
  return (
    <div className="space-y-2.5">
      <div className="flex gap-1.5">
        {STUDIO_SPEEDS.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={speed === s}
            onClick={() => onChange(s)}
            className={cn(
              "flex-1 h-10 rounded-xl border text-[13px] font-extrabold tabular-nums transition",
              speed === s
                ? "bg-green-500 text-black border-green-400"
                : "bg-ink-900/50 text-ink-200 border-ink-600 hover:text-white hover:border-ink-400"
            )}
            style={
              speed === s ? { boxShadow: "0 0 12px rgba(74,222,128,0.35)" } : undefined
            }
          >
            {formatSpeed(s)}
          </button>
        ))}
      </div>
      <PanelHint>
        Applies live to the preview and to the exported clip. Audio pitch is
        preserved on export.
      </PanelHint>
    </div>
  );
}

/* ------------------------------- Filters -------------------------------- */

function FilterPanel({
  active,
  onChange,
}: {
  active: ClipVideoFilter;
  onChange: (f: ClipVideoFilter) => void;
}) {
  return (
    <div className="space-y-2.5">
      <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {CLIP_VIDEO_FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={active === f.id}
            onClick={() => onChange(f.id)}
            className={cn(
              "group relative h-16 w-24 shrink-0 rounded-lg overflow-hidden border transition",
              active === f.id
                ? "border-green-400 ring-2 ring-green-400/40"
                : "border-ink-600 hover:border-ink-400"
            )}
          >
            <span
              aria-hidden
              className="absolute inset-0 bg-cover bg-center"
              style={{
                backgroundImage: `url(${FILTER_PREVIEW_URL})`,
                filter: f.filter,
              }}
            />
            {f.overlayCss && (
              <span
                aria-hidden
                className="absolute inset-0"
                style={{
                  background: f.overlayCss,
                  mixBlendMode: (f.overlayBlend ??
                    "overlay") as React.CSSProperties["mixBlendMode"],
                  opacity: f.overlayOpacity ?? 0.7,
                }}
              />
            )}
            <span className="absolute inset-x-0 bottom-0 text-[9px] font-extrabold uppercase tracking-widest text-white text-center bg-gradient-to-t from-black/85 to-transparent px-1 pt-2 pb-0.5">
              {f.label}
            </span>
            {active === f.id && (
              <span className="absolute top-1 right-1 h-4 w-4 rounded-full bg-green-500 text-black inline-flex items-center justify-center">
                <Check size={10} strokeWidth={3.5} />
              </span>
            )}
          </button>
        ))}
      </div>
      <PanelHint>Filters render in the preview exactly as they export.</PanelHint>
    </div>
  );
}

/* --------------------------------- Text --------------------------------- */

function TextPanel({
  texts,
  selected,
  draft,
  onDraft,
  onAdd,
  onSelect,
  onRemove,
  onPatch,
}: {
  texts: StudioTextLayer[];
  selected: StudioTextLayer | null;
  draft: string;
  onDraft: (v: string) => void;
  onAdd: () => void;
  onSelect: (id: string | null) => void;
  onRemove: (id: string) => void;
  onPatch: (id: string, patch: Partial<StudioTextLayer>) => void;
}) {
  return (
    <div className="space-y-2.5">
      <div className="flex gap-1.5">
        <input
          type="text"
          value={draft}
          maxLength={MAX_TEXT_LENGTH}
          onChange={(e) => onDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onAdd();
          }}
          placeholder="Add text…"
          aria-label="New text overlay"
          className="flex-1 h-10 rounded-xl bg-ink-900/60 border border-ink-700/60 px-3 text-sm text-white placeholder:text-ink-500 outline-none focus:border-ink-400 transition"
        />
        <button
          type="button"
          onClick={onAdd}
          disabled={!draft.trim() || texts.length >= MAX_TEXT_LAYERS}
          aria-label="Add text overlay"
          className="h-10 w-10 shrink-0 rounded-xl bg-green-500 text-black inline-flex items-center justify-center disabled:opacity-40 hover:bg-green-400 transition"
        >
          <Plus size={16} strokeWidth={3} />
        </button>
      </div>

      {texts.length > 0 && (
        <div className="flex gap-1.5 flex-wrap">
          {texts.map((t) => (
            <span
              key={t.id}
              className={cn(
                "inline-flex items-center gap-1 rounded-lg border px-2 h-8 text-[11px] font-bold transition cursor-pointer max-w-[150px]",
                selected?.id === t.id
                  ? "border-green-400 bg-green-500/10 text-white"
                  : "border-ink-600 bg-ink-900/50 text-ink-200 hover:text-white"
              )}
              onClick={() => onSelect(t.id)}
            >
              <span className="truncate">{t.text}</span>
              <button
                type="button"
                aria-label={`Remove text: ${t.text}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(t.id);
                }}
                className="text-ink-400 hover:text-white transition"
              >
                <X size={11} strokeWidth={3} />
              </button>
            </span>
          ))}
        </div>
      )}

      {selected ? (
        <>
          <div className="flex flex-wrap gap-1.5">
            {CLIP_FONT_STYLES.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={selected.fontStyleId === f.id}
                onClick={() => onPatch(selected.id, { fontStyleId: f.id })}
                className={cn(
                  "px-2.5 h-8 rounded-lg text-[12px] transition border",
                  selected.fontStyleId === f.id
                    ? "border-white bg-white/10 text-white"
                    : "border-ink-600 bg-ink-900/50 text-ink-200 hover:text-white hover:border-ink-400"
                )}
                style={f.style}
              >
                <span className={f.className}>{f.label}</span>
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            {CLIP_WAVE_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-label={`${c.label} text color`}
                aria-pressed={selected.colorId === c.id}
                onClick={() => onPatch(selected.id, { colorId: c.id })}
                className={cn(
                  "h-4 w-4 rounded-full transition",
                  selected.colorId === c.id
                    ? "ring-[1.5px] ring-white ring-offset-1 ring-offset-ink-950 scale-110"
                    : "ring-1 ring-white/20 hover:scale-110"
                )}
                style={{
                  backgroundColor: c.base,
                  ...(selected.colorId === c.id
                    ? { boxShadow: `0 0 8px ${c.glow}` }
                    : {}),
                }}
              />
            ))}
            <div className="flex-1" />
            <MiniSliderInline
              value={selected.placement.scale}
              onChange={(scale) =>
                onPatch(selected.id, {
                  placement: { ...selected.placement, scale },
                })
              }
            />
          </div>
          <PanelHint>Drag on the canvas to place · pinch to resize.</PanelHint>
        </>
      ) : (
        <PanelHint>
          Up to {MAX_TEXT_LAYERS} text layers. Tap a layer (here or on the
          canvas) to restyle it.
        </PanelHint>
      )}
    </div>
  );
}

/** Compact scale slider used inline inside panel rows. */
function MiniSliderInline({
  value,
  onChange,
}: {
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex items-center gap-1.5 w-36">
      <input
        type="range"
        min={0.4}
        max={2.2}
        step={0.05}
        value={value}
        aria-label="Size"
        onChange={(e) => onChange(Number(e.target.value))}
        className="sigma-clip-scrub-handle flex-1"
        style={{ height: 20 }}
      />
      <span className="text-[10px] text-ink-400 tabular-nums w-9 text-right">
        {Math.round(value * 100)}%
      </span>
    </div>
  );
}

/* ------------------------------- Stickers ------------------------------- */

function StickerPanel({
  layers,
  selected,
  onAdd,
  onSelect,
  onRemove,
  onScale,
}: {
  layers: StudioStickerLayer[];
  selected: StudioStickerLayer | null;
  onAdd: (stickerId: string) => void;
  onSelect: (id: string | null) => void;
  onRemove: (id: string) => void;
  onScale: (id: string, scale: number) => void;
}) {
  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-7 gap-1.5">
        {STUDIO_STICKERS.map((s) => (
          <button
            key={s.id}
            type="button"
            title={s.label}
            aria-label={`Add ${s.label} sticker`}
            onClick={() => onAdd(s.id)}
            disabled={layers.length >= MAX_STICKER_LAYERS}
            className="h-12 rounded-lg border border-ink-600 bg-ink-900/50 hover:border-ink-400 hover:bg-ink-900 transition inline-flex items-center justify-center disabled:opacity-40 overflow-hidden"
          >
            <span className="scale-[0.55] pointer-events-none">
              <StickerGlyph stickerId={s.id} />
            </span>
          </button>
        ))}
      </div>
      {selected && (
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-ink-300 font-semibold">
            {STUDIO_STICKERS.find((d) => d.id === selected.stickerId)?.label}
          </span>
          <div className="flex-1" />
          <MiniSliderInline
            value={selected.placement.scale}
            onChange={(scale) => onScale(selected.id, scale)}
          />
          <button
            type="button"
            aria-label="Remove sticker"
            onClick={() => onRemove(selected.id)}
            className="h-8 w-8 rounded-lg border border-ink-600 bg-ink-900/50 text-rose-300 hover:border-rose-400/60 transition inline-flex items-center justify-center"
          >
            <Trash2 size={13} />
          </button>
        </div>
      )}
      <PanelHint>
        {layers.length}/{MAX_STICKER_LAYERS} placed · tap a sticker on the
        canvas to select, drag to move, pinch to resize.
      </PanelHint>
    </div>
  );
}

/* ------------------------------- Captions ------------------------------- */

function CaptionsPanel({
  captions,
  autoCaptions,
  fontStyleId,
  onFont,
  karaokeMode,
  oneWordMode,
  onKaraoke,
  onOneWord,
  placement,
  onPlacement,
}: {
  captions: ClipCaptionSegment[];
  /** Whether trimming generates captions at all — the fake STT runs with the
   *  viewer's demo switch on only, so the empty-state hint must not promise
   *  captions that will never arrive. */
  autoCaptions: boolean;
  fontStyleId: string;
  onFont: (id: string) => void;
  karaokeMode: boolean;
  oneWordMode: boolean;
  onKaraoke: (on: boolean) => void;
  onOneWord: (on: boolean) => void;
  placement: StudioPlacement & { widthPct: number };
  onPlacement: (p: StudioPlacement & { widthPct: number }) => void;
}) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-1.5 text-[11px] leading-snug">
        <Sparkles
          size={12}
          className="text-green-300 shrink-0"
          style={{ filter: "drop-shadow(0 0 4px rgba(74,222,128,0.55))" }}
        />
        {captions.length ? (
          <span className="text-white font-bold">
            {captions.length} segment{captions.length === 1 ? "" : "s"}
            <span className="text-ink-400 font-semibold">
              {" "}
              · auto-generated from the trimmed section
            </span>
          </span>
        ) : (
          <span className="text-white font-bold">
            No captions yet
            <span className="text-ink-400 font-semibold">
              {" "}
              {autoCaptions ? (
                "· trim at least 2s to generate"
              ) : (
                <span className="max-lg:hidden">· auto-captions coming soon</span>
              )}
            </span>
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {CLIP_FONT_STYLES.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={fontStyleId === f.id}
            onClick={() => onFont(f.id)}
            className={cn(
              "px-2.5 h-8 rounded-lg text-[12px] tabular-nums transition border",
              fontStyleId === f.id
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
          <div className="grid grid-cols-2 gap-2">
            <CaptionStyleToggle
              label="Karaoke"
              active={karaokeMode}
              onToggle={() => onKaraoke(!karaokeMode)}
            />
            <CaptionStyleToggle
              label="One Word"
              active={oneWordMode}
              onToggle={() => onOneWord(!oneWordMode)}
            />
          </div>
          <MiniSlider
            label="Size"
            value={placement.scale}
            min={0.4}
            max={2.2}
            step={0.05}
            onChange={(scale) => onPlacement({ ...placement, scale })}
          />
          {(karaokeMode || oneWordMode) && (
            <MiniSlider
              label="Width"
              value={placement.widthPct / 100}
              min={0.2} /* matches the drag-resize clamp (20–96%) */
              max={0.96}
              step={0.02}
              onChange={(v) => onPlacement({ ...placement, widthPct: v * 100 })}
            />
          )}
        </>
      )}
    </div>
  );
}

function CaptionStyleToggle({
  label,
  active,
  onToggle,
}: {
  label: string;
  active: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onToggle}
      className={cn(
        "h-11 rounded-xl border text-[12px] font-bold tracking-wide transition flex items-center justify-between px-3",
        active
          ? "bg-green-500/15 border-green-400 text-white"
          : "bg-ink-900/50 border-ink-600 text-ink-200 hover:text-white hover:border-ink-400"
      )}
    >
      <span className="inline-flex items-center gap-1.5">
        <Sparkles size={13} className={active ? "text-green-300" : "text-ink-400"} />
        {label}
      </span>
      <span
        className={cn(
          "text-[10px] uppercase tracking-widest font-extrabold",
          active ? "text-green-300" : "text-ink-400"
        )}
      >
        {active ? "On" : "Off"}
      </span>
    </button>
  );
}

/* -------------------------------- Sound --------------------------------- */

const MUSIC_CATEGORIES = [
  "All",
  ...Array.from(new Set(CLIP_MUSIC_TRACKS.map((t) => t.category))),
];

function SoundPanel({
  selected,
  category,
  onCategory,
  onSelect,
  musicVolume,
  onMusicVolume,
}: {
  selected: ClipMusicTrack | null;
  category: string;
  onCategory: (c: string) => void;
  onSelect: (id: string | null) => void;
  musicVolume: number;
  onMusicVolume: (v: number) => void;
}) {
  const shown =
    category === "All"
      ? CLIP_MUSIC_TRACKS
      : CLIP_MUSIC_TRACKS.filter((t) => t.category === category);

  return (
    <div className="space-y-2">
      <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {MUSIC_CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={category === c}
            onClick={() => onCategory(c)}
            className={cn(
              "h-7 px-2.5 shrink-0 rounded-full text-[11px] font-bold transition border",
              category === c
                ? "bg-green-500 text-black border-green-400"
                : "bg-transparent text-ink-200 border-ink-600 hover:bg-ink-800"
            )}
          >
            {c}
          </button>
        ))}
      </div>

      <div className="max-h-[132px] overflow-y-auto rounded-xl border border-ink-700/60 bg-ink-900/40 divide-y divide-ink-700/40">
        <button
          type="button"
          onClick={() => onSelect(null)}
          className={cn(
            "w-full px-3 py-2 flex items-center gap-2 text-left hover:bg-ink-800/60 transition",
            selected === null ? "text-white" : "text-ink-300"
          )}
        >
          <VolumeX size={12} className="text-ink-400 shrink-0" />
          <span className="text-[12.5px] font-semibold flex-1">
            None — original audio only
          </span>
          {selected === null && <Check size={13} className="text-green-300" />}
        </button>
        {shown.map((t) => {
          const isSel = selected?.id === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onSelect(t.id)}
              className={cn(
                "w-full px-3 py-2 flex items-center gap-2 text-left hover:bg-ink-800/60 transition",
                isSel && "bg-ink-800/40"
              )}
            >
              <Music
                size={12}
                className={cn("shrink-0", isSel ? "text-green-300" : "text-ink-400")}
              />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-bold text-white truncate">
                  {t.name}
                </span>
                <span className="block text-[9px] uppercase tracking-wider text-ink-400 font-bold">
                  {t.category}
                </span>
              </span>
              {/* decorative mini-wave — the library is label-only today */}
              {isSel && (
                <span className="flex items-end gap-[2px] h-4" aria-hidden>
                  {[5, 9, 13, 7, 11].map((h, i) => (
                    <span
                      key={i}
                      className="sigma-clip-wave-bar w-[2.5px] rounded-full bg-green-400"
                      style={{ height: h, animationDelay: `${i * 0.12}s` }}
                    />
                  ))}
                </span>
              )}
              <span className="text-[11px] text-ink-300 tabular-nums shrink-0">
                {formatClipSeconds(t.durationSec)}
              </span>
            </button>
          );
        })}
      </div>

      {selected && (
        <MiniSlider
          label="Music"
          value={musicVolume}
          min={0}
          max={100}
          step={1}
          onChange={onMusicVolume}
          format={(v) => `${Math.round(v)}%`}
        />
      )}
    </div>
  );
}

/* -------------------------------- Volume -------------------------------- */

function VolumePanel({
  mix,
  onChange,
  muted,
  onToggleMute,
  micActive,
  musicActive,
}: {
  mix: StudioVolumeMix;
  onChange: (m: StudioVolumeMix) => void;
  muted: boolean;
  onToggleMute: () => void;
  micActive: boolean;
  musicActive: boolean;
}) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2">
        <AudioLines size={13} className="text-ink-300 shrink-0" />
        <div className="flex-1">
          <MiniSlider
            label="Original"
            value={muted ? 0 : mix.original}
            min={0}
            max={100}
            step={1}
            onChange={(v) => {
              // Dragging the volume while muted unmutes — otherwise the
              // controlled value pins to 0 and the slider reads as dead
              // while silently mutating state.
              if (muted && v > 0) onToggleMute();
              onChange({ ...mix, original: v });
            }}
            format={(v) => `${Math.round(v)}%`}
          />
        </div>
        <button
          type="button"
          aria-pressed={muted}
          onClick={onToggleMute}
          className={cn(
            "h-8 px-2.5 rounded-lg border text-[10px] font-extrabold uppercase tracking-widest transition",
            muted
              ? "bg-rose-500/15 border-rose-400/60 text-rose-300"
              : "bg-ink-900/50 border-ink-600 text-ink-300 hover:text-white"
          )}
        >
          {muted ? "Muted" : "Mute"}
        </button>
      </div>
      <div
        className={cn(
          "flex items-center gap-2",
          !musicActive && "opacity-40 pointer-events-none"
        )}
      >
        <Music size={13} className="text-ink-300 shrink-0" />
        <div className="flex-1">
          <MiniSlider
            label="Music"
            value={mix.music}
            min={0}
            max={100}
            step={1}
            onChange={(v) => onChange({ ...mix, music: v })}
            format={(v) => `${Math.round(v)}%`}
          />
        </div>
      </div>
      <div
        className={cn(
          "flex items-center gap-2",
          !micActive && "opacity-40 pointer-events-none"
        )}
      >
        <Mic size={13} className="text-ink-300 shrink-0" />
        <div className="flex-1">
          <MiniSlider
            label="Mic"
            value={mix.mic}
            min={0}
            max={100}
            step={1}
            onChange={(v) => onChange({ ...mix, mic: v })}
            format={(v) => `${Math.round(v)}%`}
          />
        </div>
      </div>
      <PanelHint>
        Original volume applies live in the preview. Music scores the export
        {micActive ? "; Mic mixes your reaction take." : "."}
      </PanelHint>
    </div>
  );
}

/* ------------------------------ Voice FX -------------------------------- */

function FxPanel({
  active,
  previewing,
  onPick,
}: {
  active: ClipAudioEffect;
  previewing: ClipAudioEffect | null;
  onPick: (e: ClipAudioEffect) => void;
}) {
  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-5 gap-1">
        {CLIP_AUDIO_EFFECTS.map((eff) => (
          <button
            key={eff.id}
            type="button"
            title={eff.hint}
            aria-pressed={active === eff.id}
            onClick={() => onPick(eff.id)}
            className={cn(
              "relative h-9 px-1 rounded-lg border text-[11px] font-bold tracking-wide transition",
              active === eff.id
                ? "bg-white text-black border-white"
                : "bg-ink-900/50 text-ink-200 border-ink-600 hover:text-white hover:border-ink-400"
            )}
          >
            {eff.label}
            {previewing === eff.id && (
              <span
                className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-green-400 animate-pulse"
                style={{ boxShadow: "0 0 6px rgba(74,222,128,0.85)" }}
              />
            )}
          </button>
        ))}
      </div>
      <PanelHint>
        Tap to select and audition ~6s on the room audio. The effect renders
        into the export.
      </PanelHint>
    </div>
  );
}

/* -------------------------------- React --------------------------------- */

function ReactPanel({
  reaction,
  catalog,
  camStatus,
  recording,
  recSec,
  hasTake,
  onPick,
  onExit,
  onLayout,
  onEnableCamera,
  onStartRecording,
  onStopRecording,
}: {
  reaction: ReactionState | null;
  catalog: ReactionSourceClip[];
  camStatus: CamStatus;
  recording: boolean;
  recSec: number;
  hasTake: boolean;
  onPick: (c: ReactionSourceClip) => void;
  onExit: () => void;
  onLayout: (l: ReactionLayout) => void;
  onEnableCamera: () => void;
  onStartRecording: () => void;
  onStopRecording: () => void;
}) {
  if (!reaction) {
    return (
      <div className="space-y-2">
        <PanelHint>
          React to an existing clip — it becomes the base layer and your
          camera composites over it (green screen / PiP, X- and TikTok-style).
        </PanelHint>
        {catalog.length ? (
          <div className="max-h-[132px] overflow-y-auto rounded-xl border border-ink-700/60 bg-ink-900/40 divide-y divide-ink-700/40">
            {catalog.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => onPick(c)}
                className="w-full px-3 py-2 flex items-center gap-2.5 text-left hover:bg-ink-800/60 transition"
              >
                <span className="h-10 w-10 shrink-0 rounded-lg overflow-hidden bg-ink-700">
                  {c.thumbnailUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={c.thumbnailUrl}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="h-full w-full flex items-center justify-center text-ink-400">
                      <PictureInPicture2 size={14} />
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[12.5px] font-bold text-white truncate">
                    {c.title}
                  </span>
                  <span className="block text-[10px] text-ink-400 font-semibold">
                    @{c.author.username}
                    {c.durationSec
                      ? ` · ${formatClipSeconds(c.durationSec)}`
                      : ""}
                  </span>
                </span>
                <span className="text-[10px] font-extrabold uppercase tracking-widest text-green-300 shrink-0">
                  React
                </span>
              </button>
            ))}
          </div>
        ) : (
          <PanelHint>
            No clips to react to here — open the studio from a clip&apos;s
            React action instead.
          </PanelHint>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2.5 rounded-xl border border-ink-700/60 bg-ink-900/40 px-3 py-2">
        <span className="h-9 w-9 shrink-0 rounded-lg overflow-hidden bg-ink-700">
          {reaction.source.thumbnailUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={reaction.source.thumbnailUrl}
              alt=""
              className="h-full w-full object-cover"
            />
          ) : (
            <span className="h-full w-full flex items-center justify-center text-ink-400">
              <PictureInPicture2 size={14} />
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[12.5px] font-bold text-white truncate">
            {reaction.source.title}
          </span>
          <span className="block text-[10px] text-ink-400 font-semibold">
            @{reaction.source.author.username}
          </span>
        </span>
        {/* Removing the source only makes sense when there's a catalog to
            pick another from. Launcher-mounted studios (React from a menu)
            are single-subject — removing would strand the editor over a
            synthesized empty space. */}
        {catalog.length > 0 && (
          <button
            type="button"
            aria-label="Remove reaction source"
            onClick={onExit}
            className="h-7 w-7 shrink-0 rounded-lg border border-ink-600 text-ink-300 hover:text-white hover:border-ink-400 transition inline-flex items-center justify-center"
          >
            <X size={12} strokeWidth={3} />
          </button>
        )}
      </div>

      <div className="grid grid-cols-3 p-1 rounded-xl bg-ink-900/60 border border-ink-700/60 gap-0.5">
        {REACTION_LAYOUTS.map((l) => (
          <button
            key={l.id}
            type="button"
            role="radio"
            aria-checked={reaction.layout === l.id}
            title={l.hint}
            onClick={() => onLayout(l.id)}
            className={cn(
              "h-9 rounded-lg text-[12px] font-bold transition",
              reaction.layout === l.id
                ? "bg-white text-black shadow-sm"
                : "text-ink-300 hover:text-white"
            )}
          >
            {l.label}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-2">
        {/* Camera state — the take itself never blocks on permission: a
            denied/idle camera records over the fallback tile (capture is a
            stub either way; the real pipeline keys whatever layer is live). */}
        {camStatus !== "live" && (
          <button
            type="button"
            onClick={onEnableCamera}
            disabled={camStatus === "pending"}
            className="flex-1 h-10 rounded-xl border border-green-400/60 bg-green-500/10 text-green-200 text-[12px] font-bold inline-flex items-center justify-center gap-2 hover:bg-green-500/20 transition disabled:opacity-60"
          >
            <Camera size={14} />
            {camStatus === "pending"
              ? "Requesting camera…"
              : camStatus === "denied"
                ? "Camera blocked — retry"
                : "Enable camera"}
          </button>
        )}
        {recording ? (
          <button
            type="button"
            onClick={onStopRecording}
            className="flex-1 h-10 rounded-xl border border-red-400/60 bg-red-500/15 text-red-200 text-[12px] font-bold inline-flex items-center justify-center gap-2 hover:bg-red-500/25 transition"
          >
            <Square size={12} fill="currentColor" />
            Stop take · {formatClipSeconds(recSec)}
          </button>
        ) : (
          <button
            type="button"
            onClick={onStartRecording}
            className="flex-1 h-10 rounded-xl bg-red-500 text-white text-[12px] font-extrabold inline-flex items-center justify-center gap-2 hover:bg-red-400 transition"
            style={{ boxShadow: "0 0 14px rgba(239,68,68,0.45)" }}
          >
            <span className="h-2 w-2 rounded-full bg-white" />
            Record take
          </button>
        )}
      </div>
      {hasTake && !recording && (
        <p className="flex items-center gap-1.5 text-[11px] font-bold text-green-300 leading-snug">
          <Check size={12} strokeWidth={3} />
          Take saved · {formatClipSeconds(recSec)} — it replays in your camera
          layer; recording again replaces it.
        </p>
      )}
      <PanelHint>
        Drag your camera on the canvas · pinch to resize. Takes cap at{" "}
        {formatClipSeconds(REACTION_MAX_SEC)}.
      </PanelHint>
    </div>
  );
}

/* ------------------------------- Visuals -------------------------------- */

function VisualsPanel({
  showSoundwave,
  showHostCenter,
  onSoundwave,
  onHostCenter,
  waveColor,
  onWaveColor,
  wavePlacement,
  onWaveScale,
  pfpPlacement,
  onPfpScale,
}: {
  showSoundwave: boolean;
  showHostCenter: boolean;
  onSoundwave: (on: boolean) => void;
  onHostCenter: (on: boolean) => void;
  waveColor: ClipWaveColor;
  onWaveColor: (c: ClipWaveColor) => void;
  wavePlacement: StudioPlacement;
  onWaveScale: (scale: number) => void;
  pfpPlacement: StudioPlacement;
  onPfpScale: (scale: number) => void;
}) {
  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-2 gap-2">
        <ToggleChip label="Soundwave" active={showSoundwave} onToggle={() => onSoundwave(!showSoundwave)} />
        <ToggleChip label="Host PFP" active={showHostCenter} onToggle={() => onHostCenter(!showHostCenter)} />
      </div>
      {(showSoundwave || showHostCenter) && (
        <div className="flex items-center gap-2">
          {CLIP_WAVE_COLORS.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-label={`${c.label} accent`}
              aria-pressed={waveColor === c.id}
              onClick={() => onWaveColor(c.id)}
              className={cn(
                "h-4 w-4 rounded-full transition",
                waveColor === c.id
                  ? "ring-[1.5px] ring-white ring-offset-1 ring-offset-ink-950 scale-110"
                  : "ring-1 ring-white/20 hover:scale-110"
              )}
              style={{
                backgroundColor: c.base,
                ...(waveColor === c.id ? { boxShadow: `0 0 8px ${c.glow}` } : {}),
              }}
            />
          ))}
        </div>
      )}
      {showSoundwave && (
        <MiniSlider label="Wave" value={wavePlacement.scale} min={0.4} max={2.2} step={0.05} onChange={onWaveScale} />
      )}
      {showHostCenter && (
        <MiniSlider label="PFP" value={pfpPlacement.scale} min={0.4} max={2.2} step={0.05} onChange={onPfpScale} />
      )}
      <PanelHint>Drag to move · pinch to resize.</PanelHint>
    </div>
  );
}

function ToggleChip({
  label,
  active,
  onToggle,
}: {
  label: string;
  active: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onToggle}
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

/* ========================================================================== */
/* Post celebration — 8 diamonds burst from the CTA (reuses the global        */
/* sigma-celebrate-diamond keyframe, same particle-var contract)              */
/* ========================================================================== */

function DiamondBurst() {
  const particles = useMemo(
    () =>
      Array.from({ length: 8 }, (_, i) => {
        const angle = (i / 8) * Math.PI * 2;
        const dist = 46 + (i % 3) * 16;
        return {
          tx: Math.cos(angle) * dist,
          ty: Math.sin(angle) * dist - 24,
          rot: (i % 2 ? 1 : -1) * (90 + i * 24),
          scale: 0.55 + (i % 4) * 0.14,
          dur: 1300 + i * 90,
        };
      }),
    []
  );
  return (
    <div className="absolute inset-0 pointer-events-none overflow-visible" aria-hidden>
      {particles.map((p, i) => (
        <span
          key={i}
          className="sigma-celebrate-diamond absolute left-1/2 top-1/2 text-green-300"
          style={
            {
              "--tx": `${p.tx}px`,
              "--ty": `${p.ty}px`,
              "--rot": `${p.rot}deg`,
              "--scale": p.scale,
              animationDuration: `${p.dur}ms`,
            } as React.CSSProperties
          }
        >
          <DiamondGlyph size={16} />
        </span>
      ))}
    </div>
  );
}
