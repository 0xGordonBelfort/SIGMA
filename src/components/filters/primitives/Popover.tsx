"use client";

// Popover — a small anchored menu for the Sigma Filters modal: the chain
// scope menu, a preset slot's context menu, the Age unit select and the
// Sigma Handles suggestions.
//
// ⚠️ IT PORTALS THROUGH PortalRootProvider, NOT INTO THE PLATE. The modal's
// plate carries a transform (its scale-in), and a transformed ancestor is the
// containing block of every `position: fixed` descendant — a fixed menu
// inside the plate would be placed relative to the plate, not the viewport,
// and clipped by its overflow. The modal hands its menu layer (inside the
// dialog, outside the plate) to PortalRootProvider; this reads it with
// usePortalRoot() and falls back to document.body anywhere else
// (src/components/nav/PortalRootContext.tsx:17).
//
// Keyboard: arrows / Home / End move between items, Esc closes and returns
// focus to the anchor (and stops there — the modal's own Esc must not also
// fire), Tab closes. Outside presses close. `focusOnOpen: false` keeps focus
// where it is (the suggestions list under a text input).

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { usePortalRoot } from "@/components/nav/PortalRootContext";
import { cn } from "@/lib/utils";

const ITEM_SELECTOR = '[role="menuitem"]:not([aria-disabled="true"]),[role="menuitemradio"]:not([aria-disabled="true"]),[role="option"]:not([aria-disabled="true"])';

type Pos = { top?: number; bottom?: number; left?: number; right?: number; minWidth?: number };

export function Popover({
  anchorRef,
  open,
  onClose,
  children,
  align = "start",
  matchWidth = false,
  focusOnOpen = true,
  className,
  ...aria
}: {
  anchorRef: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  /** Which anchor edge the menu lines up with. */
  align?: "start" | "end";
  /** At least as wide as the anchor (the suggestions list). */
  matchWidth?: boolean;
  focusOnOpen?: boolean;
  className?: string;
  id?: string;
  role?: "menu" | "listbox";
  "aria-label"?: string;
  "aria-labelledby"?: string;
}) {
  const portalRoot = usePortalRoot();
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Pos | null>(null);

  const place = useCallback(() => {
    const anchor = anchorRef.current;
    const menu = menuRef.current;
    if (!anchor || !menu) return;
    const r = anchor.getBoundingClientRect();
    const h = menu.offsetHeight;
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    const below = r.bottom + 6 + h <= vh - 8 || r.top - 6 - h < 8;
    const next: Pos = below ? { top: r.bottom + 6 } : { bottom: vh - r.top + 6 };
    if (align === "end") next.right = Math.max(8, vw - r.right);
    else next.left = Math.max(8, Math.min(r.left, vw - menu.offsetWidth - 8));
    if (matchWidth) next.minWidth = r.width;
    // Same position → same object, so a scroll or resize that does not move
    // the menu does not re-render it.
    setPos((prev) => (prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  }, [anchorRef, align, matchWidth]);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    place();
    // Re-place when the menu's own size changes (suggestions arriving).
    const menu = menuRef.current;
    if (!menu || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => place());
    ro.observe(menu);
    return () => ro.disconnect();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onMove = () => place();
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || anchorRef.current?.contains(t)) return;
      onClose();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
      document.removeEventListener("pointerdown", onDown, true);
    };
  }, [open, place, onClose, anchorRef]);

  // Focus the selected item (or the first) once the menu is placed.
  useEffect(() => {
    if (!open || !focusOnOpen || !pos) return;
    const menu = menuRef.current;
    if (!menu || menu.contains(document.activeElement)) return;
    const items = Array.from(menu.querySelectorAll<HTMLElement>(ITEM_SELECTOR));
    const selected = items.find(
      (el) => el.getAttribute("aria-checked") === "true" || el.getAttribute("aria-selected") === "true"
    );
    (selected ?? items[0])?.focus();
  }, [open, focusOnOpen, pos]);

  if (!open || typeof document === "undefined") return null;

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const menu = menuRef.current;
    if (!menu) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      anchorRef.current?.focus();
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      onClose();
      anchorRef.current?.focus();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const items = Array.from(menu.querySelectorAll<HTMLElement>(ITEM_SELECTOR));
    if (items.length === 0) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement as HTMLElement);
    let next = 0;
    if (e.key === "End") next = items.length - 1;
    else if (e.key === "ArrowDown") next = i < 0 ? 0 : (i + 1) % items.length;
    else if (e.key === "ArrowUp") next = i <= 0 ? items.length - 1 : i - 1;
    items[next].focus();
  };

  return createPortal(
    <div
      ref={menuRef}
      onKeyDown={onKeyDown}
      style={{ position: "fixed", ...pos, visibility: pos ? "visible" : "hidden" }}
      className={cn(
        "z-10 min-w-[120px] rounded-xl border border-[#2c322c] bg-[#151815] p-1 shadow-[0_18px_48px_-12px_rgba(0,0,0,0.85)]",
        className
      )}
      {...aria}
    >
      {children}
    </div>,
    portalRoot ?? document.body
  );
}
