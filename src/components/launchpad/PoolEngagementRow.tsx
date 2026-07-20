"use client";

// PoolEngagementRow — the engagement cluster shared by every pool surface
// (Pools-tab table rows, Pools grid cue cards). Round 36 redesign:
//
//   • ♥ — a PLAIN rose heart icon + count (the r-old bubble/chip plate is
//     gone). Tap = once-per-hour heart, firing the app-standard reward
//     sequence: a heart floats up, the diamond burst explodes, and one
//     diamond FLIES to this row's ◆ counter (creatorRect target on the
//     DiamondRewards bus) alongside the standard footer-PTS flight.
//   • ◆ — NEW: the pool's diamond metric, in the house borderless idiom
//     (glowing DiamondGlyph + green count, sigma-count-pop on change).
//     Diamonds = the pool's seed + every heart earned over the baseline
//     (a heart mints a diamond — the cue-card economy).
//   • ⇄ — the repost count as a PLAIN icon (the bubble/chip + its little
//     3-item menu are GONE — matching the white-icon idiom of the Chart/
//     Swap neighbors). Tap = instant Post / Undo toggle (green while
//     reposted). The full action set lives in the standardized ⋮
//     (PoolItemMenu below), which hosts mount to the RIGHT of the ＋ Add
//     button.
//
// Counts + the reposted flag come from usePoolEngagement (seed-by-poolId +
// shared delta store), so the SAME pool shows the SAME state everywhere and
// hearting/reposting on one surface instantly updates the others.

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Heart, Quote, Repeat2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import { makeReactionSource } from "@/lib/reaction-sources";
import type { ReactionSourceClip } from "@/lib/clip-studio";
import { ItemActionsMenu } from "./ItemActionsMenu";
import { flashItemToast, standardItemActions } from "./standardItemActions";
import { seedDiamonds, seedHearts, seedShares } from "./EngagementCounters";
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
  const diamondRef = useRef<HTMLSpanElement>(null);

  const baseHearts = seedHearts(poolId);
  const baseShares = seedShares(poolId);
  const { hearts, shares, hearted, reposted } = usePoolEngagement(
    poolId,
    baseHearts,
    baseShares
  );
  // A heart mints a diamond (the cue-card economy): the displayed metric is
  // the seed plus every heart earned over the baseline, so it increments in
  // lockstep with the flight landing on the counter — on every surface.
  const diamonds = seedDiamonds(poolId) + Math.max(0, hearts - baseHearts);

  const onHeart = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!heartPool(poolId)) return; // once/hour
    const rect = heartRef.current?.getBoundingClientRect() ?? null;
    if (rect) {
      // Heart floats up + burst at the heart; one diamond flies to THIS
      // row's ◆ counter; the bus adds the standard footer-PTS flight.
      rewards?.rewardFromHeart({
        heartRect: rect,
        creatorRect: diamondRef.current?.getBoundingClientRect() ?? null,
      });
    }
  };

  // Instant Post / Undo toggle — the choice-menu lives in the ⋮ now.
  const onRepostToggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (reposted) {
      const id = clearRepost(poolId);
      if (id) removeLiquidityRepost(id);
      return;
    }
    const id = addLiquidityRepost(buildRepost("repost"));
    if (setRepost(poolId, id)) {
      const rect = repostRef.current?.getBoundingClientRect() ?? null;
      if (rect) {
        rewards?.rewardFromHeart({
          heartRect: rect,
          creatorRect: diamondRef.current?.getBoundingClientRect() ?? null,
        });
      }
    }
  };

  return (
    <div className={cn("flex items-center gap-2", className)}>
      {/* ♥ — plain icon + count, no bubble. */}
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
          "inline-flex items-center gap-1 text-[11px] font-extrabold tabular-nums transition-all duration-150 active:scale-90",
          hearted ? "text-rose-200" : "text-rose-300 hover:text-rose-200"
        )}
      >
        <Heart
          size={12}
          fill="currentColor"
          strokeWidth={0}
          className={cn("transition-transform duration-150", hearted && "scale-110")}
        />
        <span key={hearts} className="sigma-count-pop">
          {fmtCompact(hearts)}
        </span>
      </button>

      {/* ◆ — the pool's diamond metric + the heart flight's landing pad
          (borderless house idiom: glowing glyph + green count). */}
      <span
        ref={diamondRef}
        data-testid="pool-diamond-counter"
        className="inline-flex items-center gap-1 text-[11px] font-extrabold tabular-nums text-green-300"
        title={`${diamonds.toLocaleString()} diamond reward points`}
      >
        <DiamondGlyph size={11} glow />
        <span key={diamonds} className="sigma-count-pop">
          {fmtCompact(diamonds)}
        </span>
      </span>

      {/* ⇄ — plain repost icon + count (white-icon idiom, green once
          reposted). Instant Post / Undo; the full menu is the ⋮. */}
      <button
        type="button"
        ref={repostRef}
        onClick={onRepostToggle}
        aria-pressed={reposted}
        aria-label={reposted ? "Undo repost" : "Repost this pool"}
        title={`${shares.toLocaleString()} reposts${
          reposted ? " · you reposted this — tap to undo" : ""
        }`}
        className={cn(
          "inline-flex items-center gap-1 text-[11px] font-extrabold tabular-nums transition-all duration-150 active:scale-90",
          reposted
            ? "text-[#86efac]"
            : "text-ink-300 hover:text-white"
        )}
      >
        <Repeat2 size={13} strokeWidth={2.5} />
        <span key={shares} className="sigma-count-pop">
          {fmtCompact(shares)}
        </span>
      </button>
    </div>
  );
}

