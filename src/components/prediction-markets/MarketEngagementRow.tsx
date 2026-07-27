"use client";

// MarketEngagementRow — the six-button social engagement strip
// shown under Bet Yes/No on every cue card AND inside the
// ExpandedMarketModal. Each button:
//
//   • Heart      — toggle, fills rose when active
//   • Reply      — opens / scrolls to the chat panel; records a
//                  REPLY engagement event
//   • Repost     — toggle, switches to emerald when active.
//                  Dropdown opens "Repost" / "Quote post" / "React"
//                  — quote hands off to MarketQuoteComposer, react
//                  opens the Clip Studio over the market.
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
  Megaphone,
  MessageCircle,
  MoreVertical,
  PictureInPicture2,
  Quote,
  Repeat2,
  Send,
} from "lucide-react";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { seedDiamonds } from "@/components/launchpad/EngagementCounters";
import { createPortal } from "react-dom";
import { subscribeMarketChannel } from "@/lib/prediction-markets/marketChannelBus";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import {
  CALLOUT_BASE_REWARD,
  CALLOUT_COOLDOWN_MS,
  formatCalloutCooldown,
} from "@/lib/launchpad/callouts";
import {
  setCalloutCooldown,
  useCalloutCooldownRemaining,
} from "@/lib/launchpad/useCalloutCooldown";
import type { LivePredictionCardData } from "./LivePredictionCard";
import { MarketQuoteComposer } from "./MarketQuoteComposer";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import { reactionSourceFromMarket } from "@/lib/reaction-sources";
import type { ReactionSourceClip } from "@/lib/clip-studio";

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
  /** Suppress the Reply (comment) icon entirely. Used on surfaces
   *  where a compose input sits directly above the row (e.g. the
   *  Sigma-tokens right column) — the redundant comment button
   *  there reads as duplicate affordance. */
  hideReply?: boolean;
  /** Layout of the button strip.
   *   • "spread" (default) — `justify-between`, fills the full row.
   *     Used under cue cards + in the expanded modal where the row
   *     owns its own full-width band.
   *   • "cluster" — a tight, content-width group (even `gap`, no
   *     stretch). Used when the strip is dropped into a header bar
   *     beside other controls (the Sigma-tokens chat header), so the
   *     icons stay a compact cluster rather than spanning the bar. */
  layout?: "spread" | "cluster";
}

