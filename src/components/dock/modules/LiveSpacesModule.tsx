"use client";

// LiveSpacesModule — dock module: the Live Spaces that are on right now.
//
// ── Round 39 ─────────────────────────────────────────────────────────
// Inherits the refined bubble wholesale (it renders the SAME
// LiveSpaceBubble): no audio-vs-video split, "listeners" as the one word,
// green LIVE ring + shared `.sigma-live-pulse-green` halo on every host
// avatar, and the LIVE bubble in place of the old JOIN pill (it is the
// join control, not a badge). Nothing here forks that — this file only
// adapts the payload and owns the module's own copy.
//
// ── Round 38 (item 13) ───────────────────────────────────────────────
// Was a two-up grid of LiveSpaceCards (16:9 art block + info block +
// ♥/◆/⋮ metric row). At the dock's 520px that is ~250px per card and
// only TWO rooms per screenful — the module read like a shrunken /streams
// grid rather than a dock list.
//
// Now it is a dense single-column list of the SHARED LiveSpaceBubble
// (defined next to the top-bar drawer, in
// components/launchpad/LiveSpacesDrawer.tsx) at `density="dock"` — the
// exact same bubble the Live Spaces dropdown renders, one notch larger.
// Six rooms fit where two cards did, each one a full-width click target
// with an explicit join affordance, and the two surfaces can no longer
// drift apart. The art-forward LiveSpaceCard still owns /streams and the
// timeline embeds; the dock is a LIST.
//
// Data + refresh + demo fallback are unchanged from before, and still
// mirror LiveSpacesGrid exactly: /api/streams/live on mount, best-effort
// re-fetch every 20s, and the MOCK_LIVE_SPACES fixture only when the list
// is empty under DEMO_MODE. On the real beta (DEMO_MODE off) an empty
// board renders the honest empty state — never invented rooms.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, RotateCw } from "lucide-react";
import { useLiveRoom } from "@/components/liveroom/LiveRoomController";
import {
  LiveSpaceBubble,
  type LiveSpaceBubbleData,
} from "@/components/launchpad/LiveSpacesDrawer";
import type { LiveSpaceCardData } from "@/components/feed/LiveSpacesGrid";
import { DEMO_MODE } from "@/lib/demoMode";
import { MOCK_LIVE_SPACES } from "@/lib/mock-content";

const REFRESH_MS = 20_000;
const MAX_ROWS = 6;

/** Adapt the live-spaces endpoint's card payload into the shared bubble
 *  shape. The endpoint carries no host badges, so `badges` is left unset
 *  and BadgeRow renders nothing — the row stays honest. */
export function liveSpaceCardToBubble(
  space: LiveSpaceCardData
): LiveSpaceBubbleData {
  const host = space.creator;
  return {
    id: space.id,
    title: space.title,
    hostHandle: host.username,
    hostName: host.displayName ?? null,
    hostUserId: host.id,
    avatarUrl: host.avatarUrl,
    listeners: space.listenerEstimate,
  };
}

/** The presentational list — bubbles at dock density plus the "all live
 *  spaces" footer. Kept prop-driven (no fetching) so the dev design view
 *  at /preview?view=spaces can mount the REAL list with fixture rows. */
export function LiveSpacesBubbleList({
  spaces,
  onJoin,
  showFooter = true,
}: {
  spaces: LiveSpaceBubbleData[];
  onJoin: (data: LiveSpaceBubbleData) => void;
  showFooter?: boolean;
}) {
  if (spaces.length === 0) {
    return (
      <div className="px-3 py-7 text-center">
        <p className="text-[12px] font-bold text-white">Nothing live right now</p>
        <p className="mt-1 text-[11px] text-ink-400">
          Live Spaces show up here the moment someone starts one.
        </p>
      </div>
    );
  }
  return (
    <div className="p-2.5">
      <div className="space-y-1.5">
        {spaces.map((s) => (
          <LiveSpaceBubble
            key={s.id}
            data={s}
            density="dock"
            onJoin={onJoin}
          />
        ))}
      </div>
      {showFooter && (
        <div className="mt-2 flex justify-end px-0.5">
          {/* Green rectangle, not a pill: the app-standard actionable
              treatment (bg-green-500 → green-400 on hover, BLACK label for
              contrast, rounded-lg corners, NO glow/box-shadow). Matches the
              shipped small green buttons elsewhere (e.g. PanelMembershipTab). */}
          <Link
            href="/streams"
            className="inline-flex items-center gap-1 rounded-lg bg-green-500 px-2 py-1 text-[10px] font-extrabold uppercase tracking-wider text-black transition hover:bg-green-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-300 focus-visible:ring-offset-2 focus-visible:ring-offset-ink-950"
          >
            All live spaces
            <ArrowUpRight size={11} />
          </Link>
        </div>
      )}
    </div>
  );
}

