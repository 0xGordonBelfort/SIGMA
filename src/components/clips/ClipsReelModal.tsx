"use client";

// TikTok-style Clips modal — the surface the LeftSidebar "Clips" nav row
// opens. Full-bleed portrait frame, vertical snap-scroll reel (no
// carousel), engagement rail on the right of every clip.
//
// This component owns the DATA concern only: it fetches the real clips
// from GET /api/clips when opened, shapes the rows into the MockClip VM
// every clip surface speaks, and hands the reel to ClipViewerModal — the
// live immersive viewer (autoplay-on-snap, idle-fading chrome, hearts +
// comments + repost + React rail, Σ Create CTA, comment sheet). The
// reel itself (ClipReel, exported from ClipViewerModal.tsx) is the same
// component the /clips route hosts in its in-page 520×910 frame —
// one reel implementation, pixel-identical everywhere.
//
// States:
//   • loading — same portrait frame with a pulsing Σ so the swap to the
//     real reel doesn't jump.
//   • empty/error — honest copy + a Close button (outside demo mode the
//     Clip table can legitimately be empty).
//   • loaded — ClipViewerModal with the full reel, starting on the
//     most-viewed clip (API order).
//
// With the viewer's demo switch on an empty/errored fetch falls back to
// the demo reel so investor demos never show a dead end. Like the /clips
// page, this surface is real-first — real clips win whenever they exist.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { ClipViewerModal } from "@/components/post/ClipViewerModal";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { demoReelClips } from "@/lib/clips/demoClips";
import type { MockClip } from "@/lib/mock-content";

interface Props {
  open: boolean;
  onClose: () => void;
}

