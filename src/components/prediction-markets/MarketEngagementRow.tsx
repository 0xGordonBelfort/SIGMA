"use client";

// MarketEngagementRow — the six-button social engagement strip
// shown under Bet Yes/No on every cue card AND inside the
// ExpandedMarketModal. Each button:
//
//   • Heart      — toggle, fills rose when active
//   • Reply      — opens / scrolls to the chat panel; records a
//                  REPLY engagement event
//   • Repost     — toggle, switches to emerald when active.
//                  Dropdown opens "Repost" / "Quote post" — quote
//                  hands off to MarketQuoteComposer.
//   • Bookmark   — toggle, fills amber when active
//   • Share      — fires navigator.share (or clipboard fallback)
//                  + records a SHARE engagement event
//
// Wire-up:
//   • POSTs to /api/prediction-markets/[slug]/engagement with
//     `{ kind, caption? }`. Server-side schema + counter bumps
//     live in the previous sub-commit.
//   • Optimistic UI — count + active state update instantly on
//     click, revert on POST failure. Then the server's authoritative
//     `counts` from the response overrides.
//   • Realtime — subscribes to `prediction-market:${slug}` for
//     `engagement:updated` events broadcast by OTHER users, so
//     counts move live across viewers.
//   • Points — each engagement row earns the user diamonds via
//     the existing computePointsForUser() aggregator (no separate
//     write; row-count × constant pattern).

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  Copy,
  Heart,
  Link as LinkIcon,
  MessageCircle,
  MoreHorizontal,
  Quote,
  Repeat2,
  Send,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import type { LivePredictionCardData } from "./LivePredictionCard";
import { MarketQuoteComposer } from "./MarketQuoteComposer";

interface EngagementCounts {
  heartCount: number;
  replyCount: number;
  repostCount: number;
  bookmarkCount: number;
  shareCount: number;
}

type EngagementKind =
  | "HEART"
  | "REPLY"
  | "REPOST"
  | "QUOTE"
  | "BOOKMARK"
  | "SHARE";

const TOGGLE_KINDS: ReadonlySet<EngagementKind> = new Set([
  "HEART",
  "REPOST",
  "BOOKMARK",
] as const);

export interface MarketEngagementRowProps {
  market: LivePredictionCardData;
  /** `compact` mode renders smaller icons + tighter spacing for
   *  the grid view (280px cards). `default` for banner cue cards
   *  and the expanded modal. */
  variant?: "compact" | "default";
  /** Optional callback fired when the user taps Reply — caller
   *  may scroll the chat panel into view, focus the compose
   *  input, etc. If omitted, the REPLY engagement event still
   *  records but no UI side-effect fires. */
  onReply?: () => void;
}

