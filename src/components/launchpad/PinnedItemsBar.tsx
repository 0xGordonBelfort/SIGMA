"use client";

// PinnedItemsBar — the modal's pinned area, rendered as a single-item
// horizontal CAROUSEL: only one slide is visible at a time and the user
// swipes / drags left-right to reach the others. A centered dot indicator
// (below the strip) shows position + count and is tappable.
//
// In the live Trading View this lives INSIDE the pinned-token drawer: the
// caller passes the token ticker card as `leadingSlide` so it stays the
// first / default item and user-pinned items scroll in to its right.
// Elsewhere (non-live) it renders standalone with no leading slide.
//
// Each user-pinned slide is a compact bubble (≈ the live-room Super Chat
// card): PFP on the left when relevant, kind + label + sublabel in the
// middle, a ⋯ menu on the right (Unpin / Send via DM). The PFP is derived
// from the item's data payload (token image/emoji, else a seeded avatar
// from the handle/wallet).
//
// Scrolling model: touch + trackpad use native CSS scroll-snap; mouse adds
// click-drag (mouse can't natively drag a scroll container). On release we
// snap to the nearest slide.

import { useRef, useState, type ReactNode } from "react";
import { PinOff, Send } from "lucide-react";
import { cn } from "@/lib/utils";
import { pravatarFor } from "@/components/prediction-markets/MarketChatNewsPanel";
import { ItemActionsMenu } from "./ItemActionsMenu";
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