export function MarketEngagementRow({
  market,
  variant = "default",
  onReply,
  hideReply = false,
  layout = "spread",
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
  const [callOpen, setCallOpen] = useState(false);
  // Clip Studio in reaction mode over THIS market (repost menu →
  // React). State-held so the source stays referentially stable
  // while the studio is open.
  const [reactSource, setReactSource] = useState<ReactionSourceClip | null>(
    null
  );
  const [shareMenuOpen, setShareMenuOpen] = useState(false);
  // Round 37: the ◆ diamond metric (second-to-last slot) — the market's
  // seeded diamonds plus every fresh heart this session (a heart mints a
  // diamond, the cue-card economy).
  const [diamondBump, setDiamondBump] = useState(0);
  const diamondCount = seedDiamonds(market.id) + diamondBump;
  const repostBtnRef = useRef<HTMLDivElement>(null);
  // Viewport gate (perf, 2026-07-26): a feed of quoted market cards used
  // to open one Supabase channel + one engagement GET PER MOUNTED CARD,
  // visible or not. The row now hydrates and subscribes only while on
  // screen (±200px preload); scrolling away tears the channel down and
  // re-entering refetches, so a long feed holds a handful of
  // connections instead of dozens. Counts keep their last-known values
  // while off screen.
  const rootRef = useRef<HTMLDivElement>(null);
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setOnScreen(true); // no observer support — behave as before
      return;
    }
    const io = new IntersectionObserver(
      ([e]) => setOnScreen(e.isIntersecting),
      { rootMargin: "200px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const shareBtnRef = useRef<HTMLDivElement>(null);
  // 📣 Call feedback toast — { tone, text }. Auto-dismisses.
  const [callNotice, setCallNotice] = useState<{
    tone: "ok" | "cooldown";
    text: string;
  } | null>(null);
  const [portalReady, setPortalReady] = useState(false);
  const [calling, setCalling] = useState(false);
  // Shared 6h cooldown countdown (global per user across all buttons).
  const cooldownRemaining = useCalloutCooldownRemaining();
  useEffect(() => setPortalReady(true), []);
  useEffect(() => {
    if (!callNotice) return;
    const t = window.setTimeout(() => setCallNotice(null), 3800);
    return () => window.clearTimeout(t);
  }, [callNotice]);

  // Hydrate user-specific active state on mount. Counts come back
  // too — if they drifted from the bundled payload, server wins.
  // (Deferred until the row is on screen — see the viewport gate.)
  useEffect(() => {
    if (!onScreen) return;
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
  }, [market.slug, onScreen]);

  // Realtime — bump counts when ANY user engages. Same channel
  // the activity stream + bet route use, so one subscription per
  // mounted card covers everything.
  const supabase = useMemo(() => createClient(), []);
  useEffect(() => {
    if (!onScreen) return; // viewport gate — no subscription while off screen
    // Refcounted: supabase.channel(topic) hands back the SAME instance to
    // every row showing this market, so tearing it down directly here would
    // kill realtime for the other rows still on screen. The bus removes the
    // channel only when the last subscriber releases it.
    return subscribeMarketChannel(
      supabase,
      market.slug,
      "engagement:updated",
      (payload) => {
        const next = (payload as { counts?: EngagementCounts })?.counts;
        if (next) setCounts(next);
      }
    );
  }, [market.slug, supabase, onScreen]);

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
  ): Promise<boolean> {
    if (busy) return false;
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

    // Token cue cards ride this row through launchToPredictionShape with a
    // `t-` slug — there IS no PredictionMarket row behind them, so the POST
    // below would 404 and revert every ♥/repost/bookmark a beta user makes.
    // Until the launch-heart API lands, keep the optimistic local state
    // (the same behavior the grid cue cards get from useCardEngagement).
    if (market.slug?.startsWith("t-")) {
      setBusy(null);
      return true;
    }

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
        return false;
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
    return true;
  }

  function stop(e: React.MouseEvent) {
    e.stopPropagation();
  }

  function handleHeart(e: React.MouseEvent) {
    stop(e);
    // Round 37: a fresh heart mints a diamond into the row's ◆ metric
    // (the cue-card economy). The mint waits for the heart to actually
    // LAND — a failed POST used to revert the ♥ but leave the phantom ◆.
    const fresh = !activeKinds.has("HEART");
    void postEngagement("HEART").then((ok) => {
      if (ok && fresh) setDiamondBump((b) => b + 1);
    });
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
  function handleReact() {
    setRepostMenuOpen(false);
    setReactSource(reactionSourceFromMarket(market));
  }
  function handleBookmark(e: React.MouseEvent) {
    stop(e);
    postEngagement("BOOKMARK");
  }
  function handleCall(e: React.MouseEvent) {
    stop(e);
    if (calling) return;
    // Already on cooldown → surface the countdown, skip the composer.
    if (cooldownRemaining > 0) {
      setCallNotice({
        tone: "cooldown",
        text: `On cooldown — you can call again in ${formatCalloutCooldown(
          cooldownRemaining
        )}.`,
      });
      return;
    }
    // Quote-first flow: the composer opens BEFORE anything is recorded.
    // The call timestamp / MC baseline / +100 reward / 6h cooldown all
    // start at POST time — i.e. only after the user submits their call.
    setCallOpen(true);
  }
  async function submitCall(quote: string) {
    if (calling) return;
    setCalling(true);
    try {
      // Token cue cards adapt launches into this market shape with a
      // `t-` slug prefix (see launchToPredictionShape); everything
      // else is a real prediction market.
      const subjectKind = market.slug?.startsWith("t-") ? "TOKEN" : "MARKET";
      const res = await fetch("/api/callouts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          subjectKind,
          subjectId: market.id,
          subjectName: market.question,
          ...(quote ? { quote } : {}),
        }),
      });
      if (res.status === 429) {
        // Server-enforced 6h cooldown — not a retryable composer error:
        // close normally and show the countdown toast.
        const data = (await res.json().catch(() => ({}))) as {
          remainingMs?: number;
        };
        const remaining = data.remainingMs ?? CALLOUT_COOLDOWN_MS;
        setCalloutCooldown(remaining);
        setCallNotice({
          tone: "cooldown",
          text: `On cooldown — you can call again in ${formatCalloutCooldown(
            remaining
          )}.`,
        });
        return;
      }
      if (!res.ok) {
        // Throw → the composer stays open with the quote intact.
        throw new Error("Couldn't record your call — try again.");
      }
      const data = (await res.json().catch(() => ({}))) as { reward?: number };
      const reward = typeof data.reward === "number" ? data.reward : CALLOUT_BASE_REWARD;
      // Start the shared 6h countdown so every Call button greys out.
      setCalloutCooldown(CALLOUT_COOLDOWN_MS);
      setCallNotice({
        tone: "ok",
        text: `📣 Called! +${reward} Diamond Points — now climb, baby, climb 🚀`,
      });
      // Multiplier bonuses (+100/×1 to 10×, +200/×1 beyond) accrue
      // server-side via the resolver cron as the token climbs.
    } catch (e) {
      // Keep house copy for transport failures; composer shows the message.
      if (e instanceof Error && e.message.startsWith("Couldn't")) throw e;
      throw new Error("Network error — try again.");
    } finally {
      setCalling(false);
    }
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
        ref={rootRef}
        className={cn(
          "flex items-center",
          // "cluster" packs the icons into a tight, content-width group
          // (for the chat header bar); "spread" fills the row evenly
          // (the original cue-card / modal band).
          layout === "cluster"
            ? "gap-3.5"
            : cn("justify-between", compact ? "pt-1.5" : "pt-2")
        )}
        onClick={stop}
      >
        {/* Reply — suppressed via `hideReply` on surfaces where a
            compose input sits directly above the row (Sigma
            tokens). Removing it lets the remaining 4 icons spread
            evenly via the parent's justify-between. */}
        {!hideReply && (
          <EngagementButton
            icon={<MessageCircle size={iconSize} strokeWidth={2} />}
            count={counts.replyCount}
            active={false}
            activeClass="text-blue-300"
            label="Reply"
            onClick={handleReply}
            compact={compact}
          />
        )}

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
              className="absolute z-50 bottom-full right-0 mb-1.5 w-44 rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl py-1 animate-sigma-fade-in"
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
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  stop(e);
                  handleReact();
                }}
                className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
              >
                <PictureInPicture2 size={14} />
                React
              </button>
            </div>
          )}
        </div>

        {/* Heart — AFTER Repost, matching the caller-bubble (PostCard
            engagement bar) relative order: Reply · Repost · ♥ · … · ◆ ·
            ⋮. The strip used to lead with ♥, giving the timeline three
            competing metric orders (K2). */}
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

        {/* Call — 📣 megaphone. On cooldown the button greys out and
            shows the time remaining; otherwise it fires a call. The
            6h cooldown is global per user (shared across every Call
            button on screen). */}
        {cooldownRemaining > 0 ? (
          <button
            type="button"
            disabled
            aria-label={`On cooldown — call again in ${formatCalloutCooldown(
              cooldownRemaining
            )}`}
            title={`On cooldown — call again in ${formatCalloutCooldown(
              cooldownRemaining
            )}`}
            className={cn(
              "inline-flex items-center text-ink-600 cursor-not-allowed",
              compact ? "gap-1" : "gap-1.5"
            )}
          >
            <Megaphone size={iconSize + 1} strokeWidth={2} />
            <span
              className={cn(
                "font-bold tabular-nums",
                compact ? "text-[10px]" : "text-[11px]"
              )}
            >
              {formatCalloutCooldown(cooldownRemaining)}
            </span>
          </button>
        ) : (
          <EngagementButton
            icon={<Megaphone size={iconSize + 1} strokeWidth={2} />}
            count={0}
            active={false}
            activeClass="text-green-300"
            label="Call"
            onClick={handleCall}
            compact={compact}
          />
        )}

        {/* ◆ — the diamond metric, SECOND-TO-LAST (round 37 timeline
            grammar: heart first, diamond second-to-last, ⋮ vertical
            at the end). Borderless house idiom. */}
        <span
          data-testid="engagement-diamonds"
          className={cn(
            "inline-flex items-center font-bold tabular-nums text-green-300",
            compact ? "gap-1 text-[10px]" : "gap-1.5 text-[11px]"
          )}
          title={`${diamondCount.toLocaleString()} diamond reward points`}
        >
          <DiamondGlyph size={iconSize - 2} glow />
          <span key={diamondCount} className="sigma-count-pop">
            {diamondCount >= 1000
              ? `${(diamondCount / 1000).toFixed(1)}K`
              : diamondCount.toLocaleString()}
          </span>
        </span>

        {/* ⋮ menu — VERTICAL dots (round 37, the EllipsisVertical
            idiom), last slot. Bookmark + outbound distribution actions
            (Share / Copy link / Send via DM). Each share action records
            a SHARE engagement so the count + diamond rewards bump
            uniformly. */}
        <div ref={shareBtnRef} className="relative">
          <EngagementButton
            icon={<MoreVertical size={iconSize + 2} strokeWidth={2} />}
            count={counts.shareCount}
            active={false}
            activeClass="text-blue-300"
            label="More options"
            onClick={(e) => {
              stop(e);
              setShareMenuOpen((v) => !v);
            }}
            compact={compact}
          />
          {shareMenuOpen && (
            <div
              role="menu"
              aria-label="More options"
              className="absolute z-50 bottom-full right-0 mb-1.5 w-48 rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl py-1 animate-sigma-fade-in"
            >
              {/* Bookmark — moved here from the row (the row's 4th
                  slot is now the Call button). Toggles the bookmark
                  engagement just like the old inline button did. */}
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  setShareMenuOpen(false);
                  handleBookmark(e);
                }}
                className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
              >
                <Bookmark
                  size={14}
                  className={
                    activeKinds.has("BOOKMARK")
                      ? "fill-amber-400 text-amber-400"
                      : ""
                  }
                />
                {activeKinds.has("BOOKMARK") ? "Remove bookmark" : "Bookmark"}
              </button>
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

      {/* 📣 Call composer — the quote-first flow. Same modal grammar as
          the quote composer; the call is recorded (and the timer starts)
          only when the user submits. */}
      <MarketQuoteComposer
        open={callOpen}
        onClose={() => setCallOpen(false)}
        market={market}
        onSubmit={submitCall}
        title="Make your call"
        ctaLabel="📣 Call it"
        ctaBusyLabel="Calling…"
        placeholder="Add your thesis (optional)…"
        dialogLabel="Make your call"
        icon={<Megaphone size={14} className="text-green-300" />}
      />

      {/* Clip Studio in reaction mode — opened from the repost menu's
          React action. Lazy: nothing mounts until the first open. */}
      <ReactStudioLauncher
        source={reactSource}
        onClose={() => setReactSource(null)}
      />

      {/* 📣 Call feedback toast — bottom-center, above the modal
          (z-[260]). Confirms the award or surfaces the cooldown. */}
      {portalReady &&
        callNotice &&
        createPortal(
          <div
            className="fixed inset-x-0 bottom-6 z-[260] flex justify-center px-4 pointer-events-none"
            role="status"
            aria-live="polite"
          >
            <div
              className={cn(
                "pointer-events-auto max-w-sm rounded-2xl border px-4 py-2.5 text-[13px] font-bold text-center backdrop-blur",
                callNotice.tone === "ok"
                  ? "border-green-400/50 bg-black/90 text-green-200"
                  : "border-amber-400/50 bg-black/90 text-amber-200"
              )}
              style={{ boxShadow: "0 12px 40px rgba(0,0,0,0.6)" }}
            >
              {callNotice.text}
            </div>
          </div>,
          document.body
        )}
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
