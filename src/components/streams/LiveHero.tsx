// LiveHero — the single large featured-live banner at the top of the redesigned
// /streams page (Pump.fun-style). It showcases ONE featured live at a time and
// can cycle through a small featured set via the arrows + the thumbnail strip
// below it (one banner, not a stack of heroes).
//
//   • Full-bleed BLURRED copy of the active stream's image as the backdrop, with
//     a single left-darkening scrim for legibility (kept clean / uncluttered).
//   • LEFT column: LIVE badge + viewer count + (token lives) an icon-only green
//     token pill; the big title; then a compact creator row — square avatar +
//     name + small market-cap pill + inline green chart, with $TICKER beneath.
//   • RIGHT column: a CLEAN (non-blurred) framed copy of the same image (or the
//     host PFP when there's no thumbnail).
//   • Token chart is REAL (useTokenChart) via HeroTokenChart, mounted only for
//     token-live items.
//
// Reuses the existing design vocabulary (LiveBadge, square Avatar, ink palette,
// green accents). Content-area component — it lives to the RIGHT of the frozen
// left nav and never spans under it.
"use client";

import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Coins, Disc, VolumeX } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { LivePill } from "./LivePill";
import { HeroTokenChart } from "./HeroTokenChart";
import { HlsVideo } from "./HlsVideo";
import { HoverPlayVideo, type HoverPlayVideoHandle } from "./HoverPlayVideo";
import { cssUrl, formatCompactUsd, formatCount } from "@/lib/streams/format";
import { cn } from "@/lib/utils";
import type { LiveStreamCardVM } from "@/lib/streams/liveTypes";

