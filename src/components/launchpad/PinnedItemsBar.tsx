"use client";

// PinnedItemsBar — the modal's top pinned area. v1: a horizontal,
// overflow-scrollable row of removable chips, one per pinned item,
// rendered by kind via a switch (generic chip fallback for kinds that
// don't have a custom card yet). Multiple items supported.
//
// NEXT (per spec): drag-to-scroll (desktop) + swipe (mobile) parallax,
// a centered 3-dot "more items" indicator, and richer per-kind cards.

import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { usePinnedItems, type PinnedItem } from "./pinnedItems";

const KIND_LABEL: Record<PinnedItem["kind"], string> = {
  token: "Token",
  trade: "Trade",
  holder: "Holder",
  callout: "Call",
  post: "Post",
  superChat: "Super Chat",
  maxAi: "Max AI",
  presale: "Presale",
  predictionMarket: "Market",
  comment: "Comment",
};

export function PinnedItemsBar({ className }: { className?: string }) {
  const { items, unpin } = usePinnedItems();
  if (items.length === 0) return null;

  return (
    <div
      className={cn(
        // Horizontal scroll is the v1 affordance; drag/swipe parallax
        // + indicator land in the next pass.
        "flex items-center gap-2 overflow-x-auto",
        className
      )}
      aria-label="Pinned items"
    >
      {items.map((item) => (
        <PinnedChip key={item.id} item={item} onUnpin={() => unpin(item.id)} />
      ))}
    </div>
  );
}

function PinnedChip({
  item,
  onUnpin,
}: {
  item: PinnedItem;
  onUnpin: () => void;
}) {
  // Per-kind rendering switch — generic chip for now; each kind gets a
  // richer card in the next pass.
  return (
    <div className="shrink-0 inline-flex items-center gap-2 h-9 pl-3 pr-1.5 rounded-full bg-ink-900/80 backdrop-blur border border-ink-700">
      <span className="text-[9px] uppercase font-extrabold tracking-wider text-ink-500 shrink-0">
        {KIND_LABEL[item.kind]}
      </span>
      <span className="min-w-0 max-w-[140px] truncate text-[12px] font-bold text-white">
        {item.label}
      </span>
      {item.sublabel && (
        <span className="min-w-0 max-w-[100px] truncate text-[11px] text-ink-400">
          {item.sublabel}
        </span>
      )}
      <button
        type="button"
        onClick={onUnpin}
        aria-label="Unpin"
        title="Unpin"
        className="shrink-0 grid place-items-center h-5 w-5 rounded-full text-ink-400 hover:text-white hover:bg-ink-800 transition"
      >
        <X size={12} />
      </button>
    </div>
  );
}
