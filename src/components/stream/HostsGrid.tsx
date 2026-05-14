"use client";

// Sigma's signature: up to 4 EQUAL hosts in a 2x2 grid
import {
  useTracks,
  ParticipantTile,
  TrackRefContext,
} from "@livekit/components-react";
import { Track } from "livekit-client";
import { cn } from "@/lib/utils";

const MAX_HOSTS = 4;

export function HostsGrid({ mode }: { mode: "video" | "audio" }) {
  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.Microphone, withPlaceholder: false },
    ],
    { onlySubscribed: false }
  );

  // De-dupe by participant identity, prefer camera tracks
  const seen = new Set<string>();
  const hosts = tracks
    .filter((t) => {
      const id = t.participant.identity;
      if (seen.has(id)) return false;
      // Only show camera tracks (or placeholder) for the grid
      if (t.source !== Track.Source.Camera) return false;
      seen.add(id);
      return true;
    })
    .slice(0, MAX_HOSTS);

  // Pad to 4 slots so layout stays stable (empty slots show placeholders)
  const slots = [...hosts, ...Array(MAX_HOSTS - hosts.length).fill(null)];

  return (
    <div
      className={cn(
        "flex-1 grid gap-2 p-2",
        "grid-cols-2 grid-rows-2"
      )}
    >
      {slots.map((trackRef, i) => (
        <div
          key={i}
          className="relative bg-ink-800 rounded-2xl overflow-hidden border border-ink-600 flex items-center justify-center"
        >
          {trackRef ? (
            <TrackRefContext.Provider value={trackRef}>
              {mode === "video" ? (
                <ParticipantTile
                  trackRef={trackRef}
                  className="!bg-ink-800 !rounded-2xl w-full h-full"
                />
              ) : (
                <AudioTile name={trackRef.participant.identity} />
              )}
            </TrackRefContext.Provider>
          ) : (
            <span className="text-ink-400 text-sm">Slot {i + 1}</span>
          )}
        </div>
      ))}
    </div>
  );
}

function AudioTile({ name }: { name: string }) {
  return (
    <div className="flex flex-col items-center gap-3">
      <div
        className="bg-ink-700 flex items-center justify-center text-white text-3xl font-bold"
        style={{ width: 96, height: 96, borderRadius: 18 }}
      >
        {name.slice(0, 1).toUpperCase()}
      </div>
      <div className="text-white text-sm">{name}</div>
    </div>
  );
}