export function MarketEngagementRow({
  market,
  variant = "default",
  onReply,
}: MarketEngagementRowProps) {
  // Seed counts from the bundled market payload so cold render
  // has data immediately. GET /engagement hydrates active toggle
  // state (heart / repost / bookmark) on mount.
  const [counts, setCounts] = useState<EngagementCounts>(() => ({
    heartCount: market.heartCount ?? 0,
    replyCount: market.replyCount ?? 0,
    repostCount: market.repostCount ?? 0,
    bookmarkCount: market.bookmarkCount ?? 0,
    shareCount: market.shareCount ?? 0,
  }));
  const [activeKinds, setActiveKinds] = useState<Set<EngagementKind>>(
    () => new Set<EngagementKind>()
  );
  const [busy, setBusy] = useState<EngagementKind | null>(null);
  const [repostMenuOpen, setRepostMenuOpen] = useState(false);
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [shareMenuOpen, setShareMenuOpen] = useState(false);
  const repostBtnRef = useRef<HTMLDivElement>(null);
  const shareBtnRef = useRef<HTMLDivElement>(null);

  // Hydrate user-specific active state on mount. Counts come back
  // too — if they drifted from the bundled payload, server wins.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/prediction-markets/${market.slug}/engagement`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          ok?: boolean;
          counts?: EngagementCounts;
          activeKinds?: string[];
        };
        if (cancelled) return;
        if (data.counts) setCounts(data.counts);
        if (Array.isArray(data.activeKinds)) {
          setActiveKinds(
            new Set(data.activeKinds.filter(isToggleKind))
          );
        }
      } catch {
        // Silent — leave bundled counts in place.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [market.slug]);

  // Realtime — bump counts when ANY user engages. Same channel
  // the activity stream + bet route use, so one subscription per
  // mounted card covers everything.
  const supabase = useMemo(() => createClient(), []);
  useEffect(() => {
    const channel = supabase
      .channel(`prediction-market:${market.slug}`)
      .on("broadcast", { event: "engagement:updated" }, ({ payload }) => {
        const next = (payload as { counts?: EngagementCounts })?.counts;
        if (next) setCounts(next);
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [market.slug, supabase]);

  // Outside-tap closes both the repost dropdown and the share
  // dropdown. Single listener pair handles both menus.
  useEffect(() => {
    if (!repostMenuOpen && !shareMenuOpen) return;
    function onPointer(e: PointerEvent) {
      const target = e.target as Node;
      if (
        repostMenuOpen &&
        repostBtnRef.current &&
        !repostBtnRef.current.contains(target)
      ) {
        setRepostMenuOpen(false);
      }
      if (
        shareMenuOpen &&
        shareBtnRef.current &&
        !shareBtnRef.current.contains(target)
      ) {
        setShareMenuOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setRepostMenuOpen(false);
        setShareMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [repostMenuOpen, shareMenuOpen]);

  async function postEngagement(
    kind: EngagementKind,
    opts?: { caption?: string }
  ) {
    if (busy) return;
    setBusy(kind);

    // Optimistic update.
    const isToggle = TOGGLE_KINDS.has(kind);
    const wasActive = activeKinds.has(kind);
    const countKey = kindToCountKey(kind);
    const optimisticDelta = isToggle ? (wasActive ? -1 : 1) : 1;

    if (isToggle) {
      setActiveKinds((prev) => {
        const next = new Set(prev);
        if (wasActive) next.delete(kind);
        else next.add(kind);
        return next;
      });
    }
    setCounts((prev) => ({
      ...prev,
      [countKey]: Math.max(0, prev[countKey] + optimisticDelta),
    }));

    try {
      const res = await fetch(
        `/api/prediction-markets/${market.slug}/engagement`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind,
            ...(opts?.caption ? { caption: opts.caption } : {}),
          }),
        }
      );
      if (!res.ok) {
        // Revert.
        if (isToggle) {
          setActiveKinds((prev) => {
            const next = new Set(prev);
            if (wasActive) next.add(kind);
            else next.delete(kind);
            return next;
          });
        }
        setCounts((prev) => ({
          ...prev,
          [countKey]: Math.max(0, prev[countKey] - optimisticDelta),
        }));
      } else {
        const data = (await res.json()) as {
          counts?: EngagementCounts;
        };
        if (data.counts) setCounts(data.counts);
      }
    } catch {
      // Silent — leave the optimistic update in place. The
      // realtime broadcast (when it arrives from the server's
      // POV) will reconcile.
    } finally {
      setBusy(null);
    }
  }

  function stop(e: React.MouseEvent) {
    e.stopPropagation();
  }

  function handleHeart(e: React.MouseEvent) {
    stop(e);
    postEngagement("HEART");
  }
  function handleReply(e: React.MouseEvent) {
    stop(e);
    onReply?.();
    postEngagement("REPLY");
  }
  function handleRepostMenuToggle(e: React.MouseEvent) {
    stop(e);
    setRepostMenuOpen((v) => !v);
  }
  function handleDirectRepost() {
    setRepostMenuOpen(false);
    postEngagement("REPOST");
  }
  function handleQuotePost() {
    setRepostMenuOpen(false);
    setQuoteOpen(true);
  }
  function handleQuoteSubmit(caption: string) {
    postEngagement("QUOTE", { caption });
  }
  function handleBookmark(e: React.MouseEvent) {
    stop(e);
    postEngagement("BOOKMARK");
  }
  function buildShareUrl() {
    return typeof window !== "undefined"
      ? `${window.location.origin}/prediction-markets#${market.slug}`
      : undefined;
  }
  function handleShareNative() {
    const url = buildShareUrl();
    if (typeof navigator !== "undefined" && navigator.share) {
      navigator
        .share({
          title: market.question,
          text: `Trading "${market.question}" on Sigma`,
          ...(url ? { url } : {}),
        })
        .catch(() => {});
    } else if (url && typeof navigator !== "undefined" && navigator.clipboard) {
      // Fallback when there's no native share sheet (desktop).
      navigator.clipboard.writeText(url).catch(() => {});
    }
    setShareMenuOpen(false);
    postEngagement("SHARE");
  }
  function handleCopyLink() {
    const url = buildShareUrl();
    if (url && typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(url).catch(() => {});
    }
    setShareMenuOpen(false);
    postEngagement("SHARE");
  }
  function handleSendDM() {
    // Placeholder until /messages compose-with-prefilled-content
    // lands. For now record the share intent + copy the URL so
    // the user can paste into any DM destination they pick.
    const url = buildShareUrl();
    if (url && typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(url).catch(() => {});
    }
    setShareMenuOpen(false);
    postEngagement("SHARE");
  }

  const compact = variant === "compact";
  const iconSize = compact ? 13 : 15;

  return (
    <>
      <div
        className={cn(
          "flex items-center justify-between",
          compact ? "pt-1.5" : "pt-2"
        )}
        onClick={stop}
      >
        {/* Heart */}
        <EngagementButton
          icon={
            <Heart
              size={iconSize}
              className={
                activeKinds.has("HEART") ? "fill-rose-400 text-rose-400" : ""
              }
              strokeWidth={2}
            />
          }
          count={counts.heartCount}
          active={activeKinds.has("HEART")}
          activeClass="text-rose-300"
          label={activeKinds.has("HEART") ? "Unheart" : "Heart"}
          onClick={handleHeart}
          compact={compact}
        />

        {/* Reply */}
        <EngagementButton
          icon={<MessageCircle size={iconSize} strokeWidth={2} />}
          count={counts.replyCount}
          active={false}
          activeClass="text-blue-300"
          label="Reply"
          onClick={handleReply}
          compact={compact}
        />

        {/* Repost — chevron-down menu with Repost + Quote post */}
        <div ref={repostBtnRef} className="relative">
          <EngagementButton
            icon={
              <Repeat2
                size={iconSize + 1}
                className={
                  activeKinds.has("REPOST") ? "text-emerald-300" : ""
                }
                strokeWidth={2}
              />
            }
            count={counts.repostCount}
            active={activeKinds.has("REPOST")}
            activeClass="text-emerald-300"
            label="Repost"
            onClick={handleRepostMenuToggle}
            compact={compact}
          />
          {repostMenuOpen && (
            <div
              role="menu"
              aria-label="Repost options"
              className="absolute z-50 bottom-full right-0 mb-1.5 w-44 rounded-2xl border border-ink-600 bg-black shadow-2xl py-1 animate-sigma-fade-in"
            >
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  stop(e);
                  handleDirectRepost();
                }}
                className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
              >
                <Repeat2 size={14} />
                {activeKinds.has("REPOST") ? "Undo repost" : "Repost"}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  stop(e);
                  handleQuotePost();
                }}
                className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
              >
                <Quote size={14} />
                Quote post
              </button>
            </div>
          )}
        </div>

        {/* Bookmark */}
        <EngagementButton
          icon={
            <Bookmark
              size={iconSize}
              className={
                activeKinds.has("BOOKMARK")
                  ? "fill-amber-400 text-amber-400"
                  : ""
              }
              strokeWidth={2}
            />
          }
          count={counts.bookmarkCount}
          active={activeKinds.has("BOOKMARK")}
          activeClass="text-amber-300"
          label={
            activeKinds.has("BOOKMARK") ? "Remove bookmark" : "Bookmark"
          }
          onClick={handleBookmark}
          compact={compact}
        />

        {/* Share — 3-dot menu matching the timeline post pattern.
            Click opens Share / Copy link / Send via DM. Each
            picks a different distribution path but ALL three
            record a SHARE engagement so the count + diamond
            rewards bump uniformly. Prediction markets can't be
            deleted or edited by viewers, so the menu stays
            focused on outbound distribution actions only. */}
        <div ref={shareBtnRef} className="relative">
          <EngagementButton
            icon={<MoreHorizontal size={iconSize + 2} strokeWidth={2} />}
            count={counts.shareCount}
            active={false}
            activeClass="text-blue-300"
            label="Share menu"
            onClick={(e) => {
              stop(e);
              setShareMenuOpen((v) => !v);
            }}
            compact={compact}
          />
          {shareMenuOpen && (
            <div
              role="menu"
              aria-label="Share options"
              className="absolute z-50 bottom-full right-0 mb-1.5 w-48 rounded-2xl border border-ink-600 bg-black shadow-2xl py-1 animate-sigma-fade-in"
            >
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  stop(e);
                  handleShareNative();
                }}
                className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
              >
                <Send size={14} />
                Share
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  stop(e);
                  handleCopyLink();
                }}
                className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
              >
                <LinkIcon size={14} />
                Copy link
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  stop(e);
                  handleSendDM();
                }}
                className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
              >
                <Copy size={14} />
                Send via DM
              </button>
            </div>
          )}
        </div>
      </div>

      <MarketQuoteComposer
        open={quoteOpen}
        onClose={() => setQuoteOpen(false)}
        market={market}
        onSubmit={handleQuoteSubmit}
      />
    </>
  );
}

