"use client";

// TikTok-style vertical snap-scroll feed used by `/clips`.
//
// Behavioural contract:
//   • One clip per "page" — each item snaps to fill its frame and
//     autoplays as soon as it crosses the in-view threshold.
//   • Creator info (PFP, display name, @handle, caption) and the
//     right-side engagement rail (Like, Comment, Repost, Bookmark)
//     fade out after 5 seconds of inactivity. Mouse-move OR tap on
//     the clip surface restores them and re-arms the idle timer.
//   • The top-left mute toggle stays visible at all times because
//     it controls a global concern (audio on/off) and shouldn't
//     hide just because the rest of the chrome did.
//   • Tapping the comment icon opens a bottom sheet that slides up
//     cleanly with a 300ms transform; the underlying clip stays
//     mounted + paused while the drawer is open.
//
// This file owns the immersive surface only. PostCard renders clips
// in the timeline with the standard always-visible action bar and
// is intentionally untouched — the timeline reads as posts, this
// feed reads as TikTok.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  MessageCircle,
  Maximize2,
  PictureInPicture2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { ClipQuoteComposer } from "@/components/post/ClipQuoteComposer";
import { ClipReactionButton } from "@/components/post/ClipReactionButton";
import { ClipRepostMenu } from "@/components/post/ClipRepostMenu";
import { ClipViewerModal } from "@/components/post/ClipViewerModal";
import { CreateClipStudio } from "@/components/clips/editor/CreateClipStudio";
import { InteractiveCommentsSheet } from "@/components/comments/InteractiveCommentsSheet";
import type { ReactionEmoji } from "@/components/post/ReactionButton";
import type { ReactionSourceClip } from "@/lib/clip-studio";
import {
  formatViewCount,
  type MockClip,
} from "@/lib/mock-content";
import { cn } from "@/lib/utils";

/** MockClip → the studio's reaction-source shape. */
function toReactionSource(clip: MockClip): ReactionSourceClip {
  return {
    id: clip.id,
    title: clip.title,
    videoUrl: clip.videoUrl,
    thumbnailUrl: clip.thumbnailUrl,
    durationSec: clip.durationSec,
    author: {
      username: clip.authorUsername,
      displayName: clip.authorDisplayName,
      avatarUrl: clip.authorAvatarUrl,
    },
  };
}

interface Props {
  clips: MockClip[];
}

/** How long after the last user input before the chrome auto-fades.
 *  Matches the ClipViewerModal cadence so consumer-facing surfaces
 *  share the same rhythm. */
const IDLE_HIDE_MS = 5000;

export function ClipsFeed({ clips }: Props) {
  // Which clip is currently expanded into the desktop big-modal
  // viewer. `null` means the inline feed is the only thing
  // showing. Clicking a clip surface (or the "expand" affordance
  // in the corner) sets this; closing the modal nulls it again.
  const [expandedClipId, setExpandedClipId] = useState<string | null>(null);

  // Honest empty state — outside demo mode the Clip table starts empty
  // (clip creation is gated on the recording pipeline), and rendering
  // the full-height black feed shell with nothing inside reads as a
  // broken player. Show a compact placeholder instead.
  if (clips.length === 0) {
    return (
      <div className="w-full max-w-[420px] mx-auto rounded-2xl border border-ink-700 bg-black/40 px-6 py-16 text-center">
        <p className="text-sm font-semibold text-ink-200 mb-1">No clips yet</p>
        <p className="text-xs text-ink-400 max-w-[16rem] mx-auto">
          Clips land here once creators record Spaces and cut highlights
          from them.
        </p>
      </div>
    );
  }

  return (
    <>
      <section
        aria-label="Clips feed"
        className="
          relative w-full max-w-[420px] mx-auto
          rounded-2xl border border-ink-700 bg-black overflow-hidden
          h-[min(82vh,820px)]
          snap-y snap-mandatory overflow-y-auto
        "
        style={
          {
            // Hide native scrollbars — TikTok-style feeds shouldn't
            // expose chrome that competes with the engagement rail.
            scrollbarWidth: "none",
            msOverflowStyle: "none",
            overscrollBehavior: "contain",
          } as React.CSSProperties
        }
      >
        {clips.map((clip) => (
          <ClipFeedItem
            key={clip.id}
            clip={clip}
            reel={clips}
            onExpand={() => setExpandedClipId(clip.id)}
          />
        ))}
      </section>

      {/* Desktop immersive viewer — opens when the user taps a
          clip's surface / the expand affordance. The modal hosts
          the entire reel so the user can keep snap-scrolling
          inside without leaving. Hidden on mobile (the modal
          itself uses `hidden lg:flex`) so mobile users keep the
          inline feed. */}
      <ClipViewerModal
        open={expandedClipId !== null}
        onClose={() => setExpandedClipId(null)}
        clips={clips}
        initialClipId={expandedClipId ?? clips[0]?.id ?? ""}
      />
    </>
  );
}

