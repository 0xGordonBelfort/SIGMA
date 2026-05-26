"use client";

// overlayItems — shared "float this over the video" state for the live
// Trading View, parallel to pinnedItems. Both the pinned carousel's
// "Overlay" action AND the DEX detail view's "Overlay" button add items
// here; PinnedTokenDrawer reads `items` and renders a floating chip per
// item over the video. The modal owns the state via OverlayItemsProvider
// and exposes it through useOverlayItems().

import { createContext, useContext, type ReactNode } from "react";
import type { PinnedItem } from "./pinnedItems";

export interface OverlayItemsApi {
  items: PinnedItem[];
  overlay: (item: PinnedItem) => void;
  removeOverlay: (id: string) => void;
}

// No-op default so consumers outside a provider safely no-op.
const NOOP: OverlayItemsApi = {
  items: [],
  overlay: () => {},
  removeOverlay: () => {},
};

const Ctx = createContext<OverlayItemsApi>(NOOP);

export function OverlayItemsProvider({
  value,
  children,
}: {
  value: OverlayItemsApi;
  children: ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useOverlayItems(): OverlayItemsApi {
  return useContext(Ctx);
}
