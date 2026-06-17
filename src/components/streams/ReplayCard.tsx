"use client";

// ReplayCard — a past-stream card for the "Popular past streams" row. Matches
// the live-card design (same thumbnail + footer + Diamond/Heart reaction row),
// swapping the LIVE pill for a REPLAY/ENDED marker and viewers for a tuned-in
// count. Consumes ReplayCardVM. Uses the app-standard hover lift.
import { memo } from "react";
import Link from "next/link";
import { Disc } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { LiveCardReactions } from "./LiveCardReactions";
import { cssUrl, formatCount } from "@/lib/streams/format";
import type { ReplayCardVM } from "@/lib/streams/liveTypes";

export const ReplayCard = memo(function ReplayCard({
  replay,
  showReactions = true,
}: {
  replay: ReplayCardVM;
  showReactions?: boolean;
}) {
  const hasFile = !!replay.recordingUrl;
  // Hover = lift ONLY — no shadow/bg so the footer stays transparent (see LiveCard).
  return (
    <div className="group min-w-0 transition-transform duration-200 ease-out hover:-translate-y-1.5">
      <Link
        href={replay.recordingUrl ?? `/streams/${replay.id}`}
        target={hasFile ? "_blank" : undefined}
        rel={hasFile ? "noopener noreferrer" : undefined}
        className="block min-w-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black"
      >
        {/* ── Thumbnail (16:9; no hover border — the card only lifts) ── */}
        <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-ink-700 bg-black">
          {replay.backgroundUrl ? (
            <div
              className="absolute inset-0 bg-cover bg-center"
              style={{ backgroundImage: cssUrl(replay.backgroundUrl) }}
            />
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-ink-700 to-ink-900" />
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/25" />

          {/* marker: REPLAY when a recording exists, else ENDED (processing) */}
          <div className="absolute inset-x-0 top-0 z-10 flex items-start p-2.5">
            {hasFile ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-white/20 bg-black/65 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-white backdrop-blur-md">
                <Disc size={10} />
                Replay
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-ink-500 bg-ink-700/85 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-ink-200 backdrop-blur-md">
                <span className="h-1 w-1 rounded-full bg-ink-400" />
                Ended
              </span>
            )}
          </div>

          {/* tuned-in count, bottom-left (mirrors the live "X viewers" bubble) */}
          {replay.tunedInTotal !== null && (
            <div className="absolute inset-x-0 bottom-0 z-10 flex items-end p-2.5">
              <span className="inline-flex items-center rounded-md bg-black/65 px-2 py-0.5 text-[11px] font-bold tabular-nums text-white backdrop-blur-md">
                {formatCount(replay.tunedInTotal)} tuned in
              </span>
            </div>
          )}
        </div>

        {/* ── Footer: host avatar + title + @handle ── */}
        <div className="mt-2.5 flex items-center gap-2.5 px-0.5 min-w-0">
          <Avatar
            src={replay.host.avatarUrl}
            alt={replay.host.displayName ?? replay.host.username}
            size={40}
            className="shrink-0 ring-1 ring-ink-700"
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13.5px] font-bold leading-tight text-white">
              {replay.title}
            </div>
            <div className="mt-0.5 flex min-w-0 items-center text-[12px] font-medium leading-tight text-ink-200">
              <span className="truncate">@{replay.host.username}</span>
              {replay.host.badges?.length ? (
                <BadgeRow badges={replay.host.badges} size={13} max={2} />
              ) : null}
            </div>
          </div>
        </div>
      </Link>

      {/* ── Diamond (left) + Heart (right) reactions ── */}
      {showReactions && (
        <LiveCardReactions
          streamId={replay.id}
          heartCount={replay.heartCount}
          diamondCount={replay.diamondCount}
          className="mt-2 px-0.5"
        />
      )}
    </div>
  );
});