function EngagementButton({
  icon,
  count,
  active,
  activeClass,
  label,
  onClick,
  compact,
}: {
  icon: React.ReactNode;
  count: number;
  active: boolean;
  activeClass: string;
  label: string;
  onClick: (e: React.MouseEvent) => void;
  compact: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex items-center transition-all duration-150 active:scale-[0.92]",
        compact ? "gap-1" : "gap-1.5",
        active ? activeClass : "text-ink-400 hover:text-white"
      )}
    >
      {icon}
      {count > 0 && (
        <span
          className={cn(
            "font-bold tabular-nums",
            compact ? "text-[10px]" : "text-[11px]"
          )}
        >
          {formatEngagementCount(count)}
        </span>
      )}
    </button>
  );
}

function kindToCountKey(kind: EngagementKind): keyof EngagementCounts {
  switch (kind) {
    case "HEART":
      return "heartCount";
    case "REPLY":
      return "replyCount";
    case "REPOST":
    case "QUOTE":
      return "repostCount"; // QUOTE shares repostCount per the backend
    case "BOOKMARK":
      return "bookmarkCount";
    case "SHARE":
      return "shareCount";
  }
}

function isToggleKind(k: string): k is "HEART" | "REPOST" | "BOOKMARK" {
  return k === "HEART" || k === "REPOST" || k === "BOOKMARK";
}

