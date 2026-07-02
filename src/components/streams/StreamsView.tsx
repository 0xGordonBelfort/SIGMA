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
  featured,
  rows,
  clips,
  replays,
  failed,
}: {
  featured: LiveStreamCardVM[];
  rows: LiveRowData[];
  clips?: { title: string; items: ClipCardVM[] };
  replays?: { title: string; items: ReplayCardVM[] };
  failed?: boolean;
}) {
  const [q, setQ] = useState("");
  const norm = q.trim().toLowerCase();

  // The live room a card/hero click opened — the canonical LaunchDetailModal,
  // with its default view computed from the stream (token + creator's
  // Show-Trading-View-by-default → Trading View; else Video/Voice). null = closed.
  const [room, setRoom] = useState<{
    launch: FakeSigmaLaunch;
    mode: DetailViewMode;
    hasTradeView: boolean;
    liveSource: { streamId: string; hlsUrl: string | null; isLive: boolean };
  } | null>(null);
  const openRoom = useCallback((s: LiveStreamCardVM) => {
    setRoom({
      launch: streamToLaunch(s),
      mode: initialModeFor(s),
      hasTradeView: streamHasToken(s),
      // Real-media seam for the Full Video (HLS) + Voice Chat (LiveKit) tabs:
      // the real Stream id (→ listener token) + egress HLS url (null until it
      // publishes). isLive is false for a recorded replay surfaced in the hero.
      liveSource: {
        streamId: s.id,
        hlsUrl: s.videoUrl ?? null,
        isLive: s.isLive !== false,
      },
    });
  }, []);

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
    const match = (c: ClipCardVM) =>
      !norm ||
      c.title.toLowerCase().includes(norm) ||
      c.author.username.toLowerCase().includes(norm);
    return clips.items.filter(match).slice(0, PER_ROW);
  }, [clips, norm]);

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
            {norm
              ? `No live streams match “${q}”.`
              : "No one is live right now."}
          </div>
        )}
      </div>

      {/* Live-room modal — opened by a card/hero click. Lazy chunk, so it only
          loads when a viewer actually enters a room. The default view is computed
          per stream (token + Show-Trading-View-by-default → Trading View; else
          Video/Voice). */}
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