/* ── The standardized ⋮ — mounted by hosts to the RIGHT of ＋ Add ── */

/** Round 36: THE standard six-option ⋮ (standardItemActions — Post ·
 *  Quote Post · Send via DM · Pin to Live Room · Video Overlay · React
 *  with Video) for a pool row. Replaces the old repost mini-menu: Post =
 *  the instant repost, Quote Post opens the composer, React with Video
 *  opens Clip Studio in reaction mode. DM/Pin/Overlay stub with the
 *  house toast until pools get those flows (the DexScreener precedent —
 *  overlay stubs there too). */
export function PoolItemMenu({
  poolId,
  label,
  buildRepost,
}: {
  poolId: string;
  /** Describes the pool for a11y, e.g. "$BONK-SOL pool". */
  label: string;
  buildRepost: (kind: "repost" | "quote", note?: string) => RepostPayload;
}) {
  const { reposted } = usePoolEngagement(
    poolId,
    seedHearts(poolId),
    seedShares(poolId)
  );
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [quoteText, setQuoteText] = useState("");
  const [reactSource, setReactSource] = useState<ReactionSourceClip | null>(
    null
  );

  const doPost = () => {
    if (reposted) {
      flashItemToast("Already posted — tap the repost icon to undo");
      return;
    }
    const id = addLiquidityRepost(buildRepost("repost"));
    // The row's ⇄ icon carries the reward FX; the menu path just confirms
    // (it has no stable row anchor to fly from).
    if (setRepost(poolId, id)) flashItemToast("Posted to the feed");
  };

  const submitQuote = () => {
    if (!reposted) {
      const id = addLiquidityRepost(buildRepost("quote", quoteText));
      setRepost(poolId, id);
    }
    setQuoteOpen(false);
    setQuoteText("");
  };

  const doReact = () => {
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
    <>
      <ItemActionsMenu
        label={label}
        actions={standardItemActions({
          onPost: doPost,
          onQuotePost: () => setQuoteOpen(true),
          onSendDM: () => flashItemToast("Send via DM — coming to pools"),
          onPinLiveRoom: () =>
            flashItemToast("Pin to Live Room — coming to pools"),
          onVideoOverlay: () =>
            flashItemToast("Video Overlay — coming to Live Rooms"),
          onReactVideo: doReact,
        })}
      />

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

      {/* Clip Studio in reaction mode — lazy: nothing mounts until the
          first open. */}
      <ReactStudioLauncher
        source={reactSource}
        onClose={() => setReactSource(null)}
      />
    </>
  );
}
