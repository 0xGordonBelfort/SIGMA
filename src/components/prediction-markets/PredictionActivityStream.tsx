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
// Auto-refreshes every 20s via a useEffect interval — same cadence
// as the live-spaces grid polls. A live-update Supabase channel is
// a slice 2F follow-up.

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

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
  /** Optional callback — fires whenever activity reloads. Lets the
   *  parent chart re-render its overlay with the latest markers. */
  onItems?: (items: ActivityItem[]) => void;
}

const POLL_INTERVAL_MS = 20_000;

export function PredictionActivityStream({
  slug,
  onItems,
}: PredictionActivityStreamProps) {
  const [items, setItems] = useState<ActivityItem[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch(
          `/api/prediction-markets/${slug}/activity?limit=20`,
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
        onItems?.(next);
      } catch {
        // Best-effort; silent fail so the UI degrades to its empty
        // state if the endpoint hiccups.
      }
    }
    void load();
    const iv = setInterval(load, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(iv);
    };
  }, [slug, onItems]);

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
                item.side === "YES" ? "text-green-300" : "text-red-300"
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
 *  back to a side-colored monogram disc otherwise. 18px square
 *  matches the activity-stream row height. */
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
        className="h-[18px] w-[18px] shrink-0 rounded-full object-cover bg-ink-900"
      />
    );
  }
  const initial = (username[0] ?? "?").toUpperCase();
  return (
    <span className="h-[18px] w-[18px] shrink-0 rounded-full bg-ink-800 border border-ink-600 inline-flex items-center justify-center text-[10px] font-bold text-ink-200">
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
