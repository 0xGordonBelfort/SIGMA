"use client";

// LiveHlsPlayer — the Full Video tab's real player. Plays a stream's egress HLS
// (.m3u8) through the shared HlsVideo (hls.js with warm-up self-heal + teardown
// on unmount). When there's no HLS source yet — egress not publishing, the
// common LOCAL case, or a stream that just went live — it renders the supplied
// `fallback` graphic as a "stream starting" placeholder instead of a broken
// <video>. Muted autoplay is policy-allowed; `controls` lets the viewer unmute
// + go fullscreen. Mount this only while the video tab is active so switching
// tabs unmounts it and HlsVideo detaches the hls.js instance.
import type { ReactNode } from "react";
import { HlsVideo } from "./HlsVideo";

export function LiveHlsPlayer({
  hlsUrl,
  poster,
  fallback,
  className = "absolute inset-0 h-full w-full object-cover",
}: {
  /** Egress HLS (.m3u8) url, or null when egress hasn't published a manifest. */
  hlsUrl: string | null;
  /** Still frame shown under the video while it warms up (no black flash). */
  poster?: string | null;
  /** Rendered when there's no HLS source — the existing graphic preview. */
  fallback: ReactNode;
  className?: string;
}) {
  // No manifest yet → show the graphic placeholder, never an empty <video>.
  if (!hlsUrl) return <>{fallback}</>;
  return (
    <HlsVideo
      src={hlsUrl}
      poster={poster ?? undefined}
      autoPlay
      muted
      playsInline
      controls
      className={className}
    />
  );
}
