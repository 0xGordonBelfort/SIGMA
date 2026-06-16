"use client";

// Unified, token-aware live card for the redesigned /streams page.
//
// Thumbnail: VIDEO streams play their live feed (when a playback URL exists),
// AUDIO streams show the uploaded cover graphic. Token cards blend a green price
// sparkline along the bottom that expands to a full overlay on hover
// (CardTokenChart). Overlays: solid LIVE pill (top-left), market cap (top-right,
// token-live), viewers count (bottom-left).
//
// Below the thumbnail: a graphic + title + @handle.
//   • graphic = the TOKEN'S image when the stream has a token, else the creator's
//     profile picture (falling back to the uploaded cover).
//   • For token streams the token graphic IS the indicator — no ticker text.
//
// Then a Diamond (left) + Heart (right) reaction row. The whole card uses the
// app-standard hover lift. Consumes the LiveStreamCardVM.
import Link from "next/link";
import { Avatar } from "@/components/ui/Avatar";
import { LivePill } from "./LivePill";
import { CardTokenChart } from "./CardTokenChart";
import { LiveCardReactions } from "./LiveCardReactions";
import { cssUrl, formatCompactUsd, formatCount } from "@/lib/streams/format";
import type { LiveStreamCardVM } from "@/lib/streams/liveTypes";

export function LiveCard({
  stream,
  showReactions = true,
}: {
  stream: LiveStreamCardVM;
  /** Render the Diamond + Heart reaction row. Default on; the real page can
   *  suppress it on surfaces where hearting shouldn't earn rewards. */
  showReactions?: boolean;
}) {
  const { token } = stream;
  const showMcap = token?.marketCapUsd != null;

  const hasToken = token != null;
  const avatarSrc =
    hasToken && token.imageUrl
      ? token.imageUrl
      : stream.host.avatarUrl ?? stream.backgroundUrl ?? null;
  const avatarAlt = hasToken
    ? token.name
    : stream.host.displayName ?? stream.host.username;

  const playVideo = stream.mode === "VIDEO" && !!stream.videoUrl;

  return (
    <div className="group min-w-0 transition-all duration-200 ease-out hover:-translate-y-1.5 hover:shadow-[0_22px_44px_-18px_rgba(0,0,0,0.72)]">
      <Link
        href={`/streams/${stream.id}`}
        className="block min-w-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black"
      >
        {/* ── Thumbnail (16:9; no hover border — the card only lifts) ── */}
        <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-ink-700 bg-black">
          {/* Media: live video → cover graphic → gradient */}
          {playVideo ? (
            // PERF: gate playback with an IntersectionObserver before wiring a
            // real videoUrl source. Decorative — aria-hidden.
            <video
              src={stream.videoUrl}
              poster={stream.backgroundUrl ?? undefined}
              autoPlay
              muted
              loop
              playsInline
              preload="metadata"
              aria-hidden
              className="absolute inset-0 h-full w-full object-cover"
            />
          ) : stream.backgroundUrl ? (
            <div
              className="absolute inset-0 bg-cover bg-center"
              style={{ backgroundImage: cssUrl(stream.backgroundUrl) }}
            />
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-ink-700 to-ink-900" />
          )}
          {/* legibility scrim for the corner chips */}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/25" />

          {/* Token price sparkline (rest = bottom strip, hover = full overlay) */}
          {token?.mint && <CardTokenChart mint={token.mint} />}

          {/* top row: LIVE (L) + market cap (R, token-live only) */}
          <div className="absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-2 p-2.5">
            <LivePill />
            {showMcap && (
              <span
                className="inline-flex items-center rounded-md border border-green-400/30 bg-gradient-to-b from-black/85 to-black/55 px-1.5 py-0.5 text-[11px] font-extrabold tabular-nums text-green-300 backdrop-blur-md"
                title={`Market cap ${formatCompactUsd(token.marketCapUsd!)}`}
              >
                {formatCompactUsd(token.marketCapUsd!)}
              </span>
            )}
          </div>

          {/* bottom-left: "X viewers" bubble */}
          <div className="absolute inset-x-0 bottom-0 z-10 flex items-end justify-between gap-2 p-2.5">
            <span className="inline-flex items-center rounded-md bg-black/65 px-2 py-0.5 text-[11px] font-bold tabular-nums text-white backdrop-blur-md">
              {formatCount(stream.viewerCount)} viewers
            </span>
          </div>
        </div>

        {/* ── Footer: graphic + title + @handle ── */}
        <div className="mt-2.5 flex items-center gap-2.5 px-0.5 min-w-0">
          <Avatar
            src={avatarSrc}
            alt={avatarAlt}
            size={40}
            className="shrink-0 ring-1 ring-ink-700"
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13.5px] font-bold leading-tight text-white">
              {stream.title}
            </div>
            <div className="mt-0.5 truncate text-[12px] font-medium leading-tight text-ink-200">
              @{stream.host.username}
              {token && <span className="text-ink-400"> · ${token.ticker}</span>}
            </div>
          </div>
        </div>
      </Link>

      {/* ── Diamond (left) + Heart (right) reactions ── */}
      {showReactions && (
        <LiveCardReactions
          streamId={stream.id}
          heartCount={stream.heartCount}
          diamondCount={stream.diamondCount}
          className="mt-2 px-0.5"
        />
      )}
    </div>
  );
}
