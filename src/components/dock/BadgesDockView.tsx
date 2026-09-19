"use client";

// BadgesDockView — the Docking Station takeover for the Badges &
// Subscriptions storefront, plus the launcher the left-nav Organizations
// tile uses.
//
// The founder's platform rule, now on its fifth surface: POPULATE THE DOCK
// when the orb is present, fall back to a MODAL when it is not. The four
// that came before are the Diamond Leaderboard, the Callout board, Dex
// Boosts and Quick Buy (TradeSettingsPanel) — all through the same
// useDockOrModal hook, which owns the gate expression, extend-before-
// override, identity-guarded release, pathname cleanup and unmount cleanup.
//
// WHY THIS FILE ARRIVED LATE. Two earlier attempts correctly REFUSED to
// ship: BadgesModal ended in an unconditional
// `createPortal(modal, document.body)` and does not consume
// PortalRootContext, so no wrapper could contain it — docking it would have
// sent the whole `fixed inset-0 z-[210]` storefront to <body> and left a
// 520×864 EMPTY frame in the column. That is the Dex Boost bug, and an
// empty dock column is worse than no dock. The fix was the `variant`
// prop on BadgesModal itself (one body, two wrappers), not a wrapper here.
//
// Deliberately NOT registered in DOCK_MODULES / DOCK_MODULE_IDS: a takeover
// is not a module the user stacks and reorders, and those two lists have a
// hard compile-time lockstep dependency.

import { useCallback, type ReactNode } from "react";
import { DockTakeoverFrame, useDockOrModal } from "./useDockOrModal";
import { warmableLazy } from "./warmableLazy";

// ── LAZY ────────────────────────────────────────────────────────────────
// useBadgesLauncher is a HOOK, so the left rail — mounted app-wide by
// AppShell — has to import this module statically. That statically dragged
// BadgesModal (72.7 KB / 2 modules: the whole storefront, its tier cards and
// the Stripe/Solana checkout paths) into the bundle every page of the app
// pays for, to render a surface that only exists after the Organizations
// tile is clicked. Splitting the modal off with next/dynamic keeps the hook
// import free while the storefront arrives on demand. Repo precedent:
// DockSemiExpanded.tsx:78.
//
// Behaviour is unchanged: BadgesModal already `return null`s while closed
// and every one of its effects (Esc/scroll-lock, transient-state reset, the
// /api/me/subscriptions status fetch and the /api/referrals/validate
// prefill) is `if (!open) return`-guarded, so a closed copy did nothing but
// occupy the bundle.
// warmableLazy, not next/dynamic: dynamic() would put a ~330ms Suspense hop
// between the click and the storefront that prefetching cannot remove. This
// keeps the same split and renders the resolved module synchronously — see
// warmableLazy.tsx for the measurements.
const badgesStorefront = warmableLazy(
  () => import("@/components/org/BadgesModal"),
  (m) => m.BadgesModal
);
const BadgesModal = badgesStorefront.Component;

/** Warm the storefront chunk before the click that needs it — call from a
 *  trigger's pointerenter/focus. Exported so every surface that opens the
 *  storefront (the left rail's Organizations tile today) can prefetch with
 *  one line instead of re-deriving the import path. */
export function preloadBadgesStorefront(): void {
  badgesStorefront.warm();
}

export function BadgesDockView({ onClose }: { onClose: () => void }) {
  return (
    <DockTakeoverFrame label="Badges & Subscriptions" onClose={onClose}>
      {/* variant="inline": no portal, no overlay, no second frame, no body
          scroll lock, no ✕ — the frame above supplies the label and the
          close. `open` is unconditional because the frame only exists while
          the takeover is mounted. */}
      <BadgesModal open onClose={onClose} variant="inline" />
    </DockTakeoverFrame>
  );
}

export interface BadgesLauncher {
  /** Dock it where the orb exists, modal everywhere else. */
  open: () => void;
  /** Showing EITHER way — use for active styling / aria-expanded. */
  active: boolean;
  isDocked: boolean;
  modalOpen: boolean;
  /** Render this somewhere in the tree: the modal fallback, or null. */
  modal: ReactNode;
}

/** Everything the Organizations tile needs, so wiring it is three lines. */
export function useBadgesLauncher(): BadgesLauncher {
  const surface = useDockOrModal();
  const { open: openSurface, close, modalOpen, isDocked } = surface;

  const open = useCallback(() => {
    openSurface((closeDock) => <BadgesDockView onClose={closeDock} />);
  }, [openSurface]);

  return {
    open,
    active: modalOpen || isDocked,
    isDocked,
    modalOpen,
    // The fallback keeps its own chrome (default variant="modal") — it is
    // floating over a page, not sitting in a column.
    //
    // MOUNT-GATED rather than `open`-gated: an always-mounted lazy component
    // would fetch the chunk on page load and undo the split above. Same
    // rendered output either way (the modal returns null while closed).
    modal: modalOpen ? <BadgesModal open onClose={close} /> : null,
  };
}
