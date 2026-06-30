"use client";

// LiveStreamTabController — mounts the RIGHT live-media player for the active
// room tab, and ONLY while that tab is active:
//   • activeTab "video" → LiveHlsPlayer       (egress HLS)
//   • activeTab "voice" → LiveKitAudioWrapper  (real remote audio) around the grid
//   • anything else      → nothing
//
// Both players are loaded with next/dynamic (ssr:false), so the player's chunk —
// and its heavy deps — is fetched only when its tab first activates, never when
// the modal merely opens. That keeps hls.js out of the bundle until someone
// watches Full Video and keeps @livekit/components-react out until someone opens
// Voice Chat. (hls.js is itself lazy-imported inside HlsVideo, so the Video chunk
// stays tiny too.)
//
// Mount this per-tab (don't keep it mounted-and-hidden): when activeTab changes
// away, the previous player unmounts → HlsVideo detaches hls.js and LiveKitRoom
// disconnects, so only one media transport is ever live at a time.
import dynamic from "next/dynamic";
import type { ReactNode } from "react";

// The room's three view modes (mirrors LaunchDetailModal's DetailViewMode).
export type LiveStreamTab = "trading" | "video" | "voice";

const LiveHlsPlayer = dynamic(
  () => import("./LiveHlsPlayer").then((m) => m.LiveHlsPlayer),
  { ssr: false }
);
const LiveKitAudioWrapper = dynamic(
  () => import("./LiveKitAudioWrapper").then((m) => m.LiveKitAudioWrapper),
  { ssr: false }
);

export function LiveStreamTabController({
  activeTab,
  liveSource,
  poster,
  videoFallback,
  videoClassName,
  voiceChildren,
}: {
  /** The room's currently-active tab. Only "video"/"voice" mount a player. */
  activeTab: LiveStreamTab;
  /** Real media source from the /streams page; undefined for launchpad callers
   *  (then video shows the fallback graphic and voice stays mock-silent). */
  liveSource?: { streamId: string; hlsUrl: string | null; isLive: boolean };
  /** Video tab: still frame shown under the warming-up HLS player. */
  poster?: string | null;
  /** Video tab: rendered when there's no HLS source yet (the existing graphic
   *  — a "stream starting" placeholder, never a broken <video>). Optional so the
   *  voice call site doesn't have to pass it. */
  videoFallback?: ReactNode;
  /** Video tab: overrides LiveHlsPlayer's default object-cover fill. */
  videoClassName?: string;
  /** Voice tab: the SigmaVoiceCenter grid the real audio wraps. Optional so the
   *  video call site doesn't have to pass it. */
  voiceChildren?: ReactNode;
}) {
  if (activeTab === "video") {
    return (
      <LiveHlsPlayer
        hlsUrl={liveSource?.hlsUrl ?? null}
        poster={poster}
        fallback={videoFallback}
        className={videoClassName}
      />
    );
  }

  if (activeTab === "voice") {
    // Real remote audio only for a live /streams room; otherwise (launchpad
    // caller, demo, or replay) just render the grid with no LiveKit connection.
    if (liveSource?.isLive) {
      return (
        <LiveKitAudioWrapper streamId={liveSource.streamId}>
          {voiceChildren}
        </LiveKitAudioWrapper>
      );
    }
    return <>{voiceChildren}</>;
  }

  // Trading (or any other) tab → no media player mounted.
  return null;
}
