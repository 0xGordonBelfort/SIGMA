"use client";

// Desktop immersive clip-viewer modal.
//
// What it is:
//   A tall portrait-shaped modal that hosts a vertical snap-scroll
//   list of clips. Each clip plays at full size in the center, the
//   user can wheel/swipe to snap to the next/previous clip, and a
//   blue Σ "Create Clip" CTA + an engagement rail (Like, Comment,
//   Repost, Bookmark) live on top of each video. Mute toggle in
//   the top-left, persistent X close in the top-right.
//
// Why this shape:
//   The previous viewer was a compact `max-w-md` single-clip modal.
//   That worked for "tap a clip → see it" but was nowhere near the
//   immersive TikTok-style experience desktop users expect. The
//   new viewer is closer to a full-height phone frame (~95vh) that
//   lets the video itself dominate, with the same snap-scroll UX
//   the right-sidebar Clips reel already uses — so scrolling
//   between clips inside the modal feels familiar.
//
// Sources of truth:
//   • Right sidebar's `ReelClip` opens this modal with the full
//     MOCK_CLIPS list, starting on the clicked clip.
//   • The `/clips` page's ClipsFeed items also open the modal on
//     click, so clicks anywhere in the Clips experience escalate
//     to the same immersive view.
//
// Per-clip behaviour (mirrors ClipsFeed item contract):
//   • Auto-play on snap via IntersectionObserver.
//   • Creator info (PFP / name / @handle / caption / counts) and
//     engagement rail auto-fade after 5s of inactivity. Mouse-move
//     OR tap restores them and re-arms the idle timer.
//   • Top-left mute toggle stays always visible.
//   • Σ Create Clip button at the bottom-center launches the
//     existing CreateClipModal scoped to the active clip.
//   • Comment drawer slides up from the bottom on tap.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Bookmark,
  Loader2,
  MessageCircle,
  PictureInPicture2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { ClipQuoteComposer } from "./ClipQuoteComposer";
import { ClipReactionButton } from "./ClipReactionButton";
import { ClipRepostMenu } from "./ClipRepostMenu";
import { quoteFailureMessage, repostFailureMessage } from "./repostFailure";
import { flashItemToast } from "@/components/launchpad/standardItemActions";
// V2 Clip Studio (drop-in prop superset of the legacy CreateClipModal).
import { CreateClipStudio as CreateClipModal } from "@/components/clips/editor/CreateClipStudio";
import { CreateClipPill } from "./CreateClipPill";
import { InteractiveCommentsSheet } from "@/components/comments/InteractiveCommentsSheet";
import type { ReactionEmoji } from "./ReactionButton";
import type { ReactionSourceClip } from "@/lib/clip-studio";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { isFixtureClipId } from "@/lib/clips/reelClipShape";
import { formatViewCount, type MockClip } from "@/lib/mock-content";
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
  open: boolean;
  onClose: () => void;
  /** Full reel of clips the user can scroll through inside the
   *  modal. Order is preserved. */
  clips: MockClip[];
  /** Which clip in `clips` should be visible when the modal opens.
   *  We `scrollIntoView` to it on first paint; subsequent scrolls
   *  are user-driven via the snap-scroll container. */
  initialClipId: string;
}

/** Fade the per-clip overlays after this many milliseconds of
 *  inactivity. Matches the right-sidebar reel + the /clips inline
 *  feed so the feel is consistent across surfaces. */
const IDLE_HIDE_MS = 5000;

/** Seed for an engagement metric the reel has no source for. Clips
 *  backed by a timeline Post carry the post's REAL counts; demo-reel
 *  fixtures carry none, and with the viewer's demo switch off an
 *  invented number would read as real history — so it degrades to 0.
 *  DEMO seam only: investor demos keep the populated rail. A real clip
 *  never takes a seeded repost/bookmark count (it has real ones, or a
 *  read-only rail). `demo` is the viewer's switch (useDemoMode()),
 *  REQUIRED. */
function seededCount(demoValue: number, demo: boolean): number {
  return demo ? demoValue : 0;
}

/* ─────────────────────────────────────────────────────────────────
 * ClipReel — the vertical TikTok-style snap reel, extracted so it can
 * be hosted by BOTH the immersive modal below and in-page frames (the
 * /clips route renders it inside a 520×910 Live-Room-parity shell).
 * Owns the snap-scroll container, the arrow-key navigation, and the
 * overlay-depth bookkeeping; the host owns its own chrome (backdrop /
 * close / body lock for the modal, page layout for routes).
 * ──────────────────────────────────────────────────────────────── */

/** The reel the pointer last touched. With two reels VISIBLE at once
 *  (e.g. the /clips page frame + a docked Clips module side by side)
 *  the coverage probe below can't arbitrate — both are topmost at
 *  their own centers — so arrow keys follow the pointer instead:
 *  whichever reel was last entered/pressed owns them. Module-scoped
 *  (not React state): shared across every mounted ClipReel. */
