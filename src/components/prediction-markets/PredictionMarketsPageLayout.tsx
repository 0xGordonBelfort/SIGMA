"use client";

// PredictionMarketsPageLayout — top-level client component for the
// /prediction-markets page. Owns:
//
//   • Selected-market state. Defaults to the first market in the
//     feed; clicking another card swaps it.
//   • Middle-column rendering of the vertical parallax stack of cue
//     cards (SAME <LivePredictionCard /> used in the live-room
//     drawer — pixel-identical, gesture-overridden).
//   • Registration of the right-rail content via useRightRailOverride
//     so AppShell's default <RightSidebar /> is replaced with the
//     dynamic trade + stats rail while this page is mounted.
//
// On lg+ the standard AppShell layout already gives us:
//   [LeftSidebar 256px] [main flex-1 max-w-[640px]] [Right (override)]
//
// The middle column rendered HERE lives inside main. Right rail is
// portalled through the override context to AppShell's right slot.
//
// Mobile: AppShell's right slot is xl+ only, so on phones the right
// rail simply doesn't render. The middle column takes the full width
// of main with snap-scrolling parallax. A bottom-anchored sticky
// trade sheet lands in a follow-up slice.

import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import {
  LivePredictionCard,
  type LivePredictionCardData,
} from "./LivePredictionCard";
import { PredictionPageRightRail } from "./PredictionPageRightRail";
import { SuggestMarketDrawer } from "./SuggestMarketDrawer";
import { PredictionSimulator } from "./PredictionSimulator";
import { cn } from "@/lib/utils";

export function PredictionMarketsPageLayout({
  markets,
  isAdmin = false,
}: {
  markets: LivePredictionCardData[];
  /** Admin gate for the floating PredictionSimulator. Server-side
   *  derived from isAdminUser(getCurrentUser()); the sim endpoint
   *  itself also gates server-side so this is purely visual. */
  isAdmin?: boolean;
}) {
  // Selected-market state. First card wins by default so users see
  // a real DETAIL right rail on page load, not the bare DEFAULT
  // state (which they'd reach by clicking "Clear" — useful but not
  // the intended landing experience).
  const [selectedId, setSelectedId] = useState<string | null>(
    markets[0]?.id ?? null
  );
  // Suggest market drawer — same component that ships in the old
  // feed, just re-mounted in this layout's chrome.
  const [suggestOpen, setSuggestOpen] = useState(false);
  const selectedMarket =
    markets.find((m) => m.id === selectedId) ?? null;

  // Register the right-rail content with AppShell's override context.
  // Re-registers whenever selectedId or markets change so the rail
  // always reflects current state. Clears on unmount so navigating
  // away restores the default <RightSidebar />.
  const { setRightRail } = useRightRailOverride();
  useEffect(() => {
    setRightRail(
      <div
        // Mirror the standard RightSidebar's slot dimensions + position
        // so the override lands in the same place. AppShell renders
        // the right-rail slot above xl breakpoint only.
        className="hidden xl:flex shrink-0 w-[360px] sticky top-0 h-screen p-4 pl-2"
      >
        <PredictionPageRightRail
          selectedMarket={selectedMarket}
          onClearSelection={() => setSelectedId(null)}
        />
      </div>
    );
    return () => setRightRail(null);
  }, [setRightRail, selectedMarket]);

  if (markets.length === 0) {
    return (
      <>
        <PageChrome onSuggest={() => setSuggestOpen(true)} />
        <div className="py-20 text-center space-y-3">
          <p className="text-base font-bold text-white">No open markets yet</p>
          <p className="text-sm text-ink-300">
            Suggested markets appear here once an admin approves them.
          </p>
          <button
            type="button"
            onClick={() => setSuggestOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-bold bg-green-500/15 border border-green-500/40 text-green-200 hover:bg-green-500/25 transition"
          >
            <Plus size={13} />
            Suggest a market
          </button>
        </div>
        <SuggestMarketDrawer
          open={suggestOpen}
          onClose={() => setSuggestOpen(false)}
        />
      </>
    );
  }

  return (
    // Middle column — lives inside AppShell's <main> (max-w-[640px]).
    // Each card sits in its own vertically-stacked container so the
    // parallax scroll feels weighty without snapping. We DON'T use
    // snap-mandatory here (unlike the live-room drawer) because the
    // page is meant to be browsed top-to-bottom; the drawer is the
    // one-card-at-a-time surface.
    <>
      <PageChrome onSuggest={() => setSuggestOpen(true)} />
      <div className="py-3 space-y-3">
      {markets.map((m) => {
        const selected = m.id === selectedId;
        return (
          <button
            key={m.id}
            type="button"
            onClick={() => setSelectedId(m.id)}
            className={cn(
              // Banner-tall card target. Aspect roughly 16:10 — same
              // proportion as the cue card's hero image.
              // Selected: subtle white border + tiny lift (translateY)
              // + soft glow shadow. Keeps the card on-brand with the
              // dark Sigma palette — the prior amber/orange ring read
              // too hot against the rest of the chrome.
              "w-full block rounded-2xl overflow-hidden transition-all duration-200",
              "h-[420px]",
              selected
                ? "border border-white/35 -translate-y-0.5 shadow-[0_6px_24px_-8px_rgba(255,255,255,0.18)]"
                : "border border-transparent hover:border-white/15"
            )}
          >
            {/* The card itself is the same component the drawer uses
                — no fork. We pass an empty onPin so the in-card
                tap-to-pin gesture is suppressed (no live room to
                pin to from here), and the wrapper's onClick handles
                selection instead. */}
            <LivePredictionCard market={m} pinned={selected} />
          </button>
        );
      })}
      </div>
      <SuggestMarketDrawer
        open={suggestOpen}
        onClose={() => setSuggestOpen(false)}
      />
      {isAdmin && <PredictionSimulator />}
    </>
  );
}

/** Top chrome for the page — title + Suggest Market button. Sticks
 *  to the top of main as the user scrolls so the affordance to
 *  suggest a new market stays reachable. Kept thin so it doesn't
 *  steal vertical space from the cue-card stack. */
function PageChrome({ onSuggest }: { onSuggest: () => void }) {
  return (
    <div className="sticky top-0 z-10 -mx-4 px-4 py-2 bg-black/85 backdrop-blur-sm border-b border-ink-700/60 flex items-center justify-between">
      <h1 className="text-[15px] font-extrabold text-white tracking-tight">
        Prediction Markets
      </h1>
      <button
        type="button"
        onClick={onSuggest}
        aria-label="Suggest a new market"
        title="Suggest a new market"
        className="h-8 w-8 rounded-full inline-flex items-center justify-center bg-green-500/15 border border-green-500/40 text-green-300 hover:bg-green-500/25 transition"
      >
        <Plus size={14} />
      </button>
    </div>
  );
}
