// ClipCard — a clip card for the "Trending clips" row. Uses the SAME landscape
// (16:9) live-card style (thumbnail + footer + hover lift), not a tall portrait
// clip, so every row on the page shares one card shape. Shows a play affordance
// + view count instead of the live overlays. Consumes the neutral ClipCardVM.
import { Play } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { cssUrl, formatCount } from "@/lib/streams/format";
import type { ClipCardVM } from "@/lib/streams/liveTypes";

export function ClipCard({ clip }: { clip: ClipCardVM }) {
  const authorName = clip.author.displayName ?? clip.author.username;
  return (
    <div className="group min-w-0 transition-all duration-200 ease-out hover:-translate-y-1.5 hover:shadow-[0_22px_44px_-18px_rgba(0,0,0,0.72)]">
      <button
        type="button"
        aria-label={`Play clip: ${clip.title}`}
        className="block w-full rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black"
      >
        {/* ── Thumbnail (16:9) ── */}
        <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-ink-700 bg-black">
          {clip.thumbnailUrl ? (
            <div
              className="absolute inset-0 bg-cover bg-center"
              style={{ backgroundImage: cssUrl(clip.thumbnailUrl) }}
            />
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-ink-700 to-ink-900" />
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/25" />

          {/* play affordance */}
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/30 bg-black/55 text-white backdrop-blur transition group-hover:bg-black/80">
              <Play size={16} fill="currentColor" />
            </span>
          </span>

          {/* views, bottom-left */}
          <span className="absolute bottom-2.5 left-2.5 z-10 inline-flex items-center rounded-md bg-black/65 px-2 py-0.5 text-[11px] font-bold tabular-nums text-white backdrop-blur-md">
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
            <div className="mt-0.5 truncate text-[12px] font-medium leading-tight text-ink-200">
              @{clip.author.username}
            </div>
          </div>
        </div>
      </button>
    </div>
  );
}
