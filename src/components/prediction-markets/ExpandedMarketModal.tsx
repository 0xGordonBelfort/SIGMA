"use client";

// ExpandedMarketModal — full market detail in the same unified
// modal container the live audio/video space modals use. Opened
// by clicking Maximize2 in the right rail's pinned-detail header.
//
// Container dimensions / chrome MIRROR DesktopLiveRoomModal:
//   - max-w-[520px], height min(960px, 96vh)  (phone-shaped)
//   - transform / contain / isolation containment so future fixed-
//     positioned descendants stay scoped to the frame
//   - z-[120] backdrop, z-[140] close cluster
//   - hidden lg:flex viewport gate
// The shared shell is what will let the upcoming "stack multiple
// modals (live room + market + ...) in a draggable workspace"
// phase compose modals without per-modal sizing logic.
//
// Layout (vertical stack inside the narrow frame):
//   • Header — category, question, big lead, share/repost/close
//   • Chart
//   • Trade form (Buy YES / Buy NO → inline buy form)
//   • Top traders
//   • MarketChatNewsPanel — chat / news toggle anchored at bottom
// The upper sections share one scroll container; the chat panel
// is its own region beneath so the compose input stays in reach
// instead of disappearing as the user scrolls the chart.

import { useEffect, useRef, useState } from "react";
import { PictureInPicture2, Quote, Repeat2, Share2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { LivePredictionCardData } from "./LivePredictionCard";
import { PredictionPriceChart } from "./PredictionPriceChart";
import { BondingCurveBar } from "@/components/launchpad/BondingCurveBar";
import {
  BigLeadDisplay,
  InlineTrade,
  LeaderboardSkeleton,
  Section,
  TraderRowComponent,
  formatCategory,
  formatUsdc,
  outcomeDisplayLabel,
  pricePct,
  useTraders,
} from "./PredictionPageRightRail";
import { MarketChatNewsPanel } from "./MarketChatNewsPanel";
import { MarketEngagementRow } from "./MarketEngagementRow";
import { MarketQuoteComposer } from "./MarketQuoteComposer";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import { reactionSourceFromMarket } from "@/lib/reaction-sources";
import type { ReactionSourceClip } from "@/lib/clip-studio";
import { isPaperMarket } from "@/lib/predictions/marketMode";
import { PaperBadge, PaperExplainerLine } from "./PaperBadge";

export interface ExpandedMarketModalProps {
  market: LivePredictionCardData;
  onClose: () => void;
  /** Round 18 (Terminal embed): suppress the modal's paper badge +
   *  explainer + the inline trade form's paper copy. Default false —
   *  the standalone /prediction-markets modal is unchanged. */
  hidePaper?: boolean;
}

export function ExpandedMarketModal({
  market,
  onClose,
  hidePaper = false,
}: ExpandedMarketModalProps) {
  const [localOutcomes, setLocalOutcomes] = useState(market.outcomes);
  useEffect(() => {
    setLocalOutcomes(market.outcomes);
  }, [market.id, market.outcomes]);
  const [yes, no] = localOutcomes;
  const yesPct = pricePct(yes?.currentPrice);
  const noPct = pricePct(no?.currentPrice);

  // Esc-to-close + body scroll lock — matches the live-room modal
  // so muscle memory carries over.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handler);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // This shell is lg-gated — below the breakpoint the whole modal
    // (close button included) is hidden while this lock keeps the page
    // unscrollable. Close on the breakpoint change so a resize/rotate
    // can't strand the user behind invisible UI (same guard as the clip
    // reel + viewer modals).
    const mq = window.matchMedia("(min-width: 1024px)");
    const onBreakpoint = () => {
      if (!mq.matches) onClose();
    };
    mq.addEventListener("change", onBreakpoint);
    onBreakpoint();
    return () => {
      document.removeEventListener("keydown", handler);
      document.body.style.overflow = prev;
      mq.removeEventListener("change", onBreakpoint);
    };
  }, [onClose]);

  const { traders, loading: tradersLoading } = useTraders(
    `/api/prediction-markets/${market.slug}/traders`
  );

  // Repost / quote state — matches the timeline RepostMenu pattern:
  // the button opens a small popover with Repost (toggle) and
  // Quote post (opens MarketQuoteComposer). The composer is its
  // own portalled modal so it sits above this frame's z-[140].
  const [reposted, setReposted] = useState(false);
  const [repostMenuOpen, setRepostMenuOpen] = useState(false);
  const [quoteOpen, setQuoteOpen] = useState(false);
  // Clip Studio in reaction mode over this market (repost menu →
  // React). State-held so the source stays referentially stable
  // while the studio is open.
  const [reactSource, setReactSource] = useState<ReactionSourceClip | null>(
    null
  );
  const [flash, setFlash] = useState<string | null>(null);
  const repostBtnRef = useRef<HTMLDivElement>(null);

  // Outside-tap + Esc both close the repost dropdown so it doesn't
  // sit orphaned when the user clicks elsewhere in the modal.
  useEffect(() => {
    if (!repostMenuOpen) return;
    function onPointer(e: PointerEvent) {
      if (!repostBtnRef.current) return;
      if (!repostBtnRef.current.contains(e.target as Node)) {
        setRepostMenuOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        // Capture + stopImmediatePropagation so the modal's own Escape
        // handler doesn't ALSO fire — one press closes just this menu.
        e.stopImmediatePropagation();
        setRepostMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey, { capture: true });
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey, { capture: true });
    };
  }, [repostMenuOpen]);

  function flashFor(msg: string) {
    setFlash(msg);
    window.setTimeout(() => setFlash(null), 1600);
  }
  function handleShare() {
    // Use native web-share when available; otherwise copy the link to
    // the clipboard — the same fallback MarketEngagementRow's
    // handleShareNative uses at the bottom of this modal. The "copied"
    // confirmation only fires when a copy actually happened.
    const url =
      typeof window !== "undefined"
        ? `${window.location.origin}/prediction-markets#${market.slug}`
        : undefined;
    if (typeof navigator !== "undefined" && navigator.share) {
      navigator
        .share({
          title: market.question,
          text: `Trading "${market.question}" on Sigma`,
          ...(url ? { url } : {}),
        })
        .catch(() => {});
    } else if (url && typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard
        .writeText(url)
        .then(() => flashFor("Share link copied"))
        .catch(() => {});
    }
  }
  function handleDirectRepost() {
    setReposted((r) => !r);
    setRepostMenuOpen(false);
    flashFor(reposted ? "Unreposted" : "Reposted to feed");
  }
  function handleQuotePost() {
    setRepostMenuOpen(false);
    setQuoteOpen(true);
  }
  function handleReact() {
    setRepostMenuOpen(false);
    setReactSource(reactionSourceFromMarket(market));
  }
  function handleQuoteSubmit(caption: string) {
    // Caller-side optimistic update — flip reposted true so the
    // button reflects the engagement, then show a flash. The composer
    // itself makes the real POST /api/posts (sync-onSubmit contract)
    // and stays open with an inline error if it fails.
    setReposted(true);
    flashFor(caption ? "Quote posted to feed" : "Reposted to feed");
  }

  return (
    <>
      <div
        // Same z + viewport gate the live-room modal uses, so the
        // two modals coexist on the same layer once the stackable-
        // workspace phase lands.
        className="fixed inset-0 z-[120] hidden lg:flex items-center justify-center px-4 py-6"
        role="dialog"
        aria-modal="true"
        aria-label={`Expanded market: ${market.question}`}
      >
        <button
          type="button"
          aria-label="Close expanded market"
          onClick={onClose}
          className="absolute inset-0 bg-black/70 backdrop-blur-sm cursor-default"
        />
        <div
          className={cn(
            "relative w-full max-w-[520px] rounded-3xl border border-ink-600 bg-ink-800",
            "overflow-hidden flex flex-col"
          )}
          style={{
            // EXACT match to DesktopLiveRoomModal's frame size +
            // containment props. The future workspace orchestrator
            // can position multiple frames of this shape side-by-
            // side without per-modal sizing logic.
            maxWidth: 520,
            height: "min(960px, 96vh)",
            transform: "translateZ(0)",
            contain: "layout style paint",
            isolation: "isolate",
            boxShadow:
              "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(96, 165, 250, 0.18)",
          }}
        >
          {/* Top-right action cluster — share, repost (menu), close.
              Repost button drops down into a Repost / Quote post
              menu so the user picks the engagement style, matching
              the timeline's RepostMenu pattern. */}
          <div className="absolute top-2 right-2 z-[140] flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleShare}
              aria-label="Share market"
              title="Share market"
              className="h-8 w-8 rounded-full bg-black/65 backdrop-blur border border-white/20 inline-flex items-center justify-center text-blue-200 hover:bg-black/85 hover:text-blue-100 transition"
            >
              <Share2 size={14} />
            </button>
            <div ref={repostBtnRef} className="relative">
              <button
                type="button"
                onClick={() => setRepostMenuOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={repostMenuOpen}
                aria-pressed={reposted}
                aria-label="Repost market"
                title="Repost market"
                className={cn(
                  "h-8 w-8 rounded-full bg-black/65 backdrop-blur border inline-flex items-center justify-center transition",
                  reposted
                    ? "border-emerald-400/55 text-emerald-300 hover:bg-black/85"
                    : "border-white/20 text-emerald-200 hover:bg-black/85 hover:text-emerald-100"
                )}
              >
                <Repeat2 size={14} />
              </button>
              {repostMenuOpen && (
                <div
                  role="menu"
                  aria-label="Repost options"
                  className="absolute z-50 top-full right-0 mt-1.5 w-44 rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl py-1 animate-sigma-pop-in"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleDirectRepost}
                    className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
                  >
                    <Repeat2 size={14} />
                    {reposted ? "Undo repost" : "Repost"}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleQuotePost}
                    className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
                  >
                    <Quote size={14} />
                    Quote Post
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleReact}
                    className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
                  >
                    <PictureInPicture2 size={14} />
                    React
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close expanded market"
              className="h-8 w-8 rounded-full bg-black/65 backdrop-blur border border-white/30 inline-flex items-center justify-center text-white hover:bg-black/85 transition"
            >
              <X size={14} />
            </button>
          </div>

          {flash && (
            <div className="absolute top-12 right-3 z-[140] px-2.5 py-1 rounded-full bg-black/80 border border-white/20 text-[10px] uppercase font-extrabold tracking-wider text-white">
              {flash}
            </div>
          )}

          {/* Header — sits inside the frame, pr-32 leaves room for
              the floating action cluster above. */}
          <header className="shrink-0 px-4 pt-4 pb-3 border-b border-ink-800 pr-32">
            <span className="inline-block text-[10px] uppercase font-bold tracking-widest text-ink-300 mb-1.5">
              {formatCategory(market.category)}
            </span>
            <h2 className="text-[15px] font-extrabold text-white leading-snug">
              {market.question}
            </h2>
            <div className="mt-2 flex items-end gap-3">
              <BigLeadDisplay
                yesPct={yesPct}
                noPct={noPct}
                yesLabel={outcomeDisplayLabel(yes?.label, "YES")}
                noLabel={outcomeDisplayLabel(no?.label, "NO")}
              />
              <div className="flex items-center gap-1.5 text-[10px] text-ink-400 tabular-nums pb-1">
                {/* Paper chip beside the header's $ volume — one
                    badge + one explainer for the whole modal; the
                    trade form + top-traders below inherit the
                    context. Escrow markets render clean. */}
                {!hidePaper && isPaperMarket(market) && <PaperBadge />}
                <span>{formatUsdc(market.volumeUsdc)} volume</span>
              </div>
            </div>
            {!hidePaper && isPaperMarket(market) && (
              <PaperExplainerLine className="mt-1.5" />
            )}
          </header>

          {/* Upper scroll region — chart + trade + top traders.
              Owns its own scroll so chart movement / trade interaction
              don't drag the chat panel below out of view. */}
          <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-3 border-b border-ink-800">
            {/* Bonding curve → $69K graduation — the SAME engine Creator
                Tokens use. CONTROLLED: progress is the market's real
                volume toward the $69K target, so the bar sits at a
                genuine measurement instead of running the legacy seeded
                demo climb (auto-simulated buys + milestone diamonds for
                progress the market never made). */}
            <BondingCurveBar
              seed={market.id}
              progress={Math.min(
                100,
                ((Number(market.volumeUsdc) || 0) / 69_000) * 100
              )}
              metrics={
                <>
                  <span className="whitespace-nowrap leading-none">
                    <span className="text-[10px] text-ink-500 uppercase tracking-wider mr-1.5">
                      Vol
                    </span>
                    <span className="text-[14px] font-extrabold tabular-nums text-white">
                      {formatUsdc(market.volumeUsdc)}
                    </span>
                  </span>
                  <span className="whitespace-nowrap leading-none">
                    <span className="text-[10px] text-ink-500 uppercase tracking-wider mr-1.5">
                      Yes
                    </span>
                    <span className="text-[14px] font-extrabold tabular-nums text-blue-300">
                      {yesPct}%
                    </span>
                  </span>
                  <span className="whitespace-nowrap leading-none">
                    <span className="text-[10px] text-ink-500 uppercase tracking-wider mr-1.5">
                      No
                    </span>
                    <span className="text-[14px] font-extrabold tabular-nums text-rose-300">
                      {noPct}%
                    </span>
                  </span>
                </>
              }
            />
            <PredictionPriceChart
              slug={market.slug}
              fallbackOutcomes={localOutcomes}
              activity={[]}
            />
            <InlineTrade
              marketId={market.id}
              // Full market so InlineTrade keys paper-vs-escrow off
              // engine/escrowAddress — a parimutuel market expanded
              // here gets the wallet-signed sheet (as it does in the
              // right rail), never the paper AMM form.
              market={market}
              hidePaper={hidePaper}
              outcomes={localOutcomes}
              onSuccess={(result) => {
                setLocalOutcomes(
                  localOutcomes.map((o) => {
                    const updated = result.market.outcomes.find(
                      (u) => u.id === o.id
                    );
                    return updated
                      ? {
                          id: updated.id,
                          label: updated.label,
                          currentPrice: updated.currentPrice,
                        }
                      : o;
                  })
                );
              }}
            />
            {/* Engagement row — same component the cue cards use,
                so the heart/reply/repost/bookmark/share affordance
                is consistent across surfaces. Active states + counts
                stay in sync via the realtime subscription inside
                the row component. */}
            <div className="px-2">
              <MarketEngagementRow market={market} />
            </div>
            <Section title="Top traders" icon={null}>
              {tradersLoading ? (
                <LeaderboardSkeleton />
              ) : traders.length === 0 ? (
                <p className="text-[12px] text-ink-400 px-2 py-3 text-center">
                  No bets on this market yet.
                </p>
              ) : (
                traders
                  .slice(0, 5)
                  .map((t, i) => (
                    <TraderRowComponent
                      key={t.userId}
                      rank={i + 1}
                      trader={t}
                    />
                  ))
              )}
            </Section>
          </div>

          {/* Chat / news panel — anchored at the bottom of the
              frame with a fixed share of the modal height (38%).
              Owns its own scroll so the compose input stays at
              the bottom edge regardless of message volume. Same
              MarketChatNewsPanel the right rail uses, so social
              features (PFPs, mentions, likes, reposts, threading,
              Send icon) are identical across both surfaces. */}
          <div
            className="shrink-0 flex flex-col bg-ink-800"
            style={{ height: "38%" }}
          >
            <MarketChatNewsPanel market={market} />
          </div>
        </div>
      </div>

      <MarketQuoteComposer
        open={quoteOpen}
        onClose={() => setQuoteOpen(false)}
        market={market}
        onSubmit={handleQuoteSubmit}
      />

      {/* Clip Studio in reaction mode — opened from the repost menu's
          React action. Lazy: nothing mounts until the first open. */}
      <ReactStudioLauncher
        source={reactSource}
        onClose={() => setReactSource(null)}
      />
    </>
  );
}

