// Clip Studio (CreateClipStudio) — shared constants + wire-format types.
//
// This module EXTENDS src/lib/clip-editor.ts (which stays the single
// source of truth for fonts / filters / voice effects / music / wave
// colors / destinations shared with the legacy CreateClipModal). Only
// the studio-new surface area lives here: playback speed, sticker
// library, reaction (green-screen / PiP) layouts, per-channel volume,
// free-text overlay layers, and the assembled export payload the
// future encode worker will receive.
//
// Like clip-editor.ts, everything here is the future wire format —
// ids are persisted, labels are display-only.

import type {
  ClipAudioEffect,
  ClipPostDestination,
  ClipVideoFilter,
  ClipWaveColor,
} from "@/lib/clip-editor";

/* ------------------------------------------------------------------ */
/* Playback speed                                                      */
/* ------------------------------------------------------------------ */

/** TikTok/CapCut-standard speed steps. Applied live to the preview
 *  <video>.playbackRate and persisted for the export render. */
export const STUDIO_SPEEDS = [0.5, 1, 1.5, 2, 3] as const;
export type StudioSpeed = (typeof STUDIO_SPEEDS)[number];
export const DEFAULT_STUDIO_SPEED: StudioSpeed = 1;

export function formatSpeed(s: StudioSpeed): string {
  // 0.5×, 1×, 1.5× — trim the trailing ".0"
  return `${s % 1 === 0 ? s.toFixed(0) : s}×`;
}

/* ------------------------------------------------------------------ */
/* Overlay layer placement (mirrors the legacy Placement contract)     */
/* ------------------------------------------------------------------ */

/** Percentage-anchored CENTER of an overlay element + scale multiplier
 *  — identical semantics to the legacy editor so placements survive a
 *  payload migration in either direction. */
export interface StudioPlacement {
  xPct: number; // 2..98
  yPct: number; // 2..98
  scale: number; // 0.4..2.2
}

/* ------------------------------------------------------------------ */
/* Stickers                                                            */
/* ------------------------------------------------------------------ */

/** How a sticker is drawn. `emoji` = plain glyph; `chip` = pill with
 *  text (GM / WAGMI); `sigma` and `diamond` are brand SVG marks;
 *  `ticker` is the 7-seg-style "+$" buy-volume chip; `live` is the
 *  LIVE pill; `bonding` is the 69K bonding-target chip. The renderer
 *  owns the exact markup — the id is what gets persisted. */
export type StudioStickerKind =
  | "emoji"
  | "chip"
  | "sigma"
  | "diamond"
  | "ticker"
  | "live"
  | "bonding";

export interface StudioStickerDef {
  id: string;
  kind: StudioStickerKind;
  label: string;
  /** Glyph for `emoji`, text for `chip`/`ticker`/`bonding`. */
  value?: string;
}

/** The Sigma-native sticker tray. Brand marks first, then the degen
 *  vocabulary. Order = tray order. */
export const STUDIO_STICKERS: StudioStickerDef[] = [
  { id: "sigma", kind: "sigma", label: "Sigma" },
  { id: "diamond", kind: "diamond", label: "Diamond" },
  { id: "ticker", kind: "ticker", label: "Buy volume", value: "+$4,200" },
  { id: "live", kind: "live", label: "LIVE" },
  { id: "bonding", kind: "bonding", label: "Bonding", value: "69K" },
  { id: "gm", kind: "chip", label: "GM", value: "GM" },
  { id: "wagmi", kind: "chip", label: "WAGMI", value: "WAGMI" },
  { id: "rocket", kind: "emoji", label: "Rocket", value: "🚀" },
  { id: "fire", kind: "emoji", label: "Fire", value: "🔥" },
  { id: "chart", kind: "emoji", label: "Chart", value: "📈" },
  { id: "moon", kind: "emoji", label: "Moon", value: "🌕" },
  { id: "bull", kind: "emoji", label: "Bull", value: "🐂" },
  { id: "skull", kind: "emoji", label: "Skull", value: "💀" },
  { id: "clown", kind: "emoji", label: "Clown", value: "🤡" },
];

/** A placed sticker instance on the canvas. */
export interface StudioStickerLayer {
  id: string; // instance id (sticker id + nonce)
  stickerId: string; // -> STUDIO_STICKERS
  placement: StudioPlacement;
}

export const MAX_STICKER_LAYERS = 8;

/* ------------------------------------------------------------------ */
/* Free-text overlays                                                  */
/* ------------------------------------------------------------------ */

/** User-typed text layer (distinct from auto captions). Fonts reuse
 *  CLIP_FONT_STYLES ids; colors reuse CLIP_WAVE_COLORS ids so the two
 *  editors share one palette vocabulary. */
export interface StudioTextLayer {
  id: string;
  text: string; // 1..80 chars
  fontStyleId: string; // -> CLIP_FONT_STYLES
  colorId: ClipWaveColor; // -> CLIP_WAVE_COLORS
  placement: StudioPlacement;
}

export const MAX_TEXT_LAYERS = 4;
export const MAX_TEXT_LENGTH = 80;

/* ------------------------------------------------------------------ */
/* Reaction (green screen / PiP)                                       */
/* ------------------------------------------------------------------ */