let lastPointedReel: HTMLElement | null = null;

export function ClipReel({
  clips,
  initialClipId,
  className,
}: {
  clips: MockClip[];
  /** Clip to scroll into view on mount (omit to start at the top). */
  initialClipId?: string;
  /** Sizing classes from the host (e.g. "absolute inset-0"). */
  className?: string;
}) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  // How many per-item overlays (clip studio / comment sheet / quote
  // composer) are currently layered above the reel. Arrow-key snap
  // navigation must go quiet while one is open — otherwise ArrowDown
  // scrolls the reel underneath the studio and the user closes it onto
  // a different clip. A ref (not state): items bump it from an effect
  // and nothing needs to re-render on change.
  const overlayDepthRef = useRef(0);

  // ↑/↓ snap to the previous/next clip, TikTok-style. Active for the
  // reel's whole mounted lifetime (the modal host only mounts it while
  // open; the /clips page wants it always). Skipped while an overlay
  // is open and while the user is typing, so the keys keep their
  // meaning.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      if (overlayDepthRef.current > 0) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.isContentEditable)
      ) {
        return;
      }
      const container = scrollContainerRef.current;
      if (!container) return;
      // Pointer focus — when another LIVE reel was touched more
      // recently, it owns the arrows (side-by-side reels: page frame +
      // docked module). A stale pointer target (unmounted reel) is
      // ignored.
      if (
        lastPointedReel &&
        lastPointedReel !== container &&
        document.contains(lastPointedReel)
      ) {
        return;
      }
      // Two reels can also be mounted STACKED (the /clips page + the
      // nav modal above it). Only the reel actually on top may handle
      // the keys: probe the topmost element at this container's center
      // — if it isn't ours, another surface covers us, so stand down.
      const r = container.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      const probe = document.elementFromPoint(
        r.left + r.width / 2,
        r.top + r.height / 2
      );
      if (probe && !container.contains(probe)) return;
      e.preventDefault();
      container.scrollBy({
        top: e.key === "ArrowDown"
          ? container.clientHeight
          : -container.clientHeight,
        behavior: "smooth",
      });
    }
    // A newly mounted reel claims pointer focus (the freshest surface —
    // e.g. the nav modal opening over the /clips page — should own the
    // arrows immediately, before the pointer ever enters it). Pointer
    // enter/down re-arbitrates from there.
    lastPointedReel = scrollContainerRef.current;
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      // Don't let an unmounted reel keep pointer focus.
      if (lastPointedReel === scrollContainerRef.current) {
        lastPointedReel = null;
      }
    };
  }, []);

  // Scroll the requested clip into view on mount. We run this after a
  // frame so the container has its final layout before scrollIntoView
  // fires; without the delay the offset can land slightly off.
  useEffect(() => {
    if (!initialClipId) return;
    const handle = window.setTimeout(() => {
      const container = scrollContainerRef.current;
      if (!container) return;
      const target = container.querySelector<HTMLElement>(
        `[data-clip-id="${CSS.escape(initialClipId)}"]`
      );
      if (target) {
        target.scrollIntoView({ block: "start" });
      }
    }, 30);
    return () => window.clearTimeout(handle);
  }, [initialClipId]);

  return (
    // Snap-scroll list — vertical, mandatory snap, native scrollbar
    // hidden. `overscrollBehavior: contain` stops wheel events at the
    // top/bottom from scrolling whatever hosts the reel.
    <div
      ref={scrollContainerRef}
      className={cn("overflow-y-auto snap-y snap-mandatory", className)}
      onPointerEnter={() => {
        lastPointedReel = scrollContainerRef.current;
      }}
      onPointerDown={() => {
        lastPointedReel = scrollContainerRef.current;
      }}
      style={
        {
          scrollbarWidth: "none",
          msOverflowStyle: "none",
          overscrollBehavior: "contain",
        } as React.CSSProperties
      }
    >
      {clips.map((clip) => (
        <ClipViewerItem
          key={clip.id}
          clip={clip}
          reel={clips}
          overlayDepthRef={overlayDepthRef}
        />
      ))}
    </div>
  );
}

