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
//
// HLS (.m3u8) sources — a live stream's egress preview — need hls.js where the
// browser lacks native HLS. To keep the no-network-until-hover guarantee we DON'T
// set a declarative src for HLS; instead we lazily attach (dynamic-importing
// hls.js) on the FIRST hover-play and tear it down on unmount. Non-HLS sources
// (.mp4 clips, the diamonds tier clips) keep the exact declarative-src behavior
// as before — zero change for those callers.
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { Volume2, VolumeX } from "lucide-react";
import {
  attachHlsSource,
  isHlsSource,
  type HlsAttachment,
} from "@/lib/streams/hlsVideo";

/** Imperative handle the parent card calls on hover enter/leave. */
export interface HoverPlayVideoHandle {
  play: () => void;
  pause: () => void;
}

export const HoverPlayVideo = forwardRef<
  HoverPlayVideoHandle,
  {
    src: string;
    poster?: string | null;
    /** Show the muted/unmute toggle on hover. Off for surfaces that own the
     *  bottom-right corner with another control (e.g. the replay card's Σ clip
     *  button) — the preview just plays muted and the full audio lives behind the
     *  card's click target. Default on (live cards / clips). */
    showSoundToggle?: boolean;
  }
>(function HoverPlayVideo({ src, poster, showSoundToggle = true }, handleRef) {
  const ref = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);
  // Tracks a lazily-attached hls.js instance for HLS sources (null otherwise).
  const attachmentRef = useRef<HlsAttachment | null>(null);
  // Latest hover intent — guards the async attach in play() against an
  // intervening pause() / unmount / src-change that resolves AFTER the dynamic
  // hls.js import (which would otherwise orphan an instance or play an
  // un-hovered card).
  const wantPlayingRef = useRef(false);
  const hls = isHlsSource(src);

  // Tear down any hls.js instance when the card unmounts or the src changes,
  // and cancel any in-flight attach so its late resolve detaches itself.
  useEffect(() => {
    return () => {
      wantPlayingRef.current = false;
      attachmentRef.current?.detach();
      attachmentRef.current = null;
    };
  }, [src]);

  useImperativeHandle(
    handleRef,
    () => ({
      async play() {
        const v = ref.current;
        if (!v) return;
        wantPlayingRef.current = true;
        // HLS: lazily attach on first hover (preserves preload="none" — no
        // network until the user actually hovers). Non-HLS uses the declarative
        // src below, so this is skipped entirely for .mp4.
        if (hls && !attachmentRef.current) {
          const attachment = await attachHlsSource(v, src);
          // During the await (a dynamic hls.js import) the user may have hovered
          // out / the card unmounted / src changed, or a concurrent play() may
          // have already attached. Detach the redundant/orphaned instance rather
          // than leaking it or playing on an un-hovered card.
          if (!wantPlayingRef.current || attachmentRef.current) {
            attachment.detach();
            return;
          }
          attachmentRef.current = attachment;
        }
        // play() can reject (autoplay policy, rapid hover in/out) — safe to ignore.
        void v.play().catch(() => {
          // See above: a refused or interrupted play is not an error.
        });
      },
      pause() {
        wantPlayingRef.current = false;
        const v = ref.current;
        if (!v) return;
        v.pause();
        v.currentTime = 0;
        // Always restart muted on the next hover.
        v.muted = true;
        setMuted(true);
      },
    }),
    [hls, src]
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
    if (!nextMuted) void v.play().catch(() => {
      // As in play(): a refused start leaves the clip as it was.
    });
  };

  return (
    <>
      <video
        ref={ref}
        // HLS sources are attached imperatively in play() (via hls.js); only
        // non-HLS keeps a declarative src so .mp4 callers are byte-for-byte
        // unchanged.
        src={hls ? undefined : src}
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
      {showSoundToggle && (
        <button
          type="button"
          onClick={toggleSound}
          aria-label={muted ? "Unmute preview" : "Mute preview"}
          className="absolute bottom-2 right-2 z-30 grid h-8 w-8 place-items-center rounded-full bg-black/65 text-white opacity-0 ring-1 ring-white/15 backdrop-blur-md transition hover:bg-black/80 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white group-hover:opacity-100"
        >
          {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
        </button>
      )}
    </>
  );
});
