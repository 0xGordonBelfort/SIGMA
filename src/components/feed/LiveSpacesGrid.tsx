"use client";

// Renders the Live tab's grid of currently-active spaces.
// Each card shows: background image, host avatar, listener count, title.
// Cards link to /streams/[id].
import { useEffect, useState } from "react";
import { useLiveRoom } from "@/components/liveroom/LiveRoomController";
import { Avatar } from "@/components/ui/Avatar";
import { LiveBadge } from "@/components/ui/LiveBadge";
import { Headphones, Loader2 } from "lucide-react";
import { MOCK_LIVE_SPACES, truncateLiveTitle } from "@/lib/mock-content";
import { DEMO_MODE } from "@/lib/demoMode";

export interface LiveSpaceCardData {
  id: string;
  title: string;
  mode: "AUDIO" | "VIDEO";
  backgroundUrl: string | null;
  startedAt: string | null;
  creator: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
  hosts: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  }[];
  listenerEstimate: number;
  /** Whether the current viewer already has a reminder set for this space. */
  viewerHasReminder?: boolean;
  /** Set at create-time when the host opted in to "Enable Co-Pilot
   *  (Max AI)". When true, the live-room renders Max as a special
   *  speaker tile (see `<MaxCoHostTile />`) and routes the in-room
   *  chat overlay through Max's chat API. */
  coPilotEnabled?: boolean;
  /** Free-form context blurb the host seeded for Max at create time.
   *  Sent through to /api/max/chat as room-scoped context so Max's
   *  replies stay on-topic for THIS space. Not rendered on the grid. */
  coPilotContext?: string | null;
}

export function LiveSpacesGrid({
  initialSpaces,
}: {
  initialSpaces?: LiveSpaceCardData[];
}) {
  const [spaces, setSpaces] = useState<LiveSpaceCardData[]>(
    initialSpaces ?? []
  );
  const [loading, setLoading] = useState(!initialSpaces);

  useEffect(() => {
    if (initialSpaces) return; // already provided
    fetch("/api/streams/live")
      .then((r) => r.json())
      .then((d) => {
        setSpaces(d.streams ?? []);
        setLoading(false);
      });
  }, [initialSpaces]);

  // Auto-refresh every 20s
  useEffect(() => {
    const t = setInterval(async () => {
      try {
        const r = await fetch("/api/streams/live");
        const d = await r.json();
        setSpaces(d.streams ?? []);
      } catch {}
    }, 20_000);
    return () => clearInterval(t);
  }, []);

  if (loading) {
    return (
      <div className="flex justify-center py-10">
        <Loader2 size={18} className="animate-spin text-ink-400" />
      </div>
    );
  }

  // Design-review fallback (DEMO_MODE only): when the database has no
  // live spaces yet, render the mock fixture grid so the Live tab feels
  // alive while testing layouts. Outside demo mode the grid shows real
  // streams only — the rest of the component is unchanged.
  const display =
    spaces.length > 0 ? spaces : DEMO_MODE ? MOCK_LIVE_SPACES : [];

  return (
    <div className="-mx-4 px-4 grid grid-cols-1 sm:grid-cols-2 gap-3 py-4">
      {display.map((s) => (
        <LiveSpaceCard key={s.id} space={s} />
      ))}
    </div>
  );
}

export function LiveSpaceCard({
  space,
  context = "feed",
}: {
  space: LiveSpaceCardData;
  /** "dock" opens the v2 room INSIDE the Docking Station column; "feed"
   *  (default) opens it as a mid-screen modal. */
  context?: "feed" | "dock";
}) {
  const host = space.creator;
  const { openRoom } = useLiveRoom();
  return (
    <button
      type="button"
      aria-label={`Open ${space.title} — join the live room`}
      onClick={() =>
        openRoom(space.id, {
          surface: context === "dock" ? "dock" : "modal",
          meta: {
            title: space.title,
            hostName: host.displayName ?? host.username,
            hostAvatarUrl: host.avatarUrl,
          },
        })
      }
      className="relative rounded-2xl overflow-hidden border border-ink-600 hover:border-white transition aspect-[16/10] block w-full text-left"
      style={
        space.backgroundUrl
          ? {
              backgroundImage: `url(${space.backgroundUrl})`,
              backgroundSize: "cover",
              backgroundPosition: "center",
            }
          : undefined
      }
    >
      <div
        className={
          space.backgroundUrl
            ? "absolute inset-0 bg-gradient-to-t from-black via-black/50 to-black/10"
            : "absolute inset-0 bg-gradient-to-br from-ink-700 to-ink-900"
        }
      />
      <div className="relative h-full p-4 flex flex-col justify-between">
        <div className="flex items-center gap-2">
          <LiveBadge />
          <span className="text-[11px] uppercase text-ink-200 font-semibold tracking-wide">
            {space.mode === "AUDIO" ? "Audio space" : "Video room"}
          </span>
          <span className="ml-auto text-[11px] text-white bg-black/60 border border-ink-400 px-2 py-0.5 rounded-full inline-flex items-center gap-1">
            <Headphones size={11} />
            {space.listenerEstimate}
          </span>
        </div>

        <div>
          <div className="flex items-center gap-2 mb-2">
            <Avatar
              src={host.avatarUrl}
              alt={host.username}
              size={32}
              className="ring-2 ring-black"
            />
            <div className="min-w-0">
              <div className="text-xs font-bold text-white truncate">
                {host.displayName ?? host.username}
              </div>
              <div className="text-[10px] text-ink-300 truncate">
                @{host.username}
              </div>
            </div>
            {space.hosts.length > 1 && (
              <div className="ml-auto flex -space-x-2">
                {space.hosts.slice(1, 4).map((h) => (
                  <Avatar
                    key={h.id}
                    src={h.avatarUrl}
                    alt={h.username}
                    size={24}
                    className="ring-2 ring-black"
                  />
                ))}
              </div>
            )}
          </div>
          <h3
            className="text-base font-bold text-white drop-shadow whitespace-nowrap overflow-hidden text-ellipsis"
            title={space.title}
          >
            {truncateLiveTitle(space.title)}
          </h3>
        </div>
      </div>
    </button>
  );
}