/* ─────────────────────────────────────────────────────────────────
 * Single item
 * ──────────────────────────────────────────────────────────────── */

function ClipFeedItem({
  clip,
  reel,
  onExpand,
}: {
  clip: MockClip;
  /** The full reel — feeds the Clip Studio's reaction catalog. */
  reel: MockClip[];
  /** Called when the user wants to escalate the inline preview to
   *  the big desktop ClipViewerModal. Wired to a small expand
   *  button in the top-right corner of the item — we don't open
   *  the modal on whole-surface taps because those are reserved
   *  for the chrome-fade UX. */
  onExpand: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  // Per-clip mute state. Defaults muted because most browsers block
  // unmuted autoplay anyway, and the feed surface should feel
  // "scroll-into-view ⇒ instant playback" without surprising the
  // user with sudden audio.
  const [muted, setMuted] = useState(true);

  // Idle-fade chrome. Visible by default; flips false 5 seconds
  // after the most recent input on this item. Mouse-move or tap
  // bumps it back on and re-arms the timer.
  const [chromeVisible, setChromeVisible] = useState(true);
  const idleTimerRef = useRef<number | null>(null);

  // Engagement state (mock — production wires to real reactions).
  // The Heart toggles via short-tap (`liked`); `userReactions` is
  // the TikTok-style stack of additional emojis the viewer picked
  // from the long-press picker. Heart icon never gets replaced —
  // picked emojis accumulate as bubbles below the count.
  const [liked, setLiked] = useState(false);
  const [userReactions, setUserReactions] = useState<string[]>([]);
  const [bookmarked, setBookmarked] = useState(false);
  const [reposted, setReposted] = useState(false);
  const [repostCount, setRepostCount] = useState(12);
  const [commentsOpen, setCommentsOpen] = useState(false);
  /** Quote composer open state. Opens when the user picks "Quote
   *  clip" from the repost menu. */
  const [quoteOpen, setQuoteOpen] = useState(false);
  // Clip Studio in reaction mode — this clip becomes the base layer
  // and the viewer's camera composites over it (rail "React" action).
  const [reactOpen, setReactOpen] = useState(false);

  // Stable identities: the studio's reset-on-open keys on the
  // reactionTo reference, and the 5s chrome fade re-renders this item
  // while the editor is open.
  const reactionSource = useMemo(() => toReactionSource(clip), [clip]);
  const reactionCatalog = useMemo(
    () => reel.filter((c) => c.id !== clip.id).map(toReactionSource),
    [reel, clip.id]
  );

  // Live counts that bump on toggle so the UI feels real on click.
  const [likeCount, setLikeCount] = useState(clip.likes);

  // Keep the live <video> mute property in sync with state.
  useEffect(() => {
    const v = videoRef.current;
    if (v) v.muted = muted;
  }, [muted]);

  /** Show the chrome and (re-)arm the 5-second auto-fade timer. */
  const bumpChrome = useCallback(() => {
    setChromeVisible(true);
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
    }
    idleTimerRef.current = window.setTimeout(() => {
      setChromeVisible(false);
      idleTimerRef.current = null;
    }, IDLE_HIDE_MS);
  }, []);

  // Autoplay-on-snap. The intersection observer watches the item;
  // crossing the 60% visibility threshold starts playback and arms
  // the idle timer for the chrome. Scrolling away pauses + clears
  // the timer so the next item starts clean.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
            const v = videoRef.current;
            if (v) {
              v.muted = muted;
              v.play().catch(() => {
                /* autoplay blocked — poster still renders */
              });
            }
            bumpChrome();
          } else {
            const v = videoRef.current;
            if (v && !v.paused) v.pause();
            if (idleTimerRef.current !== null) {
              window.clearTimeout(idleTimerRef.current);
              idleTimerRef.current = null;
            }
          }
        }
      },
      { threshold: [0, 0.6, 1] }
    );
    observer.observe(el);

    return () => {
      observer.disconnect();
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pause playback while the comment drawer is open so audio
  // doesn't fight with whatever the user is reading.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (commentsOpen) {
      v.pause();
    } else {
      v.play().catch(() => {});
    }
  }, [commentsOpen]);

  return (
    <article
      ref={containerRef}
      className="snap-start snap-always relative w-full h-full bg-black"
      onMouseMove={bumpChrome}
      onClick={bumpChrome}
    >
      {/* Looping clip video, full-bleed. `playsInline` keeps mobile
          Safari from punting to its native fullscreen overlay. */}
      <video
        ref={videoRef}
        src={clip.videoUrl}
        poster={clip.thumbnailUrl}
        loop
        playsInline
        preload="metadata"
        className="absolute inset-0 w-full h-full object-cover"
      />

      {/* Subtle bottom gradient so creator info + caption + counts
          stay legible against bright photographic frames. */}
      <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/85 via-black/30 to-transparent pointer-events-none" />

      {/* Top-left mute toggle — always visible. */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setMuted((m) => !m);
        }}
        aria-label={muted ? "Unmute clip" : "Mute clip"}
        aria-pressed={!muted}
        className="absolute top-3 left-3 z-30 h-8 w-8 rounded-full bg-black/65 backdrop-blur border border-white/30 inline-flex items-center justify-center text-white hover:bg-black/85 transition"
      >
        {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
      </button>

      {/* Top-right expand button — desktop-only escalation into the
          big immersive ClipViewerModal. Hidden on mobile (the modal
          itself is desktop-only) so mobile users keep the inline
          feed without confusion about a button that does nothing. */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onExpand();
        }}
        aria-label="Open in fullscreen viewer"
        title="Open larger viewer"
        className="hidden lg:inline-flex absolute top-3 right-3 z-30 h-8 w-8 rounded-full bg-black/65 backdrop-blur border border-white/30 items-center justify-center text-white hover:bg-black/85 transition"
      >
        <Maximize2 size={14} />
      </button>

      {/* Creator info — bottom-left, fades after 5s of inactivity. */}
      <div
        className={cn(
          "absolute left-3 right-20 bottom-4 z-20 pointer-events-none",
          "transition-opacity duration-500 ease-out",
          chromeVisible ? "opacity-100" : "opacity-0"
        )}
      >
        <div className="flex items-center gap-2 mb-1.5">
          <Avatar
            src={clip.authorAvatarUrl}
            alt={clip.authorUsername}
            size={32}
            className="ring-2 ring-black"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1 min-w-0">
              <span className="text-[13px] font-extrabold text-white truncate">
                {clip.authorDisplayName}
              </span>
              {clip.authorBadges && clip.authorBadges.length > 0 && (
                <BadgeRow badges={clip.authorBadges} size={11} max={1} />
              )}
            </div>
            <div className="text-[11px] text-ink-300 truncate">
              @{clip.authorUsername}
            </div>
          </div>
        </div>
        <p className="text-[13px] text-white leading-snug line-clamp-3 drop-shadow font-semibold">
          {clip.title}
        </p>
        <div className="mt-1 text-[10px] text-ink-300 font-semibold tabular-nums">
          {formatViewCount(clip.views)} views · {clip.postedRel}
        </div>
      </div>

      {/* Engagement rail — fades with the rest of the chrome. */}
      <div
        className={cn(
          "absolute right-3 bottom-6 z-20 flex flex-col items-center gap-3",
          "transition-opacity duration-500 ease-out",
          chromeVisible ? "opacity-100" : "opacity-0",
          chromeVisible ? "pointer-events-auto" : "pointer-events-none"
        )}
      >
        <ClipReactionButton
          liked={liked}
          userReactions={userReactions}
          count={likeCount}
          onToggleLike={() => {
            setLiked((wasLiked) => {
              setLikeCount((c) =>
                wasLiked ? Math.max(0, c - 1) : c + 1
              );
              return !wasLiked;
            });
          }}
          onTogglePickedEmoji={(emoji: ReactionEmoji) => {
            setUserReactions((prev) =>
              prev.includes(emoji)
                ? prev.filter((e) => e !== emoji)
                : [...prev, emoji]
            );
          }}
        />
        <ActionButton
          label="Comment"
          count={42}
          active={commentsOpen}
          onClick={() => setCommentsOpen(true)}
          icon={<MessageCircle size={22} />}
        />
        <ClipRepostMenu
          reposted={reposted}
          count={repostCount}
          onRepost={() => {
            setReposted((wasReposted) => {
              setRepostCount((c) => c + (wasReposted ? -1 : 1));
              return !wasReposted;
            });
          }}
          onQuote={() => setQuoteOpen(true)}
          onReact={() => setReactOpen(true)}
        />
        <ActionButton
          label="React"
          active={reactOpen}
          activeColor="text-green-300"
          onClick={() => setReactOpen(true)}
          icon={<PictureInPicture2 size={22} />}
        />
        <ActionButton
          label="Bookmark"
          count={bookmarked ? 8 : 7}
          active={bookmarked}
          activeColor="text-yellow-300"
          onClick={() => setBookmarked((v) => !v)}
          icon={
            <Bookmark
              size={22}
              fill={bookmarked ? "currentColor" : "none"}
            />
          }
        />
      </div>

      {/* Clip Studio in reaction mode — this clip is the base layer,
          the viewer's camera composites over it. Opened from the
          rail's React action; memoized reactionTo keeps the studio's
          reset-on-open stable across the 5s chrome-fade re-renders. */}
      <CreateClipStudio
        open={reactOpen}
        onClose={() => setReactOpen(false)}
        space={{
          id: clip.id,
          title: clip.title,
          backgroundUrl: clip.thumbnailUrl,
          mode: "AUDIO",
          durationSec: clip.durationSec,
          audioPreviewUrl: clip.videoUrl,
          host: {
            username: clip.authorUsername,
            displayName: clip.authorDisplayName,
            avatarUrl: clip.authorAvatarUrl,
            badges: clip.authorBadges,
          },
        }}
        reactionTo={reactOpen ? reactionSource : null}
        reactionCatalog={reactionCatalog}
      />

      {/* Comment drawer — always mounted; slides up from the bottom
          on a 300ms transform when `commentsOpen` is true. The
          backdrop fades in alongside it and intercepts taps to
          close the sheet. */}
      <div
        className={cn(
          "absolute inset-0 z-40 transition-opacity duration-300",
          commentsOpen
            ? "opacity-100 pointer-events-auto"
            : "opacity-0 pointer-events-none"
        )}
      >
        <button
          type="button"
          aria-label="Close comments"
          className="absolute inset-0 bg-black/55"
          onClick={(e) => {
            e.stopPropagation();
            setCommentsOpen(false);
          }}
        />
      </div>
      <div
        className={cn(
          "absolute inset-x-0 bottom-0 z-50",
          "h-[68%] rounded-t-2xl bg-ink-800 border-t border-ink-700",
          "transition-transform duration-300 ease-out",
          commentsOpen ? "translate-y-0" : "translate-y-full"
        )}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Comments"
        aria-modal="true"
      >
        <InteractiveCommentsSheet
          clipId={clip.id}
          onClose={() => setCommentsOpen(false)}
        />
      </div>

      {/* Quote composer — opens when the user picks "Quote clip"
          from the rail's repost menu. Posting flips the local
          `reposted` state to true + bumps the count so the
          engagement rail reflects the action without a backend. */}
      <ClipQuoteComposer
        open={quoteOpen}
        onClose={() => setQuoteOpen(false)}
        clip={{
          id: clip.id,
          title: clip.title,
          thumbnailUrl: clip.thumbnailUrl,
          authorUsername: clip.authorUsername,
          authorDisplayName: clip.authorDisplayName,
          authorAvatarUrl: clip.authorAvatarUrl,
          authorBadges: clip.authorBadges,
        }}
        onSubmit={() => {
          if (!reposted) {
            setReposted(true);
            setRepostCount((c) => c + 1);
          }
        }}
      />
    </article>
  );
}

