"use client";

// Unified, token-aware live card for the redesigned /streams page.
//
// Thumbnail: VIDEO streams hover-to-play their live feed (muted, with a sound
// toggle — HoverPlayVideo); AUDIO streams show the uploaded cover graphic. Token
// cards blend a green price sparkline along the bottom; on hover it expands to a
// full overlay UNLESS the card plays a video (then the video takes over).
// Overlays: LIVE pill (top-left), market cap (top-right, token-live), viewers
// (bottom-left).
//
// Click destination — the canonical live room (LaunchDetailModal), opened via
// the onOpen callback into the correct default view computed upstream
// (streamToLaunch/initialModeFor): token + Show-Trading-View-by-default →
// Trading View; otherwise a VIDEO stream → Full Video, an AUDIO stream → Voice
// Chat. A stretched <button> covers the thumbnail + footer; the sound toggle +
// the reaction row stay independently clickable above/outside it.
//
// Hover = lift ONLY (translate, no shadow/bg) so the footer blends with the page.
import { memo, useRef } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { LivePill } from "./LivePill";
import { CardTokenChart } from "./CardTokenChart";
import { LiveCardReactions } from "./LiveCardReactions";
import { HoverPlayVideo, type HoverPlayVideoHandle } from "./HoverPlayVideo";
import { LiveCardMenu } from "./LiveCardMenu";
import { useInView } from "./useInView";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { cssUrl, formatCompactUsd, formatCount } from "@/lib/streams/format";
import { cn } from "@/lib/utils";
import type { LiveStreamCardVM } from "@/lib/streams/liveTypes";

