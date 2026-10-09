"use client";

// PortfolioTabs — the Overview | Tokens | Diamonds | Collectibles | Liquidity |
// Activity segmented control for the Portfolio page. Controlled (value + onChange);
// the active pill uses the app's surface-on-background contrast (ink-850 track,
// ink-700 active pill, white active text). Same grammar as DiamondMarketTabs so the
// two pages feel like one system; scrolls horizontally on narrow viewports.
import { cn } from "@/lib/utils";

export type PortfolioTab =
  | "overview"
  | "tokens"
  | "diamonds"
  | "collectibles"
  | "liquidity"
  | "activity";

const TABS: { key: PortfolioTab; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "tokens", label: "Tokens" },
  { key: "diamonds", label: "Diamonds" },
  { key: "collectibles", label: "Collectibles" },
  { key: "liquidity", label: "Liquidity" },
  { key: "activity", label: "Activity" },
];

export function PortfolioTabs({
  value,
  onChange,
}: {
  value: PortfolioTab;
  onChange: (tab: PortfolioTab) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Portfolio sections"
      // ⚠️ max-w-full IS LOAD-BEARING. `inline-flex` sizes to its CONTENT, so
      // `overflow-x-auto` never engaged — the strip simply grew past the
      // viewport and scrolled the whole PAGE sideways instead of scrolling
      // itself. Measured on /dashboard-preview at a 684px viewport: a 960px
      // strip, 300px of horizontal page overflow. Constrain the width and the
      // overflow rule finally has something to overflow.
      className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-2xl border border-ink-700 bg-ink-850 p-1"
    >
      {TABS.map((t) => {
        const active = t.key === value;
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(t.key)}
            className={cn(
              "h-9 shrink-0 rounded-xl px-4 text-sm font-bold transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
              active
                ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
            )}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}
