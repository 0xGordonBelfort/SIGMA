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
import { BadgesModal } from "@/components/org/BadgesModal";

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
    modal: <BadgesModal open={modalOpen} onClose={close} />,
  };
}
