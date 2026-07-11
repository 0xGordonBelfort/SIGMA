"use client";

// PoolEngagementRow — the heart + repost engagement control shared by every
// pool surface (Pools-tab table rows, Pools grid cue cards, and the For You
// feed's LiquidityRepostCard). It mirrors the token/clip engagement model:
//
//   • Heart  — rose heart + count, once-per-hour limit, flying diamond.
//   • Repost — a Repeat2 button that opens a small menu (Repost · Quote Post),
//     exactly like the clip RepostMenu. A pool can be reposted/quoted at most
//     ONCE (X-style): once done the control turns green and the menu offers
//     "Undo repost", which pulls the card back off the feed and decrements the
//     count. Quote Post opens a lightweight composer for a comment.
//
// Counts + the reposted flag come from usePoolEngagement (seed-by-poolId +
// shared delta store), so the SAME pool shows the SAME state everywhere and
// hearting/reposting on one surface instantly updates the others. Diamonds
// fly via the global rewards bus when present (DiamondRewardsProvider in
// AppShell); on surfaces without it the action still counts, just no anim.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Heart, PictureInPicture2, Quote, Repeat2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import { makeReactionSource } from "@/lib/reaction-sources";
import type { ReactionSourceClip } from "@/lib/clip-studio";
import { seedHearts, seedShares } from "./EngagementCounters";
import {
  clearRepost,
  heartPool,
  setRepost,
  usePoolEngagement,
} from "@/lib/poolEngagement";
import {
  addLiquidityRepost,
  removeLiquidityRepost,
  type LiquidityRepost,
} from "@/lib/liquidityReposts";

type RepostPayload = Omit<LiquidityRepost, "id" | "createdAt">;

function fmtCompact(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toLocaleString();
}