export function LiveSpacesModule() {
  const [spaces, setSpaces] = useState<LiveSpaceCardData[] | null>(null);
  const [failed, setFailed] = useState(false);
  const { openRoom } = useLiveRoom();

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

  // Auto-refresh — same 20s cadence as LiveSpacesGrid, and the same
  // document.hidden gate: a backgrounded tab shouldn't hammer the route
  // all night. A skipped tick catches up on visibilitychange.
  useEffect(() => {
    const t = setInterval(() => {
      if (document.hidden) return;
      void load();
    }, REFRESH_MS);
    const onVisible = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  // The canonical join: the dock module opens the room INSIDE the dock
  // column (same call TopBarContext's drawer onJoin makes with
  // surface: "dock").
  const join = useCallback(
    (b: LiveSpaceBubbleData) => {
      openRoom(b.id, {
        surface: "dock",
        meta: {
          title: b.title ?? undefined,
          hostName: b.hostName ?? b.hostHandle,
          hostUsername: b.hostHandle,
          hostUserId: b.hostUserId,
          hostAvatarUrl: b.avatarUrl ?? null,
          listenerCount: b.listeners,
        },
      });
    },
    [openRoom]
  );

  if (spaces === null && failed) {
    return (
      <div className="px-3 py-6 text-center">
        <p className="text-[11px] text-ink-400">
          Couldn&apos;t load live spaces.
        </p>
        {/* Was a white pill (rounded-full bg-white/5 + white/15 border).
            Now the app-standard green rectangle: green-500 fill, black
            label, rounded-lg, no glow. */}
        <button
          type="button"
          onClick={() => void load()}
          className="mt-2 inline-flex items-center gap-1 px-2.5 h-7 rounded-lg bg-green-500 text-[10px] font-extrabold text-black transition hover:bg-green-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-300 focus-visible:ring-offset-2 focus-visible:ring-offset-ink-950"
        >
          <RotateCw size={10} />
          Retry
        </button>
      </div>
    );
  }

  // Skeleton shaped like the bubbles that replace it (avatar tile + two
  // text lines), so the module doesn't jump on first paint.
  if (spaces === null) {
    return (
      <div className="space-y-1.5 p-2.5 animate-pulse" aria-hidden>
        {Array.from({ length: 3 }).map((_, i) => (
          <div
            key={i}
            className="flex items-center gap-3 rounded-xl border border-white/10 bg-ink-950 px-3 py-2.5"
          >
            <div className="h-11 w-11 shrink-0 rounded-[5px] bg-ink-800" />
            <div className="flex-1 space-y-2">
              <div className="h-2.5 w-3/5 rounded-full bg-ink-800" />
              <div className="h-2 w-1/3 rounded-full bg-ink-800" />
            </div>
            {/* Shaped like the LIVE bubble that replaces it — a pill, not
                the old square JOIN chip. */}
            <div className="h-6 w-[62px] shrink-0 rounded-full bg-ink-800" />
          </div>
        ))}
      </div>
    );
  }

  // Design-review fallback (DEMO_MODE only) — identical guard to
  // LiveSpacesGrid so the two surfaces always agree.
  const display = (
    spaces.length > 0 ? spaces : DEMO_MODE ? MOCK_LIVE_SPACES : []
  ).slice(0, MAX_ROWS);

  return (
    <LiveSpacesBubbleList
      spaces={display.map(liveSpaceCardToBubble)}
      onJoin={join}
      showFooter={display.length > 0}
    />
  );
}