/** Row shape GET /api/clips returns (Clip + author include). */
interface ApiClip {
  id: string;
  title: string;
  videoUrl: string;
  thumbnailUrl: string | null;
  durationSec: number | null;
  views: number;
  createdAt: string;
  /** Render lifecycle (PENDING → RENDERING → READY | FAILED); null =
   *  plain upload. Until READY the videoUrl is the un-encoded master. */
  renderStatus: string | null;
  /** Backing timeline Post — present for clips created after the
   *  backing-post rollout (and for older ones once the backfill script has
   *  run). Quote / repost / reply target this id. */
  postId: string | null;
  author: {
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
}

/** Same relative-time shaping the /clips page applies server-side. */
function relTime(iso: string): string {
  const s = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const days = Math.floor(h / 24);
  return days < 7 ? `${days}d` : `${Math.floor(days / 7)}w`;
}

function shapeClip(c: ApiClip, demo: boolean): MockClip {
  return {
    id: c.id,
    // Threads the backing post through so the reel's quote/repost actions
    // hit the real APIs instead of degrading to a local-only toggle.
    postId: c.postId ?? undefined,
    title: c.title,
    // Same rule as /clips: never substitute a random stock photo for a real
    // clip's poster. Demo seam only (the viewer's switch).
    thumbnailUrl:
      c.thumbnailUrl ??
      (demo ? `https://picsum.photos/seed/clip-${c.id}/640/360` : null),
    videoUrl: c.videoUrl,
    durationSec: c.durationSec ?? 0,
    views: c.views,
    likes: 0,
    authorUsername: c.author.username,
    authorDisplayName: c.author.displayName ?? c.author.username,
    authorAvatarUrl: c.author.avatarUrl ?? "",
    postedRel: relTime(c.createdAt),
    renderStatus: c.renderStatus,
  };
}

/** Fetch + shape the reel's clips from GET /api/clips while `active`.
 *  Returns `null` while the fetch is in flight; an empty array is a
 *  real (honest) result. Real-first — the demo reel only backfills an
 *  empty/errored fetch with the viewer's demo switch on (read here from
 *  the page's pinned switch). Resets to `null` when inactive so
 *  a re-activation can never surface a stale reel. Shared by this
 *  modal and the dock's ClipsModule. */
export function useFetchedClips(active: boolean): {
  clips: MockClip[] | null;
  /** True when the last fetch FAILED (≠ an empty reel). */
  error: boolean;
  reload: () => void;
} {
  const [clips, setClips] = useState<MockClip[] | null>(null);
  // A failed/refused fetch is NOT an empty reel — the two used to render
  // the same "No clips yet" copy with no retry.
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const demo = useDemoMode();

  useEffect(() => {
    if (!active) {
      setClips(null);
      return;
    }
    let cancelled = false;
    setClips(null);
    (async () => {
      let shaped: MockClip[] = [];
      let failed = false;
      try {
        const res = await fetch("/api/clips");
        if (res.ok) {
          const data = (await res.json()) as { clips?: ApiClip[] };
          shaped = (data.clips ?? []).map((c) => shapeClip(c, demo));
        } else {
          failed = true;
        }
      } catch {
        failed = true;
      }
      if (!cancelled) {
        setLoadError(failed);
        // demoReelClips(demo) is itself gated on the viewer's switch
        // (returns [] with it off), so this can never backfill a real
        // empty reel.
        setClips(shaped.length === 0 && demo ? demoReelClips(demo) : shaped);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [active, reloadKey, demo]);

  return {
    clips,
    error: loadError,
    reload: () => {
      setClips(null);
      setLoadError(false);
      setReloadKey((k) => k + 1);
    },
  };
}

export function ClipsReelModal({ open, onClose }: Props) {
  const { clips, error: loadError, reload } = useFetchedClips(open);

  // Body scroll lock + Esc for the FULL open lifetime — the loading/
  // empty shell must behave like the viewer it mimics, not just look
  // like it. Overlapping with ClipViewerModal's identical effect is
  // safe: the child captures "hidden" as its prev and its cleanup runs
  // first, so the original overflow is always restored.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    // The shell itself is `hidden lg:*`, so dropping below the lg breakpoint
    // (resize / rotate) would hide the whole modal — close button included —
    // while this lock kept the page unscrollable. Close on the breakpoint
    // change so the user is never trapped behind an invisible modal.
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

  if (!open) return null;

  if (clips && clips.length > 0) {
    return (
      <ClipViewerModal
        open
        onClose={onClose}
        clips={clips}
        initialClipId={clips[0].id}
      />
    );
  }

  // Loading / empty shell — the exact frame recipe ClipViewerModal uses
  // (same size, border, shadow, z-layer) so the reel swap is seamless.
  return createPortal(
    <div
      className="fixed inset-0 z-[110] hidden lg:flex items-center justify-center px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-label="Clips"
    >
      <button
        type="button"
        aria-label="Close clips"
        onClick={onClose}
        className="absolute inset-0 bg-black/90 backdrop-blur-md cursor-default"
      />
      <div
        className="relative rounded-3xl border border-ink-700 bg-black overflow-hidden flex items-center justify-center"
        style={{
          width: "min(500px, 90vw)",
          height: "min(95vh, 1080px)",
          boxShadow:
            "0 32px 80px rgba(0, 0, 0, 0.85), 0 0 0 1px rgba(255, 255, 255, 0.06)",
        }}
      >
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="absolute top-3 right-3 z-50 h-9 w-9 rounded-full bg-black/65 backdrop-blur border border-white/30 inline-flex items-center justify-center text-white hover:bg-black/85 transition"
        >
          <X size={16} />
        </button>

        {clips === null ? (
          // Loading — pulsing Σ, same glyph the create CTA carries.
          <span
            className="text-5xl font-black text-green-400/80 animate-pulse select-none"
            aria-label="Loading clips"
          >
            Σ
          </span>
        ) : (
          <div className="px-8 text-center">
            <p className="text-sm font-semibold text-ink-200 mb-1">
              {loadError ? "Couldn't load clips" : "No clips yet"}
            </p>
            <p className="text-xs text-ink-400 max-w-[18rem] mx-auto">
              {loadError
                ? "Something went wrong fetching the reel."
                : "Clips land here once creators record Spaces and cut highlights — or React to any post to create the first one."}
            </p>
            {loadError && (
              <button
                type="button"
                onClick={reload}
                className="mt-3 rounded-full border border-ink-600 px-4 py-1.5 text-xs font-bold text-white transition hover:bg-white/[0.06]"
              >
                Try again
              </button>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
