"use client";

// pinnedItems — the typed foundation for the live Trading View's top
// pinned area. A PinnedItem is a discriminated union so the pinned
// container can accept any content type (tokens, trades, holders,
// callouts, posts, super chats, Max AI comments, presales, prediction
// markets, comments, …) — new kinds just extend PinnedItemKind and the
// bar's per-kind renderer. The modal owns the items state and exposes
// it via PinnedItemsProvider; panels call usePinnedItems().pin().

import { createContext, useContext, type ReactNode } from "react";

export type PinnedItemKind =
  | "token"
  | "trade"
  | "holder"
  | "callout"
  | "post"
  | "superChat"
  | "maxAi"
  | "presale"
  | "predictionMarket"
  | "comment"
  // Creator-only Tokenized Agent control bubble (tokenizedAgent + the
  // viewer is the creator). Distinct design; opens the agent dashboard.
  | "agent";

export interface PinnedItem {
  /** Stable unique id (e.g. `${kind}:${sourceId}`) so re-pinning the
   *  same item dedupes instead of stacking. */
  id: string;
  kind: PinnedItemKind;
  /** Primary label for the chip / fallback rendering. */
  label: string;
  /** Optional secondary line. */
  sublabel?: string;
  /** Raw payload for richer per-kind rendering (filled in as each kind
   *  gets its own card in the pinned bar). */
  data?: unknown;
}

export interface PinnedItemsApi {
  items: PinnedItem[];
  pin: (item: PinnedItem) => void;
  unpin: (id: string) => void;
  /** False outside a PinnedItemsProvider — there is no pinned area to pin
   *  INTO, so callers must show the honest coming-soon message instead of
   *  calling pin() and silently doing nothing. */
  available: boolean;
}

// No-op default so consumers outside a provider (e.g. the launch right
// rail, which has no pinned area) safely no-op instead of crashing.
const NOOP: PinnedItemsApi = {
  items: [],
  pin: () => {},
  unpin: () => {},
  available: false,
};

const Ctx = createContext<PinnedItemsApi>(NOOP);

export function PinnedItemsProvider({
  value,
  children,
}: {
  /** `available` is stamped by the provider itself — callers supply the
   *  behavior only. */
  value: Omit<PinnedItemsApi, "available">;
  children: ReactNode;
}) {
  return (
    <Ctx.Provider value={{ ...value, available: true }}>
      {children}
    </Ctx.Provider>
  );
}

export function usePinnedItems(): PinnedItemsApi {
  return useContext(Ctx);
}
