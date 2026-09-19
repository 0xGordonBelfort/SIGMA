// ⚠️ DEAD CODE — NOT MOUNTED ANYWHERE (verified 2026-07-27: no importer).
// Kept because it is a working reference implementation of the bet:created
// feed. If you revive it, note it shares the `prediction-market:<slug>`
// topic with MarketEngagementRow and supabase hands BOTH the same channel
// instance — it already routes through the refcounted bus in
// src/lib/prediction-markets/marketChannelBus.ts, so keep it that way or a
// single unmount will kill realtime for every engagement row on the page.

"use client";

// PredictionActivityStream — bet-derived comments feed below the
// chart in the right-rail detail mode. Each row reads as a comment-
// style entry: "@cameron bet $5K YES at 41% · 2m ago" with the
// user's PFP on the left and a side-colored chip after the handle.
//
// Comments are NOT a separate data type yet — they're derived from
// PredictionBet rows. First-class user comments (text body, threading,
// likes) is a Phase 5+ feature.
//
// Live updates now arrive via a Supabase Realtime channel
// (`prediction-market:${slug}`). The bet route broadcasts a
// `bet:created` event after every successful AMM write, so the
// activity stream + the chart-marker overlay update in <1s
// instead of waiting on a poll cadence. Initial state is still
// hydrated via the same /activity endpoint so a cold mount has
// content immediately; the subscription handles every update
// from there.

import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { subscribeMarketChannel } from "@/lib/prediction-markets/marketChannelBus";
import { createClient } from "@/lib/supabase/client";

interface ActivityItem {
  betId: string;
  createdAt: string;
  user: {
    userId: string;
    username: string;
    avatarUrl: string | null;
  };
  outcomeId: string;
  outcomeLabel: string;
  side: "YES" | "NO";
  stakeUsdc: string;
  priceAtBet: string;
  shares: string;
}

export interface PredictionActivityStreamProps {
  slug: string;
  /** Optional callback — fires whenever activity changes (initial
   *  fetch + every realtime broadcast). Lets the parent chart
   *  re-render its overlay with the latest markers. */
  onItems?: (items: ActivityItem[]) => void;
}

const MAX_ITEMS = 20;

export function PredictionActivityStream({
  slug,
  onItems,
}: PredictionActivityStreamProps) {
  const [items, setItems] = useState<ActivityItem[] | null>(null);

  // Stash onItems in a ref so the realtime subscription effect
  // doesn't tear down + recreate when the parent passes a new
  // closure on each render. Subscription only depends on `slug`.
  const onItemsRef = useRef(onItems);
  useEffect(() => {
    onItemsRef.current = onItems;
  }, [onItems]);

  // Initial fetch — cold mount needs content immediately.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/prediction-markets/${slug}/activity?limit=${MAX_ITEMS}`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          ok?: boolean;
          activity?: ActivityItem[];
        };
        if (cancelled) return;
        const next = data.activity ?? [];
        setItems(next);
        onItemsRef.current?.(next);
      } catch {
        // Best-effort; silent fail so the UI degrades to its empty
        // state if the endpoint hiccups.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [slug]);

  // Realtime subscription — replaces the prior 20s poll.
  const supabase = useMemo(() => createClient(), []);
  useEffect(() => {
    // Shared refcounted channel — this topic is also used by
    // MarketEngagementRow, and supabase hands both the SAME instance, so a
    // direct removeChannel here would kill their realtime too.
    return subscribeMarketChannel(supabase, slug, "bet:created", (payload) => {
      const next = payload as ActivityItem;
      if (!next || typeof next !== "object" || !next.betId) return;
      setItems((prev) => {
        const base = prev ?? [];
        // Dedup — if the initial fetch raced ahead of the
        // broadcast and already included this bet, no-op.
        if (base.some((p) => p.betId === next.betId)) return base;
        const updated = [next, ...base].slice(0, MAX_ITEMS);
        // Fire the parent callback off the latest list so the
        // chart-marker overlay re-renders in the same tick.
        onItemsRef.current?.(updated);
        return updated;
      });
    });
  }, [slug, supabase]);

  if (items === null) {
    // First-load skeleton — three thin rows so the layout doesn't
    // jump when items land.
    return (
      <div className="space-y-1.5">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="h-6 rounded-md bg-ink-900/40 animate-pulse"
          />
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <p className="text-[11px] text-ink-500 italic px-2 py-3 text-center">
        No bets yet — be the first to leave a trace.
      </p>
    );
  }

  return (
    <ul className="space-y-1 max-h-[180px] overflow-y-auto pr-1">
      {items.map((item) => (
        <li
          key={item.betId}
          className="flex items-center gap-2 px-2 py-1 rounded-md hover:bg-white/5 transition"
        >
          <AvatarStub
            username={item.user.username}
            avatarUrl={item.user.avatarUrl}
          />
          <span className="flex-1 min-w-0 text-[11px] text-ink-200 truncate">
            <span className="font-bold text-white">@{item.user.username}</span>
            <span className="text-ink-400"> bet </span>
            <span
              className={cn(
                "font-bold tabular-nums",
                item.side === "YES" ? "text-blue-300" : "text-orange-300"
              )}
            >
              {formatUsdc(item.stakeUsdc)}
            </span>
            <span className="text-ink-400"> {item.side} at </span>
            <span className="font-bold text-white tabular-nums">
              {pct(item.priceAtBet)}%
            </span>
          </span>
          <span className="text-[10px] text-ink-500 tabular-nums whitespace-nowrap">
            {formatRelative(item.createdAt)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Tiny avatar — uses the existing imageUrl when present, falls
 *  back to a side-colored monogram tile otherwise. 27px (+50%
 *  over the 18px original). Square with rounded corners + blue
 *  ring matching the chart palette primary, consistent across
 *  every prediction-markets surface. */
function AvatarStub({
  username,
  avatarUrl,
}: {
  username: string;
  avatarUrl: string | null;
}) {
  if (avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatarUrl}
        alt=""
        aria-hidden
        loading="lazy"
        decoding="async"
        className="h-[27px] w-[27px] shrink-0 rounded-md object-cover bg-ink-900 ring-1 ring-blue-400/70"
      />
    );
  }
  const initial = (username[0] ?? "?").toUpperCase();
  return (
    <span className="h-[27px] w-[27px] shrink-0 rounded-md bg-ink-800 inline-flex items-center justify-center text-[12px] font-bold text-ink-200 ring-1 ring-blue-400/70">
      {initial}
    </span>
  );
}

function formatUsdc(value: string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

function pct(price: string): number {
  const n = Number(price);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.max(0, Math.min(1, n)) * 100);
}

function formatRelative(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "—";
  const diff = Date.now() - t;
  if (diff < 60_000) return "now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${Math.floor(diff / 86_400_000)}d`;
}