/** The SUBJECT being reacted to. Originally a clip (prisma `Clip` row /
 *  `MockClip` VM); now any reactable subject — posts, tokens, markets,
 *  streams — via the adapters in src/lib/reaction-sources.ts.
 *
 *  Base-layer resolution in the studio:
 *    videoUrl set        → the video plays as the base (trim drives it)
 *    else thumbnailUrl   → static image base (the audio-space path)
 *    else postText       → dark canvas with the text rendered as a
 *                          quote card (text-only posts)
 *  All three may be present; the first available wins. */
export interface ReactionSourceClip {
  id: string;
  title: string;
  videoUrl?: string | null;
  thumbnailUrl?: string | null;
  /** Text rendered as the quote-card base when there is no video/image
   *  (e.g. reacting to a text-only post). */
  postText?: string | null;
  durationSec?: number | null;
  author: {
    username: string;
    displayName?: string | null;
    avatarUrl?: string | null;
  };
}

/** How the camera composites over the source clip:
 *  - bubble: small circular PiP, draggable/pinchable (X-style)
 *  - card:   rounded 16:9 mini card, draggable/pinchable (TikTok duet corner)
 *  - green:  green-screen style — YOU large over the full-bleed source
 *            (chroma cutout is faked with a soft mask in-editor; the
 *            encode worker does the real key) */
export type ReactionLayout = "bubble" | "card" | "green";

export const REACTION_LAYOUTS: { id: ReactionLayout; label: string; hint: string }[] = [
  { id: "bubble", label: "Bubble", hint: "Small round cam over the clip." },
  { id: "card", label: "Card", hint: "Mini video card, corner-pinned." },
  { id: "green", label: "Green screen", hint: "You, keyed over the clip." },
];

/** Reaction recording cap — mirrors the live-room clip cap
 *  (CLIP_MAX_SEC in liveroom/clip/ClipRecorder.tsx; redeclared here on
 *  purpose, same as the app already does across the monolith seam). */
export const REACTION_MAX_SEC = 120;

/* ------------------------------------------------------------------ */
/* Volume                                                              */
/* ------------------------------------------------------------------ */

/** Per-channel mix, 0..100. `original` drives the hidden preview
 *  <audio> element volume live; `music` and `mic` are export-payload
 *  values (music tracks are label-only today, mic exists only in
 *  reaction mode). */
export interface StudioVolumeMix {
  original: number;
  music: number;
  mic: number;
}

export const DEFAULT_VOLUME_MIX: StudioVolumeMix = {
  original: 100,
  music: 65,
  mic: 80,
};

/* ------------------------------------------------------------------ */
/* Token context (Solana/DeFi strip)                                   */
/* ------------------------------------------------------------------ */

/** Optional token identity for the clip's source room — resolved by
 *  the caller (liveroom v2 `attachedToken`, launchpad `launch`, or
 *  `streamToLaunch(vm)`). The studio renders the $TICK + bonding
 *  header chip and stamps the ids into the export payload so the
 *  posted clip card can carry the token cue. */
export interface StudioTokenContext {
  mint: string;
  ticker: string;
  marketCapUsd: number;
  priceUsd?: number;
  change24h?: number;
  phase?: "live" | "presale" | "graduated";
}

/** House bonding formula — same derivation the liveroom uses
 *  (LinkTokenSheet.tsx / DecksDrawer.tsx): mcap against the 69K
 *  graduation target, capped at 100. */
export function bondingPctOf(token: StudioTokenContext): number {
  return Math.min(100, Math.round((token.marketCapUsd / 69_000) * 100));
}

/* ------------------------------------------------------------------ */
/* Export payload                                                      */
/* ------------------------------------------------------------------ */

/** Everything the encode worker needs to render the final MP4. This is
 *  what `handlePost` will POST to /api/clips once the pipeline exists —
 *  assembled for real by the studio today, transport still stubbed. */
export interface StudioExportPayload {
  spaceId: string;
  startSec: number;
  endSec: number;
  speed: StudioSpeed;
  videoFilter: ClipVideoFilter;
  audioEffect: ClipAudioEffect;
  musicTrackId: string | null;
  volume: StudioVolumeMix;
  muted: boolean;
  fontStyleId: string;
  captionMode: "default" | "karaoke" | "oneword";
  captionPlacement: StudioPlacement & { widthPct: number };
  showSoundwave: boolean;
  showHostCenter: boolean;
  waveColor: ClipWaveColor;
  wavePlacement: StudioPlacement;
  pfpPlacement: StudioPlacement;
  texts: StudioTextLayer[];
  stickers: StudioStickerLayer[];
  reaction: null | {
    sourceClipId: string;
    layout: ReactionLayout;
    camPlacement: StudioPlacement;
    recordedSec: number;
    /** True when a real MediaRecorder take was captured client-side. */
    hasRecordedTake: boolean;
    /** Public URL of the uploaded take (POST /api/clips/upload) — what the
     *  encode worker composites over the source clip. Null when there was
     *  no take or the upload failed (recordedSec is authoritative for the
     *  take length either way). */
    takeUrl: string | null;
  };
  token: { mint: string; ticker: string } | null;
  caption: string;
  destination: ClipPostDestination;
}
