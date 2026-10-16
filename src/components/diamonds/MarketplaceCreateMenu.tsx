"use client";

// Diamond Marketplace — the toolbar "+" action menu.
//
// The button used to be a single-purpose "List" that jumped straight into the
// collectible listing flow, which meant the marketplace's two other create
// actions (auction, collection) had no entry point on this surface at all.
// It now offers all three.
//
// Menu direction is DOWN, deliberately. The /diamonds toolbar sits inside a
// scrolling region, and an upward menu there is the documented clipping trap
// (a z-index never fixes it — the ancestor's overflow does the clipping). A
// downward menu opens into the board area and needs no portal.

import { useEffect, useRef, useState } from "react";
import { Plus, Tag, Gavel, Layers } from "lucide-react";
import { cn } from "@/lib/utils";

export type MarketplaceCreateAction = "listing" | "auction" | "collection";

const ACTIONS: {
  key: MarketplaceCreateAction;
  label: string;
  hint: string;
  icon: typeof Tag;
}[] = [
  // The hints carry a distinction the labels alone do not.
  //
  // Listing and Auction act on DIAMONDS — the platform's own pre-minted
  // collection, with its fixed tiers, odds and supply. A user never mints new
  // diamonds; they list and auction the ones they hold.
  //
  // Create Collection is the opposite: the user's OWN NFT collection, on their
  // chosen chain. It lives on this menu because the marketplace is where
  // collections surface, not because it has anything to do with diamonds.
  { key: "listing", label: "Create Listing", hint: "Sell a diamond you hold", icon: Tag },
  { key: "auction", label: "Create Auction", hint: "Auction a diamond you hold", icon: Gavel },
  { key: "collection", label: "Create Collection", hint: "Launch your own NFT collection", icon: Layers },
];

export function MarketplaceCreateMenu({
  onAction,
  canCreateAuction = true,
  iconOnly = false,
  className,
}: {
  onAction: (action: MarketplaceCreateAction) => void;
  /** Auctions are subscriber-gated. When false the item is shown DISABLED with
   *  the reason, rather than hidden or — worse — live but inert: AuctionsView
   *  now checks the same entitlement before opening, so an ungated item would
   *  simply do nothing when clicked. */
  canCreateAuction?: boolean;
  /** Trigger is the PLUS ALONE — no "Create" label — in a square the same
   *  height as the rest of the bar (founder 2026-10-08, marketplace nav).
   *  Defaults false, so /diamonds' toolbar button is byte-identical to what
   *  it has always been; only a caller that asks for it loses the word. The
   *  title/aria-label carries the meaning either way. */
  iconOnly?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Outside-click + Escape. The listener is bound to the WRAPPER, so a click
  // on the trigger itself doesn't immediately re-close what it just opened.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className={cn("relative shrink-0", className)}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Create a listing, auction, or collection"
        aria-label="Create a listing, auction, or collection"
        className={cn(
          "inline-flex h-11 shrink-0 items-center justify-center rounded-xl bg-ink-800 text-sm font-bold text-white ring-1 ring-inset ring-white/5 transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:bg-ink-700 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
          iconOnly ? "w-11" : "gap-1.5 px-4"
        )}
      >
        <Plus size={iconOnly ? 18 : 16} />
        {!iconOnly && "Create"}
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Create"
          className="absolute right-0 top-[calc(100%+6px)] z-[60] w-[248px] rounded-2xl border border-ink-700 bg-ink-800 p-1 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]"
        >
          {ACTIONS.map((a) => {
            const Icon = a.icon;
            const blocked = a.key === "auction" && !canCreateAuction;
            return (
              <button
                key={a.key}
                type="button"
                role="menuitem"
                disabled={blocked}
                title={blocked ? "Creating auctions needs an active subscription." : undefined}
                onClick={() => {
                  if (blocked) return;
                  setOpen(false);
                  onAction(a.key);
                }}
                className={cn(
                  "flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors",
                  blocked ? "cursor-not-allowed opacity-45" : "hover:bg-white/[0.08]"
                )}
              >
                <span className="mt-0.5 shrink-0 text-green-400">
                  <Icon size={16} strokeWidth={2} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13.5px] font-bold text-white">{a.label}</span>
                  <span className="block text-[11.5px] text-ink-400">
                    {blocked ? "Needs an active subscription" : a.hint}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