export function PoolEngagementRow({
  poolId,
  buildRepost,
  className,
}: {
  /** The pool's stable id — the sync + seed key. */
  poolId: string;
  /** Builds the feed-card payload for a repost or a quote (with the user's
   *  optional note). */
  buildRepost: (kind: "repost" | "quote", note?: string) => RepostPayload;
  className?: string;
}) {
  const rewards = useDiamondRewards();
  const heartRef = useRef<HTMLButtonElement>(null);
  const repostRef = useRef<HTMLButtonElement>(null);
  const menuWrapRef = useRef<HTMLDivElement>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [quoteText, setQuoteText] = useState("");
  // Clip Studio reaction source — state-held so the reference stays stable
  // while the studio is open.
  const [reactSource, setReactSource] = useState<ReactionSourceClip | null>(
    null
  );

  const baseHearts = seedHearts(poolId);
  const baseShares = seedShares(poolId);
  const { hearts, shares, hearted, reposted } = usePoolEngagement(
    poolId,
    baseHearts,
    baseShares
  );

  // Close the repost menu on outside tap / Escape (matches ClipRepostMenu).
  useEffect(() => {
    if (!menuOpen) return;
    const onPointer = (e: PointerEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const flyDiamond = () => {
    const rect = repostRef.current?.getBoundingClientRect() ?? null;
    if (rect) rewards?.rewardFromHeart({ heartRect: rect });
  };

  const onHeart = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!heartPool(poolId)) return; // once/hour
    const rect = heartRef.current?.getBoundingClientRect() ?? null;
    if (rect) rewards?.rewardFromHeart({ heartRect: rect });
  };

  const doRepost = () => {
    setMenuOpen(false);
    if (reposted) return;
    const id = addLiquidityRepost(buildRepost("repost"));
    if (setRepost(poolId, id)) flyDiamond();
  };

  const doUndo = () => {
    setMenuOpen(false);
    const id = clearRepost(poolId);
    if (id) removeLiquidityRepost(id);
  };

  const submitQuote = () => {
    if (reposted) {
      setQuoteOpen(false);
      return;
    }
    const id = addLiquidityRepost(buildRepost("quote", quoteText));
    if (setRepost(poolId, id)) flyDiamond();
    setQuoteOpen(false);
    setQuoteText("");
  };

  // React → Clip Studio in reaction mode; the pool's stat line renders as a
  // quote-card base (camera green-screen/PiP on top). buildRepost is pure —
  // it only assembles the payload, so it doubles as the subject snapshot.
  const doReact = () => {
    setMenuOpen(false);
    const p = buildRepost("repost");
    setReactSource(
      makeReactionSource({
        id: `pool-${poolId}`,
        title: `$${p.ticker}-SOL pool`,
        postText: `$${p.ticker}-SOL · ${(p.feeBps / 100).toFixed(
          2
        )}% fee · ${p.apr.toFixed(1)}% APR · $${fmtCompact(p.tvlUsd)} TVL`,
        author: {
          username: p.ticker.toLowerCase(),
          displayName: `$${p.ticker}-SOL Pool`,
          avatarUrl: p.imageUrl,
        },
      })
    );
  };

  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      {/* Heart — interactive, once/hour, earns a diamond. Always red. */}
      <button
        type="button"
        ref={heartRef}
        onClick={onHeart}
        aria-pressed={hearted}
        aria-label={
          hearted
            ? "Hearted — come back in an hour to earn another diamond"
            : "Heart this pool to earn a diamond"
        }
        title={`${hearts.toLocaleString()} hearts · tap to earn ${
          hearted ? "another " : "a "
        }diamond`}
        className={cn(
          "inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-extrabold tabular-nums ring-1 ring-inset transition-all duration-150 active:scale-90",
          hearted
            ? "bg-rose-500/25 text-rose-200 ring-rose-400/40 shadow-[0_0_12px_-2px_rgba(244,63,94,0.75)]"
            : "bg-rose-500/15 text-rose-300 ring-rose-400/20 hover:bg-rose-500/25 hover:text-rose-200 hover:ring-rose-400/40"
        )}
      >
        <Heart
          size={11}
          fill="currentColor"
          strokeWidth={0}
          className={cn("transition-transform duration-150", hearted && "scale-110")}
        />
        <span key={hearts} className="sigma-count-pop">
          {fmtCompact(hearts)}
        </span>
      </button>

      {/* Repost — opens a Repost · Quote Post menu; green once reposted. */}
      <div ref={menuWrapRef} className="relative">
        <button
          type="button"
          ref={repostRef}
          onClick={(e) => {
            e.stopPropagation();
            setMenuOpen((o) => !o);
          }}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-pressed={reposted}
          aria-label={reposted ? "Reposted — open repost options" : "Repost this pool"}
          title={`${shares.toLocaleString()} reposts${
            reposted ? " · you reposted this" : ""
          }`}
          className={cn(
            "inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-extrabold tabular-nums ring-1 ring-inset transition-all duration-150 active:scale-90",
            reposted
              ? "bg-[#22c55e]/25 text-[#86efac] ring-[#4ade80]/45 shadow-[0_0_12px_-2px_rgba(74,222,128,0.7)]"
              : "bg-[#22c55e]/15 text-[#86efac] ring-[#4ade80]/25 hover:bg-[#22c55e]/25 hover:text-white hover:ring-[#4ade80]/45"
          )}
        >
          <Repeat2 size={12} strokeWidth={2.5} />
          <span key={shares} className="sigma-count-pop">
            {fmtCompact(shares)}
          </span>
        </button>

        {menuOpen && (
          <div
            role="menu"
            aria-label="Repost options"
            className="absolute right-0 top-full z-30 mt-1 w-40 rounded-xl border border-ink-700 bg-ink-800 p-1 shadow-[0_20px_50px_-16px_rgba(0,0,0,0.85)] animate-sigma-fade-in"
          >
            {reposted ? (
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  e.stopPropagation();
                  doUndo();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold text-[#86efac] transition-colors hover:bg-white/[0.06]"
              >
                <Repeat2 size={14} /> Undo repost
              </button>
            ) : (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={(e) => {
                    e.stopPropagation();
                    doRepost();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold text-ink-200 transition-colors hover:bg-white/[0.06] hover:text-white"
                >
                  <Repeat2 size={14} /> Repost
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenuOpen(false);
                    setQuoteOpen(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold text-ink-200 transition-colors hover:bg-white/[0.06] hover:text-white"
                >
                  <Quote size={14} /> Quote Post
                </button>
              </>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={(e) => {
                e.stopPropagation();
                doReact();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold text-ink-200 transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <PictureInPicture2 size={14} /> React
            </button>
          </div>
        )}
      </div>

      {quoteOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[300] flex items-center justify-center p-4"
            onClick={(e) => {
              e.stopPropagation();
              setQuoteOpen(false);
            }}
          >
            <div className="absolute inset-0 bg-black/55 backdrop-blur-sm" />
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative w-full max-w-[440px] rounded-2xl border border-white/10 bg-ink-900/95 p-4 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)] backdrop-blur-xl"
            >
              <div className="mb-3 flex items-center justify-between">
                <div className="inline-flex items-center gap-2 text-[14px] font-extrabold text-white">
                  <Quote size={15} className="text-[#86efac]" /> Quote Post
                </div>
                <button
                  type="button"
                  onClick={() => setQuoteOpen(false)}
                  aria-label="Close"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/[0.06] text-ink-300 transition hover:bg-white/10 hover:text-white"
                >
                  <X size={15} />
                </button>
              </div>
              <textarea
                autoFocus
                value={quoteText}
                onChange={(e) => setQuoteText(e.target.value)}
                placeholder="Add a comment…"
                rows={3}
                className="w-full resize-none rounded-xl border border-ink-700 bg-ink-800 px-3 py-2.5 text-[14px] text-white placeholder:text-ink-500 focus:border-[#4ade80]/55 focus:outline-none"
              />
              <div className="mt-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setQuoteOpen(false)}
                  className="rounded-xl px-3 py-2 text-[13px] font-bold text-ink-300 transition hover:bg-white/[0.06] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={submitQuote}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#22c55e] px-4 py-2 text-[13px] font-extrabold text-white transition hover:bg-[#4ade80] active:scale-95"
                >
                  <Quote size={14} /> Quote Post
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Clip Studio in reaction mode — opened from the repost menu's
          React action. Lazy: nothing mounts until the first open. */}
      <ReactStudioLauncher
        source={reactSource}
        onClose={() => setReactSource(null)}
      />
    </div>
  );
}
