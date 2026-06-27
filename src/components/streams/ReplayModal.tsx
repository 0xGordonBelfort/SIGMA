"use client";

// ReplayModal — full-recording playback for a past stream.
//
// Opened from a ReplayCard when the stream has a finalized recording. A centered
// 16:9 player over a dark backdrop with native controls (scrub the whole VOD).
// Plays via HlsVideo so it handles BOTH a finalized HLS playlist (.m3u8 via
// hls.js) and a plain .mp4 recording. Portaled to <body> so it escapes the
// card's transform/overflow; click-outside / Esc / the X all close it.
//
// This is the full-stream replay viewer — distinct from ClipViewerModal (the
// short-form TikTok-style clip reel).
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { HlsVideo } from "./HlsVideo";

export function ReplayModal({
  title,
  recordingUrl,
  poster,
  onClose,
}: {
  title: string;
  recordingUrl: string;
  poster?: string | null;
  onClose: () => void;
}) {
  // Esc to close + lock background scroll while open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`Replay: ${title}`}
      onClick={onClose}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close replay"
        className="absolute right-4 top-4 z-10 grid h-10 w-10 place-items-center rounded-full bg-black/60 text-white ring-1 ring-white/15 backdrop-blur-md transition hover:bg-black/80"
      >
        <X size={20} />
      </button>

      <div
        className="relative w-full max-w-5xl overflow-hidden rounded-2xl bg-black shadow-2xl ring-1 ring-white/10"
        onClick={(e) => e.stopPropagation()}
      >
        <HlsVideo
          src={recordingUrl}
          poster={poster ?? undefined}
          autoPlay
          controls
          playsInline
          className="aspect-video w-full bg-black"
        />
        <div className="pointer-events-none absolute left-4 top-4 max-w-[70%] truncate rounded-md bg-black/55 px-2.5 py-1 text-sm font-semibold text-white backdrop-blur-md">
          {title}
        </div>
      </div>
    </div>,
    document.body
  );
}
