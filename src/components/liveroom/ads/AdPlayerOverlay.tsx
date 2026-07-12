"use client";

// AdPlayerOverlay — plays a host's advertisement full-panel over the video
// board (pausing the live feed), then returns to the feed when it finishes.
// Video ads play to their end (onEnded); image ads auto-dismiss after a fixed
// window with a progress bar. A Skip button lets the host end it early — and
// also covers the case where autoplay is blocked (the feed still returns).
// Rendered by ContentSlot at z-[50], above the drawers, keyed by ad id.

import { useEffect, useRef, useState } from "react";
import { Megaphone, X } from "lucide-react";
import type { LiveAd } from "@/lib/liveroom/useLiveAds";

// How long an IMAGE ad shows before auto-returning to the live feed (videos
// play to their natural end instead).
const IMAGE_AD_SEC = 8;

export function AdPlayerOverlay({
  ad,
  onEnded,
  zClassName = "z-[50]",
  skipInset = false,
}: {
  ad: LiveAd;
  onEnded: () => void;
  /** Stacking level of the player. Default z-[50] takes over the whole board
   *  (normal commercial). Streamer Modes pass a low z (e.g. "z-0") so the ad
   *  plays BEHIND the facecam boxes and the hosts stay visible reacting to it. */
  zClassName?: string;
  /** Nudge the Skip button DOWN so it clears the panel's own top-right controls
   *  (the hover fullscreen button, z-30). Set by the Streamer-Mode background
   *  variant, where the ad sits below those controls instead of over them. */
  skipInset?: boolean;
}) {
  // Keep onEnded in a ref so the image timer effect runs once (on mount) and
  // never re-arms because the parent passed a fresh closure.
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;
  const [imgProgress, setImgProgress] = useState(0);

  // Image ads: kick a progress bar to 100% (CSS transition animates it) and
  // auto-return to the live feed after the window.
  useEffect(() => {
    if (ad.kind !== "image") return;
    const raf = requestAnimationFrame(() => setImgProgress(100));
    const t = window.setTimeout(
      () => onEndedRef.current(),
      IMAGE_AD_SEC * 1000
    );
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, [ad.kind]);

  return (
    <div
      className={`absolute inset-0 ${zClassName} flex items-center justify-center bg-black`}
    >
      {ad.kind === "video" ? (
        // eslint-disable-next-line jsx-a11y/media-has-caption
        <video
          src={ad.url}
          autoPlay
          playsInline
          onEnded={() => onEndedRef.current()}
          onError={() => onEndedRef.current()}
          className="h-full w-full object-contain"
        />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={ad.url}
          alt={ad.name || "Advertisement"}
          className="h-full w-full object-contain"
        />
      )}

      {/* "Advertisement" badge — top-left. */}
      <span className="absolute top-2 left-2 z-10 inline-flex items-center gap-1.5 rounded-md bg-black/70 px-2 py-1 text-[10px] font-extrabold uppercase tracking-widest text-white">
        <Megaphone size={12} className="text-green-300" />
        Advertisement
      </span>

      {/* Skip — top-right. Returns to the live feed immediately (also the
          fallback if autoplay is blocked so the board never gets stuck). */}
      <button
        type="button"
        onClick={() => onEndedRef.current()}
        aria-label="Skip advertisement"
        className={`absolute ${
          skipInset ? "top-12" : "top-2"
        } right-2 z-10 inline-flex items-center gap-1 rounded-full bg-black/70 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-black/85 transition`}
      >
        Skip <X size={13} />
      </button>

      {/* Image progress bar — bottom edge, fills over the ad window. */}
      {ad.kind === "image" && (
        <div className="absolute bottom-0 inset-x-0 h-1 bg-white/15">
          <div
            className="h-full bg-green-400"
            style={{
              width: `${imgProgress}%`,
              transition: `width ${IMAGE_AD_SEC}s linear`,
            }}
          />
        </div>
      )}
    </div>
  );
}
