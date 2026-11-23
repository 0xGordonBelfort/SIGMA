"use client";
// The door to the test wallet's orders and trading controls: a small icon
// button at the right end of the order ticket's title row, and the menu it
// opens — account value, agent and fee approval, positions, open orders EACH
// WITH ITS CANCEL, recent fills, and the kill switch ("Cancel all and halt" /
// "Resume") with its result note.
// WHY IT IS A MENU AND NOT GONE: these are the only Cancel for a resting
// order and the only halt / resume in the app. They first left the right-hand
// column for a balance button in the tab's top strip; the founder then had
// the testnet badge and that balance removed (2026-11-21: the wallet balance
// is already in the header), so the trigger moved here and carries NO figure
// and no badge. It is reachable flat, with positions, and while halted.
// A HALT IS SHOWN ON THE TRIGGER ITSELF, without opening the menu: a rose dot
// on the icon, and the button's name (spoken, and its tooltip) says trading
// is halted — the dot is never the only carrier.
// The menu is drawn in a portal with fixed coordinates so no scroller can clip
// it, takes focus when it opens, keeps Tab inside, and closes on Escape or a
// press outside, returning focus to the trigger.
// This file must never place an order, and never render anything when
// execution is not flagged — exactly when the old card was not rendered.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, MoreHorizontal } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { COLUMN_CARD } from "./columnTheme";
import { FOCUS_RING, keepTabInside } from "./SidebarSection";
import { FundsSheet, type FundsMode } from "./FundsSheet";
import { NO_TESTNET_FEEDBACK, TestnetOrders, type TestnetFeedback } from "./TestnetOrders";
import type { Testnet } from "./useTestnet";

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
  // The Deposit / Withdraw sheet, held here: the menu closes when it opens
  // (a press inside the sheet is outside the menu), and the sheet must not
  // go with it.
  const [funds, setFunds] = useState<FundsMode | null>(null);
  const closeFunds = useCallback(() => setFunds(null), []);
  // A result that needs attention (the action failed, or a halt could not
  // cancel resting orders) is marked on the trigger itself until the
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

  // Its right edge on the button's right edge, pulled back inside the
  // viewport on a narrow screen. Under the button when the whole menu fits
  // there. The trigger sits mid-page (lower still on a phone), so often it
  // does not: then the menu is slid UP just far enough to show all of itself,
  // and only a menu taller than the screen scrolls inside itself. The halt,
  // Resume and Cancel must never be left in a sliver under the button.
  const measure = useCallback(() => {
    const button = buttonRef.current;
    const menu = menuRef.current;
    if (!button || !menu) return;
    const b = button.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const width = menu.offsetWidth;
    // scrollHeight is the content's height whatever max-height is in force;
    // the two borders are not part of it.
    const wanted = menu.scrollHeight + (menu.offsetHeight - menu.clientHeight);
    const maxHeight = Math.max(0, vh - GAP * 2);
    const height = Math.min(wanted, maxHeight);
    const next = {
      left: Math.max(GAP, Math.min(b.right - width, vw - width - GAP)),
      top: Math.max(GAP, Math.min(b.bottom + GAP, vh - GAP - height)),
      maxHeight,
    };
    // Scrolling inside the menu lands here too; an unchanged place must not
    // re-render it.
    setPlace((prev) =>
      prev && prev.left === next.left && prev.top === next.top && prev.maxHeight === next.maxHeight ? prev : next
    );
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    measure();
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    // The account inside refreshes every few seconds and its lists grow and
    // shrink; the place depends on the content's height.
    const body = menuRef.current?.firstElementChild;
    const watch = body && typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (body && watch) watch.observe(body);
    return () => {
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
      watch?.disconnect();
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

  // The button has no text, so its whole meaning is this name: what it
  // opens, and the two states its glyphs stand for.
  const name = [
    "Orders and trading controls",
    state.halted ? (testnet.tester ? "Trading is halted here" : "Trading is halted") : "",
    unseen ? "The last halt, resume or cancel did not fully go through" : "",
  ]
    .filter(Boolean)
    .join(". ");

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={name}
        title={name}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-account-menu-button
        data-halted={state.halted || undefined}
        onClick={() => (open ? close(false) : setOpen(true))}
        className={cn(
          "relative inline-flex h-6 shrink-0 items-center gap-1 rounded-lg border px-1.5 transition",
          FOCUS_RING,
          open
            ? "border-white/25 bg-[#1e221e] text-white"
            : "border-[#232723] bg-[#151815] text-[#c9d1c9] hover:border-white/20 hover:text-white",
          className
        )}
      >
        <MoreHorizontal size={14} aria-hidden className="shrink-0" />
        {/* A failed halt, resume or cancel: a glyph, with the words in the
            button's name. */}
        {unseen && (
          <AlertTriangle size={12} aria-hidden data-account-attention className="shrink-0 text-[#eab308]" />
        )}
        {/* Trading is halted: the dot, with the words in the button's name. */}
        {state.halted && (
          <span
            aria-hidden
            data-halted-dot
            className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-[#fb7185] ring-2 ring-[#151815]"
          />
        )}
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            id={menuId}
            role="dialog"
            aria-label="Orders and trading controls"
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
            <TestnetOrders
              testnet={testnet}
              feedback={feedback}
              onFeedback={onFeedback}
              onFunds={(m) => {
                close(false);
                setFunds(m);
              }}
            />
          </div>,
          document.body
        )}
      {funds && <FundsSheet testnet={testnet} mode={funds} onClose={closeFunds} />}
    </>
  );
}
