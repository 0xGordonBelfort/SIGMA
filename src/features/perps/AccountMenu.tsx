"use client";
// The test wallet's balance in the perps tab's top strip, and the menu it
// opens: everything the "Testnet account" card used to show in the right-hand
// column — account value, agent and fee approval, positions, open orders EACH
// WITH ITS CANCEL, recent fills, and the kill switch ("Cancel all and halt" /
// "Resume") with its result note.
// WHY IT IS A MENU AND NOT GONE: the founder asked for cancel and halt to
// leave the column because the Testnet badge covers them; the badge is only a
// label, and without these controls a resting order could not be cancelled
// from the app at all. So they moved here (integrator's decision), and the
// top strip itself shows a halt without the menu being opened (PerpsTab turns
// the badge to "halted").
// The menu is drawn in a portal with fixed coordinates so no scroller can clip
// it, takes focus when it opens, keeps Tab inside, and closes on Escape or a
// press outside, returning focus to the balance button.
// This file must never place an order, never show a balance the testnet state
// did not carry ("Balance not available" instead), and never render anything
// when execution is not flagged — exactly when the old card was not rendered.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ChevronDown, Wallet } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { COLUMN_CARD } from "./columnTheme";
import { FOCUS_RING, keepTabInside } from "./SidebarSection";
import { NO_TESTNET_FEEDBACK, TestnetOrders, type TestnetFeedback } from "./TestnetOrders";
import type { Testnet } from "./useTestnet";

const usd = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const MENU_WIDTH = 320;
/** Clear space kept between the menu and the button / the screen edge. */
const GAP = 8;

interface Place {
  left: number;
  top: number;
  maxHeight: number;
}

export function AccountMenu({ testnet, className }: { testnet: Testnet; className?: string }) {
  const { state } = testnet;
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<Place | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  // The result of the last halt, resume or cancel, and whether one is in
  // flight. Held HERE, not in TestnetOrders: that component is unmounted each
  // time the menu closes, and a halt whose reply lands after an outside press
  // must still be reported when the menu is opened again (and its buttons
  // must still be disabled while the request is out).
  const [feedback, setFeedback] = useState<TestnetFeedback>(NO_TESTNET_FEEDBACK);
  // A result that needs attention (the action failed, or a halt could not
  // cancel resting orders) is marked on the balance button itself until the
  // menu, where the note is, has been opened.
  const [seen, setSeen] = useState(true);
  const onFeedback = useCallback((next: TestnetFeedback) => {
    setFeedback(next);
    if (next.attention) setSeen(false);
  }, []);
  // Seen once the menu is open with a settled result in it.
  useEffect(() => {
    if (open && !feedback.busy && feedback.attention) setSeen(true);
  }, [open, feedback]);
  const unseen = !open && !seen && feedback.attention;

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    setPlace(null);
    if (returnFocus) buttonRef.current?.focus();
  }, []);

  // Under the button, its right edge on the button's right edge, pulled back
  // inside the viewport on a narrow screen; as tall as the room below allows,
  // scrolling inside itself past that.
  const measure = useCallback(() => {
    const button = buttonRef.current;
    const menu = menuRef.current;
    if (!button || !menu) return;
    const b = button.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const width = menu.offsetWidth;
    setPlace({
      left: Math.max(GAP, Math.min(b.right - width, vw - width - GAP)),
      top: b.bottom + GAP,
      maxHeight: Math.max(120, vh - b.bottom - GAP * 2),
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    measure();
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [open, measure]);

  // Focus moves into the menu once, when it has been placed (it is hidden
  // until then, and a hidden element cannot take focus) — not on every
  // 3-second refresh of the account inside it.
  const placed = open && place !== null;
  useEffect(() => {
    if (placed) menuRef.current?.focus();
  }, [placed]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        close(true);
        return;
      }
      keepTabInside(e, menuRef.current);
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && (buttonRef.current?.contains(t) || menuRef.current?.contains(t))) return;
      // Focus stays where the press landed.
      close(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown, true);
    };
  }, [open, close]);

  // Not flagged: the old card was not rendered either.
  if (!state.flagged) return null;

  const value = state.account?.accountValue;
  const known = typeof value === "number" && Number.isFinite(value);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-account-menu-button
        onClick={() => (open ? close(false) : setOpen(true))}
        className={cn(
          "inline-flex h-7 min-w-0 items-center gap-1.5 rounded-lg border px-2 text-[11px] font-semibold transition",
          FOCUS_RING,
          open
            ? "border-white/25 bg-[#1e221e] text-white"
            : "border-[#232723] bg-[#151815] text-[#c9d1c9] hover:border-white/20 hover:text-white",
          className
        )}
      >
        <Wallet size={13} aria-hidden className="shrink-0 text-[#8b938b]" />
        {known ? (
          <>
            {/* The trailing space is for the button's spoken name; the gap
                between the two is drawn by the flex row. */}
            {/* In a squeezed strip the label gives way, never the figure. */}
            <span className="min-w-0 truncate text-[#8b938b]">Testnet balance </span>
            <span className="shrink-0 font-bold tabular-nums text-white">{usd(value)}</span>
          </>
        ) : (
          <span className="truncate">Balance not available</span>
        )}
        {/* Not colour alone: a glyph, and words for a screen reader. */}
        {unseen && (
          <>
            <AlertTriangle size={12} aria-hidden data-account-attention className="shrink-0 text-[#eab308]" />
            <span className="sr-only">. The last halt, resume or cancel did not fully go through</span>
          </>
        )}
        <span className="sr-only">. Opens the testnet account.</span>
        <ChevronDown
          size={12}
          aria-hidden
          className={cn("shrink-0 text-[#8b938b] transition-transform duration-150", open && "rotate-180")}
        />
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            id={menuId}
            role="dialog"
            aria-label="Testnet account"
            data-account-menu
            tabIndex={-1}
            style={{
              width: MENU_WIDTH,
              left: place?.left ?? 0,
              top: place?.top ?? 0,
              maxHeight: place?.maxHeight,
              // Not shown until it has been measured and placed.
              visibility: place ? "visible" : "hidden",
            }}
            className={cn(
              COLUMN_CARD,
              "fixed z-50 max-w-[calc(100vw-16px)] animate-sigma-overlay-in overflow-y-auto overscroll-contain p-3 text-left text-white shadow-[0_18px_40px_-12px_rgba(0,0,0,0.8)] outline-none [scrollbar-width:thin]"
            )}
          >
            <TestnetOrders testnet={testnet} feedback={feedback} onFeedback={onFeedback} />
          </div>,
          document.body
        )}
    </>
  );
}
