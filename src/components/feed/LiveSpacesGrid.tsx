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
    // Round 32 (item 8, user redesign of the previously-locked card): the
    // info no longer OVERLAYS the graphic. Cue-card grammar instead — a
    // clean art block on top (cover image / gradient, nothing printed over
    // it), then title · host · listeners · badges stacked in a content
    // block underneath, exactly like the rail cards. ONE component — every
    // mount (live grid, feed items, dock module) inherits this shape.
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
      className="group block w-full overflow-hidden rounded-2xl border border-ink-600 bg-ink-800 text-left transition hover:border-white/50"
    >
      {/* ── ART — clean, no overlaid info. ── */}
      <div
        className="relative aspect-[16/9] w-full"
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
        {!space.backgroundUrl && (
          <div className="absolute inset-0 bg-gradient-to-br from-ink-700 to-ink-900" />
        )}
      </div>

      {/* ── INFO BLOCK — badges row, title, host row. ── */}
      <div className="p-3">
        <div className="flex items-center gap-2">
          <LiveBadge />
          <span className="text-[10px] uppercase text-ink-300 font-semibold tracking-wide">
            {space.mode === "AUDIO" ? "Audio space" : "Video room"}
          </span>
          <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.06] px-2 py-0.5 text-[11px] tabular-nums text-white">
            <Headphones size={11} />
            {space.listenerEstimate}
          </span>
        </div>

        <h3
          className="mt-2 text-[14px] font-bold leading-snug text-white whitespace-nowrap overflow-hidden text-ellipsis"
          title={space.title}
        >
          {truncateLiveTitle(space.title)}
        </h3>

        <div className="mt-2 flex items-center gap-2">
          <Avatar
            src={host.avatarUrl}
            alt={host.username}
            size={26}
            className="ring-1 ring-white/10"
          />
          <div className="min-w-0">
            <div className="text-[12px] font-bold text-white truncate leading-tight">
              {host.displayName ?? host.username}
            </div>
            <div className="text-[10px] text-ink-400 truncate leading-tight">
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
                  size={20}
                  className="ring-2 ring-ink-800"
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </button>
  );
}
