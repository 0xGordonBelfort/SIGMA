"use client";

// DiamondLeaderboardDockView — the Docking Station's Diamond Leaderboard
// takeover, plus the launcher the left-nav counter bar uses.
//
// Today the footer's diamond counter is a <Link href="/leaderboard"> — a
// full page navigation that throws away whatever the user was reading to
// show them a board. The founder's rule (Go Live, item 12; Max AI, item 14)
// applies here too: POPULATE THE DOCK when the orb is present, fall back to
// a MODAL when it is not. The /leaderboard route stays alive and unchanged
// — it is the deep-linkable URL and the cmd-click destination, which is why
// the counter bar stays an <a href> and only intercepts plain left clicks.
//
// Both presentations render the SAME <DiamondLeaderboardPanel />, so the
// dock view and the modal cannot drift. This file is the dock shell + the
// three-line launcher; the panel owns the data and the layout.
//
// Deliberately NOT registered in DOCK_MODULES / DOCK_MODULE_IDS: a takeover
// is not a module the user stacks and reorders, and those two lists have a
// hard compile-time lockstep dependency.

import { useCallback, type MouseEvent, type ReactNode } from "react";
import { DockTakeoverFrame, useDockOrModal } from "./useDockOrModal";
import { warmableLazy } from "./warmableLazy";

// ── LAZY ────────────────────────────────────────────────────────────────
// Same shape as BadgesDockView: useDiamondLeaderboardLauncher is a HOOK, so
// AccountSwitcherFooter — mounted app-wide under the left rail — imports
// this module statically, and that used to drag the board itself into every
// page's bundle for a surface that only appears when the PTS counter bar is
// clicked. The split defers the board; the hook, the orb gate and the
// cmd-click passthrough are unchanged.
//
// warmableLazy rather than next/dynamic — dynamic() adds a ~330ms Suspense
// hop between click and board that prefetching does not remove. Both mounts
// share one import specifier, so warming either warms both.
const boardChunk = () => import("@/components/diamonds/DiamondLeaderboardPanel");
const boardPanel = warmableLazy(boardChunk, (m) => m.DiamondLeaderboardPanel);
const boardModal = warmableLazy(boardChunk, (m) => m.DiamondLeaderboardModal);
const DiamondLeaderboardPanel = boardPanel.Component;
const DiamondLeaderboardModal = boardModal.Component;

/** Warm the board chunk from a trigger's pointerenter/focus or an idle tick,
 *  so the click renders the board in its own commit. */
export function preloadDiamondLeaderboard(): void {
  boardPanel.warm();
  boardModal.warm();
}

export function DiamondLeaderboardDockView({
  onClose,
}: {
  onClose: () => void;
}) {
  return (
    <DockTakeoverFrame label="Diamond Leaderboard" onClose={onClose}>
      <DiamondLeaderboardPanel />
    </DockTakeoverFrame>
  );
}

export interface DiamondLeaderboardLauncher {
  /** Dock it where the orb exists, modal everywhere else. */
  open: () => void;
  /** Drop-in onClick for an <a href="/leaderboard"> trigger: intercepts the
   *  PLAIN left click only, so cmd/ctrl/shift/middle click still open the
   *  real page (and the status bar still shows a real URL). */
  onTriggerClick: (e: MouseEvent<HTMLElement>) => void;
  /** Showing EITHER way — use it for active styling / aria-expanded. */
  active: boolean;
  /** True only while the dock is showing OUR takeover. */
  isDocked: boolean;
  /** True only while the modal fallback is open. */
  modalOpen: boolean;
  /** Render this somewhere in the tree: the modal fallback, or null. */
  modal: ReactNode;
}

/** Everything a call site needs, so wiring a trigger is two lines. */
export function useDiamondLeaderboardLauncher(): DiamondLeaderboardLauncher {
  const surface = useDockOrModal();
  const { open: openSurface, close, modalOpen, isDocked } = surface;

  const open = useCallback(() => {
    openSurface((closeDock) => (
      <DiamondLeaderboardDockView onClose={closeDock} />
    ));
  }, [openSurface]);

  const onTriggerClick = useCallback(
    (e: MouseEvent<HTMLElement>) => {
      // Modified clicks are the user asking the BROWSER for the href —
      // never swallow those, or "open the board in a new tab" dies.
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
        return;
      }
      e.preventDefault();
      open();
    },
    [open]
  );

  return {
    open,
    onTriggerClick,
    active: modalOpen || isDocked,
    isDocked,
    modalOpen,
    // Mount-gated (not just `open`-gated) so the lazy chunk is fetched by
    // the click, not by page load. The modal already returned null while
    // closed, so nothing about what renders changes.
    modal: modalOpen ? (
      <DiamondLeaderboardModal open onClose={close} />
    ) : null,
  };
}
