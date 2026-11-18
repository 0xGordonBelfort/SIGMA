"use client";

// DashboardTabs — the Overview | Tokens | Membership | Liquidity | Big Red |
// Gold | Earnings | Engagement | Tools segmented control for the Creator
// Dashboard. Same grammar as PortfolioTabs / DiamondMarketTabs so the hubs feel
// like one system. The Big Red tab carries a small red dot to flag the headline
// control. Scrolls horizontally on narrow. Round 31 added Membership (the wallet
// panel's PanelMembershipTab now lives here), Golden Hour (per-token timing
// controls) and Engagement (cross-token metrics rollup). The Golden Hour tab
// became Gold when the standalone card merged into the Gold contract
// (docs/TOKEN_CONTRACTS_SPEC.md §1.2): holder reflections plus the hour.
import { cn } from "@/lib/utils";

export type DashboardTab =
  | "overview"
  | "tokens"
  | "membership"
  | "liquidity"
  | "bigred"
  | "gold"
  | "earnings"
  | "engagement"
  | "contracts"
  | "tools";

// ⚠️ LABELS RENAMED, KEYS UNTOUCHED (founder merge, 2026-10-09). /portfolio now
// renders this hub beside the holdings tabs under one "Dashboard" heading, and
// three labels meant two different things across that seam:
//
//   "Tokens"     holdings = coins you HOLD (position value, 24h, cost basis)
//                here    = coins you LAUNCHED (price, mcap, Manage/Big Red)
//                → "My launches", which is what this panel's own section
//                  header has always called it. The tab and the heading
//                  disagreed even before the merge.
//   "Liquidity"  holdings = wallet-wide LP roll-up across every pool
//                here    = ONE token's pool, and post-graduation its
//                  "Your LP position" DELIBERATELY excludes the locked
//                  graduation float. Two different LP dollar figures for the
//                  same pool under one word is the one collision that costs
//                  money to misread.
//                → "Pools".
//   "Overview"   stays. Both are digests of their own half and only one is
//                reachable at a time — the mode control above scopes it.
//
// The KEYS are state identifiers, so they do not move.
const TABS: { key: DashboardTab; label: string; dot?: boolean }[] = [
  { key: "overview", label: "Overview" },
  { key: "tokens", label: "My launches" },
  { key: "membership", label: "Membership" },
  { key: "liquidity", label: "Pools" },
  { key: "bigred", label: "Big Red", dot: true },
  { key: "gold", label: "Gold" },
  { key: "earnings", label: "Earnings" },
  { key: "engagement", label: "Engagement" },
  { key: "contracts", label: "Contracts" },
  { key: "tools", label: "Tools" },
];

/** Narrows a URL value (?tab=…) to a real tab key. DashboardView restores the
 *  tab from the URL and from clicks captured before hydration, and neither
 *  source is trusted to name a tab that exists. */
export function isDashboardTab(v: unknown): v is DashboardTab {
  return typeof v === "string" && TABS.some((t) => t.key === v);
}

export function DashboardTabs({
  value,
  onChange,
}: {
  value: DashboardTab;
  onChange: (tab: DashboardTab) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Creator Dashboard sections"
      // ⚠️ max-w-full IS LOAD-BEARING. `inline-flex` sizes to its CONTENT, so
      // `overflow-x-auto` never engaged — the strip simply grew past the
      // viewport and scrolled the whole PAGE sideways instead of scrolling
      // itself. Measured on /dashboard-preview at a 684px viewport: a 960px
      // strip, 300px of horizontal page overflow. Constrain the width and the
      // overflow rule finally has something to overflow.
      // ⚠️ LITERAL HEX, NOT ink-*. TwoToneTheme repaints the ink scale on
      // (app) routes but the -preview routes do not mount it, so these render
      // cool zinc on exactly the pages the design is reviewed on. #151815 is
      // the net-worth / rewards bubble fill, matched not approximated;
      // #1e221e is the raised tone TwoToneTheme produces for ink-700.
      className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-2xl border border-[#232723] bg-[#151815] p-1"
    >
      {TABS.map((t) => {
        const active = t.key === value;
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={active}
            // Read by DashboardView's pre-hydration click capture: a tab
            // clicked before React attaches its handler is replayed from this.
            data-dash-tab={t.key}
            onClick={() => onChange(t.key)}
            className={cn(
              "inline-flex h-9 shrink-0 items-center gap-2 rounded-xl px-4 text-sm font-bold transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
              active
                ? "bg-[#1e221e] text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                : "text-ink-400 hover:bg-[#1e221e] hover:text-white"
            )}
          >
            {t.dot ? (
              <span className="h-2 w-2 shrink-0 rounded-full bg-[#fb3b3b] shadow-[0_0_0_3px_rgba(251,59,59,0.18)]" />
            ) : null}
            {t.label}
          </button>
        );
      })}
    </div>
  );
}
