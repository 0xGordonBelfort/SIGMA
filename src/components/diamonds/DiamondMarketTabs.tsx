"use client";

// DiamondMarketTabs — the Marketplace | Auctions | The Vault segmented control for
// the Diamond Marketplace. Controlled (value + onChange); the active pill uses the
// app's surface-on-background contrast (ink-800 track, white active text).
import { cn } from "@/lib/utils";

// ⚠️ THE KEY IS "collections" AND IT USED TO BE "market" — the pill has
// always been LABELLED "Collections", so /diamonds?tab=collections silently
// fell through to the Diamonds tab and looked exactly like "the tab didn't
// update". The URL matches the label now.
//
// "market" is still ACCEPTED as an alias on the way in (DiamondsView's
// ?tab= reader) because links in the wild point at it — Hybrid404sModule.tsx
// :80 is one. It is never emitted again.
export type DiamondTab = "collections" | "diamonds" | "auctions" | "vault";

const TABS: { key: DiamondTab; label: string; disabled?: boolean }[] = [
  { key: "diamonds", label: "Diamonds" },
  { key: "collections", label: "Collections" },
  { key: "auctions", label: "Auctions" },
  { key: "vault", label: "The Vault" },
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
      // overflow-x-auto + shrink-0 pills (the PortfolioTabs/DashboardTabs
      // pattern): the four pills measure ~429px natural, wider than the 343px
      // mobile column, so without the scroller they push the whole /diamonds
      // document sideways at 375px.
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
            disabled={t.disabled}
            title={t.disabled ? "Coming soon" : undefined}
            onClick={() => onChange(t.key)}
            className={cn(
              "h-9 shrink-0 rounded-xl px-4 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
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