/* ─────────────────────────────────────────────────────────────────
 * Action button — vertical icon + count, used by the engagement rail
 * ──────────────────────────────────────────────────────────────── */

function ActionButton({
  icon,
  count,
  label,
  active,
  activeColor,
  onClick,
}: {
  icon: React.ReactNode;
  /** Metric under the icon. Omit for verb actions (React) — the label
   *  renders there instead, TikTok "Share"-style. */
  count?: number;
  label: string;
  active: boolean;
  /** Tailwind text-color class applied when `active` is true. Falls
   *  back to plain white. */
  activeColor?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-label={label}
      aria-pressed={active}
      className="flex flex-col items-center gap-0.5 group"
    >
      <span
        className={cn(
          "h-10 w-10 rounded-full bg-black/55 backdrop-blur border border-white/25 inline-flex items-center justify-center transition group-hover:bg-black/80 group-active:scale-95",
          active ? activeColor ?? "text-white" : "text-white"
        )}
      >
        {icon}
      </span>
      <span
        className={cn(
          "text-[10px] font-extrabold tabular-nums drop-shadow",
          active ? activeColor ?? "text-white" : "text-white"
        )}
        style={{ textShadow: "0 1px 3px rgba(0,0,0,0.7)" }}
      >
        {typeof count === "number" ? formatViewCount(count) : label}
      </span>
    </button>
  );
}

// CommentsSheet body now lives in
// `src/components/comments/InteractiveCommentsSheet.tsx` so the
// same per-comment Like + Reply experience powers both the inline
// /clips feed here and the desktop ClipViewerModal.