export const LiveCard = memo(function LiveCard({
  stream,
  showReactions = true,
  onOpen,
}: {
  stream: LiveStreamCardVM;
  /** Render the Diamond + Heart reaction row. Default on; the real page can
   *  suppress it on surfaces where hearting shouldn't earn rewards. */
  showReactions?: boolean;
  /** Opens the live room for this stream (the canonical LaunchDetailModal). */
  onOpen?: (s: LiveStreamCardVM) => void;
}) {
  const { token } = stream;
  // Hover-play is driven imperatively (no React state) so hovering a card never
  // re-renders its subtree — the parent just calls play()/pause() on the video.
  const videoRef = useRef<HoverPlayVideoHandle>(null);
  // Defer the token-chart fetch until the card nears the viewport, so a long
  // board doesn't fire one /api/launchpad/[mint]/chart request per off-screen
  // card on hydration. The hero chart is always on-screen, so it stays ungated.
  const [thumbRef, chartInView] = useInView<HTMLDivElement>();

  const showMcap = token?.marketCapUsd != null;
  const hasToken = token != null;
  const avatarSrc =
    hasToken && token.imageUrl
      ? token.imageUrl
      : stream.host.avatarUrl ?? stream.backgroundUrl ?? null;
  const avatarAlt = hasToken
    ? token.name
    : stream.host.displayName ?? stream.host.username;

  const hasVideo = stream.mode === "VIDEO" && !!stream.videoUrl;
  // Resting thumbnail: a real video FRAME for VIDEO (thumbnailUrl), else the
  // uploaded cover graphic — consistent with the hero/strip + replay cards.
  const posterUrl = stream.thumbnailUrl ?? stream.backgroundUrl;

  // Only used to flavor the click target's aria-label; the actual default view
  // (Trading View vs Video/Voice) is decided upstream by initialModeFor.
  const isToken = stream.isTokenLive && !!token?.mint;

  // Live host treatment gate. The VM's `isLive` is undefined/true for a real
  // broadcast and explicitly false only when a RECORDED item is surfaced through
  // a live card (the same predicate LiveHero uses for its LIVE vs REPLAY badge).
  // A green pulse on a finished stream would be a lie, so it's gated here and
  // the card falls back to the original neutral ink ring.
  const isLiveNow = stream.isLive !== false;

  return (
    <div
      className="group min-w-0 transition-transform duration-200 ease-out hover:-translate-y-1.5"
      onMouseEnter={() => videoRef.current?.play()}
      onMouseLeave={() => videoRef.current?.pause()}
    >
      {/* Clickable region: thumbnail + footer. Reactions live outside it so they
          stay independently clickable. */}
      <div className="relative">
        {/* ── Thumbnail (16:9) ── */}
        <div
          ref={thumbRef}
          className="relative aspect-video w-full overflow-hidden rounded-xl border border-ink-700 bg-black"
        >
          {/* Media: hover-to-play live video → cover graphic → gradient */}
          {hasVideo ? (
            <HoverPlayVideo
              ref={videoRef}
              src={stream.videoUrl!}
              poster={posterUrl}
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

          {/* Token price sparkline. Video cards keep only the small rest sparkline
              (no hover-expand) so the playing video isn't overlaid. Gated on
              chartInView so off-screen cards don't fetch chart data on load. */}
          {token?.mint && chartInView && (
            <CardTokenChart mint={token.mint} expandOnHover={!hasVideo} />
          )}

          {/* top row: LIVE (L) + market cap (R). pointer-events-none so clicks fall
              through to the card link; z-20 keeps them above the chart. The
              pill is gated on isLiveNow for the same reason the host ring is:
              a LIVE badge on a recording is a lie. */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-2 p-2.5">
            {isLiveNow && <LivePill />}
            {showMcap && (
              // ml-auto holds the chip right when there is no pill beside it.
              <span className="ml-auto inline-flex items-center rounded-md bg-gradient-to-b from-black/85 to-black/55 px-1.5 py-0.5 text-[11px] font-extrabold tabular-nums text-white backdrop-blur-md">
                {formatCompactUsd(token.marketCapUsd!)}
              </span>
            )}
          </div>

          {/* bottom-left: "X viewers" bubble */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-end justify-between gap-2 p-2.5">
            <span className="inline-flex items-center rounded-md bg-black/65 px-2 py-0.5 text-[11px] font-bold tabular-nums text-white backdrop-blur-md">
              {formatCount(stream.viewerCount)} viewers
            </span>
          </div>
        </div>

        {/* ── Footer: graphic + title + @handle (+ badges) + ⋯ menu ── */}
        <div className="mt-2.5 flex items-center gap-2.5 px-0.5 min-w-0">
          {/* Live host — green ring + the SHARED green pulse primitive
              (.sigma-live-pulse-green, globals.css), the same signal the Live
              Spaces drawer/grid avatars carry. Halo on the WRAPPER, ring on the
              Avatar: `ring-*` and the pulse are both box-shadow, so on one
              element the keyframes would win and erase the ring. */}
          <span
            className={cn(
              "inline-flex shrink-0 rounded-lg",
              isLiveNow && "sigma-live-pulse-green"
            )}
          >
            <Avatar
              src={avatarSrc}
              alt={avatarAlt}
              size={40}
              className={
                isLiveNow ? "ring-1 ring-green-400/80" : "ring-1 ring-ink-700"
              }
            />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13.5px] font-bold leading-tight text-white">
              {stream.title}
            </div>
            <div className="mt-0.5 flex min-w-0 items-center text-[12px] font-medium leading-tight text-ink-200">
              <span className="truncate">@{stream.host.username}</span>
              {stream.host.badges?.length ? (
                <BadgeRow badges={stream.host.badges} size={13} max={2} />
              ) : null}
              {token && (
                <span className="ml-1 shrink-0 text-ink-400">· ${token.ticker}</span>
              )}
            </div>
          </div>
          {/* ⋯ menu — relative z-20 keeps the trigger above the stretched card
              link so it's independently clickable. */}
          <div className="relative z-20 shrink-0">
            <LiveCardMenu stream={stream} />
          </div>
        </div>

        {/* Stretched click target over thumbnail + footer (z-10). Opens the
            live room modal. The sound toggle (z-30) + ⋯ menu (z-20) sit above it
            and stay independently clickable. */}
        <button
          type="button"
          onClick={() => onOpen?.(stream)}
          aria-label={
            isToken
              ? `${stream.title} — live trading room`
              : `Open ${stream.title}`
          }
          className="absolute inset-0 z-10 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black"
        />
      </div>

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
});
