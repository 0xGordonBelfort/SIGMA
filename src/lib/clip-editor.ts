// Constants powering the "Create Clip from Space" editor — the music
// library + font-style presets that appear in CreateClipModal.
//
// These are pure UI-level constants for the editor's design surface.
// Real clip rendering / encoding doesn't exist yet; once the backend
// pipeline lands, these IDs become the wire-format ("musicTrackId":
// "lofi-late-night", "fontStyleId": "neon-glow") that the server
// reads when generating the actual MP4.

export interface ClipMusicTrack {
  id: string;
  name: string;
  /** Human label for the music browser's category chip. */
  category:
    | "Lo-Fi"
    | "Electronic"
    | "Cinematic"
    | "Hip-Hop"
    | "Acoustic"
    | "Trailer"
    | "Pop"
    | "Indie";
  /** Approximate length so the picker can show a duration alongside
   *  the title. The editor never plays the track in this mock — this
   *  is purely for the row label. */
  durationSec: number;
}

/**
 * 24 royalty-free-feeling background tracks across 8 genres. Names
 * are deliberately evocative (not generic "Track 01") so the picker
 * feels like a real library when you scroll through it.
 */
export const CLIP_MUSIC_TRACKS: ClipMusicTrack[] = [
  // Lo-Fi
  { id: "lofi-late-night", name: "Late Night Lo-Fi", category: "Lo-Fi", durationSec: 184 },
  { id: "lofi-tokyo-drift", name: "Tokyo Drift Lo-Fi", category: "Lo-Fi", durationSec: 207 },
  { id: "lofi-velvet-hour", name: "Velvet Hour", category: "Lo-Fi", durationSec: 162 },

  // Electronic
  { id: "elec-cyberpunk-ambient", name: "Cyberpunk Ambient", category: "Electronic", durationSec: 240 },
  { id: "elec-neon-drive", name: "Neon Drive", category: "Electronic", durationSec: 198 },
  { id: "elec-reactor-core", name: "Reactor Core", category: "Electronic", durationSec: 222 },
  { id: "elec-grid-runner", name: "Grid Runner", category: "Electronic", durationSec: 175 },

  // Cinematic
  { id: "cin-sigma-anthem", name: "Sigma Anthem", category: "Cinematic", durationSec: 211 },
  { id: "cin-origin-story", name: "Origin Story", category: "Cinematic", durationSec: 268 },
  { id: "cin-first-light", name: "First Light", category: "Cinematic", durationSec: 196 },

  // Hip-Hop
  { id: "hip-block-party", name: "Block Party", category: "Hip-Hop", durationSec: 178 },
  { id: "hip-boom-bap-riot", name: "Boom Bap Riot", category: "Hip-Hop", durationSec: 165 },
  { id: "hip-trap-sketch", name: "Trap Sketch", category: "Hip-Hop", durationSec: 152 },

  // Acoustic
  { id: "ac-sunday-morning", name: "Sunday Morning", category: "Acoustic", durationSec: 192 },
  { id: "ac-cabin-window", name: "Cabin Window", category: "Acoustic", durationSec: 224 },
  { id: "ac-last-train", name: "Last Train Home", category: "Acoustic", durationSec: 209 },

  // Trailer
  { id: "tr-apex-theme", name: "Apex Theme", category: "Trailer", durationSec: 156 },
  { id: "tr-zero-gravity", name: "Zero Gravity", category: "Trailer", durationSec: 173 },
  { id: "tr-vault-7", name: "Vault 7", category: "Trailer", durationSec: 188 },

  // Pop
  { id: "pop-confetti", name: "Confetti", category: "Pop", durationSec: 167 },
  { id: "pop-soft-launch", name: "Soft Launch", category: "Pop", durationSec: 183 },

  // Indie
  { id: "ind-bedroom-tape", name: "Bedroom Tape", category: "Indie", durationSec: 215 },
  { id: "ind-magnolia-drive", name: "Magnolia Drive", category: "Indie", durationSec: 196 },
  { id: "ind-paper-planes", name: "Paper Planes", category: "Indie", durationSec: 174 },
];

export interface ClipFontStyle {
  id: string;
  /** Friendly chip label in the picker. */
  label: string;
  /** Tailwind class string applied to the preview overlay text. */
  className: string;
  /** Optional inline style — used for the neon-glow text-shadow that
   *  Tailwind doesn't ship by default. */
  style?: React.CSSProperties;
}

/**
 * Five distinct font treatments for overlay text. IDs are stable —
 * once persisted on a clip, the server can map them straight to a
 * font + filter recipe at encode time.
 */
