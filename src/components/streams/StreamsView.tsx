// StreamsView — the client view for the redesigned Live page. Renders the
// header (title + search + Go Live), the cycling hero, and the titled static
// rows (live-card sections + clips + past streams). Pure presentational over
// already-assembled view models, so it's shared by BOTH the real /streams page
// (real data via getLivePageData) and the /dev preview (sample data).
//
// Reactions inside LiveCard read the app-wide DiamondRewards bus — the real page
// gets it from AppShell; the /dev preview wraps this in DiamondRewardsProvider.
"use client";

import { lazy, Suspense, useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { Mic, Search } from "lucide-react";
import { LiveHero } from "./LiveHero";
import { LiveCard } from "./LiveCard";
import { ClipCard } from "./ClipCard";
import { ReplayCard } from "./ReplayCard";
import { LiveRow } from "./LiveRow";
import {
  initialModeFor,
  streamHasToken,
  streamToLaunch,
} from "./streamToLaunch";
import type { DetailViewMode } from "@/components/launchpad/LaunchDetailModal";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { useLiveRoom } from "@/components/liveroom/LiveRoomController";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import { EmptyMark } from "@/components/ui/EmptyList";
import type {
  ClipCardVM,
  LiveStreamCardVM,
  ReplayCardVM,
} from "@/lib/streams/liveTypes";

// Lazy-load the canonical live-room modal so its heavy chunk (the launchpad +
// in-room layout, pulled transitively) is fetched only when a viewer actually
// opens a room — not on first paint of the directory. Mirrors how
// SharedLaunchRightRail lazy-mounts the same modal.
const LaunchDetailModal = lazy(() =>
  import("@/components/launchpad/LaunchDetailModal").then((m) => ({
    default: m.LaunchDetailModal,
  }))
);

/** A titled live-card section. */
export interface LiveRowData {
  key: string;
  title: string;
  items: LiveStreamCardVM[];
}

// Each titled row is a single static shelf — cap at 6 (the grid's widest column
// count) so a busy platform never renders an unbounded grid. Full-category
// pages ("Show all") are a future follow-up; the affordance was removed until
// they exist.
const PER_ROW = 6;

export function StreamsView({
  featured: featuredIn,
  rows: rowsIn,
  clips,
  replays: replaysIn,
  failed,
  dataDemo = false,
}: {
  featured: LiveStreamCardVM[];
  rows: LiveRowData[];
  clips?: { title: string; items: ClipCardVM[] };
  replays?: { title: string; items: ReplayCardVM[] };
  failed?: boolean;
  /** The demo value the server built this data with (the request cookie).
   *  Differs from useDemoMode() only while this tab waits to reload. */
  dataDemo?: boolean;
}) {
  const [q, setQ] = useState("");
  const norm = q.trim().toLowerCase();

  // The page data follows the request's cookie, but RefreshOnFocus can
  // re-render it after another tab flipped the switch while this tab waits
  // (an open room) to reload. Cards follow THIS tab's switch until then.
  const demo = useDemoMode();
  const featured = useMemo(
    () => (demo ? featuredIn : featuredIn.filter((s) => !isDemoRoomId(s.id))),
    [demo, featuredIn]
  );
  const rows = useMemo(
    () =>
      demo
        ? rowsIn
        : rowsIn.map((r) => ({
            ...r,
            items: r.items.filter((s) => !isDemoRoomId(s.id)),
          })),
    [demo, rowsIn]
  );
  const replays = useMemo(
    () =>
      demo || !replaysIn
        ? replaysIn
        : { ...replaysIn, items: replaysIn.items.filter((r) => !isDemoRoomId(r.id)) },
    [demo, replaysIn]
  );

  // ── A LIVE CARD OPENS THE ROOM, NOT THE TOKEN MODAL ──
  // Every live card and hero item used to mount LaunchDetailModal, whose
  // Voice tab is a hardcoded roster over a listen-only LiveKit join: the
  // viewer was connected, but the host never saw them and Request to Speak
  // never left the browser. A live broadcast now opens the ONE v2 room the
  // rest of the app opens (dock list, feed cards, drawers), with the host's
  // identity in meta so the creator lands with host chrome. Demo cards take
  // the same call; the controller classifies their ids as demo rooms.
  //
  // Only a RECORDED item surfaced in the hero (isLive === false) still opens
  // the token modal, for its Full Video replay. It is never live there and
  // never in Voice, which the modal reserves for demo.
  const live = useLiveRoom();
  const [room, setRoom] = useState<{
    launch: FakeSigmaLaunch;
    mode: DetailViewMode;
    hasTradeView: boolean;
    liveSource: { streamId: string; hlsUrl: string | null; isLive: boolean };
  } | null>(null);
  const openRoom = useCallback(
    (s: LiveStreamCardVM) => {
      if (s.isLive !== false) {
        // Host identity is the stream's CREATOR, not the card's displayed
        // host: s.host is hosts[0], which can be a co-host, and the room
        // grants host chrome (End Space, Requests, moderation) to whoever
        // meta names. A demo card carries no creatorId and falls back to
        // s.host, as before. Name and face follow the same identity so the
        // room never pairs a co-host's face with the creator's handle.
        const viaCreator = s.creatorId != null;
        live.openRoom(s.id, {
          surface: "dock",
          meta: {
            title: s.title,
            hostName: viaCreator
              ? s.creatorDisplayName ?? s.creatorUsername ?? s.host.username
              : s.host.displayName ?? s.host.username,
            hostUsername: s.creatorUsername ?? s.host.username,
            hostUserId: s.creatorId ?? s.host.id,
            hostAvatarUrl: viaCreator ? s.creatorAvatarUrl ?? null : s.host.avatarUrl,
            listenerCount: s.viewerCount,
          },
        });
        return;
      }
      const m = initialModeFor(s);
      setRoom({
        launch: streamToLaunch(s),
        mode: m === "voice" ? (streamHasToken(s) ? "trading" : "video") : m,
        hasTradeView: streamHasToken(s),
        // The recording's Stream id and its HLS url (null until egress
        // published one). isLive: false — this is a replay, never a live
        // listener join.
        liveSource: { streamId: s.id, hlsUrl: s.videoUrl ?? null, isLive: false },
      });
    },
    [live]
  );

  // Derived shelves are memoized on (source, query) so typing only recomputes
  // the filter when `norm` actually changes — and, paired with the memoized
  // cards, an unrelated keystroke doesn't re-render unchanged shelves.
  //
  // DE-DUP ACROSS SHELVES (2026-07-01, per user direction): a stream appears
  // only in the FIRST shelf it qualifies for, walking the shelves in render
  // order (rows top-to-bottom, then Popular past streams), so sparse data never
  // repeats the same stream down the page. Only DISPLAYED items (post-cap)
  // claim their id — a stream pushed past a row's 6-card cap can still surface
  // in a later row. The hero + thumbnail strip is a SELECTOR, not a shelf, and
  // deliberately stays independent of this (strip = selector, Most Viewed row =
  // full shelf). Clips are a different content type (Clip rows, not streams)
  // and can't collide.
  const { filteredRows, filteredReplays } = useMemo(() => {
    const matchStream = (s: LiveStreamCardVM) =>
      !norm ||
      s.title.toLowerCase().includes(norm) ||
      s.host.username.toLowerCase().includes(norm) ||
      (s.token?.ticker.toLowerCase().includes(norm) ?? false);
    const seen = new Set<string>();
    const dedupedRows = rows
      .map((r) => {
        const items = r.items
          .filter((s) => matchStream(s) && !seen.has(s.id))
          .slice(0, PER_ROW);
        for (const s of items) seen.add(s.id);
        return { ...r, items };
      })
      .filter((r) => r.items.length > 0);
    // Real ReplayCardVM ids are Stream ids — the same ids the "Most Viewed"
    // row's recorded-video cards carry — so id-matching is exact.
    const matchReplay = (r: ReplayCardVM) =>
      !norm ||
      r.title.toLowerCase().includes(norm) ||
      r.host.username.toLowerCase().includes(norm);
    const dedupedReplays = (replays?.items ?? [])
      .filter((r) => matchReplay(r) && !seen.has(r.id))
      .slice(0, PER_ROW);
    return { filteredRows: dedupedRows, filteredReplays: dedupedReplays };
  }, [rows, replays, norm]);

  const filteredClips = useMemo(() => {
    if (!clips) return [];
    // Clip ids carry no demo prefix, so they cannot be filtered one by one:
    // data built in demo mode holds only the demo reel. A tab whose switch
    // still reads OFF shows no clips until it reloads.
    if (dataDemo && !demo) return [];
    const match = (c: ClipCardVM) =>
      !norm ||
      c.title.toLowerCase().includes(norm) ||
      c.author.username.toLowerCase().includes(norm);
    return clips.items.filter(match).slice(0, PER_ROW);
  }, [clips, norm, dataDemo, demo]);

  const nothing =
    !filteredRows.length && !filteredClips.length && !filteredReplays.length;

  return (
    <div className="mx-auto max-w-[1600px]">
      {/* ── Header: title + search + Go Live ── */}
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-extrabold text-white">Live</h1>
        <div className="flex shrink-0 items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search
              size={16}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400"
            />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search live streams…"
              aria-label="Search live streams"
              className="h-11 w-full rounded-xl border border-ink-600 bg-ink-800 pl-10 pr-4 text-sm text-white placeholder:text-ink-400 transition focus:border-white focus:outline-none"
            />
          </div>
          {/* Go Live — matches the DEX trading modal's Live Spaces button
              (charcoal rounded-2xl + white Mic). Opens the existing create flow. */}
          <Link
            href="/streams/new"
            className="inline-flex h-11 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-2xl bg-ink-800 px-6 text-[15px] font-bold text-white ring-1 ring-inset ring-white/5 transition hover:bg-ink-700 active:scale-[0.98]"
          >
            <Mic size={18} className="shrink-0" />
            Go Live
          </Link>
        </div>
      </div>

      {failed && (
        <div className="mb-6 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          Some live data failed to load — showing what we could.
        </div>
      )}

      <div className="space-y-10">
        {/* Hero — hidden while searching so results lead */}
        {!norm && featured.length > 0 && (
          <LiveHero items={featured} onOpen={openRoom} />
        )}

        {filteredRows.map((r) => (
          <LiveRow key={r.key} title={r.title}>
            {r.items.map((s) => (
              <LiveCard key={s.id} stream={s} onOpen={openRoom} />
            ))}
          </LiveRow>
        ))}

        {clips && filteredClips.length > 0 && (
          <LiveRow title={clips.title}>
            {filteredClips.map((c) => (
              <ClipCard key={c.id} clip={c} />
            ))}
          </LiveRow>
        )}

        {replays && filteredReplays.length > 0 && (
          <LiveRow title={replays.title}>
            {filteredReplays.map((r) => (
              <ReplayCard key={r.id} replay={r} />
            ))}
          </LiveRow>
        )}

        {nothing && (
          <div className="rounded-2xl border border-ink-700 bg-ink-900/40 px-6 py-16 text-center text-ink-400">
            <EmptyMark className="mb-6 lg:hidden" />
            {norm
              ? `No live streams match “${q}”.`
              : "No one is live right now."}
          </div>
        )}
      </div>

      {/* Token modal for a RECORDED hero item only — live cards open the v2
          room through the controller above. Lazy chunk, so it loads only when
          a replay is opened. It lands on Trading View or Full Video, never
          Voice (openRoom maps a "voice" default away before it gets here). */}
      {room && (
        <Suspense fallback={null}>
          <LaunchDetailModal
            open
            onClose={() => setRoom(null)}
            launch={room.launch}
            initialViewMode={room.mode}
            hasTradeView={room.hasTradeView}
            liveSource={room.liveSource}
          />
        </Suspense>
      )}
    </div>
  );
}
