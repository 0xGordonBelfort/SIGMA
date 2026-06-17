"use client";

// HoverPlayVideo — a thumbnail-filling video the parent card plays while hovered.
// The parent drives it IMPERATIVELY via a ref handle (play/pause) rather than a
// React `active` prop, so hovering a card never re-renders the card subtree —
// only the bare <video> is touched. A sound toggle appears on hover: previews
// start MUTED (browsers only allow muted autoplay), and the user can click to
// listen. Re-mutes on leave so audio never blares unexpectedly on the next hover.
//
// Used by live VIDEO cards and clips. preload="none" + the poster (cover image)
// means a card costs no network until the user actually hovers; play() loads it
// on demand. The poster shows until the video has decoded a frame, so the rest
// state still looks like the thumbnail.
import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { Volume2, VolumeX } from "lucide-react";

/** Imperative handle the parent card calls on hover enter/leave. */
export interface HoverPlayVideoHandle {
  play: () => void;
  pause: () => void;
}

export const HoverPlayVideo = forwardRef<
  HoverPlayVideoHandle,
  { src: string; poster?: string | null }
>(function HoverPlayVideo({ src, poster }, handleRef) {
  const ref = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);

  useImperativeHandle(
    handleRef,
    () => ({
      play() {
        // play() can reject (autoplay policy, rapid hover in/out) — safe to ignore.
        void ref.current?.play().catch(() => {});
      },
      pause() {
        const v = ref.current;
        if (!v) return;
        v.pause();
        v.currentTime = 0;
        // Always restart muted on the next hover.
        v.muted = true;
        setMuted(true);
      },
    }),
    []
  );

  const toggleSound = (e: React.MouseEvent) => {
    // Sits above the card's click target — don't navigate when toggling sound.
    e.preventDefault();
    e.stopPropagation();
    const v = ref.current;
    if (!v) return;
    const nextMuted = !muted;
    v.muted = nextMuted;
    setMuted(nextMuted);
    if (!nextMuted) void v.play().catch(() => {});
  };

  return (
    <>
      <video
        ref={ref}
        src={src}
        poster={poster ?? undefined}
        muted={muted}
        loop
        playsInline
        // preload="none": the poster (cover image) is the rest state, so we
        // fetch nothing until the user hovers and play() is called. Avoids one
        // metadata request per video card on page load.
        preload="none"
        aria-hidden
        className="absolute inset-0 h-full w-full object-cover"
      />
      <button
        type="button"
        onClick={toggleSound}
        aria-label={muted ? "Unmute preview" : "Mute preview"}
        className="absolute bottom-2 right-2 z-30 grid h-8 w-8 place-items-center rounded-full bg-black/65 text-white opacity-0 ring-1 ring-white/15 backdrop-blur-md transition hover:bg-black/80 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white group-hover:opacity-100"
      >
        {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
      </button>
    </>
  );
});
