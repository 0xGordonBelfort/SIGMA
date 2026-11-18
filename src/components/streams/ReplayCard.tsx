"use client";

// ReplayCard — a past-stream card for the "Popular past streams" row. Matches the
// live-card layout (thumbnail + footer + Diamond/Heart reaction row), swapping
// the LIVE pill for a REPLAY/ENDED marker and viewers for replay metrics.
//
// Behaviour depends on whether a recording exists:
//   • HAS a recording → the thumbnail HOVER-PLAYS the recording (muted preview);
//     clicking the card (anywhere but the Σ / ⋮ controls) opens the full-recording
//     ReplayModal; the compact blue Σ button (bottom-right) opens the Clippers
//     editor (CreateClipModal) for that recording.
//   • NO recording (still processing / never recorded) → static cover; clicking
//     goes to the host's profile, since there's nothing to play yet.
// Either way: a duration badge + "streamed Nh ago" + (when captured) tuned-in
// count, and a ⋮ share menu (Repost / Quote Post / React / Send via DM) in the footer.
import {
  memo,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { Disc } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { ClipButton } from "@/components/post/ClipButton";
import { HoverPlayVideo, type HoverPlayVideoHandle } from "./HoverPlayVideo";
import { LiveCardReactions } from "./LiveCardReactions";
import { LiveCardMenu } from "./LiveCardMenu";
import { ReplayModal } from "./ReplayModal";
import { cssUrl, formatCount, formatDuration } from "@/lib/streams/format";
import { formatRelative } from "@/lib/utils";
import type { ReplayCardVM } from "@/lib/streams/liveTypes";

const noopSubscribe = () => () => {};

/* Responsive scaling (app-wide rule: the SAME card at a smaller size, never a
 * compact layout). The footer + reaction row are authored for the desktop
 * card (~208 px wide in the 6-column shelf at 1440). One factor k is derived
 * from this card's own measured width and every footer dimension is written
 * as design*k. The floor is 0.75, not 0.5: the 12 px meta line would fall
 * under the 9 px legibility floor below it (the 2-column phone card is
 * ~136 px, raw k 0.65). Hairlines (the avatar ring) stay 1 px. */
const CARD_DESIGN_W = 208;
const CARD_MIN_K = 0.75;

// Layout effect on the client so the first painted frame already carries the
// measured k (no one-frame flash at desktop size on phones); plain effect on
// the server, where layout effects warn and there is nothing to measure.
const useIsoLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

function useCardScale() {
  const ref = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(1);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const compute = () => {
      const w = el.getBoundingClientRect().width;
      if (!w) return;
      const next = Math.min(1, Math.max(CARD_MIN_K, w / CARD_DESIGN_W));
      setK((prev) => (Math.abs(prev - next) > 0.005 ? next : prev));
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, k] as const;
}

/* A squeezable meta fragment ("· 10/4/2026", "· 1.2K tuned in"). It gives way
 * first (truncates), and once it is squeezed below ~2.5em — too narrow to show
 * anything but its leading "·" — it hides itself instead of leaving a stray
 * dot after the badges. visibility (not display) so it keeps its flex slot and
 * the observer still sees it grow back when the card widens. */
function MetaFragment({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [hidden, setHidden] = useState(false);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => {
      const fs = parseFloat(getComputedStyle(el).fontSize) || 12;
      const next = el.getBoundingClientRect().width < fs * 2.5;
      setHidden((prev) => (prev === next ? prev : next));
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <span
      ref={ref}
      data-replay-meta
      className="min-w-0 truncate text-ink-400"
      style={{ flexShrink: 1000, visibility: hidden ? "hidden" : undefined }}
    >
      {children}
    </span>
  );
}

export const ReplayCard = memo(function ReplayCard({
  replay,
  showReactions = true,
}: {
  replay: ReplayCardVM;
  showReactions?: boolean;
}) {
  const hasFile = !!replay.recordingUrl;
  // Resting thumbnail: a real video FRAME for VIDEO replays (thumbnailUrl), else
  // the uploaded cover graphic (AUDIO / not-yet-generated).
  const posterUrl = replay.thumbnailUrl ?? replay.backgroundUrl;
  const [replayOpen, setReplayOpen] = useState(false);
  // Drives the hover preview imperatively (no re-render on hover), mirroring
  // LiveCard. Null/no-op when there's no recording (no HoverPlayVideo mounted).
  const videoRef = useRef<HoverPlayVideoHandle>(null);
  const [cardRef, k] = useCardScale();
  const px = (n: number) => n * k;

  // Clip-editor target — only used when there's a recording to clip. The editor
  // is mode-aware: a VIDEO room maps to STAGE, an AUDIO space stays AUDIO.
  const clipSpace = {
    id: replay.id,
    title: replay.title,
    backgroundUrl: replay.backgroundUrl,
    mode: replay.mode === "VIDEO" ? ("STAGE" as const) : ("AUDIO" as const),
    durationSec: replay.durationSec,
    host: {
      username: replay.host.username,
      displayName: replay.host.displayName,
      avatarUrl: replay.host.avatarUrl,
    },
  };

  // Metrics. Duration + time-posted are derived from the stream's own timing, so
  // they're always available; tuned-in needs captured peak-listener data (shown
  // only when > 0, never a sad "0").
  const duration = replay.durationSec != null ? formatDuration(replay.durationSec) : null;
  // CLIENT-ONLY: formatRelative reads the clock and, past 30 days, the
  // viewer's locale + time zone (toLocaleDateString). Rendered on the server
  // it printed the UTC date ("8/12/2026") and the browser re-rendered the
  // local one ("8/11/2026") — React #418 on /streams. The server snapshot is
  // false, so SSR and the hydration pass render nothing; the client fills it.
  const hydrated = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false
  );
  const postedAgo =
    hydrated && replay.endedAt ? formatRelative(replay.endedAt) : null;
  const tunedIn =
    replay.tunedInTotal != null && replay.tunedInTotal > 0
      ? formatCount(replay.tunedInTotal)
      : null;

  return (
    <div
      ref={cardRef}
      data-replay-card
      className="group min-w-0 transition-transform duration-200 ease-out hover:-translate-y-1.5"
      onMouseEnter={() => videoRef.current?.play()}
      onMouseLeave={() => videoRef.current?.pause()}
    >
      <div className="relative">
        {/* ── Thumbnail (16:9) ── */}
        <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-ink-700 bg-black">
          {/* Media: hover-to-play recording → cover graphic → gradient */}
          {hasFile ? (
            <HoverPlayVideo
              ref={videoRef}
              src={replay.recordingUrl!}
              poster={posterUrl}
              // The Σ clip button owns the bottom-right corner — drop the hover
              // sound toggle to avoid a collision; full audio is in the modal.
              showSoundToggle={false}
            />
          ) : replay.backgroundUrl ? (
            <div
              className="absolute inset-0 bg-cover bg-center"
              style={{ backgroundImage: cssUrl(replay.backgroundUrl) }}
            />
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-ink-700 to-ink-900" />
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/25" />

          {/* top-left: REPLAY when a recording exists, else ENDED (processing) */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start p-2.5">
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

          {/* bottom-left: recording length (YouTube-style length badge) */}
          {duration && (
            <div className="pointer-events-none absolute bottom-2 left-2 z-20">
              <span className="inline-flex items-center rounded-md bg-black/75 px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-white backdrop-blur-md">
                {duration}
              </span>
            </div>
          )}

          {/* bottom-right: compact blue Σ "Create Clip" — recordings only. z-30
              keeps it above the stretched click target; ClipButton stops
              propagation so opening the editor never triggers the card's click. */}
          {hasFile && (
            <div className="absolute bottom-2 right-2 z-30">
              <ClipButton space={clipSpace} variant="blue" compact />
            </div>
          )}
        </div>

        {/* ── Footer: host avatar + title + @handle · metrics + ⋮ menu ── */}
        <div
          className="flex min-w-0 items-center px-0.5"
          style={{ marginTop: px(10), gap: px(10) }}
        >
          <Avatar
            src={replay.host.avatarUrl}
            alt={replay.host.displayName ?? replay.host.username}
            size={Math.round(px(40))}
            className="shrink-0 ring-1 ring-ink-700"
          />
          <div className="min-w-0 flex-1">
            <div
              data-replay-title
              className="truncate font-bold leading-tight text-white"
              style={{ fontSize: px(13.5) }}
            >
              {replay.title}
            </div>
            {/* Shrink order: the date / tuned-in text gives way first (huge
                flex-shrink weight, truncates), the @handle keeps at least a
                few characters (min width in em), the badges never shrink.
                overflow-hidden so nothing here can widen the page. */}
            <div
              className="flex min-w-0 items-center overflow-hidden font-medium leading-tight text-ink-200"
              style={{ marginTop: px(2), columnGap: px(4), fontSize: px(12) }}
            >
              <span data-replay-handle className="min-w-[3em] shrink truncate">
                @{replay.host.username}
              </span>
              {replay.host.badges?.length ? (
                <span className="inline-flex shrink-0">
                  <BadgeRow badges={replay.host.badges} size={Math.round(px(13))} max={2} />
                </span>
              ) : null}
              {postedAgo && <MetaFragment>· {postedAgo}</MetaFragment>}
              {tunedIn && <MetaFragment>· {tunedIn} tuned in</MetaFragment>}
            </div>
          </div>
          {/* ⋮ share menu — relative z-20 keeps the trigger above the stretched
              click target so it's independently clickable. */}
          <div className="relative z-20 shrink-0">
            <LiveCardMenu stream={replay} />
          </div>
        </div>

        {/* Stretched click target over thumbnail + footer (z-10). Has a recording
            → open the Replay modal; no recording → go to the host's profile. The Σ
            button (z-30) + ⋮ menu (z-20) stay clickable above it. */}
        {hasFile ? (
          <button
            type="button"
            onClick={() => setReplayOpen(true)}
            aria-label={`Play replay: ${replay.title}`}
            className="absolute inset-0 z-10 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black"
          />
        ) : (
          <Link
            href={`/profile/${replay.host.username}`}
            aria-label={`${replay.title} — view @${replay.host.username}'s profile`}
            className="absolute inset-0 z-10 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black"
          />
        )}
      </div>

      {/* ── Diamond (left) + Heart (right) reactions ── */}
      {showReactions && (
        <LiveCardReactions
          streamId={replay.id}
          heartCount={replay.heartCount}
          diamondCount={replay.diamondCount}
          scale={k}
          className="px-0.5"
          style={{ marginTop: px(8) }}
        />
      )}

      {/* Full-recording playback — mounted only after a click. */}
      {hasFile && replayOpen && (
        <ReplayModal
          title={replay.title}
          recordingUrl={replay.recordingUrl!}
          poster={posterUrl}
          onClose={() => setReplayOpen(false)}
        />
      )}
    </div>
  );
});
