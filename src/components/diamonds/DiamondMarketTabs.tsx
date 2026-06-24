"use client";

// DiamondMarketTabs — the Marketplace | Auctions | The Vault segmented control for
// the Diamond Marketplace. Controlled (value + onChange); the active pill uses the
// app's surface-on-background contrast (ink-800 track, white active text). Auctions
// is disabled (greyed, not clickable) until that feature is built.
import { cn } from "@/lib/utils";

export type DiamondTab = "market" | "auctions" | "vault";

const TABS: { key: DiamondTab; label: string; disabled?: boolean }[] = [
  { key: "market", label: "Marketplace" },
  { key: "vault", label: "The Vault" },
  { key: "auctions", label: "Auctions", disabled: true },
];

export function DiamondMarketTabs({
  value,
  onChange,
}: {
  value: DiamondTab;
  onChange: (tab: DiamondTab) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Diamond marketplace sections"
      className="inline-flex items-center gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1"
    >
      {TABS.map((t) => {
        const active = t.key === value;
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={t.disabled}
            title={t.disabled ? "Coming soon" : undefined}
            onClick={() => onChange(t.key)}
            className={cn(
              "h-9 rounded-xl px-4 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
              t.disabled
                ? "cursor-not-allowed text-ink-600 opacity-60"
                : cn(
                    "transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97]",
                    active
                      ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                      : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
                  )
            )}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}
