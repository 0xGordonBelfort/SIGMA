"use client";

// Creator Tokens page (locked V15 grid): page chrome + filter pills
// (All / Live / Pre-Sale / Graduated) + count + the responsive cue-card
// grid. Pre-sales render inline with their blue PreSaleCueCard exactly
// like the mockup's mixed grid. Heart taps ride the app-wide
// DiamondRewards bus via useCardEngagement.

import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import type { CreatorsGridItem } from "@/lib/cuecards/types";
import { CueCardPageChrome, CUE_GRID_CLASS } from "./PageChrome";
import { CreatorTokenCueCard } from "./CreatorTokenCueCard";
import { PreSaleCueCard } from "./PreSaleCueCard";
import { useCardEngagement } from "./useCardEngagement";

type KindFilter = "all" | "live" | "presale" | "grad";

const FILTERS: { key: KindFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "live", label: "Live" },
  { key: "presale", label: "Pre-Sale" },
  { key: "grad", label: "Graduated" },
];

export function CreatorTokensView({ items }: { items: CreatorsGridItem[] }) {
  const [kind, setKind] = useState<KindFilter>("all");

  const baselines = useMemo(
    () =>
      items.map((i) => ({ id: i.mint, hearts: i.hearts, diamonds: i.diamonds })),
    [items]
  );
  const {
    heartsOf,
    diamondsOf,
    isHearted,
    onHeart,
    onDemoProfile,
    showToast,
    toastPortal,
  } = useCardEngagement(baselines);

  const visible = useMemo(() => {
    switch (kind) {
      case "live":
        return items.filter((i) => i.kind === "token" && i.creatorLive);
      case "presale":
        return items.filter((i) => i.kind === "presale");
      case "grad":
        return items.filter((i) => i.kind === "token" && i.graduated);
      default:
        return items;
    }
  }, [items, kind]);

  return (
    <div className="relative mx-auto max-w-[1440px]">
      <CueCardPageChrome
        title="Creator Tokens"
        subtitle="Every coin on the Σxchange — live curves, pre-sales and graduates on the locked cue-card grid."
      />

      {/* filter pills + count */}
      <div className="mb-[18px] mt-1.5 flex flex-wrap items-center gap-3">
        <div
          className="inline-flex gap-1 rounded-2xl border border-ink-700 p-1"
          style={{ background: "#141416" }}
          role="tablist"
          aria-label="Filter tokens"
        >
          {FILTERS.map((f) => {
            const active = f.key === kind;
            return (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setKind(f.key)}
                className={cn(
                  "h-[34px] rounded-xl px-[15px] text-[13px] font-bold transition",
                  active
                    ? "bg-ink-700 text-white"
                    : "text-ink-400 hover:bg-ink-800 hover:text-white"
                )}
              >
                {f.label}
              </button>
            );
          })}
        </div>
        <span
          className="text-xs font-bold tabular-nums text-ink-500"
          data-testid="grid-count"
        >
          {visible.length} {visible.length === 1 ? "token" : "tokens"}
        </span>
      </div>

      {/* the locked grid */}
      {visible.length === 0 ? (
        <p className="rounded-2xl border border-ink-700 bg-ink-900/40 py-16 text-center text-sm text-ink-400">
          Nothing here yet — launches show up as the indexer sees them.
        </p>
      ) : (
        <div className={CUE_GRID_CLASS} data-testid="creators-grid">
          {visible.map((item) =>
            item.kind === "presale" ? (
              <PreSaleCueCard
                key={item.mint}
                vm={item}
                hearts={heartsOf(item.mint, item.hearts)}
                diamonds={diamondsOf(item.mint, item.diamonds)}
                hearted={isHearted(item.mint)}
                onHeart={onHeart}
                onDemoProfile={onDemoProfile}
                onToast={showToast}
              />
            ) : (
              <CreatorTokenCueCard
                key={item.mint}
                vm={item}
                hearts={heartsOf(item.mint, item.hearts)}
                diamonds={diamondsOf(item.mint, item.diamonds)}
                hearted={isHearted(item.mint)}
                onHeart={onHeart}
                onDemoProfile={onDemoProfile}
                onToast={showToast}
              />
            )
          )}
        </div>
      )}

      {toastPortal}
    </div>
  );
}
