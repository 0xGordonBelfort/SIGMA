"use client";

// LiquidityDroplet — the DEX screener's Liquidity-pools button, ISOLATED
// (founder 2026-10-24): "Stop editing the DEX header grid directly — that's
// what's breaking the droplet every time. Extract the droplet into its own
// isolated component that measures the Liquidity header cell's bounding box
// after layout and positions itself from that — no shared grid math, no
// offsets, no fallback slots."
//
// HOW IT IS PLACED — and nothing else decides it:
//   • horizontally: its own centre on the centre of the MEASURED Liquidity
//     header label box (`anchorRef`), converted into its positioning frame
//     (its offsetParent — the second-nav row). Pure measurement: no grid
//     template, no column index, no track widths, no constant offset.
//   • vertically: top-0 of that row at h-10 — the same box as Filter, the
//     Time range chips and the sub-tab pills: the second-nav eye line.
//   • re-measured after EVERY layout it can observe: each render, a resize
//     of the anchor or the row, a window resize, any scroll (capture — the
//     table's own horizontal scroller included), and when web fonts settle.
//   • drawn only while its anchor is actually visible (IntersectionObserver,
//     which honours the table scroller's clipping). There is no fallback
//     position anywhere: when the Liquidity label is not on screen, neither
//     is the droplet.
//
// The nav row's own controls give way to it, never the reverse: it reports
// its box through `onPlaced` so the host can shorten the sub-tab strip and
// let the informational totals yield where the eye line is crowded.
//
// Gate: scripts/verify-dex-droplet.ts (runs in `npm run build` and in CI).

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Droplet } from "lucide-react";

export interface DropletBox {
  /** Left / right edges in the positioning frame (the nav row), px. */
  left: number;
  right: number;
}

export function LiquidityDroplet({
  anchorRef,
  onOpen,
  onPlaced,
}: {
  /** The Liquidity header label element — the ONLY input to the position. */
  anchorRef: React.RefObject<HTMLElement | null>;
  onOpen: () => void;
  /** The droplet's box in its frame, or null while it is not drawn. */
  onPlaced?: (box: DropletBox | null) => void;
}) {
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const [anchorVisible, setAnchorVisible] = useState(false);
  const placedRef = useRef<string>("");

  const measure = useCallback(() => {
    const anchor = anchorRef.current;
    const btn = btnRef.current;
    const frame = btn?.offsetParent as HTMLElement | null | undefined;
    if (!anchor || !btn || !frame) {
      setLeft(null);
      return;
    }
    const a = anchor.getBoundingClientRect();
    const f = frame.getBoundingClientRect();
    if (a.width === 0 || f.width === 0) {
      setLeft(null);
      return;
    }
    const next = Math.round(a.left + a.width / 2 - f.left - btn.offsetWidth / 2);
    setLeft((prev) => (prev === next ? prev : next));
  }, [anchorRef]);

  // After every render's layout.
  useLayoutEffect(() => {
    measure();
  });

  // After every layout change it can observe.
  useEffect(() => {
    const anchor = anchorRef.current;
    const frame = btnRef.current?.offsetParent ?? null;
    const ro = new ResizeObserver(() => measure());
    if (anchor) ro.observe(anchor);
    if (frame) ro.observe(frame);
    const onScroll = () => measure();
    window.addEventListener("resize", onScroll);
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) measure();
    });
    const io = anchor
      ? new IntersectionObserver(
          (entries) => setAnchorVisible(entries.some((e) => e.isIntersecting)),
          { threshold: 0.5 }
        )
      : null;
    if (anchor && io) io.observe(anchor);
    else setAnchorVisible(false);
    return () => {
      cancelled = true;
      ro.disconnect();
      io?.disconnect();
      window.removeEventListener("resize", onScroll);
      window.removeEventListener("scroll", onScroll, { capture: true });
    };
    // The anchor element can be swapped (the header mounts once rows load);
    // re-subscribe when it changes.
  }, [anchorRef, anchorRef.current, measure]);

  const drawn = left !== null && anchorVisible;

  // Report the box to the host so its own controls can give way.
  useEffect(() => {
    const btn = btnRef.current;
    const box = drawn && btn ? { left: left!, right: left! + btn.offsetWidth } : null;
    const key = box ? `${box.left}:${box.right}` : "none";
    if (placedRef.current === key) return;
    placedRef.current = key;
    onPlaced?.(box);
  }, [drawn, left, onPlaced]);

  return (
    <button
      ref={btnRef}
      type="button"
      onClick={onOpen}
      aria-label="Liquidity pools"
      title="Liquidity pools"
      data-testid="dex-liquidity-pools"
      aria-hidden={drawn ? undefined : true}
      tabIndex={drawn ? undefined : -1}
      style={{ left: left ?? 0, visibility: drawn ? "visible" : "hidden" }}
      className="absolute top-0 z-20 inline-flex h-10 w-10 items-center justify-center rounded-xl border border-sky-400/40 bg-sky-500/15 text-sky-300 transition-colors hover:border-sky-400/70 hover:bg-sky-500/25 hover:text-sky-200 active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/70"
    >
      <Droplet size={17} fill="currentColor" strokeWidth={1.5} />
    </button>
  );
}
