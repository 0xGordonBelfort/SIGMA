"use client";

// Renders the Live tab's grid of currently-active spaces.
// Each card shows: background image, host avatar, listener count, title.
// Cards link to /streams/[id].
//
// ── Round 39: the app-wide Live Spaces pattern ───────────────────────
// This card is the art-forward sibling of the LiveSpaceBubble (top-bar
// drawer + Docking Station module) and now speaks the same language:
//   • NO audio-vs-video split — no "Audio space"/"Video room" label, no
//     Headphones-vs-Video icon. A room is a LIVE SPACE and the people in
//     it are LISTENERS. One word, everywhere.
//   • The host avatar carries the green LIVE ring + the shared
//     `.sigma-live-pulse-green` halo from globals.css, so the ring reads
//     as live rather than as decoration.
// Everything else (art block, metric row, join behaviour) is unchanged.
import { useEffect, useRef, useState } from "react";
import { useLiveRoom } from "@/components/liveroom/LiveRoomController";
import { Avatar } from "@/components/ui/Avatar";
import { Heart, Loader2, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { MOCK_LIVE_SPACES, truncateLiveTitle } from "@/lib/mock-content";
import { DEMO_MODE } from "@/lib/demoMode";
import { CuePill } from "@/components/cuecards/CreatorTokenCueCard";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import {
  seedDiamonds,
  seedHearts,
} from "@/components/launchpad/EngagementCounters";
import { ItemActionsMenu } from "@/components/launchpad/ItemActionsMenu";
import {
  flashItemToast,
  standardItemActions,
} from "@/components/launchpad/standardItemActions";
// App-standard heart cooldown (sigma:heart:<id> localStorage stamp, 1h
// window) — the same convention useCardEngagement / CueCardAvatar use, so
// a live-space heart behaves like every other cue heart: survives reload,
// can't be re-fired within the hour, and syncs across simultaneous mounts
// (grid + dock + timeline embed) via a window event keyed on the space id.
import { onCooldown, stamp } from "@/components/launchpad/CueCardAvatar";

const heartKey = (id: string) => `sigma:heart:${id}`;
const HEART_EVENT = "sigma:space-heart";

export interface LiveSpaceCardData {
  id: string;
  title: string;
  /** Persisted broadcast medium (Stream.mode). Round 39: this no longer
   *  drives ANY Live Spaces presentation — no icon branch, no
   *  "Audio space"/"Video room" label, no watching/listening split. It is
   *  still real backend state that the live ROOM and the clip composer
   *  read, so it stays on the payload. */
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
      })
      // Without this, a failed initial fetch left the spinner running
      // forever — the grid never resolved to content OR an empty state.
      .catch(() => setLoading(false));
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
  hideMetrics = false,
}: {
  space: LiveSpaceCardData;
  /** "dock" opens the v2 room INSIDE the Docking Station column; "feed"
   *  (default) opens it as a mid-screen modal. */
  context?: "feed" | "dock";
  /** Skip the in-card ♥/◆/⋮ metric row. Timeline embeds pass this —
   *  the PostCard engagement bar directly below already carries the
   *  heart/diamond pair (the d49be19 de-dup convention: metrics live
   *  ONLY in the engagement row on timeline surfaces). Standalone
   *  mounts (live grid, dock module) keep the row. */
  hideMetrics?: boolean;
}) {
  const host = space.creator;
  const { openRoom } = useLiveRoom();
  // Round 37 (item 1): the card carries the timeline metric row now —
  // ♥ first, ◆ second-to-last, ⋮ vertical last. Heart fires the
  // app-standard reward flight to the row's own ◆ counter.
  const rewards = useDiamondRewards();
  const heartRef = useRef<HTMLButtonElement>(null);
  const diamondRef = useRef<HTMLSpanElement>(null);
  const [hearted, setHearted] = useState(false);
  const [heartBump, setHeartBump] = useState(0);
  // Hydrate the persisted cooldown (client-only — SSR renders unhearted)
  // and follow hearts fired from OTHER mounts of the same space.
  useEffect(() => {
    if (onCooldown(heartKey(space.id))) {
      setHearted(true);
      setHeartBump(1);
    }
    const onPeerHeart = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== space.id) return;
      setHearted(true);
      setHeartBump(1);
    };
    window.addEventListener(HEART_EVENT, onPeerHeart);
    return () => window.removeEventListener(HEART_EVENT, onPeerHeart);
  }, [space.id]);
  const hearts = seedHearts(space.id) + heartBump;
  const diamonds = seedDiamonds(space.id) + heartBump;
  const join = () =>
    openRoom(space.id, {
      surface: context === "dock" ? "dock" : "modal",
      meta: {
        title: space.title,
        hostName: host.displayName ?? host.username,
        hostUsername: host.username,
        hostUserId: host.id,
        hostAvatarUrl: host.avatarUrl,
        listenerCount: space.listenerEstimate,
      },
    });
  return (
    // Round 32 (item 8, user redesign of the previously-locked card): the
    // info no longer OVERLAYS the graphic. Cue-card grammar instead — a
    // clean art block on top (cover image / gradient, nothing printed over
    // it), then title · host · listeners · badges stacked in a content
    // block underneath, exactly like the rail cards. ONE component — every
    // mount (live grid, feed items, dock module) inherits this shape.
    // Round 37: root is a div[role=button] (was <button>) so the new
    // metric row's interactive children don't nest buttons — the house
    // guard against the nested-button hydration warning.
    <div
      role="button"
      tabIndex={0}
      aria-label={`Open ${space.title} — join the live room`}
      onClick={join}
      onKeyDown={(e) => {
        // Only when the CARD itself is focused — the metric row stops
        // click propagation but keydowns on its ♥/⋮ still bubble here,
        // and joining on those would fire the control AND open the room
        // in one keypress (the PostCard Q-card wrapper's guard).
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          join();
        }
      }}
      className="group block w-full cursor-pointer text-left"
    >
      {/* ── ART — clean, no overlaid info. ── */}
      <div
        className="relative aspect-[16/9] w-full overflow-hidden rounded-2xl border border-ink-700 bg-ink-950 transition group-hover:border-white"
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
        {/* Status pill — the canonical CuePill, top-right of the art like
            every other cue card (green pulse dot). Replaces the bespoke
            LiveBadge that used to sit in the info row. */}
        <CuePill label="LIVE" />
      </div>

      {/* ── INFO BLOCK — plain surface below the art (V15: the art is
          the only bordered element; no card box). ── */}
      <div className="pt-3">
        <div className="flex items-center gap-2">
          {/* One word, no media fork — this is a Live Space whether the
              host is on a mic or a camera. */}
          <span className="text-[10px] uppercase text-ink-300 font-semibold tracking-wide">
            Live space
          </span>
          <span
            className="ml-auto inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.06] px-2 py-0.5 text-[11px] tabular-nums text-white"
            title={`${space.listenerEstimate.toLocaleString()} listeners`}
          >
            <Users size={11} />
            {space.listenerEstimate}
            <span className="sr-only"> listeners</span>
          </span>
        </div>

        <h3
          className="mt-2 text-[14px] font-bold leading-snug text-white whitespace-nowrap overflow-hidden text-ellipsis"
          title={space.title}
        >
          {truncateLiveTitle(space.title)}
        </h3>

        <div className="mt-2 flex items-center gap-2">
          {/* Live host — green ring + the SHARED green pulse primitive
              (.sigma-live-pulse-green, globals.css), the same signal the
              LiveSpaceBubble avatars carry. Halo on the WRAPPER, ring on the
              Avatar: `ring-*` and the pulse are both box-shadow, so on one
              element the keyframes would win and erase the ring. */}
          <span className="inline-flex shrink-0 rounded-lg sigma-live-pulse-green">
            <Avatar
              src={host.avatarUrl}
              alt={host.username}
              size={26}
              className="ring-2 ring-green-400/80"
            />
          </span>
          <div className="min-w-0">
            <div className="text-[12px] font-bold text-white truncate leading-tight">
              {host.displayName ?? host.username}
            </div>
            <div className="text-[10px] text-ink-400 truncate leading-tight">
              {/* r22 handle cap — the same 10-char rule the token, presale
                  and market cue cards apply via CreatorRow's
                  truncateHandle, so a long handle can't push the row's
                  layout around on the narrowest mounts. */}
              @
              {host.username.length > 10
                ? `${host.username.slice(0, 10)}…`
                : host.username}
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

        {/* ── Metric row (round 37): ♥ first · ◆ second-to-last · ⋮
            vertical last — the timeline cue-card grammar. Clicks stop
            here so taps never join the room by accident. Hidden on
            timeline embeds (hideMetrics) — the post engagement bar
            below the card already carries ♥/◆. */}
        {!hideMetrics && (
        <div
          className="mt-2.5 flex items-center gap-4 border-t border-white/[0.06] pt-2"
          data-testid="live-space-metrics"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            ref={heartRef}
            aria-pressed={hearted}
            aria-label={hearted ? "Hearted" : "Heart this space"}
            title={`${hearts.toLocaleString()} hearts`}
            onClick={() => {
              if (hearted || onCooldown(heartKey(space.id))) return;
              setHearted(true);
              setHeartBump((b) => b + 1);
              stamp(heartKey(space.id));
              window.dispatchEvent(
                new CustomEvent(HEART_EVENT, { detail: space.id })
              );
              const rect = heartRef.current?.getBoundingClientRect() ?? null;
              if (rect) {
                rewards?.rewardFromHeart({
                  heartRect: rect,
                  creatorRect:
                    diamondRef.current?.getBoundingClientRect() ?? null,
                });
              }
            }}
            className={cn(
              "inline-flex items-center gap-1 text-[11px] font-extrabold tabular-nums transition-all duration-150 active:scale-90",
              hearted ? "text-rose-200" : "text-rose-300 hover:text-rose-200"
            )}
          >
            <Heart size={12} fill="currentColor" strokeWidth={0} />
            <span key={hearts} className="sigma-count-pop">
              {hearts.toLocaleString()}
            </span>
          </button>

          <span
            ref={diamondRef}
            className="ml-auto inline-flex items-center gap-1 text-[11px] font-extrabold tabular-nums text-green-300"
            title={`${diamonds.toLocaleString()} diamond reward points`}
          >
            <DiamondGlyph size={11} glow />
            <span key={diamonds} className="sigma-count-pop">
              {diamonds.toLocaleString()}
            </span>
          </span>

          {/* ⋮ — the standard six. Space-post flows aren't wired yet, so
              the unwired actions surface the house toast (flagged). */}
          <ItemActionsMenu
            label={space.title}
            triggerIconSize={14}
            actions={standardItemActions({
              onPost: () => flashItemToast("Post — coming to Live Spaces"),
              onQuotePost: () =>
                flashItemToast("Quote Post — coming to Live Spaces"),
              onSendDM: () =>
                flashItemToast("Send via DM — coming to Live Spaces"),
              onPinLiveRoom: () =>
                flashItemToast("Pin to Live Room — coming to Live Spaces"),
              onVideoOverlay: () =>
                flashItemToast("Video Overlay — coming to Live Rooms"),
              onReactVideo: () =>
                flashItemToast("React with Video — coming to Live Spaces"),
            })}
          />
        </div>
        )}
      </div>
    </div>
  );
}