export const CLIP_FONT_STYLES: ClipFontStyle[] = [
  {
    // Pure system font, available on every OS — the heaviest
    // condensed bold most people associate with TikTok/Reels
    // captions out of the box. No web-font dependency.
    id: "impact",
    label: "Impact",
    className: "uppercase text-white",
    style: {
      fontFamily:
        'Impact, "Haettenschweiler", "Arial Narrow Bold", sans-serif',
      fontWeight: 900,
      letterSpacing: "0.02em",
    },
  },
  {
    // Bebas Neue — the editorial display face that powers a lot of
    // modern short-form captions. Loaded from Google Fonts in the
    // root layout; falls back to Impact while the file streams in.
    id: "bebas",
    label: "Bebas",
    className: "uppercase text-white",
    style: {
      fontFamily:
        '"Bebas Neue", Impact, "Arial Narrow Bold", sans-serif',
      fontWeight: 400,
      letterSpacing: "0.05em",
    },
  },
  {
    // Anton — the condensed-bold workhorse used in trailers and
    // motivational clip overlays. Single 400-weight cut from
    // Google Fonts.
    id: "anton",
    label: "Anton",
    className: "uppercase text-white",
    style: {
      fontFamily: 'Anton, Impact, "Arial Narrow Bold", sans-serif',
      fontWeight: 400,
      letterSpacing: "0.01em",
    },
  },
  {
    // Montserrat Black — geometric, modern, high-contrast. Pairs
    // well with talking-head clips where the caption needs to feel
    // designed but still legible.
    id: "montserrat",
    label: "Montserrat",
    className: "uppercase text-white",
    style: {
      fontFamily:
        '"Montserrat", "Inter", system-ui, sans-serif',
      fontWeight: 900,
      letterSpacing: "0.02em",
    },
  },
  {
    // Oswald 700 — TikTok/Reels staple. Slightly less compressed
    // than Bebas/Anton, which gives it a friendlier read on longer
    // captions while still landing as a modern condensed bold.
    // Loaded from Google Fonts in the root layout (`Oswald:wght@700`).
    id: "oswald",
    label: "Oswald",
    className: "uppercase text-white",
    style: {
      fontFamily: 'Oswald, Impact, "Arial Narrow Bold", sans-serif',
      fontWeight: 700,
      letterSpacing: "0.02em",
    },
  },
  {
    // Neon — Bebas Neue with the existing green glow recipe so the
    // Sigma-flavored option survives the redesign while still
    // reading as bolder than the previous version.
    id: "neon-glow",
    label: "Neon",
    className: "uppercase text-white",
    style: {
      fontFamily:
        '"Bebas Neue", Impact, "Arial Narrow Bold", sans-serif',
      fontWeight: 400,
      letterSpacing: "0.04em",
      textShadow:
        "0 0 6px rgba(74, 222, 128, 0.95), 0 0 14px rgba(74, 222, 128, 0.65), 0 0 28px rgba(74, 222, 128, 0.35)",
    },
  },
];

/**
 * Instagram/TikTok-style video filters applied to the preview
 * background (and, at encode time, the source recording's video
 * track). Each preset is a pair of CSS effects: `filter` runs on
 * the background image (so soundwaves/PFPs/captions stay clean
 * on top), and `overlayCss` paints an optional tint or noise
 * pattern over it for the looks CSS filter alone can't reach
 * (split-toned cinematic, film grain).
 */
export type ClipVideoFilter =
  | "NONE"
  | "VINTAGE"
  | "CINEMATIC"
  | "GRAIN"
  | "VIBRANT"
  | "BW";

export interface ClipVideoFilterPreset {
  id: ClipVideoFilter;
  label: string;
  /** CSS `filter` value applied to the source/background layer. */
  filter: string;
  /** Optional `background` value painted as an overlay layer above
   *  the filtered source — used for tints and grain that the
   *  `filter` shorthand can't produce alone. */
  overlayCss?: string;
  /** Mix-blend-mode for the overlay. Defaults to `overlay` when
   *  unset for tints; `multiply`/`soft-light` work better for grain. */
  overlayBlend?: string;
  /** Overlay opacity (0-1). Lets the same overlay CSS read
   *  appropriately strong on bright vs. dark photographic backgrounds. */
  overlayOpacity?: number;
}

export const CLIP_VIDEO_FILTERS: ClipVideoFilterPreset[] = [
  { id: "NONE", label: "None", filter: "none" },
  {
    id: "VINTAGE",
    label: "Vintage",
    filter:
      "sepia(0.35) saturate(1.15) contrast(1.05) brightness(1.04) hue-rotate(-10deg)",
    overlayCss:
      "radial-gradient(ellipse at center, rgba(255, 200, 130, 0.18) 0%, rgba(120, 60, 20, 0.28) 100%)",
    overlayBlend: "overlay",
    overlayOpacity: 0.65,
  },
  {
    id: "CINEMATIC",
    label: "Cinematic",
    filter: "contrast(1.15) saturate(1.25) brightness(0.97)",
    // Classic teal-shadows / orange-highlights split-tone gradient.
    overlayCss:
      "linear-gradient(135deg, rgba(0, 130, 160, 0.45) 0%, rgba(0, 30, 60, 0.0) 50%, rgba(255, 130, 50, 0.4) 100%)",
    overlayBlend: "soft-light",
    overlayOpacity: 0.85,
  },
  {
    id: "GRAIN",
    label: "Grainy",
    filter: "contrast(1.1) saturate(0.85) brightness(0.97)",
    // Tiled SVG noise → film grain. Encoded inline so the editor
    // ships without external assets.
    overlayCss:
      "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0.95  0 0 0 0 0.95  0 0 0 0 0.95  0 0 0 1 0'/></filter><rect width='100%' height='100%' filter='url(%23n)' opacity='0.65'/></svg>\")",
    overlayBlend: "soft-light",
    overlayOpacity: 0.55,
  },
  {
    id: "VIBRANT",
    label: "Vibrant",
    filter: "saturate(1.6) contrast(1.15) brightness(1.05)",
  },
  {
    id: "BW",
    label: "B&W",
    filter: "grayscale(1) contrast(1.1) brightness(0.98)",
  },
];