export function LiveHero({
  items = [],
  onOpen,
}: {
  items?: LiveStreamCardVM[];
  /** Opens the live room for the active (featured) stream. */
  onOpen?: (s: LiveStreamCardVM) => void;
}) {
  const [index, setIndex] = useState(0);
  if (!items.length) return null;

  const safeIndex = Math.min(index, items.length - 1);
  const active = items[safeIndex];
  const { token, isTokenLive, host } = active;
  const hostName = host.displayName ?? host.username;
  // Resting still: a real video FRAME for VIDEO (thumbnailUrl), else the graphic.
  const activeThumb = active.thumbnailUrl ?? active.backgroundUrl;
  const showMcap = isTokenLive && token?.marketCapUsd != null;
  const multi = items.length > 1;
  const go = (n: number) =>
    setIndex(((n % items.length) + items.length) % items.length);

  return (
    <div className="space-y-3">
      <section className="relative overflow-hidden rounded-3xl border border-ink-800 bg-black">
        {/* ── Blurred backdrop ──
            VIDEO spaces show a blurred copy of the ACTUAL live video (not the
            uploaded graphic) — a soft, ambient wash behind the clean framed player
            on the right. AUDIO spaces (or a video with no live URL yet) fall back
            to the uploaded cover graphic, then a gradient. */}
        {active.mode === "VIDEO" && active.videoUrl ? (
          <HlsVideo
            aria-hidden
            src={active.videoUrl}
            // Show the still frame while the video warms up so there's never a black flash.
            poster={activeThumb ?? undefined}
            autoPlay
            muted
            loop
            playsInline
            className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover blur-2xl"
          />
        ) : active.backgroundUrl ? (
          <div
            aria-hidden
            // Light blur (Pump.fun-style — clearly the same image) + slight zoom to
            // hide edges.
            className="absolute inset-0 scale-105 bg-cover bg-center blur-sm"
            style={{ backgroundImage: cssUrl(active.backgroundUrl) }}
          />
        ) : (
          <div
            aria-hidden
            className="absolute inset-0 bg-gradient-to-br from-ink-700 to-ink-950"
          />
        )}
        {/* Single light scrim — just enough left-darkening for the white title (which
            also carries its own drop-shadow), fading to clear so the backdrop stays
            bright + recognizable and the dark corner pills read against it. */}
        <div
          aria-hidden
          className="absolute inset-0 bg-gradient-to-r from-black/70 via-black/25 to-transparent"
        />

        {/* ── Content ── */}
        <div className="relative z-10 grid h-[300px] grid-cols-1 items-center gap-8 px-8 py-6 sm:h-[360px] lg:h-[440px] lg:grid-cols-[minmax(0,0.82fr)_minmax(0,1.18fr)] lg:gap-12 lg:px-16">
          {/* LEFT — identity + stats (compact vertical rhythm, Pump.fun-style) */}
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex items-center gap-2.5">
              {active.isLive === false ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-white/20 bg-black/65 px-2.5 py-1 text-xs font-extrabold uppercase tracking-wide text-white backdrop-blur-md">
                  <Disc size={13} />
                  Replay
                </span>
              ) : (
                <LivePill size="md" />
              )}
              {active.isLive !== false && (
                <span className="inline-flex items-center rounded-md bg-black/65 px-2.5 py-1 text-xs font-bold tabular-nums text-white backdrop-blur-md">
                  {formatCount(active.viewerCount)} viewers
                </span>
              )}
              {isTokenLive && (
                <span
                  className="inline-flex items-center rounded-full border border-green-400/50 bg-green-500/15 p-1 text-green-300 backdrop-blur-md"
                  title="Token live"
                  aria-label="Token live"
                >
                  <Coins size={13} strokeWidth={2.5} />
                </span>
              )}
            </div>

            <h1 className="line-clamp-2 text-2xl font-extrabold leading-[1.05] text-white drop-shadow-[0_2px_14px_rgba(0,0,0,0.7)] lg:text-4xl">
              {active.title}
            </h1>

            <div className="flex items-center gap-2.5">
              {/* Live host — green ring + the SHARED green pulse primitive
                  (.sigma-live-pulse-green, globals.css), the same signal the
                  Live Spaces drawer/grid avatars carry. Halo on the WRAPPER,
                  ring on the Avatar: `ring-*` and the pulse are both box-shadow,
                  so on one element the keyframes would win and erase the ring.
                  Gated on the SAME predicate as the LIVE/REPLAY badge above — a
                  replay in the featured set keeps the neutral white ring, since
                  a green pulse on a finished stream would be a lie. */}
              <span
                className={cn(
                  "inline-flex shrink-0 rounded-lg",
                  active.isLive !== false && "sigma-live-pulse-green"
                )}
              >
                <Avatar
                  src={host.avatarUrl}
                  alt={host.username}
                  size={44}
                  className={
                    active.isLive !== false
                      ? "ring-2 ring-green-400/80"
                      : "ring-2 ring-white/15"
                  }
                />
              </span>
              <div className="flex min-w-0 flex-col gap-0.5">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span className="truncate text-base font-bold text-white lg:text-lg">
                    {hostName}
                  </span>
                  {showMcap && (
                    <span className="inline-flex items-center rounded-md bg-black/65 px-2 py-0.5 text-xs font-extrabold tabular-nums text-white backdrop-blur-md">
                      {formatCompactUsd(token!.marketCapUsd!)}
                    </span>
                  )}
                  {isTokenLive && token?.mint && (
                    <HeroTokenChart mint={token.mint} className="h-7 w-[96px]" />
                  )}
                </div>
                {isTokenLive && token && (
                  <span className="text-sm font-semibold uppercase tracking-wide text-ink-400">
                    ${token.ticker}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* RIGHT — clean (non-blurred) LIVE video / image / PFP. Centered and
              max-width-capped so the 16:9 frame always fits inside the fixed-height
              hero with cushion (never cut off at the bottom on wide screens). The
              grid's lg:px-16 keeps it inset from the cycle arrows. */}
          <div className="hidden lg:flex lg:items-center lg:justify-center">
            <div className="relative aspect-video w-full max-w-[680px] overflow-hidden rounded-2xl bg-ink-900 shadow-[0_24px_70px_-20px_rgba(0,0,0,0.85)] ring-1 ring-white/10">
              {active.mode === "VIDEO" && active.videoUrl ? (
                <HlsVideo
                  // Plays an HLS (.m3u8) egress preview via hls.js where needed,
                  // and a plain .mp4 (demo) natively — one element, src-managed.
                  src={active.videoUrl}
                  poster={activeThumb ?? undefined}
                  autoPlay
                  muted
                  loop
                  playsInline
                  preload="metadata"
                  aria-hidden
                  className="absolute inset-0 h-full w-full object-cover"
                />
              ) : active.backgroundUrl ? (
                <div
                  className="absolute inset-0 bg-cover bg-center"
                  style={{ backgroundImage: cssUrl(active.backgroundUrl) }}
                />
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-gradient-to-br from-ink-700 to-ink-900">
                  <Avatar src={host.avatarUrl} alt={host.username} size={104} />
                  <span className="text-lg font-bold text-white">{hostName}</span>
                </div>
              )}
              {active.mode === "VIDEO" && active.videoUrl && (
                <span className="absolute bottom-3 right-3 grid h-8 w-8 place-items-center rounded-full bg-black/55 text-white ring-1 ring-white/15 backdrop-blur-md">
                  <VolumeX size={15} />
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Click-to-enter — a stretched target over the hero that opens the
            active stream's room. z-[15] sits above the content (z-10) but below
            the cycle arrows (z-20), so the arrows stay independently clickable. */}
        {onOpen && (
          <button
            type="button"
            onClick={() => onOpen(active)}
            aria-label={`Open ${active.title}`}
            className="absolute inset-0 z-[15] rounded-3xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
          />
        )}

        {/* ── Cycle arrows ── */}
        {multi && (
          <>
            <button
              type="button"
              onClick={() => go(safeIndex - 1)}
              aria-label="Previous featured live"
              className="absolute left-3 top-1/2 z-20 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white ring-1 ring-white/15 backdrop-blur-md transition hover:bg-black/80"
            >
              <ChevronLeft size={20} />
            </button>
            <button
              type="button"
              onClick={() => go(safeIndex + 1)}
              aria-label="Next featured live"
              className="absolute right-3 top-1/2 z-20 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white ring-1 ring-white/15 backdrop-blur-md transition hover:bg-black/80"
            >
              <ChevronRight size={20} />
            </button>
          </>
        )}
      </section>

      {/* ── Featured thumbnail strip (hero selector) — centered. Just the
          thumbnail + LIVE pill; no info below it (matches the reference). ── */}
      {multi && (
        <div className="flex flex-wrap justify-center gap-3">
          {items.map((it, i) => (
            <HeroStripThumb
              key={it.id}
              item={it}
              active={i === safeIndex}
              onSelect={() => setIndex(i)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** One thumbnail in the hero's selector strip. Click selects it as the hero;
 *  hovering hover-plays its video (the recording for replays) so the strip
 *  previews real footage, not just a static frame. */
function HeroStripThumb({
  item,
  active,
  onSelect,
}: {
  item: LiveStreamCardVM;
  active: boolean;
  onSelect: () => void;
}) {
  const videoRef = useRef<HoverPlayVideoHandle>(null);
  // VIDEO → a real frame (thumbnailUrl); AUDIO → the cover graphic.
  const thumb = item.thumbnailUrl ?? item.backgroundUrl;
  const hasVideo = item.mode === "VIDEO" && !!item.videoUrl;
  return (
    <button
      type="button"
      onClick={onSelect}
      onMouseEnter={() => videoRef.current?.play()}
      onMouseLeave={() => videoRef.current?.pause()}
      aria-label={`Feature ${item.title}`}
      aria-current={active ? "true" : undefined}
      className={cn(
        "group relative aspect-video w-[160px] shrink-0 overflow-hidden rounded-lg bg-ink-900 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black",
        active
          ? "ring-2 ring-white"
          : "opacity-60 ring-1 ring-ink-700 hover:opacity-100"
      )}
    >
      {hasVideo ? (
        // Hover-plays the recording; poster = the still frame, so the rest state
        // matches the static thumbnail. Sound toggle off (it's a tiny selector).
        <HoverPlayVideo
          ref={videoRef}
          src={item.videoUrl!}
          poster={thumb}
          showSoundToggle={false}
        />
      ) : thumb ? (
        <div
          className="absolute inset-0 bg-cover bg-center"
          style={{ backgroundImage: cssUrl(thumb) }}
        />
      ) : (
        <div className="absolute inset-0 bg-gradient-to-br from-ink-700 to-ink-900" />
      )}
      <span className="absolute left-1.5 top-1.5">
        {item.isLive === false ? (
          <span className="inline-flex items-center gap-0.5 rounded border border-white/20 bg-black/70 px-1 py-0.5 text-[8px] font-extrabold uppercase tracking-wide text-white backdrop-blur-md">
            <Disc size={8} />
            Replay
          </span>
        ) : (
          <LivePill />
        )}
      </span>
    </button>
  );
}
