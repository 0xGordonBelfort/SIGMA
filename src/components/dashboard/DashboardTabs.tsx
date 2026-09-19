"use client";

// DashboardTabs — the Overview | Tokens | Membership | Liquidity | Big Red |
// Golden Hour | Earnings | Engagement | Tools segmented control for the Creator
// Dashboard. Same grammar as PortfolioTabs / DiamondMarketTabs so the hubs feel
// like one system. The Big Red tab carries a small red dot to flag the headline
// control. Scrolls horizontally on narrow. Round 31 added Membership (the wallet
// panel's PanelMembershipTab now lives here), Golden Hour (per-token timing
// controls) and Engagement (cross-token metrics rollup).
import { cn } from "@/lib/utils";

export type DashboardTab =
  | "overview"
  | "tokens"
  | "membership"
  | "liquidity"
  | "bigred"
  | "goldenhour"
  | "earnings"
  | "engagement"
  | "tools";

const TABS: { key: DashboardTab; label: string; dot?: boolean }[] = [
  { key: "overview", label: "Overview" },
  { key: "tokens", label: "Tokens" },
  { key: "membership", label: "Membership" },
  { key: "liquidity", label: "Liquidity" },
  { key: "bigred", label: "Big Red", dot: true },
  { key: "goldenhour", label: "Golden Hour" },
  { key: "earnings", label: "Earnings" },
  { key: "engagement", label: "Engagement" },
  { key: "tools", label: "Tools" },
];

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
      className="inline-flex items-center gap-1 overflow-x-auto rounded-2xl border border-ink-700 bg-ink-850 p-1"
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
              "inline-flex h-9 shrink-0 items-center gap-2 rounded-xl px-4 text-sm font-bold transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
              active
                ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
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
