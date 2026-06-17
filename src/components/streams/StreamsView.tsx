// StreamsView — the client view for the redesigned Live page. Renders the
// header (title + search + Go Live), the cycling hero, and the titled static
// rows (live-card sections + clips + past streams). Pure presentational over
// already-assembled view models, so it's shared by BOTH the real /streams page
// (real data via getLivePageData) and the /dev preview (sample data).
//
// Reactions inside LiveCard read the app-wide DiamondRewards bus — the real page
// gets it from AppShell; the /dev preview wraps this in DiamondRewardsProvider.
"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Mic, Search } from "lucide-react";
import { LiveHero } from "./LiveHero";
import { LiveCard } from "./LiveCard";
import { ClipCard } from "./ClipCard";
import { ReplayCard } from "./ReplayCard";
import { LiveRow } from "./LiveRow";
import type {
  ClipCardVM,
  LiveStreamCardVM,
  ReplayCardVM,
} from "@/lib/streams/liveTypes";

/** A titled live-card section. `href` (optional) renders a "Show all" link. */
export interface LiveRowData {
  key: string;
  title: string;
  href?: string;
  items: LiveStreamCardVM[];
}

// Each titled row is a single static shelf — cap at 6 (the grid's widest column
// count) so a busy platform never renders an unbounded grid; "Show all" is the
// path to the full list.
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
  clips?: { title: string; href?: string; items: ClipCardVM[] };
  replays?: { title: string; href?: string; items: ReplayCardVM[] };
  failed?: boolean;
}) {
  const [q, setQ] = useState("");
  const norm = q.trim().toLowerCase();

  // Derived shelves are memoized on (source, query) so typing only recomputes
  // the filter when `norm` actually changes — and, paired with the memoized
  // cards, an unrelated keystroke doesn't re-render unchanged shelves.
  const filteredRows = useMemo(() => {
    const match = (s: LiveStreamCardVM) =>
      !norm ||
      s.title.toLowerCase().includes(norm) ||
      s.host.username.toLowerCase().includes(norm) ||
      (s.token?.ticker.toLowerCase().includes(norm) ?? false);
    return rows
      .map((r) => ({ ...r, items: r.items.filter(match).slice(0, PER_ROW) }))
      .filter((r) => r.items.length > 0);
  }, [rows, norm]);

  const filteredClips = useMemo(() => {
    if (!clips) return [];
    const match = (c: ClipCardVM) =>
      !norm ||
      c.title.toLowerCase().includes(norm) ||
      c.author.username.toLowerCase().includes(norm);
    return clips.items.filter(match).slice(0, PER_ROW);
  }, [clips, norm]);

  const filteredReplays = useMemo(() => {
    if (!replays) return [];
    const match = (r: ReplayCardVM) =>
      !norm ||
      r.title.toLowerCase().includes(norm) ||
      r.host.username.toLowerCase().includes(norm);
    return replays.items.filter(match).slice(0, PER_ROW);
  }, [replays, norm]);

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
        {!norm && featured.length > 0 && <LiveHero items={featured} />}

        {filteredRows.map((r) => (
          <LiveRow key={r.key} title={r.title} showAllHref={r.href}>
            {r.items.map((s) => (
              <LiveCard key={s.id} stream={s} />
            ))}
          </LiveRow>
        ))}

        {clips && filteredClips.length > 0 && (
          <LiveRow title={clips.title} showAllHref={clips.href}>
            {filteredClips.map((c) => (
              <ClipCard key={c.id} clip={c} />
            ))}
          </LiveRow>
        )}

        {replays && filteredReplays.length > 0 && (
          <LiveRow title={replays.title} showAllHref={replays.href}>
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
    </div>
  );
}
