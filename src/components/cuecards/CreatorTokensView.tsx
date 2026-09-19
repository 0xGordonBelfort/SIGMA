"use client";

// Creator Tokens page (locked V15 grid): page chrome + filter pills
// (All / Live / Graduated) + count + the responsive cue-card grid.
// TOKENS ONLY — pre-sales live exclusively on the Pre-Sales page (strict
// type-per-page separation, user review 2026-07-16). Heart taps ride the
// app-wide DiamondRewards bus via useCardEngagement.

import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import type { TokenCueCardVM } from "@/lib/cuecards/types";
import { CueCardPageChrome, CUE_GRID_CLASS } from "./PageChrome";
import { CreatorTokenCueCard } from "./CreatorTokenCueCard";
import { useCardEngagement } from "./useCardEngagement";

type KindFilter = "all" | "live" | "grad";

const FILTERS: { key: KindFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "live", label: "Live" },
  { key: "grad", label: "Graduated" },
];

export function CreatorTokensView({ items }: { items: TokenCueCardVM[] }) {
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
    onStar,
    onDemoProfile,
    showToast,
    toastPortal,
  } = useCardEngagement(baselines);

  const visible = useMemo(() => {
    switch (kind) {
      case "live":
        return items.filter((i) => i.creatorLive);
      case "grad":
        return items.filter((i) => i.graduated);
      default:
        return items;
    }
  }, [items, kind]);

  return (
    <div className="relative mx-auto max-w-[1440px]">
      <CueCardPageChrome
        title="Creator Tokens"
        subtitle="Every trading coin on the Σxchange — live curves and graduates on the locked cue-card grid."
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
          {visible.map((item) => (
            <CreatorTokenCueCard
              key={item.mint}
              vm={item}
              hearts={heartsOf(item.mint, item.hearts)}
              diamonds={diamondsOf(item.mint, item.diamonds)}
              hearted={isHearted(item.mint)}
              onHeart={onHeart}
              onStar={onStar}
              onDemoProfile={onDemoProfile}
              onToast={showToast}
            />
          ))}
        </div>
      )}

      {toastPortal}
    </div>
  );
}
