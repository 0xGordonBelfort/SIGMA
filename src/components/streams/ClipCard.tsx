"use client";

// ClipCard — a clip card for the "Trending clips" row. Uses the SAME landscape
// (16:9) live-card style (thumbnail + footer + hover lift), not a tall portrait
// clip, so every row on the page shares one card shape. Hover-to-play: when the
// clip has a playback URL it plays muted on hover with a sound toggle
// (HoverPlayVideo); otherwise it shows the poster + a play affordance. Consumes
// the neutral ClipCardVM.
import { memo, useRef } from "react";
import { Play } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { HoverPlayVideo, type HoverPlayVideoHandle } from "./HoverPlayVideo";
import { cssUrl, formatCount } from "@/lib/streams/format";
import type { ClipCardVM } from "@/lib/streams/liveTypes";

export const ClipCard = memo(function ClipCard({ clip }: { clip: ClipCardVM }) {
  const authorName = clip.author.displayName ?? clip.author.username;
  // Hover-play driven imperatively (no React state) — see LiveCard / HoverPlayVideo.
  const videoRef = useRef<HoverPlayVideoHandle>(null);
  const hasVideo = !!clip.videoUrl;

  // Hover = lift ONLY — no shadow/bg so the footer stays transparent (see LiveCard).
  return (
    <div
      className="group min-w-0 transition-transform duration-200 ease-out hover:-translate-y-1.5"
      onMouseEnter={() => videoRef.current?.play()}
      onMouseLeave={() => videoRef.current?.pause()}
    >
      {/* ── Thumbnail (16:9) — hover-to-play ── */}
      <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-ink-700 bg-black">
        {hasVideo ? (
          <HoverPlayVideo
            ref={videoRef}
            src={clip.videoUrl!}
            poster={clip.thumbnailUrl}
          />
        ) : clip.thumbnailUrl ? (
          <div
            className="absolute inset-0 bg-cover bg-center"
            style={{ backgroundImage: cssUrl(clip.thumbnailUrl) }}
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-ink-700 to-ink-900" />
        )}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/25" />

        {/* play affordance (rest only — fades out as the preview plays on hover) */}
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center transition-opacity duration-200 group-hover:opacity-0">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/30 bg-black/55 text-white backdrop-blur">
            <Play size={16} fill="currentColor" />
          </span>
        </span>

        {/* views, bottom-left */}
        <span className="absolute bottom-2.5 left-2.5 z-20 inline-flex items-center rounded-md bg-black/65 px-2 py-0.5 text-[11px] font-bold tabular-nums text-white backdrop-blur-md">
          {formatCount(clip.views)} views
        </span>
      </div>

      {/* ── Footer: avatar + title + @author ── */}
      <div className="mt-2.5 flex items-center gap-2.5 px-0.5 min-w-0">
        <Avatar
          src={clip.author.avatarUrl}
          alt={authorName}
          size={40}
          className="shrink-0 ring-1 ring-ink-700"
        />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13.5px] font-bold leading-tight text-white">
            {clip.title}
          </div>
          <div className="mt-0.5 flex min-w-0 items-center text-[12px] font-medium leading-tight text-ink-200">
            <span className="truncate">@{clip.author.username}</span>
            {clip.author.badges?.length ? (
              <BadgeRow badges={clip.author.badges} size={13} max={2} />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
});
