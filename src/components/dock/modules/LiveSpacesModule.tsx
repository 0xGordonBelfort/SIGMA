"use client";

// LiveSpacesModule — dock module: currently-live audio/video spaces.
// Reuses the EXACT LiveSpaceCard from the feed's Live tab (cover +
// LIVE badge + host + listener count) in a two-up grid sized for the
// dock's 520px column (~250px per card). Cards link to /streams/[id]
// — the dock does NOT mount live rooms; that lands with the Live
// overhaul.
//
// Data + refresh + demo fallback mirror LiveSpacesGrid exactly:
// /api/streams/live on mount, best-effort re-fetch every 20s, and the
// MOCK_LIVE_SPACES fixture grid only when the list is empty under
// DEMO_MODE (the route also prepends its own demo spaces server-side).

import { useCallback, useEffect, useState } from "react";
import { Loader2, RotateCw } from "lucide-react";
import {
  LiveSpaceCard,
  type LiveSpaceCardData,
} from "@/components/feed/LiveSpacesGrid";
import { DEMO_MODE } from "@/lib/demoMode";
import { MOCK_LIVE_SPACES } from "@/lib/mock-content";

const REFRESH_MS = 20_000;
const MAX_CARDS = 6;

export function LiveSpacesModule() {
  const [spaces, setSpaces] = useState<LiveSpaceCardData[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/streams/live");
      if (!res.ok) throw new Error("BAD_STATUS");
      const data = (await res.json()) as { streams?: LiveSpaceCardData[] };
      setSpaces(data.streams ?? []);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Auto-refresh — same 20s cadence as LiveSpacesGrid; a failed tick
  // keeps the previous list rather than blanking the grid.
  useEffect(() => {
    const t = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);

  if (spaces === null && failed) {
    return (
      <div className="px-3 py-6 text-center">
        <p className="text-[11px] text-ink-400">
          Couldn&apos;t load live spaces.
        </p>
        <button
          type="button"
          onClick={() => void load()}
          className="mt-2 inline-flex items-center gap-1 px-2.5 h-6 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold text-ink-200 hover:bg-white/10 hover:text-white transition"
        >
          <RotateCw size={10} />
          Retry
        </button>
      </div>
    );
  }

  if (spaces === null) {
    return (
      <div className="flex justify-center py-10">
        <Loader2 size={18} className="animate-spin text-ink-400" />
      </div>
    );
  }

  // Design-review fallback (DEMO_MODE only) — identical guard to
  // LiveSpacesGrid so the two surfaces always agree.
  const display = (
    spaces.length > 0 ? spaces : DEMO_MODE ? MOCK_LIVE_SPACES : []
  ).slice(0, MAX_CARDS);

  if (display.length === 0) {
    return (
      <p className="px-3 py-6 text-center text-[11px] text-ink-400">
        Nothing live right now.
      </p>
    );
  }

  return (
    // Round 32 (item 10): sized to the redesigned LiveSpaceCard (art on
    // top, info block below) — the same two-up grid the live page uses,
    // with the module's standard p-3 inset so the pair splits the dock's
    // inner width cleanly (no card ever wider than its half-column).
    <div className="grid grid-cols-2 gap-3 p-3">
      {display.map((s) => (
        <LiveSpaceCard key={s.id} space={s} context="dock" />
      ))}
    </div>
  );
}