export function ClipViewerModal({
  open,
  onClose,
  clips,
  initialClipId,
}: Props) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  // Body scroll lock + Esc-to-close. Arrow-key navigation lives inside
  // ClipReel, which is only mounted while the modal is open.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    // This shell is `hidden lg:flex` — below the lg breakpoint the whole
    // modal (close button included) disappears while the lock keeps the
    // page unscrollable. Close on the breakpoint change so a resize or
    // rotate can't strand the user behind an invisible modal.
    const mq = window.matchMedia("(min-width: 1024px)");
    const onBreakpoint = () => {
      if (!mq.matches) onClose();
    };
    mq.addEventListener("change", onBreakpoint);
    onBreakpoint();
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
      mq.removeEventListener("change", onBreakpoint);
    };
  }, [open, onClose]);

  if (!mounted || !open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[110] hidden lg:flex items-center justify-center px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-label="Clip viewer"
    >
      {/* Backdrop — heavier than the previous viewer (90% black)
          so the surrounding page recedes and the clip becomes the
          only thing the eye registers. */}
      <button
        type="button"
        aria-label="Close clip viewer"
        onClick={onClose}
        className="absolute inset-0 bg-black/90 backdrop-blur-md cursor-default"
      />

      {/* Phone-shaped portrait frame — sized to fill almost the
          entire desktop viewport vertically (95vh) with a width
          tuned so the 9:16 aspect lines up at typical laptop
          heights. ~500px wide × min(95vh, 1080px) tall lands the
          frame at the right scale on a 1080p / 1440p / 4K
          monitor. */}
      <div
        className="relative rounded-3xl border border-ink-700 bg-black overflow-hidden"
        style={{
          width: "min(500px, 90vw)",
          height: "min(95vh, 1080px)",
          boxShadow:
            "0 32px 80px rgba(0, 0, 0, 0.85), 0 0 0 1px rgba(255, 255, 255, 0.06)",
        }}
      >
        {/* Persistent close button — lives on the modal frame (not
            per-item) so it never fades and is always reachable
            regardless of which clip is in view. z-50 keeps it above
            both the per-item chrome and the comment drawer. */}
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="absolute top-3 right-3 z-50 h-9 w-9 rounded-full bg-black/65 backdrop-blur border border-white/30 inline-flex items-center justify-center text-white hover:bg-black/85 transition"
        >
          <X size={16} />
        </button>

        <ClipReel
          clips={clips}
          initialClipId={initialClipId}
          className="absolute inset-0"
        />
      </div>
    </div>,
    document.body
  );
}

/* ─────────────────────────────────────────────────────────────────
 * Per-clip item — full-bleed video, fading chrome, engagement rail,
 * comment drawer, Σ Create Clip CTA. Mirrors ClipsFeed/ClipFeedItem
 * but adds the Create Clip CTA the modal needs.
 * ──────────────────────────────────────────────────────────────── */

