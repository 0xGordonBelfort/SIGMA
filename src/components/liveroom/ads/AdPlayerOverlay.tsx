"use client";

// AdPlayerOverlay — plays a host's advertisement full-panel over the video
// board (pausing the live feed), then returns to the feed when it finishes.
// Video ads play to their end (onEnded); image ads auto-dismiss after a fixed
// window with a progress bar. A Skip button lets the host end it early — and
// also covers the case where autoplay is blocked (the feed still returns).
// Rendered by ContentSlot at z-[50], above the drawers, keyed by ad id.

import { useEffect, useRef, useState } from "react";
import { Megaphone, ChevronRight } from "lucide-react";
import { formatClock, type LiveAd } from "@/lib/liveroom/useLiveAds";

// How long an IMAGE ad shows before auto-returning to the live feed (videos
// play to their natural end instead).
const IMAGE_AD_SEC = 8;

/** The creator's playback policy + queue position, threaded from the room to
 *  each AdPlayerOverlay mount. Spread onto the player: `{...adOptions}`. */
export interface AdPlaybackOptions {
  skippable?: boolean;
  skipAfterSec?: number;
  queuePosition?: { index: number; total: number } | null;
}

export function AdPlayerOverlay({
  ad,
  onEnded,
  zClassName = "z-[50]",
  skipInset = false,
  skippable = true,
  skipAfterSec = 5,
  queuePosition,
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
  /** Creator policy (Advanced → Advertisements). false → the ad is FULLY
   *  FORCED: no Skip control at all (it still auto-returns when the video ends
   *  or the image window elapses). true → a delayed, YouTube-style Skip gate. */
  skippable?: boolean;
  /** Seconds a viewer must watch before Skip appears (skippable only). */
  skipAfterSec?: number;
  /** "Ad N of M" chip for a multi-ad back-to-back queue (shown when total>1). */
  queuePosition?: { index: number; total: number } | null;
}) {
  // Keep onEnded in a ref so the image timer effect runs once (on mount) and
  // never re-arms because the parent passed a fresh closure.
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;
  const [imgProgress, setImgProgress] = useState(0);

  // Skip gate — when skippable, the Skip button appears only after the viewer
  // has watched `skipAfterSec` seconds (YouTube-style). `skipIn` counts down to
  // 0; when forced (skippable=false) there is no gate and no button. Resets per
  // ad (keyed on ad.id) so each ad in a queue re-arms its own gate.
  const [skipIn, setSkipIn] = useState(() =>
    skippable ? Math.max(0, skipAfterSec) : 0
  );
  useEffect(() => {
    if (!skippable) {
      setSkipIn(0);
      return;
    }
    setSkipIn(Math.max(0, skipAfterSec));
    if (skipAfterSec <= 0) return;
    const iv = window.setInterval(() => {
      setSkipIn((s) => {
        if (s <= 1) {
          window.clearInterval(iv);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => window.clearInterval(iv);
  }, [ad.id, skippable, skipAfterSec]);
  const canSkip = skippable && skipIn <= 0;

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
          // MUTED autoplay — browsers block unmuted autoplay, and a
          // rejected play() left the ad frozen on screen with no way past
          // it (the board only advances on ended/error).
          muted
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

      {/* "Advertisement" badge + optional "N / M" queue chip — top-left. */}
      <div className="absolute top-2 left-2 z-10 flex items-center gap-1.5">
        <span className="inline-flex items-center gap-1.5 rounded-md bg-black/70 px-2 py-1 text-[10px] font-extrabold uppercase tracking-widest text-white">
          <Megaphone size={12} className="text-green-300" />
          Advertisement
        </span>
        {queuePosition && queuePosition.total > 1 && (
          <span className="inline-flex items-center rounded-md bg-black/70 px-2 py-1 text-[10px] font-bold tabular-nums text-white/80">
            {queuePosition.index + 1} / {queuePosition.total}
          </span>
        )}
      </div>

      {/* Skip gate — top-right. FORCED ads (skippable=false) render NO control.
          Otherwise a non-interactive "Skip in Ns" countdown becomes an active
          "Skip Ad ▸" button once skipAfterSec elapses (also the fallback if
          autoplay is blocked so the board never gets stuck). */}
      {skippable &&
        (canSkip ? (
          <button
            type="button"
            onClick={() => onEndedRef.current()}
            aria-label="Skip advertisement"
            className={`absolute ${
              skipInset ? "top-12" : "top-2"
            } right-2 z-10 inline-flex items-center gap-1 rounded-full bg-black/70 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-black/85 transition`}
          >
            Skip Ad <ChevronRight size={14} />
          </button>
        ) : (
          <span
            aria-live="polite"
            className={`absolute ${
              skipInset ? "top-12" : "top-2"
            } right-2 z-10 inline-flex items-center gap-1 rounded-full bg-black/70 px-3 py-1.5 text-[11px] font-semibold tabular-nums text-white/70`}
          >
            {/* A bare "Skip in 1750s" is unreadable now that the cap is 30
                minutes, so anything past a minute counts down as m:ss. */}
            Skip in {skipIn >= 60 ? formatClock(skipIn) : `${skipIn}s`}
          </span>
        ))}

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
