"use client";

// The Docking Station surface CYCLER — the shared vocabulary.
//
// Design: docs/dock-marketplace-pass-2026-11-10.md §1.3 (history-stack +
// grafts). The dock's override slot is still ONE anonymous ReactNode
// (DockUxContext); this layer does not replace it. A docked surface that
// wants to be cyclable passes `surface={…}` to its DockTakeoverFrame, the
// frame draws the rail, and the rail REGISTERS the surface (its ref + its
// own close) with the one DockSurfaceDriver that AppShell mounts around the
// dock column. The driver owns the openers, the per-kind lists and the keys.
//
// Kept in its own module (no JSX, no openers) so useDockOrModal can import
// the rail without an import cycle back through the driver.

import { createContext, useContext } from "react";

/** The kinds the cycler steps through. Pre-sales only appear while
 *  PRESALES_SURFACED is on (the driver filters them). Shell panels (Max,
 *  Go Live, Boosts, leaderboards…) and docked live rooms are deliberately
 *  NOT kinds — see the design note's "Not in the ring". */
export type DockSurfaceKind = "token" | "presale" | "market" | "nft";

/** What identifies one docked surface. `id` is unique within its kind:
 *  the mint, the market id, or `<collectionKey>#<itemIndex>`. The empty
 *  card for a kind with nothing to show uses EMPTY_SURFACE_ID. */
export type DockSurfaceRef =
  | { kind: "token" | "presale"; id: string }
  | { kind: "market"; id: string }
  | { kind: "nft"; id: string; collectionKey: string; itemIndex: number };

export const EMPTY_SURFACE_ID = "__empty__";

export interface DockCycler {
  /** The kinds the rail shows, in order. */
  kinds: readonly DockSurfaceKind[];
  /** The surface currently registered by a mounted rail, or null when the
   *  dock is on its module view (or on an untagged takeover). */
  current: DockSurfaceRef | null;
  /** The kind whose list is loading for an open, or null. */
  busyKind: DockSurfaceKind | null;
  /** 1-based position of `ref` in its kind's list, and that list's length.
   *  `index` is null when the list is loaded but the ref is not in it;
   *  the whole value is null while the list has not loaded. */
  position: (ref: DockSurfaceRef) => { index: number | null; total: number } | null;
  /** Open a kind: its last item this session, else item 0 of its list,
   *  else the kind's empty card. Never a dead click. */
  openKind: (kind: DockSurfaceKind) => void;
  /** Step the CURRENT kind's list (wraps). */
  step: (dir: 1 | -1) => void;
  /** Back to the module view — closes the current surface through its OWN
   *  close, so page owners deselect the way their ✕ does. Never PUTs
   *  /api/me/dock. */
  home: () => void;
  /** Called by a mounted rail. Returns the unregister. */
  register: (ref: DockSurfaceRef, close: () => void) => () => void;
}

export const DockCyclerContext = createContext<DockCycler | null>(null);

/** Null outside the dock column (modal branch, previews): the rail then
 *  renders nothing, so a frame used outside the driver is unchanged. */
export function useDockCycler(): DockCycler | null {
  return useContext(DockCyclerContext);
}

export const KIND_LABEL: Record<DockSurfaceKind, string> = {
  token: "Tokens",
  presale: "Pre-sales",
  market: "Markets",
  nft: "NFTs",
};