function ClipViewerItem({
  clip,
  reel,
  overlayDepthRef,
}: {
  clip: MockClip;
  /** The full reel — feeds the studio's reaction catalog. */
  reel: MockClip[];
  /** Shared with the parent modal — counts open overlays so the
   *  arrow-key snap navigation stands down while one is layered. */
  overlayDepthRef: React.MutableRefObject<number>;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  /** The viewer's demo switch — gates the seeded engagement counts. */
  const demo = useDemoMode();

  // Defaults muted because browsers reliably autoplay only muted
  // videos. The top-left toggle flips it.
  const [muted, setMuted] = useState(true);
  // Idle-fading chrome state. Visible by default; flips false 5s
  // after the most recent input on this item.
  const [chromeVisible, setChromeVisible] = useState(true);
  const idleTimerRef = useRef<number | null>(null);

  // ── WHERE A TAP MAY LAND (nothing on the rail may look done that
  // wasn't) ──
  //   persistable — a real clip with its backing Post (`clip.postId`,
  //     threaded by src/lib/clips/reelClipShape.ts on every surface):
  //     seeds from the Post's REAL counts + the viewer's own rows, and
  //     the like / repost / bookmark toggles write through the same
  //     routes PostCard uses, reconciling to the server's answer.
  //   localDemo — a demo-reel fixture ("c_<n>", rendered only with the
  //     viewer's demo switch on): no row exists to write, so toggles stay
  //     local — the same seam as PostCard's fixture posts.
  //   neither — a real clip with no backing Post (pre-rollout or seeded
  //     rows, until scripts/backfill-clip-posts.ts fills them): the rail
  //     is READ-ONLY — greyed, no counts, an inline note — instead of
  //     lighting up for a write that never happens.
  // The Heart toggles via short-tap (`liked`); `userReactions` is the
  // TikTok-style stack of extra emojis from the long-press picker. That
  // stack is local state only (the server keeps ONE reaction per viewer
  // per post), so the picker exists on demo fixtures only.
  const persistable = !!clip.postId;
  const localDemo = !persistable && demo && isFixtureClipId(clip.id);
  const engageable = persistable || localDemo;
  const [liked, setLiked] = useState(clip.viewer?.liked ?? false);
  const [userReactions, setUserReactions] = useState<string[]>([]);
  const [bookmarked, setBookmarked] = useState(
    clip.viewer?.bookmarked ?? false
  );
  const [bookmarkCount, setBookmarkCount] = useState(
    clip.bookmarks ?? (localDemo ? seededCount(7, demo) : 0)
  );
  const [reposted, setReposted] = useState(clip.viewer?.reposted ?? false);
  const [repostCount, setRepostCount] = useState(
    clip.reposts ?? (localDemo ? seededCount(12, demo) : 0)
  );
  // One write per toggle at a time. A tap while that toggle's request is
  // still in flight is dropped (the rail already shows the state being
  // written), so every write starts from a settled state and a rollback
  // always lands on what the server last confirmed — two racing requests
  // could otherwise leave the rail lit for a write that failed.
  const likeBusyRef = useRef(false);
  const repostBusyRef = useRef(false);
  const bookmarkBusyRef = useRef(false);
  const readOnlyReason = "Can't do that on this clip right now";
  /** Quote composer open state. Opens when the user picks "Quote
   *  clip" from the repost menu; closes after they post or
   *  cancel. */
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [likeCount, setLikeCount] = useState(clip.likes);

  // Comment drawer (slides up from bottom of the item).
  const [commentsOpen, setCommentsOpen] = useState(false);
  // The backing Post's REAL reply count (threaded by reelClipShape from
  // `post._count.replies`) — the thread the comment sheet lists and posts
  // into. undefined when unknown (no backing Post): the rail then shows the
  // "Comment" label, never a 0 it cannot vouch for. It moves only when the
  // comments route accepted a comment (the sheet's onCommentPosted).
  const [commentCount, setCommentCount] = useState<number | undefined>(
    clip.comments
  );
  // Clip Studio (opens layered above the viewer): "clip" = the Σ CTA
  // (edit this clip's source), "react" = the rail's React action (this
  // clip becomes the base layer, your camera composites over it).
  const [editorMode, setEditorMode] = useState<null | "clip" | "react">(null);
  // Real source duration measured off the reel's own <video> element at
  // editor-open time. API rows can arrive with durationSec 0 (shapeClip's
  // honest `?? 0` for unmeasured Clip rows) — without this the studio
  // timeline falls back to its 4:32 placeholder and the trim window can
  // exceed the real video length. The reel video has loaded metadata by
  // the time either editor entry point is clickable.
  const [measuredDurationSec, setMeasuredDurationSec] = useState<number | null>(
    null
  );
  const openEditor = useCallback((mode: "clip" | "react") => {
    const v = videoRef.current;
    setMeasuredDurationSec(
      v && Number.isFinite(v.duration) && v.duration > 0
        ? Math.max(1, Math.round(v.duration))
        : null
    );
    setEditorMode(mode);
  }, []);

  // Report this item's overlay state to the parent so arrow-key snap
  // navigation stands down while the studio / comments / quote
  // composer is layered above the reel.
  const anyOverlayOpen = editorMode !== null || commentsOpen || quoteOpen;
  useEffect(() => {
    if (!anyOverlayOpen) return;
    overlayDepthRef.current += 1;
    return () => {
      overlayDepthRef.current -= 1;
    };
  }, [anyOverlayOpen, overlayDepthRef]);

  // Stable identities — the studio's reset-on-open effect keys on the
  // reactionTo reference, so it must NOT be rebuilt per render (the 5s
  // chrome fade re-renders this item while the editor is open).
  const reactionSource = useMemo(() => toReactionSource(clip), [clip]);
  const reactionCatalog = useMemo(
    () => reel.filter((c) => c.id !== clip.id).map(toReactionSource),
    [reel, clip.id]
  );

  // Mirror of `muted` for the IntersectionObserver callback below — the
  // observer mounts once ([] deps), so reading the state value there
  // would freeze the initial `true` forever: scrolling away and back to
  // an unmuted clip would force-mute the video while the toggle still
  // showed unmuted.
  const mutedRef = useRef(muted);
  // Whether this item is currently the snapped-in-view one (written by
  // the observer). Read by the comments-close effect below so it only
  // resumes playback on the visible item — that effect runs on mount for
  // EVERY item in the reel, and an unguarded play() would start (and
  // fully fetch) all ~30 videos at once.
  const visibleRef = useRef(false);

  // Keep the live <video> mute property (and the observer's mirror)
  // synced with state.
  useEffect(() => {
    mutedRef.current = muted;
    const v = videoRef.current;
    if (v) v.muted = muted;
  }, [muted]);

  /** Show chrome and (re-)arm the 5-second auto-fade timer. */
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

  // Autoplay-on-snap. IntersectionObserver triggers play when the
  // item crosses the 60% visibility threshold; pauses + clears the
  // chrome timer when scrolling away.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
            visibleRef.current = true;
            const v = videoRef.current;
            if (v) {
              v.muted = mutedRef.current;
              v.play().catch(() => {
                /* autoplay blocked — poster shows */
              });
            }
            bumpChrome();
          } else {
            visibleRef.current = false;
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
  // doesn't fight with reading. Resuming is gated on this item being
  // the visible one — this effect also runs on mount (commentsOpen
  // false) for every item in the reel, and only the snapped clip may
  // play; off-screen items stay on preload="metadata".
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (commentsOpen) v.pause();
    else if (visibleRef.current) v.play().catch(() => {
      // Autoplay blocked: the poster shows, as in the observer above.
    });
  }, [commentsOpen]);

  return (
    <article
      ref={containerRef}
      data-clip-id={clip.id}
      // `overflow-hidden` is critical: the comment drawer below is
      // positioned `bottom-0` and translated `translateY(100%)` when
      // closed, which would otherwise leak BELOW the article into
      // the next snap region. Clipping at the article boundary
      // keeps the translated drawer fully off-screen and prevents
      // it from intercepting clicks meant for adjacent items.
      className="snap-start snap-always relative w-full h-full bg-black overflow-hidden"
      style={{ height: "100%" }}
      onMouseMove={bumpChrome}
      onClick={bumpChrome}
    >
      {/* Poster layer — a real <img> with object-cover instead of the
          native `poster` attribute: WebKit does NOT apply object-fit
          to poster images, so Safari letterboxed the frame with black
          bars while the video loads (or whenever it can't). An
          unloaded <video> paints nothing, so this shows through
          full-bleed until frames decode and cover it. */}
      {/* Only when there IS a poster: timeline video posts without a
          thumbnail arrive with thumbnailUrl "" (FeedTabs' toReelClip), and
          an empty src resolves to the CURRENT DOCUMENT URL — the browser
          refetches the page itself as an image. */}
      {clip.thumbnailUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={clip.thumbnailUrl}
          alt=""
          aria-hidden
          draggable={false}
          className="absolute inset-0 w-full h-full object-cover select-none"
        />
      ) : null}

      {/* Full-bleed looping video. */}
      <video
        ref={videoRef}
        src={clip.videoUrl}
        loop
        playsInline
        preload="metadata"
        className="absolute inset-0 w-full h-full object-cover"
      />

      {/* Bottom gradient so the creator info / counts stay legible
          on bright photographic frames. */}
      <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/85 via-black/30 to-transparent pointer-events-none" />

      {/* Top-left mute toggle — stays visible regardless of fade. */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setMuted((m) => !m);
        }}
        aria-label={muted ? "Unmute clip" : "Mute clip"}
        aria-pressed={!muted}
        className="absolute top-3 left-3 z-30 h-9 w-9 rounded-full bg-black/65 backdrop-blur border border-white/30 inline-flex items-center justify-center text-white hover:bg-black/85 transition"
      >
        {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
      </button>

      {/* "Rendering…" badge — shown while the encode worker still owes
          this clip its final MP4 (renderStatus PENDING/RENDERING): what
          plays underneath is the un-encoded master, without the studio's
          filters/text/reaction composite. Same pill chrome as the mute
          toggle beside it; always visible, like the toggle. */}
      {(clip.renderStatus === "PENDING" ||
        clip.renderStatus === "RENDERING") && (
        <div className="absolute top-3 left-14 z-30 h-9 px-3 rounded-full bg-black/65 backdrop-blur border border-white/30 inline-flex items-center gap-1.5 text-white">
          <Loader2 size={12} className="animate-spin" />
          <span className="text-[11px] font-bold">Rendering…</span>
        </div>
      )}

      {/* Creator info — bottom-left, fades after 5s. */}
      <div
        className={cn(
          "absolute left-4 right-24 bottom-24 z-20 pointer-events-none",
          "transition-opacity duration-500 ease-out",
          chromeVisible ? "opacity-100" : "opacity-0"
        )}
      >
        <div className="flex items-center gap-2 mb-2">
          <Avatar
            src={clip.authorAvatarUrl}
            alt={clip.authorUsername}
            size={40}
            className="ring-2 ring-black"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1 min-w-0">
              <span className="text-[14px] font-extrabold text-white truncate">
                {clip.authorDisplayName}
              </span>
              {clip.authorBadges && clip.authorBadges.length > 0 && (
                <BadgeRow badges={clip.authorBadges} size={12} max={1} />
              )}
            </div>
            <div className="text-[12px] text-ink-300 truncate">
              @{clip.authorUsername}
            </div>
          </div>
        </div>
        <p className="text-[14px] text-white leading-snug line-clamp-3 drop-shadow font-semibold">
          {clip.title}
        </p>
        <div className="mt-1.5 text-[11px] text-ink-300 font-semibold tabular-nums">
          {formatViewCount(clip.views)} views · {clip.postedRel}
        </div>
        {/* Says WHY the rail is greyed — the only explanation a phone
            gets (no hover tooltips there). */}
        {!engageable && (
          <div className="mt-1 text-[11px] text-ink-400 font-semibold">
            <span className="max-lg:hidden">Likes, reposts and saves aren&apos;t available on this clip yet.</span>
            <span className="lg:hidden">Can&apos;t like, repost or save this clip right now.</span>
          </div>
        )}
      </div>

      {/* Engagement rail — vertical stack on the right edge,
          fades with the rest of the chrome. */}
      <div
        className={cn(
          "absolute right-3 bottom-24 z-20 flex flex-col items-center gap-3",
          "transition-opacity duration-500 ease-out",
          chromeVisible ? "opacity-100" : "opacity-0",
          chromeVisible ? "pointer-events-auto" : "pointer-events-none"
        )}
      >
        <ClipReactionButton
          liked={liked}
          userReactions={userReactions}
          count={likeCount}
          // The multi-emoji stack can't persist (one reaction per viewer
          // per post server-side) — demo fixtures only.
          pickerEnabled={localDemo}
          disabled={!engageable}
          disabledReason={readOnlyReason}
          onToggleLike={() => {
            // Plain heart tap: flip the like state and bump the count
            // optimistically. On a Post-backed clip the real like API
            // then answers (a bare POST lights a ❤️ server-side) and the
            // rail reconciles to its `liked` + `count`, or rolls back on
            // any failure (401 / 403 BLOCKED / 404 / 429 / offline) —
            // same grammar as PostCard.setReaction / clearReaction.
            // Demo fixtures keep the local-only toggle.
            if (!engageable || likeBusyRef.current) return;
            const next = !liked;
            setLiked(next);
            setLikeCount((c) => (next ? c + 1 : Math.max(0, c - 1)));
            if (!persistable) return;
            likeBusyRef.current = true;
            fetch(`/api/posts/${clip.postId}/like`, {
              method: next ? "POST" : "DELETE",
            })
              .then(async (res) => {
                if (!res.ok) throw new Error();
                // The write landed: adopt the server's answer (other
                // viewers' likes included). An unparseable body keeps the
                // optimistic state, which already says the same thing.
                const data = (await res.json().catch(() => null)) as {
                  liked?: boolean;
                  count?: number;
                } | null;
                if (typeof data?.liked === "boolean") setLiked(data.liked);
                if (typeof data?.count === "number") setLikeCount(data.count);
              })
              .catch(() => {
                setLiked(!next);
                setLikeCount((c) =>
                  next ? Math.max(0, c - 1) : c + 1
                );
              })
              .finally(() => {
                likeBusyRef.current = false;
              });
          }}
          onTogglePickedEmoji={(emoji: ReactionEmoji) => {
            // Add if not present, remove if it's already in the
            // stack — same handler powers both the picker AND
            // tapping a chip in the stack to remove it. Local-only:
            // reachable on demo fixtures alone (pickerEnabled above).
            if (!localDemo) return;
            setUserReactions((prev) =>
              prev.includes(emoji)
                ? prev.filter((e) => e !== emoji)
                : [...prev, emoji]
            );
          }}
        />
        <ActionButton
          label="Comment"
          // A Post-backed clip shows its Post's real reply count (the
          // thread the sheet lists). A clip with no count shows NO number
          // — the verb label renders instead; a 0 would read as a real
          // count. The demo number belongs to demo fixtures only.
          count={commentCount ?? (localDemo ? seededCount(42, demo) : undefined)}
          active={commentsOpen}
          onClick={() => setCommentsOpen(true)}
          icon={<MessageCircle size={22} />}
        />
        <ClipRepostMenu
          reposted={reposted}
          count={repostCount}
          disabled={!engageable}
          disabledReason={readOnlyReason}
          onRepost={() => {
            // Bare repost (no caption). Optimistic toggle, then the real
            // repost API on a Post-backed clip: reconcile to its
            // `reposted` + `count`, or roll back on failure (same
            // grammar as PostCard.toggleRepost). Demo fixtures keep the
            // local-only toggle.
            if (!engageable || repostBusyRef.current) return;
            const next = !reposted;
            setReposted(next);
            setRepostCount((c) => Math.max(0, c + (next ? 1 : -1)));
            if (!persistable) return;
            repostBusyRef.current = true;
            fetch(`/api/posts/${clip.postId}/repost`, {
              method: next ? "POST" : "DELETE",
            })
              .then(async (res) => {
                const data = (await res.json().catch(() => null)) as {
                  reposted?: boolean;
                  count?: number;
                  error?: unknown;
                } | null;
                // A refusal (403 BLOCKED, 404 for a post the viewer may not
                // read, …) rolls back AND says why — never a silent snap
                // back that reads as a tap that didn't register.
                if (!res.ok) {
                  setReposted(!next);
                  setRepostCount((c) => Math.max(0, c - (next ? 1 : -1)));
                  flashItemToast(
                    repostFailureMessage(res.status, data?.error, {
                      undo: !next,
                      subject: "clip",
                    })
                  );
                  return;
                }
                if (typeof data?.reposted === "boolean")
                  setReposted(data.reposted);
                if (typeof data?.count === "number")
                  setRepostCount(data.count);
              })
              .catch(() => {
                setReposted(!next);
                setRepostCount((c) => Math.max(0, c - (next ? 1 : -1)));
                flashItemToast(
                  next
                    ? "Couldn't repost — check your connection."
                    : "Couldn't undo the repost — check your connection."
                );
              })
              .finally(() => {
                repostBusyRef.current = false;
              });
          }}
          onQuote={() => setQuoteOpen(true)}
          onReact={() => openEditor("react")}
        />
        <ActionButton
          label="React"
          active={editorMode === "react"}
          activeColor="text-green-300"
          onClick={() => openEditor("react")}
          icon={<PictureInPicture2 size={22} />}
        />
        <ActionButton
          label="Bookmark"
          count={bookmarkCount}
          active={bookmarked}
          activeColor="text-yellow-300"
          disabled={!engageable}
          disabledReason={readOnlyReason}
          onClick={() => {
            // Optimistic toggle, then the real bookmarks API on a
            // Post-backed clip, rolled back on failure (same grammar as
            // PostCard.toggleBookmark). The route answers {ok} with no
            // count, so the ±1 stands on a 2xx — it started from the
            // Post's real count and the viewer's real state. Demo
            // fixtures keep the local-only toggle.
            if (!engageable || bookmarkBusyRef.current) return;
            const next = !bookmarked;
            setBookmarked(next);
            setBookmarkCount((c) => Math.max(0, c + (next ? 1 : -1)));
            if (!persistable) return;
            bookmarkBusyRef.current = true;
            fetch("/api/bookmarks", {
              method: next ? "POST" : "DELETE",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ postId: clip.postId }),
            })
              .then((res) => {
                if (!res.ok) throw new Error();
              })
              .catch(() => {
                setBookmarked(!next);
                setBookmarkCount((c) => Math.max(0, c - (next ? 1 : -1)));
              })
              .finally(() => {
                bookmarkBusyRef.current = false;
              });
          }}
          icon={
            <Bookmark
              size={22}
              fill={bookmarked ? "currentColor" : "none"}
            />
          }
        />
      </div>

      {/* Σ Create Clip CTA — bottom-center, blue variant of the
          shared pill. Lives in its own absolutely-positioned
          wrapper that does NOT participate in the chrome fade —
          the user should always see how to enter the editor. The
          pointer-events-none on the wrapper keeps empty bottom-
          edge space see-through; `pointer-events-auto` on the
          pill itself re-enables clicks. */}
      <div className="absolute inset-x-0 bottom-5 z-30 flex justify-center pointer-events-none">
        {/* Icon-only 52×52 Σ per the locked Clips-modal spec — the
            glyph alone is the brand's "create" affordance here; the
            label would fight the reel's full-bleed video. `compact`
            drops the label; the className upsizes the square from the
            compact default to the spec'd 52px tile (cn/twMerge lets
            these later classes win). */}
        <CreateClipPill
          variant="blue"
          compact
          aria-label="Create a clip from this video"
          className="pointer-events-auto h-[52px] w-[52px] rounded-2xl"
          onClick={(e) => {
            e.stopPropagation();
            openEditor("clip");
          }}
        />
      </div>

      {/* Comment drawer.
          The backdrop is only mounted while open so it can never
          accidentally intercept a click on the engagement rail
          when "closed but invisible".
          The drawer body stays mounted so the slide-up
          transition has something to animate, but uses inline
          `transform` + explicit `pointerEvents` instead of
          Tailwind's `translate-y-full` class — that way there's
          no ambiguity about whether the off-screen drawer can be
          clicked, and the closed-state behavior is identical
          across browsers. */}
      {commentsOpen && (
        <button
          type="button"
          aria-label="Close comments"
          className="absolute inset-0 z-40 bg-black/55"
          onClick={(e) => {
            e.stopPropagation();
            setCommentsOpen(false);
          }}
        />
      )}
      <div
        className="absolute inset-x-0 bottom-0 z-50 h-[68%] rounded-t-2xl bg-ink-800 border-t border-ink-700"
        style={{
          transform: commentsOpen
            ? "translateY(0)"
            : "translateY(100%)",
          transition: "transform 300ms ease-out",
          pointerEvents: commentsOpen ? "auto" : "none",
        }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Comments"
        aria-hidden={!commentsOpen}
      >
        <InteractiveCommentsSheet
          clipId={clip.id}
          // Fixture comments + the local composer belong to demo-reel
          // fixtures only (the rail's `localDemo` rule) — a REAL clip
          // never gets them, even with the demo switch on.
          fixtures={localDemo}
          // A Post-backed clip's comments are its Post's replies, read and
          // written through /api/posts/[id]/comments; null = read-only.
          postId={clip.postId ?? null}
          // The rail's stored count, so an all-filtered thread reads "No
          // comments to show", never "No comments yet".
          totalCount={commentCount}
          open={commentsOpen}
          onCommentPosted={() =>
            setCommentCount((c) => (typeof c === "number" ? c + 1 : c))
          }
          onClose={() => setCommentsOpen(false)}
        />
      </div>

      {/* Clip Studio — opens above the viewer from the Σ CTA (edit this
          clip) or the rail's React action (react OVER this clip: it
          becomes the base layer + the camera composites on top). The
          MockClip is mapped into the SpaceForClip shape the editor
          expects; reactionTo/reactionCatalog are memoized above so the
          studio's reset-on-open never refires mid-session.

          These are VIDEO clips, so the clip's video is handed to the
          studio as `recordedVideoUrl` — the same recorded-clip path the
          live room's Create Clip flow uses — making it the live base
          layer (trim scrubs it, speed/filters preview for real). `mode:
          "STAGE"` keeps the audio-space visuals (soundwave + host PFP)
          off the canvas AND out of the export payload. */}
      <CreateClipModal
        open={editorMode !== null}
        onClose={() => setEditorMode(null)}
        space={{
          id: clip.id,
          title: clip.title,
          backgroundUrl: clip.thumbnailUrl,
          mode: "STAGE",
          durationSec:
            clip.durationSec > 0
              ? clip.durationSec
              : (measuredDurationSec ?? undefined),
          audioPreviewUrl: clip.videoUrl,
          host: {
            username: clip.authorUsername,
            displayName: clip.authorDisplayName,
            avatarUrl: clip.authorAvatarUrl,
            badges: clip.authorBadges,
          },
        }}
        recordedVideoUrl={clip.videoUrl}
        reactionTo={editorMode === "react" ? reactionSource : null}
        reactionCatalog={reactionCatalog}
      />

      {/* Quote composer — opens when the user picks "Quote clip"
          from the rail's repost menu. The onSubmit here runs the
          REAL quote-post (POST /api/posts with quotedPostId — the
          same call CreatePostModal's quote flow makes); the composer
          closes only on a 2xx. A quote is its own Post, NOT a Repost
          row, so it no longer flips the rail's `reposted` state or
          bumps its count — that lit "reposted" for a row that didn't
          exist, read back as not-reposted on reload, and made "Undo
          repost" delete nothing (PostCard never counts quotes as
          reposts either). Demo fixtures have no Post row to quote, so
          they reject honestly instead of faking a publish (the
          composer surfaces the error inline). */}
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
        onSubmit={async (caption) => {
          if (!clip.postId) {
            throw new Error("This clip can't be quoted yet.");
          }
          const res = await fetch("/api/posts", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              body: caption || null,
              quotedPostId: clip.postId,
            }),
          });
          if (!res.ok) {
            // Mapped, never the raw code: this used to paint the literal
            // token (`BLOCKED`, `NOT_FOUND`) into the composer's error line.
            const data = await res.json().catch(() => ({}));
            throw new Error(
              quoteFailureMessage(res.status, data.error, { subject: "clip" })
            );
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
  disabled = false,
  disabledReason,
  onClick,
}: {
  icon: React.ReactNode;
  /** Metric under the icon. Omit for verb actions (React) — the label
   *  renders there instead, TikTok "Share"-style. */
  count?: number;
  label: string;
  active: boolean;
  activeColor?: string;
  /** Read-only: greyed, no count, taps do nothing. `disabledReason` is
   *  the tooltip / accessible name explaining why. */
  disabled?: boolean;
  disabledReason?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      title={disabled ? disabledReason : undefined}
      onClick={(e) => {
        e.stopPropagation();
        if (disabled) return;
        onClick();
      }}
      aria-label={disabled ? `${label}: ${disabledReason ?? "unavailable"}` : label}
      aria-pressed={disabled ? undefined : active}
      className={cn(
        "flex flex-col items-center gap-0.5 group",
        disabled && "opacity-50 cursor-not-allowed"
      )}
    >
      <span
        className={cn(
          "h-10 w-10 rounded-full bg-black/55 backdrop-blur border border-white/25 inline-flex items-center justify-center transition",
          !disabled && "group-hover:bg-black/80 group-active:scale-95",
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
        {/* No backing row, no number — a 0 would read as a real count. */}
        {disabled
          ? "—"
          : typeof count === "number"
            ? formatViewCount(count)
            : label}
      </span>
    </button>
  );
}

// CommentsSheet body now lives in
// `src/components/comments/InteractiveCommentsSheet.tsx` so the
// same per-comment Like + Reply experience powers both the
// ClipViewerModal here and the inline ClipsFeed sheet.
