"use client";

// FocusTrap — Tab cycling inside a container plus focus restore on unmount.
//
// Lifted from the inline trap in src/components/nav/MobileNavDrawer.tsx:236-280
// (docs/sigma-filters-design-2026-11-04.md §3.8: the repo has no shared trap).
// The drawer keeps its own copy; this is the reusable form. Same mechanics:
//   • focusables are RE-QUERIED on every Tab, so controls that render later
//     (a unit menu, the discard confirm, chip × buttons) are picked up without
//     rebuilding the listener;
//   • focus that escaped the container is pulled back on the next Tab, and
//     focus on an unlisted element inside it (the root, a tabIndex={-1}
//     plate) steps to its neighbour in DOM order instead of leaving;
//   • on unmount focus goes back — to `restoreFocus()` when given (the Filter
//     button that opened the modal), else to whatever was focused before.
//
// Two additions over the drawer: hidden elements (display:none, e.g. a hidden
// file input) are skipped, because a hidden "last" focusable breaks the wrap;
// and the trap is a rendered element, so the dialog's own attributes pass
// straight through.

import { forwardRef, useEffect, useImperativeHandle, useRef, type HTMLAttributes } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusablesIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.getClientRects().length > 0 && !el.closest("[inert]")
  );
}

export type FocusTrapProps = HTMLAttributes<HTMLDivElement> & {
  /** Where focus lands on mount. Defaults to the container itself (give it
   *  tabIndex={-1}), so a screen reader starts at the dialog. */
  initialFocus?: () => HTMLElement | null;
  /** Where focus returns on unmount. Defaults to the element focused before. */
  restoreFocus?: () => HTMLElement | null;
};

export const FocusTrap = forwardRef<HTMLDivElement, FocusTrapProps>(function FocusTrap(
  { initialFocus, restoreFocus, children, ...rest },
  forwarded
) {
  const ref = useRef<HTMLDivElement>(null);
  useImperativeHandle(forwarded, () => ref.current as HTMLDivElement);

  // Latest callbacks without re-running the mount effect.
  const initialRef = useRef(initialFocus);
  const restoreRef = useRef(restoreFocus);
  initialRef.current = initialFocus;
  restoreRef.current = restoreFocus;

  // Move focus in on mount; restore it on unmount. rAF defers the focus so it
  // lands after React has committed and the portal is in the DOM.
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const id = window.requestAnimationFrame(() => {
      const target = initialRef.current?.() ?? ref.current;
      target?.focus({ preventScroll: true });
    });
    return () => {
      window.cancelAnimationFrame(id);
      const back = restoreRef.current?.() ?? previouslyFocused;
      back?.focus?.({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const root = ref.current;
      if (e.key !== "Tab" || !root) return;
      const items = focusablesIn(root);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!active || !root.contains(active)) {
        e.preventDefault();
        first.focus();
        return;
      }
      const idx = items.indexOf(active);
      if (idx === -1) {
        // Focus is inside but on something outside the cycle: the root or a
        // tabIndex={-1} plate (the modal's initial focus, and where a click
        // on a bare part of the dialog lands). The browser would Shift+Tab
        // from there to the page behind, so step from its DOM position here.
        const before = items.filter((el) => active.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING);
        const after = items.filter((el) => active.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
        e.preventDefault();
        (e.shiftKey ? before[before.length - 1] ?? last : after[0] ?? first).focus();
      } else if (e.shiftKey && idx === 0) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && idx === items.length - 1) {
        e.preventDefault();
        first.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div ref={ref} {...rest}>
      {children}
    </div>
  );
});