/** Same compact-count formatter pattern used elsewhere in the
 *  prediction-markets surface (heart counter on the pinned card,
 *  etc.). Keeps the engagement row narrow at high counts. */
function formatEngagementCount(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}K`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

/* ── CompactSocialMetrics — display-only strip for cue cards ──
 *
 * Renders `♡ 218 · 💬 47 · ↻ 12` inline. NO buttons, NO state, NO
 * realtime subscription — pure read-out from the bundled market
 * payload. Full engagement actions (with subscription, optimistic
 * UI, dropdowns, quote composer) live in MarketEngagementRow,
 * which is mounted ONLY in the pinned right rail + expanded
 * modal now.
 */
export function CompactSocialMetrics({
  market,
}: {
  market: LivePredictionCardData;
}) {
  const heart = market.heartCount ?? 0;
  const reply = market.replyCount ?? 0;
  const repost = market.repostCount ?? 0;
  return (
    <span className="inline-flex items-center gap-2 text-ink-400 shrink-0">
      <span className="inline-flex items-center gap-1" title={`${heart} hearts`}>
        <Heart size={10} strokeWidth={2} />
        <span className="text-[10px] font-bold tabular-nums">
          {formatEngagementCount(heart)}
        </span>
      </span>
      <span className="inline-flex items-center gap-1" title={`${reply} replies`}>
        <MessageCircle size={10} strokeWidth={2} />
        <span className="text-[10px] font-bold tabular-nums">
          {formatEngagementCount(reply)}
        </span>
      </span>
      <span className="inline-flex items-center gap-1" title={`${repost} reposts`}>
        <Repeat2 size={11} strokeWidth={2} />
        <span className="text-[10px] font-bold tabular-nums">
          {formatEngagementCount(repost)}
        </span>
      </span>
    </span>
  );
}