export type ClipPostDestination = "TIMELINE" | "CLIPS" | "BOTH";

export const CLIP_POST_DESTINATIONS: {
  id: ClipPostDestination;
  label: string;
  hint: string;
}[] = [
  {
    id: "TIMELINE",
    label: "Timeline",
    hint: "Posts to your followers' feeds.",
  },
  {
    id: "CLIPS",
    label: "Clips",
    hint: "Adds to the platform Clips reel.",
  },
  {
    id: "BOTH",
    label: "Both",
    hint: "Maximum reach — Timeline + Clips.",
  },
];

/**
 * Voice-effect filters applied to the host's speech (NOT the
 * background music) at encode time. The editor previews them in
 * real time via the Web Audio API; the chosen `id` flows into the
 * clip payload alongside `musicTrackId` and `fontStyleId`.
 *
 * "Reverb" is intentionally tuned to mimic the lush, slightly
 * cathedral-y "voice in your head" timbre that makes
 * motivational-clip narration feel larger than life. The other
 * presets stay practical — Echo, Deep Voice (low-pitched),
 * Radio (band-pass + soft drive), and a passthrough None.
 */
export type ClipAudioEffect = "NONE" | "REVERB" | "ECHO" | "DEEP" | "RADIO";

export const CLIP_AUDIO_EFFECTS: {
  id: ClipAudioEffect;
  label: string;
  hint: string;
}[] = [
  { id: "NONE", label: "None", hint: "No filter — original audio." },
  { id: "REVERB", label: "Reverb", hint: '"Voice in your head" cathedral wash.' },
  { id: "ECHO", label: "Echo", hint: "Repeating delays at ~320ms." },
  { id: "DEEP", label: "Deep Voice", hint: "Lower, darker tone." },
  { id: "RADIO", label: "Radio", hint: "AM-radio bandpass + soft drive." },
];

/**
 * Soundwave / centered-PFP-ring accent color. The picker in the
 * editor's Visuals section drives a single shared `id`; the bars'
 * fill, the bars' glow, and the host PFP's ring all read from it.
 *
 * Each preset carries its own RGB so we can drop them into both
 * Tailwind-style hex (`bg-[${base}]` won't tree-shake reliably
 * here) and into the box-shadow / drop-shadow colors that need
 * RGBA. White picks up a slightly muted glow because pure white
 * with intense glow blows out against bright photographic
 * backgrounds.
 */
export type ClipWaveColor =
  | "green"
  | "purple"
  | "pink"
  | "red"
  | "orange"
  | "blue"
  | "white";

export interface ClipWaveColorPreset {
  id: ClipWaveColor;
  label: string;
  /** Hex used for the bar fill + the ring/border around the PFP. */
  base: string;
  /** Boxshadow / textShadow color in rgba — slightly translucent so
   *  the glow rings the bar instead of clipping at the edge. */
  glow: string;
}

export const CLIP_WAVE_COLORS: ClipWaveColorPreset[] = [
  { id: "green", label: "Green", base: "#4ADE80", glow: "rgba(74, 222, 128, 0.85)" },
  { id: "purple", label: "Purple", base: "#A78BFA", glow: "rgba(167, 139, 250, 0.85)" },
  { id: "pink", label: "Pink", base: "#F472B6", glow: "rgba(244, 114, 182, 0.85)" },
  { id: "red", label: "Red", base: "#F87171", glow: "rgba(248, 113, 113, 0.85)" },
  { id: "orange", label: "Orange", base: "#FB923C", glow: "rgba(251, 146, 60, 0.85)" },
  { id: "blue", label: "Blue", base: "#60A5FA", glow: "rgba(96, 165, 250, 0.85)" },
  { id: "white", label: "White", base: "#FFFFFF", glow: "rgba(255, 255, 255, 0.55)" },
];

/**
 * Format an integer second count into "M:SS" (or "MM:SS" past 9:59),
 * which is how every timestamp in the clip editor reads — scrub
 * handles, music duration row, total length pill.
 */
export function formatClipSeconds(sec: number): string {
  const total = Math.max(0, Math.round(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}
