"use client";

// Create-Clip flow pieces for the Live Room v2 preview.
//
//   • ClipRecBubble — the REC bubble (flashing dot + running time + stop-X)
//     overlaid on the BOTTOM-RIGHT of the video while recording.
//
// The Video/Screen mode is chosen IN-PLACE inside the Plus popover (see
// LiveActionBar). The parent (NewLiveRoomPreview) owns the phase + the
// ~2-minute timer and, on stop (timer or X), opens the V2 editor
// (@/components/clips/editor/CreateClipStudio — imported aliased as
// `CreateClipModal`) to review / trim / title / post. MOCK: no real
// capture — a Sintel stub feeds the editor's preview.

import { X } from "lucide-react";

// ~2 minute cap, per the request.
export const CLIP_MAX_SEC = 120;
// Stub source fed to the real editor's preview. The old room's constant lives
// in the 16k monolith (can't import), so it's redeclared here.
export const CLIP_STUB_URL =
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4";

export type ClipMode = "video" | "screen";

export function fmtClipTime(s: number): string {
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, "0")}`;
}

/* ── REC bubble — overlaid on the bottom-right of the video ────────────── */

export function ClipRecBubble({
  elapsed,
  max,
  onStop,
}: {
  elapsed: number;
  max: number;
  onStop: () => void;
}) {
  return (
    <div
      className="inline-flex items-center gap-1.5 pl-2 pr-1 py-1 rounded-full bg-black/75 backdrop-blur-md border border-red-400/60"
      style={{
        boxShadow:
          "0 0 8px rgba(239,68,68,0.45), 0 0 18px rgba(239,68,68,0.30)",
      }}
      aria-live="polite"
    >
      <span className="h-2 w-2 rounded-full bg-red-500 animate-pulse" />
      <span className="text-[10px] font-extrabold uppercase tracking-widest text-red-400">
        Rec
      </span>
      <span className="text-[11px] font-extrabold tabular-nums text-white">
        {fmtClipTime(elapsed)}
        <span className="text-white/40"> / {fmtClipTime(max)}</span>
      </span>
      <button
        type="button"
        onClick={onStop}
        aria-label="Stop recording"
        className="ml-0.5 h-5 w-5 rounded-full bg-white/15 hover:bg-white/30 inline-flex items-center justify-center transition"
      >
        <X size={10} className="text-white" />
      </button>
    </div>
  );
}
