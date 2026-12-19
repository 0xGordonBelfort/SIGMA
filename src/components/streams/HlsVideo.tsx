"use client";

// HlsVideo — a drop-in <video> that transparently plays HLS (.m3u8) via hls.js
// where the browser lacks native HLS, and plain media (.mp4, native-HLS Safari)
// otherwise. Use it anywhere a video AUTOPLAYS from a src that might be an HLS
// playlist (e.g. the live hero). For hover-to-play cards see HoverPlayVideo,
// which attaches lazily on hover instead.
//
// The source is managed imperatively by attachHlsSource, so do NOT pass a `src`
// attribute through — pass it as the `src` prop and let this component own it.
// It re-attaches (and tears down the prior hls.js instance) whenever src changes,
// which is what the hero needs as it cycles between streams.
import { useEffect, useRef } from "react";
import { attachHlsSource, type HlsAttachment } from "@/lib/streams/hlsVideo";

type Props = Omit<React.VideoHTMLAttributes<HTMLVideoElement>, "src"> & {
  src: string | null | undefined;
};

export function HlsVideo({ src, ...videoProps }: Props) {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = ref.current;
    if (!video || !src) return;
    let cancelled = false;
    let attachment: HlsAttachment | null = null;
    // attachHlsSource is async (it may dynamic-import hls.js); guard against the
    // src changing / unmount before it resolves so we never leak an instance.
    void attachHlsSource(video, src).then((a) => {
      if (cancelled) {
        a.detach();
        return;
      }
      attachment = a;
      // Kick playback explicitly: for an MSE/hls.js source the autoPlay attribute
      // alone doesn't reliably start it (hls.js also plays on MANIFEST_PARSED; a
      // native source happily play()s again). Muted autoplay is policy-allowed.
      void video.play().catch(() => {
        // Autoplay refused by the browser: nothing to report.
      });
    });
    return () => {
      cancelled = true;
      attachment?.detach();
    };
  }, [src]);

  return <video ref={ref} {...videoProps} />;
}