export function PinnedItemsBar({
  className,
  leadingSlide,
  emptyFallback,
}: {
  className?: string;
  /** Optional first slide pinned to the LEFT, always shown before the
   *  user-pinned items. The live Trading View passes its token ticker
   *  card here so the ticker stays the default item and pinned items
   *  scroll in to its right. */
  leadingSlide?: ReactNode;
  /** Rendered when there are no slides at all (no leading slide and no
   *  pinned items) — lets the host show its own empty state. */
  emptyFallback?: ReactNode;
}) {
  const { items, unpin } = usePinnedItems();
  const scrollerRef = useRef<HTMLDivElement>(null);
  // Mouse-only drag bookkeeping. `active` here means "a real drag began"
  // (past the threshold) — so a plain click on the ⋯ button or a card's
  // own controls never starts a drag.
  const dragRef = useRef<{
    startX: number;
    startLeft: number;
    active: boolean;
    id: number;
  } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [active, setActive] = useState(0);

  // Slide list: optional leading slide first, then one slide per pinned
  // item. Each slide fills the viewport so exactly one shows at a time.
  const slides: { key: string; node: ReactNode }[] = [
    ...(leadingSlide ? [{ key: "__leading__", node: leadingSlide }] : []),
    ...items.map((item) => ({
      key: item.id,
      node: <PinnedBubble item={item} onUnpin={() => unpin(item.id)} />,
    })),
  ];

  if (slides.length === 0) return <>{emptyFallback ?? null}</>;
  const activeIdx = Math.min(active, slides.length - 1);

  function snapIndex(): number {
    const el = scrollerRef.current;
    if (!el || el.clientWidth === 0) return 0;
    return Math.round(el.scrollLeft / el.clientWidth);
  }

  function onScroll() {
    // While mouse-dragging we drive scrollLeft ourselves and snap on
    // release, so skip the live update to avoid jitter.
    if (dragging) return;
    setActive(snapIndex());
  }

  function goTo(i: number) {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTo({ left: i * el.clientWidth, behavior: "smooth" });
    setActive(i);
  }

  function onPointerDown(e: React.PointerEvent) {
    // Touch / pen scroll natively (scroll-snap handles the swipe).
    if (e.pointerType !== "mouse") return;
    if ((e.target as HTMLElement).closest("[data-no-drag]")) return;
    const el = scrollerRef.current;
    if (!el) return;
    dragRef.current = {
      startX: e.clientX,
      startLeft: el.scrollLeft,
      active: false,
      id: e.pointerId,
    };
  }

  function onPointerMove(e: React.PointerEvent) {
    const d = dragRef.current;
    const el = scrollerRef.current;
    if (!d || !el) return;
    const dx = e.clientX - d.startX;
    if (!d.active) {
      if (Math.abs(dx) < 4) return; // threshold — preserves clicks
      d.active = true;
      setDragging(true);
      try {
        el.setPointerCapture(d.id);
      } catch {
        /* capture is best-effort */
      }
    }
    el.scrollLeft = d.startLeft - dx;
  }

  function endDrag() {
    const d = dragRef.current;
    const el = scrollerRef.current;
    dragRef.current = null;
    if (!d?.active || !el) {
      if (d?.active) setDragging(false);
      return;
    }
    setDragging(false);
    const idx = snapIndex();
    el.scrollTo({ left: idx * el.clientWidth, behavior: "smooth" });
    setActive(idx);
  }

  return (
    <div className={cn("relative", className)}>
      <div
        ref={scrollerRef}
        className={cn(
          "flex items-center overflow-x-auto no-scrollbar",
          dragging ? "cursor-grabbing select-none" : "cursor-grab"
        )}
        style={{
          scrollSnapType: dragging ? "none" : "x mandatory",
          scrollbarWidth: "none",
        }}
        onScroll={onScroll}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onPointerLeave={endDrag}
        aria-label="Pinned items"
      >
        {slides.map((slide) => (
          // Block wrapper so the child (ticker card / bubble) fills the
          // slide width; the scroller's items-center handles vertical
          // centering of shorter slides against a taller ticker card.
          <div
            key={slide.key}
            className="shrink-0 w-full"
            style={{ scrollSnapAlign: "center" }}
          >
            {slide.node}
          </div>
        ))}
      </div>

      {slides.length > 1 && (
        <div className="mt-1.5 flex items-center justify-center gap-1.5">
          {slides.map((slide, i) => (
            <button
              key={slide.key}
              type="button"
              aria-label={`Show pinned item ${i + 1} of ${slides.length}`}
              aria-current={i === activeIdx}
              onClick={() => goTo(i)}
              className={cn(
                "h-1.5 rounded-full transition-all",
                i === activeIdx
                  ? "w-4 bg-green-400"
                  : "w-1.5 bg-ink-600 hover:bg-ink-500"
              )}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/* ── One pinned bubble (Super-Chat-sized) ───────────────────── */

// Loose view of the per-kind data payloads so we can derive a face
// without coupling to each source type.
type PinnedData = {
  imageUrl?: string | null;
  emoji?: string;
  username?: string | null;
  wallet?: string;
  author?: { username?: string | null };
};

function resolveFace(
  kind: PinnedItem["kind"],
  d: PinnedData,
  label: string
): { img?: string; emoji?: string } {
  if (kind === "token") {
    if (d.imageUrl) return { img: d.imageUrl };
    return { emoji: d.emoji ?? "🪙" };
  }
  const handle =
    d.username ?? d.author?.username ?? d.wallet ?? label.replace(/^[@$]/, "");
  return { img: pravatarFor(handle, 68) };
}

function PinnedBubble({
  item,
  onUnpin,
}: {
  item: PinnedItem;
  onUnpin: () => void;
}) {
  const d = (item.data ?? {}) as PinnedData;
  const face = resolveFace(item.kind, d, item.label);

  return (
    <div className="w-full flex items-center gap-2.5 rounded-xl bg-ink-900/80 backdrop-blur border border-ink-700 px-3 py-2">
      {face.img ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={face.img}
          alt=""
          aria-hidden
          className="shrink-0 rounded-lg object-cover bg-ink-900"
          style={{ width: 34, height: 34 }}
        />
      ) : (
        <div
          className="shrink-0 grid place-items-center rounded-lg bg-ink-900 text-[18px]"
          style={{ width: 34, height: 34 }}
          aria-hidden
        >
          {face.emoji ?? "📌"}
        </div>
      )}
      <div className="min-w-0 flex-1 flex flex-col leading-tight">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="shrink-0 text-[8px] uppercase font-extrabold tracking-wider text-ink-500 px-1.5 py-0.5 rounded bg-white/5 border border-ink-700">
            {KIND_LABEL[item.kind]}
          </span>
          <span className="min-w-0 truncate text-[12.5px] font-extrabold text-white">
            {item.label}
          </span>
        </div>
        {item.sublabel && (
          <span className="truncate text-[11px] text-ink-400 mt-0.5">
            {item.sublabel}
          </span>
        )}
      </div>
      {/* data-no-drag keeps a click on the menu from starting a carousel
          drag (mouse-drag handler bails when the target is inside it). */}
      <span data-no-drag className="shrink-0">
        <ItemActionsMenu
          label={item.label}
          actions={[
            { label: "Unpin", icon: PinOff, onClick: onUnpin },
            { label: "Send via DM", icon: Send, onClick: () => {} },
          ]}
        />
      </span>
    </div>
  );
}
